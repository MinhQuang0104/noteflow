import { FINALIZATION, PLAN, STORY, reviewedFixture as fixture, candidate, preserved } from './story-fixture.mjs'
import { git, write } from './v4-test-helpers.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { receiptDigest } from './check-artifact-contract.mjs'
import { frontmatter } from './check-story-plan.mjs'
import { applyFinalization, prepareFinalization } from './finalize-story.mjs'
import { lifecyclePaths } from './story-lifecycle.mjs'

function commitPaths(f) {
  return git(f.root, 'show', '--pretty=format:', '--name-only', 'HEAD').split(/\r?\n/).filter(Boolean).sort()
}

function refused(f, reason) {
  const before = preserved(f)
  const result = applyFinalization(f.root, '9.1', f.head)
  assert.equal(result.status, 'BLOCKED', JSON.stringify(result))
  assert.equal(result.reasons[0], reason, JSON.stringify(result))
  assert.deepEqual(preserved(f), before)
  assert.equal(git(f.root, 'diff', '--cached', '--name-only'), '')
  assert.equal(existsSync(lifecyclePaths(f.root, '9.1').lockPath), false)
}

test('an uncommitted candidate equal to the projection at HEAD is committed as one finalize commit', () => {
  const f = fixture()
  try {
    candidate(f)
    const before = preserved(f)
    assert.equal(prepareFinalization(f.root, '9.1', f.head).adopt, true)
    assert.deepEqual(preserved(f), before)
    const result = applyFinalization(f.root, '9.1', f.head)
    assert.equal(result.status, 'HUMAN_GATE_REQUIRED', JSON.stringify(result))
    assert.equal(result.adopted_candidate, true)
    assert.equal(git(f.root, 'rev-parse', 'HEAD^'), f.head)
    assert.deepEqual(commitPaths(f), f.expectedPaths.slice().sort())
    assert.equal(git(f.root, 'log', '-1', '--format=%s'), 'docs(story-9.1): finalize for Human Gate')
    assert.equal(git(f.root, 'status', '--porcelain'), '')
    assert.equal(frontmatter(readFileSync(path.join(f.root, PLAN), 'utf8')).human_approval, null)
  } finally { f.cleanup() }
})

test('a CRLF candidate is adopted', () => {
  const f = fixture()
  try {
    candidate(f, true)
    const result = applyFinalization(f.root, '9.1', f.head)
    assert.equal(result.status, 'HUMAN_GATE_REQUIRED', JSON.stringify(result))
    assert.equal(result.adopted_candidate, true)
    assert.deepEqual(commitPaths(f), f.expectedPaths.slice().sort())
  } finally { f.cleanup() }
})

test('a candidate that differs by one byte is refused and left untouched', () => {
  const f = fixture()
  try {
    candidate(f)
    write(f.root, STORY, readFileSync(path.join(f.root, STORY), 'utf8') + ' ')
    refused(f, 'FINALIZATION_CANDIDATE_DIVERGED')
  } finally { f.cleanup() }
})

test('a candidate with an extra dirty path is refused and left untouched', () => {
  const f = fixture()
  try {
    candidate(f)
    write(f.root, 'src/implementation.txt', 'edited after finalize\n')
    refused(f, 'FINALIZATION_CANDIDATE_EXTRA_PATHS')
  } finally { f.cleanup() }
})

test('a candidate Plan carrying human_approval is refused', () => {
  const f = fixture()
  try {
    candidate(f)
    const plan = readFileSync(path.join(f.root, PLAN), 'utf8')
    write(f.root, PLAN, plan.replace(/^human_approval: null$/m, 'human_approval:\n  approved_commit: ' + f.head))
    assert.notEqual(plan, readFileSync(path.join(f.root, PLAN), 'utf8'))
    refused(f, 'HUMAN_APPROVAL_FORBIDDEN')
  } finally { f.cleanup() }
})

test('adoption succeeds after a failed commit kept the lifecycle lock', () => {
  const f = fixture()
  const hook = path.join(f.root, '.git/hooks/pre-commit')
  try {
    mkdirSync(path.dirname(hook), { recursive: true })
    writeFileSync(hook, '#!/bin/sh\nexit 1\n')
    chmodSync(hook, 0o755)
    const failed = applyFinalization(f.root, '9.1', f.head)
    assert.equal(failed.status, 'UNCOMMITTED_FINALIZATION', JSON.stringify(failed))
    const { lockPath } = lifecyclePaths(f.root, '9.1')
    assert.equal(existsSync(lockPath), true)
    assert.equal(git(f.root, 'rev-parse', 'HEAD'), f.head)
    rmSync(hook)
    const result = applyFinalization(f.root, '9.1', f.head)
    assert.equal(result.status, 'HUMAN_GATE_REQUIRED', JSON.stringify(result))
    assert.equal(result.adopted_candidate, true)
    assert.equal(git(f.root, 'rev-parse', 'HEAD^'), f.head)
    assert.deepEqual(commitPaths(f), f.expectedPaths.slice().sort())
    assert.equal(existsSync(lockPath), false)
  } finally { f.cleanup() }
})

test('a kept lifecycle lock is left in place when the candidate diverged', () => {
  const f = fixture()
  const hook = path.join(f.root, '.git/hooks/pre-commit')
  try {
    mkdirSync(path.dirname(hook), { recursive: true })
    writeFileSync(hook, '#!/bin/sh\nexit 1\n')
    chmodSync(hook, 0o755)
    assert.equal(applyFinalization(f.root, '9.1', f.head).status, 'UNCOMMITTED_FINALIZATION')
    rmSync(hook)
    write(f.root, STORY, readFileSync(path.join(f.root, STORY), 'utf8') + ' ')
    const { lockPath } = lifecyclePaths(f.root, '9.1')
    const lock = readFileSync(lockPath, 'utf8')
    const result = applyFinalization(f.root, '9.1', f.head)
    assert.equal(result.status, 'BLOCKED', JSON.stringify(result))
    assert.equal(result.reasons[0], 'FINALIZATION_CANDIDATE_DIVERGED')
    assert.equal(readFileSync(lockPath, 'utf8'), lock)
    assert.equal(git(f.root, 'rev-parse', 'HEAD'), f.head)
  } finally { f.cleanup() }
})

test('a candidate edited after prepare is STALE at the adopt guard and nothing is staged', () => {
  const f = fixture()
  try {
    candidate(f)
    const result = applyFinalization(f.root, '9.1', f.head, {
      beforeWrite: () => write(f.root, STORY, readFileSync(path.join(f.root, STORY), 'utf8') + ' ')
    })
    assert.equal(result.status, 'STALE', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['FINALIZATION_GUARD_CHANGED'])
    assert.equal(git(f.root, 'rev-parse', 'HEAD'), f.head)
    assert.equal(git(f.root, 'diff', '--cached', '--name-only'), '')
  } finally { f.cleanup() }
})

test('a candidate with INCOMPLETE canonical verification and NOT_RUN disclosure keeps READY_WITH_DISCLOSURES', () => {
  const f = fixture()
  try {
    const verificationPath = '_bmad-output/implementation-artifacts/receipts/story-9-1/A-verification.json'
    const old = JSON.parse(readFileSync(path.join(f.root, verificationPath), 'utf8'))
    const next = { ...old, canonical: { applicability: 'APPLICABLE', status: 'INCOMPLETE', complete: false, reasons: ['UNMAPPED_CHANGED_PATH'] },
      done_gate_disclosure: { required: true, coverage_authority: 'focused checks', manual_screen_reader: 'NOT_RUN' } }
    write(f.root, verificationPath, JSON.stringify(next, null, 2) + '\n')
    write(f.root, PLAN, readFileSync(path.join(f.root, PLAN), 'utf8')
      .replace(receiptDigest(old), receiptDigest(next)).replace('canonical_status: PASS', 'canonical_status: INCOMPLETE')
      .replace('done_gate_disclosure_required: false', 'done_gate_disclosure_required: true') + '\nManual screen reader: NOT_RUN\n')
    git(f.root, 'add', '.')
    git(f.root, 'commit', '-qm', 'honest disclosures')
    f.head = git(f.root, 'rev-parse', 'HEAD')
    candidate(f)
    const result = applyFinalization(f.root, '9.1', f.head)
    assert.equal(result.status, 'HUMAN_GATE_REQUIRED', JSON.stringify(result))
    assert.equal(result.adopted_candidate, true)
    const receipt = JSON.parse(readFileSync(path.join(f.root, FINALIZATION), 'utf8'))
    assert.equal(receipt.done_gate_disposition, 'SATISFIED_WITH_DISCLOSURES')
    assert.equal(frontmatter(readFileSync(path.join(f.root, PLAN), 'utf8')).finalization.done_gate_disposition, 'SATISFIED_WITH_DISCLOSURES')
    assert.match(readFileSync(path.join(f.root, PLAN), 'utf8'), /Manual screen reader: NOT_RUN/)
  } finally { f.cleanup() }
})

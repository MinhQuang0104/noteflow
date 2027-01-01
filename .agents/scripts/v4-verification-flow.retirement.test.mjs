import { VERIFICATION_RECEIPT, verificationTemplate, fixture, prepareVerification, legacyMetadataFailure } from './v4-verification-fixture.mjs'
import { git, write } from './v4-test-helpers.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { verifySlice } from './v4-action-kernel.mjs'
import { inspectActionTransaction } from './v4-slice-transaction.mjs'

// The next verify_slice for the same Story/slice retires an abandoned transaction that wrote nothing
// (no explicit recovery command); every other lock holder still blocks it.
function nextVerify(f, extra = {}) {
  const prepared = prepareVerification(f)
  return verifySlice(f.root, { ...f.verifyRequest, operation: 'verify', preview: prepared.preview, plan_template: verificationTemplate(f, false), ...extra })
}

const retiredPaths = legacy => {
  const archive = path.join(path.dirname(legacy.identity.lockPath), `retired-${legacy.request.transaction_id}`)
  return { journal: path.join(archive, 'journal.json'), lock: path.join(archive, 'scope.lock') }
}

test('next verify retires an unwritten abandoned transaction, keeps its bytes, then runs', () => {
  const f = fixture('LOW')
  try {
    const legacy = legacyMetadataFailure(f)
    const result = nextVerify(f)
    assert.equal(result.status, 'APPLIED', JSON.stringify(result))
    const archive = retiredPaths(legacy)
    assert.equal(readFileSync(archive.journal, 'utf8'), legacy.journalBytes)
    assert.equal(readFileSync(archive.lock, 'utf8'), legacy.lockBytes)
    assert.equal(existsSync(legacy.identity.lockPath), false)
    const retired = inspectActionTransaction(f.root, legacy.request.transaction_id)
    assert.equal(retired.status, 'ABORTED')
    assert.equal(retired.journal.recovery_abort.reason, 'UNWRITTEN_METADATA')
    assert.equal(retired.journal.recovery_abort.retired_by, f.verifyRequest.transaction_id)
    assert.equal(inspectActionTransaction(f.root, f.verifyRequest.transaction_id).status, 'COMPLETE')
    assert.equal(git(f.root, 'status', '--porcelain'), '')
  } finally { f.cleanup() }
})

const journalFaults = {
  'wrong-checkpoint': journal => ({ ...journal, checkpoint_commit: 'f'.repeat(40) }),
  'written-metadata-commit': journal => ({ ...journal, metadata_commit: 'a'.repeat(40) }),
  'written-metadata-hashes': journal => ({ ...journal, metadata_hashes: { x: 'sha256:' + '0'.repeat(64) } }),
  'staged-paths': journal => ({ ...journal, staged_paths: ['src/feature.txt'] }),
  'implementation-paths': journal => ({ ...journal, implementation_paths: ['src/feature.txt'] }),
  'later-resume-phase': journal => ({ ...journal, resume_phase: 'METADATA_COMMITTED' }),
  'other-error': journal => ({ ...journal, error: 'COMMIT_FAILED' }),
  'inventory-not-empty': journal => ({ ...journal, initial_inventory: { staged: [], unstaged: ['src/base.txt'], untracked: [] } })
}

for (const fault of [...Object.keys(journalFaults), 'foreign-lock', 'dirty-product', 'dirty-metadata', 'staged-work', 'non-idle']) {
  test(`abandoned transaction with ${fault} is not retired and keeps blocking`, () => {
    const f = fixture('LOW')
    try {
      const legacy = legacyMetadataFailure(f)
      if (journalFaults[fault]) writeFileSync(legacy.identity.journalPath, JSON.stringify(journalFaults[fault](JSON.parse(legacy.journalBytes)), null, 2) + '\n')
      if (fault === 'foreign-lock') writeFileSync(legacy.identity.lockPath, legacy.lockBytes.replace('legacy-prewrite', 'foreign-owner'))
      const prepared = prepareVerification(f)
      if (fault === 'dirty-product') write(f.root, 'src/base.txt', 'user work\n')
      if (fault === 'dirty-metadata') write(f.root, VERIFICATION_RECEIPT, '{}\n')
      if (fault === 'staged-work') { write(f.root, 'user.txt', 'staged\n'); git(f.root, 'add', 'user.txt') }
      if (fault === 'non-idle') write(f.root, '.agent-state/active-run.json', JSON.stringify({ schemaVersion: 1, status: 'RUNNING', activeRunId: 'other', storyId: '9.2' }))
      const journalBefore = readFileSync(legacy.identity.journalPath, 'utf8')
      const lockBefore = readFileSync(legacy.identity.lockPath, 'utf8')
      const statusBefore = git(f.root, 'status', '--porcelain')
      const result = verifySlice(f.root, { ...f.verifyRequest, operation: 'verify', preview: prepared.preview, plan_template: verificationTemplate(f, false) })
      assert.notEqual(result.status, 'APPLIED', JSON.stringify(result))
      const reason = { 'dirty-product': 'WORKTREE_SCOPE_MISMATCH', 'dirty-metadata': 'WORKTREE_SCOPE_MISMATCH', 'staged-work': 'WORKTREE_SCOPE_MISMATCH', 'non-idle': 'V3_POINTER_NOT_IDLE' }[fault] ?? 'TRANSACTION_SCOPE_LOCKED'
      assert.ok(result.reasons.includes(reason), JSON.stringify(result))
      assert.equal(readFileSync(legacy.identity.journalPath, 'utf8'), journalBefore)
      assert.equal(readFileSync(legacy.identity.lockPath, 'utf8'), lockBefore)
      assert.equal(existsSync(retiredPaths(legacy).journal), false)
      assert.equal(git(f.root, 'status', '--porcelain'), statusBefore)
      assert.equal(git(f.root, 'rev-parse', 'HEAD'), f.head)
    } finally { f.cleanup() }
  })
}

for (const failAt of ['BEFORE_RETIRE_MARK', 'AFTER_ABORT_JOURNAL']) {
  test(`retirement interrupted at ${failAt} is retried safely without replacing evidence`, () => {
    const f = fixture('LOW')
    try {
      const legacy = legacyMetadataFailure(f)
      const prepared = prepareVerification(f)
      const input = { ...f.verifyRequest, operation: 'verify', preview: prepared.preview, plan_template: verificationTemplate(f, false) }
      const first = verifySlice(f.root, { ...input, fail_at: failAt })
      assert.notEqual(first.status, 'APPLIED', JSON.stringify(first))
      assert.ok(existsSync(legacy.identity.lockPath))
      assert.equal(git(f.root, 'rev-parse', 'HEAD'), f.head)
      const second = verifySlice(f.root, input)
      assert.equal(second.status, 'APPLIED', JSON.stringify(second))
      const archive = retiredPaths(legacy)
      assert.equal(readFileSync(archive.journal, 'utf8'), legacy.journalBytes)
      assert.equal(readFileSync(archive.lock, 'utf8'), legacy.lockBytes)
      assert.equal(existsSync(legacy.identity.lockPath), false)
      assert.equal(inspectActionTransaction(f.root, legacy.request.transaction_id).status, 'ABORTED')
      assert.equal(git(f.root, 'status', '--porcelain'), '')
    } finally { f.cleanup() }
  })
}

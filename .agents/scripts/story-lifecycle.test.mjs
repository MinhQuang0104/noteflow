import { hexDigest as digest, planRel, sprintRel, git, runLifecycle as run, withLifecycleFixture as withFixture, edit, recommit, applyLifecycle as apply } from './story-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { frontmatter } from './check-story-plan.mjs'
import { lifecyclePaths } from './story-lifecycle.mjs'

const read = (f, rel) => readFileSync(path.join(f.root, rel), 'utf8')
const gateReady = f => { edit(f, planRel, 'status: checkpointed', 'status: reviewed'); recommit(f) }

test('check previews the projection and writes nothing', () => withFixture({ parent: 'backlog' }, f => {
  const before = [planRel, sprintRel].map(rel => digest(read(f, rel)))
  const r = run(f, 'check', 'backlog', 'in-progress', ['--next-action', 'verify_slice:A'])
  assert.equal(r.code, 0, JSON.stringify(r.json)); assert.equal(r.json.status, 'READY'); assert.equal(r.json.applicable, true)
  assert.ok(r.json.plannedChanges.some(c => c.field === 'development_status.epic-9'))
  assert.deepEqual([planRel, sprintRel].map(rel => digest(read(f, rel))), before)
}))

test('apply projects the lifecycle in one two-file commit and keeps every other Plan field', () => withFixture({ parent: 'backlog' }, f => {
  const before = frontmatter(read(f, planRel))
  const r = apply(f)
  assert.equal(r.code, 0, JSON.stringify(r.json)); assert.equal(r.json.status, 'APPLIED')
  assert.equal(git(f.root, 'log', '-1', '--format=%s'), 'chore(lifecycle): move story 9.1 backlog to in-progress')
  assert.deepEqual(git(f.root, 'show', '--pretty=format:', '--name-only', 'HEAD').split(/\r?\n/).filter(Boolean).sort(), [planRel, sprintRel].sort())
  assert.equal(git(f.root, 'status', '--porcelain'), '')
  assert.match(read(f, sprintRel), /9-1-fixture: in-progress/); assert.match(read(f, sprintRel), /epic-9: in-progress/)
  const after = frontmatter(read(f, planRel))
  assert.equal(after.lifecycle_snapshot, 'in-progress'); assert.deepEqual(after.blockers, []); assert.equal(after.consistency_note, undefined)
  assert.deepEqual(after.next_action, { kind: 'verify_slice', target: 'A' })
  assert.equal(after.human_approval, undefined)
  for (const key of ['lifecycle_snapshot', 'consistency_note', 'blockers', 'next_action']) { delete before[key]; delete after[key] }
  assert.deepEqual(after, before)
}))

test('in-progress to review needs complete gates and uses the canonical message', () => withFixture({ sprint: 'in-progress', blocker: false, execution: 'review' }, f => {
  assert.equal(run(f, 'check', 'in-progress', 'review', ['--next-action', 'request_gate:story']).code, 2)
  gateReady(f)
  const r = apply(f, 'in-progress', 'review', [], {}, 'request_gate:story')
  assert.equal(r.code, 0, JSON.stringify(r.json))
  assert.equal(git(f.root, 'log', '-1', '--format=%s'), 'chore(lifecycle): move story 9.1 in-progress to review')
}))

test('review to done is refused, with or without human approval, and nothing is written', () => withFixture({ sprint: 'review', blocker: false, execution: 'complete' }, f => {
  gateReady(f)
  let r = run(f, 'check', 'review', 'done', ['--next-action', 'finalize_story:story'])
  assert.equal(r.code, 4, JSON.stringify(r.json)); assert.ok(r.json.reasons.includes('COMPLETE_STORY_REQUIRES_EXPLICIT_APPROVAL'))
  edit(f, planRel, 'next_action:\n', `human_approval:\n  approved_by: Person\n  approved_at: 2026-09-24\n  approved_commit: ${f.checkpoint}\nnext_action:\n`); recommit(f)
  const head = f.head
  r = apply(f, 'review', 'done', [], {}, 'finalize_story:story')
  assert.equal(r.code, 4, JSON.stringify(r.json)); assert.equal(git(f.root, 'rev-parse', 'HEAD'), head)
  assert.match(read(f, sprintRel), /9-1-fixture: review/)
}))

test('apply never writes or alters human_approval', () => withFixture({}, f => {
  edit(f, planRel, 'next_action:\n', `human_approval:\n  approved_by: Person\n  approved_at: 2026-09-24\n  approved_commit: ${f.checkpoint}\nnext_action:\n`); recommit(f)
  const approval = frontmatter(read(f, planRel)).human_approval
  assert.equal(apply(f).code, 0)
  assert.deepEqual(frontmatter(read(f, planRel)).human_approval, approval)
}))

test('same state is NO_CHANGE and a repeated apply neither commits nor edits', () => withFixture({}, f => {
  assert.equal(apply(f, 'backlog', 'backlog').json.status, 'NO_CHANGE'); assert.equal(git(f.root, 'rev-parse', 'HEAD'), f.head)
  assert.equal(apply(f).json.status, 'APPLIED')
  f.head = git(f.root, 'rev-parse', 'HEAD')
  const again = apply(f)
  assert.equal(again.code, 3, JSON.stringify(again.json)); assert.equal(git(f.root, 'rev-parse', 'HEAD'), f.head)
  assert.equal(git(f.root, 'status', '--porcelain'), '')
}))

test('unsupported, unknown and missing inputs are refused', () => {
  withFixture({ sprint: 'in-progress' }, f => assert.equal(run(f, 'check', 'in-progress', 'backlog').code, 4))
  withFixture({ sprint: 'done' }, f => assert.equal(run(f, 'check', 'done', 'review').code, 5))
  withFixture({}, f => {
    assert.equal(run(f, 'check', 'nonsense', 'review').code, 5)
    assert.equal(run(f, 'check', 'backlog', 'in-progress', ['--next-action', 'unknown:A']).code, 5)
    rmSync(path.join(f.root, planRel)); assert.equal(run(f, 'check', 'backlog', 'in-progress').code, 5)
  })
})

test('stale HEAD, plan hash or sprint hash is refused', () => withFixture({}, f => {
  const plan = digest(read(f, planRel)), sprint = digest(read(f, sprintRel))
  const hashed = (p, s) => run(f, 'apply', 'backlog', 'in-progress', ['--expected-plan-sha256', p, '--expected-sprint-sha256', s, '--next-action', 'verify_slice:A'])
  assert.equal(hashed('0'.repeat(64), sprint).code, 3); assert.equal(hashed(plan, '0'.repeat(64)).code, 3)
  f.head = '0'.repeat(40); assert.equal(run(f, 'check', 'backlog', 'in-progress').code, 3)
}))

test('drift between Plan and sprint is classified as a conflict without mutation', () => withFixture({}, f => {
  edit(f, sprintRel, '9-1-fixture: backlog', '9-1-fixture: in-progress')
  const r = run(f, 'check', 'backlog', 'in-progress'); assert.equal(r.code, 3); assert.equal(r.json.recoveryClassification, 'PARTIAL_SPRINT_ONLY')
  assert.match(read(f, sprintRel), /9-1-fixture: in-progress/)
}))

test('guards: stale source digest, active V3 pointer, dirty index, unrelated change, parent done, product blocker', () => {
  withFixture({}, f => { edit(f, 'docs/product/epics.md', 'Done.', 'Changed.'); assert.equal(run(f, 'check', 'backlog', 'in-progress').code, 2) })
  withFixture({}, f => {
    writeFileSync(path.join(f.root, '.agent-state/active-run.json'), JSON.stringify({ schemaVersion: 1, activeRunId: 'run', storyId: '9.1', status: 'ACTIVE' }))
    assert.equal(run(f, 'check', 'backlog', 'in-progress').code, 2)
  })
  withFixture({}, f => { writeFileSync(path.join(f.root, 'seed.txt'), 'dirty'); git(f.root, 'add', 'seed.txt'); assert.equal(run(f, 'check', 'backlog', 'in-progress').code, 2) })
  withFixture({}, f => { writeFileSync(path.join(f.root, 'seed.txt'), 'dirty'); assert.equal(run(f, 'check', 'backlog', 'in-progress').code, 2) })
  withFixture({ parent: 'done' }, f => assert.equal(run(f, 'check', 'backlog', 'in-progress').code, 4))
  withFixture({}, f => {
    edit(f, planRel, 'id: lifecycle-backlog-conflict', 'id: product-blocker'); edit(f, planRel, 'reference: lifecycle-backlog-conflict', 'reference: product-blocker'); recommit(f)
    assert.equal(run(f, 'check', 'backlog', 'in-progress').code, 2)
  })
})

test('a foreign lifecycle lock blocks apply and is left intact', () => withFixture({}, f => {
  const locations = lifecyclePaths(f.root, f.storyId)
  mkdirSync(locations.directory, { recursive: true })
  const foreign = JSON.stringify({ transaction_id: 'other', story_id: f.storyId }) + '\n'
  writeFileSync(locations.lockPath, foreign)
  const r = apply(f)
  assert.equal(r.code, 3, JSON.stringify(r.json)); assert.ok(r.json.reasons.includes('LIFECYCLE_SCOPE_LOCKED'))
  assert.equal(readFileSync(locations.lockPath, 'utf8'), foreign)
}))

test('a failed commit keeps both written files, the lock and the journal for recovery', () => withFixture({}, f => {
  mkdirSync(path.join(f.root, '.githooks')); writeFileSync(path.join(f.root, '.githooks/pre-commit'), '#!/bin/sh\nexit 1\n'); chmodSync(path.join(f.root, '.githooks/pre-commit'), 0o755)
  git(f.root, 'config', 'core.hooksPath', '.githooks')
  const r = apply(f)
  assert.equal(r.code, 6, JSON.stringify(r.json)); assert.equal(r.json.recoveryClassification, 'BOTH_TARGETS_UNCOMMITTED')
  assert.ok(existsSync(r.json.lifecycle_transaction.journal_path)); assert.ok(existsSync(r.json.lifecycle_transaction.lock_path))
  assert.equal(run(f, 'check', 'backlog', 'in-progress').json.recoveryClassification, 'BOTH_TARGETS_UNCOMMITTED')
}))

test('an unrelated untracked file is never staged', () => withFixture({}, f => {
  writeFileSync(path.join(f.root, 'untracked.txt'), 'unrelated')
  assert.equal(apply(f).code, 0)
  assert.equal(git(f.root, 'ls-files', 'untracked.txt'), '')
}))

import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { inspectStart, applyStart } from './start-story.mjs'
import { CHAIN_AUTHORIZATION_PATH } from './v4-chain-authorization.mjs'
import { SPRINT, git, fixture } from './start-story-fixture.mjs'

// Night chain C2: chain mode of start-story. Chain state lives in the common git directory, as the registry keeps it.
function chainFixture(t, { claim = true, provisional = {}, chainBranch = 'tip' } = {}) {
  const f = fixture(t)
  const first = f.head
  f.write(CHAIN_AUTHORIZATION_PATH, JSON.stringify({ schema_version: 1, chain_id: 'night-1', approver_type: 'human', approved_at: '2026-01-01T00:00:00Z',
    expires_at: '2999-01-01T00:00:00Z', forbidden_review_flags: [], stories: [{ id: '9.1', sprint_key: '9-1-fresh', plan_normative_digest: f.plan.story.normative_digest }] }))
  f.write(SPRINT, f.read(SPRINT).replace('8-1-prerequisite: done', '8-1-prerequisite: review'))
  const head = f.commit()
  if (chainBranch === 'tip') git(f.root, 'branch', 'chain', head)
  if (chainBranch === 'stale') git(f.root, 'branch', 'chain', first)
  const common = path.join(f.root, '.git/noteflow-v4-runs')
  if (claim) f.write('.git/noteflow-v4-runs/stories/9.1.json', JSON.stringify({ chain: { chainId: 'night-1', chainBaseCommit: head } }))
  if (provisional) {
    f.write('.git/noteflow-v4-runs/provisional/8.1.json', JSON.stringify({ schemaVersion: 1, storyId: '8.1', state: 'PROVISIONAL_DONE',
      chain_id: 'night-1', chain_merge_commit: first, ...provisional }))
  }
  return { ...f, head, first, common }
}

test('chain mode accepts a dependency that is PROVISIONAL_DONE on the same chain and starts the Story', t => {
  const f = chainFixture(t)
  const preview = inspectStart(f.root, '9.1', f.head, { chain: true })
  assert.equal(preview.status, 'READY', JSON.stringify(preview))
  const started = applyStart(f.root, '9.1', f.head, preview.fingerprint, { chain: true })
  assert.equal(started.status, 'STARTED', JSON.stringify(started))
})

test('without chain mode a review dependency stays DEPENDENCIES_NOT_DONE', t => {
  const f = chainFixture(t)
  const result = inspectStart(f.root, '9.1', f.head)
  assert.equal(result.status, 'BLOCKED')
  assert.deepEqual(result.reasons, ['DEPENDENCIES_NOT_DONE'])
})

test('chain mode refuses a provisional dependency of another chain, a non-ancestor merge commit, or no record', t => {
  const other = chainFixture(t, { provisional: { chain_id: 'night-2' } })
  assert.deepEqual(inspectStart(other.root, '9.1', other.head, { chain: true }).reasons, ['DEPENDENCIES_NOT_DONE'])
  const missing = chainFixture(t, { provisional: null })
  assert.deepEqual(inspectStart(missing.root, '9.1', missing.head, { chain: true }).reasons, ['DEPENDENCIES_NOT_DONE'])
  const stray = chainFixture(t)
  git(stray.root, 'checkout', '-q', '-b', 'side', stray.first)
  stray.write('side.txt', 'x\n')
  git(stray.root, 'add', '.'); git(stray.root, 'commit', '-qm', 'side')
  const sideCommit = git(stray.root, 'rev-parse', 'HEAD')
  git(stray.root, 'checkout', '-q', '-')
  stray.write('.git/noteflow-v4-runs/provisional/8.1.json', JSON.stringify({ schemaVersion: 1, storyId: '8.1', state: 'PROVISIONAL_DONE', chain_id: 'night-1', chain_merge_commit: sideCommit }))
  assert.deepEqual(inspectStart(stray.root, '9.1', stray.head, { chain: true }).reasons, ['DEPENDENCIES_NOT_DONE'])
})

test('chain mode needs the claim to record this base commit and a covering authorization', t => {
  const unclaimed = chainFixture(t, { claim: false })
  assert.deepEqual(inspectStart(unclaimed.root, '9.1', unclaimed.head, { chain: true }).reasons, ['CHAIN_NOT_COVERED', 'DEPENDENCIES_NOT_DONE'])
  const wrongBase = chainFixture(t)
  wrongBase.write('.git/noteflow-v4-runs/stories/9.1.json', JSON.stringify({ chain: { chainId: 'night-1', chainBaseCommit: wrongBase.first } }))
  assert.ok(inspectStart(wrongBase.root, '9.1', wrongBase.head, { chain: true }).reasons.includes('CHAIN_NOT_COVERED'))
})

test('chain mode requires the chain branch and a Story created from its tip', t => {
  const none = chainFixture(t, { chainBranch: null })
  assert.ok(inspectStart(none.root, '9.1', none.head, { chain: true }).reasons.includes('CHAIN_BRANCH_MISSING'))
  const ahead = chainFixture(t)
  ahead.write('later.txt', 'x\n')
  git(ahead.root, 'checkout', '-q', '-b', 'chain-next')
  git(ahead.root, 'add', '.'); git(ahead.root, 'commit', '-qm', 'later')
  git(ahead.root, 'branch', '-f', 'chain', 'chain-next')
  git(ahead.root, 'checkout', '-q', '-')
  assert.ok(inspectStart(ahead.root, '9.1', ahead.head, { chain: true }).reasons.includes('CHAIN_BASE_NOT_CHAIN_TIP'))
})

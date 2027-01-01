import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { authorizeChain } from './v4-chain.mjs'
import { CHAIN_AUTHORIZATION_PATH, loadChainAuthorization, validateChainAuthorization } from './v4-chain-authorization.mjs'
import { git, fixture } from './start-story-fixture.mjs'

// Night chain C4a: the owner operation that creates the chain branch and worktree and commits the authorization.
const script = fileURLToPath(new URL('./v4-chain.mjs', import.meta.url))

function setup(t) {
  const f = fixture(t)
  git(f.root, 'branch', '-M', 'develop')
  const holder = mkdtempSync(path.join(tmpdir(), 'v4-chain-wt-'))
  t.after(() => { spawnSync('git', ['worktree', 'prune'], { cwd: f.root }); rmSync(holder, { recursive: true, force: true }) })
  return { ...f, worktree: path.join(holder, 'chain'), holder }
}
const queue = (...ids) => ({ stories: ids.map(id => ({ id })) })

test('authorize creates the chain branch and worktree and commits the authorization on chain only', t => {
  const f = setup(t)
  const developBefore = git(f.root, 'rev-parse', 'develop')
  const result = authorizeChain(f.root, { queue: { chain_id: 'night-1', stories: [{ id: '9.1', budgets: { max_rework_per_slice: 2 } }] }, worktree: f.worktree, now: new Date('2026-12-12T20:00:00Z') })
  assert.equal(result.status, 'AUTHORIZED', JSON.stringify(result))
  assert.equal(result.createdBranch, true)
  assert.equal(result.createdWorktree, true)
  assert.equal(result.chainId, 'night-1')
  assert.equal(result.expiresAt, '2026-12-19T20:00:00.000Z')
  assert.equal(git(f.root, 'rev-parse', 'chain'), result.commit)
  assert.equal(git(f.root, 'log', '-1', '--format=%s', 'chain'), 'chore(chain): authorize night-1')
  assert.equal(git(f.root, 'rev-parse', 'chain~1'), developBefore)
  assert.equal(git(f.root, 'rev-parse', 'develop'), developBefore)
  assert.equal(git(f.root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'develop')
  assert.equal(git(f.root, 'status', '--porcelain'), '')
  assert.equal(existsSync(path.join(f.root, CHAIN_AUTHORIZATION_PATH)), false)
  assert.equal(git(f.root, 'diff', '--name-only', 'develop', 'chain'), CHAIN_AUTHORIZATION_PATH)
  const loaded = loadChainAuthorization(f.worktree, 'HEAD')
  assert.equal(loaded.status, 'VALID')
  const auth = JSON.parse(readFileSync(path.join(f.worktree, CHAIN_AUTHORIZATION_PATH), 'utf8'))
  assert.equal(validateChainAuthorization(auth).status, 'VALID')
  assert.equal(auth.approver_type, 'human')
  assert.deepEqual(auth.forbidden_review_flags, [])
  assert.deepEqual(auth.stories, [{ id: '9.1', sprint_key: '9-1-fresh', plan_normative_digest: f.plan.story.normative_digest,
    budgets: { max_rework_per_slice: 2, max_minutes_per_slice: 120, max_extension_minutes_per_slice: 120 } }])
})

test('authorize stores the chosen expiry and forbidden flags and reuses the chain worktree', t => {
  const f = setup(t)
  const first = authorizeChain(f.root, { queue: queue('9.1'), worktree: f.worktree, forbiddenFlags: ['security', ' auth '] })
  assert.equal(first.status, 'AUTHORIZED', JSON.stringify(first))
  assert.deepEqual(first.forbiddenReviewFlags, ['SECURITY', 'AUTH'])
  const again = authorizeChain(f.root, { queue: queue('9.1'), worktree: path.join(f.holder, 'other'), expires: '2999-01-01T00:00:00Z' })
  assert.equal(again.status, 'AUTHORIZED', JSON.stringify(again))
  assert.equal(again.createdWorktree, false)
  assert.equal(again.createdBranch, false)
  assert.equal(path.resolve(again.worktree), path.resolve(f.worktree))
  assert.equal(again.replaced, true)
  assert.equal(again.chainId, first.chainId)
  assert.equal(JSON.parse(readFileSync(path.join(f.worktree, CHAIN_AUTHORIZATION_PATH), 'utf8')).expires_at, '2999-01-01T00:00:00Z')
  assert.equal(git(f.root, 'rev-list', '--count', 'develop..chain'), '2')
})

test('re-authorize keeps the chain id and replaces the file with the new queue', t => {
  const f = setup(t)
  const first = authorizeChain(f.root, { queue: { chain_id: 'night-1', stories: [{ id: '9.1' }] }, worktree: f.worktree })
  assert.equal(first.status, 'AUTHORIZED', JSON.stringify(first))
  const mismatch = authorizeChain(f.root, { queue: { chain_id: 'night-2', stories: [{ id: '9.1' }] }, worktree: f.worktree })
  assert.deepEqual([mismatch.status, mismatch.reasons], ['INVALID', ['CHAIN_ID_MISMATCH']])
  const second = authorizeChain(f.root, { queue: { stories: [{ id: '9.1', budgets: { max_minutes_per_slice: 30, max_slices: 1 } }] }, worktree: f.worktree })
  assert.equal(second.status, 'AUTHORIZED', JSON.stringify(second))
  assert.equal(second.chainId, 'night-1')
  assert.equal(second.replaced, true)
  const auth = JSON.parse(readFileSync(path.join(f.worktree, CHAIN_AUTHORIZATION_PATH), 'utf8'))
  assert.deepEqual(auth.stories[0].budgets, { max_slices: 1, max_rework_per_slice: 3, max_minutes_per_slice: 30, max_extension_minutes_per_slice: 120 })
  assert.equal(git(f.root, 'rev-parse', 'chain~1'), first.commit)
})

test('authorize refuses unknown, duplicate, not READY and invalid-budget Stories and leaves nothing behind', t => {
  const f = setup(t)
  const leftovers = () => git(f.root, 'branch', '--list', 'chain') + (existsSync(f.worktree) ? 'worktree' : '')
  const unknown = authorizeChain(f.root, { queue: queue('9.1', '9.2'), worktree: f.worktree })
  assert.deepEqual([unknown.status, unknown.reasons, unknown.story], ['INVALID', ['STORY_UNKNOWN'], '9.2'])
  const bad = authorizeChain(f.root, { queue: { stories: [{ id: '9.1', budgets: { max_rework_per_slice: 9 } }] }, worktree: f.worktree })
  assert.equal(bad.status, 'INVALID', JSON.stringify(bad))
  f.plan.slices = []
  f.save(); f.commit()
  const notReady = authorizeChain(f.root, { queue: queue('9.1'), worktree: f.worktree })
  assert.deepEqual([notReady.status, notReady.reasons, notReady.story], ['BLOCKED', ['PLAN_NOT_READY'], '9.1'])
  assert.equal(leftovers(), '')
  const queueFile = path.join(f.holder, 'queue.json')
  writeFileSync(queueFile, JSON.stringify(queue('9.1', '9.1')))
  const run = spawnSync(process.execPath, [script, 'authorize', '--queue', queueFile, '--worktree', f.worktree], { cwd: f.root, encoding: 'utf8' })
  assert.equal(run.status, 1)
  assert.deepEqual(JSON.parse(run.stdout).reasons, ['QUEUE_STORY_DUPLICATE'])
  assert.equal(leftovers(), '')
})

test('authorize refuses a dirty existing chain worktree and a bad expiry', t => {
  const f = setup(t)
  assert.equal(authorizeChain(f.root, { queue: queue('9.1'), worktree: f.worktree }).status, 'AUTHORIZED')
  writeFileSync(path.join(f.worktree, 'stray.txt'), 'x\n')
  assert.deepEqual(authorizeChain(f.root, { queue: queue('9.1') }).reasons, ['CHAIN_WORKTREE_DIRTY'])
  rmSync(path.join(f.worktree, 'stray.txt'))
  assert.deepEqual(authorizeChain(f.root, { queue: queue('9.1'), expires: '2020-01-01T00:00:00Z' }).reasons, ['EXPIRES_INVALID'])
})

test('the CLI prints the commit and a summary', t => {
  const f = setup(t)
  const queueFile = path.join(f.holder, 'queue.json')
  writeFileSync(queueFile, JSON.stringify(queue('9.1')))
  const run = spawnSync(process.execPath, [script, 'authorize', '--queue', queueFile, '--worktree', f.worktree, '--forbidden-flags', 'SECURITY'], { cwd: f.root, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stdout + run.stderr)
  const result = JSON.parse(run.stdout)
  assert.equal(result.commit, git(f.root, 'rev-parse', 'chain'))
  assert.match(run.stderr, /1 Stories authorized on chain/)
  assert.equal(spawnSync(process.execPath, [script, 'authorize'], { cwd: f.root, encoding: 'utf8' }).status, 1)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mergeSprintStatusLines, promoteChain, recordComplete, rejectStory, revokeChain } from './v4-chain.mjs'
import { CHAIN_AUTHORIZATION_PATH, CHAIN_REVOCATIONS_PATH, loadChainCoverage, readAnyProvisionalRecord, readChainRevocations } from './v4-chain-authorization.mjs'

// Night chain C5: record-complete, promote, reject and revoke on a temporary repository with a real chain worktree.
const script = fileURLToPath(new URL('./v4-chain.mjs', import.meta.url))
const SPRINT = '_bmad-output/implementation-artifacts/sprint-status.yaml'
const plan = id => `_bmad-output/implementation-artifacts/story-${id.replace('.', '-')}-plan.md`
const key = id => `${id.replace('.', '-')}-s`

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true })
  assert.equal(result.status, 0, `${args.join(' ')}: ${result.stderr}`)
  return result.stdout.trim()
}
const write = (cwd, file, text) => { mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true }); writeFileSync(path.join(cwd, file), text) }
// `adjacent` writes the keys on consecutive lines, as the real sprint-status.yaml does (git then sees neighbouring edits as one conflict).
const sprint = (states, adjacent = false) =>
  `development_status:\n  # keys\n${Object.entries(states).map(([id, state]) => `  ${key(id)}: ${state}\n${adjacent ? '' : `  # sep ${id}\n`}`).join('')}`
const planText = (id, deps = []) => `---\nsprint_key: "${key(id)}"\nreadiness:\n  dependency_sprint_keys: [${deps.map(dep => `"${key(dep)}"`).join(', ')}]\n---\n`

// develop with Plans for the Stories; branch `chain` (own worktree) carrying the authorization.
function setup(t, stories = { '9.1': [], '9.2': ['9.1'], '9.3': [] }, { adjacent = false } = {}) {
  const holder = mkdtempSync(path.join(tmpdir(), 'v4-chain-c5-'))
  const root = path.join(holder, 'main')
  mkdirSync(root)
  t.after(() => { spawnSync('git', ['worktree', 'prune'], { cwd: root }); rmSync(holder, { recursive: true, force: true }) })
  git(root, 'init', '-q', '-b', 'develop')
  for (const [name, value] of [['user.name', 'Test'], ['user.email', 'test@example.invalid'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) git(root, 'config', name, value)
  const ids = Object.keys(stories)
  write(root, SPRINT, sprint(Object.fromEntries(ids.map(id => [id, 'backlog'])), adjacent))
  for (const id of ids) write(root, plan(id), planText(id, stories[id]))
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base')
  const worktree = path.join(holder, 'chain')
  git(root, 'worktree', 'add', '-q', '-b', 'chain', worktree, 'develop')
  write(worktree, CHAIN_AUTHORIZATION_PATH, JSON.stringify({ schema_version: 1, chain_id: 'night-1', approver_type: 'human', approved_at: '2026-01-01T00:00:00Z',
    expires_at: '2999-01-01T00:00:00Z', forbidden_review_flags: [], stories: ids.map(id => ({ id, sprint_key: key(id), plan_normative_digest: `d${id}` })) }))
  git(worktree, 'add', '-A'); git(worktree, 'commit', '-qm', 'authorize chain')
  const common = path.resolve(root, git(root, 'rev-parse', '--git-common-dir'))
  const records = path.join(common, 'noteflow-v4-runs', 'provisional')
  mkdirSync(records, { recursive: true })
  const setState = (id, state) => {
    const file = path.join(worktree, SPRINT)
    writeFileSync(file, readFileSync(file, 'utf8').replace(new RegExp(`(${key(id)}): \\S+`), `$1: ${state}`))
  }
  // A Story the driver finished: branch from the chain tip, merged --no-ff into chain, provisional record written.
  const finish = id => {
    const branch = `feature/story-${id.replace('.', '-')}-x`
    git(root, 'branch', branch, 'chain')
    const dir = path.join(holder, `story-${id}`)
    git(root, 'worktree', 'add', '-q', dir, branch)
    write(dir, `s${id}.txt`, 'work\n')
    const text = readFileSync(path.join(dir, SPRINT), 'utf8')
    writeFileSync(path.join(dir, SPRINT), text.replace(new RegExp(`(${key(id)}): \\S+`), '$1: review'))
    git(dir, 'add', '-A'); git(dir, 'commit', '-qm', `story ${id}`)
    const finalCommit = git(dir, 'rev-parse', 'HEAD')
    git(worktree, 'merge', '--no-ff', '-q', '-m', `chore(chain): merge Story ${id}`, branch)
    const merge = git(worktree, 'rev-parse', 'HEAD')
    writeFileSync(path.join(records, `${id}.json`), JSON.stringify({ schemaVersion: 1, storyId: id, state: 'PROVISIONAL_DONE', chain_id: 'night-1',
      chainBaseCommit: 'x', chain_merge_commit: merge, story_final_commit: finalCommit, branch, markedAt: '2026-12-12T00:00:00Z' }))
    return { branch, dir, merge, finalCommit }
  }
  // The owner's morning: complete_story on the Story branch (sprint key becomes done in a new commit).
  const complete = (id, info) => {
    const file = path.join(info.dir, SPRINT)
    writeFileSync(file, readFileSync(file, 'utf8').replace(new RegExp(`(${key(id)}): \\S+`), '$1: done'))
    git(info.dir, 'add', '-A'); git(info.dir, 'commit', '-qm', `complete ${id}`)
  }
  return { root, holder, worktree, finish, complete, setState, record: id => readAnyProvisionalRecord(root, id), common }
}

const FIXED = new Date('2026-12-13T08:00:00Z')

test('record-complete merges the completion commit into chain --no-ff and marks the record COMPLETED', t => {
  const f = setup(t)
  const one = f.finish('9.1')
  assert.deepEqual(recordComplete(f.root, { storyId: '9.1' }).reasons, ['COMPLETION_COMMIT_MISSING'])
  f.complete('9.1', one)
  const dirty = path.join(f.worktree, 'stray.txt')
  writeFileSync(dirty, 'x')
  assert.deepEqual(recordComplete(f.root, { storyId: '9.1' }).reasons, ['CHAIN_WORKTREE_DIRTY'])
  rmSync(dirty)
  const result = recordComplete(f.root, { storyId: '9.1', now: FIXED })
  assert.equal(result.status, 'COMPLETED', JSON.stringify(result))
  assert.equal(git(f.worktree, 'rev-parse', 'HEAD'), result.completionMergeCommit)
  assert.equal(git(f.worktree, 'rev-list', '--parents', '-1', 'HEAD').split(' ').length, 3)
  assert.match(readFileSync(path.join(f.worktree, SPRINT), 'utf8'), /9-1-s: done/)
  const record = f.record('9.1')
  assert.equal(record.state, 'COMPLETED')
  assert.equal(record.completion_merge_commit, result.completionMergeCommit)
  assert.deepEqual(record.history.map(item => item.state), ['PROVISIONAL_DONE', 'COMPLETED'])
  const again = recordComplete(f.root, { storyId: '9.1' })
  assert.deepEqual([again.status, again.reasons], ['NONE', ['ALREADY_COMPLETED']])
  assert.deepEqual(recordComplete(f.root, { storyId: '9.2' }).reasons, ['NO_PROVISIONAL_RECORD'])
})

test('record-complete refuses a Story whose branch is not done and aborts on a merge conflict', t => {
  const f = setup(t)
  const one = f.finish('9.1')
  writeFileSync(path.join(one.dir, 'extra.txt'), 'x')
  git(one.dir, 'add', '-A'); git(one.dir, 'commit', '-qm', 'extra, not completed')
  assert.deepEqual(recordComplete(f.root, { storyId: '9.1' }).reasons, ['STORY_NOT_DONE_ON_BRANCH'])
  f.complete('9.1', one)
  write(f.worktree, 'extra.txt', 'different\n')
  git(f.worktree, 'add', '-A'); git(f.worktree, 'commit', '-qm', 'conflicting chain change')
  const tip = git(f.worktree, 'rev-parse', 'HEAD')
  const refused = recordComplete(f.root, { storyId: '9.1' })
  assert.deepEqual([refused.status, refused.reasons], ['BLOCKED', ['CHAIN_MERGE_CONFLICT']])
  assert.equal(git(f.worktree, 'rev-parse', 'HEAD'), tip)
  assert.equal(git(f.worktree, 'status', '--porcelain'), '')
  assert.equal(f.record('9.1').state, 'PROVISIONAL_DONE')
})

test('promote needs every earlier Story done, branches at the completion merge, pushes only that branch and opens the pull request', t => {
  const f = setup(t)
  const one = f.finish('9.1')
  const two = f.finish('9.3')
  const calls = []
  const push = (root, branch) => calls.push(['push', branch])
  const openPr = (root, args) => { calls.push(['pr', args]); return 'https://github.com/example/repo/pull/7' }
  const unknown = promoteChain(f.root, { through: '9.2', push, openPr })
  assert.deepEqual([unknown.status, unknown.reasons], ['BLOCKED', ['STORY_NOT_COMPLETED']])
  // Complete 9.1 first, then 9.3, so 9.3's completion merge comes after 9.1's.
  f.complete('9.1', one)
  const completedOne = recordComplete(f.root, { storyId: '9.1' })
  assert.equal(completedOne.status, 'COMPLETED', JSON.stringify(completedOne))
  f.complete('9.3', two)
  assert.equal(recordComplete(f.root, { storyId: '9.3' }).status, 'COMPLETED')
  // 9.2 sits in the authorization between them and is not done.
  const gap = promoteChain(f.root, { through: '9.3', push, openPr })
  assert.deepEqual([gap.status, gap.reasons, gap.story], ['BLOCKED', ['EARLIER_STORY_NOT_DONE'], '9.2'])
  assert.deepEqual(calls, [])
  assert.equal(git(f.root, 'branch', '--list', 'promote/*'), '')
  const ok = promoteChain(f.root, { through: '9.1', push, openPr })
  // 9.3's provisional merge lies below 9.1's completion, but 9.3 is COMPLETED by now, so 9.1 is promotable.
  assert.equal(ok.status, 'PROMOTED', JSON.stringify(ok))
  assert.equal(ok.branch, 'promote/9.1')
  assert.equal(ok.commit, completedOne.completionMergeCommit)
  assert.equal(git(f.root, 'rev-parse', 'promote/9.1'), completedOne.completionMergeCommit)
  assert.equal(ok.url, 'https://github.com/example/repo/pull/7')
  assert.deepEqual(calls[0], ['push', 'promote/9.1'])
  assert.equal(calls[1][1].base, 'develop')
  assert.equal(calls[1][1].branch, 'promote/9.1')
  assert.equal(calls[1][1].title, 'chain: promote through 9.1')
  assert.match(calls[1][1].body, /- Story 9\.1 \(9-1-s\)/)
  assert.equal(calls[1][1].body.split('\n').at(-1), '🤖 Generated with [Claude Code](https://claude.com/claude-code)')
  assert.equal(calls.length, 2)
  // Re-run after a failed push or pull request reuses the branch; an unrelated existing branch is refused.
  assert.equal(promoteChain(f.root, { through: '9.1', push, openPr }).status, 'PROMOTED')
  git(f.root, 'branch', '-f', 'promote/9.1', 'develop')
  assert.deepEqual(promoteChain(f.root, { through: '9.1', push, openPr }).reasons, ['PROMOTE_BRANCH_EXISTS_ELSEWHERE'])
  assert.deepEqual(promoteChain(f.root, { through: '9.9', push, openPr }).reasons, ['STORY_NOT_IN_CHAIN'])
})

test('promote refuses a target that would carry a Story that is only PROVISIONAL_DONE', t => {
  const f = setup(t)
  const one = f.finish('9.1')
  f.finish('9.3')
  f.complete('9.1', one)
  assert.equal(recordComplete(f.root, { storyId: '9.1' }).status, 'COMPLETED')
  const refused = promoteChain(f.root, { through: '9.1', push: () => assert.fail('no push'), openPr: () => assert.fail('no pr') })
  assert.deepEqual([refused.status, refused.reasons, refused.story], ['BLOCKED', ['UNFINISHED_STORY_BELOW_TARGET'], '9.3'])
  assert.equal(git(f.root, 'branch', '--list', 'promote/*'), '')
})

test('mergeSprintStatusLines takes each side\'s own key change and refuses a real conflict or a changed structure', () => {
  const base = 'development_status:\n  a-s: review\n  b-s: ready-for-dev\n  c-s: ready-for-dev\n'
  const ours = 'development_status:\n  a-s: review\n  b-s: done\n  c-s: done\n'
  const theirs = 'development_status:\n  a-s: done\n  b-s: ready-for-dev\n  c-s: ready-for-dev\n'
  assert.equal(mergeSprintStatusLines(base, ours, theirs), 'development_status:\n  a-s: done\n  b-s: done\n  c-s: done\n')
  assert.equal(mergeSprintStatusLines(base.replaceAll('\n', '\r\n'), ours.replaceAll('\n', '\r\n'), theirs.replaceAll('\n', '\r\n')),
    'development_status:\r\n  a-s: done\r\n  b-s: done\r\n  c-s: done\r\n')
  // Both sides changed the same key differently.
  assert.equal(mergeSprintStatusLines(base, ours, base.replace('b-s: ready-for-dev', 'b-s: review')), null)
  // A line the Story side changed is not a key line, or names a different key.
  assert.equal(mergeSprintStatusLines(base, ours, base.replace('development_status:', 'other:')), null)
  assert.equal(mergeSprintStatusLines(base, ours, base.replace('a-s: review', 'z-s: done')), null)
  // A line added or removed on either side.
  assert.equal(mergeSprintStatusLines(base, ours, theirs + '  d-s: backlog\n'), null)
  assert.equal(mergeSprintStatusLines(base, ours.replace('  c-s: done\n', ''), theirs), null)
})

test('completions out of chain order on adjacent sprint keys: record-complete merges sprint-status by line and promote targets the latest completion (Epic 5)', t => {
  const f = setup(t, { '9.1': [], '9.2': [], '9.3': [] }, { adjacent: true })
  const one = f.finish('9.1')
  const two = f.finish('9.2')
  const three = f.finish('9.3')
  // Morning: 9.2 and 9.3 complete first, 9.1 last. Each completion edits a key next to one the chain changed since.
  for (const [id, info] of [['9.2', two], ['9.3', three], ['9.1', one]]) {
    f.complete(id, info)
    const result = recordComplete(f.root, { storyId: id, now: FIXED })
    assert.equal(result.status, 'COMPLETED', `${id}: ${JSON.stringify(result)}`)
    assert.equal(result.merged, true)
    assert.equal(git(f.worktree, 'log', '-1', '--format=%B'), `chore(chain): complete Story ${id}`)
    assert.equal(git(f.worktree, 'rev-list', '--parents', '-1', 'HEAD').split(' ').length, 3)
    assert.equal(git(f.worktree, 'status', '--porcelain'), '')
  }
  assert.match(readFileSync(path.join(f.worktree, SPRINT), 'utf8'), /9-1-s: done\n {2}9-2-s: done\n {2}9-3-s: done\n/)
  const oneMerge = f.record('9.1').completion_merge_commit
  const calls = []
  const push = (root, branch) => calls.push(['push', branch])
  const openPr = (root, args) => { calls.push(['pr', args]); return 'https://github.com/example/repo/pull/8' }
  // Through the last Story: 9.3's own completion merge has 9.1 still in review, so the target is 9.1's later one.
  const all = promoteChain(f.root, { through: '9.3', push, openPr })
  assert.equal(all.status, 'PROMOTED', JSON.stringify(all))
  assert.deepEqual([all.commit, all.stories, all.carried], [oneMerge, ['9.1', '9.2', '9.3'], []])
  assert.equal(calls[1][1].title, 'chain: promote through 9.3')
  assert.match(calls[1][1].body, /the completion merge of Story 9\.1\./)
  // Through the first Story: 9.2 and 9.3 were completed below its completion merge and ride along, named in the PR.
  calls.length = 0
  const first = promoteChain(f.root, { through: '9.1', push, openPr })
  assert.equal(first.status, 'PROMOTED', JSON.stringify(first))
  assert.deepEqual([first.branch, first.commit, first.stories, first.carried], ['promote/9.1', oneMerge, ['9.1', '9.2', '9.3'], ['9.2', '9.3']])
  assert.equal(calls[1][1].title, 'chain: promote Stories 9.1, 9.2, 9.3')
  assert.match(calls[1][1].body, /- Story 9\.2 \(9-2-s\)\n- Story 9\.3 \(9-3-s\)\n\nStories 9\.2, 9\.3 come after 9\.1/)
})

test('record-complete still aborts when sprint-status conflicts on the same key', t => {
  const f = setup(t, { '9.1': [], '9.2': [] }, { adjacent: true })
  const one = f.finish('9.1')
  f.complete('9.1', one)
  // The chain moved 9.1's own key meanwhile (not something the driver does; stands in for any same-line conflict).
  f.setState('9.1', 'in-progress')
  git(f.worktree, 'add', '-A'); git(f.worktree, 'commit', '-qm', 'chain edits 9.1 key')
  const tip = git(f.worktree, 'rev-parse', 'HEAD')
  const refused = recordComplete(f.root, { storyId: '9.1' })
  assert.deepEqual([refused.status, refused.reasons], ['BLOCKED', ['CHAIN_MERGE_CONFLICT']])
  assert.equal(git(f.worktree, 'rev-parse', 'HEAD'), tip)
  assert.equal(git(f.worktree, 'status', '--porcelain'), '')
  assert.equal(f.record('9.1').state, 'PROVISIONAL_DONE')
})

test('reject reverts the Story and its dependents in reverse chain order and leaves independent Stories alone', t => {
  const f = setup(t)
  f.finish('9.1')
  f.finish('9.2')
  f.finish('9.3')
  const before = git(f.worktree, 'rev-parse', 'HEAD')
  const result = rejectStory(f.root, { storyId: '9.1', reason: 'wrong behaviour', now: FIXED })
  assert.equal(result.status, 'REJECTED', JSON.stringify(result))
  assert.deepEqual(result.redo, ['9.2'])
  assert.equal(result.revertCommits.length, 2)
  assert.equal(git(f.worktree, 'rev-list', '--count', `${before}..HEAD`), '2')
  assert.equal(git(f.worktree, 'log', '-2', '--format=%s').split('\n')[0], 'chain: reject Story 9.1 (wrong behaviour)')
  assert.equal(existsSync(path.join(f.worktree, 's9.1.txt')), false)
  assert.equal(existsSync(path.join(f.worktree, 's9.2.txt')), false)
  assert.equal(existsSync(path.join(f.worktree, 's9.3.txt')), true)
  assert.equal(git(f.worktree, 'status', '--porcelain'), '')
  assert.equal(f.record('9.1').state, 'REJECTED')
  assert.equal(f.record('9.1').reason, 'wrong behaviour')
  assert.equal(f.record('9.2').state, 'NEEDS_REDO')
  assert.equal(f.record('9.3').state, 'PROVISIONAL_DONE')
  assert.deepEqual(f.record('9.1').history.map(item => item.state), ['PROVISIONAL_DONE', 'REJECTED'])
  assert.deepEqual(result.cleanup.map(item => [item.story, item.branch]), [['9.2', 'feature/story-9-2-x'], ['9.1', 'feature/story-9-1-x']])
  assert.match(readFileSync(path.join(f.worktree, SPRINT), 'utf8'), /9-1-s: backlog/)
  assert.match(readFileSync(path.join(f.worktree, SPRINT), 'utf8'), /9-3-s: review/)
  assert.deepEqual(rejectStory(f.root, { storyId: '9.1' }).reasons, ['STORY_NOT_PROVISIONAL_DONE'])
})

test('reject refuses on a revert conflict and restores the chain tip and records', t => {
  const f = setup(t)
  f.finish('9.1')
  f.finish('9.2')
  write(f.worktree, 's9.1.txt', 'changed later\n')
  git(f.worktree, 'add', '-A'); git(f.worktree, 'commit', '-qm', 'later change on the same file')
  const tip = git(f.worktree, 'rev-parse', 'HEAD')
  const result = rejectStory(f.root, { storyId: '9.1' })
  assert.deepEqual([result.status, result.reasons, result.story], ['BLOCKED', ['REVERT_CONFLICT'], '9.1'])
  assert.equal(git(f.worktree, 'rev-parse', 'HEAD'), tip)
  assert.equal(git(f.worktree, 'status', '--porcelain'), '')
  assert.equal(f.record('9.1').state, 'PROVISIONAL_DONE')
  assert.equal(f.record('9.2').state, 'PROVISIONAL_DONE')
  assert.equal(existsSync(path.join(f.worktree, 's9.2.txt')), true)
})

test('reject refuses a completed Story and a completed dependent', t => {
  const f = setup(t)
  const one = f.finish('9.1')
  const two = f.finish('9.2')
  f.complete('9.2', two)
  assert.equal(recordComplete(f.root, { storyId: '9.2' }).status, 'COMPLETED')
  assert.deepEqual(rejectStory(f.root, { storyId: '9.1' }).reasons, ['DEPENDENT_ALREADY_COMPLETED'])
  assert.deepEqual(rejectStory(f.root, { storyId: '9.2' }).reasons, ['STORY_ALREADY_COMPLETED'])
  assert.equal(f.record('9.1').state, 'PROVISIONAL_DONE')
  assert.ok(one)
})

test('revoke commits a Story or whole-chain revocation on chain and coverage reads it from the chain tip', t => {
  const f = setup(t)
  const base = git(f.worktree, 'rev-parse', 'HEAD')
  const covered = () => loadChainCoverage(f.worktree, '9.1', 'd9.1', { chainBaseCommit: base, now: new Date('2026-06-01T00:00:00Z') })
  assert.equal(covered().covered, true)
  const story = revokeChain(f.root, { storyId: '9.1', reason: 'bad idea', now: FIXED })
  assert.equal(story.status, 'REVOKED', JSON.stringify(story))
  assert.equal(git(f.worktree, 'status', '--porcelain'), '')
  assert.equal(git(f.worktree, 'log', '-1', '--format=%s'), 'chore(chain): revoke Story 9.1')
  const after = loadChainCoverage(f.worktree, '9.1', 'd9.1', { chainBaseCommit: base, now: new Date('2026-06-01T00:00:00Z') })
  assert.equal(after.covered, false)
  assert.ok(after.reasons.includes('CHAIN_REVOKED'), JSON.stringify(after))
  // Another Story stays covered; the same Story seen from a worktree that never merged the revocation is revoked too.
  assert.equal(loadChainCoverage(f.worktree, '9.2', 'd9.2', { chainBaseCommit: base, now: new Date('2026-06-01T00:00:00Z') }).covered, true)
  const detached = path.join(f.holder, 'story')
  git(f.root, 'worktree', 'add', '-q', '--detach', detached, base)
  assert.equal(loadChainCoverage(detached, '9.1', 'd9.1', { chainBaseCommit: base, now: new Date('2026-06-01T00:00:00Z') }).covered, false)
  assert.deepEqual(revokeChain(f.root, { storyId: '9.1' }).reasons, ['ALREADY_REVOKED'])
  assert.deepEqual(revokeChain(f.root, { storyId: '9.8' }).reasons, ['STORY_NOT_IN_CHAIN'])
  const whole = revokeChain(f.root, { reason: 'stop everything', now: FIXED })
  assert.equal(whole.status, 'REVOKED')
  assert.equal(whole.scope, 'CHAIN')
  assert.equal(loadChainCoverage(f.worktree, '9.2', 'd9.2', { chainBaseCommit: base, now: new Date('2026-06-01T00:00:00Z') }).covered, false)
  const file = JSON.parse(readFileSync(path.join(f.worktree, CHAIN_REVOCATIONS_PATH), 'utf8'))
  assert.equal(file.chain_id, 'night-1')
  assert.equal(file.stories.length, 1)
  assert.equal(file.chain.reason, 'stop everything')
})

test('a revocation older than the authorization or for another chain does not apply, and an unreadable file revokes everything', t => {
  const f = setup(t)
  const base = git(f.worktree, 'rev-parse', 'HEAD')
  const coverage = () => loadChainCoverage(f.worktree, '9.1', 'd9.1', { chainBaseCommit: base, now: new Date('2026-06-01T00:00:00Z') })
  const commit = text => { write(f.worktree, CHAIN_REVOCATIONS_PATH, text); git(f.worktree, 'add', '-A'); git(f.worktree, 'commit', '-qm', 'revocations') }
  commit(JSON.stringify({ schema_version: 1, chain_id: 'night-1', chain: { at: '2025-01-01T00:00:00Z' }, stories: [] }))
  assert.equal(coverage().covered, true)
  commit(JSON.stringify({ schema_version: 1, chain_id: 'other', chain: { at: '2026-05-01T00:00:00Z' }, stories: [] }))
  assert.equal(coverage().covered, true)
  commit('{ not json')
  assert.equal(readChainRevocations(f.worktree).status, 'INVALID')
  const broken = coverage()
  assert.equal(broken.covered, false)
  assert.ok(broken.reasons.includes('CHAIN_REVOKED') && broken.reasons.includes('CHAIN_REVOCATIONS_INVALID'))
})

test('the CLI dispatches record-complete, promote, reject and revoke and rejects bad usage', t => {
  const f = setup(t)
  const run = (...args) => {
    const result = spawnSync(process.execPath, [script, ...args], { cwd: f.root, encoding: 'utf8' })
    return { code: result.status, json: JSON.parse(result.stdout) }
  }
  for (const args of [[], ['promote'], ['promote', '--through'], ['reject'], ['record-complete'], ['revoke', '--bogus', 'x'], ['frobnicate']]) {
    const result = run(...args)
    assert.deepEqual([result.code, result.json.reasons], [1, ['CHAIN_USAGE']], args.join(' '))
  }
  const revoked = run('revoke', '9.2', '--reason', 'no')
  assert.deepEqual([revoked.code, revoked.json.status], [0, 'REVOKED'])
  assert.deepEqual(run('reject', '9.1').json.reasons, ['NO_PROVISIONAL_RECORD'])
  assert.deepEqual(run('promote', '--through', '9.1').json.reasons, ['STORY_NOT_COMPLETED'])
  assert.deepEqual(run('record-complete', '9.1').json.reasons, ['NO_PROVISIONAL_RECORD'])
})

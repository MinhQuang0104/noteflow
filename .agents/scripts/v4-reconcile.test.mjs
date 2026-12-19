import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { MAX_WORKER_RESTARTS, WORKER_GRACE_MS, classifyStory, judgeWorker } from './v4-reconcile.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const NOW = new Date('2026-12-19T12:00:00Z')
const minutesAgo = n => new Date(NOW.getTime() - n * 60000).toISOString()
const PLAN = '_bmad-output/implementation-artifacts/story-9-1-plan.md'

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true })
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`)
  return result.stdout.trim()
}

// A throwaway Story worktree whose Plan has slice A (`executor`) over backend/app/F1.php, next action implement_slice.
function fixture(t, { executor = 'lead', flags = '[]' } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'reconcile-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  git(dir, 'init', '-q', '-b', 'main')
  for (const [key, value] of [['user.name', 'T'], ['user.email', 't@example.invalid'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git(dir, 'config', key, value)
  const write = (relative, text) => { mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true }); writeFileSync(path.join(dir, relative), text) }
  write(PLAN, `---\nschema_version: 2\nstory_id: "9.1"\nsprint_key: 9-1-x\nrisk:\n  level: LOW\n  flags: ${flags}\ncurrent_slice: A\nslices:\n  - id: A\n    status: pending\n${executor === 'lead' ? '' : `    executor: ${executor}\n`}    scope:\n      paths: [backend/app/F1.php, frontend/src/]\nnext_action:\n  kind: implement_slice\n  target: A\n---\n# Plan\n`)
  write('backend/app/F1.php', 'base\n')
  git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'base')
  return { dir, write }
}

// git runs for real; `orca` answers from the script (null = unreachable).
function execWith(orca) {
  return (command, args, options = {}) => {
    if (command === 'git') { const result = spawnSync('git', args, { cwd: options.cwd, encoding: 'utf8', windowsHide: true }); return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' } }
    const answer = orca?.(args)
    return answer === undefined || answer === null ? { status: 1, stdout: '', stderr: 'orca unreachable' } : { status: 0, stdout: JSON.stringify(answer), stderr: '' }
  }
}
const classify = (f, orca) => classifyStory(f.dir, '9.1', { exec: execWith(orca), now: () => NOW })

test('CLEAN: nothing uncommitted and no worker', t => {
  const f = fixture(t)
  const result = classify(f)
  assert.equal(result.state, 'CLEAN')
  assert.deepEqual(result.wip.paths, [])
  assert.equal(result.worker.liveness, 'NONE')
  assert.equal(result.slice, 'A')
})

test('WIP_IN_SCOPE: uncommitted work inside the slice scope, and its digest follows the content', t => {
  const f = fixture(t)
  f.write('backend/app/F1.php', 'changed\n')
  f.write('frontend/src/new/Thing.vue', 'new\n')
  const first = classify(f)
  assert.equal(first.state, 'WIP_IN_SCOPE')
  assert.deepEqual(first.wip.inScope, ['backend/app/F1.php', 'frontend/src/new/Thing.vue'])
  assert.deepEqual(first.wip.outOfScope, [])
  assert.equal(classify(f).wip.digest, first.wip.digest)
  f.write('backend/app/F1.php', 'changed again\n')
  assert.notEqual(classify(f).wip.digest, first.wip.digest)
})

test('metadata the finalization check tolerates is in scope but is not work by itself', t => {
  const f = fixture(t)
  f.write('_bmad-output/implementation-artifacts/receipts/story-9-1/A-implementation.json', '{}')
  f.write('_bmad-output/implementation-artifacts/sprint-status.yaml', 'x\n')
  const result = classify(f)
  assert.equal(result.state, 'CLEAN')
  assert.equal(result.wip.inScope.length, 2)
  assert.deepEqual(result.wip.outOfScope, [])
})

test('WIP_OUT_OF_SCOPE: a HARD path outside the scope, the whole list is returned and nothing is deleted', t => {
  const f = fixture(t)
  f.write('backend/app/F1.php', 'changed\n')
  f.write('backend/app/Other.php', 'stray\n')
  f.write('backend/database/migrations/2026_01_01_x.php', 'm\n')
  const result = classify(f)
  assert.equal(result.state, 'WIP_OUT_OF_SCOPE')
  assert.deepEqual(result.wip.outOfScope, ['backend/app/Other.php', 'backend/database/migrations/2026_01_01_x.php'])
  assert.deepEqual(result.wip.inScope, ['backend/app/F1.php'])
  assert.equal(git(f.dir, 'status', '--porcelain', '--untracked-files=all').split('\n').length, 3)
})

test('a soft-glob test file outside the scope is in scope, unless the Plan flags the risk', t => {
  const soft = fixture(t)
  soft.write('tests/e2e/notes.spec.ts', 'spec\n')
  assert.equal(classify(soft).state, 'WIP_IN_SCOPE')
  const flagged = fixture(t, { flags: '[SECURITY]' })
  flagged.write('tests/e2e/notes.spec.ts', 'spec\n')
  assert.equal(classify(flagged).state, 'WIP_OUT_OF_SCOPE')
})

test('a renamed path reports both sides', t => {
  const f = fixture(t)
  git(f.dir, 'mv', 'backend/app/F1.php', 'backend/app/F9.php')
  const result = classify(f)
  assert.deepEqual(result.wip.paths, ['backend/app/F1.php', 'backend/app/F9.php'])
  assert.equal(result.wip.outOfScope.includes('backend/app/F9.php'), true)
})

// Real Orca shapes (captured from Story 4.4): every answer is { ok, result }; task-list carries no dispatch id.
const wrap = result => ({ ok: true, result })
const task = (status = 'in_progress') => ({ id: 'task_76f7dc2ccdef', status, title: 'claude-worker 9.1-A' })
const dead44 = { dispatchId: 'ctx_53051820e3cf', taskId: 'task_76f7dc2ccdef', state: 'unsupervised', outcome: 'failed', liveness: 'unverifiable', terminal: 'term_6a83', terminalState: 'retained', attention: ['failure'] }
const live = { dispatchId: 'ctx_e45a', taskId: 'task_76f7dc2ccdef', state: 'ready', liveness: 'live', terminal: 'term_e45a', workspace: 'id::path' }
// `terminals`: handles Orca lists for the worktree; `fail` names a call (task-list, worker-list, worker-show, terminal) that errors.
const orcaScript = ({ taskStatus, workers = [dead44], terminals = [], show = {}, fail = null }) => args => {
  const call = args[0] === 'terminal' ? 'terminal' : args[1]
  if (call === fail) return null
  if (call === 'task-list') return wrap({ tasks: [task(taskStatus)], runId: 'run_1' })
  if (call === 'worker-list') return wrap({ workers, scope: 'run' })
  if (call === 'worker-show') return wrap({ ...workers.at(-1), runId: 'run_1', stage: 'x', lastError: 'worker exited without worker_done', ...show })
  if (call === 'terminal') return wrap({ terminals: terminals.map(handle => ({ handle, worktreePath: 'x', orphaned: false })), totalCount: terminals.length })
  return null
}

const CONTRACT = '.orca-contract/contract.md'
const contractText = '- Task ID: task_76f7dc2ccdef; Run ID: run_a01d7bb1d8f7; Attempt: 1\n'
// Like Orca: a call without --run sees only the caller's own Run (nothing here), a call with --run sees that Run.
const runScoped = script => args => (args.includes('--run') && ['task-list', 'worker-list'].includes(args[1]) ? (args[args.indexOf('--run') + 1] === 'run_a01d7bb1d8f7' ? script(args) : null) : args[1] === 'task-list' ? wrap({ tasks: [] }) : script(args))

test('with a contract the Task is found by id inside its own Run, even when the caller sees an empty Run', t => {
  const f = fixture(t, { executor: 'claude' })
  f.write(CONTRACT, contractText)
  f.write('backend/app/F1.php', 'half done\n')
  const result = classify(f, runScoped(orcaScript({ workers: [live] })))
  assert.equal(result.state, 'WORKER_LIVE')
  assert.equal(result.worker.taskId, 'task_76f7dc2ccdef')
  assert.equal(result.worker.liveness, 'LIVE')
  assert.equal(classify(f, runScoped(orcaScript({ terminals: [] }))).state, 'WORKER_DEAD')
})

test('with a contract but the Task not found, or the ids unreadable, the answer is UNKNOWN / WORKER_LIVE, never NONE', t => {
  const f = fixture(t, { executor: 'claude' })
  f.write(CONTRACT, contractText)
  f.write('backend/app/F1.php', 'half done\n')
  const missing = classify(f, args => (args[1] === 'task-list' ? wrap({ tasks: [{ id: 'task_other', title: 'claude-worker 9.1-A', status: 'in_progress' }] }) : null))
  assert.equal(missing.worker.liveness, 'UNKNOWN')
  assert.equal(missing.state, 'WORKER_LIVE')
  f.write(CONTRACT, 'no ids in here\n')
  const unreadable = classify(f, orcaScript({}))
  assert.equal(unreadable.worker.liveness, 'UNKNOWN')
  assert.equal(unreadable.state, 'WORKER_LIVE')
})

test('no contract and nothing uncommitted is CLEAN even when Orca lists no Task (the real Story 4.4 result)', t => {
  const f = fixture(t, { executor: 'claude' })
  assert.equal(classify(f, args => wrap({ tasks: [] })).state, 'CLEAN')
  f.write('backend/app/F1.php', 'mine\n')
  assert.equal(classify(f, args => wrap({ tasks: [], workers: [] })).state, 'WIP_IN_SCOPE')
})

test('a worker slice with no contract and no WIP asks nothing of Orca', t => {
  const f = fixture(t, { executor: 'claude' })
  let asked = 0
  assert.equal(classify(f, args => { asked += 1; return wrap({ tasks: [task()] }) }).state, 'CLEAN')
  assert.equal(asked, 0)
})

test('WORKER_DEAD, the Story 4.4 case: unverifiable liveness, the Dispatch terminal missing from the terminal list, no timestamp', t => {
  const f = fixture(t, { executor: 'claude' })
  f.write('backend/app/F1.php', 'half done\n')
  const dead = classify(f, orcaScript({ terminals: [] }))
  assert.equal(dead.state, 'WORKER_DEAD')
  assert.equal(dead.worker.taskId, 'task_76f7dc2ccdef')
  assert.equal(dead.worker.dispatchId, 'ctx_53051820e3cf')
  assert.match(dead.next, /--resume-wip/)
  assert.equal(MAX_WORKER_RESTARTS, 2)
})

test('WORKER_LIVE: liveness live, or the Dispatch terminal still listed for the worktree, or a heartbeat inside the grace period', t => {
  const f = fixture(t, { executor: 'claude' })
  f.write('backend/app/F1.php', 'half done\n')
  assert.equal(classify(f, orcaScript({ workers: [live], terminals: [] })).state, 'WORKER_LIVE')
  assert.equal(classify(f, orcaScript({ terminals: ['term_6a83'] })).state, 'WORKER_LIVE')
  assert.equal(classify(f, orcaScript({ terminals: [], show: { updatedAt: minutesAgo(5) } })).state, 'WORKER_LIVE')
  assert.equal(classify(f, orcaScript({ terminals: [], show: { updatedAt: minutesAgo(20) } })).state, 'WORKER_DEAD')
})

test('a failing or unparseable Orca call is UNKNOWN: WORKER_LIVE, never redispatched', t => {
  const f = fixture(t, { executor: 'claude' })
  f.write('backend/app/F1.php', 'half done\n')
  for (const fail of ['task-list', 'worker-list', 'worker-show', 'terminal']) {
    const result = classify(f, orcaScript({ fail }))
    assert.equal(result.worker.liveness, 'UNKNOWN', fail)
    assert.equal(result.state, 'WORKER_LIVE', fail)
  }
  assert.equal(classify(f, () => null).worker.liveness, 'UNKNOWN')
  const garbled = (command, args) => command === 'git' ? execWith(null)(command, args, { cwd: f.dir }) : { status: 0, stdout: 'not json', stderr: '' }
  assert.equal(classifyStory(f.dir, '9.1', { exec: garbled, now: () => NOW }).worker.liveness, 'UNKNOWN')
  assert.equal(classify(f, () => ({ ok: false, error: { code: 'run_required' } })).worker.liveness, 'UNKNOWN')
})

test('a Task that already reported worker_done is not a live or dead worker', t => {
  const f = fixture(t, { executor: 'claude' })
  f.write('backend/app/F1.php', 'finished\n')
  const result = classify(f, orcaScript({ taskStatus: 'completed' }))
  assert.equal(result.worker.liveness, 'DONE')
  assert.equal(result.state, 'WIP_IN_SCOPE')
})

test('a Task that was never dispatched has no worker to double', t => {
  const f = fixture(t, { executor: 'claude' })
  f.write('backend/app/F1.php', 'mine\n')
  assert.equal(classify(f, orcaScript({ workers: [] })).state, 'WIP_IN_SCOPE')
})

test('out-of-scope WIP wins over a dead worker: the paths are listed and the human decides', t => {
  const f = fixture(t, { executor: 'claude' })
  f.write('backend/app/Other.php', 'stray\n')
  assert.equal(classify(f, orcaScript({})).state, 'WIP_OUT_OF_SCOPE')
})

test('judgeWorker: DONE, NONE, live, listed terminal, and the grace period only when a timestamp exists', () => {
  const now = NOW.getTime()
  assert.equal(judgeWorker({ status: 'completed' }, dead44, [], now), 'DONE')
  assert.equal(judgeWorker({ status: 'in_progress' }, null, [], now), 'NONE')
  assert.equal(judgeWorker({ status: 'in_progress' }, live, [], now), 'LIVE')
  assert.equal(judgeWorker({ status: 'in_progress' }, dead44, ['term_6a83'], now), 'LIVE')
  assert.equal(judgeWorker({ status: 'in_progress' }, dead44, [], now), 'DEAD')
  assert.equal(judgeWorker({ status: 'in_progress' }, { ...dead44, updatedAt: minutesAgo(WORKER_GRACE_MS / 60000) }, [], now), 'DEAD')
  assert.equal(judgeWorker({ status: 'in_progress' }, { ...dead44, updatedAt: minutesAgo(1) }, [], now), 'LIVE')
})

test('the CLI prints the classification as JSON and changes nothing', t => {
  const f = fixture(t)
  f.write('backend/app/F1.php', 'changed\n')
  const before = git(f.dir, 'status', '--porcelain')
  const run = spawnSync(process.execPath, [path.join(HERE, 'v4-reconcile.mjs'), '9.1', '--json'], { cwd: f.dir, encoding: 'utf8', windowsHide: true })
  assert.equal(run.status, 0, run.stderr)
  const body = JSON.parse(run.stdout)
  assert.equal(body.state, 'WIP_IN_SCOPE')
  assert.deepEqual(body.wip.paths, ['backend/app/F1.php'])
  assert.equal(git(f.dir, 'status', '--porcelain'), before)
  assert.equal(spawnSync(process.execPath, [path.join(HERE, 'v4-reconcile.mjs')], { cwd: f.dir, encoding: 'utf8', windowsHide: true }).status, 2)
})

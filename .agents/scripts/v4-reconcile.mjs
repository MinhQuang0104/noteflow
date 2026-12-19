#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { frontmatter } from './check-story-plan.mjs'
import { classifyPath, HARD } from './scope-policy.mjs'
import { isWorkerExecutor } from './v4-worker-executors.mjs'

// V4 loosening P1: one read-only answer to "what state is this Story worktree in after an interruption?". The night chain driver
// asks it before every child and an interactive Lead asks it to resume. It never writes, stages, commits or deletes anything.
//
//   CLEAN             nothing uncommitted and no worker to supervise
//   WIP_IN_SCOPE      uncommitted work inside the current slice scope (or soft globs / tolerated metadata): continue from it
//   WIP_OUT_OF_SCOPE  at least one uncommitted path is HARD outside the scope: a human decides
//   WORKER_LIVE       a worker of this slice may still be running (or Orca cannot say): wait, never start a second one
//   WORKER_DEAD       the worker's Task has no live Dispatch, its terminal is gone (15 min grace only when a timestamp exists): redispatch the same Task

export const STATES = Object.freeze(['CLEAN', 'WIP_IN_SCOPE', 'WIP_OUT_OF_SCOPE', 'WORKER_LIVE', 'WORKER_DEAD'])
export const WORKER_GRACE_MS = 15 * 60 * 1000
export const MAX_WORKER_RESTARTS = 2

// Paths a Story worktree legitimately carries next to a slice's own files (check-story-finalization.mjs tolerates the same ones).
const METADATA_FILES = new Set(['_bmad-output/implementation-artifacts/sprint-status.yaml'])
const METADATA_PREFIXES = ['_bmad-output/implementation-artifacts/receipts/', '.agent-state/v4-observations/', '.orca-contract/']

function defaultExec(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: options.cwd, encoding: 'utf8', windowsHide: true, timeout: options.timeoutMs ?? 30000, maxBuffer: 16 * 1024 * 1024 })
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error ?? null }
}

const planRelative = storyId => `_bmad-output/implementation-artifacts/story-${storyId.replace('.', '-')}-plan.md`

function isMetadata(file, storyId) {
  const token = storyId.replace('.', '-')
  return METADATA_FILES.has(file) || file === planRelative(storyId) ||
    new RegExp(`^_bmad-output/implementation-artifacts/story-${token}-plan-maintenance-\\d+\\.json$`).test(file) ||
    METADATA_PREFIXES.some(prefix => file.startsWith(prefix))
}

// `git status --porcelain -z`: "XY path\0", a rename or copy adds the origin as one more entry.
function dirtyPaths(exec, worktree) {
  const result = exec('git', ['--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=all'], { cwd: worktree, timeoutMs: 60000 })
  if (result.status !== 0) return null
  const entries = String(result.stdout).split('\0').filter(Boolean)
  const paths = []
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]
    paths.push(entry.slice(3))
    if (/[RC]/.test(entry.slice(0, 2))) paths.push(entries[++index])
  }
  return [...new Set(paths.filter(Boolean))].sort()
}

function digestOf(worktree, paths) {
  const hash = createHash('sha256')
  for (const file of paths) {
    let content = 'DELETED'
    try { content = createHash('sha256').update(readFileSync(path.join(worktree, file))).digest('hex') } catch { /* deleted or unreadable */ }
    hash.update(`${file}\0${content}\n`)
  }
  return hash.digest('hex')
}

// ---------- worker liveness ----------

const asText = value => (typeof value === 'string' ? value : value && typeof value === 'object' ? asText(value.state ?? value.status ?? value.kind ?? '') : '').toLowerCase()
// Every orca --json answer is { ok, result }: unwrap it; an error body or unparseable text is null.
function parse(text) {
  try {
    const body = JSON.parse(String(text).trim())
    return body && body.ok !== false ? (body.result ?? body) : null
  } catch { return null }
}

const stamp = (...values) => Math.max(0, ...values.map(value => Date.parse(value)).filter(Number.isFinite))
const handleOf = value => (typeof value === 'string' ? value : value?.handle ?? null)

/**
 * Pure judgement over what Orca printed (all four answers parsed): `task` is the task-list entry, `dispatch` the latest worker-list
 * entry of that Task (merged with its worker-show), `terminals` the handles `orca terminal list` shows for the Story worktree.
 * LIVE: liveness `live` or the Dispatch's terminal still listed. Otherwise DEAD: a terminal that is gone cannot come back, so no
 * timestamp is needed; when one exists (lastHeartbeatAt, updatedAt, ...) the 15 minute grace still applies.
 */
export function judgeWorker(task, dispatch, terminals, nowMs, graceMs = WORKER_GRACE_MS) {
  if (['completed', 'succeeded', 'done'].includes(asText(task.status))) return 'DONE'
  if (!dispatch) return 'NONE'
  if (asText(dispatch.liveness) === 'live') return 'LIVE'
  const handle = handleOf(dispatch.terminal)
  if (handle && (terminals ?? []).includes(handle)) return 'LIVE'
  const last = stamp(dispatch.lastHeartbeatAt, dispatch.lastMessageAt, dispatch.lastActivityAt, dispatch.updatedAt)
  return last && nowMs - last < graceMs ? 'LIVE' : 'DEAD'
}

// The worker's own ids, from the contract the Lead wrote ("- Task ID: task_…; Run ID: run_…; Attempt: n"). Orca lists only the Run
// bound to the calling terminal, so a caller in another Run can see the Task only through `--run`.
function contractIds(worktree) {
  let text
  try { text = readFileSync(path.join(worktree, '.orca-contract/contract.md'), 'utf8') } catch { return null }
  const match = /Task ID:\s*(task_[\w-]+);\s*Run ID:\s*(run_[\w-]+)/.exec(text)
  return match ? { taskId: match[1], runId: match[2] } : { taskId: null, runId: null }
}

function inspectWorker(exec, worktree, title, nowMs, graceMs) {
  const ask = args => { const result = exec('orca', args, { cwd: worktree, timeoutMs: 30000 }); return result.status === 0 ? parse(result.stdout) : null }
  const unknown = (reason, extra = {}) => ({ taskId: null, liveness: 'UNKNOWN', reason, ...extra })
  // With a contract the Task is looked up by id inside its Run; "not found" there is never "no worker" (UNKNOWN, nothing acts).
  const ids = contractIds(worktree)
  if (ids && !ids.taskId) return unknown('CONTRACT_IDS_UNREADABLE')
  const scope = ids ? ['--run', ids.runId] : []
  const listed = ask(['orchestration', 'task-list', ...scope, '--json'])
  if (!listed || !Array.isArray(listed.tasks)) return unknown('ORCA_UNREACHABLE')
  const task = ids ? listed.tasks.find(item => item?.id === ids.taskId) : listed.tasks.filter(item => item?.title === title).at(-1)
  if (!task) return ids ? unknown('TASK_NOT_FOUND', { taskId: ids.taskId }) : { taskId: null, liveness: 'NONE' }
  const taskId = task.id ?? null
  if (judgeWorker(task, null, [], nowMs, graceMs) === 'DONE') return { taskId, liveness: 'DONE' }
  const workers = ask(['orchestration', 'worker-list', ...scope, '--json'])
  if (!workers || !Array.isArray(workers.workers)) return unknown('WORKER_LIST_FAILED', { taskId })
  const latest = workers.workers.filter(item => item?.taskId === taskId).at(-1)
  if (!latest) return { taskId, liveness: 'NONE' }
  const dispatchId = latest.dispatchId ?? null
  const shown = dispatchId ? ask(['orchestration', 'worker-show', '--dispatch', String(dispatchId), '--json']) : null
  if (!shown) return unknown('WORKER_SHOW_FAILED', { taskId, dispatchId })
  const terminals = ask(['terminal', 'list', '--worktree', `path:${worktree}`, '--json'])
  if (!terminals || !Array.isArray(terminals.terminals)) return unknown('TERMINAL_LIST_FAILED', { taskId, dispatchId })
  const handles = terminals.terminals.map(item => handleOf(item?.handle ?? item)).filter(Boolean)
  return { taskId, dispatchId, liveness: judgeWorker(task, { ...latest, ...shown }, handles, nowMs, graceMs) }
}

// ---------- classification ----------

const NEXT = {
  CLEAN: 'Nothing is interrupted: run the next action.',
  WIP_IN_SCOPE: 'Continue from the uncommitted work in this worktree; never delete, overwrite or commit it by hand.',
  WIP_OUT_OF_SCOPE: 'Stop: uncommitted paths lie outside the slice scope. A human decides; nothing was deleted.',
  WORKER_LIVE: 'A worker for this slice may still be running (or Orca cannot say): keep supervising it, never start a second one.',
  WORKER_DEAD: 'The worker ended without worker_done: redispatch the same Orca Task with the work in progress kept (build the contract with --resume-wip). At most 2 restarts per attempt, then NEEDS_HUMAN.',
}

/**
 * Read-only. `exec(command, args, { cwd })` -> `{ status, stdout }` (git and orca); `now()` -> Date.
 * Returns `{ state, slice, wip: { paths, inScope, outOfScope, digest }, worker: { taskId, liveness, ... }, next }`.
 */
export function classifyStory(worktree, storyId, { exec = defaultExec, now = () => new Date(), graceMs = WORKER_GRACE_MS } = {}) {
  let plan = null
  try { plan = frontmatter(readFileSync(path.join(worktree, planRelative(storyId)), 'utf8')) } catch { /* handled below */ }
  const sliceId = plan?.current_slice ?? plan?.next_action?.target
  const slice = (plan?.slices ?? []).find(item => item?.id === sliceId) ?? null
  const flags = [...new Set([...(plan?.risk?.flags ?? []), ...(slice?.risk?.flags ?? [])].map(String))]
  const sliceScope = Array.isArray(slice?.scope?.paths) ? slice.scope.paths.filter(item => typeof item === 'string' && item) : []
  const dirty = dirtyPaths(exec, worktree)
  const wip = { paths: dirty ?? [], inScope: [], outOfScope: [], digest: digestOf(worktree, dirty ?? []) }
  for (const file of wip.paths) {
    ;(isMetadata(file, storyId) || classifyPath(file, { sliceScope, sliceFlags: flags }) !== HARD ? wip.inScope : wip.outOfScope).push(file)
  }
  // The metadata tolerated next to a slice is not itself work: only real slice files make WIP_IN_SCOPE.
  const sliceWork = wip.inScope.filter(file => !isMetadata(file, storyId))

  let worker = { taskId: null, liveness: 'NONE' }
  const executor = slice?.executor
  // A dispatched worker leaves its contract (or its work) in the worktree; without either nothing was ever sent.
  const dispatched = wip.paths.length > 0 || existsSync(path.join(worktree, '.orca-contract/contract.md'))
  if (isWorkerExecutor(executor) && ['implement_slice', 'rework_slice'].includes(plan?.next_action?.kind) && (dispatched || dirty === null)) {
    worker = inspectWorker(exec, worktree, `${executor}-worker ${storyId}-${slice.id}`, now().getTime(), graceMs)
  }

  let state
  if (dirty === null) state = 'WORKER_LIVE'
  else if (wip.outOfScope.length) state = 'WIP_OUT_OF_SCOPE'
  else if (['LIVE', 'UNKNOWN'].includes(worker.liveness)) state = 'WORKER_LIVE'
  else if (worker.liveness === 'DEAD') state = 'WORKER_DEAD'
  else state = sliceWork.length ? 'WIP_IN_SCOPE' : 'CLEAN'
  return { state, slice: slice?.id ?? null, attempt: slice?.current_attempt?.attempt_id ?? 1, wip, worker, next: dirty === null ? 'git status failed: do not act on this worktree until it can be read.' : NEXT[state] }
}

function main(argv) {
  const json = argv.includes('--json')
  const storyId = argv.find(item => /^\d+\.\d+$/.test(item))
  if (!storyId) { console.error('usage: v4-reconcile.mjs <story-id> [--json]'); return 2 }
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true })
  if (top.status !== 0) { console.error('not inside a git worktree'); return 2 }
  const result = classifyStory(path.resolve(top.stdout.trim()), storyId, {})
  console.log(json ? JSON.stringify(result) : `${result.state}${result.slice ? ` (slice ${result.slice})` : ''}: ${result.next}\nwip: ${result.wip.paths.length} path(s), ${result.wip.outOfScope.length} out of scope; worker: ${result.worker.liveness}`)
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2))

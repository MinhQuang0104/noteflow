// Per-Story lifecycle: admission + one-writer lock/journal (finalize, complete, reconcile) and `reconcile`,
// which projects the Plan's lifecycle onto sprint-status in one commit. Never reaches `done`, never writes `human_approval`.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { validate, frontmatter } from './check-story-plan.mjs'
import { atomicJson, commitExact, readJsonOrNull as readJson, runFinalizationGit, writeTempThenRename, SPRINT_STATUS, planRelative } from './story-git.mjs'

const SHA = /^[0-9a-f]{40,64}$/
const STORY_ID = /^\d+\.\d+$/
const hash = value => createHash('sha256').update(value, 'utf8').digest('hex')

function git(root, args) {
  const result = runFinalizationGit(root, args)
  if (result.error || result.status === null) throw new Error(`GIT_UNAVAILABLE:${args[0]}`)
  return result
}

function gitOutput(root, args, failure = `GIT_FAILED:${args[0]}`) {
  const result = git(root, args)
  if (result.status !== 0) throw new Error(failure)
  return result.stdout.trim()
}

function comparablePath(value) {
  const resolved = path.resolve(value).replaceAll('\\', '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function worktrees(root) {
  const entries = []
  let current = null
  for (const line of gitOutput(root, ['worktree', 'list', '--porcelain'], 'WORKTREE_LIST_UNAVAILABLE').split(/\r?\n/)) {
    if (line.startsWith('worktree ')) entries.push(current = { worktree: line.slice('worktree '.length).trim(), branch: null })
    else if (line.startsWith('branch ') && current) current.branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '')
  }
  return entries
}

function identity(root) {
  root = path.resolve(root)
  const top = path.resolve(gitOutput(root, ['rev-parse', '--show-toplevel'], 'ROOT_NOT_TOPLEVEL'))
  if (comparablePath(top) !== comparablePath(root)) throw new Error('ROOT_NOT_TOPLEVEL')
  const common = path.resolve(root, gitOutput(root, ['rev-parse', '--git-common-dir'], 'GIT_COMMON_DIR_UNAVAILABLE'))
  const canonical = worktrees(root)[0]?.worktree
  if (!canonical) throw new Error('CANONICAL_WORKTREE_UNAVAILABLE')
  return { root, top, common, canonical: path.resolve(canonical) }
}

export function pointerIdle(root) {
  try {
    const value = JSON.parse(readFileSync(path.join(identity(root).canonical, '.agent-state', 'active-run.json'), 'utf8'))
    return value.schemaVersion === 1 && value.status === 'IDLE' && value.activeRunId === null && value.storyId === null
  } catch {
    return false
  }
}

export function storyCheckoutState(root, storyId) {
  if (!STORY_ID.test(storyId ?? '')) return { status: 'INVALID', authorized: false, reasons: ['INVALID_STORY_ID'], owners: [] }
  const token = 'story-' + storyId.replace('.', '-')
  const owner = new RegExp('(^|[/_-])' + token + '($|[/_-])')
  const owners = worktrees(root).filter(entry => entry.branch && owner.test(entry.branch))
  if (!owners.length) return { status: 'READY', owners: [] }
  const here = comparablePath(root)
  if (owners.some(entry => comparablePath(entry.worktree) === here)) return { status: 'READY', owners: owners.map(entry => entry.worktree) }
  return { status: 'BLOCKED', authorized: false, reasons: ['WRONG_CHECKOUT'], owners: owners.map(entry => entry.worktree) }
}

export function lifecyclePaths(root, storyId) {
  const locations = identity(root)
  const scope = hash(JSON.stringify({ common: locations.common, worktree: locations.top, story_id: storyId }))
  const directory = path.join(locations.common, 'noteflow-v4-lifecycle')
  return { directory, lockPath: path.join(directory, `scope-${scope}.lock`), scopeKey: scope }
}

function lifecycleFailure(status, reason, extra = {}) {
  return { status, ready: false, valid: !['INVALID', 'ERROR'].includes(status), reasons: [reason], ...extra }
}

export function lifecycleAdmission(root, { storyId, action, expectedHead } = {}) {
  if (!STORY_ID.test(storyId ?? '') || !['reconcile_lifecycle', 'finalize_story', 'complete_story'].includes(action) || !SHA.test(expectedHead ?? '')) {
    return lifecycleFailure('INVALID', 'INVALID_INPUT')
  }
  try {
    const locations = identity(root)
    const currentHead = gitOutput(root, ['rev-parse', 'HEAD'], 'HEAD_UNAVAILABLE')
    if (currentHead !== expectedHead) return lifecycleFailure('STALE', 'EXPECTED_HEAD_MISMATCH', { head: currentHead })
    if (!pointerIdle(root)) return lifecycleFailure('BLOCKED', 'V3_POINTER_NOT_IDLE')
    const checkout = storyCheckoutState(root, storyId)
    if (checkout.status !== 'READY') return checkout
    return {
      status: 'READY', ready: true, valid: true, reasons: [],
      root: locations.root, common: locations.common, canonical: locations.canonical,
      story_id: storyId, action, expected_head: expectedHead,
      pointer_path: path.join(locations.canonical, '.agent-state', 'active-run.json')
    }
  } catch (error) {
    return lifecycleFailure('ERROR', error.message)
  }
}

function updateJournal(file, journal, patch) {
  const next = { ...journal, ...patch, updated_at: new Date().toISOString() }
  atomicJson(file, next)
  return next
}

const keepLock = status => ['ERROR', 'RECOVERY_REQUIRED', 'UNCOMMITTED_FINALIZATION', 'UNCOMMITTED_COMPLETION'].includes(status)

export function inspectLifecycleTransaction(root, storyId) {
  try {
    const locations = lifecyclePaths(root, storyId)
    const lock = existsSync(locations.lockPath) ? readJson(locations.lockPath) ?? { raw: readFileSync(locations.lockPath, 'utf8') } : null
    return { status: lock ? 'LOCKED' : 'IDLE', lock_path: locations.lockPath, lock, directory: locations.directory }
  } catch (error) {
    return { status: 'ERROR', reasons: [error.message] }
  }
}

export function runLifecycleTransaction(root, descriptor, callback) {
  const admission = lifecycleAdmission(root, descriptor)
  if (admission.status !== 'READY') return admission
  let locations
  try { locations = lifecyclePaths(root, descriptor.storyId) } catch (error) { return lifecycleFailure('ERROR', error.message) }
  mkdirSync(locations.directory, { recursive: true })
  const transactionId = randomUUID()
  const journalPath = path.join(locations.directory, `transaction-${transactionId}.json`)
  const transaction = {
    schema_version: 1,
    kind: 'v4_lifecycle_transaction',
    transaction_id: transactionId,
    repository: admission.common,
    worktree: admission.root,
    story_id: descriptor.storyId,
    action: descriptor.action,
    expected_head: descriptor.expectedHead,
    scope_key: locations.scopeKey,
    phase: 'ADMITTED',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  }
  let acquired = false
  try {
    writeFileSync(locations.lockPath, `${JSON.stringify({
      schema_version: 1,
      transaction_id: transactionId,
      story_id: descriptor.storyId,
      action: descriptor.action,
      expected_head: descriptor.expectedHead,
      scope_key: locations.scopeKey,
      created_at: transaction.created_at
    }, null, 2)}\n`, { flag: 'wx' })
    acquired = true
    if (descriptor.assertFence) descriptor.assertFence(root)
    atomicJson(journalPath, transaction)
    let journal = transaction
    if (process.env.V4_LIFECYCLE_TEST_FAULT === 'AFTER_ADMISSION') throw new Error('INJECTED_FAILURE:AFTER_ADMISSION')
    journal = updateJournal(journalPath, journal, { phase: 'RUNNING' })
    const result = callback({ transaction_id: transactionId, lock_path: locations.lockPath, journal_path: journalPath, update: patch => { journal = updateJournal(journalPath, journal, patch) } })
    const final = keepLock(result?.status) ? 'RECOVERY_REQUIRED' : 'COMPLETE'
    updateJournal(journalPath, journal, { phase: final, result_status: result?.status ?? null, result_reasons: result?.reasons ?? [] })
    const metadata = { transaction_id: transactionId, journal_path: journalPath, lock_path: locations.lockPath }
    if (!keepLock(result?.status) && existsSync(locations.lockPath)) unlinkSync(locations.lockPath)
    return { ...result, lifecycle_transaction: metadata }
  } catch (error) {
    if (error.code === 'EEXIST') return lifecycleFailure('BLOCKED', 'LIFECYCLE_SCOPE_LOCKED', { lock_path: locations.lockPath })
    if (acquired && error.fenceStatus && !existsSync(journalPath)) {
      unlinkSync(locations.lockPath)
      return lifecycleFailure(error.fenceStatus, error.message)
    }
    const journal = readJson(journalPath)
    if (journal) updateJournal(journalPath, journal, { phase: 'RECOVERY_REQUIRED', error: error.message })
    if (acquired) {
      return lifecycleFailure('RECOVERY_REQUIRED', error.message, {
        recovery: 'Preserve lifecycle files, index, lock and journal for explicit recovery.',
        lifecycle_transaction: { transaction_id: transactionId, journal_path: journalPath, lock_path: locations.lockPath }
      })
    }
    return lifecycleFailure('ERROR', error.message)
  }
}

// ---- reconcile: project the Plan's lifecycle onto sprint-status, one commit ----

const CODES = { READY: 0, APPLIED: 0, NO_CHANGE: 0, BLOCKED: 3, PRECONDITION_FAILED: 2, CONFLICT: 3, HUMAN_REQUIRED: 4, INVALID: 5, ERROR: 6 }
const STATES = ['backlog', 'ready-for-dev', 'in-progress', 'review', 'done']
const EDGES = new Set(['backlog:ready-for-dev', 'backlog:in-progress', 'ready-for-dev:in-progress', 'in-progress:review'])
const ACTION_KINDS = new Set(['plan_slice', 'implement_slice', 'verify_slice', 'review_slice', 'resolve_blocker', 'reconcile_lifecycle', 'request_gate', 'finalize_story'])
const STORY_KINDS = new Set(['reconcile_lifecycle', 'request_gate', 'finalize_story'])
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function fail(out, status, reason) {
  out.status = status; out.applicable = false; out.valid = false; out.reasons.push(reason)
  return out
}

function sprintEntry(text, key) {
  const matches = [...text.matchAll(/^  ([^\s:#]+):\s*([^\s#]+)\s*$/gm)].filter(match => match[1] === key)
  return matches.length === 1 ? matches[0][2] : null
}

function replaceOnce(text, re, replacement, failure) {
  let count = 0
  const next = text.replace(re, (...match) => { count++; return replacement(...match) })
  if (count !== 1) throw new Error(failure)
  return next
}

function successor(raw, plan, to) {
  const match = /^([a-z_]+):([A-Za-z0-9_-]+)$/.exec(raw ?? '')
  if (!match) return null
  const [, kind, target] = match
  if (!ACTION_KINDS.has(kind)) return null
  if (STORY_KINDS.has(kind) ? target !== 'story' : !plan.slices?.some(slice => slice.id === target)) return null
  if (kind === 'finalize_story') return null
  if (['backlog', 'ready-for-dev'].includes(to) && ['implement_slice', 'verify_slice', 'review_slice'].includes(kind)) return null
  return { kind, target }
}

function planProjection(text, from, to, action, removeBlocker) {
  let next = replaceOnce(text, new RegExp(`^(lifecycle_snapshot: )${from}(\\r?\\n)`, 'gm'), (_, prefix, nl) => prefix + to + nl, 'PLAN_REPLACE_FAILED')
  next = next.replace(/^consistency_note:.*\r?\n/m, '')
  if (removeBlocker) next = replaceOnce(next, /^blockers:\r?\n  - id: lifecycle-backlog-conflict\r?\n(?:    [^\r\n]*\r?\n)*/m, () => 'blockers: []\n', 'BLOCKER_REPLACE_FAILED')
  return replaceOnce(next, /^next_action:\r?\n(?:  [^\r\n]*\r?\n)*/m, () => `next_action:\n  kind: ${action.kind}\n  target: ${action.target}\n`, 'NEXT_ACTION_REPLACE_FAILED')
}

function sprintProjection(text, key, from, to) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return replaceOnce(text, new RegExp(`^(  ${escaped}: )${from}(\\s*)$`, 'gm'), (_, prefix, space) => prefix + to + space, 'SPRINT_REPLACE_FAILED')
}

function stateClass(sprint, plan, from, to) {
  if (sprint === from && plan === from) return 'CLEAN_BASE'
  if (sprint === to && plan === from) return 'PARTIAL_SPRINT_ONLY'
  if (sprint === from && plan === to) return 'PARTIAL_PLAN_ONLY'
  if (sprint === to && plan === to) return 'BOTH_TARGETS_UNCOMMITTED'
  return 'CONFLICTING_EDIT'
}

function inspect(root, o) {
  const relPlan = planRelative(o.id)
  const from = o['--from'], to = o['--to']
  const out = { storyId: o.id, from, to, valid: false, applicable: false, status: 'INVALID', currentSprintState: null, currentPlanSnapshot: null, parentEpicState: null, expectedHead: o['--expected-head'], planSha256: null, sprintSha256: null, plannedChanges: [], successorNextAction: null, recoveryClassification: null, reasons: [] }
  if (!STATES.includes(from) || !STATES.includes(to)) return { out: fail(out, 'INVALID', 'UNKNOWN_STATE') }
  if (from === 'review' && to === 'done') return { out: fail(out, 'HUMAN_REQUIRED', 'COMPLETE_STORY_REQUIRES_EXPLICIT_APPROVAL') }
  if (from !== to && !EDGES.has(`${from}:${to}`)) return { out: fail(out, from === 'done' ? 'INVALID' : 'HUMAN_REQUIRED', 'UNSUPPORTED_TRANSITION') }
  const admission = lifecycleAdmission(root, { storyId: o.id, action: 'reconcile_lifecycle', expectedHead: o['--expected-head'] })
  if (admission.status !== 'READY') {
    const status = admission.status === 'STALE' ? 'CONFLICT' : admission.status === 'INVALID' ? 'INVALID' : 'PRECONDITION_FAILED'
    return { out: fail(out, status, admission.reasons[0] ?? 'LIFECYCLE_ADMISSION_FAILED') }
  }
  if (!existsSync(path.join(root, relPlan))) return { out: fail(out, 'INVALID', 'PLAN_MISSING') }
  const planBytes = readFileSync(path.join(root, relPlan)), sprintBytes = readFileSync(path.join(root, SPRINT_STATUS))
  out.planSha256 = sha(planBytes); out.sprintSha256 = sha(sprintBytes)
  if (o.verb === 'apply' && (out.planSha256 !== o['--expected-plan-sha256'] || out.sprintSha256 !== o['--expected-sprint-sha256'])) return { out: fail(out, 'CONFLICT', 'FILE_HASH_MISMATCH') }
  let plan
  try { plan = frontmatter(planBytes.toString('utf8')) } catch { return { out: fail(out, 'INVALID', 'INVALID_FRONTMATTER') } }
  const sprintText = sprintBytes.toString('utf8'), epicKey = `epic-${o.id.split('.')[0]}`
  out.currentPlanSnapshot = plan.lifecycle_snapshot ?? null
  out.currentSprintState = sprintEntry(sprintText, plan.sprint_key)
  out.parentEpicState = sprintEntry(sprintText, epicKey)
  out.recoveryClassification = stateClass(out.currentSprintState, out.currentPlanSnapshot, from, to)
  if (out.recoveryClassification !== 'CLEAN_BASE') return { out: fail(out, 'CONFLICT', out.recoveryClassification) }
  const checked = validate(root, o.id)
  if (!checked.valid) return { out: fail(out, checked.status === 'STALE' ? 'PRECONDITION_FAILED' : 'INVALID', checked.reasons.join(',')) }
  if (git(root, ['diff', '--cached', '--name-only']).stdout.trim()) return { out: fail(out, 'PRECONDITION_FAILED', 'DIRTY_INDEX') }
  const dirty = git(root, ['diff', '--name-only']).stdout.trim().split(/\r?\n/).filter(Boolean)
  if (dirty.some(item => item !== relPlan && item !== SPRINT_STATUS)) return { out: fail(out, 'PRECONDITION_FAILED', 'UNRELATED_TRACKED_CHANGE') }
  if (dirty.length) return { out: fail(out, 'CONFLICT', 'LIFECYCLE_TARGET_DIRTY') }
  if (from === to) { out.valid = true; out.status = 'NO_CHANGE'; return { out } }
  if (plan.next_action?.kind !== 'reconcile_lifecycle') return { out: fail(out, 'PRECONDITION_FAILED', 'RECONCILIATION_ACTION_REQUIRED') }
  const execution = plan.execution_status
  if (to === 'in-progress' && execution !== 'in-progress' || to === 'review' && execution !== 'review' || to === 'ready-for-dev' && !['ready-for-dev', 'in-progress'].includes(execution)) return { out: fail(out, 'PRECONDITION_FAILED', 'EXECUTION_STATUS_MISMATCH') }
  if (to === 'in-progress' && !['backlog', 'in-progress'].includes(out.parentEpicState)) return { out: fail(out, 'HUMAN_REQUIRED', 'PARENT_EPIC_STATE') }
  const blockers = plan.blockers ?? [], questions = plan.unresolved_questions ?? []
  if (!Array.isArray(blockers) || !Array.isArray(questions)) return { out: fail(out, 'INVALID', 'INVALID_BLOCKERS') }
  const lifecycleBlocker = blockers.length === 1 && blockers[0]?.id === 'lifecycle-backlog-conflict'
  if ((blockers.length && !lifecycleBlocker) || questions.length) return { out: fail(out, 'PRECONDITION_FAILED', 'PRODUCT_BLOCKER_OR_QUESTION') }
  if (to === 'in-progress' && !plan.slices?.some(slice => slice.checkpoint_commit && slice.review?.reviewed_commit)) return { out: fail(out, 'PRECONDITION_FAILED', 'CHECKPOINT_REVIEW_REQUIRED') }
  if (to === 'review' && !plan.slices?.every(slice => (slice.status === 'reviewed' || (slice.status === 'verified' && !slice.review?.required)) && slice.verification?.gate_status === 'PASS' && (!slice.review?.required || slice.review.verdict === 'APPROVE'))) return { out: fail(out, 'PRECONDITION_FAILED', 'REVIEW_GATES_INCOMPLETE') }
  const action = successor(o['--next-action'], plan, to)
  if (o['--next-action'] && !action) return { out: fail(out, 'INVALID', 'INVALID_SUCCESSOR_ACTION') }
  if (o.verb === 'apply' && !action) return { out: fail(out, 'INVALID', 'NEXT_ACTION_REQUIRED') }
  out.successorNextAction = action
  const bumpEpic = to === 'in-progress' && out.parentEpicState === 'backlog'
  out.plannedChanges = [
    { file: SPRINT_STATUS, field: `development_status.${plan.sprint_key}`, from, to },
    ...(bumpEpic ? [{ file: SPRINT_STATUS, field: `development_status.${epicKey}`, from: 'backlog', to: 'in-progress' }] : []),
    { file: relPlan, field: 'state.lifecycle_snapshot', from, to },
    ...(plan.consistency_note !== undefined ? [{ file: relPlan, field: 'state.consistency_note', from: plan.consistency_note, to: null }] : []),
    ...(lifecycleBlocker ? [{ file: relPlan, field: 'constraints.blockers', removeIds: ['lifecycle-backlog-conflict'] }] : []),
    ...(action ? [{ file: relPlan, field: 'next_action', from: plan.next_action, to: action }] : [])
  ]
  let sprintNext = sprintProjection(sprintText, plan.sprint_key, from, to)
  if (bumpEpic) sprintNext = sprintProjection(sprintNext, epicKey, 'backlog', 'in-progress')
  out.valid = true; out.applicable = true; out.status = 'READY'
  return { out, relPlan, planBytes, sprintBytes, sprintNext, planNext: planProjection(planBytes.toString('utf8'), from, to, action, lifecycleBlocker) }
}

// Runs inside the lifecycle lock. A failure before both files are written restores the originals; a failed
// commit leaves the two written files, the index, the lock and the journal in place for the owner.
function applyProjection(root, o, checked) {
  const { out, relPlan, planBytes, sprintBytes, sprintNext, planNext } = checked
  const again = inspect(root, o).out
  if (again.status !== 'READY' || again.planSha256 !== out.planSha256 || again.sprintSha256 !== out.sprintSha256) return fail(out, 'CONFLICT', 'FINAL_GUARD_CHANGED')
  let written = false
  try {
    writeTempThenRename(root, SPRINT_STATUS, sprintNext)
    writeTempThenRename(root, relPlan, planNext)
    written = true
    const reread = validate(root, o.id)
    if (!reread.valid || reread.actualLifecycle !== o['--to'] || reread.lifecycleSnapshot !== o['--to']) throw new Error('POST_WRITE_VALIDATION_FAILED')
    if (git(root, ['diff', '--cached', '--name-only']).stdout.trim()) throw new Error('DIRTY_INDEX_AFTER_WRITE')
    commitExact(root, [SPRINT_STATUS, relPlan], `chore(lifecycle): move story ${o.id} ${o['--from']} to ${o['--to']}`, { addFailed: 'STAGE_FAILED' })
    out.status = 'APPLIED'; out.lifecycleCommit = gitOutput(root, ['rev-parse', 'HEAD'])
    return out
  } catch (error) {
    if (!written) {
      writeTempThenRename(root, SPRINT_STATUS, sprintBytes); writeTempThenRename(root, relPlan, planBytes)
      out.recoveryClassification = 'CLEAN_BASE'
      return fail(out, 'CONFLICT', error.message)
    }
    out.recoveryClassification = 'BOTH_TARGETS_UNCOMMITTED'
    return fail(out, error.message === 'COMMIT_FAILED' ? 'ERROR' : 'CONFLICT', error.message)
  }
}

export function inspectLifecycle(root, o) {
  return inspect(root, o).out
}

export function applyLifecycle(root, o) {
  const checked = inspect(root, o)
  if (checked.out.status !== 'READY') return checked.out
  return runLifecycleTransaction(root, { storyId: o.id, action: 'reconcile_lifecycle', expectedHead: o['--expected-head'] }, () => applyProjection(root, o, checked))
}

function parseArgs(argv) {
  const [verb, id, ...tail] = argv
  if (!['check', 'apply'].includes(verb) || !STORY_ID.test(id ?? '') || tail.length % 2) throw new Error('USAGE')
  const o = { verb, id }
  for (let i = 0; i < tail.length; i += 2) {
    const key = tail[i], value = tail[i + 1]
    if (!['--from', '--to', '--expected-head', '--expected-plan-sha256', '--expected-sprint-sha256', '--next-action'].includes(key) || !value || o[key]) throw new Error('USAGE')
    o[key] = value
  }
  if (!o['--from'] || !o['--to'] || !SHA.test(o['--expected-head'] ?? '')) throw new Error('USAGE')
  if (verb === 'apply' && (!/^[0-9a-f]{64}$/.test(o['--expected-plan-sha256'] ?? '') || !/^[0-9a-f]{64}$/.test(o['--expected-sprint-sha256'] ?? '') || !o['--next-action'])) throw new Error('USAGE')
  return o
}

export function runReconcileCli(argv, cwd = process.cwd()) {
  let result
  try {
    const o = parseArgs(argv)
    const top = git(cwd, ['rev-parse', '--show-toplevel'])
    if (top.status !== 0) throw new Error('GIT_ROOT_UNAVAILABLE')
    const root = path.resolve(top.stdout.trim())
    result = o.verb === 'apply' ? applyLifecycle(root, o) : inspectLifecycle(root, o)
  } catch (error) {
    result = { valid: false, applicable: false, status: error.message === 'USAGE' ? 'INVALID' : 'ERROR', reasons: [error.message] }
  }
  process.stdout.write(`${JSON.stringify(result)}\n`)
  process.exitCode = CODES[result.status]
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) runReconcileCli(process.argv.slice(2))

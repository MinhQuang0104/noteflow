import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

import { frontmatter, validate as validateStoryPlan } from './check-story-plan.mjs'
import { inspectFinalization } from './check-story-finalization.mjs'
import { applyFinalization } from './finalize-story.mjs'
import { explicitApprovalInput, inspectCompletion } from './check-story-completion.mjs'
import { applyCompletion, recordHumanApproval } from './complete-story.mjs'
import { inspectStart, applyStart } from './start-story.mjs'
import { applyRework, checkpointImplementation, prepareAction, prepareRework, recordSliceReview, verifySlice, prepareStagedRecovery, applyStagedRecovery } from './v4-action-kernel.mjs'
import { prepareMetadataAbort, applyMetadataAbort } from './v4-metadata-recovery.mjs'
import { recordActionFinished, recordActionStarted, recordStoryCompleted, recordStoryReviewSnapshot } from './v4-observations.mjs'
import { pointerIdle, storyCheckoutState } from './v4-lifecycle-transaction.mjs'
import { checkLeadGeneration, assertLeadGeneration, activeMinutes, readRegistryRecord } from './story-registry.mjs'
import { normalizeChainBudgets, storyChainCoverage, storyChainStart } from './v4-chain-authorization.mjs'
import { isWorkerExecutor } from './v4-worker-executors.mjs'

export { pointerIdle, storyCheckoutState } from './v4-lifecycle-transaction.mjs'

export const V4_AUTHORIZED_ACTIONS = new Set([
  'start_story',
  'reconcile_lifecycle',
  'implement_slice',
  'verify_slice',
  'finalize_story',
  'complete_story'
])

const STORY_ACTIONS = new Set([
  'start_story',
  'reconcile_lifecycle',
  'request_gate',
  'finalize_story',
  'complete_story'
])
const SHA = /^[0-9a-f]{40,64}$/
export const CODES = Object.freeze({
  CONTINUE: 0,
  STOP: 3,
  STARTED: 0,
  DONE: 0,
  APPROVAL_DURABLE_PENDING_COMPLETION: 0,
  NOOP: 0,
  APPLIED: 0,
  HUMAN_GATE_REQUIRED: 0,
  REVIEW_REQUIRED: 0,
  READY: 0,
  AUTHORIZED: 0,
  TERMINAL: 0,
  NO_CHANGE: 0,
  CHECKPOINTED: 0,
  RECOVERY_REQUIRED: 6,
  STALE: 2,
  CONFLICT: 2,
  BLOCKED: 3,
  UNAUTHORIZED_ACTION: 3,
  HUMAN_REQUIRED: 3,
  RECONCILIATION_REQUIRED: 3,
  HUMAN_GATE_PENDING: 3,
  APPROVAL_PREVIEW_ONLY: 3,
  CHECKPOINT_UNRECORDED: 3,
  PLAN_UPDATE_PENDING: 3,
  RESUME_WORKTREE: 3,
  RERUN_REQUIRED: 3,
  INCONCLUSIVE: 3,
  INVALID: 4,
  ERROR: 5
})

export function exitCodeForStatus(status) {
  return CODES[status] ?? CODES.ERROR
}

const CLI_OPERATIONS = new Set([
  'prepare',
  'checkpoint',
  'verify',
  'record-review',
  'record_review',
  'record-owner-review',
  'prepare-rework',
  'apply-rework',
  'prepare-recovery-abort',
  'abort-unwritten-metadata',
  'prepare-staged-recovery',
  'apply-staged-recovery'
])
const CLI_USAGE = 'USAGE: run <epic.story> [--expected-head <sha>] [--operation <operation> --input <file>] [--approve-exact-scope] [--authorize-autopilot <json> | --revoke-autopilot | --extend-autopilot <json>] [--result-out <file under .agent-state/v4-scratch>]'
const AUTOPILOT_STATUS_ACTIONS = new Set(['implement_slice', 'verify_slice', 'finalize_story'])
const FENCED_OPERATIONS = new Set(['checkpoint', 'verify', 'record-review', 'record_review', 'prepare-rework', 'apply-rework'])

function planRelative(storyId) {
  return '_bmad-output/implementation-artifacts/story-' + storyId.replace('.', '-') + '-plan.md'
}

function git(root, args) {
  const result = spawnSync('git', ['-c', 'core.quotepath=false', '--no-optional-locks', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10000 })
  if (result.error || result.status === null) throw new Error('GIT_UNAVAILABLE')
  return result
}

function gitOutput(root, args, failure) {
  const result = git(root, args)
  if (result.status !== 0) throw new Error(failure)
  return result.stdout.trim()
}

export function autopilotInput(value, storyId, plan) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !['action', 'story_id', 'budgets', 'lead_vendor'].includes(key)) ||
      value.action !== 'authorize_autopilot' || value.story_id !== storyId ||
      !['codex', 'claude'].includes(value.lead_vendor) ||
      !value.budgets || typeof value.budgets !== 'object' || Array.isArray(value.budgets) ||
      Object.keys(value.budgets).some(key => !['max_slices', 'max_rework_per_slice', 'max_minutes_per_slice', 'max_extension_minutes_per_slice'].includes(key))) return null
  const budgets = {
    max_slices: value.budgets.max_slices ?? plan.slices?.length,
    max_rework_per_slice: value.budgets.max_rework_per_slice ?? 0,
    max_minutes_per_slice: value.budgets.max_minutes_per_slice ?? 60,
    // The owner ceiling for Lead time extensions (V4 loosening P2); 0 = none.
    max_extension_minutes_per_slice: value.budgets.max_extension_minutes_per_slice ?? 0
  }
  if (!Number.isInteger(budgets.max_slices) || budgets.max_slices < 1 ||
      !Number.isInteger(budgets.max_rework_per_slice) || budgets.max_rework_per_slice < 0 || budgets.max_rework_per_slice > 3 ||
      !Number.isInteger(budgets.max_minutes_per_slice) || budgets.max_minutes_per_slice < 5 || budgets.max_minutes_per_slice > 240 ||
      !Number.isInteger(budgets.max_extension_minutes_per_slice) || budgets.max_extension_minutes_per_slice < 0 || budgets.max_extension_minutes_per_slice > 480) return null
  return { budgets, lead_vendor: value.lead_vendor }
}

/**
 * The owner ceiling for Lead time extensions of the current slice: `granted` is the sum of every grant (Plan `time_extensions` of the
 * authorization and registry `timeExtensions` of a chain Story) for `sliceId`.
 */
export function extensionLedger(authority, record, sliceId) {
  const ceiling = authority?.budgets?.max_extension_minutes_per_slice ?? 0
  const granted = [...(authority?.time_extensions ?? []), ...(record?.timeExtensions ?? [])]
    .filter(item => item?.slice_id === sliceId).reduce((sum, item) => sum + (Number(item.minutes) || 0), 0)
  return { ceiling, granted, remaining: Math.max(0, ceiling - granted) }
}

/** `options.ceiling`: a Lead extension, refused past the owner ceiling (EXTENSION_CEILING_EXCEEDED). The owner's own extension is unbounded. */
export function extensionInput(value, storyId, plan, options = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 4 || Object.keys(value).some(key => !['action', 'story_id', 'slice_id', 'minutes'].includes(key)) ||
      value.action !== 'extend_autopilot' || value.story_id !== storyId ||
      !Number.isInteger(value.minutes) || value.minutes < 5 || value.minutes > 240) return { error: 'AUTOPILOT_EXTENSION_INVALID' }
  if (value.slice_id !== plan.current_slice) return { error: 'AUTOPILOT_EXTENSION_SLICE_NOT_CURRENT' }
  if (options.ceiling === true && value.minutes > extensionLedger(plan.autopilot, options.record, value.slice_id).remaining) return { error: 'EXTENSION_CEILING_EXCEEDED' }
  return { slice_id: value.slice_id, minutes: value.minutes }
}

function sameAutopilotRecord(left, right) {
  const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value
  return JSON.stringify(stable(left)) === JSON.stringify(stable(right))
}

// The latest extension for the current slice (an owner grant in the Plan, or a Lead grant in the registry record of a chain Story)
// opens a fresh time window from when it was granted.
function sliceTimeWindow(authority, sliceId, record = null) {
  const granted = [...(authority.time_extensions ?? []), ...(record?.timeExtensions ?? [])].filter(item => item?.slice_id === sliceId)
    .sort((left, right) => Date.parse(left.granted_at) - Date.parse(right.granted_at)).at(-1)
  return granted ? { start: Date.parse(granted.granted_at), minutes: granted.minutes, extended_at: granted.granted_at } : null
}

function writePlanAtomic(root, relative, value) {
  const file = path.join(root, relative)
  const temp = `${file}.${randomUUID()}.tmp`
  try { writeFileSync(temp, value, { flag: 'wx' }); renameSync(temp, file) }
  finally { if (existsSync(temp)) unlinkSync(temp) }
}

function authorityYaml(record) {
  return ['autopilot:', '  schema_version: 1', `  authorized_at: ${JSON.stringify(record.authorized_at)}`,
    `  authorized_plan_digest: ${record.authorized_plan_digest}`, `  authorized_head: ${record.authorized_head}`,
    '  budgets:', `    max_slices: ${record.budgets.max_slices}`,
    `    max_rework_per_slice: ${record.budgets.max_rework_per_slice}`,
    `    max_minutes_per_slice: ${record.budgets.max_minutes_per_slice}`,
    ...(record.budgets.max_extension_minutes_per_slice > 0 ? [`    max_extension_minutes_per_slice: ${record.budgets.max_extension_minutes_per_slice}`] : []),
    `  lead_vendor: ${record.lead_vendor}`, '  revoked: false'].join('\n')
}

function autopilotRecovery(root, relative, lock) {
  return {
    lock_path: lock,
    plan_path: path.join(root, relative),
    index_path: path.resolve(root, gitOutput(root, ['rev-parse', '--git-path', 'index'], 'GIT_INDEX_UNAVAILABLE')),
    procedure: 'Inspect HEAD, the Plan worktree and index blobs, then reconcile or preserve partial evidence before removing the lock.'
  }
}

function canonicalPlanBlob(root, relative, bytes) {
  const result = spawnSync('git', ['--no-optional-locks', 'hash-object', '--path', relative, '--stdin'], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10000, input: bytes
  })
  if (result.error || result.status !== 0) throw new Error('PLAN_BLOB_UNAVAILABLE')
  return result.stdout.trim()
}

export function recordAutopilot(root, storyId, expectedHead, { authorization, revoke = false, extension } = {}) {
  let lock
  let lockOwned = false
  let mutated = false
  let released = false
  let recovery
  try {
    if (!/^\d+\.\d+$/.test(storyId ?? '') || !SHA.test(expectedHead ?? '') ||
        [Boolean(authorization), revoke === true, Boolean(extension)].filter(Boolean).length !== 1) return invalidResult('AUTOPILOT_INPUT_REQUIRED')
    const extend = Boolean(extension)
    const relative = planRelative(storyId)
    if (!existsSync(path.join(root, relative))) return invalidResult('PLAN_MISSING')
    const common = gitOutput(root, ['rev-parse', '--git-common-dir'], 'GIT_COMMON_DIR_UNAVAILABLE')
    const legacyLock = path.resolve(root, common, 'v4-autopilot-authority.lock')
    lock = existsSync(legacyLock) ? legacyLock : path.resolve(root, common, `v4-autopilot-authority-${storyId}.lock`)
    recovery = autopilotRecovery(root, relative, lock)
    if (existsSync(lock)) return { status: 'RECOVERY_REQUIRED', authorized: false, reasons: ['AUTOPILOT_TRANSACTION_LOCKED'], recovery }
    if (!pointerIdle(root)) return { status: 'BLOCKED', authorized: false, reasons: ['V3_POINTER_NOT_IDLE'] }
    const head = gitOutput(root, ['rev-parse', 'HEAD'], 'HEAD_UNAVAILABLE')
    if (head !== expectedHead) return { status: 'STALE', authorized: false, reasons: ['EXPECTED_HEAD_MISMATCH'] }
    const checkout = checkoutBlock(root, storyId)
    if (checkout) return checkout
    const before = readFileSync(path.join(root, relative), 'utf8')
    const plan = frontmatter(before)
    const input = revoke || extend ? null : autopilotInput(authorization, storyId, plan)
    if (!revoke && !extend && !input) return invalidResult('AUTOPILOT_INPUT_INVALID')
    const grant = extend ? extensionInput(extension, storyId, plan) : null
    if (grant?.error) return invalidResult(grant.error)
    const checked = validateStoryPlan(root, storyId)
    const approvalOnly = plan.next_action?.kind === 'complete_story' && checked.reasons.length > 0 &&
      checked.reasons.every(reason => reason === 'DISCLOSURES_NOT_ACKNOWLEDGED')
    if (!checked.valid && !approvalOnly) return { status: checked.status, authorized: false, reasons: checked.reasons }
    if ((revoke || extend) && !plan.autopilot) return { status: 'BLOCKED', authorized: false, reasons: ['NO_AUTOPILOT_AUTHORIZATION'] }
    if (plan.autopilot?.revoked === true) return { status: 'NOOP', authorized: false, reasons: ['AUTOPILOT_REVOKED'] }
    if (!revoke && !extend && plan.autopilot) return { status: 'BLOCKED', authorized: false, reasons: ['AUTOPILOT_ALREADY_AUTHORIZED'] }
    const dirty = gitOutput(root, ['status', '--porcelain', '--untracked-files=all'], 'WORKTREE_UNAVAILABLE')
    if (dirty) return { status: 'BLOCKED', authorized: false, reasons: ['DIRTY_WORKTREE'] }
    try { writeFileSync(lock, `${storyId}:${expectedHead}\n`, { flag: 'wx' }); lockOwned = true }
    catch { return { status: 'RECOVERY_REQUIRED', authorized: false, reasons: ['AUTOPILOT_TRANSACTION_LOCKED'], recovery } }
    if (gitOutput(root, ['rev-parse', 'HEAD'], 'HEAD_UNAVAILABLE') !== expectedHead ||
        readFileSync(path.join(root, relative), 'utf8') !== before) return { status: 'STALE', authorized: false, reasons: ['AUTOPILOT_GUARD_CHANGED'] }
    const committedPlan = git(root, ['show', `${expectedHead}:${relative}`])
    if (committedPlan.status !== 0) throw new Error('PLAN_BLOB_UNAVAILABLE')
    const extensionRecord = grant ? { slice_id: grant.slice_id, minutes: grant.minutes, granted_at: new Date().toISOString() } : null
    const record = revoke ? { ...plan.autopilot, revoked: true }
      : extend ? { ...plan.autopilot, time_extensions: [...(plan.autopilot.time_extensions ?? []), extensionRecord] } : {
      schema_version: 1, authorized_at: new Date().toISOString(),
      authorized_plan_digest: `sha256:${createHash('sha256').update(committedPlan.stdout, 'utf8').digest('hex')}`,
      authorized_head: expectedHead, budgets: input.budgets, lead_vendor: input.lead_vendor, revoked: false
    }
    let next
    if (revoke || extend) {
      const marker = /^autopilot:\s*$/m.exec(before)
      if (!marker) return invalidResult('AUTOPILOT_RECORD_MISSING')
      const end = before.slice(marker.index + marker[0].length).search(/^\S/m)
      const stop = end < 0 ? before.length : marker.index + marker[0].length + end
      const block = before.slice(marker.index, stop)
      if (!/^  revoked: false[ \t]*$/m.test(block)) return invalidResult('AUTOPILOT_RECORD_INVALID')
      if (revoke) next = before.slice(0, marker.index) + block.replace(/^  revoked: false[ \t]*$/m, '  revoked: true') + before.slice(stop)
      else {
        const eol = block.includes('\r\n') ? '\r\n' : '\n'
        const item = [`    - slice_id: ${JSON.stringify(extensionRecord.slice_id)}`, `      minutes: ${extensionRecord.minutes}`,
          `      granted_at: ${JSON.stringify(extensionRecord.granted_at)}`]
        const lines = (/^  time_extensions:[ \t]*$/m.test(block) ? item : ['  time_extensions:', ...item]).join(eol)
        const body = block.endsWith(eol) ? block : block + eol
        next = before.slice(0, marker.index) + body + lines + eol + before.slice(stop)
      }
      if (extend && !sameAutopilotRecord(frontmatter(next).autopilot, record)) return invalidResult('AUTOPILOT_RECORD_INVALID')
    } else {
      const delimiter = /\r?\n---(?=\r?\n|$)/.exec(before)
      if (!delimiter) return invalidResult('INVALID_FRONTMATTER')
      next = before.slice(0, delimiter.index) + '\n' + authorityYaml(record) + before.slice(delimiter.index)
    }
    writePlanAtomic(root, relative, next)
    mutated = true
    const afterCheck = validateStoryPlan(root, storyId)
    if (!afterCheck.valid && !(approvalOnly && afterCheck.reasons.every(reason => reason === 'DISCLOSURES_NOT_ACKNOWLEDGED'))) throw new Error(`POST_AUTOPILOT_VALIDATION_FAILED:${afterCheck.reasons.join(',')}`)
    if (git(root, ['add', '--', relative]).status !== 0) throw new Error('STAGE_FAILED')
    const staged = gitOutput(root, ['diff', '--cached', '--name-only', 'HEAD', '--'], 'STAGED_PATHS_FAILED').split(/\r?\n/).filter(Boolean)
    if (staged.length !== 1 || staged[0] !== relative) throw new Error('STAGED_AUTOPILOT_SCOPE_MISMATCH')
    const expectedBlob = canonicalPlanBlob(root, relative, next)
    if (gitOutput(root, ['rev-parse', `:${relative}`], 'INDEX_PLAN_UNAVAILABLE') !== expectedBlob) throw new Error('STAGED_AUTOPILOT_BLOB_MISMATCH')
    const tree = gitOutput(root, ['write-tree'], 'WRITE_TREE_FAILED')
    const treePaths = gitOutput(root, ['diff-tree', '--no-commit-id', '--name-only', '-r', expectedHead, tree], 'TREE_SCOPE_UNAVAILABLE').split(/\r?\n/).filter(Boolean)
    if (treePaths.length !== 1 || treePaths[0] !== relative ||
        gitOutput(root, ['rev-parse', `${tree}:${relative}`], 'TREE_PLAN_UNAVAILABLE') !== expectedBlob) throw new Error('AUTOPILOT_TREE_SCOPE_MISMATCH')
    if (readFileSync(path.join(root, relative), 'utf8') !== next) throw new Error('AUTOPILOT_WORKTREE_CHANGED')
    const message = extend ? `chore(story-${storyId}): extend autopilot time for slice ${grant.slice_id}`
      : `chore(story-${storyId}): ${revoke ? 'revoke' : 'record'} autopilot authorization`
    const commit = gitOutput(root, ['commit-tree', tree, '-p', expectedHead, '-m', message], 'COMMIT_TREE_FAILED')
    if (git(root, ['update-ref', 'HEAD', commit, expectedHead]).status !== 0) throw new Error('HEAD_UPDATE_FAILED')
    if (gitOutput(root, ['rev-parse', 'HEAD'], 'HEAD_UNAVAILABLE') !== commit ||
        gitOutput(root, ['rev-parse', `HEAD:${relative}`], 'COMMITTED_PLAN_UNAVAILABLE') !== expectedBlob) throw new Error('COMMITTED_AUTOPILOT_BLOB_MISMATCH')
    if (gitOutput(root, ['rev-parse', `:${relative}`], 'INDEX_PLAN_UNAVAILABLE') !== expectedBlob ||
        readFileSync(path.join(root, relative), 'utf8') !== next) throw new Error('AUTOPILOT_POSTCOMMIT_DRIFT')
    released = true
    return { status: revoke || extend ? 'APPLIED' : 'AUTHORIZED', authorized: !revoke, valid: true, autopilot: record,
      commit, committed_plan_blob: expectedBlob }
  } catch (error) { return { status: mutated ? 'RECOVERY_REQUIRED' : 'ERROR', authorized: false, reasons: [error.message], ...(mutated ? { recovery } : {}) } }
  finally { if (lockOwned && (!mutated || released) && existsSync(lock)) unlinkSync(lock) }
}

function storyLifecycle(root, storyId) {
  try { return frontmatter(readFileSync(path.join(root, planRelative(storyId)), 'utf8')).lifecycle_snapshot ?? null } catch { return null }
}

function checkoutBlock(root, storyId) {
  if (storyLifecycle(root, storyId) === 'done') return null
  const state = storyCheckoutState(root, storyId)
  return state.status === 'READY' ? null : state
}

function invalidResult(reason) {
  return { status: 'INVALID', authorized: false, valid: false, reasons: [reason] }
}

function runnerActionContext(root, storyId, action, expectedHead, options = {}) {
  return {
    story_id: storyId,
    action,
    invocation_id: options.invocationId ?? null,
    session_id: options.sessionId ?? null,
    attempt_id: options.attemptId ?? expectedHead,
    payload: { expected_head: expectedHead, operation: action },
    provenance: { kind: 'v4_runner', source: 'v4-story-runner', operation: action },
  }
}

function runRunnerAction(root, storyId, action, expectedHead, options, apply, after = null) {
  recordActionStarted(root, runnerActionContext(root, storyId, action, expectedHead, options))
  let result
  try { result = apply() } catch (error) { result = { status: 'ERROR', authorized: false, reasons: [error.message] } }
  recordActionFinished(root, { ...runnerActionContext(root, storyId, action, expectedHead, options), payload: {
    expected_head: expectedHead, operation: action, result_status: result.status, next_action: result.next_action ?? null,
  } })
  if (after) after(result)
  return result
}

export function humanApprovalIntent(value) {
  return explicitApprovalInput(value)
}

export function routeAction(input = {}) {
  const action = input.nextAction?.kind
  const target = input.nextAction?.target
  if (typeof action !== 'string') return invalidResult('NEXT_ACTION_MISSING')
  if ((STORY_ACTIONS.has(action) && target !== 'story') ||
      (!STORY_ACTIONS.has(action) && typeof target !== 'string')) {
    return { status: 'INVALID', authorized: false, reasons: ['INVALID_ACTION_TARGET'] }
  }
  if (action === 'start_story') {
    if (input.helperStatus !== 'READY') return { status: input.helperStatus ?? 'BLOCKED', authorized: false, reasons: ['START_HELPER_NOT_READY'] }
    return { status: 'READY', authorized: true, action, stopCondition: 'STORY_STARTED', durableActionCount: 1 }
  }
  if (action === 'finalize_story') {
    if (target !== 'story') return invalidResult('INVALID_ACTION_TARGET')
    if (input.lifecycle !== 'in-progress') return { status: 'BLOCKED', authorized: false, reasons: ['LIFECYCLE_NOT_IN_PROGRESS'] }
    if (input.executionStatus !== 'in-progress') return { status: 'BLOCKED', authorized: false, reasons: ['EXECUTION_STATUS_NOT_IN_PROGRESS'] }
    if (input.helperStatus !== 'READY') {
      return { status: input.helperStatus ?? 'BLOCKED', authorized: false, reasons: ['FINALIZATION_HELPER_NOT_READY'] }
    }
    if (!['READY', 'READY_WITH_DISCLOSURES'].includes(input.doneGateDisposition)) {
      return { status: 'BLOCKED', authorized: false, reasons: ['DONE_GATE_NOT_FINALIZABLE'] }
    }
    if (input.humanApprovalPresent === true) {
      return { status: 'BLOCKED', authorized: false, reasons: ['HUMAN_APPROVAL_NOT_EXPECTED_BEFORE_FINALIZE'] }
    }
    return {
      status: 'READY',
      authorized: true,
      action,
      stopCondition: 'HUMAN_GATE_REQUIRED',
      durableActionCount: 1
    }
  }
  if (action === 'complete_story') {
    if (target !== 'story') return invalidResult('INVALID_ACTION_TARGET')
    if (input.lifecycle !== 'review') return { status: 'BLOCKED', authorized: false, action, reasons: ['LIFECYCLE_NOT_REVIEW'] }
    if (input.executionStatus !== 'complete') return { status: 'BLOCKED', authorized: false, action, reasons: ['EXECUTION_STATUS_NOT_COMPLETE'] }
    if (input.humanApprovalPresent !== true) return { status: 'BLOCKED', authorized: false, action, reasons: ['HUMAN_APPROVAL_REQUIRED'] }
    if (input.completionStatus !== 'READY' || input.humanApprovalFresh !== true) {
      return { status: input.completionStatus ?? 'STALE', authorized: false, action, reasons: ['HUMAN_APPROVAL_STALE'] }
    }
    return {
      status: 'READY',
      authorized: true,
      action,
      stopCondition: 'TERMINAL_DONE',
      durableActionCount: 1
    }
  }
  if (action === 'review_slice') {
    return { status: 'UNAUTHORIZED_ACTION', authorized: false, action, reasons: ['STANDALONE_REVIEW_SLICE_DISABLED'] }
  }
  if (V4_AUTHORIZED_ACTIONS.has(action)) {
    return { status: 'AUTHORIZED', authorized: true, action, durableActionCount: 1 }
  }
  return { status: 'UNAUTHORIZED_ACTION', authorized: false, action, reasons: ['ACTION_NOT_AUTHORIZED'] }
}

export function runV4Story(root, storyId, options = {}) {
  try {
    if (!/^\d+\.\d+$/.test(storyId ?? '')) return invalidResult('INVALID_STORY_ID')
    if (!existsSync(path.join(root, planRelative(storyId)))) return invalidResult('PLAN_MISSING')
    if (options.autopilotAuthorization || options.revokeAutopilot || options.autopilotExtension) {
      if (options.approval || options.approveExactScope || options.operation || options.kernel || options.startFingerprint) return invalidResult('AUTOPILOT_OPERATION_CONFLICT')
      return recordAutopilot(root, storyId, options.expectedHead ?? gitOutput(root, ['rev-parse', 'HEAD'], 'HEAD_UNAVAILABLE'),
        { authorization: options.autopilotAuthorization, revoke: options.revokeAutopilot === true, extension: options.autopilotExtension })
    }
    if (!pointerIdle(root)) return { status: 'BLOCKED', authorized: false, reasons: ['V3_POINTER_NOT_IDLE'] }
    const head = gitOutput(root, ['rev-parse', 'HEAD'], 'HEAD_UNAVAILABLE')
    const expectedHead = options.expectedHead ?? head
    if (!SHA.test(expectedHead)) return invalidResult('INVALID_EXPECTED_HEAD')
    if (head !== expectedHead) return { status: 'STALE', authorized: false, reasons: ['EXPECTED_HEAD_MISMATCH'] }
    const wrongCheckout = checkoutBlock(root, storyId)
    if (wrongCheckout) return wrongCheckout
    const recoveryOperation = options.operation ?? options.kernel?.operation
    if (['prepare-staged-recovery', 'apply-staged-recovery'].includes(recoveryOperation)) {
      const input = options.input ?? options.kernel?.input
      if (options.approval || options.approveExactScope || !input || input.story_id !== storyId || input.action !== 'implement_slice') return invalidResult('MAINTENANCE_INPUT_MISMATCH')
      // Partial Plan metadata is not a new Story action. The recovery kernel
      // validates the original Plan and exact journal-derived projection.
      return recoveryOperation === 'prepare-staged-recovery'
        ? prepareStagedRecovery(root, { ...input, operation: recoveryOperation })
        : applyStagedRecovery(root, { ...input, operation: recoveryOperation })
    }
    const planPath = planRelative(storyId)
    const plan = frontmatter(readFileSync(path.join(root, planPath), 'utf8'))
    const planCheck = validateStoryPlan(root, storyId)
    const completionApprovalBlock = plan.next_action?.kind === 'complete_story' &&
      planCheck.reasons.length > 0 && planCheck.reasons.every(reason => reason === 'DISCLOSURES_NOT_ACKNOWLEDGED')
    if (!planCheck.valid && !completionApprovalBlock) {
      return {
        status: planCheck.status,
        authorized: false,
        reasons: planCheck.reasons
      }
    }
    const approvalInput = options.approval ?? (options.approveExactScope
      ? { action: 'approve_exact_scope', disclosures_acknowledged: true }
      : null)
    if (approvalInput) {
      return recordHumanApproval(root, storyId, expectedHead, approvalInput)
    }
    if (plan.lifecycle_snapshot === 'done') {
      return inspectCompletion(root, storyId, expectedHead)
    }
    const explicitKernelOperation = options.operation ?? options.kernel?.operation
    if (explicitKernelOperation !== undefined) {
      let input = options.input ?? options.kernel?.input
      if (!input || typeof input !== 'object' || Array.isArray(input)) return invalidResult('KERNEL_INPUT_REQUIRED')
      if ((plan.autopilot?.revoked === false || storyChainStart(root, storyId)) && FENCED_OPERATIONS.has(explicitKernelOperation) &&
          input.recovery_authorized !== true && input.recovery?.authorized !== true) {
        const fence = checkLeadGeneration(root, storyId, options.leadGeneration)
        if (fence.status !== 'READY') return { ...fence, authorized: false }
        input = { ...input, lead_generation: options.leadGeneration }
      }
      if (explicitKernelOperation === 'prepare-rework' || explicitKernelOperation === 'apply-rework') {
        if (input.action !== 'rework_slice' || input.story_id !== storyId || input.slice_id !== plan.current_slice ||
            input.expected_head !== expectedHead || input.maintenance_authorization !== 'V4_LITE_REWORK') {
          return invalidResult('MAINTENANCE_INPUT_MISMATCH')
        }
        if (explicitKernelOperation === 'prepare-rework') return prepareRework(root, { ...input, operation: 'prepare-rework' })
        return runRunnerAction(root, storyId, 'rework_slice', expectedHead, options,
          () => applyRework(root, { ...input, operation: 'apply-rework' }))
      }
      if (plan.next_action?.kind === 'implement_slice') {
        if (input.story_id !== storyId || input.action !== 'implement_slice' || input.slice_id !== plan.next_action.target) {
          return invalidResult('KERNEL_INPUT_PLAN_MISMATCH')
        }
        if (explicitKernelOperation === 'prepare') return prepareAction(root, { ...input, operation: 'prepare' })
        if (explicitKernelOperation === 'checkpoint') return checkpointImplementation(root, { ...input, operation: 'checkpoint' })
        return invalidResult('KERNEL_OPERATION_UNSUPPORTED')
      }
      if (plan.next_action?.kind === 'verify_slice') {
        if (input.story_id !== storyId || input.action !== 'verify_slice' || input.slice_id !== plan.next_action.target) {
          return invalidResult('KERNEL_INPUT_PLAN_MISMATCH')
        }
        if (explicitKernelOperation === 'prepare-recovery-abort') return prepareMetadataAbort(root, input)
        if (explicitKernelOperation === 'abort-unwritten-metadata') return applyMetadataAbort(root, input)
        if (explicitKernelOperation === 'prepare') return prepareAction(root, { ...input, operation: 'prepare' })
        if (explicitKernelOperation === 'verify') return verifySlice(root, { ...input, operation: 'verify' })
        if (explicitKernelOperation === 'record-review' || explicitKernelOperation === 'record_review') {
          if (input.review?.reviewer?.type === 'human') return invalidResult('OWNER_REVIEW_OPERATION_REQUIRED')
          return recordSliceReview(root, { ...input, operation: 'record-review' })
        }
        if (explicitKernelOperation === 'record-owner-review') {
          const reviewer = input.review?.reviewer
          if (reviewer?.type === 'ai_reviewer') return invalidResult('OWNER_REVIEW_REJECTS_AI_REVIEWER')
          return recordSliceReview(root, { ...input, operation: 'record-review', review: {
            ...input.review,
            reviewer: { ...(reviewer && typeof reviewer === 'object' ? reviewer : { vendor: null, independent: false }), type: 'human' }
          } })
        }
        return invalidResult('KERNEL_OPERATION_UNSUPPORTED')
      }
      return { status: 'UNAUTHORIZED_ACTION', authorized: false, reasons: ['KERNEL_ACTION_NOT_CURRENT'] }
    }
    const decisionInput = {
      nextAction: plan.next_action,
      lifecycle: plan.lifecycle_snapshot,
      executionStatus: plan.execution_status,
      humanApprovalPresent: plan.human_approval !== undefined && plan.human_approval !== null
    }
    if (plan.next_action?.kind === 'start_story') {
      if (!options.expectedHead) return { status: 'BLOCKED', authorized: false, reasons: ['EXPLICIT_EXPECTED_HEAD_REQUIRED'] }
      const startOptions = { excludeUnrelated: options.excludeUnrelated ?? [] }
      const helper = inspectStart(root, storyId, expectedHead, startOptions)
      const route = routeAction({ ...decisionInput, helperStatus: helper.status })
      if (!route.authorized) return { ...route, helper }
      if (!options.startFingerprint) return { status: 'BLOCKED', authorized: false, reasons: ['START_PREVIEW_FINGERPRINT_REQUIRED'], helper }
      return runRunnerAction(root, storyId, 'start_story', expectedHead, options,
        () => applyStart(root, storyId, expectedHead, options.startFingerprint, startOptions))
    }
    if (plan.next_action?.kind === 'complete_story') {
      const helper = inspectCompletion(root, storyId, expectedHead)
      const route = routeAction({
        ...decisionInput,
        humanApprovalFresh: helper.approval_fresh,
        completionStatus: helper.status
      })
      if (!route.authorized) return { ...route, helper, snapshot: helper.preview }
      return runRunnerAction(root, storyId, 'complete_story', expectedHead, options,
        () => applyCompletion(root, storyId, expectedHead),
        result => {
          if (result.status === 'DONE') recordStoryCompleted(root, {
            story_id: storyId,
            action: 'complete_story',
            invocation_id: options.invocationId ?? null,
            session_id: options.sessionId ?? null,
            attempt_id: options.attemptId ?? expectedHead,
            approval_present: decisionInput.humanApprovalPresent === true,
            approval_fresh: helper.approval_fresh === true,
            payload: { result_status: result.status, expected_head: expectedHead },
            provenance: { kind: 'completion_transaction', source: 'v4-story-runner' },
          })
        })
    }
    if (plan.next_action?.kind === 'finalize_story') {
      let assertFence
      if (plan.autopilot?.revoked === false || storyChainStart(root, storyId)) {
        const fence = checkLeadGeneration(root, storyId, options.leadGeneration)
        if (fence.status !== 'READY') return { ...fence, authorized: false }
        assertFence = freshRoot => assertLeadGeneration(freshRoot, storyId, options.leadGeneration)
      }
      const helper = inspectFinalization(root, storyId, expectedHead)
      const route = routeAction({
        ...decisionInput,
        helperStatus: helper.status,
        doneGateDisposition: helper.done_gate_disposition
      })
      if (!route.authorized) return { ...route, helper }
      return runRunnerAction(root, storyId, 'finalize_story', expectedHead, options,
        () => applyFinalization(root, storyId, expectedHead, { assertFence }),
        result => {
          if (result.status === 'HUMAN_GATE_REQUIRED') recordStoryReviewSnapshot(root, {
            story_id: storyId,
            action: 'finalize_story',
            invocation_id: options.invocationId ?? null,
            session_id: options.sessionId ?? null,
            attempt_id: options.attemptId ?? expectedHead,
            finalization_status: result.status,
            payload: { result_status: result.status, expected_head: expectedHead, review_head: result.review_head ?? expectedHead },
            provenance: { kind: 'finalization_transaction', source: 'v4-story-runner' },
          })
        })
    }
    return routeAction(decisionInput)
  } catch (error) {
    return { status: 'ERROR', authorized: false, reasons: [error.message] }
  }
}

function isAncestor(root, ancestor, descendant) {
  if (!SHA.test(ancestor ?? '') || !SHA.test(descendant ?? '')) return false
  return git(root, ['merge-base', '--is-ancestor', ancestor, descendant]).status === 0
}

function currentAttempt(slice) {
  if (Number.isInteger(slice?.current_attempt?.attempt_id) && slice.current_attempt.attempt_id > 0) {
    return slice.current_attempt.attempt_id
  }
  const history = Array.isArray(slice?.attempt_history) ? slice.attempt_history : []
  const latest = history.at(-1)?.attempt_id
  return Number.isInteger(latest) && latest > 0 ? latest : 1
}

function sliceScope(slice) {
  const paths = slice?.scope?.paths
  if (Array.isArray(paths)) return paths.filter(value => typeof value === 'string' && value.length > 0)
  return []
}

export function firstSliceCommit(root, authorizedHead, slice) {
  const end = SHA.test(slice?.checkpoint_commit ?? '') ? slice.checkpoint_commit : 'HEAD'
  if (!isAncestor(root, authorizedHead, end) || authorizedHead === end) return null
  // A slice that records where it started owns its own window: a later slice
  // sharing scope paths with an earlier one must not inherit the earlier
  // slice's first commit. Only a baseline between the authorization and the
  // end is usable; anything else keeps the authorization-wide window.
  const baseline = slice?.baseline_commit
  const own = SHA.test(baseline ?? '') && isAncestor(root, authorizedHead, baseline) && isAncestor(root, baseline, end)
  const from = own ? baseline : authorizedHead
  if (from === end) return null
  const paths = sliceScope(slice)
  const read = withPaths => {
    const args = ['log', '--format=%H%x09%ct', '--reverse', `${from}..${end}`]
    if (withPaths && paths.length) args.push('--', ...paths)
    const result = git(root, args)
    if (result.status !== 0) throw new Error('SLICE_COMMIT_HISTORY_UNAVAILABLE')
    return result.stdout.trim().split(/\r?\n/).find(Boolean)
  }
  const line = read(true) ?? (own ? read(false) : undefined)
  if (!line) return null
  const match = /^([0-9a-f]{40,64})\t(\d+)$/.exec(line.trim())
  if (!match) throw new Error('SLICE_COMMIT_TIMESTAMP_INVALID')
  return { commit: match[1], timestamp: Number(match[2]) }
}

function recoveryPending(root, storyId) {
  const common = path.resolve(root, gitOutput(root, ['rev-parse', '--git-common-dir'], 'GIT_COMMON_DIR_UNAVAILABLE'))
  if (existsSync(path.join(common, 'v4-autopilot-authority.lock')) ||
      existsSync(path.join(common, `v4-autopilot-authority-${storyId}.lock`))) return true
  for (const directory of ['noteflow-v4-transactions', 'noteflow-v4-lifecycle']) {
    const folder = path.join(common, directory)
    if (!existsSync(folder)) continue
    for (const name of readdirSync(folder)) {
      if (!name.endsWith('.json')) continue
      try {
        const record = JSON.parse(readFileSync(path.join(folder, name), 'utf8'))
        if (record.story_id === storyId && (record.phase === 'RECOVERY_REQUIRED' || record.recovery_required === true)) return true
      } catch {
        // A malformed transaction is itself a recovery condition for this
        // Story only when its filename cannot be read as an unrelated file.
      }
    }
  }
  return false
}

// V4 loosening P1: the slice time budget counts active minutes from the registry activity ledger (fed by driver heartbeats),
// since the latest owner extension when there is one. A Story with no activity yet counts 0, never wall-clock time.
function autopilotBudgetSnapshot(root, plan, record = null) {
  const authority = plan.autopilot
  const maxSlices = authority.budgets.max_slices
  const maxRework = authority.budgets.max_rework_per_slice
  const checkpointedSlices = (Array.isArray(plan.slices) ? plan.slices : [])
    .filter(slice => SHA.test(slice?.checkpoint_commit ?? '') &&
      slice.checkpoint_commit !== authority.authorized_head &&
      isAncestor(root, authority.authorized_head, slice.checkpoint_commit)).length
  const slice = (plan.slices ?? []).find(item => item?.id === plan.current_slice)
  const attemptId = currentAttempt(slice)
  const reworkUsed = Math.max(0, attemptId - 1)
  const first = firstSliceCommit(root, authority.authorized_head, slice)
  const extensionWindow = sliceTimeWindow(authority, plan.current_slice, record)
  const maxMinutes = extensionWindow?.minutes ?? authority.budgets.max_minutes_per_slice
  const elapsedMinutes = activeMinutes(record, plan.current_slice, extensionWindow ? extensionWindow.start : 0)
  return {
    slices: {
      used: checkpointedSlices,
      max: maxSlices,
      remaining: Math.max(0, maxSlices - checkpointedSlices)
    },
    rework: {
      used: reworkUsed,
      max: maxRework,
      remaining: Math.max(0, maxRework - reworkUsed)
    },
    time: {
      elapsed_minutes: elapsedMinutes,
      max_minutes: maxMinutes,
      remaining_minutes: Math.max(0, maxMinutes - elapsedMinutes),
      first_commit: first?.commit ?? null,
      ...(extensionWindow ? { extended_at: extensionWindow.extended_at } : {}),
      extension: extensionLedger(authority, record, plan.current_slice)
    }
  }
}

function autopilotStatusStop(nextAction, reasons, budgetsRemaining = null, extra = {}) {
  return { status: 'STOP', next_action: nextAction ?? null, reasons, budgets_remaining: budgetsRemaining, ...extra }
}

/**
 * The phase boundary the Plan's next action opens, or null inside a phase.
 * Phases (owner decisions PB-1..PB-3, 2026-12-12): start; each Lead slice
 * (implement_slice of an `executor: lead` slice, with its verify and rework);
 * verification and review of a worker slice (verify_slice after the worker's
 * dispatch and checkpoint); finalize. Dispatching a worker slice, and its
 * rework, stay inside the current phase.
 */
export function phaseBoundary(plan) {
  const kind = plan?.next_action?.kind
  if (kind === 'finalize_story') return 'finalize_story'
  if (kind !== 'implement_slice' && kind !== 'verify_slice') return null
  const sliceId = plan.next_action.target ?? plan.current_slice
  const slice = (Array.isArray(plan.slices) ? plan.slices : []).find(item => item?.id === sliceId)
  const worker = isWorkerExecutor(slice?.executor)
  if (kind === 'implement_slice' && !worker) return `implement_slice:${sliceId}`
  if (kind === 'verify_slice' && worker) return `verify_slice:${sliceId}`
  return null
}

/**
 * The authority a Story runs under: its Plan `autopilot` record, or else the covering chain authorization of a Story started in chain
 * mode (budgets from its entry, counted from the chain base). Returns `{ authority, kind }` or `{ reasons }`.
 */
function resolveAuthority(root, storyId, plan) {
  let authority = plan.autopilot
  let kind = 'autopilot'
  if (!authority) {
    const start = storyChainStart(root, storyId)
    const coverage = start ? storyChainCoverage(root, storyId, plan.story?.normative_digest) : null
    if (!coverage?.covered) return { reasons: coverage?.reasons?.includes('CHAIN_REVOKED') ? ['REVOKED'] : ['NO_AUTHORIZATION'] }
    const budgets = normalizeChainBudgets(coverage.budgets, Array.isArray(plan.slices) ? plan.slices.length : 0)
    if (!budgets) return { reasons: ['CHAIN_BUDGETS_INVALID'] }
    authority = { budgets, authorized_head: start.chainBaseCommit, revoked: false }
    kind = 'chain'
  }
  return authority.revoked === true ? { reasons: ['REVOKED'] } : { authority, kind }
}

/**
 * What the Lead may do on its own under the Story's authorization (V4 loosening P2): the authority, its kind, and the budget snapshot
 * (rework used/remaining, time and the extension ceiling). `{ status: 'READY', kind, authority, budgets }` or `{ status: 'BLOCKED', reasons }`.
 */
export function leadAuthority(root, storyId) {
  try {
    const relative = planRelative(storyId)
    if (!existsSync(path.join(root, relative))) return { status: 'BLOCKED', reasons: ['PLAN_MISSING'] }
    const plan = frontmatter(readFileSync(path.join(root, relative), 'utf8'))
    const resolved = resolveAuthority(root, storyId, plan)
    if (resolved.reasons) return { status: 'BLOCKED', reasons: resolved.reasons }
    const loaded = readRegistryRecord(root, storyId)
    const record = loaded.status === 'READY' ? loaded.record : null
    return { status: 'READY', reasons: [], kind: resolved.kind, authority: resolved.authority, record, budgets: autopilotBudgetSnapshot(root, { ...plan, autopilot: resolved.authority }, record) }
  } catch (error) { return { status: 'ERROR', reasons: [error.message] } }
}

/**
 * Read the durable Story state that governs the next autopilot step. This
 * intentionally does not call runV4Story: status is a read-only admission
 * check and must not create observations or infer in-memory verification
 * substates.
 */
export function autopilotStatus(root, storyId, expectedHead, leadGeneration, session) {
  let plan = null
  try {
    if (!/^\d+\.\d+$/.test(storyId ?? '')) return autopilotStatusStop(null, ['INVALID_STORY_ID'])
    if (!SHA.test(expectedHead ?? '')) return autopilotStatusStop(null, ['INVALID_EXPECTED_HEAD'])
    if (typeof session !== 'string' || !session.trim()) return autopilotStatusStop(null, ['SESSION_REQUIRED'])
    const relative = planRelative(storyId)
    if (!existsSync(path.join(root, relative))) return autopilotStatusStop(null, ['PLAN_MISSING'])
    if (!pointerIdle(root)) return autopilotStatusStop(null, ['V3_POINTER_NOT_IDLE'])
    const head = gitOutput(root, ['rev-parse', 'HEAD'], 'HEAD_UNAVAILABLE')
    if (head !== expectedHead) return autopilotStatusStop(null, ['STALE'])
    const checkout = checkoutBlock(root, storyId)
    if (checkout) return autopilotStatusStop(null, checkout.reasons ?? [checkout.status ?? 'RUNNER_REFUSAL'])
    if (recoveryPending(root, storyId)) return autopilotStatusStop(null, ['RECOVERY_REQUIRED'])
    plan = frontmatter(readFileSync(path.join(root, relative), 'utf8'))
    const nextAction = plan.next_action ?? null
    // A covering chain authorization acts as the autopilot authorization of a Story started in chain mode (night chain C4a):
    // budgets come from its entry and count from the commit the Story started from. An owner autopilot record, when present,
    // wins and so does its revocation.
    const resolved = resolveAuthority(root, storyId, plan)
    if (resolved.reasons) return autopilotStatusStop(nextAction, resolved.reasons)
    const { authority } = resolved

    const planCheck = validateStoryPlan(root, storyId)
    const autopilotReasons = planCheck.reasons.filter(reason => reason.startsWith('AUTOPILOT_'))
    if (autopilotReasons.length) {
      return autopilotStatusStop(nextAction,
        autopilotReasons.includes('AUTOPILOT_PLAN_BINDING_MISMATCH') ? ['STALE'] : autopilotReasons)
    }
    if (!planCheck.valid) {
      return autopilotStatusStop(nextAction,
        planCheck.status === 'STALE' ? ['STALE'] : planCheck.reasons)
    }

    const fence = checkLeadGeneration(root, storyId, leadGeneration)
    if (fence.status !== 'READY') return autopilotStatusStop(nextAction, fence.reasons)
    const lead = fence.record.lead
    if (lead.sessionId !== session) return autopilotStatusStop(nextAction, ['SESSION_NOT_LEAD'])
    const budgetsRemaining = autopilotBudgetSnapshot(root, { ...plan, autopilot: authority }, fence.record)
    if (nextAction?.kind === 'complete_story') return autopilotStatusStop(nextAction, ['HUMAN_GATE'], budgetsRemaining)
    if (!AUTOPILOT_STATUS_ACTIONS.has(nextAction?.kind)) {
      return autopilotStatusStop(nextAction, ['ACTION_NOT_AUTOPILOT_ALLOWED'], budgetsRemaining)
    }
    const current = (plan.slices ?? []).find(slice => slice?.id === plan.current_slice)
    const currentCheckpointed = SHA.test(current?.checkpoint_commit ?? '') &&
      current.checkpoint_commit !== authority.authorized_head &&
      isAncestor(root, authority.authorized_head, current.checkpoint_commit)
    if (budgetsRemaining.slices.used >= budgetsRemaining.slices.max &&
        nextAction.kind === 'implement_slice' && !currentCheckpointed) {
      return autopilotStatusStop(nextAction, ['BUDGET_SLICES'], budgetsRemaining)
    }
    if (budgetsRemaining.rework.used > budgetsRemaining.rework.max) {
      return autopilotStatusStop(nextAction, ['BUDGET_REWORK'], budgetsRemaining)
    }
    if (budgetsRemaining.time.elapsed_minutes >= budgetsRemaining.time.max_minutes) {
      return autopilotStatusStop(nextAction, ['BUDGET_TIME'], budgetsRemaining)
    }
    // One session works one phase: at the next boundary it stops for a fresh
    // session (resume or takeover) unless it was bound to this boundary, or the
    // owner waived it (one boundary, or the whole LOW-risk Story).
    const boundary = phaseBoundary(plan)
    if (boundary && lead.boundary !== boundary && lead.waiver !== 'story') {
      return autopilotStatusStop(nextAction, ['PHASE_BOUNDARY'], budgetsRemaining, { boundary })
    }
    // Under a chain authorization a HIGH slice, or a MEDIUM slice its own Lead implemented, is reviewed by the
    // driver-launched AI reviewer instead of waiting for the owner (night chain, C1). The driver handles the stop.
    const level = String(current?.risk?.level ?? current?.risk ?? plan.risk?.level ?? plan.risk ?? '').toUpperCase()
    if (nextAction.kind === 'verify_slice' && current?.status === 'checkpointed' &&
        (level === 'HIGH' || (level === 'MEDIUM' && !isWorkerExecutor(current.executor))) &&
        storyChainCoverage(root, storyId, plan.story?.normative_digest).covered) {
      return autopilotStatusStop(nextAction, ['AI_REVIEW_REQUIRED'], budgetsRemaining)
    }
    return { status: 'CONTINUE', next_action: nextAction, reasons: [], budgets_remaining: budgetsRemaining }
  } catch (error) {
    return autopilotStatusStop(plan?.next_action ?? null, [error.message])
  }
}

export function authorizeAction(root, storyId, action, expectedHead, options = {}) {
  try {
    if (!existsSync(path.join(root, planRelative(storyId)))) return invalidResult('PLAN_MISSING')
    if (!pointerIdle(root)) return { status: 'BLOCKED', authorized: false, reasons: ['V3_POINTER_NOT_IDLE'] }
    const wrongCheckout = checkoutBlock(root, storyId)
    if (wrongCheckout) return wrongCheckout
    const planPath = planRelative(storyId)
    const plan = frontmatter(readFileSync(path.join(root, planPath), 'utf8'))
    if (plan.next_action?.kind !== action) {
      return { status: 'BLOCKED', authorized: false, reasons: ['NEXT_ACTION_MISMATCH'] }
    }
    const input = {
      nextAction: plan.next_action,
      lifecycle: plan.lifecycle_snapshot,
      executionStatus: plan.execution_status,
      humanApprovalPresent: plan.human_approval !== undefined && plan.human_approval !== null
    }
    if (action === 'start_story') {
      const helper = inspectStart(root, storyId, expectedHead, options)
      return { ...routeAction({ ...input, helperStatus: helper.status }), helper }
    }
    if (action === 'finalize_story') {
      const helper = inspectFinalization(root, storyId, expectedHead)
      return { ...routeAction({
        ...input,
        helperStatus: helper.status,
        doneGateDisposition: helper.done_gate_disposition
      }), helper }
    }
    if (action === 'complete_story') {
      const helper = inspectCompletion(root, storyId, expectedHead)
      return {
        ...routeAction({
          ...input,
          humanApprovalFresh: helper.approval_fresh,
          completionStatus: helper.status
        }),
        helper,
        snapshot: helper.preview
      }
    }
    return routeAction(input)
  } catch (error) {
    return { status: 'ERROR', authorized: false, reasons: [error.message] }
  }
}

export function runAction(root, storyId, expectedHead, options = {}) {
  return runV4Story(root, storyId, { expectedHead, ...options })
}

function parseArguments(argv) {
  const [verb, storyId, ...tail] = argv
  if (verb === 'autopilot-status') {
    const usage = 'USAGE: autopilot-status <epic.story> --expected-head <sha> --session <id> [--lead-generation <n>]'
    let expectedHead, leadGeneration, session
    for (let index = 0; index < tail.length; index++) {
      if (tail[index] === '--expected-head' && !expectedHead && SHA.test(tail[index + 1] ?? '')) expectedHead = tail[++index]
      else if (tail[index] === '--session' && session === undefined && (tail[index + 1] ?? '').trim() && !tail[index + 1].startsWith('--')) session = tail[++index]
      else if (tail[index] === '--lead-generation' && leadGeneration === undefined && /^[1-9]\d*$/.test(tail[index + 1] ?? '') && Number.isSafeInteger(Number(tail[index + 1]))) leadGeneration = Number(tail[++index])
      else return { error: usage }
    }
    if (!/^\d+\.\d+$/.test(storyId ?? '') || !expectedHead || !session) return { error: usage }
    return { command: 'autopilot-status', storyId, expectedHead, leadGeneration, session }
  }
  if (!['run', 'execute'].includes(verb) || !/^\d+\.\d+$/.test(storyId ?? '')) return { error: CLI_USAGE }
  let expectedHead
  let startFingerprint
  let operation
  let inputFile
  const excludeUnrelated = []
  let approveExactScope = false
  let autopilotAuthorization
  let revokeAutopilot = false
  let autopilotExtension
  let leadGeneration
  let resultOut
  for (let index = 0; index < tail.length; index += 1) {
    if (tail[index] === '--result-out' && tail[index + 1] && !tail[index + 1].startsWith('--') && !resultOut) resultOut = tail[++index]
    else if (tail[index] === '--approve-exact-scope') approveExactScope = true
    else if (tail[index] === '--expected-head' && SHA.test(tail[index + 1] ?? '')) { expectedHead = tail[++index] }
    else if (tail[index] === '--start-fingerprint' && /^sha256:[0-9a-f]{64}$/.test(tail[index + 1] ?? '') && !startFingerprint) { startFingerprint = tail[++index] }
    else if (tail[index] === '--exclude-unrelated' && tail[index + 1]) { excludeUnrelated.push(tail[++index]) }
    else if (tail[index] === '--operation' && CLI_OPERATIONS.has(tail[index + 1] ?? '') && !operation) { operation = tail[++index] }
    else if (tail[index] === '--input' && tail[index + 1] && !inputFile) { inputFile = tail[++index] }
    else if (tail[index] === '--authorize-autopilot' && tail[index + 1] && !autopilotAuthorization) {
      try { autopilotAuthorization = JSON.parse(tail[++index]) } catch { return { error: 'AUTOPILOT_JSON_INVALID' } }
      if (!autopilotAuthorization || typeof autopilotAuthorization !== 'object' || Array.isArray(autopilotAuthorization)) return { error: 'AUTOPILOT_INPUT_INVALID' }
    }
    else if (tail[index] === '--revoke-autopilot' && !revokeAutopilot) revokeAutopilot = true
    else if (tail[index] === '--extend-autopilot' && tail[index + 1] && !autopilotExtension) {
      try { autopilotExtension = JSON.parse(tail[++index]) } catch { return { error: 'AUTOPILOT_JSON_INVALID' } }
      if (!autopilotExtension || typeof autopilotExtension !== 'object' || Array.isArray(autopilotExtension)) return { error: 'AUTOPILOT_EXTENSION_INVALID' }
    }
    else if (tail[index] === '--lead-generation' && leadGeneration === undefined && /^[1-9]\d*$/.test(tail[index + 1] ?? '') && Number.isSafeInteger(Number(tail[index + 1]))) leadGeneration = Number(tail[++index])
    else return { error: CLI_USAGE }
  }
  if ((operation && !inputFile) || (!operation && inputFile)) return { error: CLI_USAGE }
  const autopilotOperations = [autopilotAuthorization !== undefined, revokeAutopilot, autopilotExtension !== undefined].filter(Boolean).length
  if (autopilotOperations > 1 ||
      (autopilotOperations && (operation || approveExactScope || startFingerprint || excludeUnrelated.length))) return { error: CLI_USAGE }
  return { command: 'run', storyId, expectedHead, operation, inputFile, approveExactScope, startFingerprint, excludeUnrelated, autopilotAuthorization, revokeAutopilot, autopilotExtension, leadGeneration, resultOut }
}

/**
 * PB-1 mistake guard, not a security boundary: inside Claude Code a session
 * flag must name this Claude session. Other vendors pass the flag alone.
 */
export function sessionEnvMismatch(session, env = process.env) {
  const own = env.CLAUDE_CODE_SESSION_ID
  return typeof own === 'string' && own.trim() && own !== session ? 'SESSION_ENV_MISMATCH' : null
}

function readCliInput(root, inputFile) {
  const file = path.resolve(root, inputFile)
  if (!existsSync(file)) return { error: 'INPUT_MISSING' }
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'INPUT_OBJECT_REQUIRED' }
    return { value }
  } catch {
    return { error: 'INPUT_JSON_INVALID' }
  }
}

const SCRATCH_RELATIVE = '.agent-state/v4-scratch'

/** The absolute --result-out file, only inside the worktree's ignored v4-scratch directory. */
export function resolveResultOut(root, resultOut) {
  const scratch = path.resolve(root, SCRATCH_RELATIVE)
  const target = path.resolve(root, resultOut)
  const relative = path.relative(scratch, target)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null
  return target
}

function failedCheckEntries(value, found = [], depth = 0) {
  if (!value || typeof value !== 'object' || depth > 8 || found.length >= 20) return found
  if (Array.isArray(value)) { for (const item of value) failedCheckEntries(item, found, depth + 1); return found }
  if (typeof value.check_id === 'string' && 'exit_code' in value && value.exit_code !== 0) {
    found.push({ check_id: value.check_id, exit_code: value.exit_code, status: value.status ?? null,
      error_tail: String(value.diagnostic_excerpt ?? '').slice(-300) })
  } else {
    for (const item of Object.values(value)) failedCheckEntries(item, found, depth + 1)
  }
  return found
}

/** Compact stdout for a result that was written in full to `file` (relative path shown to the child). */
export function compactResult(result, file) {
  const failing = failedCheckEntries(result)
  const pending = result.pending && typeof result.pending === 'object' ? result.pending : null
  const summary = {
    status: result.status,
    authorized: result.authorized,
    ...(result.operation ? { operation: result.operation } : {}),
    ...(result.reasons?.length ? { reasons: result.reasons.slice(0, 10) } : {}),
    ...(result.next_action ? { next_action: result.next_action } : {}),
    ...(pending ? { pending: { story_id: pending.story_id, slice_id: pending.slice_id, risk: pending.risk,
      checkpoint_commit: pending.checkpoint_commit, changed_paths: Array.isArray(pending.changed_paths) ? pending.changed_paths.length : undefined } } : {}),
    ...(failing.length ? { failing_checks: failing } : {}),
    result_file: file,
    note: 'Full result JSON is in result_file; use Grep or Read with offset/limit, never read it whole.'
  }
  return summary
}

function main(cli = {}) {
  const parsed = parseArguments(process.argv.slice(2))
  if (parsed.error) return invalidResult(parsed.error)
  const root = path.resolve(gitOutput(process.cwd(), ['rev-parse', '--show-toplevel'], 'GIT_ROOT_UNAVAILABLE'))
  if (parsed.resultOut) {
    const target = resolveResultOut(root, parsed.resultOut)
    if (!target) return invalidResult('RESULT_OUT_OUTSIDE_SCRATCH')
    cli.resultOut = { target, shown: path.relative(root, target).split(path.sep).join('/') }
  }
  if (parsed.command === 'autopilot-status') {
    const mismatch = sessionEnvMismatch(parsed.session)
    if (mismatch) return invalidResult(mismatch)
    return autopilotStatus(root, parsed.storyId, parsed.expectedHead, parsed.leadGeneration, parsed.session)
  }
  if (!existsSync(path.join(root, planRelative(parsed.storyId)))) return invalidResult('PLAN_MISSING')
  const loaded = parsed.inputFile ? readCliInput(root, parsed.inputFile) : { value: undefined }
  if (loaded.error) return invalidResult(loaded.error)
  return runV4Story(root, parsed.storyId, {
    expectedHead: parsed.expectedHead,
    operation: parsed.operation,
    input: loaded.value,
    approveExactScope: parsed.approveExactScope,
    autopilotAuthorization: parsed.autopilotAuthorization,
    revokeAutopilot: parsed.revokeAutopilot,
    autopilotExtension: parsed.autopilotExtension,
    leadGeneration: parsed.leadGeneration,
    startFingerprint: parsed.startFingerprint,
    excludeUnrelated: parsed.excludeUnrelated
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const cli = {}
    const result = main(cli)
    const full = JSON.stringify(result) + '\n'
    let out = full
    if (cli.resultOut) {
      mkdirSync(path.dirname(cli.resultOut.target), { recursive: true })
      writeFileSync(cli.resultOut.target, full)
      out = JSON.stringify(compactResult(result, cli.resultOut.shown)) + '\n'
    }
    process.stdout.write(out)
    process.exitCode = exitCodeForStatus(result.status)
  } catch (error) {
    process.stdout.write(JSON.stringify({ status: 'ERROR', authorized: false, reasons: [error.message] }) + '\n')
    process.exitCode = CODES.ERROR
  }
}

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { assertLeadGeneration } from './story-registry.mjs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { canonicalRiskFlag, frontmatter, validate as validateStoryPlan } from './check-story-plan.mjs'
import { attemptReceiptPath, readReceipt, receiptDigest, validateObligationEvidence, validateReviewPayload } from './check-artifact-contract.mjs'
import { inspect as inspectSliceVerification } from './check-slice-verification.mjs'
import { verifyChangedPaths } from './check-verification.mjs'
import { validateEvidenceSet } from './prepare-change-evidence.mjs'
import { executeCheck, validateCheckEvidence } from './v4-check-executor.mjs'
import { recordActionFinished, recordActionStarted, recordCheckFinished } from './v4-observations.mjs'
import { REVIEW_RECEIPT_SCHEMA_VERSION } from './finalization-contract.mjs'
import { autopilotDecisionAllowed, decideReviewOutcome } from './v4-review-policy.mjs'
import { storyChainCoverage, storyChainStart } from './v4-chain-authorization.mjs'
import { inspectScope, isAllowed } from './check-worker-scope.mjs'
import { classifyPath, SOFT, softClassifier } from './scope-policy.mjs'
import { isWorkerExecutor } from './v4-worker-executors.mjs'
import {
  canonicalPaths,
  executeMetadataTransaction,
  executeSliceTransaction,
  executeStagedRecoveryTransaction,
  inspectActionTransaction,
  safeRelative,
  snapshotWorkingFiles,
  matchesWorkingSnapshot,
  prepareStagedRecoveryTransaction,
  transactionHash,
  transactionIdentity,
  transactionPathDigest,
  worktreeInventory
} from './v4-slice-transaction.mjs'

const SHA = /^[0-9a-f]{40,64}$/
const SHA256_HEX = /^[0-9a-f]{64}$/i
const DIGEST = /^sha256:[0-9a-f]{64}$/
const STORY_ID = /^\d+\.\d+$/
// At most 16 paths per evidence set (prepare-change-evidence.mjs), so 8 sets bound a review at 128 paths.
const MAX_EVIDENCE_SETS = 8
const SLICE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const PLAN_PATH = storyId => `_bmad-output/implementation-artifacts/story-${storyId.replace('.', '-')}-plan.md`
const SPRINT_PATH = '_bmad-output/implementation-artifacts/sprint-status.yaml'
const DEFAULT_POLICY_PATHS = [
  'AGENTS.md',
  'CLAUDE.md',
  '.agents/routing/task-router.md',
  '.agents/context/control-plane.md',
  '.agents/context/context-routing.md',
  '.agents/skills/v4-story-runner/SKILL.md'
]
const DEFAULT_RECIPE_PATHS = [
  '.agents/skills/v4-story-runner/actions/implement-slice.md',
  '.agents/skills/v4-story-runner/references/implementation-techniques.md'
]
const DEFAULT_VERIFICATION_RECIPE_PATHS = [
  '.agents/skills/v4-story-runner/actions/verify-slice.md',
  '.agents/skills/v4-story-runner/references/implementation-techniques.md',
  '.agents/verification/registry.json',
  '.agents/verification/challenge-list.json',
  '.agents/verification/journal-frontend.json',
  '.agents/verification/today-view.json',
  '.agents/features/challenge-list.json',
  '.agents/features/journal-frontend.json',
  '.agents/features/today-view.json'
]
const FORBIDDEN_REQUEST_KEYS = new Set([
  'approve_exact_scope', 'approval', 'start_fingerprint', 'startFingerprint',
  'human_approval', 'complete_story', 'finalize_story', 'start_story', 'review_story',
  'lifecycle_update', 'sprint_update'
])

// Plans are committed as LF: under core.autocrlf Git normalizes the committed
// blob, so a CRLF or mixed-EOL template (a Windows checkout) never matches it.
function withLfPlanTemplate(request) {
  return typeof request?.plan_template === 'string' && request.plan_template.includes('\r')
    ? { ...request, plan_template: request.plan_template.replace(/\r\n?/g, '\n') }
    : request
}

function hash(bytes) {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]))
  }
  return value
}

function digestValue(value) { return hash(JSON.stringify(stableValue(value))) }

function previewFingerprint(preview) {
  const unsigned = { ...preview }
  delete unsigned.fingerprint
  return digestValue(unsigned)
}

function git(root, args) {
  const result = spawnSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10000 })
  if (result.error || result.status === null) throw new Error(`GIT_UNAVAILABLE:${args[0]}`)
  return result
}

function gitOutput(root, args, failure = `GIT_FAILED:${args[0]}`) {
  const result = git(root, args)
  if (result.status !== 0) throw new Error(failure)
  return result.stdout.trim()
}

function safeFile(root, relative) {
  const normalized = safeRelative(relative)
  if (!normalized) throw new Error(`INVALID_PATH:${relative}`)
  const absolute = path.resolve(root, normalized)
  if (!absolute.startsWith(`${path.resolve(root)}${path.sep}`)) throw new Error(`INVALID_PATH:${relative}`)
  let cursor = path.resolve(root)
  for (const segment of normalized.split('/')) {
    cursor = path.join(cursor, segment)
    if (existsSync(cursor) && lstatSync(cursor).isSymbolicLink()) throw new Error(`SYMLINK_PATH:${normalized}`)
  }
  return absolute
}

function readText(root, relative) {
  const file = safeFile(root, relative)
  if (!existsSync(file)) throw new Error(`FILE_MISSING:${relative}`)
  return readFileSync(file, 'utf8')
}

function digestFiles(root, paths) {
  const normalized = canonicalPaths(paths)
  const files = Object.fromEntries(normalized.map(relative => [relative, hash(readFileSync(safeFile(root, relative)))]))
  return { paths: normalized, files, digest: digestValue(files) }
}

function planRelative(storyId) { return PLAN_PATH(storyId) }

function canonicalPointer(root) {
  const line = /^worktree (.+)$/m.exec(gitOutput(root, ['worktree', 'list', '--porcelain'], 'CANONICAL_WORKTREE_UNAVAILABLE'))
  if (!line?.[1]) throw new Error('CANONICAL_WORKTREE_UNAVAILABLE')
  return path.join(line[1].trim(), '.agent-state/active-run.json')
}

function assertPointerIdle(root) {
  const pointerPath = canonicalPointer(root)
  let pointer
  try { pointer = JSON.parse(readFileSync(pointerPath, 'utf8')) } catch { throw new Error('V3_POINTER_UNAVAILABLE') }
  if (pointer.schemaVersion !== 1 || pointer.status !== 'IDLE' || pointer.activeRunId !== null || pointer.storyId !== null) {
    throw new Error('V3_POINTER_NOT_IDLE')
  }
  return { path: pointerPath, digest: hash(readFileSync(pointerPath)) }
}

function invalid(reason, extra = {}) {
  return { status: 'INVALID', ready: false, valid: false, reasons: [reason], ...extra }
}

function blocked(reason, extra = {}) {
  return { status: 'BLOCKED', ready: false, valid: true, reasons: [reason], ...extra }
}

function stale(reason, extra = {}) {
  return { status: 'STALE', ready: false, valid: true, reasons: [reason], ...extra }
}

function errorResult(error, extra = {}) {
  return { status: 'ERROR', ready: false, valid: false, reasons: [error.message], ...extra }
}

function actionHookInput(request, operation, result = null) {
  const preview = request?.preview
  return {
    story_id: request?.story_id ?? preview?.story_id ?? null,
    slice_id: request?.slice_id ?? preview?.slice_id ?? null,
    action: request?.action ?? preview?.action ?? null,
    invocation_id: request?.invocation_id ?? null,
    session_id: request?.session_id ?? null,
    attempt_id: request?.attempt_id ?? preview?.fingerprint ?? request?.transaction_id ?? preview?.transaction_id ?? null,
    payload: {
      operation,
      transaction_id: request?.transaction_id ?? preview?.transaction_id ?? null,
      expected_head: request?.expected_head ?? preview?.expected_head ?? null,
      preview_fingerprint: preview?.fingerprint ?? null,
      result_status: result?.status ?? null,
      durable_action_count: result?.durable_action_count ?? 0,
      next_action: result?.next_action ?? null,
    },
    provenance: { kind: 'v4_kernel', source: 'v4-action-kernel', operation },
  }
}

function observeActionStarted(root, request, operation) {
  return recordActionStarted(root, actionHookInput(request, operation))
}

function observeActionFinished(root, request, operation, result) {
  return recordActionFinished(root, actionHookInput(request, operation, result))
}

function observeCanonicalCheck(root, preview, canonical, request) {
  return recordCheckFinished(root, {
    story_id: preview.story_id,
    slice_id: preview.slice_id,
    action: 'verify_slice',
    invocation_id: request.invocation_id ?? null,
    session_id: request.session_id ?? null,
    attempt_id: request.attempt_id ?? preview.fingerprint,
    payload: {
      check_id: `canonical:${preview.canonical_selector}`,
      status: canonical.status,
      complete: canonical.complete === true,
      changed_paths: preview.changed_paths,
      escalation_reasons: canonical.escalationReasons ?? [],
    },
    provenance: { kind: 'canonical_verifier', source: 'check-verification', selector: preview.canonical_selector },
  })
}

function assertRequestShape(request, operation) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('INPUT_REQUIRED')
  if (request.operation !== undefined && request.operation !== operation) throw new Error('OPERATION_MISMATCH')
  for (const key of FORBIDDEN_REQUEST_KEYS) if (Object.hasOwn(request, key)) throw new Error(`MIXED_CONTROL_FLAG:${key}`)
  if (request.action !== 'implement_slice') throw new Error('ACTION_MISMATCH')
  if (!STORY_ID.test(request.story_id ?? '')) throw new Error('INVALID_STORY_ID')
  if (!SLICE_ID.test(request.slice_id ?? '')) throw new Error('INVALID_SLICE_ID')
  if (!SHA.test(request.expected_head ?? '')) throw new Error('INVALID_EXPECTED_HEAD')
}

function normalizePaths(root, values, label) {
  if (!Array.isArray(values) || !values.length || values.some(item => !safeRelative(item))) throw new Error(`${label}_REQUIRED`)
  const result = canonicalPaths(values)
  for (const relative of result) safeFile(root, relative)
  return result
}

class WorkerScopeGateError extends Error {
  constructor(reason, gate) {
    super(reason)
    this.scope_gate = gate
  }
}

function workerText(value) {
  return typeof value === 'string' && value.length > 0 && !/[\r\n]/.test(value)
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value))
}

function validateWorkerEvidence(request, executor) {
  const hasWorker = Object.hasOwn(request, 'worker')
  if (!isWorkerExecutor(executor)) {
    if (hasWorker) throw new Error('WORKER_EVIDENCE_FORBIDDEN')
    return null
  }
  if (!hasWorker || request.worker === undefined) throw new Error('WORKER_EVIDENCE_REQUIRED')
  const worker = request.worker
  const allowedKeys = new Set(['executor', 'orca', 'attempt', 'contract_sha256', 'worker_report_sha256', 'lead_vendor'])
  const orcaKeys = new Set(['run_id', 'task_id', 'dispatch_ids'])
  const valid = worker && typeof worker === 'object' && !Array.isArray(worker) &&
    Object.keys(worker).every(key => allowedKeys.has(key)) &&
    worker.executor === executor && worker.orca && typeof worker.orca === 'object' && !Array.isArray(worker.orca) &&
    Object.keys(worker.orca).every(key => orcaKeys.has(key)) &&
    workerText(worker.orca.run_id) && workerText(worker.orca.task_id) &&
    Array.isArray(worker.orca.dispatch_ids) && worker.orca.dispatch_ids.length > 0 &&
    worker.orca.dispatch_ids.every(item => typeof item === 'string' && /^ctx_[A-Za-z0-9._:-]+$/.test(item)) &&
    Number.isSafeInteger(worker.attempt) && worker.attempt > 0 &&
    SHA256_HEX.test(worker.contract_sha256 ?? '') &&
    SHA256_HEX.test(worker.worker_report_sha256 ?? '') &&
    ['codex', 'claude'].includes(worker.lead_vendor)
  if (!valid) throw new Error('WORKER_EVIDENCE_INVALID')
  return cloneJson(worker)
}

function compactScopeGate(gate) {
  return {
    schema: gate.schema,
    status: gate.status,
    base: gate.base,
    allowed: [...gate.allowed].sort(),
    admitted: [...(gate.admitted ?? [])].sort(),
    changed: gate.changed.map(item => item.path).filter(Boolean).sort()
  }
}

function scopeGateDiagnostic(gate) {
  return { ...compactScopeGate(gate), violations: cloneJson(gate.violations), reasons: [...gate.reasons] }
}

// Soft scope: the slice's own risk flags decide whether test files outside its scope are admitted.
function sliceSoft(slice) {
  return softClassifier({ sliceScope: slice.scope?.paths ?? [], sliceFlags: slice.risk?.flags })
}

function inspectWorkerScope(root, base, slice) {
  const gate = inspectScope(root, base, slice.scope.paths, { forbidCommits: true, soft: sliceSoft(slice) })
  if (gate.status !== 'PASS') throw new WorkerScopeGateError(`AGY_SCOPE_GATE_${gate.status}`, gate)
  if (gate.changed.some(item => item.sources.includes('deleted'))) throw new Error('AGY_DELETE_UNSUPPORTED')
  return { raw: gate, compact: compactScopeGate(gate) }
}

function commandRecords(request) {
  const source = request.commands ?? request.focused_checks
  if (!Array.isArray(source) || !source.length) throw new Error('FOCUSED_EVIDENCE_REQUIRED')
  return source.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.command !== 'string' || !item.command ||
        !Number.isInteger(item.exit_code) || typeof item.tool !== 'string' || !item.tool ||
        typeof item.environment !== 'string' || !item.environment) throw new Error('FOCUSED_EVIDENCE_INVALID')
    return {
      command: item.command,
      exit_code: item.exit_code,
      tool: item.tool,
      environment: item.environment
    }
  })
}

function noImplementationPaths(paths) {
  return paths.some(relative => relative === SPRINT_PATH || relative.startsWith('.agents/') ||
    relative.startsWith('.agent-state/') || relative.startsWith('_bmad-output/implementation-artifacts/'))
}

function ensureUniquePathGroups(owned, metadata, storyPath, receiptPath) {
  if (owned.includes(metadata[0]) || owned.includes(storyPath) || owned.includes(receiptPath)) throw new Error('IMPLEMENTATION_SCOPE_CONTAINS_AUTHORITY_FILE')
  if (noImplementationPaths(owned)) throw new Error('IMPLEMENTATION_SCOPE_CONTAINS_CONTROL_PLANE')
  if (new Set(metadata).size !== metadata.length) throw new Error('METADATA_SCOPE_DUPLICATE')
}

function replaceTokens(text, values) {
  let output = text
  for (const [name, value] of Object.entries(values)) {
    const patterns = [new RegExp(`\\{\\{${name}\\}\\}`, 'g'), new RegExp(`\\{\\{${name.toLowerCase()}\\}\\}`, 'g')]
    for (const pattern of patterns) output = output.replace(pattern, value)
  }
  if (/\{\{(?:BASELINE_COMMIT|CHECKPOINT_COMMIT|SUBJECT_DIGEST|CHANGED_PATHS_SHA256|RECEIPT_PATH|RECEIPT_DIGEST)\}\}/i.test(output)) throw new Error('PLAN_TEMPLATE_UNRESOLVED')
  return output
}

function sameJson(left, right) { return JSON.stringify(stableValue(left)) === JSON.stringify(stableValue(right)) }

function assertUnchanged(original, generated, keys) {
  for (const key of keys) if (!sameJson(original[key], generated[key])) throw new Error(`PLAN_FIELD_CHANGED:${key}`)
}

function assertAutopilotUnchanged(original, generated) {
  if (!sameJson(original.autopilot, generated.autopilot)) throw new Error('AUTOPILOT_AUTHORITY_CHANGED')
}

function autopilotActive(plan) {
  return plan?.autopilot && plan.autopilot.revoked === false
}

function requestFence(root, request, operation) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) return undefined
  if (request.recovery_authorized === true || request.recovery?.authorized === true ||
      (operation === 'record-review' && request.review?.reviewer?.type === 'human')) return undefined
  const storyId = request.story_id ?? request.preview?.story_id
  if (!STORY_ID.test(storyId ?? '')) return undefined
  const file = path.join(root, `_bmad-output/implementation-artifacts/story-${storyId.replace('.', '-')}-plan.md`)
  // A Story started in chain mode is fenced like one under an owner autopilot record (night chain C4b), expired or not.
  if (!existsSync(file) || !(autopilotActive(frontmatter(readText(root, path.relative(root, file)))) || storyChainStart(root, storyId))) return undefined
  return freshRoot => assertLeadGeneration(freshRoot, storyId, request.lead_generation)
}

function fenceAdmission(root, request, operation) {
  try { requestFence(root, request, operation)?.(root); return null }
  catch (error) { return { status: error.fenceStatus ?? 'ERROR', ready: false, valid: !['INVALID', 'ERROR'].includes(error.fenceStatus ?? 'ERROR'), reasons: [error.message] } }
}

function suppliedPolicy(request, fallback = null) {
  const value = request?.policy ?? request?.review_policy ?? request?.policy_decision ?? fallback
  if (typeof value === 'string') return { decision: value, reasons: [] }
  if (value && typeof value === 'object' && !Array.isArray(value) && typeof value.decision === 'string') {
    return value
  }
  return null
}

function requireAutopilotPolicy(plan, request, expected, fallback = null) {
  if (!autopilotActive(plan)) return suppliedPolicy(request, fallback)
  const policy = suppliedPolicy(request, fallback)
  if (!autopilotDecisionAllowed(policy, expected)) throw new Error('AUTOPILOT_POLICY_DENIED')
  return policy
}

function sliceById(plan, sliceId) {
  const slice = plan.slices?.find(item => item?.id === sliceId)
  if (!slice) throw new Error('TARGET_SLICE_MISSING')
  return slice
}

function implementationReceiptPath(storyId, slice) {
  const attemptId = slice?.current_attempt?.attempt_id
  return Number.isInteger(attemptId) && attemptId > 1
    ? attemptReceiptPath(storyId, slice.id, attemptId, 'implementation')
    : `_bmad-output/implementation-artifacts/receipts/story-${storyId.replace('.', '-')}/${slice.id}-implementation.json`
}

function currentAttemptId(slice) {
  return Number.isInteger(slice?.current_attempt?.attempt_id) ? slice.current_attempt.attempt_id : 1
}

function validateMetadataProjection(root, descriptor, checkpoint, metadata) {
  const planText = metadata.files[descriptor.plan_path]
  const generated = frontmatter(planText)
  assertAutopilotUnchanged(descriptor.original_plan, generated)
  if (generated.schema_version !== descriptor.schema_version || generated.story_id !== descriptor.story_id) throw new Error('PLAN_IDENTITY_CHANGED')
  if (generated.lifecycle_snapshot !== descriptor.original_plan.lifecycle_snapshot || generated.execution_status !== descriptor.original_plan.execution_status) throw new Error('PLAN_LIFECYCLE_CHANGED')
  if (generated.current_slice !== descriptor.slice_id || generated.next_action?.kind !== 'verify_slice' || generated.next_action?.target !== descriptor.slice_id) throw new Error('VERIFY_SUCCESSOR_REQUIRED')
  if (generated.next_action?.kind === 'complete_story' || generated.human_approval != null || generated.finalization != null) throw new Error('COMPLETION_AUTHORITY_FORBIDDEN')
  assertUnchanged(descriptor.original_plan, generated, [
    'schema_version', 'story_id', 'story', 'upstream_epic', 'sprint_key', 'lifecycle_snapshot',
    'execution_status', 'planning_approval', 'readiness', 'current_slice', 'risk', 'blockers',
    'unresolved_questions', 'checkpoints', 'human_approval', 'finalization'
  ])
  const originalSlices = descriptor.original_plan.slices ?? []
  const generatedSlices = generated.slices ?? []
  for (const original of originalSlices) {
    const next = generatedSlices.find(item => item?.id === original.id)
    if (!next) throw new Error('PLAN_SLICE_SET_CHANGED')
    if (!sameJson(original.risk, next.risk)) throw new Error('SLICE_EXECUTION_CONTRACT_CHANGED')
    if (original.id !== descriptor.slice_id && !sameJson(original, next)) throw new Error('OTHER_SLICE_METADATA_CHANGED')
  }
  const slice = sliceById(generated, descriptor.slice_id)
  if (!sameJson(slice.risk, descriptor.original_slice.risk) ||
      !sameJson(slice.executor, descriptor.original_slice.executor) ||
      !sameJson(slice.scope, descriptor.original_slice.scope) ||
      !sameJson(slice.verification_obligations, descriptor.original_slice.verification_obligations)) {
    throw new Error('SLICE_EXECUTION_CONTRACT_CHANGED')
  }
  if (!sameJson(slice.attempt_history, descriptor.original_slice.attempt_history) ||
      !sameJson(slice.current_attempt, descriptor.original_slice.current_attempt)) throw new Error('ATTEMPT_HISTORY_CHANGED')
  const changedDigest = descriptor.schema_version === 2
    ? slice.changed_paths_sha256
    : slice.implementation?.changed_paths_sha256
  if (slice.status !== 'checkpointed' || slice.baseline_commit !== checkpoint.baseline_commit ||
      slice.checkpoint_commit !== checkpoint.checkpoint_commit || changedDigest !== checkpoint.changed_paths_sha256) throw new Error('CHECKPOINT_METADATA_MISMATCH')
  if (descriptor.schema_version === 2 && slice.subject_digest !== checkpoint.subject_digest) throw new Error('CHECKPOINT_METADATA_MISMATCH')
  if (descriptor.schema_version === 2) {
    const reference = slice.receipt_refs?.implementation
    if (!reference || reference.path !== descriptor.receipt_path || reference.digest !== descriptor.receipt_digest) throw new Error('IMPLEMENTATION_RECEIPT_BINDING_MISMATCH')
    if (Object.keys(slice.receipt_refs ?? {}).some(kind => kind !== 'implementation' && descriptor.original_slice.receipt_refs?.[kind] === undefined)) throw new Error('UNAUTHORIZED_RECEIPT_KIND')
    const receipt = JSON.parse(metadata.files[descriptor.receipt_path])
    if (receiptDigest(receipt) !== descriptor.receipt_digest) throw new Error('RECEIPT_DIGEST_MISMATCH')
  } else {
    const implementation = slice.implementation
    if (!implementation || !sameJson(implementation.changed_paths, checkpoint.changed_paths) ||
        implementation.changed_paths_sha256 !== checkpoint.changed_paths_sha256 ||
        !Array.isArray(implementation.focused_checks) || !implementation.focused_checks.length) throw new Error('LEGACY_IMPLEMENTATION_METADATA_MISMATCH')
    if (slice.receipt_refs?.implementation) throw new Error('SCHEMA_V1_RECEIPT_FORBIDDEN')
  }
  const checked = validateStoryPlan(root, descriptor.story_id)
  if (checked.status !== 'READY') throw new Error(`POST_METADATA_PLAN_NOT_READY:${checked.reasons.join(',')}`)
}

function buildPreview(root, request) {
  assertRequestShape(request, 'prepare')
  if (typeof request.plan_template !== 'string' || !request.plan_template) throw new Error('PLAN_TEMPLATE_REQUIRED')
  if (/^\s*kind:\s*(?:complete_story|finalize_story)\s*$/m.test(request.plan_template) ||
      /^\s*(?:human_approval|finalization):/m.test(request.plan_template)) throw new Error('COMPLETION_AUTHORITY_FORBIDDEN')
  const pointer = assertPointerIdle(root)
  const head = gitOutput(root, ['rev-parse', 'HEAD'])
  const planPath = planRelative(request.story_id)
  const planText = readText(root, planPath)
  const plan = frontmatter(planText)
  if (plan.story_id !== request.story_id) throw new Error('STORY_ID_MISMATCH')
  const checked = validateStoryPlan(root, request.story_id)
  if (checked.status !== 'READY') throw new Error(`PLAN_NOT_READY:${checked.status}:${checked.reasons.join(',')}`)
  const slice = sliceById(plan, request.slice_id)
  if (plan.current_slice !== request.slice_id || plan.next_action?.kind !== 'implement_slice' || plan.next_action?.target !== request.slice_id) throw new Error('PLAN_ACTION_SLICE_MISMATCH')
  if (slice.status !== 'pending') throw new Error('SLICE_NOT_PENDING')
  const executor = slice.executor ?? 'lead'
  const worker = validateWorkerEvidence(request, executor)
  if (!isWorkerExecutor(executor) && head !== request.expected_head) throw new Error('EXPECTED_HEAD_MISMATCH')
  const storyPath = plan.schema_version === 2 ? plan.story?.path : 'docs/product/epics.md'
  if (!safeRelative(storyPath)) throw new Error('STORY_PATH_INVALID')
  const owned = normalizePaths(root, request.owned_paths, 'IMPLEMENTATION_SCOPE')
  let scopeGate = null
  if (isWorkerExecutor(executor)) {
    if (owned.some(relative => !isAllowed(relative, slice.scope.paths) &&
        classifyPath(relative, { sliceScope: slice.scope.paths, sliceFlags: slice.risk?.flags }) !== SOFT)) throw new Error('AGY_OWNED_PATH_OUT_OF_SCOPE')
    scopeGate = inspectWorkerScope(root, request.expected_head, slice).compact
    if (head !== request.expected_head) throw new Error('EXPECTED_HEAD_MISMATCH')
  }
  const expectedReceiptPath = plan.schema_version === 2 ? implementationReceiptPath(request.story_id, slice) : null
  const receiptPath = plan.schema_version === 2
    ? (request.receipt_path ?? expectedReceiptPath)
    : null
  const metadata = [planPath, ...(receiptPath ? [receiptPath] : [])]
  ensureUniquePathGroups(owned, metadata, storyPath, receiptPath)
  if (receiptPath && !safeRelative(receiptPath)) throw new Error('RECEIPT_PATH_INVALID')
  if (receiptPath && receiptPath !== expectedReceiptPath) throw new Error('RECEIPT_PATH_IDENTITY_MISMATCH')
  if (receiptPath && git(root, ['cat-file', '-e', `${head}:${receiptPath}`]).status === 0) throw new Error('IMPLEMENTATION_RECEIPT_ALREADY_EXISTS')
  const commands = commandRecords(request)
  const semanticCoverage = request.semantic_coverage
  if (!semanticCoverage || typeof semanticCoverage !== 'object' || Array.isArray(semanticCoverage)) throw new Error('SEMANTIC_COVERAGE_REQUIRED')
  const policyPaths = normalizePaths(root, request.policy_paths ?? DEFAULT_POLICY_PATHS, 'POLICY_PATHS')
  const recipePaths = normalizePaths(root, request.recipe_paths ?? DEFAULT_RECIPE_PATHS, 'RECIPE_PATHS')
  const policy = digestFiles(root, policyPaths)
  const recipes = digestFiles(root, recipePaths)
  const story = digestFiles(root, [storyPath])
  const pointerBytes = readFileSync(pointer.path)
  const snapshot = snapshotWorkingFiles(root, owned)
  const inventory = worktreeInventory(root)
  const dirty = canonicalPaths([...inventory.staged, ...inventory.unstaged, ...inventory.untracked])
  if (inventory.staged.length) throw new Error('DIRTY_INDEX')
  if (dirty.some(relative => !owned.includes(relative))) throw new Error('DIRTY_SCOPE_MISMATCH')
  if (dirty.length !== owned.length || dirty.some((relative, index) => relative !== owned[index])) throw new Error('IMPLEMENTATION_SCOPE_NOT_DIRTY')
  const commandsDigest = digestValue(commands)
  const contextDigest = digestValue({
    story_id: request.story_id,
    slice_id: request.slice_id,
    action: request.action,
    selected_tasks: request.selected_tasks ?? null,
    selected_acceptance_criteria: request.selected_acceptance_criteria ?? null,
    semantic_coverage: semanticCoverage,
    commands_digest: commandsDigest
  })
  const transactionId = request.transaction_id ?? randomUUID()
  const preview = {
    schema_version: 1,
    action: request.action,
    operation: 'checkpoint',
    story_id: request.story_id,
    slice_id: request.slice_id,
    transaction_id: transactionId,
    expected_head: head,
    plan_path: planPath,
    story_path: storyPath,
    schema_version_plan: plan.schema_version,
    original_plan: plan,
    original_slice: slice,
    plan_digest: hash(Buffer.from(planText)),
    story_digest: story.files[storyPath],
    story_normative_digest: plan.story?.normative_digest ?? null,
    executor,
    ...(isWorkerExecutor(executor) ? { worker, scope_gate: scopeGate } : {}),
    policy: { paths: policy.paths, files: policy.files, digest: policy.digest },
    recipes: { paths: recipes.paths, files: recipes.files, digest: recipes.digest },
    pointer_digest: hash(pointerBytes),
    implementation_paths: owned,
    snapshot,
    metadata_paths: metadata,
    receipt_path: receiptPath,
    attempt_id: currentAttemptId(slice),
    plan_template: request.plan_template,
    plan_template_digest: hash(Buffer.from(request.plan_template)),
    commands,
    commands_digest: commandsDigest,
    semantic_coverage: semanticCoverage,
    context_digest: contextDigest,
    selected_tasks: request.selected_tasks ?? null,
    selected_acceptance_criteria: request.selected_acceptance_criteria ?? null,
    red_green: request.red_green ?? null,
    implementation_message: request.implementation_message ?? `chore(story-${request.story_id}): implementation checkpoint`,
    metadata_message: request.metadata_message ?? `chore(story-${request.story_id}): record implementation checkpoint`
  }
  preview.fingerprint = previewFingerprint(preview)
  return { status: 'READY', ready: true, valid: true, action: 'implement_slice', operation: 'prepare', fingerprint: preview.fingerprint, preview }
}

function descriptorFromPreview(root, request, preview, recovery = false) {
  if (!preview || typeof preview !== 'object') throw new Error('PREVIEW_REQUIRED')
  if (preview.fingerprint !== previewFingerprint(preview)) throw new Error('STALE_PREVIEW')
  if (preview.action !== 'implement_slice' || preview.story_id !== request.story_id || preview.slice_id !== request.slice_id) throw new Error('PREVIEW_IDENTITY_MISMATCH')
  if (request.action !== 'implement_slice') throw new Error('ACTION_MISMATCH')
  if (request.transaction_id && request.transaction_id !== preview.transaction_id) throw new Error('TRANSACTION_ID_MISMATCH')
  const currentPointer = assertPointerIdle(root)
  if (currentPointer.digest !== preview.pointer_digest) throw new Error('STALE_POINTER_PREVIEW')
  const currentStory = digestFiles(root, [preview.story_path])
  if (currentStory.files[preview.story_path] !== preview.story_digest) throw new Error('STALE_STORY_PREVIEW')
  const policy = digestFiles(root, preview.policy.paths)
  const recipes = digestFiles(root, preview.recipes.paths)
  if (policy.digest !== preview.policy.digest) throw new Error('STALE_POLICY_PREVIEW')
  if (recipes.digest !== preview.recipes.digest) throw new Error('STALE_RECIPE_PREVIEW')
  if (hash(Buffer.from(preview.plan_template)) !== preview.plan_template_digest) throw new Error('STALE_PLAN_TEMPLATE')
  if (request.plan_template !== undefined && preview.plan_template !== null && request.plan_template !== preview.plan_template) throw new Error('STALE_PLAN_TEMPLATE')
  if (request.owned_paths !== undefined && !sameJson(canonicalPaths(request.owned_paths), preview.implementation_paths)) throw new Error('STALE_SCOPE_PREVIEW')
  if (request.receipt_path !== undefined && request.receipt_path !== preview.receipt_path) throw new Error('STALE_RECEIPT_PREVIEW')
  if (request.policy_paths !== undefined && !sameJson(canonicalPaths(request.policy_paths), preview.policy.paths)) throw new Error('STALE_POLICY_PREVIEW')
  if (request.recipe_paths !== undefined && !sameJson(canonicalPaths(request.recipe_paths), preview.recipes.paths)) throw new Error('STALE_RECIPE_PREVIEW')
  const currentHead = gitOutput(root, ['rev-parse', 'HEAD'])
  if (!recovery && currentHead !== preview.expected_head) throw new Error('STALE_HEAD')
  if (recovery && !SHA.test(currentHead)) throw new Error('RECOVERY_HEAD_INVALID')
  if (hash(Buffer.from(readText(root, preview.plan_path))) !== preview.plan_digest && !recovery) throw new Error('STALE_PLAN_PREVIEW')
  const requestCommands = commandRecords(request)
  if (!sameJson(requestCommands, preview.commands)) throw new Error('FOCUSED_EVIDENCE_CHANGED')
  if (digestValue(request.semantic_coverage) !== digestValue(preview.semantic_coverage)) throw new Error('SEMANTIC_COVERAGE_CHANGED')
  if (request.selected_tasks !== undefined && !sameJson(request.selected_tasks, preview.selected_tasks)) throw new Error('SELECTED_TASKS_CHANGED')
  if (request.selected_acceptance_criteria !== undefined && !sameJson(request.selected_acceptance_criteria, preview.selected_acceptance_criteria)) throw new Error('SELECTED_AC_CHANGED')
  if (request.red_green !== undefined && !sameJson(request.red_green, preview.red_green)) throw new Error('RED_GREEN_CHANGED')
  if (isWorkerExecutor(preview.executor) && !sameJson(request.worker, preview.worker)) throw new Error('WORKER_EVIDENCE_CHANGED')
  if (!isWorkerExecutor(preview.executor) && Object.hasOwn(request, 'worker')) throw new Error('WORKER_EVIDENCE_FORBIDDEN')
  const metadataPaths = preview.metadata_paths
  return {
    action: 'implement_slice',
    story_id: request.story_id,
    slice_id: request.slice_id,
    transaction_id: preview.transaction_id,
    expected_head: preview.expected_head,
    preview_fingerprint: preview.fingerprint,
    implementation_paths: preview.implementation_paths,
    metadata_paths: metadataPaths,
    snapshot: preview.snapshot,
    plan_path: preview.plan_path,
    receipt_path: preview.receipt_path,
    schema_version: preview.schema_version_plan,
    original_plan: preview.original_plan,
    original_slice: preview.original_slice,
    executor: preview.executor,
    ...(isWorkerExecutor(preview.executor) ? { worker: preview.worker, scope_gate: preview.scope_gate } : {}),
    commands: preview.commands,
    semantic_coverage: preview.semantic_coverage,
    red_green: preview.red_green,
    implementation_message: preview.implementation_message,
    metadata_message: preview.metadata_message,
    buildMetadata: checkpoint => buildMetadata(root, preview, checkpoint),
    recheck: freshRoot => {
      if (isWorkerExecutor(preview.executor)) {
        let current
        try { current = inspectScope(freshRoot, preview.expected_head, preview.original_slice.scope.paths, { forbidCommits: true, soft: sliceSoft(preview.original_slice) }) }
        catch { throw new Error('STALE_AGY_SCOPE_GATE_CHANGED') }
        if (current.changed.some(item => item.sources.includes('deleted')) ||
            !sameJson(compactScopeGate(current), preview.scope_gate)) throw new Error('STALE_AGY_SCOPE_GATE_CHANGED')
      }
      if (gitOutput(freshRoot, ['rev-parse', 'HEAD']) !== preview.expected_head) throw new Error('STALE_HEAD')
      const pointer = assertPointerIdle(freshRoot)
      if (pointer.digest !== preview.pointer_digest) throw new Error('STALE_POINTER_PREVIEW')
      if (hash(Buffer.from(readText(freshRoot, preview.plan_path))) !== preview.plan_digest) throw new Error('STALE_PLAN_PREVIEW')
      const current = snapshotWorkingFiles(freshRoot, preview.implementation_paths)
      for (const relative of preview.implementation_paths) {
        if (!matchesWorkingSnapshot(preview.snapshot[relative], current[relative])) throw new Error('STALE_WORKTREE_PREVIEW')
      }
      const inventory = worktreeInventory(freshRoot)
      if (inventory.staged.length) throw new Error('DIRTY_INDEX')
      const dirty = canonicalPaths([...inventory.unstaged, ...inventory.untracked])
      if (dirty.some(relative => !preview.implementation_paths.includes(relative))) throw new Error('DIRTY_SCOPE_MISMATCH')
    },
    validateMetadata: metadata => {
      const descriptor = { ...descriptorShell(preview), original_plan: preview.original_plan, original_slice: preview.original_slice, receipt_digest: metadata.receipt_digest }
      validateMetadataProjection(root, descriptor, {
        baseline_commit: metadata.checkpoint?.baseline_commit,
        checkpoint_commit: metadata.checkpoint?.checkpoint_commit,
        changed_paths: metadata.checkpoint?.changed_paths,
        changed_paths_sha256: metadata.checkpoint?.changed_paths_sha256,
        subject_digest: metadata.checkpoint?.subject_digest
      }, metadata)
    },
    validateFinal: metadata => {
      const descriptor = { ...descriptorShell(preview), original_plan: preview.original_plan, original_slice: preview.original_slice, receipt_digest: metadata.receipt_digest }
      validateMetadataProjection(root, descriptor, {
        baseline_commit: metadata.checkpoint?.baseline_commit,
        checkpoint_commit: metadata.checkpoint?.checkpoint_commit,
        changed_paths: metadata.checkpoint?.changed_paths,
        changed_paths_sha256: metadata.checkpoint?.changed_paths_sha256,
        subject_digest: metadata.checkpoint?.subject_digest
      }, metadata)
    }
  }
}

function descriptorShell(preview) {
  return {
    story_id: preview.story_id,
    slice_id: preview.slice_id,
    schema_version: preview.schema_version_plan,
    plan_path: preview.plan_path,
    receipt_path: preview.receipt_path,
    original_plan: preview.original_plan,
    original_slice: preview.original_slice,
    story_path: preview.story_path
  }
}

function buildMetadata(root, preview, checkpoint) {
  const receipt = preview.schema_version_plan === 2 ? {
    schema_version: 1,
    story_id: preview.story_id,
    slice_id: preview.slice_id,
    kind: 'implementation',
    ...(preview.attempt_id > 1 ? { attempt_id: preview.attempt_id } : {}),
    checkpoint_commit: checkpoint.checkpoint_commit,
    baseline_commit: checkpoint.baseline_commit,
    subject_digest: checkpoint.subject_digest,
    created_from_head: checkpoint.checkpoint_commit,
    changed_paths_sha256: checkpoint.changed_paths_sha256,
    commands: preview.commands,
    ...(isWorkerExecutor(preview.executor) ? { worker: { ...preview.worker, scope_gate: preview.scope_gate } } : {})
  } : null
  const receiptBytes = receipt ? `${JSON.stringify(receipt, null, 2)}\n` : null
  const receiptDigestValue = receipt ? receiptDigest(receipt) : null
  const templateValues = {
    STORY_NORMATIVE_DIGEST: preview.story_normative_digest ?? '',
    SOURCE_DIGEST: preview.original_plan.source?.section_digest ?? '',
    BASELINE_COMMIT: checkpoint.baseline_commit,
    CHECKPOINT_COMMIT: checkpoint.checkpoint_commit,
    SUBJECT_DIGEST: checkpoint.subject_digest,
    CHANGED_PATHS_SHA256: checkpoint.changed_paths_sha256,
    RECEIPT_PATH: preview.receipt_path ?? '',
    RECEIPT_DIGEST: receiptDigestValue ?? ''
  }
  const planText = replaceTokens(preview.plan_template, templateValues)
  const files = { [preview.plan_path]: planText }
  if (receiptBytes) files[preview.receipt_path] = receiptBytes
  const metadata = { paths: canonicalPaths(Object.keys(files)), files, receipt, receipt_digest: receiptDigestValue }
  const descriptor = descriptorShell(preview)
  descriptor.schema_version = preview.schema_version_plan
  descriptor.commands = preview.commands
  descriptor.receipt_digest = receiptDigestValue
  validateMetadataProjection(root, descriptor, checkpoint, metadata)
  metadata.checkpoint = checkpoint
  return metadata
}

// Rework is a control-plane maintenance action.  It only commits a new Plan
// projection; the next invocation must still run implement_slice for the same
// slice.  Historical attempts are copied into an append-only ledger and the
// new attempt reserves all three receipt identities before any product work.
const REWORK_AUTHORIZATION = 'V4_LITE_REWORK'

function assertReworkRequestShape(request, operation) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('INPUT_REQUIRED')
  if (request.operation !== undefined && request.operation !== operation) throw new Error('OPERATION_MISMATCH')
  if (request.action !== 'rework_slice') throw new Error('ACTION_MISMATCH')
  if (request.maintenance_authorization !== REWORK_AUTHORIZATION) throw new Error('MAINTENANCE_AUTHORIZATION_REQUIRED')
  if (!STORY_ID.test(request.story_id ?? '')) throw new Error('INVALID_STORY_ID')
  if (!SLICE_ID.test(request.slice_id ?? '')) throw new Error('INVALID_SLICE_ID')
  if (!SHA.test(request.expected_head ?? '')) throw new Error('INVALID_EXPECTED_HEAD')
  if (Object.hasOwn(request, 'approval') || Object.hasOwn(request, 'human_approval') || Object.hasOwn(request, 'next_action')) {
    throw new Error('REWORK_AUTHORITY_FORBIDDEN')
  }
}

function normalizedFindings(value) {
  if (!Array.isArray(value) || !value.length) throw new Error('REWORK_FINDINGS_REQUIRED')
  const findings = value.map(item => {
    if (typeof item === 'string' && item.trim()) return item.trim()
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string' || !item.id ||
        typeof item.summary !== 'string' || !item.summary.trim()) throw new Error('REWORK_FINDING_INVALID')
    if (item.judgment === 'APPROVE' || item.decision === 'APPROVE') throw new Error('REWORK_APPROVAL_FORBIDDEN')
    return JSON.parse(JSON.stringify(item))
  })
  return findings
}

function reworkChangedPaths(root, slice) {
  const result = git(root, ['diff', '--name-only', '--diff-filter=ACDMRTUXB', `${slice.baseline_commit}..${slice.checkpoint_commit}`, '--'])
  if (result.status !== 0) throw new Error('REWORK_CHECKPOINT_DIFF_FAILED')
  return canonicalPaths(result.stdout.split(/\r?\n/))
}

// Slices that depend on the reworked slice, directly or transitively, must not
// have started: a rework replaces the evidence they were built on.
export function reworkDependents(plan, sliceId) {
  const dependents = new Set()
  for (let grew = true; grew;) {
    grew = false
    for (const item of plan.slices ?? []) {
      if (item?.id === sliceId || dependents.has(item?.id)) continue
      const deps = Array.isArray(item?.depends_on) ? item.depends_on : []
      if (deps.includes(sliceId) || deps.some(dep => dependents.has(dep))) { dependents.add(item.id); grew = true }
    }
  }
  return (plan.slices ?? []).filter(item => dependents.has(item?.id))
}

export function reworkAttemptSnapshot(slice) {
  return {
    attempt_id: currentAttemptId(slice),
    status: slice.status,
    baseline_commit: slice.baseline_commit,
    checkpoint_commit: slice.checkpoint_commit,
    subject_digest: slice.subject_digest,
    changed_paths_sha256: slice.changed_paths_sha256,
    receipt_refs: JSON.parse(JSON.stringify(slice.receipt_refs ?? {})),
    ...(slice.verification !== undefined ? { verification: JSON.parse(JSON.stringify(slice.verification)) } : {}),
    ...(slice.review !== undefined ? { review: JSON.parse(JSON.stringify(slice.review)) } : {})
  }
}

export function expectedReworkAttempt(storyId, sliceId, attemptId) {
  return {
    attempt_id: attemptId,
    receipt_refs: Object.fromEntries(['implementation', 'verification', 'review'].map(kind => [kind, {
      path: attemptReceiptPath(storyId, sliceId, attemptId, kind)
    }]))
  }
}

function validateReworkProjection(root, request, originalPlan, generated, oldSnapshot, newAttempt) {
  assertAutopilotUnchanged(originalPlan, generated)
  if (generated.schema_version !== originalPlan.schema_version || generated.story_id !== request.story_id) throw new Error('PLAN_IDENTITY_CHANGED')
  if (generated.lifecycle_snapshot !== originalPlan.lifecycle_snapshot || generated.execution_status !== originalPlan.execution_status) throw new Error('PLAN_LIFECYCLE_CHANGED')
  if (generated.current_slice !== request.slice_id || generated.next_action?.kind !== 'implement_slice' || generated.next_action?.target !== request.slice_id) throw new Error('REWORK_SAME_SLICE_IMPLEMENTATION_REQUIRED')
  if (generated.human_approval != null || generated.finalization != null) throw new Error('COMPLETION_AUTHORITY_FORBIDDEN')
  assertUnchanged(originalPlan, generated, [
    'schema_version', 'story_id', 'story', 'upstream_epic', 'sprint_key', 'lifecycle_snapshot',
    'execution_status', 'planning_approval', 'readiness', 'current_slice', 'risk', 'blockers',
    'unresolved_questions', 'checkpoints', 'human_approval', 'finalization'
  ])
  const originalSlices = originalPlan.slices ?? []
  const generatedSlices = generated.slices ?? []
  if (generatedSlices.length !== originalSlices.length) throw new Error('PLAN_SLICE_SET_CHANGED')
  for (const original of originalSlices) {
    const next = generated.slices?.find(item => item?.id === original.id)
    if (!next) throw new Error('PLAN_SLICE_SET_CHANGED')
    if (!sameJson(original.risk, next.risk)) throw new Error('SLICE_EXECUTION_CONTRACT_CHANGED')
    if (original.id !== request.slice_id && !sameJson(original, next)) throw new Error('OTHER_SLICE_METADATA_CHANGED')
  }
  const slice = sliceById(generated, request.slice_id)
  const originalSlice = sliceById(originalPlan, request.slice_id)
  if (!sameJson(slice.risk, originalSlice.risk)) throw new Error('SLICE_EXECUTION_CONTRACT_CHANGED')
  if (slice.status !== 'pending') throw new Error('REWORK_PENDING_PROJECTION_REQUIRED')
  if (slice.baseline_commit || slice.checkpoint_commit || slice.subject_digest || slice.changed_paths_sha256 || slice.receipt_refs) {
    throw new Error('REWORK_OLD_CHECKPOINT_MUST_MOVE_TO_HISTORY')
  }
  const originalHistory = originalPlan.slices.find(item => item.id === request.slice_id)?.attempt_history ?? []
  if (!sameJson(slice.attempt_history, [...originalHistory, oldSnapshot])) throw new Error('REWORK_HISTORY_APPEND_ONLY_REQUIRED')
  if (!sameJson(slice.current_attempt, newAttempt)) throw new Error('REWORK_ATTEMPT_IDENTITY_MISMATCH')
  if (reworkDependents(generated, request.slice_id).some(item => item.status !== 'pending')) throw new Error('REWORK_SUCCESSOR_ALREADY_STARTED')
  const checked = validateStoryPlan(root, request.story_id)
  if (checked.status !== 'READY') throw new Error(`POST_REWORK_PLAN_NOT_READY:${checked.reasons.join(',')}`)
}

function validateReworkState(root, request, { template = true } = {}) {
  assertReworkRequestShape(request, 'prepare-rework')
  if (template && (typeof request.plan_template !== 'string' || !request.plan_template)) throw new Error('PLAN_TEMPLATE_REQUIRED')
  const pointer = assertPointerIdle(root)
  const head = gitOutput(root, ['rev-parse', 'HEAD'])
  if (head !== request.expected_head) throw new Error('EXPECTED_HEAD_MISMATCH')
  const { planPath, text: planText, plan } = planAtHead(root, request.story_id)
  if (plan.story_id !== request.story_id) throw new Error('STORY_ID_MISMATCH')
  const checked = validateStoryPlan(root, request.story_id)
  if (checked.status !== 'READY') throw new Error(`PLAN_NOT_READY:${checked.status}:${checked.reasons.join(',')}`)
  const slice = sliceById(plan, request.slice_id)
  if (plan.current_slice !== request.slice_id || plan.next_action?.kind !== 'verify_slice' || plan.next_action?.target !== request.slice_id) throw new Error('REWORK_PLAN_ACTION_MISMATCH')
  if (!['checkpointed', 'verified'].includes(slice.status)) throw new Error('REWORK_SLICE_NOT_REWORKABLE')
  if (slice.status === 'reviewed' || slice.review?.verdict === 'APPROVE') throw new Error('REWORK_AFTER_REVIEW_FORBIDDEN')
  if (reworkDependents(plan, request.slice_id).some(item => item.status !== 'pending')) throw new Error('REWORK_SUCCESSOR_ALREADY_STARTED')
  if (slice.checkpoint_commit !== request.old_checkpoint_commit) throw new Error('REWORK_OLD_CHECKPOINT_MISMATCH')
  const implementationRef = slice.receipt_refs?.implementation
  if (!implementationRef || implementationRef.digest !== request.old_receipt_digest) throw new Error('REWORK_OLD_RECEIPT_MISMATCH')
  const oldReceipt = readReceipt(root, plan, request.slice_id, 'implementation')
  if (oldReceipt.errors.length) throw new Error(`REWORK_OLD_RECEIPT_INVALID:${oldReceipt.errors.join(',')}`)
  const changedPaths = reworkChangedPaths(root, slice)
  if (!changedPaths.length) throw new Error('REWORK_CHECKPOINT_PATHS_REQUIRED')
  if (!Array.isArray(request.rework_paths) || !sameJson(canonicalPaths(request.rework_paths), changedPaths)) throw new Error('REWORK_SCOPE_MISMATCH')
  const findings = normalizedFindings(request.findings)
  if (request.reviewer !== undefined) {
    const reviewerErrors = validateReviewPayload({ reviewer: request.reviewer }, slice.executor ?? 'lead')
    if (reviewerErrors.length || typeof request.reviewer !== 'object') throw new Error('REWORK_REVIEWER_INVALID')
  }
  const policy = requireAutopilotPolicy(plan, request, 'REWORK')
  const newAttempt = expectedReworkAttempt(request.story_id, request.slice_id, currentAttemptId(slice) + 1)
  const oldSnapshot = reworkAttemptSnapshot(slice)
  const generated = template ? frontmatter(request.plan_template) : null
  if (generated) validateReworkProjection(root, request, plan, generated, oldSnapshot, newAttempt)
  const identity = transactionIdentity(root, {
    action: 'rework_slice', story_id: request.story_id, slice_id: request.slice_id,
    transaction_id: request.transaction_id ?? 'rework-preview'
  })
  if (existsSync(identity.lockPath)) {
    const lock = (() => { try { return JSON.parse(readFileSync(identity.lockPath, 'utf8')) } catch { return null } })()
    if (lock?.transaction_id !== request.transaction_id) throw new Error('TRANSACTION_SCOPE_LOCKED')
  }
  return { pointer, head, planPath, planText, plan, slice, checked, oldReceipt: oldReceipt.receipt,
    oldSnapshot, newAttempt, findings, policy, changedPaths, identity }
}

// The CHANGES_REQUIRED decision behind a rework, committed with the Plan so the
// findings that the next attempt must fix are durable evidence rather than a
// Lead scratch payload (Story 4.2 run 6).
function reworkReceipt(request, state) {
  const receipt = {
    schema_version: 1,
    kind: 'rework',
    story_id: request.story_id,
    slice_id: request.slice_id,
    attempt_id: state.newAttempt.attempt_id,
    previous_attempt_id: state.oldSnapshot.attempt_id,
    judgment: 'CHANGES_REQUIRED',
    baseline_commit: state.slice.baseline_commit,
    checkpoint_commit: state.slice.checkpoint_commit,
    implementation_receipt_digest: request.old_receipt_digest,
    rework_paths: state.changedPaths,
    reviewer: request.reviewer ?? null,
    findings: state.findings,
    findings_digest: digestValue(state.findings)
  }
  return { path: attemptReceiptPath(request.story_id, request.slice_id, receipt.attempt_id, 'rework'), receipt }
}

function reworkReceiptText(receipt) {
  return `${JSON.stringify(receipt, null, 2)}\n`
}

function buildReworkPreview(root, request) {
  const state = validateReworkState(root, request)
  const rework = reworkReceipt(request, state)
  if (!rework.path) throw new Error('REWORK_RECEIPT_PATH_INVALID')
  if (existsSync(path.join(root, rework.path))) throw new Error('REWORK_RECEIPT_EXISTS')
  const transactionId = request.transaction_id ?? randomUUID()
  const preview = {
    schema_version: 1,
    action: 'rework_slice',
    operation: 'apply-rework',
    story_id: request.story_id,
    slice_id: request.slice_id,
    transaction_id: transactionId,
    expected_head: state.head,
    plan_path: state.planPath,
    original_plan: state.plan,
    original_slice: state.slice,
    plan_digest: hash(Buffer.from(state.planText)),
    pointer_digest: state.pointer.digest,
    old_checkpoint_commit: request.old_checkpoint_commit,
    old_receipt_digest: request.old_receipt_digest,
    old_receipt: state.oldReceipt,
    old_snapshot: state.oldSnapshot,
    new_attempt: state.newAttempt,
    findings: state.findings,
    ...(state.policy ? { policy: state.policy } : {}),
    findings_digest: digestValue(state.findings),
    rework_paths: state.changedPaths,
    rework_receipt_path: rework.path,
    rework_receipt: rework.receipt,
    rework_receipt_digest: receiptDigest(rework.receipt),
    metadata_paths: canonicalPaths([state.planPath, rework.path]),
    plan_template: request.plan_template,
    plan_template_digest: hash(Buffer.from(request.plan_template)),
    metadata_message: request.metadata_message ?? `chore(story-${request.story_id}): prepare ${request.slice_id} rework`,
    next_action: { kind: 'implement_slice', target: request.slice_id },
    stop_condition: 'IMPLEMENT_SAME_SLICE_NEW_ATTEMPT'
  }
  preview.fingerprint = previewFingerprint(preview)
  return { status: 'READY', ready: true, valid: true, action: 'rework_slice', operation: 'prepare-rework', fingerprint: preview.fingerprint, preview }
}

function reworkDescriptorFromPreview(root, request, preview, recovery = false) {
  if (!preview || typeof preview !== 'object') throw new Error('PREVIEW_REQUIRED')
  if (preview.fingerprint !== previewFingerprint(preview)) throw new Error('STALE_PREVIEW')
  if (preview.action !== 'rework_slice' || preview.story_id !== request.story_id || preview.slice_id !== request.slice_id) throw new Error('PREVIEW_IDENTITY_MISMATCH')
  assertReworkRequestShape({ ...request, operation: 'apply-rework' }, 'apply-rework')
  if (request.transaction_id && request.transaction_id !== preview.transaction_id) throw new Error('TRANSACTION_ID_MISMATCH')
  const pointer = assertPointerIdle(root)
  if (pointer.digest !== preview.pointer_digest) throw new Error('STALE_POINTER_PREVIEW')
  if (!recovery && gitOutput(root, ['rev-parse', 'HEAD']) !== preview.expected_head) throw new Error('STALE_HEAD')
  if (!recovery && hash(Buffer.from(readText(root, preview.plan_path))) !== preview.plan_digest) throw new Error('STALE_PLAN_PREVIEW')
  if (request.plan_template !== undefined && request.plan_template !== preview.plan_template) throw new Error('STALE_PLAN_TEMPLATE')
  if (request.old_checkpoint_commit !== undefined && request.old_checkpoint_commit !== preview.old_checkpoint_commit) throw new Error('STALE_REWORK_BINDING')
  if (request.old_receipt_digest !== undefined && request.old_receipt_digest !== preview.old_receipt_digest) throw new Error('STALE_REWORK_BINDING')
  if (request.rework_paths !== undefined && !sameJson(canonicalPaths(request.rework_paths), preview.rework_paths)) throw new Error('STALE_REWORK_SCOPE')
  if (request.findings !== undefined && !sameJson(normalizedFindings(request.findings), preview.findings)) throw new Error('STALE_REWORK_FINDINGS')
  if (request.reviewer !== undefined && !sameJson(request.reviewer, preview.rework_receipt?.reviewer)) throw new Error('STALE_REWORK_FINDINGS')
  if (!preview.rework_receipt_path || !preview.rework_receipt || receiptDigest(preview.rework_receipt) !== preview.rework_receipt_digest ||
      preview.rework_receipt.findings_digest !== preview.findings_digest || !sameJson(preview.rework_receipt.findings, preview.findings) ||
      !sameJson(preview.metadata_paths, canonicalPaths([preview.plan_path, preview.rework_receipt_path]))) throw new Error('REWORK_RECEIPT_BINDING_MISMATCH')
  const reworkReceiptBytes = reworkReceiptText(preview.rework_receipt)
  const assertReworkReceipt = metadata => {
    if (metadata.files[preview.rework_receipt_path] !== reworkReceiptBytes) throw new Error('REWORK_RECEIPT_BINDING_MISMATCH')
  }
  const policyInput = autopilotActive(preview.original_plan) && request.policy === undefined && preview.policy !== undefined
    ? { ...request, policy: preview.policy }
    : request
  if (autopilotActive(preview.original_plan)) requireAutopilotPolicy(preview.original_plan, policyInput, 'REWORK', preview.policy)
  if (!recovery) validateReworkState(root, { ...policyInput, operation: 'prepare-rework' })
  const descriptor = {
    action: 'rework_slice', story_id: preview.story_id, slice_id: preview.slice_id,
    transaction_id: preview.transaction_id, expected_head: preview.expected_head,
    checkpoint_commit: preview.expected_head, baseline_commit: preview.expected_head,
    preview_fingerprint: preview.fingerprint, metadata_paths: preview.metadata_paths,
    metadata_message: preview.metadata_message, next_action: preview.next_action,
    stop_condition: preview.stop_condition, recovery, recovery_checkpoint: request.recovery_checkpoint ?? request.recovery?.checkpoint_commit,
    fail_at: request.fail_at ?? request.failure_phase,
    buildMetadata: () => ({ paths: preview.metadata_paths, files: {
      [preview.plan_path]: preview.plan_template, [preview.rework_receipt_path]: reworkReceiptBytes } }),
    readMetadata: freshRoot => ({ paths: preview.metadata_paths, files: Object.fromEntries(
      preview.metadata_paths.map(relative => [relative, readText(freshRoot, relative)])) }),
    recheck: recovery ? undefined : freshRoot => {
      if (gitOutput(freshRoot, ['rev-parse', 'HEAD']) !== preview.expected_head) throw new Error('STALE_HEAD')
      const freshPointer = assertPointerIdle(freshRoot)
      if (freshPointer.digest !== preview.pointer_digest) throw new Error('STALE_POINTER_PREVIEW')
      if (hash(Buffer.from(readText(freshRoot, preview.plan_path))) !== preview.plan_digest) throw new Error('STALE_PLAN_PREVIEW')
      validateReworkState(freshRoot, { ...request, operation: 'prepare-rework' })
    },
    validateMetadata: metadata => {
      assertReworkReceipt(metadata)
      const generated = frontmatter(metadata.files[preview.plan_path])
      validateReworkProjection(root, request, preview.original_plan, generated, preview.old_snapshot, preview.new_attempt)
    },
    validateFinal: metadata => {
      assertReworkReceipt(metadata)
      const generated = frontmatter(metadata.files[preview.plan_path])
      validateReworkProjection(root, request, preview.original_plan, generated, preview.old_snapshot, preview.new_attempt)
    }
  }
  return descriptor
}

function reworkError(error) {
  if (error.message === 'WORKTREE_SCOPE_MISMATCH') return blocked('DIRTY_SCOPE_MISMATCH')
  if (error.message === 'REWORK_REVIEWER_INVALID') return invalid(error.message)
  if (error.message.includes('DIRTY') || error.message.includes('WORKTREE') || error.message.includes('LOCKED') || error.message.includes('REWORK_') ||
      error.message.includes('PLAN_') || error.message.includes('ATTEMPT') || error.message.includes('COMPLETION_AUTHORITY') ||
      error.message.includes('POST_REWORK') || error.message === 'AUTOPILOT_POLICY_DENIED') return blocked(error.message)
  if (error.message.includes('STALE') || error.message.includes('MISMATCH') || error.message === 'EXPECTED_HEAD_MISMATCH') return stale(error.message)
  if (['INPUT_REQUIRED', 'INVALID_STORY_ID', 'INVALID_SLICE_ID', 'INVALID_EXPECTED_HEAD', 'ACTION_MISMATCH',
    'OPERATION_MISMATCH', 'MAINTENANCE_AUTHORIZATION_REQUIRED', 'REWORK_AUTHORITY_FORBIDDEN', 'REWORK_REVIEWER_INVALID'].includes(error.message)) return invalid(error.message)
  return errorResult(error)
}

export function prepareRework(root, request = {}) {
  request = withLfPlanTemplate(request)
  const fence = fenceAdmission(path.resolve(root), request, 'prepare-rework')
  if (fence) return fence
  observeActionStarted(path.resolve(root), request, 'prepare-rework')
  let result
  try { result = buildReworkPreview(path.resolve(root), request) } catch (error) { result = reworkError(error) }
  observeActionFinished(path.resolve(root), request, 'prepare-rework', result)
  return result
}

export function applyRework(root, request = {}) {
  request = withLfPlanTemplate(request)
  const fence = fenceAdmission(path.resolve(root), request, 'apply-rework')
  if (fence) return fence
  observeActionStarted(path.resolve(root), request, 'apply-rework')
  let result
  try {
    root = path.resolve(root)
    const recovery = request.recovery_authorized === true || request.recovery?.authorized === true
    const descriptor = reworkDescriptorFromPreview(root, request, request.preview, recovery)
    const assertFence = requestFence(root, request, 'apply-rework')
    if (assertFence) descriptor.assertFence = assertFence
    result = executeMetadataTransaction(root, descriptor)
    if (result.status === 'ERROR' && result.reasons?.[0]) result = reworkError(new Error(result.reasons[0]))
    if (result.status === 'APPLIED' || result.status === 'NOOP') {
      result = { ...result, action: 'rework_slice', operation: 'apply-rework', next_action: result.next_action ?? descriptor.next_action }
    }
  } catch (error) { result = reworkError(error) }
  observeActionFinished(path.resolve(root), request, 'apply-rework', result)
  return result
}

function buildRequestFromPreview(preview, request, operation) {
  const result = {
    ...request,
    operation,
    action: 'implement_slice',
    story_id: request.story_id ?? preview.story_id,
    slice_id: request.slice_id ?? preview.slice_id,
    expected_head: request.expected_head ?? preview.expected_head,
    transaction_id: request.transaction_id ?? preview.transaction_id,
    commands: request.commands ?? preview.commands,
    focused_checks: request.focused_checks,
    semantic_coverage: request.semantic_coverage ?? preview.semantic_coverage,
    plan_template: request.plan_template ?? preview.plan_template
  }
  if (isWorkerExecutor(preview.executor)) result.worker = request.worker ?? preview.worker
  return result
}

// ---------------------------------------------------------------------------
// verify_slice / same-Lead review kernel
// ---------------------------------------------------------------------------

const VERIFICATION_STATUSES = new Set(['PASS', 'FAIL', 'INCOMPLETE', 'ERROR'])
const RISK_LEVELS = new Set(['LOW', 'MEDIUM', 'HIGH'])
const RISK_ORDER = { LOW: 0, MEDIUM: 1, HIGH: 2 }
const REVIEW_JUDGMENTS = new Set(['APPROVE', 'CHANGES_REQUIRED', 'NEED_MORE_EVIDENCE'])
const KNOWN_COVERAGE_REASONS = new Set([
  'NO_APPLICABLE_RECIPE', 'NO_MAPPED_CHANGE', 'UNMAPPED_CHANGED_PATH',
  'DEPENDENCY_ONLY_CHANGED_PATH', 'INCOMPLETE_COVERAGE'
])

function assertVerificationRequestShape(request, operation) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('INPUT_REQUIRED')
  if (request.operation !== undefined && request.operation !== operation) throw new Error('OPERATION_MISMATCH')
  for (const key of FORBIDDEN_REQUEST_KEYS) if (Object.hasOwn(request, key)) throw new Error(`MIXED_CONTROL_FLAG:${key}`)
  if (request.action !== 'verify_slice') throw new Error('ACTION_MISMATCH')
  if (!STORY_ID.test(request.story_id ?? '')) throw new Error('INVALID_STORY_ID')
  if (!SLICE_ID.test(request.slice_id ?? '')) throw new Error('INVALID_SLICE_ID')
  if (!SHA.test(request.expected_head ?? '')) throw new Error('INVALID_EXPECTED_HEAD')
}

function changePaths(value, label = 'CHANGED_PATHS') {
  if (!Array.isArray(value) || !value.length) throw new Error(`${label}_REQUIRED`)
  const normalized = value.map(item => {
    const safe = safeRelative(item)
    if (!safe) throw new Error(`${label}_INVALID`)
    return safe
  })
  return canonicalPaths(normalized)
}

function exactList(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((item, index) => item === right[index])
}

function verificationReceiptPath(storyId, sliceId, kind, slice = null) {
  const attemptId = currentAttemptId(slice)
  return attemptId > 1
    ? attemptReceiptPath(storyId, sliceId, attemptId, kind)
    : `_bmad-output/implementation-artifacts/receipts/story-${storyId.replace('.', '-')}/${sliceId}-${kind}.json`
}

function planAtHead(root, storyId) {
  const planPath = planRelative(storyId)
  const text = readText(root, planPath)
  return { planPath, text, plan: frontmatter(text), digest: hash(Buffer.from(text)) }
}

function normalizedRisk(value) {
  const risk = typeof value === 'string' ? value.toUpperCase() : null
  if (!RISK_LEVELS.has(risk)) throw new Error('RISK_LEVEL_REQUIRED')
  return risk
}

function mandatoryJudgmentFlags(plan) {
  const source = plan?.risk?.flags
  if (source === undefined) return []
  if (!Array.isArray(source)) throw new Error('RISK_FLAGS_INVALID')
  return [...new Set(source.map(value => {
    if (typeof value !== 'string' || !value.trim()) throw new Error('RISK_FLAG_INVALID')
    const flag = canonicalRiskFlag(value)
    if (!flag) throw new Error(`RISK_FLAG_UNMAPPED:${value}`)
    return flag
  }))].sort()
}

function selectRisk(plan, request = {}) {
  const slice = plan?.slices?.find(item => item.id === (request.slice_id ?? plan.current_slice))
  const selectedRisk = slice?.risk ?? plan?.risk
  const planRisk = normalizedRisk(selectedRisk?.level ?? selectedRisk)
  const requestedRisk = request.risk === undefined || request.risk === null ? null : normalizedRisk(request.risk)
  if (requestedRisk && RISK_ORDER[requestedRisk] < RISK_ORDER[planRisk]) throw new Error('RISK_DOWNGRADE_FORBIDDEN')
  return {
    risk: requestedRisk && RISK_ORDER[requestedRisk] > RISK_ORDER[planRisk] ? requestedRisk : planRisk,
    mandatory_judgment_flags: mandatoryJudgmentFlags({ risk: selectedRisk })
  }
}

function riskLevel(plan, request) {
  return selectRisk(plan, request).risk
}

function validateReviewQuestions(value, fallbackReasons = []) {
  const source = value === undefined
    ? (fallbackReasons.length ? fallbackReasons : ['Review the canonical verification result and bounded change evidence.'])
    : value
  if (!Array.isArray(source) || !source.length) throw new Error('REVIEW_QUESTIONS_REQUIRED')
  const result = source.map((item, index) => {
    if (typeof item === 'string') return { id: `question-${index + 1}`, question: item }
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.id !== 'string' || !item.id ||
        typeof item.question !== 'string' || !item.question) throw new Error('REVIEW_QUESTION_INVALID')
    return { id: item.id, question: item.question }
  })
  if (new Set(result.map(item => item.id)).size !== result.length) throw new Error('REVIEW_QUESTION_DUPLICATE')
  return result
}

export function inspectChangeEvidence(evidence, expectedPaths) {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    return { valid: false, reasons: ['CHANGE_EVIDENCE_REQUIRED'], refs: [], scope_digest: null }
  }
  try {
    // A changed-path set larger than one evidence set (16 paths) arrives as
    // consecutive evidenceSets that partition the expected paths in order
    // (F-41-1, Story 4.1). Each set stays individually bounded and validated.
    if (evidence.evidenceSets !== undefined) {
      const sets = evidence.evidenceSets
      if (evidence.evidenceSet !== undefined || !Array.isArray(sets) || sets.length < 2 || sets.length > MAX_EVIDENCE_SETS) {
        throw new Error('CHANGE_EVIDENCE_SETS_INVALID')
      }
      for (const set of sets) validateEvidenceSet(set)
      const sources = sets.map(set => set.sourceDigest)
      if (new Set(sources).size !== sources.length) throw new Error('CHANGE_EVIDENCE_SETS_INVALID')
      const setPaths = sets.flatMap(set => set.paths.map(item => item.path))
      if (!exactList(setPaths, expectedPaths)) throw new Error('CHANGE_EVIDENCE_SCOPE_MISMATCH')
      return {
        valid: true,
        reasons: [],
        refs: sets.flatMap(set => set.units.map(unit => ({
          path: unit.path,
          unit_index: unit.unitIndex,
          evidence_set_digest: unit.evidenceSetDigest
        }))),
        scope_digest: digestValue({ paths: setPaths, sources })
      }
    }
    if (evidence.evidenceSet) {
      validateEvidenceSet(evidence.evidenceSet)
      const setPaths = evidence.evidenceSet.paths.map(item => item.path)
      if (!exactList(setPaths, expectedPaths)) throw new Error('CHANGE_EVIDENCE_SCOPE_MISMATCH')
      return {
        valid: true,
        reasons: [],
        refs: evidence.evidenceSet.units.map(unit => ({
          path: unit.path,
          unit_index: unit.unitIndex,
          evidence_set_digest: unit.evidenceSetDigest
        })),
        scope_digest: digestValue({ paths: setPaths, source: evidence.evidenceSet.sourceDigest })
      }
    }
    if (!Array.isArray(evidence.paths) || !exactList(evidence.paths.map(item => item?.path), expectedPaths)) {
      throw new Error('CHANGE_EVIDENCE_SCOPE_MISMATCH')
    }
    if (evidence.paths.length > 4) throw new Error('CHANGE_EVIDENCE_PATH_LIMIT')
    const refs = []
    for (const entry of evidence.paths) {
      if (!entry || typeof entry.path !== 'string' || !Array.isArray(entry.hunks) || !entry.hunks.length) throw new Error('CHANGE_EVIDENCE_HUNK_REQUIRED')
      if (entry.hunks.length > 6) throw new Error('CHANGE_EVIDENCE_HUNK_LIMIT')
      let lineCount = 0
      for (const [hunkIndex, hunk] of entry.hunks.entries()) {
        const body = Array.isArray(hunk?.diffText) ? hunk.diffText.join('\n') : typeof hunk?.diffText === 'string' ? hunk.diffText : ''
        lineCount += body ? body.split('\n').length : 0
        refs.push({ path: entry.path, hunk_index: hunkIndex, body_digest: digestValue(body) })
      }
      if (lineCount > 240) throw new Error('CHANGE_EVIDENCE_UNIT_LIMIT')
    }
    return { valid: true, reasons: [], refs, scope_digest: digestValue({ paths: expectedPaths, refs }) }
  } catch (error) {
    return { valid: false, reasons: [error.message], refs: [], scope_digest: null }
  }
}

function successorFor(plan, currentSliceId) {
  const current = sliceById(plan, currentSliceId)
  const statuses = new Map((plan.slices ?? []).map(slice => [slice.id, slice.status]))
  statuses.set(currentSliceId, 'verified')
  const candidates = (plan.slices ?? []).filter(slice => slice.id !== currentSliceId && slice.status === 'pending' &&
    (slice.depends_on ?? []).every(dependency => ['verified', 'reviewed'].includes(statuses.get(dependency))))
  if (candidates.length > 1) throw new Error('AMBIGUOUS_SUCCESSOR')
  if (candidates.length === 1) return { kind: 'implement_slice', target: candidates[0].id }
  const remaining = (plan.slices ?? []).filter(slice => slice.id !== currentSliceId && !['verified', 'reviewed'].includes(slice.status))
  if (remaining.length) throw new Error('SUCCESSOR_DEPENDENCY_UNSATISFIED')
  return { kind: 'finalize_story', target: 'story' }
}

function verificationCheckSpecs(request) {
  const specs = request.check_specs ?? request.focused_check_specs ?? request.focused_checks
  if (!Array.isArray(specs) || !specs.length) throw new Error('FOCUSED_CHECK_SPECS_REQUIRED')
  return specs.map(spec => {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error('CHECK_SPEC_INVALID')
    return JSON.parse(JSON.stringify(spec))
  })
}

// Paths that earlier attempts of a reworked slice changed. The current
// attempt's diff starts at the last checkpoint, so without these the feature
// map would report the earlier attempts' anchors as unexplained drift.
export function priorAttemptChangedPaths(root, slice) {
  const paths = new Set()
  for (const attempt of slice.attempt_history ?? []) {
    if (!/^[0-9a-f]{40}$/.test(attempt?.baseline_commit ?? '') || !/^[0-9a-f]{40}$/.test(attempt?.checkpoint_commit ?? '')) throw new Error('ATTEMPT_HISTORY_INVALID')
    const listed = gitOutput(root, ['diff', '--name-only', '--no-renames', attempt.baseline_commit, attempt.checkpoint_commit, '--'], 'ATTEMPT_DIFF_UNAVAILABLE')
    for (const item of listed.split(/\r?\n/).filter(Boolean)) paths.add(item)
  }
  return paths.size ? changePaths([...paths], 'PRIOR_CHANGED_PATHS') : []
}

const EXPLAINING_SLICE_STATUSES = new Set(['reviewed', 'verified'])

// Anchors that an earlier slice of the same Story changed and that slice's review
// (or LOW canonical pass) already covered. A path counts only while its blob at the
// current checkpoint still equals the reviewed checkpoint's blob, so any later,
// unreviewed change to it stays unexplained drift (Story 2.2 F-22-1).
export function reviewedSliceChangedPaths(root, plan, slice, checkpointCommit) {
  const paths = new Set()
  const blob = (commit, relative) => {
    const result = git(root, ['rev-parse', '--verify', '--quiet', `${commit}:${relative}`])
    return result.status === 0 ? result.stdout.trim() : null
  }
  for (const earlier of plan?.slices ?? []) {
    if (!earlier || earlier.id === slice?.id || !EXPLAINING_SLICE_STATUSES.has(earlier.status)) continue
    if (!/^[0-9a-f]{40}$/.test(earlier.baseline_commit ?? '') || !/^[0-9a-f]{40}$/.test(earlier.checkpoint_commit ?? '')) throw new Error('REVIEWED_SLICE_HISTORY_INVALID')
    const listed = gitOutput(root, ['diff', '--name-only', '--no-renames', earlier.baseline_commit, earlier.checkpoint_commit, '--'], 'REVIEWED_SLICE_DIFF_UNAVAILABLE')
    for (const item of listed.split(/\r?\n/).filter(Boolean)) {
      const reviewed = blob(earlier.checkpoint_commit, item)
      if (reviewed !== null && reviewed === blob(checkpointCommit, item)) paths.add(item)
    }
  }
  return paths.size ? changePaths([...paths], 'PRIOR_CHANGED_PATHS') : []
}

export function priorChangedPathsForVerification(root, plan, slice, checkpointCommit) {
  const merged = new Set([...priorAttemptChangedPaths(root, slice), ...reviewedSliceChangedPaths(root, plan, slice, checkpointCommit)])
  return merged.size ? changePaths([...merged], 'PRIOR_CHANGED_PATHS') : []
}

function buildVerificationPreview(root, request) {
  assertVerificationRequestShape(request, 'prepare')
  const pointer = assertPointerIdle(root)
  const head = gitOutput(root, ['rev-parse', 'HEAD'])
  if (head !== request.expected_head) throw new Error('EXPECTED_HEAD_MISMATCH')
  const { planPath, text: planText, plan, digest: planDigest } = planAtHead(root, request.story_id)
  if (plan.story_id !== request.story_id) throw new Error('STORY_ID_MISMATCH')
  const checked = validateStoryPlan(root, request.story_id)
  if (checked.status !== 'READY') throw new Error(`PLAN_NOT_READY:${checked.status}:${checked.reasons.join(',')}`)
  const slice = sliceById(plan, request.slice_id)
  if (plan.current_slice !== request.slice_id || plan.next_action?.kind !== 'verify_slice' || plan.next_action?.target !== request.slice_id) throw new Error('PLAN_ACTION_SLICE_MISMATCH')
  if (slice.status !== 'checkpointed') throw new Error('SLICE_NOT_CHECKPOINTED')
  if (plan.schema_version !== 2) throw new Error('SCHEMA_V2_REQUIRED')
  const manifest = inspectSliceVerification(root, request.story_id, request.slice_id)
  if (['STALE', 'BLOCKED', 'INVALID', 'ERROR'].includes(manifest.status)) throw new Error(`VERIFICATION_MANIFEST_${manifest.status}`)
  const changed = changePaths(manifest.changedPaths)
  if (manifest.checkpointCommit !== slice.checkpoint_commit || manifest.baselineCommit !== slice.baseline_commit) throw new Error('CHECKPOINT_MANIFEST_MISMATCH')
  const storyPath = plan.story?.path
  if (!safeRelative(storyPath)) throw new Error('STORY_PATH_INVALID')
  const policyPaths = normalizePaths(root, request.policy_paths ?? DEFAULT_POLICY_PATHS, 'POLICY_PATHS')
  const recipePaths = normalizePaths(root, request.recipe_paths ?? DEFAULT_VERIFICATION_RECIPE_PATHS, 'RECIPE_PATHS')
  const policy = digestFiles(root, policyPaths)
  const recipes = digestFiles(root, recipePaths)
  const selectedRisk = selectRisk(plan, request)
  const risk = selectedRisk.risk
  const checkSpecs = verificationCheckSpecs(request)
  const semanticCoverage = request.semantic_coverage ?? null
  const expectedVerificationReceipt = verificationReceiptPath(request.story_id, request.slice_id, 'verification', slice)
  const expectedReviewReceipt = verificationReceiptPath(request.story_id, request.slice_id, 'review', slice)
  const verificationReceipt = request.verification_receipt_path ?? expectedVerificationReceipt
  const reviewReceipt = request.review_receipt_path ?? expectedReviewReceipt
  if (!safeRelative(verificationReceipt) || !safeRelative(reviewReceipt)) throw new Error('RECEIPT_PATH_INVALID')
  if (verificationReceipt !== expectedVerificationReceipt || reviewReceipt !== expectedReviewReceipt) throw new Error('RECEIPT_PATH_IDENTITY_MISMATCH')
  if (git(root, ['cat-file', '-e', `${head}:${verificationReceipt}`]).status === 0) throw new Error('VERIFICATION_RECEIPT_ALREADY_EXISTS')
  if (git(root, ['cat-file', '-e', `${head}:${reviewReceipt}`]).status === 0) throw new Error('REVIEW_RECEIPT_ALREADY_EXISTS')
  const nextAction = successorFor(plan, request.slice_id)
  const transactionId = request.transaction_id ?? randomUUID()
  const preview = {
    schema_version: 1,
    action: 'verify_slice',
    operation: 'verify',
    story_id: request.story_id,
    slice_id: request.slice_id,
    transaction_id: transactionId,
    expected_head: head,
    plan_path: planPath,
    story_path: storyPath,
    original_plan: plan,
    original_slice: slice,
    attempt_id: currentAttemptId(slice),
    plan_digest: planDigest,
    story_digest: hash(readFileSync(safeFile(root, storyPath))),
    policy: { paths: policy.paths, files: policy.files, digest: policy.digest },
    recipes: { paths: recipes.paths, files: recipes.files, digest: recipes.digest },
    pointer_digest: hash(readFileSync(pointer.path)),
    manifest,
    changed_paths: changed,
    changed_paths_sha256: manifest.changedPathsSha256,
    prior_changed_paths: priorChangedPathsForVerification(root, plan, slice, manifest.checkpointCommit),
    baseline_commit: manifest.baselineCommit,
    checkpoint_commit: manifest.checkpointCommit,
    subject_digest: slice.subject_digest,
    risk,
    mandatory_judgment_flags: selectedRisk.mandatory_judgment_flags,
    canonical_selector: request.canonical_selector ?? 'auto',
    check_specs: checkSpecs,
    semantic_coverage: semanticCoverage,
    review_questions: request.review_questions ?? null,
    verification_receipt_path: verificationReceipt,
    review_receipt_path: reviewReceipt,
    next_action: nextAction,
    plan_template: request.plan_template ?? null,
    plan_template_digest: request.plan_template ? hash(Buffer.from(request.plan_template)) : null,
  }
  preview.context_digest = digestValue({
    action: 'verify_slice', story_id: request.story_id, slice_id: request.slice_id,
    risk, mandatory_judgment_flags: preview.mandatory_judgment_flags,
    canonical_selector: preview.canonical_selector, changed_paths: changed,
    check_specs: checkSpecs, semantic_coverage: semanticCoverage, next_action: nextAction
  })
  preview.fingerprint = previewFingerprint(preview)
  return { status: 'READY', ready: true, valid: true, action: 'verify_slice', operation: 'prepare', fingerprint: preview.fingerprint, preview }
}

function verificationDescriptorFromPreview(root, request, preview, recovery = false) {
  if (!preview || typeof preview !== 'object') throw new Error('PREVIEW_REQUIRED')
  if (preview.fingerprint !== previewFingerprint(preview)) throw new Error('STALE_PREVIEW')
  if (preview.action !== 'verify_slice' || preview.story_id !== request.story_id || preview.slice_id !== request.slice_id) throw new Error('PREVIEW_IDENTITY_MISMATCH')
  const pointer = assertPointerIdle(root)
  if (pointer.digest !== preview.pointer_digest) throw new Error('STALE_POINTER_PREVIEW')
  if (!recovery && gitOutput(root, ['rev-parse', 'HEAD']) !== preview.expected_head) throw new Error('STALE_HEAD')
  if (!recovery && hash(Buffer.from(readText(root, preview.plan_path))) !== preview.plan_digest) throw new Error('STALE_PLAN_PREVIEW')
  const currentPlan = frontmatter(readText(root, preview.plan_path))
  const requestedRisk = selectRisk(currentPlan, request)
  if (!RISK_LEVELS.has(preview.risk) || RISK_ORDER[preview.risk] < RISK_ORDER[requestedRisk.risk] ||
      !sameJson(preview.mandatory_judgment_flags ?? [], requestedRisk.mandatory_judgment_flags)) throw new Error('STALE_RISK_PREVIEW')
  if (digestFiles(root, preview.policy.paths).digest !== preview.policy.digest) throw new Error('STALE_POLICY_PREVIEW')
  if (digestFiles(root, preview.recipes.paths).digest !== preview.recipes.digest) throw new Error('STALE_RECIPE_PREVIEW')
  if (hash(readFileSync(safeFile(root, preview.story_path))) !== preview.story_digest) throw new Error('STALE_STORY_PREVIEW')
  if (request.expected_head && request.expected_head !== preview.expected_head) throw new Error('STALE_HEAD')
  if (request.canonical_selector !== undefined && request.canonical_selector !== preview.canonical_selector) throw new Error('CANONICAL_SELECTOR_CHANGED')
  const requestSpecs = request.check_specs ?? request.focused_check_specs ?? request.focused_checks
  if (requestSpecs !== undefined && !sameJson(requestSpecs, preview.check_specs)) throw new Error('CHECK_SPECS_CHANGED')
  if (request.semantic_coverage !== undefined && !sameJson(request.semantic_coverage, preview.semantic_coverage)) throw new Error('SEMANTIC_COVERAGE_CHANGED')
  if (request.policy_paths !== undefined && !sameJson(canonicalPaths(request.policy_paths), preview.policy.paths)) throw new Error('STALE_POLICY_PREVIEW')
  if (request.recipe_paths !== undefined && !sameJson(canonicalPaths(request.recipe_paths), preview.recipes.paths)) throw new Error('STALE_RECIPE_PREVIEW')
  if (request.plan_template !== undefined && preview.plan_template !== null && request.plan_template !== preview.plan_template) throw new Error('STALE_PLAN_TEMPLATE')
  return {
    ...preview,
    action: 'verify_slice',
    story_id: preview.story_id,
    slice_id: preview.slice_id,
    transaction_id: preview.transaction_id,
    expected_head: preview.expected_head,
    metadata_paths: [preview.plan_path, preview.verification_receipt_path, ...(request.include_review_receipt ? [preview.review_receipt_path] : [])],
    recheck: recovery ? undefined : freshRoot => {
      if (gitOutput(freshRoot, ['rev-parse', 'HEAD']) !== preview.expected_head) throw new Error('STALE_HEAD')
      const freshPointer = assertPointerIdle(freshRoot)
      if (freshPointer.digest !== preview.pointer_digest) throw new Error('STALE_POINTER_PREVIEW')
      if (hash(Buffer.from(readText(freshRoot, preview.plan_path))) !== preview.plan_digest) throw new Error('STALE_PLAN_PREVIEW')
      const freshManifest = inspectSliceVerification(freshRoot, preview.story_id, preview.slice_id)
      if (['STALE', 'BLOCKED', 'INVALID', 'ERROR'].includes(freshManifest.status)) throw new Error(`VERIFICATION_MANIFEST_${freshManifest.status}`)
      if (!exactList(changePaths(freshManifest.changedPaths), preview.changed_paths)) throw new Error('CHANGED_PATH_SCOPE_CHANGED')
      const inventory = worktreeInventory(freshRoot)
      if (inventory.staged.length || inventory.unstaged.length || inventory.untracked.length) throw new Error('DIRTY_SCOPE_MISMATCH')
    }
  }
}

function runEscalation(root, risk, verification, judgmentFlags) {
  // Loosening P4: the running (canonical) kernel's own copy, never the Story branch copy.
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-escalation.mjs')
  const result = spawnSync(process.execPath, [script], {
    cwd: root,
    input: JSON.stringify({ risk, verification, judgmentFlags }),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10_000,
    maxBuffer: 1024 * 1024
  })
  if (result.error || result.status === null || !result.stdout?.trim()) throw new Error('ESCALATION_EXECUTION_ERROR')
  let parsed
  try { parsed = JSON.parse(result.stdout.trim()) } catch { throw new Error('ESCALATION_OUTPUT_INVALID') }
  if (!['NO_REVIEW', 'REVIEW_REQUIRED'].includes(parsed.decision)) throw new Error('ESCALATION_DECISION_INVALID')
  return parsed
}

function produceChangeEvidence(root, preview) {
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prepare-change-evidence.mjs')
  if (!existsSync(script)) return null
  const result = spawnSync(process.execPath, [script, '--comparison', 'explicit-pair', '--base', preview.baseline_commit,
    '--head', preview.checkpoint_commit, ...preview.changed_paths.flatMap(relative => ['--path', relative])], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120_000, maxBuffer: 64 * 1024 * 1024
  })
  if (result.error || result.status !== 0 || !result.stdout?.trim()) return null
  try {
    const output = JSON.parse(result.stdout.trim())
    return output.status === 'OK' ? output.changeEvidence : null
  } catch { return null }
}

function runVerificationBundle(root, preview, request) {
  const manifest = inspectSliceVerification(root, preview.story_id, preview.slice_id)
  if (['STALE', 'BLOCKED', 'INVALID', 'ERROR'].includes(manifest.status)) return { blocked: true, reasons: [`VERIFICATION_MANIFEST_${manifest.status}`], manifest }
  if (!exactList(changePaths(manifest.changedPaths), preview.changed_paths) || manifest.changedPathsSha256 !== preview.changed_paths_sha256) {
    return { stale: true, reasons: ['CHANGED_PATH_SCOPE_CHANGED'], manifest }
  }
  const subject = { kind: 'commit', value: preview.checkpoint_commit }
  const canonical = verifyChangedPaths(root, preview.canonical_selector, preview.changed_paths, {
    subject: { commit: preview.checkpoint_commit }, priorChangedPaths: preview.prior_changed_paths ?? [],
    soft: sliceSoft(preview.original_slice), sliceScope: preview.original_slice?.scope?.paths ?? [],
    sliceFlags: preview.original_slice?.risk?.flags ?? [],
  })
  const canonicalObservation = observeCanonicalCheck(root, preview, canonical, request)
  const specs = request.check_specs ?? request.focused_check_specs ?? request.focused_checks ?? preview.check_specs
  const focusedEvidence = specs.map(spec => executeCheck(root, spec, subject))
  const focusedValidation = focusedEvidence.map(evidence => validateCheckEvidence(root, evidence))
  const canonicalStatus = VERIFICATION_STATUSES.has(canonical.status) ? canonical.status : 'ERROR'
  const focusedStatus = focusedValidation.some(item => item.status === 'STALE') ? 'ERROR' :
    focusedValidation.some(item => item.status !== 'VALID') ? 'ERROR' :
      focusedEvidence.some(item => item.status === 'ERROR') ? 'ERROR' :
        focusedEvidence.some(item => item.status === 'FAIL') ? 'FAIL' : 'PASS'
  const status = canonicalStatus === 'ERROR' || focusedStatus === 'ERROR' ? 'ERROR' :
    canonicalStatus === 'FAIL' || focusedStatus === 'FAIL' ? 'FAIL' : canonicalStatus
  const reasons = [...new Set([
    ...(Array.isArray(canonical.escalationReasons) ? canonical.escalationReasons : ['CANONICAL_RESULT_INVALID']),
    ...focusedEvidence.flatMap(item => item.reasons ?? []),
    ...focusedValidation.flatMap(item => item.reasons ?? [])
  ])]
  const checks = [
    ...(Array.isArray(canonical.checks) ? canonical.checks : []),
    ...focusedEvidence.map((evidence, index) => ({
      id: evidence.check_id,
      status: focusedValidation[index].status === 'VALID' ? evidence.status : 'ERROR',
      required: evidence.required !== false,
      evidence_ref: evidence.command_digest ?? null,
      reasons: [...(evidence.reasons ?? []), ...(focusedValidation[index].reasons ?? [])]
    }))
  ]
  const verification = {
    schema_version: 2,
    status,
    complete: status === 'PASS' || status === 'FAIL',
    escalationReasons: reasons,
    checks,
    canonical,
    focused_checks: focusedEvidence,
    changed_paths: preview.changed_paths,
    changed_paths_sha256: preview.changed_paths_sha256,
    subject: { commit: preview.checkpoint_commit },
    semantic_coverage: preview.semantic_coverage ?? null
  }
  const unknownCoverage = status === 'INCOMPLETE' ? reasons.filter(reason => !KNOWN_COVERAGE_REASONS.has(reason)) : []
  if (unknownCoverage.length) return { blocked: true, reasons: ['UNKNOWN_COVERAGE_REASON', ...unknownCoverage], manifest, verification }
  if (status === 'INCOMPLETE') {
    const semantic = request.semantic_coverage ?? preview.semantic_coverage
    if (!semantic || semantic.decision !== 'COVERED' || !Array.isArray(semantic.evidence_refs) || !semantic.evidence_refs.length) {
      return { blocked: true, reasons: ['SEMANTIC_COVERAGE_REQUIRED'], manifest, verification }
    }
  }
  const requestedJudgmentFlags = request.judgment_flags ?? []
  if (!Array.isArray(requestedJudgmentFlags) || requestedJudgmentFlags.some(item => typeof item !== 'string')) return { invalid: true, reasons: ['JUDGMENT_FLAGS_INVALID'], manifest, verification }
  const judgmentFlags = [...new Set([...(preview.mandatory_judgment_flags ?? []), ...requestedJudgmentFlags])]
  let escalation
  try { escalation = runEscalation(root, preview.risk, verification, judgmentFlags) }
  catch (error) { return { blocked: true, reasons: [error.message], manifest, verification } }
  return { manifest, verification, focusedEvidence, focusedValidation, escalation, judgmentFlags, reasons, canonicalObservation }
}

function evidenceRefs(evidence = []) {
  return evidence.map(item => ({ check_id: item.check_id, command_digest: item.command_digest, output_digest: item.output_digest }))
}

function makePending(preview, bundle, request, evidenceState = null) {
  const questions = validateReviewQuestions(request.review_questions ?? preview.review_questions ?? undefined, bundle.verification?.escalationReasons ?? [])
  const requestedEvidence = evidenceState?.valid
    ? { paths: preview.changed_paths, refs: evidenceState.refs, scope_digest: evidenceState.scope_digest }
    : { paths: preview.changed_paths, refs: [], scope_digest: null }
  const pendingBase = {
    schema_version: 1,
    story_id: preview.story_id,
    slice_id: preview.slice_id,
    expected_head: preview.expected_head,
    checkpoint_commit: preview.checkpoint_commit,
    baseline_commit: preview.baseline_commit,
    changed_paths: preview.changed_paths,
    changed_paths_sha256: preview.changed_paths_sha256,
    subject_digest: preview.subject_digest,
    policy_digest: preview.policy.digest,
    recipes_digest: preview.recipes.digest,
    context_digest: preview.context_digest,
    preview_fingerprint: preview.fingerprint,
    risk: preview.risk,
    verification_status: bundle.verification?.status ?? 'ERROR',
    canonical_status: bundle.verification?.canonical?.status ?? 'ERROR',
    verification: bundle.verification ?? null,
    focused_evidence: bundle.focusedEvidence ?? bundle.verification?.focused_checks ?? [],
    escalation: bundle.escalation ?? null,
    judgment_flags: bundle.judgmentFlags ?? [],
    review_questions: questions,
    verification_obligations: preview.original_slice?.verification_obligations ?? [],
    requested_evidence: requestedEvidence,
    evidence_round: 0,
    evidence_refs: evidenceRefs(bundle.focusedEvidence ?? bundle.verification?.focused_checks ?? [])
  }
  return { ...pendingBase, fingerprint: digestValue(pendingBase) }
}

function replaceVerificationTemplate(text, values) {
  if (typeof text !== 'string' || !text) throw new Error('PLAN_TEMPLATE_REQUIRED')
  let output = text
  for (const [name, value] of Object.entries(values)) {
    const replacement = String(value ?? '')
    output = output.replace(new RegExp(`\\{\\{${name}\\}\\}`, 'g'), replacement)
      .replace(new RegExp(`\\{\\{${name.toLowerCase()}\\}\\}`, 'g'), replacement)
  }
  if (/\{\{[^}]+\}\}/.test(output)) throw new Error('PLAN_TEMPLATE_UNRESOLVED')
  return output
}

function commandRecordsFromEvidence(evidence) {
  const records = evidence.filter(item => Number.isInteger(item.exit_code)).map(item => ({
    command: `check:${item.check_id}`,
    exit_code: item.exit_code,
    tool: 'v4-check-executor',
    environment: item.environment?.status === 'KNOWN' ? JSON.stringify(item.environment) : 'unknown'
  }))
  if (!records.length) throw new Error('VERIFICATION_COMMAND_EVIDENCE_REQUIRED')
  return records
}

function reviewCommandRecords(review) {
  const records = review?.commands
  if (!Array.isArray(records) || !records.length || records.some(item => !item || typeof item.command !== 'string' || !item.command ||
      !Number.isInteger(item.exit_code) || typeof item.tool !== 'string' || !item.tool || typeof item.environment !== 'string' || !item.environment)) {
    throw new Error('REVIEW_COMMAND_EVIDENCE_REQUIRED')
  }
  return records.map(item => ({ command: item.command, exit_code: item.exit_code, tool: item.tool, environment: item.environment }))
}

function validatedSliceReview(review, preview, chain = null) {
  const payloadErrors = validateReviewPayload(review, preview.original_slice.executor ?? 'lead', { chain: chain?.covered === true })
  if (payloadErrors.length) throw new Error(payloadErrors[0])
  return review?.reviewer && typeof review.reviewer === 'object'
    ? { ...review, reviewer: { ...review.reviewer,
        independent: review.reviewer.type === 'ai_reviewer' || (review.reviewer.type === 'lead' && isWorkerExecutor(preview.original_slice.executor)) } }
    : review
}

function buildVerificationMetadata(root, preview, outcome, targetStatus, review = null) {
  const verificationEvidence = outcome.verification
  const focused = outcome.focusedEvidence ?? verificationEvidence.focused_checks ?? []
  const reusableFocused = focused.map(item => ({
    ...item,
    result: item.status,
    subject: { commit: preview.checkpoint_commit },
    changed_paths: preview.changed_paths,
    changed_paths_sha256: preview.changed_paths_sha256,
    toolchain_digest: digestValue(item.toolchain ?? null),
    environment_sensitive: false
  }))
  const verificationReceipt = {
    schema_version: 1,
    story_id: preview.story_id,
    slice_id: preview.slice_id,
    kind: 'verification',
    ...(preview.attempt_id > 1 ? { attempt_id: preview.attempt_id } : {}),
    checkpoint_commit: preview.checkpoint_commit,
    baseline_commit: preview.baseline_commit,
    subject_digest: preview.subject_digest,
    created_from_head: preview.checkpoint_commit,
    changed_paths_sha256: preview.changed_paths_sha256,
    commands: commandRecordsFromEvidence(focused),
    canonical: verificationEvidence.canonical,
    focused_checks: reusableFocused,
    raw_focused_checks: focused,
    escalation: outcome.escalation,
    semantic_coverage: preview.semantic_coverage ?? null,
    ...(outcome.obligationEvidence !== undefined ? { obligation_evidence: outcome.obligationEvidence } : {}),
    progression_eligible: true,
    status: verificationEvidence.status,
    context_digest: preview.context_digest
  }
  const verificationDigest = receiptDigest(verificationReceipt)
  let reviewReceipt = null
  let reviewDigest = null
  if (review) {
    review = validatedSliceReview(review, preview)
    const reviewCommands = reviewCommandRecords(review)
    reviewReceipt = {
      schema_version: REVIEW_RECEIPT_SCHEMA_VERSION,
      story_id: preview.story_id,
      slice_id: preview.slice_id,
      kind: 'review',
      ...(preview.attempt_id > 1 ? { attempt_id: preview.attempt_id } : {}),
      checkpoint_commit: preview.checkpoint_commit,
      baseline_commit: preview.baseline_commit,
      subject_digest: preview.subject_digest,
      created_from_head: preview.checkpoint_commit,
      changed_paths_sha256: preview.changed_paths_sha256,
      commands: reviewCommands,
      judgment: review.judgment,
      questions: preview.review_questions ?? review.questions ?? [],
      answers: review.answers ?? null,
      evidence_refs: review.evidence_refs ?? null,
      scope_digest: review.scope_digest ?? null,
      risk_context_digest: digestValue(preview.original_plan.risk ?? null),
      reviewed_commit: preview.checkpoint_commit,
      reviewer: review.reviewer ?? 'same-lead',
      ...(Object.hasOwn(review, 'findings') ? { findings: review.findings } : {}),
      ...(Object.hasOwn(review, 'obligation_evidence') ? { obligation_evidence: review.obligation_evidence } : {})
    }
    reviewDigest = receiptDigest(reviewReceipt)
  }
  const nextAction = preview.next_action
  const currentSlice = nextAction.kind === 'implement_slice' ? nextAction.target : preview.slice_id
  const values = {
    BASELINE_COMMIT: preview.baseline_commit,
    CHECKPOINT_COMMIT: preview.checkpoint_commit,
    SUBJECT_DIGEST: preview.subject_digest,
    CHANGED_PATHS_SHA256: preview.changed_paths_sha256,
    VERIFICATION_RECEIPT_PATH: preview.verification_receipt_path,
    VERIFICATION_RECEIPT_DIGEST: verificationDigest,
    REVIEW_RECEIPT_PATH: preview.review_receipt_path,
    REVIEW_RECEIPT_DIGEST: reviewDigest ?? '',
    CURRENT_SLICE: currentSlice,
    NEXT_ACTION_KIND: nextAction.kind,
    NEXT_ACTION_TARGET: nextAction.target,
    TARGET_STATUS: targetStatus,
    VERIFICATION_STATUS: verificationEvidence.status,
    CANONICAL_STATUS: verificationEvidence.canonical?.status ?? 'ERROR',
    ESCALATION_DECISION: outcome.escalation?.decision ?? 'REVIEW_REQUIRED',
    PROGRESSION_ELIGIBLE: 'true',
    REVIEW_JUDGMENT: review?.judgment ?? '',
    REVIEWED_COMMIT: preview.checkpoint_commit,
    REVIEWER: typeof review?.reviewer === 'object' ? '' : review?.reviewer ?? '',
    RISK_CONTEXT_DIGEST: digestValue(preview.original_plan.risk ?? null),
    CONTEXT_DIGEST: preview.context_digest
  }
  let planTemplate = preview.plan_template
  if (review?.reviewer && typeof review.reviewer === 'object') {
    planTemplate = planTemplate.replace(/^([ \t]*)reviewer: (\{\{(?:REVIEWER|reviewer)\}\})[ \t]*\r?$/gm, (_, indent) =>
      `${indent}reviewer:\n${indent}  type: ${review.reviewer.type}\n${indent}  vendor: ${review.reviewer.vendor ?? 'null'}\n${indent}  independent: ${review.reviewer.independent}`)
  }
  const planText = replaceVerificationTemplate(planTemplate, values)
  const files = {
    [preview.plan_path]: planText,
    [preview.verification_receipt_path]: `${JSON.stringify(verificationReceipt, null, 2)}\n`
  }
  if (reviewReceipt) files[preview.review_receipt_path] = `${JSON.stringify(reviewReceipt, null, 2)}\n`
  const metadata = {
    paths: canonicalPaths(Object.keys(files)),
    files,
    verification_receipt: verificationReceipt,
    verification_digest: verificationDigest,
    review_receipt: reviewReceipt,
    review_digest: reviewDigest,
    target_status: targetStatus,
    next_action: nextAction,
    checkpoint: {
      baseline_commit: preview.baseline_commit,
      checkpoint_commit: preview.checkpoint_commit,
      changed_paths: preview.changed_paths,
      changed_paths_sha256: preview.changed_paths_sha256,
      subject_digest: preview.subject_digest
    }
  }
  validateVerificationMetadata(root, preview, metadata)
  return metadata
}

function validateVerificationMetadata(root, preview, metadata) {
  const generated = frontmatter(metadata.files[preview.plan_path])
  assertAutopilotUnchanged(preview.original_plan, generated)
  if (generated.schema_version !== preview.original_plan.schema_version || generated.story_id !== preview.story_id) throw new Error('PLAN_IDENTITY_CHANGED')
  if (generated.lifecycle_snapshot !== preview.original_plan.lifecycle_snapshot || generated.execution_status !== preview.original_plan.execution_status) throw new Error('PLAN_LIFECYCLE_CHANGED')
  const expectedCurrent = metadata.next_action.kind === 'implement_slice' ? metadata.next_action.target : preview.slice_id
  if (generated.current_slice !== expectedCurrent || !sameJson(generated.next_action, metadata.next_action)) throw new Error('SUCCESSOR_PROJECTION_MISMATCH')
  if (generated.human_approval != null || generated.finalization != null) throw new Error('COMPLETION_AUTHORITY_FORBIDDEN')
  assertUnchanged(preview.original_plan, generated, [
    'schema_version', 'story_id', 'story', 'upstream_epic', 'sprint_key', 'lifecycle_snapshot',
    'execution_status', 'planning_approval', 'readiness', 'risk', 'blockers', 'unresolved_questions',
    'human_approval', 'finalization'
  ])
  const originalSlices = preview.original_plan.slices ?? []
  for (const original of originalSlices) {
    const next = generated.slices?.find(item => item?.id === original.id)
    if (!next) throw new Error('PLAN_SLICE_SET_CHANGED')
    if (!sameJson(original.risk, next.risk)) throw new Error('SLICE_EXECUTION_CONTRACT_CHANGED')
    if (original.id !== preview.slice_id && !sameJson(original, next)) throw new Error('OTHER_SLICE_METADATA_CHANGED')
  }
  const slice = sliceById(generated, preview.slice_id)
  if (!sameJson(slice.risk, preview.original_slice.risk)) throw new Error('SLICE_EXECUTION_CONTRACT_CHANGED')
  if (!sameJson(slice.attempt_history, preview.original_slice.attempt_history) ||
      !sameJson(slice.current_attempt, preview.original_slice.current_attempt)) throw new Error('ATTEMPT_HISTORY_CHANGED')
  if (slice.status !== metadata.target_status || slice.baseline_commit !== preview.baseline_commit ||
      slice.checkpoint_commit !== preview.checkpoint_commit || slice.subject_digest !== preview.subject_digest ||
      slice.changed_paths_sha256 !== preview.changed_paths_sha256) throw new Error('VERIFICATION_SCOPE_MISMATCH')
  if (!sameJson(slice.receipt_refs?.implementation, preview.original_slice.receipt_refs?.implementation)) throw new Error('IMPLEMENTATION_RECEIPT_CHANGED')
  if (!slice.receipt_refs?.verification || slice.receipt_refs.verification.path !== preview.verification_receipt_path ||
      slice.receipt_refs.verification.digest !== metadata.verification_digest) throw new Error('VERIFICATION_RECEIPT_BINDING_MISMATCH')
  if (metadata.review_digest) {
    if (!slice.receipt_refs?.review || slice.receipt_refs.review.path !== preview.review_receipt_path || slice.receipt_refs.review.digest !== metadata.review_digest) throw new Error('REVIEW_RECEIPT_BINDING_MISMATCH')
  } else if (slice.receipt_refs?.review) throw new Error('UNEXPECTED_REVIEW_RECEIPT')
  if (receiptDigest(JSON.parse(metadata.files[preview.verification_receipt_path])) !== metadata.verification_digest) throw new Error('VERIFICATION_RECEIPT_DIGEST_MISMATCH')
  if (metadata.review_digest && receiptDigest(JSON.parse(metadata.files[preview.review_receipt_path])) !== metadata.review_digest) throw new Error('REVIEW_RECEIPT_DIGEST_MISMATCH')
  if (metadata.verification_receipt?.status === 'INCOMPLETE' &&
      typeof slice.verification?.review_disclosure !== 'string' ||
      metadata.verification_receipt?.status === 'INCOMPLETE' && !slice.verification.review_disclosure.trim()) throw new Error('INCOMPLETE_REVIEW_DISCLOSURE_REQUIRED')
  const checked = validateStoryPlan(root, preview.story_id)
  if (checked.status !== 'READY') throw new Error(`POST_METADATA_PLAN_NOT_READY:${checked.reasons.join(',')}`)
}

function metadataDescriptor(root, preview, outcome, targetStatus, review, transactionId) {
  const metadataPaths = [preview.plan_path, preview.verification_receipt_path, ...(review ? [preview.review_receipt_path] : [])]
  const binding = digestValue({ preview: preview.fingerprint, targetStatus, review, nextAction: preview.next_action,
    ...(outcome?.obligationEvidence !== undefined ? { obligationEvidence: outcome.obligationEvidence } : {}) })
  return {
    action: 'verify_slice',
    story_id: preview.story_id,
    slice_id: preview.slice_id,
    transaction_id: transactionId,
    expected_head: preview.expected_head,
    checkpoint_commit: preview.expected_head,
    baseline_commit: preview.baseline_commit,
    preview_fingerprint: binding,
    metadata_paths: metadataPaths,
    changed_paths: preview.changed_paths,
    changed_paths_sha256: preview.changed_paths_sha256,
    subject: null,
    subject_digest: preview.subject_digest,
    target_status: targetStatus,
    next_action: preview.next_action,
    stop_condition: targetStatus === 'reviewed' ? 'NEXT_ACTION_EXPLICIT_AFTER_REVIEW' : 'SAME_ACTION_REVIEW_REQUIRED_OR_NEXT_ACTION',
    buildMetadata: () => buildVerificationMetadata(root, preview, outcome, targetStatus, review),
    readMetadata: freshRoot => {
      const files = Object.fromEntries(metadataPaths.map(relative => [relative, readText(freshRoot, relative)]))
      const verificationReceipt = JSON.parse(files[preview.verification_receipt_path])
      const reviewReceipt = review ? JSON.parse(files[preview.review_receipt_path]) : null
      return {
        paths: metadataPaths,
        files,
        verification_receipt: verificationReceipt,
        verification_digest: receiptDigest(verificationReceipt),
        review_receipt: reviewReceipt,
        review_digest: reviewReceipt ? receiptDigest(reviewReceipt) : null,
        target_status: targetStatus,
        next_action: preview.next_action,
        checkpoint: {
          baseline_commit: preview.baseline_commit,
          checkpoint_commit: preview.checkpoint_commit,
          changed_paths: preview.changed_paths,
          changed_paths_sha256: preview.changed_paths_sha256,
          subject_digest: preview.subject_digest
        }
      }
    },
    recheck: freshRoot => {
      if (gitOutput(freshRoot, ['rev-parse', 'HEAD']) !== preview.expected_head) throw new Error('STALE_HEAD')
      const pointer = assertPointerIdle(freshRoot)
      if (pointer.digest !== preview.pointer_digest) throw new Error('STALE_POINTER_PREVIEW')
      if (hash(Buffer.from(readText(freshRoot, preview.plan_path))) !== preview.plan_digest) throw new Error('STALE_PLAN_PREVIEW')
      const manifest = inspectSliceVerification(freshRoot, preview.story_id, preview.slice_id)
      if (['STALE', 'BLOCKED', 'INVALID', 'ERROR'].includes(manifest.status)) throw new Error(`VERIFICATION_MANIFEST_${manifest.status}`)
      if (!exactList(changePaths(manifest.changedPaths), preview.changed_paths)) throw new Error('CHANGED_PATH_SCOPE_CHANGED')
    },
    validateMetadata: metadata => validateVerificationMetadata(root, preview, metadata),
    validateFinal: metadata => validateVerificationMetadata(root, preview, metadata)
  }
}

function persistVerification(root, preview, outcome, request, targetStatus = 'verified', review = null, reportPolicy = () => {}) {
  review = validatedSliceReview(review, preview)
  const recovery = request.recovery_authorized === true || request.recovery?.authorized === true
  if (!preview.plan_template && !request.plan_template && !recovery) throw new Error('PLAN_TEMPLATE_REQUIRED')
  const effectivePreview = { ...preview, plan_template: request.plan_template ?? preview.plan_template }
  const transactionId = request.transaction_id ?? (review ? `${preview.transaction_id}-review` : preview.transaction_id)
  const descriptor = metadataDescriptor(root, effectivePreview, outcome, targetStatus, review, transactionId)
  const assertFence = requestFence(root, request, review ? 'record-review' : 'verify')
  if (assertFence) descriptor.assertFence = assertFence
  descriptor.fail_at = request.fail_at ?? request.failure_phase
  descriptor.recovery = request.recovery_authorized === true || request.recovery?.authorized === true
  if (descriptor.recovery) {
    descriptor.recovery_checkpoint = request.recovery_checkpoint ?? request.recovery?.checkpoint_commit
    if (!descriptor.recovery_checkpoint) throw new Error('RECOVERY_CHECKPOINT_REQUIRED')
    descriptor.recheck = undefined
    const validateFinal = descriptor.validateFinal
    descriptor.validateFinal = metadata => {
      validateFinal(metadata)
      const receipt = metadata.verification_receipt
      reportPolicy(reviewPolicy(preview, {
        verification: { status: receipt.status, complete: receipt.status === 'PASS',
          canonical: receipt.canonical, checks: receipt.raw_focused_checks },
        focusedEvidence: receipt.raw_focused_checks
      }, review))
    }
  }
  const result = executeMetadataTransaction(root, descriptor)
  if (result.status === 'APPLIED' || result.status === 'NOOP') return { ...result, action: 'verify_slice', operation: review ? 'record-review' : 'verify', next_action: result.next_action }
  return result
}

// Plan verification obligations are prose that no check spec has to hold (for
// example a full e2e run after the checkpoint), so an approval or a NO_REVIEW
// pass must account for each one with evidence (Story 4.1 run 6).
function assertObligationEvidence(ledger, preview, sources) {
  const errors = validateObligationEvidence(ledger, preview.original_slice?.verification_obligations, sources)
  if (errors.length) throw new Error(errors[0])
}

function verificationError(error) {
  if (['REVIEWER_INVALID', 'REVIEW_FINDINGS_INVALID', 'REVIEWER_INDEPENDENCE_MISMATCH',
    'REVIEW_DECISION_CONFLICT', 'REVIEW_DECISION_INVALID', 'REVIEW_DECISION_MISSING', 'PLAN_OBLIGATION_EVIDENCE_INVALID'].includes(error.message)) return invalid(error.message)
  if (['REVIEW_FINDINGS_OPEN', 'PLAN_OBLIGATION_UNEVIDENCED', 'AI_REVIEW_NOT_AUTHORIZED'].includes(error.message)) return blocked(error.message)
  if (error.message.includes('STALE') || error.message.includes('MISMATCH') || error.message === 'EXPECTED_HEAD_MISMATCH') return stale(error.message)
  if (error.message.includes('PLAN_NOT_READY') || error.message.includes('MANIFEST_') || error.message.includes('SLICE_') ||
      error.message.includes('DIRTY_') || error.message.includes('SUCCESSOR_') || error.message.includes('AMBIGUOUS_') ||
      error.message === 'AUTOPILOT_POLICY_DENIED') return blocked(error.message)
  if (['INPUT_REQUIRED', 'INVALID_STORY_ID', 'INVALID_SLICE_ID', 'INVALID_EXPECTED_HEAD', 'ACTION_MISMATCH', 'OPERATION_MISMATCH',
    'RISK_LEVEL_REQUIRED', 'RISK_FLAGS_INVALID', 'RISK_FLAG_INVALID', 'RISK_DOWNGRADE_FORBIDDEN'].includes(error.message) ||
      error.message.startsWith('RISK_FLAG_UNMAPPED:') ||
      error.message.startsWith('MIXED_CONTROL_FLAG:')) return invalid(error.message)
  return errorResult(error)
}

// The kernel itself reads the chain authorization from the chain base commit recorded in the Story's claim; a caller's claim of
// coverage is never accepted. Needed only for an ai_reviewer or a SPEC_AMBIGUITY finding.
function chainCoverageFor(root, preview, review) {
  if (review?.reviewer?.type !== 'ai_reviewer' && !(Array.isArray(review?.findings) ? review.findings : []).some(item => item?.class === 'SPEC_AMBIGUITY')) return null
  return storyChainCoverage(root, preview.story_id, preview.original_plan?.story?.normative_digest)
}

function reviewPolicy(preview, bundle, review = null, chain = null) {
  return decideReviewOutcome({
    chain,
    risk: { level: preview?.risk, flags: bundle?.judgmentFlags ?? preview?.mandatory_judgment_flags ?? [] },
    executor: preview?.original_slice?.executor ?? 'lead', reviewer: review?.reviewer ?? null,
    findings: review?.findings ?? [], verification: bundle?.verification,
    focusedEvidence: bundle?.focusedEvidence ?? bundle?.verification?.focused_checks ?? [],
    attemptId: preview?.attempt_id ?? 1, autopilot: autopilotActive(preview?.original_plan) === true
  })
}

function verifySliceCore(root, request = {}, reportPolicy = () => {}) {
  try {
    root = path.resolve(root)
    assertVerificationRequestShape(request, 'verify')
    const recovery = request.recovery_authorized === true || request.recovery?.authorized === true
    const preview = request.preview
    const descriptorPreview = verificationDescriptorFromPreview(root, request, preview, recovery)
    if (recovery) return persistVerification(root, descriptorPreview, null, request, request.target_status ?? 'verified', validatedSliceReview(request.review ?? null, descriptorPreview), reportPolicy)
    const bundle = runVerificationBundle(root, descriptorPreview, request)
    reportPolicy(reviewPolicy(descriptorPreview, bundle))
    if (bundle.stale) return stale(bundle.reasons[0], { action: 'verify_slice', operation: 'verify', manifest: bundle.manifest })
    if (bundle.invalid) return invalid(bundle.reasons[0], { action: 'verify_slice', operation: 'verify', verification: bundle.verification })
    if (bundle.blocked) return blocked(bundle.reasons[0], { action: 'verify_slice', operation: 'verify', manifest: bundle.manifest, verification: bundle.verification ?? null })
    if (bundle.verification.status === 'ERROR') return blocked('VERIFICATION_ERROR', { action: 'verify_slice', operation: 'verify', verification: bundle.verification, escalation: bundle.escalation })
    const reviewRequired = bundle.escalation.decision === 'REVIEW_REQUIRED' || descriptorPreview.risk !== 'LOW'
    if (reviewRequired) {
      const evidence = inspectChangeEvidence(request.change_evidence ?? produceChangeEvidence(root, descriptorPreview), descriptorPreview.changed_paths)
      const pending = makePending(descriptorPreview, bundle, request, evidence)
      return {
        status: 'REVIEW_REQUIRED', ready: false, valid: true, reasons: bundle.escalation.reasons ?? ['REVIEW_REQUIRED'],
        action: 'verify_slice', operation: 'verify', escalation: bundle.escalation,
        verification: bundle.verification, pending, requested_evidence: pending.requested_evidence,
        stop_condition: 'SAME_LEAD_REVIEW_REQUIRED'
      }
    }
    if (bundle.verification.status !== 'PASS' || bundle.verification.escalationReasons.length) {
      return blocked('VERIFICATION_NOT_PROGRESSING', { action: 'verify_slice', operation: 'verify', verification: bundle.verification, escalation: bundle.escalation })
    }
    // A NO_REVIEW pass has no review commands, so every obligation must cite a PASS check.
    assertObligationEvidence(request.obligation_evidence, descriptorPreview, { checks: bundle.focusedEvidence ?? bundle.verification?.focused_checks ?? [], commands: [] })
    return persistVerification(root, descriptorPreview, { ...bundle, ...(request.obligation_evidence !== undefined ? { obligationEvidence: request.obligation_evidence } : {}) }, request, 'verified')
  } catch (error) { return verificationError(error) }
}

function validateReviewAnswers(review, questions) {
  const answers = review?.answers
  if (Array.isArray(answers)) {
    if (!exactList(answers.map(item => item?.id), questions.map(item => item.id)) || answers.some(item => typeof item?.answer !== 'string' || !item.answer.trim())) throw new Error('REVIEW_ANSWERS_INCOMPLETE')
    return answers
  }
  if (answers && typeof answers === 'object' && !Array.isArray(answers)) {
    if (!exactList(Object.keys(answers), questions.map(item => item.id)) || Object.values(answers).some(value => typeof value !== 'string' || !value.trim())) throw new Error('REVIEW_ANSWERS_INCOMPLETE')
    return questions.map(item => ({ id: item.id, answer: answers[item.id] }))
  }
  throw new Error('REVIEW_ANSWERS_INCOMPLETE')
}

function recordSliceReviewCore(root, request = {}, reportPolicy = () => {}) {
  try {
    root = path.resolve(root)
    assertVerificationRequestShape({ ...request, action: 'verify_slice' }, 'record-review')
    const recovery = request.recovery_authorized === true || request.recovery?.authorized === true
    const preview = request.preview
    const pending = request.pending
    if (!pending || typeof pending !== 'object' || pending.fingerprint !== digestValue(Object.fromEntries(Object.entries(pending).filter(([key]) => key !== 'fingerprint')))) throw new Error('PENDING_EVIDENCE_INVALID')
    const descriptorPreview = verificationDescriptorFromPreview(root, { ...request, action: 'verify_slice' }, preview, recovery)
    if (pending.preview_fingerprint !== descriptorPreview.fingerprint || pending.story_id !== descriptorPreview.story_id || pending.slice_id !== descriptorPreview.slice_id) throw new Error('PENDING_EVIDENCE_STALE')
    if (!exactList(pending.changed_paths, descriptorPreview.changed_paths) || pending.changed_paths_sha256 !== descriptorPreview.changed_paths_sha256) throw new Error('PENDING_SCOPE_MISMATCH')
    const chain = chainCoverageFor(root, descriptorPreview, request.review)
    const validatedReview = validatedSliceReview(request.review, descriptorPreview, chain)
    if (validatedReview?.reviewer?.type === 'ai_reviewer' && chain?.covered !== true) throw new Error('AI_REVIEW_NOT_AUTHORIZED')
    const policy = reviewPolicy(descriptorPreview, {
      verification: pending.verification, focusedEvidence: pending.focused_evidence,
      judgmentFlags: pending.judgment_flags
    }, validatedReview, chain)
    reportPolicy(policy)
    if (autopilotActive(descriptorPreview.original_plan) && validatedReview?.judgment === 'APPROVE' &&
        !autopilotDecisionAllowed(policy, 'APPROVE_ALLOWED')) throw new Error('AUTOPILOT_POLICY_DENIED')
    if (recovery) {
      if (!request.review || request.review.judgment !== 'APPROVE') throw new Error('RECOVERY_REVIEW_APPROVAL_REQUIRED')
      return persistVerification(root, descriptorPreview, null, request, 'reviewed', validatedReview, reportPolicy)
    }
    const manifest = inspectSliceVerification(root, descriptorPreview.story_id, descriptorPreview.slice_id)
    if (['STALE', 'BLOCKED', 'INVALID', 'ERROR'].includes(manifest.status)) return stale(`VERIFICATION_MANIFEST_${manifest.status}`)
    if (!exactList(changePaths(manifest.changedPaths), descriptorPreview.changed_paths)) return stale('CHANGED_PATH_SCOPE_CHANGED')
    const review = validatedReview
    if (!review || typeof review !== 'object' || Array.isArray(review) || !REVIEW_JUDGMENTS.has(review.judgment)) throw new Error('REVIEW_JUDGMENT_REQUIRED')
    const questions = pending.review_questions
    if (!Array.isArray(questions) || !questions.length) throw new Error('REVIEW_QUESTIONS_REQUIRED')
    validateReviewAnswers(review, questions)
    if (!exactList(review.scope_paths, descriptorPreview.changed_paths)) throw new Error('REVIEW_SCOPE_MISMATCH')
    if (review.pending_fingerprint !== pending.fingerprint) throw new Error('REVIEW_PENDING_FINGERPRINT_MISMATCH')
    const evidence = inspectChangeEvidence(review.change_evidence, descriptorPreview.changed_paths)
    if (!evidence.valid) return blocked(evidence.reasons[0], { action: 'verify_slice', operation: 'record-review' })
    if (review.scope_digest !== evidence.scope_digest || pending.requested_evidence.scope_digest !== null &&
        pending.requested_evidence.scope_digest !== undefined && review.scope_digest !== pending.requested_evidence.scope_digest) throw new Error('REVIEW_EVIDENCE_SCOPE_DIGEST_MISMATCH')
    if (review.judgment === 'CHANGES_REQUIRED') return blocked('CHANGES_REQUIRED', {
      action: 'verify_slice', operation: 'record-review', pending, review, stop_condition: 'HUMAN_REVIEW_CHANGES_REQUIRED'
    })
    if (review.judgment === 'NEED_MORE_EVIDENCE') {
      if (pending.evidence_round >= 1) return blocked('EVIDENCE_BUDGET_EXHAUSTED', { action: 'verify_slice', operation: 'record-review', pending })
      const nextPending = { ...pending, evidence_round: pending.evidence_round + 1, requested_evidence: { paths: descriptorPreview.changed_paths, refs: evidence.refs, scope_digest: evidence.scope_digest } }
      delete nextPending.fingerprint
      nextPending.fingerprint = digestValue(nextPending)
      return { status: 'REVIEW_REQUIRED', ready: false, valid: true, reasons: ['MORE_EVIDENCE_REQUIRED'], action: 'verify_slice', operation: 'record-review', pending: nextPending, requested_evidence: nextPending.requested_evidence, stop_condition: 'ONE_BOUNDED_EVIDENCE_ROUND' }
    }
    if (!['PASS', 'INCOMPLETE'].includes(pending.verification_status) || pending.canonical_status === 'FAIL' || pending.canonical_status === 'ERROR' ||
        (pending.focused_evidence ?? []).some(item => item.status !== 'PASS')) return blocked('VERIFICATION_NOT_APPROVABLE', { action: 'verify_slice', operation: 'record-review', pending })
    if (review.judgment === 'APPROVE') {
      assertObligationEvidence(review.obligation_evidence, descriptorPreview, { checks: pending.focused_evidence ?? [], commands: reviewCommandRecords(review) })
    }
    const outcome = {
      verification: pending.verification,
      focusedEvidence: pending.focused_evidence,
      escalation: pending.escalation,
      judgmentFlags: pending.judgment_flags ?? []
    }
    const effectiveReview = { ...review, questions, evidence_refs: evidence.refs, scope_digest: evidence.scope_digest }
    return persistVerification(root, descriptorPreview, outcome, request, 'reviewed', effectiveReview)
  } catch (error) { return verificationError(error) }
}

export function verifySlice(root, request = {}) {
  request = withLfPlanTemplate(request)
  const fence = fenceAdmission(path.resolve(root), request, 'verify')
  if (fence) return fence
  observeActionStarted(path.resolve(root), request, 'verify')
  let result
  let policy = reviewPolicy(null, null)
  try { result = verifySliceCore(root, request, value => { policy = value }) }
  catch (error) { result = errorResult(error) }
  result = { ...result, policy }
  observeActionFinished(path.resolve(root), request, 'verify', result)
  return result
}

export function recordSliceReview(root, request = {}) {
  request = withLfPlanTemplate(request)
  const fence = fenceAdmission(path.resolve(root), request, 'record-review')
  if (fence) return fence
  observeActionStarted(path.resolve(root), request, 'record-review')
  let result
  let policy = reviewPolicy(null, null)
  try { result = recordSliceReviewCore(root, request, value => { policy = value }) }
  catch (error) { result = errorResult(error) }
  result = { ...result, policy }
  observeActionFinished(path.resolve(root), request, 'record-review', result)
  return result
}

export function prepareAction(root, request = {}) {
  request = withLfPlanTemplate(request)
  try {
    root = path.resolve(root)
    if (request?.action === 'rework_slice') return buildReworkPreview(root, request)
    if (request?.action === 'verify_slice') return buildVerificationPreview(root, request)
    return buildPreview(root, request)
  }
  catch (error) {
    if (request?.action === 'verify_slice') return verificationError(error)
    if (error instanceof WorkerScopeGateError) return blocked(error.message, { scope_gate: scopeGateDiagnostic(error.scope_gate) })
    if (['AGY_OWNED_PATH_OUT_OF_SCOPE', 'AGY_DELETE_UNSUPPORTED'].includes(error.message)) return blocked(error.message)
    if (['WORKER_EVIDENCE_REQUIRED', 'WORKER_EVIDENCE_FORBIDDEN', 'WORKER_EVIDENCE_INVALID'].includes(error.message)) return invalid(error.message)
    if (error.message.includes('MISMATCH') || error.message.includes('STALE') || error.message === 'EXPECTED_HEAD_MISMATCH') return stale(error.message)
    if (error.message.includes('NOT_READY') || error.message.startsWith('PLAN_NOT_READY')) return blocked(error.message)
    if (['INPUT_REQUIRED', 'INVALID_STORY_ID', 'INVALID_SLICE_ID', 'INVALID_EXPECTED_HEAD', 'ACTION_MISMATCH', 'OPERATION_MISMATCH'].includes(error.message)) return invalid(error.message)
    return errorResult(error)
  }
}

function checkpointImplementationCore(root, request = {}) {
  try {
    root = path.resolve(root)
    const recovery = request.recovery_authorized === true || request.recovery?.authorized === true
    const preview = request.preview
    if (!preview) throw new Error('PREVIEW_REQUIRED')
    const input = buildRequestFromPreview(preview, request, 'checkpoint')
    assertRequestShape(input, 'checkpoint')
    const existing = inspectActionTransaction(root, preview.transaction_id)
    if (!recovery && existing.status === 'RECOVERY_REQUIRED') {
      return blocked('RECOVERY_AUTHORIZATION_REQUIRED', {
        transaction_id: preview.transaction_id,
        journal_path: existing.journal_path,
        lock_path: existing.lock_path,
        checkpoint_commit: existing.checkpoint_commit
      })
    }
    if (!recovery && existing.status === 'COMPLETE') {
      return { status: 'NOOP', ready: false, valid: true, reasons: [], transaction_id: preview.transaction_id,
        checkpoint_commit: existing.checkpoint_commit, metadata_commit: existing.journal?.metadata_commit ?? null,
        next_action: existing.next_action ?? { kind: 'verify_slice', target: preview.slice_id } }
    }
    if (recovery) {
      if (!request.recovery_checkpoint && !request.recovery?.checkpoint_commit) throw new Error('RECOVERY_CHECKPOINT_REQUIRED')
      if (request.recovery_authorized !== true && request.recovery?.authorized !== true) throw new Error('RECOVERY_AUTHORIZATION_REQUIRED')
      input.recovery_checkpoint = request.recovery_checkpoint ?? request.recovery.checkpoint_commit
    } else if (request.expected_head && request.expected_head !== preview.expected_head) {
      throw new Error('STALE_HEAD')
    }
    const descriptor = descriptorFromPreview(root, input, preview, recovery)
    const assertFence = requestFence(root, input, 'checkpoint')
    if (assertFence) descriptor.assertFence = assertFence
    descriptor.recovery = recovery
    descriptor.recovery_checkpoint = input.recovery_checkpoint
    descriptor.fail_at = request.fail_at ?? request.failure_phase
    const result = executeSliceTransaction(root, descriptor)
    if (result.status === 'STALE' && result.reasons?.includes('STALE_AGY_SCOPE_GATE_CHANGED')) {
      return { ...result, reasons: ['AGY_SCOPE_GATE_CHANGED'] }
    }
    if (result.status === 'CHECKPOINTED' || result.status === 'NOOP') {
      return { ...result, action: 'implement_slice', operation: 'checkpoint', next_action: result.next_action ?? { kind: 'verify_slice', target: preview.slice_id } }
    }
    return result
  } catch (error) {
    if (error.message.includes('STALE') || error.message.includes('MISMATCH') || error.message === 'EXPECTED_HEAD_MISMATCH') return stale(error.message)
    if (error.message.includes('RECOVERY')) return blocked(error.message)
    if (error.message === 'MIXED_CONTROL_FLAG:approval' || error.message.startsWith('MIXED_CONTROL_FLAG:')) return invalid(error.message)
    return errorResult(error)
  }
}

export function checkpointImplementation(root, request = {}) {
  request = withLfPlanTemplate(request)
  const fence = fenceAdmission(path.resolve(root), request, 'checkpoint')
  if (fence) return fence
  observeActionStarted(path.resolve(root), request, 'checkpoint')
  let result
  try { result = checkpointImplementationCore(root, request) }
  catch (error) { result = errorResult(error) }
  observeActionFinished(path.resolve(root), request, 'checkpoint', result)
  return result
}

// The kernel that is running: its own git root (the canonical checkout, or the chain worktree), never the Story worktree.
const EXECUTOR_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const EXECUTOR_PATHS = ['.agents/scripts', '.agents/docs/v4-artifact-contract.md', '.agents/skills/v4-story-runner/references/recovery.md']

function stagedRecoveryExecutor(expectedCommit) {
  if (!SHA.test(expectedCommit ?? '') || gitOutput(EXECUTOR_ROOT, ['rev-parse', 'HEAD']) !== expectedCommit) throw new Error('STALE_MAINTENANCE_EXECUTOR')
  // Bind the actually imported runtime, not a caller-supplied directory.
  if (gitOutput(EXECUTOR_ROOT, ['status', '--porcelain=v1', '--', ...EXECUTOR_PATHS])) throw new Error('MAINTENANCE_EXECUTOR_NOT_CLEAN')
  const paths = gitOutput(EXECUTOR_ROOT, ['ls-files', '-z', '--', ...EXECUTOR_PATHS]).split('\0').filter(Boolean)
  if (!paths.includes('.agents/scripts/v4-action-kernel.mjs') || !paths.includes('.agents/scripts/v4-slice-transaction.mjs') ||
      !paths.includes('.agents/scripts/v4-story-runner.mjs')) throw new Error('MAINTENANCE_EXECUTOR_NOT_TRACKED')
  return { root: EXECUTOR_ROOT, commit: expectedCommit, sources: digestFiles(EXECUTOR_ROOT, paths) }
}

function stagedRecoveryKernelDescriptor(root, request, operation) {
  assertRequestShape(request, operation)
  if (request.maintenance_authorization !== 'V4_LITE_STAGED_RECOVERY') throw new Error('STAGED_RECOVERY_AUTHORIZATION_REQUIRED')
  if (request.recovery_authorized || request.recovery || request.recovery_checkpoint) throw new Error('MIXED_RECOVERY_OPERATION')
  const original = request.original_preview
  if (!original) throw new Error('ORIGINAL_PREVIEW_REQUIRED')
  if (request.expected_head !== original.expected_head) throw new Error('STALE_HEAD')
  if (original.original_plan?.next_action?.kind !== 'implement_slice' || original.original_plan.next_action.target !== request.slice_id ||
      original.original_slice?.status !== 'pending') throw new Error('RECOVERY_PLAN_ACTION_MISMATCH')
  const executor = stagedRecoveryExecutor(request.executor_commit)
  const checks = commandRecords({ commands: request.fresh_checks })
  if (checks.some(check => check.exit_code !== 0)) throw new Error('FRESH_CHECKS_NOT_PASSING')
  const descriptor = descriptorFromPreview(root, buildRequestFromPreview(original, request, operation), original, true)
  const receiptDirectory = `_bmad-output/implementation-artifacts/receipts/story-${request.story_id.replace('.', '-')}`
  const receiptPaths = gitOutput(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', receiptDirectory]).split('\0')
    .filter(relative => relative && relative !== original.receipt_path)
  const authorityPaths = canonicalPaths([...original.policy.paths, ...original.recipes.paths, original.story_path, SPRINT_PATH, ...receiptPaths])
  const authority = digestFiles(root, authorityPaths)
  descriptor.authority_binding = { executor, fresh_checks: checks, authority }
  descriptor.staged_recovery_authorization = request.maintenance_authorization
  descriptor.fail_at = request.fail_at
  descriptor.validateRecoveryAuthority = freshRoot => {
    if (assertPointerIdle(freshRoot).digest !== original.pointer_digest) throw new Error('STALE_POINTER_PREVIEW')
    if (digestFiles(freshRoot, [original.story_path]).files[original.story_path] !== original.story_digest) throw new Error('STALE_STORY_PREVIEW')
    if (digestFiles(freshRoot, original.policy.paths).digest !== original.policy.digest) throw new Error('STALE_POLICY_PREVIEW')
    if (digestFiles(freshRoot, original.recipes.paths).digest !== original.recipes.digest) throw new Error('STALE_RECIPE_PREVIEW')
    if (!sameJson(stagedRecoveryExecutor(request.executor_commit), executor)) throw new Error('STALE_MAINTENANCE_EXECUTOR')
    if (!sameJson(digestFiles(freshRoot, authorityPaths), authority)) throw new Error('STALE_RECOVERY_AUTHORITY')
  }
  // Refresh command evidence in the new receipt without modifying/re-signing
  // the original implementation preview or its journal identity.
  descriptor.buildMetadata = checkpoint => buildMetadata(root, { ...original, commands: [...original.commands, ...checks] }, checkpoint)
  return descriptor
}

export function prepareStagedRecovery(root, request = {}) {
  request = withLfPlanTemplate(request)
  try {
    root = path.resolve(root)
    const descriptor = stagedRecoveryKernelDescriptor(root, request, 'prepare-staged-recovery')
    const original = request.original_preview
    if (hash(Buffer.from(readText(root, original.plan_path))) !== original.plan_digest) throw new Error('STALE_PLAN_PREVIEW')
    const checked = validateStoryPlan(root, request.story_id)
    if (checked.status !== 'READY') throw new Error('RECOVERY_PLAN_NOT_READY')
    return prepareStagedRecoveryTransaction(root, descriptor)
  } catch (error) { return error.message.includes('STALE') ? stale(error.message) : blocked(error.message) }
}

export function applyStagedRecovery(root, request = {}) {
  request = withLfPlanTemplate(request)
  try {
    root = path.resolve(root)
    const descriptor = stagedRecoveryKernelDescriptor(root, request, 'apply-staged-recovery')
    return executeStagedRecoveryTransaction(root, descriptor, request.recovery_preview)
  } catch (error) { return error.message.includes('STALE') ? stale(error.message) : blocked(error.message) }
}

export function inspectActionTransactionPublic(root, transactionId) {
  return inspectActionTransaction(path.resolve(root), transactionId)
}

export { inspectActionTransactionPublic as inspectActionTransaction }

export function actionFingerprint(value) { return digestValue(value) }

export { mandatoryJudgmentFlags, riskLevel, transactionHash, transactionIdentity, transactionPathDigest }

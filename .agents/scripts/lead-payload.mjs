import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { frontmatter } from './check-story-plan.mjs'
import { validateObligationEvidence, validateReviewPayload } from './check-artifact-contract.mjs'
import { actionFingerprint, reworkDependents } from './v4-action-kernel.mjs'
import { exitCodeForStatus, extensionInput, leadAuthority, pointerIdle, storyCheckoutState } from './v4-story-runner.mjs'
import { decideReviewOutcome } from './v4-review-policy.mjs'
import { CHECK_CLASSIFICATIONS } from './v4-check-executor.mjs'
import { isWorkerExecutor, workerDisplayName } from './v4-worker-executors.mjs'
import { Refusal, assertIndependentFindings, buildReworkRequest, changeEvidence, checkpointPlanTemplate, handoffPaths, isObject, kernelPath, planRelative, refuse, reviewPlanTemplate, same }
  from './v4-plan-template.mjs'

// Builds the Lead's own Runner payload files (implement_slice, verify_slice, record-review, and under an authorization rework and extend) from
// the Story checkout and a small Lead evidence file, so a session no longer copies a per-Story
// builder from an earlier scratchpad. It writes only the payload file, never runs the Runner and
// never builds an owner operation (that is owner-payload.mjs, which a Lead never runs). Every
// refusal is early feedback; the Story's own kernel decides. Recipes: runner-payloads.md.

const STORY_ID = /^\d+\.\d+$/
const OPERATIONS = ['implement', 'verify', 'review', 'rework', 'extend']
const HUMAN = Object.freeze({ type: 'human', vendor: null, independent: false })
const JUDGMENTS = ['APPROVE', 'NEED_MORE_EVIDENCE', 'CHANGES_REQUIRED']
const VENDORS = ['codex', 'claude']
const RUNNER = kernelPath('v4-story-runner.mjs')
const MAX_TIMEOUT_MS = 120000
const USAGE = 'LEAD_PAYLOAD_USAGE'

const text = value => typeof value === 'string' && value.trim().length > 0
const strings = value => Array.isArray(value) && value.length > 0 && value.every(text)

function git(root, args) {
  const result = spawnSync('git', ['-c', 'core.quotepath=false', '--no-optional-locks', ...args], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 16 * 1024 * 1024
  })
  if (result.error || result.status !== 0) throw new Error(`GIT_FAILED:${args[0]}`)
  return result.stdout
}

function readJson(file, missing, invalid) {
  if (!existsSync(file)) refuse('BLOCKED', missing, { path: file })
  let value
  try { value = JSON.parse(readFileSync(file, 'utf8')) } catch { refuse('INVALID', invalid, { path: file }) }
  return isObject(value) ? value : refuse('INVALID', invalid, { path: file })
}

function storyContext(root, storyId) {
  if (!pointerIdle(root)) refuse('BLOCKED', 'V3_POINTER_NOT_IDLE')
  const checkout = storyCheckoutState(root, storyId)
  if (checkout.status !== 'READY') refuse(checkout.status, checkout.reasons?.[0] ?? 'WRONG_CHECKOUT')
  const file = path.join(root, planRelative(storyId))
  if (!existsSync(file)) refuse('INVALID', 'PLAN_MISSING')
  const source = readFileSync(file, 'utf8')
  const plan = frontmatter(source)
  const sliceId = plan.current_slice
  const slice = plan.slices?.find(item => item.id === sliceId)
  if (!slice) refuse('BLOCKED', 'TARGET_SLICE_MISSING')
  return { root, source, plan, sliceId, slice, executor: slice.executor ?? 'lead', head: git(root, ['rev-parse', 'HEAD']).trim() }
}

function requireStep(context, kind, status) {
  const { plan, sliceId, slice } = context
  if (plan.next_action?.kind !== kind || plan.next_action?.target !== sliceId) refuse('BLOCKED', 'NEXT_ACTION_MISMATCH')
  if (slice.status !== status) refuse('BLOCKED', 'SLICE_STATUS_MISMATCH', { status: slice.status })
}

// Porcelain v1 with -z: "XY path"; a rename adds the old path as its own entry, and the
// rename itself is staged, which is refused before this.
function dirtyPaths(root) {
  return git(root, ['status', '--porcelain', '--untracked-files=all', '-z']).split('\0').filter(Boolean).map(entry => entry.slice(3)).sort()
}

function commandsOf(input, key = 'commands', { required = true } = {}) {
  const commands = input[key] ?? []
  if (!Array.isArray(commands) || (required && !commands.length)) refuse('INVALID', 'COMMANDS_INVALID')
  if (input.environment !== undefined && !text(input.environment)) refuse('INVALID', 'ENVIRONMENT_INVALID')
  return commands.map(item => {
    if (!isObject(item) || !text(item.command) || !Number.isInteger(item.exit_code) || !text(item.tool) || !text(item.environment)) {
      refuse('INVALID', 'COMMANDS_INVALID')
    }
    // A shared environment prefix keeps each command's own detail short.
    return { ...item, environment: input.environment ? `${input.environment}; ${item.environment}` : item.environment }
  })
}

function coverage(input, evidenceRefs) {
  if (!strings(input.tasks) || !strings(input.acceptanceCriteria)) refuse('INVALID', 'COVERAGE_REFS_REQUIRED')
  return {
    semantic_coverage: { decision: 'COVERED', task_refs: input.tasks, acceptance_criteria: input.acceptanceCriteria, evidence_refs: evidenceRefs },
    tasks: input.tasks, acceptanceCriteria: input.acceptanceCriteria
  }
}

const hex = value => typeof value === 'string' ? value.replace(/^sha256:/, '').toLowerCase() : value

function workerEvidence(context, worker) {
  const isWorker = isWorkerExecutor(context.executor)
  if (!isWorker) return worker === undefined ? undefined : refuse('INVALID', 'WORKER_EVIDENCE_UNEXPECTED')
  if (!isObject(worker) || !isObject(worker.orca) || !Number.isInteger(worker.attempt) || !text(worker.contract_sha256) ||
      !text(worker.worker_report_sha256) || !VENDORS.includes(worker.lead_vendor)) refuse('INVALID', 'WORKER_EVIDENCE_REQUIRED')
  return { executor: context.executor, ...worker, contract_sha256: hex(worker.contract_sha256), worker_report_sha256: hex(worker.worker_report_sha256) }
}

// A preview is bound to its payload: it is kept only when nothing else changed.
function withPreview(file, payload) {
  if (!existsSync(file)) return payload
  let existing
  try { existing = JSON.parse(readFileSync(file, 'utf8')) } catch { return payload }
  if (!isObject(existing?.preview)) return payload
  const { preview, ...body } = existing
  return same(body, payload) ? { ...payload, preview } : payload
}

const runnerCommand = (context, storyId, operation, file, generation) =>
  ['node', RUNNER, 'run', storyId, '--expected-head', context.head, '--operation', operation, '--input', file,
    ...(generation ? ['--lead-generation', String(generation)] : [])].join(' ')

function implement(context, storyId, input) {
  requireStep(context, 'implement_slice', 'pending')
  const { root, sliceId } = context
  if (git(root, ['diff', '--cached', '--name-only'])) refuse('BLOCKED', 'STAGED_CHANGES')
  const owned = dirtyPaths(root)
  if (!owned.length) refuse('BLOCKED', 'IMPLEMENTATION_SCOPE_NOT_DIRTY')
  const commands = commandsOf(input)
  const refs = coverage(input, commands.map(item => item.command))
  if (!isObject(input.redGreen)) refuse('INVALID', 'RED_GREEN_REQUIRED')
  const worker = workerEvidence(context, input.worker)
  return {
    ...(worker ? { worker } : {}),
    story_id: storyId, slice_id: sliceId, action: 'implement_slice', expected_head: context.head, owned_paths: owned, commands,
    semantic_coverage: refs.semantic_coverage, selected_tasks: refs.tasks, selected_acceptance_criteria: refs.acceptanceCriteria,
    red_green: input.redGreen, plan_template: checkpointPlanTemplate(context.source, storyId, sliceId)
  }
}

function verify(context, storyId, input) {
  requireStep(context, 'verify_slice', 'checkpointed')
  if (!isObject(input.environmentIdentity)) refuse('INVALID', 'ENVIRONMENT_IDENTITY_REQUIRED')
  if (!Array.isArray(input.checks) || !input.checks.length) refuse('INVALID', 'CHECKS_REQUIRED')
  const source = { kind: 'focused-manifest', path: planRelative(storyId) }
  const ids = new Set()
  const check_specs = input.checks.map(check => {
    if (!isObject(check) || !text(check.id) || ids.has(check.id) || !text(check.classification)) refuse('INVALID', 'CHECK_INVALID')
    // Refused here with the allowed values, not later by the executor as a bare CLASSIFICATION_INVALID (Story 5.2: "unit").
    if (!CHECK_CLASSIFICATIONS.includes(check.classification)) {
      refuse('INVALID', 'CHECK_CLASSIFICATION_INVALID', { id: check.id, classification: check.classification, allowed: [...CHECK_CLASSIFICATIONS],
        hint: 'unit, feature and e2e tests are behavioral; type-check and lint are static' })
    }
    ids.add(check.id)
    // `npm` is the shorthand for the Windows shim: cmd.exe runs npm with the given arguments.
    const argv = check.npm !== undefined ? (strings(check.npm) ? ['cmd.exe', '/d', '/s', '/c', 'npm', ...check.npm] : refuse('INVALID', 'CHECK_INVALID'))
      : (strings(check.argv) ? check.argv : refuse('INVALID', 'CHECK_INVALID'))
    const timeout = check.timeoutMs ?? MAX_TIMEOUT_MS
    if (!Number.isInteger(timeout) || timeout <= 0 || timeout > MAX_TIMEOUT_MS) refuse('INVALID', 'CHECK_TIMEOUT_INVALID', { id: check.id })
    return { id: check.id, argv, classification: check.classification, required: check.required ?? true, source, timeout_ms: timeout,
      environment_identity: input.environmentIdentity, referenced_paths: check.referencedPaths ?? [], ...(check.cwd ? { cwd: check.cwd } : {}) }
  })
  const refs = coverage(input, input.evidenceRefs ?? [...ids])
  return {
    story_id: storyId, slice_id: context.sliceId, action: 'verify_slice', expected_head: context.head,
    ...(input.canonicalSelector ? { canonical_selector: input.canonicalSelector } : {}), check_specs, semantic_coverage: refs.semantic_coverage
  }
}

function verifyHandoff(context, storyId, input) {
  const defaults = handoffPaths(storyId, context.sliceId)
  const payload = readJson(path.resolve(context.root, input.verifyPayload ?? defaults.payload), 'VERIFY_PAYLOAD_MISSING', 'VERIFY_PAYLOAD_INVALID')
  const result = readJson(path.resolve(context.root, input.verifyResult ?? defaults.result), 'VERIFY_RESULT_MISSING', 'VERIFY_RESULT_INVALID')
  if (payload.story_id !== storyId || payload.slice_id !== context.sliceId || payload.action !== 'verify_slice' || !isObject(payload.preview)) {
    refuse('INVALID', 'VERIFY_PAYLOAD_INVALID')
  }
  const { pending } = result
  if (result.status !== 'REVIEW_REQUIRED' || !isObject(pending)) refuse('BLOCKED', 'REVIEW_NOT_PENDING')
  if (payload.expected_head !== context.head || pending.expected_head !== context.head) refuse('STALE', 'VERIFY_HANDOFF_STALE')
  const { fingerprint, ...pendingBody } = pending
  if (fingerprint !== actionFingerprint(pendingBody)) refuse('INVALID', 'PENDING_EVIDENCE_INVALID')
  if (pending.preview_fingerprint !== payload.preview.fingerprint) refuse('STALE', 'PENDING_EVIDENCE_STALE')
  const request = { ...payload }
  for (const key of ['operation', 'pending', 'review', 'plan_template']) delete request[key]
  return { request, pending }
}

function review(context, storyId, input) {
  requireStep(context, 'verify_slice', 'checkpointed')
  if (dirtyPaths(context.root).length) refuse('BLOCKED', 'DIRTY_WORKTREE')
  if (!JUDGMENTS.includes(input.judgment)) refuse('INVALID', 'REVIEW_JUDGMENT_REQUIRED')
  if (!VENDORS.includes(input.vendor)) refuse('INVALID', 'REVIEW_VENDOR_REQUIRED')
  if (input.disclosure !== undefined && !text(input.disclosure)) refuse('INVALID', 'DISCLOSURE_INVALID')
  const { request, pending } = verifyHandoff(context, storyId, input)
  const { executor, sliceId, slice } = context
  // aiReviewer comes only from the driver-launched reviewer (v4-ai-reviewer.mjs); the kernel still demands a chain authorization.
  const reviewer = isObject(input.aiReviewer) ? { ...input.aiReviewer, type: 'ai_reviewer', vendor: input.vendor }
    : { type: 'lead', vendor: input.vendor, independent: isWorkerExecutor(executor) }
  const findings = input.findings ?? []
  const errors = validateReviewPayload({ judgment: input.judgment, reviewer, findings }, executor)
  if (errors.length) refuse(errors[0] === 'REVIEW_FINDINGS_OPEN' ? 'BLOCKED' : 'INVALID', errors[0])
  const answerOf = id => typeof input.answers === 'string' ? input.answers : input.answers?.[id]
  const answers = (pending.review_questions ?? []).map(item => ({ id: item.id, answer: answerOf(item.id) }))
  const unknown = isObject(input.answers) ? Object.keys(input.answers).filter(id => !answers.some(item => item.id === id)) : []
  if (unknown.length || answers.some(item => !text(item.answer))) refuse('INVALID', 'REVIEW_ANSWERS_INVALID', { unknown })
  const change = changeEvidence(context.root, pending, 'lead-payload builder')
  // The Lead's commands come first so that `{ command: <index> }` refs keep their index.
  const commands = [...commandsOf(input, 'commands', { required: false }), ...change.commands]
  const body = { judgment: input.judgment, reviewer, answers, commands, findings, scope_paths: pending.changed_paths,
    pending_fingerprint: pending.fingerprint, change_evidence: change.evidence, scope_digest: change.scopeDigest }
  const payload = { ...request, pending, review: body }
  if (input.judgment === 'APPROVE') {
    const obligations = pending.verification_obligations ?? []
    const refs = input.obligationEvidence ?? []
    if (!Array.isArray(refs) || refs.length !== obligations.length) refuse('BLOCKED', 'PLAN_OBLIGATION_UNEVIDENCED')
    const ledger = obligations.map((obligation, index) => ({ obligation, evidence: refs[index] }))
    const ledgerErrors = validateObligationEvidence(ledger, slice.verification_obligations, { checks: pending.focused_evidence ?? [], commands })
    if (ledgerErrors.length) refuse(ledgerErrors[0] === 'PLAN_OBLIGATION_EVIDENCE_INVALID' ? 'INVALID' : 'BLOCKED', ledgerErrors[0])
    if (ledger.length) body.obligation_evidence = ledger
    const author = reviewer.type === 'ai_reviewer' ? 'independent AI review of the' : isWorkerExecutor(executor) ? `independent Lead review of the ${workerDisplayName(executor)}-authored` : 'same-Lead review of the Lead-authored'
    const disclosure = input.disclosure ?? `${author} ${pending.risk} slice, ${pending.changed_paths.length} changed paths`
    // One line without template braces; the kernel refuses any token left in the Plan.
    payload.plan_template = reviewPlanTemplate(context.source, sliceId, disclosure.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim())
  }
  return payload
}

// ---------- Lead recovery actions (V4 loosening P2) ----------
// Only under a valid Plan `autopilot` authorization or a covering chain authorization, within its budgets, and each followed by a
// `record-action` command so the report lists it. The kernel and the registry remain authoritative; a refusal here is early feedback.

const REGISTRY = kernelPath('story-registry.mjs')
const recordCommand = (storyId, generation, kind, detail) =>
  ['node', REGISTRY, 'record-action', storyId, '--generation', String(generation), '--kind', kind, '--detail', `'${JSON.stringify(detail)}'`].join(' ')

function requireAuthority(context, storyId) {
  const authority = leadAuthority(context.root, storyId)
  if (authority.status !== 'READY') refuse('BLOCKED', authority.reasons[0] ?? 'NO_AUTHORIZATION')
  return authority
}

/**
 * input: { findingsBy: 'ai_reviewer' | 'human' | 'lead', findings, reviewer? } (reviewer: the AI reviewer's own object, required for
 * ai_reviewer). Refuses the Lead's own review of a Lead-authored slice (REWORK_SELF_REVIEW_FORBIDDEN) and a spent rework budget.
 */
function rework(context, storyId, input, options) {
  const authority = requireAuthority(context, storyId)
  if (!options.leadGeneration) refuse('INVALID', 'LEAD_GENERATION_REQUIRED')
  if (authority.budgets.rework.remaining <= 0) refuse('BLOCKED', 'BUDGET_REWORK', { rework: authority.budgets.rework })
  requireStep(context, 'verify_slice', 'checkpointed')
  if (dirtyPaths(context.root).length) refuse('BLOCKED', 'DIRTY_WORKTREE')
  if (!['ai_reviewer', 'human', 'lead'].includes(input.findingsBy)) refuse('INVALID', 'FINDINGS_AUTHOR_REQUIRED')
  if (!Array.isArray(input.findings) || !input.findings.length) refuse('INVALID', 'REVIEW_FINDINGS_REQUIRED')
  const { executor, sliceId, slice } = context
  const reviewer = input.findingsBy === 'human' ? { ...HUMAN }
    : input.findingsBy === 'lead' ? { type: 'lead', vendor: authority.record?.lead?.vendor ?? 'claude', independent: isWorkerExecutor(executor) }
      : isObject(input.reviewer) ? { ...input.reviewer, type: 'ai_reviewer' } : refuse('INVALID', 'REVIEWER_REQUIRED')
  assertIndependentFindings(reviewer, executor)
  // Only the owner's own rework (owner-payload.mjs) may carry an owner decision; a Lead path never claims one, whatever `findingsBy` says.
  if (input.findings.some(item => isObject(item) && Object.hasOwn(item, 'owner_decision'))) refuse('INVALID', 'OWNER_DECISION_FORBIDDEN')
  const errors = validateReviewPayload({ judgment: 'CHANGES_REQUIRED', reviewer, findings: input.findings }, executor, { chain: authority.kind === 'chain' })
  if (errors.length) refuse(errors[0] === 'REVIEW_FINDINGS_OPEN' ? 'BLOCKED' : 'INVALID', errors[0])
  if (!input.findings.some(item => item.class === 'VALID')) refuse('BLOCKED', 'REWORK_NOT_ALLOWED', { policy: 'no VALID finding' })
  const { pending } = verifyHandoff(context, storyId, {})
  if (reworkDependents(context.plan, sliceId).some(item => item.status !== 'pending')) refuse('BLOCKED', 'REWORK_SUCCESSOR_ALREADY_STARTED')
  const policy = decideReviewOutcome({ risk: { level: pending.risk, flags: pending.judgment_flags ?? [] }, executor, reviewer, findings: input.findings,
    verification: pending.verification, focusedEvidence: pending.focused_evidence ?? [], attemptId: slice.current_attempt?.attempt_id ?? 1, autopilot: true,
    // The same coverage the driver's rework runs under, so SPEC_AMBIGUITY findings with a resolution are accepted under a chain.
    chain: { covered: authority.kind === 'chain' } })
  if (policy.decision !== 'REWORK') refuse('BLOCKED', 'AUTOPILOT_POLICY_DENIED', { policy })
  // Deterministic, so a rebuilt payload keeps the preview of its prepare call (withPreview compares the bodies).
  const transactionId = `lead-rework-${actionFingerprint({ head: context.head, sliceId, findings: input.findings, reviewer }).replace(/^sha256:/, '').slice(0, 24)}`
  const request = buildReworkRequest({ storyId, sliceId, source: context.source, head: context.head, findings: input.findings, reviewer, policy, paths: pending.changed_paths, prefix: 'lead', transactionId })
  const attempt = (slice.current_attempt?.attempt_id ?? 1) + 1
  const detail = { slice: sliceId, attempt, findings: request.findings.map(item => item.id), reviewer: reviewer.type, budget: { used: attempt - 1, max: authority.budgets.rework.max } }
  return { payload: request, record: recordCommand(storyId, options.leadGeneration, 'REWORK', detail) }
}

/** input: { minutes }. A Plan-autopilot Story is extended by the owner operation `--extend-autopilot`; a chain Story by the registry. */
function extend(context, storyId, input, options) {
  const authority = requireAuthority(context, storyId)
  if (!options.leadGeneration) refuse('INVALID', 'LEAD_GENERATION_REQUIRED')
  const extension = { action: 'extend_autopilot', story_id: storyId, slice_id: context.plan.current_slice, minutes: input.minutes }
  const accepted = extensionInput(extension, storyId, { ...context.plan, autopilot: authority.authority }, { ceiling: true, record: authority.record })
  if (accepted.error) refuse('INVALID', accepted.error, { extension: authority.budgets.time.extension })
  const detail = { slice: accepted.slice_id, minutes: accepted.minutes, ceiling: authority.budgets.time.extension.ceiling, granted: authority.budgets.time.extension.granted + accepted.minutes }
  const record = recordCommand(storyId, options.leadGeneration, 'EXTEND', detail)
  const grant = authority.kind === 'autopilot'
    ? [['node', RUNNER, 'run', storyId, '--expected-head', context.head, '--extend-autopilot', `'${JSON.stringify(extension)}'`].join(' ')] : []
  return { slice: accepted.slice_id, minutes: accepted.minutes, kind: authority.kind, next: [...grant, record] }
}

const BUILDERS = { implement, verify, review, rework }
const defaultOut = (operation, storyId, sliceId) => {
  const paths = handoffPaths(storyId, sliceId)
  return operation === 'verify' ? paths.payload : paths.payload.replace(/-verify\.json$/, `-${operation}.json`)
}

/** Builds and writes one Lead payload file; returns the summary and the next Runner steps. */
export function buildLeadPayload(root, operation, storyId, input = {}, options = {}) {
  try {
    if (!OPERATIONS.includes(operation)) refuse('INVALID', 'OPERATION_UNKNOWN')
    if (!STORY_ID.test(storyId ?? '')) refuse('INVALID', 'INVALID_STORY_ID')
    if (!isObject(input)) refuse('INVALID', 'INPUT_INVALID')
    if (options.leadGeneration !== undefined && !(Number.isSafeInteger(options.leadGeneration) && options.leadGeneration > 0)) refuse('INVALID', 'LEAD_GENERATION_INVALID')
    const context = storyContext(path.resolve(root), storyId)
    if (operation === 'extend') {
      const built = extend(context, storyId, input, options)
      return { status: 'READY', reasons: [], operation, storyId, sliceId: built.slice, head: context.head, minutes: built.minutes, authority: built.kind, next: built.next }
    }
    const out = path.resolve(context.root, options.out ?? defaultOut(operation, storyId, context.sliceId))
    const built = BUILDERS[operation](context, storyId, input, options)
    const payload = withPreview(out, operation === 'rework' ? built.payload : built)
    mkdirSync(path.dirname(out), { recursive: true })
    writeFileSync(out, JSON.stringify(payload, null, 2) + '\n')
    const command = (op) => runnerCommand(context, storyId, op, out, options.leadGeneration)
    const next = operation === 'review' ? [command('record-review')]
      : operation === 'rework' ? [...(payload.preview ? [] : [command('prepare-rework'), `add the returned preview to ${out} (rerun this builder with --preview-from)`]), command('apply-rework'), built.record]
        : payload.preview ? [command(operation === 'implement' ? 'checkpoint' : 'verify')]
          : [command('prepare'), `add the returned preview to ${out} (rerun this builder), then ${operation === 'implement' ? 'checkpoint' : 'verify'}`]
    return { status: 'READY', reasons: [], operation, storyId, sliceId: context.sliceId, head: context.head, out,
      preview: Boolean(payload.preview), ...(operation === 'implement' ? { ownedPaths: payload.owned_paths.length } : {}),
      ...(operation === 'verify' ? { resultFile: path.resolve(context.root, handoffPaths(storyId, context.sliceId).result) } : {}), next }
  } catch (error) {
    return { status: error instanceof Refusal ? error.status : 'ERROR', reasons: [error.message], operation: operation ?? null,
      storyId: storyId ?? null, ...(error instanceof Refusal ? error.extra : {}) }
  }
}

/** Adds a Runner `prepare` result's preview to the payload file it was made from. */
export function attachPreview(file, prepareResult) {
  if (prepareResult?.status !== 'READY' || !isObject(prepareResult.preview)) return { status: 'BLOCKED', reasons: ['PREPARE_NOT_READY'] }
  const payload = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...payload, preview: prepareResult.preview }, null, 2) + '\n')
  return { status: 'READY', reasons: [], out: path.resolve(file) }
}

function main(argv) {
  const [operation, storyId, ...tail] = argv
  const options = {}
  let inputFile, prepareFile, minutes
  for (let index = 0; index < tail.length; index++) {
    const flag = tail[index], value = tail[index + 1]
    if (flag === '--input' && value && !inputFile) inputFile = tail[++index]
    else if (flag === '--out' && value && !options.out) options.out = tail[++index]
    else if (flag === '--lead-generation' && /^[1-9]\d*$/.test(value ?? '') && options.leadGeneration === undefined) options.leadGeneration = Number(tail[++index])
    else if (flag === '--preview-from' && value && !prepareFile) prepareFile = tail[++index]
    else if (flag === '--minutes' && /^[1-9]\d*$/.test(value ?? '') && minutes === undefined) minutes = Number(tail[++index])
    else return { status: 'INVALID', reasons: [USAGE] }
  }
  if (!operation || !storyId) return { status: 'INVALID', reasons: [USAGE] }
  let input = {}
  if (inputFile) {
    try { input = JSON.parse(readFileSync(path.resolve(inputFile), 'utf8')) } catch { return { status: 'INVALID', reasons: ['INPUT_INVALID'] } }
  }
  if (minutes !== undefined) input = { ...input, minutes }
  const root = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim()
  if (prepareFile) {
    // Attaches the preview first, so one call finishes the two-step operation's payload.
    const built = buildLeadPayload(root, operation, storyId, input, options)
    if (built.status !== 'READY') return built
    let prepared
    try { prepared = JSON.parse(readFileSync(path.resolve(prepareFile), 'utf8')) } catch { return { status: 'INVALID', reasons: ['PREPARE_RESULT_INVALID'] } }
    const attached = attachPreview(built.out, prepared)
    if (attached.status !== 'READY') return attached
    return buildLeadPayload(root, operation, storyId, input, options)
  }
  return buildLeadPayload(root, operation, storyId, input, options)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let result
  try { result = main(process.argv.slice(2)) } catch (error) { result = { status: 'ERROR', reasons: [error.message] } }
  process.stdout.write(JSON.stringify(result) + '\n')
  process.exitCode = exitCodeForStatus(result.status)
}

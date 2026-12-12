import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { frontmatter, validate as validateStoryPlan } from './check-story-plan.mjs'
import { validateObligationEvidence, validateReviewPayload } from './check-artifact-contract.mjs'
import { actionFingerprint, expectedReworkAttempt, inspectChangeEvidence, reworkAttemptSnapshot, reworkDependents } from './v4-action-kernel.mjs'
import { autopilotInput, exitCodeForStatus, extensionInput, pointerIdle, storyCheckoutState } from './v4-story-runner.mjs'
import { decideReviewOutcome } from './v4-review-policy.mjs'
import { isWorkerExecutor, workerDisplayName } from './v4-worker-executors.mjs'
import { branchKind, loadBranching } from './branching.mjs'
import { readRegistryRecord, registryPaths } from './story-registry.mjs'

// Builds the exact payload and command of an owner operation from the owner's structured
// choice (Story Canvas SC-8, .agents/docs/v4-story-canvas-design.md §6). It runs from the
// canonical checkout, never performs the operation and never writes evidence: the caller
// shows the summary to the owner and runs the returned steps only on the owner's decision.
// Every refusal here is early feedback; the kernel of the Story's own checkout decides.

const STORY_ID = /^\d+\.\d+$/
const SHA = /^[0-9a-f]{40,64}$/
const VENDORS = ['codex', 'claude']
const JUDGMENTS = ['APPROVE', 'NEED_MORE_EVIDENCE', 'CHANGES_REQUIRED']
const RUNNER = '.agents/scripts/v4-story-runner.mjs'
const REGISTRY = '.agents/scripts/story-registry.mjs'
// Only code that an owner operation executes is pinned. Feature maps and verification
// recipes are Story-owned data that the diff review and the kernel already cover.
const PINNED_PATHS = ['.agents/scripts', '.agents/config']
export const PAYLOAD_FILE = '{{PAYLOAD_FILE}}'
// The budgets the owner granted Stories 2.5, 2.6 and 3.1 (SC-5). The kernel default allows no
// rework, and an authorization cannot be raised afterwards.
export const DEFAULT_BUDGETS = Object.freeze({ max_rework_per_slice: 3, max_minutes_per_slice: 120 })
const MAX_SET_PATHS = 16
const MAX_SETS = 8

class Refusal extends Error {
  constructor(status, reason, extra = {}) {
    super(reason)
    this.status = status
    this.extra = extra
  }
}
const refuse = (status, reason, extra) => { throw new Refusal(status, reason, extra) }
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = value => typeof value === 'string' && value.trim().length > 0
const same = (left, right) => actionFingerprint(left ?? null) === actionFingerprint(right ?? null)
const planRelative = storyId => `_bmad-output/implementation-artifacts/story-${storyId.replace('.', '-')}-plan.md`

function git(root, args) {
  const result = spawnSync('git', ['-c', 'core.quotepath=false', '--no-optional-locks', ...args], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 16 * 1024 * 1024
  })
  if (result.error || result.status === null) throw new Error('GIT_UNAVAILABLE')
  return result
}

function gitOutput(root, args, failure) {
  const result = git(root, args)
  if (result.status !== 0) throw new Error(failure ?? `GIT_FAILED:${args[0]}`)
  return result.stdout.trim()
}

// Runs a read-only script of the Story's own pinned checkout.
function pinned(worktree, script, args) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: worktree, encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 64 * 1024 * 1024
  })
  if (result.error || result.status === null) throw new Error('PINNED_SCRIPT_UNAVAILABLE')
  try { return JSON.parse(result.stdout.trim()) } catch { throw new Error('PINNED_SCRIPT_OUTPUT_INVALID') }
}

/**
 * The executed control-plane code of a Story checkout must be code the owner already
 * accepted: the commit pinned at claim, or the integration-branch commit the Story last
 * merged (a detour PR changes it mid-Story).
 */
export function pinStatus(worktree, controlPlaneCommit = null) {
  const untracked = gitOutput(worktree, ['ls-files', '--others', '--exclude-standard', '--', ...PINNED_PATHS])
  if (untracked) return { status: 'DRIFT', basis: null, paths: untracked.split(/\r?\n/) }
  const { integrationBranch } = loadBranching()
  const candidates = controlPlaneCommit ? [['controlPlaneCommit', controlPlaneCommit]] : []
  for (const ref of [`refs/heads/${integrationBranch}`, `refs/remotes/origin/${integrationBranch}`]) {
    if (git(worktree, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).status !== 0) continue
    const base = git(worktree, ['merge-base', 'HEAD', ref])
    if (base.status === 0) candidates.push([ref, base.stdout.trim()])
  }
  let paths = []
  for (const [basis, commit] of candidates) {
    const diff = git(worktree, ['diff', '--no-ext-diff', '--name-only', commit, '--', ...PINNED_PATHS])
    if (diff.status !== 0) continue
    paths = diff.stdout.split(/\r?\n/).filter(Boolean)
    if (!paths.length) return { status: 'PINNED', basis, commit, paths: [] }
  }
  return { status: 'DRIFT', basis: null, paths }
}

// ---------- Story context ----------

function readPlan(worktree, storyId) {
  const file = path.join(worktree, planRelative(storyId))
  if (!existsSync(file)) refuse('INVALID', 'PLAN_MISSING')
  const source = readFileSync(file, 'utf8')
  return { source, plan: frontmatter(source) }
}

function worktreeContext(worktree, storyId, choice, controlPlaneCommit = null) {
  if (!pointerIdle(worktree)) refuse('BLOCKED', 'V3_POINTER_NOT_IDLE')
  const checkout = storyCheckoutState(worktree, storyId)
  if (checkout.status !== 'READY') refuse(checkout.status, checkout.reasons?.[0] ?? 'WRONG_CHECKOUT')
  const pin = pinStatus(worktree, controlPlaneCommit)
  if (pin.status !== 'PINNED') refuse('BLOCKED', 'CONTROL_PLANE_DRIFT', { paths: pin.paths })
  const head = gitOutput(worktree, ['rev-parse', 'HEAD'])
  if (choice.expectedHead !== undefined && choice.expectedHead !== head) refuse('STALE', 'EXPECTED_HEAD_MISMATCH', { head })
  return { worktree: path.resolve(worktree), head, pin, ...readPlan(worktree, storyId) }
}

function claimedContext(root, storyId, choice) {
  const loaded = readRegistryRecord(root, storyId)
  if (loaded.status !== 'READY') refuse(loaded.status, loaded.reasons[0])
  const { record } = loaded
  if (!existsSync(record.worktree)) refuse('BLOCKED', 'WORKTREE_ORPHANED')
  return { record, ...worktreeContext(record.worktree, storyId, choice, record.controlPlaneCommit) }
}

function requireClean(context) {
  if (gitOutput(context.worktree, ['status', '--porcelain', '--untracked-files=all'])) refuse('BLOCKED', 'DIRTY_WORKTREE')
}

// Disclosures are acknowledged by the approval itself, so only that reason may be open then.
function requireReadyPlan(context, storyId, { approval = false } = {}) {
  const checked = validateStoryPlan(context.worktree, storyId)
  const open = approval && checked.reasons.length > 0 && checked.reasons.every(reason => reason === 'DISCLOSURES_NOT_ACKNOWLEDGED')
  if (checked.status === 'READY' || open) return
  refuse(checked.valid ? 'BLOCKED' : checked.status, checked.reasons[0] ?? 'PLAN_NOT_READY', { planReasons: checked.reasons })
}

const runner = (context, storyId, ...args) =>
  ({ cwd: context.worktree, script: RUNNER, args: ['run', storyId, '--expected-head', context.head, ...args] })
const ready = (operation, storyId, context, summary, steps, extra = {}) => ({
  status: 'READY', reasons: [], operation, storyId, worktree: context.worktree, head: context.head,
  ...(context.record ? { generation: context.record.generation } : {}), pin: context.pin, summary, steps, ...extra
})

// ---------- Plan text ----------

const indentOf = line => /^ */.exec(line)[0].length

function blockEnd(lines, start, indent, end) {
  let cursor = start + 1
  while (cursor < end && (!lines[cursor].trim() || indentOf(lines[cursor]) > indent)) cursor++
  return cursor
}

/** Line editor over the Plan frontmatter. Its result is always re-parsed and compared. */
function planEditor(source, sliceId) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const lines = source.split(/\r?\n/)
  const unsupported = () => refuse('BLOCKED', 'PLAN_TEMPLATE_UNSUPPORTED')
  const fence = () => lines.findIndex((line, index) => index > 0 && line === '---')
  const top = key => {
    const found = lines.findIndex((line, index) => index < fence() && (line === `${key}:` || line.startsWith(`${key}: `)))
    return found < 0 ? unsupported() : found
  }
  const slice = () => {
    const start = lines.findIndex((line, index) => index < fence() && /^  - id: /.test(line) &&
      line.slice(8).trim().replace(/^(["'])(.*)\1$/, '$2') === sliceId)
    if (start < 0) unsupported()
    let end = blockEnd(lines, start, 2, fence())
    while (!lines[end - 1].trim()) end--
    return { start, end }
  }
  const field = (key, { start, end }) => {
    for (let index = start; index < end; index++) {
      if (lines[index] === `    ${key}:` || lines[index].startsWith(`    ${key}: `)) return index
    }
    return -1
  }
  const required = key => {
    const range = slice(), index = field(key, range)
    return index < 0 ? unsupported() : { index, end: range.end }
  }
  return {
    top(key, value) { lines[top(key)] = `${key}: ${value}` },
    nextAction(kind, target) {
      const start = top('next_action'), end = blockEnd(lines, start, 0, fence())
      lines.splice(start, end - start, 'next_action:', `  kind: ${kind}`, `  target: ${target}`)
    },
    set(key, value) { lines[required(key).index] = `    ${key}: ${value}` },
    remove(key) {
      const range = slice(), index = field(key, range)
      if (index >= 0) lines.splice(index, blockEnd(lines, index, 4, range.end) - index)
    },
    appendInside(key, added) {
      const { index, end } = required(key)
      lines.splice(blockEnd(lines, index, 4, end), 0, ...added)
    },
    append(added) { lines.splice(slice().end, 0, ...added) },
    text: () => lines.join(eol)
  }
}

function yamlScalar(value) {
  if (value === null || typeof value === 'boolean' || Number.isSafeInteger(value)) return String(value)
  if (typeof value !== 'string') return refuse('BLOCKED', 'PLAN_TEMPLATE_UNSUPPORTED')
  return /^[A-Za-z_./][\w./-]*$|^sha256:[0-9a-f]{64}$|^[0-9a-f]{40,64}$/.test(value) && !['null', 'true', 'false'].includes(value)
    ? value : JSON.stringify(value)
}

function yamlMap(value, indent) {
  return Object.entries(value).flatMap(([key, item]) => {
    const head = `${' '.repeat(indent)}${key}:`
    if (Array.isArray(item)) return item.length ? [head, ...yamlList(item, indent + 2)] : [`${head} []`]
    if (isObject(item)) return [head, ...yamlMap(item, indent + 2)]
    return [`${head} ${yamlScalar(item)}`]
  })
}

function yamlList(values, indent) {
  return values.flatMap(item => {
    if (!isObject(item)) return [`${' '.repeat(indent)}- ${typeof item === 'string' ? JSON.stringify(item) : yamlScalar(item)}`]
    const [first, ...rest] = yamlMap(item, indent + 2)
    return [`${' '.repeat(indent)}- ${first.trimStart()}`, ...rest]
  })
}

function assertTemplate(rendered, expected) {
  let parsed
  try { parsed = frontmatter(rendered) } catch { refuse('BLOCKED', 'PLAN_TEMPLATE_UNSUPPORTED') }
  if (!same(parsed, expected)) refuse('BLOCKED', 'PLAN_TEMPLATE_UNSUPPORTED')
}

const SAMPLE = {
  CURRENT_SLICE: 'sample-slice', TARGET_STATUS: 'reviewed', VERIFICATION_RECEIPT_PATH: 'sample/verification.json',
  VERIFICATION_RECEIPT_DIGEST: `sha256:${'1'.repeat(64)}`, REVIEW_RECEIPT_PATH: 'sample/review.json',
  REVIEW_RECEIPT_DIGEST: `sha256:${'2'.repeat(64)}`, VERIFICATION_STATUS: 'PASS', CANONICAL_STATUS: 'PASS',
  ESCALATION_DECISION: 'REVIEW_REQUIRED', PROGRESSION_ELIGIBLE: 'true', REVIEW_JUDGMENT: 'APPROVE',
  REVIEWED_COMMIT: `a${'3'.repeat(39)}`, RISK_CONTEXT_DIGEST: `sha256:${'4'.repeat(64)}`, REVIEWER: 'sample-reviewer',
  NEXT_ACTION_KIND: 'implement_slice', NEXT_ACTION_TARGET: 'sample-slice'
}

/** The current Plan with the kernel's review tokens; dry-rendered and compared before use. */
export function reviewPlanTemplate(source, sliceId, disclosure) {
  const edit = planEditor(source, sliceId)
  edit.top('current_slice', '{{CURRENT_SLICE}}')
  edit.set('status', '{{TARGET_STATUS}}')
  edit.appendInside('receipt_refs', [
    '      verification:', '        path: {{VERIFICATION_RECEIPT_PATH}}', '        digest: {{VERIFICATION_RECEIPT_DIGEST}}',
    '      review:', '        path: {{REVIEW_RECEIPT_PATH}}', '        digest: {{REVIEW_RECEIPT_DIGEST}}'])
  edit.append([
    '    verification:', '      status: {{VERIFICATION_STATUS}}', '      canonical:', '        status: {{CANONICAL_STATUS}}',
    '      escalation:', '        decision: {{ESCALATION_DECISION}}', '      progression_eligible: {{PROGRESSION_ELIGIBLE}}',
    `      review_disclosure: ${JSON.stringify(disclosure)}`,
    '    review:', '      freshness: FRESH_CANDIDATE', '      judgment: {{REVIEW_JUDGMENT}}', '      reviewed_commit: {{REVIEWED_COMMIT}}',
    '      risk_context_digest: {{RISK_CONTEXT_DIGEST}}', '      reviewer: {{REVIEWER}}'])
  edit.nextAction('{{NEXT_ACTION_KIND}}', '{{NEXT_ACTION_TARGET}}')
  const template = edit.text()
  const expected = structuredClone(frontmatter(source))
  expected.current_slice = SAMPLE.CURRENT_SLICE
  expected.next_action = { kind: SAMPLE.NEXT_ACTION_KIND, target: SAMPLE.NEXT_ACTION_TARGET }
  const slice = expected.slices.find(item => item.id === sliceId)
  slice.status = SAMPLE.TARGET_STATUS
  slice.receipt_refs = { ...slice.receipt_refs,
    verification: { path: SAMPLE.VERIFICATION_RECEIPT_PATH, digest: SAMPLE.VERIFICATION_RECEIPT_DIGEST },
    review: { path: SAMPLE.REVIEW_RECEIPT_PATH, digest: SAMPLE.REVIEW_RECEIPT_DIGEST } }
  slice.verification = { status: SAMPLE.VERIFICATION_STATUS, canonical: { status: SAMPLE.CANONICAL_STATUS },
    escalation: { decision: SAMPLE.ESCALATION_DECISION }, progression_eligible: true, review_disclosure: disclosure }
  slice.review = { freshness: 'FRESH_CANDIDATE', judgment: SAMPLE.REVIEW_JUDGMENT, reviewed_commit: SAMPLE.REVIEWED_COMMIT,
    risk_context_digest: SAMPLE.RISK_CONTEXT_DIGEST, reviewer: SAMPLE.REVIEWER }
  assertTemplate(template.replace(/\{\{([A-Z_]+)\}\}/g, (token, name) => SAMPLE[name] ?? token), expected)
  return template
}

const REWORK_CLEARED = ['baseline_commit', 'checkpoint_commit', 'subject_digest', 'changed_paths_sha256', 'receipt_refs',
  'verification', 'review', 'attempt_history', 'current_attempt']

/** The same slice as a pending new attempt, with the old attempt appended to its history. */
export function reworkPlanTemplate(source, storyId, sliceId) {
  const plan = frontmatter(source)
  const slice = plan.slices.find(item => item.id === sliceId)
  const snapshot = reworkAttemptSnapshot(slice)
  const attempt = expectedReworkAttempt(storyId, sliceId, snapshot.attempt_id + 1)
  const history = [...(slice.attempt_history ?? []), snapshot]
  const edit = planEditor(source, sliceId)
  edit.set('status', 'pending')
  for (const key of REWORK_CLEARED) edit.remove(key)
  edit.append([...yamlMap({ attempt_history: history }, 4), ...yamlMap({ current_attempt: attempt }, 4)])
  edit.nextAction('implement_slice', yamlScalar(sliceId))
  const template = edit.text()
  const expected = structuredClone(plan)
  const next = expected.slices.find(item => item.id === sliceId)
  for (const key of REWORK_CLEARED) delete next[key]
  Object.assign(next, { status: 'pending', attempt_history: history, current_attempt: attempt })
  expected.next_action = { kind: 'implement_slice', target: sliceId }
  assertTemplate(template, expected)
  return template
}

// ---------- Verification handoff and change evidence ----------

export function handoffPaths(storyId, sliceId) {
  const stem = `.agent-state/v4-scratch/${storyId.replace('.', '-')}-${sliceId}`
  return { payload: `${stem}-verify.json`, result: `${stem}-verify-result.json` }
}

function readJson(file, missing, invalid) {
  if (!existsSync(file)) refuse('BLOCKED', missing, { path: file })
  let value
  try { value = JSON.parse(readFileSync(file, 'utf8')) } catch { refuse('INVALID', invalid, { path: file }) }
  return isObject(value) ? value : refuse('INVALID', invalid, { path: file })
}

function runPrepare(context, storyId, request) {
  const directory = mkdtempSync(path.join(tmpdir(), 'owner-payload-'))
  try {
    const file = path.join(directory, 'prepare.json')
    writeFileSync(file, JSON.stringify(request))
    return pinned(context.worktree, RUNNER, ['run', storyId, '--expected-head', context.head, '--operation', 'prepare', '--input', file])
  } finally { rmSync(directory, { recursive: true, force: true }) }
}

/**
 * `verify` returns its pending evidence only to its caller, so the Lead leaves the verify
 * payload and the returned result for the owner. The preview is rebuilt with the Story's own
 * Runner; the recorded check results inside `pending` stay the Lead's statement, as they are
 * for every `record-review` call.
 */
function verifyHandoff(context, storyId, choice) {
  const { plan, worktree, head } = context
  const sliceId = plan.current_slice
  if (plan.next_action?.kind !== 'verify_slice' || plan.next_action?.target !== sliceId) refuse('BLOCKED', 'NEXT_ACTION_MISMATCH')
  const slice = plan.slices?.find(item => item.id === sliceId)
  if (slice?.status !== 'checkpointed') refuse('BLOCKED', 'SLICE_NOT_CHECKPOINTED')
  const defaults = handoffPaths(storyId, sliceId)
  const payload = readJson(path.resolve(worktree, choice.verifyPayload ?? defaults.payload), 'VERIFY_PAYLOAD_MISSING', 'VERIFY_PAYLOAD_INVALID')
  const result = readJson(path.resolve(worktree, choice.verifyResult ?? defaults.result), 'VERIFY_RESULT_MISSING', 'VERIFY_RESULT_INVALID')
  if (payload.story_id !== storyId || payload.slice_id !== sliceId || payload.action !== 'verify_slice' || !isObject(payload.preview)) {
    refuse('INVALID', 'VERIFY_PAYLOAD_INVALID')
  }
  const { pending } = result
  if (result.status !== 'REVIEW_REQUIRED' || !isObject(pending)) refuse('BLOCKED', 'REVIEW_NOT_PENDING')
  if (payload.expected_head !== head || pending.expected_head !== head) refuse('STALE', 'VERIFY_HANDOFF_STALE')
  const { fingerprint, ...pendingBody } = pending
  if (fingerprint !== actionFingerprint(pendingBody)) refuse('INVALID', 'PENDING_EVIDENCE_INVALID')
  if (pending.preview_fingerprint !== payload.preview.fingerprint || pending.story_id !== storyId || pending.slice_id !== sliceId) {
    refuse('STALE', 'PENDING_EVIDENCE_STALE')
  }
  const request = { ...payload }
  for (const key of ['preview', 'operation', 'pending', 'review']) delete request[key]
  const { preview } = payload
  const rebuilt = runPrepare(context, storyId, { ...request, transaction_id: preview.transaction_id })
  if (rebuilt.status !== 'READY') refuse(rebuilt.status, rebuilt.reasons?.[0] ?? 'VERIFY_PREVIEW_MISMATCH')
  if (!same(rebuilt.preview, preview)) refuse('STALE', 'VERIFY_PREVIEW_MISMATCH')
  if (!same(pending.changed_paths, preview.changed_paths) || pending.checkpoint_commit !== preview.checkpoint_commit ||
      pending.baseline_commit !== preview.baseline_commit || pending.risk !== preview.risk ||
      !same(pending.verification_obligations, slice.verification_obligations ?? [])) refuse('STALE', 'PENDING_EVIDENCE_STALE')
  // The Runner derives the review transaction from the preview's own id.
  delete request.transaction_id
  return { sliceId, slice, request: { ...request, preview }, pending }
}

/** Consecutive chunks of at most 16 paths; every chunk of a split keeps more than 4 (the set form). */
export function evidenceChunks(paths) {
  const count = Math.ceil(paths.length / MAX_SET_PATHS)
  if (count > MAX_SETS) refuse('BLOCKED', 'CHANGE_EVIDENCE_SPLIT_LIMIT')
  const size = Math.floor(paths.length / count), extra = paths.length % count
  const chunks = []
  for (let index = 0, start = 0; index < count; index++) {
    const end = start + size + (index < extra ? 1 : 0)
    chunks.push(paths.slice(start, end))
    start = end
  }
  return chunks
}

function changeEvidence(context, pending) {
  const commands = [], outputs = []
  for (const chunk of evidenceChunks(pending.changed_paths)) {
    const args = ['--comparison', 'explicit-pair', '--base', pending.baseline_commit, '--head', pending.checkpoint_commit,
      ...chunk.flatMap(relative => ['--path', relative])]
    const produced = pinned(context.worktree, '.agents/scripts/prepare-change-evidence.mjs', args)
    if (produced.status !== 'OK') refuse('BLOCKED', `CHANGE_EVIDENCE_${produced.status}`, { detail: produced.reason ?? null })
    outputs.push(produced.changeEvidence)
    commands.push({ command: `node .agents/scripts/prepare-change-evidence.mjs ${args.join(' ')}`, exit_code: 0, tool: 'prepare-change-evidence',
      environment: `owner-payload builder in ${path.basename(context.worktree)}, ${process.platform}, Node ${process.version}` })
  }
  const evidence = outputs.length === 1 ? outputs[0] : { evidenceSets: outputs.map(item => item.evidenceSet) }
  const inspected = inspectChangeEvidence(evidence, pending.changed_paths)
  if (!inspected.valid) refuse('BLOCKED', inspected.reasons[0])
  const requested = pending.requested_evidence?.scope_digest
  if (requested != null && requested !== inspected.scope_digest) refuse('STALE', 'REVIEW_EVIDENCE_SCOPE_DIGEST_MISMATCH')
  return { evidence, scopeDigest: inspected.scope_digest, commands }
}

// ---------- Review inputs ----------

const HUMAN = Object.freeze({ type: 'human', vendor: null, independent: false })
const autopilotActive = plan => plan.autopilot?.revoked === false

function reviewPolicy(handoff, plan, findings, reviewer) {
  const { pending, slice } = handoff
  return decideReviewOutcome({
    risk: { level: pending.risk, flags: pending.judgment_flags ?? [] }, executor: slice.executor ?? 'lead', reviewer, findings,
    verification: pending.verification, focusedEvidence: pending.focused_evidence ?? [],
    attemptId: slice.current_attempt?.attempt_id ?? 1, autopilot: autopilotActive(plan)
  })
}

function reviewSummary(handoff, policy) {
  const { pending, slice } = handoff
  return { slice: handoff.sliceId, executor: slice.executor ?? 'lead', risk: pending.risk, attempt: slice.current_attempt?.attempt_id ?? 1,
    baseline: pending.baseline_commit, checkpoint: pending.checkpoint_commit, changedPaths: pending.changed_paths,
    verificationStatus: pending.verification_status, policy }
}

function reviewFindings(choice, judgment, executor, reviewer = HUMAN) {
  const findings = choice.findings ?? []
  const errors = validateReviewPayload({ judgment, reviewer, findings }, executor)
  if (errors.length) refuse(errors[0] === 'REVIEW_FINDINGS_OPEN' ? 'BLOCKED' : 'INVALID', errors[0])
  return findings
}

function obligationLedger(choice, handoff, commands) {
  const { pending, slice } = handoff
  const refs = choice.obligationEvidence ?? []
  if (!Array.isArray(refs)) refuse('INVALID', 'PLAN_OBLIGATION_EVIDENCE_INVALID')
  if (refs.length !== pending.verification_obligations.length) refuse('BLOCKED', 'PLAN_OBLIGATION_UNEVIDENCED')
  const ledger = pending.verification_obligations.map((obligation, index) => ({ obligation, evidence: refs[index] }))
  const errors = validateObligationEvidence(ledger, slice.verification_obligations, { checks: pending.focused_evidence ?? [], commands })
  if (errors.length) refuse(errors[0] === 'PLAN_OBLIGATION_EVIDENCE_INVALID' ? 'INVALID' : 'BLOCKED', errors[0])
  return ledger
}

// ---------- Operations ----------

function pin(root, storyId, choice) {
  return ready('pin', storyId, claimedContext(root, storyId, choice), {}, [])
}

function claim(root, storyId, choice) {
  const vendor = choice.leadVendor ?? 'claude'
  if (!text(choice.worktree) || !path.isAbsolute(choice.worktree) || !existsSync(choice.worktree)) refuse('INVALID', 'WORKTREE_REQUIRED')
  if (!text(choice.session) || !VENDORS.includes(vendor)) refuse('INVALID', 'CLAIM_INPUT_INVALID')
  if (registryPaths(choice.worktree, storyId).common !== registryPaths(root, storyId).common) refuse('BLOCKED', 'WRONG_REPOSITORY')
  const branch = branchKind(loadBranching(), gitOutput(choice.worktree, ['branch', '--show-current']))
  if (branch.kind !== 'story' || branch.storyId !== storyId) refuse('BLOCKED', 'WRONG_CHECKOUT')
  const existing = readRegistryRecord(root, storyId)
  if (existing.status === 'READY') refuse('CONFLICT', 'STORY_ALREADY_CLAIMED', { holder: existing.record.lead })
  if (existing.reasons[0] !== 'REGISTRY_CLAIM_REQUIRED') refuse(existing.status, existing.reasons[0])
  const context = worktreeContext(choice.worktree, storyId, choice)
  requireReadyPlan(context, storyId)
  const optional = [['--orca-run', choice.orcaRun], ['--lead-terminal', choice.leadTerminal]].flatMap(([flag, value]) => text(value) ? [flag, value] : [])
  return ready('claim', storyId, context, { leadVendor: vendor, session: choice.session }, [{ id: 'claim', cwd: context.worktree, script: REGISTRY,
    args: ['claim', storyId, '--worktree', context.worktree, '--lead-vendor', vendor, '--session', choice.session, ...optional] }])
}

function start(root, storyId, choice) {
  const context = claimedContext(root, storyId, choice)
  if (context.plan.next_action?.kind !== 'start_story') refuse('BLOCKED', 'NEXT_ACTION_MISMATCH')
  const checked = pinned(context.worktree, '.agents/scripts/start-story.mjs', ['check', storyId, '--expected-head', context.head])
  if (checked.status !== 'READY') refuse(checked.status, checked.reasons?.[0] ?? 'START_NOT_READY', { startReasons: checked.reasons ?? [] })
  return ready('start', storyId, context, { fingerprint: checked.fingerprint },
    [{ id: 'start', ...runner(context, storyId, '--start-fingerprint', checked.fingerprint) }])
}

function authorize(root, storyId, choice) {
  const context = claimedContext(root, storyId, choice)
  if (context.plan.autopilot) refuse('BLOCKED', context.plan.autopilot.revoked ? 'AUTOPILOT_REVOKED' : 'AUTOPILOT_ALREADY_AUTHORIZED')
  if (context.plan.next_action?.kind === 'start_story') refuse('BLOCKED', 'STORY_NOT_STARTED')
  const authorization = { action: 'authorize_autopilot', story_id: storyId, lead_vendor: context.record.lead.vendor,
    budgets: { max_slices: context.plan.slices?.length, ...DEFAULT_BUDGETS, ...(choice.budgets ?? {}) } }
  const accepted = autopilotInput(authorization, storyId, context.plan)
  if (!accepted) refuse('INVALID', 'AUTOPILOT_INPUT_INVALID')
  requireReadyPlan(context, storyId)
  requireClean(context)
  return ready('authorize', storyId, context, { budgets: accepted.budgets, leadVendor: accepted.lead_vendor },
    [{ id: 'authorize', ...runner(context, storyId, '--authorize-autopilot', JSON.stringify(authorization)) }])
}

function extend(root, storyId, choice) {
  const context = claimedContext(root, storyId, choice)
  if (!context.plan.autopilot) refuse('BLOCKED', 'NO_AUTOPILOT_AUTHORIZATION')
  if (context.plan.autopilot.revoked) refuse('BLOCKED', 'AUTOPILOT_REVOKED')
  const extension = { action: 'extend_autopilot', story_id: storyId, slice_id: context.plan.current_slice, minutes: choice.minutes }
  const accepted = extensionInput(extension, storyId, context.plan)
  if (accepted.error) refuse('INVALID', accepted.error)
  requireReadyPlan(context, storyId)
  requireClean(context)
  return ready('extend', storyId, context, { slice: accepted.slice_id, minutes: accepted.minutes },
    [{ id: 'extend', ...runner(context, storyId, '--extend-autopilot', JSON.stringify(extension)) }])
}

function takeover(root, storyId, choice) {
  const vendor = choice.leadVendor ?? 'claude'
  if (!text(choice.session) || !VENDORS.includes(vendor)) refuse('INVALID', 'CLAIM_INPUT_INVALID')
  const context = claimedContext(root, storyId, choice)
  if (choice.session === context.record.lead.sessionId) refuse('INVALID', 'TAKEOVER_SESSION_UNCHANGED')
  requireReadyPlan(context, storyId)
  return ready('takeover', storyId, context,
    { previous: context.record.lead, leadVendor: vendor, session: choice.session, nextGeneration: context.record.generation + 1 },
    [{ id: 'takeover', cwd: context.worktree, script: REGISTRY, args: ['claim', storyId, '--takeover', '--lead-vendor', vendor, '--session', choice.session] }])
}

// The canonical copy: a Story pinned before this command existed lacks it.
function refreshScope(root, storyId, choice) {
  const context = claimedContext(root, storyId, choice)
  return ready('refresh-scope', storyId, context, { declaredScope: context.record.declaredScope },
    [{ id: 'refresh-scope', cwd: root, script: REGISTRY, args: ['refresh-scope', storyId, '--generation', String(context.record.generation)] }])
}

function reviewForm(root, storyId, choice) {
  const context = claimedContext(root, storyId, choice)
  const handoff = verifyHandoff(context, storyId, choice)
  const { pending } = handoff
  return ready('review-form', storyId, context, reviewSummary(handoff, reviewPolicy(handoff, context.plan, [], HUMAN)), [], { form: {
    questions: pending.review_questions, obligations: pending.verification_obligations,
    checks: (pending.focused_evidence ?? []).map(item => ({ id: item.check_id, status: item.status })),
    disclosureRequired: pending.verification_status === 'INCOMPLETE', judgments: JUDGMENTS
  } })
}

function ownerReview(root, storyId, choice) {
  if (!JUDGMENTS.includes(choice.judgment)) refuse('INVALID', 'REVIEW_JUDGMENT_REQUIRED')
  if (!text(choice.decision)) refuse('INVALID', 'OWNER_DECISION_REQUIRED')
  if (choice.answers !== undefined && !isObject(choice.answers)) refuse('INVALID', 'REVIEW_ANSWERS_INVALID')
  if (choice.disclosure !== undefined && !text(choice.disclosure)) refuse('INVALID', 'DISCLOSURE_INVALID')
  if (choice.commands !== undefined && (!Array.isArray(choice.commands) || choice.commands.some(item => !isObject(item) || !text(item.command) ||
      !Number.isInteger(item.exit_code) || !text(item.tool) || !text(item.environment)))) refuse('INVALID', 'REVIEW_COMMANDS_INVALID')
  const context = claimedContext(root, storyId, choice)
  requireClean(context)
  const handoff = verifyHandoff(context, storyId, choice)
  const { pending, sliceId, slice } = handoff
  const executor = slice.executor ?? 'lead'
  const findings = reviewFindings(choice, choice.judgment, executor)
  if (choice.judgment === 'CHANGES_REQUIRED' && !findings.length) refuse('INVALID', 'REVIEW_FINDINGS_REQUIRED')
  const policy = reviewPolicy(handoff, context.plan, findings, HUMAN)
  const unknown = Object.keys(choice.answers ?? {}).filter(id => !pending.review_questions.some(item => item.id === id))
  const answers = pending.review_questions.map(item => ({ id: item.id, answer: choice.answers?.[item.id] ?? choice.decision }))
  if (unknown.length || answers.some(item => !text(item.answer))) refuse('INVALID', 'REVIEW_ANSWERS_INVALID', { unknown })
  const approve = choice.judgment === 'APPROVE'
  if (approve && (!['PASS', 'INCOMPLETE'].includes(pending.verification_status) || ['FAIL', 'ERROR'].includes(pending.canonical_status) ||
      (pending.focused_evidence ?? []).some(item => item.status !== 'PASS'))) refuse('BLOCKED', 'VERIFICATION_NOT_APPROVABLE')
  if (approve && autopilotActive(context.plan) && policy.decision !== 'APPROVE_ALLOWED') refuse('BLOCKED', 'AUTOPILOT_POLICY_DENIED', { policy })
  if (approve && pending.verification_status === 'INCOMPLETE' && !text(choice.disclosure)) refuse('INVALID', 'INCOMPLETE_REVIEW_DISCLOSURE_REQUIRED')
  const change = changeEvidence(context, pending)
  // The owner's commands come first so that `{ command: <index> }` refs keep their index.
  const commands = [...(choice.commands ?? []), ...change.commands]
  const review = { judgment: choice.judgment, reviewer: { ...HUMAN }, answers, commands, findings, scope_paths: pending.changed_paths,
    pending_fingerprint: pending.fingerprint, change_evidence: change.evidence, scope_digest: change.scopeDigest }
  const payload = { ...handoff.request, pending, review }
  if (approve) {
    const ledger = obligationLedger(choice, handoff, commands)
    if (ledger.length) review.obligation_evidence = ledger
    const disclosure = choice.disclosure ??
      `owner exact-scope review of the ${isWorkerExecutor(executor) ? workerDisplayName(executor) : 'Lead'}-authored ${pending.risk} slice, ${pending.changed_paths.length} changed paths`
    // One line without template braces; the kernel refuses any token left in the Plan.
    payload.plan_template = reviewPlanTemplate(context.source, sliceId, disclosure.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim())
  }
  return ready('owner-review', storyId, context,
    { ...reviewSummary(handoff, policy), judgment: choice.judgment, decision: choice.decision, findings, persists: approve },
    [{ id: 'owner-review', ...runner(context, storyId, '--operation', 'record-owner-review', '--input', PAYLOAD_FILE), payload }])
}

/** The owner authorizes the rework; the findings are the owner's or the Lead's. */
function rework(root, storyId, choice) {
  if (!['owner', 'lead'].includes(choice.findingsBy)) refuse('INVALID', 'FINDINGS_AUTHOR_REQUIRED')
  if (!Array.isArray(choice.findings) || !choice.findings.length) refuse('INVALID', 'REVIEW_FINDINGS_REQUIRED')
  const context = claimedContext(root, storyId, choice)
  requireClean(context)
  requireReadyPlan(context, storyId)
  const handoff = verifyHandoff(context, storyId, choice)
  const { sliceId, slice, pending } = handoff
  const executor = slice.executor ?? 'lead'
  const reviewer = choice.findingsBy === 'owner' ? { ...HUMAN }
    : { type: 'lead', vendor: context.record.lead.vendor, independent: isWorkerExecutor(executor) }
  const findings = reviewFindings(choice, 'CHANGES_REQUIRED', executor, reviewer)
  if (reworkDependents(context.plan, sliceId).some(item => item.status !== 'pending')) refuse('BLOCKED', 'REWORK_SUCCESSOR_ALREADY_STARTED')
  const policy = reviewPolicy(handoff, context.plan, findings, reviewer)
  if (autopilotActive(context.plan) && policy.decision !== 'REWORK') refuse('BLOCKED', 'AUTOPILOT_POLICY_DENIED', { policy })
  const payload = { story_id: storyId, slice_id: sliceId, action: 'rework_slice', expected_head: context.head,
    transaction_id: `owner-rework-${randomUUID()}`, maintenance_authorization: 'V4_LITE_REWORK',
    old_checkpoint_commit: slice.checkpoint_commit, old_receipt_digest: slice.receipt_refs?.implementation?.digest,
    rework_paths: pending.changed_paths, findings, reviewer, policy, plan_template: reworkPlanTemplate(context.source, storyId, sliceId) }
  const fence = autopilotActive(context.plan) ? ['--lead-generation', String(context.record.generation)] : []
  const step = operation => ({ id: operation, ...runner(context, storyId, '--operation', operation, '--input', PAYLOAD_FILE, ...fence), payload })
  return ready('rework', storyId, context, { ...reviewSummary(handoff, policy), findingsBy: choice.findingsBy, findings },
    [step('prepare-rework'), { ...step('apply-rework'), payloadFrom: { step: 'prepare-rework', field: 'preview', as: 'preview' } }])
}

const completionCheck = (context, storyId) =>
  pinned(context.worktree, '.agents/scripts/check-story-completion.mjs', ['check', storyId, '--expected-head', context.head])

function scopeForm(root, storyId, choice) {
  const context = claimedContext(root, storyId, choice)
  if (context.plan.next_action?.kind !== 'complete_story') refuse('BLOCKED', 'NEXT_ACTION_MISMATCH')
  return ready('scope-form', storyId, context, { completion: completionCheck(context, storyId) }, [])
}

// The owner names the head that was shown, so an approval never covers a later commit.
function approveScope(root, storyId, choice) {
  if (choice.disclosuresAcknowledged !== true) refuse('BLOCKED', 'DISCLOSURES_NOT_ACKNOWLEDGED')
  if (choice.expectedHead === undefined) refuse('INVALID', 'REVIEWED_HEAD_REQUIRED')
  const context = claimedContext(root, storyId, choice)
  if (context.plan.next_action?.kind !== 'complete_story') refuse('BLOCKED', 'NEXT_ACTION_MISMATCH')
  if (context.plan.human_approval) refuse('BLOCKED', 'HUMAN_APPROVAL_PRESENT')
  requireClean(context)
  requireReadyPlan(context, storyId, { approval: true })
  return ready('approve-scope', storyId, context, { completion: completionCheck(context, storyId) },
    [{ id: 'approve-scope', ...runner(context, storyId, '--approve-exact-scope') }])
}

function complete(root, storyId, choice) {
  const context = claimedContext(root, storyId, choice)
  if (context.plan.next_action?.kind !== 'complete_story') refuse('BLOCKED', 'NEXT_ACTION_MISMATCH')
  if (!context.plan.human_approval) refuse('BLOCKED', 'HUMAN_GATE_PENDING')
  requireClean(context)
  return ready('complete', storyId, context, { completion: completionCheck(context, storyId) }, [{ id: 'complete', ...runner(context, storyId) }])
}

const HANDOFF_KEYS = ['verifyPayload', 'verifyResult']
/** operation -> [builder, accepted choice keys]. `expectedHead` is accepted everywhere. */
export const OPERATIONS = Object.freeze({
  pin: [pin, []],
  claim: [claim, ['worktree', 'session', 'leadVendor', 'orcaRun', 'leadTerminal']],
  start: [start, []],
  authorize: [authorize, ['budgets']],
  extend: [extend, ['minutes']],
  takeover: [takeover, ['session', 'leadVendor']],
  'refresh-scope': [refreshScope, []],
  'review-form': [reviewForm, HANDOFF_KEYS],
  'owner-review': [ownerReview, [...HANDOFF_KEYS, 'judgment', 'decision', 'answers', 'findings', 'commands', 'obligationEvidence', 'disclosure']],
  rework: [rework, [...HANDOFF_KEYS, 'findingsBy', 'findings']],
  'scope-form': [scopeForm, []],
  'approve-scope': [approveScope, ['disclosuresAcknowledged']],
  complete: [complete, []]
})

export function buildOwnerPayload(root, operation, storyId, choice = {}) {
  try {
    if (typeof operation !== 'string' || !Object.hasOwn(OPERATIONS, operation)) refuse('INVALID', 'OPERATION_UNKNOWN')
    if (!STORY_ID.test(storyId ?? '')) refuse('INVALID', 'INVALID_STORY_ID')
    if (!isObject(choice)) refuse('INVALID', 'CHOICE_INVALID')
    const [build, keys] = OPERATIONS[operation]
    const unknown = Object.keys(choice).filter(key => key !== 'expectedHead' && !keys.includes(key))
    if (unknown.length) refuse('INVALID', 'CHOICE_KEY_UNKNOWN', { unknown })
    if (choice.expectedHead !== undefined && !SHA.test(choice.expectedHead)) refuse('INVALID', 'INVALID_EXPECTED_HEAD')
    return build(path.resolve(root), storyId, choice)
  } catch (error) {
    return { status: error instanceof Refusal ? error.status : 'ERROR', reasons: [error.message],
      operation: operation ?? null, storyId: storyId ?? null, ...(error instanceof Refusal ? error.extra : {}) }
  }
}

function main(argv) {
  const [operation, storyId, flag, file, ...rest] = argv
  if (!operation || !storyId || rest.length || (flag !== undefined && (flag !== '--input' || !file))) return { status: 'INVALID', reasons: ['OWNER_PAYLOAD_USAGE'] }
  let choice = {}
  if (file) {
    try { choice = JSON.parse(readFileSync(path.resolve(file), 'utf8')) } catch { return { status: 'INVALID', reasons: ['CHOICE_INVALID'] } }
  }
  return buildOwnerPayload(gitOutput(process.cwd(), ['rev-parse', '--show-toplevel'], 'GIT_ROOT_UNAVAILABLE'), operation, storyId, choice)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let result
  try { result = main(process.argv.slice(2)) } catch (error) { result = { status: 'ERROR', reasons: [error.message] } }
  process.stdout.write(JSON.stringify(result) + '\n')
  process.exitCode = exitCodeForStatus(result.status)
}

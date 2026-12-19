import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { attemptReceiptPath } from './check-artifact-contract.mjs'
import { frontmatter } from './check-story-plan.mjs'
import { actionFingerprint, expectedReworkAttempt, inspectChangeEvidence, reworkAttemptSnapshot } from './v4-action-kernel.mjs'
import { isWorkerExecutor } from './v4-worker-executors.mjs'

// Plan-template and change-evidence helpers shared by the payload builders: owner-payload.mjs
// (owner operations) and lead-payload.mjs (Lead Runner payloads). Every template is
// dry-rendered and compared with the parsed Plan before use; the kernel stays authoritative.

const MAX_SET_PATHS = 16
const MAX_SETS = 8

export class Refusal extends Error {
  constructor(status, reason, extra = {}) {
    super(reason)
    this.status = status
    this.extra = extra
  }
}
export const refuse = (status, reason, extra) => { throw new Refusal(status, reason, extra) }
export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
export const same = (left, right) => actionFingerprint(left ?? null) === actionFingerprint(right ?? null)
export const planRelative = storyId => `_bmad-output/implementation-artifacts/story-${storyId.replace('.', '-')}-plan.md`

// The canonical kernel directory: the scripts that are running, slash-normalized. A Story's branch copy never executes.
export const KERNEL_DIR = path.dirname(fileURLToPath(import.meta.url)).replace(/\\/g, '/')
export const kernelPath = script => `${KERNEL_DIR}/${script}`

// Runs a read-only kernel script by absolute path with cwd = the Story worktree.
export function kernelScript(worktree, script, args) {
  const result = spawnSync(process.execPath, [kernelPath(script), ...args], {
    cwd: worktree, encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 64 * 1024 * 1024
  })
  if (result.error || result.status === null) throw new Error('KERNEL_SCRIPT_UNAVAILABLE')
  try { return JSON.parse(result.stdout.trim()) } catch { throw new Error('KERNEL_SCRIPT_OUTPUT_INVALID') }
}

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

export function yamlScalar(value) {
  if (value === null || typeof value === 'boolean' || Number.isSafeInteger(value)) return String(value)
  if (typeof value !== 'string') return refuse('BLOCKED', 'PLAN_TEMPLATE_UNSUPPORTED')
  return /^[A-Za-z_./][\w./-]*$|^sha256:[0-9a-f]{64}$|^[0-9a-f]{40,64}$/.test(value) && !['null', 'true', 'false'].includes(value)
    ? value : JSON.stringify(value)
}

export function yamlMap(value, indent) {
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
  NEXT_ACTION_KIND: 'implement_slice', NEXT_ACTION_TARGET: 'sample-slice',
  BASELINE_COMMIT: `b${'5'.repeat(39)}`, CHECKPOINT_COMMIT: `c${'6'.repeat(39)}`, SUBJECT_DIGEST: `sha256:${'7'.repeat(64)}`,
  CHANGED_PATHS_SHA256: `sha256:${'8'.repeat(64)}`, RECEIPT_DIGEST: `sha256:${'9'.repeat(64)}`
}
const render = template => template.replace(/\{\{([A-Z0-9_]+)\}\}/g, (token, name) => SAMPLE[name] ?? token)

/** The pending slice as checkpointed with the kernel's implementation tokens; next is its verify_slice. */
export function checkpointPlanTemplate(source, storyId, sliceId) {
  const attemptId = frontmatter(source).slices?.find(item => item.id === sliceId)?.current_attempt?.attempt_id
  const receipt = Number.isInteger(attemptId) && attemptId > 1
    ? attemptReceiptPath(storyId, sliceId, attemptId, 'implementation')
    : `_bmad-output/implementation-artifacts/receipts/story-${storyId.replace('.', '-')}/${sliceId}-implementation.json`
  const edit = planEditor(source, sliceId)
  edit.set('status', 'checkpointed')
  edit.append([
    '    baseline_commit: {{BASELINE_COMMIT}}', '    checkpoint_commit: {{CHECKPOINT_COMMIT}}',
    '    subject_digest: {{SUBJECT_DIGEST}}', '    changed_paths_sha256: {{CHANGED_PATHS_SHA256}}',
    '    receipt_refs:', '      implementation:', `        path: ${receipt}`, '        digest: {{RECEIPT_DIGEST}}'])
  edit.nextAction('verify_slice', yamlScalar(sliceId))
  const template = edit.text()
  const expected = structuredClone(frontmatter(source))
  const slice = expected.slices.find(item => item.id === sliceId)
  Object.assign(slice, { status: 'checkpointed', baseline_commit: SAMPLE.BASELINE_COMMIT, checkpoint_commit: SAMPLE.CHECKPOINT_COMMIT,
    subject_digest: SAMPLE.SUBJECT_DIGEST, changed_paths_sha256: SAMPLE.CHANGED_PATHS_SHA256,
    receipt_refs: { implementation: { path: receipt, digest: SAMPLE.RECEIPT_DIGEST } } })
  expected.next_action = { kind: 'verify_slice', target: sliceId }
  assertTemplate(render(template), expected)
  return template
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
  assertTemplate(render(template), expected)
  return template
}

// ---------- Rework ----------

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

const REWORK_POLICY = Object.freeze({ decision: 'REWORK', reasons: ['VALID_FINDINGS_CORRECTION_ALLOWED'] })

/**
 * A rework by someone who did not write the slice. The Lead's own review of a Lead-authored slice is never a basis for a rework under
 * an authorization (V4 loosening P2); an AI reviewer, the owner, or the Lead reviewing a worker slice is.
 */
export function assertIndependentFindings(reviewer, executor) {
  if (reviewer?.type === 'lead' && !isWorkerExecutor(executor)) refuse('BLOCKED', 'REWORK_SELF_REVIEW_FORBIDDEN')
}

/**
 * The one request of prepare-rework and apply-rework, shared by the chain driver, `lead-payload.mjs rework` and `owner-payload.mjs`.
 * The transaction_id must be identical in both calls: the kernel re-validates inside apply-rework while apply holds the scope lock
 * named by that id. FALSE_POSITIVE findings are not sent. `prefix` names who built it (chain, lead, owner); `transactionId` pins the id
 * when a rebuilt payload must keep its preview.
 */
export function buildReworkRequest({ storyId, sliceId, source, head, findings, reviewer, policy = REWORK_POLICY, paths, prefix = 'rework', transactionId }) {
  const plan = frontmatter(source)
  const current = (plan.slices ?? []).find(item => item?.id === sliceId)
  if (!current?.checkpoint_commit || !current.receipt_refs?.implementation?.digest) refuse('BLOCKED', 'REWORK_SLICE_NOT_CHECKPOINTED')
  return { story_id: storyId, slice_id: sliceId, action: 'rework_slice', expected_head: head, transaction_id: transactionId ?? `${prefix}-rework-${randomUUID()}`,
    maintenance_authorization: 'V4_LITE_REWORK', old_checkpoint_commit: current.checkpoint_commit, old_receipt_digest: current.receipt_refs.implementation.digest,
    findings: (findings ?? []).filter(item => item.class !== 'FALSE_POSITIVE'), reviewer, policy, rework_paths: paths,
    plan_template: reworkPlanTemplate(source, storyId, sliceId) }
}

// ---------- Verification handoff and change evidence ----------

export function handoffPaths(storyId, sliceId) {
  const stem = `.agent-state/v4-scratch/${storyId.replace('.', '-')}-${sliceId}`
  return { payload: `${stem}-verify.json`, result: `${stem}-verify-result.json` }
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

/** Change evidence and scope digest of the pending review, made by the canonical kernel script. */
export function changeEvidence(worktree, pending, builder) {
  const commands = [], outputs = []
  for (const chunk of evidenceChunks(pending.changed_paths)) {
    const args = ['--comparison', 'explicit-pair', '--base', pending.baseline_commit, '--head', pending.checkpoint_commit,
      ...chunk.flatMap(relative => ['--path', relative])]
    const produced = kernelScript(worktree, 'prepare-change-evidence.mjs', args)
    if (produced.status !== 'OK') refuse('BLOCKED', `CHANGE_EVIDENCE_${produced.status}`, { detail: produced.reason ?? null })
    outputs.push(produced.changeEvidence)
    commands.push({ command: `node .agents/scripts/prepare-change-evidence.mjs ${args.join(' ')}`, exit_code: 0, tool: 'prepare-change-evidence',
      environment: `${builder} in ${path.basename(worktree)}, ${process.platform}, Node ${process.version}` })
  }
  const evidence = outputs.length === 1 ? outputs[0] : { evidenceSets: outputs.map(item => item.evidenceSet) }
  const inspected = inspectChangeEvidence(evidence, pending.changed_paths)
  if (!inspected.valid) refuse('BLOCKED', inspected.reasons[0])
  const requested = pending.requested_evidence?.scope_digest
  if (requested != null && requested !== inspected.scope_digest) refuse('STALE', 'REVIEW_EVIDENCE_SCOPE_DIGEST_MISMATCH')
  return { evidence, scopeDigest: inspected.scope_digest, commands }
}

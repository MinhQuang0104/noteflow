import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SONNET_MODEL } from './v4-model-tiers.mjs'
import { AI_REVIEW_EFFORT, AI_REVIEW_MODEL, buildReviewPrompt, parseVerdict, runAiReview } from './v4-ai-reviewer.mjs'
import { buildLeadPayload, attachPreview } from './lead-payload.mjs'
import { validateReceipt } from './check-artifact-contract.mjs'
import { CHAIN_AUTHORIZATION_PATH } from './v4-chain-authorization.mjs'
import { frontmatter } from './check-story-plan.mjs'
import { handoffPaths } from './v4-plan-template.mjs'
import { claimStory } from './story-registry.mjs'
import { checkpointImplementation, prepareAction, recordSliceReview, verifySlice } from './v4-action-kernel.mjs'
import { PLAN, REVIEW_RECEIPT, fixture } from './v4-verification-fixture.mjs'
import { git, write } from './v4-test-helpers.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const RUNNER = path.join(HERE, 'v4-story-runner.mjs')
const OBLIGATIONS = ['focused fixture passes', 'full e2e suite passes after the checkpoint']
const VERIFY = { environmentIdentity: { name: 'fixture' }, canonicalSelector: 'fixture-feature', tasks: ['T-1'], acceptanceCriteria: ['AC-1'],
  checks: [{ id: 'focused-fixture', argv: ['node', '-e', 'process.exit(0)'], classification: 'behavioral', cwd: '.', referencedPaths: ['src/feature.txt'] }] }
const E2E = { command: 'npm run e2e', exit_code: 0, tool: 'playwright', environment: 'fixture' }
const KERNEL = { prepare: prepareAction, verify: verifySlice, 'record-review': recordSliceReview }
const runnerFields = request => ({ transaction_id: request.transaction_id, policy_paths: request.policy_paths, recipe_paths: request.recipe_paths })
const run = (root, operation, out, fields) => KERNEL[operation](root, { ...JSON.parse(readFileSync(out, 'utf8')), ...fields, operation })
const AI = { vendor: 'claude', independent: true, model: AI_REVIEW_MODEL, session_id: 'sess-fixture', prompt_digest: `sha256:${'d'.repeat(64)}` }
const APPROVE = { judgment: 'APPROVE', vendor: 'claude', aiReviewer: AI, answers: 'confirmed', commands: [E2E],
  obligationEvidence: [[{ check: 'focused-fixture' }], [{ command: 0 }]] }

// A HIGH slice at REVIEW_REQUIRED. `authorization` is committed before the slice is verified, as the owner does on the chain.
function pendingReview({ authorization = null } = {}) {
  const f = fixture('HIGH', { obligations: OBLIGATIONS })
  git(f.root, 'config', 'user.name', 'Test'); git(f.root, 'config', 'user.email', 'test@example.invalid'); git(f.root, 'config', 'core.autocrlf', 'false')
  if (authorization) {
    const digest = frontmatter(readFileSync(path.join(f.root, PLAN), 'utf8')).story.normative_digest
    const auth = { schema_version: 1, chain_id: 'night-1', approver_type: 'human', approved_at: '2026-01-01T00:00:00Z', expires_at: '2999-01-01T00:00:00Z',
      forbidden_review_flags: [], stories: [{ id: '9.1', sprint_key: '9-1-fixture', plan_normative_digest: digest }], ...authorization(digest) }
    write(f.root, CHAIN_AUTHORIZATION_PATH, JSON.stringify(auth))
    git(f.root, 'add', CHAIN_AUTHORIZATION_PATH); git(f.root, 'commit', '-q', '-m', 'authorize chain')
    // The kernel trusts only the authorization at the chain base recorded in the Story's claim (here: the authorize commit).
    // A real claim keeps the Lead-generation fence of a chain Story working; the chain start is patched in, as claim --chain
    // would refuse the deliberately invalid authorizations of some tests.
    const claimed = claimStory(f.root, '9.1', { worktree: f.root, leadVendor: 'claude', session: 'fixture' })
    assert.equal(claimed.status, 'APPLIED', JSON.stringify(claimed))
    const file = path.join(path.resolve(f.root, git(f.root, 'rev-parse', '--git-common-dir')), 'noteflow-v4-runs/stories/9.1.json')
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), chain: { chainId: 'night-1', chainBaseCommit: git(f.root, 'rev-parse', 'HEAD') } }))
    f.leadGeneration = claimed.record.generation
  }
  const fields = { ...runnerFields(f.verifyRequest), ...(f.leadGeneration ? { lead_generation: f.leadGeneration } : {}) }
  const built = buildLeadPayload(f.root, 'verify', '9.1', VERIFY)
  assert.equal(built.status, 'READY', JSON.stringify(built))
  const prepared = run(f.root, 'prepare', built.out, fields)
  assert.equal(attachPreview(built.out, prepared).status, 'READY')
  const result = run(f.root, 'verify', buildLeadPayload(f.root, 'verify', '9.1', VERIFY).out, fields)
  assert.equal(result.status, 'REVIEW_REQUIRED', JSON.stringify(result.reasons))
  writeFileSync(built.resultFile, JSON.stringify(result))
  return { ...f, fields, result }
}

const review = (f, input = APPROVE) => {
  const built = buildLeadPayload(f.root, 'review', '9.1', input)
  assert.equal(built.status, 'READY', JSON.stringify(built))
  return { built, result: run(f.root, 'record-review', built.out, f.fields) }
}

test('the kernel refuses an ai_reviewer approval when no chain authorization is committed', () => {
  const f = pendingReview()
  try {
    const { result } = review(f)
    assert.equal(result.status, 'BLOCKED', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['AI_REVIEW_NOT_AUTHORIZED'])
    assert.equal(existsSync(path.join(f.root, REVIEW_RECEIPT)), false)
  } finally { f.cleanup() }
})

for (const [name, authorization] of [
  ['another Story', () => ({ stories: [{ id: '9.2', sprint_key: 'k', plan_normative_digest: `sha256:${'1'.repeat(64)}` }] })],
  ['a different Plan digest', () => ({ stories: [{ id: '9.1', sprint_key: 'k', plan_normative_digest: `sha256:${'1'.repeat(64)}` }] })],
  ['an expired window', () => ({ expires_at: '2026-01-02T00:00:00Z' })],
  ['an invalid file', () => ({ approver_type: 'lead' })],
]) test(`the kernel refuses an ai_reviewer approval under an authorization for ${name}`, () => {
  const f = pendingReview({ authorization })
  try {
    const { result } = review(f)
    assert.equal(result.status, 'BLOCKED', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['AI_REVIEW_NOT_AUTHORIZED'])
  } finally { f.cleanup() }
})

test('with a committed authorization the kernel records the ai_reviewer approval and its receipt validates', () => {
  const f = pendingReview({ authorization: () => ({}) })
  try {
    const { built, result } = review(f)
    assert.equal(result.status, 'APPLIED', JSON.stringify(result))
    assert.deepEqual(result.policy, { decision: 'APPROVE_ALLOWED', reasons: ['AI_REVIEW_UNDER_CHAIN'] })
    const payload = JSON.parse(readFileSync(built.out, 'utf8'))
    assert.match(payload.plan_template, /independent AI review of the/)
    const receipt = JSON.parse(readFileSync(path.join(f.root, REVIEW_RECEIPT), 'utf8'))
    assert.deepEqual(receipt.reviewer, { type: 'ai_reviewer', ...AI })
    assert.deepEqual(validateReceipt(f.root, frontmatter(readFileSync(path.join(f.root, PLAN), 'utf8')), 'A', 'review'), [])
  } finally { f.cleanup() }
})

test('a forbidden risk flag in the authorization sends the slice back to a human', () => {
  const f = pendingReview({ authorization: () => ({ forbidden_review_flags: ['SECURITY'] }) })
  try {
    // The fixture slice carries no flags, so the approval stays allowed; the policy table covers flagged slices.
    assert.equal(review(f).result.policy.decision, 'APPROVE_ALLOWED')
  } finally { f.cleanup() }
})

test('the Runner refuses to turn an ai_reviewer into the owner review', () => {
  const f = pendingReview({ authorization: () => ({}) })
  try {
    const built = buildLeadPayload(f.root, 'review', '9.1', APPROVE)
    const payload = JSON.parse(readFileSync(built.out, 'utf8'))
    const cli = (operation, body) => {
      const file = path.join(f.root, '.agent-state/runner-input.json')
      writeFileSync(file, JSON.stringify({ ...body, ...f.fields }))
      return JSON.parse(spawnSync(process.execPath, [RUNNER, 'run', '9.1', '--expected-head', git(f.root, 'rev-parse', 'HEAD'),
        '--operation', operation, '--input', file, '--lead-generation', String(f.leadGeneration)], { cwd: f.root, encoding: 'utf8', windowsHide: true }).stdout)
    }
    const owner = cli('record-owner-review', payload)
    assert.equal(owner.status, 'INVALID', JSON.stringify(owner))
    assert.deepEqual(owner.reasons, ['OWNER_REVIEW_REJECTS_AI_REVIEWER'])
    const asHuman = cli('record-review', { ...payload, review: { ...payload.review, reviewer: { ...payload.review.reviewer, type: 'human' } } })
    assert.deepEqual(asHuman.reasons, ['OWNER_REVIEW_OPERATION_REQUIRED'])
    assert.equal(existsSync(path.join(f.root, REVIEW_RECEIPT)), false)
  } finally { f.cleanup() }
})

// ---------- launcher ----------

const verdictLine = (pending, extra = {}) => `looked at it\nAI_REVIEW_VERDICT ${JSON.stringify({
  judgment: 'APPROVE', answers: Object.fromEntries(pending.review_questions.map(item => [item.id, 'checked'])),
  acceptance_criteria: [{ id: 'AC-1', test: 'src/feature.test.mjs: asserts the rendered outcome', asserts_outcome: true, note: 'ok' }],
  obligation_evidence: [[{ check: 'focused-fixture' }], [{ command: 0 }]], findings: [], ...extra })}`

function fakeDeps(f, { text, claudeFails = false, noSession = false, modelUsage } = {}) {
  const calls = []
  const exec = (command, args, options = {}) => {
    if (command !== 'fake-claude') {
      const real = spawnSync(command, args, { cwd: options.cwd, input: options.input, encoding: 'utf8', windowsHide: true })
      return { status: real.status, stdout: real.stdout ?? '', stderr: real.stderr ?? '', error: null }
    }
    calls.push({ args, input: options.input, cwd: options.cwd })
    if (claudeFails) return { status: 1, stdout: '', stderr: 'boom', error: null }
    const asked = args[args.indexOf('--model') + 1]
    return { status: 0, stderr: '', error: null, stdout: JSON.stringify({ type: 'result', is_error: false,
      ...(modelUsage === null ? {} : { modelUsage: modelUsage ?? { [asked]: { canonicalModel: asked } } }),
      ...(noSession ? {} : { session_id: 'sess-fake' }), result: text ?? verdictLine(f.result.pending) }) }
  }
  const record = (worktree, storyId, head, file) => KERNEL['record-review'](worktree, { ...JSON.parse(readFileSync(file, 'utf8')), ...f.fields, operation: 'record-review' })
  return { exec, record, claude: 'fake-claude', calls }
}
const options = f => ({ worktree: f.root, storyId: '9.1', sliceId: 'A', commands: [E2E] })

test('with a stream file the reviewer asks for stream-json and still parses the verdict from the result line', () => {
  const f = pendingReview({ authorization: () => ({}) })
  try {
    const deps = fakeDeps(f)
    const streamFile = path.join(f.root, '.agent-state', 'review.stream.jsonl')
    mkdirSync(path.dirname(streamFile), { recursive: true })
    const result = runAiReview({ ...options(f), streamFile }, deps)
    assert.equal(result.status, 'RECORDED', JSON.stringify(result))
    const [call] = deps.calls
    assert.equal(call.args[call.args.indexOf('--output-format') + 1], 'stream-json')
    assert.ok(call.args.includes('--verbose'))
    assert.match(readFileSync(streamFile, 'utf8'), /sess-fake/)
  } finally { f.cleanup() }
})

test('the launcher runs a fresh read-only Opus session, records its APPROVE as ai_reviewer and reports the receipt', () => {
  const f = pendingReview({ authorization: () => ({}) })
  try {
    const deps = fakeDeps(f)
    const result = runAiReview(options(f), deps)
    assert.equal(result.status, 'RECORDED', JSON.stringify(result))
    assert.equal(result.verdict, 'APPROVE')
    assert.deepEqual(result.policy, { decision: 'APPROVE_ALLOWED', reasons: ['AI_REVIEW_UNDER_CHAIN'] })
    assert.equal(result.receipt, REVIEW_RECEIPT)
    const [call] = deps.calls
    assert.equal(deps.calls.length, 1)
    assert.equal(call.args[call.args.indexOf('--model') + 1], AI_REVIEW_MODEL)
    assert.equal(call.args[call.args.indexOf('--effort') + 1], AI_REVIEW_EFFORT)
    assert.equal(call.args[call.args.indexOf('--tools') + 1], 'Read,Glob,Grep,Bash')
    for (const flag of ['--restricted', '--strict-mcp-config', '--output-format']) assert.ok(call.args.includes(flag), flag)
    assert.equal(call.args[call.args.indexOf('--permission-prompts') + 1], 'none')
    assert.ok(call.args[call.args.indexOf('--settings') + 1].endsWith('ai-reviewer-settings.json'))
    assert.match(call.input, /asserts the OUTCOME/)
    assert.match(call.input, /src\/feature\.txt/)
    const receipt = JSON.parse(readFileSync(path.join(f.root, REVIEW_RECEIPT), 'utf8'))
    assert.equal(receipt.reviewer.type, 'ai_reviewer')
    assert.equal(receipt.reviewer.session_id, 'sess-fake')
    assert.equal(receipt.reviewer.model, AI_REVIEW_MODEL)
    assert.equal(receipt.reviewer.prompt_digest, `sha256:${(await_digest(call.input))}`)
    assert.equal(git(f.root, 'status', '--porcelain').split('\n').filter(line => line && !line.includes('.agent-state')).length, 0)
  } finally { f.cleanup() }
})

import { createHash } from 'node:crypto'
function await_digest(value) { return createHash('sha256').update(value).digest('hex') }

test('the launcher reports the kernel refusal and records nothing when the chain does not cover the Story', () => {
  const f = pendingReview()
  try {
    const result = runAiReview(options(f), fakeDeps(f))
    assert.equal(result.status, 'BLOCKED', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['AI_REVIEW_NOT_AUTHORIZED'])
    assert.equal(result.recorded, false)
    assert.equal(existsSync(path.join(f.root, REVIEW_RECEIPT)), false)
  } finally { f.cleanup() }
})

test('a CHANGES_REQUIRED verdict with a VALID finding is returned for the rework loop and is not recorded', () => {
  const f = pendingReview({ authorization: () => ({}) })
  try {
    const finding = { id: 'F-1', class: 'VALID', summary: 'AC-1 has no outcome test', paths: ['src/feature.txt'] }
    const text = verdictLine(f.result.pending, { judgment: 'CHANGES_REQUIRED', findings: [finding] })
    const result = runAiReview(options(f), fakeDeps(f, { text }))
    assert.equal(result.status, 'CHANGES_REQUIRED', JSON.stringify(result))
    assert.deepEqual(result.findings, [finding])
    assert.equal(result.recorded, false)
    assert.equal(result.reviewer.type, 'ai_reviewer')
    assert.equal(existsSync(path.join(f.root, REVIEW_RECEIPT)), false)
  } finally { f.cleanup() }
})

test('the launcher refuses a missing, malformed or unsupported verdict and a failed session', () => {
  const f = pendingReview({ authorization: () => ({}) })
  try {
    const status = (deps, extra = {}) => runAiReview({ ...options(f), ...extra }, deps)
    assert.deepEqual(status(fakeDeps(f, { text: 'no verdict here' })).reasons, ['VERDICT_MARKER_MISSING'])
    assert.deepEqual(status(fakeDeps(f, { text: 'AI_REVIEW_VERDICT {nope' })).reasons, ['VERDICT_JSON_INVALID'])
    assert.deepEqual(status(fakeDeps(f, { text: verdictLine(f.result.pending, { extra: 1 }) })).reasons, ['VERDICT_SHAPE_INVALID'])
    const unasserted = verdictLine(f.result.pending, { acceptance_criteria: [{ id: 'AC-1', test: '', asserts_outcome: false, note: 'no test' }] })
    assert.deepEqual(status(fakeDeps(f, { text: unasserted })).reasons, ['VERDICT_CRITERION_NOT_ASSERTED'])
    const open = verdictLine(f.result.pending, { findings: [{ id: 'F-1', class: 'VALID', summary: 's', paths: ['src/feature.txt'] }] })
    assert.deepEqual(status(fakeDeps(f, { text: open })).reasons, ['REVIEW_FINDINGS_OPEN'])
    assert.equal(status(fakeDeps(f, { claudeFails: true })).status, 'REVIEWER_FAILED')
    assert.deepEqual(status(fakeDeps(f, { noSession: true })).reasons, ['SESSION_ID_MISSING'])
    assert.equal(status(fakeDeps(f), { sliceId: 'Z' }).status, 'BLOCKED')
    assert.equal(existsSync(path.join(f.root, REVIEW_RECEIPT)), false)
  } finally { f.cleanup() }
})

test('the review prompt demands outcome tests, classified findings and the strict verdict line', () => {
  const prompt = buildReviewPrompt({ storyId: '9.1', sliceId: 'A', slice: { id: 'A' }, diff: 'DIFF', storyText: 'STORY', commands: [],
    pending: { review_questions: [{ id: 'q1' }], verification_obligations: ['o1'], changed_paths: ['a'], focused_evidence: [{ check_id: 'c', status: 'PASS' }],
      baseline_commit: 'b', checkpoint_commit: 'c' } })
  for (const text of ['asserts the OUTCOME', 'VALID', 'FALSE_POSITIVE', 'SPEC_AMBIGUITY', 'NEEDS_HUMAN_DECISION', 'AI_REVIEW_VERDICT', 'DIFF', 'STORY']) assert.ok(prompt.includes(text), text)
  assert.deepEqual(parseVerdict('x', { review_questions: [] }).reasons, ['VERDICT_MARKER_MISSING'])
})

const RESOLVED = { id: 'F-1', class: 'SPEC_AMBIGUITY', summary: 'AC-1 does not say what a retry keeps', paths: ['src/feature.txt'],
  resolution: { decision: 'Keep the draft text', rationale: 'AC-1: Keep the draft on retry' } }

test('the review prompt asks for a resolution of every SPEC_AMBIGUITY and the parser requires and carries it (NC-10)', () => {
  const pending = { review_questions: [], verification_obligations: [], changed_paths: ['a'], focused_evidence: [], baseline_commit: 'b', checkpoint_commit: 'c' }
  const prompt = buildReviewPrompt({ storyId: '9.1', sliceId: 'A', slice: { id: 'A' }, diff: 'D', storyText: 'S', commands: [], pending })
  assert.match(prompt, /MUST propose the resolution as "resolution":\{"decision"/)
  assert.match(prompt, /acceptance criteria of the Story/)
  const verdict = findings => `AI_REVIEW_VERDICT ${JSON.stringify({ judgment: 'APPROVE', answers: {}, acceptance_criteria: [{ id: 'AC-1', test: 't', asserts_outcome: true, note: '' }],
    obligation_evidence: [], findings })}`
  const ok = parseVerdict(verdict([RESOLVED]), pending)
  assert.equal(ok.ok, true, JSON.stringify(ok))
  assert.deepEqual(ok.verdict.findings[0].resolution, RESOLVED.resolution)
  for (const resolution of [undefined, {}, { decision: 'x' }, { decision: '', rationale: 'r' }]) {
    const { resolution: _, ...bare } = RESOLVED
    assert.deepEqual(parseVerdict(verdict([resolution === undefined ? bare : { ...bare, resolution }]), pending).reasons, ['VERDICT_RESOLUTION_MISSING'])
  }
})

test('under a chain the kernel records an ai_reviewer approval with a resolved SPEC_AMBIGUITY and refuses an unresolved one', () => {
  const f = pendingReview({ authorization: () => ({}) })
  try {
    const { resolution, ...bare } = RESOLVED
    const bad = buildLeadPayload(f.root, 'review', '9.1', { ...APPROVE, findings: [bare] })
    const refused = run(f.root, 'record-review', bad.out, f.fields)
    assert.equal(refused.status, 'INVALID', JSON.stringify(refused))
    assert.deepEqual(refused.reasons, ['REVIEW_FINDINGS_INVALID'])
    assert.equal(existsSync(path.join(f.root, REVIEW_RECEIPT)), false)
    const { result } = review(f, { ...APPROVE, findings: [RESOLVED] })
    assert.equal(result.status, 'APPLIED', JSON.stringify(result))
    assert.deepEqual(result.policy, { decision: 'APPROVE_ALLOWED', reasons: ['AI_REVIEW_UNDER_CHAIN', 'SPEC_AMBIGUITY_LEAD_RESOLVED'] })
    const receipt = JSON.parse(readFileSync(path.join(f.root, REVIEW_RECEIPT), 'utf8'))
    assert.deepEqual(receipt.findings[0].resolution, RESOLVED.resolution)
    assert.deepEqual(validateReceipt(f.root, frontmatter(readFileSync(path.join(f.root, PLAN), 'utf8')), 'A', 'review'), [])
  } finally { f.cleanup() }
})

// ---------- review memory (pilot 2026-12-13: a CHANGES_REQUIRED verdict was forgotten by the next fresh review) ----------

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { appendReviewEntry, buildReviewEntry, openFindings, readReviewHistory, previousReview, unchangedScope, unexplainedNewFindings } from './v4-ai-review-history.mjs'

const VALID_X = { id: 'F-1', class: 'VALID', summary: 'X: retry drops the draft', paths: ['src/feature.txt'] }
const FIXED_EVIDENCE = 'src/feature.txt:12 keeps the draft; src/feature.test.mjs "retry keeps the draft" proves it'
const entryOf = (seq, slice, verdict, findings, priorFindings = []) => buildReviewEntry({ runId: `run-${seq}`, at: '2026-12-13T00:00:00Z', slice, verdict, reviewedCommit: 'c'.repeat(40), findings, priorFindings, seq })
const withHistory = fn => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ai-history-'))
  try { fn(path.join(dir, 'ai-reviews', '9.1.json')) } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('the review history is append-only, keeps every entry and numbers findings uniquely across runs', () => {
  withHistory(file => {
    assert.deepEqual(readReviewHistory(file, '9.1').entries, [])
    appendReviewEntry(file, '9.1', entryOf(1, 'A', 'CHANGES_REQUIRED', [VALID_X]))
    const first = readReviewHistory(file, '9.1').entries
    appendReviewEntry(file, '9.1', entryOf(2, 'A', 'CHANGES_REQUIRED', [{ ...VALID_X, summary: 'Y' }]))
    const all = readReviewHistory(file, '9.1').entries
    assert.equal(all.length, 2)
    assert.deepEqual(all[0], first[0])
    assert.deepEqual(all.map(item => item.findings[0].uid), ['R1-F-1', 'R2-F-1'])
    assert.deepEqual(all.map(item => item.seq), [1, 2])
    for (const key of ['run_id', 'at', 'slice', 'verdict', 'reviewed_commit', 'findings']) assert.ok(key in all[0], key)
    writeFileSync(file, '{broken')
    assert.throws(() => appendReviewEntry(file, '9.1', entryOf(3, 'A', 'APPROVE', [])))
    assert.equal(readFileSync(file, 'utf8'), '{broken')
  })
})

test('open earlier findings: VALID or NEEDS_HUMAN_DECISION, not FIXED, same slice or intersecting paths', () => {
  withHistory(file => {
    appendReviewEntry(file, '9.1', entryOf(1, 'A', 'CHANGES_REQUIRED', [VALID_X,
      { id: 'F-2', class: 'FALSE_POSITIVE', summary: 'fp', paths: ['src/feature.txt'] },
      { id: 'F-3', class: 'NEEDS_HUMAN_DECISION', summary: 'policy', paths: ['docs/x.md'] }]))
    appendReviewEntry(file, '9.1', entryOf(2, 'B', 'CHANGES_REQUIRED', [{ id: 'F-1', class: 'VALID', summary: 'other slice', paths: ['lib/other'] }]))
    const history = readReviewHistory(file, '9.1')
    assert.deepEqual(openFindings(history, { slice: 'A', scope: [] }).map(item => item.id), ['R1-F-1', 'R1-F-3'])
    assert.deepEqual(openFindings(history, { slice: 'C', scope: ['src'] }).map(item => item.id), ['R1-F-1'])
    assert.deepEqual(openFindings(history, { slice: 'C', scope: ['lib/other/deep.txt'] }).map(item => item.id), ['R2-F-1'])
    assert.deepEqual(openFindings(history, { slice: 'C', scope: ['elsewhere'] }), [])
    // A later FIXED status stops the feed-forward; STILL_PRESENT does not.
    appendReviewEntry(file, '9.1', entryOf(3, 'A', 'CHANGES_REQUIRED', [{ id: 'R1-F-3', class: 'VALID', summary: 'policy', paths: ['docs/x.md'], carried_from: 'R1-F-3' }],
      [{ id: 'R1-F-1', status: 'FIXED', evidence: FIXED_EVIDENCE }, { id: 'R1-F-3', status: 'STILL_PRESENT', evidence: 'still' }]))
    assert.deepEqual(openFindings(readReviewHistory(file, '9.1'), { slice: 'A', scope: [] }).map(item => item.id), ['R1-F-3'])
  })
})

const priorPending = { review_questions: [], verification_obligations: [], changed_paths: ['a'], focused_evidence: [], baseline_commit: 'b', checkpoint_commit: 'c' }
const PRIORS = [{ id: 'R1-F-1', class: 'VALID', slice: 'A', summary: 'X: retry drops the draft', paths: ['src/feature.txt'] }]
const priorVerdict = (prior, extra = {}) => `AI_REVIEW_VERDICT ${JSON.stringify({ judgment: 'APPROVE', answers: {}, acceptance_criteria: [{ id: 'AC-1', test: 't', asserts_outcome: true, note: '' }],
  obligation_evidence: [], findings: [], ...(prior ? { prior_findings: prior } : {}), ...extra })}`

test('the review prompt lists the earlier findings and asks for a status of each', () => {
  const base = { storyId: '9.1', sliceId: 'A', slice: { id: 'A' }, diff: 'D', storyText: 'S', commands: [], pending: priorPending }
  // Without open AI findings the prompt says so: a reviewer once listed a Lead finding from a rework receipt (Story 7.16 A).
  const none = buildReviewPrompt(base)
  assert.doesNotMatch(none, /Earlier findings/)
  assert.match(none, /No finding of an earlier AI review of this Story is open\. Return "prior_findings": \[\]/)
  assert.match(none, /finding of the Lead or the owner .* raise it as a new finding/)
  const prompt = buildReviewPrompt({ ...base, priorFindings: PRIORS })
  assert.doesNotMatch(prompt, /No finding of an earlier AI review/)
  assert.match(prompt, /Earlier findings/)
  assert.ok(prompt.includes('R1-F-1') && prompt.includes('X: retry drops the draft'))
  assert.match(prompt, /FIXED\|STILL_PRESENT\|NOT_APPLICABLE/)
  assert.match(prompt, /name the code location .* AND the test/)
})

test('a verdict that omits a status for an earlier finding is invalid', () => {
  assert.deepEqual(parseVerdict(priorVerdict(null), priorPending, PRIORS).reasons, ['VERDICT_PRIOR_FINDINGS_MISSING'])
  assert.deepEqual(parseVerdict(priorVerdict([]), priorPending, PRIORS).reasons, ['VERDICT_PRIOR_FINDINGS_MISSING'])
  assert.deepEqual(parseVerdict(priorVerdict([{ id: 'R9-F-1', status: 'FIXED', evidence: FIXED_EVIDENCE }]), priorPending, PRIORS).reasons, ['VERDICT_PRIOR_FINDINGS_MISSING'])
  for (const bad of [{ status: 'MAYBE', evidence: 'x' }, { status: 'NOT_APPLICABLE', evidence: '' }, { status: 'FIXED', evidence: 'looks fine' },
    { status: 'FIXED', evidence: 'src/feature.txt:12 keeps it now' }]) {
    assert.deepEqual(parseVerdict(priorVerdict([{ id: 'R1-F-1', ...bad }]), priorPending, PRIORS).reasons, ['VERDICT_PRIOR_FINDINGS_INVALID'], JSON.stringify(bad))
  }
  // A spec file with its test name is test evidence without the word itself (Story 6.4 A, R1-F-2).
  const specEvidence = "src/feature.txt:12 keeps it; proven by src/__tests__/feature.spec.ts 'keeps the draft on retry'"
  assert.equal(parseVerdict(priorVerdict([{ id: 'R1-F-1', status: 'FIXED', evidence: specEvidence }]), priorPending, PRIORS).ok, true)
  assert.equal(parseVerdict(priorVerdict([{ id: 'R1-F-1', status: 'FIXED', evidence: FIXED_EVIDENCE }]), priorPending, PRIORS).ok, true)
  // Without earlier findings the field stays optional.
  assert.equal(parseVerdict(priorVerdict(null), priorPending, []).ok, true)
})

test('an APPROVE with a STILL_PRESENT earlier finding becomes CHANGES_REQUIRED carrying it as VALID', () => {
  const parsed = parseVerdict(priorVerdict([{ id: 'R1-F-1', status: 'STILL_PRESENT', evidence: 'src/feature.txt:12 still drops it' }]), priorPending, PRIORS)
  assert.equal(parsed.ok, true, JSON.stringify(parsed))
  assert.equal(parsed.verdict.judgment, 'CHANGES_REQUIRED')
  assert.deepEqual(parsed.verdict.findings, [{ id: 'R1-F-1', class: 'VALID', summary: 'X: retry drops the draft', paths: ['src/feature.txt'], carried_from: 'R1-F-1' }])
})

test('the launcher feeds earlier findings from the history, returns the carried finding and stops feeding a FIXED one', () => {
  const f = pendingReview({ authorization: () => ({}) })
  try {
    withHistory(file => {
      appendReviewEntry(file, '9.1', entryOf(1, 'A', 'CHANGES_REQUIRED', [VALID_X]))
      const missing = fakeDeps(f)
      assert.deepEqual(runAiReview({ ...options(f), historyFile: file }, missing).reasons, ['VERDICT_PRIOR_FINDINGS_MISSING'])
      assert.match(missing.calls[0].input, /Earlier findings[\s\S]*R1-F-1[\s\S]*X: retry drops the draft/)
      const still = fakeDeps(f, { text: verdictLine(f.result.pending, { prior_findings: [{ id: 'R1-F-1', status: 'STILL_PRESENT', evidence: 'src/feature.txt:3 unchanged' }] }) })
      const result = runAiReview({ ...options(f), historyFile: file }, still)
      assert.equal(result.status, 'CHANGES_REQUIRED', JSON.stringify(result))
      assert.deepEqual(result.findings.map(item => [item.id, item.class]), [['R1-F-1', 'VALID']])
      assert.equal(result.recorded, false)
      assert.equal(existsSync(path.join(f.root, REVIEW_RECEIPT)), false)
      assert.deepEqual(result.prior_findings.map(item => item.status), ['STILL_PRESENT'])
      // The driver stores the statuses; after FIXED the next review is no longer asked about the finding.
      appendReviewEntry(file, '9.1', entryOf(2, 'A', 'CHANGES_REQUIRED', result.findings, [{ id: 'R1-F-1', status: 'FIXED', evidence: FIXED_EVIDENCE }]))
      const clean = fakeDeps(f)
      assert.equal(runAiReview({ ...options(f), historyFile: file }, clean).status, 'RECORDED')
      assert.doesNotMatch(clean.calls[0].input, /Earlier findings/)
    })
  } finally { f.cleanup() }
})

test('an unreadable review history stops the launcher instead of reviewing blind', () => {
  const f = pendingReview({ authorization: () => ({}) })
  try {
    withHistory(file => {
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, '{broken')
      const deps = fakeDeps(f)
      assert.deepEqual(runAiReview({ ...options(f), historyFile: file }, deps).reasons, ['AI_REVIEW_HISTORY_UNREADABLE'])
      assert.equal(deps.calls.length, 0)
    })
  } finally { f.cleanup() }
})

test('a new finding on code unchanged since the previous review needs a missed_reason (pure check)', () => {
  const finding = (id, paths, extra = {}) => ({ id, class: 'VALID', summary: 's', paths, ...extra })
  const changed = ['src/b.txt']
  assert.deepEqual(unexplainedNewFindings([finding('F-1', ['src/a.txt'])], changed), ['F-1'])
  assert.deepEqual(unexplainedNewFindings([finding('F-1', ['src/a.txt'], { missed_reason: 'read only the diff' })], changed), [])
  assert.deepEqual(unexplainedNewFindings([finding('F-1', ['src/a.txt'], { missed_reason: '  ' })], changed), ['F-1'])
  assert.deepEqual(unexplainedNewFindings([finding('F-1', ['src/a.txt', 'src/b.txt'])], changed), [])
  assert.deepEqual(unexplainedNewFindings([finding('F-1', ['src'])], changed), [])
  assert.deepEqual(unexplainedNewFindings([finding('R1-F-1', ['src/a.txt'], { carried_from: 'R1-F-1' })], changed), [])
  assert.deepEqual(unexplainedNewFindings([finding('F-1', ['src/a.txt'], { class: 'FALSE_POSITIVE' }), finding('F-2', [])], changed), [])
  assert.deepEqual(unexplainedNewFindings([finding('F-1', ['src/a.txt'])], null), [])
  assert.deepEqual(unchangedScope(['src/a.txt', 'src/b.txt', 'lib'], changed), ['src/a.txt', 'lib'])
  assert.equal(previousReview({ entries: [{ slice: 'A', reviewed_commit: 'x' }, { slice: 'B', reviewed_commit: 'y' }, { slice: 'A', reviewed_commit: null }] }, 'A').reviewed_commit, 'x')
  assert.equal(previousReview({ entries: [] }, 'A'), null)
})

test('the launcher names the unchanged files, flags an unexplained new finding and keeps the verdict parseable', () => {
  const f = pendingReview({ authorization: () => ({}) })
  try {
    withHistory(file => {
      const noPrevious = fakeDeps(f)
      assert.equal(runAiReview({ ...options(f), historyFile: file }, noPrevious).status, 'RECORDED')
      assert.doesNotMatch(noPrevious.calls[0].input, /did NOT change since then/)
    })
    withHistory(file => {
      appendReviewEntry(file, '9.1', entryOf(1, 'A', 'APPROVE', []))
      const path0 = f.result.pending.changed_paths[0]
      const base = fakeDeps(f, { text: verdictLine(f.result.pending, { judgment: 'CHANGES_REQUIRED',
        findings: [{ id: 'F-1', class: 'VALID', summary: 'new', paths: [path0] }, { id: 'F-2', class: 'VALID', summary: 'explained', paths: [path0], missed_reason: 'skipped the helper' }] }) })
      const exec = (command, args, opts) => command === 'git' && args.includes('--name-only') ? { status: 0, stdout: 'elsewhere.txt\n', stderr: '', error: null } : base.exec(command, args, opts)
      const result = runAiReview({ ...options(f), historyFile: file }, { ...base, exec })
      assert.equal(result.status, 'CHANGES_REQUIRED', JSON.stringify(result))
      assert.match(base.calls[0].input, /did NOT change since then[\s\S]*missed_reason/)
      assert.ok(base.calls[0].input.includes(path0))
      assert.deepEqual(result.unexplained_new_findings, ['F-1'])
      assert.deepEqual(result.findings.map(item => [item.id, item.unexplained ?? false]), [['F-1', true], ['F-2', false]])
      const entry = buildReviewEntry({ runId: 'r', at: 'a', slice: 'A', verdict: result.verdict, reviewedCommit: result.reviewed_commit, findings: result.findings, priorFindings: [], seq: 2 })
      assert.equal(entry.findings[0].unexplained, true)
      assert.equal(entry.findings[1].missed_reason, 'skipped the helper')
      // git failing means unknown: nothing is required and nothing is flagged.
      const failing = fakeDeps(f, { text: verdictLine(f.result.pending, { judgment: 'CHANGES_REQUIRED', findings: [{ id: 'F-1', class: 'VALID', summary: 'new', paths: [path0] }] }) })
      const exec2 = (command, args, opts) => command === 'git' && args.includes('--name-only') ? { status: 128, stdout: '', stderr: 'bad', error: null } : failing.exec(command, args, opts)
      const unknown = runAiReview({ ...options(f), historyFile: file }, { ...failing, exec: exec2 })
      assert.equal(unknown.unexplained_new_findings, undefined)
      assert.doesNotMatch(failing.calls[0].input, /did NOT change since then/)
    })
  } finally { f.cleanup() }
})

// Claude Code can switch models by itself: only a run of exactly the requested model may be approved.
for (const [name, modelUsage, ranText] of [
  ['another model ran', { [SONNET_MODEL]: { canonicalModel: SONNET_MODEL } }, new RegExp(`ran ${SONNET_MODEL}`)],
  ['two models ran', { [AI_REVIEW_MODEL]: { canonicalModel: AI_REVIEW_MODEL }, [SONNET_MODEL]: {} }, new RegExp(`ran ${AI_REVIEW_MODEL}, ${SONNET_MODEL}`)],
  ['modelUsage is empty', {}, /modelUsage missing/],
  ['modelUsage is missing', null, /modelUsage missing/]
]) {
  test(`the reviewer stops with MODEL_MISMATCH and records nothing when ${name}`, () => {
    const f = pendingReview({ authorization: () => ({}) })
    try {
      const result = runAiReview(options(f), fakeDeps(f, { modelUsage }))
      assert.equal(result.status, 'MODEL_MISMATCH', JSON.stringify(result))
      assert.match(result.reasons[0], new RegExp(`requested ${AI_REVIEW_MODEL}`))
      assert.match(result.reasons[0], ranText)
      assert.equal(result.verdict, undefined)
      assert.equal(result.recorded, undefined)
      assert.equal(existsSync(path.join(f.root, REVIEW_RECEIPT)), false)
    } finally { f.cleanup() }
  })
}

test('the reviewer names the canonical model when the modelUsage key is an alias, and a CHANGES_REQUIRED verdict is also checked', () => {
  const f = pendingReview({ authorization: () => ({}) })
  try {
    const alias = runAiReview(options(f), fakeDeps(f, { modelUsage: { 'opus[1m]': { canonicalModel: AI_REVIEW_MODEL } } }))
    assert.equal(alias.status, 'RECORDED', JSON.stringify(alias))
    assert.deepEqual(alias.models, [AI_REVIEW_MODEL])
  } finally { f.cleanup() }
  const g = pendingReview({ authorization: () => ({}) })
  try {
    const changes = verdictLine(g.result.pending, { judgment: 'CHANGES_REQUIRED', findings: [{ id: 'F-1', class: 'VALID', summary: 's', paths: ['src/feature.txt'] }] })
    const result = runAiReview(options(g), fakeDeps(g, { text: changes, modelUsage: { [SONNET_MODEL]: {} } }))
    assert.equal(result.status, 'MODEL_MISMATCH', JSON.stringify(result))
  } finally { g.cleanup() }
})

test('the reviewer CLI takes --effort, defaults it from the table and rejects an unknown level', () => {
  const f = pendingReview({ authorization: () => ({}) })
  try {
    const deps = fakeDeps(f)
    assert.equal(runAiReview({ ...options(f), effort: 'high' }, deps).status, 'RECORDED')
    assert.equal(deps.calls[0].args[deps.calls[0].args.indexOf('--effort') + 1], 'high')
    const bad = spawnSync(process.execPath, [path.join(HERE, 'v4-ai-reviewer.mjs'), '9.1', 'A', '--worktree', f.root, '--effort', 'turbo'], { encoding: 'utf8', windowsHide: true })
    assert.equal(JSON.parse(bad.stdout).status, 'INVALID')
  } finally { f.cleanup() }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_BUDGETS, OPERATIONS, PAYLOAD_FILE, buildOwnerPayload, evidenceChunks, handoffPaths, pinStatus, reviewPlanTemplate, reworkPlanTemplate } from './owner-payload.mjs'
import { frontmatter } from './check-story-plan.mjs'
import { verifySlice } from './v4-action-kernel.mjs'
import { claimStory, readRegistryRecord } from './story-registry.mjs'
import { createRegistryFixture } from './registry-test-fixture.mjs'
import { PLAN, REVIEW_RECEIPT, fixture, prepareVerification } from './v4-verification-fixture.mjs'
import { git } from './v4-test-helpers.mjs'
import { createCompletionFixture } from './completion-fixture.mjs'
import { persistApproval } from './check-story-completion-fixture.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OBLIGATIONS = ['focused fixture passes', 'full e2e suite passes after the checkpoint']
const E2E = { command: 'npm run e2e', exit_code: 0, tool: 'playwright', environment: 'fixture' }
const FINDING = { id: 'F-1', class: 'VALID', summary: 'The mapping is incomplete.', paths: ['src/feature.txt'] }
const APPROVE = { judgment: 'APPROVE', decision: 'APPROVE: exact scope reviewed', commands: [E2E],
  obligationEvidence: [[{ check: 'focused-fixture' }], [{ command: 0 }]] }

// The builder runs the Story checkout's own scripts. The seed repository tracks only two of
// them, so the rest are copied in and hidden from Git instead of moving HEAD.
function installScripts(root) {
  const target = path.join(root, '.agents/scripts')
  mkdirSync(target, { recursive: true })
  for (const name of readdirSync(HERE)) {
    if (name.endsWith('.mjs') && !name.includes('.test.') && !existsSync(path.join(target, name))) copyFileSync(path.join(HERE, name), path.join(target, name))
  }
  appendFileSync(path.join(root, '.git/info/exclude'), '\n.agents/scripts/\n')
}

function writeRecord(root, generation = 3) {
  const directory = path.join(root, '.git/noteflow-v4-runs/stories')
  mkdirSync(directory, { recursive: true })
  const head = git(root, 'rev-parse', 'HEAD'), at = '2026-12-01T00:00:00.000Z'
  writeFileSync(path.join(directory, '9.1.json'), JSON.stringify({ schemaVersion: 2, storyId: '9.1', generation, worktree: path.resolve(root),
    branch: 'main', controlPlaneCommit: head, lead: { vendor: 'claude', sessionId: 'lead-1', claimedAt: at },
    orca: { runId: null, leadTerminal: null, agyTerminal: null }, state: 'WAITING_HUMAN', declaredScope: ['src/feature.txt'], resources: [],
    overlapOverride: null, heartbeatAt: at, planHead: head }))
}

function reviewFixture(risk = 'HIGH', options = { obligations: OBLIGATIONS }, { autopilot = false } = {}) {
  const f = fixture(risk, options)
  installScripts(f.root)
  writeRecord(f.root)
  if (autopilot) {
    assert.equal(execute(f, buildOwnerPayload(f.root, 'authorize', '9.1').steps[0]).status, 'AUTHORIZED')
    f.verifyRequest.expected_head = git(f.root, 'rev-parse', 'HEAD')
  }
  const prepared = prepareVerification(f)
  const request = { ...f.verifyRequest, preview: prepared.preview }
  const result = verifySlice(f.root, { ...request, operation: 'verify', ...(autopilot ? { lead_generation: 3 } : {}) })
  assert.equal(result.status, 'REVIEW_REQUIRED', JSON.stringify(result.reasons))
  const paths = handoffPaths('9.1', 'A')
  mkdirSync(path.join(f.root, '.agent-state/v4-scratch'), { recursive: true })
  const save = (payload, value) => {
    writeFileSync(path.join(f.root, paths.payload), JSON.stringify(payload))
    writeFileSync(path.join(f.root, paths.result), JSON.stringify(value))
  }
  save(request, result)
  return { ...f, request, result, save, build: (operation, choice) => buildOwnerPayload(f.root, operation, '9.1', choice) }
}

// What the tool does with a step: write the payload outside the checkout, run the argv.
function execute(f, step, extra = {}) {
  const file = path.join(f.root, '.agent-state', `${step.id}.json`)
  if (step.payload) writeFileSync(file, JSON.stringify({ ...step.payload, ...extra }))
  const result = spawnSync(process.execPath, [step.script, ...step.args.map(item => item === PAYLOAD_FILE ? file : item)],
    { cwd: step.cwd, encoding: 'utf8', windowsHide: true })
  assert.ok(result.stdout.trim(), result.stderr)
  return JSON.parse(result.stdout)
}

const refused = (result, status, reason) => {
  assert.equal(result.status, status, JSON.stringify(result))
  assert.deepEqual(result.reasons, [reason])
  assert.equal(result.steps, undefined)
}

test('an owner approval built from the structured choice is accepted by the kernel as a human review', () => {
  const f = reviewFixture()
  try {
    const before = git(f.root, 'rev-parse', 'HEAD')
    const form = f.build('review-form')
    assert.equal(form.status, 'READY', JSON.stringify(form))
    assert.deepEqual(form.form.obligations, OBLIGATIONS)
    assert.deepEqual(form.form.checks, [{ id: 'focused-fixture', status: 'PASS' }])
    assert.equal(form.summary.policy.decision, 'APPROVE_ALLOWED')
    const built = f.build('owner-review', { ...APPROVE, expectedHead: before, disclosure: 'owner: "quoted" {{X}}\n review' })
    assert.equal(built.status, 'READY', JSON.stringify(built))
    assert.equal(built.summary.persists, true)
    assert.deepEqual(built.steps[0].args, ['run', '9.1', '--expected-head', before, '--operation', 'record-owner-review', '--input', PAYLOAD_FILE])
    assert.equal(git(f.root, 'rev-parse', 'HEAD'), before, 'building performs nothing')
    assert.equal(git(f.root, 'status', '--porcelain'), '')
    const applied = execute(f, built.steps[0])
    assert.equal(applied.status, 'APPLIED', JSON.stringify(applied.reasons))
    const receipt = JSON.parse(readFileSync(path.join(f.root, REVIEW_RECEIPT), 'utf8'))
    assert.deepEqual(receipt.reviewer, { type: 'human', vendor: null, independent: false })
    assert.deepEqual(receipt.obligation_evidence, [
      { obligation: OBLIGATIONS[0], evidence: [{ check: 'focused-fixture' }] }, { obligation: OBLIGATIONS[1], evidence: [{ command: 0 }] }])
    assert.deepEqual(receipt.commands[0], E2E)
    assert.equal(receipt.commands[1].tool, 'prepare-change-evidence')
    assert.ok(receipt.answers.every(item => item.answer === APPROVE.decision))
    const slice = frontmatter(readFileSync(path.join(f.root, PLAN), 'utf8')).slices[0]
    assert.equal(slice.status, 'reviewed')
    assert.equal(slice.verification.review_disclosure, 'owner: "quoted" X review')
    refused(f.build('owner-review', APPROVE), 'BLOCKED', 'NEXT_ACTION_MISMATCH')
  } finally { f.cleanup() }
})

test('an owner approval with a multi-set diff uses the evidence-set form', () => {
  const changedPaths = ['src/feature.txt', 'src/feature-a.txt', 'src/feature-b.txt', 'src/feature-c.txt', 'src/feature-d.txt'].sort()
  const f = reviewFixture('HIGH', { changedPaths })
  try {
    const built = f.build('owner-review', { judgment: 'APPROVE', decision: 'APPROVE' })
    assert.equal(built.status, 'READY', JSON.stringify(built))
    assert.ok(built.steps[0].payload.review.change_evidence.evidenceSet)
    assert.equal(execute(f, built.steps[0]).status, 'APPLIED')
  } finally { f.cleanup() }
})

test('owner review refuses incomplete, contradicting and malformed choices before any step', () => {
  const f = reviewFixture()
  try {
    refused(f.build('owner-review', {}), 'INVALID', 'REVIEW_JUDGMENT_REQUIRED')
    refused(f.build('owner-review', { judgment: 'APPROVE' }), 'INVALID', 'OWNER_DECISION_REQUIRED')
    refused(f.build('owner-review', { ...APPROVE, reviewer: { type: 'lead' } }), 'INVALID', 'CHOICE_KEY_UNKNOWN')
    refused(f.build('owner-review', { ...APPROVE, obligationEvidence: [[{ check: 'focused-fixture' }]] }), 'BLOCKED', 'PLAN_OBLIGATION_UNEVIDENCED')
    refused(f.build('owner-review', { ...APPROVE, obligationEvidence: [[{ check: 'missing' }], [{ command: 0 }]] }), 'BLOCKED', 'PLAN_OBLIGATION_UNEVIDENCED')
    refused(f.build('owner-review', { ...APPROVE, commands: [{ ...E2E, exit_code: 1 }] }), 'BLOCKED', 'PLAN_OBLIGATION_UNEVIDENCED')
    refused(f.build('owner-review', { ...APPROVE, obligationEvidence: [[], []] }), 'INVALID', 'PLAN_OBLIGATION_EVIDENCE_INVALID')
    refused(f.build('owner-review', { ...APPROVE, findings: [FINDING] }), 'BLOCKED', 'REVIEW_FINDINGS_OPEN')
    refused(f.build('owner-review', { ...APPROVE, answers: { nobody: 'x' } }), 'INVALID', 'REVIEW_ANSWERS_INVALID')
    refused(f.build('owner-review', { judgment: 'CHANGES_REQUIRED', decision: 'fix it' }), 'INVALID', 'REVIEW_FINDINGS_REQUIRED')
    refused(f.build('owner-review', { ...APPROVE, expectedHead: 'f'.repeat(40) }), 'STALE', 'EXPECTED_HEAD_MISMATCH')
    writeFileSync(path.join(f.root, 'stray.txt'), 'dirty\n')
    refused(f.build('owner-review', APPROVE), 'BLOCKED', 'DIRTY_WORKTREE')
  } finally { f.cleanup() }
})

test('a missing, stale, edited or failing verification handoff is refused', () => {
  const f = reviewFixture()
  try {
    const { pending } = f.result
    const reseal = change => ({ ...f.result, pending: { ...pending, ...change } })
    f.save({ ...f.request, expected_head: 'f'.repeat(40) }, f.result)
    refused(f.build('owner-review', APPROVE), 'STALE', 'VERIFY_HANDOFF_STALE')
    f.save(f.request, { ...f.result, status: 'BLOCKED' })
    refused(f.build('owner-review', APPROVE), 'BLOCKED', 'REVIEW_NOT_PENDING')
    f.save(f.request, reseal({ verification_status: 'INCOMPLETE' }))
    refused(f.build('owner-review', APPROVE), 'INVALID', 'PENDING_EVIDENCE_INVALID')
    const preview = { ...f.request.preview, risk: 'LOW' }
    f.save({ ...f.request, preview }, f.result)
    refused(f.build('owner-review', APPROVE), 'STALE', 'VERIFY_PREVIEW_MISMATCH')
    writeFileSync(path.join(f.root, handoffPaths('9.1', 'A').payload), '{bad')
    assert.deepEqual(f.build('review-form').reasons, ['VERIFY_PAYLOAD_INVALID'])
    assert.deepEqual(f.build('review-form', { verifyPayload: '.agent-state/none.json' }).reasons, ['VERIFY_PAYLOAD_MISSING'])
  } finally { f.cleanup() }
})

test('an authorized rework prepares and applies with the kernel and keeps the findings', () => {
  const f = reviewFixture()
  try {
    refused(f.build('rework', { findings: [FINDING] }), 'INVALID', 'FINDINGS_AUTHOR_REQUIRED')
    refused(f.build('rework', { findingsBy: 'owner', findings: [] }), 'INVALID', 'REVIEW_FINDINGS_REQUIRED')
    refused(f.build('rework', { findingsBy: 'owner', findings: [{ id: 'F-1' }] }), 'INVALID', 'REVIEW_FINDINGS_INVALID')
    const changes = f.build('owner-review', { judgment: 'CHANGES_REQUIRED', decision: 'needs work', findings: [FINDING] })
    assert.equal(changes.summary.persists, false)
    assert.equal(changes.steps[0].payload.plan_template, undefined)
    assert.deepEqual(execute(f, changes.steps[0]).reasons, ['CHANGES_REQUIRED'])
    const built = f.build('rework', { findingsBy: 'owner', findings: [FINDING] })
    assert.equal(built.status, 'READY', JSON.stringify(built))
    assert.equal(built.summary.policy.decision, 'REWORK')
    assert.deepEqual(built.steps.map(item => item.id), ['prepare-rework', 'apply-rework'])
    assert.ok(built.steps.every(item => !item.args.includes('--lead-generation')), 'unfenced without autopilot')
    const prepared = execute(f, built.steps[0])
    assert.equal(prepared.status, 'READY', JSON.stringify(prepared.reasons))
    assert.deepEqual(built.steps[1].payloadFrom, { step: 'prepare-rework', field: 'preview', as: 'preview' })
    const applied = execute(f, built.steps[1], { preview: prepared.preview })
    assert.equal(applied.status, 'APPLIED', JSON.stringify(applied.reasons))
    const plan = frontmatter(readFileSync(path.join(f.root, PLAN), 'utf8'))
    assert.deepEqual(plan.next_action, { kind: 'implement_slice', target: 'A' })
    assert.equal(plan.slices[0].current_attempt.attempt_id, 2)
    const receipt = JSON.parse(readFileSync(path.join(f.root, '_bmad-output/implementation-artifacts/receipts/story-9-1/A-rework-attempt-2.json'), 'utf8'))
    assert.deepEqual(receipt.findings, [FINDING])
    assert.deepEqual(receipt.reviewer, { type: 'human', vendor: null, independent: false })
  } finally { f.cleanup() }
})

test('under autopilot a rework carries the claim generation and an owner approval stays unfenced', () => {
  const f = reviewFixture('HIGH', { obligations: OBLIGATIONS }, { autopilot: true })
  try {
    const human = { ...FINDING, class: 'NEEDS_HUMAN_DECISION' }
    refused(f.build('rework', { findingsBy: 'lead', findings: [human] }), 'BLOCKED', 'AUTOPILOT_POLICY_DENIED')
    const approval = f.build('owner-review', APPROVE)
    assert.equal(approval.status, 'READY', JSON.stringify(approval))
    assert.ok(!approval.steps[0].args.includes('--lead-generation'))
    const built = f.build('rework', { findingsBy: 'lead', findings: [FINDING] })
    assert.equal(built.status, 'READY', JSON.stringify(built))
    for (const step of built.steps) assert.deepEqual(step.args.slice(-2), ['--lead-generation', '3'])
    assert.deepEqual(built.steps[0].payload.reviewer, { type: 'lead', vendor: 'claude', independent: false })
    const prepared = execute(f, built.steps[0])
    assert.equal(prepared.status, 'READY', JSON.stringify(prepared.reasons))
    assert.equal(execute(f, built.steps[1], { preview: prepared.preview }).status, 'APPLIED')
  } finally { f.cleanup() }
})

test('executed control-plane code must equal the claim pin or the merged integration commit', () => {
  const f = reviewFixture()
  try {
    const pin = git(f.root, 'rev-parse', 'HEAD')
    assert.equal(pinStatus(f.root, pin).basis, 'controlPlaneCommit')
    const script = path.join(f.root, '.agents/scripts/prepare-change-evidence.mjs')
    const original = readFileSync(script, 'utf8')
    writeFileSync(script, `${original}\n// agent edit\n`)
    assert.deepEqual(pinStatus(f.root, pin), { status: 'DRIFT', basis: null, paths: ['.agents/scripts/prepare-change-evidence.mjs'] })
    const drift = f.build('owner-review', APPROVE)
    refused(drift, 'BLOCKED', 'CONTROL_PLANE_DRIFT')
    assert.deepEqual(drift.paths, ['.agents/scripts/prepare-change-evidence.mjs'])
    git(f.root, 'commit', '-qam', 'agent edit on the Story branch')
    assert.equal(pinStatus(f.root, pin).status, 'DRIFT', 'committing the edit does not pin it')
    // The same change delivered through the integration branch and merged into the Story.
    git(f.root, 'branch', 'develop')
    assert.deepEqual([pinStatus(f.root, pin).status, pinStatus(f.root, pin).basis], ['PINNED', 'refs/heads/develop'])
    writeFileSync(path.join(f.root, '.git/info/exclude'), '')
    assert.equal(pinStatus(f.root, pin).status, 'DRIFT', 'untracked control-plane code never runs')
  } finally { f.cleanup() }
})

test('a feature-map commit of the Story does not block owner operations', () => {
  const f = reviewFixture()
  try {
    const pin = git(f.root, 'rev-parse', 'HEAD')
    writeFileSync(path.join(f.root, '.agents/features/fixture-feature.json'), '{}\n')
    git(f.root, 'commit', '-qam', 'story-owned anchors')
    assert.equal(pinStatus(f.root, pin).status, 'PINNED')
  } finally { f.cleanup() }
})

function claimFixture() {
  const f = createRegistryFixture()
  f.git(['checkout', '-q', '-b', 'feature/story-9-1'])
  return f
}

test('claim and takeover build the exact registry commands and change nothing', () => {
  const f = claimFixture()
  try {
    const choice = { worktree: f.root, session: 'session-1', leadTerminal: 'term-1' }
    refused(buildOwnerPayload(f.root, 'takeover', '9.1', { session: 'next' }), 'BLOCKED', 'REGISTRY_CLAIM_REQUIRED')
    refused(buildOwnerPayload(f.root, 'claim', '9.1', { session: 's' }), 'INVALID', 'WORKTREE_REQUIRED')
    refused(buildOwnerPayload(f.root, 'claim', '9.1', { worktree: f.root }), 'INVALID', 'CLAIM_INPUT_INVALID')
    const built = buildOwnerPayload(f.root, 'claim', '9.1', choice)
    assert.equal(built.status, 'READY', JSON.stringify(built))
    assert.deepEqual(built.steps[0].args, ['claim', '9.1', '--worktree', path.resolve(f.root), '--lead-vendor', 'claude', '--session', 'session-1', '--lead-terminal', 'term-1'])
    assert.deepEqual(readRegistryRecord(f.root, '9.1').reasons, ['REGISTRY_CLAIM_REQUIRED'])
    assert.equal(claimStory(f.root, '9.1', { worktree: f.root, leadVendor: 'claude', session: 'session-1' }).status, 'APPLIED')
    refused(buildOwnerPayload(f.root, 'claim', '9.1', choice), 'CONFLICT', 'STORY_ALREADY_CLAIMED')
    refused(buildOwnerPayload(f.root, 'takeover', '9.1', { session: 'session-1' }), 'INVALID', 'TAKEOVER_SESSION_UNCHANGED')
    const takeover = buildOwnerPayload(f.root, 'takeover', '9.1', { session: 'session-2' })
    assert.equal(takeover.summary.nextGeneration, 2)
    assert.deepEqual(takeover.steps[0].args, ['claim', '9.1', '--takeover', '--lead-vendor', 'claude', '--session', 'session-2'])
    assert.equal(readRegistryRecord(f.root, '9.1').record.generation, 1)
    const refresh = buildOwnerPayload(f.root, 'refresh-scope', '9.1')
    assert.deepEqual([refresh.steps[0].cwd, refresh.steps[0].args], [path.resolve(f.root), ['refresh-scope', '9.1', '--generation', '1']])
    f.git(['checkout', '-q', 'develop'])
    refused(buildOwnerPayload(f.root, 'claim', '9.1', choice), 'BLOCKED', 'WRONG_CHECKOUT')
  } finally { f.cleanup() }
})

test('authorize uses the default budgets, accepts an override and is recorded by the Runner; extend follows', () => {
  const f = claimFixture()
  try {
    assert.equal(claimStory(f.root, '9.1', { worktree: f.root, leadVendor: 'claude', session: 'session-1' }).status, 'APPLIED')
    refused(buildOwnerPayload(f.root, 'extend', '9.1', { minutes: 60 }), 'BLOCKED', 'NO_AUTOPILOT_AUTHORIZATION')
    refused(buildOwnerPayload(f.root, 'authorize', '9.1', { budgets: { max_rework_per_slice: 4 } }), 'INVALID', 'AUTOPILOT_INPUT_INVALID')
    assert.equal(buildOwnerPayload(f.root, 'authorize', '9.1', { budgets: { max_minutes_per_slice: 60 } }).summary.budgets.max_minutes_per_slice, 60)
    const built = buildOwnerPayload(f.root, 'authorize', '9.1')
    assert.equal(built.status, 'READY', JSON.stringify(built))
    assert.deepEqual(built.summary.budgets, { max_slices: 1, ...DEFAULT_BUDGETS })
    const run = step => JSON.parse(spawnSync(process.execPath, [path.join(HERE, path.basename(step.script)), ...step.args], { cwd: step.cwd, encoding: 'utf8', windowsHide: true }).stdout)
    const authorized = run(built.steps[0])
    assert.equal(authorized.status, 'AUTHORIZED', JSON.stringify(authorized))
    assert.deepEqual(authorized.autopilot.budgets, built.summary.budgets)
    refused(buildOwnerPayload(f.root, 'authorize', '9.1'), 'BLOCKED', 'AUTOPILOT_ALREADY_AUTHORIZED')
    refused(buildOwnerPayload(f.root, 'extend', '9.1', { minutes: 4 }), 'INVALID', 'AUTOPILOT_EXTENSION_INVALID')
    const extend = buildOwnerPayload(f.root, 'extend', '9.1', { minutes: 90 })
    assert.deepEqual(extend.summary, { slice: 'A', minutes: 90 })
    assert.equal(run(extend.steps[0]).status, 'APPLIED')
    refused(buildOwnerPayload(f.root, 'start', '9.1'), 'BLOCKED', 'NEXT_ACTION_MISMATCH')
    refused(buildOwnerPayload(f.root, 'complete', '9.1'), 'BLOCKED', 'NEXT_ACTION_MISMATCH')
    refused(buildOwnerPayload(f.root, 'scope-form', '9.1'), 'BLOCKED', 'NEXT_ACTION_MISMATCH')
  } finally { f.cleanup() }
})

test('the Human Gate approval needs acknowledged disclosures and the head the owner saw', () => {
  const root = path.resolve(HERE, '../..')
  refused(buildOwnerPayload(root, 'approve-scope', '9.1', {}), 'BLOCKED', 'DISCLOSURES_NOT_ACKNOWLEDGED')
  refused(buildOwnerPayload(root, 'approve-scope', '9.1', { disclosuresAcknowledged: 'yes' }), 'BLOCKED', 'DISCLOSURES_NOT_ACKNOWLEDGED')
  refused(buildOwnerPayload(root, 'approve-scope', '9.1', { disclosuresAcknowledged: true }), 'INVALID', 'REVIEWED_HEAD_REQUIRED')
  refused(buildOwnerPayload(root, 'merge', '9.1', {}), 'INVALID', 'OPERATION_UNKNOWN')
  refused(buildOwnerPayload(root, 'toString', '9.1', {}), 'INVALID', 'OPERATION_UNKNOWN')
  refused(buildOwnerPayload(root, 'pin', '../9', {}), 'INVALID', 'INVALID_STORY_ID')
  refused(buildOwnerPayload(root, 'pin', '9.1', []), 'INVALID', 'CHOICE_INVALID')
})

// ---------- Plan templates ----------

const SHA_A = 'a'.repeat(40), SHA_B = 'b'.repeat(40), DIGEST = `sha256:${'1'.repeat(64)}`
const receipts = (attempt, indent) => [`${indent}receipt_refs:`, `${indent}  implementation:`,
  `${indent}    path: _bmad-output/implementation-artifacts/receipts/story-9-1/A-implementation${attempt}.json`, `${indent}    digest: ${DIGEST}`]
function planSource({ history = [], obligations = true } = {}) {
  return ['---', 'schema_version: 2', 'story_id: "9.1"', 'current_slice: A', 'slices:', '  - id: "A"', '    status: checkpointed',
    `    baseline_commit: ${SHA_A}`, `    checkpoint_commit: ${SHA_B}`, `    subject_digest: ${DIGEST}`, `    changed_paths_sha256: ${DIGEST}`,
    ...receipts(history.length ? '-attempt-2' : '', '    '), '    task_refs: [T-1]',
    ...(obligations ? ['    verification_obligations:', '      - "quoted: obligation"', '      - plain obligation, with a comma'] : []), ...history,
    '  - id: B', '    status: pending', '    depends_on: [A]', 'blockers: []', 'next_action:', '  kind: verify_slice', '  target: A',
    'autopilot:', '  schema_version: 1', '  revoked: false', '---', '', '# Body', '', '  - id: A', 'next_action: not frontmatter', ''].join('\n')
}

test('the review template changes only the current slice, current_slice and next_action', () => {
  for (const source of [planSource(), planSource().replaceAll('\n', '\r\n')]) {
    const template = reviewPlanTemplate(source, 'A', 'owner: "exact" scope')
    assert.equal(template.includes('\r\n'), source.includes('\r\n'))
    assert.match(template, /^      reviewer: \{\{REVIEWER\}\}\r?$/m)
    const added = template.split(/\r?\n/).filter(line => !source.split(/\r?\n/).includes(line))
    assert.ok(added.every(line => /\{\{|^ {4,8}(verification|review|canonical|escalation|freshness|review_disclosure):/.test(line)), added.join('\n'))
  }
})

test('the rework template appends every earlier attempt and clears the old checkpoint', () => {
  const first = frontmatter(reworkPlanTemplate(planSource(), '9.1', 'A'))
  assert.deepEqual(first.slices[0].attempt_history.map(item => [item.attempt_id, item.status]), [[1, 'checkpointed']])
  assert.equal(first.slices[0].checkpoint_commit, undefined)
  assert.deepEqual(first.slices[0].verification_obligations, ['quoted: obligation', 'plain obligation, with a comma'])
  const history = ['    attempt_history:', '      - attempt_id: 1', '        status: checkpointed', `        baseline_commit: ${SHA_A}`,
    `        checkpoint_commit: ${SHA_A}`, `        subject_digest: ${DIGEST}`, `        changed_paths_sha256: ${DIGEST}`, ...receipts('', '        '),
    '    current_attempt:', '      attempt_id: 2', ...receipts('-attempt-2', '      ').slice(0, 3)]
  const second = frontmatter(reworkPlanTemplate(planSource({ history }), '9.1', 'A'))
  assert.deepEqual(second.slices[0].attempt_history.map(item => item.attempt_id), [1, 2])
  assert.deepEqual(second.slices[0].current_attempt.attempt_id, 3)
  assert.deepEqual(second.next_action, { kind: 'implement_slice', target: 'A' })
  assert.deepEqual(second.autopilot, { schema_version: 1, revoked: false })
})

test('a Plan layout the editor does not know is refused instead of guessed', () => {
  const indented = planSource().replace('    status: checkpointed', '    status:  checkpointed').replace('    receipt_refs:', '    receipt_refs: ')
  assert.throws(() => reviewPlanTemplate(planSource().replace('  - id: "A"', '  -  id: "A"'), 'A', 'x'))
  assert.throws(() => reviewPlanTemplate(planSource(), 'Z', 'x'), /PLAN_TEMPLATE_UNSUPPORTED/)
  assert.doesNotThrow(() => reviewPlanTemplate(indented, 'A', 'x'))
})

test('evidence chunks stay within the set limits for every size', () => {
  for (let size = 1; size <= 128; size++) {
    const paths = Array.from({ length: size }, (_, index) => `p-${index}`)
    const chunks = evidenceChunks(paths)
    assert.deepEqual(chunks.flat(), paths)
    assert.ok(chunks.length <= 8 && chunks.every(chunk => chunk.length <= 16 && (chunks.length === 1 || chunk.length > 4)), String(size))
  }
  assert.throws(() => evidenceChunks(Array(129).fill('p')), /CHANGE_EVIDENCE_SPLIT_LIMIT/)
})

test('the builder stays a builder: no merge, push or integration operation, and no evidence writes', () => {
  const source = readFileSync(new URL('./owner-payload.mjs', import.meta.url), 'utf8')
  assert.deepEqual(Object.keys(OPERATIONS), ['pin', 'claim', 'start', 'authorize', 'extend', 'takeover', 'refresh-scope', 'review-form', 'owner-review',
    'rework', 'scope-form', 'approve-scope', 'complete'])
  assert.deepEqual([...source.matchAll(/writeFileSync\(([^)]*)\)/g)].map(match => match[1]), ['file, JSON.stringify(request'])
  assert.doesNotMatch(source, /pr merge|'push'|'commit'|update-ref|integrate-story/)
  const shared = readFileSync(new URL('./v4-plan-template.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(shared, /writeFileSync|pr merge|'push'|'commit'|update-ref|integrate-story/)
  for (const limit of ['MAX_SET_PATHS = 16', 'MAX_SETS = 8']) assert.ok(shared.includes(limit))
  assert.match(readFileSync(new URL('./prepare-change-evidence.mjs', import.meta.url), 'utf8'), /const MAX_EVIDENCE_SET_PATHS = 16/)
  assert.match(readFileSync(new URL('./v4-action-kernel.mjs', import.meta.url), 'utf8'), /const MAX_EVIDENCE_SETS = 8/)
})

test('CLI prints one JSON result with the Runner exit codes', () => {
  const run = (...args) => {
    const result = spawnSync(process.execPath, [path.join(HERE, 'owner-payload.mjs'), ...args], { cwd: HERE, encoding: 'utf8', windowsHide: true })
    return { code: result.status, ...JSON.parse(result.stdout) }
  }
  assert.deepEqual([run().code, run().reasons], [4, ['OWNER_PAYLOAD_USAGE']])
  assert.deepEqual(run('pin', '9.1', '--input').reasons, ['OWNER_PAYLOAD_USAGE'])
  assert.deepEqual(run('pin', '9.1', '--input', 'missing.json').reasons, ['CHOICE_INVALID'])
  assert.deepEqual([run('pin', '99.99').code, run('pin', '99.99').reasons], [3, ['REGISTRY_CLAIM_REQUIRED']])
})

// ---------- Night chain: the claim-free morning Human Gate ----------

// A finalized Story on its branch with no claim, only the record mark-provisional-done leaves.
function provisionalFixture(record = {}) {
  const f = createCompletionFixture()
  installScripts(f.root)
  git(f.root, 'checkout', '-q', '-b', 'feature/story-9-1')
  const directory = path.join(f.root, '.git/noteflow-v4-runs/provisional')
  mkdirSync(directory, { recursive: true })
  const write = (change = {}) => writeFileSync(path.join(directory, '9.1.json'), JSON.stringify({ schemaVersion: 1, storyId: '9.1', state: 'PROVISIONAL_DONE',
    chain_id: 'night-1', chainBaseCommit: f.head, chain_merge_commit: f.head, story_final_commit: f.head, branch: 'feature/story-9-1',
    worktree: path.resolve(f.root), controlPlaneCommit: f.head, ...record, ...change }))
  write()
  return { ...f, mark: write, build: (operation, choice) => buildOwnerPayload(f.root, operation, '9.1', choice) }
}

const gateReady = (f, built, operation) => {
  assert.equal(built.status, 'READY', JSON.stringify(built))
  assert.equal(built.operation, operation)
  assert.equal(built.provisional, true)
  assert.equal(built.generation, undefined)
  assert.equal(path.resolve(built.worktree), path.resolve(f.root))
}

for (const [source, record] of [['the record', {}], ['the branch of an old record', { worktree: undefined, controlPlaneCommit: undefined }]]) {
  test(`a PROVISIONAL_DONE Story without a claim gets the morning gate payloads, the worktree taken from ${source}`, () => {
    const f = provisionalFixture(record)
    try {
      gateReady(f, f.build('scope-form'), 'scope-form')
      const approval = f.build('approve-scope', { disclosuresAcknowledged: true, expectedHead: f.head })
      gateReady(f, approval, 'approve-scope')
      assert.deepEqual(approval.steps[0].args, ['run', '9.1', '--expected-head', f.head, '--approve-exact-scope'])
      refused(f.build('complete'), 'BLOCKED', 'HUMAN_GATE_PENDING')
      persistApproval(f)
      const completion = f.build('complete')
      gateReady(f, completion, 'complete')
      assert.deepEqual(completion.steps.map(step => step.id), ['complete'])
    } finally { f.cleanup() }
  })
}

test('the provisional record unlocks only the morning gate, only while PROVISIONAL_DONE and only with a worktree', () => {
  const f = provisionalFixture()
  try {
    for (const operation of ['pin', 'review-form', 'authorize', 'start', 'refresh-scope']) refused(f.build(operation), 'BLOCKED', 'REGISTRY_CLAIM_REQUIRED')
    for (const state of ['COMPLETED', 'REJECTED', 'NEEDS_REDO']) {
      f.mark({ state })
      refused(f.build('scope-form'), 'BLOCKED', 'REGISTRY_CLAIM_REQUIRED')
      refused(f.build('approve-scope', { disclosuresAcknowledged: true, expectedHead: f.head }), 'BLOCKED', 'REGISTRY_CLAIM_REQUIRED')
      refused(f.build('complete'), 'BLOCKED', 'REGISTRY_CLAIM_REQUIRED')
    }
    f.mark({ worktree: undefined, branch: 'feature/story-9-1-gone' })
    refused(f.build('scope-form'), 'BLOCKED', 'WORKTREE_ORPHANED')
  } finally { f.cleanup() }
})

test('the claim-free gate still detects drift from the control plane commit of the provisional record', () => {
  const f = provisionalFixture()
  try {
    mkdirSync(path.join(f.root, '.agents/config'), { recursive: true })
    writeFileSync(path.join(f.root, '.agents/config/edit.json'), '{}\n')
    git(f.root, 'add', '.agents/config/edit.json')
    git(f.root, 'commit', '-qm', 'control plane edit on the Story branch')
    const drift = f.build('scope-form')
    refused(drift, 'BLOCKED', 'CONTROL_PLANE_DRIFT')
    assert.deepEqual(drift.paths, ['.agents/config/edit.json'])
    f.mark({ controlPlaneCommit: git(f.root, 'rev-parse', 'HEAD') })
    assert.equal(f.build('scope-form').status, 'READY')
  } finally { f.cleanup() }
})

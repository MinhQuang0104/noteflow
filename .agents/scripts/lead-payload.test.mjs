import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { attachPreview, buildLeadPayload } from './lead-payload.mjs'
import { frontmatter } from './check-story-plan.mjs'
import { checkpointPlanTemplate, handoffPaths } from './v4-plan-template.mjs'
import { checkpointImplementation, prepareAction, recordSliceReview, verifySlice } from './v4-action-kernel.mjs'
import { PLAN, fixture, verificationSeed } from './v4-verification-fixture.mjs'
import { git, write } from './v4-test-helpers.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OBLIGATIONS = ['focused fixture passes', 'full e2e suite passes after the checkpoint']
const IMPLEMENT = { environment: 'fixture checkout', tasks: ['T-1'], acceptanceCriteria: ['AC-1'],
  commands: [{ command: 'node --check src/feature.txt', exit_code: 0, tool: 'Node.js', environment: 'exit 0' }],
  redGreen: { applicable: false, reason: 'fixture' } }
const VERIFY = { environmentIdentity: { name: 'fixture' }, canonicalSelector: 'fixture-feature', tasks: ['T-1'], acceptanceCriteria: ['AC-1'],
  checks: [{ id: 'focused-fixture', argv: ['node', '-e', 'process.exit(0)'], classification: 'behavioral', cwd: '.', referencedPaths: ['src/feature.txt'] }] }
const E2E = { command: 'npm run e2e', exit_code: 0, tool: 'playwright', environment: 'fixture' }
const APPROVE = { judgment: 'APPROVE', vendor: 'claude', answers: 'confirmed', commands: [E2E],
  obligationEvidence: [[{ check: 'focused-fixture' }], [{ command: 0 }]] }

const KERNEL = { prepare: prepareAction, checkpoint: checkpointImplementation, verify: verifySlice, 'record-review': recordSliceReview }
// The Runner adds the Story checkout's transaction, policy and recipe paths; the fixture names its own.
const runnerFields = request => ({ transaction_id: request.transaction_id, policy_paths: request.policy_paths, recipe_paths: request.recipe_paths })
const run = (root, operation, out, fields) => KERNEL[operation](root, { ...JSON.parse(readFileSync(out, 'utf8')), ...fields, operation })

const refused = (result, status, reason) => {
  assert.equal(result.status, status, JSON.stringify(result))
  assert.deepEqual(result.reasons, [reason])
}

// The two-step write the builder prepares for: prepare, attach the preview, then the write.
function twoStep(root, operation, input, write, fields) {
  const built = buildLeadPayload(root, operation, '9.1', input)
  assert.equal(built.status, 'READY', JSON.stringify(built))
  assert.equal(built.preview, false)
  const prepared = run(root, 'prepare', built.out, fields)
  assert.equal(prepared.status, 'READY', JSON.stringify(prepared))
  assert.equal(attachPreview(built.out, prepared).status, 'READY')
  const rebuilt = buildLeadPayload(root, operation, '9.1', input)
  assert.equal(rebuilt.preview, true, 'an unchanged payload keeps its preview')
  assert.match(rebuilt.next[0], new RegExp(`--operation ${write} --input `))
  // P4: the printed command runs the canonical kernel by absolute path, never the Story's branch copy.
  assert.match(rebuilt.next[0], /^node (?:[A-Za-z]:)?\/.+\/\.agents\/scripts\/v4-story-runner\.mjs run /)
  return { built: rebuilt, result: run(root, write, rebuilt.out, fields) }
}

function verified(options = { obligations: OBLIGATIONS }) {
  const f = fixture('HIGH', options)
  const { built, result } = twoStep(f.root, 'verify', VERIFY, 'verify', runnerFields(f.verifyRequest))
  assert.equal(result.status, 'REVIEW_REQUIRED', JSON.stringify(result.reasons))
  assert.equal(built.out, path.resolve(f.root, handoffPaths('9.1', 'A').payload))
  writeFileSync(built.resultFile, JSON.stringify(result))
  return { ...f, fields: runnerFields(f.verifyRequest) }
}

test('an implement payload built from the checkout and the Lead evidence is checkpointed by the kernel', () => {
  const seed = verificationSeed('HIGH')
  try {
    const { built, result } = twoStep(seed.root, 'implement', IMPLEMENT, 'checkpoint', runnerFields(seed.implementationRequest))
    assert.equal(result.status, 'CHECKPOINTED', JSON.stringify(result))
    const payload = JSON.parse(readFileSync(built.out, 'utf8'))
    assert.deepEqual(payload.owned_paths, seed.changedPaths)
    assert.equal(payload.commands[0].environment, 'fixture checkout; exit 0')
    assert.deepEqual(payload.semantic_coverage.evidence_refs, ['node --check src/feature.txt'])
    const plan = frontmatter(readFileSync(path.join(seed.root, PLAN), 'utf8'))
    assert.equal(plan.slices[0].status, 'checkpointed')
    assert.deepEqual(plan.next_action, { kind: 'verify_slice', target: 'A' })
  } finally { seed.cleanup() }
})

test('implement refuses staged, clean, wrong-step and executor-mismatched work before the Runner', () => {
  const seed = verificationSeed('HIGH')
  try {
    refused(buildLeadPayload(seed.root, 'implement', '9.1', { ...IMPLEMENT, worker: { attempt: 1 } }), 'INVALID', 'WORKER_EVIDENCE_UNEXPECTED')
    refused(buildLeadPayload(seed.root, 'implement', '9.1', { ...IMPLEMENT, tasks: [] }), 'INVALID', 'COVERAGE_REFS_REQUIRED')
    refused(buildLeadPayload(seed.root, 'implement', '9.1', { ...IMPLEMENT, redGreen: undefined }), 'INVALID', 'RED_GREEN_REQUIRED')
    refused(buildLeadPayload(seed.root, 'verify', '9.1', VERIFY), 'BLOCKED', 'NEXT_ACTION_MISMATCH')
    git(seed.root, 'add', seed.changedPaths[0])
    refused(buildLeadPayload(seed.root, 'implement', '9.1', IMPLEMENT), 'BLOCKED', 'STAGED_CHANGES')
    git(seed.root, 'reset', '-q')
    git(seed.root, 'stash', '-u', '-q')
    refused(buildLeadPayload(seed.root, 'implement', '9.1', IMPLEMENT), 'BLOCKED', 'IMPLEMENTATION_SCOPE_NOT_DIRTY')
  } finally { seed.cleanup() }
})

test('a verify payload reaches REVIEW_REQUIRED and is left at the owner handoff path', () => {
  const f = verified()
  try {
    const payload = JSON.parse(readFileSync(path.join(f.root, handoffPaths('9.1', 'A').payload), 'utf8'))
    assert.deepEqual(payload.check_specs[0], { id: 'focused-fixture', argv: ['node', '-e', 'process.exit(0)'], classification: 'behavioral',
      required: true, source: { kind: 'focused-manifest', path: PLAN }, timeout_ms: 120000, environment_identity: { name: 'fixture' },
      referenced_paths: ['src/feature.txt'], cwd: '.' })
    assert.deepEqual(payload.semantic_coverage.evidence_refs, ['focused-fixture'])
    const npm = buildLeadPayload(f.root, 'verify', '9.1', { ...VERIFY, checks: [{ id: 'lint', npm: ['--prefix', 'frontend', 'run', 'lint'], classification: 'static' }] },
      { out: path.join(f.root, '.agent-state/npm.json') })
    assert.deepEqual(JSON.parse(readFileSync(npm.out, 'utf8')).check_specs[0].argv, ['cmd.exe', '/d', '/s', '/c', 'npm', '--prefix', 'frontend', 'run', 'lint'])
    for (const check of [{ ...VERIFY.checks[0], timeoutMs: 120001 }, { ...VERIFY.checks[0], argv: [] }]) {
      const result = buildLeadPayload(f.root, 'verify', '9.1', { ...VERIFY, checks: [check] }, { out: path.join(f.root, '.agent-state/bad.json') })
      assert.equal(result.status, 'INVALID', JSON.stringify(result))
    }
    // An unknown classification is refused here with the allowed values (Story 5.2 child used "unit").
    const unit = buildLeadPayload(f.root, 'verify', '9.1', { ...VERIFY, checks: [{ ...VERIFY.checks[0], classification: 'unit' }] },
      { out: path.join(f.root, '.agent-state/unit.json') })
    assert.deepEqual([unit.status, unit.reasons, unit.id, unit.allowed], ['INVALID', ['CHECK_CLASSIFICATION_INVALID'], 'focused-fixture', ['behavioral', 'static', 'contract', 'map']])
    assert.equal(existsSync(path.join(f.root, '.agent-state/unit.json')), false)
  } finally { f.cleanup() }
})

test('a Lead review payload is applied by the kernel, whose policy still sends a HIGH Lead slice to the owner', () => {
  const f = verified()
  try {
    const built = buildLeadPayload(f.root, 'review', '9.1', APPROVE)
    assert.equal(built.status, 'READY', JSON.stringify(built))
    assert.match(built.next[0], /--operation record-review --input .*9-1-A-review\.json$/)
    const payload = JSON.parse(readFileSync(built.out, 'utf8'))
    assert.deepEqual(payload.review.reviewer, { type: 'lead', vendor: 'claude', independent: false })
    assert.deepEqual(payload.review.obligation_evidence.map(item => item.obligation), OBLIGATIONS)
    assert.deepEqual(payload.review.commands[0], E2E)
    assert.equal(payload.review.commands.at(-1).tool, 'prepare-change-evidence')
    assert.match(payload.plan_template, /review_disclosure: "same-Lead review of the Lead-authored HIGH slice, 1 changed paths"/)
    const result = run(f.root, 'record-review', built.out, f.fields)
    assert.equal(result.status, 'APPLIED', JSON.stringify(result))
    assert.deepEqual(result.policy, { decision: 'HUMAN_REVIEW_REQUIRED', reasons: ['HIGH_RISK_REQUIRES_HUMAN_REVIEW'] })
  } finally { f.cleanup() }
})

test('review refuses a missing, stale or unevidenced handoff and keeps no stale preview', () => {
  const f = verified()
  try {
    refused(buildLeadPayload(f.root, 'review', '9.1', { ...APPROVE, vendor: 'other' }), 'INVALID', 'REVIEW_VENDOR_REQUIRED')
    refused(buildLeadPayload(f.root, 'review', '9.1', { ...APPROVE, obligationEvidence: [[{ check: 'focused-fixture' }]] }), 'BLOCKED', 'PLAN_OBLIGATION_UNEVIDENCED')
    refused(buildLeadPayload(f.root, 'review', '9.1', { ...APPROVE, answers: { unknown: 'x' } }), 'INVALID', 'REVIEW_ANSWERS_INVALID')
    refused(buildLeadPayload(f.root, 'review', '9.1', { ...APPROVE, verifyResult: '.agent-state/none.json' }), 'BLOCKED', 'VERIFY_RESULT_MISSING')
    const resultFile = path.join(f.root, handoffPaths('9.1', 'A').result)
    const result = JSON.parse(readFileSync(resultFile, 'utf8'))
    writeFileSync(resultFile, JSON.stringify({ ...result, pending: { ...result.pending, risk: 'LOW' } }))
    refused(buildLeadPayload(f.root, 'review', '9.1', APPROVE), 'INVALID', 'PENDING_EVIDENCE_INVALID')
    write(f.root, 'src/extra.txt', 'dirty\n')
    refused(buildLeadPayload(f.root, 'review', '9.1', APPROVE), 'BLOCKED', 'DIRTY_WORKTREE')
  } finally { f.cleanup() }
})

test('the checkpoint template changes only the slice and next_action, keeps line endings and follows rework attempts', () => {
  const seed = verificationSeed('HIGH')
  try {
    const source = readFileSync(path.join(seed.root, PLAN), 'utf8')
    for (const text of [source, source.replaceAll('\n', '\r\n')]) {
      const template = checkpointPlanTemplate(text, '9.1', 'A')
      assert.equal(template.includes('\r\n'), text.includes('\r\n'))
      const added = template.split(/\r?\n/).filter(line => !text.split(/\r?\n/).includes(line))
      assert.deepEqual(added, ['    status: checkpointed', '    baseline_commit: {{BASELINE_COMMIT}}', '    checkpoint_commit: {{CHECKPOINT_COMMIT}}',
        '    subject_digest: {{SUBJECT_DIGEST}}', '    changed_paths_sha256: {{CHANGED_PATHS_SHA256}}', '    receipt_refs:', '      implementation:',
        '        path: _bmad-output/implementation-artifacts/receipts/story-9-1/A-implementation.json', '        digest: {{RECEIPT_DIGEST}}', '  kind: verify_slice'])
    }
    const rework = source.replace('    unresolved_questions: []\n', '    unresolved_questions: []\n    current_attempt:\n      attempt_id: 2\n')
    assert.match(checkpointPlanTemplate(rework, '9.1', 'A'), /^        path: _bmad-output\/implementation-artifacts\/receipts\/story-9-1\/A-implementation-attempt-2\.json$/m)
    assert.throws(() => checkpointPlanTemplate(source, '9.1', 'Z'), /PLAN_TEMPLATE_UNSUPPORTED/)
  } finally { seed.cleanup() }
})

test('the builder writes only its payload file, never runs the Runner and never builds an owner operation', () => {
  const source = readFileSync(new URL('./lead-payload.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /record-owner-review|owner-payload\.mjs'|from '\.\/owner-payload|pr merge|'push'|'commit'|integrate-story/)
  assert.deepEqual([...source.matchAll(/spawnSync\('([^']+)'/g)].map(match => match[1]), ['git'])
})

test('the lead-payload CLI prints one JSON result with the Runner exit codes', () => {
  const cli = (...args) => {
    const result = spawnSync(process.execPath, [path.join(HERE, 'lead-payload.mjs'), ...args], { cwd: HERE, encoding: 'utf8', windowsHide: true })
    return { code: result.status, ...JSON.parse(result.stdout) }
  }
  assert.deepEqual([cli().code, cli().reasons], [4, ['LEAD_PAYLOAD_USAGE']])
  assert.deepEqual(cli('implement', '9.1', '--bogus').reasons, ['LEAD_PAYLOAD_USAGE'])
  assert.deepEqual(cli('implement', '9.1', '--input', 'missing.json').reasons, ['INPUT_INVALID'])
  assert.deepEqual(cli('deploy', '9.1').reasons, ['OPERATION_UNKNOWN'])
})

test('Lead rework and extend refuse without a valid autopilot or chain authorization, and never write a payload (V4 loosening P2)', () => {
  const f = verified()
  try {
    const finding = { id: 'F-1', class: 'VALID', summary: 'AC-1 has no outcome test', paths: ['src/feature.txt'] }
    const rework = buildLeadPayload(f.root, 'rework', '9.1', { findingsBy: 'human', findings: [finding] }, { leadGeneration: 1 })
    assert.equal(rework.status, 'BLOCKED', JSON.stringify(rework))
    assert.ok(rework.reasons.length >= 1)
    const extend = buildLeadPayload(f.root, 'extend', '9.1', { minutes: 30 }, { leadGeneration: 1 })
    assert.equal(extend.status, 'BLOCKED', JSON.stringify(extend))
    assert.deepEqual(extend.reasons, rework.reasons)
    assert.equal(buildLeadPayload(f.root, 'rework', '9.1', {}, {}).status, 'BLOCKED')
  } finally { f.cleanup() }
})

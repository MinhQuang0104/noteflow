import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { REWORK_RECEIPT_READERS, receiptDigest, validateReviewPayload } from './check-artifact-contract.mjs'
import { decideReviewOutcome } from './v4-review-policy.mjs'
import { appendReviewEntry, buildReviewEntry, openFindings, ownerDecisionsFor, readOwnerDecisions, readReviewHistory } from './v4-ai-review-history.mjs'
import { AI_REVIEW_MODEL, buildReviewPrompt, parseVerdict } from './v4-ai-reviewer.mjs'
import { renderChainReport } from './v4-overnight-chain.mjs'
import { buildLeadPayload, attachPreview } from './lead-payload.mjs'
import { CHAIN_AUTHORIZATION_PATH } from './v4-chain-authorization.mjs'
import { frontmatter } from './check-story-plan.mjs'
import { claimStory } from './story-registry.mjs'
import { prepareAction, verifySlice } from './v4-action-kernel.mjs'
import { PLAN, fixture } from './v4-verification-fixture.mjs'
import { git, write } from './v4-test-helpers.mjs'

const HUMAN = { type: 'human', vendor: null, independent: false }
const AI = { type: 'ai_reviewer', vendor: 'claude', independent: true, model: AI_REVIEW_MODEL, session_id: 's1', prompt_digest: `sha256:${'d'.repeat(64)}` }
const DECISION = { decision: 'keep the rule for 4.5', rationale: 'move versus delete is a later Story' }
const VALID = { id: 'R1-F-1', class: 'VALID', summary: 'a move during a conflict', paths: ['a.ts'] }
const NHD = { id: 'R1-F-2', class: 'NEEDS_HUMAN_DECISION', summary: 'refetch marks a moved note deleted', paths: ['a.ts'], owner_decision: DECISION }
const AMBIGUITY = { id: 'R1-F-3', class: 'SPEC_AMBIGUITY', summary: 'listing argument', paths: ['b.vue'], resolution: { decision: 'pass the fence', rationale: 'T-3 requires it' } }
const pass = { status: 'PASS', complete: true, canonical: { status: 'PASS' }, checks: [{ status: 'PASS' }] }
const policy = (reviewer, findings, extra = {}) => decideReviewOutcome({ risk: { level: 'HIGH', flags: [] }, executor: 'lead', reviewer, findings,
  verification: pass, focusedEvidence: [{ status: 'PASS' }], attemptId: 1, autopilot: true, ...extra })

test('the receipt validator accepts an owner decision only on a NEEDS_HUMAN_DECISION finding of a human reviewer', () => {
  const check = (reviewer, findings) => validateReviewPayload({ judgment: 'CHANGES_REQUIRED', reviewer, findings })
  assert.deepEqual(check(HUMAN, [VALID, NHD, AMBIGUITY]), [])
  assert.deepEqual(check(AI, [VALID, NHD]), ['REVIEW_OWNER_DECISION_INVALID'])
  assert.deepEqual(check({ type: 'lead', vendor: 'claude', independent: false }, [VALID, NHD]), ['REVIEW_OWNER_DECISION_INVALID'])
  assert.deepEqual(check(HUMAN, [{ ...VALID, owner_decision: DECISION }]), ['REVIEW_OWNER_DECISION_INVALID'])
  assert.deepEqual(check(HUMAN, [{ ...NHD, owner_decision: { decision: 'x' } }]), ['REVIEW_OWNER_DECISION_INVALID'])
  assert.deepEqual(check(undefined, [NHD]), ['REVIEW_OWNER_DECISION_INVALID'])
  assert.deepEqual(check(AI, [{ ...NHD, owner_decision: undefined }].map(({ owner_decision, ...rest }) => rest)), [])
})

test('a committed rework receipt with an owner decision under a non-human reviewer is invalid', () => {
  const findings = [VALID, NHD]
  const plan = { story_id: '9.1', slices: [{ id: 'A', executor: 'lead', attempt_history: [{ attempt_id: 1, checkpoint_commit: 'c', baseline_commit: 'b', receipt_refs: { implementation: { digest: 'd' } } }] }] }
  const receipt = reviewer => ({ schema_version: 1, kind: 'rework', story_id: '9.1', slice_id: 'A', attempt_id: 2, previous_attempt_id: 1, judgment: 'CHANGES_REQUIRED',
    baseline_commit: 'b', checkpoint_commit: 'c', implementation_receipt_digest: 'd', rework_paths: ['a.ts'], reviewer, findings, findings_digest: receiptDigest(findings) })
  assert.deepEqual(REWORK_RECEIPT_READERS[1](receipt(HUMAN), plan, 'A', 2), [])
  assert.deepEqual(REWORK_RECEIPT_READERS[1](receipt({ ...AI }), plan, 'A', 2), ['REWORK_OWNER_DECISION_INVALID'])
})

test('policy: the owner rework carries a decided finding and a resolved ambiguity next to VALID findings; nobody else can', () => {
  const owner = policy(HUMAN, [VALID, NHD, AMBIGUITY])
  assert.equal(owner.decision, 'REWORK', JSON.stringify(owner))
  assert.ok(owner.reasons.includes('OWNER_DECISIONS_APPLIED'))
  const undecided = { ...NHD }; delete undecided.owner_decision
  assert.equal(policy(HUMAN, [VALID, undecided]).decision, 'HUMAN_REQUIRED')
  assert.equal(policy(HUMAN, [VALID, { ...NHD, owner_decision: { decision: 'x' } }]).decision, 'HUMAN_REQUIRED')
  assert.equal(policy(AI, [VALID, NHD], { chain: { covered: true } }).decision, 'HUMAN_REQUIRED')
  assert.equal(policy({ type: 'lead', vendor: 'claude', independent: false }, [VALID, NHD]).decision, 'HUMAN_REQUIRED')
  assert.equal(policy(HUMAN, [VALID, AMBIGUITY, { ...AMBIGUITY, id: 'x', resolution: undefined }]).decision, 'HUMAN_REQUIRED')
})

// A worktree with the history of Story 4.5 slice A and the owner's committed rework receipt.
function storyDir({ reviewer = HUMAN } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'owner-decisions-'))
  const history = path.join(root, 'history.json')
  appendReviewEntry(history, '4.5', buildReviewEntry({ runId: 'r', at: 'now', slice: 'A', verdict: 'CHANGES_REQUIRED', reviewedCommit: 'abc',
    findings: [{ id: 'F-1', class: 'VALID', summary: 'a move during a conflict', paths: ['a.ts'] },
      { id: 'F-2', class: 'NEEDS_HUMAN_DECISION', summary: 'refetch marks a moved note deleted', paths: ['a.ts'] }], priorFindings: [], seq: 1 }))
  const findings = [{ ...VALID }, { ...NHD }]
  const dir = path.join(root, '_bmad-output/implementation-artifacts/receipts/story-4-5')
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'A-rework-attempt-2.json'), JSON.stringify({ schema_version: 1, kind: 'rework', story_id: '4.5', slice_id: 'A', attempt_id: 2,
    judgment: 'CHANGES_REQUIRED', reviewer, findings, findings_digest: receiptDigest(findings) }))
  return { root, history, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

const pending = { focused_evidence: [{ check_id: 'c', status: 'PASS' }], verification_obligations: ['o'], review_questions: [{ id: 'q' }], changed_paths: ['a.ts'], baseline_commit: 'b', checkpoint_commit: 'c' }
const prompt = (s, ownerDecisions, priorFindings) => buildReviewPrompt({ storyId: '4.5', sliceId: 'A', slice: {}, pending, diff: '', storyText: '', priorFindings, ownerDecisions })
const verdictText = extra => `AI_REVIEW_VERDICT ${JSON.stringify({ judgment: 'APPROVE', answers: { q: 'a' }, acceptance_criteria: [{ id: 'AC-1', test: 't', asserts_outcome: true, note: 'n' }],
  obligation_evidence: [[{ check: 'c' }]], findings: [], ...extra })}`

test('an owner decision closes the finding: not an earlier finding any more, listed as binding, and the review is not forced to CHANGES_REQUIRED', () => {
  const s = storyDir()
  try {
    const history = readReviewHistory(s.history, '4.5')
    const before = openFindings(history, { slice: 'A', scope: ['a.ts'] })
    assert.deepEqual(before.map(item => item.id), ['R1-F-1', 'R1-F-2'])
    const decisions = readOwnerDecisions(s.root, '4.5')
    assert.deepEqual(decisions.map(item => [item.id, item.slice, item.attempt, item.decision]), [['R1-F-2', 'A', 2, DECISION.decision]])
    const open = openFindings(history, { slice: 'A', scope: ['a.ts'], decided: decisions.map(item => item.id) })
    assert.deepEqual(open.map(item => item.id), ['R1-F-1'])
    const text = prompt(s, ownerDecisionsFor(decisions, { slice: 'A', scope: ['a.ts'] }), open)
    assert.match(text, /Owner decisions \(binding: do not raise these again; check only that the code still follows them\)/)
    const earlier = text.slice(text.indexOf('Earlier findings'), text.indexOf('Owner decisions'))
    assert.ok(earlier.includes('R1-F-1') && !earlier.includes('R1-F-2'), 'the decided finding is not an earlier finding')
    // The reviewer fixes F-1 and has nothing to say about the decided F-2: APPROVE stands.
    const fixed = { prior_findings: [{ id: 'R1-F-1', status: 'FIXED', evidence: 'a.ts line 3 and test a.spec.ts' }] }
    const approved = parseVerdict(verdictText(fixed), pending, open, decisions)
    assert.equal(approved.ok, true, JSON.stringify(approved))
    assert.equal(approved.verdict.judgment, 'APPROVE')
    // Without the decision the same history carries F-2 as an earlier finding that must be answered.
    assert.deepEqual(parseVerdict(verdictText(fixed), pending, before, []).reasons, ['VERDICT_PRIOR_FINDINGS_MISSING'])
    // A new finding that only repeats the decided issue is set aside, also when the reviewer asked for CHANGES_REQUIRED because of it.
    const repeat = { id: 'F-1', class: 'VALID', summary: 'move vs delete again', paths: ['a.ts'], reraises: 'R1-F-2' }
    const set = parseVerdict(verdictText({ ...fixed, judgment: 'CHANGES_REQUIRED', findings: [repeat] }), pending, open, decisions)
    assert.equal(set.ok, true, JSON.stringify(set))
    assert.deepEqual([set.verdict.judgment, set.verdict.findings, set.verdict.reraised.map(item => item.reraises)], ['APPROVE', [], ['R1-F-2']])
    // It names a decision that exists, and a real new VALID finding still forces CHANGES_REQUIRED.
    assert.deepEqual(parseVerdict(verdictText({ ...fixed, findings: [{ ...repeat, reraises: 'R9-F-9' }] }), pending, open, decisions).reasons, ['VERDICT_RERAISE_INVALID'])
    const real = parseVerdict(verdictText({ ...fixed, judgment: 'CHANGES_REQUIRED', findings: [repeat, { id: 'F-2', class: 'VALID', summary: 'other', paths: ['a.ts'] }] }), pending, open, decisions)
    assert.deepEqual([real.verdict.judgment, real.verdict.findings.map(item => item.id)], ['CHANGES_REQUIRED', ['F-2']])
  } finally { s.cleanup() }
})

test('a rework receipt of a non-human reviewer or with a wrong digest decides nothing', () => {
  const forged = storyDir({ reviewer: AI })
  try { assert.deepEqual(readOwnerDecisions(forged.root, '4.5'), []) } finally { forged.cleanup() }
  const tampered = storyDir()
  try {
    const file = path.join(tampered.root, '_bmad-output/implementation-artifacts/receipts/story-4-5/A-rework-attempt-2.json')
    const receipt = JSON.parse(readFileSync(file, 'utf8'))
    receipt.findings[1].owner_decision.decision = 'changed afterwards'
    writeFileSync(file, JSON.stringify(receipt))
    assert.deepEqual(readOwnerDecisions(tampered.root, '4.5'), [])
  } finally { tampered.cleanup() }
})

test('the chain report lists owner decisions apart from the agents\' decisions', () => {
  const decisions = { maintenance: [], specAmbiguityResolutions: [], aiReviews: [],
    ownerDecisions: [{ id: 'R1-F-2', slice: 'A', attempt: 2, decision: DECISION.decision, rationale: DECISION.rationale, receipt: 'r.json' }] }
  const text = renderChainReport({ chainId: 'c', runId: 'r', startedAt: '2026-12-19T00:00:00Z', finishedAt: '2026-12-19T01:00:00Z',
    stories: [{ id: '4.5', outcome: 'PARKED', decisions, reasons: [] }], events: [] })
  assert.match(text, /Owner decision on R1-F-2 in slice A \(attempt 2, binding for later AI reviews\): keep the rule for 4.5 \(move versus delete is a later Story\)/)
})

// Chain-only authority, as the reviewer test builds it: committed authorization, then a claim whose chain start is patched in.
function chainSlice() {
  const f = fixture('HIGH', { obligations: ['focused fixture passes', 'full e2e suite passes after the checkpoint'] })
  git(f.root, 'config', 'user.name', 'Test'); git(f.root, 'config', 'user.email', 'test@example.invalid'); git(f.root, 'config', 'core.autocrlf', 'false')
  const digest = frontmatter(readFileSync(path.join(f.root, PLAN), 'utf8')).story.normative_digest
  write(f.root, CHAIN_AUTHORIZATION_PATH, JSON.stringify({ schema_version: 1, chain_id: 'night-1', approver_type: 'human', approved_at: '2026-01-01T00:00:00Z',
    expires_at: '2999-01-01T00:00:00Z', forbidden_review_flags: [], stories: [{ id: '9.1', sprint_key: '9-1-fixture', plan_normative_digest: digest }] }))
  git(f.root, 'add', CHAIN_AUTHORIZATION_PATH); git(f.root, 'commit', '-q', '-m', 'authorize chain')
  const claimed = claimStory(f.root, '9.1', { worktree: f.root, leadVendor: 'claude', session: 'fixture' })
  assert.equal(claimed.status, 'APPLIED', JSON.stringify(claimed))
  const file = path.join(path.resolve(f.root, git(f.root, 'rev-parse', '--git-common-dir')), 'noteflow-v4-runs/stories/9.1.json')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), chain: { chainId: 'night-1', chainBaseCommit: git(f.root, 'rev-parse', 'HEAD') } }))
  const fields = { transaction_id: f.verifyRequest.transaction_id, policy_paths: f.verifyRequest.policy_paths, recipe_paths: f.verifyRequest.recipe_paths, lead_generation: claimed.record.generation }
  const verify = { environmentIdentity: { name: 'fixture' }, canonicalSelector: 'fixture-feature', tasks: ['T-1'], acceptanceCriteria: ['AC-1'],
    checks: [{ id: 'focused-fixture', argv: ['node', '-e', 'process.exit(0)'], classification: 'behavioral', cwd: '.', referencedPaths: ['src/feature.txt'] }] }
  const run = (operation, out) => ({ prepare: prepareAction, verify: verifySlice })[operation](f.root, { ...JSON.parse(readFileSync(out, 'utf8')), ...fields, operation })
  const built = buildLeadPayload(f.root, 'verify', '9.1', verify)
  assert.equal(attachPreview(built.out, run('prepare', built.out)).status, 'READY')
  const result = run('verify', buildLeadPayload(f.root, 'verify', '9.1', verify).out)
  assert.equal(result.status, 'REVIEW_REQUIRED', JSON.stringify(result.reasons))
  writeFileSync(built.resultFile, JSON.stringify(result))
  return { ...f, generation: claimed.record.generation }
}

test('Lead rework under a chain accepts a SPEC_AMBIGUITY finding with a resolution next to a VALID one, and refuses an owner decision', () => {
  const f = chainSlice()
  try {
    const valid = { id: 'F-1', class: 'VALID', summary: 'AC-1 has no outcome test', paths: ['src/feature.txt'] }
    const ambiguity = { id: 'F-2', class: 'SPEC_AMBIGUITY', summary: 'unclear', paths: ['src/feature.txt'], resolution: { decision: 'follow AC-1', rationale: 'AC-1 is normative' } }
    const built = buildLeadPayload(f.root, 'rework', '9.1', { findingsBy: 'ai_reviewer', reviewer: AI, findings: [valid, ambiguity] }, { leadGeneration: f.generation })
    assert.equal(built.status, 'READY', JSON.stringify(built))
    const decided = { id: 'F-3', class: 'NEEDS_HUMAN_DECISION', summary: 's', paths: ['src/feature.txt'], owner_decision: DECISION }
    for (const findingsBy of ['human', 'ai_reviewer']) {
      const refused = buildLeadPayload(f.root, 'rework', '9.1', { findingsBy, reviewer: AI, findings: [valid, decided] }, { leadGeneration: f.generation })
      assert.deepEqual([refused.status, refused.reasons], ['INVALID', ['OWNER_DECISION_FORBIDDEN']], findingsBy)
    }
  } finally { f.cleanup() }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { decideReviewOutcome } from './v4-review-policy.mjs'

const pass = { status: 'PASS', complete: true, canonical: { status: 'PASS' }, checks: [{ status: 'PASS' }] }
const ai = { type: 'ai_reviewer', vendor: 'claude', independent: true }
const lead = { type: 'lead', vendor: 'claude', independent: false }
const covered = { covered: true, forbiddenFlags: [] }
const defaults = { risk: { level: 'HIGH', flags: [] }, executor: 'lead', reviewer: ai, findings: [], verification: pass,
  focusedEvidence: [{ status: 'PASS' }], attemptId: 1, autopilot: true, chain: covered }
const decide = input => decideReviewOutcome({ ...defaults, ...input })

test('ai_reviewer approves HIGH and MEDIUM same-Lead slices only under a covering chain', () => {
  for (const risk of ['HIGH', 'MEDIUM']) {
    assert.deepEqual(decide({ risk: { level: risk, flags: [] } }), { decision: 'APPROVE_ALLOWED', reasons: ['AI_REVIEW_UNDER_CHAIN'] })
    for (const chain of [undefined, null, { covered: false, forbiddenFlags: [] }, { forbiddenFlags: [] }, { covered: 'true' }]) {
      assert.deepEqual(decide({ risk: { level: risk, flags: [] }, chain }), { decision: 'HUMAN_REVIEW_REQUIRED', reasons: ['AI_REVIEW_CHAIN_NOT_COVERED'] })
    }
  }
})

test('ai_reviewer is refused for a slice carrying a forbidden risk flag and allowed for other flags', () => {
  const chain = { covered: true, forbiddenFlags: ['SECURITY'] }
  assert.deepEqual(decide({ risk: { level: 'HIGH', flags: ['SECURITY', 'AUTH'] }, chain }), { decision: 'HUMAN_REVIEW_REQUIRED', reasons: ['AI_REVIEW_FORBIDDEN_FLAG'] })
  assert.deepEqual(decide({ risk: { level: 'HIGH', flags: ['AUTH'] }, chain }), { decision: 'APPROVE_ALLOWED', reasons: ['AI_REVIEW_UNDER_CHAIN'] })
  // NC-9: with the default empty list every flag is approvable.
  assert.equal(decide({ risk: { level: 'HIGH', flags: ['SECURITY', 'MIGRATION', 'DESTRUCTIVE'] } }).decision, 'APPROVE_ALLOWED')
})

test('ai_reviewer on a LOW slice is allowed like a lead review, with or without a chain', () => {
  for (const chain of [covered, null]) assert.deepEqual(decide({ risk: { level: 'LOW', flags: [] }, chain }), { decision: 'APPROVE_ALLOWED', reasons: ['LOW_REVIEWED'] })
})

test('ai_reviewer does not bypass verification, findings or rework rules', () => {
  assert.equal(decide({ verification: { ...pass, status: 'FAIL' } }).decision, 'BLOCKED')
  assert.deepEqual(decide({ findings: [{ class: 'VALID' }] }), { decision: 'REWORK', reasons: ['VALID_FINDINGS_CORRECTION_ALLOWED'] })
  assert.equal(decide({ findings: [{ class: 'VALID' }], attemptId: 4 }).decision, 'HUMAN_REQUIRED')
  assert.equal(decide({ findings: [{ class: 'NEEDS_HUMAN_DECISION' }] }).decision, 'HUMAN_REQUIRED')
  assert.equal(decide({ findings: [{ class: 'NEEDS_HUMAN_DECISION' }], chain: covered, risk: { level: 'LOW', flags: [] } }).decision, 'HUMAN_REQUIRED')
  assert.equal(decide({ findings: [{ class: 'FALSE_POSITIVE' }] }).decision, 'APPROVE_ALLOWED')
})

test('SPEC_AMBIGUITY under a covered chain is resolved by the Lead and reported, outside a chain it still needs a human', () => {
  const spec = [{ class: 'SPEC_AMBIGUITY' }]
  assert.deepEqual(decide({ findings: spec }), { decision: 'APPROVE_ALLOWED', reasons: ['AI_REVIEW_UNDER_CHAIN', 'SPEC_AMBIGUITY_LEAD_RESOLVED'] })
  assert.deepEqual(decide({ findings: [...spec, { class: 'VALID' }] }), { decision: 'REWORK', reasons: ['VALID_FINDINGS_CORRECTION_ALLOWED', 'SPEC_AMBIGUITY_LEAD_RESOLVED'] })
  assert.deepEqual(decide({ findings: spec, verification: { ...pass, status: 'FAIL' } }), { decision: 'BLOCKED', reasons: ['VERIFICATION_NOT_APPROVABLE'] })
  assert.deepEqual(decide({ findings: spec, chain: null }), { decision: 'HUMAN_REQUIRED', reasons: ['REVIEW_FINDINGS_REQUIRE_HUMAN'] })
  assert.deepEqual(decide({ findings: spec, chain: { covered: false } }), { decision: 'HUMAN_REQUIRED', reasons: ['REVIEW_FINDINGS_REQUIRE_HUMAN'] })
  assert.deepEqual(decide({ findings: spec, reviewer: lead, risk: { level: 'MEDIUM', flags: [] }, executor: 'claude' }),
    { decision: 'APPROVE_ALLOWED', reasons: ['INDEPENDENT_LEAD_REVIEW', 'SPEC_AMBIGUITY_LEAD_RESOLVED'] })
})

test('existing reviewer rows are unchanged by a chain coverage', () => {
  const human = { type: 'human', vendor: null, independent: false }
  for (const chain of [null, covered]) {
    const pick = input => decide({ chain, ...input })
    assert.deepEqual(pick({ reviewer: lead }), { decision: 'HUMAN_REVIEW_REQUIRED', reasons: ['HIGH_RISK_REQUIRES_HUMAN_REVIEW'] })
    assert.deepEqual(pick({ reviewer: human }), { decision: 'APPROVE_ALLOWED', reasons: ['HUMAN_HIGH_RISK_REVIEW'] })
    assert.deepEqual(pick({ reviewer: lead, risk: { level: 'MEDIUM', flags: [] } }), { decision: 'HUMAN_REVIEW_REQUIRED', reasons: ['SAME_LEAD_REVIEW'] })
    assert.deepEqual(pick({ reviewer: null }), { decision: 'BLOCKED', reasons: ['REVIEW_MISSING'] })
    assert.deepEqual(pick({ reviewer: 'same-lead' }), { decision: 'HUMAN_REQUIRED', reasons: ['LEGACY_REVIEWER_UNCLASSIFIED'] })
  }
})

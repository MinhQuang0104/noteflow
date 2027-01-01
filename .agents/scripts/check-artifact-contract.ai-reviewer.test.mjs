import test from 'node:test'
import assert from 'node:assert/strict'
import { validateReviewPayload } from './check-artifact-contract.mjs'

const ai = { type: 'ai_reviewer', vendor: 'claude', independent: true, model: 'claude-opus-5-5', session_id: 'sess-1', prompt_digest: `sha256:${'c'.repeat(64)}` }
const check = (reviewer, extra = {}, executor = 'lead') => validateReviewPayload({ judgment: 'APPROVE', reviewer, findings: [], ...extra }, executor)

test('a complete ai_reviewer is valid for a Lead or worker slice and a bare hex digest is accepted', () => {
  assert.deepEqual(check(ai), [])
  assert.deepEqual(check(ai, {}, 'claude'), [])
  assert.deepEqual(check({ ...ai, prompt_digest: 'c'.repeat(64) }), [])
})

for (const [name, change] of [
  ['codex vendor', { vendor: 'codex' }], ['null vendor', { vendor: null }], ['missing model', { model: undefined }],
  ['blank session id', { session_id: ' ' }], ['missing session id', { session_id: undefined }],
  ['short digest', { prompt_digest: 'sha256:abc' }], ['missing digest', { prompt_digest: undefined }],
]) test(`a malformed ai_reviewer is rejected: ${name}`, () => assert.deepEqual(check({ ...ai, ...change }), ['REVIEWER_INVALID']))

test('an ai_reviewer must be marked independent', () => {
  assert.deepEqual(check({ ...ai, independent: false }), ['REVIEWER_INVALID'])
  assert.deepEqual(check({ ...ai, independent: 'yes' }), ['REVIEWER_INVALID'])
})

test('lead and human reviewers keep their exact existing rules and need no AI fields', () => {
  assert.deepEqual(check({ type: 'lead', vendor: 'claude', independent: false }), [])
  assert.deepEqual(check({ type: 'lead', vendor: 'codex', independent: true }, {}, 'agy'), [])
  assert.deepEqual(check({ type: 'human', vendor: null, independent: false }), [])
  assert.deepEqual(check({ type: 'lead', vendor: 'claude', independent: true }), ['REVIEWER_INDEPENDENCE_MISMATCH'])
  assert.deepEqual(check({ type: 'robot', vendor: 'claude', independent: false }), ['REVIEWER_INVALID'])
  assert.deepEqual(validateReviewPayload({ reviewer: 'same-lead' }), [])
})

test('only an ai_reviewer approval may keep SPEC_AMBIGUITY findings, and never an open VALID or human-decision finding', () => {
  const finding = (id, klass) => ({ id, class: klass, summary: 's', paths: ['a.txt'] })
  assert.deepEqual(check(ai, { findings: [finding('F-1', 'SPEC_AMBIGUITY'), finding('F-2', 'FALSE_POSITIVE')] }), [])
  assert.deepEqual(check(ai, { findings: [finding('F-1', 'VALID')] }), ['REVIEW_FINDINGS_OPEN'])
  assert.deepEqual(check(ai, { findings: [finding('F-1', 'NEEDS_HUMAN_DECISION')] }), ['REVIEW_FINDINGS_OPEN'])
  assert.deepEqual(check({ type: 'lead', vendor: 'claude', independent: false }, { findings: [finding('F-1', 'SPEC_AMBIGUITY')] }), ['REVIEW_FINDINGS_OPEN'])
})

test('under a covered chain a SPEC_AMBIGUITY finding must carry a resolution with a decision and a rationale (NC-10)', () => {
  const ai = { type: 'ai_reviewer', vendor: 'claude', independent: true, model: 'm', session_id: 's', prompt_digest: `sha256:${'a'.repeat(64)}` }
  const finding = (id, klass) => ({ id, class: klass, summary: 's', paths: ['a.txt'] })
  const withResolution = resolution => ({ ...finding('F-1', 'SPEC_AMBIGUITY'), ...(resolution === undefined ? {} : { resolution }) })
  const chained = findings => validateReviewPayload({ judgment: 'APPROVE', reviewer: ai, findings }, 'lead', { chain: true })
  assert.deepEqual(chained([withResolution({ decision: 'use X', rationale: 'AC-1 says X' })]), [])
  for (const bad of [undefined, null, {}, { decision: 'x' }, { decision: '', rationale: 'r' }, { decision: 'd', rationale: ' ' }, { decision: 'd', rationale: 'r', extra: 1 }, 'text']) {
    assert.deepEqual(chained([withResolution(bad)]), ['REVIEW_FINDINGS_INVALID'], JSON.stringify(bad))
  }
  // Other classes need none under a chain.
  assert.deepEqual(chained([finding('F-2', 'FALSE_POSITIVE')]), [])
  // Outside a chain receipts are unchanged: no resolution required, a present one is still shape-checked.
  assert.deepEqual(validateReviewPayload({ judgment: 'APPROVE', reviewer: ai, findings: [withResolution(undefined)] }, 'lead'), [])
  assert.deepEqual(validateReviewPayload({ judgment: 'APPROVE', reviewer: ai, findings: [withResolution({ decision: '' })] }, 'lead'), ['REVIEW_FINDINGS_INVALID'])
})

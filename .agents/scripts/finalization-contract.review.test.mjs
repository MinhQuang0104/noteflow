import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'

import {
  inferCanonicalApplicability, noReviewFinalReady, receiptKindsForAttemptStatus, reviewDecision, reviewEvidenceFreshness
} from './finalization-contract.mjs'

const digest = value => 'sha256:' + createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex')

test('kernel review judgment is accepted and contradictory legacy verdict is rejected', () => {
  assert.deepEqual(reviewDecision({ judgment: 'APPROVE' }), { value: 'APPROVE', error: null })
  assert.equal(reviewDecision({ judgment: 'APPROVE', verdict: 'CHANGES_REQUIRED' }).error, 'REVIEW_DECISION_CONFLICT')
})

test('review freshness requires exact checkpoint, risk binding and ordered evidence scope', () => {
  const refs = [{ path: 'src/a.txt', hunk_index: 0, body_digest: 'sha256:' + '1'.repeat(64) }]
  const review = {
   judgment: 'APPROVE', reviewed_commit: 'c'.repeat(40),
   risk_context_digest: digest({ level: 'HIGH' }),
    evidence_refs: refs, scope_digest: 'sha256:50a006cdb5cebd8a3cf8dbec50bc85d1d403278a1a6c078b99bccc724bf47d3d'
 }
  const result = reviewEvidenceFreshness(review, ['src/a.txt'], 'c'.repeat(40), digest({ level: 'HIGH' }))
  assert.equal(result.status, 'FRESH_REUSED')
  assert.equal(reviewEvidenceFreshness(review, ['src/b.txt'], 'c'.repeat(40), digest({ level: 'HIGH' })).status, 'INVALID')
})

test('historical receipt kinds follow immutable attempt status', () => {
  assert.deepEqual(receiptKindsForAttemptStatus('checkpointed'), ['implementation'])
  assert.deepEqual(receiptKindsForAttemptStatus('verified'), ['implementation', 'verification'])
  assert.deepEqual(receiptKindsForAttemptStatus('reviewed'), ['implementation', 'verification', 'review'])
})

test('canonical applicability is inferred only from complete validated recipe provenance', () => {
  const paths = ['src/a.txt', 'src/b.txt']
  assert.equal(inferCanonicalApplicability({ featureId: 'fixture-feature', changedPaths: paths, matchedPaths: ['src/a.txt'], unmatchedPaths: ['src/b.txt'], dependencyOnlyPaths: [] }, paths), 'APPLICABLE')
  assert.equal(inferCanonicalApplicability({ featureId: null, changedPaths: paths, matchedPaths: [], unmatchedPaths: paths, dependencyOnlyPaths: [] }, paths), null)
})

test('review receipt dialect separates schema 2, bound schema 1 and legacy schema 1 receipts', async () => {
  const { reviewReceiptDialect, REVIEW_RECEIPT_SCHEMA_VERSION } = await import('./finalization-contract.mjs')
  assert.equal(REVIEW_RECEIPT_SCHEMA_VERSION, 2)
  const bound = { judgment: 'APPROVE', evidence_refs: [], scope_digest: 'sha256:' + '0'.repeat(64) }
  assert.equal(reviewReceiptDialect({ schema_version: 2, ...bound }), 'bound')
  assert.equal(reviewReceiptDialect({ schema_version: 1, ...bound }), 'bound')
  assert.equal(reviewReceiptDialect({ schema_version: 1, judgment: 'APPROVE', scope_digest: null }), 'bound', 'a null scope_digest still binds and must fail evidence checks')
  assert.equal(reviewReceiptDialect({ schema_version: 1, verdict: 'APPROVE', freshness: 'FRESH', evidence_refs: [] }), 'legacy')
  assert.equal(reviewReceiptDialect({ schema_version: 2, verdict: 'APPROVE', freshness: 'FRESH' }), 'invalid')
  assert.equal(reviewReceiptDialect({ schema_version: 2, ...bound, verdict: 'APPROVE' }), 'invalid')
  assert.equal(reviewReceiptDialect({ schema_version: 1, verdict: 'APPROVE' }), 'invalid')
  assert.equal(reviewReceiptDialect({ schema_version: 3, ...bound }), 'invalid')
  assert.equal(reviewReceiptDialect(null), 'invalid')
})

test('legacy review freshness still binds approval, checkpoint, risk and declared freshness', async () => {
  const { legacyReviewFreshness } = await import('./finalization-contract.mjs')
  const risk = 'sha256:' + 'a'.repeat(64)
  const legacy = { schema_version: 1, verdict: 'APPROVE', reviewed_commit: 'c'.repeat(40), risk_context_digest: risk, freshness: { status: 'FRESH_CANDIDATE' } }
  assert.equal(legacyReviewFreshness(legacy, 'c'.repeat(40), risk).status, 'FRESH_CANDIDATE')
  assert.equal(legacyReviewFreshness({ ...legacy, verdict: 'CHANGES_REQUIRED' }, 'c'.repeat(40), risk).status, 'INVALID')
  assert.equal(legacyReviewFreshness(legacy, 'd'.repeat(40), risk).reason, 'REVIEWED_COMMIT_MISMATCH')
  assert.equal(legacyReviewFreshness(legacy, 'c'.repeat(40), 'sha256:' + 'b'.repeat(64)).reason, 'RISK_CONTEXT_DIGEST_MISMATCH')
  assert.equal(legacyReviewFreshness({ ...legacy, freshness: 'STALE' }, 'c'.repeat(40), risk).reason, 'REVIEW_FRESHNESS_INVALID')
})

test('a verified slice is final-ready without review only on receipt-recorded LOW NO_REVIEW', () => {
  const noReview = { decision: 'NO_REVIEW', risk: 'LOW', reasons: [] }
  const plan = risk => ({ risk: { level: risk } })
  const slice = extra => ({ id: 'A', status: 'verified', receipt_refs: { verification: {} }, ...extra })
  const lowSlice = slice({ risk: { level: 'LOW' } })
  assert.deepEqual(noReviewFinalReady(plan('MEDIUM'), lowSlice, { escalation: noReview }), { ready: true, reason: null })
  assert.deepEqual(noReviewFinalReady(plan('LOW'), slice(), { escalation: noReview }), { ready: true, reason: null })
  for (const [label, args, reason] of [
    ['reviewed status', [plan('LOW'), { ...lowSlice, status: 'reviewed' }, { escalation: noReview }], 'NOT_VERIFIED'],
    ['MEDIUM Story without slice risk', [plan('MEDIUM'), slice(), { escalation: noReview }], 'REVIEW_REQUIRED'],
    ['MEDIUM slice', [plan('LOW'), slice({ risk: { level: 'MEDIUM' } }), { escalation: { ...noReview, risk: 'MEDIUM' } }], 'REVIEW_REQUIRED'],
    ['Plan review.required true', [plan('MEDIUM'), { ...lowSlice, review: { required: true } }, { escalation: noReview }], 'REVIEW_REQUIRED'],
    ['bound review receipt', [plan('MEDIUM'), { ...lowSlice, receipt_refs: { review: {} } }, { escalation: noReview }], 'REVIEW_REQUIRED'],
    ['receipt REVIEW_REQUIRED', [plan('MEDIUM'), lowSlice, { escalation: { ...noReview, decision: 'REVIEW_REQUIRED' } }], 'REVIEW_REQUIRED'],
    ['receipt REVIEW_REQUIRED without slice risk', [plan('LOW'), slice(), { escalation: { ...noReview, decision: 'REVIEW_REQUIRED' } }], 'REVIEW_REQUIRED'],
    ['raised receipt risk without slice risk', [plan('LOW'), slice(), { escalation: { ...noReview, risk: 'HIGH' } }], 'REVIEW_REQUIRED'],
    ['missing receipt', [plan('MEDIUM'), lowSlice, undefined], 'NO_REVIEW_EVIDENCE_INVALID'],
    ['missing escalation without slice risk', [plan('LOW'), slice(), {}], 'NO_REVIEW_EVIDENCE_INVALID'],
    ['malformed escalation', [plan('MEDIUM'), lowSlice, { escalation: { decision: 'SKIP', risk: 'LOW' } }], 'NO_REVIEW_EVIDENCE_INVALID']
  ]) assert.deepEqual(noReviewFinalReady(...args), { ready: false, reason }, label)
})

test('a multi-recipe aggregate canonical with matched paths is applicable (Story 2.2 F-22-2)', () => {
  const paths = ['backend/a.php', 'frontend/b.ts', 'frontend/c.ts']
  const aggregate = {
    schema_version: 2, featureId: null, changedPaths: paths,
    matchedPaths: ['frontend/b.ts', 'frontend/c.ts'], unmatchedPaths: ['backend/a.php'],
    recipes: [{ featureId: 'challenge-list' }, { featureId: 'today-view' }],
  }
  assert.equal(inferCanonicalApplicability(aggregate, paths), 'APPLICABLE')
  assert.equal(inferCanonicalApplicability({ ...aggregate, matchedPaths: [], unmatchedPaths: paths }, paths), null)
  assert.equal(inferCanonicalApplicability({ ...aggregate, recipes: [] }, paths), null)
  assert.equal(inferCanonicalApplicability({ ...aggregate, recipes: [{ featureId: null }] }, paths), null)
  assert.equal(inferCanonicalApplicability({ ...aggregate, schema_version: 1 }, paths), null)
  assert.equal(inferCanonicalApplicability({ ...aggregate, changedPaths: paths.slice(1) }, paths), null)
  assert.equal(inferCanonicalApplicability({ ...aggregate, unmatchedPaths: ['backend/a.php', 'outside.ts'] }, paths), null)
})

test('a changed test file the verifier left soft is accounted for only by the recomputed soft predicate (Story 5.1 B)', async () => {
  const { testPathClassifier } = await import('./scope-policy.mjs')
  // Shape of the Story 5.1 slice B verification: the in-scope specs are in neither matchedPaths nor unmatchedPaths.
  const paths = ['frontend/src/components/EventFormDialog.vue', 'frontend/src/components/__tests__/EventFormDialog.spec.ts',
    'frontend/src/router/index.ts', 'frontend/src/views/CalendarView.vue', 'tests/e2e/events.spec.ts'].sort()
  const aggregate = {
    schema_version: 2, featureId: null, changedPaths: paths,
    matchedPaths: ['frontend/src/router/index.ts'],
    unmatchedPaths: ['frontend/src/components/EventFormDialog.vue', 'frontend/src/views/CalendarView.vue'],
    recipes: [{ featureId: 'notes-view' }, { featureId: 'calendar-view' }],
  }
  assert.equal(inferCanonicalApplicability(aggregate, paths), null, 'without a predicate every path must be matched or unmatched')
  assert.equal(inferCanonicalApplicability(aggregate, paths, { soft: testPathClassifier({ sliceFlags: [] }) }), 'APPLICABLE')
  // A flagged slice admits nothing softly, so the same residual specs are unaccounted.
  assert.equal(inferCanonicalApplicability(aggregate, paths, { soft: testPathClassifier({ sliceFlags: ['security'] }) }), null)
  // A residual product file is never soft.
  const product = { ...aggregate, unmatchedPaths: ['frontend/src/components/EventFormDialog.vue'] }
  assert.equal(inferCanonicalApplicability(product, paths, { soft: testPathClassifier({ sliceFlags: [] }) }), null)
  // Only a predicate returning exactly true counts.
  assert.equal(inferCanonicalApplicability(aggregate, paths, { soft: () => 'yes' }), null)
})

test('a changed file covered only by derived recipe coverage is accounted for (Story 5.3 A)', async () => {
  const { testPathClassifier } = await import('./scope-policy.mjs')
  // Shape of the Story 5.3 slice A verification: the new use case is derived-covered by challenges-backend, so it is in
  // coveredPaths (and derived_coverage) but in neither matchedPaths nor unmatchedPaths.
  const useCase = 'backend/app/Modules/Challenges/Application/UseCases/GetCompletionsInRangeQuery.php'
  const paths = ['backend/app/Http/Controllers/ChallengeCompletionRangeController.php', useCase, 'backend/routes/api.php',
    'backend/tests/Feature/CompletionRangeApiTest.php', 'contracts/openapi.yaml', 'frontend/src/api/challenges.ts'].sort()
  const aggregate = {
    schema_version: 2, featureId: null, changedPaths: paths,
    matchedPaths: ['backend/routes/api.php', 'contracts/openapi.yaml', 'frontend/src/api/challenges.ts'],
    coveredPaths: [useCase, 'backend/routes/api.php', 'contracts/openapi.yaml', 'frontend/src/api/challenges.ts'],
    unmatchedPaths: ['backend/app/Http/Controllers/ChallengeCompletionRangeController.php'],
    derived_coverage: [{ path: useCase, recipe: 'challenges-backend' }],
    recipes: [{ featureId: 'challenge-list' }, { featureId: 'challenges-backend' }],
  }
  const soft = testPathClassifier({ sliceFlags: ['public_contract', 'time_invariant'] })
  assert.equal(inferCanonicalApplicability(aggregate, paths, { soft }), 'APPLICABLE')
  // Without the covered path the use case is unaccounted, as before the fix.
  assert.equal(inferCanonicalApplicability({ ...aggregate, coveredPaths: [] }, paths, { soft }), null)
  // A covered path outside the changed paths is invalid provenance.
  assert.equal(inferCanonicalApplicability({ ...aggregate, coveredPaths: [...aggregate.coveredPaths, 'outside.ts'] }, paths, { soft }), null)
})

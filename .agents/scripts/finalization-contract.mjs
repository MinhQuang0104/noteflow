import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { stableDigest } from './story-git.mjs'

const DIGEST = /^sha256:[0-9a-f]{64}$/
const SHA = /^[0-9a-f]{40,64}$/
const FINALIZATION_DISPOSITIONS = new Set(['SATISFIED', 'SATISFIED_WITH_DISCLOSURES'])
const EVIDENCE_SET_DIGEST = /^(?:sha256:)?[0-9a-f]{64}$/
const REVIEW_DECISIONS = new Set(['APPROVE', 'NEED_MORE_EVIDENCE', 'CHANGES_REQUIRED'])

export function digestValue(value) {
  return stableDigest(value)
}
const digest = stableDigest

function safeRelative(relative) {
  return typeof relative === 'string' && relative.length > 0 && !relative.includes('\0') &&
    !relative.includes('\\') && !path.isAbsolute(relative) && !path.win32.isAbsolute(relative) &&
    !relative.split('/').some(part => !part || part === '.' || part === '..')
}

function text(value, fallback = '') {
  return String(value ?? fallback).replace(/\s+/g, ' ').trim()
}

function fieldError(errors, condition, reason) {
  if (!condition) errors.push(reason)
}

export function stableFinalizationDigest(value) {
  return digest(value)
}

export function finalizationDisposition(helperDisposition) {
  if (helperDisposition === 'READY') return 'SATISFIED'
  if (helperDisposition === 'READY_WITH_DISCLOSURES') return 'SATISFIED_WITH_DISCLOSURES'
  return null
}

export function validateFinalizationReceipt(root, plan, receiptPath, suppliedReceipt = undefined) {
  const errors = []
  let receipt = suppliedReceipt
  if (!safeRelative(receiptPath)) errors.push('INVALID_FINALIZATION_RECEIPT_PATH')
  if (receipt === undefined) {
    const file = safeRelative(receiptPath) ? path.resolve(root, receiptPath) : null
    if (!file || !existsSync(file)) return { receipt: null, errors: [...errors, 'FINALIZATION_RECEIPT_MISSING'] }
    try {
      receipt = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      return { receipt: null, errors: [...errors, 'INVALID_FINALIZATION_RECEIPT_FILE'] }
    }
  }
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
    return { receipt: null, errors: [...errors, 'INVALID_FINALIZATION_RECEIPT_FILE'] }
  }
  fieldError(errors, receipt.schema_version === 1, 'INVALID_FINALIZATION_SCHEMA_VERSION')
  fieldError(errors, receipt.kind === 'story_finalization', 'INVALID_FINALIZATION_KIND')
  fieldError(errors, receipt.story_id === plan?.story_id, 'FINALIZATION_STORY_ID_MISMATCH')
  fieldError(errors, receipt.story_normative_digest === plan?.story?.normative_digest, 'FINALIZATION_STORY_DIGEST_MISMATCH')
  fieldError(errors, receipt.upstream_epic_digest === plan?.upstream_epic?.section_digest, 'FINALIZATION_UPSTREAM_DIGEST_MISMATCH')
  fieldError(errors, SHA.test(receipt.prepared_from_head ?? ''), 'INVALID_FINALIZATION_PREPARED_HEAD')
  for (const key of [
    'slice_set_digest',
    'receipt_set_digest',
    'ac_coverage_digest',
    'canonical_disclosures_digest',
    'scope_paths_digest',
    'implementation_commit_set_digest',
    'final_scoped_tree_digest'
  ]) fieldError(errors, DIGEST.test(receipt[key] ?? ''), 'INVALID_FINALIZATION_' + key.toUpperCase())
  for (const [alias, canonical] of [
    ['paths_digest', 'scope_paths_digest'],
    ['commit_set_digest', 'implementation_commit_set_digest'],
    ['scoped_tree_digest', 'final_scoped_tree_digest']
  ]) {
    if (receipt[alias] !== undefined) fieldError(errors, receipt[alias] === receipt[canonical], 'FINALIZATION_' + alias.toUpperCase() + '_MISMATCH')
  }
  fieldError(errors, FINALIZATION_DISPOSITIONS.has(receipt.done_gate_disposition), 'INVALID_FINALIZATION_DISPOSITION')
  fieldError(errors, receipt.lifecycle_from === 'in-progress', 'INVALID_FINALIZATION_LIFECYCLE_FROM')
  fieldError(errors, receipt.lifecycle_target === 'review', 'INVALID_FINALIZATION_LIFECYCLE_TARGET')
  fieldError(errors, Number.isInteger(receipt.scope_path_count) && receipt.scope_path_count >= 0, 'INVALID_FINALIZATION_SCOPE_COUNT')
  if (Object.hasOwn(receipt, 'human_approval')) errors.push('HUMAN_APPROVAL_FORBIDDEN')

  const finalization = plan?.finalization
  if (finalization && typeof finalization === 'object') {
    fieldError(errors, finalization.receipt_ref === receiptPath, 'FINALIZATION_RECEIPT_REF_MISMATCH')
    fieldError(errors, finalization.receipt_digest === digest(receipt), 'FINALIZATION_RECEIPT_DIGEST_MISMATCH')
    for (const key of ['scope_paths_digest', 'implementation_commit_set_digest', 'final_scoped_tree_digest']) {
      fieldError(errors, finalization[key] === receipt[key], 'FINALIZATION_PLAN_' + key.toUpperCase() + '_MISMATCH')
    }
    fieldError(errors, finalization.prepared_from_head === receipt.prepared_from_head, 'FINALIZATION_PLAN_HEAD_MISMATCH')
    fieldError(errors, finalization.done_gate_disposition === receipt.done_gate_disposition, 'FINALIZATION_PLAN_DISPOSITION_MISMATCH')
  }
  return { receipt, errors: [...new Set(errors)] }
}

function evidenceLine(item) {
  const mode = item?.mode === 'fallback' ? 'fallback' : 'structured'
  const summary = text(item?.summary, 'representative receipt evidence')
  return mode + ': ' + summary.slice(0, 220)
}

function receiptRefs(items) {
  const seen = new Set()
  return items.filter(item => item?.receipt_ref && item?.receipt_digest).map(item => {
    const key = item.receipt_ref + '|' + item.receipt_digest
    if (seen.has(key)) return null
    seen.add(key)
    return item.receipt_ref + ' (' + item.receipt_digest + ')'
  }).filter(Boolean)
}

function disclosureFor(acCoverage, helper) {
  const relevant = new Set(acCoverage?.contributor_slices ?? [])
  return (helper.canonical_disclosures ?? []).filter(item => relevant.has(item.slice_id))
}

export function renderCompletionBlock(preview, story) {
  const helper = preview.helper ?? preview
  const receipt = preview.receipt ?? {}
  const coverage = helper.ac_coverage ?? []
  const lines = [
    '### Dev Agent Record',
    '',
    '- Finalization receipt: ' + (preview.finalizationPath ?? 'finalization.json'),
    '- Done Gate disposition: ' + (receipt.done_gate_disposition ?? finalizationDisposition(helper.done_gate_disposition) ?? 'UNSATISFIED'),
    '',
    '### AC Evidence / Results',
    ''
  ]
  for (const ac of story.ac ?? []) {
    const item = coverage.find(entry => entry.id === ac.id)
    const evidence = item?.evidence ?? []
    const modes = [...new Set(evidence.map(entry => entry.mode === 'fallback' ? 'fallback' : 'structured'))]
    const representative = evidence.find(entry => entry.mode === 'structured') ?? evidence[0]
    lines.push('- ' + ac.id + ': evidence=' + (item?.covered ? 'COVERED' : 'MISSING') +
      '; mode=' + (modes.join(', ') || 'none') + '; ' + evidenceLine(representative))
    const refs = receiptRefs(evidence)
    if (refs.length) lines.push('  Receipts: ' + refs.join('; '))
    const disclosures = disclosureFor(item, helper)
    if (disclosures.length) {
      const summary = disclosures.map(disclosure =>
        disclosure.applicability + '/' + disclosure.status +
        '; complete=' + disclosure.complete +
        '; disclosure=' + (disclosure.done_gate_disclosure_required ? 'required' : 'not-required')
      ).join('; ')
      lines.push('  Canonical disposition: ' + summary)
    } else {
      lines.push('  Canonical disposition: none recorded for contributing slices')
    }
  }
  lines.push('', '### Completion Notes', '')
  for (const ac of story.ac ?? []) lines.push('- Evidenced behavior: ' + text(ac.text).slice(0, 240))
  lines.push('', '### File List', '')
  const scopePaths = preview.scope?.paths ?? helper.scope?.paths ?? []
  for (const item of scopePaths) lines.push('- ' + (typeof item === 'string' ? item : item.path))
  lines.push('', '### Change Log', '', '- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.')
  return lines.join('\n')
}

// ---------- review, Plan and canonical-applicability helpers (merged from v4-finalization-contract.mjs) ----------

export function canonicalPaths(paths) {
  return [...new Set((paths ?? []).map(item => String(item).trim().replaceAll('\\', '/').replace(/^\.\//, '')).filter(Boolean))].sort()
}

function exactList(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((item, index) => item === right[index])
}

export function reviewDecision(review) {
  const judgment = review?.judgment
  const verdict = review?.verdict
  if (judgment !== undefined && !REVIEW_DECISIONS.has(judgment)) return { value: null, error: 'REVIEW_DECISION_INVALID' }
  if (verdict !== undefined && verdict !== 'APPROVE' && !REVIEW_DECISIONS.has(verdict)) return { value: null, error: 'REVIEW_DECISION_INVALID' }
  if (judgment !== undefined && verdict !== undefined && judgment !== verdict) return { value: null, error: 'REVIEW_DECISION_CONFLICT' }
  if (judgment === undefined && verdict === undefined) return { value: null, error: 'REVIEW_DECISION_MISSING' }
  return { value: judgment ?? verdict, error: null }
}

// MEDIUM/HIGH slices and any slice that binds a review receipt always require
// that receipt. A slice with its own risk follows the escalation persisted in
// its verification receipt; null means that evidence is missing or malformed.
export function sliceReviewRequired(plan, slice, verification) {
  if (slice.review?.required === true || Boolean(slice.receipt_refs?.review)) return true
  if (slice.risk === undefined) return ['MEDIUM', 'HIGH'].includes(String(plan.risk?.level ?? '').toUpperCase())

  const escalation = verification?.escalation
  const levels = ['LOW', 'MEDIUM', 'HIGH']
  if (!levels.includes(slice.risk?.level) || !levels.includes(escalation?.risk) ||
      !['NO_REVIEW', 'REVIEW_REQUIRED'].includes(escalation?.decision)) return null
  return escalation.decision === 'REVIEW_REQUIRED' ||
    Math.max(levels.indexOf(slice.risk.level), levels.indexOf(escalation.risk)) > 0
}

// A `verified` slice is final-ready without review only when its verification
// receipt recorded the LOW NO_REVIEW path (P2.2). The Plan projection comes from
// the Lead's template, so it can add a review requirement but never waive one.
export function noReviewFinalReady(plan, slice, verification) {
  if (slice?.status !== 'verified') return { ready: false, reason: 'NOT_VERIFIED' }
  const required = sliceReviewRequired(plan, slice, verification)
  const escalation = verification?.escalation
  if (required === true || escalation?.decision === 'REVIEW_REQUIRED' ||
      ['MEDIUM', 'HIGH'].includes(escalation?.risk)) return { ready: false, reason: 'REVIEW_REQUIRED' }
  if (required !== false || escalation?.decision !== 'NO_REVIEW' || escalation?.risk !== 'LOW') {
    return { ready: false, reason: 'NO_REVIEW_EVIDENCE_INVALID' }
  }
  return { ready: true, reason: null }
}

export function receiptKindsForAttemptStatus(status) {
  if (status === 'reviewed') return ['implementation', 'verification', 'review']
  if (status === 'verified') return ['implementation', 'verification']
  if (status === 'checkpointed') return ['implementation']
  return []
}

function validEvidenceRef(ref, expectedPaths) {
  if (!ref || typeof ref !== 'object' || Array.isArray(ref) || typeof ref.path !== 'string' || !expectedPaths.includes(ref.path)) return false
  if (ref.unit_index !== undefined) return Number.isInteger(ref.unit_index) && ref.unit_index >= 0 && EVIDENCE_SET_DIGEST.test(ref.evidence_set_digest ?? '')
  return Number.isInteger(ref.hunk_index) && ref.hunk_index >= 0 && DIGEST.test(ref.body_digest ?? '')
}

function unitGroups(refs) {
  const groups = []
  for (const ref of refs) {
    if (groups.at(-1)?.digest === ref.evidence_set_digest) groups.at(-1).refs.push(ref)
    else groups.push({ digest: ref.evidence_set_digest, refs: [ref] })
  }
  return groups
}

function orderedEvidenceRefs(refs, expectedPaths) {
  if (!Array.isArray(refs) || !refs.length || refs.some(ref => !validEvidenceRef(ref, expectedPaths))) return false
  const firstPaths = []
  for (const ref of refs) if (firstPaths.at(-1) !== ref.path) firstPaths.push(ref.path)
  if (!exactList(firstPaths, expectedPaths)) return false
  const unitRefs = refs.every(ref => ref.unit_index !== undefined)
  if (unitRefs) {
    // One evidence set, or consecutive split sets (F-41-1): unit indexes restart
    // at 0 in each set and a set digest never reappears after its group ends.
    const groups = unitGroups(refs)
    return new Set(groups.map(group => group.digest)).size === groups.length &&
      groups.every(group => group.refs.every((ref, index) => ref.unit_index === index))
  }
  if (refs.some(ref => ref.unit_index !== undefined)) return false
  const seen = new Set()
  const nextHunk = new Map()
  for (const ref of refs) {
    const key = ref.path + ':' + ref.hunk_index
    if (seen.has(key) || ref.hunk_index !== (nextHunk.get(ref.path) ?? 0)) return false
    seen.add(key)
    nextHunk.set(ref.path, ref.hunk_index + 1)
  }
  return true
}

export function reviewEvidenceFreshness(review, expectedPaths, expectedCommit, expectedRiskDigest) {
  const decision = reviewDecision(review)
  if (decision.error || decision.value !== 'APPROVE') return { status: 'INVALID', reason: decision.error ?? 'REVIEW_NOT_APPROVED' }
  if (review.reviewed_commit !== expectedCommit) return { status: 'STALE', reason: 'REVIEWED_COMMIT_MISMATCH' }
  if (!DIGEST.test(expectedRiskDigest ?? '') || review.risk_context_digest !== expectedRiskDigest) return { status: 'STALE', reason: 'RISK_CONTEXT_DIGEST_MISMATCH' }
  const paths = canonicalPaths(expectedPaths)
  if (!exactList(paths, expectedPaths) || !orderedEvidenceRefs(review.evidence_refs, paths)) return { status: 'INVALID', reason: 'REVIEW_EVIDENCE_INVALID' }
  const refs = review.evidence_refs
  const sources = refs.every(ref => ref.unit_index !== undefined) ? unitGroups(refs).map(group => group.digest) : null
  const expectedScope = !sources ? digestValue({ paths, refs })
    : sources.length === 1 ? digestValue({ paths, source: sources[0] })
      : digestValue({ paths, sources })
  if (!DIGEST.test(review.scope_digest ?? '') || review.scope_digest !== expectedScope) return { status: 'STALE', reason: 'REVIEW_SCOPE_DIGEST_MISMATCH' }
  const declared = typeof review.freshness === 'string' ? review.freshness : review.freshness?.status
  if (declared !== undefined && !['FRESH_CANDIDATE', 'FRESH_REUSED', 'FRESH'].includes(declared)) return { status: 'INVALID', reason: 'REVIEW_FRESHNESS_INVALID' }
  return { status: declared ?? 'FRESH_REUSED', reason: null }
}

// Review receipts written by the V4 action kernel carry exact-scope bindings
// (`judgment`, ordered `evidence_refs`, `scope_digest`) and are schema 2.
// Schema 1 receipts exist in two shapes: kernel-era receipts that already carry
// those bindings, and legacy receipts (`verdict` plus declared `freshness`, no
// `scope_digest` key) written before the binding contract. Legacy receipts are admissible only when
// Git ancestry proves they predate that contract; callers enforce the ancestry.
export const REVIEW_RECEIPT_SCHEMA_VERSION = 2
export const LEGACY_REVIEW_RECEIPT_CUTOFF = 'f58969aadad06163d35169ed8cbfb58264103122'

export function reviewReceiptDialect(review) {
  if (!review || typeof review !== 'object' || Array.isArray(review)) return 'invalid'
  // The kernel always writes the scope_digest key; legacy producers never did.
  const bound = Object.hasOwn(review, 'scope_digest')
  if (review.schema_version === REVIEW_RECEIPT_SCHEMA_VERSION) {
    return review.judgment !== undefined && review.verdict === undefined && Array.isArray(review.evidence_refs) &&
      typeof review.scope_digest === 'string' ? 'bound' : 'invalid'
  }
  if (review.schema_version !== 1) return 'invalid'
  if (bound) return 'bound'
  return review.verdict !== undefined && review.freshness !== undefined ? 'legacy' : 'invalid'
}

export function legacyReviewFreshness(review, expectedCommit, expectedRiskDigest) {
  const decision = reviewDecision(review)
  if (decision.error || decision.value !== 'APPROVE') return { status: 'INVALID', reason: decision.error ?? 'REVIEW_NOT_APPROVED' }
  if (review.reviewed_commit !== expectedCommit) return { status: 'STALE', reason: 'REVIEWED_COMMIT_MISMATCH' }
  if (!DIGEST.test(expectedRiskDigest ?? '') || review.risk_context_digest !== expectedRiskDigest) return { status: 'STALE', reason: 'RISK_CONTEXT_DIGEST_MISMATCH' }
  const declared = typeof review.freshness === 'string' ? review.freshness : review.freshness?.status
  if (!['FRESH_CANDIDATE', 'FRESH_REUSED', 'FRESH'].includes(declared)) return { status: 'INVALID', reason: 'REVIEW_FRESHNESS_INVALID' }
  return { status: declared, reason: null }
}

/**
 * `soft` is the verifier's soft-path predicate for the slice (scope-policy `testPathClassifier` with the slice flags): a test
 * file it admits needs no recipe coverage, so the verifier leaves it out of both matchedPaths and unmatchedPaths
 * (check-verification.mjs runRecipe/aggregateResults). Such a changed path is accounted for only when the predicate, recomputed
 * here from the committed Plan, still admits it; without a predicate every changed path must be matched, covered or unmatched.
 * A covered path (coveredPaths, which includes derived_coverage: a new file a recipe claims by directory, Story 5.3 A) is
 * accounted for too: the verifier ran that recipe's checks for it, so it is neither unmapped nor missing.
 */
export function inferCanonicalApplicability(canonical, expectedPaths, { soft = null } = {}) {
  if (canonical?.applicability === 'APPLICABLE' || canonical?.applicability === 'NOT_APPLICABLE') return canonical.applicability
  const paths = canonicalPaths(expectedPaths)
  const changed = canonicalPaths(canonical?.changedPaths)
  const matched = canonicalPaths(canonical?.matchedPaths)
  const unmatched = canonicalPaths(canonical?.unmatchedPaths)
  const covered = canonicalPaths(canonical?.coveredPaths)
  const dependencyOnly = canonicalPaths(canonical?.dependencyOnlyPaths)
  // A schema-2 aggregate of several recipes has featureId null; it is applicable when
  // every recipe is named and at least one changed path matched (Story 2.2 F-22-2).
  const aggregate = canonical?.schema_version === 2 && Array.isArray(canonical.recipes) && canonical.recipes.length > 0 &&
    canonical.recipes.every(recipe => typeof recipe?.featureId === 'string' && recipe.featureId)
  const named = typeof canonical?.featureId === 'string' && canonical.featureId
  if (!canonical || !(named || aggregate) || !exactList(changed, paths)) return null
  if (!named && !matched.length) return null
  if ([...matched, ...unmatched, ...covered, ...dependencyOnly].some(item => !paths.includes(item))) return null
  const accounted = new Set([...matched, ...unmatched, ...covered])
  if (paths.some(item => !accounted.has(item) && !(typeof soft === 'function' && soft(item) === true))) return null
  if (dependencyOnly.some(item => !unmatched.includes(item))) return null
  return 'APPLICABLE'
}

// ---- One human_approval predicate (P6c step 2) ---------------------------------
// Every call site that asks "is this approval valid?" goes through validateApproval.
// A dialect fixes which checks run, in which order, and which reason codes they
// emit, so each site keeps the exact verdicts and codes it had before the four
// copies were merged. A group is an else-if chain: its first failing check wins.
// An approval a site rejected must never become accepted by changing a dialect.
const APPROVAL_DIGESTS = [
  'story_normative_digest', 'finalization_receipt_digest', 'done_gate_summary_digest', 'scope_paths_digest',
  'implementation_commit_set_digest', 'final_scope_digest', 'final_scoped_tree_digest'
]
const APPROVAL_SENSITIVE_FIELDS = ['account_id', 'approver_id', 'email', 'transcript']
const APPROVAL_CODES = {
  schema: 'INVALID_HUMAN_APPROVAL_SCHEMA_VERSION', approver: 'INVALID_HUMAN_APPROVER_TYPE',
  decision: 'HUMAN_APPROVAL_DECISION_NOT_APPROVED', timestamp: 'INVALID_HUMAN_APPROVAL_TIMESTAMP',
  action: 'HUMAN_APPROVAL_ACTION_MISMATCH', disclosures: 'DISCLOSURES_NOT_ACKNOWLEDGED',
  reviewHeadFormat: 'INVALID_HUMAN_APPROVAL_REVIEW_HEAD', commitFormat: 'INVALID_HUMAN_APPROVAL_COMMIT',
  commitIsReviewHead: 'HUMAN_APPROVAL_COMMIT_REVIEW_HEAD_MISMATCH'
}
const digestChecks = fields => fields.map(field => [`digest:${field}`])
const APPROVAL_DIALECTS = {
  // inspectCompletion: all field errors, deduplicated.
  completion: {
    notObject: 'HUMAN_APPROVAL_MISSING', unique: true,
    codes: { story_id: 'HUMAN_APPROVAL_STORY_ID_MISMATCH', reviewHeadExpected: 'HUMAN_APPROVAL_REVIEW_HEAD_MISMATCH' },
    groups: [['schema'], ['story_id'], ['approver'], ['decision'], ['timestamp'], ['action'], ['disclosures'],
      ...digestChecks(APPROVAL_DIGESTS), ['reviewHeadFormat', 'reviewHeadExpected'], ['commitFormat', 'commitIsReviewHead']]
  },
  // validateSeparatedPlan: Plan-embedded approval against plan.finalization.
  plan: {
    notObject: 'INVALID_HUMAN_APPROVAL',
    codes: { sensitive: 'HUMAN_APPROVAL_SENSITIVE_FIELD', commitFresh: 'HUMAN_APPROVAL_COMMIT_STALE', story_id: 'INVALID_HUMAN_APPROVAL_STORY_ID' },
    mismatch: {
      story_normative_digest: 'HUMAN_APPROVAL_STORY_DIGEST_MISMATCH', finalization_receipt_digest: 'HUMAN_APPROVAL_RECEIPT_DIGEST_MISMATCH',
      scope_paths_digest: 'HUMAN_APPROVAL_SCOPE_DIGEST_MISMATCH', implementation_commit_set_digest: 'HUMAN_APPROVAL_COMMIT_SET_DIGEST_MISMATCH',
      final_scope_digest: 'HUMAN_APPROVAL_FINAL_SCOPE_DIGEST_MISMATCH', final_scoped_tree_digest: 'HUMAN_APPROVAL_TREE_DIGEST_MISMATCH'
    },
    groups: [['sensitive'], ['schema'], ['approver'], ['decision'], ['action'], ['disclosures'], ['timestamp'],
      ['commitFormat', 'commitFresh'], ['reviewHeadFormat', 'commitIsReviewHead'], ['story_id'],
      ...digestChecks(APPROVAL_DIGESTS.filter(field => field !== 'done_gate_summary_digest')), ['format:done_gate_summary_digest']]
  },
  // classifyFinalizationRecovery: durable approval, stops at the first failure so git is only asked when needed.
  recovery: {
    notObject: 'APPROVAL_INVALID', single: 'APPROVAL_INVALID', stopAtFirst: true,
    groups: [['schema'], ['approver'], ['decision'], ['action'], ['disclosures'], ['eq:story_id'],
      ...['story_normative_digest', 'finalization_receipt_digest', 'scope_paths_digest', 'implementation_commit_set_digest', 'final_scope_digest', 'final_scoped_tree_digest'].map(field => [`eq:${field}`]),
      ['reviewHeadFormat', 'commitIsReviewHead'], ['reviewHeadGit'], ['commitFormat'], ['ancestor'], ['pathsAllowed']]
  },
  // inspectFinalization on a Plan that is not yet at review: any difference from the live receipt is stale.
  preflight: {
    notObject: 'HUMAN_APPROVAL_STALE', single: 'HUMAN_APPROVAL_STALE', unique: true,
    groups: [['decisionLoose'], ['eq:story_id'], ['eq:story_normative_digest'], ['eq:scope_paths_digest'],
      ['eq:implementation_commit_set_digest'], ['eq:final_scoped_tree_digest'], ['approvedHead']]
  }
}

function approvalExpected(field, receipt, plan) {
  if (field === 'story_id' || field === 'story_normative_digest') return plan?.[field]
  return field === 'final_scope_digest' ? receipt?.final_scoped_tree_digest : receipt?.[field]
}

// Returns null when the check passes, otherwise 'invalid' (malformed or wrong) or 'mismatch' (well formed, differs).
function approvalCheck(id, a, receipt, plan, facts) {
  const [kind, field] = id.split(':')
  const fail = ok => ok ? null : 'invalid'
  switch (kind) {
    case 'sensitive': return fail(!Object.keys(a).some(key => APPROVAL_SENSITIVE_FIELDS.includes(key)))
    case 'schema': return fail(a.schema_version === 1)
    case 'approver': return fail(a.approver_type === 'human')
    case 'decision': return fail(a.decision === 'APPROVED')
    case 'decisionLoose': return fail(a.decision === undefined || a.decision === 'APPROVE')
    case 'timestamp': return fail(typeof a.approved_at === 'string' && !Number.isNaN(Date.parse(a.approved_at)))
    case 'action': return fail(a.approved_action === 'complete_story')
    case 'disclosures': return fail(a.disclosures_acknowledged === true)
    case 'story_id': return fail(a.story_id === plan?.story_id)
    case 'digest':
      if (!DIGEST.test(a[field] ?? '')) return 'invalid'
      return a[field] === approvalExpected(field, receipt, plan) ? null : 'mismatch'
    case 'format': return fail(DIGEST.test(a[field] ?? ''))
    case 'eq': return fail(a[field] === approvalExpected(field, receipt, plan))
    case 'reviewHeadFormat': return fail(SHA.test(a.approved_review_head ?? ''))
    case 'reviewHeadExpected': return a.approved_review_head === facts.expectedReviewHead ? null : 'mismatch'
    case 'reviewHeadGit': return fail(facts.reviewHead === a.approved_review_head)
    case 'commitFormat': return fail(SHA.test(a.approved_commit ?? ''))
    case 'commitIsReviewHead': return a.approved_review_head === a.approved_commit ? null : 'mismatch'
    case 'commitFresh': return facts.commitState(a.approved_commit) === 'FRESH' ? null : 'mismatch'
    case 'ancestor': return fail(facts.ancestor())
    case 'pathsAllowed': return fail(facts.pathsAllowed())
    case 'approvedHead': return fail((a.approved_head ?? a.approved_commit) === facts.approvedHead)
    default: throw new Error(`UNKNOWN_APPROVAL_CHECK:${id}`)
  }
}

function approvalReason(dialect, id, status) {
  if (dialect.single) return dialect.single
  if (dialect.codes?.[id]) return dialect.codes[id]
  const [, field] = id.split(':')
  if (!field) return APPROVAL_CODES[id]
  return status === 'invalid' ? `INVALID_HUMAN_APPROVAL_${field.toUpperCase()}` : dialect.mismatch?.[field] ?? `HUMAN_APPROVAL_${field.toUpperCase()}_MISMATCH`
}

// validateApproval(approval, receipt, plan, headFacts, dialect) -> reason codes, [] when valid.
//  receipt   {finalization_receipt_digest, done_gate_summary_digest, scope_paths_digest,
//             implementation_commit_set_digest, final_scoped_tree_digest}
//  plan      {story_id, story_normative_digest}
//  headFacts git facts the dialect needs (lazy functions, so git runs only when reached)
export function validateApproval(approval, receipt, plan, headFacts, dialect) {
  const spec = APPROVAL_DIALECTS[dialect]
  if (!spec) throw new Error(`UNKNOWN_APPROVAL_DIALECT:${dialect}`)
  if (!approval || typeof approval !== 'object' || Array.isArray(approval)) return [spec.notObject]
  const reasons = []
  for (const group of spec.groups) {
    for (const id of group) {
      const status = approvalCheck(id, approval, receipt, plan, headFacts ?? {})
      if (!status) continue
      reasons.push(approvalReason(spec, id, status))
      break
    }
    if (spec.stopAtFirst && reasons.length) break
  }
  return spec.unique ? [...new Set(reasons)] : reasons
}

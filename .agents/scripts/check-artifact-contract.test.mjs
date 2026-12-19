import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { inspectStory, normativeDigest, readReceiptForAttempt, receiptDigest, validateTaskSlices, validateReceipt } from './check-artifact-contract.mjs'

const fixture = path.resolve('.agents/scripts/fixtures/artifact-contract')
const source = readFileSync(path.join(fixture, 'story-9-1.md'), 'utf8').replaceAll('\r\n', '\n')
const basePlan = JSON.parse(readFileSync(path.join(fixture, 'plan.json'), 'utf8'))
const baseReceipt = JSON.parse(readFileSync(path.join(fixture, 'receipt.json'), 'utf8'))
const story = () => inspectStory(source)
const plan = () => structuredClone(basePlan)
const replace = (a, b) => source.replace(a, b)

test('ready canonical Story is valid and completion-only sections are optional', () => {
  assert.deepEqual(story().errors, [])
  assert.equal(plan().story.normative_digest, normativeDigest(story()))
  assert.deepEqual(validateReceipt(fixture, plan(), 'A', 'implementation'), [])
  assert.equal(inspectStory(source.slice(0, source.indexOf('## Dev Agent Record'))).errors.length, 0)
  assert.equal(inspectStory(replace('Pending.', 'Completed.')).errors.length, 0)
})

test('unmarked requirement prose is rejected instead of silently omitted from digest', () => {
  assert.ok(inspectStory(source.replace('## Dev Agent Record', 'A second journal must be encrypted.\n\n## Dev Agent Record')).errors.includes('UNMARKED_CONTENT'))
})

for (const [name, text, reason] of [
  ['missing Story', source.replace(/<!-- v4:story:start -->[\s\S]*?<!-- v4:story:end -->/, ''), 'MISSING_STORY'],
  ['missing AC', replace('- AC-1: An authenticated reader can save one entry.\n- AC-2: The saved entry can be read back.', ''), 'MISSING_AC'],
  ['duplicate AC', replace('AC-2:', 'AC-1:'), 'DUPLICATE_AC_ID'],
  ['missing Tasks', source.replace(/<!-- v4:tasks:start -->[\s\S]*?<!-- v4:tasks:end -->/, ''), 'MISSING_TASKS'],
  ['duplicate Task', replace('T-2 [AC-2]', 'T-1 [AC-2]'), 'DUPLICATE_TASK_ID'],
  ['unknown Task AC', replace('T-2 [AC-2]', 'T-2 [AC-9]'), 'UNKNOWN_AC_REF'],
]) test(name, () => assert.ok(inspectStory(text).errors.includes(reason)))

for (const [name, changed] of [
  ['AC text', replace('one entry.', 'two entries.')],
  ['Task text', replace('Add the save operation.', 'Add the encrypted save operation.')],
  ['Task AC mapping', replace('T-2 [AC-2]', 'T-2 [AC-1]')],
  ['readiness dependency', replace('dependencies: none', 'dependencies: Story 9.0')],
  ['normative architecture reference', replace('fixture.md#ad-1', 'fixture.md#ad-2')],
]) test(`${name} changes normative digest`, () => assert.notEqual(normativeDigest(story()), normativeDigest(inspectStory(changed))))

for (const [name, changed] of [
  ['Status', replace('status: ready-for-dev', 'status: in-progress')],
  ['Task checkbox', replace('- [ ] T-1', '- [x] T-1')],
  ['Completion Notes', replace('### Completion Notes\n\nPending.', '### Completion Notes\n\nComplete.')],
  ['File List', replace('### File List\n\nPending.', '### File List\n\nfile.php')],
  ['Change Log', replace('### Change Log\n\nPending.', '### Change Log\n\nToday')],
  ['AC evidence/results', replace('### AC evidence/results\n\nPending.', '### AC evidence/results\n\nPASS')],
]) test(`${name} does not change normative digest`, () => assert.equal(normativeDigest(story()), normativeDigest(inspectStory(changed))))

test('safe line endings and trailing whitespace do not change digest', () => {
  assert.equal(normativeDigest(story()), normativeDigest(inspectStory(source.replaceAll('\n', '\r\n').replace('one entry.', 'one entry.  '))))
})

test('Markdown indentation inside narrative remains normative', () => {
  assert.notEqual(normativeDigest(story()), normativeDigest(inspectStory(replace('As a reader,', '    As a reader,'))))
})

test('multiple architecture references remain valid and normative', () => {
  const changed = replace('- architecture: docs/architecture/fixture.md#ad-1',
    '- architecture: docs/architecture/fixture.md#ad-1\n- architecture: docs/architecture/fixture.md#ad-2')
  assert.deepEqual(inspectStory(changed).errors, [])
  assert.notEqual(normativeDigest(story()), normativeDigest(inspectStory(changed)))
})

test('one Task to one slice, one Task to many slices, and many Tasks to one slice', () => {
  const s = story()
  const p = plan()
  assert.deepEqual(validateTaskSlices(s, p), [])
  p.slices[1].task_refs.push('T-1')
  assert.deepEqual(validateTaskSlices(s, p), [])
  p.slices[0].task_refs.push('T-2')
  p.slices.pop()
  assert.deepEqual(validateTaskSlices(s, p), [])
})

for (const [name, mutate, reason] of [
  ['unknown task ref', p => p.slices[0].task_refs.push('T-9'), 'UNKNOWN_TASK_REF'],
  ['uncovered Task', p => p.slices[1].task_refs = [], 'UNCOVERED_TASK'],
  ['cyclic dependency', p => p.slices[0].depends_on = ['B'], 'CYCLIC_SLICE_DEPENDENCY'],
]) test(name, () => { const p = plan(); mutate(p); assert.ok(validateTaskSlices(story(), p).includes(reason)) })

test('valid dependency chain passes', () => assert.deepEqual(validateTaskSlices(story(), plan()), []))

function receiptCase(mutateReceipt = () => {}, mutatePlan = () => {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'v4-receipt-'))
  const p = plan(), r = structuredClone(baseReceipt)
  mutateReceipt(r); mutatePlan(p)
  const bytes = JSON.stringify(r, null, 2) + '\n'
  writeFileSync(path.join(root, 'receipt.json'), bytes)
  p.slices[0].receipt_refs.implementation.digest = receiptDigest(r)
  return { root, p, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

function agyReceiptCase(mutateReceipt = () => {}, mutatePlan = () => {}) {
  return receiptCase(receipt => {
    receipt.worker = {
      executor: 'agy',
      orca: { run_id: 'run-fixture', task_id: 'task-fixture', dispatch_ids: ['ctx_fixture'] },
      attempt: 1,
      contract_sha256: 'a'.repeat(64),
      worker_report_sha256: 'b'.repeat(64),
      lead_vendor: 'codex',
      scope_gate: { schema: 'worker-scope-v1', status: 'PASS', base: receipt.baseline_commit, allowed: ['src/'], changed: ['src/a.js'] }
    }
    mutateReceipt(receipt)
  }, planValue => {
    planValue.slices[0].executor = 'agy'
    planValue.slices[0].scope = { paths: ['src/'] }
    planValue.slices[0].verification_obligations = ['node --check src/a.js']
    mutatePlan(planValue)
  })
}

test('valid receipt binds to checkpoint and referenced content', () => {
  const { root, p, cleanup } = receiptCase()
  try { assert.deepEqual(validateReceipt(root, p, 'A', 'implementation'), []) } finally { cleanup() }
})

test('valid AGY receipt binds worker evidence and its scope gate', () => {
  const { root, p, cleanup } = agyReceiptCase()
  try { assert.deepEqual(validateReceipt(root, p, 'A', 'implementation'), []) } finally { cleanup() }
})

// F-41-2 (Story 4.1, 2026-11-14): rework moved an AGY checkpoint into attempt_history, and the
// snapshot's missing executor made its worker evidence look UNEXPECTED.
test('AGY receipt in attempt history binds worker evidence to the slice executor and scope', () => {
  const { root, p, cleanup } = agyReceiptCase()
  try {
    const slice = p.slices[0]
    const attempt = { attempt_id: 1, status: 'checkpointed', baseline_commit: slice.baseline_commit,
      checkpoint_commit: slice.checkpoint_commit, subject_digest: slice.subject_digest,
      changed_paths_sha256: slice.changed_paths_sha256, receipt_refs: structuredClone(slice.receipt_refs) }
    assert.deepEqual(readReceiptForAttempt(root, p, 'A', attempt, 'implementation').errors, [])
    slice.scope = { paths: ['lib/'] }
    assert.ok(readReceiptForAttempt(root, p, 'A', attempt, 'implementation').errors.includes('WORKER_EVIDENCE_MISMATCH'))
    slice.executor = 'lead'
    assert.ok(readReceiptForAttempt(root, p, 'A', attempt, 'implementation').errors.includes('WORKER_EVIDENCE_UNEXPECTED'))
  } finally { cleanup() }
})

// V4 loosening P0 (2026-12-19): growing the slice scope later must not invalidate earlier worker evidence.
test('worker scope gate within a grown slice scope stays valid', () => {
  const { root, p, cleanup } = agyReceiptCase(() => {}, planValue => { planValue.slices[0].scope = { paths: ['src/', 'tests/e2e/quick-note.spec.ts'] } })
  try { assert.deepEqual(validateReceipt(root, p, 'A', 'implementation'), []) } finally { cleanup() }
})

// V4 loosening P3: `admitted` is informational; the receipt binding checks `allowed` only.
test('worker scope gate with admitted soft test files stays valid', () => {
  const { root, p, cleanup } = agyReceiptCase(receipt => { receipt.worker.scope_gate.admitted = ['tests/e2e/quick-note.spec.ts'] })
  try { assert.deepEqual(validateReceipt(root, p, 'A', 'implementation'), []) } finally { cleanup() }
})

test('worker scope gate allowing a path outside the slice scope is still a mismatch', () => {
  const { root, p, cleanup } = agyReceiptCase(receipt => { receipt.worker.scope_gate.allowed = ['src/', 'lib/'] })
  try { assert.ok(validateReceipt(root, p, 'A', 'implementation').includes('WORKER_EVIDENCE_MISMATCH')) } finally { cleanup() }
})

// validateAttemptRef (v4-separated-plan) loads every history attempt through readReceiptForAttempt, so this is the
// check a history attempt gets after a scope addition.
test('history attempt whose gate predates a scope addition has no worker evidence mismatch', () => {
  const { root, p, cleanup } = agyReceiptCase()
  try {
    const slice = p.slices[0]
    const attempt = { attempt_id: 1, status: 'checkpointed', baseline_commit: slice.baseline_commit,
      checkpoint_commit: slice.checkpoint_commit, subject_digest: slice.subject_digest,
      changed_paths_sha256: slice.changed_paths_sha256, receipt_refs: structuredClone(slice.receipt_refs) }
    slice.scope = { paths: ['src/', 'tests/e2e/quick-note.spec.ts'] }
    assert.deepEqual(readReceiptForAttempt(root, p, 'A', attempt, 'implementation').errors, [])
  } finally { cleanup() }
})

test('AGY implementation receipt requires worker evidence', () => {
  const { root, p, cleanup } = agyReceiptCase(receipt => delete receipt.worker)
  try { assert.ok(validateReceipt(root, p, 'A', 'implementation').includes('WORKER_EVIDENCE_MISSING')) } finally { cleanup() }
})

for (const [name, mutate] of [
  ['executor', receipt => receipt.worker.executor = 'lead'],
  ['scope-gate status', receipt => receipt.worker.scope_gate.status = 'FAIL'],
  ['scope-gate base', receipt => receipt.worker.scope_gate.base = 'c'.repeat(40)],
  ['scope-gate allowlist', receipt => receipt.worker.scope_gate.allowed = ['lib/']],
  ['missing scope gate', receipt => delete receipt.worker.scope_gate],
]) test(`AGY implementation receipt rejects worker ${name} mismatch`, () => {
  const { root, p, cleanup } = agyReceiptCase(mutate)
  try { assert.ok(validateReceipt(root, p, 'A', 'implementation').includes('WORKER_EVIDENCE_MISMATCH')) } finally { cleanup() }
})

test('lead implementation receipt rejects unexpected worker evidence', () => {
  const { root, p, cleanup } = receiptCase(receipt => {
    receipt.worker = { executor: 'agy' }
  })
  try { assert.ok(validateReceipt(root, p, 'A', 'implementation').includes('WORKER_EVIDENCE_UNEXPECTED')) } finally { cleanup() }
})

for (const [name, mutate, reason] of [
  ['wrong story ID', r => r.story_id = '9.2', 'STORY_ID_MISMATCH'],
  ['wrong slice ID', r => r.slice_id = 'B', 'SLICE_ID_MISMATCH'],
  ['wrong checkpoint SHA', r => r.checkpoint_commit = 'c'.repeat(40), 'CHECKPOINT_MISMATCH'],
  ['wrong changed path digest', r => r.changed_paths_sha256 = `sha256:${'3'.repeat(64)}`, 'CHANGED_PATHS_MISMATCH'],
  ['missing required identity', r => delete r.created_from_head, 'INVALID_RECEIPT_IDENTITY'],
]) test(name, () => { const { root, p, cleanup } = receiptCase(mutate); try { assert.ok(validateReceipt(root, p, 'A', 'implementation').includes(reason)) } finally { cleanup() } })

test('tampered referenced receipt digest fails', () => {
  const { root, p, cleanup } = receiptCase()
  try { p.slices[0].receipt_refs.implementation.digest = `sha256:${'f'.repeat(64)}`; assert.ok(validateReceipt(root, p, 'A', 'implementation').includes('RECEIPT_DIGEST_MISMATCH')) } finally { cleanup() }
})

test('receipt binding survives Git line-ending conversion', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'v4-receipt-eol-'))
  try {
    writeFileSync(path.join(root, 'receipt.json'), readFileSync(path.join(fixture, 'receipt.json'), 'utf8').replaceAll('\n', '\r\n'))
    assert.deepEqual(validateReceipt(root, plan(), 'A', 'implementation'), [])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('receipt detail changes never alter Story normative digest', () => {
  const before = normativeDigest(story())
  const { root, p, cleanup } = receiptCase(r => r.commands[0].environment = 'another fixture')
  try { assert.deepEqual(validateReceipt(root, p, 'A', 'implementation'), []); assert.equal(normativeDigest(story()), before) } finally { cleanup() }
})

function reviewReceiptCase(reviewer, findings, mutate = () => {}, executor = 'lead') {
  const f = receiptCase(receipt => {
    receipt.kind = 'review'
    receipt.schema_version = 2
    receipt.judgment = 'APPROVE'
    receipt.reviewer = reviewer
    if (findings !== undefined) receipt.findings = findings
    mutate(receipt)
  })
  const receipt = JSON.parse(readFileSync(path.join(f.root, 'receipt.json'), 'utf8'))
  f.p.slices[0].executor = executor
  f.p.slices[0].receipt_refs.review = { path: 'receipt.json', digest: receiptDigest(receipt) }
  return f
}

for (const [name, reviewer, findings, mutate, executor, reason] of [
  ['independent AGY lead', { type: 'lead', vendor: 'claude', independent: true }, [], () => {}, 'agy', null],
  ['independent Claude worker lead', { type: 'lead', vendor: 'claude', independent: true }, [], () => {}, 'claude', null],
  ['same lead', { type: 'lead', vendor: 'codex', independent: false }, undefined, () => {}, 'lead', null],
  ['human', { type: 'human', vendor: null, independent: false }, [], () => {}, 'agy', null],
  ['legacy string', 'same-lead', undefined, receipt => receipt.schema_version = 1, 'lead', null],
  ['independence mismatch', { type: 'lead', vendor: 'codex', independent: true }, [], () => {}, 'lead', 'REVIEWER_INDEPENDENCE_MISMATCH'],
  ['invalid type', { type: 'worker', vendor: null, independent: false }, [], () => {}, 'agy', 'REVIEWER_INVALID'],
  ['invalid vendor', { type: 'lead', vendor: 'other', independent: false }, [], () => {}, 'lead', 'REVIEWER_INVALID'],
  ['missing independence', { type: 'lead', vendor: 'codex' }, [], () => {}, 'lead', 'REVIEWER_INVALID'],
  ['schema1 structured reviewer', { type: 'lead', vendor: 'codex', independent: false }, [], receipt => receipt.schema_version = 1, 'lead', 'INVALID_RECEIPT_IDENTITY'],
  ['non-array findings', 'same-lead', {}, () => {}, 'lead', 'REVIEW_FINDINGS_INVALID'],
  ...['VALID', 'SPEC_AMBIGUITY', 'NEEDS_HUMAN_DECISION'].map(className => [className, 'same-lead', [{ id: 'F1', class: className, summary: 'Open', paths: ['src/a.js'] }], () => {}, 'lead', 'REVIEW_FINDINGS_OPEN']),
  ['false positive', 'same-lead', [{ id: 'F1', class: 'FALSE_POSITIVE', summary: 'Disproved', paths: [] }], () => {}, 'lead', null],
  ['verdict approval with open finding', 'same-lead', [{ id: 'F1', class: 'VALID', summary: 'Open', paths: [] }], receipt => { delete receipt.judgment; receipt.verdict = 'APPROVE'; receipt.schema_version = 1 }, 'lead', 'REVIEW_FINDINGS_OPEN'],
  ['conflicting decisions with findings', 'same-lead', [], receipt => receipt.verdict = 'CHANGES_REQUIRED', 'lead', 'REVIEW_DECISION_CONFLICT'],
  ['valid changes required', 'same-lead', [{ id: 'F1', class: 'VALID', summary: 'Fix', paths: ['src/a.js'] }], receipt => receipt.judgment = 'CHANGES_REQUIRED', 'lead', null],
  ['invalid class', 'same-lead', [{ id: 'F1', class: 'OTHER', summary: 'Open', paths: [] }], () => {}, 'lead', 'REVIEW_FINDINGS_INVALID'],
  ['unsafe path', 'same-lead', [{ id: 'F1', class: 'FALSE_POSITIVE', summary: 'Open', paths: ['../outside'] }], () => {}, 'lead', 'REVIEW_FINDINGS_INVALID'],
  ['duplicate finding', 'same-lead', [1, 2].map(() => ({ id: 'F1', class: 'FALSE_POSITIVE', summary: 'Disproved', paths: [] })), () => {}, 'lead', 'REVIEW_FINDINGS_INVALID']
]) test(`structured receipt ${name}`, () => {
  const f = reviewReceiptCase(reviewer, findings, mutate, executor)
  try {
    const errors = validateReceipt(f.root, f.p, 'A', 'review')
    if (reason) assert.ok(errors.includes(reason), JSON.stringify(errors))
    else assert.deepEqual(errors, [])
  } finally { f.cleanup() }
})

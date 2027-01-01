import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRegistryFixture } from './registry-test-fixture.mjs'
import { frontmatter } from './check-story-plan.mjs'
import { claimStory, readRegistryRecord, refreshStoryScope } from './story-registry.mjs'
import { CHAIN_AUTHORIZATION_PATH } from './v4-chain-authorization.mjs'
import { chainDecisionReport, diffPlans, loadChainDecisionReport, maintenanceRecordPath, recordPlanMaintenance, scopeOnlyViolations, validateMaintenanceRecord } from './v4-plan-maintenance.mjs'

// Night chain C3: Lead Plan maintenance record (NC-4), its scope refresh and the report helper.
const CLI = fileURLToPath(new URL('./v4-plan-maintenance.mjs', import.meta.url))
const PLAN = '_bmad-output/implementation-artifacts/story-9-1-plan.md'
const NOW = new Date('2026-12-13T01:00:00Z')

function chainFixture({ chain = true } = {}) {
  const f = createRegistryFixture()
  f.git(['config', 'core.autocrlf', 'false'])
  const digest = frontmatter(readFileSync(f.paths.plan, 'utf8')).story.normative_digest
  mkdirSync(path.dirname(path.join(f.root, CHAIN_AUTHORIZATION_PATH)), { recursive: true })
  writeFileSync(path.join(f.root, CHAIN_AUTHORIZATION_PATH), JSON.stringify({ schema_version: 1, chain_id: 'night-1', approver_type: 'human',
    approved_at: '2026-01-01T00:00:00Z', expires_at: '2999-01-01T00:00:00Z', forbidden_review_flags: [],
    stories: [{ id: '9.1', sprint_key: '9-1-fixture', plan_normative_digest: digest }] }))
  f.git(['add', CHAIN_AUTHORIZATION_PATH]); f.git(['commit', '-qm', 'authorize chain'])
  const claimed = claimStory(f.root, '9.1', { worktree: f.root, leadVendor: 'codex', session: 's1', ...(chain ? { chain: true } : {}) })
  assert.equal(claimed.status, 'APPLIED', JSON.stringify(claimed))
  const file = name => path.join(f.root, name)
  f.rewritePlan = change => writeFileSync(f.paths.plan, change(readFileSync(f.paths.plan, 'utf8')))
  f.commitAll = message => { f.git(['add', '-A']); f.git(['commit', '-qm', message]); return f.git(['rev-parse', 'HEAD']) }
  // The default maintenance: widen the scope and move the slice to the Claude worker.
  f.maintain = () => f.rewritePlan(text => text.replace('paths: [src/fixture.txt]', 'paths: [src/fixture.txt, src/extra.txt]\n    executor: claude\n    verification_obligations: [focused passes]'))
  f.read = name => JSON.parse(readFileSync(file(name), 'utf8'))
  return f
}

test('a maintenance commit is recorded with fields computed from the Plans, numbered and never overwritten', () => {
  const f = chainFixture()
  try {
    const before = f.git(['rev-parse', 'HEAD'])
    f.maintain(); f.commitAll('plan: widen scope')
    const first = recordPlanMaintenance(f.root, '9.1', { reason: 'extra file needed', beforeCommit: before, now: NOW })
    assert.equal(first.status, 'APPLIED', JSON.stringify(first))
    assert.equal(first.path, '_bmad-output/implementation-artifacts/story-9-1-plan-maintenance-1.json')
    const record = f.read(first.path)
    assert.deepEqual(validateMaintenanceRecord(record, '9.1'), [])
    assert.deepEqual({ ...record, before_plan_sha256: 'x', after_plan_sha256: 'y' }, { schema_version: 1, story_id: '9.1', chain_id: 'night-1', n: 1,
      reason: 'extra file needed', before_plan_sha256: 'x', after_plan_sha256: 'y', paths_added: ['src/extra.txt'], paths_removed: [],
      slices_changed: ['A'], executors_changed: [{ slice: 'A', from: 'lead', to: 'claude' }], recorded_at: NOW.toISOString() })
    assert.match(record.before_plan_sha256, /^[0-9a-f]{64}$/)
    assert.notEqual(record.before_plan_sha256, record.after_plan_sha256)
    // A second maintenance gets n = 2 and the first record is untouched.
    f.commitAll('record 1')
    const mid = f.git(['rev-parse', 'HEAD'])
    f.rewritePlan(text => text.replace('src/extra.txt]', 'src/other.txt]'))
    f.commitAll('plan: swap a path')
    const second = recordPlanMaintenance(f.root, '9.1', { reason: 'swap', beforeCommit: mid, now: NOW })
    assert.equal(second.record.n, 2)
    assert.deepEqual([second.record.paths_added, second.record.paths_removed], [['src/other.txt'], ['src/extra.txt']])
    assert.deepEqual(second.record.executors_changed, [])
    assert.deepEqual(f.read(first.path), record)
  } finally { f.cleanup() }
})

test('maintenance refuses a non-chain Story, an uncommitted Plan, an unchanged Plan and bad input', () => {
  const plain = chainFixture({ chain: false })
  try {
    const before = plain.git(['rev-parse', 'HEAD'])
    plain.maintain(); plain.commitAll('plan')
    const refused = recordPlanMaintenance(plain.root, '9.1', { reason: 'r', beforeCommit: before })
    assert.deepEqual([refused.status, refused.reasons], ['BLOCKED', ['CHAIN_NOT_COVERED']])
    assert.equal(existsSync(path.join(plain.root, maintenanceRecordPath('9.1', 1))), false)
  } finally { plain.cleanup() }
  const f = chainFixture()
  try {
    const before = f.git(['rev-parse', 'HEAD'])
    assert.deepEqual(recordPlanMaintenance(f.root, '9.1', { reason: 'r', beforeCommit: before }).reasons, ['PLAN_MAINTENANCE_NO_CHANGE'])
    assert.deepEqual(recordPlanMaintenance(f.root, '9.1', { reason: '', beforeCommit: before }).reasons, ['PLAN_MAINTENANCE_INPUT_INVALID'])
    assert.deepEqual(recordPlanMaintenance(f.root, '9.1', { reason: 'r', beforeCommit: 'nope' }).reasons, ['PLAN_MAINTENANCE_BEFORE_UNRESOLVED'])
    f.maintain()
    assert.deepEqual(recordPlanMaintenance(f.root, '9.1', { reason: 'r', beforeCommit: before }).reasons, ['PLAN_UNCOMMITTED'])
    f.commitAll('plan')
    f.rewritePlan(text => text.replace('executor: claude', 'executor: nobody'))
    f.commitAll('plan: broken executor')
    const invalid = recordPlanMaintenance(f.root, '9.1', { reason: 'r', beforeCommit: before })
    assert.deepEqual(invalid.reasons, ['PLAN_INVALID'])
    assert.ok(invalid.detail.includes('SLICE_EXECUTOR_INVALID'), invalid.detail.join())
  } finally { f.cleanup() }
})

for (const [name, change, detail] of [
  ['the Story normative digest changes in the Plan', f => f.rewritePlan(text => text.replace(/normative_digest: \S+/, `normative_digest: sha256:${'0'.repeat(64)}`)), 'STORY_NORMATIVE_DIGEST_CHANGED'],
  ['docs/product/epics.md changes', f => writeFileSync(path.join(f.root, 'docs/product/epics.md'), `${readFileSync(path.join(f.root, 'docs/product/epics.md'), 'utf8')}\nA new promise.\n`), 'EPICS_CHANGED'],
  ['an acceptance criterion of the Story file changes', f => writeFileSync(f.paths.story, readFileSync(f.paths.story, 'utf8').replace(/(- AC-1: .*)/, '$1 and also more')), 'STORY_ACCEPTANCE_CRITERIA_CHANGED'],
]) test(`maintenance refuses with PLAN_MAINTENANCE_CHANGES_PRODUCT_INTENT when ${name}`, () => {
  const f = chainFixture()
  try {
    const before = f.git(['rev-parse', 'HEAD'])
    f.maintain(); change(f); f.commitAll('plan and intent')
    const result = recordPlanMaintenance(f.root, '9.1', { reason: 'r', beforeCommit: before })
    assert.deepEqual([result.status, result.reasons, result.detail], ['BLOCKED', ['PLAN_MAINTENANCE_CHANGES_PRODUCT_INTENT'], [detail]], JSON.stringify(result))
    assert.equal(existsSync(path.join(f.root, maintenanceRecordPath('9.1', 1))), false)
  } finally { f.cleanup() }
})

test('diffPlans reports added and removed paths, changed and reordered slices and executor moves', () => {
  const slice = (id, paths, extra = {}) => ({ id, status: 'pending', scope: { paths }, ...extra })
  const before = { slices: [slice('A', ['a']), slice('B', ['b']), slice('C', ['c'])] }
  const after = { slices: [slice('A', ['a'], { status: 'done' }), slice('C', ['c', 'd'], { executor: 'claude' }), slice('D', ['e'])] }
  assert.deepEqual(diffPlans(before, after), { paths_added: ['d', 'e'], paths_removed: ['b'], slices_changed: ['B', 'C', 'D'],
    executors_changed: [{ slice: 'C', from: 'lead', to: 'claude' }] })
})

function maintained() {
  const f = chainFixture()
  const before = f.git(['rev-parse', 'HEAD'])
  f.maintain(); f.commitAll('plan: widen scope')
  const result = recordPlanMaintenance(f.root, '9.1', { reason: 'extra file', beforeCommit: before, now: NOW })
  assert.equal(result.status, 'APPLIED', JSON.stringify(result))
  return { f, before, result }
}

test('chain scope refresh applies exactly the committed record and keeps generation and chain', () => {
  const { f, result } = maintained()
  try {
    // The record is not committed yet.
    const uncommitted = refreshStoryScope(f.root, '9.1', 1, { chainMaintenance: result.path })
    assert.deepEqual([uncommitted.status, uncommitted.reasons], ['BLOCKED', ['MAINTENANCE_RECORD_UNCOMMITTED']])
    f.commitAll('record maintenance 1')
    // The owner-only form still refuses nothing new about plain refreshes: no flag, no chain authority.
    const applied = refreshStoryScope(f.root, '9.1', 1, { chainMaintenance: result.path })
    assert.equal(applied.status, 'APPLIED', JSON.stringify(applied))
    const record = readRegistryRecord(f.root, '9.1').record
    assert.deepEqual(record.declaredScope, ['src/extra.txt', 'src/fixture.txt'])
    assert.equal(record.generation, 1)
    assert.deepEqual(record.chain.chainId, 'night-1')
    assert.equal(record.scopeRefreshes.at(-1).chainMaintenance, 1)
    assert.deepEqual(record.scopeRefreshes.at(-1).addedPaths, ['src/extra.txt'])
    assert.equal(refreshStoryScope(f.root, '9.1', 1, { chainMaintenance: result.path }).status, 'NONE')
  } finally { f.cleanup() }
})

test('chain scope refresh also drops paths_removed and refuses a scope that is not exactly the record', () => {
  const { f, result } = maintained()
  try {
    f.commitAll('record maintenance 1')
    assert.equal(refreshStoryScope(f.root, '9.1', 1, { chainMaintenance: result.path }).status, 'APPLIED')
    const mid = f.git(['rev-parse', 'HEAD'])
    f.rewritePlan(text => text.replace('src/fixture.txt, src/extra.txt', 'src/extra.txt, src/more.txt'))
    f.commitAll('plan: swap')
    const second = recordPlanMaintenance(f.root, '9.1', { reason: 'swap', beforeCommit: mid, now: NOW })
    assert.deepEqual([second.record.paths_added, second.record.paths_removed], [['src/more.txt'], ['src/fixture.txt']])
    // Tamper with the record so it under-reports: committed, but the Plan scope no longer equals old + added - removed.
    const tampered = f.read(second.path)
    writeFileSync(path.join(f.root, second.path), JSON.stringify({ ...tampered, paths_added: [] }))
    f.commitAll('tampered record')
    assert.deepEqual(refreshStoryScope(f.root, '9.1', 1, { chainMaintenance: second.path }).reasons, ['SCOPE_REFRESH_NOT_MAINTENANCE_RECORD'])
    writeFileSync(path.join(f.root, second.path), JSON.stringify(tampered))
    f.commitAll('honest record')
    const applied = refreshStoryScope(f.root, '9.1', 1, { chainMaintenance: second.path })
    assert.equal(applied.status, 'APPLIED', JSON.stringify(applied))
    assert.deepEqual(applied.record.declaredScope, ['src/extra.txt', 'src/more.txt'])
    assert.deepEqual(applied.record.scopeRefreshes.at(-1).removedPaths, ['src/fixture.txt'])
  } finally { f.cleanup() }
})

test('chain scope refresh refuses a stale record, a bad path, a non-chain claim, and the plain form stays owner-additive', () => {
  const { f, result } = maintained()
  try {
    f.commitAll('record maintenance 1')
    assert.deepEqual(refreshStoryScope(f.root, '9.1', 1, { chainMaintenance: '../x.json' }).reasons, ['MAINTENANCE_RECORD_PATH_INVALID'])
    assert.deepEqual(refreshStoryScope(f.root, '9.1', 1, { chainMaintenance: PLAN }).reasons, ['MAINTENANCE_RECORD_PATH_INVALID'])
    assert.deepEqual(refreshStoryScope(f.root, '9.1', 1, { chainMaintenance: maintenanceRecordPath('9.1', 7) }).reasons, ['MAINTENANCE_RECORD_UNCOMMITTED'])
    // A later Plan edit makes the record stale (after_plan_sha256 no longer matches HEAD).
    f.rewritePlan(text => `${text}\n`)
    f.commitAll('plan: later edit')
    assert.deepEqual(refreshStoryScope(f.root, '9.1', 1, { chainMaintenance: result.path }).reasons, ['MAINTENANCE_RECORD_NOT_CURRENT'])
    // The plain form is unchanged: additive only, and it widens the scope without a record.
    assert.equal(refreshStoryScope(f.root, '9.1', 1).status, 'APPLIED')
  } finally { f.cleanup() }
  const plain = chainFixture({ chain: false })
  try {
    const before = plain.git(['rev-parse', 'HEAD'])
    plain.maintain(); plain.commitAll('plan')
    writeFileSync(path.join(plain.root, maintenanceRecordPath('9.1', 1)), JSON.stringify({ schema_version: 1 }))
    plain.commitAll('forged record')
    assert.deepEqual(refreshStoryScope(plain.root, '9.1', 1, { chainMaintenance: maintenanceRecordPath('9.1', 1) }).reasons, ['CHAIN_NOT_COVERED'])
    assert.equal(before.length > 0, true)
  } finally { plain.cleanup() }
})

test('the CLI refuses chain-maintenance refresh without a record and records through record/report', () => {
  const { f, before } = maintained()
  try {
    const run = (script, args) => JSON.parse(spawnSync(process.execPath, [script, ...args], { cwd: f.root, encoding: 'utf8', windowsHide: true }).stdout)
    const registry = fileURLToPath(new URL('./story-registry.mjs', import.meta.url))
    assert.deepEqual(run(registry, ['refresh-scope', '9.1', '--generation', '1', '--chain-maintenance', maintenanceRecordPath('9.1', 1)]).reasons, ['MAINTENANCE_RECORD_UNCOMMITTED'])
    assert.deepEqual(run(CLI, ['record', '9.1', '--reason']).reasons.length, 1)
    assert.equal(run(CLI, ['record', '9.1', '--reason', 'second', '--before', before]).record.n, 2)
    assert.deepEqual(run(CLI, ['report', '9.1']).report.maintenance.map(item => item.n), [1, 2])
  } finally { f.cleanup() }
})

const AI = { type: 'ai_reviewer', vendor: 'claude', independent: true, model: 'claude-opus-5-5', session_id: 's-1', prompt_digest: `sha256:${'d'.repeat(64)}` }
const resolved = { id: 'F-1', class: 'SPEC_AMBIGUITY', summary: 'ambiguous', paths: ['a'], resolution: { decision: 'use X', rationale: 'AC-1' } }

test('the report helper lists maintenance records, SPEC_AMBIGUITY resolutions and ai_reviewer approvals', () => {
  const lead = { type: 'lead', vendor: 'codex', independent: false }
  const report = chainDecisionReport({
    maintenance: [{ n: 2 }, { n: 1 }],
    reviews: [{ path: 'r/A-review-attempt-1.json', receipt: { slice_id: 'A', judgment: 'CHANGES_REQUIRED', reviewer: AI, findings: [{ id: 'F-9', class: 'VALID' }] } },
      { path: 'r/A-review-attempt-2.json', receipt: { slice_id: 'A', attempt_id: 2, judgment: 'APPROVE', reviewer: AI, findings: [resolved, { id: 'F-2', class: 'FALSE_POSITIVE' }] } },
      { path: 'r/B-review-attempt-1.json', receipt: { slice_id: 'B', judgment: 'APPROVE', reviewer: lead, findings: [] } }, null, 'junk'] })
  assert.deepEqual(report.maintenance.map(item => item.n), [1, 2])
  assert.deepEqual(report.specAmbiguityResolutions, [{ receipt: 'r/A-review-attempt-2.json', slice_id: 'A', attempt_id: 2, finding_id: 'F-1', summary: 'ambiguous', resolution: resolved.resolution }])
  assert.deepEqual(report.aiReviews.map(item => [item.receipt, item.judgment, item.attempt_id, item.model]), [['r/A-review-attempt-1.json', 'CHANGES_REQUIRED', 1, 'claude-opus-5-5'], ['r/A-review-attempt-2.json', 'APPROVE', 2, 'claude-opus-5-5']])
  assert.deepEqual(report.aiReviews[1].findings, [{ id: 'F-1', class: 'SPEC_AMBIGUITY' }, { id: 'F-2', class: 'FALSE_POSITIVE' }])
  assert.deepEqual(chainDecisionReport(), { maintenance: [], specAmbiguityResolutions: [], aiReviews: [] })
})

test('loadChainDecisionReport reads records and review receipts from a Story checkout', () => {
  const { f } = maintained()
  try {
    const dir = path.join(f.root, '_bmad-output/implementation-artifacts/receipts/story-9-1')
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'A-review-attempt-1.json'), JSON.stringify({ slice_id: 'A', judgment: 'APPROVE', reviewer: AI, findings: [resolved] }))
    writeFileSync(path.join(dir, 'A-verification-attempt-1.json'), '{}')
    writeFileSync(path.join(dir, 'A-review-attempt-2.json'), 'not json')
    const report = loadChainDecisionReport(f.root, '9.1')
    assert.deepEqual(report.maintenance.map(item => item.n), [1])
    assert.equal(report.specAmbiguityResolutions.length, 1)
    assert.equal(report.aiReviews.length, 1)
  } finally { f.cleanup() }
})

test('loadChainDecisionReport includes first-attempt receipts and orders them by slice, then attempt', () => {
  const { f } = maintained()
  try {
    const dir = path.join(f.root, '_bmad-output/implementation-artifacts/receipts/story-9-1')
    mkdirSync(dir, { recursive: true })
    for (const [name, slice] of [['B-review.json', 'B'], ['A-review-attempt-10.json', 'A'], ['A-review-attempt-2.json', 'A'], ['A-review.json', 'A'], ['A-review-2.json', 'A']]) {
      const attempt = /attempt-(\d+)/.exec(name)?.[1]
      writeFileSync(path.join(dir, name), JSON.stringify({ slice_id: slice, ...(attempt ? { attempt_id: Number(attempt) } : {}), judgment: 'APPROVE', reviewer: AI, findings: [] }))
    }
    assert.deepEqual(loadChainDecisionReport(f.root, '9.1').aiReviews.map(item => [path.posix.basename(item.receipt), item.attempt_id]),
      [['A-review.json', 1], ['A-review-attempt-2.json', 2], ['A-review-attempt-10.json', 10], ['B-review.json', 1]])
  } finally { f.cleanup() }
})

for (const block of ['human_approval', 'planning_approval', 'autopilot', 'readiness']) test(`maintenance refuses with PLAN_MAINTENANCE_TOUCHES_AUTHORITY when the ${block} block differs`, () => {
  const f = chainFixture()
  try {
    const before = f.git(['rev-parse', 'HEAD'])
    f.maintain()
    f.rewritePlan(text => /^slices:/m.test(text) ? text.replace(/^slices:/m, `${block}:\n  note: changed by maintenance\nslices:`) : text)
    f.commitAll('plan and authority')
    const result = recordPlanMaintenance(f.root, '9.1', { reason: 'r', beforeCommit: before })
    assert.deepEqual([result.status, result.reasons], ['BLOCKED', ['PLAN_MAINTENANCE_TOUCHES_AUTHORITY']], JSON.stringify(result))
    assert.ok(result.detail.includes(block), result.detail.join())
    assert.equal(existsSync(path.join(f.root, maintenanceRecordPath('9.1', 1))), false)
  } finally { f.cleanup() }
})

// V4 loosening P3: an additive scope change is recordable for a Story with an active Plan autopilot block.
function autopilotFixture({ revoked = false } = {}) {
  const f = chainFixture({ chain: false })
  const authorizedHead = f.git(['rev-parse', 'HEAD'])
  const digest = createHash('sha256').update(readFileSync(f.paths.plan, 'utf8'), 'utf8').digest('hex')
  const block = `autopilot:\n  schema_version: 1\n  authorized_at: "2026-12-13T00:00:00.000Z"\n  authorized_plan_digest: sha256:${digest}\n  authorized_head: ${authorizedHead}\n  budgets:\n    max_slices: 3\n    max_rework_per_slice: 1\n    max_minutes_per_slice: 60\n  lead_vendor: claude\n  revoked: ${revoked}\n`
  f.rewritePlan(text => text.replace(/\n---\n/, `\n${block}---\n`))
  f.commitAll('plan: authorize autopilot')
  f.before = f.git(['rev-parse', 'HEAD'])
  return f
}

test('scope-only maintenance is recorded for an autopilot Story that is not chain-covered', () => {
  const f = autopilotFixture()
  try {
    f.rewritePlan(text => text.replace('paths: [src/fixture.txt]', 'paths: [src/fixture.txt, src/extra.txt]'))
    f.commitAll('plan: add a consumer path')
    const result = recordPlanMaintenance(f.root, '9.1', { reason: 'consumer file', beforeCommit: f.before, now: NOW })
    assert.equal(result.status, 'APPLIED', JSON.stringify(result))
    assert.deepEqual([result.record.paths_added, result.record.paths_removed, result.record.executors_changed], [['src/extra.txt'], [], []])
    assert.match(result.record.chain_id, /^autopilot:[0-9a-f]{12}$/)
    assert.deepEqual(validateMaintenanceRecord(result.record, '9.1'), [])
  } finally { f.cleanup() }
})

test('autopilot maintenance refuses more than additive scope, and a revoked autopilot', () => {
  const f = autopilotFixture()
  try {
    f.maintain()
    f.commitAll('plan: widen scope and move executor')
    const result = recordPlanMaintenance(f.root, '9.1', { reason: 'r', beforeCommit: f.before })
    assert.deepEqual([result.status, result.reasons], ['BLOCKED', ['PLAN_MAINTENANCE_NOT_SCOPE_ONLY']], JSON.stringify(result))
    assert.ok(result.detail.includes('EXECUTOR_CHANGED'), result.detail.join())
    assert.equal(existsSync(path.join(f.root, maintenanceRecordPath('9.1', 1))), false)
  } finally { f.cleanup() }
  const revoked = autopilotFixture({ revoked: true })
  try {
    revoked.rewritePlan(text => text.replace('paths: [src/fixture.txt]', 'paths: [src/fixture.txt, src/extra.txt]'))
    revoked.commitAll('plan: add a consumer path')
    assert.deepEqual(recordPlanMaintenance(revoked.root, '9.1', { reason: 'r', beforeCommit: revoked.before }).reasons, ['CHAIN_NOT_COVERED'])
  } finally { revoked.cleanup() }
})

test('scopeOnlyViolations ignores scope paths and flags removed paths, executors and other slice edits', () => {
  const slice = (paths, extra = {}) => ({ id: 'A', status: 'pending', scope: { paths }, ...extra })
  assert.deepEqual(scopeOnlyViolations({ slices: [slice(['a'])] }, { slices: [slice(['a', 'b'], { status: 'done' })] }), [])
  assert.deepEqual(scopeOnlyViolations({ slices: [slice(['a', 'b'])] }, { slices: [slice(['a'])] }), ['PATHS_REMOVED'])
  assert.deepEqual(scopeOnlyViolations({ slices: [slice(['a'])] }, { slices: [slice(['a'], { executor: 'claude' })] }), ['EXECUTOR_CHANGED', 'SLICE_CHANGED:A'])
  assert.deepEqual(scopeOnlyViolations({ slices: [slice(['a'])] }, { slices: [slice(['a'], { risk: { level: 'LOW' } })] }), ['SLICE_CHANGED:A'])
})

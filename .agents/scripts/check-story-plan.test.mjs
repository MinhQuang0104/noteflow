import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { inspectStory, normativeDigest, receiptDigest } from './check-artifact-contract.mjs'
import { createV4Fixture } from './v4-architecture-fixture.mjs'
import { RISK_FLAG_ALIASES, canonicalRiskFlag } from './check-story-plan.mjs'

const script = path.resolve('.agents/scripts/check-story-plan.mjs')

function git(root, ...args) {
  const p = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  assert.equal(p.status, 0, p.stderr)
  return p.stdout.trim()
}

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'story-plan-'))
  mkdirSync(path.join(root, 'docs/product'), { recursive: true })
  mkdirSync(path.join(root, '_bmad-output/implementation-artifacts'), { recursive: true })
  const section = '### Story 9.1: Fixture\n\n**Acceptance Criteria:**\n\nDone.\n\n'
  const digest = createHash('sha256').update(section).digest('hex')
  writeFileSync(path.join(root, 'docs/product/epics.md'), `# Epic\n\n${section}### Story 9.2: Next\n`)
  writeFileSync(path.join(root, '_bmad-output/implementation-artifacts/sprint-status.yaml'), 'development_status:\n  epic-9: in-progress\n  9-1-fixture: in-progress\n')
  git(root, 'init', '-q')
  git(root, 'config', 'user.email', 'test@example.com')
  git(root, 'config', 'user.name', 'Test')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'fixture')
  const sha = git(root, 'rev-parse', 'HEAD')
  const plan = `---
schema_version: 1
story_id: "9.1"
source:
  path: docs/product/epics.md
  anchor: "#story-91-fixture"
  section_digest: "sha256:${digest}"
sprint_key: 9-1-fixture
execution_status: in-progress
lifecycle_snapshot: in-progress
current_slice: A
risk:
  level: LOW
slices:
  - id: A
    status: active
    depends_on: []
    checkpoint_commit: ${sha}
    review:
      reviewed_commit: ${sha}
blockers: []
next_action:
  kind: implement_slice
  target: A
---
`
  writeFileSync(path.join(root, '_bmad-output/implementation-artifacts/story-9-1-plan.md'), plan)
  return { root, plan, sha }
}

function check(root, id = '9.1') {
  const p = spawnSync(process.execPath, [script, 'check', id], { cwd: root, encoding: 'utf8' })
  return { code: p.status, json: JSON.parse(p.stdout) }
}

function withFixture(change, expectedStatus, expectedCode, reason) {
  const f = fixture()
  try {
    change(f)
    const result = check(f.root)
    assert.equal(result.code, expectedCode)
    assert.equal(result.json.status, expectedStatus)
    if (reason) assert.ok(result.json.reasons.includes(reason), JSON.stringify(result.json))
  } finally { rmSync(f.root, { recursive: true, force: true }) }
}

function inspectFixture(run) {
  const f = fixture()
  try { run(f) } finally { rmSync(f.root, { recursive: true, force: true }) }
}

function editPlan(f, from, to) {
  assert.ok(f.plan.includes(from))
  const file = path.join(f.root, '_bmad-output/implementation-artifacts/story-9-1-plan.md')
  writeFileSync(file, f.plan.replace(from, to))
}

test('autopilot record rejects malformed budgets and vendors', () => {
  const f = fixture()
  try {
    editPlan(f, 'blockers: []', `autopilot:\n  schema_version: 1\n  authorized_at: "2026-10-08T00:00:00.000Z"\n  authorized_plan_digest: sha256:${'a'.repeat(64)}\n  authorized_head: ${f.sha}\n  budgets:\n    max_slices: 0\n    max_rework_per_slice: 4\n    max_minutes_per_slice: 4\n  lead_vendor: unknown\n  revoked: false\nblockers: []`)
    const result = check(f.root)
    assert.equal(result.json.status, 'INVALID')
    assert.ok(result.json.reasons.includes('AUTOPILOT_INVALID'), JSON.stringify(result.json))
  } finally { rmSync(f.root, { recursive: true, force: true }) }
})

function schemaV2Fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'story-plan-v2-'))
  const storyPath = 'docs/story-9-1.md'
  const storyText = `---
story_id: "9.1"
title: Fixture finalization story
status: in-progress
---

# Story 9.1: Fixture finalization story

<!-- v4:story:start -->
As a user, I want a bounded fixture story.
<!-- v4:story:end -->

<!-- v4:ac:start -->
- AC-1: the fixture behavior is evidenced.
<!-- v4:ac:end -->

<!-- v4:tasks:start -->
- [x] T-1 [AC-1]: implement the fixture behavior.
<!-- v4:tasks:end -->

<!-- v4:readiness:start -->
- result: READY
- dependencies: none
<!-- v4:readiness:end -->

<!-- v4:references:start -->
- product: docs/product/epics.md#story-91-fixture-finalization-story
<!-- v4:references:end -->

<!-- v4:risk:start -->
- classification: MEDIUM
- invariant: fixture scope remains bounded.
<!-- v4:risk:end -->
`
  const story = inspectStory(storyText)
  const storyDigest = normativeDigest(story)
  const changedPaths = ['src/a.txt']
  const changedPathsDigest = `sha256:${createHash('sha256').update(`${changedPaths.join('\n')}\n`, 'utf8').digest('hex')}`

  mkdirSync(path.dirname(path.join(root, storyPath)), { recursive: true })
  mkdirSync(path.join(root, '_bmad-output/implementation-artifacts'), { recursive: true })
  writeFileSync(path.join(root, storyPath), storyText)
  writeFileSync(path.join(root, '_bmad-output/implementation-artifacts/sprint-status.yaml'),
    'development_status:\n  epic-9: in-progress\n  9-1-fixture: in-progress\n')
  git(root, 'init', '-q')
  git(root, 'config', 'user.email', 'test@example.com')
  git(root, 'config', 'user.name', 'Test')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'fixture baseline')
  const baseline = git(root, 'rev-parse', 'HEAD')

  mkdirSync(path.dirname(path.join(root, 'src/a.txt')), { recursive: true })
  writeFileSync(path.join(root, 'src/a.txt'), 'fixture\n')
  git(root, 'add', 'src/a.txt')
  git(root, 'commit', '-qm', 'fixture slice')
  const checkpoint = git(root, 'rev-parse', 'HEAD')
  const receiptDir = '_bmad-output/implementation-artifacts/receipts/story-9-1'
  const refs = {}
  for (const kind of ['implementation', 'verification', 'review']) {
    const receipt = {
      schema_version: 1,
      story_id: '9.1',
      slice_id: 'A',
      kind,
      checkpoint_commit: checkpoint,
      baseline_commit: baseline,
      subject_digest: changedPathsDigest,
      created_from_head: checkpoint,
      changed_paths_sha256: changedPathsDigest,
      commands: [{ command: `fixture ${kind}`, exit_code: 0, tool: 'fixture', environment: 'node-test' }]
    }
    const relative = `${receiptDir}/A-${kind}.json`
    mkdirSync(path.dirname(path.join(root, relative)), { recursive: true })
    writeFileSync(path.join(root, relative), `${JSON.stringify(receipt, null, 2)}\n`)
    refs[kind] = { path: relative, digest: receiptDigest(receipt) }
  }

  const plan = `---
schema_version: 2
story_id: "9.1"
story:
  path: ${storyPath}
  normative_digest: ${storyDigest}
sprint_key: 9-1-fixture
lifecycle_snapshot: in-progress
execution_status: in-progress
current_slice: A
risk:
  level: MEDIUM
slices:
  - id: A
    status: reviewed
    depends_on: []
    task_refs: [T-1]
    baseline_commit: ${baseline}
    checkpoint_commit: ${checkpoint}
    subject_digest: ${changedPathsDigest}
    changed_paths_sha256: ${changedPathsDigest}
    receipt_refs:
      implementation:
        path: ${refs.implementation.path}
        digest: ${refs.implementation.digest}
      verification:
        path: ${refs.verification.path}
        digest: ${refs.verification.digest}
      review:
        path: ${refs.review.path}
        digest: ${refs.review.digest}
    review:
      required: true
      verdict: APPROVE
blockers: []
unresolved_questions: []
next_action:
  kind: finalize_story
  target: story
---
`
  const planPath = path.join(root, '_bmad-output/implementation-artifacts/story-9-1-plan.md')
  writeFileSync(planPath, plan)
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'fixture metadata')
  return { root }
}

test('valid READY fixture', () => withFixture(() => {}, 'READY', 0))

for (const [risk, expectedReason] of [
  ['\n      level: LOW\n      flags: []', null],
  ['\n      level: LOW', null],
  ['\n      level: HIGH\n      flags: []', 'SLICE_RISK_EXCEEDS_STORY'],
  ['\n      level: LOW\n      flags: [security]', 'SLICE_RISK_EXCEEDS_STORY'],
  ['\n      level: UNKNOWN\n      flags: []', 'SLICE_RISK_INVALID'],
  ['\n      level: LOW\n      flags: security', 'SLICE_RISK_INVALID'],
  ['\n      level: LOW\n      flags: [null]', 'SLICE_RISK_INVALID'],
  ['LOW', 'SLICE_RISK_INVALID'],
]) test(`optional slice risk validates ${risk}`, () => {
  const f = createV4Fixture({ schemaVersion: 2, state: 'pending' })
  try {
    writeFileSync(f.paths.plan, readFileSync(f.paths.plan, 'utf8').replace('slices:', 'risk:\n  level: LOW\nslices:').replace('    depends_on: []', `    depends_on: []\n    risk: ${risk}`))
    const result = check(f.root, '9.1')
    if (expectedReason) {
      assert.equal(result.json.status, 'INVALID', JSON.stringify(result.json))
      assert.ok(result.json.reasons.includes(expectedReason), JSON.stringify(result.json))
    } else assert.equal(result.json.status, 'READY', JSON.stringify(result.json))
  } finally { f.cleanup() }
})
test('schema-v2 fixture remains readable before finalization', () => {
  const f = schemaV2Fixture()
  try {
    const result = check(f.root, '9.1')
    assert.equal(result.code, 0, JSON.stringify(result.json))
    assert.equal(result.json.valid, true)
    assert.equal(result.json.status, 'READY')
    assert.equal(result.json.storyStatus, 'in-progress')
    assert.equal(result.json.lifecycleSnapshot, 'in-progress')
    assert.equal(result.json.actualLifecycle, 'in-progress')
    assert.deepEqual(result.json.nextAction, { kind: 'finalize_story', target: 'story' })
  } finally {
    rmSync(f.root, { recursive: true, force: true })
  }
})

function agyPlanFixture(edit = text => text) {
  const fixture = createV4Fixture({ schemaVersion: 2, state: 'pending' })
  const original = readFileSync(fixture.paths.plan, 'utf8')
  writeFileSync(fixture.paths.plan, edit(original.replace(
    '    depends_on: []',
    '    depends_on: []\n    executor: agy\n    scope:\n      paths: [src/]\n    verification_obligations: [node --test src/a.test.js]',
  )))
  return fixture
}

test('schema-v2 AGY slice requires and accepts a normalized product scope and checks', () => {
  const fixture = agyPlanFixture()
  try {
    const result = check(fixture.root, '9.1')
    assert.equal(result.code, 0, JSON.stringify(result.json))
    assert.equal(result.json.status, 'READY')
  } finally { fixture.cleanup() }
})

for (const [name, edit, reason] of [
  ['invalid executor', text => text.replace('executor: agy', 'executor: robot'), 'SLICE_EXECUTOR_INVALID'],
  ['missing AGY scope', text => text.replace('    scope:\n      paths: [src/]\n', ''), 'AGY_SCOPE_REQUIRED'],
  ['invalid AGY scope entry', text => text.replace('paths: [src/]', 'paths: [./src/]'), 'AGY_SCOPE_INVALID'],
  ['authority AGY scope entry', text => text.replace('paths: [src/]', 'paths: [.agents/]'), 'AGY_SCOPE_AUTHORITY_PATH'],
  ['missing AGY checks', text => text.replace('verification_obligations: [node --test src/a.test.js]', 'verification_obligations: []'), 'AGY_CHECKS_REQUIRED'],
]) test(`schema-v2 AGY slice rejects ${name}`, () => {
  const fixture = agyPlanFixture(edit)
  try {
    const result = check(fixture.root, '9.1')
    assert.equal(result.code, 3, JSON.stringify(result.json))
    assert.equal(result.json.status, 'INVALID')
    assert.ok(result.json.reasons.includes(reason), JSON.stringify(result.json))
  } finally { fixture.cleanup() }
})

test('schema-v2 Claude worker slice accepts a normalized product scope and checks', () => {
  const fixture = agyPlanFixture(text => text.replace('executor: agy', 'executor: claude'))
  try {
    const result = check(fixture.root, '9.1')
    assert.equal(result.json.status, 'READY', JSON.stringify(result.json))
  } finally { fixture.cleanup() }
})

test('schema-v2 Claude worker slice gets the worker scope and check rules', () => {
  const fixture = agyPlanFixture(text => text.replace('executor: agy', 'executor: claude').replace('    scope:\n      paths: [src/]\n', ''))
  try {
    const result = check(fixture.root, '9.1')
    assert.equal(result.json.status, 'INVALID', JSON.stringify(result.json))
    assert.ok(result.json.reasons.includes('AGY_SCOPE_REQUIRED'), JSON.stringify(result.json))
  } finally { fixture.cleanup() }
})

test('AGY scope accepts files whose names merely prefix an authority path', () => {
  const fixture = agyPlanFixture(text => text.replace('paths: [src/]', 'paths: [src/, .agent, AGENTS]'))
  try {
    const result = check(fixture.root, '9.1')
    assert.equal(result.json.status, 'READY', JSON.stringify(result.json))
  } finally { fixture.cleanup() }
})

for (const entry of ['_bmad-output/', 'AGENTS.md', '.agents/skills/x.md', '.agent-state/']) {
  test(`AGY scope rejects authority-bearing entry ${entry}`, () => {
    const fixture = agyPlanFixture(text => text.replace('paths: [src/]', `paths: [src/, ${entry}]`))
    try {
      const result = check(fixture.root, '9.1')
      assert.ok(result.json.reasons.includes('AGY_SCOPE_AUTHORITY_PATH'), JSON.stringify(result.json))
    } finally { fixture.cleanup() }
  })
}

test('schema-v2 lead slice accepts a normalized allowlist scope without AGY checks', () => {
  const fixture = agyPlanFixture(text => text
    .replace('executor: agy', 'executor: lead')
    .replace('verification_obligations: [node --test src/a.test.js]', 'verification_obligations: []'))
  try {
    const result = check(fixture.root, '9.1')
    assert.equal(result.code, 0, JSON.stringify(result.json))
    assert.equal(result.json.status, 'READY')
  } finally { fixture.cleanup() }
})

for (const [name, edit, reason] of [
  ['non-normalized lead scope entry', text => text.replace('executor: agy', 'executor: lead').replace('paths: [src/]', 'paths: [./src/]'), 'SLICE_SCOPE_INVALID'],
  ['schema-v1 scope object on a lead slice', text => text.replace('executor: agy', 'executor: lead').replace('    scope:\n      paths: [src/]\n', '    scope:\n      paths: [src/]\n      purpose: legacy\n'), 'MIXED_SCHEMA_PLAN'],
  ['schema-v1 scope object on an AGY slice', text => text.replace('    scope:\n      paths: [src/]\n', '    scope:\n      paths: [src/]\n      purpose: legacy\n'), 'MIXED_SCHEMA_PLAN'],
]) test(`schema-v2 slice scope rejects ${name}`, () => {
  const fixture = agyPlanFixture(edit)
  try {
    const result = check(fixture.root, '9.1')
    assert.equal(result.json.status, 'INVALID', JSON.stringify(result.json))
    assert.ok(result.json.reasons.includes(reason), JSON.stringify(result.json))
  } finally { fixture.cleanup() }
})

test('unsupported schema', () => withFixture(f => editPlan(f, 'schema_version: 1', 'schema_version: 3'), 'INVALID', 3, 'PLAN_SCHEMA_UNSUPPORTED'))
test('story ID mismatch', () => withFixture(f => editPlan(f, 'story_id: "9.1"', 'story_id: "9.2"'), 'INVALID', 3, 'STORY_ID_MISMATCH'))
test('missing Plan', () => { const f = fixture(); try { assert.equal(check(f.root, '9.2').json.status, 'INVALID') } finally { rmSync(f.root, { recursive: true, force: true }) } })
test('missing source', () => withFixture(f => rmSync(path.join(f.root, 'docs/product/epics.md')), 'INVALID', 3, 'SOURCE_MISSING'))
test('changed source digest', () => withFixture(f => {
  const file = path.join(f.root, 'docs/product/epics.md')
  writeFileSync(file, readFileSync(file, 'utf8').replace('Done.', 'Changed.'))
}, 'STALE', 2, 'SOURCE_DIGEST_MISMATCH'))
test('malformed source digest', () => withFixture(f => editPlan(f, 'sha256:', 'sha256:0000'), 'INVALID', 3, 'INVALID_SOURCE_REF'))
test('missing sprint key', () => withFixture(f => editPlan(f, 'sprint_key: 9-1-fixture', 'sprint_key: 9-1-missing'), 'INVALID', 3, 'SPRINT_KEY_MISSING'))
test('snapshot mismatch', () => withFixture(f => editPlan(f, 'lifecycle_snapshot: in-progress', 'lifecycle_snapshot: backlog'), 'STALE', 2, 'SNAPSHOT_MISMATCH'))
test('invalid current slice', () => withFixture(f => editPlan(f, 'current_slice: A', 'current_slice: Z'), 'INVALID', 3, 'INVALID_CURRENT_SLICE'))
test('missing dependency', () => withFixture(f => editPlan(f, 'depends_on: []', 'depends_on: [Z]'), 'INVALID', 3, 'INVALID_DEPENDENCY'))
test('cyclic dependencies', () => withFixture(f => editPlan(f, 'depends_on: []', 'depends_on: [A]'), 'INVALID', 3, 'CYCLIC_DEPENDENCY'))
test('missing checkpoint', () => withFixture(f => editPlan(f, `checkpoint_commit: ${f.sha}`, `checkpoint_commit: ${'0'.repeat(40)}`), 'STALE', 2, 'CHECKPOINT_MISSING'))
test('missing reviewed commit', () => withFixture(f => editPlan(f, `reviewed_commit: ${f.sha}`, `reviewed_commit: ${'0'.repeat(40)}`), 'STALE', 2, 'REVIEW_COMMIT_MISSING'))
test('checkpoint not ancestor of HEAD', () => withFixture(f => {
  const other = mkdtempSync(path.join(tmpdir(), 'story-sha-'))
  try {
    git(other, 'init', '-q')
    git(other, 'config', 'user.email', 'test@example.com')
    git(other, 'config', 'user.name', 'Test')
    writeFileSync(path.join(other, 'other.txt'), 'other')
    git(other, 'add', '.')
    git(other, 'commit', '-qm', 'other')
    const sha = git(other, 'rev-parse', 'HEAD')
    // Import a valid commit object without making it an ancestor.
    git(f.root, 'fetch', '-q', other, 'HEAD')
    editPlan(f, `checkpoint_commit: ${f.sha}`, `checkpoint_commit: ${sha}`)
  } finally { rmSync(other, { recursive: true, force: true }) }
}, 'STALE', 2, 'CHECKPOINT_NOT_ANCESTOR'))
test('complete with pending slice', () => withFixture(f => editPlan(f, 'execution_status: in-progress', 'execution_status: complete'), 'INVALID', 3, 'INCOMPLETE_CLAIM'))
test('complete execution may await review lifecycle reconciliation', () => withFixture(f => {
  editPlan(f, 'execution_status: in-progress', 'execution_status: complete')
  const file = path.join(f.root, '_bmad-output/implementation-artifacts/story-9-1-plan.md')
  let text = readFileSync(file, 'utf8').replace('status: active\n    depends_on:', 'status: reviewed\n    depends_on:')
    .replace('lifecycle_snapshot: in-progress', 'lifecycle_snapshot: review')
    .replace('kind: implement_slice\n  target: A', 'kind: reconcile_lifecycle\n  target: story')
  writeFileSync(file, text)
  const sprint = path.join(f.root, '_bmad-output/implementation-artifacts/sprint-status.yaml')
  writeFileSync(sprint, readFileSync(sprint, 'utf8').replace('9-1-fixture: in-progress', '9-1-fixture: review'))
}, 'READY', 0))
test('forbidden V3 runtime state', () => withFixture(f => editPlan(f, 'risk:\n', 'run_id: forbidden\nrisk:\n'), 'INVALID', 3, 'FORBIDDEN_V3_STATE'))
for (const kind of ['plan_slice','implement_slice','verify_slice','review_slice','resolve_blocker','reconcile_lifecycle','request_gate','finalize_story']) {
  test(`supported action ${kind}`, () => withFixture(f => {
    editPlan(f, 'kind: implement_slice', `kind: ${kind}`)
    if (['request_gate','finalize_story'].includes(kind)) {
      const file = path.join(f.root, '_bmad-output/implementation-artifacts/story-9-1-plan.md')
      writeFileSync(file, readFileSync(file, 'utf8').replace('target: A', 'target: story'))
    }
  }, kind === 'reconcile_lifecycle' ? 'INVALID' : 'READY', kind === 'reconcile_lifecycle' ? 3 : 0))
}
test('schema-v1 complete_story remains unsupported', () => withFixture(f => editPlan(f, 'kind: implement_slice', 'kind: complete_story'), 'INVALID', 3, 'UNKNOWN_ACTION'))
test('unknown action', () => withFixture(f => editPlan(f, 'kind: implement_slice', 'kind: unknown'), 'INVALID', 3, 'UNKNOWN_ACTION'))

test('canonical slice statuses are accepted', () => {
  for (const status of ['pending', 'active', 'checkpointed', 'verified', 'reviewed', 'blocked']) {
    withFixture(f => editPlan(f, 'status: active', `status: ${status}`), 'READY', 0)
  }
})

test('legacy in-progress slice status is accepted only by the schema-v1 verification bridge', () => inspectFixture(f => {
  const file = path.join(f.root, '_bmad-output/implementation-artifacts/story-9-1-plan.md')
  let text = readFileSync(file, 'utf8').replace('status: active', 'status: in-progress')
    .replace('kind: implement_slice', 'kind: verify_slice')
  writeFileSync(file, text)
  const result = check(f.root)
  assert.equal(result.code, 0)
  assert.equal(result.json.valid, true)
  assert.equal(result.json.legacy.sliceStatusDrift, true)
  assert.ok(result.json.warnings.includes('LEGACY_SLICE_STATUS_IN_PROGRESS'))
}))

test('legacy in-progress slice status is rejected outside the exact bridge', () => withFixture(f => {
  editPlan(f, 'status: active', 'status: in-progress')
}, 'INVALID', 3, 'INVALID_SLICE_STATUS'))

test('unknown slice status is rejected', () => withFixture(f => editPlan(f, 'status: active', 'status: invented'), 'INVALID', 3, 'INVALID_SLICE_STATUS'))

test('structured verification fields remain schema-v1 compatible', () => inspectFixture(f => {
  const digest = 'sha256:' + 'a'.repeat(64)
  const file = path.join(f.root, '_bmad-output/implementation-artifacts/story-9-1-plan.md')
  let text = readFileSync(file, 'utf8').replace('    review:', `    verification:\n      subject:\n        commit: ${f.sha}\n      changed_paths: [src/a.php]\n      changed_paths_sha256: ${digest}\n      focused_checks: []\n      canonical:\n        status: INCOMPLETE\n      escalation:\n        decision: REVIEW_REQUIRED\n      progression_eligible: false\n    verification_obligations: []\n    review:`)
    .replace(`reviewed_commit: ${f.sha}`, `reviewed_commit: ${f.sha}\n      freshness:\n        status: PENDING`)
  writeFileSync(file, text)
  const result = check(f.root)
  assert.equal(result.code, 0)
  assert.equal(result.json.status, 'READY')
}))

test('malformed structured verification fields are rejected', () => withFixture(f => {
  const file = path.join(f.root, '_bmad-output/implementation-artifacts/story-9-1-plan.md')
  writeFileSync(file, readFileSync(file, 'utf8').replace('    review:', '    verification:\n      changed_paths: invalid\n      progression_eligible: maybe\n    review:'))
}, 'INVALID', 3, 'INVALID_VERIFICATION_SCHEMA'))

for (const [storyFlags, sliceFlags, expectedReason] of [
  ['[time_invariant, public_contract]', '[time_invariant]', null],
  ['[security, concurrency, migration, public_contract, destructive, time_invariant]', '[destructive, time_invariant]', null],
  ['[clock_drift]', '[]', 'RISK_FLAG_UNMAPPED'],
  ['[clock_drift, security]', '[clock_drift]', 'RISK_FLAG_UNMAPPED'],
]) test(`Plan risk flags must map to a judgment flag: story ${storyFlags}, slice ${sliceFlags}`, () => {
  const f = createV4Fixture({ schemaVersion: 2, state: 'pending' })
  try {
    writeFileSync(f.paths.plan, readFileSync(f.paths.plan, 'utf8')
      .replace('slices:', `risk:
  level: HIGH
  flags: ${storyFlags}
slices:`)
      .replace('    depends_on: []', `    depends_on: []
    risk:
      level: HIGH
      flags: ${sliceFlags}`))
    const result = check(f.root, '9.1')
    if (expectedReason) {
      assert.equal(result.json.status, 'INVALID', JSON.stringify(result.json))
      assert.ok(result.json.reasons.includes(expectedReason), JSON.stringify(result.json))
    } else assert.equal(result.json.status, 'READY', JSON.stringify(result.json))
  } finally { f.cleanup() }
})

test('every judgment flag a Plan risk flag maps to is accepted by check-escalation', () => {
  const escalation = path.resolve('.agents/scripts/check-escalation.mjs')
  const verification = { status: 'PASS', complete: true, escalationReasons: [], checks: [{ status: 'PASS' }] }
  for (const flag of new Set(RISK_FLAG_ALIASES.values())) {
    const run = spawnSync(process.execPath, [escalation], { input: JSON.stringify({ risk: 'HIGH', verification, judgmentFlags: [flag] }), encoding: 'utf8' })
    const decision = JSON.parse(run.stdout)
    assert.equal(decision.decision, 'REVIEW_REQUIRED', run.stdout)
    assert.ok(decision.reasons.includes(`JUDGMENT_${flag}`), `${flag}: ${run.stdout}`)
    assert.ok(!decision.reasons.includes('UNKNOWN_JUDGMENT_FLAG'), `${flag}: ${run.stdout}`)
  }
  assert.equal(canonicalRiskFlag('time_invariant'), 'TIME_INVARIANT')
  assert.equal(canonicalRiskFlag(' Time-Invariant '), 'TIME_INVARIANT')
  assert.equal(canonicalRiskFlag('clock_drift'), null)
})

test('autopilot budgets accept the optional max_extension_minutes_per_slice within 0-480 and reject the rest', () => {
  const budgets = extra => `  budgets:\n    max_slices: 1\n    max_rework_per_slice: 1\n    max_minutes_per_slice: 60\n${extra}`
  const block = f => extra => `autopilot:\n  schema_version: 1\n  authorized_at: "2026-10-08T00:00:00.000Z"\n  authorized_plan_digest: sha256:${'a'.repeat(64)}\n  authorized_head: ${f.sha}\n${budgets(extra)}  lead_vendor: claude\n  revoked: false\nblockers: []`
  for (const [extra, ok] of [['', true], ['    max_extension_minutes_per_slice: 120\n', true], ['    max_extension_minutes_per_slice: 0\n', true], ['    max_extension_minutes_per_slice: 481\n', false], ['    max_extension_minutes_per_slice: -1\n', false], ['    max_extension_minutes_per_slice: 1.5\n', false], ['    max_surprise: 1\n', false]]) {
    const f = fixture()
    try {
      editPlan(f, 'blockers: []', block(f)(extra))
      const reasons = check(f.root).json.reasons ?? []
      assert.equal(reasons.includes('AUTOPILOT_INVALID'), !ok, `${extra} ${JSON.stringify(reasons)}`)
    } finally { rmSync(f.root, { recursive: true, force: true }) }
  }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createRegistryFixture } from './registry-test-fixture.mjs'
import { createCompletionFixture } from './completion-fixture.mjs'
import { allowSameSession, claimStory, readRegistryRecord, resumeStory } from './story-registry.mjs'
import { autopilotStatus, phaseBoundary, recordAutopilot, sessionEnvMismatch } from './v4-story-runner.mjs'
import { fixtureEnv } from './v4-story-runner-fixture.mjs'

// Owner decisions PB-1..PB-3 (2026-12-12): one session per Story phase.
const RUNNER = fileURLToPath(new URL('./v4-story-runner.mjs', import.meta.url))
const REGISTRY = fileURLToPath(new URL('./story-registry.mjs', import.meta.url))
const authority = { action: 'authorize_autopilot', story_id: '9.1', lead_vendor: 'claude',
  budgets: { max_slices: 1, max_rework_per_slice: 1, max_minutes_per_slice: 30 } }
const head = f => f.git(['rev-parse', 'HEAD'])
const waiver = boundary => ({ action: 'allow_same_session', story_id: '9.1', boundary })

function startedFixture() {
  const f = createRegistryFixture()
  assert.equal(claimStory(f.root, '9.1', { worktree: f.root, leadVendor: 'claude', session: 'start' }).status, 'APPLIED')
  assert.equal(recordAutopilot(f.root, '9.1', head(f), { authorization: authority }).status, 'AUTHORIZED')
  return f
}

test('phase boundaries open at a Lead slice, a worker slice review, and finalize only', () => {
  const plan = (kind, target, executor) => ({ next_action: { kind, target }, current_slice: 'A',
    slices: [{ id: 'A', ...(executor ? { executor } : {}) }] })
  assert.equal(phaseBoundary(plan('implement_slice', 'A')), 'implement_slice:A')
  assert.equal(phaseBoundary(plan('implement_slice', 'A', 'lead')), 'implement_slice:A')
  assert.equal(phaseBoundary(plan('verify_slice', 'A', 'lead')), null)
  for (const worker of ['claude', 'agy']) {
    assert.equal(phaseBoundary(plan('implement_slice', 'A', worker)), null)
    assert.equal(phaseBoundary(plan('verify_slice', 'A', worker)), 'verify_slice:A')
  }
  assert.equal(phaseBoundary(plan('finalize_story', 'story')), 'finalize_story')
  for (const kind of ['start_story', 'complete_story', 'reconcile_lifecycle']) assert.equal(phaseBoundary(plan(kind, 'story')), null)
  assert.equal(phaseBoundary({ next_action: null }), null)
})

test('autopilot-status stops the claiming session at the next phase and a resumed session continues', () => {
  const f = startedFixture()
  try {
    const current = head(f)
    assert.deepEqual(autopilotStatus(f.root, '9.1', current, 1).reasons, ['SESSION_REQUIRED'])
    const stop = autopilotStatus(f.root, '9.1', current, 1, 'start')
    assert.equal(stop.status, 'STOP')
    assert.deepEqual(stop.reasons, ['PHASE_BOUNDARY'])
    assert.equal(stop.boundary, 'implement_slice:A')
    assert.ok(stop.budgets_remaining)
    assert.deepEqual(autopilotStatus(f.root, '9.1', current, 1, 'someone-else').reasons, ['SESSION_NOT_LEAD'])

    assert.deepEqual(resumeStory(f.root, '9.1', 1, 'start').reasons, ['RESUME_SESSION_NOT_FRESH'])
    assert.deepEqual(resumeStory(f.root, '9.1', 2, 'fresh').reasons, ['GENERATION_FENCED'])
    const resumed = resumeStory(f.root, '9.1', 1, 'fresh')
    assert.equal(resumed.status, 'APPLIED')
    assert.equal(resumed.record.generation, 1)
    assert.deepEqual(resumed.record.lead, { ...resumed.record.lead, vendor: 'claude', sessionId: 'fresh', boundary: 'implement_slice:A' })
    assert.deepEqual(resumed.record.resumes.map(item => [item.boundary, item.previousSession]), [['implement_slice:A', 'start']])
    assert.equal(autopilotStatus(f.root, '9.1', current, 1, 'fresh').status, 'CONTINUE')
    assert.deepEqual(autopilotStatus(f.root, '9.1', current, 1, 'start').reasons, ['SESSION_NOT_LEAD'])
    // A session id that already led this Story is never fresh again.
    assert.deepEqual(resumeStory(f.root, '9.1', 1, 'start').reasons, ['RESUME_SESSION_NOT_FRESH'])
    assert.equal(readRegistryRecord(f.root, '9.1').status, 'READY')
  } finally { f.cleanup() }
})

test('resume is refused away from a phase boundary', () => {
  const f = createCompletionFixture()
  try {
    assert.equal(claimStory(f.root, '9.1', { worktree: f.root, leadVendor: 'codex', session: 'lead' }).status, 'APPLIED')
    assert.deepEqual(resumeStory(f.root, '9.1', 1, 'fresh').reasons, ['RESUME_NOT_AT_BOUNDARY'])
    assert.deepEqual(resumeStory(f.root, '9.1', 1, '').reasons, ['RESUME_INPUT_INVALID'])
  } finally { f.cleanup() }
})

test('the owner waiver lets the same session pass one current boundary or a whole LOW-risk Story', () => {
  const f = startedFixture()
  try {
    const current = head(f)
    assert.deepEqual(allowSameSession(f.root, '9.1', { ...waiver('implement_slice:A'), extra: true }).reasons, ['WAIVER_INPUT_INVALID'])
    assert.deepEqual(allowSameSession(f.root, '9.1', { ...waiver('implement_slice:A'), story_id: '9.2' }).reasons, ['WAIVER_INPUT_INVALID'])
    const wrong = allowSameSession(f.root, '9.1', waiver('verify_slice:A'))
    assert.deepEqual(wrong.reasons, ['WAIVER_BOUNDARY_NOT_CURRENT'])
    assert.equal(wrong.boundary, 'implement_slice:A')
    const granted = allowSameSession(f.root, '9.1', waiver('implement_slice:A'))
    assert.equal(granted.status, 'APPLIED')
    assert.equal(granted.record.lead.sessionId, 'start')
    assert.deepEqual(granted.record.waivers.map(item => [item.boundary, item.session]), [['implement_slice:A', 'start']])
    assert.equal(autopilotStatus(f.root, '9.1', current, 1, 'start').status, 'CONTINUE')

    // A whole-Story waiver needs a declared LOW Story risk.
    assert.deepEqual(allowSameSession(f.root, '9.1', waiver('story')).reasons, ['WAIVER_STORY_REQUIRES_LOW_RISK'])
    const plan = readFileSync(f.paths.plan, 'utf8')
    writeFileSync(f.paths.plan, plan.replace('current_slice: A\n', 'current_slice: A\nrisk:\n  level: MEDIUM\n'))
    assert.deepEqual(allowSameSession(f.root, '9.1', waiver('story')).reasons, ['WAIVER_STORY_REQUIRES_LOW_RISK'])
    writeFileSync(f.paths.plan, plan.replace('current_slice: A\n', 'current_slice: A\nrisk:\n  level: LOW\n'))
    const story = allowSameSession(f.root, '9.1', waiver('story'))
    assert.equal(story.status, 'APPLIED')
    assert.equal(story.record.lead.waiver, 'story')
  } finally { f.cleanup() }
})

test('a takeover session starts fresh at the current boundary', () => {
  const f = startedFixture()
  try {
    const taken = claimStory(f.root, '9.1', { takeover: true, leadVendor: 'codex', session: 'owner-new' })
    assert.equal(taken.status, 'APPLIED')
    assert.equal(taken.record.lead.boundary, 'implement_slice:A')
    assert.equal(autopilotStatus(f.root, '9.1', head(f), 2, 'owner-new').status, 'CONTINUE')
  } finally { f.cleanup() }
})

test('the session flag is required and must match the Claude Code session when one is present', () => {
  assert.equal(sessionEnvMismatch('a', {}), null)
  assert.equal(sessionEnvMismatch('a', { CLAUDE_CODE_SESSION_ID: 'a' }), null)
  assert.equal(sessionEnvMismatch('a', { CLAUDE_CODE_SESSION_ID: 'b' }), 'SESSION_ENV_MISMATCH')
  const f = startedFixture()
  try {
    const current = head(f)
    const run = (script, args, env) => spawnSync(process.execPath, [script, ...args], { cwd: f.root, encoding: 'utf8', windowsHide: true, env })
    const usage = run(RUNNER, ['autopilot-status', '9.1', '--expected-head', current, '--lead-generation', '1'], fixtureEnv())
    assert.equal(usage.status, 4)
    assert.match(JSON.parse(usage.stdout).reasons[0], /--session <id>/)
    const mismatch = run(RUNNER, ['autopilot-status', '9.1', '--expected-head', current, '--session', 'start', '--lead-generation', '1'], fixtureEnv({ CLAUDE_CODE_SESSION_ID: 'other' }))
    assert.equal(mismatch.status, 4)
    assert.deepEqual(JSON.parse(mismatch.stdout).reasons, ['SESSION_ENV_MISMATCH'])
    const matched = run(RUNNER, ['autopilot-status', '9.1', '--expected-head', current, '--session', 'start', '--lead-generation', '1'], fixtureEnv({ CLAUDE_CODE_SESSION_ID: 'start' }))
    assert.deepEqual(JSON.parse(matched.stdout).reasons, ['PHASE_BOUNDARY'])
    const refused = run(REGISTRY, ['resume', '9.1', '--generation', '1', '--session', 'fresh'], fixtureEnv({ CLAUDE_CODE_SESSION_ID: 'other' }))
    assert.deepEqual(JSON.parse(refused.stdout).reasons, ['SESSION_ENV_MISMATCH'])
    const resumed = run(REGISTRY, ['resume', '9.1', '--generation', '1', '--session', 'fresh'], fixtureEnv({ CLAUDE_CODE_SESSION_ID: 'fresh' }))
    assert.equal(JSON.parse(resumed.stdout).status, 'APPLIED', resumed.stdout)
    const waived = run(REGISTRY, ['allow-same-session', '9.1', '--waiver', JSON.stringify(waiver('implement_slice:A'))], fixtureEnv())
    assert.equal(JSON.parse(waived.stdout).status, 'APPLIED', waived.stdout)
    assert.deepEqual(JSON.parse(run(REGISTRY, ['allow-same-session', '9.1', '--waiver', '{'], fixtureEnv()).stdout).reasons, ['WAIVER_JSON_INVALID'])
  } finally { f.cleanup() }
})

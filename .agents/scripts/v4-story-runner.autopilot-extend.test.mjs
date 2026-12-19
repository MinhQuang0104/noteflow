import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { extensionInput, extensionLedger, firstSliceCommit } from './v4-story-runner.mjs'
import { heartbeatStory } from './story-registry.mjs'
import { runCli, autopilotInput, prepareFinalizeAutopilotFixture, PLAN } from './v4-story-runner-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'

import { frontmatter, validateAutopilot } from './check-story-plan.mjs'

// Story 4.2: the slice time budget ran from the slice's first commit and counted
// the idle hours between nights (532 of 90 minutes); nothing could extend it.
const extension = (extra = {}) => JSON.stringify({ action: 'extend_autopilot', story_id: '9.1', slice_id: 'A', minutes: 45, ...extra })

function authorized() {
  const f = prepareFinalizeAutopilotFixture()
  const recorded = runCli(f.root, ['run', '9.1', '--expected-head', f.head, '--authorize-autopilot', JSON.stringify(autopilotInput())])
  assert.equal(recorded.status, 0, recorded.stdout)
  return f
}

const status = f => JSON.parse(runCli(f.root, ['autopilot-status', '9.1', '--expected-head', f.git('rev-parse', 'HEAD')]).stdout)

test('owner extension opens a fresh time window for the current slice in a Plan-only commit', () => {
  const f = authorized()
  try {
    assert.equal(frontmatter(f.readPlan()).current_slice, 'A')
    const before = f.git('rev-parse', 'HEAD')
    const result = JSON.parse(runCli(f.root, ['run', '9.1', '--expected-head', before, '--extend-autopilot', extension()]).stdout)
    assert.equal(result.status, 'APPLIED', JSON.stringify(result))
    assert.equal(f.git('rev-parse', 'HEAD~1'), before)
    assert.equal(f.git('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD'), PLAN)
    assert.equal(f.git('log', '-1', '--format=%s'), 'chore(story-9.1): extend autopilot time for slice A')
    const autopilot = frontmatter(f.readPlan()).autopilot
    assert.equal(autopilot.revoked, false)
    assert.deepEqual(autopilot.time_extensions.map(item => [item.slice_id, item.minutes]), [['A', 45]])
    assert.deepEqual(validateAutopilot(f.root, PLAN, autopilot), [])
    const continued = status(f)
    assert.equal(continued.status, 'CONTINUE', JSON.stringify(continued))
    assert.equal(continued.budgets_remaining.time.max_minutes, 45)
    assert.equal(continued.budgets_remaining.time.extended_at, autopilot.time_extensions[0].granted_at)
    assert.ok(continued.budgets_remaining.time.elapsed_minutes < 5)

    const second = JSON.parse(runCli(f.root, ['run', '9.1', '--expected-head', f.git('rev-parse', 'HEAD'), '--extend-autopilot', extension({ minutes: 120 })]).stdout)
    assert.equal(second.status, 'APPLIED', JSON.stringify(second))
    assert.deepEqual(frontmatter(f.readPlan()).autopilot.time_extensions.map(item => item.minutes), [45, 120])
    assert.equal(status(f).budgets_remaining.time.max_minutes, 120)
  } finally { f.cleanup() }
})

test('an elapsed extension stops on BUDGET_TIME until the owner grants a new one', () => {
  const f = authorized()
  try {
    const text = f.readPlan().replace(/^  revoked: false$/m,
      '  revoked: false\n  time_extensions:\n    - slice_id: "A"\n      minutes: 5\n      granted_at: "2020-01-01T00:00:00.000Z"')
    f.write(PLAN, text)
    f.git('add', PLAN)
    f.git('commit', '-qm', 'fixture: an old extension')
    // The budget counts active minutes from the registry ledger: 10 recorded minutes exceed the 5 minute window.
    assert.equal(heartbeatStory(f.root, '9.1', 1, 'IMPLEMENTING', { activeMs: 10 * 60000, slice: 'A' }).status, 'APPLIED')
    const stopped = status(f)
    assert.equal(stopped.status, 'STOP', JSON.stringify(stopped))
    assert.deepEqual(stopped.reasons, ['BUDGET_TIME'])
    const result = JSON.parse(runCli(f.root, ['run', '9.1', '--expected-head', f.git('rev-parse', 'HEAD'), '--extend-autopilot', extension()]).stdout)
    assert.equal(result.status, 'APPLIED', JSON.stringify(result))
    assert.equal(status(f).status, 'CONTINUE')
  } finally { f.cleanup() }
})

test('extension refuses another slice, bad input, a missing or revoked authorization and mixed operations', () => {
  const f = prepareFinalizeAutopilotFixture()
  try {
    const run = (...args) => JSON.parse(runCli(f.root, ['run', '9.1', '--expected-head', f.git('rev-parse', 'HEAD'), ...args]).stdout)
    assert.deepEqual(run('--extend-autopilot', extension()).reasons, ['NO_AUTOPILOT_AUTHORIZATION'])
    assert.equal(run('--authorize-autopilot', JSON.stringify(autopilotInput())).status, 'AUTHORIZED')
    const head = f.git('rev-parse', 'HEAD')
    for (const [value, reason] of [
      [extension({ slice_id: 'B' }), 'AUTOPILOT_EXTENSION_SLICE_NOT_CURRENT'],
      [extension({ minutes: 4 }), 'AUTOPILOT_EXTENSION_INVALID'],
      [extension({ minutes: 241 }), 'AUTOPILOT_EXTENSION_INVALID'],
      [extension({ story_id: '9.2' }), 'AUTOPILOT_EXTENSION_INVALID'],
      [extension({ action: 'authorize_autopilot' }), 'AUTOPILOT_EXTENSION_INVALID'],
      [extension({ budgets: {} }), 'AUTOPILOT_EXTENSION_INVALID']
    ]) assert.deepEqual(run('--extend-autopilot', value).reasons, [reason], value)
    assert.deepEqual(run('--extend-autopilot', extension(), '--revoke-autopilot').reasons?.[0], 'USAGE: run <epic.story> [--expected-head <sha>] [--operation <operation> --input <file>] [--approve-exact-scope] [--authorize-autopilot <json> | --revoke-autopilot | --extend-autopilot <json>] [--result-out <file under .agent-state/v4-scratch>]')
    assert.equal(f.git('rev-parse', 'HEAD'), head)
    assert.equal(run('--revoke-autopilot').status, 'APPLIED')
    assert.deepEqual(run('--extend-autopilot', extension()).reasons, ['AUTOPILOT_REVOKED'])
  } finally { f.cleanup() }
})

test('Plan validation rejects malformed time extensions', () => {
  const f = authorized()
  try {
    const autopilot = frontmatter(f.readPlan()).autopilot
    const good = { slice_id: 'A', minutes: 30, granted_at: '2026-11-21T00:00:00.000Z' }
    assert.deepEqual(validateAutopilot(f.root, PLAN, { ...autopilot, time_extensions: [good] }), [])
    for (const bad of [[], [{ ...good, minutes: 300 }], [{ ...good, granted_at: 'yesterday' }], [{ ...good, extra: 1 }], [{ ...good, slice_id: '' }], {}])
      assert.deepEqual(validateAutopilot(f.root, PLAN, { ...autopilot, time_extensions: bad }), ['AUTOPILOT_INVALID'], JSON.stringify(bad))
  } finally { f.cleanup() }
})

// Pilot 2026-12-13: Story 4.3 slice C shared scope paths with slice A, so its
// time window started at slice A's commit hours earlier and stopped BUDGET_TIME.
// The window start is tested on a real temp repo with controlled commit dates.
function timeRepo() {
  const root = mkdtempSync(path.join(tmpdir(), 'v4-time-window-'))
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  git('init', '-q')
  const commit = (file, hoursAgo) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), `${file} ${hoursAgo} ${Math.random()}\n`)
    git('add', file)
    const when = new Date(Date.now() - hoursAgo * 3600000).toISOString()
    const result = spawnSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', '-c', 'commit.gpgsign=false', 'commit', '-qm', file],
      { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } })
    assert.equal(result.status, 0, result.stderr)
    return git('rev-parse', 'HEAD')
  }
  return { root, commit, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

test('a slice with its own baseline_commit counts time from its own commits, not an earlier slice sharing its scope', () => {
  const r = timeRepo()
  try {
    const authorized = r.commit('seed.txt', 10)
    const sliceA = r.commit('src/shared.ts', 6)
    const baseline = r.commit('other.txt', 1)
    const sliceC = r.commit('src/shared.ts', 0.1)
    const slice = { id: 'C', baseline_commit: baseline, checkpoint_commit: sliceC, scope: { paths: ['src/shared.ts'] } }
    const first = firstSliceCommit(r.root, authorized, slice)
    assert.equal(first.commit, sliceC)
    assert.notEqual(first.commit, sliceA)
    assert.ok((Date.now() / 1000 - first.timestamp) / 60 < 30)
    // With no commit touching the scope after the baseline, the first commit after it starts the window.
    const noScope = firstSliceCommit(r.root, authorized, { ...slice, scope: { paths: ['nothing.ts'] }, baseline_commit: sliceA })
    assert.equal(noScope.commit, git1(r.root, baseline))
    // Baseline equal to the authorized head is still its own window.
    assert.equal(firstSliceCommit(r.root, authorized, { ...slice, baseline_commit: authorized }).commit, sliceA)
  } finally { r.cleanup() }
})

function git1(root, rev) {
  return spawnSync('git', ['rev-parse', rev], { cwd: root, encoding: 'utf8' }).stdout.trim()
}

test('a slice without a usable baseline_commit keeps the authorization-wide time window', () => {
  const r = timeRepo()
  try {
    const older = r.commit('older.txt', 12)
    const authorized = r.commit('seed.txt', 10)
    const sliceA = r.commit('src/shared.ts', 6)
    const sliceC = r.commit('src/shared.ts', 0.1)
    const scope = { paths: ['src/shared.ts'] }
    // Missing, malformed, unknown and pre-authorization baselines all fall back.
    for (const baseline_commit of [undefined, 'not-a-sha', 'f'.repeat(40), older]) {
      const first = firstSliceCommit(r.root, authorized, { id: 'C', baseline_commit, checkpoint_commit: sliceC, scope })
      assert.equal(first.commit, sliceA, String(baseline_commit))
    }
  } finally { r.cleanup() }
})

test('a Story with no recorded activity counts 0 minutes, and the ledger counts only the current slice (Story 4.4 resumes without an extension)', () => {
  const f = authorized()
  try {
    const first = status(f)
    assert.equal(first.status, 'CONTINUE', JSON.stringify(first))
    assert.equal(first.budgets_remaining.time.elapsed_minutes, 0)
    assert.equal(heartbeatStory(f.root, '9.1', 1, 'IMPLEMENTING', { activeMs: 30 * 60000, slice: 'A' }).status, 'APPLIED')
    assert.equal(heartbeatStory(f.root, '9.1', 1, 'IMPLEMENTING', { activeMs: 5 * 60000, slice: 'B' }).status, 'APPLIED')
    assert.equal(status(f).budgets_remaining.time.elapsed_minutes, 30)
  } finally { f.cleanup() }
})

test('the Lead extension ceiling bounds extensionInput and extensionLedger counts Plan and registry grants (V4 loosening P2)', () => {
  const authority = { budgets: { max_extension_minutes_per_slice: 100 }, time_extensions: [{ slice_id: 'A', minutes: 40, granted_at: '2026-12-01T00:00:00.000Z' }] }
  const plan = { current_slice: 'A', slices: [{ id: 'A' }], autopilot: authority }
  const record = { timeExtensions: [{ slice_id: 'A', minutes: 30, granted_at: '2026-12-01T01:00:00.000Z' }, { slice_id: 'B', minutes: 90, granted_at: '2026-12-01T02:00:00.000Z' }] }
  assert.deepEqual(extensionLedger(authority, record, 'A'), { ceiling: 100, granted: 70, remaining: 30 })
  assert.deepEqual(extensionLedger({ budgets: {} }, {}, 'A'), { ceiling: 0, granted: 0, remaining: 0 })
  const input = minutes => ({ action: 'extend_autopilot', story_id: '9.1', slice_id: 'A', minutes })
  assert.equal(extensionInput(input(30), '9.1', plan, { ceiling: true, record }).error, undefined)
  assert.equal(extensionInput(input(31), '9.1', plan, { ceiling: true, record }).error, 'EXTENSION_CEILING_EXCEEDED')
  // Without the option the owner extension stays unbounded.
  assert.equal(extensionInput(input(240), '9.1', plan, { record }).error, undefined)
})

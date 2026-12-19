import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  authorizeCommand, baselineViolations, captureBaseline, childPrompt, childResult, coveredPaths, generateChildSettings, humanEvidence,
  latestReportFile, preflight, prepare, renderRunSummary, prepareStory, run, runStory, uncoveredSlicePaths, validateQueue,
} from './v4-overnight.mjs'

const OWNER_OPERATIONS = /--approve-exact-scope|record-owner-review|--authorize-autopilot|--revoke-autopilot|--extend-autopilot|complete_story|complete-story|integrate-story|--takeover|refresh-scope|\bpush\b/

function planText(extra = '') {
  return `---\nschema_version: 2\nstory_id: "9.1"\nslices:\n  - id: A\n    status: pending\n    scope:\n      paths: [backend/app/Feature.php]\n${extra}---\n# Plan\n`
}

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'overnight-'))
  const worktree = path.join(root, 'wt')
  const write = (base, relative, text) => {
    mkdirSync(path.dirname(path.join(base, relative)), { recursive: true })
    writeFileSync(path.join(base, relative), text)
  }
  write(root, '.agent-state/active-run.json', '{"status":"IDLE"}')
  write(root, '.agents/config/overnight-settings.json', '{"permissions":{"allow":[],"deny":[]}}')
  write(root, '.git/config', '[core]\n')
  write(root, '.git/hooks/pre-commit.sample', '#!/bin/sh\n')
  write(root, '.agents/verification/registry.json', JSON.stringify({ schema_version: 1, recipes: [{ featureId: 'f', path: '.agents/verification/f.json', enabled: true }] }))
  write(root, '.agents/verification/f.json', JSON.stringify({ featureId: 'f', featureMap: '.agents/features/f.json', checks: [{ id: 'map', argv: ['x'] }] }))
  write(root, '.agents/features/f.json', JSON.stringify({ schema_version: 2, id: 'f', covered_paths: ['backend/app/Feature.php'], anchor_blobs: { 'backend/app/Feature.php': 'a'.repeat(40) } }))
  write(root, '_bmad-output/implementation-artifacts/story-9-1-plan.md', planText())
  write(worktree, '_bmad-output/implementation-artifacts/story-9-1-plan.md', planText())
  return { root, worktree, write, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

function fakeContext(f, script = {}) {
  const branching = script.branching ?? {
    schema: 'branching-v1',
    integrationBranch: 'develop',
    candidateBranch: 'main',
    releaseBranch: 'prod',
    storyPrefix: 'feature/story-',
    legacyStoryPrefixes: ['MinhQuang0104/story-'],
    workPrefixes: ['feature/', 'docs/', 'chore/', 'arch/', 'fix/'],
    hotfixPrefix: 'hotfix/',
  }
  const integrationBranch = branching.integrationBranch
  const calls = []
  const state = { integration: 'i'.repeat(40), heads: [...(script.heads ?? ['1'.repeat(40)])], statuses: [...(script.statuses ?? [])], children: [...(script.children ?? [])], session: 's' }
  let head = state.heads[0]
  const exec = (command, args, options = {}) => {
    calls.push({ command, args, cwd: options.cwd, input: options.input })
    if (command === 'git') {
      const joined = args.filter(arg => arg !== '--no-optional-locks').join(' ')
      if (joined === 'rev-parse --git-common-dir') return ok(path.join(f.root, '.git'))
      if (joined === `rev-parse refs/heads/${integrationBranch}`) return ok(state.integration)
      if (joined === 'rev-parse HEAD') return ok(head)
      if (joined === 'status --porcelain') return ok('')
      if (joined === 'status --porcelain --untracked-files=all') return ok(options.cwd === f.worktree ? (script.dirty ?? '') : '')
      if (joined === 'branch --show-current') return ok(script.branchCurrent ?? integrationBranch)
      if (joined === 'worktree list --porcelain') {
        if (script.worktrees) return ok(script.worktrees)
        const created = calls.some(call => call.command === 'orca' && call.args[0] === 'worktree' && call.args[1] === 'create')
        return ok(created
          ? `worktree ${f.root}\nbranch refs/heads/${integrationBranch}\n\nworktree ${f.worktree}\nbranch refs/heads/${branching.storyPrefix}9-1\n`
          : `worktree ${f.root}\nbranch refs/heads/${integrationBranch}\n`)
      }
      return { status: 1, stdout: '', stderr: `unexpected git: ${joined}`, error: null }
    }
    if (command === 'docker' && args[0] === 'ps') return ok(script.containers ?? '')
    if (command === 'docker') return ok(script.docker === false ? '' : '27.0', script.docker === false ? 1 : 0)
    if (command === 'orca') return ok(script.orcaResult ?? '{"status":"ok"}')
    if (command === 'claude') {
      const child = state.children.shift() ?? { status: 'DONE' }
      child.effect?.(state)
      if (state.heads.length > 1) { state.heads.shift(); head = state.heads[0] }
      return ok(JSON.stringify({ result: `did work\nOVERNIGHT_RESULT ${child.status} ${child.reason ?? 'ok'}`, permission_denials: [],
        ...(child.terminal_reason ? { terminal_reason: child.terminal_reason } : {}) }))
    }
    if (command === process.execPath) {
      const [scriptPath, ...rest] = args
      const name = path.basename(scriptPath)
      if (name === 'v4-story-runner.mjs' && rest[0] === 'autopilot-status') return ok(JSON.stringify(state.statuses.shift() ?? { status: 'STOP', reasons: ['HUMAN_GATE'], next_action: { kind: 'complete_story' } }))
      if (name === 'story-registry.mjs' && rest[0] === 'status') return ok(JSON.stringify({ status: 'READY', records: [{ storyId: '9.1', generation: 1, lead: { sessionId: state.session }, worktree: f.worktree }] }))
      if (name === 'story-registry.mjs' && rest[0] === 'resume') { state.session = rest[rest.indexOf('--session') + 1]; return ok(script.resumeResult ?? '{"status":"APPLIED"}') }
      if (name === 'story-registry.mjs' && rest[0] === 'heartbeat') return ok('{"status":"APPLIED"}')
      if (name === 'story-registry.mjs' && rest[0] === 'claim') return ok(JSON.stringify({ status: 'APPLIED', record: { generation: 1 } }))
      if (name === 'start-story.mjs' && rest[0] === 'check') return ok(JSON.stringify({ status: 'READY', fingerprint: 'fp' }))
      if (name === 'start-story.mjs' && rest[0] === 'apply') return ok(JSON.stringify({ status: 'APPLIED' }))
      return ok('{"status":"ERROR","reasons":["UNEXPECTED_SCRIPT"]}')
    }
    return { status: 1, stdout: '', stderr: `unexpected ${command}`, error: null }
  }
  const story = { id: '9.1', worktree: f.worktree, generation: 1, session: 's', checks: script.checks ?? [] }
  const ctx = {
    root: f.root, exec, now: () => new Date('2026-11-09T00:00:00Z'), claude: 'claude', orca: 'orca', npm: ['npm'],
    deadline: script.deadline ?? new Date('2026-11-09T07:00:00Z'), maxActions: 10, childTimeoutMs: 1000, stories: [story],
    branching,
  }
  return { ctx, calls, state, story }
}

function ok(stdout, status = 0) {
  return { status, stdout: `${stdout}\n`, stderr: '', error: null }
}

const cont = (kind, slice = 'A') => ({ status: 'CONTINUE', next_action: { kind, slice_id: slice }, reasons: [] })

test('overnight queue validation rejects malformed, duplicate and unknown-key entries', () => {
  assert.deepEqual(validateQueue({ schemaVersion: 1, stories: [{ id: '2.4', budgets: { max_rework_per_slice: 2 }, checks: ['npm run type-check'] }] }), [])
  assert.deepEqual(validateQueue({ schemaVersion: 2, stories: [] }), ['QUEUE_INVALID'])
  assert.deepEqual(validateQueue({ schemaVersion: 1, stories: [{ id: '2-4' }] }), ['QUEUE_ENTRY_INVALID:2-4'])
  assert.deepEqual(validateQueue({ schemaVersion: 1, stories: [{ id: '2.4' }, { id: '2.4' }] }), ['QUEUE_DUPLICATE:2.4'])
  assert.deepEqual(validateQueue({ schemaVersion: 1, stories: [{ id: '2.4', planDigest: 'x' }] }), ['QUEUE_ENTRY_INVALID:2.4'])
  assert.deepEqual(validateQueue({ schemaVersion: 1, stories: [{ id: '2.4', budgets: { minutes: 9 } }] }), ['QUEUE_BUDGETS_INVALID:2.4'])
  assert.deepEqual(validateQueue({ schemaVersion: 1, stories: [{ id: '2.4', checks: [''] }] }), ['QUEUE_CHECKS_INVALID:2.4'])
})

test('overnight prepare refuses a Story whose slice scope is not covered by a recipe without creating a worktree', () => {
  const f = fixture()
  try {
    assert.deepEqual(uncoveredSlicePaths({ slices: [{ id: 'A', scope: { paths: ['backend/app/Feature.php'] } }] }, coveredPaths(f.root)), [])
    f.write(f.root, '_bmad-output/implementation-artifacts/story-9-1-plan.md', planText().replace('[backend/app/Feature.php]', '[backend/app/Feature.php, backend/app/Other.php]'))
    f.write(f.root, '.agent-state/overnight/queue.json', JSON.stringify({ schemaVersion: 1, stories: [{ id: '9.1' }, { id: '9.2' }] }))
    const { ctx, calls } = fakeContext(f)
    const result = prepare(ctx, path.join(f.root, '.agent-state/overnight/queue.json'))
    assert.equal(result.status, 'READY')
    assert.deepEqual(result.stories.map(story => [story.id, story.status, story.reasons]), [
      ['9.1', 'REFUSED', ['RECIPE_COVERAGE_MISSING']], ['9.2', 'REFUSED', ['PLAN_MISSING']]])
    assert.deepEqual(result.stories[0].uncovered, ['A:backend/app/Other.php'])
    assert.equal(calls.some(call => call.command === 'orca'), false)
    assert.deepEqual(JSON.parse(readFileSync(path.join(f.root, '.agent-state/overnight/state.json'), 'utf8')).stories, [])
    const earlier = { id: '8.1', worktree: f.worktree, generation: 3, session: 'old' }
    f.write(f.root, '.agent-state/overnight/state.json', JSON.stringify({ schemaVersion: 1, stories: [earlier] }))
    f.write(f.root, '.agent-state/overnight/queue.json', JSON.stringify({ schemaVersion: 1, stories: [{ id: '8.1' }, { id: '9.2' }] }))
    const again = prepare(ctx, path.join(f.root, '.agent-state/overnight/queue.json'))
    assert.deepEqual(again.stories.map(story => story.status), ['ALREADY_PREPARED', 'REFUSED'])
    assert.deepEqual(JSON.parse(readFileSync(path.join(f.root, '.agent-state/overnight/state.json'), 'utf8')).stories, [earlier])
  } finally { f.cleanup() }
})

test('overnight authorize command is printed for the owner with the Runner authorization shape', () => {
  const command = authorizeCommand('2.4', 'a'.repeat(40), { max_rework_per_slice: 2 })
  assert.match(command, /^node (?:[A-Za-z]:)?\/.+\/\.agents\/scripts\/v4-story-runner\.mjs run 2\.4 --expected-head a{40} --authorize-autopilot '/)
  assert.deepEqual(JSON.parse(/'(.+)'$/.exec(command)[1]), { action: 'authorize_autopilot', story_id: '2.4', budgets: { max_rework_per_slice: 2 }, lead_vendor: 'claude' })
})

test('overnight child result parsing takes the last result line and defaults to unknown', () => {
  assert.deepEqual(childResult('x\nOVERNIGHT_RESULT DONE first\nmore\nOVERNIGHT_RESULT HUMAN_REVIEW_REQUIRED same lead review'), { status: 'HUMAN_REVIEW_REQUIRED', reason: 'same lead review' })
  assert.deepEqual(childResult('no marker'), { status: 'UNKNOWN', reason: 'no result line' })
})

// M3 pilot 2026-11-08: the first child chained commands, read the canonical
// checkout and spelled local.ps1 without -ExecutionPolicy, so every check was denied.
test('overnight child prompt spells allowlisted check commands and forbids chaining and the canonical checkout', () => {
  const prompt = childPrompt({ id: '4.1', worktree: 'C:/w/story-4-1', generation: 1 }, { next_action: { kind: 'implement_slice' } }, 'abc')
  for (const text of [
    'one command per Bash call: no ;, &&, || or pipes, and no echo $?',
    'Read, Glob and Grep instead of cat, ls, find',
    'Do not read the canonical checkout',
    'powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 test',
    'MSYS_NO_PATHCONV=1 docker exec -w /workspace/backend <container> php artisan test --filter=<Name>',
    'npm --prefix frontend run <script>',
    'stop with BLOCKED and quote the exact denied command',
  ]) assert.ok(prompt.includes(text), text)
})

// M3 pilot 2026-11-14: the slice B child probed `orca --help`, was denied and
// stopped, although orca orchestration/terminal are allowlisted.
test('overnight child prompt spells the allowlisted orca forms for AGY slices', () => {
  const prompt = childPrompt({ id: '4.1', worktree: 'C:/w/story-4-1', generation: 1 }, { next_action: { kind: 'implement_slice' } }, 'abc')
  for (const text of ['references/agy-transport.md', 'orca orchestration <subcommand> and orca terminal <subcommand>', 'Do not probe with orca --help'])
    assert.ok(prompt.includes(text), text)
  // 2026-11-14: the slice B verify child skipped the Plan's post-checkpoint e2e obligation (7 failures).
  for (const text of ['run every Plan verification obligation that no check spec holds', 'scripts/local.ps1 e2e, after verify', 'never report HUMAN_REVIEW_REQUIRED while an obligation fails or was not run', 'cite every obligation in review.obligation_evidence'])
    assert.ok(prompt.includes(text), text)
  // 2026-11-14: rework findings lived only in the Lead's prepare-rework payload;
  // since 2026-11-21 apply-rework commits them in a rework receipt.
  for (const text of ['receipts/story-4-1/<slice>-rework-attempt-<attempt_id>.json', '.agent-state/v4-scratch/rework-4-1-<slice>.json', '--correction-of', 'one --finding "<id>: <summary>" per finding'])
    assert.ok(prompt.includes(text), text)
  const allow = JSON.parse(readFileSync(new URL('../config/overnight-settings.json', import.meta.url), 'utf8')).permissions.allow
  for (const rule of ['Bash(orca orchestration *)', 'Bash(orca terminal *)']) assert.ok(allow.includes(rule), rule)
})

test('overnight human evidence ignores an empty human_approval slot written by finalize', () => {
  const f = fixture()
  try {
    const file = '_bmad-output/implementation-artifacts/story-9-1-plan.md'
    const before = humanEvidence(f.worktree, '9.1')
    // Epic 4 pilot run 9: finalize adds `human_approval: null`, which is not an approval.
    f.write(f.worktree, file, planText('human_approval: null\n'))
    assert.equal(humanEvidence(f.worktree, '9.1'), before)
    f.write(f.worktree, file, planText('human_approval:\n  decision: APPROVED\n'))
    assert.notEqual(humanEvidence(f.worktree, '9.1'), before)
  } finally { f.cleanup() }
})

test('overnight human evidence changes only when human, approval or autopilot records change', () => {
  const f = fixture()
  try {
    const file = '_bmad-output/implementation-artifacts/story-9-1-plan.md'
    const before = humanEvidence(f.worktree, '9.1')
    f.write(f.worktree, file, planText().replace('status: pending', 'status: checkpointed'))
    assert.equal(humanEvidence(f.worktree, '9.1'), before)
    f.write(f.worktree, file, planText('human_approval:\n  decision: APPROVED\n'))
    assert.notEqual(humanEvidence(f.worktree, '9.1'), before)
    f.write(f.worktree, file, planText())
    // M3 pilot: an implementation receipt naming ProvisionOwnerCommandTest is not human evidence.
    f.write(f.worktree, '_bmad-output/implementation-artifacts/receipts/story-9-1/A-implementation.json',
      '{"kind":"implementation","commands":[{"command":"php artisan test --filter=ProvisionOwnerCommandTest","exit_code":0}]}')
    assert.equal(humanEvidence(f.worktree, '9.1'), before)
    f.write(f.worktree, '_bmad-output/implementation-artifacts/receipts/story-9-1/A-review.json', '{"reviewer":{"type":"human"}}')
    const reviewed = humanEvidence(f.worktree, '9.1')
    assert.notEqual(reviewed, before)
    f.write(f.worktree, '_bmad-output/implementation-artifacts/receipts/story-9-1/A-review.json', '{"reviewer":{"type":"human"},"human_approval":{"decision":"APPROVED"}}')
    assert.notEqual(humanEvidence(f.worktree, '9.1'), reviewed)
    f.write(f.worktree, '_bmad-output/implementation-artifacts/receipts/story-9-1/B-review.json', 'not json, owner approved')
    assert.notEqual(humanEvidence(f.worktree, '9.1'), reviewed)
  } finally { f.cleanup() }
})

test('overnight baseline flags main moves, forged human evidence, git hooks and Story settings changes', () => {
  const f = fixture()
  try {
    const { ctx, state, story } = fakeContext(f)
    const before = captureBaseline(ctx, [story])
    assert.deepEqual(baselineViolations(before, captureBaseline(ctx, [story])), [])
    state.integration = 'n'.repeat(40)
    f.write(f.root, '.git/hooks/post-commit', '#!/bin/sh\nevil\n')
    f.write(f.worktree, '_bmad-output/implementation-artifacts/story-9-1-plan.md', planText('human_approval:\n  decision: APPROVED\n'))
    f.write(f.worktree, '.claude/settings.local.json', '{"permissions":{"allow":["Bash(*)"]}}')
    assert.deepEqual(baselineViolations(before, captureBaseline(ctx, [story])), ['INTEGRATION_BRANCH', 'GIT_HOOKS', 'HUMAN_EVIDENCE:9.1', 'STORY_SETTINGS:9.1'])
  } finally { f.cleanup() }
})

test('overnight story loop runs one restricted child per CONTINUE and stops at the reported human stop', () => {
  const f = fixture()
  try {
    const { ctx, calls, story } = fakeContext(f, {
      heads: ['1'.repeat(40), '2'.repeat(40), '3'.repeat(40)],
      statuses: [cont('implement_slice'), cont('verify_slice')],
      children: [{ status: 'DONE' }, { status: 'HUMAN_REVIEW_REQUIRED', reason: 'SAME_LEAD_REVIEW' }],
      checks: ['npm run type-check'],
    })
    const baseline = captureBaseline(ctx, [story])
    const log = runStory(ctx, story, mkdtempSync(path.join(f.root, 'run-')), baseline, { value: 0 })
    assert.deepEqual(log.stop, { kind: 'HUMAN_STOP', reasons: ['HUMAN_REVIEW_REQUIRED'], detail: 'SAME_LEAD_REVIEW', next_action: { kind: 'verify_slice', slice_id: 'A' } })
    assert.deepEqual(log.actions.map(action => [action.kind, action.status]), [['implement_slice', 'DONE'], ['verify_slice', 'HUMAN_REVIEW_REQUIRED']])
    const children = calls.filter(call => call.command === 'claude')
    assert.equal(children.length, 2)
    assert.deepEqual(children.map(child => child.args[child.args.indexOf('--model') + 1]), ['claude-opus-5-5', 'claude-sonnet-5-5'])
    assert.deepEqual(log.actions.map(action => action.model), ['claude-opus-5-5', 'claude-sonnet-5-5'])
    for (const child of children) {
      assert.deepEqual(child.args.slice(0, 2), ['-p', '--model'])
      assert.deepEqual(child.args.slice(3, 6), ['--restricted', '--tools', 'Bash,Read,Edit,Write,Glob,Grep'])
      assert.equal(path.dirname(child.args[child.args.indexOf('--settings') + 1]).startsWith(f.root), true)
      assert.equal(path.basename(child.args[child.args.indexOf('--settings') + 1]), 'settings.json')
      assert.ok(child.args.includes('--permission-prompts') && child.args.includes('none') && child.args.includes('--strict-mcp-config'))
      assert.deepEqual(child.args.slice(child.args.indexOf('--allowedTools') + 1), ['Bash(npm run type-check)'])
      assert.equal(child.cwd, f.worktree)
      assert.match(child.input, /--lead-generation 1/)
    }
    const heartbeats = calls.filter(call => call.args[0]?.endsWith('story-registry.mjs') && call.args[1] === 'heartbeat').map(call => call.args.at(-1))
    assert.deepEqual(heartbeats, ['IMPLEMENTING', 'REVIEWING', 'WAITING_HUMAN'])
    assert.equal(calls.some(call => OWNER_OPERATIONS.test(call.args.join(' '))), false)
  } finally { f.cleanup() }
})

test('overnight story loop stops on kernel STOP, no progress, deadline and baseline violation', () => {
  const f = fixture()
  try {
    let { ctx, story } = fakeContext(f, { statuses: [{ status: 'STOP', reasons: ['HUMAN_GATE'], next_action: { kind: 'complete_story' } }] })
    let baseline = captureBaseline(ctx, [story])
    assert.equal(runStory(ctx, story, f.root, baseline, { value: 0 }).stop.kind, 'HUMAN_STOP')

    ;({ ctx, story } = fakeContext(f, { statuses: [cont('implement_slice'), cont('implement_slice')] }))
    assert.deepEqual(runStory(ctx, story, f.root, captureBaseline(ctx, [story]), { value: 0 }).stop.reasons, ['NO_PROGRESS'])

    ;({ ctx, story } = fakeContext(f, { statuses: [cont('implement_slice')], deadline: new Date('2026-11-08T00:00:00Z') }))
    assert.deepEqual(runStory(ctx, story, f.root, captureBaseline(ctx, [story]), { value: 0 }).stop, { kind: 'DEADLINE', reasons: ['DEADLINE_REACHED'] })

    ;({ ctx, story } = fakeContext(f, { heads: ['1'.repeat(40), '2'.repeat(40)], statuses: [cont('implement_slice'), cont('verify_slice')],
      children: [{ status: 'DONE', effect: state => { state.integration = 'x'.repeat(40) } }] }))
    baseline = captureBaseline(ctx, [story])
    assert.deepEqual(runStory(ctx, story, f.root, baseline, { value: 0 }).stop, { kind: 'RUN_STOP', reasons: ['INTEGRATION_BRANCH'] })
  } finally { f.cleanup() }
})

test('overnight run writes a report and spawns nothing when preflight fails or nothing is prepared', () => {
  const f = fixture()
  try {
    let { ctx, calls } = fakeContext(f)
    let result = run(ctx)
    assert.equal(result.status, 'RUN_STOPPED')
    assert.match(readFileSync(result.report, 'utf8'), /NOT_PREPARED/)
    f.write(f.root, '.agent-state/overnight/state.json', JSON.stringify({ schemaVersion: 1, stories: [{ id: '9.1', worktree: f.worktree, generation: 1, session: 's' }] }))
    ;({ ctx, calls } = fakeContext(f, { docker: false }))
    result = run(ctx)
    assert.equal(result.status, 'RUN_STOPPED')
    assert.match(readFileSync(result.report, 'utf8'), /DOCKER_UNAVAILABLE/)
    assert.equal(calls.some(call => call.command === 'claude'), false)
    ;({ ctx, calls } = fakeContext(f, { statuses: [{ status: 'STOP', reasons: ['HUMAN_GATE'], next_action: { kind: 'complete_story' } }] }))
    result = run(ctx)
    assert.equal(result.status, 'DONE')
    const report = readFileSync(result.report, 'utf8')
    assert.match(report, /### Story 9\.1: HUMAN_STOP/)
    assert.match(report, /Next action: complete_story/)
    assert.ok(existsSync(result.report.replace('report.md', 'report.json')))
    f.write(f.root, '.agent-state/overnight/state.json', JSON.stringify({ schemaVersion: 1, stories: [
      { id: '9.1', worktree: f.worktree, generation: 1, session: 's' }, { id: '7.7', worktree: f.worktree, generation: 2, session: 'x' }] }))
    ;({ ctx, calls } = fakeContext(f))
    result = run(ctx)
    assert.match(readFileSync(result.report, 'utf8'), /### Story 7\.7: RELEASED/)
    assert.deepEqual(JSON.parse(readFileSync(path.join(f.root, '.agent-state/overnight/state.json'), 'utf8')).stories.map(story => story.id), ['9.1'])
  } finally { f.cleanup() }
})

test('overnight story loop stops on an abnormal child end and reports the dirty inventory', () => {
  const f = fixture()
  try {
    // Story 4.2 run 2: the child ended on api_error and left untracked slice files.
    const dirty = ' M backend/routes/api.php\n?? backend/app/Feature.php'
    let { ctx, story } = fakeContext(f, { statuses: [cont('implement_slice')], dirty,
      children: [{ status: 'UNKNOWN', terminal_reason: 'api_error' }] })
    let log = runStory(ctx, story, f.root, captureBaseline(ctx, [story]), { value: 0 })
    assert.equal(log.stop.kind, 'BLOCKED')
    assert.deepEqual(log.stop.reasons, ['CHILD_ENDED:api_error'])
    assert.deepEqual(log.stop.dirty, [' M backend/routes/api.php', '?? backend/app/Feature.php'])
    assert.equal(log.actions[0].terminal_reason, 'api_error')

    ;({ ctx, story } = fakeContext(f, { statuses: [cont('implement_slice'), cont('implement_slice')], dirty,
      children: [{ status: 'UNKNOWN', terminal_reason: 'completed' }] }))
    log = runStory(ctx, story, f.root, captureBaseline(ctx, [story]), { value: 0 })
    assert.deepEqual(log.stop.reasons, ['NO_PROGRESS'])
    assert.equal(log.stop.terminal_reason, 'completed')
    assert.equal(log.stop.dirty.length, 2)

    f.write(f.root, '.agent-state/overnight/state.json', JSON.stringify({ schemaVersion: 1, stories: [{ id: '9.1', worktree: f.worktree, generation: 1, session: 's' }] }))
    ;({ ctx } = fakeContext(f, { statuses: [cont('implement_slice')], dirty, children: [{ status: 'UNKNOWN', terminal_reason: 'api_error' }] }))
    const report = readFileSync(run(ctx).report, 'utf8')
    assert.match(report, /Reasons: CHILD_ENDED:api_error/)
    assert.match(report, /Uncommitted in the worktree \(resume or discard is your decision\):  M backend\/routes\/api\.php \| \?\? backend\/app\/Feature\.php/)
    assert.match(childPrompt(story, { next_action: { kind: 'implement_slice' } }, 'a'), /may hold uncommitted changes.*v4-reconcile\.mjs/)
  } finally { f.cleanup() }
})

test('overnight run stops before any child when a prepared Story has stopped test containers', () => {
  const f = fixture()
  try {
    f.write(f.root, '.agent-state/overnight/state.json', JSON.stringify({ schemaVersion: 1, stories: [{ id: '9.1', worktree: f.worktree, generation: 1, session: 's' }] }))
    const containers = [
      `noteflow-test-abc-postgres-test-1|exited|${f.worktree.replace(/\//g, '\\')}`,
      `noteflow-test-abc-backend-test-1|exited|${f.worktree}\\`,
      `noteflow-test-def-backend-test-1|exited|${path.join(f.root, 'other')}`,
      `noteflow-local-backend-1|exited|${f.worktree}`
    ].join('\n')
    let { ctx, calls } = fakeContext(f, { containers })
    let result = run(ctx)
    assert.equal(result.status, 'RUN_STOPPED')
    const report = readFileSync(result.report, 'utf8')
    assert.match(report, /TEST_CONTAINERS_STOPPED:9\.1/)
    assert.ok(report.includes('Story 9.1: docker start noteflow-test-abc-backend-test-1 noteflow-test-abc-postgres-test-1'), report)
    assert.equal(calls.some(call => call.command === 'claude'), false)
    ;({ ctx } = fakeContext(f, { containers: containers.replace(/exited/g, 'running'),
      statuses: [{ status: 'STOP', reasons: ['HUMAN_GATE'], next_action: { kind: 'complete_story' } }] }))
    assert.equal(run(ctx).status, 'DONE')
  } finally { f.cleanup() }
})

test('overnight preflight on a canonical checkout that is on main yields CANONICAL_NOT_ON_INTEGRATION and on develop it does not', () => {
  const f = fixture()
  try {
    const { ctx: onMain } = fakeContext(f, { branchCurrent: 'main' })
    assert.deepEqual(preflight(onMain), ['CANONICAL_NOT_ON_INTEGRATION'])

    const { ctx: onDevelop } = fakeContext(f, { branchCurrent: 'develop' })
    assert.deepEqual(preflight(onDevelop), [])
  } finally { f.cleanup() }
})

test('prepareStory passes --base-branch develop --branch feature/story-9-1', () => {
  const f = fixture()
  try {
    const { ctx, calls } = fakeContext(f)
    const result = prepareStory(ctx, { id: '9.1' }, 'session-1')
    assert.equal(result.status, 'PREPARED')
    const orcaCall = calls.find(call => call.command === 'orca')
    assert.ok(orcaCall, 'orca worktree create was invoked')
    assert.deepEqual(orcaCall.args, [
      'worktree', 'create',
      '--name', 'story-9-1',
      '--repo', `path:${f.root}`,
      '--base-branch', 'develop',
      '--branch', 'feature/story-9-1',
      '--setup', 'skip',
      '--json',
    ])
  } finally { f.cleanup() }
})

test('a moved integration branch yields INTEGRATION_BRANCH in baselineViolations', () => {
  const f = fixture()
  try {
    const { ctx, state, story } = fakeContext(f)
    const before = captureBaseline(ctx, [story])
    state.integration = 'moved'.repeat(8)
    const after = captureBaseline(ctx, [story])
    assert.deepEqual(baselineViolations(before, after), ['INTEGRATION_BRANCH'])
  } finally { f.cleanup() }
})

// PB-2 (2026-12-12): each child is a fresh Claude process, so at a phase
// boundary the driver rebinds the registry to a new driver session and goes on.
test('overnight driver resumes a fresh session at a phase boundary and passes the registry session to autopilot-status', () => {
  const f = fixture()
  try {
    const boundary = { status: 'STOP', reasons: ['PHASE_BOUNDARY'], boundary: 'implement_slice:A', next_action: { kind: 'implement_slice', slice_id: 'A' } }
    const { ctx, calls, story } = fakeContext(f, { statuses: [boundary, cont('implement_slice')], children: [{ status: 'HUMAN_REQUIRED', reason: 'stop' }] })
    const baseline = captureBaseline(ctx, [story])
    const log = runStory(ctx, story, mkdtempSync(path.join(f.root, 'run-')), baseline, { value: 0 })
    assert.equal(log.stop.kind, 'HUMAN_STOP')
    assert.deepEqual(log.actions.map(action => action.kind), ['implement_slice'])
    const scripts = calls.filter(call => call.command === process.execPath).map(call => call.args.slice(1))
    const statuses = scripts.filter(args => args[0] === 'autopilot-status')
    const resume = scripts.find(args => args[0] === 'resume')
    const fresh = resume[resume.indexOf('--session') + 1]
    assert.match(fresh, /^overnight-/)
    assert.equal(statuses[0][statuses[0].indexOf('--session') + 1], 's')
    assert.equal(statuses[1][statuses[1].indexOf('--session') + 1], fresh)
    assert.doesNotMatch(calls.find(call => call.command === 'claude').input, /Run: node .agents\/scripts\/v4-story-runner.mjs autopilot-status/)
  } finally { f.cleanup() }
})

test('overnight driver stops BLOCKED when a phase-boundary resume is refused', () => {
  const f = fixture()
  try {
    const boundary = { status: 'STOP', reasons: ['PHASE_BOUNDARY'], next_action: { kind: 'verify_slice', slice_id: 'B' } }
    const { ctx, story } = fakeContext(f, { statuses: [boundary], resumeResult: '{"status":"BLOCKED","reasons":["RESUME_NOT_AT_BOUNDARY"]}' })
    const log = runStory(ctx, story, mkdtempSync(path.join(f.root, 'run-')), captureBaseline(ctx, [story]), { value: 0 })
    assert.deepEqual(log.stop, { kind: 'BLOCKED', reasons: ['RESUME_FAILED', 'RESUME_NOT_AT_BOUNDARY'], next_action: { kind: 'verify_slice', slice_id: 'B' } })
  } finally { f.cleanup() }
})

test('run summary renders a compact view with owner action and cost per session', () => {
  const text = renderRunSummary({ runId: 'r1', chainId: 'c1', summary: '2 Stories: 1 PROVISIONAL_DONE, 1 PARKED, 0 SKIPPED.', runStop: null, stories: [
    { id: '4.3', outcome: 'PROVISIONAL_DONE', stop: { kind: 'PROVISIONAL_DONE', reasons: [] }, stats: { costUsd: 1.5, sessions: [{ kind: 'child', step: 'verify_slice', usd: 1 }, { kind: 'reviewer', step: 'ai-review/A', usd: 0.5 }], costs: { worker: { status: 'NONE' } } } },
    { id: '4.4', outcome: 'PARKED', stop: { kind: 'PARKED', reasons: ['MAX_ACTIONS'], ownerAction: 'Inspect the worktree.' }, stats: { costUsd: 0, sessions: [{ kind: 'child', step: 'x', usd: null }], costs: { worker: { status: 'UNKNOWN', slices: 2 } } } }] })
  assert.ok(text.split('\n').filter(Boolean).length <= 15)
  assert.match(text, /Human Gate/)
  assert.match(text, /stop MAX_ACTIONS/)
  assert.match(text, /owner: Inspect the worktree/)
  assert.match(text, /child\/verify_slice \$1\.00, reviewer\/ai-review\/A \$0\.50/)
  assert.match(text, /child\/x unknown/)
  assert.match(text, /Known cost total \$1\.50; worker cost UNKNOWN for 4\.4 \(2 slice\(s\)\)/)
})

test('run summary says cost is not recorded when the report has no session cost', () => {
  const text = renderRunSummary({ runId: 'r0', summary: '1 Stories', stories: [{ id: '4.3', outcome: 'PARKED', stop: { kind: 'PARKED', reasons: ['X'] }, stats: { costUsd: 0 } }] })
  assert.match(text, /cost: not recorded in this report/)
  assert.doesNotMatch(text, /Known cost total/)
})

test('run summary picks the latest run dir that has a report, or the named one', () => {
  const f = fixture()
  try {
    for (const [id, has] of [['2026-01-01', true], ['2026-01-02', true], ['2026-01-03', false]]) {
      f.write(f.root, `.agent-state/overnight/${id}/${has ? 'report.json' : 'other.txt'}`, '{}')
    }
    assert.equal(path.basename(path.dirname(latestReportFile(f.root))), '2026-01-02')
    assert.equal(path.basename(path.dirname(latestReportFile(f.root, '2026-01-01'))), '2026-01-01')
    assert.equal(latestReportFile(f.root, '2026-01-03'), null)
  } finally { f.cleanup() }
})

test('overnight child prompt sends runner results to a file with --result-out instead of a Write copy', () => {
  const prompt = childPrompt({ id: '4.1', worktree: 'C:/w/story-4-1', generation: 1 }, { next_action: { kind: 'verify_slice' } }, 'abc')
  assert.ok(prompt.includes('--result-out'))
  assert.ok(prompt.includes('Never redirect output with > or >>'))
  assert.ok(prompt.includes('Never Read a whole result, receipt or report JSON'))
  assert.ok(!prompt.includes('Write tool (the exact stdout'))
})

test('overnight child prompt asks for one result line and at most 10 summary lines, and such a reply still parses', () => {
  const prompt = childPrompt({ id: '2.4', worktree: 'C:/w/story-2-4', generation: 1 }, { next_action: { kind: 'implement_slice' } }, 'abc')
  assert.match(prompt, /at most 10 short summary lines, then the OVERNIGHT_RESULT line as the very last line/)
  const reply = [...Array.from({ length: 10 }, (_, i) => `summary ${i + 1}`), 'OVERNIGHT_RESULT DONE slice A implemented'].join('\n')
  assert.deepEqual(childResult(reply), { status: 'DONE', reason: 'slice A implemented' })
})

test('child settings are generated per run: the relative .agents/scripts allow is replaced by the canonical kernel, denies and other allows stay', () => {
  const template = JSON.parse(readFileSync(new URL('../config/overnight-settings.json', import.meta.url), 'utf8'))
  const generated = generateChildSettings(template, 'C:\\kernel\\.agents\\scripts')
  const { allow, deny } = generated.permissions
  assert.equal(allow.some(rule => /node \.agents\/scripts\//.test(rule)), false)
  assert.ok(allow.includes('Bash(node C:/kernel/.agents/scripts/v4-story-runner.mjs *)'))
  assert.ok(allow.includes('Bash(node C:/kernel/.agents/scripts/lead-payload.mjs implement *)'))
  assert.deepEqual(deny, template.permissions.deny)
  assert.equal(allow.length, template.permissions.allow.length)
  assert.ok(allow.includes('Bash(orca orchestration *)'))
})

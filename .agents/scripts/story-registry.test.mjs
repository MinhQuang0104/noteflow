import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRegistryFixture as createV4Fixture } from './registry-test-fixture.mjs'

const CLI = fileURLToPath(new URL('./story-registry.mjs', import.meta.url))
const claimArgs = (root, session = 'session-1') => ['claim', '9.1', '--worktree', root, '--lead-vendor', 'codex', '--session', session]
const recordPath = f => path.resolve(f.root, f.git(['rev-parse', '--git-common-dir']), 'noteflow-v4-runs/stories/9.1.json')
function cli(root, args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: 'utf8', windowsHide: true })
  assert.ok(result.stdout.trim(), result.stderr)
  return { code: result.status, ...JSON.parse(result.stdout) }
}
function concurrentCli(root, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: root, windowsHide: true })
    let output = '', error = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.stderr.on('data', chunk => { error += chunk })
    child.on('error', reject)
    child.on('exit', code => { try { resolve({ code, ...JSON.parse(output) }) } catch { reject(new Error(error || output)) } })
  })
}

test('unsupported registry versions refuse every operation and preserve the record', () => {
  const f = createV4Fixture()
  try {
    assert.equal(cli(f.root, claimArgs(f.root)).status, 'APPLIED')
    const record = JSON.parse(readFileSync(recordPath(f), 'utf8'))
    for (const schemaVersion of [3, 99]) {
      writeFileSync(recordPath(f), JSON.stringify({ ...record, schemaVersion }))
      const bytes = readFileSync(recordPath(f), 'utf8')
      const operations = [
        ['status'], claimArgs(f.root), ['policy-drift', '9.1'],
        ['claim', '9.1', '--takeover', '--lead-vendor', 'claude', '--session', 'replacement'],
        ['heartbeat', '9.1', '--generation', '1', '--state', 'REVIEWING'],
        ...['merged', 'abort', 'orphaned'].map(disposition => ['release', '9.1', '--generation', '1', `--${disposition}`])
      ]
      for (const args of operations) {
        const result = cli(f.root, args)
        assert.equal(result.status, 'INVALID', args.join(' '))
        assert.deepEqual(result.reasons, ['REGISTRY_SCHEMA_UNSUPPORTED'])
        assert.equal(readFileSync(recordPath(f), 'utf8'), bytes)
      }
      assert.equal(existsSync(path.join(path.dirname(path.dirname(recordPath(f))), 'aborted')), false)
    }
  } finally { f.cleanup() }
})

test('claim pins HEAD and scope in Git-common runtime without changing Git or pointer', () => {
  const f = createV4Fixture()
  try {
    const before = f.gitStatus(), head = f.git(['rev-parse', 'HEAD'])
    const pointer = readFileSync(f.paths.activeRun, 'utf8')
    const result = cli(f.root, [...claimArgs(f.root), '--orca-run', 'run-1', '--lead-terminal', 'lead-h', '--agy-terminal', 'agy-h'])
    assert.equal(result.code, 0)
    assert.equal(result.status, 'APPLIED')
    const record = JSON.parse(readFileSync(recordPath(f), 'utf8'))
    assert.equal(record.schemaVersion, 2)
    assert.equal(record.storyId, '9.1')
    assert.equal(record.generation, 1)
    assert.equal(record.controlPlaneCommit, head)
    assert.equal(record.planHead, head)
    assert.equal(record.worktree, path.resolve(f.root))
    assert.equal(record.lead.sessionId, 'session-1')
    assert.deepEqual(record.orca, { runId: 'run-1', leadTerminal: 'lead-h', agyTerminal: 'agy-h' })
    assert.deepEqual(record.declaredScope, ['src/fixture.txt'])
    assert.deepEqual(f.gitStatus(), before)
    assert.equal(readFileSync(f.paths.activeRun, 'utf8'), pointer)
    const conflict = cli(f.root, claimArgs(f.root, 'another-session'))
    assert.equal(conflict.status, 'CONFLICT')
    assert.deepEqual(conflict.reasons, ['STORY_ALREADY_CLAIMED'])
    assert.equal(conflict.holder.lead.sessionId, 'session-1')
  } finally { f.cleanup() }
})

test('two claim processes have exactly one winner', async () => {
  const f = createV4Fixture()
  try {
    const results = await Promise.all([concurrentCli(f.root, claimArgs(f.root, 'one')), concurrentCli(f.root, claimArgs(f.root, 'two'))])
    assert.deepEqual(results.map(item => item.status).sort(), ['APPLIED', 'CONFLICT'])
    assert.deepEqual(results.find(item => item.status === 'CONFLICT').reasons, ['STORY_ALREADY_CLAIMED'])
  } finally { f.cleanup() }
})

test('takeover preserves pin and fences old heartbeat and release generations', () => {
  const f = createV4Fixture()
  try {
    assert.equal(cli(f.root, claimArgs(f.root)).code, 0)
    const first = JSON.parse(readFileSync(recordPath(f), 'utf8'))
    const takeover = cli(f.root, ['claim', '9.1', '--takeover', '--lead-vendor', 'claude', '--session', 'replacement'])
    assert.equal(takeover.code, 0)
    assert.equal(takeover.record.generation, 2)
    assert.equal(takeover.record.controlPlaneCommit, first.controlPlaneCommit)
    assert.deepEqual(takeover.record.takeover.previous, { vendor: 'codex', session: 'session-1', generation: 1 })
    const bytes = readFileSync(recordPath(f), 'utf8')
    for (const args of [['heartbeat', '9.1', '--generation', '1', '--state', 'REVIEWING'], ['release', '9.1', '--generation', '1', '--abort']]) {
      const stale = cli(f.root, args)
      assert.equal(stale.status, 'STALE')
      assert.deepEqual(stale.reasons, ['GENERATION_FENCED'])
      assert.equal(readFileSync(recordPath(f), 'utf8'), bytes)
    }
    const heartbeat = cli(f.root, ['heartbeat', '9.1', '--generation', '2', '--state', 'WAITING_HUMAN'])
    assert.equal(heartbeat.code, 0)
    const updated = { ...heartbeat.record, state: first.state, heartbeatAt: first.heartbeatAt }
    assert.deepEqual(updated, { ...takeover.record, heartbeatAt: first.heartbeatAt })
    assert.ok(cli(f.root, ['status', '--json']).records[0].flags.includes('WAITING_OWNER'))
  } finally { f.cleanup() }
})

test('status flags stale and orphaned records without automatic takeover or deletion', () => {
  const f = createV4Fixture()
  try {
    assert.equal(cli(f.root, claimArgs(f.root)).code, 0)
    const record = JSON.parse(readFileSync(recordPath(f), 'utf8'))
    record.heartbeatAt = '2000-01-01T00:00:00.000Z'
    record.worktree = path.join(f.root, 'missing worktree')
    writeFileSync(recordPath(f), JSON.stringify(record))
    const bytes = readFileSync(recordPath(f), 'utf8')
    const status = cli(f.root, ['status'])
    assert.equal(status.code, 0)
    assert.deepEqual(status.records[0].flags, ['STALE?', 'ORPHANED'])
    assert.equal(readFileSync(recordPath(f), 'utf8'), bytes)
    assert.equal(cli(f.root, ['release', '9.1', '--generation', '1', '--orphaned']).code, 0)
    assert.equal(existsSync(recordPath(f)), false)
  } finally { f.cleanup() }
})

test('malformed records fail closed and remain untouched', () => {
  const f = createV4Fixture()
  try {
    assert.equal(cli(f.root, claimArgs(f.root)).code, 0)
    for (const bytes of ['{bad json', '{}']) {
      writeFileSync(recordPath(f), bytes)
      for (const args of [['status'], ['claim', '9.1', '--takeover', '--lead-vendor', 'claude', '--session', 'next'], ['release', '9.1', '--generation', '1', '--abort']]) {
        assert.equal(cli(f.root, args).status, 'INVALID')
        assert.equal(readFileSync(recordPath(f), 'utf8'), bytes)
      }
    }
  } finally { f.cleanup() }
})

test('release abort archives only the record and merged release removes it', () => {
  const f = createV4Fixture()
  try {
    assert.equal(cli(f.root, claimArgs(f.root)).code, 0)
    assert.equal(cli(f.root, ['release', '9.1', '--generation', '1', '--orphaned']).status, 'BLOCKED')
    const before = f.gitStatus()
    assert.equal(cli(f.root, ['release', '9.1', '--generation', '1', '--abort']).code, 0)
    assert.equal(existsSync(recordPath(f)), false)
    assert.equal(readdirSync(path.join(path.dirname(path.dirname(recordPath(f))), 'aborted')).length, 1)
    assert.deepEqual(f.gitStatus(), before)
    assert.ok(existsSync(f.paths.plan))
    assert.equal(cli(f.root, claimArgs(f.root)).code, 0)
    assert.equal(cli(f.root, ['release', '9.1', '--generation', '1', '--merged']).code, 0)
    assert.equal(existsSync(recordPath(f)), false)
  } finally { f.cleanup() }
})

test('claim validates global pointer, checkout, Plan and Windows paths with spaces', () => {
  const f = createV4Fixture()
  try {
    const linked = path.join(f.root, '..', 'Story worktree with spaces')
    f.git(['worktree', 'add', '-b', 'story-9-1', linked, 'HEAD'])
    assert.deepEqual(cli(f.root, claimArgs(f.root)).reasons, ['WRONG_CHECKOUT'])
    const claimed = cli(f.root, claimArgs(linked))
    assert.equal(claimed.code, 0, JSON.stringify(claimed))
    assert.equal(claimed.record.worktree, path.resolve(linked))
    assert.equal(claimed.record.branch, 'story-9-1')
    assert.equal(cli(f.root, ['release', '9.1', '--generation', '1', '--merged']).code, 0)
    writeFileSync(f.paths.activeRun, JSON.stringify({ schemaVersion: 1, status: 'RUNNING', activeRunId: 'v3', storyId: '9.1' }))
    assert.deepEqual(cli(f.root, claimArgs(linked)).reasons, ['V3_POINTER_NOT_IDLE'])
    writeFileSync(f.paths.activeRun, JSON.stringify(f.canonicalPointer))
    writeFileSync(path.join(linked, '_bmad-output/implementation-artifacts/story-9-1-plan.md'), 'invalid Plan')
    assert.equal(cli(f.root, claimArgs(linked)).status, 'INVALID')
    assert.equal(existsSync(recordPath(f)), false)
  } finally { f.cleanup() }
})

test('claim stores the union of declared slice scopes', () => {
  const f = createV4Fixture()
  try {
    const text = readFileSync(f.paths.plan, 'utf8').replace('paths: [src/fixture.txt]', 'paths: ["src/fixture.txt", "src/"]')
    writeFileSync(f.paths.plan, text)
    const result = cli(f.root, claimArgs(f.root))
    assert.equal(result.code, 0, JSON.stringify(result))
    assert.deepEqual(result.record.declaredScope, ['src/', 'src/fixture.txt'])
  } finally { f.cleanup() }
})

function commitPlanScope(f, paths) {
  const text = readFileSync(f.paths.plan, 'utf8').replace(/paths: \[[^\]]*\]/, `paths: ${JSON.stringify(paths)}`)
  writeFileSync(f.paths.plan, text)
  f.git(['add', '--', '_bmad-output/implementation-artifacts/story-9-1-plan.md'])
  f.git(['commit', '-m', 'test fixture: Plan maintenance changes scope'])
}

test('owner refresh-scope adds committed Plan maintenance paths without changing the generation', () => {
  const f = createV4Fixture()
  try {
    const claimed = cli(f.root, claimArgs(f.root))
    assert.equal(claimed.code, 0)
    commitPlanScope(f, ['src/fixture.txt', 'src/extra.txt'])
    const refreshed = cli(f.root, ['refresh-scope', '9.1', '--generation', '1'])
    assert.equal(refreshed.code, 0, JSON.stringify(refreshed))
    assert.equal(refreshed.status, 'APPLIED')
    const record = JSON.parse(readFileSync(recordPath(f), 'utf8'))
    assert.equal(record.generation, 1)
    assert.deepEqual(record.declaredScope, ['src/extra.txt', 'src/fixture.txt'])
    assert.equal(record.lead.sessionId, claimed.record.lead.sessionId)
    assert.equal(record.controlPlaneCommit, claimed.record.controlPlaneCommit)
    assert.equal(record.scopeRefreshes.length, 1)
    assert.deepEqual(record.scopeRefreshes[0].addedPaths, ['src/extra.txt'])
    assert.equal(record.scopeRefreshes[0].planHead, f.git(['rev-parse', 'HEAD']))
    assert.equal(cli(f.root, ['heartbeat', '9.1', '--generation', '1', '--state', 'REVIEWING']).status, 'APPLIED')
    const again = cli(f.root, ['refresh-scope', '9.1', '--generation', '1'])
    assert.equal(again.code, 0)
    assert.deepEqual([again.status, again.reasons], ['NONE', ['SCOPE_CURRENT']])
  } finally { f.cleanup() }
})

test('refresh-scope refuses shrinking scope, a fenced generation and missing input without writing', () => {
  const f = createV4Fixture()
  try {
    assert.equal(cli(f.root, claimArgs(f.root)).code, 0)
    const bytes = readFileSync(recordPath(f), 'utf8')
    commitPlanScope(f, ['src/other.txt'])
    assert.deepEqual(cli(f.root, ['refresh-scope', '9.1', '--generation', '1']).reasons, ['SCOPE_REFRESH_NOT_ADDITIVE'])
    assert.deepEqual(cli(f.root, ['refresh-scope', '9.1', '--generation', '2']).reasons, ['GENERATION_FENCED'])
    assert.equal(cli(f.root, ['refresh-scope', '9.1']).status, 'INVALID')
    assert.equal(readFileSync(recordPath(f), 'utf8'), bytes)
  } finally { f.cleanup() }
})

test('refresh-scope refuses a dirty Plan and a path another active claim holds', () => {
  const f = createV4Fixture()
  try {
    assert.equal(cli(f.root, claimArgs(f.root)).code, 0)
    const bytes = readFileSync(recordPath(f), 'utf8')
    writeFileSync(f.paths.plan, readFileSync(f.paths.plan, 'utf8').replace(/paths: \[[^\]]*\]/, 'paths: ["src/fixture.txt", "src/extra.txt"]'))
    assert.deepEqual(cli(f.root, ['refresh-scope', '9.1', '--generation', '1']).reasons, ['PLAN_UNCOMMITTED'])
    assert.equal(readFileSync(recordPath(f), 'utf8'), bytes)
    f.git(['checkout', '--', '_bmad-output/implementation-artifacts/story-9-1-plan.md'])
    const other = JSON.parse(bytes)
    writeFileSync(path.join(path.dirname(recordPath(f)), '9.2.json'), JSON.stringify({ ...other, storyId: '9.2',
      worktree: path.join(f.root, 'other'), declaredScope: ['src/extra.txt'], resources: [] }))
    commitPlanScope(f, ['src/fixture.txt', 'src/extra.txt'])
    const conflict = cli(f.root, ['refresh-scope', '9.1', '--generation', '1'])
    assert.equal(conflict.status, 'CONFLICT', JSON.stringify(conflict))
    assert.deepEqual(conflict.reasons, ['SCOPE_OVERLAP'])
    assert.equal(readFileSync(recordPath(f), 'utf8'), bytes)
  } finally { f.cleanup() }
})

test('owner takeover still requires an idle pointer and a valid Plan in the claimed checkout', () => {
  const f = createV4Fixture()
  try {
    assert.equal(cli(f.root, claimArgs(f.root)).code, 0)
    const bytes = readFileSync(recordPath(f), 'utf8')
    const takeover = ['claim', '9.1', '--takeover', '--lead-vendor', 'claude', '--session', 'next']
    writeFileSync(f.paths.activeRun, JSON.stringify({ schemaVersion: 1, status: 'RUNNING', activeRunId: 'v3', storyId: '9.1' }))
    assert.deepEqual(cli(f.root, takeover).reasons, ['V3_POINTER_NOT_IDLE'])
    assert.equal(readFileSync(recordPath(f), 'utf8'), bytes)
    writeFileSync(f.paths.activeRun, JSON.stringify(f.canonicalPointer))
    writeFileSync(f.paths.plan, 'invalid Plan')
    assert.equal(cli(f.root, takeover).status, 'INVALID')
    assert.equal(readFileSync(recordPath(f), 'utf8'), bytes)
  } finally { f.cleanup() }
})

test('policy-drift compares the pinned commit with main and only reports information', () => {
  const f = createV4Fixture()
  try {
    const policies = ['AGENTS.md', '.agents/routing/task-router.md', '.agents/skills/v4-story-runner/SKILL.md', '.agents/policies/orchestration-v3.md']
    for (const relative of policies) {
      mkdirSync(path.dirname(path.join(f.root, relative)), { recursive: true })
      writeFileSync(path.join(f.root, relative), 'pinned policy\n')
    }
    f.git(['add', '--', ...policies])
    f.git(['commit', '-m', 'seed policies'])
    const pin = f.git(['rev-parse', 'HEAD'])
    f.git(['update-ref', 'refs/heads/develop', pin])
    f.git(['checkout', '-b', 'story-9-1'])
    assert.equal(cli(f.root, claimArgs(f.root)).code, 0)
    const bytes = readFileSync(recordPath(f), 'utf8')
    assert.equal(cli(f.root, ['policy-drift', '9.1']).status, 'NONE')
    for (const relative of policies) writeFileSync(path.join(f.root, relative), 'new policy\n')
    f.git(['add', '--', ...policies])
    f.git(['commit', '-m', 'advance policy'])
    const latest = f.git(['rev-parse', 'HEAD'])
    assert.equal(cli(f.root, ['policy-drift', '9.1']).status, 'NONE', 'current Story HEAD must not replace the pinned policy')
    f.git(['update-ref', 'refs/heads/develop', latest])
    const result = cli(f.root, ['policy-drift', '9.1'])
    assert.equal(result.code, 0)
    assert.equal(result.status, 'INFO_DRIFT')
    assert.deepEqual(result.paths, policies.sort())
    assert.equal(result.controlPlaneCommit, pin)
    assert.equal(result.canonicalMain, latest)
    assert.equal(result.canonicalBranch, 'develop')
    assert.equal(readFileSync(recordPath(f), 'utf8'), bytes)
    assert.equal(f.git(['rev-parse', 'HEAD']), latest)
    assert.deepEqual(f.gitStatus(), [])
  } finally { f.cleanup() }
})

test('policy-drift measures drift against the integration branch and ignores changes on main', () => {
  const f = createV4Fixture()
  try {
    const policies = ['AGENTS.md', '.agents/routing/task-router.md', '.agents/skills/v4-story-runner/SKILL.md', '.agents/policies/orchestration-v3.md']
    for (const relative of policies) {
      mkdirSync(path.dirname(path.join(f.root, relative)), { recursive: true })
      writeFileSync(path.join(f.root, relative), 'pinned policy\n')
    }
    f.git(['add', '--', ...policies])
    f.git(['commit', '-m', 'seed policies'])
    const pin = f.git(['rev-parse', 'HEAD'])
    f.git(['update-ref', 'refs/heads/develop', pin])
    f.git(['checkout', '-b', 'story-9-1'])
    assert.equal(cli(f.root, claimArgs(f.root)).code, 0)
    for (const relative of policies) writeFileSync(path.join(f.root, relative), 'main-only policy\n')
    f.git(['add', '--', ...policies])
    f.git(['commit', '-m', 'advance main only'])
    const mainHead = f.git(['rev-parse', 'HEAD'])
    f.git(['update-ref', 'refs/heads/main', mainHead])
    const noDrift = cli(f.root, ['policy-drift', '9.1'])
    assert.equal(noDrift.code, 0)
    assert.equal(noDrift.status, 'NONE')
    assert.deepEqual(noDrift.paths, [])
    assert.equal(noDrift.canonicalMain, pin)
    assert.equal(noDrift.canonicalBranch, 'develop')

    for (const relative of policies) writeFileSync(path.join(f.root, relative), 'develop policy\n')
    f.git(['add', '--', ...policies])
    f.git(['commit', '-m', 'advance develop'])
    const developHead = f.git(['rev-parse', 'HEAD'])
    f.git(['update-ref', 'refs/heads/develop', developHead])
    const drift = cli(f.root, ['policy-drift', '9.1'])
    assert.equal(drift.code, 0)
    assert.equal(drift.status, 'INFO_DRIFT')
    assert.deepEqual(drift.paths, policies.sort())
    assert.equal(drift.controlPlaneCommit, pin)
    assert.equal(drift.canonicalMain, developHead)
    assert.equal(drift.canonicalBranch, 'develop')
  } finally { f.cleanup() }
})

test('policy-drift treats paths absent from both policy commits as unchanged', () => {
  const f = createV4Fixture()
  try {
    assert.equal(cli(f.root, claimArgs(f.root)).code, 0)
    const result = cli(f.root, ['policy-drift', '9.1'])
    assert.equal(result.code, 0)
    assert.equal(result.status, 'NONE')
    assert.deepEqual(result.paths, [])
  } finally { f.cleanup() }
})

test('policy-drift succeeds when inspected root lacks branching.json (legacy worktree)', () => {
  const f = createV4Fixture()
  try {
    const branchingPath = path.join(f.root, '.agents/config/branching.json')
    if (existsSync(branchingPath)) unlinkSync(branchingPath)
    assert.equal(cli(f.root, claimArgs(f.root)).code, 0)
    const result = cli(f.root, ['policy-drift', '9.1'])
    assert.equal(result.code, 0)
    assert.equal(result.status, 'NONE')
    assert.equal(result.canonicalBranch, 'develop')
  } finally { f.cleanup() }
})

test('heartbeat accepts PR_OPEN state', () => {
  const f = createV4Fixture()
  try {
    assert.equal(cli(f.root, claimArgs(f.root)).code, 0)
    const hb = cli(f.root, ['heartbeat', '9.1', '--generation', '1', '--state', 'PR_OPEN'])
    assert.equal(hb.code, 0)
    assert.equal(hb.status, 'APPLIED')
    assert.equal(hb.record.state, 'PR_OPEN')
  } finally { f.cleanup() }
})

const detourArgs = (pr, branch, generation = '1') => ['link-detour', '9.1', '--generation', generation, '--branch', branch, '--pr', pr]

test('link-detour appends fenced, idempotent detour links that survive every later registry write', () => {
  const f = createV4Fixture()
  try {
    assert.deepEqual(cli(f.root, detourArgs('11', 'chore/fix')).reasons, ['REGISTRY_CLAIM_REQUIRED'])
    assert.equal(cli(f.root, claimArgs(f.root)).code, 0)
    const before = f.gitStatus()
    const first = cli(f.root, detourArgs('11', 'chore/risk-flag'))
    assert.deepEqual([first.code, first.status], [0, 'APPLIED'])
    assert.deepEqual(first.record.detours.map(({ branch, pr }) => ({ branch, pr })), [{ branch: 'chore/risk-flag', pr: 11 }])
    assert.deepEqual(Object.keys(first.record.detours[0]), ['branch', 'pr', 'linkedAt'])
    const bytes = readFileSync(recordPath(f), 'utf8')
    const again = cli(f.root, detourArgs('11', 'chore/risk-flag'))
    assert.deepEqual([again.code, again.status, again.reasons], [0, 'NONE', ['DETOUR_ALREADY_LINKED']])
    assert.deepEqual(cli(f.root, detourArgs('11', 'arch/other')).reasons, ['DETOUR_PR_LINKED_TO_OTHER_BRANCH'])
    const stale = cli(f.root, detourArgs('12', 'arch/other', '2'))
    assert.deepEqual([stale.status, stale.reasons], ['STALE', ['GENERATION_FENCED']])
    assert.equal(readFileSync(recordPath(f), 'utf8'), bytes)
    assert.equal(cli(f.root, detourArgs('12', 'fix/second')).record.detours.length, 2)
    assert.equal(cli(f.root, ['heartbeat', '9.1', '--generation', '1', '--state', 'BLOCKED']).record.detours.length, 2)
    assert.equal(cli(f.root, ['claim', '9.1', '--takeover', '--lead-vendor', 'claude', '--session', 'next']).record.detours.length, 2)
    assert.deepEqual(cli(f.root, ['status', '--json']).records[0].detours.map(item => item.pr), [11, 12])
    assert.deepEqual(f.gitStatus(), before)
  } finally { f.cleanup() }
})

test('link-detour refuses Story, integration and unknown branches, malformed input and a malformed record', () => {
  const f = createV4Fixture()
  try {
    assert.equal(cli(f.root, claimArgs(f.root)).code, 0)
    const bytes = readFileSync(recordPath(f), 'utf8')
    for (const branch of ['feature/story-9-1', 'feature/story-bad', 'MinhQuang0104/story-2-2', 'develop', 'main', 'prod', 'hotfix/x', 'random', 'chore/']) {
      const result = cli(f.root, detourArgs('11', branch))
      assert.ok(['DETOUR_BRANCH_NOT_ALLOWED', 'DETOUR_INPUT_INVALID'].includes(result.reasons[0]), branch)
      assert.notEqual(result.code, 0)
    }
    assert.deepEqual(cli(f.root, detourArgs('11', 'chore/../x')).reasons, ['DETOUR_INPUT_INVALID'])
    for (const args of [detourArgs('0', 'chore/x'), detourArgs('x', 'chore/x'), detourArgs('11', 'chore/x').slice(0, 6), [...detourArgs('11', 'chore/x'), '--state', 'BLOCKED']]) {
      assert.deepEqual(cli(f.root, args).reasons, ['REGISTRY_USAGE'])
    }
    assert.equal(readFileSync(recordPath(f), 'utf8'), bytes)
    for (const detours of [{}, [{ branch: 'chore/x', pr: 0, linkedAt: '2026-12-01T00:00:00Z' }], [{ branch: 'chore/x', pr: 1 }]]) {
      writeFileSync(recordPath(f), JSON.stringify({ ...JSON.parse(bytes), detours }))
      assert.deepEqual(cli(f.root, ['status']).reasons, ['REGISTRY_RECORD_INVALID'])
    }
  } finally { f.cleanup() }
})

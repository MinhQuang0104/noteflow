import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

import { createV4Fixture } from './v4-architecture-fixture.mjs'
import { claimStory, registryPaths } from './story-registry.mjs'
import { CLAUDE_WORKER, checkCommand, claudeWorkerSettings } from './v4-worker-executors.mjs'

const SCRIPT = path.resolve('.agents/scripts/build-worker-contract.mjs')
const TEMPLATE = readFileSync('.agents/templates/worker-contract.md', 'utf8')

function write(root, relative, value) {
  const file = path.join(root, relative)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, value)
  return file
}

function seedSources(fixture) {
  for (const relative of [
    'AGENTS.md',
    'CLAUDE.md',
    '.agents/routing/task-router.md',
    '.agents/context/context-routing.md',
    '.agents/context/control-plane.md',
    '.agents/skills/v4-story-runner/SKILL.md',
    '.agents/docs/v4-artifact-contract.md',
    '.agents/skills/v4-story-runner/actions/implement-slice.md',
    '.agents/skills/v4-story-runner/references/implementation-techniques.md', '.agents/skills/v4-story-runner/references/runner-payloads.md',
    '.agents/skills/v4-story-runner/references/worker-executor.md',
    '.agents/skills/v4-story-runner/references/recovery.md',
  ]) write(fixture.root, relative, `fixture instruction: ${relative}\n`)
  write(fixture.root, '.agents/templates/worker-contract.md', TEMPLATE)
}

function agyFixture() {
  const fixture = createV4Fixture({ schemaVersion: 2, state: 'pending' })
  seedSources(fixture)
  writeFileSync(fixture.paths.plan, readFileSync(fixture.paths.plan, 'utf8').replace(
    '    depends_on: []',
    '    depends_on: []\n    executor: agy\n    scope:\n      paths: [src/]\n    verification_obligations: [node --test src/a.test.js]',
  ))
  const preamble = write(fixture.root, 'preamble.txt', 'Preamble line\r\n')
  const expectedHead = fixture.git(['rev-parse', 'HEAD'])
  return { fixture, preamble, expectedHead }
}

function run(fixture, args) {
  const processResult = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: fixture.root,
    encoding: 'utf8',
    windowsHide: true,
  })
  return { ...processResult, json: JSON.parse(processResult.stdout) }
}

function buildArgs(fixture, preamble, out, expectedHead) {
  return [
    'build', '9.1', 'A',
    '--expected-head', expectedHead,
    '--attempt', '1',
    '--run-id', 'run-1',
    '--task-id', 'task-1',
    '--preamble-file', preamble,
    '--out', out,
  ]
}

for (const [command, resource] of [['php artisan test', 'backend-test-db'], ['npx playwright test', 'e2e-db']]) {
  test(`builder requires and records the automatic ${resource} reservation`, () => {
    const { fixture, preamble, expectedHead } = agyFixture()
    try {
      writeFileSync(fixture.paths.plan, readFileSync(fixture.paths.plan, 'utf8').replace('node --test src/a.test.js', command))
      const out = path.join(fixture.root, '.orca-contract', 'contract.md')
      const args = buildArgs(fixture, preamble, out, expectedHead)
      const refused = run(fixture, args)
      assert.equal(refused.json.status, 'BLOCKED', JSON.stringify(refused.json))
      assert.deepEqual(refused.json.reasons, ['REGISTRY_CLAIM_REQUIRED'])
      assert.equal(claimStory(fixture.root, '9.1', { worktree: fixture.root, leadVendor: 'codex', session: 'builder' }).status, 'APPLIED')
      const result = run(fixture, args)
      assert.equal(result.json.status, 'READY', JSON.stringify(result.json))
      assert.deepEqual(result.json.resources, [resource])
      assert.match(readFileSync(out, 'utf8'), new RegExp(`Shared resources held for this dispatch: ${resource}`))
      const bytes = readFileSync(out, 'utf8'), locations = registryPaths(fixture.root, '9.1')
      const record = JSON.parse(readFileSync(locations.record, 'utf8'))
      writeFileSync(locations.record, JSON.stringify({ ...record, resources: [] }))
      assert.deepEqual(run(fixture, args).json.reasons, ['RESOURCE_UNDECLARED'])
      writeFileSync(locations.record, JSON.stringify(record))
      writeFileSync(registryPaths(fixture.root, '9.2').record, JSON.stringify({ ...record, storyId: '9.2',
        worktree: path.join(fixture.root, 'other'), declaredScope: ['other/'] }))
      assert.deepEqual(run(fixture, args).json.reasons, ['RESOURCE_CONFLICT'])
      assert.equal(readFileSync(out, 'utf8'), bytes)
    } finally { fixture.cleanup() }
  })
}

test('builder emits a deterministic AGY contract from projected context', () => {
  const { fixture, preamble, expectedHead } = agyFixture()
  try {
    const out = path.join(fixture.root, '.orca-contract', 'contract.md')
    const first = run(fixture, buildArgs(fixture, preamble, out, expectedHead))
    assert.equal(first.status, 0, JSON.stringify(first))
    assert.equal(first.json.status, 'READY', JSON.stringify(first.json))
    assert.deepEqual(first.json.allow, ['src/'])
    assert.equal(first.json.base, expectedHead)
    assert.equal(first.json.attempt, 1)
    const bytes = readFileSync(out, 'utf8')
    assert.match(bytes, /^Preamble line\n\n\n# Worker execution contract\n/)
    assert.doesNotMatch(bytes, /\r/)
    assert.doesNotMatch(bytes, /<[^>\r\n]+>/)
    assert.match(bytes, /T-1/)
    assert.match(bytes, /AC-1/)
    assert.match(bytes, /src\//)
    assert.match(bytes, /node --test src\/a\.test\.js/)
    assert.match(bytes, new RegExp(`Dispatch base: ${expectedHead}; commits\\s+allowed: no`))
    assert.match(bytes, /Worker: Antigravity/)
    const reportPath = '.agent-state/v4-auto/workers/task-1/report-attempt-1.json'
    assert.equal(first.json.report_path, reportPath)
    assert.ok(bytes.includes(`--report-path ${reportPath}`))
    assert.doesNotMatch(bytes, /(^|[\s>])workers\/task-1\//m)
    assert.doesNotMatch(bytes, /lease/)
    // Worker context is the Story plus the AGENTS.md worker role, never Lead
    // runner/action/recovery documents.
    assert.doesNotMatch(bytes, /\.agents\/skills\//)
    assert.doesNotMatch(bytes, /v4-artifact-contract/)
    assert.match(bytes, /Required context: docs\/story-9-1\.md/)
    assert.match(bytes, /"Worker role" section only/)
    assert.match(bytes, /sha256=SHA256_HEX_OF_THAT_REPORT_FILE/)
    assert.doesNotMatch(bytes, /V3 policy\./)
    assert.match(bytes, /soft globs[^]*outside your scope are admitted and recorded/)
    // The list comes from scope-policy.json; the sentence is the one the contract carried when it was written in the kernel.
    assert.ok(bytes.includes('Test files matching the soft globs (`**/*.spec.ts`, `**/__tests__/**`, `tests/**`, `backend/tests/**`) outside your scope are admitted and recorded;'))
    assert.match(bytes, /everything else outside scope fails the gate/)

    const second = run(fixture, buildArgs(fixture, preamble, out, expectedHead))
    assert.equal(second.status, 0, second.stderr)
    assert.equal(second.json.contract_sha256, first.json.contract_sha256)
    assert.equal(readFileSync(out, 'utf8'), bytes)
  } finally { fixture.cleanup() }
})

test('builder blocks when context is not ready', () => {
  const { fixture, preamble, expectedHead } = agyFixture()
  try {
    const out = path.join(fixture.root, '.orca-contract', 'contract.md')
    const result = run(fixture, buildArgs(fixture, preamble, out, '0'.repeat(expectedHead.length)))
    assert.equal(result.status, 3, JSON.stringify(result.json))
    assert.equal(result.json.status, 'BLOCKED')
    assert.ok(result.json.reasons.includes('CONTEXT_NOT_READY'))
  } finally { fixture.cleanup() }
})

test('builder refuses a lead slice', () => {
  const { fixture, preamble, expectedHead } = agyFixture()
  try {
    writeFileSync(fixture.paths.plan, readFileSync(fixture.paths.plan, 'utf8').replace('executor: agy', 'executor: lead'))
    const out = path.join(fixture.root, '.orca-contract', 'contract.md')
    const result = run(fixture, buildArgs(fixture, preamble, out, expectedHead))
    assert.equal(result.status, 3, JSON.stringify(result.json))
    assert.equal(result.json.status, 'BLOCKED')
    assert.ok(result.json.reasons.includes('NOT_AGY_SLICE'))
  } finally { fixture.cleanup() }
})

test('builder rejects malformed flags before writing output', () => {
  const { fixture, preamble, expectedHead } = agyFixture()
  try {
    const out = path.join(fixture.root, '.orca-contract', 'contract.md')
    const result = run(fixture, buildArgs(fixture, preamble, out, expectedHead).map(value => value === '1' ? '0' : value))
    assert.equal(result.status, 4, JSON.stringify(result.json))
    assert.equal(result.json.status, 'INVALID')
    assert.equal(readFileSync(fixture.paths.plan, 'utf8').includes('executor: agy'), true)
  } finally { fixture.cleanup() }
})

test('builder emits a Claude worker contract with pinned model, settings and launch command', () => {
  const { fixture, preamble, expectedHead } = agyFixture()
  try {
    writeFileSync(fixture.paths.plan, readFileSync(fixture.paths.plan, 'utf8').replace('executor: agy', 'executor: claude'))
    const out = path.join(fixture.root, '.orca-contract', 'contract.md')
    const result = run(fixture, buildArgs(fixture, preamble, out, expectedHead))
    assert.equal(result.status, 0, JSON.stringify(result.json))
    assert.equal(result.json.status, 'READY', JSON.stringify(result.json))
    assert.equal(result.json.executor, 'claude')
    const bytes = readFileSync(out, 'utf8')
    assert.ok(bytes.includes(`Worker: Claude Code, ${CLAUDE_WORKER.model} at effort medium (fixed)`))
    assert.ok(bytes.includes(`Claude Code worker (${CLAUDE_WORKER.model}, effort medium); Run run-1`))
    assert.doesNotMatch(bytes, /Antigravity/)
    const settingsPath = '.agent-state/v4-auto/workers/task-1/claude-settings-attempt-1.json'
    assert.deepEqual(result.json.launch, {
      agent: 'claude', model: CLAUDE_WORKER.model, effort: 'medium', settings_path: settingsPath,
      command: `claude --model ${CLAUDE_WORKER.model} --effort medium --permission-mode dontAsk --setting-sources user --settings ${settingsPath}`,
    })
    const settings = JSON.parse(readFileSync(path.join(fixture.root, settingsPath), 'utf8'))
    assert.equal(settings.permissions.defaultMode, 'dontAsk')
    assert.ok(settings.permissions.allow.includes('Bash(node --test src/a.test.js)'))
    assert.ok(settings.permissions.allow.includes('Edit'))
    // Windows workers often pick the PowerShell tool for worker_done (Story 4.5): both shells may run orca orchestration, never orca terminal.
    for (const rule of ['Bash(orca orchestration *)', 'PowerShell(orca orchestration *)']) assert.ok(settings.permissions.allow.includes(rule), rule)
    assert.equal(settings.permissions.allow.some(rule => /orca terminal/.test(rule)), false)
    for (const denied of ['Bash(git commit*)', 'Bash(git push*)', 'Bash(gh *)', 'Bash(orca terminal *)', 'Bash(node .agents/scripts/v4-story-runner.mjs*)']) {
      assert.ok(settings.permissions.deny.includes(denied), denied)
    }
    assert.equal(fixture.git(['status', '--porcelain', '--', '.agent-state']), '')
  } finally { fixture.cleanup() }
})

test('Claude contract lists the slice obligations with runner commands and writes checks.json', () => {
  const { fixture, preamble, expectedHead } = agyFixture()
  try {
    writeFileSync(fixture.paths.plan, readFileSync(fixture.paths.plan, 'utf8')
      .replace('executor: agy', 'executor: claude')
      .replace('[node --test src/a.test.js]', '[node --test src/a.test.js, "x.spec.ts proves y", npm run lint in frontend]'))
    const out = path.join(fixture.root, '.orca-contract', 'contract.md')
    const result = run(fixture, buildArgs(fixture, preamble, out, expectedHead))
    assert.equal(result.json.status, 'READY', JSON.stringify(result.json))
    const bytes = readFileSync(out, 'utf8')
    assert.match(bytes, /- Check 1: node --test src\/a\.test\.js; run: node \.agents\/scripts\/run-worker-check\.mjs 1/)
    assert.match(bytes, /- Obligation 2 \(evidence, no runnable command\): x\.spec\.ts proves y/)
    assert.match(bytes, /run-worker-check\.mjs 3/)
    assert.match(bytes, /never print it whole/)
    assert.match(bytes, /- Relevant ACs: - T-1:/)
    assert.doesNotMatch(bytes, /Relevant ACs:.*T-2/s)
    const checks = JSON.parse(readFileSync(path.join(fixture.root, '.orca-contract', 'checks.json'), 'utf8'))
    assert.match(bytes, new RegExp(`^Checks manifest sha256: ${createHash('sha256').update(readFileSync(path.join(fixture.root, '.orca-contract', 'checks.json'))).digest('hex')}$`, 'm'))
    assert.deepEqual(checks, {
      log_dir: '.agent-state/v4-auto/workers/task-1/logs/attempt-1',
      checks: [
        { index: 1, command: 'node --test src/a.test.js', cwd: null },
        { index: 3, command: 'npm run lint', cwd: 'frontend' },
      ],
    })
  } finally { fixture.cleanup() }
})

test('Claude worker settings allow the check runner', () => {
  const allow = claudeWorkerSettings([]).permissions.allow
  assert.ok(allow.includes('Bash(node .agents/scripts/run-worker-check.mjs*)'))
  assert.ok(allow.includes('PowerShell(node .agents/scripts/run-worker-check.mjs*)'))
})

test('Claude worker settings allow the command inside each prose check, never the prose', () => {
  assert.deepEqual(checkCommand('npm run type-check in frontend'), { command: 'npm run type-check', cwd: 'frontend' })
  assert.deepEqual(
    checkCommand('npm run test:unit -- --run src/views/__tests__/challenges.spec.ts in frontend'),
    { command: 'npm run test:unit -- --run src/views/__tests__/challenges.spec.ts', cwd: 'frontend' },
  )
  assert.deepEqual(
    checkCommand('powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including x.spec.ts'),
    { command: 'powershell.exe -File scripts/local.ps1 e2e', cwd: null },
  )
  assert.deepEqual(checkCommand('node --test src/a.test.js'), { command: 'node --test src/a.test.js', cwd: null })
  for (const prose of [
    'ChallengeProgressSummary.spec.ts proves "Chuỗi hiện tại: N tuần" and "Kỷ lục: N tuần"',
    'vendor/bin/pint --test and composer analyse inside the worktree backend-test container',
    'npm run lint and npm run type-check in frontend',
    'npm run lint in ../outside',
    'npm run lint\nrm -rf .',
    { command: 'npm run lint' },
  ]) assert.equal(checkCommand(prose), null, JSON.stringify(prose))

  const allow = claudeWorkerSettings([
    'npm run lint in frontend',
    'npm run lint in frontend',
    'x.spec.ts proves y',
  ]).permissions.allow
  for (const rule of ['Bash(npm run lint)', 'PowerShell(npm run lint)', 'Bash(cd frontend && npm run lint)', 'PowerShell(cd frontend; npm run lint)']) {
    assert.equal(allow.filter(entry => entry === rule).length, 1, rule)
  }
  assert.equal(allow.some(entry => entry.includes(' in frontend') || entry.includes('proves')), false)
})

test('builder keeps the Antigravity contract and emits no launch for an agy slice', () => {
  const { fixture, preamble, expectedHead } = agyFixture()
  try {
    const out = path.join(fixture.root, '.orca-contract', 'contract.md')
    const result = run(fixture, buildArgs(fixture, preamble, out, expectedHead))
    assert.equal(result.json.status, 'READY', JSON.stringify(result.json))
    assert.equal(result.json.executor, 'agy')
    assert.equal(Object.hasOwn(result.json, 'launch'), false)
    assert.match(readFileSync(out, 'utf8'), /V3\.2 Antigravity loop; Run run-1/)
  } finally { fixture.cleanup() }
})

test('--resume-wip adds the resumed-work section and changes nothing else about the contract', () => {
  const { fixture, preamble, expectedHead } = agyFixture()
  try {
    const out = path.join(fixture.root, '.orca-contract', 'contract.md')
    const plain = run(fixture, buildArgs(fixture, preamble, out, expectedHead))
    assert.equal(plain.status, 0, JSON.stringify(plain))
    const plainBytes = readFileSync(out, 'utf8')
    assert.doesNotMatch(plainBytes, /Resumed work/)
    const resumed = run(fixture, [...buildArgs(fixture, preamble, out, expectedHead), '--resume-wip'])
    assert.equal(resumed.status, 0, JSON.stringify(resumed))
    const bytes = readFileSync(out, 'utf8')
    assert.ok(bytes.startsWith(plainBytes))
    assert.match(bytes.slice(plainBytes.length), /## Resumed work[^]*earlier work[^]*continue from them, do not redo them, and stay within the expected scope/)
    assert.notEqual(resumed.json.contract_sha256, plain.json.contract_sha256)
    assert.deepEqual(resumed.json.allow, plain.json.allow)
  } finally { fixture.cleanup() }
})

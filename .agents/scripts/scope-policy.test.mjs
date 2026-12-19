import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { inspectScope } from './check-worker-scope.mjs'
import { classifyPath, flagsDisableSoft, HARD, IN_SCOPE, loadScopePolicy, matchGlob, SOFT, softClassifier } from './scope-policy.mjs'

// V4 loosening P3: soft scope. Test files outside the slice scope are admitted and recorded; a hard list still fails.

const policy = loadScopePolicy()
const classify = (file, extra = {}) => classifyPath(file, { sliceScope: ['frontend/src/modules/notes/'], policy, ...extra })

test('matchGlob supports **, *, a trailing slash and exact files', () => {
  assert.equal(matchGlob('**/*.spec.ts', 'tests/e2e/quick-note.spec.ts'), true)
  assert.equal(matchGlob('**/*.spec.ts', 'a.spec.ts'), true)
  assert.equal(matchGlob('**/*.spec.ts', 'tests/e2e/quick-note.spec.tsx'), false)
  assert.equal(matchGlob('**/__tests__/**', 'frontend/src/stores/__tests__/x.ts'), true)
  assert.equal(matchGlob('**/__tests__/**', 'frontend/src/stores/tests/x.ts'), false)
  assert.equal(matchGlob('tests/**', 'tests/e2e/a.ts'), true)
  assert.equal(matchGlob('tests/**', 'xtests/a.ts'), false)
  assert.equal(matchGlob('backend/database/migrations/', 'backend/database/migrations/x.php'), true)
  assert.equal(matchGlob('backend/database/migrations/', 'backend/database/migrationsx/x.php'), false)
  assert.equal(matchGlob('src/*.js', 'src/a.js'), true)
  assert.equal(matchGlob('src/*.js', 'src/deep/a.js'), false)
  assert.equal(matchGlob('AGENTS.md', 'AGENTS.md'), true)
  assert.equal(matchGlob('AGENTS.md', 'docs/AGENTS.md'), false)
  assert.equal(matchGlob('a.b', 'axb'), false)
})

test('classifyPath: in scope, soft test files, and everything else hard', () => {
  assert.equal(classify('frontend/src/modules/notes/a.ts'), IN_SCOPE)
  assert.equal(classify('tests/e2e/quick-note.spec.ts'), SOFT)
  assert.equal(classify('backend/tests/Feature/NoteTest.php'), SOFT)
  assert.equal(classify('frontend/src/stores/__tests__/notes.spec.ts'), SOFT)
  assert.equal(classify('frontend/src/other/consumer.ts'), HARD)
  assert.equal(classify('docs/readme.md'), HARD)
})

test('a hard rule beats a soft glob', () => {
  for (const file of ['backend/database/migrations/x.php', '.agents/x', '.agents/scripts/a.spec.ts', '.claude/settings.json', 'contracts/openapi.yaml',
    'deploy/tests/x.spec.ts', 'tests/e2e/playwright.config.ts', 'tests/e2e/helpers/auth.ts', 'backend/tests/Pest.php', 'backend/tests/TestCase.php',
    'backend/tests/Feature/OwnerAuthenticationTest.php', 'frontend/src/stores/__tests__/auth.spec.ts', 'frontend/src/api/__tests__/auth.spec.ts',
    'AGENTS.md', 'CLAUDE.md', '_bmad-output/implementation-artifacts/story-1-1-plan.md']) {
    assert.equal(classify(file), HARD, file)
  }
})

test('auth paths of the real layout are hard', () => {
  for (const file of ['backend/app/Http/Controllers/Auth/AuthenticatedSessionController.php', 'backend/app/Http/Middleware/EnsureOwner.php',
    'backend/app/Http/Requests/LoginRequest.php', 'frontend/src/stores/auth.ts', 'frontend/src/api/auth.ts', 'frontend/src/views/LoginView.vue',
    'backend/app/Auth/Guard.php', 'frontend/src/modules/auth/x.ts']) {
    assert.equal(classify(file), HARD, file)
  }
})

test('every hot path is hard', () => {
  for (const file of ['backend/routes/api.php', 'backend/database/seeders/A.php', 'package.json', 'frontend/src/router/index.ts', 'frontend/src/stores/sync.ts']) {
    assert.equal(classify(file), HARD, file)
  }
})

test('a slice flagged auth, security, migration, destructive or concurrency admits nothing', () => {
  for (const flag of ['auth', 'SECURITY', 'security_auth', 'Migration', 'DESTRUCTIVE', 'concurrency', 'STATE', 'idempotency']) {
    assert.equal(flagsDisableSoft([flag], policy), true, flag)
    assert.equal(classify('tests/e2e/quick-note.spec.ts', { sliceFlags: [flag] }), HARD, flag)
  }
  for (const flag of ['PUBLIC_CONTRACT', 'time_invariant', 'unknown', '']) assert.equal(flagsDisableSoft([flag], policy), false, flag)
  assert.equal(flagsDisableSoft(undefined, policy), false)
  assert.equal(classify('tests/e2e/quick-note.spec.ts', { sliceFlags: ['PUBLIC_CONTRACT'] }), SOFT)
  // A flagged slice still owns its declared scope.
  assert.equal(classify('frontend/src/modules/notes/a.ts', { sliceFlags: ['auth'] }), IN_SCOPE)
})

test('unsafe paths are hard', () => {
  for (const file of ['../tests/a.spec.ts', 'tests/../../x.spec.ts', '/tests/a.spec.ts', 'tests\\a.spec.ts', '']) assert.equal(classify(file), HARD, file)
})

function worktree() {
  const root = mkdtempSync(path.join(tmpdir(), 'scope-policy-'))
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  const write = (file, content = 'x\n') => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), content)
  }
  git('init', '-q')
  write('src/app.js', 'app\n')
  write('tests/e2e/existing.spec.ts', 'old\n')
  git('add', '.')
  git('commit', '-q', '-m', 'base')
  return { root, git, write, base: git('rev-parse', 'HEAD'), cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

const gate = (f, flags = []) => inspectScope(f.root, f.base, ['src/'], { soft: softClassifier({ sliceScope: ['src/'], sliceFlags: flags, policy }) })
const reasons = result => result.violations.map(item => `${item.reason}:${item.path}`)

test('a worker slice that changes tests/e2e/quick-note.spec.ts outside its scope passes and lists it as admitted', () => {
  const f = worktree()
  try {
    f.write('src/app.js', 'changed\n')
    f.write('tests/e2e/quick-note.spec.ts')
    f.write('tests/e2e/existing.spec.ts', 'edited\n')
    const result = gate(f)
    assert.equal(result.status, 'PASS', JSON.stringify(result))
    assert.deepEqual(result.admitted, ['tests/e2e/existing.spec.ts', 'tests/e2e/quick-note.spec.ts'])
    assert.deepEqual(result.violations, [])
    assert.deepEqual(result.allowed, ['src/'])
  } finally { f.cleanup() }
})

test('migrations and the control plane outside scope still fail', () => {
  const f = worktree()
  try {
    f.write('tests/e2e/quick-note.spec.ts')
    f.write('backend/database/migrations/x.php')
    f.write('.agents/x')
    const result = gate(f)
    assert.equal(result.status, 'FAIL')
    assert.deepEqual(reasons(result), ['OUT_OF_SCOPE_CHANGE:.agents/x', 'OUT_OF_SCOPE_CHANGE:backend/database/migrations/x.php'])
    assert.deepEqual(result.admitted, ['tests/e2e/quick-note.spec.ts'])
  } finally { f.cleanup() }
})

test('a soft delete still fails', () => {
  const f = worktree()
  try {
    unlinkSync(path.join(f.root, 'tests/e2e/existing.spec.ts'))
    const result = gate(f)
    assert.equal(result.status, 'FAIL')
    assert.deepEqual(reasons(result), ['OUT_OF_SCOPE_DELETE:tests/e2e/existing.spec.ts'])
    assert.deepEqual(result.admitted, [])
  } finally { f.cleanup() }
})

test('a flagged slice admits nothing, and a gate without a policy admits nothing', () => {
  const f = worktree()
  try {
    f.write('tests/e2e/quick-note.spec.ts')
    const flagged = gate(f, ['SECURITY_AUTH'])
    assert.equal(flagged.status, 'FAIL')
    assert.deepEqual(reasons(flagged), ['OUT_OF_SCOPE_CHANGE:tests/e2e/quick-note.spec.ts'])
    assert.deepEqual(flagged.admitted, [])
    const plain = inspectScope(f.root, f.base, ['src/'])
    assert.equal(plain.status, 'FAIL')
    assert.deepEqual(plain.admitted, [])
  } finally { f.cleanup() }
})

test('the CLI admits soft test files and --risk-flag turns that off', () => {
  const f = worktree()
  try {
    f.write('tests/e2e/quick-note.spec.ts')
    const script = new URL('./check-worker-scope.mjs', import.meta.url)
    const run = extra => spawnSync(process.execPath, [script.pathname.replace(/^\/([A-Za-z]:)/, '$1'), 'check', '--worktree', f.root, '--base', f.base, '--allow', 'src/', ...extra], { encoding: 'utf8' })
    const open = run([])
    assert.equal(open.status, 0, open.stdout)
    assert.deepEqual(JSON.parse(open.stdout).admitted, ['tests/e2e/quick-note.spec.ts'])
    const flagged = run(['--risk-flag', 'migration'])
    assert.equal(flagged.status, 1, flagged.stdout)
  } finally { f.cleanup() }
})

test('a checkout without scope-policy.json falls back to a strict policy: nothing is soft', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'scope-policy-missing-'))
  try {
    const policy = loadScopePolicy(root)
    assert.deepEqual(policy.soft, [])
    assert.equal(classifyPath('tests/e2e/quick-note.spec.ts', { sliceScope: ['src/a.ts'], policy }), HARD)
    assert.equal(classifyPath('src/a.ts', { sliceScope: ['src/a.ts'], policy }), IN_SCOPE)
    assert.equal(softClassifier({ sliceScope: [], policy })('backend/tests/x.py'), false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

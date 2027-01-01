import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { allowedTarget, branchKind, CONFIG_PATH, loadBranching, validateBranching, validBranchName } from './branching.mjs'

const SCRIPT = fileURLToPath(new URL('./branching.mjs', import.meta.url))
const base = () => ({
  schema: 'branching-v1', integrationBranch: 'develop', candidateBranch: 'main', releaseBranch: 'prod', storyPrefix: 'feature/story-',
  legacyStoryPrefixes: ['MinhQuang0104/story-'], workPrefixes: ['feature/', 'docs/', 'chore/', 'arch/', 'fix/'], hotfixPrefix: 'hotfix/'
})

test('branching: committed config loads and names develop, main and prod', () => {
  const config = loadBranching()
  assert.equal(config.integrationBranch, 'develop')
  assert.equal(config.candidateBranch, 'main')
  assert.equal(config.releaseBranch, 'prod')
  assert.equal(config.storyPrefix, 'feature/story-')
})

test('branching: invalid or missing config is refused', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'branching-'))
  try {
    assert.throws(() => loadBranching(directory), /BRANCHING_INVALID/)
    mkdirSync(path.join(directory, path.dirname(CONFIG_PATH)), { recursive: true })
    writeFileSync(path.join(directory, CONFIG_PATH), '{not json')
    assert.throws(() => loadBranching(directory), /BRANCHING_INVALID/)
  } finally { rmSync(directory, { recursive: true, force: true }) }
  const broken = [
    { schema: 'branching-v2' },
    { integrationBranch: 'main' },
    { releaseBranch: 'develop' },
    { candidateBranch: 'feature/main' },
    { integrationBranch: 'release/develop' },
    { storyPrefix: 'feature/story' },
    { storyPrefix: 'story-' },
    { hotfixPrefix: 'hotfix' },
    { legacyStoryPrefixes: 'MinhQuang0104/story-' },
    { legacyStoryPrefixes: ['docs/story-'] },
    { workPrefixes: [] },
    { workPrefixes: ['docs/', 'docs/'] },
    { workPrefixes: ['hot/'], hotfixPrefix: 'hot/fix/' },
    { extra: true }
  ]
  for (const change of broken) assert.throws(() => validateBranching({ ...base(), ...change }), /BRANCHING_INVALID/, JSON.stringify(change))
  const missing = base(); delete missing.hotfixPrefix
  assert.throws(() => validateBranching(missing), /BRANCHING_INVALID/)
  assert.throws(() => validateBranching(null), /BRANCHING_INVALID/)
})

test('branching: branch names follow git ref rules', () => {
  for (const name of ['main', 'feature/story-2-6', 'docs/a.b', 'fix/x_y']) assert.equal(validBranchName(name), true, name)
  for (const name of ['', '-x', 'a..b', 'a//b', 'a/', 'a.', 'a.lock', 'a/.b', 'a b', 'a~1', 'a:b', 'x'.repeat(201), 7]) {
    assert.equal(validBranchName(name), false, String(name))
  }
})

test('branching: branch kinds and story ids', () => {
  const config = base()
  const cases = [
    ['prod', 'release'], ['main', 'candidate'], ['develop', 'integration'],
    ['feature/story-2-6', 'story', '2.6'], ['feature/story-1-7-test-runtime', 'story', '1.7'],
    ['MinhQuang0104/story-2-6', 'legacy-story', '2.6'],
    ['feature/story-x', 'malformed-story'], ['feature/story-2-6-', 'malformed-story'], ['feature/story-02-6', 'malformed-story'],
    ['feature/gitflow-migration', 'work'], ['docs/architecture-refresh', 'work'], ['arch/x', 'work'],
    ['hotfix/login', 'hotfix'], ['hotfix/', 'invalid'], ['release/1.0', 'unknown'], ['someone/story-2-6', 'unknown'], ['docs', 'unknown']
  ]
  for (const [name, kind, storyId] of cases) {
    const result = branchKind(config, name)
    assert.equal(result.kind, kind, name)
    assert.equal(result.storyId, storyId, name)
  }
})

test('branching: allowed pull request targets', () => {
  const config = base()
  const allowed = [
    ['feature/story-2-6', 'develop'], ['MinhQuang0104/story-2-6', 'develop'], ['docs/plan', 'develop'],
    ['feature/gitflow-migration', 'develop'], ['main', 'develop'], ['develop', 'main'], ['prod', 'main'],
    ['main', 'prod'], ['hotfix/login', 'prod']
  ]
  for (const [head, target] of allowed) assert.equal(allowedTarget(config, head, target).status, 'ALLOWED', `${head} -> ${target}`)
  const refused = [
    ['feature/story-2-6', 'main', 'HEAD_NOT_ALLOWED_INTO_CANDIDATE'], ['docs/plan', 'main', 'HEAD_NOT_ALLOWED_INTO_CANDIDATE'],
    ['hotfix/login', 'main', 'HEAD_NOT_ALLOWED_INTO_CANDIDATE'], ['main', 'main', 'HEAD_NOT_ALLOWED_INTO_CANDIDATE'],
    ['hotfix/login', 'develop', 'HEAD_NOT_ALLOWED_INTO_INTEGRATION'], ['develop', 'develop', 'HEAD_NOT_ALLOWED_INTO_INTEGRATION'],
    ['prod', 'develop', 'HEAD_NOT_ALLOWED_INTO_INTEGRATION'],
    ['develop', 'prod', 'HEAD_NOT_ALLOWED_INTO_RELEASE'], ['feature/story-2-6', 'prod', 'HEAD_NOT_ALLOWED_INTO_RELEASE'],
    ['docs/plan', 'prod', 'HEAD_NOT_ALLOWED_INTO_RELEASE'], ['docs/plan', 'feature/story-2-6', 'BASE_UNSUPPORTED'],
    ['release/1.0', 'develop', 'HEAD_BRANCH_UNKNOWN'], ['feature/story-x', 'develop', 'STORY_BRANCH_MALFORMED']
  ]
  for (const [head, target, reason] of refused) {
    const result = allowedTarget(config, head, target)
    assert.equal(result.status, 'REFUSED', `${head} -> ${target}`)
    assert.deepEqual(result.reasons, [reason], `${head} -> ${target}`)
  }
  assert.equal(allowedTarget(config, 'a..b', 'develop').status, 'INVALID')
  assert.equal(allowedTarget(config, 'feature/story-2-6', 'develop').storyId, '2.6')
})

test('branching: CLI check-pr reports JSON and exit codes', () => {
  const run = (...args) => {
    const child = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', windowsHide: true })
    return { code: child.status, result: JSON.parse(child.stdout) }
  }
  let { code, result } = run('check-pr', 'feature/story-2-6', 'develop')
  assert.equal(code, 0); assert.equal(result.status, 'ALLOWED'); assert.equal(result.storyId, '2.6')
  ;({ code, result } = run('check-pr', 'feature/story-2-6', 'main'))
  assert.equal(code, 3); assert.equal(result.status, 'REFUSED')
  ;({ code, result } = run('check-pr', 'main', 'prod'))
  assert.equal(code, 0); assert.equal(result.status, 'ALLOWED')
  ;({ code, result } = run('check-pr', 'a..b', 'main'))
  assert.equal(code, 4); assert.equal(result.status, 'INVALID')
  ;({ code, result } = run('check-pr', 'only-one'))
  assert.equal(code, 4); assert.deepEqual(result.reasons, ['BRANCHING_USAGE'])
})

test('branching: the night chain branch and promote prefix are configured, optional as a pair, and classified', () => {
  const committed = loadBranching()
  assert.equal(committed.chainBranch, 'chain')
  assert.equal(committed.promotePrefix, 'promote/')
  const config = { ...base(), chainBranch: 'chain', promotePrefix: 'promote/' }
  assert.equal(validateBranching(config), config)
  assert.equal(branchKind(config, 'chain').kind, 'chain')
  assert.equal(branchKind(config, 'promote/4-3').kind, 'promote')
  assert.equal(branchKind(config, 'promote/').kind, 'invalid')
  assert.equal(branchKind(base(), 'chain').kind, 'unknown', 'without the config `chain` is just an unknown name')
  assert.equal(allowedTarget(config, 'promote/4-3', 'develop').status, 'ALLOWED')
  assert.equal(allowedTarget(config, 'chain', 'develop').status, 'REFUSED', 'chain reaches develop only through promote/*')
  for (const bad of [{ chainBranch: 'chain' }, { promotePrefix: 'promote/' }, { ...config, chainBranch: 'develop' },
    { ...config, promotePrefix: 'feature/promote/' }, { ...config, promotePrefix: 'docs/' }, { ...config, promotePrefix: 'promote' }]) {
    assert.throws(() => validateBranching({ ...base(), ...bad }), /BRANCHING_INVALID/)
  }
})

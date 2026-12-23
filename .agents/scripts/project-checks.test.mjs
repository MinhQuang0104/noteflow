import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { loadProjectChecks } from './project-checks.mjs'

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url))
const CONFIG = path.join(SCRIPTS, '..', 'config')
const valid = () => JSON.parse(readFileSync(path.join(CONFIG, 'project-checks.json'), 'utf8'))

test('the committed project checks load and name only hot-path resources and the known noise file', () => {
  const checks = loadProjectChecks()
  assert.deepEqual(checks.knownNoise, ['_bmad/scripts/tests/__pycache__/test_agent_architecture.cpython-314.pyc'])
  assert.deepEqual([...new Set(checks.resourceRules.map(rule => rule.resource))].sort(), ['backend-test-db', 'e2e-db'])
})

test('a missing or invalid project checks file is PROJECT_CHECKS_INVALID', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'project-checks-'))
  try {
    cpSync(path.join(CONFIG, 'hot-paths.json'), path.join(directory, 'hot-paths.json'))
    assert.throws(() => loadProjectChecks(path.join(directory, 'absent.json')), /^Error: PROJECT_CHECKS_INVALID$/)
    const mutations = [
      value => { value.schema = 'project-checks-v2' }, value => { value.extra = 1 }, value => { delete value.childRules },
      value => { value.childRules.checks = '' }, value => { value.childRules.heavySuites = [] },
      value => { value.childRules.obligationExample = 7 }, value => { delete value.workerDeny }, value => { value.workerDeny = [''] },
      value => { value.resourceRules = {} }, value => { value.resourceRules[0].resource = 'unknown-db' },
      value => { value.resourceRules[0] = { resource: 'e2e-db', unless: 'x' } }, value => { value.resourceRules[0].command = '(' },
      value => { value.resourceRules[0].comand = 'x' }, value => { delete value.knownNoise },
      value => { delete value.childRules.softTestExample }, value => { delete value.dependencyDirs }, value => { delete value.recipePaths },
      ...['../x', 'a/../b', 'a\\b', '/a', 'C:/a', './a', 'a/', ''].flatMap(bad => [
        value => { value.dependencyDirs = [bad] }, value => { value.recipePaths = [bad] },
      ]),
      value => { value.dependencyDirs = ['a', 'a'] },
    ]
    for (const [index, mutate] of mutations.entries()) {
      const value = valid()
      mutate(value)
      const file = path.join(directory, `case-${index}.json`)
      writeFileSync(file, JSON.stringify(value))
      assert.throws(() => loadProjectChecks(file), /PROJECT_CHECKS_INVALID/, `case ${index}`)
    }
    writeFileSync(path.join(directory, 'broken.json'), '{')
    assert.throws(() => loadProjectChecks(path.join(directory, 'broken.json')), /PROJECT_CHECKS_INVALID/)
  } finally { rmSync(directory, { recursive: true, force: true }) }
})

test('a kernel without project checks still imports and refuses only when a project value is needed', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'project-checks-kernel-'))
  try {
    cpSync(SCRIPTS, path.join(root, '.agents/scripts'), { recursive: true })
    mkdirSync(path.join(root, '.agents/config'), { recursive: true })
    cpSync(path.join(CONFIG, 'hot-paths.json'), path.join(root, '.agents/config/hot-paths.json'))
    const url = name => JSON.stringify(pathToFileURL(path.join(root, '.agents/scripts', name)).href)
    const script = `const brief = await import(${url('v4-child-brief.mjs')})
const scope = await import(${url('story-scope.mjs')})
const workers = await import(${url('v4-worker-executors.mjs')})
await import(${url('check-story-finalization.mjs')})
const overnight = await import(${url('v4-overnight.mjs')})
await import(${url('v4-action-kernel.mjs')})
const needed = [() => brief.childSafetyRules({ id: '9.1' }), () => scope.inferredResources(['npm test']), () => workers.claudeWorkerSettings([]), () => overnight.installDependencies({}, '.', {}), () => brief.softScopeRule()]
process.stdout.write(JSON.stringify({ idle: [scope.inferredResources([]), workers.checkCommand('npm test')], errors: needed.map(run => { try { run(); return null } catch (error) { return error.message } }) }))`
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', windowsHide: true })
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout), { idle: [[], { command: 'npm test', cwd: null }], errors: Array(5).fill('PROJECT_CHECKS_INVALID') })
  } finally { rmSync(root, { recursive: true, force: true }) }
})

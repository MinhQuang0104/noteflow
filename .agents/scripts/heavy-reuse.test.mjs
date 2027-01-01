import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadConfig, locations, profileCommand } from './heavy-run.mjs'
import { fingerprint, reusableRun, validReuse } from './heavy-reuse.mjs'

const MODULE = new URL('./heavy-run.mjs', import.meta.url).href
const REUSE = { maxAgeHours: 12, ignore: ['notes'], files: ['.env'], env: '^PROBE_' }

// A git checkout with its own queue home. The probe suite counts its runs outside the checkout.
function project(t) {
  const base = mkdtempSync(path.join(os.tmpdir(), 'heavy-reuse-')), root = path.join(base, 'repo'), home = path.join(base, 'home')
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  const put = (file, text) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text) }
  const git = (...args) => assert.equal(spawnSync('git', args, { cwd: root, windowsHide: true }).status, 0, args.join(' '))
  put('app.txt', 'one'); put('.gitignore', '.env\n'); put('.env', 'SECRET=1'); put('notes/receipt.txt', 'one')
  git('init', '-q'); git('config', 'user.name', 't'); git('config', 'user.email', 't@localhost'); git('add', '-A'); git('commit', '-qm', 'base')
  const { GITHUB_ACTIONS, NOTEFLOW_HEAVY_TOKEN, NOTEFLOW_HEAVY_EXEC_TIMEOUT_MS, NODE_TEST_CONTEXT, ...rest } = process.env
  const env = { ...rest, NOTEFLOW_HEAVY_HOME: home }, runs = path.join(base, 'runs.txt'), where = locations(env)
  return {
    root, put, git, where,
    runs: () => existsSync(runs) ? readFileSync(runs, 'utf8').length : 0,
    history: () => readFileSync(where.history, 'utf8').trim().split('\n').map(line => JSON.parse(line)),
    run({ exit = 0, edit = null, fresh = false, reuse = REUSE, extraEnv = {}, profile = 'probe' } = {}) {
      const suite = `const fs = require('fs'); fs.appendFileSync(${JSON.stringify(runs)}, 'x'); ${edit ? `fs.writeFileSync(${JSON.stringify(edit)}, 'edited');` : ''} process.exit(${exit})`
      const command = { cwd: '.', argv: ['node', '-e', suite], ...(reuse ? { reuse } : {}) }
      const script = `const m = await import(${JSON.stringify(MODULE)})
process.exit(await m.runQueued({ profile: ${JSON.stringify(profile)}, command: ${JSON.stringify(command)}, root: ${JSON.stringify(root)}, fresh: ${fresh},
  config: { cpuShare: 0.5, queueTimeoutMinutes: 1 }, scan: () => [], docker: ['heavy-run-test-no-docker'] }))`
      return new Promise(resolve => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', script], { env: { ...env, ...extraEnv }, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
        let stderr = ''
        child.stderr.on('data', chunk => { stderr += chunk })
        child.once('close', code => resolve({ code, stderr, reused: /^HEAVY_RUN \{"status":"REUSED"/m.test(stderr) }))
      })
    },
  }
}

test('a green run answers for identical inputs, also after a commit that only adds ignored paths', async t => {
  const p = project(t)
  p.put('app.txt', 'two')
  assert.deepEqual([(await p.run()).reused, p.runs()], [false, 1])
  p.put('notes/receipt.txt', 'two'); p.git('add', '-A'); p.git('commit', '-qm', 'checkpoint')
  const again = await p.run()
  assert.deepEqual([again.code, again.reused, p.runs()], [0, true, 1])
  const [first, second] = p.history()
  assert.match(again.stderr, new RegExp(`report it as reused run ${first.id}`))
  assert.equal(second.reused, first.id)
  assert.equal(second.inputs, undefined, 'a reused answer is no new proof')
  assert.equal((await p.run({ fresh: true })).reused, false)
  assert.equal(p.runs(), 2)
})

test('any changed input runs the suite again', async t => {
  const p = project(t)
  await p.run()
  let expected = 1
  const change = async (label, act, options) => {
    act()
    assert.equal((await p.run(options)).reused, false, label)
    assert.equal(p.runs(), ++expected, label)
  }
  await change('a tracked file', () => p.put('app.txt', 'two'))
  await change('a new file', () => p.put('new.txt', 'new'))
  await change('a deleted file', () => rmSync(path.join(p.root, 'new.txt')), { extraEnv: { PROBE_MODE: 'b' } })
  await change('a listed ignored file', () => p.put('.env', 'SECRET=2'))
  await change('a listed variable', () => {}, { extraEnv: { PROBE_MODE: 'a' } })
  await change('another profile', () => {}, { profile: 'other' })
  await change('a profile without reuse', () => {}, { reuse: null })
})

test('a later red run cancels a green one, and a red run is never reused', async t => {
  const p = project(t)
  await p.run()
  assert.equal((await p.run({ profile: 'focused', reuse: null, exit: 1 })).code, 1)
  const full = await p.run({ exit: 3 })
  assert.deepEqual([full.code, full.reused], [3, false])
  assert.deepEqual([(await p.run()).reused, p.runs()], [false, 4])
  assert.equal((await p.run()).reused, true)
})

test('files edited during a green run leave no reusable record', async t => {
  const p = project(t)
  assert.equal((await p.run({ edit: path.join(p.root, 'app.txt') })).code, 0)
  assert.equal(p.history()[0].inputs, undefined)
  assert.equal((await p.run()).reused, false)
})

test('inputs that cannot be read turn reuse off instead of failing the run', async t => {
  const p = project(t)
  rmSync(path.join(p.root, '.git'), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  const result = await p.run()
  assert.deepEqual([result.code, result.reused, p.runs()], [0, false, 1])
  assert.match(result.stderr, /reuse is off/)
})

test('a record is limited to its checkout and age, and broken lines are skipped', t => {
  const p = project(t), queuedAt = '2026-01-01T00:00:00.000Z', done = Date.parse(queuedAt) + 3000
  const entry = { id: 'run-1', profile: 'full', cwd: '/Work\\Repo', queuedAt, waitedMs: 1000, ranMs: 2000, exitCode: 0, inputs: 'abc' }
  const ask = (lines, extra = {}) => {
    const file = path.join(p.root, 'history.jsonl')
    writeFileSync(file, `${lines.map(line => typeof line === 'string' ? line : JSON.stringify(line)).join('\n')}\n`)
    return reusableRun(file, { profile: 'full', cwd: '/work/repo', inputs: 'abc', maxAgeHours: 12, now: done + 1000, ...extra })
  }
  assert.deepEqual(ask([entry, '{broken']), { id: 'run-1', finishedAt: new Date(done).toISOString() })
  assert.equal(ask([entry], { cwd: '/work/other' }), null)
  assert.equal(ask([entry], { now: done + 12 * 3_600_000 + 1 }), null)
  assert.equal(ask([entry], { now: done - 1 }), null)
  assert.equal(ask([entry, { ...entry, id: 'x', error: 'crash', exitCode: undefined }]), null)
  assert.equal(ask([entry, { ...entry, id: 'x', cwd: '/Work\\Other', exitCode: 1 }])?.id, 'run-1')
  assert.equal(reusableRun(path.join(p.root, 'none.jsonl'), { profile: 'full', cwd: '.', inputs: 'abc', maxAgeHours: 1 }), null)
})

test('a reuse setting is checked, and a digest never shows the values it covers', t => {
  assert.equal(validReuse(REUSE), true)
  assert.equal(validReuse({ maxAgeHours: 1 }), true)
  for (const bad of [null, {}, { maxAgeHours: 0 }, { ...REUSE, ignore: 'notes' }, { ...REUSE, files: ['../.env'] }, { ...REUSE, files: [''] }, { ...REUSE, env: '(' }, { ...REUSE, env: '' }]) {
    assert.equal(validReuse(bad), false, JSON.stringify(bad))
  }
  assert.match(fingerprint(project(t).root, REUSE, { PROBE_KEY: 'value' }), /^[0-9a-f]{64}$/)
  const config = loadConfig()
  for (const name of Object.keys(config.profiles)) assert.deepEqual(profileCommand(config, name).reuse, config.profiles[name].reuse)
})

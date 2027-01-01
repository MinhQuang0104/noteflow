import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { acquire, affinityMask, bypassed, cancel, entersQueue, EXIT, holdsLock, loadConfig, locations, profileCommand,
  queuedSpawnOptions, queueStop, status, unmanagedSuites } from './heavy-run.mjs'

// Every test uses its own queue home, so it never touches or waits for the machine's real queue.
const MODULE = new URL('./heavy-run.mjs', import.meta.url).href
const read = relative => readFileSync(fileURLToPath(new URL(`../../${relative}`, import.meta.url)), 'utf8')
const none = () => []

function queue(t) {
  const home = mkdtempSync(path.join(os.tmpdir(), 'heavy-run-'))
  const { GITHUB_ACTIONS, NOTEFLOW_HEAVY_TOKEN, NOTEFLOW_HEAVY_EXEC_TIMEOUT_MS, NODE_TEST_CONTEXT, ...rest } = process.env
  const env = { ...rest, NOTEFLOW_HEAVY_HOME: home }, children = [], locks = []
  t.after(async () => {
    for (const lock of locks) lock.release()
    for (const child of children) if (child.exitCode === null && child.signalCode === null) {
      const gone = new Promise(resolve => child.once('exit', resolve))
      child.kill('SIGKILL'); await gone
    }
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  return {
    home, env, where: locations(env),
    async hold(options = {}) {
      const lock = await acquire({ profile: 'holder', timeoutMs: 20_000, where: locations(env), scan: none, ...options })
      assert.equal(lock.status, 'ACQUIRED')
      locks.push(lock)
      return lock
    },
    // A separate process that runs `argv` through the queue, with no real process scan.
    start(argv, { minutes = 1, extraEnv = {} } = {}) {
      const script = `const m = await import(${JSON.stringify(MODULE)})
const config = { ...m.loadConfig(), queueTimeoutMinutes: ${minutes}, cpuShare: 0.5 }
process.exit(await m.runQueued({ profile: 'probe', command: { cwd: '.', argv: ${JSON.stringify(argv)} }, config, scan: () => [], docker: ['heavy-run-test-no-docker'] }))`
      const child = spawn(process.execPath, ['--input-type=module', '-e', script], { env: { ...env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
      children.push(child)
      let stdout = '', stderr = ''
      child.stdout.on('data', chunk => { stdout += chunk })
      child.stderr.on('data', chunk => { stderr += chunk })
      const done = new Promise(resolve => child.once('close', code => resolve({ code, stdout, stderr })))
      return { child, done, stderr: () => stderr }
    },
  }
}

async function until(check, label, timeoutMs = 30_000) {
  for (const end = Date.now() + timeoutMs; Date.now() < end;) {
    const value = await check()
    if (value) return value
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  assert.fail(`timed out waiting for ${label}`)
}

const probe = (file, ms) => ['node', '-e', `const fs = require('fs'); const log = kind => fs.appendFileSync(${JSON.stringify(file)}, kind + '\\n')
log('start'); setTimeout(() => log('end'), ${ms})`]
const running = q => until(() => existsSync(q.where.current), 'a running suite')
const queued = (q, count) => until(() => existsSync(q.where.tickets) && readdirSync(q.where.tickets).length === count, `${count} queued`)

test('heavy suites from three processes never overlap and run in arrival order', async t => {
  const q = queue(t), log = path.join(q.home, 'log.txt'), runs = []
  for (let i = 0; i < 3; i++) {
    runs.push(q.start(probe(log, 400)))
    if (i === 0) await running(q); else await queued(q, i)
  }
  const pids = runs.map(run => run.child.pid)
  for (const run of runs) assert.equal((await run.done).code, 0)
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), ['start', 'end', 'start', 'end', 'start', 'end'])
  const history = readFileSync(q.where.history, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(history.map(item => item.pid), pids)
  assert.ok(history.every(item => item.exitCode === 0))
  assert.equal(existsSync(q.where.current), false)
})

test('killing the running wrapper frees the lock for the next waiter without cleanup', async t => {
  const q = queue(t), log = path.join(q.home, 'log.txt')
  const first = q.start(probe(log, 60_000))
  await running(q)
  const second = q.start(probe(path.join(q.home, 'second.txt'), 10))
  await queued(q, 1)
  first.child.kill('SIGKILL')
  await first.done
  assert.equal((await second.done).code, 0)
  assert.match(readFileSync(path.join(q.home, 'second.txt'), 'utf8'), /end/)
})

test('a dead waiter is removed from the queue and does not block later waiters', async t => {
  const q = queue(t)
  const first = q.start(['node', '-e', 'setTimeout(() => {}, 4000)'])
  await running(q)
  const dead = q.start(['node', '-e', ''])
  await queued(q, 1)
  const third = q.start(['node', '-e', ''])
  await queued(q, 2)
  dead.child.kill('SIGKILL')
  await dead.done
  assert.equal((await first.done).code, 0)
  assert.equal((await third.done).code, 0)
  assert.deepEqual(readdirSync(q.where.tickets), [])
})

test('a queue timeout and a cancel stop the waiter with their own exit code and never run the suite', async t => {
  const q = queue(t), ran = path.join(q.home, 'ran.txt')
  await q.hold()
  const late = await q.start(probe(ran, 1), { minutes: 0.02 }).done
  assert.equal(late.code, EXIT.QUEUE_TIMEOUT)
  assert.equal(queueStop(late.code, late.stderr), 'QUEUE_TIMEOUT')
  const waiting = q.start(probe(ran, 1))
  await queued(q, 1)
  const [ticket] = (await status(q.where, none)).queue
  assert.equal(ticket.pid, waiting.child.pid)
  assert.deepEqual(cancel('../../outside', q.where), { status: 'NOT_QUEUED', id: '../../outside' })
  assert.equal(cancel(ticket.id, q.where).status, 'CANCELLED')
  const cancelled = await waiting.done
  assert.equal(cancelled.code, EXIT.CANCELLED)
  assert.equal(queueStop(cancelled.code, cancelled.stderr), 'CANCELLED')
  assert.equal(existsSync(ran), false)
})

test('a waiter whose parent process is gone leaves the queue instead of running for nobody', async t => {
  const q = queue(t), gone = spawn(process.execPath, ['-e', ''], { windowsHide: true })
  await new Promise(resolve => gone.once('exit', resolve))
  const result = await acquire({ profile: 'orphan', timeoutMs: 5000, where: q.where, scan: none, parent: gone.pid })
  assert.equal(result.status, 'CANCELLED')
  assert.deepEqual(readdirSync(q.where.tickets), [])
})

test('release frees the lock even when its record cannot be written', async t => {
  const q = queue(t), logs = []
  const lock = await acquire({ profile: 'holder', timeoutMs: 1000, where: q.where, scan: none, log: text => logs.push(text) })
  rmSync(q.home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  lock.release()
  assert.match(logs.join('\n'), /queue record not written/)
  await until(async () => await holdsLock(lock.id, q.where) === false, 'a released lock')
})

test('the run limit starts with the suite, stops it and reports EXEC_TIMEOUT', async t => {
  const q = queue(t)
  const result = await q.start(['node', '-e', 'setTimeout(() => {}, 60000)'], { extraEnv: { NOTEFLOW_HEAVY_EXEC_TIMEOUT_MS: '500' } }).done
  assert.equal(result.code, EXIT.EXEC_TIMEOUT)
  assert.equal(queueStop(result.code, result.stderr), 'EXEC_TIMEOUT')
})

test('a suite exit code passes through and is never read as a queue stop', async t => {
  const q = queue(t)
  const result = await q.start(['node', '-e', `process.exit(${EXIT.QUEUE_TIMEOUT})`]).done
  assert.equal(result.code, EXIT.QUEUE_TIMEOUT)
  assert.equal(queueStop(result.code, result.stderr), null)
})

test('a nested heavy command reuses the held lock, and a wrong token does not', async t => {
  const q = queue(t)
  const nested = `import(${JSON.stringify(MODULE)}).then(async m => process.exit(await m.runQueued({ profile: 'inner',
    command: { cwd: '.', argv: ['node', '-e', 'console.log("inner ran")'] }, config: { ...m.loadConfig(), queueTimeoutMinutes: 0.02 }, scan: () => [] })))`
  const result = await q.start(['node', '-e', nested]).done
  assert.equal(result.code, 0, result.stderr)
  assert.match(result.stdout, /inner ran/)
  const holder = await q.hold()
  assert.equal(await holdsLock(holder.id, q.where), true)
  assert.equal(await holdsLock('000000000000000-1-00000000', q.where), false)
  assert.equal(await holdsLock(undefined, q.where), false)
  const forged = await q.start(['node', '-e', ''], { minutes: 0.02, extraEnv: { NOTEFLOW_HEAVY_TOKEN: 'forged' } }).done
  assert.equal(forged.code, EXIT.QUEUE_TIMEOUT)
})

test('the lock holder waits for a suite that runs outside the queue', async t => {
  const q = queue(t), logs = []
  let scans = 0
  await q.hold({ log: text => logs.push(text), scan: () => scans++ === 0 ? [{ pid: 42, command: 'node --test' }] : [] })
  assert.equal(scans, 2)
  assert.match(logs.join('\n'), /waiting for a suite outside the queue: pid 42/)
})

test('an unavailable process scan is reported but does not block the queue', async t => {
  const q = queue(t), logs = []
  await q.hold({ log: text => logs.push(text), scan: () => null })
  assert.match(logs.join('\n'), /process scan unavailable/)
})

test('the process scan finds full suites only and ignores the queue, npm and focused runs', () => {
  const found = unmanagedSuites([
    { ProcessId: 1, Name: 'node.exe', CommandLine: 'node  --test --test-concurrency=8 .agents/scripts/*.test.mjs' },
    { ProcessId: 2, Name: 'node.exe', CommandLine: '"C:\\node.exe" "C:\\wt\\tests\\e2e\\node_modules\\@playwright\\test\\cli.js" test --grep x' },
    { ProcessId: 3, Name: 'docker.exe', CommandLine: 'docker compose exec -T backend-test php artisan test' },
    { ProcessId: 4, Name: 'node.exe', CommandLine: 'node .agents/scripts/heavy-run.mjs run v4 --' },
    { ProcessId: 5, Name: 'node.exe', CommandLine: 'node npm-cli.js run test:v4 -- --test .agents/scripts/*.test.mjs' },
    { ProcessId: 6, Name: 'node.exe', CommandLine: 'node --test .agents/scripts/heavy-run.test.mjs' },
    { ProcessId: 7, Name: 'bash.exe', CommandLine: 'bash -c "node --test .agents/scripts/*.test.mjs"' },
    { ProcessId: 8, Name: 'node.exe', CommandLine: null }, null,
    { ProcessId: 9, Name: 'docker.exe', CommandLine: 'docker exec -w /workspace/backend c php artisan test --filter=Notes' },
  ])
  assert.deepEqual(found.map(item => item.pid), [1, 2, 3])
})

test('the CPU cap keeps half of the threads and reaches every process of the suite', async t => {
  assert.equal(affinityMask(12, 0.5), 0xFC0n)
  assert.equal(affinityMask(4, 0.5), 0xCn)
  assert.equal(affinityMask(1, 0.5), 1n)
  const q = queue(t)
  const leaf = 'console.log(JSON.stringify({ threads: os.availableParallelism(), priority: os.getPriority() }))'
  const file = path.join(q.home, 'leaf.cjs')
  writeFileSync(file, `const os = require('os'); ${leaf}`)
  const argv = process.platform === 'win32' ? ['cmd.exe', '/d', '/c', 'node', file] : ['node', file]
  const result = await q.start(argv).done
  assert.equal(result.code, 0, result.stderr)
  const seen = JSON.parse(result.stdout.trim())
  assert.equal(seen.priority, os.constants.priority.PRIORITY_BELOW_NORMAL)
  if (process.platform === 'win32') assert.equal(seen.threads, Math.max(1, Math.floor(os.cpus().length / 2)))
})

test('callers do not count waiting as run time, and hosted CI bypasses the queue', () => {
  const env = { PATH: 'x' }, options = { timeout: 120_000, cwd: 'c' }
  for (const argv of [['npm', 'run', 'test:v4'], ['powershell.exe', '-File', 'scripts\\local.ps1', 'test'], ['pwsh', '-File', 'scripts/local.ps1', 'e2e'],
    ['npm', '--prefix', 'tests/e2e', 'run', 'test']]) {
    assert.equal(entersQueue(argv, env), true, argv.join(' '))
    const widened = queuedSpawnOptions(argv, options, env)
    assert.equal(widened.timeout, 120_000 + loadConfig().queueTimeoutMinutes * 60_000 + 120_000)
    assert.equal(widened.env.NOTEFLOW_HEAVY_EXEC_TIMEOUT_MS, '120000')
    assert.equal(widened.env.PATH, 'x')
    assert.equal(entersQueue(argv, { GITHUB_ACTIONS: 'true' }), false)
  }
  for (const argv of [['npm', 'run', 'type-check'], ['node', '--test', 'x.test.mjs'], ['powershell.exe', '-File', 'scripts/local.ps1', 'test-stop'], null]) {
    assert.equal(entersQueue(argv, env), false)
    assert.equal(queuedSpawnOptions(argv, options, env), options)
  }
  assert.equal(bypassed({ GITHUB_ACTIONS: 'true' }), true)
  assert.equal(bypassed({ CI: 'true' }), false)
})

test('profiles reject unknown names and arguments they cannot take', () => {
  const config = loadConfig()
  assert.deepEqual(profileCommand(config, 'v4', ['--test-reporter=tap']).argv,
    ['node', '--test', '--test-concurrency=6', '--test-reporter=tap', '.agents/scripts/*.test.mjs'])
  assert.ok(profileCommand(config, 'v4').container)
  assert.equal(profileCommand(config, 'e2e').container, undefined)
  assert.throws(() => profileCommand(config, 'e2e', ['--grep', 'x']), /HEAVY_PROFILE_TAKES_NO_ARGUMENTS/)
  for (const name of ['missing', 'toString']) assert.throws(() => profileCommand(config, name), /HEAVY_PROFILE_UNKNOWN/)
})

test('every local entry point of a heavy suite goes through the queue', () => {
  assert.equal(JSON.parse(read('package.json')).scripts['test:v4'], 'node .agents/scripts/heavy-run.mjs run v4 --')
  assert.equal(JSON.parse(read('tests/e2e/package.json')).scripts.test, 'node ../../.agents/scripts/heavy-run.mjs run playwright --')
  const local = read('scripts/local.ps1')
  assert.ok(local.indexOf('        Enter-HeavyTestQueue') > 0)
  assert.ok(local.indexOf('        Enter-HeavyTestQueue') < local.indexOf('        Enter-RuntimeLock'), 'waiting must not hold the checkout runtime lock')
  assert.match(read('tests/e2e/playwright.config.ts'), /heavyRun, 'inside'/)
  assert.match(read('frontend/vitest.config.ts'), /maxWorkers: .*: 3,/)
})

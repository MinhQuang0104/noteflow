import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { containerArgv, snapshotTree, validContainer } from './heavy-container.mjs'
import { EXIT, loadConfig, queueStop } from './heavy-run.mjs'
import { git, write } from './v4-test-helpers.mjs'

const MODULE = new URL('./heavy-run.mjs', import.meta.url).href
const IMAGE = `node:x@sha256:${'a'.repeat(64)}`

function fixture(t) {
  const base = mkdtempSync(path.join(os.tmpdir(), 'heavy-container-')), root = path.join(base, 'repo')
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  write(root, '.gitignore', 'ignored.txt\n')
  write(root, 'tracked.txt', 'one\n')
  git(root, 'init', '-q'); git(root, 'config', 'user.name', 't'); git(root, 'config', 'user.email', 't@t'); git(root, 'config', 'core.autocrlf', 'false')
  git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base')
  // Stands in for Docker: records its calls and the snapshot it receives, then ends as told.
  const calls = path.join(base, 'calls.jsonl'), received = path.join(base, 'received.tar')
  const fake = path.join(base, 'docker.mjs')
  writeFileSync(fake, `import fs from 'node:fs'
const [exit, hang, ...args] = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + '\\n')
if (args[0] !== 'run') process.exit(1)
const chunks = []
process.stdin.on('data', chunk => chunks.push(chunk)).on('end', () => {
  fs.writeFileSync(${JSON.stringify(received)}, Buffer.concat(chunks))
  if (hang === 'hang') setInterval(() => {}, 1000)
  else process.exit(Number(exit))
})
`)
  const { GITHUB_ACTIONS, NOTEFLOW_HEAVY_TOKEN, NOTEFLOW_HEAVY_EXEC_TIMEOUT_MS, NODE_TEST_CONTEXT, ...rest } = process.env
  const env = { ...rest, NOTEFLOW_HEAVY_HOME: path.join(base, 'queue') }
  return {
    root, received, fake,
    calls: () => existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [],
    history: () => readFileSync(path.join(base, 'queue/history.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line)),
    run({ exit = 0, hang = 'no', docker = [process.execPath, fake, String(exit), hang], extraEnv = {} } = {}) {
      const script = `const m = await import(${JSON.stringify(MODULE)})
process.exit(await m.runQueued({ profile: 'v4', root: ${JSON.stringify(root)}, scan: () => [], docker: ${JSON.stringify(docker)},
  command: { cwd: '.', argv: ['node', '--test'], container: { image: ${JSON.stringify(IMAGE)}, cpus: 4, memory: '4g' } } }))`
      return new Promise(resolve => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', script], { env: { ...env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
        let stdout = '', stderr = ''
        child.stdout.on('data', chunk => { stdout += chunk }); child.stderr.on('data', chunk => { stderr += chunk })
        child.once('close', code => resolve({ code, stdout, stderr }))
      })
    },
  }
}

const files = (root, tree) => git(root, 'ls-tree', '-r', '--name-only', tree).split('\n')

test('a snapshot holds changed and new files but not ignored ones, and leaves the checkout untouched', t => {
  const f = fixture(t)
  assert.equal(snapshotTree(f.root), git(f.root, 'rev-parse', 'HEAD^{tree}'), 'a clean checkout snapshots its own commit tree')
  write(f.root, 'tracked.txt', 'two\n'); write(f.root, 'new.txt', 'new\n'); write(f.root, 'ignored.txt', 'secret\n')
  const before = git(f.root, 'status', '--porcelain'), tree = snapshotTree(f.root)
  assert.deepEqual(files(f.root, tree), ['.gitignore', 'new.txt', 'tracked.txt'])
  assert.equal(git(f.root, 'show', `${tree}:tracked.txt`), 'two')
  assert.equal(git(f.root, 'status', '--porcelain'), before)
  assert.equal(git(f.root, 'diff', '--cached', '--name-only'), '')
})

test('a snapshot of a linked worktree uses that worktree and not the main checkout', t => {
  const f = fixture(t), linked = path.join(path.dirname(f.root), 'linked')
  git(f.root, 'worktree', 'add', '-q', '-b', 'side', linked)
  write(linked, 'side.txt', 'side\n')
  assert.ok(files(linked, snapshotTree(linked)).includes('side.txt'))
  assert.ok(!files(f.root, snapshotTree(f.root)).includes('side.txt'))
})

test('a snapshot sees an edit of the same size made in the same second as the index', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'heavy-racy-')), file = path.join(root, 'a.txt'), second = 1_700_000_000
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  const run = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  run('init', '-q'); run('config', 'core.trustctime', 'false')
  writeFileSync(file, 'one'); utimesSync(file, second, second)
  run('add', '-A')
  utimesSync(path.join(root, '.git/index'), second, second)
  writeFileSync(file, 'two'); utimesSync(file, second, second)
  assert.equal(run('show', `${snapshotTree(root)}:a.txt`), 'two')
})

test('the container is capped, isolated and runs the suite command unchanged', () => {
  const argv = containerArgv({ image: IMAGE, cpus: 4, memory: '4g' }, 'name', ['node', '--test', 'a b', '$HOME;x'])
  const flag = name => argv[argv.indexOf(name) + 1]
  assert.deepEqual([flag('--cpus'), flag('--memory'), flag('--network'), flag('--name')], ['4', '4g', 'none', 'name'])
  for (const option of ['-v', '--volume', '--mount', '--privileged', '-e', '--env']) assert.ok(!argv.includes(option), option)
  assert.deepEqual(argv.slice(-4), ['node', '--test', 'a b', '$HOME;x'])
  assert.match(argv[argv.indexOf('-c') + 1], /exec "\$@"$/)
})

test('a green container run passes and receives the snapshot taken before queueing', async t => {
  const f = fixture(t)
  write(f.root, 'new.txt', 'snapshot me\n')
  const tree = snapshotTree(f.root), result = await f.run()
  assert.equal(result.code, 0, result.stderr)
  assert.match(result.stderr, new RegExp(`running v4 on tree ${tree} in a 4-CPU Linux container`))
  assert.ok(readFileSync(f.received).includes('snapshot me'))
  assert.equal(f.history()[0].tree, tree)
  const [leftover, run] = f.calls()
  assert.deepEqual(leftover.slice(0, 2), ['rm', '-f'])
  assert.equal(run[run.indexOf('--name') + 1], leftover[2], 'a leftover container of a killed run is removed by the same name')
})

test('a failing suite keeps its own exit code and is not a queue stop', async t => {
  const f = fixture(t), result = await f.run({ exit: 1 })
  assert.equal(result.code, 1)
  assert.equal(queueStop(result.code, result.stderr), null)
})

test('a container that cannot start or be prepared is CONTAINER_UNAVAILABLE, never a test result and never a Windows run', async t => {
  const f = fixture(t)
  for (const exit of [97, 125, 126, 127]) {
    const result = await f.run({ exit })
    assert.equal(result.code, EXIT.CONTAINER_UNAVAILABLE, `docker exit ${exit}`)
    assert.equal(queueStop(result.code, result.stderr), 'CONTAINER_UNAVAILABLE')
  }
  const missing = await f.run({ docker: ['heavy-container-test-no-docker'] })
  assert.equal(queueStop(missing.code, missing.stderr), 'CONTAINER_UNAVAILABLE')
  const before = f.calls().length
  rmSync(path.join(f.root, '.git'), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  const unreadable = await f.run()
  assert.equal(queueStop(unreadable.code, unreadable.stderr), 'CONTAINER_UNAVAILABLE')
  assert.equal(f.calls().length, before, 'no snapshot, no container')
})

test('the run limit removes the container, because ending the client does not', async t => {
  const f = fixture(t), result = await f.run({ hang: 'hang', extraEnv: { NOTEFLOW_HEAVY_EXEC_TIMEOUT_MS: '1500' } })
  assert.equal(result.code, EXIT.EXEC_TIMEOUT)
  assert.equal(queueStop(result.code, result.stderr), 'EXEC_TIMEOUT')
  const calls = f.calls(), run = calls.findIndex(call => call[0] === 'run')
  assert.deepEqual(calls.slice(run + 1).map(call => call.slice(0, 2)), [['rm', '-f']])
})

test('the V4 suite container is digest-pinned and uses the Node version of CI', () => {
  const { container } = loadConfig().profiles.v4
  const ci = readFileSync(fileURLToPath(new URL('../../.github/workflows/ci.yml', import.meta.url)), 'utf8')
  const versions = new Set([...ci.matchAll(/node-version:\s*(\S+)/g)].map(match => match[1]))
  assert.deepEqual([...versions], [/^node:([\d.]+)-/.exec(container.image)?.[1]])
  assert.ok(container.cpus <= 6, 'owner ceiling: 6 of 12 threads')
  assert.ok(validContainer(container))
  for (const bad of [null, {}, { ...container, image: 'node:24' }, { ...container, cpus: 0 }, { ...container, memory: 'lots' }]) assert.ok(!validContainer(bad))
})

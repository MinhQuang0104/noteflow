import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { commitExact, readLifecycle, stableDigest } from './story-git.mjs'

function run(root, ...args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim()
}

function repository() {
  const root = mkdtempSync(path.join(tmpdir(), 'story-git-'))
  run(root, 'init', '-q')
  run(root, 'config', 'user.email', 'test@example.invalid')
  run(root, 'config', 'user.name', 'Test')
  run(root, 'config', 'commit.gpgsign', 'false')
  writeFileSync(path.join(root, 'base.txt'), 'base\n')
  run(root, 'add', '--', 'base.txt')
  run(root, 'commit', '-q', '-m', 'base')
  return root
}

test('stableDigest keeps the bytes already persisted in committed receipts', () => {
  // Pinned with the pre-refactor copy in check-story-finalization.mjs.
  const pins = [
    [{ b: 1, a: 2 }, 'sha256:d3626ac30a87e6f7a6428233b3c68299976865fa5508e4267c5415c76af7a772'],
    [{ z: [3, { y: 1, x: [] }], a: null }, 'sha256:247314e5452ecb430c175a1b33fbe7e8bd69fca1f9f8ca5bbd79a53e46ccc193'],
    [[3, 1, { k: 'v' }], 'sha256:921d53902d83ea3c973421f29f5fe14d5de0fcdd55d5570fb96ec52c14452cb0'],
    [{ 'ünï': '日本語 🚀', a: 'é' }, 'sha256:b16c505e8a484381cb3d462ec6b045b10509ee0fe290faedd0292de22a96ea31'],
    ['plain', 'sha256:945603a8f587786b463c3f94fce115c0fae88fac2728cc96ddf5981cf7f61741'],
    [{}, 'sha256:44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a'],
    [[], 'sha256:4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945'],
    [{ n: { m: { l: { k: 1 } } }, a: [{ d: 1, c: 2 }] }, 'sha256:5ef22559cab9563a8d3964f283c759f953f75c2e7c9c474c1eeab3cbd9cfd7ec']
  ]
  for (const [value, expected] of pins) assert.equal(stableDigest(value), expected)
  assert.equal(stableDigest({ a: 1, b: 2 }), stableDigest({ b: 2, a: 1 }))
})

test('commitExact commits exactly the given paths', () => {
  const root = repository()
  try {
    writeFileSync(path.join(root, 'a.txt'), 'a\n')
    writeFileSync(path.join(root, 'b.txt'), 'b\n')
    writeFileSync(path.join(root, 'untouched.txt'), 'u\n')
    commitExact(root, ['a.txt', 'b.txt'], 'add a and b')
    assert.equal(run(root, 'log', '-1', '--format=%s'), 'add a and b')
    assert.deepEqual(run(root, 'show', '--name-only', '--format=', 'HEAD').split(/\r?\n/).sort(), ['a.txt', 'b.txt'])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('commitExact refuses when the staged set differs from paths and commits nothing', () => {
  const root = repository()
  try {
    writeFileSync(path.join(root, 'a.txt'), 'a\n')
    writeFileSync(path.join(root, 'extra.txt'), 'extra\n')
    run(root, 'add', '--', 'extra.txt')
    const head = run(root, 'rev-parse', 'HEAD')
    assert.throws(() => commitExact(root, ['a.txt'], 'should not happen'), { message: 'STAGED_SCOPE_MISMATCH' })
    assert.equal(run(root, 'rev-parse', 'HEAD'), head)
    assert.deepEqual(run(root, 'diff', '--cached', '--name-only').split(/\r?\n/).sort(), ['a.txt', 'extra.txt'])
    assert.throws(() => commitExact(root, ['a.txt'], 'x', { scopeMismatch: 'CALLER_CODE' }), { message: 'CALLER_CODE' })
    assert.equal(run(root, 'rev-parse', 'HEAD'), head)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('commitExact maps a git that cannot be spawned only when spawnFailed is set', () => {
  const root = repository()
  try {
    const head = run(root, 'rev-parse', 'HEAD')
    const commands = []
    const stub = (cwd, args) => { commands.push(args[0]); return { error: new Error('spawn'), status: null, command: ['git', ...args] } }
    assert.throws(() => commitExact(root, ['a.txt'], 'x', { run: stub, spawnFailed: 'GIT_UNAVAILABLE', scopeMismatch: 'MISMATCH' }), { message: 'GIT_UNAVAILABLE' })
    assert.throws(() => commitExact(root, ['a.txt'], 'x', { run: stub, scopeMismatch: 'MISMATCH', addFailed: 'GIT_ADD_FAILED' }), { message: 'GIT_ADD_FAILED' })
    assert.throws(() => commitExact(root, ['a.txt'], 'x', { run: stub, scopeMismatch: 'MISMATCH' }), { message: 'MISMATCH' })
    assert.deepEqual(commands, ['add', 'add', 'add'])
    assert.equal(run(root, 'rev-parse', 'HEAD'), head)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('readLifecycle reports the caller-chosen reason when development_status is missing', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'story-git-sprint-'))
  try {
    const directory = path.join(root, '_bmad-output/implementation-artifacts')
    mkdirSync(directory, { recursive: true })
    const file = path.join(directory, 'sprint-status.yaml')
    writeFileSync(file, 'other: 1\n')
    assert.throws(() => readLifecycle(root, '9-1-x'), { message: 'SPRINT_STATUS_INVALID' })
    assert.throws(() => readLifecycle(root, '9-1-x', { sectionMissing: 'SPRINT_KEY_MISSING' }), { message: 'SPRINT_KEY_MISSING' })
    writeFileSync(file, 'development_status:\r\n  9-1-x: review\r\n')
    assert.equal(readLifecycle(root, '9-1-x'), 'review')
    assert.equal(readFileSync(file, 'utf8').includes('review'), true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

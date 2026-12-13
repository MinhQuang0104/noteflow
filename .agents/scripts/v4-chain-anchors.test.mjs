import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { refreshAnchors, refreshChainAnchors } from './v4-chain-anchors.mjs'

// Night chain C4b: the anchor refresh commit on the chain.
const CHECK = fileURLToPath(new URL('./check-feature-map.mjs', import.meta.url))
const MAP = '.agents/features/demo.json'

function repo(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'chain-anchors-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const sh = (...args) => { const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }); assert.equal(result.status, 0, result.stderr); return result.stdout.trim() }
  const write = (relative, text) => { mkdirSync(path.dirname(path.join(root, relative)), { recursive: true }); writeFileSync(path.join(root, relative), text) }
  sh('init', '-q', '-b', 'chain')
  for (const [key, value] of [['user.name', 'T'], ['user.email', 't@example.invalid'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) sh('config', key, value)
  write('src/a.txt', 'a1\n'); write('src/b.txt', 'b1\n'); write('src/c.txt', 'c1\n')
  const blob = file => sh('hash-object', '--', file)
  const map = () => JSON.parse(readFileSync(path.join(root, MAP), 'utf8'))
  write(MAP, `${JSON.stringify({ schema_version: 2, id: 'demo', covered_paths: ['src/a.txt', 'src/b.txt', 'src/c.txt'],
    anchor_blobs: { 'src/a.txt': blob('src/a.txt'), 'src/b.txt': blob('src/b.txt'), 'src/c.txt': blob('src/c.txt') } }, null, 2)}\n`)
  sh('add', '-A'); sh('commit', '-qm', 'base')
  const check = () => spawnSync(process.execPath, [CHECK, 'check', MAP], { cwd: root, encoding: 'utf8' })
  return { root, sh, write, blob, map, check }
}

test('anchors of changed files are refreshed in one commit that passes check-feature-map', t => {
  const r = repo(t)
  assert.equal(r.check().status, 0)
  r.write('src/a.txt', 'a2\n'); r.write('src/c.txt', 'c2\n')
  r.sh('add', '-A'); r.sh('commit', '-qm', 'story work')
  assert.equal(r.check().status, 1)
  const before = r.sh('rev-list', '--count', 'HEAD')
  const result = refreshChainAnchors(r.root, '4.3')
  assert.equal(result.status, 'COMMITTED', JSON.stringify(result))
  assert.deepEqual(result.changed, [`${MAP}:src/a.txt`, `${MAP}:src/c.txt`])
  assert.equal(r.sh('log', '-1', '--format=%s'), 'chore(chain): refresh anchors after 4.3')
  assert.equal(r.sh('rev-list', '--count', 'HEAD'), String(Number(before) + 1))
  assert.equal(r.sh('show', '--name-only', '--format=', 'HEAD'), MAP)
  assert.equal(r.map().anchor_blobs['src/a.txt'], r.blob('src/a.txt'))
  assert.equal(r.map().anchor_blobs['src/b.txt'], r.blob('src/b.txt'))
  assert.equal(r.check().stdout.trim(), 'VALID')
  assert.equal(r.sh('status', '--porcelain'), '')
  // The map keeps its layout: only the two hash values differ.
  assert.equal(r.sh('diff', '--numstat', 'HEAD~1', 'HEAD'), `2\t2\t${MAP}`)
})

test('nothing changed means no commit, and a dirty worktree is refused', t => {
  const r = repo(t)
  const head = r.sh('rev-parse', 'HEAD')
  assert.deepEqual(refreshChainAnchors(r.root, '4.3'), { status: 'NONE', reasons: [], changed: [], staleAfter: [], skipped: [] })
  assert.equal(r.sh('rev-parse', 'HEAD'), head)
  r.write('src/a.txt', 'dirty\n')
  assert.deepEqual([refreshChainAnchors(r.root, '4.3').status, refreshChainAnchors(r.root, '4.3').reasons], ['BLOCKED', ['CHAIN_WORKTREE_DIRTY']])
  assert.equal(r.sh('rev-parse', 'HEAD'), head)
})

test('a missing anchor file stays stale and is reported, an empty-blob placeholder is filled once the file exists', t => {
  const r = repo(t)
  const empty = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391'
  const map = r.map()
  map.anchor_blobs['src/new.txt'] = empty
  map.anchor_blobs['src/gone.txt'] = 'f'.repeat(40)
  r.write(MAP, `${JSON.stringify(map, null, 2)}\n`)
  r.write('src/new.txt', 'created later\n'); r.write('src/b.txt', 'b2\n')
  r.sh('add', '-A'); r.sh('commit', '-qm', 'work')
  const result = refreshChainAnchors(r.root, '9.9')
  assert.equal(result.status, 'COMMITTED')
  assert.deepEqual(result.changed.sort(), [`${MAP}:src/b.txt`, `${MAP}:src/new.txt`])
  assert.deepEqual(result.staleAfter, [`${MAP}:src/gone.txt`])
  assert.equal(r.map().anchor_blobs['src/new.txt'], r.blob('src/new.txt'))
  assert.equal(r.map().anchor_blobs['src/gone.txt'], 'f'.repeat(40))
  assert.equal(r.check().stdout.trim(), 'STALE\nMISSING src/gone.txt')
})

test('unreadable maps and unsafe anchors are skipped, never rewritten', t => {
  const r = repo(t)
  r.write('.agents/features/broken.json', '{ not json')
  r.write('.agents/features/odd.json', JSON.stringify({ id: 'odd', anchor_blobs: { '../escape.txt': 'a'.repeat(40) } }))
  r.sh('add', '-A'); r.sh('commit', '-qm', 'odd maps')
  const result = refreshAnchors(r.root)
  assert.deepEqual(result.changed, [])
  assert.deepEqual(result.skipped.sort(), ['.agents/features/broken.json', '.agents/features/odd.json:../escape.txt'])
})

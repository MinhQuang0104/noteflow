import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CHAIN_AUTHORIZATION_PATH, chainCoverage, normalizeChainBudgets, loadChainAuthorization, loadChainCoverage, storyChainCoverage, storyChainStart, validateChainAuthorization } from './v4-chain-authorization.mjs'

const DIGEST = `sha256:${'a'.repeat(64)}`
const auth = (extra = {}) => ({ schema_version: 1, chain_id: 'night-1', approver_type: 'human', approved_at: '2026-12-12T20:00:00Z',
  expires_at: '2026-12-13T08:00:00Z', forbidden_review_flags: [],
  stories: [{ id: '4.3', sprint_key: '4-3-x', plan_normative_digest: DIGEST, budgets: { max_slices: 3 } }], ...extra })
const now = new Date('2026-12-13T01:00:00Z')

test('chain authorization: a complete v1 file is VALID and forbidden_review_flags defaults to empty', () => {
  assert.deepEqual(validateChainAuthorization(auth()), { status: 'VALID', reasons: [] })
  const { forbidden_review_flags, ...without } = auth()
  assert.equal(validateChainAuthorization(without).status, 'VALID')
  assert.deepEqual(chainCoverage(without, { storyId: '4.3', planNormativeDigest: DIGEST, now }).forbiddenFlags, [])
})

for (const [name, change, reason] of [
  ['not an object', null, 'CHAIN_AUTH_NOT_OBJECT'],
  ['unknown top-level field', { ...auth(), owner: 'x' }, 'CHAIN_AUTH_UNKNOWN_FIELD'],
  ['wrong schema version', auth({ schema_version: 2 }), 'CHAIN_AUTH_SCHEMA_UNSUPPORTED'],
  ['missing chain id', auth({ chain_id: '' }), 'CHAIN_AUTH_CHAIN_ID_INVALID'],
  ['non-human approver', auth({ approver_type: 'lead' }), 'CHAIN_AUTH_APPROVER_NOT_HUMAN'],
  ['bad approval time', auth({ approved_at: 'yesterday' }), 'CHAIN_AUTH_APPROVED_AT_INVALID'],
  ['missing expiry', auth({ expires_at: undefined }), 'CHAIN_AUTH_EXPIRES_AT_INVALID'],
  ['expiry before approval', auth({ expires_at: '2026-12-12T19:00:00Z' }), 'CHAIN_AUTH_EXPIRY_BEFORE_APPROVAL'],
  ['forbidden flags not strings', auth({ forbidden_review_flags: [1] }), 'CHAIN_AUTH_FORBIDDEN_FLAGS_INVALID'],
  ['no stories', auth({ stories: [] }), 'CHAIN_AUTH_STORIES_INVALID'],
  ['story with unknown field', auth({ stories: [{ id: '4.3', sprint_key: 'k', plan_normative_digest: DIGEST, extra: 1 }] }), 'CHAIN_AUTH_STORY_INVALID'],
  ['story without digest', auth({ stories: [{ id: '4.3', sprint_key: 'k' }] }), 'CHAIN_AUTH_STORY_INVALID'],
  ['duplicate story', auth({ stories: [auth().stories[0], auth().stories[0]] }), 'CHAIN_AUTH_STORY_INVALID'],
]) test(`chain authorization rejects: ${name}`, () => {
  const result = validateChainAuthorization(change)
  assert.equal(result.status, 'INVALID')
  assert.ok(result.reasons.includes(reason), result.reasons.join())
  assert.equal(chainCoverage(change, { storyId: '4.3', planNormativeDigest: DIGEST, now }).covered, false)
})

test('chain coverage: listed Story with a matching digest inside the window is covered and carries the forbidden flags', () => {
  const result = chainCoverage(auth({ forbidden_review_flags: ['security'] }), { storyId: '4.3', planNormativeDigest: DIGEST, now })
  assert.deepEqual(result, { covered: true, reasons: [], forbiddenFlags: ['SECURITY'], chainId: 'night-1', budgets: { max_slices: 3 } })
})

test('chain coverage: expiry, premature use, unlisted Story and digest drift each uncover the Story', () => {
  const at = (extra, time = now) => chainCoverage(auth(), { storyId: '4.3', planNormativeDigest: DIGEST, now: time, ...extra })
  assert.deepEqual(at({}, new Date('2026-12-13T08:00:00Z')).reasons, ['CHAIN_AUTHORIZATION_EXPIRED'])
  assert.deepEqual(at({}, new Date('2026-12-12T19:00:00Z')).reasons, ['CHAIN_AUTHORIZATION_NOT_YET_VALID'])
  assert.deepEqual(at({ storyId: '4.4' }).reasons, ['CHAIN_STORY_NOT_LISTED'])
  assert.deepEqual(at({ planNormativeDigest: `sha256:${'b'.repeat(64)}` }).reasons, ['CHAIN_PLAN_DIGEST_MISMATCH'])
  assert.deepEqual(at({ planNormativeDigest: undefined }).reasons, ['CHAIN_PLAN_DIGEST_MISMATCH'])
  for (const result of [at({}, new Date('2026-12-13T08:00:00Z')), at({ storyId: '4.4' })]) assert.equal(result.covered, false)
})

function repo() {
  const root = mkdtempSync(path.join(tmpdir(), 'chain-auth-'))
  const run = (...args) => {
    const result = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'core.autocrlf=false', ...args],
      { cwd: root, encoding: 'utf8', windowsHide: true })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  run('init', '-q')
  writeFileSync(path.join(root, 'README.md'), 'x\n')
  run('add', '.'); run('commit', '-q', '-m', 'init')
  return { root, run, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

test('chain authorization loads only from the committed tree, never the working tree', () => {
  const f = repo()
  try {
    assert.equal(loadChainAuthorization(f.root).status, 'ABSENT')
    const file = path.join(f.root, CHAIN_AUTHORIZATION_PATH)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(auth()))
    assert.equal(loadChainAuthorization(f.root).status, 'ABSENT', 'an uncommitted file grants nothing')
    f.run('add', '.'); f.run('commit', '-q', '-m', 'authorize')
    const base = f.run('rev-parse', 'HEAD')
    const loaded = loadChainAuthorization(f.root)
    assert.equal(loaded.status, 'VALID')
    assert.equal(loaded.authorization.chain_id, 'night-1')
    assert.equal(loadChainCoverage(f.root, '4.3', DIGEST, { now, chainBaseCommit: base }).covered, true)
    assert.equal(loadChainCoverage(f.root, '4.4', DIGEST, { now, chainBaseCommit: base }).covered, false)
    writeFileSync(file, JSON.stringify(auth({ stories: [] })))
    assert.equal(loadChainCoverage(f.root, '4.3', DIGEST, { now, chainBaseCommit: base }).covered, true, 'a working-tree edit does not change the committed authority')
    f.run('commit', '-aq', '-m', 'edit')
    assert.equal(loadChainAuthorization(f.root).status, 'INVALID')
    assert.equal(loadChainCoverage(f.root, '4.3', DIGEST, { now, chainBaseCommit: base }).covered, false)
    writeFileSync(file, '{not json')
    f.run('commit', '-aq', '-m', 'broken')
    assert.deepEqual(loadChainAuthorization(f.root).reasons, ['CHAIN_AUTH_JSON_INVALID'])
    assert.equal(loadChainAuthorization(f.root, 'no-such-ref').status, 'ABSENT')
  } finally { f.cleanup() }
})

test('coverage is trusted only from the chain base commit: edited, added or removed authorizations at HEAD are TAMPERED', () => {
  const f = repo()
  try {
    const file = path.join(f.root, CHAIN_AUTHORIZATION_PATH)
    const options = chainBaseCommit => ({ now, chainBaseCommit })
    // Added after start: the base has no authorization, so a forged one at HEAD grants nothing.
    const plain = f.run('rev-parse', 'HEAD')
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(auth()))
    f.run('add', '.'); f.run('commit', '-q', '-m', 'forged')
    assert.equal(loadChainCoverage(f.root, '4.3', DIGEST, options(plain)).covered, false)
    assert.deepEqual(loadChainCoverage(f.root, '4.3', DIGEST, options(plain)).reasons, ['CHAIN_AUTHORIZATION_ABSENT'])
    // Authorized base, later widened at HEAD: refused as tampered.
    const base = f.run('rev-parse', 'HEAD')
    assert.equal(loadChainCoverage(f.root, '4.3', DIGEST, options(base)).covered, true)
    writeFileSync(file, JSON.stringify(auth({ expires_at: '3999-01-01T00:00:00Z' })))
    f.run('commit', '-aq', '-m', 'widen')
    assert.deepEqual(loadChainCoverage(f.root, '4.3', DIGEST, options(base)).reasons, ['CHAIN_AUTHORIZATION_TAMPERED'])
    // Removed at HEAD.
    f.run('rm', '-q', CHAIN_AUTHORIZATION_PATH); f.run('commit', '-q', '-m', 'remove')
    assert.deepEqual(loadChainCoverage(f.root, '4.3', DIGEST, options(base)).reasons, ['CHAIN_AUTHORIZATION_TAMPERED'])
    // A base that is not an ancestor of HEAD, and a Story with no recorded chain base, are never covered.
    f.run('checkout', '-q', '--orphan', 'other'); f.run('commit', '-q', '--allow-empty', '-m', 'unrelated')
    assert.equal(loadChainCoverage(f.root, '4.3', DIGEST, options(base)).covered, false)
    assert.deepEqual(loadChainCoverage(f.root, '4.3', DIGEST, { now }).reasons, ['CHAIN_NOT_STARTED'])
  } finally { f.cleanup() }
})

test('storyChainCoverage reads the chain base from the Story claim and never covers a Story not started in chain mode', () => {
  const f = repo()
  try {
    const file = path.join(f.root, CHAIN_AUTHORIZATION_PATH)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(auth()))
    f.run('add', '.'); f.run('commit', '-q', '-m', 'authorize')
    const base = f.run('rev-parse', 'HEAD')
    assert.deepEqual(storyChainCoverage(f.root, '4.3', DIGEST, { now }).reasons, ['CHAIN_NOT_STARTED'])
    const stories = path.join(f.root, '.git/noteflow-v4-runs/stories')
    mkdirSync(stories, { recursive: true })
    writeFileSync(path.join(stories, '4.3.json'), JSON.stringify({ chain: { chainId: 'night-1', chainBaseCommit: base } }))
    assert.deepEqual(storyChainStart(f.root, '4.3'), { chainId: 'night-1', chainBaseCommit: base })
    assert.equal(storyChainCoverage(f.root, '4.3', DIGEST, { now }).covered, true)
    assert.equal(storyChainCoverage(f.root, '4.4', DIGEST, { now }).covered, false)
  } finally { f.cleanup() }
})

test('chain budgets carry the optional Lead extension ceiling: absent means none, 0-480 integers only', () => {
  assert.equal(normalizeChainBudgets({ max_slices: 3 }, 3).max_extension_minutes_per_slice, 0)
  assert.equal(normalizeChainBudgets(undefined, 2).max_extension_minutes_per_slice, 0)
  assert.equal(normalizeChainBudgets({ max_slices: 3, max_extension_minutes_per_slice: 120 }, 3).max_extension_minutes_per_slice, 120)
  assert.equal(normalizeChainBudgets({ max_slices: 3, max_extension_minutes_per_slice: 480 }, 3).max_extension_minutes_per_slice, 480)
  for (const bad of [481, -5, 2.5, '60']) assert.equal(normalizeChainBudgets({ max_slices: 3, max_extension_minutes_per_slice: bad }, 3), null, String(bad))
})

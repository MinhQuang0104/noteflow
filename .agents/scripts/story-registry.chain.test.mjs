import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRegistryFixture } from './registry-test-fixture.mjs'
import { frontmatter } from './check-story-plan.mjs'
import { claimStory, markProvisionalDone, policyDrift, readRegistryRecord, registryStatus } from './story-registry.mjs'
import { CHAIN_AUTHORIZATION_PATH, readProvisionalRecord } from './v4-chain-authorization.mjs'

// Night chain C2: chain claims and the PROVISIONAL_DONE transition.
const CLI = fileURLToPath(new URL('./story-registry.mjs', import.meta.url))
const claim = (f, chain = true) => claimStory(f.root, '9.1', { worktree: f.root, leadVendor: 'codex', session: 's1', ...(chain ? { chain: true } : {}) })
const FINAL = () => ({ classification: 'HUMAN_GATE_PENDING' })

function authorized(options = {}) {
  const f = createRegistryFixture()
  f.git(['config', 'core.autocrlf', 'false'])
  if (options.authorize !== false) {
    const digest = frontmatter(readFileSync(f.paths.plan, 'utf8')).story.normative_digest
    mkdirSync(path.dirname(path.join(f.root, CHAIN_AUTHORIZATION_PATH)), { recursive: true })
    writeFileSync(path.join(f.root, CHAIN_AUTHORIZATION_PATH), JSON.stringify({ schema_version: 1, chain_id: 'night-1', approver_type: 'human',
      approved_at: '2026-01-01T00:00:00Z', expires_at: '2999-01-01T00:00:00Z', forbidden_review_flags: [],
      stories: [{ id: '9.1', sprint_key: '9-1-fixture', plan_normative_digest: digest }] }))
    f.git(['add', CHAIN_AUTHORIZATION_PATH]); f.git(['commit', '-qm', 'authorize chain'])
  }
  return f
}

// A commit that contains the Story's current HEAD, made on the chain branch so the Story checkout stays put.
function chainMerge(f, name = 'chain') {
  const branch = f.git(['branch', '--show-current'])
  f.git(['checkout', '-q', '-b', name])
  f.git(['commit', '-q', '--allow-empty', '-m', 'merge story into chain'])
  const merge = f.git(['rev-parse', 'HEAD'])
  f.git(['checkout', '-q', branch])
  return merge
}

test('claim --chain records chain_id and the base commit only under a covering committed authorization', () => {
  const none = authorized({ authorize: false })
  try {
    const refused = claim(none)
    assert.equal(refused.status, 'BLOCKED')
    assert.deepEqual(refused.reasons, ['CHAIN_NOT_COVERED'])
    assert.equal(readRegistryRecord(none.root, '9.1').status, 'BLOCKED')
  } finally { none.cleanup() }
  const f = authorized()
  try {
    const head = f.git(['rev-parse', 'HEAD'])
    const result = claim(f)
    assert.equal(result.status, 'APPLIED', JSON.stringify(result))
    assert.deepEqual(result.record.chain, { chainId: 'night-1', chainBaseCommit: head })
    assert.equal(result.record.controlPlaneCommit, head)
  } finally { f.cleanup() }
  const plain = authorized()
  try { assert.equal(claim(plain, false).record.chain, undefined) } finally { plain.cleanup() }
})

test('policy-drift of a chain Story is measured against the chain branch', () => {
  const f = authorized()
  try {
    assert.equal(claim(f).status, 'APPLIED')
    f.git(['branch', 'chain'])
    const drift = policyDrift(f.root, '9.1')
    assert.equal(drift.canonicalBranch, 'chain', JSON.stringify(drift))
    assert.equal(drift.status, 'NONE')
  } finally { f.cleanup() }
})

test('mark-provisional-done refuses a Story that was not started in chain mode, is not finalized, or has a bad chain merge commit', () => {
  const plain = authorized()
  try {
    assert.equal(claim(plain, false).status, 'APPLIED')
    const result = markProvisionalDone(plain.root, '9.1', 1, plain.git(['rev-parse', 'HEAD']), { classify: FINAL })
    assert.deepEqual([result.status, result.reasons], ['BLOCKED', ['NOT_STARTED_IN_CHAIN_MODE']])
  } finally { plain.cleanup() }
  const f = authorized()
  try {
    assert.equal(claim(f).status, 'APPLIED')
    const head = f.git(['rev-parse', 'HEAD'])
    // The real finalization predicate: the fixture Story is not finalized.
    const unfinished = markProvisionalDone(f.root, '9.1', 1, head)
    assert.deepEqual([unfinished.status, unfinished.reasons], ['BLOCKED', ['STORY_NOT_FINALIZED']])
    assert.equal(markProvisionalDone(f.root, '9.1', 2, head, { classify: FINAL }).status, 'STALE')
    assert.deepEqual(markProvisionalDone(f.root, '9.1', 1, 'not-a-sha').reasons, ['PROVISIONAL_INPUT_INVALID'])
    // A merge commit that does not contain the Story's final commit.
    const stray = f.git(['commit-tree', f.git(['rev-parse', 'HEAD^{tree}']), '-m', 'unrelated'])
    assert.deepEqual(markProvisionalDone(f.root, '9.1', 1, stray, { classify: FINAL }).reasons, ['CHAIN_MERGE_COMMIT_INVALID'])
    assert.deepEqual(markProvisionalDone(f.root, '9.1', 1, '0'.repeat(40), { classify: FINAL }).reasons, ['CHAIN_MERGE_COMMIT_INVALID'])
    assert.equal(readRegistryRecord(f.root, '9.1').status, 'READY', 'a refused transition keeps the claim')
    assert.equal(readProvisionalRecord(f.root, '9.1'), null)
  } finally { f.cleanup() }
})

test('mark-provisional-done stores the chain record, releases the claim and its resources, and leaves sprint-status alone', () => {
  const f = authorized()
  try {
    assert.equal(claim(f).status, 'APPLIED')
    const base = f.git(['rev-parse', 'HEAD'])
    const sprint = readFileSync(f.paths.sprint ?? path.join(f.root, '_bmad-output/implementation-artifacts/sprint-status.yaml'), 'utf8')
    const merge = chainMerge(f)
    const result = markProvisionalDone(f.root, '9.1', 1, merge, { classify: FINAL })
    assert.equal(result.status, 'APPLIED', JSON.stringify(result))
    const stored = readProvisionalRecord(f.root, '9.1')
    assert.equal(stored.state, 'PROVISIONAL_DONE')
    assert.equal(stored.chain_id, 'night-1')
    assert.equal(stored.chain_merge_commit, merge)
    assert.equal(stored.story_final_commit, base)
    assert.equal(stored.worktree, path.resolve(f.root))
    assert.equal(stored.controlPlaneCommit, base)
    assert.equal(readRegistryRecord(f.root, '9.1').reasons[0], 'REGISTRY_CLAIM_REQUIRED')
    assert.deepEqual(registryStatus(f.root).records, [], 'no active claim keeps the Story scope or resources')
    assert.equal(readFileSync(path.join(f.root, '_bmad-output/implementation-artifacts/sprint-status.yaml'), 'utf8'), sprint)
    assert.equal(existsSync(path.join(f.root, '.git/noteflow-v4-runs/stories/9.1.json')), false)
  } finally { f.cleanup() }
})

test('mark-provisional-done refuses a chain merge commit that is not on the chain branch tip', () => {
  const f = authorized()
  try {
    assert.equal(claim(f).status, 'APPLIED')
    // Contains the Story but sits on a side branch, and there is no chain branch yet.
    const side = chainMerge(f, 'side')
    assert.deepEqual(markProvisionalDone(f.root, '9.1', 1, side, { classify: FINAL }).reasons, ['CHAIN_MERGE_NOT_ON_CHAIN'])
    f.git(['branch', 'chain', f.git(['rev-parse', 'HEAD'])])
    assert.deepEqual(markProvisionalDone(f.root, '9.1', 1, side, { classify: FINAL }).reasons, ['CHAIN_MERGE_NOT_ON_CHAIN'])
    // Once the chain branch contains the merge, it is accepted; a later chain tip still contains it.
    f.git(['branch', '-f', 'chain', side])
    assert.equal(markProvisionalDone(f.root, '9.1', 1, side, { classify: FINAL }).status, 'APPLIED')
    assert.equal(readRegistryRecord(f.root, '9.1').status, 'BLOCKED')
  } finally { f.cleanup() }
})

test('the CLI exposes claim --chain and mark-provisional-done with strict arguments', () => {
  const f = authorized()
  try {
    const run = args => JSON.parse(spawnSync(process.execPath, [CLI, ...args], { cwd: f.root, encoding: 'utf8', windowsHide: true }).stdout)
    assert.equal(run(['claim', '9.1', '--worktree', f.root, '--lead-vendor', 'codex', '--session', 's', '--chain']).record.chain.chainId, 'night-1')
    assert.deepEqual(run(['mark-provisional-done', '9.1', '--generation', '1']).reasons, ['REGISTRY_USAGE'])
    assert.deepEqual(run(['mark-provisional-done', '9.1', '--generation', '1', '--chain-merge-commit', f.git(['rev-parse', 'HEAD']), '--chain']).reasons, ['REGISTRY_USAGE'])
    assert.deepEqual(run(['mark-provisional-done', '9.1', '--generation', '1', '--chain-merge-commit', f.git(['rev-parse', 'HEAD'])]).reasons, ['STORY_NOT_FINALIZED'])
  } finally { f.cleanup() }
})

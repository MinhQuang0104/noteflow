import { runCli, autopilotInput, PLAN } from './v4-story-runner-fixture.mjs'
import { fixture } from './v4-verification-fixture.mjs'
import { git, write } from './v4-test-helpers.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { frontmatter } from './check-story-plan.mjs'
import { claimStory } from './story-registry.mjs'
import { CHAIN_AUTHORIZATION_PATH, CHAIN_REVOCATIONS_PATH, storyChainCoverage } from './v4-chain-authorization.mjs'

// Night chain C1: where a review would wait for the owner, a chain-covered Story asks for the AI reviewer.
const status = f => JSON.parse(runCli(f.root, ['autopilot-status', '9.1', '--expected-head', git(f.root, 'rev-parse', 'HEAD')]).stdout)

function reviewStep(risk, { chain = true } = {}) {
  const f = fixture(risk)
  git(f.root, 'config', 'user.name', 'Test'); git(f.root, 'config', 'user.email', 'test@example.invalid'); git(f.root, 'config', 'core.autocrlf', 'false')
  const plan = frontmatter(readFileSync(path.join(f.root, PLAN), 'utf8'))
  assert.equal(plan.next_action.kind, 'verify_slice')
  if (chain) {
    write(f.root, CHAIN_AUTHORIZATION_PATH, JSON.stringify({ schema_version: 1, chain_id: 'c', approver_type: 'human', approved_at: '2026-01-01T00:00:00Z',
      expires_at: '2999-01-01T00:00:00Z', forbidden_review_flags: [], stories: [{ id: '9.1', sprint_key: '9-1-fixture', plan_normative_digest: plan.story.normative_digest }] }))
    git(f.root, 'add', '-A'); git(f.root, 'commit', '-qm', 'authorize chain')
  }
  assert.equal(claimStory(f.root, '9.1', { worktree: f.root, leadVendor: 'codex', session: 'fixture', ...(chain ? { chain: true } : {}) }).status, 'APPLIED')
  const recorded = runCli(f.root, ['run', '9.1', '--expected-head', git(f.root, 'rev-parse', 'HEAD'), '--authorize-autopilot', JSON.stringify(autopilotInput())])
  assert.equal(recorded.status, 0, recorded.stdout)
  return f
}

test('autopilot-status stops with AI_REVIEW_REQUIRED for a HIGH or same-Lead MEDIUM slice under a covering chain', () => {
  for (const risk of ['HIGH', 'MEDIUM']) {
    const f = reviewStep(risk)
    try {
      const result = status(f)
      assert.equal(result.status, 'STOP', JSON.stringify(result))
      assert.deepEqual(result.reasons, ['AI_REVIEW_REQUIRED'])
      assert.equal(result.next_action.kind, 'verify_slice')
    } finally { f.cleanup() }
  }
})

test('autopilot-status is unchanged without a chain and for LOW slices', () => {
  for (const [risk, options] of [['HIGH', { chain: false }], ['LOW', {}]]) {
    const f = reviewStep(risk, options)
    try {
      const result = status(f)
      assert.equal(result.status, 'CONTINUE', JSON.stringify(result))
      assert.deepEqual(result.reasons, [])
    } finally { f.cleanup() }
  }
})

// Night chain C4a: a covering chain authorization acts as the autopilot authorization, with budgets from its entry.
function chainOnly(risk, { budgets, mutate } = {}) {
  const f = fixture(risk)
  git(f.root, 'config', 'user.name', 'Test'); git(f.root, 'config', 'user.email', 'test@example.invalid'); git(f.root, 'config', 'core.autocrlf', 'false')
  const plan = frontmatter(readFileSync(path.join(f.root, PLAN), 'utf8'))
  write(f.root, CHAIN_AUTHORIZATION_PATH, JSON.stringify({ schema_version: 1, chain_id: 'c', approver_type: 'human', approved_at: '2026-01-01T00:00:00Z',
    expires_at: '2999-01-01T00:00:00Z', forbidden_review_flags: [], stories: [{ id: '9.1', sprint_key: '9-1-fixture', plan_normative_digest: plan.story.normative_digest, ...(budgets ? { budgets } : {}) }] }))
  git(f.root, 'add', '-A'); git(f.root, 'commit', '-qm', 'authorize chain')
  assert.equal(claimStory(f.root, '9.1', { worktree: f.root, leadVendor: 'codex', session: 'fixture', chain: true }).status, 'APPLIED')
  mutate?.(f)
  return f
}

test('a chain-covered Story continues without an owner autopilot authorization and takes budgets from its chain entry', () => {
  const f = chainOnly('LOW', { budgets: { max_slices: 1, max_rework_per_slice: 2, max_minutes_per_slice: 90 } })
  try {
    const result = status(f)
    assert.equal(result.status, 'CONTINUE', JSON.stringify(result))
    assert.deepEqual([result.budgets_remaining.slices.max, result.budgets_remaining.rework.max, result.budgets_remaining.time.max_minutes], [1, 2, 90])
  } finally { f.cleanup() }
})

test('chain budgets default to all slices, 3 reworks and 120 minutes', () => {
  const f = chainOnly('LOW')
  try {
    const result = status(f)
    assert.equal(result.status, 'CONTINUE', JSON.stringify(result))
    assert.deepEqual([result.budgets_remaining.slices.max, result.budgets_remaining.rework.max, result.budgets_remaining.time.max_minutes], [1, 3, 120])
  } finally { f.cleanup() }
})

test('a chain entry with invalid budgets stops', () => {
  const bad = chainOnly('LOW', { budgets: { max_rework_per_slice: 9 } })
  try { assert.deepEqual(status(bad).reasons, ['CHAIN_BUDGETS_INVALID']) } finally { bad.cleanup() }
})

test('an owner revocation stops a chain-covered Story and an uncovered Story still has NO_AUTHORIZATION', () => {
  const revoked = chainOnly('LOW')
  try {
    const recorded = runCli(revoked.root, ['run', '9.1', '--expected-head', git(revoked.root, 'rev-parse', 'HEAD'), '--authorize-autopilot', JSON.stringify(autopilotInput())])
    assert.equal(recorded.status, 0, recorded.stdout)
    const stop = runCli(revoked.root, ['run', '9.1', '--expected-head', git(revoked.root, 'rev-parse', 'HEAD'), '--revoke-autopilot'])
    assert.equal(stop.status, 0, stop.stdout)
    const result = status(revoked)
    assert.deepEqual([result.status, result.reasons], ['STOP', ['REVOKED']])
  } finally { revoked.cleanup() }
  const plain = reviewStepWithoutAuthorization()
  try {
    const result = status(plain)
    assert.deepEqual([result.status, result.reasons], ['STOP', ['NO_AUTHORIZATION']])
  } finally { plain.cleanup() }
})

test('a tampered chain authorization no longer covers the Story', () => {
  const f = chainOnly('LOW')
  try {
    write(f.root, CHAIN_AUTHORIZATION_PATH, readFileSync(path.join(f.root, CHAIN_AUTHORIZATION_PATH), 'utf8').replace('"c"', '"forged"'))
    git(f.root, 'add', '-A'); git(f.root, 'commit', '-qm', 'tamper')
    const result = status(f)
    assert.deepEqual([result.status, result.reasons], ['STOP', ['NO_AUTHORIZATION']])
  } finally { f.cleanup() }
})

function reviewStepWithoutAuthorization() {
  const f = fixture('LOW')
  git(f.root, 'config', 'user.name', 'Test'); git(f.root, 'config', 'user.email', 'test@example.invalid'); git(f.root, 'config', 'core.autocrlf', 'false')
  assert.equal(claimStory(f.root, '9.1', { worktree: f.root, leadVendor: 'codex', session: 'fixture' }).status, 'APPLIED')
  return f
}

// Night chain C4b: a chain-covered Story is fenced by its claim generation like a Story under an owner autopilot record.
test('kernel operations on a chain-covered Story need the matching lead generation', () => {
  const f = chainOnly('LOW')
  try {
    const head = git(f.root, 'rev-parse', 'HEAD')
    write(f.root, '.agent-state/fence-input.json', '{}')
    const input = path.join(f.root, '.agent-state/fence-input.json')
    const run = (operation, ...extra) => JSON.parse(runCli(f.root, ['run', '9.1', '--expected-head', head, '--operation', operation, '--input', input, ...extra]).stdout)
    for (const operation of ['checkpoint', 'verify', 'record-review', 'prepare-rework', 'apply-rework']) {
      assert.deepEqual(run(operation).reasons, ['REGISTRY_CLAIM_REQUIRED'], operation)
      assert.deepEqual(run(operation, '--lead-generation', '2').reasons, ['GENERATION_FENCED'], operation)
      assert.ok(!['REGISTRY_CLAIM_REQUIRED', 'GENERATION_FENCED'].some(reason => (run(operation, '--lead-generation', '1').reasons ?? []).includes(reason)), operation)
    }
  } finally { f.cleanup() }
})

test('a Story that was not started in chain mode and has no owner autopilot record is not fenced', () => {
  const f = reviewStepWithoutAuthorization()
  try {
    const head = git(f.root, 'rev-parse', 'HEAD')
    write(f.root, '.agent-state/fence-input.json', '{}')
    const result = JSON.parse(runCli(f.root, ['run', '9.1', '--expected-head', head, '--operation', 'verify', '--input', path.join(f.root, '.agent-state/fence-input.json')]).stdout)
    assert.ok(!['REGISTRY_CLAIM_REQUIRED', 'GENERATION_FENCED'].some(reason => (result.reasons ?? []).includes(reason)), JSON.stringify(result))
  } finally { f.cleanup() }
})

// Night chain C5: the owner's revocation, committed on the chain branch, stops a running Story and ends its coverage.
test('a revocation on the chain tip ends coverage with CHAIN_REVOKED and autopilot-status stops with REVOKED', () => {
  const f = chainOnly('LOW')
  try {
    assert.equal(status(f).status, 'CONTINUE')
    const branch = git(f.root, 'branch', '--show-current')
    git(f.root, 'checkout', '-q', '-b', 'chain')
    write(f.root, CHAIN_REVOCATIONS_PATH, JSON.stringify({ schema_version: 1, chain_id: 'c', chain: null, stories: [{ id: '9.1', at: '2026-06-01T00:00:00Z' }] }))
    git(f.root, 'add', '-A'); git(f.root, 'commit', '-qm', 'revoke Story 9.1')
    git(f.root, 'checkout', '-q', branch)
    const plan = frontmatter(readFileSync(path.join(f.root, PLAN), 'utf8'))
    const coverage = storyChainCoverage(f.root, '9.1', plan.story.normative_digest)
    assert.equal(coverage.covered, false)
    assert.ok(coverage.reasons.includes('CHAIN_REVOKED'))
    const result = status(f)
    assert.equal(result.status, 'STOP', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['REVOKED'])
  } finally { f.cleanup() }
})

import { runCli, autopilotInput, PLAN } from './v4-story-runner-fixture.mjs'
import { fixture } from './v4-verification-fixture.mjs'
import { git, write } from './v4-test-helpers.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { frontmatter } from './check-story-plan.mjs'
import { claimStory } from './story-registry.mjs'
import { CHAIN_AUTHORIZATION_PATH } from './v4-chain-authorization.mjs'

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

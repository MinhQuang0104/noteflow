import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_TIER, MODEL_TIERS, effortFor, modelFor, modelsThatRan } from './v4-model-tiers.mjs'
import { CLAUDE_WORKER } from './v4-worker-executors.mjs'
import { AI_REVIEW_MODEL } from './v4-ai-reviewer.mjs'
import { addCost } from './v4-overnight-chain.mjs'

test('model tiers: the whole table is pinned (the only literal test; every other test compares with the table)', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(MODEL_TIERS)), {
    implement_slice: { model: 'claude-opus-5-6', effort: 'medium' },
    rework_slice: { model: 'claude-opus-5-6', effort: 'medium' },
    verify_slice: { model: 'claude-sonnet-5-6', effort: 'medium' },
    finalize_story: { model: 'claude-sonnet-5-6', effort: 'medium' },
    ai_review: { model: 'claude-opus-5-6', effort: 'medium' },
    claude_worker: { model: 'claude-sonnet-5-6', effort: 'medium' }
  })
  assert.deepEqual(JSON.parse(JSON.stringify(DEFAULT_TIER)), { model: 'claude-opus-5-6', effort: 'medium' })
  assert.ok(Object.isFrozen(MODEL_TIERS) && Object.isFrozen(MODEL_TIERS.ai_review) && Object.isFrozen(DEFAULT_TIER))
})

test('model tiers: model and effort come from the table, unknown kinds use the default, labels with a slice resolve', () => {
  for (const [kind, tier] of Object.entries(MODEL_TIERS)) {
    assert.equal(modelFor(kind), tier.model)
    assert.equal(effortFor(kind), tier.effort)
    assert.equal(modelFor(`${kind}/A`), tier.model)
    assert.equal(effortFor(`${kind}/A`), tier.effort)
  }
  for (const kind of ['something_new', undefined, 'toString']) {
    assert.equal(modelFor(kind), DEFAULT_TIER.model)
    assert.equal(effortFor(kind), DEFAULT_TIER.effort)
  }
})

test('model tiers: overrides only accept known kinds with non-empty strings', () => {
  assert.equal(modelFor('verify_slice/A', { verify_slice: 'claude-haiku-x' }), 'claude-haiku-x')
  assert.equal(modelFor('verify_slice', { verify_slice: '  ' }), MODEL_TIERS.verify_slice.model)
  assert.equal(modelFor('verify_slice', { verify_slice: 42 }), MODEL_TIERS.verify_slice.model)
  assert.equal(modelFor('unknown_kind', { unknown_kind: 'x' }), DEFAULT_TIER.model)
  assert.equal(modelFor('implement_slice', { toString: 'x', constructor: 'y' }), MODEL_TIERS.implement_slice.model)
  assert.equal(modelFor('implement_slice', null), MODEL_TIERS.implement_slice.model)
})

test('model tiers: the Claude worker and the AI reviewer derive from the table and cost sessions record model, effort and models', () => {
  assert.deepEqual({ ...CLAUDE_WORKER }, { ...MODEL_TIERS.claude_worker })
  assert.equal(AI_REVIEW_MODEL, MODEL_TIERS.ai_review.model)
  const log = { costUsd: 0 }
  addCost(log, 'child', 'finalize_story', 0.1, modelFor('finalize_story'), { effort: effortFor('finalize_story'), models: ['m'], mismatch: true })
  addCost(log, 'child', 'implement_slice', 0.1)
  assert.deepEqual(log.sessions.map(item => [item.model ?? null, item.effort ?? null, item.models ?? null, item.model_mismatch ?? null]),
    [[MODEL_TIERS.finalize_story.model, MODEL_TIERS.finalize_story.effort, ['m'], true], [null, null, null, null]])
})

test('model tiers: modelsThatRan reads canonicalModel, else the key, and is null when modelUsage is missing or empty', () => {
  assert.deepEqual(modelsThatRan({ modelUsage: { 'opus[1m]': { canonicalModel: 'claude-opus-5-6' } } }), ['claude-opus-5-6'])
  assert.deepEqual(modelsThatRan({ modelUsage: { a: {}, b: { canonicalModel: 'b' } } }), ['a', 'b'])
  for (const parsed of [null, {}, { modelUsage: {} }, { modelUsage: [] }, { modelUsage: 'x' }]) assert.equal(modelsThatRan(parsed), null)
})

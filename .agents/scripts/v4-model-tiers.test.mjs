import test from 'node:test'
import assert from 'node:assert/strict'
import { MODEL_TIERS, modelFor } from './v4-model-tiers.mjs'
import { AI_REVIEW_MODEL } from './v4-ai-reviewer.mjs'
import { addCost } from './v4-overnight-chain.mjs'

test('model tiers: judgement steps run Opus, verify and finalize run Sonnet, unknown kinds default to Opus', () => {
  assert.equal(modelFor('implement_slice'), 'claude-opus-5-5')
  assert.equal(modelFor('rework_slice'), 'claude-opus-5-5')
  assert.equal(modelFor('verify_slice'), 'claude-sonnet-5-5')
  assert.equal(modelFor('finalize_story'), 'claude-sonnet-5-5')
  assert.equal(modelFor('something_new'), 'claude-opus-5-5')
  assert.equal(modelFor(undefined), 'claude-opus-5-5')
  assert.ok(Object.isFrozen(MODEL_TIERS))
})

test('model tiers: labels with a slice resolve and overrides only accept known kinds with non-empty strings', () => {
  assert.equal(modelFor('verify_slice/A'), 'claude-sonnet-5-5')
  assert.equal(modelFor('verify_slice/A', { verify_slice: 'claude-haiku-x' }), 'claude-haiku-x')
  assert.equal(modelFor('verify_slice', { verify_slice: '  ' }), 'claude-sonnet-5-5')
  assert.equal(modelFor('verify_slice', { verify_slice: 42 }), 'claude-sonnet-5-5')
  assert.equal(modelFor('unknown_kind', { unknown_kind: 'x' }), 'claude-opus-5-5')
  assert.equal(modelFor('implement_slice', { toString: 'x', constructor: 'y' }), 'claude-opus-5-5')
  assert.equal(modelFor('implement_slice', null), 'claude-opus-5-5')
})

test('model tiers: the AI reviewer default model comes from the table and cost sessions record the model', () => {
  assert.equal(AI_REVIEW_MODEL, 'claude-opus-5-5')
  assert.equal(AI_REVIEW_MODEL, MODEL_TIERS.ai_review)
  const log = { costUsd: 0 }
  addCost(log, 'child', 'finalize_story', 0.1, modelFor('finalize_story'))
  addCost(log, 'child', 'implement_slice', 0.1)
  assert.deepEqual(log.sessions.map(item => item.model ?? null), ['claude-sonnet-5-5', null])
})

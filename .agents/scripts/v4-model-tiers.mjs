// The one step -> model table for night-chain child sessions (token lever 2).
// Judgement steps (implement, rework, AI review) stay on Opus; mechanical steps (verify, finalize) run Sonnet.
export const OPUS_MODEL = 'claude-opus-5-5'
export const SONNET_MODEL = 'claude-sonnet-5-5'

export const MODEL_TIERS = Object.freeze({
  implement_slice: OPUS_MODEL,
  rework_slice: OPUS_MODEL,
  verify_slice: SONNET_MODEL,
  finalize_story: SONNET_MODEL,
  ai_review: OPUS_MODEL
})
export const DEFAULT_MODEL = OPUS_MODEL

// `kind` may be a label such as `verify_slice/A`. Overrides (ctx.childModels) only apply to known kinds with a non-empty string.
export function modelFor(kind, overrides) {
  const key = String(kind ?? '').split('/')[0]
  const override = overrides && Object.hasOwn(MODEL_TIERS, key) ? overrides[key] : undefined
  if (typeof override === 'string' && override.trim()) return override.trim()
  return Object.hasOwn(MODEL_TIERS, key) ? MODEL_TIERS[key] : DEFAULT_MODEL
}

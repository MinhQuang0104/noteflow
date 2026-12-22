// The one table of model and effort per V4 step: night-chain children, the AI reviewer and the Claude worker.
// Dependency-free so any script can import it. Judgement steps (implement, rework, AI review) run Opus; mechanical
// steps (verify, finalize) and the Claude worker run Sonnet. `claude -p --restricted` ignores user settings, so the
// effort is always passed explicitly with --effort.
export const OPUS_MODEL = 'claude-opus-5-6'
export const SONNET_MODEL = 'claude-sonnet-5-6'
export const EFFORT_LEVELS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max'])

const tier = (model, effort = 'medium') => Object.freeze({ model, effort })

export const MODEL_TIERS = Object.freeze({
  implement_slice: tier(OPUS_MODEL),
  rework_slice: tier(OPUS_MODEL),
  verify_slice: tier(SONNET_MODEL),
  finalize_story: tier(SONNET_MODEL),
  ai_review: tier(OPUS_MODEL),
  claude_worker: tier(SONNET_MODEL)
})
export const DEFAULT_TIER = tier(OPUS_MODEL)

const known = key => Object.hasOwn(MODEL_TIERS, key)
const keyOf = kind => String(kind ?? '').split('/')[0]

// `kind` may be a label such as `verify_slice/A`. Overrides (ctx.childModels) only apply to known kinds with a non-empty string.
export function modelFor(kind, overrides) {
  const key = keyOf(kind)
  const override = overrides && known(key) ? overrides[key] : undefined
  if (typeof override === 'string' && override.trim()) return override.trim()
  return (known(key) ? MODEL_TIERS[key] : DEFAULT_TIER).model
}

export function effortFor(kind) {
  const key = keyOf(kind)
  return (known(key) ? MODEL_TIERS[key] : DEFAULT_TIER).effort
}

// The models that really ran in one `claude -p` JSON result: `canonicalModel` of each modelUsage entry, else its key.
// null when modelUsage is missing or empty (never guessed).
export function modelsThatRan(parsed) {
  const usage = parsed?.modelUsage
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null
  const names = Object.entries(usage).map(([key, value]) => (typeof value?.canonicalModel === 'string' && value.canonicalModel.trim() ? value.canonicalModel.trim() : key))
  return names.length ? [...new Set(names)] : null
}

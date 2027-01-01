import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Soft scope (V4 loosening P3): classify a changed path against a slice's declared scope.
//   IN_SCOPE  inside the declared slice scope
//   SOFT      outside scope but a test file the policy admits (recorded, not a violation)
//   HARD      everything else: still a scope violation
// The policy is read from the kernel's own checkout (never from the worktree being judged),
// so a worker cannot loosen it by editing the file.

export const IN_SCOPE = 'IN_SCOPE'
export const SOFT = 'SOFT'
export const HARD = 'HARD'

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const POLICY_PATH = '.agents/config/scope-policy.json'

// Plan risk flags that turn soft admission off (design Q1). Mirrors RISK_FLAG_ALIASES in
// check-story-plan.mjs for the flagged categories; kept local so this module stays standalone.
const FLAG_ALIASES = new Map([
  ['SECURITY_AUTH', 'SECURITY_AUTH'], ['SECURITY', 'SECURITY_AUTH'], ['AUTH', 'SECURITY_AUTH'],
  ['MIGRATION_DESTRUCTIVE', 'MIGRATION_DESTRUCTIVE'], ['MIGRATION', 'MIGRATION_DESTRUCTIVE'], ['DESTRUCTIVE', 'MIGRATION_DESTRUCTIVE'],
  ['CONCURRENCY_STATE', 'CONCURRENCY_STATE'], ['CONCURRENCY', 'CONCURRENCY_STATE'], ['STATE', 'CONCURRENCY_STATE'], ['IDEMPOTENCY', 'CONCURRENCY_STATE']
])

const cache = new Map()
const STRICT_POLICY = Object.freeze({ soft: [], hard: [], flaggedRisk: new Set(['SECURITY_AUTH', 'MIGRATION_DESTRUCTIVE', 'CONCURRENCY_STATE']) })

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

function stringList(value) {
  return Array.isArray(value) ? value.filter(item => typeof item === 'string' && item) : []
}

/** Loads the policy; hot paths from hot-paths.json join the hard list. Cached per root. */
export function loadScopePolicy(root = DEFAULT_ROOT) {
  const key = path.resolve(root)
  if (cache.has(key)) return cache.get(key)
  let raw
  try { raw = readJson(path.join(key, POLICY_PATH)) } catch (error) {
    if (error?.code !== 'ENOENT') throw error
    // A kernel checkout without its policy file (a copied executor) admits nothing softly: every out-of-scope path is HARD.
    cache.set(key, STRICT_POLICY)
    return STRICT_POLICY
  }
  if (raw?.schema !== 'scope-policy-v1') throw new Error('SCOPE_POLICY_INVALID')
  let hot = []
  if (typeof raw.hotPathsFile === 'string') {
    const hotFile = readJson(path.join(key, raw.hotPathsFile))
    hot = (Array.isArray(hotFile?.entries) ? hotFile.entries : []).map(entry => entry?.path).filter(item => typeof item === 'string' && item)
  }
  const policy = Object.freeze({
    soft: stringList(raw.soft),
    hard: [...new Set([...stringList(raw.hard), ...stringList(raw.auth), ...hot])],
    flaggedRisk: new Set(stringList(raw.flaggedRisk))
  })
  cache.set(key, policy)
  return policy
}

function globToRegExp(pattern) {
  let source = ''
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index]
    if (char === '*') {
      if (pattern[index + 1] === '*') {
        if (pattern[index + 2] === '/') { source += '(?:.*/)?'; index += 2 } else { source += '.*'; index += 1 }
      } else source += '[^/]*'
    } else source += char.replace(/[\\^$.|?+()[\]{}]/g, '\\$&')
  }
  return new RegExp(`^${source}$`)
}

/** Glob match on repo-relative posix paths: `**`, `*`, a trailing `/` (directory prefix), or an exact file. */
export function matchGlob(pattern, file) {
  if (typeof pattern !== 'string' || typeof file !== 'string' || !pattern || !file) return false
  if (!pattern.includes('*')) return pattern.endsWith('/') ? file.startsWith(pattern) : file === pattern
  return globToRegExp(pattern.endsWith('/') ? `${pattern}**` : pattern).test(file)
}

/** True when a slice's risk flags name a category that turns soft admission off. */
export function flagsDisableSoft(flags, policy = loadScopePolicy()) {
  if (!Array.isArray(flags)) return false
  return flags.some(flag => {
    if (typeof flag !== 'string') return false
    const key = flag.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
    const canonical = FLAG_ALIASES.get(key)
    return canonical !== undefined && policy.flaggedRisk.has(canonical)
  })
}

function inScope(file, sliceScope) {
  return (sliceScope ?? []).some(entry => (entry.endsWith('/') ? file.startsWith(entry) : file === entry))
}

/**
 * IN_SCOPE | SOFT | HARD for one repo-relative path. A hard rule beats a soft glob; a flagged slice
 * admits nothing. Unsafe paths (absolute, `..`, backslash) are always HARD.
 */
export function classifyPath(file, { sliceScope = [], sliceFlags = [], policy = loadScopePolicy() } = {}) {
  if (inScope(file, sliceScope)) return IN_SCOPE
  if (typeof file !== 'string' || !file || file.includes('\\') || path.posix.isAbsolute(file) || file.split('/').includes('..')) return HARD
  if (policy.hard.some(rule => matchGlob(rule, file))) return HARD
  if (flagsDisableSoft(sliceFlags, policy)) return HARD
  return policy.soft.some(rule => matchGlob(rule, file)) ? SOFT : HARD
}

/** Builds the `options.soft` callback the scope gate takes: path → true when the path is SOFT. */
export function softClassifier({ sliceScope = [], sliceFlags = [], policy } = {}) {
  const resolved = policy ?? loadScopePolicy()
  return file => classifyPath(file, { sliceScope, sliceFlags, policy: resolved }) === SOFT
}

/**
 * Like softClassifier, but a path the slice scope names is judged by the soft globs too (scope is ignored): a test file
 * listed in `scope.paths` is still a test file. The verifier uses it so an in-scope spec that no recipe covers uniquely
 * (e.g. tests/e2e/*.spec.ts, which several recipes cover at the same directory depth) is not UNMAPPED_CHANGED_PATH.
 */
export function testPathClassifier({ sliceFlags = [], policy } = {}) {
  return softClassifier({ sliceScope: [], sliceFlags, policy })
}

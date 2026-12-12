import { spawnSync } from 'node:child_process'

// Night chain authorization (design: .agents/docs/v4-night-chain-design.md §6). The file is
// committed by the owner and is read only from a COMMITTED tree, never from the working tree,
// so an agent that edits the file in a worktree gains no authority. The pure functions have no
// I/O; the loader only runs read-only git.

export const CHAIN_AUTHORIZATION_PATH = '_bmad-output/implementation-artifacts/chain-authorization.json'
const TOP_KEYS = Object.freeze(['schema_version', 'chain_id', 'approver_type', 'approved_at', 'expires_at', 'forbidden_review_flags', 'stories'])
const STORY_KEYS = Object.freeze(['id', 'sprint_key', 'plan_normative_digest', 'budgets'])
const STORY_ID = /^\d+\.\d+$/
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = value => typeof value === 'string' && value.trim().length > 0
const time = value => typeof value === 'string' && ISO.test(value) ? Date.parse(value) : NaN
const flagName = value => String(value).trim().toUpperCase()

export function validateChainAuthorization(auth) {
  const reasons = []
  if (!isObject(auth)) return { status: 'INVALID', reasons: ['CHAIN_AUTH_NOT_OBJECT'] }
  if (Object.keys(auth).some(key => !TOP_KEYS.includes(key))) reasons.push('CHAIN_AUTH_UNKNOWN_FIELD')
  if (auth.schema_version !== 1) reasons.push('CHAIN_AUTH_SCHEMA_UNSUPPORTED')
  if (!text(auth.chain_id)) reasons.push('CHAIN_AUTH_CHAIN_ID_INVALID')
  if (auth.approver_type !== 'human') reasons.push('CHAIN_AUTH_APPROVER_NOT_HUMAN')
  const approved = time(auth.approved_at), expires = time(auth.expires_at)
  if (Number.isNaN(approved)) reasons.push('CHAIN_AUTH_APPROVED_AT_INVALID')
  if (Number.isNaN(expires)) reasons.push('CHAIN_AUTH_EXPIRES_AT_INVALID')
  if (!Number.isNaN(approved) && !Number.isNaN(expires) && expires <= approved) reasons.push('CHAIN_AUTH_EXPIRY_BEFORE_APPROVAL')
  const flags = auth.forbidden_review_flags ?? []
  if (!Array.isArray(flags) || flags.some(flag => !text(flag))) reasons.push('CHAIN_AUTH_FORBIDDEN_FLAGS_INVALID')
  if (!Array.isArray(auth.stories) || !auth.stories.length) reasons.push('CHAIN_AUTH_STORIES_INVALID')
  else {
    const ids = new Set()
    for (const story of auth.stories) {
      if (!isObject(story) || Object.keys(story).some(key => !STORY_KEYS.includes(key)) || !STORY_ID.test(story.id ?? '') ||
          !text(story.sprint_key) || !text(story.plan_normative_digest) ||
          (story.budgets !== undefined && !isObject(story.budgets)) || ids.has(story?.id)) { reasons.push('CHAIN_AUTH_STORY_INVALID'); break }
      ids.add(story.id)
    }
  }
  return { status: reasons.length ? 'INVALID' : 'VALID', reasons }
}

export function chainCoverage(auth, { storyId, planNormativeDigest, now = new Date() } = {}) {
  const valid = validateChainAuthorization(auth)
  if (valid.status !== 'VALID') return { covered: false, reasons: ['CHAIN_AUTHORIZATION_INVALID', ...valid.reasons], forbiddenFlags: [] }
  const reasons = []
  const at = now instanceof Date ? now.getTime() : Date.parse(now)
  if (Number.isNaN(at)) reasons.push('CHAIN_NOW_INVALID')
  else if (at < Date.parse(auth.approved_at)) reasons.push('CHAIN_AUTHORIZATION_NOT_YET_VALID')
  else if (at >= Date.parse(auth.expires_at)) reasons.push('CHAIN_AUTHORIZATION_EXPIRED')
  const entry = auth.stories.find(story => story.id === storyId)
  if (!entry) reasons.push('CHAIN_STORY_NOT_LISTED')
  else if (!text(planNormativeDigest) || entry.plan_normative_digest !== planNormativeDigest) reasons.push('CHAIN_PLAN_DIGEST_MISMATCH')
  return { covered: reasons.length === 0, reasons, forbiddenFlags: (auth.forbidden_review_flags ?? []).map(flagName),
    chainId: auth.chain_id, ...(entry?.budgets ? { budgets: entry.budgets } : {}) }
}

/** Reads the authorization from `commit` (default HEAD) of the checkout at `root`. */
export function loadChainAuthorization(root, commit = 'HEAD', { exec = defaultExec } = {}) {
  const resolved = exec('git', ['-C', root, 'rev-parse', '--verify', '--quiet', `${commit}^{commit}`])
  const sha = resolved.status === 0 ? resolved.stdout.trim() : ''
  if (!/^[0-9a-f]{40,64}$/.test(sha)) return { status: 'ABSENT', reasons: ['CHAIN_COMMIT_UNRESOLVED'], authorization: null, commit: null }
  const shown = exec('git', ['-C', root, 'show', `${sha}:${CHAIN_AUTHORIZATION_PATH}`])
  if (shown.status !== 0) return { status: 'ABSENT', reasons: ['CHAIN_AUTHORIZATION_ABSENT'], authorization: null, commit: sha }
  let authorization
  try { authorization = JSON.parse(shown.stdout) } catch { return { status: 'INVALID', reasons: ['CHAIN_AUTH_JSON_INVALID'], authorization: null, commit: sha } }
  const valid = validateChainAuthorization(authorization)
  return { status: valid.status, reasons: valid.reasons, authorization: valid.status === 'VALID' ? authorization : null, commit: sha }
}

/** Coverage of one Story by the authorization committed at the checkout's HEAD. */
export function loadChainCoverage(root, storyId, planNormativeDigest, { commit = 'HEAD', now = new Date(), exec } = {}) {
  const loaded = loadChainAuthorization(root, commit, exec ? { exec } : undefined)
  if (loaded.status !== 'VALID') return { covered: false, reasons: loaded.reasons, forbiddenFlags: [] }
  return chainCoverage(loaded.authorization, { storyId, planNormativeDigest, now })
}

function defaultExec(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 16 * 1024 * 1024 })
  return { status: result.status ?? 1, stdout: result.stdout ?? '' }
}

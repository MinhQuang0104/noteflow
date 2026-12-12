import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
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

/**
 * Per-Story budgets of a chain entry, with the chain defaults (all slices, 3 reworks, 120 minutes per slice), in the same
 * shape and limits as an owner autopilot authorization. Returns null when the entry holds unknown keys or out-of-range values.
 */
export function normalizeChainBudgets(budgets, sliceCount) {
  if (budgets !== undefined && (!isObject(budgets) || Object.keys(budgets).some(key => !['max_slices', 'max_rework_per_slice', 'max_minutes_per_slice'].includes(key)))) return null
  const result = { max_slices: budgets?.max_slices ?? sliceCount, max_rework_per_slice: budgets?.max_rework_per_slice ?? 3, max_minutes_per_slice: budgets?.max_minutes_per_slice ?? 120 }
  const ok = Number.isInteger(result.max_slices) && result.max_slices >= 1 && Number.isInteger(result.max_rework_per_slice) && result.max_rework_per_slice >= 0 &&
    result.max_rework_per_slice <= 3 && Number.isInteger(result.max_minutes_per_slice) && result.max_minutes_per_slice >= 5 && result.max_minutes_per_slice <= 240
  return ok ? result : null
}

const SHA = /^[0-9a-f]{40,64}$/

function resolveCommit(root, commit, exec) {
  const resolved = exec('git', ['-C', root, 'rev-parse', '--verify', '--quiet', `${commit}^{commit}`])
  const sha = resolved.status === 0 ? resolved.stdout.trim() : ''
  return SHA.test(sha) ? sha : null
}

function readAuthorizationText(root, commit, exec) {
  const sha = resolveCommit(root, commit, exec)
  if (!sha) return { status: 'ABSENT', reasons: ['CHAIN_COMMIT_UNRESOLVED'], text: null, commit: null }
  const shown = exec('git', ['-C', root, 'show', `${sha}:${CHAIN_AUTHORIZATION_PATH}`])
  if (shown.status !== 0) return { status: 'ABSENT', reasons: ['CHAIN_AUTHORIZATION_ABSENT'], text: null, commit: sha }
  return { status: 'PRESENT', reasons: [], text: shown.stdout, commit: sha }
}

/** Reads the authorization from `commit` (default HEAD) of the checkout at `root`. */
export function loadChainAuthorization(root, commit = 'HEAD', { exec = defaultExec } = {}) {
  const read = readAuthorizationText(root, commit, exec)
  if (read.status !== 'PRESENT') return { status: 'ABSENT', reasons: read.reasons, authorization: null, commit: read.commit }
  let authorization
  try { authorization = JSON.parse(read.text) } catch { return { status: 'INVALID', reasons: ['CHAIN_AUTH_JSON_INVALID'], authorization: null, commit: read.commit } }
  const valid = validateChainAuthorization(authorization)
  return { status: valid.status, reasons: valid.reasons, authorization: valid.status === 'VALID' ? authorization : null, commit: read.commit }
}

/**
 * Coverage of one Story. The only trusted copy is the one committed at `chainBaseCommit`, the commit the Story
 * started from in chain mode (recorded in its registry claim). The file at `commit` (default HEAD) must still be
 * byte-identical to it, so a session inside the Story worktree cannot forge or alter an authorization. A Story
 * without a recorded chain base is never covered.
 */
export function loadChainCoverage(root, storyId, planNormativeDigest, { chainBaseCommit, commit = 'HEAD', now = new Date(), exec = defaultExec } = {}) {
  const uncovered = reasons => ({ covered: false, reasons, forbiddenFlags: [] })
  if (!SHA.test(chainBaseCommit ?? '')) return uncovered(['CHAIN_NOT_STARTED'])
  const trusted = loadChainAuthorization(root, chainBaseCommit, { exec })
  if (trusted.status !== 'VALID' || trusted.commit !== chainBaseCommit) return uncovered(trusted.reasons.length ? trusted.reasons : ['CHAIN_AUTHORIZATION_ABSENT'])
  const head = resolveCommit(root, commit, exec)
  if (!head || exec('git', ['-C', root, 'merge-base', '--is-ancestor', chainBaseCommit, head]).status !== 0) return uncovered(['CHAIN_AUTHORIZATION_TAMPERED', 'CHAIN_BASE_NOT_ANCESTOR'])
  const current = readAuthorizationText(root, head, exec)
  const base = readAuthorizationText(root, chainBaseCommit, exec)
  if (current.status !== 'PRESENT' || current.text !== base.text) return uncovered(['CHAIN_AUTHORIZATION_TAMPERED'])
  return chainCoverage(trusted.authorization, { storyId, planNormativeDigest, now })
}

function runsDirectory(root, exec) {
  const common = exec('git', ['-C', root, 'rev-parse', '--git-common-dir'])
  return common.status === 0 ? path.join(path.resolve(root, common.stdout.trim()), 'noteflow-v4-runs') : null
}

function readJson(file) {
  try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null } catch { return null }
}

/** The chain a Story was started in (`{ chainId, chainBaseCommit }`) from its registry claim, or null. */
export function storyChainStart(root, storyId, { exec = defaultExec } = {}) {
  const directory = runsDirectory(root, exec)
  const chain = directory ? readJson(path.join(directory, 'stories', `${storyId}.json`))?.chain : null
  return chain && typeof chain.chainId === 'string' && SHA.test(chain.chainBaseCommit ?? '') ? { chainId: chain.chainId, chainBaseCommit: chain.chainBaseCommit } : null
}

/** Coverage of a Story from the chain base recorded in its claim; never covered when it was not started in chain mode. */
export function storyChainCoverage(root, storyId, planNormativeDigest, { now, exec } = {}) {
  const start = storyChainStart(root, storyId, exec ? { exec } : undefined)
  return loadChainCoverage(root, storyId, planNormativeDigest, { chainBaseCommit: start?.chainBaseCommit, ...(now ? { now } : {}), ...(exec ? { exec } : {}) })
}

/** The PROVISIONAL_DONE record kept after a chain Story's claim is released, or null. */
export function readProvisionalRecord(root, storyId, { exec = defaultExec } = {}) {
  const directory = runsDirectory(root, exec)
  const record = directory ? readJson(path.join(directory, 'provisional', `${storyId}.json`)) : null
  return record?.state === 'PROVISIONAL_DONE' && record.storyId === storyId ? record : null
}

function defaultExec(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 16 * 1024 * 1024 })
  return { status: result.status ?? 1, stdout: result.stdout ?? '' }
}

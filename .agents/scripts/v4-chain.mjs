import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { frontmatter, validate as validatePlan } from './check-story-plan.mjs'
import { loadBranching } from './branching.mjs'
import { CHAIN_AUTHORIZATION_PATH, loadChainAuthorization, normalizeChainBudgets, validateChainAuthorization } from './v4-chain-authorization.mjs'

// Night chain owner operations (design: .agents/docs/v4-night-chain-design.md §1, §6). `authorize` is typed by the owner:
// it is denied to the interactive Lead and to every overnight child, like the other owner operations. It never touches the
// checkout it runs from; every write happens in the chain worktree and is committed on the chain branch only.

const STORY_ID = /^\d+\.\d+$/
const DAY = 24 * 60 * 60 * 1000

class Refusal extends Error {
  constructor(status, reason, extra = {}) { super(reason); this.status = status; this.extra = extra }
}
const refuse = (status, reason, extra) => { throw new Refusal(status, reason, extra) }
const planRelative = id => `_bmad-output/implementation-artifacts/story-${id.replace('.', '-')}-plan.md`

function git(cwd, ...args) {
  const result = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd, encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 16 * 1024 * 1024 })
  if (result.error || result.status === null) throw new Error('GIT_UNAVAILABLE')
  return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim() }
}
function gitOk(cwd, ...args) {
  const result = git(cwd, ...args)
  if (result.status !== 0) throw new Error(`GIT_FAILED:${args[0]}:${result.stderr.split(/\r?\n/)[0]}`)
  return result.stdout
}

/** Main checkout path and the worktree (if any) that has `branch` checked out. */
function worktrees(root) {
  const blocks = gitOk(root, 'worktree', 'list', '--porcelain').split(/\r?\n\r?\n/).map(block => Object.fromEntries(block.split(/\r?\n/).map(line => {
    const space = line.indexOf(' ')
    return space < 0 ? [line, true] : [line.slice(0, space), line.slice(space + 1)]
  })))
  return blocks.filter(block => block.worktree).map(block => ({ path: path.resolve(block.worktree), branch: block.branch ?? null }))
}

function readQueue(file) {
  try { return JSON.parse(readFileSync(path.resolve(file), 'utf8')) } catch { return refuse('INVALID', 'QUEUE_UNREADABLE') }
}

function checkQueue(queue) {
  if (queue === null || typeof queue !== 'object' || Array.isArray(queue) || Object.keys(queue).some(key => !['chain_id', 'stories'].includes(key))) refuse('INVALID', 'QUEUE_INVALID')
  if (queue.chain_id !== undefined && (typeof queue.chain_id !== 'string' || !queue.chain_id.trim())) refuse('INVALID', 'QUEUE_CHAIN_ID_INVALID')
  if (!Array.isArray(queue.stories) || !queue.stories.length) refuse('INVALID', 'QUEUE_STORIES_INVALID')
  const seen = new Set()
  for (const entry of queue.stories) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).some(key => !['id', 'budgets'].includes(key)) || !STORY_ID.test(entry.id ?? '')) refuse('INVALID', 'QUEUE_STORY_INVALID')
    if (seen.has(entry.id)) refuse('INVALID', 'QUEUE_STORY_DUPLICATE', { story: entry.id })
    seen.add(entry.id)
    if (normalizeChainBudgets(entry.budgets, 1) === null) refuse('INVALID', 'QUEUE_BUDGETS_INVALID', { story: entry.id })
  }
}

/**
 * Creates (or reuses) the chain branch and its linked worktree, then commits the chain authorization on it.
 * Everything created here is removed again when a later step refuses.
 */
export function authorizeChain(root, { queue, expires, forbiddenFlags = [], worktree, now = new Date() } = {}) {
  const created = { branch: false, worktree: null }
  let chainRoot = null
  try {
    checkQueue(queue)
    const { integrationBranch, chainBranch } = loadBranching()
    if (!chainBranch) refuse('BLOCKED', 'CHAIN_BRANCH_NOT_CONFIGURED')
    const approvedAt = now.toISOString()
    const expiresAt = expires ?? new Date(now.getTime() + 7 * DAY).toISOString()
    if (!Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= now.getTime()) refuse('INVALID', 'EXPIRES_INVALID')
    const flags = forbiddenFlags.map(flag => String(flag).trim().toUpperCase()).filter(Boolean)
    if (git(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${integrationBranch}^{commit}`).status !== 0) refuse('BLOCKED', 'INTEGRATION_BRANCH_MISSING')

    const known = worktrees(root)
    const existing = known.find(item => item.branch === `refs/heads/${chainBranch}`)
    if (existing) {
      chainRoot = existing.path
      if (gitOk(chainRoot, 'status', '--porcelain', '--untracked-files=all')) refuse('BLOCKED', 'CHAIN_WORKTREE_DIRTY')
    } else {
      const main = known[0].path
      chainRoot = path.resolve(worktree ?? path.join(path.dirname(main), `${path.basename(main)}-chain`))
      if (existsSync(chainRoot)) refuse('BLOCKED', 'CHAIN_WORKTREE_PATH_EXISTS', { path: chainRoot })
      const branchExists = git(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${chainBranch}^{commit}`).status === 0
      mkdirSync(path.dirname(chainRoot), { recursive: true })
      if (branchExists) gitOk(root, 'worktree', 'add', chainRoot, chainBranch)
      else { gitOk(root, 'worktree', 'add', '-b', chainBranch, chainRoot, integrationBranch); created.branch = true }
      created.worktree = chainRoot
    }

    const previous = loadChainAuthorization(chainRoot, 'HEAD')
    if (previous.status === 'INVALID') refuse('BLOCKED', 'CHAIN_AUTHORIZATION_EXISTING_INVALID', { reasons: previous.reasons })
    const chainId = previous.authorization?.chain_id ?? queue.chain_id ?? `chain-${approvedAt.slice(0, 10).replaceAll('-', '')}`
    if (previous.authorization && queue.chain_id !== undefined && queue.chain_id !== chainId) refuse('INVALID', 'CHAIN_ID_MISMATCH', { chainId })

    const stories = queue.stories.map(entry => {
      const checked = validatePlan(chainRoot, entry.id)
      if (checked.reasons.includes('PLAN_MISSING')) refuse('INVALID', 'STORY_UNKNOWN', { story: entry.id })
      if (checked.status !== 'READY') refuse('BLOCKED', 'PLAN_NOT_READY', { story: entry.id, planReasons: checked.reasons })
      const plan = frontmatter(readFileSync(path.join(chainRoot, planRelative(entry.id)), 'utf8'))
      const digest = plan.story?.normative_digest
      if (typeof digest !== 'string' || !digest || typeof plan.sprint_key !== 'string') refuse('BLOCKED', 'PLAN_BINDING_MISSING', { story: entry.id })
      // Budgets keep the chain defaults explicit; `max_slices` stays open (all slices) unless the owner set it.
      const given = entry.budgets ?? {}
      return { id: entry.id, sprint_key: plan.sprint_key, plan_normative_digest: digest,
        budgets: { ...(given.max_slices === undefined ? {} : { max_slices: given.max_slices }),
          max_rework_per_slice: given.max_rework_per_slice ?? 3, max_minutes_per_slice: given.max_minutes_per_slice ?? 120 } }
    })

    const authorization = { schema_version: 1, chain_id: chainId, approver_type: 'human', approved_at: approvedAt, expires_at: expiresAt,
      forbidden_review_flags: flags, stories }
    const valid = validateChainAuthorization(authorization)
    if (valid.status !== 'VALID') refuse('INVALID', 'CHAIN_AUTHORIZATION_INVALID', { reasons: valid.reasons })

    const file = path.join(chainRoot, CHAIN_AUTHORIZATION_PATH)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(authorization, null, 2) + '\n')
    try {
      gitOk(chainRoot, 'add', '--', CHAIN_AUTHORIZATION_PATH)
      gitOk(chainRoot, 'commit', '-q', '-m', `chore(chain): authorize ${chainId}`, '--', CHAIN_AUTHORIZATION_PATH)
    } catch (error) {
      git(chainRoot, 'reset', '-q', 'HEAD', '--', CHAIN_AUTHORIZATION_PATH)
      if (previous.authorization) git(chainRoot, 'checkout', '--', CHAIN_AUTHORIZATION_PATH)
      else if (existsSync(file)) unlinkSync(file)
      throw error
    }
    const reread = loadChainAuthorization(chainRoot, 'HEAD')
    if (reread.status !== 'VALID') refuse('INVALID', 'CHAIN_AUTHORIZATION_COMMITTED_INVALID', { reasons: reread.reasons })
    return { status: 'AUTHORIZED', reasons: [], chainId, commit: reread.commit, branch: chainBranch, worktree: chainRoot,
      createdBranch: created.branch, createdWorktree: created.worktree !== null, replaced: Boolean(previous.authorization), expiresAt,
      forbiddenReviewFlags: flags, stories: stories.map(({ id, sprint_key, budgets }) => ({ id, sprint_key, budgets })) }
  } catch (error) {
    if (created.worktree) git(root, 'worktree', 'remove', '--force', created.worktree)
    if (created.branch) git(root, 'branch', '-D', loadBranching().chainBranch)
    return { status: error instanceof Refusal ? error.status : 'ERROR', reasons: [error.message], ...(error instanceof Refusal ? error.extra : {}) }
  }
}

function parseAuthorize(argv) {
  const names = { '--queue': 'queue', '--expires': 'expires', '--forbidden-flags': 'forbidden', '--worktree': 'worktree' }
  const args = {}
  for (let index = 0; index < argv.length; index += 2) {
    const key = names[argv[index]]
    if (!key || args[key] !== undefined || !argv[index + 1]) return null
    args[key] = argv[index + 1]
  }
  return args.queue ? args : null
}

function main(argv) {
  const [command, ...rest] = argv
  if (command !== 'authorize') return { status: 'INVALID', reasons: ['CHAIN_USAGE'], usage: 'authorize --queue <json> [--expires <iso>] [--forbidden-flags <csv>] [--worktree <path>]' }
  const args = parseAuthorize(rest)
  if (!args) return { status: 'INVALID', reasons: ['CHAIN_USAGE'] }
  try {
    const root = gitOk(process.cwd(), 'rev-parse', '--show-toplevel')
    return authorizeChain(root, { queue: readQueue(args.queue), expires: args.expires, worktree: args.worktree,
      forbiddenFlags: args.forbidden ? args.forbidden.split(',') : [] })
  } catch (error) {
    return { status: error instanceof Refusal ? error.status : 'ERROR', reasons: [error.message], ...(error instanceof Refusal ? error.extra : {}) }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = main(process.argv.slice(2))
  process.stdout.write(JSON.stringify(result) + '\n')
  if (result.status === 'AUTHORIZED') {
    process.stderr.write(`chain ${result.chainId}: ${result.stories.length} Stories authorized on ${result.branch} at ${result.commit}\n` +
      `worktree ${result.worktree}; expires ${result.expiresAt}; forbidden flags: ${result.forbiddenReviewFlags.join(',') || 'none'}\n`)
  }
  process.exitCode = result.status === 'AUTHORIZED' ? 0 : 1
}

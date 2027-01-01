import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { frontmatter, validate as validatePlan } from './check-story-plan.mjs'
import { loadBranching } from './branching.mjs'
import {
  CHAIN_AUTHORIZATION_PATH, CHAIN_REVOCATIONS_PATH, loadChainAuthorization, normalizeChainBudgets, provisionalRecordPath, readAnyProvisionalRecord,
  readChainRevocations, validateChainAuthorization,
} from './v4-chain-authorization.mjs'

// Night chain owner operations (design: .agents/docs/v4-night-chain-design.md §1, §6, §7). `authorize`, `reject` and `revoke` are
// typed by the owner: they are denied to the interactive Lead and to every overnight child, like the other owner operations.
// `record-complete` and `promote` are for the Lead or the driver (promote only creates a branch and a pull request). None of
// them touches the checkout it runs from; every write happens in the chain worktree and is committed on the chain branch only.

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
          max_rework_per_slice: given.max_rework_per_slice ?? 3, max_minutes_per_slice: given.max_minutes_per_slice ?? 120,
          max_extension_minutes_per_slice: given.max_extension_minutes_per_slice ?? 120 } }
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

// ---------- C5: completion, promotion, rejection, revocation ----------

const chainOrderPlan = (root, ref, id) => {
  const shown = git(root, 'show', `${ref}:${planRelative(id)}`)
  return shown.status === 0 ? frontmatter(shown.stdout) : null
}
const storyOfKey = key => key.split('-').slice(0, 2).join('.')

const SPRINT_STATUS_PATH = '_bmad-output/implementation-artifacts/sprint-status.yaml'
const SPRINT_LINE = /^( {2}[^\s:#]+:)\s*([^\s#]+)\s*$/

/**
 * Three-way merge of sprint-status.yaml by line, for the conflict every chain completion hits: the Story branch moved its own
 * key to `done` while the chain moved the neighbouring keys of later Stories (git sees adjacent edits as one conflict). The
 * three versions must have the same lines in the same order, differing only in the values of key lines; each line takes the
 * side that changed it. Returns the merged text, or null when both sides changed the same line differently or the structure
 * differs (then the caller aborts as before).
 */
export function mergeSprintStatusLines(base, ours, theirs) {
  const split = text => text.replaceAll('\r\n', '\n').split('\n')
  const [b, o, t] = [split(base), split(ours), split(theirs)]
  if (o.length !== b.length || t.length !== b.length) return null
  const merged = []
  for (let index = 0; index < b.length; index += 1) {
    const [lb, lo, lt] = [b[index], o[index], t[index]]
    if (lo === lt || lt === lb) { merged.push(lo); continue }
    if (lo === lb) {
      const [kb, kt] = [lb.match(SPRINT_LINE), lt.match(SPRINT_LINE)]
      if (!kb || !kt || kb[1] !== kt[1]) return null
      merged.push(lt); continue
    }
    return null
  }
  return merged.join(ours.includes('\r\n') ? '\r\n' : '\n')
}

/** After a failed `git merge`, resolves it when sprint-status.yaml is the only conflicted file and merges by line. */
function resolveSprintStatusConflict(chainRoot) {
  const conflicted = git(chainRoot, 'diff', '--name-only', '--diff-filter=U').stdout.split(/\r?\n/).filter(Boolean)
  if (conflicted.length !== 1 || conflicted[0] !== SPRINT_STATUS_PATH) return false
  // Raw stage contents: git() trims its output, which would change the first and last lines.
  const stage = n => spawnSync('git', ['show', `:${n}:${SPRINT_STATUS_PATH}`], { cwd: chainRoot, encoding: 'utf8', windowsHide: true, timeout: 120000 })
  const [base, ours, theirs] = [stage(1), stage(2), stage(3)]
  if ([base, ours, theirs].some(item => item.error || item.status !== 0)) return false
  const merged = mergeSprintStatusLines(base.stdout, ours.stdout, theirs.stdout)
  if (merged === null) return false
  writeFileSync(path.join(chainRoot, SPRINT_STATUS_PATH), merged)
  return git(chainRoot, 'add', '--', SPRINT_STATUS_PATH).status === 0
}

function sprintStateAt(root, ref, key) {
  const shown = git(root, 'show', `${ref}:${SPRINT_STATUS_PATH}`)
  if (shown.status !== 0) return null
  const section = shown.stdout.replaceAll('\r\n', '\n').split(/^development_status:\s*$/m)[1] ?? ''
  const matches = [...section.matchAll(/^ {2}([^\s:#]+):\s*([^\s#]+)\s*$/gm)].filter(item => item[1] === key)
  return matches.length === 1 ? matches[0][2] : null
}

/** Chain branch, its tip and committed authorization; `worktree: true` also needs the clean chain worktree. */
function chainContext(root, { worktree = false } = {}) {
  const { chainBranch, integrationBranch } = loadBranching()
  if (!chainBranch) refuse('BLOCKED', 'CHAIN_BRANCH_NOT_CONFIGURED')
  const ref = `refs/heads/${chainBranch}`
  if (git(root, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`).status !== 0) refuse('BLOCKED', 'CHAIN_BRANCH_MISSING')
  const tip = gitOk(root, 'rev-parse', ref)
  const loaded = loadChainAuthorization(root, tip)
  if (loaded.status !== 'VALID') refuse('BLOCKED', 'CHAIN_AUTHORIZATION_UNAVAILABLE', { reasons: loaded.reasons })
  let chainRoot = null
  if (worktree) {
    chainRoot = worktrees(root).find(item => item.branch === ref)?.path ?? null
    if (!chainRoot) refuse('BLOCKED', 'CHAIN_WORKTREE_MISSING')
    if (gitOk(chainRoot, 'status', '--porcelain', '--untracked-files=all')) refuse('BLOCKED', 'CHAIN_WORKTREE_DIRTY')
  }
  return { chainBranch, integrationBranch, ref, tip, authorization: loaded.authorization, chainRoot }
}

function writeRecord(root, id, patch, now) {
  const file = provisionalRecordPath(root, id)
  const record = readAnyProvisionalRecord(root, id)
  const next = { ...record, ...patch, history: [...(record.history ?? [{ state: record.state, at: record.markedAt }]), { state: patch.state, at: now.toISOString(), ...(patch.reason ? { reason: patch.reason } : {}) }] }
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify(next, null, 2) + '\n')
  renameSync(temp, file)
  return next
}

function rollback(chainRoot, original) {
  git(chainRoot, 'revert', '--abort')
  git(chainRoot, 'merge', '--abort')
  git(chainRoot, 'reset', '-q', '--hard', original)
}

function mergeCommitOf(root, ref, branchTip) {
  const merges = gitOk(root, 'log', '--first-parent', '--merges', '--format=%H %P', ref).split(/\r?\n/).filter(Boolean).map(line => line.split(' '))
  return merges.find(([, ...parents]) => parents.includes(branchTip))?.[0] ?? null
}

/**
 * Morning flow, step 3 (Lead): after the owner's Human Gate approval and `complete_story` on the Story branch, merge the
 * completion commit into the chain (--no-ff) and mark the provisional record COMPLETED.
 */
export function recordComplete(root, { storyId, now = new Date() } = {}) {
  try {
    if (!STORY_ID.test(storyId ?? '')) refuse('INVALID', 'STORY_ID_INVALID')
    const context = chainContext(root, { worktree: true })
    const record = readAnyProvisionalRecord(root, storyId)
    if (!record) refuse('BLOCKED', 'NO_PROVISIONAL_RECORD')
    if (record.state === 'COMPLETED') return { status: 'NONE', reasons: ['ALREADY_COMPLETED'], storyId, completionMergeCommit: record.completion_merge_commit }
    if (record.state !== 'PROVISIONAL_DONE' || record.chain_id !== context.authorization.chain_id) refuse('BLOCKED', 'STORY_NOT_PROVISIONAL_DONE', { state: record.state })
    const branchTip = git(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${record.branch}^{commit}`)
    if (branchTip.status !== 0) refuse('BLOCKED', 'STORY_BRANCH_MISSING', { branch: record.branch })
    const tip = branchTip.stdout
    const isAncestor = (a, b) => git(root, 'merge-base', '--is-ancestor', a, b).status === 0
    if (tip === record.story_final_commit || !isAncestor(record.story_final_commit, tip)) refuse('BLOCKED', 'COMPLETION_COMMIT_MISSING')
    const plan = chainOrderPlan(root, tip, storyId)
    if (!plan?.sprint_key || sprintStateAt(root, tip, plan.sprint_key) !== 'done') refuse('BLOCKED', 'STORY_NOT_DONE_ON_BRANCH')
    let merge = isAncestor(tip, context.tip) ? mergeCommitOf(root, context.ref, tip) : null
    let merged = false
    if (!merge) {
      if (isAncestor(tip, context.tip)) refuse('BLOCKED', 'CHAIN_MERGE_NOT_FOUND')
      const message = `chore(chain): complete Story ${storyId}`
      const result = git(context.chainRoot, 'merge', '--no-ff', '-m', message, record.branch)
      if (result.status !== 0) {
        // The usual conflict is sprint-status.yaml alone (adjacent keys of later Stories); merge it by line and commit with
        // the plain message (no "# Conflicts" lines). Anything else aborts as before.
        const resolved = resolveSprintStatusConflict(context.chainRoot) && git(context.chainRoot, 'commit', '-q', '-m', message).status === 0
        if (!resolved) { git(context.chainRoot, 'merge', '--abort'); refuse('BLOCKED', 'CHAIN_MERGE_CONFLICT', { detail: (result.stdout + result.stderr).split(/\r?\n/).slice(0, 3).join(' | ') }) }
      }
      merge = gitOk(context.chainRoot, 'rev-parse', 'HEAD')
      merged = true
      if (sprintStateAt(root, merge, plan.sprint_key) !== 'done') { rollback(context.chainRoot, context.tip); refuse('BLOCKED', 'CHAIN_MERGE_NOT_DONE') }
    }
    writeRecord(root, storyId, { state: 'COMPLETED', completion_merge_commit: merge, completed_at: now.toISOString() }, now)
    return { status: 'COMPLETED', reasons: [], storyId, completionMergeCommit: merge, merged, branch: context.chainBranch }
  } catch (error) { return failed(error) }
}

function openPullRequest(root, { branch, base, title, body }) {
  const result = spawnSync('gh', ['pr', 'create', '--base', base, '--head', branch, '--title', title, '--body', body], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120000 })
  if (result.error || result.status !== 0) throw new Error(`PULL_REQUEST_FAILED:${(result.stderr ?? '').trim().split(/\r?\n/)[0]}`)
  return result.stdout.trim().split(/\r?\n/).at(-1)
}
function pushBranch(root, branch) {
  const result = git(root, 'push', '-u', 'origin', branch)
  if (result.status !== 0) throw new Error(`PUSH_FAILED:${result.stderr.split(/\r?\n/)[0]}`)
}

/**
 * `promote --through <id>`: branch `promote/<id>` at the latest completion merge of the Stories up to and including <id> (usually
 * <id>'s own), pushed alone, and a pull request into the integration branch. Needs every Story up to and including <id> `done`
 * there, and no Story that is only PROVISIONAL_DONE merged below that commit (the chain is linear, so such a Story would ride
 * along unapproved). Later Stories already COMPLETED below it ride along and are named in the pull request.
 * `push` and `openPr` are injectable for tests.
 */
export function promoteChain(root, { through, push = pushBranch, openPr = openPullRequest } = {}) {
  try {
    if (!STORY_ID.test(through ?? '')) refuse('INVALID', 'STORY_ID_INVALID')
    const context = chainContext(root)
    const order = context.authorization.stories.map(entry => entry.id)
    const upto = order.indexOf(through)
    if (upto < 0) refuse('BLOCKED', 'STORY_NOT_IN_CHAIN')
    const chainId = context.authorization.chain_id
    const completionOf = id => {
      const item = readAnyProvisionalRecord(root, id)
      return item?.state === 'COMPLETED' && item.chain_id === chainId && SHA.test(item.completion_merge_commit ?? '') ? item.completion_merge_commit : null
    }
    if (!completionOf(through)) refuse('BLOCKED', 'STORY_NOT_COMPLETED', { story: through })
    const isAncestor = (a, b) => git(root, 'merge-base', '--is-ancestor', a, b).status === 0
    // Completions can land out of chain order (Epic 5: 5.1's completion merge came after 5.2's and 5.4's), so the target is
    // the latest completion merge among the Stories up to <id>: only there is every one of them done.
    const completions = order.slice(0, upto + 1).map(id => ({ id, commit: completionOf(id) })).filter(item => item.commit)
    const latest = completions.find(item => completions.every(other => isAncestor(other.commit, item.commit)))
    if (!latest) refuse('BLOCKED', 'COMPLETION_MERGES_DIVERGE')
    const target = latest.commit
    if (!isAncestor(target, context.tip)) refuse('BLOCKED', 'COMPLETION_NOT_ON_CHAIN')
    const stories = []
    for (const id of order.slice(0, upto + 1)) {
      const plan = chainOrderPlan(root, target, id)
      if (!plan?.sprint_key || sprintStateAt(root, target, plan.sprint_key) !== 'done') refuse('BLOCKED', 'EARLIER_STORY_NOT_DONE', { story: id })
      stories.push({ id, sprintKey: plan.sprint_key })
    }
    for (const id of order) {
      const other = readAnyProvisionalRecord(root, id)
      if (other?.state === 'PROVISIONAL_DONE' && other.chain_id === chainId && SHA.test(other.chain_merge_commit ?? '') && isAncestor(other.chain_merge_commit, target)) refuse('BLOCKED', 'UNFINISHED_STORY_BELOW_TARGET', { story: id })
    }
    // Later Stories already completed below the target ride along; they are approved and done, and the PR names them.
    const carried = order.slice(upto + 1).filter(id => completionOf(id) && isAncestor(completionOf(id), target))
      .map(id => ({ id, sprintKey: chainOrderPlan(root, target, id)?.sprint_key ?? '?' }))
    const { promotePrefix } = loadBranching()
    const branch = `${promotePrefix}${through}`
    const existing = git(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`)
    if (existing.status === 0 && existing.stdout !== target) refuse('BLOCKED', 'PROMOTE_BRANCH_EXISTS_ELSEWHERE', { branch })
    if (existing.status !== 0) gitOk(root, 'branch', branch, target)
    push(root, branch)
    const all = [...stories, ...carried]
    const body = [`Promotes the chain \`${chainId}\` through Story ${through} into \`${context.integrationBranch}\`.`, '', 'Stories (chain order, all Human Gate approved and completed on the chain):',
      ...all.map(item => `- Story ${item.id} (${item.sprintKey})`),
      ...(carried.length ? ['', `Stories ${carried.map(item => item.id).join(', ')} come after ${through} in chain order but were completed below this commit, so they are included.`] : []),
      '', `Branch \`${branch}\` is the chain at \`${target.slice(0, 12)}\`, the completion merge of Story ${latest.id}.`, '',
      '🤖 Generated with [Claude Code](https://claude.com/claude-code)'].join('\n')
    const title = carried.length ? `chain: promote Stories ${all.map(item => item.id).join(', ')}` : `chain: promote through ${through}`
    const url = openPr(root, { branch, base: context.integrationBranch, title, body })
    return { status: 'PROMOTED', reasons: [], through, branch, commit: target, base: context.integrationBranch, stories: all.map(item => item.id),
      carried: carried.map(item => item.id), url }
  } catch (error) { return failed(error) }
}

/**
 * `reject <id>`: reverts the Story's chain merge (and, in reverse chain order, those of Stories whose dependency_sprint_keys
 * reach it), marks the Story REJECTED and the dependents NEEDS_REDO in their provisional records (history kept). All or nothing:
 * a conflict aborts and restores the chain tip. The driver re-queues them from the new tip next run; their old Story worktrees
 * and branches are left for the owner (listed in `cleanup`).
 */
export function rejectStory(root, { storyId, reason = '', now = new Date() } = {}) {
  try {
    if (!STORY_ID.test(storyId ?? '')) refuse('INVALID', 'STORY_ID_INVALID')
    const context = chainContext(root, { worktree: true })
    const chainId = context.authorization.chain_id
    const target = readAnyProvisionalRecord(root, storyId)
    if (!target) refuse('BLOCKED', 'NO_PROVISIONAL_RECORD')
    if (target.state === 'COMPLETED') refuse('BLOCKED', 'STORY_ALREADY_COMPLETED')
    if (target.state !== 'PROVISIONAL_DONE' || target.chain_id !== chainId) refuse('BLOCKED', 'STORY_NOT_PROVISIONAL_DONE', { state: target.state })
    const affected = new Set([storyId])
    for (let grown = true; grown;) {
      grown = false
      for (const entry of context.authorization.stories) {
        if (affected.has(entry.id)) continue
        const record = readAnyProvisionalRecord(root, entry.id)
        if (!record || record.chain_id !== chainId || !['PROVISIONAL_DONE', 'COMPLETED'].includes(record.state)) continue
        const dependencies = chainOrderPlan(root, context.tip, entry.id)?.readiness?.dependency_sprint_keys ?? []
        if (dependencies.some(key => affected.has(storyOfKey(key)))) {
          if (record.state === 'COMPLETED') refuse('BLOCKED', 'DEPENDENT_ALREADY_COMPLETED', { story: entry.id })
          affected.add(entry.id); grown = true
        }
      }
    }
    const history = gitOk(root, 'rev-list', '--first-parent', context.ref).split(/\r?\n/)
    const records = [...affected].map(id => ({ id, record: readAnyProvisionalRecord(root, id) }))
    for (const item of records) if (!history.includes(item.record.chain_merge_commit)) refuse('BLOCKED', 'CHAIN_MERGE_NOT_ON_CHAIN', { story: item.id })
    records.sort((a, b) => history.indexOf(a.record.chain_merge_commit) - history.indexOf(b.record.chain_merge_commit))
    const commits = []
    for (const { id, record } of records) {
      const rejected = id === storyId
      const reverted = git(context.chainRoot, 'revert', '-m', '1', '--no-commit', record.chain_merge_commit)
      const committed = reverted.status === 0 && git(context.chainRoot, 'commit', '-q', '--allow-empty', '-m',
        rejected ? `chain: reject Story ${id}${reason ? ` (${reason})` : ''}` : `chain: redo Story ${id} (depends on rejected Story ${storyId})`)
      if (!committed || committed.status !== 0) { rollback(context.chainRoot, context.tip); refuse('BLOCKED', 'REVERT_CONFLICT', { story: id }) }
      commits.push(gitOk(context.chainRoot, 'rev-parse', 'HEAD'))
    }
    const redo = records.filter(item => item.id !== storyId).map(item => item.id)
    for (const { id } of records) writeRecord(root, id, { state: id === storyId ? 'REJECTED' : 'NEEDS_REDO', reason: id === storyId ? reason : `depends on rejected Story ${storyId}` }, now)
    const cleanup = records.map(({ id, record }) => ({ story: id, branch: record.branch,
      worktree: worktrees(root).find(item => item.branch === `refs/heads/${record.branch}`)?.path ?? null }))
    return { status: 'REJECTED', reasons: [], rejected: storyId, redo, revertCommits: commits, cleanup, tip: commits.at(-1) }
  } catch (error) { return failed(error) }
}

/** `revoke [<id>]`: kill switch. Commits the revocation on the chain; coverage reads it from the chain tip. */
export function revokeChain(root, { storyId, reason = '', now = new Date() } = {}) {
  try {
    if (storyId !== undefined && !STORY_ID.test(storyId)) refuse('INVALID', 'STORY_ID_INVALID')
    const context = chainContext(root, { worktree: true })
    const chainId = context.authorization.chain_id
    if (storyId !== undefined && !context.authorization.stories.some(entry => entry.id === storyId)) refuse('BLOCKED', 'STORY_NOT_IN_CHAIN')
    const read = readChainRevocations(root)
    if (read.status === 'INVALID') refuse('BLOCKED', 'CHAIN_REVOCATIONS_INVALID')
    const current = read.revocations?.chain_id === chainId ? read.revocations : { schema_version: 1, chain_id: chainId, chain: null, stories: [] }
    const entry = { ...(storyId ? { id: storyId } : {}), at: now.toISOString(), ...(reason ? { reason } : {}) }
    const live = item => item && Date.parse(item.at) >= Date.parse(context.authorization.approved_at)
    if (storyId ? current.stories.some(item => item.id === storyId && live(item)) : live(current.chain)) return { status: 'NONE', reasons: ['ALREADY_REVOKED'], storyId: storyId ?? null }
    const next = storyId ? { ...current, stories: [...current.stories, entry] } : { ...current, chain: entry }
    const file = path.join(context.chainRoot, CHAIN_REVOCATIONS_PATH)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(next, null, 2) + '\n')
    try {
      gitOk(context.chainRoot, 'add', '--', CHAIN_REVOCATIONS_PATH)
      gitOk(context.chainRoot, 'commit', '-q', '-m', `chore(chain): revoke ${storyId ? `Story ${storyId}` : chainId}`, '--', CHAIN_REVOCATIONS_PATH)
    } catch (error) {
      git(context.chainRoot, 'reset', '-q', 'HEAD', '--', CHAIN_REVOCATIONS_PATH)
      if (read.status === 'VALID') git(context.chainRoot, 'checkout', '--', CHAIN_REVOCATIONS_PATH); else if (existsSync(file)) unlinkSync(file)
      throw error
    }
    return { status: 'REVOKED', reasons: [], chainId, scope: storyId ? 'STORY' : 'CHAIN', storyId: storyId ?? null, commit: gitOk(context.chainRoot, 'rev-parse', 'HEAD') }
  } catch (error) { return failed(error) }
}

const failed = error => ({ status: error instanceof Refusal ? error.status : 'ERROR', reasons: [error.message], ...(error instanceof Refusal ? error.extra : {}) })
const SHA = /^[0-9a-f]{40,64}$/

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

function parseFlags(argv, names) {
  const args = {}
  for (let index = 0; index < argv.length; index += 2) {
    const key = names[argv[index]]
    if (!key || args[key] !== undefined || !argv[index + 1]) return null
    args[key] = argv[index + 1]
  }
  return args
}

const USAGE = 'authorize --queue <json> [--expires <iso>] [--forbidden-flags <csv>] [--worktree <path>] | record-complete <id> | promote --through <id> | reject <id> [--reason <text>] | revoke [<id>] [--reason <text>]'

function main(argv) {
  const [command, ...rest] = argv
  const usage = { status: 'INVALID', reasons: ['CHAIN_USAGE'], usage: USAGE }
  try {
    const root = () => gitOk(process.cwd(), 'rev-parse', '--show-toplevel')
    if (command === 'authorize') {
      const args = parseAuthorize(rest)
      if (!args) return usage
      return authorizeChain(root(), { queue: readQueue(args.queue), expires: args.expires, worktree: args.worktree, forbiddenFlags: args.forbidden ? args.forbidden.split(',') : [] })
    }
    if (command === 'promote') {
      const args = parseFlags(rest, { '--through': 'through' })
      return args?.through ? promoteChain(root(), { through: args.through }) : usage
    }
    if (['record-complete', 'reject'].includes(command)) {
      const [storyId, ...flags] = rest
      const args = storyId ? parseFlags(flags, command === 'reject' ? { '--reason': 'reason' } : {}) : null
      if (!args) return usage
      return command === 'reject' ? rejectStory(root(), { storyId, reason: args.reason }) : recordComplete(root(), { storyId })
    }
    if (command === 'revoke') {
      const [first, ...more] = rest
      const storyId = first && !first.startsWith('--') ? first : undefined
      const args = parseFlags(storyId ? more : rest, { '--reason': 'reason' })
      return args ? revokeChain(root(), { storyId, reason: args.reason }) : usage
    }
    return usage
  } catch (error) { return failed(error) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = main(process.argv.slice(2))
  process.stdout.write(JSON.stringify(result) + '\n')
  if (result.status === 'PROMOTED') process.stderr.write(`${result.url}\n`)
  if (result.status === 'AUTHORIZED') {
    process.stderr.write(`chain ${result.chainId}: ${result.stories.length} Stories authorized on ${result.branch} at ${result.commit}\n` +
      `worktree ${result.worktree}; expires ${result.expiresAt}; forbidden flags: ${result.forbiddenReviewFlags.join(',') || 'none'}\n`)
  }
  process.exitCode = ['AUTHORIZED', 'PROMOTED', 'REJECTED', 'REVOKED', 'COMPLETED', 'NONE'].includes(result.status) ? 0 : 1
}

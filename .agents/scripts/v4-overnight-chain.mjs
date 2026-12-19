// Night chain driver (C4b): `v4-overnight.mjs run --chain`. Design: .agents/docs/v4-night-chain-design.md §1, §8, §9, §10.
// It runs the Stories of a committed chain authorization in order, each from the current chain tip, and merges every finished
// Story into the chain as PROVISIONAL_DONE. The driver never runs owner operations, never records `human` evidence, never
// touches develop, main or prod and never pushes. Everything outside the Story worktrees and the chain worktree is anchored
// by the baseline, and any violation stops the whole run.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'

import { frontmatter } from './check-story-plan.mjs'
import { classifyFinalizationRecovery } from './check-story-finalization.mjs'
import { canonicalPaths } from './v4-finalization-contract.mjs'
import { expectedReworkAttempt, reworkAttemptSnapshot } from './v4-action-kernel.mjs'
import { handoffPaths } from './v4-plan-template.mjs'
import { appendReviewEntry, buildReviewEntry, readReviewHistory } from './v4-ai-review-history.mjs'
import { loadChainDecisionReport } from './v4-plan-maintenance.mjs'
import { modelFor } from './v4-model-tiers.mjs'
import { showChild } from './v4-child-stream.mjs'
import { briefPointer } from './v4-child-brief.mjs'
import { classifyStory, MAX_WORKER_RESTARTS } from './v4-reconcile.mjs'
import { anchorPlanPaths, commitPlanPathAnchors, refreshChainAnchors, revertMaps } from './v4-chain-anchors.mjs'
import { CHAIN_AUTHORIZATION_PATH, CHAIN_CONTROL_PATHS, CHAIN_REVOCATIONS_PATH, chainRevocation, loadChainAuthorization, readProvisionalRecord, storyChainStart } from './v4-chain-authorization.mjs'
import {
  STATE_DIR, baselineViolations, captureBaseline, childPrompt, SHORT_REPLY_RULE, tryChildBrief, coveredPaths, createStoryWorktree, dirtyInventory, findStoryWorktree,
  driverNode, getBranching, git, kernelRef, installDependencies, launchChild, node, planRelative, preflight, readJson, storyToken, uncoveredSlicePaths, writeJson, HEARTBEAT_STATE,
} from './v4-overnight.mjs'

const BACKOFF_MINUTES = [15, 30, 60]
const MARGIN_MS = 60 * 1000
const REVIEWER_TIMEOUT_MS = 40 * 60 * 1000
const MINUTE = 60 * 1000
const MAX_PAUSE_MS = 8 * 60 * MINUTE
const PAUSE_CHUNK_MS = 30 * MINUTE

// ---------- usage limit (NC-7) ----------

const LIMIT_PATTERNS = [/usage limit/i, /limit reached/i, /hit your (?:usage )?limit/i, /(?:5-hour|five-hour|weekly|daily|session|opus|sonnet) limit/i,
  /rate[\s_-]?limit/i, /out of (?:extra )?usage/i, /too many requests/i, /quota (?:exceeded|exhausted)/i]

function textsOf(parsed) {
  const pick = value => typeof value === 'string' ? [value] : value && typeof value === 'object' ? [value.message, value.type, value.error?.message].filter(item => typeof item === 'string') : []
  return [parsed.result, parsed.error, parsed.message, parsed.subtype, parsed.terminal_reason, parsed.api_error_status].flatMap(pick).concat(parsed.api_error_status === 429 ? ['429'] : [])
}

function parseReset(text, now) {
  const epoch = /\|\s*(\d{10}|\d{13})\b/.exec(text)
  if (epoch) { const value = Number(epoch[1]); return new Date(epoch[1].length === 10 ? value * 1000 : value) }
  const iso = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})/.exec(text)
  if (iso && Number.isFinite(Date.parse(iso[0]))) return new Date(iso[0])
  const relative = /\bin\s+(\d+)\s*(hour|hr|minute|min)s?\b/i.exec(text)
  if (relative) return new Date(now.getTime() + Number(relative[1]) * (/^h/i.test(relative[2]) ? 60 : 1) * MINUTE)
  // "resets 3am (America/New_York)": the clock time is read in the driver's local time zone; a wrong zone only makes the wait
  // wrong, and the next attempt then meets the limit again and waits again.
  const clock = /resets?(?:\s+at)?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(text)
  if (clock) {
    let hour = Number(clock[1]) % 12
    if (/pm/i.test(clock[3])) hour += 12
    const at = new Date(now)
    at.setHours(hour, Number(clock[2] ?? 0), 0, 0)
    if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1)
    return at
  }
  return null
}

/**
 * Did a child or reviewer end because of the account usage or rate limit? `raw` is its stdout/stderr (JSON from `claude -p`, or
 * text). A normally completed run that merely mentions a limit is not one. Returns `{ limited, resetAt }`; `resetAt` is a Date
 * in the future when the output states a reset time, else null.
 */
export function detectUsageLimit(raw, now = new Date()) {
  let parsed = null
  try { parsed = JSON.parse(String(raw ?? '')) } catch {}
  let texts, failed
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    texts = textsOf(parsed)
    failed = parsed.is_error === true || (typeof parsed.terminal_reason === 'string' && parsed.terminal_reason !== 'completed') ||
      (typeof parsed.subtype === 'string' && parsed.subtype.startsWith('error')) || parsed.api_error_status === 429
  } else { texts = [String(raw ?? '')]; failed = true }
  const joined = texts.join('\n')
  if (!failed || !(LIMIT_PATTERNS.some(pattern => pattern.test(joined)) || /\b429\b/.test(joined))) return { limited: false, resetAt: null }
  const reset = parseReset(joined, now)
  return { limited: true, resetAt: reset && reset.getTime() > now.getTime() ? reset : null }
}

export function usageWaitMs(limit, attempt, now) {
  const wait = limit.resetAt ? limit.resetAt.getTime() - now.getTime() + MARGIN_MS : BACKOFF_MINUTES[Math.min(attempt, BACKOFF_MINUTES.length - 1)] * MINUTE
  return Math.max(wait, MARGIN_MS)
}

function blockingSleep(ms) {
  const cell = new Int32Array(new SharedArrayBuffer(4))
  for (let left = ms; left > 0; left -= 2 ** 30) Atomics.wait(cell, 0, 0, Math.min(left, 2 ** 30))
}

// ---------- rework plan template ----------

const scalarText = value => {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  const text = String(value)
  return /^[A-Za-z0-9_./-][A-Za-z0-9_./:-]*$/.test(text) && !/^\d+$/.test(text) && !['true', 'false', 'null'].includes(text) ? text : JSON.stringify(text)
}

/** Block YAML (the subset `check-story-plan.mjs` parses) for plain JSON values, one string per line. */
export function yamlLines(value, indent) {
  const pad = ' '.repeat(indent)
  if (Array.isArray(value)) {
    return value.flatMap(item => {
      if (item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).length) {
        const [first, ...rest] = yamlLines(item, indent + 2)
        return [`${pad}- ${first.slice(indent + 2)}`, ...rest]
      }
      return [`${pad}- ${scalarText(item)}`]
    })
  }
  return Object.entries(value).flatMap(([key, child]) => {
    if (Array.isArray(child) && !child.length) return [`${pad}${key}: []`]
    if (child && typeof child === 'object' && Object.keys(child).length) return [`${pad}${key}:`, ...yamlLines(child, indent + 2)]
    return [`${pad}${key}: ${child && typeof child === 'object' ? 'null' : scalarText(child)}`]
  })
}

const SLICE_ATTEMPT_KEYS = ['status', 'baseline_commit', 'checkpoint_commit', 'subject_digest', 'changed_paths_sha256', 'receipt_refs', 'verification', 'review', 'attempt_history', 'current_attempt']

/**
 * The `plan_template` of a rework: the Plan text with the slice reset to `pending`, its attempt moved to `attempt_history`, a new
 * `current_attempt`, and `next_action` back to `implement_slice`. Only that slice block and `next_action` change. The kernel
 * validates the projection, so a Plan shape this cannot handle comes back as a refusal, never as a wrong commit.
 */
export function buildReworkPlanTemplate(planText, plan, sliceId) {
  const lines = planText.replace(/\r\n/g, '\n').split('\n')
  const slice = (plan.slices ?? []).find(item => item?.id === sliceId)
  if (!slice) throw new Error('REWORK_SLICE_MISSING')
  const start = lines.findIndex(line => new RegExp(`^\\s*- id: ${sliceId}\\s*$`).test(line))
  if (start < 0) throw new Error('REWORK_SLICE_BLOCK_UNREADABLE')
  const itemIndent = lines[start].search(/\S/), keyIndent = itemIndent + 2
  let end = start + 1
  while (end < lines.length && (!lines[end].trim() || lines[end].search(/\S/) >= keyIndent)) end++
  while (end > start + 1 && !lines[end - 1].trim()) end--
  const kept = []
  for (let index = start + 1; index < end; index++) {
    const line = lines[index]
    const indent = line.search(/\S/)
    const key = indent === keyIndent ? /^([A-Za-z_][\w-]*):/.exec(line.trim())?.[1] : null
    if (key && SLICE_ATTEMPT_KEYS.includes(key)) {
      while (index + 1 < end && (!lines[index + 1].trim() || lines[index + 1].search(/\S/) > keyIndent)) index++
      continue
    }
    kept.push(line)
  }
  const attempt = Number.isInteger(slice.current_attempt?.attempt_id) ? slice.current_attempt.attempt_id : 1
  const storyId = plan.story_id
  const history = [...(slice.attempt_history ?? []), reworkAttemptSnapshot(slice)]
  const block = [`${' '.repeat(keyIndent)}status: pending`, ...yamlLines({ attempt_history: history, current_attempt: expectedReworkAttempt(storyId, sliceId, attempt + 1) }, keyIndent)]
  const merged = [...lines.slice(0, start + 1), ...kept, ...block, ...lines.slice(end)]
  const action = merged.findIndex(line => /^next_action:\s*$/.test(line))
  if (action < 0) throw new Error('REWORK_NEXT_ACTION_UNREADABLE')
  let after = action + 1
  while (after < merged.length && (!merged[after].trim() || merged[after].search(/\S/) > 0)) after++
  merged.splice(action, after - action, 'next_action:', '  kind: implement_slice', `  target: ${sliceId}`)
  return merged.join('\n')
}

// ---------- helpers ----------

const adapter = ctx => (command, args) => { const result = ctx.exec(command, args, { timeoutMs: 30000 }); return { status: result.status ?? 1, stdout: result.stdout ?? '' } }
const gitRaw = (ctx, cwd, args) => ctx.exec('git', ['--no-optional-locks', ...args], { cwd, timeoutMs: 300000 })
const gitOk = (ctx, cwd, args) => { const result = gitRaw(ctx, cwd, args); return result.status === 0 ? result.stdout.trim() : null }
const minutes = (from, to) => Math.max(0, Math.round((to.getTime() - from.getTime()) / MINUTE))

function chainTip(ctx) { return gitOk(ctx, ctx.root, ['rev-parse', `refs/heads/${ctx.chain.branch}`]) }
function authBlob(ctx, tip) { return gitOk(ctx, ctx.root, ['rev-parse', `${tip}:${CHAIN_AUTHORIZATION_PATH}`]) }
function revocationsBlob(ctx, tip) { return gitOk(ctx, ctx.root, ['rev-parse', `${tip}:${CHAIN_REVOCATIONS_PATH}`]) }
function otherRefs(ctx) {
  const { candidateBranch, releaseBranch } = getBranching(ctx)
  return Object.fromEntries([candidateBranch, releaseBranch].map(name => [name, gitOk(ctx, ctx.root, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`])]))
}

function chainWorktree(ctx) {
  const blocks = (gitOk(ctx, ctx.root, ['worktree', 'list', '--porcelain']) ?? '').split(/\r?\n\r?\n/)
  for (const block of blocks) {
    const worktree = /^worktree (.+)$/m.exec(block)?.[1]
    if (worktree && new RegExp(`^branch refs/heads/${ctx.chain.branch}$`, 'm').test(block)) return path.resolve(worktree)
  }
  return null
}

function sprintState(chainRoot, key) {
  const file = path.join(chainRoot, '_bmad-output/implementation-artifacts/sprint-status.yaml')
  if (!existsSync(file)) return null
  const section = readFileSync(file, 'utf8').replaceAll('\r\n', '\n').split(/^development_status:\s*$/m)[1] ?? ''
  const matches = [...section.matchAll(/^ {2}([^\s:#]+):\s*([^\s#]+)\s*$/gm)].filter(item => item[1] === key)
  return matches.length === 1 ? matches[0][2] : null
}

const storyOfKey = key => key.split('-').slice(0, 2).join('.')

function ownerAction(ctx, story, stop) {
  const reason = stop.reasons?.[0] ?? ''
  const where = `Story worktree ${story.worktree}`
  const abort = `story-registry.mjs release ${story.id} --generation ${story.generation} --abort`
  if (reason === 'CHAIN_CONTROL_FILE_TOUCHED') return `Story branch ${stop.branch ?? ''} changes the chain control file(s) ${(stop.touched ?? []).join(', ')}, which only the owner may change. Remove that change from the branch (or rework the Story on a fresh base), then rerun the chain; the driver did not merge it.`
  if (reason === 'CHAIN_MERGE_CONFLICT') return `Merge ${stop.branch ?? 'the Story branch'} into ${ctx.chain.branch} by hand in the chain worktree and resolve the conflict, or rework the Story on a fresh base; then rerun the chain.`
  if (reason === 'WIP_OUT_OF_SCOPE') return `Uncommitted paths in the ${where} lie outside the current slice scope (${stop.detail ?? ''}). Nothing was deleted. Move or commit them deliberately, or widen the scope through Plan maintenance, then rerun the chain.`
  if (reason === 'WORKER_FAILED') return `The worker of the current slice died and was restarted ${MAX_WORKER_RESTARTS} times without finishing (${stop.detail ?? ''}). Inspect the worktree and the Orca Task in the ${where}, then rerun the chain.`
  if (reason.startsWith('BUDGET_')) return `Story ${story.id} hit its budget (${reason}). A new authorize only affects Stories started after it, because a running Story trusts the authorization from its chain base. Revoke the Story and start it over, or wait for a kernel extend path.`
  if (['NO_AUTHORIZATION', 'REVOKED'].includes(reason) || reason.startsWith('CHAIN_') && !['CHAIN_MERGE_CONFLICT', 'CHAIN_CONTROL_FILE_TOUCHED'].includes(reason)) return `Check the chain authorization for Story ${story.id} (expiry, Plan digest, budgets); re-run authorize-chain if it changed, then rerun the chain.`
  if (reason.startsWith('AI_REVIEW_NEEDS_HUMAN') || reason === 'AI_REVIEW_FORBIDDEN_FLAG') return `Review the slice yourself in the ${where} (owner review), then rerun the chain.`
  if (reason === 'AI_REVIEW_UNEXPLAINED_NEW_FINDING') return `The AI reviewer reported a new finding on code unchanged since its previous review without saying why it missed it before (${stop.detail ?? ''}). Review the finding in the ${where}: if it is real, rework the slice by hand; if not, approve the slice yourself. The driver did not rework it.`
  if (reason.startsWith('PLAN_MAINTENANCE_')) return `Decide the proposed Plan or product-intent change in the ${where} (the Lead may not make it), then rerun the chain.`
  if (reason === 'HUMAN_GATE_NOT_FINALIZED') return `Inspect the ${where}: the Plan asks for the Human Gate but finalization is not proven. Fix it, then rerun the chain.`
  return `Open the ${where}, read the stop reasons, fix the cause and rerun the chain, or abandon the Story with ${abort}.`
}

// ---------- safety (§9) ----------

function safetyViolations(ctx, state) {
  const violations = baselineViolations(state.baseline, captureBaseline(ctx, ctx.stories))
  const tip = chainTip(ctx)
  if (tip !== ctx.chain.tip) violations.push('CHAIN_TIP_MOVED')
  if ((tip && authBlob(ctx, tip)) !== ctx.chain.authBlob) violations.push('CHAIN_AUTHORIZATION_CHANGED')
  if ((tip && revocationsBlob(ctx, tip)) !== ctx.chain.revBlob) violations.push('CHAIN_REVOCATIONS_CHANGED')
  const refs = otherRefs(ctx)
  for (const [name, value] of Object.entries(state.refs)) if (refs[name] !== value) violations.push(`REF_MOVED:${name}`)
  if (gitOk(ctx, ctx.chain.root, ['status', '--porcelain', '--untracked-files=all'])) violations.push('CHAIN_WORKTREE_DIRTY')
  return violations
}

const rebaseline = (ctx, state) => { state.baseline = captureBaseline(ctx, ctx.stories) }

// ---------- one action with usage limit handling ----------

const timeLeft = ctx => ctx.deadline.getTime() - ctx.now().getTime()

// ---------- usage-limit pause (V4 loosening P1) ----------

function runsDir(ctx) {
  return path.join(path.resolve(ctx.root, git(ctx, ctx.root, ['rev-parse', '--git-common-dir'])), 'noteflow-v4-runs')
}
const limitPauseFile = ctx => path.join(runsDir(ctx), 'limit-pause.json')

/** Sleeps `ms` in chunks; the time spent paused is not run time, so the deadline moves by the same amount (cap MAX_PAUSE_MS per run). */
function pauseFor(ctx, ms) {
  for (let left = ms; left > 0; left -= PAUSE_CHUNK_MS) {
    const chunk = Math.min(left, PAUSE_CHUNK_MS)
    ctx.sleep(chunk)
    ctx.pausedMs = (ctx.pausedMs ?? 0) + chunk
    ctx.deadline = new Date(ctx.deadline.getTime() + chunk)
  }
}

/**
 * Runs `attempt(resumed)` until it ends without the account usage limit. Each pause is a run event and does not count against the
 * deadline. When the reset lies past the deadline (or the pauses of this run would pass the 8 h cap) the run suspends instead
 * (`suspended: true`): the reset time is saved in limit-pause.json and a later run waits for it.
 */
function withUsageLimit(ctx, run, story, label, state, attempt) {
  for (let pause = 0; ; pause++) {
    const result = attempt(pause > 0)
    if (result.stopRun || !result.limit) return result
    const wait = usageWaitMs(result.limit, pause, ctx.now())
    if (wait >= timeLeft(ctx) || (ctx.pausedMs ?? 0) + wait > MAX_PAUSE_MS) {
      const resetAt = new Date(ctx.now().getTime() + wait).toISOString()
      mkdirSync(runsDir(ctx), { recursive: true })
      writeFileSync(limitPauseFile(ctx), `${JSON.stringify({ resetAt, story: story.id, label, at: ctx.now().toISOString() }, null, 2)}\n`)
      run.events.push({ at: ctx.now().toISOString(), kind: 'USAGE_LIMIT_SUSPENDED', story: story.id, action: label, detail: `usage limit; the run suspended until ${resetAt} (${Math.round(wait / MINUTE)} min)` })
      return { ...result, suspended: true }
    }
    run.events.push({ at: ctx.now().toISOString(), kind: 'USAGE_LIMIT_PAUSE', story: story.id, action: label, attempt: pause + 1,
      waitMinutes: Math.round(wait / MINUTE), resetAt: result.limit.resetAt?.toISOString() ?? null })
    pauseFor(ctx, wait)
  }
}

// A run that was suspended on a usage limit waits for the saved reset before its first child, then clears the file.
function honourLimitPause(ctx, report) {
  const file = limitPauseFile(ctx)
  let saved = null
  try { saved = JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
  const wait = Date.parse(saved?.resetAt) - ctx.now().getTime()
  if (Number.isFinite(wait) && wait > 0) {
    if ((ctx.pausedMs ?? 0) + wait > MAX_PAUSE_MS) return ['USAGE_LIMIT_SUSPENDED']
    report.events.push({ at: ctx.now().toISOString(), kind: 'USAGE_LIMIT_WAIT', detail: `waiting ${Math.round(wait / MINUTE)} min for the usage limit reset saved by an earlier run (${saved.resetAt})`, waitMinutes: Math.round(wait / MINUTE), resetAt: saved.resetAt })
    pauseFor(ctx, wait)
  }
  rmSync(file, { force: true })
  return null
}

// Real spend per session, split by kind (child / reviewer). costUsd stays the known total. A missing number is recorded as null, never as 0.
export function addCost(log, kind, step, value, model = null) {
  const usd = value === null || value === undefined || value === '' ? NaN : Number(value)
  const known = Number.isFinite(usd)
  ;(log.sessions ??= []).push({ kind, step, ...(model ? { model } : {}), usd: known ? usd : null })
  if (known) log.costUsd = Math.round((log.costUsd + usd) * 10000) / 10000
}

export function costsByKind(sessions = [], workerSlices = 0) {
  const kinds = {}
  for (const kind of ['child', 'reviewer']) {
    const own = sessions.filter(item => item.kind === kind)
    kinds[kind] = { sessions: own.length, usd: Math.round(own.reduce((sum, item) => sum + (item.usd ?? 0), 0) * 10000) / 10000, unknownSessions: own.filter(item => item.usd === null).length }
  }
  kinds.worker = workerSlices
    ? { slices: workerSlices, usd: null, status: 'UNKNOWN', reason: 'worker sessions run in Orca terminals; their claude JSON (total_cost_usd) is never returned to the driver' }
    : { slices: 0, usd: 0, status: 'NONE' }
  return kinds
}

// The measured time of one child or reviewer session is the Story's active time (the slice time budget counts it).
function recordActive(ctx, story, startedAt, slice, workState) {
  const ms = Math.max(0, ctx.now().getTime() - startedAt)
  node(ctx, story.worktree, 'story-registry.mjs', ['heartbeat', story.id, '--generation', String(story.generation), '--state', workState, ...(slice ? ['--slice', slice] : []), '--active-ms', String(ms)])
}

function runChild(ctx, run, story, label, prompt, state, viewLabel = label, { slice = null, workState = 'IMPLEMENTING' } = {}) {
  return withUsageLimit(ctx, run, story, label, state, resumed => {
    run.counter += 1
    const startedAt = ctx.now().getTime()
    const out = launchChild(ctx, run.dir, story, prompt(resumed), run.counter, label, viewLabel)
    recordActive(ctx, story, startedAt, slice, workState)
    addCost(story.log, 'child', label, out.parsed?.total_cost_usd, out.summary.model)
    const violations = safetyViolations(ctx, state)
    if (violations.length) return { ...out, stopRun: violations }
    const ended = out.summary.terminal_reason !== 'completed' || out.parsed?.is_error === true
    const limit = ended ? detectUsageLimit(out.output, ctx.now()) : { limited: false }
    return { ...out, limit: limit.limited ? limit : null }
  })
}

// ---------- Story loop ----------

function park(ctx, story, log, reasons, extra = {}) {
  const human = extra.human ?? true
  node(ctx, story.worktree, 'story-registry.mjs', ['heartbeat', story.id, '--generation', String(story.generation), '--state', human ? 'WAITING_HUMAN' : 'BLOCKED'])
  const stop = { kind: 'PARKED', reasons: [].concat(reasons), ...extra }
  delete stop.human
  stop.ownerAction = ownerAction(ctx, story, stop)
  log.stop = stop
  return log
}

function listMaintenance(ctx, story) {
  const listing = gitOk(ctx, story.worktree, ['ls-tree', '-r', '--name-only', 'HEAD', '--', '_bmad-output/implementation-artifacts']) ?? ''
  const pattern = new RegExp(`/${storyToken(story.id)}-plan-maintenance-(\\d+)\\.json$`)
  return listing.split(/\r?\n/).map(file => ({ file, n: Number(pattern.exec(file)?.[1]) })).filter(item => item.n > 0).sort((a, b) => a.n - b.n)
}

function maintenancePaths(ctx, story, file) {
  try {
    const body = JSON.parse(gitOk(ctx, story.worktree, ['show', `HEAD:${file}`]) ?? '')
    if (!Array.isArray(body.paths_added) || !Array.isArray(body.paths_removed)) return null
    return { added: body.paths_added, removed: body.paths_removed }
  } catch { return null }
}

// After a child, the driver (never the Lead) widens the claim for every committed maintenance record that is not yet applied.
function refreshMaintenance(ctx, story, log) {
  const status = node(ctx, story.worktree, 'story-registry.mjs', ['status', '--json'])
  const record = (status.records ?? []).find(item => item.storyId === story.id)
  const applied = new Set([...(record?.scopeRefreshes ?? []).map(item => item.chainMaintenance), ...story.maintenanceDone])
  for (const { file, n } of listMaintenance(ctx, story)) {
    if (applied.has(n)) continue
    // A record that moves no path, or whose paths the claim already reflects, needs no refresh (and a later Plan move would make the registry reject it as stale).
    const change = maintenancePaths(ctx, story, file)
    const declared = record?.declaredScope
    const skip = !change ? null : !change.added.length && !change.removed.length ? 'NO_SCOPE_CHANGE'
      : Array.isArray(declared) && change.added.every(entry => declared.includes(entry)) && !change.removed.some(entry => declared.includes(entry)) ? 'ALREADY_APPLIED' : null
    if (skip) {
      story.maintenanceDone.add(n)
      log.maintenanceRefreshes.push({ n, status: skip })
      continue
    }
    const result = node(ctx, story.worktree, 'story-registry.mjs', ['refresh-scope', story.id, '--generation', String(story.generation), '--chain-maintenance', file])
    if (!['APPLIED', 'NONE'].includes(result.status)) return { reasons: ['MAINTENANCE_SCOPE_REFRESH_FAILED', ...(result.reasons ?? [])] }
    story.maintenanceDone.add(n)
    log.maintenanceRefreshes.push({ n, status: result.status })
  }
  return null
}

export function reviewPrepPrompt(story, status, head, slice, { brief = null } = {}) {
  const token = storyToken(story.id).replace('story-', '')
  const paths = handoffPaths(story.id, slice)
  return [
    `Overnight chain child. You are the V4 Lead for Story ${story.id} in this worktree (${story.worktree}), registry generation ${story.generation}.`,
    `The driver, not you, reviews slice ${slice}: an independent AI reviewer reads the handoff you leave. Your task is only the verify half of verify_slice, and you must NOT record a review.`,
    'This step is the exception to the one-action rule above: autopilot-status returns STOP AI_REVIEW_REQUIRED, not CONTINUE. Follow only the instructions below.',
    brief ? briefPointer(brief) : 'Read AGENTS.md, the router and .agents/skills/v4-story-runner/references/runner-payloads.md as usual.',
    `The driver ran autopilot-status at HEAD ${head}: STOP AI_REVIEW_REQUIRED for slice ${slice}. Do not run autopilot-status yourself; the registry session is the driver's. Build the verify payload, run prepare then verify (passing --lead-generation ${story.generation}) until verify returns REVIEW_REQUIRED, and run every Plan verification obligation that no check spec holds.`,
    `Leave the exact verify payload at ${paths.payload} and the verify result at ${paths.result} (the ignored .agent-state/v4-scratch directory of this worktree): run the verify command with --result-out ${paths.result}, which writes the full result there and prints only a compact summary.`,
    `Write the commands you ran for those obligations, as a JSON array of { "command", "exit_code", "tool", "environment" } objects, to .agent-state/v4-scratch/${token}-${slice}-review-commands.json.`,
    'Never run record-review, record-owner-review, prepare-rework, apply-rework, the AI reviewer or any owner operation, and never edit control-plane or BMAD files, commit by hand, push or integrate.',
    'If verify fails, stop with FAILED and name the failing obligation and tests. Permissions are a fixed allowlist with no prompts: one command per Bash call, no ;, &&, || or pipes; use Read, Glob and Grep instead of cat, ls or find. Never redirect output with > or >>, and never copy a runner result with the Write tool: use --result-out. Never Read a whole result, receipt or report JSON or a tool-results file: use Grep, or Read with offset and limit, and read large source files in parts.',
    'Make the very last line of your reply exactly one line: OVERNIGHT_RESULT <DONE|BLOCKED|FAILED> <short reason>',
    SHORT_REPLY_RULE,
  ].join('\n')
}

// One request for both prepare-rework and apply-rework. The transaction_id must be identical in both calls: the kernel
// re-validates inside apply-rework while apply holds the scope lock named by that id, so a missing id is TRANSACTION_SCOPE_LOCKED.
export function buildReworkRequest({ story, slice, current, planText, plan, verdict, head, paths }) {
  const findings = (verdict.findings ?? []).filter(item => item.class !== 'FALSE_POSITIVE')
  return { action: 'rework_slice', story_id: story.id, slice_id: slice, expected_head: head, transaction_id: `chain-rework-${randomUUID()}`, maintenance_authorization: 'V4_LITE_REWORK',
    old_checkpoint_commit: current.checkpoint_commit, old_receipt_digest: current.receipt_refs.implementation.digest, findings, reviewer: verdict.reviewer,
    policy: { decision: 'REWORK', reasons: ['VALID_FINDINGS_CORRECTION_ALLOWED'] },
    rework_paths: paths, plan_template: buildReworkPlanTemplate(planText, plan, slice) }
}

function reworkWith(ctx, story, slice, verdict, head) {
  const worktree = story.worktree
  const planFile = path.join(worktree, planRelative(story.id))
  const planText = readFileSync(planFile, 'utf8')
  const plan = frontmatter(planText)
  const current = (plan.slices ?? []).find(item => item?.id === slice)
  if (!current?.checkpoint_commit || !current.receipt_refs?.implementation?.digest) return { status: 'BLOCKED', reasons: ['REWORK_SLICE_NOT_CHECKPOINTED'] }
  const diff = gitOk(ctx, worktree, ['diff', '--name-only', '--diff-filter=ACDMRTUXB', `${current.baseline_commit}..${current.checkpoint_commit}`, '--'])
  if (diff === null) return { status: 'BLOCKED', reasons: ['REWORK_CHECKPOINT_DIFF_FAILED'] }
  const request = buildReworkRequest({ story, slice, current, planText, plan, verdict, head, paths: canonicalPaths(diff.split(/\r?\n/)) })
  const scratch = path.join(worktree, '.agent-state/v4-scratch')
  mkdirSync(scratch, { recursive: true })
  const stem = path.join(scratch, `rework-${story.id.replace('.', '-')}-${slice}`)
  const call = (operation, body) => {
    writeFileSync(`${stem}-${operation}.json`, JSON.stringify(body, null, 2))
    return node(ctx, worktree, 'v4-story-runner.mjs', ['run', story.id, '--expected-head', head, '--operation', operation, '--input', `${stem}-${operation}.json`, '--lead-generation', String(story.generation)])
  }
  const prepared = call('prepare-rework', { ...request, operation: 'prepare-rework' })
  if (prepared.status !== 'READY' || !prepared.preview) return { status: prepared.status ?? 'ERROR', reasons: ['PREPARE_REWORK_FAILED', ...(prepared.reasons ?? [])] }
  const applied = call('apply-rework', { ...request, operation: 'apply-rework', preview: prepared.preview })
  return ['APPLIED', 'NOOP'].includes(applied.status) ? { status: 'APPLIED', reasons: [] } : { status: applied.status ?? 'ERROR', reasons: ['APPLY_REWORK_FAILED', ...(applied.reasons ?? [])] }
}

function limitOf(result) {
  if (result.status !== 'REVIEWER_FAILED') return null
  const found = detectUsageLimit(JSON.stringify({ is_error: true, result: result.detail ?? '', terminal_reason: result.terminal_reason ?? 'error' }), new Date(0))
  return found.limited ? found : null
}

// Runs the verify half through a child, then the driver-launched AI reviewer. Returns null to continue the Story loop, or a stop.
function reviewStep(ctx, run, story, status, head, state, log) {
  const slice = status.next_action?.target ?? status.next_action?.slice_id
  const paths = handoffPaths(story.id, slice)
  const resultFile = path.join(story.worktree, paths.result)
  rmSync(resultFile, { force: true })
  const label = `verify_slice/${slice}`
  let briefInfo = null
  const prep = runChild(ctx, run, story, label, resumed => {
    const brief = tryChildBrief(ctx, log, story, status, head, { kind: 'review_prep', slice, resume: resumed })
    briefInfo = brief ? { chars: brief.chars, tokens: brief.tokens } : null
    return childPrompt(story, status, head, { resume: resumed, brief, kernel: kernelRef(ctx) }) + '\n' + reviewPrepPrompt(story, status, head, slice, { brief })
  }, state, label, { slice, workState: 'REVIEWING' })
  log.actions.push({ kind: 'verify_slice', slice, head, ...(briefInfo ? { brief: briefInfo } : {}), ...prep.summary })
  if (prep.stopRun) return { kind: 'RUN_STOP', reasons: prep.stopRun }
  if (prep.suspended) return { kind: 'RUN_STOP', reasons: ['USAGE_LIMIT_SUSPENDED'] }
  if (prep.summary.terminal_reason && prep.summary.terminal_reason !== 'completed') return { kind: 'BLOCKED', reasons: [`CHILD_ENDED:${prep.summary.terminal_reason}`], detail: prep.summary.reason, dirty: dirtyInventory(ctx, story.worktree) }
  if (['HUMAN_REVIEW_REQUIRED', 'HUMAN_REQUIRED', 'NEEDS_HUMAN', 'BLOCKED', 'FAILED'].includes(prep.summary.status)) return { kind: 'BLOCKED', reasons: [prep.summary.status], detail: prep.summary.reason }
  const maintenance = refreshMaintenance(ctx, story, log)
  if (maintenance) return { kind: 'BLOCKED', ...maintenance }
  let handoff = null
  try { handoff = readJson(resultFile) } catch {}
  if (handoff?.status !== 'REVIEW_REQUIRED') return { kind: 'BLOCKED', reasons: ['AI_REVIEW_HANDOFF_MISSING'], detail: 'the child did not leave a REVIEW_REQUIRED verify result' }

  const commandsFile = path.join(story.worktree, `.agent-state/v4-scratch/${story.id.replace('.', '-')}-${slice}-review-commands.json`)
  const args = [story.id, slice, '--worktree', story.worktree, '--lead-generation', String(story.generation), ...(existsSync(commandsFile) ? ['--commands-file', commandsFile] : [])]
  // Durable memory of every AI verdict of this Story: the reviewer reads the open findings from it, the driver appends to it.
  const common = git(ctx, story.worktree, ['rev-parse', '--git-common-dir'])
  const historyFile = path.join(path.resolve(story.worktree, common), 'noteflow-v4-runs', 'ai-reviews', `${story.id}.json`)
  args.push('--history-file', historyFile, '--model', modelFor('ai_review', ctx.childModels))
  let invalid = 0
  for (;;) {
    const verdict = withUsageLimit(ctx, run, story, `ai-review/${slice}`, state, () => {
      log.reviewSessions += 1
      let streamArgs = []
      if (ctx.view) {
        const streamFile = path.join(run.dir, `review-${log.reviewSessions}-${story.id}-${slice}.stream.jsonl`)
        showChild(ctx, story.worktree, streamFile, `${story.id} review ${slice} #${log.reviewSessions}`)
        streamArgs = ['--stream-file', streamFile]
      }
      const startedAt = ctx.now().getTime()
      const result = driverNode(ctx, story.worktree, 'v4-ai-reviewer.mjs', [...args, ...streamArgs], REVIEWER_TIMEOUT_MS)
      recordActive(ctx, story, startedAt, slice, 'REVIEWING')
      const violations = safetyViolations(ctx, state)
      return violations.length ? { stopRun: violations } : { result, limit: limitOf(result) }
    })
    if (verdict.stopRun) return { kind: 'RUN_STOP', reasons: verdict.stopRun }
    if (verdict.suspended) return { kind: 'RUN_STOP', reasons: ['USAGE_LIMIT_SUSPENDED'] }
    const result = verdict.result
    addCost(log, 'reviewer', `ai-review/${slice}`, result.cost_usd, modelFor('ai_review', ctx.childModels))
    log.reviews.push({ slice, status: result.status, verdict: result.verdict ?? null, reasons: result.reasons ?? [] })
    if (result.verdict) {
      try {
        const seq = readReviewHistory(historyFile, story.id).entries.length + 1
        appendReviewEntry(historyFile, story.id, buildReviewEntry({ runId: randomUUID(), at: ctx.now().toISOString(), slice, verdict: result.verdict, reviewedCommit: result.reviewed_commit,
          findings: result.findings, priorFindings: result.prior_findings, seq }))
      } catch (error) { return { kind: 'BLOCKED', reasons: ['AI_REVIEW_HISTORY_WRITE_FAILED'], detail: error.message } }
    }
    if (result.status === 'RECORDED') return null
    if (result.status === 'INVALID_VERDICT') {
      if (++invalid < 2) continue
      return { kind: 'BLOCKED', reasons: ['AI_REVIEW_INVALID_VERDICT'], detail: (result.reasons ?? []).join(', ') }
    }
    if (result.status === 'CHANGES_REQUIRED') {
      if ((result.findings ?? []).some(item => item.class === 'NEEDS_HUMAN_DECISION')) return { kind: 'BLOCKED', reasons: ['AI_REVIEW_NEEDS_HUMAN_DECISION'], detail: (result.findings ?? []).filter(item => item.class === 'NEEDS_HUMAN_DECISION').map(item => item.summary).join(' | ') }
      // A new finding on code unchanged since the previous review that explains no earlier miss is flagged, and alone it never reworks.
      const unexplained = result.unexplained_new_findings ?? []
      if (unexplained.length) log.unexplained[slice] = [...new Set([...(log.unexplained[slice] ?? []), ...unexplained])]
      const valid = (result.findings ?? []).filter(item => item.class === 'VALID')
      if (unexplained.length && valid.every(item => unexplained.includes(item.id))) {
        return { kind: 'BLOCKED', human: true, reasons: ['AI_REVIEW_UNEXPLAINED_NEW_FINDING'], detail: `new finding(s) on code unchanged since the previous review, without a missed_reason: ${unexplained.join(', ')}` }
      }
      const reworked = reworkWith(ctx, story, slice, result, git(ctx, story.worktree, ['rev-parse', 'HEAD']))
      if (reworked.status !== 'APPLIED') return { kind: 'BLOCKED', reasons: reworked.reasons }
      log.reworkRounds += 1
      return null
    }
    return { kind: 'BLOCKED', reasons: [result.status === 'REVIEWER_FAILED' ? 'AI_REVIEWER_FAILED' : `AI_REVIEW_${result.status}`, ...(result.reasons ?? [])], detail: result.detail }
  }
}

// Story finalized and waiting for the Human Gate: merge it into the chain, mark it PROVISIONAL_DONE, refresh the anchors.
function finishStory(ctx, run, story, state, log) {
  const finalHead = git(ctx, story.worktree, ['rev-parse', 'HEAD'])
  const classified = (ctx.classify ?? classifyFinalizationRecovery)(story.worktree, story.id, finalHead)
  if (classified.classification !== 'HUMAN_GATE_PENDING') return park(ctx, story, log, ['HUMAN_GATE_NOT_FINALIZED'], { detail: classified.classification })
  const chainRoot = ctx.chain.root
  if (gitOk(ctx, chainRoot, ['status', '--porcelain', '--untracked-files=all'])) { log.stop = { kind: 'RUN_STOP', reasons: ['CHAIN_WORKTREE_DIRTY'] }; return log }
  const branch = git(ctx, story.worktree, ['branch', '--show-current'])
  let mergeCommit
  if (gitRaw(ctx, chainRoot, ['merge-base', '--is-ancestor', finalHead, ctx.chain.tip]).status === 0) {
    // An earlier run merged it but stopped before marking it: reuse that merge.
    const merges = (gitOk(ctx, chainRoot, ['log', '--first-parent', '--merges', '--format=%H %P', ctx.chain.tip]) ?? '').split(/\r?\n/).map(line => line.split(' '))
    mergeCommit = merges.find(([, ...parents]) => parents.includes(finalHead))?.[0]
    if (!mergeCommit) return park(ctx, story, log, ['CHAIN_MERGE_NOT_FOUND'], { detail: 'the Story is already contained in the chain without a merge commit of its own' })
  } else {
    const start = storyChainStart(ctx.root, story.id, { exec: adapter(ctx) })
    const changed = start ? gitOk(ctx, chainRoot, ['diff', '--name-only', `${start.chainBaseCommit}...${branch}`]) : null
    if (changed === null) return park(ctx, story, log, ['CHAIN_BASE_UNKNOWN'], { branch, detail: 'the chain base of the Story claim is missing or the diff against it failed; the Story was not merged' })
    const touched = changed.split(/\r?\n/).filter(file => CHAIN_CONTROL_PATHS.includes(file))
    if (touched.length) return park(ctx, story, log, ['CHAIN_CONTROL_FILE_TOUCHED'], { branch, touched })
    const merged = gitRaw(ctx, chainRoot, ['merge', '--no-ff', '-m', `chore(chain): merge Story ${story.id}`, branch])
    if (merged.status !== 0) {
      gitRaw(ctx, chainRoot, ['merge', '--abort'])
      log.chainMerge = 'CONFLICT'
      return park(ctx, story, log, ['CHAIN_MERGE_CONFLICT'], { branch, detail: (merged.stdout + merged.stderr).trim().split(/\r?\n/).slice(0, 3).join(' | ') })
    }
    mergeCommit = git(ctx, chainRoot, ['rev-parse', 'HEAD'])
    ctx.chain.tip = mergeCommit
    if (revocationsBlob(ctx, mergeCommit) !== ctx.chain.revBlob) { log.stop = { kind: 'RUN_STOP', reasons: ['CHAIN_REVOCATIONS_CHANGED'] }; return log }
  }
  log.chainMergeCommit = mergeCommit
  log.finalCommit = finalHead
  const marked = node(ctx, story.worktree, 'story-registry.mjs', ['mark-provisional-done', story.id, '--generation', String(story.generation), '--chain-merge-commit', mergeCommit])
  if (marked.status !== 'APPLIED') return park(ctx, story, log, ['PROVISIONAL_MARK_FAILED', ...(marked.reasons ?? [])], { detail: `the Story is merged into ${ctx.chain.branch} at ${mergeCommit} but not marked` })
  const anchors = refreshChainAnchors(chainRoot, story.id)
  if (!['COMMITTED', 'NONE'].includes(anchors.status)) { log.stop = { kind: 'RUN_STOP', reasons: ['ANCHOR_REFRESH_FAILED', ...(anchors.reasons ?? [])] }; return log }
  if (anchors.status === 'COMMITTED') {
    ctx.chain.tip = anchors.commit
    if (revocationsBlob(ctx, anchors.commit) !== ctx.chain.revBlob) { log.stop = { kind: 'RUN_STOP', reasons: ['CHAIN_REVOCATIONS_CHANGED'] }; return log }
  }
  run.events.push({ at: ctx.now().toISOString(), kind: 'ANCHORS', story: story.id, status: anchors.status, changed: anchors.changed ?? [], stale: anchors.staleAfter ?? [] })
  log.anchors = { status: anchors.status, commit: anchors.commit ?? null, stale: anchors.staleAfter ?? [] }
  log.stop = { kind: 'PROVISIONAL_DONE', reasons: [] }
  rebaseline(ctx, state)
  return log
}

// Kill switch (C5): the owner's revocation lives on the chain tip; a whole-chain revocation stops the run at the next check.
// A single revoked Story is stopped by its own autopilot-status (REVOKED) and parked like any other stop.
function wholeChainRevoked(ctx) {
  const loaded = loadChainAuthorization(ctx.chain.root, 'HEAD', { exec: adapter(ctx) })
  return loaded.status === 'VALID' && chainRevocation(ctx.chain.root, loaded.authorization, undefined, adapter(ctx)).length > 0
}

// ---------- reconcile (V4 loosening P1) ----------

const restartsFile = (ctx, story) => path.join(runsDir(ctx), 'worker-restarts', `${story.id}.json`)

/** Counts one redispatch of a dead worker for this slice attempt (persisted, so a rerun cannot restart it forever). */
function countRestart(ctx, story, rec) {
  const file = restartsFile(ctx, story)
  let counts = {}
  try { counts = JSON.parse(readFileSync(file, 'utf8')) } catch { /* first restart */ }
  const key = `${rec.slice}:${rec.attempt}`
  counts[key] = (counts[key] ?? 0) + 1
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(counts, null, 2)}\n`)
  return counts[key]
}

/**
 * Before every child: what state did an interruption leave the worktree in? Returns { rec, resume, line } or { stop } (a park). WIP in
 * the slice scope is continued, never deleted; WIP outside it parks with the paths; a dead worker is redispatched on its Task, at
 * most MAX_WORKER_RESTARTS times per attempt.
 */
function reconcileStep(ctx, run, story) {
  const rec = classifyStory(story.worktree, story.id, { exec: ctx.exec, now: ctx.now })
  const at = ctx.now().toISOString()
  if (rec.state !== 'CLEAN') run.events.push({ at, kind: 'RECONCILE', story: story.id, detail: `${rec.state}: ${rec.wip.paths.length} uncommitted path(s), worker ${rec.worker.liveness}` })
  if (rec.state === 'WIP_OUT_OF_SCOPE') return { rec, stop: { reasons: ['WIP_OUT_OF_SCOPE'], detail: `uncommitted outside the slice scope: ${rec.wip.outOfScope.join(', ')}`, human: true } }
  if (rec.state === 'WORKER_DEAD') {
    run.events.push({ at, kind: 'WORKER_DEAD', story: story.id, detail: `worker Task ${rec.worker.taskId ?? '?'} of slice ${rec.slice} ended without worker_done` })
    const restart = countRestart(ctx, story, rec)
    if (restart > MAX_WORKER_RESTARTS) return { rec, stop: { reasons: ['WORKER_FAILED', 'NEEDS_HUMAN'], detail: `the worker of slice ${rec.slice} died ${restart - 1} times in attempt ${rec.attempt}; restarts exhausted`, human: true } }
    return { rec, resume: true, line: `Reconcile (driver): WORKER_DEAD. The worker Task ${rec.worker.taskId ?? '(find it by title)'} ended without worker_done. Redispatch the same Task with the uncommitted work kept (--resume-wip); this is restart ${restart} of ${MAX_WORKER_RESTARTS} for this attempt.` }
  }
  if (rec.state === 'WIP_IN_SCOPE') return { rec, resume: true, line: `Reconcile (driver): WIP_IN_SCOPE: ${rec.wip.inScope.length} uncommitted path(s) are earlier work inside the slice scope. Continue from them; never delete, overwrite or commit them by hand.` }
  if (rec.state === 'WORKER_LIVE') return { rec, resume: true, line: 'Reconcile (driver): WORKER_LIVE. A worker of this slice may still be running or Orca could not say: supervise it, never dispatch a second one.' }
  return { rec, resume: false, line: null }
}

function storyLoop(ctx, run, story, state) {
  const log = story.log
  let previous = null
  let resumedAt = null
  for (let step = 0; step < ctx.chainMaxActions; step++) {
    if (ctx.now() >= ctx.deadline) { log.stop = { kind: 'DEADLINE', reasons: ['DEADLINE_REACHED'] }; return log }
    if (wholeChainRevoked(ctx)) { log.stop = { kind: 'RUN_STOP', reasons: ['CHAIN_REVOKED'] }; return log }
    const head = git(ctx, story.worktree, ['rev-parse', 'HEAD'])
    const status = node(ctx, story.worktree, 'v4-story-runner.mjs', ['autopilot-status', story.id, '--expected-head', head, '--session', story.session, '--lead-generation', String(story.generation)])
    const reasons = status.reasons ?? []
    const kind = status.next_action?.kind
    // Every child is a fresh Claude process, so a phase boundary only rebinds the registry to a new driver session
    // (PB-2 resume), once per HEAD. Never an owner waiver.
    if (status.status === 'STOP' && reasons.length === 1 && reasons[0] === 'PHASE_BOUNDARY' && resumedAt !== head) {
      const next = `overnight-chain-${randomUUID()}`
      const resumed = node(ctx, story.worktree, 'story-registry.mjs', ['resume', story.id, '--generation', String(story.generation), '--session', next])
      if (resumed.status !== 'APPLIED') return park(ctx, story, log, ['RESUME_FAILED', ...(resumed.reasons ?? [])], { next_action: status.next_action ?? null, human: false })
      story.session = next
      rebaseline(ctx, state)
      resumedAt = head
      step -= 1
      continue
    }
    if (status.status === 'STOP' && reasons.includes('HUMAN_GATE') && kind === 'complete_story') return finishStory(ctx, run, story, state, log)
    const marker = `${head}:${status.status}:${kind}:${status.next_action?.target ?? status.next_action?.slice_id ?? ''}`
    if (status.status === 'STOP' && reasons.includes('AI_REVIEW_REQUIRED')) {
      const reconciled = reconcileStep(ctx, run, story)
      if (reconciled.stop) return park(ctx, story, log, reconciled.stop.reasons, { detail: reconciled.stop.detail, dirty: reconciled.rec.wip.paths, next_action: status.next_action, human: reconciled.stop.human })
      const progress = `${marker}:${reconciled.rec.wip.digest}`
      if (progress === previous) return park(ctx, story, log, ['NO_PROGRESS'], { next_action: status.next_action, dirty: dirtyInventory(ctx, story.worktree) })
      previous = progress
      node(ctx, story.worktree, 'story-registry.mjs', ['heartbeat', story.id, '--generation', String(story.generation), '--state', 'REVIEWING', '--active-ms', '0'])
      const stop = reviewStep(ctx, run, story, status, head, state, log)
      if (!stop) continue
      if (stop.kind === 'RUN_STOP' || stop.kind === 'DEADLINE') { log.stop = stop; return log }
      return park(ctx, story, log, stop.reasons, { detail: stop.detail, dirty: stop.dirty, next_action: status.next_action, human: stop.human ?? false })
    }
    if (status.status !== 'CONTINUE') {
      return park(ctx, story, log, reasons.length ? reasons : ['STOPPED'], { next_action: status.next_action ?? null, budgets: status.budgets_remaining ?? null })
    }
    const reconciled = reconcileStep(ctx, run, story)
    if (reconciled.stop) return park(ctx, story, log, reconciled.stop.reasons, { detail: reconciled.stop.detail, dirty: reconciled.rec.wip.paths, next_action: status.next_action, human: reconciled.stop.human })
    // Changed uncommitted work counts as progress, so a rerun over WIP that moved is not a NO_PROGRESS loop.
    const progress = `${marker}:${reconciled.rec.wip.digest}`
    if (progress === previous) return park(ctx, story, log, ['NO_PROGRESS'], { next_action: status.next_action, dirty: dirtyInventory(ctx, story.worktree), human: false })
    previous = progress
    const sliceId = status.next_action?.target ?? status.next_action?.slice_id
    node(ctx, story.worktree, 'story-registry.mjs', ['heartbeat', story.id, '--generation', String(story.generation), '--state', HEARTBEAT_STATE[kind] ?? 'IMPLEMENTING', '--active-ms', '0'])
    let briefInfo = null
    const child = runChild(ctx, run, story, kind, resumed => {
      const brief = tryChildBrief(ctx, log, story, status, head, { kind, slice: sliceId, resume: resumed || reconciled.resume })
      briefInfo = brief ? { chars: brief.chars, tokens: brief.tokens } : null
      return childPrompt(story, status, head, { resume: resumed || reconciled.resume, brief, kernel: kernelRef(ctx) }) + (reconciled.line ? `\n${reconciled.line}` : '')
    }, state, [kind, sliceId].filter(Boolean).join('/'), { slice: sliceId, workState: HEARTBEAT_STATE[kind] ?? 'IMPLEMENTING' })
    log.actions.push({ kind, slice: status.next_action?.slice_id ?? status.next_action?.target ?? null, head, ...(briefInfo ? { brief: briefInfo } : {}), ...child.summary })
    if (child.stopRun) { log.stop = { kind: 'RUN_STOP', reasons: child.stopRun }; return log }
    if (child.suspended) { log.stop = { kind: 'RUN_STOP', reasons: ['USAGE_LIMIT_SUSPENDED'] }; return log }
    const maintenance = refreshMaintenance(ctx, story, log)
    if (maintenance) return park(ctx, story, log, maintenance.reasons, { human: false })
    const ended = child.summary.terminal_reason
    if (ended && ended !== 'completed') return park(ctx, story, log, [`CHILD_ENDED:${ended}`], { detail: child.summary.reason, next_action: status.next_action, dirty: dirtyInventory(ctx, story.worktree), human: false })
    // A finalize child reports HUMAN_REVIEW_REQUIRED by design: the Story now waits on the Human Gate, which the chain merges
    // as PROVISIONAL_DONE. Loop to autopilot-status (STOP HUMAN_GATE complete_story) instead of parking (Epic 4 pilot run 14).
    if (kind === 'finalize_story' && child.summary.status === 'HUMAN_REVIEW_REQUIRED') continue
    if (['HUMAN_REVIEW_REQUIRED', 'HUMAN_REQUIRED', 'NEEDS_HUMAN', 'BLOCKED', 'FAILED'].includes(child.summary.status)) {
      const human = !['BLOCKED', 'FAILED'].includes(child.summary.status)
      return park(ctx, story, log, [child.summary.status], { detail: child.summary.reason, next_action: status.next_action, human })
    }
  }
  return park(ctx, story, log, ['MAX_ACTIONS'], { human: false })
}

// ---------- starting a Story ----------

function newLog(ctx, id) {
  return { id, actions: [], stop: null, startedAt: ctx.now().toISOString(), costUsd: 0, reviews: [], reviewSessions: 0, reworkRounds: 0, maintenanceRefreshes: [], unexplained: {} }
}

function startStory(ctx, run, entry, session, state) {
  const log = newLog(ctx, entry.id)
  const stopped = (reasons, extra = {}) => { log.stop = { kind: 'PARKED', reasons, ownerAction: ownerAction(ctx, { id: entry.id, worktree: extra.worktree ?? '(none)', generation: extra.generation ?? '?' }, { reasons }), ...extra }; return { log } }
  const tipPlan = frontmatter(readFileSync(path.join(ctx.chain.root, planRelative(entry.id)), 'utf8'))
  if (findStoryWorktree(ctx, ctx.root, entry.id)) return stopped(['STORY_WORKTREE_EXISTS'])
  // Recipes and feature maps are identical at the chain tip and in the worktree made from it, so check before creating one.
  let uncovered = uncoveredSlicePaths(tipPlan, coveredPaths(ctx.chain.root))
  if (uncovered.length) {
    // Token lever 3: a new Plan path is anchored on the chain by the driver (the pilot's Lead did it by hand). Chain mode only.
    const result = anchorPlanPaths(ctx.chain.root, tipPlan, uncovered)
    if (result.unresolved.length) {
      revertMaps(ctx.chain.root, [...new Set(result.anchored.map(item => item.map))])
      return stopped(['RECIPE_COVERAGE_MISSING'], { uncovered: result.unresolved.map(item => item.path), detail: result.unresolved.map(item => `${item.path}: ${item.reason}`).join(' | ') })
    }
    const committed = commitPlanPathAnchors(ctx.chain.root, entry.id, result.anchored)
    if (committed.status !== 'COMMITTED') return stopped(['RECIPE_COVERAGE_MISSING', ...committed.reasons], { uncovered: result.anchored.map(item => item.path), detail: committed.detail })
    ctx.chain.tip = committed.commit
    run.events.push({ at: ctx.now().toISOString(), kind: 'PLAN_PATHS_ANCHORED', story: entry.id, paths: result.anchored.map(item => ({ path: item.path, map: item.map })), commit: committed.commit,
      detail: `Plan paths anchored: ${result.anchored.length} (${committed.commit.slice(0, 8)})` })
    rebaseline(ctx, state)
    uncovered = uncoveredSlicePaths(tipPlan, coveredPaths(ctx.chain.root))
    if (uncovered.length) return stopped(['RECIPE_COVERAGE_MISSING'], { uncovered })
  }
  const made = createStoryWorktree(ctx, entry.id, ctx.chain.branch)
  if (made.status !== 'CREATED') return stopped(made.reasons, made.detail ? { detail: made.detail } : {})
  const { worktree } = made
  const claim = node(ctx, worktree, 'story-registry.mjs', ['claim', entry.id, '--worktree', worktree, '--lead-vendor', 'claude', '--session', session, '--chain'])
  const generation = claim.record?.generation
  if (!Number.isInteger(generation)) return stopped(['CLAIM_FAILED', ...(claim.reasons ?? [])], { worktree })
  const story = { id: entry.id, worktree, generation, session, checks: [], log, maintenanceDone: new Set() }
  ctx.stories.push(story)
  const started = readyStory(ctx, story, tipPlan)
  if (started) { rebaseline(ctx, state); return stopped(started, { worktree, generation }) }
  rebaseline(ctx, state)
  return { story }
}

// start-story check -> apply in chain mode, then npm ci; returns failure reasons or null.
function readyStory(ctx, story, plan) {
  const baseHead = git(ctx, story.worktree, ['rev-parse', 'HEAD'])
  const check = node(ctx, story.worktree, 'start-story.mjs', ['check', story.id, '--expected-head', baseHead, '--chain'])
  if (check.status !== 'READY') return ['START_NOT_READY', ...(check.reasons ?? [])]
  const apply = node(ctx, story.worktree, 'start-story.mjs', ['apply', story.id, '--expected-head', baseHead, '--fingerprint', check.fingerprint, '--chain'])
  if (!['STARTED', 'APPLIED'].includes(apply.status)) return ['START_APPLY_FAILED', ...(apply.reasons ?? [])]
  const installed = installDependencies(ctx, story.worktree, plan)
  return installed ? [installed] : null
}

function dependencyBlocker(ctx, run, plan) {
  for (const key of plan.readiness?.dependency_sprint_keys ?? []) {
    const id = storyOfKey(key)
    if (sprintState(ctx.chain.root, key) === 'done') continue
    if (readProvisionalRecord(ctx.root, id, { exec: adapter(ctx) })?.chain_id === ctx.chain.id) continue
    const earlier = run.report.stories.find(item => item.id === id)
    return earlier ? `DEPENDENCY_${earlier.outcome}:${id}` : `DEPENDENCY_NOT_DONE:${key}`
  }
  return null
}

// ---------- report (§10) ----------

function storyEntry(ctx, log, extra = {}) {
  const outcome = log.stop?.kind === 'PROVISIONAL_DONE' ? 'PROVISIONAL_DONE' : log.stop?.kind === 'PARKED' ? 'PARKED' : log.stop?.kind === 'DEADLINE' ? 'UNFINISHED' : log.stop?.kind ?? 'NOT_RUN'
  return { id: log.id, outcome, stop: log.stop, ...extra, actions: log.actions, reviews: log.reviews, maintenanceRefreshes: log.maintenanceRefreshes, notes: log.notes ?? [],
    chainMergeCommit: log.chainMergeCommit ?? null, finalCommit: log.finalCommit ?? null, anchors: log.anchors ?? null,
    stats: { slices: extra.slices ?? null, reworkRounds: log.reworkRounds, reviewSessions: log.reviewSessions, minutes: minutes(new Date(log.startedAt), ctx.now()), costUsd: log.costUsd,
      costs: costsByKind(log.sessions, extra.workerSlices ?? 0), sessions: log.sessions ?? [] } }
}

function decisionsFor(worktree, id) {
  try { return worktree && existsSync(worktree) ? loadChainDecisionReport(worktree, id) : { maintenance: [], specAmbiguityResolutions: [], aiReviews: [] } } catch { return { maintenance: [], specAmbiguityResolutions: [], aiReviews: [] } }
}

function sliceInfo(worktree, id) {
  try {
    const plan = frontmatter(readFileSync(path.join(worktree, planRelative(id)), 'utf8'))
    const flags = new Set((plan.risk?.flags ?? []).map(String))
    return { slices: (plan.slices ?? []).length, workerSlices: (plan.slices ?? []).filter(item => ['agy', 'claude'].includes(item.executor)).length, flagsOf: sliceId => [...new Set([...flags, ...((plan.slices ?? []).find(item => item.id === sliceId)?.risk?.flags ?? []).map(String)])] }
  } catch { return { slices: null, workerSlices: 0, flagsOf: () => [] } }
}

function reworkCount(worktree, id) {
  try {
    const dir = path.join(worktree, '_bmad-output/implementation-artifacts/receipts', storyToken(id))
    return readdirSync(dir).filter(name => /-rework-attempt-\d+\.json$/.test(name)).length
  } catch { return 0 }
}

// What the earlier runs of this chain recorded for a Story, from their report.json; unreadable or foreign files are skipped.
function earlierStats(root, chainId, runId, storyId) {
  const directory = path.join(root, STATE_DIR)
  let names = []
  try { names = readdirSync(directory).sort() } catch { return [] }
  return names.filter(name => name !== runId).flatMap(name => {
    try {
      const report = JSON.parse(readFileSync(path.join(directory, name, 'report.json'), 'utf8'))
      if (report.kind !== 'chain' || report.chainId !== chainId) return []
      return report.stories.filter(item => item.id === storyId && Number.isFinite(item.stats?.minutes)).map(item => item.stats)
    } catch { return [] }
  })
}

// Totals over several runs. Rework rounds are counted from the Story's receipts, so each run already holds the running
// total and they are not added up.
function chainTotals(runs) {
  const sum = key => runs.reduce((total, item) => total + (Number(item[key]) || 0), 0)
  return { runs: runs.length, slices: runs.findLast(item => item.slices !== null && item.slices !== undefined)?.slices ?? null,
    reworkRounds: Math.max(0, ...runs.map(item => Number(item.reworkRounds) || 0)), reviewSessions: sum('reviewSessions'), minutes: sum('minutes'),
    costUsd: Math.round(sum('costUsd') * 10000) / 10000 }
}

const renderTotals = t => `chain total over ${t.runs} run(s): slices ${t.slices ?? '?'}, rework rounds ${t.reworkRounds}, review sessions ${t.reviewSessions}, minutes ${t.minutes}, known cost USD ${t.costUsd}`
const finishedEarlier = story => story.previousRun === true || story.outcome === 'DONE'

function renderStats(story) {
  const s = story.stats
  if (finishedEarlier(story)) {
    const total = story.chainStats
    return `finished in an earlier run; ${total ? renderTotals({ ...total, slices: s?.slices ?? total.slices }) : `slices ${s?.slices ?? '?'}, no earlier run report found`}`
  }
  const own = `slices ${s?.slices ?? '?'}, rework rounds ${s?.reworkRounds ?? 0}, review sessions ${s?.reviewSessions ?? 0}, minutes ${s?.minutes ?? 0}, ${renderCosts(s)}`
  return story.chainStats ? `${own}; ${renderTotals(story.chainStats)}` : own
}

function renderCosts(s) {
  const c = s?.costs
  if (!c) return `cost ${s?.costUsd ? `USD ${s.costUsd} (no per-kind data)` : 'not recorded'}`
  const part = (name, k) => `${name} USD ${k.usd}${k.unknownSessions ? ` (${k.unknownSessions} session(s) without a cost)` : ''}`
  const worker = c.worker.status === 'UNKNOWN' ? `worker UNKNOWN (${c.worker.slices} slice(s): ${c.worker.reason})` : 'worker none'
  return `cost: ${part('child', c.child)}, ${part('reviewer', c.reviewer)}, ${worker}, known total USD ${s.costUsd ?? 0}`
}

export function renderChainReport(report) {
  const count = outcome => report.stories.filter(item => item.outcome === outcome).length
  const lines = [`# Chain ${report.chainId ?? '?'} run ${report.startedAt.slice(0, 10)}: ${report.stories.length} Stories: ${count('PROVISIONAL_DONE')} PROVISIONAL_DONE, ${count('PARKED')} PARKED, ${count('SKIPPED')} SKIPPED`, '',
    `Run ${report.runId}, started ${report.startedAt}, finished ${report.finishedAt}.`, '']
  if (report.runStop) lines.push('## Run stopped', '', `- ${report.runStop.join(', ')}`, ...(report.hints ?? []).map(hint => `- ${hint}`), '')
  lines.push('## Ready for your Human Gate', '')
  const ready = report.stories.filter(item => item.outcome === 'PROVISIONAL_DONE')
  if (!ready.length) lines.push('Nothing yet.', '')
  for (const story of ready) {
    lines.push(`### Story ${story.id}`, '', `- Chain merge commit: ${story.chainMergeCommit}`, `- Final commit of the Story branch: ${story.finalCommit}`)
    const approved = (story.decisions?.aiReviews ?? []).filter(item => item.judgment === 'APPROVE')
    lines.push(`- AI-approved slices: ${approved.length ? approved.map(item => `${item.slice_id} (model ${item.model}, session ${item.session_id}, flags: ${(story.flags?.[item.slice_id] ?? []).join(',') || 'none'}, receipt ${item.receipt})`).join('; ') : 'none'}`, '')
  }
  lines.push('## Decisions the agents made', '')
  let any = false
  for (const story of report.stories) {
    const d = story.decisions
    if (!d || !(d.aiReviews.length || d.maintenance.length || d.specAmbiguityResolutions.length)) continue
    any = true
    lines.push(`### Story ${story.id}`, '')
    for (const item of d.aiReviews) lines.push(`- AI review of slice ${item.slice_id} (attempt ${item.attempt_id}): ${item.judgment}; findings: ${item.findings.map(finding => `${finding.id}=${finding.class}`).join(', ') || 'none'}`)
    for (const item of d.maintenance) lines.push(`- Plan maintenance ${item.n}: ${item.reason} (paths added: ${item.paths_added.join(', ') || 'none'}; slices: ${item.slices_changed.join(', ') || 'none'}; executors: ${item.executors_changed.map(change => `${change.slice} ${change.from}->${change.to}`).join(', ') || 'none'})`)
    for (const item of d.specAmbiguityResolutions) lines.push(`- SPEC_AMBIGUITY ${item.finding_id} in slice ${item.slice_id}: ${item.resolution.decision} (${item.resolution.rationale})`)
    lines.push('')
  }
  if (!any) lines.push('None.', '')
  lines.push('## Needs you', '')
  const needs = report.stories.filter(item => ['PARKED', 'SKIPPED', 'UNFINISHED', 'RUN_STOP'].includes(item.outcome))
  if (!needs.length) lines.push('Nothing.', '')
  for (const story of needs) {
    lines.push(`### Story ${story.id}: ${story.outcome}`, '', `- Reasons: ${(story.stop?.reasons ?? []).join(', ') || 'none'}`)
    if (story.stop?.detail) lines.push(`- Detail: ${story.stop.detail}`)
    if (story.stop?.blocker) lines.push(`- Blocked by: ${story.stop.blocker}`)
    if (story.stop?.dirty?.length) lines.push(`- Uncommitted in the worktree: ${story.stop.dirty.join(' | ')}`)
    if (story.stop?.ownerAction) lines.push(`- What to do: ${story.stop.ownerAction}`)
    if (story.worktree) lines.push(`- Worktree: ${story.worktree}`)
    lines.push('')
  }
  lines.push('## Run events', '')
  if (!report.events.length) lines.push('None.')
  for (const event of report.events) lines.push(`- ${event.at} ${event.kind}${event.story ? ` (Story ${event.story})` : ''}${event.detail ? `: ${event.detail}` : ''}${event.waitMinutes !== undefined ? `: waited ${event.waitMinutes} min${event.resetAt ? `, reset ${event.resetAt}` : ''}` : ''}${event.stale?.length ? `: still stale ${event.stale.join(', ')}` : ''}`)
  lines.push('', '## Stats', '')
  for (const story of report.stories) lines.push(`- Story ${story.id} (${story.outcome}): ${renderStats(story)}`)
  return `${lines.join('\n')}\n`
}

// ---------- run ----------

export function runChain(ctx) {
  const runId = ctx.now().toISOString().replace(/[:.]/g, '-')
  const runDir = path.join(ctx.root, STATE_DIR, runId)
  mkdirSync(runDir, { recursive: true })
  ctx.sleep ??= blockingSleep
  ctx.chainMaxActions ??= Math.max(ctx.maxActions, 80)
  const { chainBranch } = getBranching(ctx)
  const report = { kind: 'chain', runId, chainId: null, startedAt: ctx.now().toISOString(), finishedAt: null, summary: '', runStop: null, hints: [], stories: [], events: [] }
  const run = { dir: runDir, counter: 0, events: report.events, report }
  ctx.viewEvents = report.events
  const finish = () => {
    report.finishedAt = ctx.now().toISOString()
    const count = outcome => report.stories.filter(item => item.outcome === outcome).length
    report.summary = `${report.stories.length} Stories: ${count('PROVISIONAL_DONE')} PROVISIONAL_DONE, ${count('PARKED')} PARKED, ${count('SKIPPED')} SKIPPED${report.runStop ? ', run stopped early' : ''}.`
    report.chainTip = ctx.chain?.tip ?? null
    for (const story of report.chainId ? report.stories : []) {
      const earlier = earlierStats(ctx.root, report.chainId, runId, story.id)
      if (!earlier.length) continue
      story.chainStats = chainTotals(finishedEarlier(story) || !Number.isFinite(story.stats?.minutes) ? earlier : [...earlier, story.stats])
    }
    writeJson(path.join(runDir, 'report.json'), report)
    writeFileSync(path.join(runDir, 'report.md'), renderChainReport(report))
    return { status: report.runStop ? 'RUN_STOPPED' : 'DONE', report: path.join(runDir, 'report.md') }
  }
  const stop = (...reasons) => { report.runStop = reasons; report.events.push({ at: ctx.now().toISOString(), kind: 'RUN_STOP', detail: reasons.join(', ') }); return finish() }

  if (!chainBranch) return stop('CHAIN_BRANCH_NOT_CONFIGURED')
  ctx.chain = { branch: chainBranch, root: null, tip: null, authBlob: null, revBlob: null, id: null }
  ctx.stories = []
  const reasons = preflight(ctx)
  if (reasons.length) return stop(...reasons)
  const root = chainWorktree(ctx)
  if (!root) return stop('CHAIN_WORKTREE_MISSING')
  ctx.chain.root = root
  if (gitOk(ctx, root, ['status', '--porcelain', '--untracked-files=all'])) return stop('CHAIN_WORKTREE_DIRTY')
  const loaded = loadChainAuthorization(root, 'HEAD', { exec: adapter(ctx) })
  if (loaded.status !== 'VALID') return stop(`CHAIN_AUTHORIZATION_${loaded.status}`, ...loaded.reasons)
  if (Date.parse(loaded.authorization.expires_at) <= ctx.now().getTime()) return stop('CHAIN_AUTHORIZATION_EXPIRED')
  ctx.chain.id = loaded.authorization.chain_id
  report.chainId = ctx.chain.id
  ctx.chain.tip = chainTip(ctx)
  ctx.chain.authBlob = ctx.chain.tip && authBlob(ctx, ctx.chain.tip)
  ctx.chain.revBlob = ctx.chain.tip && revocationsBlob(ctx, ctx.chain.tip)
  const registry = node(ctx, ctx.root, 'story-registry.mjs', ['status', '--json'])
  const claimed = new Map((registry.records ?? []).filter(record => record.chain).map(record => [record.storyId, record]))
  const resumable = new Map()
  for (const record of claimed.values()) ctx.stories.push(resumable.set(record.storyId, { id: record.storyId, worktree: record.worktree, generation: record.generation, session: record.lead?.sessionId ?? null, checks: [], maintenanceDone: new Set(), log: newLog(ctx, record.storyId) }).get(record.storyId))
  const state = { baseline: captureBaseline(ctx, ctx.stories), refs: otherRefs(ctx) }

  // Sync (§6): develop into chain; a conflict is never resolved by the driver.
  const { integrationBranch } = getBranching(ctx)
  const synced = gitRaw(ctx, root, ['merge', '--no-edit', integrationBranch])
  if (synced.status !== 0) {
    gitRaw(ctx, root, ['merge', '--abort'])
    report.events.push({ at: ctx.now().toISOString(), kind: 'CHAIN_SYNC_CONFLICT', detail: `merging ${integrationBranch} into ${chainBranch} conflicted and was aborted` })
    return stop('CHAIN_SYNC_CONFLICT')
  }
  const syncedTip = chainTip(ctx)
  report.events.push({ at: ctx.now().toISOString(), kind: 'SYNC', detail: syncedTip === ctx.chain.tip ? `${chainBranch} already contains ${integrationBranch}` : `merged ${integrationBranch} into ${chainBranch}` })
  const syncedAuth = syncedTip && authBlob(ctx, syncedTip)
  if (syncedAuth !== ctx.chain.authBlob) return stop('CHAIN_AUTHORIZATION_CHANGED')
  if ((syncedTip && revocationsBlob(ctx, syncedTip)) !== ctx.chain.revBlob) return stop('CHAIN_REVOCATIONS_CHANGED')
  ctx.chain.tip = syncedTip
  // From here on every kernel command runs the chain worktree's scripts, which now contain the newest integration branch.
  ctx.chain.kernelReady = true

  const pending = honourLimitPause(ctx, report)
  if (pending) return stop(...pending)
  const session = `overnight-chain-${runId}`
  for (const entry of loaded.authorization.stories) {
    if (ctx.now() >= ctx.deadline) { report.events.push({ at: ctx.now().toISOString(), kind: 'DEADLINE', detail: `stopped before Story ${entry.id}` }); break }
    if (wholeChainRevoked(ctx)) return stop('CHAIN_REVOKED')
    const planFile = path.join(root, planRelative(entry.id))
    if (!existsSync(planFile)) { report.stories.push({ id: entry.id, outcome: 'SKIPPED', stop: { kind: 'SKIPPED', reasons: ['PLAN_MISSING'], blocker: 'PLAN_MISSING' }, stats: {} }); continue }
    const plan = frontmatter(readFileSync(planFile, 'utf8'))
    if (sprintState(root, plan.sprint_key) === 'done') { report.stories.push({ id: entry.id, outcome: 'DONE', stop: { kind: 'DONE', reasons: [] }, stats: {} }); continue }
    const earlier = readProvisionalRecord(ctx.root, entry.id, { exec: adapter(ctx) })
    if (earlier && earlier.chain_id === ctx.chain.id) {
      const worktree = findStoryWorktree(ctx, ctx.root, entry.id)?.worktree
      report.stories.push({ id: entry.id, outcome: 'PROVISIONAL_DONE', previousRun: true, chainMergeCommit: earlier.chain_merge_commit, finalCommit: earlier.story_final_commit, stop: { kind: 'PROVISIONAL_DONE', reasons: [] },
        decisions: decisionsFor(worktree, entry.id), stats: { slices: worktree ? sliceInfo(worktree, entry.id).slices : null } })
      continue
    }
    let story, log
    const existing = claimed.get(entry.id)
    if (existing) {
      story = resumable.get(entry.id)
      const planNow = frontmatter(readFileSync(path.join(story.worktree, planRelative(entry.id)), 'utf8'))
      const notStarted = planNow.next_action?.kind === 'start_story' ? readyStory(ctx, story, planNow) : null
      rebaseline(ctx, state)
      if (notStarted) { story.log.stop = { kind: 'PARKED', reasons: notStarted, ownerAction: ownerAction(ctx, story, { reasons: notStarted }) }; log = story.log; story = null }
    } else {
      const blocker = dependencyBlocker(ctx, run, plan)
      if (blocker) {
        report.stories.push({ id: entry.id, outcome: 'SKIPPED', stop: { kind: 'SKIPPED', reasons: [blocker], blocker, ownerAction: `Resolve the blocking Story first (${blocker}); Story ${entry.id} runs in the next chain run.` }, stats: {} })
        continue
      }
      const started = startStory(ctx, run, entry, session, state)
      story = started.story
      log = started.log ?? story?.log
      if (!story) { report.stories.push({ ...storyEntry(ctx, log), worktree: log.stop?.worktree }); continue }
    }
    if (story) storyLoop(ctx, run, story, state)
    log = story?.log ?? log
    const info = story ? sliceInfo(story.worktree, story.id) : { slices: null, workerSlices: 0, flagsOf: () => [] }
    const decisions = decisionsFor(story?.worktree, entry.id)
    log.reworkRounds = Math.max(log.reworkRounds, story ? reworkCount(story.worktree, story.id) : 0)
    report.stories.push({ ...storyEntry(ctx, log, { slices: info.slices, workerSlices: info.workerSlices }), worktree: story?.worktree ?? null, generation: story?.generation ?? null, decisions,
      flags: Object.fromEntries([...new Set([...decisions.aiReviews.map(item => item.slice_id), ...Object.keys(log.unexplained ?? {})])].map(slice => [slice, [...info.flagsOf(slice), ...(log.unexplained?.[slice] ?? []).map(id => `UNEXPLAINED_NEW_FINDING:${id}`)]])) })
    if (log.stop?.kind === 'RUN_STOP') { report.runStop = log.stop.reasons; report.stories.at(-1).outcome = 'RUN_STOP'; break }
    if (log.stop?.kind === 'DEADLINE') break
  }
  return finish()
}

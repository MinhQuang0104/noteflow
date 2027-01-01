import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { receiptDigest, validOwnerDecision, validateReviewPayload } from './check-artifact-contract.mjs'

// Durable AI review history (night chain, .agents/docs/v4-night-chain-design.md section 15). The kernel records only an
// APPROVE, so a CHANGES_REQUIRED verdict would be forgotten and the next fresh reviewer would start blind. The chain driver
// appends one entry per parsed AI verdict to <git-common-dir>/noteflow-v4-runs/ai-reviews/<story-id>.json; the reviewer
// reads the findings that are still open from it. The file is append-only: entries are never rewritten or dropped.

export const REVIEW_STATUSES = ['FIXED', 'STILL_PRESENT', 'NOT_APPLICABLE']
const OPEN_CLASSES = ['VALID', 'NEEDS_HUMAN_DECISION']

/** Absolute history file of a Story, or null when the git common directory is unavailable. */
export function reviewHistoryPath(worktree, storyId) {
  const result = spawnSync('git', ['-C', worktree, 'rev-parse', '--git-common-dir'], { encoding: 'utf8', windowsHide: true })
  if (result.status !== 0) return null
  return path.join(path.resolve(worktree, result.stdout.trim()), 'noteflow-v4-runs', 'ai-reviews', `${storyId}.json`)
}

/** Reads the history; a missing file is empty, an unreadable or malformed one throws (never overwrite it). */
export function readReviewHistory(file, storyId) {
  if (!existsSync(file)) return { schema_version: 1, story_id: storyId, entries: [] }
  const history = JSON.parse(readFileSync(file, 'utf8'))
  if (!history || typeof history !== 'object' || !Array.isArray(history.entries)) throw new Error('AI_REVIEW_HISTORY_INVALID')
  return history
}

/** Appends one entry atomically (temp file + rename) and refuses any write that would shrink the entry list. */
export function appendReviewEntry(file, storyId, entry) {
  const history = readReviewHistory(file, storyId)
  const next = { ...history, entries: [...history.entries, { seq: history.entries.length + 1, ...entry }] }
  mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`)
  try { renameSync(temp, file) } catch (error) { rmSync(temp, { force: true }); throw error }
  return next.entries.length
}

/** Stable id of a finding in the history: unique across runs, as a fresh reviewer numbers its findings F-1 again. */
export const findingUid = (seq, id) => `R${seq}-${id}`

/** Entry of a driver result: one record per parsed verdict, findings given a history uid. */
export function buildReviewEntry({ runId, at, slice, verdict, reviewedCommit, findings, priorFindings, seq }) {
  return { run_id: runId, at, slice, verdict, reviewed_commit: reviewedCommit ?? null,
    findings: (findings ?? []).map(item => item.carried_from ? { ...item, uid: item.id } : { ...item, uid: findingUid(seq, item.id) }),
    prior_findings: priorFindings ?? [] }
}

const covers = (scope, file) => scope === file || file.startsWith(`${scope.replace(/\/+$/, '')}/`) || scope.startsWith(`${file.replace(/\/+$/, '')}/`)
const intersects = (left, right) => left.some(a => right.some(b => covers(a, b)))

/**
 * Earlier findings still open for a slice: VALID or NEEDS_HUMAN_DECISION findings of this Story that no later entry marked
 * FIXED, and that belong to the same slice or whose paths intersect the slice scope. Carried copies are skipped; their
 * original is the finding. `decided` are the uids the owner decided (see readOwnerDecisions): they are closed by the owner, not open.
 */
export function openFindings(history, { slice, scope = [], decided = [] }) {
  const fixed = new Set(decided)
  for (const entry of history.entries) for (const status of entry.prior_findings ?? []) if (status.status === 'FIXED') fixed.add(status.id)
  const open = []
  for (const entry of history.entries) {
    for (const finding of entry.findings ?? []) {
      if (finding.carried_from || !OPEN_CLASSES.includes(finding.class) || fixed.has(finding.uid)) continue
      if (entry.slice !== slice && !intersects(finding.paths ?? [], scope)) continue
      open.push({ id: finding.uid, class: finding.class, slice: entry.slice, summary: finding.summary, paths: finding.paths ?? [] })
    }
  }
  return open
}

/** Latest history entry of the slice that names a reviewed commit, or null. */
export function previousReview(history, slice) {
  return [...history.entries].reverse().find(entry => entry.slice === slice && entry.reviewed_commit) ?? null
}

/** Scope entries (files or directories) that hold none of the files changed since the previous review. */
export const unchangedScope = (scope, changedFiles) => scope.filter(entry => !changedFiles.some(file => covers(entry, file) || covers(file, entry)))

/**
 * Ids of NEW VALID or NEEDS_HUMAN_DECISION findings on code unchanged since the previous review that give no missed_reason.
 * Carried findings are not new. A finding without paths cannot be placed on unchanged code, so it is never unexplained.
 */
export function unexplainedNewFindings(findings, changedFiles) {
  if (!Array.isArray(changedFiles)) return []
  return (findings ?? []).filter(item => !item.carried_from && OPEN_CLASSES.includes(item.class) && Array.isArray(item.paths) && item.paths.length > 0 &&
    !item.paths.some(file => changedFiles.some(changed => covers(file, changed) || covers(changed, file))) &&
    !(typeof item.missed_reason === 'string' && item.missed_reason.trim())).map(item => item.id)
}

/**
 * Findings the owner decided, from the committed rework receipts of the Story (`<slice>-rework-attempt-<n>.json` written by the owner's
 * rework, `owner-payload.mjs rework` with findingsBy owner). The history file itself is never edited: an owner decision is evidence
 * of the commit, so a receipt counts only when its reviewer is `human`, its findings are valid and its digest matches.
 * Returns [{ id, slice, attempt, summary, paths, decision, rationale, receipt }], the latest decision of an id winning.
 */
export function readOwnerDecisions(worktree, storyId) {
  const relative = `_bmad-output/implementation-artifacts/receipts/story-${storyId.replace('.', '-')}`
  const directory = path.join(worktree, relative)
  if (!existsSync(directory)) return []
  const found = new Map()
  const names = readdirSync(directory).flatMap(name => { const match = /^(.+)-rework-attempt-(\d+)\.json$/.exec(name); return match ? [{ name, attempt: Number(match[2]) }] : [] })
  for (const { name, attempt } of names.sort((a, b) => a.attempt - b.attempt)) {
    let receipt
    try { receipt = JSON.parse(readFileSync(path.join(directory, name), 'utf8')) } catch { continue }
    if (!receipt || receipt.kind !== 'rework' || receipt.reviewer?.type !== 'human' || !Array.isArray(receipt.findings) ||
        receipt.findings_digest !== receiptDigest(receipt.findings)) continue
    if (validateReviewPayload({ judgment: 'CHANGES_REQUIRED', reviewer: receipt.reviewer, findings: receipt.findings }).length) continue
    for (const finding of receipt.findings) {
      if (finding.class !== 'NEEDS_HUMAN_DECISION' || !validOwnerDecision(finding.owner_decision)) continue
      found.set(finding.id, { id: finding.id, slice: receipt.slice_id, attempt, summary: finding.summary, paths: finding.paths,
        decision: finding.owner_decision.decision, rationale: finding.owner_decision.rationale, receipt: `${relative}/${name}` })
    }
  }
  return [...found.values()]
}

/** The owner decisions that concern a slice: its own, or on paths that intersect its scope. */
export const ownerDecisionsFor = (decisions, { slice, scope = [] }) => decisions.filter(item => item.slice === slice || intersects(item.paths ?? [], scope))

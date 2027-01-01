import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { frontmatter, validate as validateStoryPlan } from './check-story-plan.mjs'
import { inspectStory } from './check-artifact-contract.mjs'
import { declaredScope } from './story-scope.mjs'
import { storyChainCoverage, storyChainStart } from './v4-chain-authorization.mjs'

// Night chain Lead Plan maintenance (design: .agents/docs/v4-night-chain-design.md §5, NC-4, NC-10). The Lead of a
// chain-covered Story records every Plan maintenance commit as a structured record that is computed from the committed
// Plans, never from a caller-supplied diff. A change to product intent (the Story's normative digest, its acceptance
// criteria or docs/product/epics.md) is refused: product intent is BMAD-owned, so the Story parks.

export const EPICS_PATH = 'docs/product/epics.md'
const DIRECTORY = '_bmad-output/implementation-artifacts'
const STORY_ID = /^\d+\.\d+$/
const SHA = /^[0-9a-f]{40,64}$/
const HEX = /^[0-9a-f]{64}$/
const RECORD_KEYS = Object.freeze(['schema_version', 'story_id', 'chain_id', 'n', 'reason', 'before_plan_sha256', 'after_plan_sha256',
  'paths_added', 'paths_removed', 'slices_changed', 'executors_changed', 'recorded_at'])

const text = value => typeof value === 'string' && value.trim().length > 0
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const sha256 = value => createHash('sha256').update(value).digest('hex')
const refuse = (status, reason, extra = {}) => ({ status, reasons: [reason], ...extra })
const planStem = storyId => `story-${storyId.replace('.', '-')}-plan`
export const planPath = storyId => `${DIRECTORY}/${planStem(storyId)}.md`
export const maintenanceRecordPath = (storyId, n) => `${DIRECTORY}/${planStem(storyId)}-maintenance-${n}.json`
const recordPattern = storyId => new RegExp(`^${planStem(storyId)}-maintenance-([1-9]\\d*)\\.json$`)

function git(root, args) {
  const result = spawnSync('git', ['-C', root, '--no-optional-locks', ...args], { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 16 * 1024 * 1024 })
  return { status: result.status ?? 1, stdout: result.stdout ?? '' }
}

/** Contents of `relative` at `commit`, or null when the commit or the file does not exist. */
export function showAt(root, commit, relative) {
  const shown = git(root, ['show', `${commit}:${relative}`])
  return shown.status === 0 ? shown.stdout : null
}

const AUTHORITY_BLOCKS = Object.freeze(['human_approval', 'planning_approval', 'autopilot', 'readiness'])
const stableJson = value => JSON.stringify(value ?? null, (key, item) => isObject(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : 1)) : item)

const sliceExecutor = slice => slice?.executor ?? 'lead'
// Slice progress is not maintenance, so `status` is left out of the comparison.
const sliceShape = ({ status, ...rest }) => JSON.stringify(rest, (key, value) => isObject(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1)) : value)

/** Pure diff of two parsed Plans: the fields of a maintenance record that are computed, never supplied. */
export function diffPlans(before, after) {
  const scope = plan => { try { return declaredScope(plan) } catch { return [] } }
  const beforeScope = scope(before), afterScope = scope(after)
  const bySlice = plan => new Map((plan.slices ?? []).map(slice => [slice.id, slice]))
  const oldSlices = bySlice(before), newSlices = bySlice(after)
  const changed = new Set()
  for (const [id, slice] of newSlices) if (!oldSlices.has(id) || sliceShape(slice) !== sliceShape(oldSlices.get(id))) changed.add(id)
  for (const id of oldSlices.keys()) if (!newSlices.has(id)) changed.add(id)
  const common = [...newSlices.keys()].filter(id => oldSlices.has(id))
  const oldOrder = [...oldSlices.keys()].filter(id => newSlices.has(id))
  common.forEach((id, index) => { if (oldOrder[index] !== id) changed.add(id) })
  const executors = [...newSlices].filter(([id, slice]) => oldSlices.has(id) && sliceExecutor(oldSlices.get(id)) !== sliceExecutor(slice))
    .map(([slice, value]) => ({ slice, from: sliceExecutor(oldSlices.get(slice)), to: sliceExecutor(value) }))
  return { paths_added: afterScope.filter(entry => !beforeScope.includes(entry)), paths_removed: beforeScope.filter(entry => !afterScope.includes(entry)),
    slices_changed: [...changed].sort(), executors_changed: executors }
}

/**
 * Reasons an autopilot Story's maintenance is more than additive scope: a removed path, an executor change, or any slice
 * whose shape differs once its scope paths are ignored. Empty means the only change is paths added.
 */
export function scopeOnlyViolations(before, after) {
  const diff = diffPlans(before, after)
  const reasons = []
  if (diff.paths_removed.length) reasons.push('PATHS_REMOVED')
  if (diff.executors_changed.length) reasons.push('EXECUTOR_CHANGED')
  const stripScope = slice => sliceShape({ ...slice, scope: { ...(slice?.scope ?? {}), paths: [] } })
  const bySlice = plan => new Map((plan.slices ?? []).map(slice => [slice.id, slice]))
  const oldSlices = bySlice(before), newSlices = bySlice(after)
  for (const id of new Set([...oldSlices.keys(), ...newSlices.keys()])) {
    if (!oldSlices.has(id) || !newSlices.has(id) || stripScope(oldSlices.get(id)) !== stripScope(newSlices.get(id))) reasons.push(`SLICE_CHANGED:${id}`)
  }
  return reasons
}

function existingNumbers(root, storyId) {
  const directory = path.join(root, DIRECTORY)
  if (!existsSync(directory)) return []
  return readdirSync(directory).map(name => recordPattern(storyId).exec(name)?.[1]).filter(Boolean).map(Number)
}

/** Validates the shape of a stored record. Returns a list of reasons, empty when valid. */
export function validateMaintenanceRecord(record, storyId = null) {
  const reasons = []
  if (!isObject(record) || Object.keys(record).length !== RECORD_KEYS.length || RECORD_KEYS.some(key => !Object.hasOwn(record, key))) return ['MAINTENANCE_RECORD_SHAPE_INVALID']
  if (record.schema_version !== 1) reasons.push('MAINTENANCE_RECORD_SCHEMA_UNSUPPORTED')
  if (!STORY_ID.test(record.story_id ?? '') || (storyId && record.story_id !== storyId)) reasons.push('MAINTENANCE_RECORD_STORY_MISMATCH')
  if (!text(record.chain_id) || !text(record.reason) || !Number.isSafeInteger(record.n) || record.n < 1) reasons.push('MAINTENANCE_RECORD_FIELD_INVALID')
  if (!HEX.test(record.before_plan_sha256 ?? '') || !HEX.test(record.after_plan_sha256 ?? '')) reasons.push('MAINTENANCE_RECORD_DIGEST_INVALID')
  const list = value => Array.isArray(value) && value.every(text)
  if (!list(record.paths_added) || !list(record.paths_removed) || !list(record.slices_changed)) reasons.push('MAINTENANCE_RECORD_FIELD_INVALID')
  if (!Array.isArray(record.executors_changed) || record.executors_changed.some(item => !isObject(item) || !text(item.slice) || !text(item.from) || !text(item.to))) reasons.push('MAINTENANCE_RECORD_FIELD_INVALID')
  if (Number.isNaN(Date.parse(record.recorded_at))) reasons.push('MAINTENANCE_RECORD_FIELD_INVALID')
  return [...new Set(reasons)]
}

/**
 * Records one Plan maintenance commit of a chain-covered Story. `root` is the Story worktree; its HEAD Plan (committed,
 * clean) is the after-Plan and `beforeCommit` names the commit that holds the before-Plan. Refusals: CHAIN_NOT_COVERED,
 * PLAN_MAINTENANCE_CHANGES_PRODUCT_INTENT, PLAN_UNCOMMITTED, PLAN_INVALID, PLAN_MAINTENANCE_NO_CHANGE.
 */
export function recordPlanMaintenance(root, storyId, { reason, beforeCommit, now = new Date() } = {}) {
  try {
    if (!STORY_ID.test(storyId ?? '') || !text(reason) || !text(beforeCommit)) return refuse('INVALID', 'PLAN_MAINTENANCE_INPUT_INVALID')
    root = path.resolve(root)
    const start = storyChainStart(root, storyId)
    const before = git(root, ['rev-parse', '--verify', '--quiet', `${beforeCommit}^{commit}`]).stdout.trim()
    if (!SHA.test(before)) return refuse('INVALID', 'PLAN_MAINTENANCE_BEFORE_UNRESOLVED')
    const relative = planPath(storyId)
    if (git(root, ['status', '--porcelain', '--', relative]).stdout.trim()) return refuse('BLOCKED', 'PLAN_UNCOMMITTED')
    const beforeText = showAt(root, before, relative), afterText = showAt(root, 'HEAD', relative)
    if (beforeText === null || afterText === null) return refuse('BLOCKED', 'PLAN_MISSING')
    const beforePlan = frontmatter(beforeText), afterPlan = frontmatter(afterText)

    // A chain-covered Story is maintained against its chain base. A Story with an active Plan autopilot block (not
    // revoked) may record a scope-only change against its authorized head: no owner step remains for scope growth.
    const autopilot = afterPlan.autopilot
    const autopilotActive = isObject(autopilot) && autopilot.revoked === false && SHA.test(autopilot.authorized_head ?? '')
    if (!start && !autopilotActive) return refuse('BLOCKED', 'CHAIN_NOT_COVERED', { detail: ['CHAIN_NOT_STARTED'] })
    const baseCommit = start ? start.chainBaseCommit : autopilot.authorized_head

    // Product intent is BMAD-owned: the Story parks instead of the Lead widening it.
    if (beforePlan.story?.normative_digest !== afterPlan.story?.normative_digest) return refuse('BLOCKED', 'PLAN_MAINTENANCE_CHANGES_PRODUCT_INTENT', { detail: ['STORY_NORMATIVE_DIGEST_CHANGED'] })
    if (showAt(root, baseCommit, EPICS_PATH) !== showAt(root, 'HEAD', EPICS_PATH)) return refuse('BLOCKED', 'PLAN_MAINTENANCE_CHANGES_PRODUCT_INTENT', { detail: ['EPICS_CHANGED'] })
    const storyFile = afterPlan.story?.path
    const acs = commit => { const source = text(storyFile) ? showAt(root, commit, storyFile) : null; return source === null ? null : JSON.stringify(inspectStory(source).ac) }
    if (acs(baseCommit) !== acs('HEAD')) return refuse('BLOCKED', 'PLAN_MAINTENANCE_CHANGES_PRODUCT_INTENT', { detail: ['STORY_ACCEPTANCE_CRITERIA_CHANGED'] })

    // Authority blocks are owner evidence or kernel-owned state: maintenance may never rewrite them.
    const touched = AUTHORITY_BLOCKS.filter(key => stableJson(beforePlan[key]) !== stableJson(afterPlan[key]))
    if (touched.length) return refuse('BLOCKED', 'PLAN_MAINTENANCE_TOUCHES_AUTHORITY', { detail: touched })

    let coverage
    if (start) {
      coverage = storyChainCoverage(root, storyId, afterPlan.story?.normative_digest)
      if (!coverage.covered) return refuse('BLOCKED', 'CHAIN_NOT_COVERED', { detail: coverage.reasons })
    } else {
      const notScopeOnly = scopeOnlyViolations(beforePlan, afterPlan)
      if (notScopeOnly.length) return refuse('BLOCKED', 'PLAN_MAINTENANCE_NOT_SCOPE_ONLY', { detail: notScopeOnly })
      coverage = { chainId: `autopilot:${autopilot.authorized_head.slice(0, 12)}` }
    }
    const checked = validateStoryPlan(root, storyId)
    if (!checked.valid || checked.status !== 'READY') return refuse(checked.status === 'READY' ? 'INVALID' : checked.status, 'PLAN_INVALID', { detail: checked.reasons })
    if (sha256(beforeText) === sha256(afterText)) return refuse('NONE', 'PLAN_MAINTENANCE_NO_CHANGE')

    const n = Math.max(0, ...existingNumbers(root, storyId)) + 1
    const record = { schema_version: 1, story_id: storyId, chain_id: coverage.chainId, n, reason: reason.trim(),
      before_plan_sha256: sha256(beforeText), after_plan_sha256: sha256(afterText), ...diffPlans(beforePlan, afterPlan),
      recorded_at: (now instanceof Date ? now : new Date(now)).toISOString() }
    const file = path.join(root, maintenanceRecordPath(storyId, n))
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, { flag: 'wx' })
    return { status: 'APPLIED', reasons: [], record, path: maintenanceRecordPath(storyId, n) }
  } catch (error) { return refuse('ERROR', error.message) }
}

/**
 * Reads a maintenance record that is committed at the Story HEAD and identical in the working tree. Used by the scope
 * refresh, so an uncommitted or edited record never widens a claim.
 */
export function readCommittedMaintenanceRecord(root, storyId, relative) {
  if (typeof relative !== 'string' || !recordPattern(storyId).test(path.posix.basename(relative)) || path.posix.dirname(relative) !== DIRECTORY) return refuse('INVALID', 'MAINTENANCE_RECORD_PATH_INVALID')
  const committed = showAt(root, 'HEAD', relative)
  if (committed === null || git(root, ['status', '--porcelain', '--', relative]).stdout.trim()) return refuse('BLOCKED', 'MAINTENANCE_RECORD_UNCOMMITTED')
  let record
  try { record = JSON.parse(committed) } catch { return refuse('INVALID', 'MAINTENANCE_RECORD_JSON_INVALID') }
  const reasons = validateMaintenanceRecord(record, storyId)
  if (reasons.length) return { status: 'INVALID', reasons }
  if (maintenanceRecordPath(storyId, record.n) !== relative) return refuse('INVALID', 'MAINTENANCE_RECORD_PATH_INVALID')
  return { status: 'READY', reasons: [], record }
}

/**
 * Pure report data for C4: every Plan maintenance record, every SPEC_AMBIGUITY resolution and every ai_reviewer review.
 * `reviews` are parsed review receipts, optionally `{ path, receipt }`.
 */
export function chainDecisionReport({ maintenance = [], reviews = [] } = {}) {
  const items = reviews.map(item => isObject(item) && isObject(item.receipt) ? item : { path: null, receipt: item }).filter(item => isObject(item.receipt))
  const base = ({ path: file, receipt }) => ({ receipt: file, slice_id: receipt.slice_id ?? null, attempt_id: receipt.attempt_id ?? 1 })
  return {
    maintenance: [...maintenance].sort((a, b) => a.n - b.n),
    specAmbiguityResolutions: items.flatMap(item => (Array.isArray(item.receipt.findings) ? item.receipt.findings : [])
      .filter(finding => finding?.class === 'SPEC_AMBIGUITY' && isObject(finding.resolution))
      .map(finding => ({ ...base(item), finding_id: finding.id, summary: finding.summary, resolution: finding.resolution }))),
    aiReviews: items.filter(item => item.receipt.reviewer?.type === 'ai_reviewer').map(item => ({ ...base(item), judgment: item.receipt.judgment ?? null,
      model: item.receipt.reviewer.model, session_id: item.receipt.reviewer.session_id, prompt_digest: item.receipt.reviewer.prompt_digest,
      findings: (Array.isArray(item.receipt.findings) ? item.receipt.findings : []).map(finding => ({ id: finding?.id, class: finding?.class }))}))
  }
}

/** Reads the maintenance records and review receipts of a Story from `root` (working tree) and builds the report data. */
export function loadChainDecisionReport(root, storyId) {
  const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null } }
  const maintenance = existingNumbers(root, storyId).sort((a, b) => a - b)
    .map(n => readJson(path.join(root, maintenanceRecordPath(storyId, n)))).filter(record => record && !validateMaintenanceRecord(record, storyId).length)
  const directory = path.join(root, DIRECTORY, 'receipts', `story-${storyId.replace('.', '-')}`)
  // The first attempt is `<slice>-review.json`, a later one `<slice>-review-attempt-<n>.json`; ordered by slice, then attempt.
  const attempts = (existsSync(directory) ? readdirSync(directory) : []).flatMap(name => {
    const found = /^(.+)-review(?:-attempt-(\d+))?\.json$/.exec(name)
    return found ? [{ name, slice: found[1], attempt: Number(found[2] ?? 1) }] : []
  }).sort((a, b) => a.slice === b.slice ? a.attempt - b.attempt : a.slice < b.slice ? -1 : 1)
  const reviews = attempts
    .map(({ name }) => ({ path: `${DIRECTORY}/receipts/story-${storyId.replace('.', '-')}/${name}`, receipt: readJson(path.join(directory, name)) }))
  return chainDecisionReport({ maintenance, reviews })
}

const USAGE = 'USAGE: v4-plan-maintenance record <epic.story> --reason <text> --before <commit> | report <epic.story>'

function main(argv) {
  const [command, storyId, ...tail] = argv
  const root = path.resolve(git(process.cwd(), ['rev-parse', '--show-toplevel']).stdout.trim())
  if (command === 'report' && STORY_ID.test(storyId ?? '') && !tail.length) return { status: 'READY', reasons: [], report: loadChainDecisionReport(root, storyId) }
  if (command === 'record' && STORY_ID.test(storyId ?? '')) {
    const options = {}
    for (let index = 0; index < tail.length; index += 2) {
      const flag = tail[index], value = tail[index + 1]
      if (!text(value) || !['--reason', '--before'].includes(flag)) return refuse('INVALID', USAGE)
      if (flag === '--reason') options.reason = value
      else options.beforeCommit = value
    }
    return recordPlanMaintenance(root, storyId, options)
  }
  return refuse('INVALID', USAGE)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let result
  try { result = main(process.argv.slice(2)) } catch (error) { result = refuse('ERROR', error.message) }
  process.stdout.write(`${JSON.stringify(result)}\n`)
  process.exitCode = ['APPLIED', 'READY', 'NONE'].includes(result.status) ? 0 : 1
}

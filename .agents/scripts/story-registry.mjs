import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { frontmatter, validate as validateStoryPlan } from './check-story-plan.mjs'
import { pointerIdle, storyCheckoutState } from './v4-lifecycle-transaction.mjs'
import { autopilotStatus, exitCodeForStatus, extensionLedger, phaseBoundary, sessionEnvMismatch } from './v4-story-runner.mjs'
import { declaredScope, declaredResources, heldHotPaths, resourceConflicts, scopeConflicts } from './story-scope.mjs'
import { inspectCompletion } from './check-story-completion.mjs'
import { branchKind, loadBranching } from './branching.mjs'
import { classifyFinalizationRecovery } from './check-story-finalization.mjs'
import { loadChainCoverage, normalizeChainBudgets } from './v4-chain-authorization.mjs'
import { readCommittedMaintenanceRecord, showAt } from './v4-plan-maintenance.mjs'
import { createHash } from 'node:crypto'

const STORY_ID = /^\d+\.\d+$/
const SHA = /^[0-9a-f]{40,64}$/
export const REGISTRY_SCHEMA_VERSION = 2
export const RUN_STATES = new Set(['IMPLEMENTING', 'WAITING_WORKER', 'REVIEWING', 'WAITING_HUMAN', 'BLOCKED', 'INTEGRATING', 'PR_OPEN'])
const planRelative = storyId => `_bmad-output/implementation-artifacts/story-${storyId.replace('.', '-')}-plan.md`
const failure = (status, reason, extra = {}) => ({ status, reasons: [reason], ...extra })
const applied = record => ({ status: 'APPLIED', reasons: [], record })
const text = value => typeof value === 'string' && value.trim().length > 0
const validDetours = value => value === undefined || (Array.isArray(value) && value.every(item => text(item?.branch) &&
  Number.isSafeInteger(item.pr) && item.pr > 0 && timestamp(item.linkedAt)))
const validChain = value => value === undefined || (text(value?.chainId) && SHA.test(value.chainBaseCommit ?? ''))
const timestamp = value => text(value) && Number.isFinite(Date.parse(value))
// Phase-boundary fields (PB-1..PB-3) are optional, so earlier v2 records stay valid.
const validPhaseFields = record => (record.lead.boundary === undefined || record.lead.boundary === null || text(record.lead.boundary)) &&
  (record.lead.waiver === undefined || record.lead.waiver === 'story') &&
  (record.resumes === undefined || (Array.isArray(record.resumes) && record.resumes.every(item =>
    timestamp(item?.at) && text(item.boundary) && text(item.previousSession)))) &&
  (record.waivers === undefined || (Array.isArray(record.waivers) && record.waivers.every(item =>
    timestamp(item?.at) && text(item.boundary) && text(item.session))))

function git(root, args) {
  const result = spawnSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10000 })
  if (result.error || result.status !== 0) throw new Error(`GIT_UNAVAILABLE:${args[0]}`)
  return result.stdout.trim()
}

export function comparableWorktree(value) {
  const normalized = path.resolve(value).replaceAll('\\', '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

export function registryPaths(root, storyId) {
  root = path.resolve(root)
  const top = path.resolve(git(root, ['rev-parse', '--show-toplevel']))
  if (comparableWorktree(top) !== comparableWorktree(root)) throw new Error('ROOT_NOT_TOPLEVEL')
  if (storyId !== undefined && !STORY_ID.test(storyId)) throw new Error('INVALID_STORY_ID')
  const common = path.resolve(root, git(root, ['rev-parse', '--git-common-dir']))
  const directory = path.join(common, 'noteflow-v4-runs')
  return { common, directory, stories: path.join(directory, 'stories'), aborted: path.join(directory, 'aborted'),
    ...(storyId === undefined ? {} : { record: path.join(directory, 'stories', `${storyId}.json`), lock: path.join(directory, `story-${storyId}.lock`) }) }
}

function validRecordV1(record, storyId) {
  return record && typeof record === 'object' && !Array.isArray(record) && record.schemaVersion === 1 &&
    STORY_ID.test(record.storyId ?? '') && record.storyId === storyId && Number.isSafeInteger(record.generation) && record.generation > 0 &&
    text(record.worktree) && path.isAbsolute(record.worktree) && typeof record.branch === 'string' && (record.controlPlaneCommit === undefined || SHA.test(record.controlPlaneCommit ?? '')) &&
    ['codex', 'claude'].includes(record.lead?.vendor) && text(record.lead?.sessionId) && timestamp(record.lead?.claimedAt) &&
    record.orca && typeof record.orca === 'object' && !Array.isArray(record.orca) &&
    ['runId', 'leadTerminal', 'agyTerminal'].every(key => record.orca[key] === null || text(record.orca[key])) &&
    RUN_STATES.has(record.state) && Array.isArray(record.declaredScope) && record.declaredScope.every(text) &&
    record.overlapOverride === null && timestamp(record.heartbeatAt) && SHA.test(record.planHead ?? '') &&
    (record.takeover === undefined || (timestamp(record.takeover?.at) && ['codex', 'claude'].includes(record.takeover?.previous?.vendor) &&
      text(record.takeover?.previous?.session) && Number.isSafeInteger(record.takeover?.previous?.generation) &&
      record.takeover.previous.generation > 0 && record.takeover.previous.generation < record.generation))
}

// Optional ledger written by heartbeat (V4 loosening P1); a record without it stays valid.
function validActivity(value) {
  return value === undefined || (Array.isArray(value) && value.every(item => item && typeof item === 'object' && timestamp(item.at) &&
    (item.slice === null || typeof item.slice === 'string') && Number.isFinite(item.ms) && item.ms >= 0))
}

// Optional Lead recovery record (V4 loosening P2): what the Lead did under the authorization, and the time it extended on a chain Story.
export const LEAD_ACTION_KINDS = Object.freeze(['REWORK', 'SCOPE_DERIVE', 'EXTEND', 'RESTART'])
const validLeadActions = value => value === undefined || (Array.isArray(value) && value.every(item => item && typeof item === 'object' && timestamp(item.at) &&
  LEAD_ACTION_KINDS.includes(item.kind) && Number.isSafeInteger(item.generation) && item.generation > 0 &&
  (item.detail === undefined || (item.detail && typeof item.detail === 'object' && !Array.isArray(item.detail)))))
const validTimeExtensions = value => value === undefined || (Array.isArray(value) && value.every(item => item && typeof item === 'object' &&
  text(item.slice_id) && Number.isInteger(item.minutes) && item.minutes >= 5 && item.minutes <= 240 && timestamp(item.granted_at)))

// Readers are version-specific: changing the writer must not change the old reader.
export const REGISTRY_READERS = Object.freeze({
  1: (record, storyId) => validRecordV1(record, storyId) ? record : null,
  2: (record, storyId) => validRecordV1({ ...record, schemaVersion: 1, overlapOverride: null }, storyId) &&
    record?.schemaVersion === 2 && (record.resources === undefined || (Array.isArray(record.resources) &&
      record.resources.every(text) && new Set(record.resources).size === record.resources.length)) &&
    validDetours(record.detours) && validPhaseFields(record) && validActivity(record.activity) && validLeadActions(record.leadActions) && validTimeExtensions(record.timeExtensions) && validChain(record.chain) && (record.overlapOverride === null ||
      (text(record.overlapOverride?.reason) && timestamp(record.overlapOverride?.at) &&
        Array.isArray(record.overlapOverride?.conflicts) && record.overlapOverride.conflicts.every(item =>
          STORY_ID.test(item.storyId ?? '') && Array.isArray(item.paths) && item.paths.every(text) &&
          (item.heldPaths === undefined || (Array.isArray(item.heldPaths) && item.heldPaths.every(text)))))) ? record : null
})

function validRecord(record, storyId) {
  return Object.hasOwn(REGISTRY_READERS, record?.schemaVersion) && Boolean(REGISTRY_READERS[record.schemaVersion](record, storyId))
}

export function readRegistryRecord(root, storyId) {
  try {
    const file = registryPaths(root, storyId).record
    if (!existsSync(file)) return failure('BLOCKED', 'REGISTRY_CLAIM_REQUIRED')
    let record
    try { record = JSON.parse(readFileSync(file, 'utf8')) } catch { return failure('INVALID', 'REGISTRY_RECORD_INVALID', { path: file }) }
    if (!record || typeof record !== 'object' || Array.isArray(record) || !Number.isSafeInteger(record.schemaVersion)) {
      return failure('INVALID', 'REGISTRY_RECORD_INVALID', { path: file })
    }
    if (!Object.hasOwn(REGISTRY_READERS, record.schemaVersion)) return failure('INVALID', 'REGISTRY_SCHEMA_UNSUPPORTED', { path: file })
    if (!REGISTRY_READERS[record.schemaVersion](record, storyId)) return failure('INVALID', 'REGISTRY_RECORD_INVALID', { path: file })
    return { status: 'READY', reasons: [], record }
  } catch (error) { return failure('ERROR', error.message) }
}

export function checkLeadGeneration(root, storyId, generation) {
  const loaded = readRegistryRecord(root, storyId)
  if (loaded.status !== 'READY') return loaded
  if (!Number.isSafeInteger(generation) || generation < 1) return failure('BLOCKED', 'REGISTRY_CLAIM_REQUIRED')
  if (loaded.record.generation !== generation) return failure('STALE', 'GENERATION_FENCED')
  if (comparableWorktree(loaded.record.worktree) !== comparableWorktree(root)) return failure('BLOCKED', 'REGISTRY_CLAIM_REQUIRED')
  return loaded
}

export function assertLeadGeneration(root, storyId, generation) {
  const result = checkLeadGeneration(root, storyId, generation)
  if (result.status !== 'READY') throw Object.assign(new Error(result.reasons[0]), { fenceStatus: result.status })
}

function atomicRecord(file, record) {
  const temporary = `${file}.${randomUUID()}.tmp`
  try { writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, { flag: 'wx' }); renameSync(temporary, file) }
  finally { if (existsSync(temporary)) unlinkSync(temporary) }
}

function withMutationLock(root, storyId, callback) {
  const locations = registryPaths(root, storyId)
  mkdirSync(locations.directory, { recursive: true })
  let owned = false
  try {
    try { writeFileSync(locations.lock, `${randomUUID()}\n`, { flag: 'wx' }); owned = true }
    catch (error) { if (error.code === 'EEXIST') return failure('CONFLICT', 'REGISTRY_MUTATION_LOCKED'); throw error }
    return callback(locations)
  } finally { if (owned) unlinkSync(locations.lock) }
}

function compareAndSwap(root, storyId, generation, change) {
  return withMutationLock(root, storyId, locations => {
    const loaded = readRegistryRecord(root, storyId)
    if (loaded.status !== 'READY') return loaded
    if (loaded.record.generation !== generation) return failure('STALE', 'GENERATION_FENCED')
    const result = change(loaded.record, locations)
    if (result.status !== 'APPLIED' || !result.record) return result
    const reread = readRegistryRecord(root, storyId)
    if (reread.status !== 'READY') return reread
    if (reread.record.generation !== generation) return failure('STALE', 'GENERATION_FENCED')
    atomicRecord(locations.record, result.record)
    const verified = readRegistryRecord(root, storyId)
    if (verified.status !== 'READY') return verified
    if (JSON.stringify(verified.record) !== JSON.stringify(result.record)) return failure('STALE', 'GENERATION_FENCED')
    return result
  })
}

// One short common-directory critical section covers checking every claim and
// creating the new record; per-Story locks alone cannot prevent cross-Story races.
function withClaimLock(locations, callback) {
  mkdirSync(locations.directory, { recursive: true })
  const lock = path.join(locations.directory, 'scope.lock'), deadline = Date.now() + 10000
  let owned = false
  try {
    while (!owned) {
      try { writeFileSync(lock, `${randomUUID()}\n`, { flag: 'wx' }); owned = true }
      catch (error) {
        if (error.code !== 'EEXIST') throw error
        if (Date.now() >= deadline) return failure('CONFLICT', 'REGISTRY_MUTATION_LOCKED')
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25)
      }
    }
    return callback()
  } finally { if (owned) unlinkSync(lock) }
}

export function activeRegistryRecords(root) {
  const locations = registryPaths(root), records = []
  for (const name of existsSync(locations.stories) ? readdirSync(locations.stories).filter(name => name.endsWith('.json')).sort() : []) {
    const loaded = readRegistryRecord(root, name.slice(0, -5))
    if (loaded.status !== 'READY') return loaded
    records.push(loaded.record)
  }
  return { status: 'READY', reasons: [], records }
}

/** --takeover is an explicit owner operation; heartbeat age never grants it. */
export function claimStory(root, storyId, options = {}) {
  try {
    if (!STORY_ID.test(storyId ?? '') || !['codex', 'claude'].includes(options.leadVendor) || !text(options.session) ||
        (options.allowOverlap !== undefined && (!text(options.allowOverlap) || options.takeover))) return failure('INVALID', 'CLAIM_INPUT_INVALID')
    if (options.takeover) {
      const loaded = readRegistryRecord(root, storyId)
      if (loaded.status !== 'READY') return loaded
      return compareAndSwap(root, storyId, loaded.record.generation, record => {
        if (!pointerIdle(record.worktree)) return failure('BLOCKED', 'V3_POINTER_NOT_IDLE')
        const checkout = storyCheckoutState(record.worktree, storyId)
        if (checkout.status !== 'READY') return checkout
        const checked = validateStoryPlan(record.worktree, storyId)
        if (!checked.valid || checked.status !== 'READY') return { status: checked.status, reasons: checked.reasons }
        const now = new Date().toISOString()
        // PB-2: the takeover session is fresh, so it starts at the current boundary.
        const boundary = phaseBoundary(frontmatter(readFileSync(path.join(record.worktree, planRelative(storyId)), 'utf8')))
        return applied({ ...record, generation: record.generation + 1,
          lead: { vendor: options.leadVendor, sessionId: options.session, claimedAt: now, boundary }, heartbeatAt: now,
          takeover: { previous: { vendor: record.lead.vendor, session: record.lead.sessionId, generation: record.generation }, at: now } })
      })
    }
    if (!text(options.worktree)) return failure('INVALID', 'WORKTREE_REQUIRED')
    const worktree = path.resolve(options.worktree)
    const locations = registryPaths(worktree, storyId)
    if (locations.common !== registryPaths(root, storyId).common) return failure('BLOCKED', 'WRONG_REPOSITORY')
    if (!pointerIdle(worktree)) return failure('BLOCKED', 'V3_POINTER_NOT_IDLE')
    const checkout = storyCheckoutState(worktree, storyId)
    if (checkout.status !== 'READY') return checkout
    const checked = validateStoryPlan(worktree, storyId)
    if (!checked.valid || checked.status !== 'READY') return { status: checked.status, reasons: checked.reasons }
    const plan = frontmatter(readFileSync(path.join(worktree, planRelative(storyId)), 'utf8'))
    const head = git(worktree, ['rev-parse', 'HEAD']), now = new Date().toISOString()
    // Chain mode (night chain): only a valid committed authorization at the commit the Story starts from may enable it.
    let chain
    if (options.chain) {
      const covered = loadChainCoverage(worktree, storyId, plan.story?.normative_digest, { chainBaseCommit: head })
      if (!covered.covered) return failure('BLOCKED', 'CHAIN_NOT_COVERED', { detail: covered.reasons })
      chain = { chainId: covered.chainId, chainBaseCommit: head }
    }
    const record = { schemaVersion: REGISTRY_SCHEMA_VERSION, storyId, generation: 1, worktree,
      branch: git(worktree, ['branch', '--show-current']), controlPlaneCommit: head,
      lead: { vendor: options.leadVendor, sessionId: options.session, claimedAt: now },
      orca: { runId: options.orcaRun ?? null, leadTerminal: options.leadTerminal ?? null, agyTerminal: options.agyTerminal ?? null },
      state: 'IMPLEMENTING', declaredScope: declaredScope(plan), resources: declaredResources(plan),
      overlapOverride: null, heartbeatAt: now, planHead: head, ...(chain ? { chain } : {}) }
    if (!validRecord(record, storyId)) return failure('INVALID', 'CLAIM_INPUT_INVALID')
    return withClaimLock(locations, () => {
      if (existsSync(locations.record)) {
        const holder = readRegistryRecord(root, storyId)
        return holder.status === 'READY' ? failure('CONFLICT', 'STORY_ALREADY_CLAIMED', { holder: holder.record }) : holder
      }
      const active = activeRegistryRecords(root)
      if (active.status !== 'READY') return active
      const resources = resourceConflicts(storyId, record.resources, active.records)
      if (resources.status !== 'READY') return resources
      const conflicts = scopeConflicts(storyId, record.declaredScope, active.records)
      if (text(options.allowOverlap)) record.overlapOverride = { reason: options.allowOverlap, at: now, conflicts: [] }
      if (conflicts.status !== 'READY') {
        if (!text(options.allowOverlap) || !['SCOPE_OVERLAP', 'HOT_PATH_CONFLICT'].includes(conflicts.reasons[0])) return conflicts
        record.overlapOverride = { reason: options.allowOverlap, at: now,
          conflicts: [...conflicts.conflicts, ...(conflicts.hotConflicts ?? [])] }
      }
      mkdirSync(locations.stories, { recursive: true })
      writeFileSync(locations.record, `${JSON.stringify(record, null, 2)}\n`, { flag: 'wx' })
      return applied(record)
    })
  } catch (error) { return failure(error.message === 'SCOPE_UNDECLARED' ? 'BLOCKED' : error.message === 'RESOURCES_INVALID' ? 'INVALID' : 'ERROR', error.message) }
}

/**
 * Re-derive declaredScope and resources from the claimed checkout's committed Plan. Keeps the generation (an autopilot authorization
 * stays bound to it) and refuses new paths or resources that another active claim holds.
 *
 * Without options this is the owner's additive call (SCOPE_REFRESH_NOT_ADDITIVE for a removal). `options.derive` (V4 loosening P2) is the
 * Lead's: it needs a valid, committed Plan and a Plan autopilot authorization or a covering chain authorization, no maintenance record
 * and no owner; it accepts additions and removals, and records a SCOPE_DERIVE Lead action.
 *
 * Night chain: `options.chainMaintenance` is the repo-relative path of a Lead Plan maintenance record (NC-4). It is allowed
 * only for a Story started in chain mode, the record must be committed at the Story HEAD and describe the current Plan,
 * and the new scope must equal the old scope plus the record's paths_added minus its paths_removed.
 */
export function refreshStoryScope(root, storyId, generation, options = {}) {
  try {
    if (!STORY_ID.test(storyId ?? '') || !Number.isSafeInteger(generation) || generation < 1) return failure('INVALID', 'REFRESH_INPUT_INVALID')
    const loaded = readRegistryRecord(root, storyId)
    if (loaded.status !== 'READY') return loaded
    return withClaimLock(registryPaths(root, storyId), () => compareAndSwap(root, storyId, generation, record => {
      if (!pointerIdle(record.worktree)) return failure('BLOCKED', 'V3_POINTER_NOT_IDLE')
      const checkout = storyCheckoutState(record.worktree, storyId)
      if (checkout.status !== 'READY') return checkout
      // Only a committed Plan may widen a claim; uncommitted edits never do.
      if (git(record.worktree, ['status', '--porcelain', '--', planRelative(storyId)])) return failure('BLOCKED', 'PLAN_UNCOMMITTED')
      const checked = validateStoryPlan(record.worktree, storyId)
      if (!checked.valid || checked.status !== 'READY') return { status: checked.status, reasons: checked.reasons }
      const plan = frontmatter(readFileSync(path.join(record.worktree, planRelative(storyId)), 'utf8'))
      const scope = declaredScope(plan), resources = declaredResources(plan), held = record.resources ?? []
      let maintenance = null
      if (options.derive === true) {
        const authorized = plan.autopilot ? plan.autopilot.revoked === false
          : Boolean(record.chain) && loadChainCoverage(record.worktree, storyId, plan.story?.normative_digest, { chainBaseCommit: record.chain.chainBaseCommit }).covered
        if (!authorized) return failure('BLOCKED', 'DERIVE_NOT_AUTHORIZED')
      } else if (options.chainMaintenance !== undefined) {
        if (!record.chain) return failure('BLOCKED', 'CHAIN_NOT_COVERED')
        const loaded = readCommittedMaintenanceRecord(record.worktree, storyId, options.chainMaintenance)
        if (loaded.status !== 'READY') return loaded
        maintenance = loaded.record
        const covered = loadChainCoverage(record.worktree, storyId, plan.story?.normative_digest, { chainBaseCommit: record.chain.chainBaseCommit })
        if (!covered.covered) return failure('BLOCKED', 'CHAIN_NOT_COVERED', { detail: covered.reasons })
        const committedPlan = showAt(record.worktree, 'HEAD', planRelative(storyId))
        if (maintenance.chain_id !== record.chain.chainId ||
            maintenance.after_plan_sha256 !== createHash('sha256').update(committedPlan ?? '').digest('hex')) return failure('BLOCKED', 'MAINTENANCE_RECORD_NOT_CURRENT')
        const expected = [...new Set([...record.declaredScope, ...maintenance.paths_added])].filter(entry => !maintenance.paths_removed.includes(entry)).sort()
        if (expected.length !== scope.length || expected.some((entry, index) => entry !== scope[index]) || held.some(name => !resources.includes(name))) {
          return failure('BLOCKED', 'SCOPE_REFRESH_NOT_MAINTENANCE_RECORD')
        }
      }
      if (options.derive !== true && options.chainMaintenance === undefined &&
          (record.declaredScope.some(entry => !scope.includes(entry)) || held.some(name => !resources.includes(name)))) {
        return failure('BLOCKED', 'SCOPE_REFRESH_NOT_ADDITIVE')
      }
      const addedPaths = scope.filter(entry => !record.declaredScope.includes(entry))
      const addedResources = resources.filter(name => !held.includes(name))
      const removedPaths = record.declaredScope.filter(entry => !scope.includes(entry))
      if (!addedPaths.length && !addedResources.length && !removedPaths.length) return failure('NONE', 'SCOPE_CURRENT')
      const active = activeRegistryRecords(root)
      if (active.status !== 'READY') return active
      const resourceResult = resourceConflicts(storyId, addedResources, active.records)
      if (resourceResult.status !== 'READY') return resourceResult
      if (addedPaths.length) {
        const conflicts = scopeConflicts(storyId, addedPaths, active.records)
        if (conflicts.status !== 'READY') return conflicts
      }
      const at = new Date().toISOString()
      const derived = options.derive === true
      const refresh = { at, by: derived ? 'derive' : maintenance ? 'chain-maintenance' : 'owner', planHead: git(record.worktree, ['rev-parse', 'HEAD']), addedPaths, addedResources,
        ...(maintenance ? { chainMaintenance: maintenance.n, removedPaths } : derived ? { removedPaths } : {}) }
      return applied({ ...record, declaredScope: scope, resources,
        scopeRefreshes: [...(Array.isArray(record.scopeRefreshes) ? record.scopeRefreshes : []), refresh],
        ...(derived ? { leadActions: [...(record.leadActions ?? []), { at, kind: 'SCOPE_DERIVE', generation: record.generation, detail: { addedPaths, removedPaths, addedResources } }] } : {}) })
    }))
  } catch (error) { return failure(error.message === 'SCOPE_UNDECLARED' ? 'BLOCKED' : error.message === 'RESOURCES_INVALID' ? 'INVALID' : 'ERROR', error.message) }
}

/**
 * V4 loosening P2: appends what the Lead did under the Story's authorization to `record.leadActions` (REWORK, SCOPE_DERIVE, EXTEND,
 * RESTART). EXTEND on a chain Story (no Plan `autopilot`) is also the grant itself: it is added to `record.timeExtensions`, which the
 * slice time window reads, and is refused past the owner ceiling of the chain entry (EXTENSION_CEILING_EXCEEDED). On a Plan-autopilot
 * Story the grant is the owner-operation `--extend-autopilot` in the Plan and this entry is only the record.
 */
export function recordLeadAction(root, storyId, generation, kind, detail = {}) {
  try {
    if (!STORY_ID.test(storyId ?? '') || !Number.isSafeInteger(generation) || generation < 1 || !LEAD_ACTION_KINDS.includes(kind) ||
        !detail || typeof detail !== 'object' || Array.isArray(detail)) return failure('INVALID', 'ACTION_INPUT_INVALID')
    return compareAndSwap(root, storyId, generation, record => {
      const at = new Date().toISOString()
      const entry = { at, kind, generation, detail }
      const next = { ...record, leadActions: [...(record.leadActions ?? []), entry] }
      if (kind === 'EXTEND') {
        if (!text(detail.slice) || !Number.isInteger(detail.minutes) || detail.minutes < 5 || detail.minutes > 240) return failure('INVALID', 'ACTION_INPUT_INVALID')
        const plan = frontmatter(readFileSync(path.join(record.worktree, planRelative(storyId)), 'utf8'))
        if (detail.slice !== plan.current_slice) return failure('BLOCKED', 'EXTENSION_SLICE_NOT_CURRENT')
        if (!plan.autopilot) {
          if (!record.chain) return failure('BLOCKED', 'EXTEND_NOT_AUTHORIZED')
          const covered = loadChainCoverage(record.worktree, storyId, plan.story?.normative_digest, { chainBaseCommit: record.chain.chainBaseCommit })
          if (!covered.covered) return failure('BLOCKED', 'CHAIN_NOT_COVERED', { detail: covered.reasons })
          const budgets = normalizeChainBudgets(covered.budgets, Array.isArray(plan.slices) ? plan.slices.length : 0)
          if (!budgets) return failure('BLOCKED', 'CHAIN_BUDGETS_INVALID')
          if (detail.minutes > extensionLedger({ budgets }, record, detail.slice).remaining) return failure('BLOCKED', 'EXTENSION_CEILING_EXCEEDED')
          next.timeExtensions = [...(record.timeExtensions ?? []), { slice_id: detail.slice, minutes: detail.minutes, granted_at: at }]
        }
      }
      return applied(next)
    })
  } catch (error) { return failure('ERROR', error.message) }
}

/**
 * Append-only link from a claimed Story to the work-branch PR that unblocks it
 * (Story Canvas SC-15). It stores no open or merged state: readers ask GitHub.
 */
export function linkDetour(root, storyId, generation, branch, pr) {
  try {
    if (!STORY_ID.test(storyId ?? '') || !Number.isSafeInteger(generation) || generation < 1 ||
        !Number.isSafeInteger(pr) || pr < 1) return failure('INVALID', 'DETOUR_INPUT_INVALID')
    const kind = branchKind(loadBranching(), branch).kind
    if (kind === 'invalid') return failure('INVALID', 'DETOUR_INPUT_INVALID')
    if (kind !== 'work') return failure('BLOCKED', 'DETOUR_BRANCH_NOT_ALLOWED')
    return compareAndSwap(root, storyId, generation, record => {
      const detours = record.detours ?? []
      if (detours.some(item => item.branch === branch && item.pr === pr)) return failure('NONE', 'DETOUR_ALREADY_LINKED', { record })
      if (detours.some(item => item.pr === pr)) return failure('CONFLICT', 'DETOUR_PR_LINKED_TO_OTHER_BRANCH')
      return applied({ ...record, detours: [...detours, { branch, pr, linkedAt: new Date().toISOString() }] })
    })
  } catch (error) { return failure('ERROR', error.message) }
}

/**
 * Night chain: a Story started in chain mode, finalized and merged into the chain becomes PROVISIONAL_DONE.
 * The claim and its resources are released; the durable record under provisional/ lets later Stories on the
 * same chain depend on it. sprint-status stays `review`; `done` still needs the human approval path.
 * `options.classify` exists for tests only.
 */
export function markProvisionalDone(root, storyId, generation, chainMergeCommit, options = {}) {
  try {
    if (!STORY_ID.test(storyId ?? '') || !Number.isSafeInteger(generation) || generation < 1 || !SHA.test(chainMergeCommit ?? '')) return failure('INVALID', 'PROVISIONAL_INPUT_INVALID')
    return withMutationLock(root, storyId, locations => {
      const loaded = readRegistryRecord(root, storyId)
      if (loaded.status !== 'READY') return loaded
      const record = loaded.record
      if (record.generation !== generation) return failure('STALE', 'GENERATION_FENCED')
      if (!record.chain) return failure('BLOCKED', 'NOT_STARTED_IN_CHAIN_MODE')
      if (!pointerIdle(record.worktree)) return failure('BLOCKED', 'V3_POINTER_NOT_IDLE')
      const checkout = storyCheckoutState(record.worktree, storyId)
      if (checkout.status !== 'READY') return checkout
      const storyFinalCommit = git(record.worktree, ['rev-parse', 'HEAD'])
      const finalization = (options.classify ?? classifyFinalizationRecovery)(record.worktree, storyId, storyFinalCommit)
      if (finalization.classification !== 'HUMAN_GATE_PENDING') return failure('BLOCKED', 'STORY_NOT_FINALIZED', { classification: finalization.classification })
      const contains = (ancestor, descendant) => spawnSync('git', ['--no-optional-locks', 'merge-base', '--is-ancestor', ancestor, descendant],
        { cwd: record.worktree, encoding: 'utf8', windowsHide: true, timeout: 10000 }).status === 0
      if (spawnSync('git', ['--no-optional-locks', 'cat-file', '-e', `${chainMergeCommit}^{commit}`], { cwd: record.worktree, windowsHide: true, timeout: 10000 }).status !== 0 ||
          !contains(storyFinalCommit, chainMergeCommit) || !contains(record.chain.chainBaseCommit, chainMergeCommit)) return failure('BLOCKED', 'CHAIN_MERGE_COMMIT_INVALID')
      // The merge must be on the chain branch itself, not on a side branch that merely contains the Story.
      const chainBranch = loadBranching().chainBranch
      const tip = chainBranch ? spawnSync('git', ['--no-optional-locks', 'rev-parse', '--verify', '--quiet', `refs/heads/${chainBranch}^{commit}`], { cwd: record.worktree, encoding: 'utf8', windowsHide: true, timeout: 10000 }) : null
      if (!tip || tip.status !== 0 || !contains(chainMergeCommit, tip.stdout.trim())) return failure('BLOCKED', 'CHAIN_MERGE_NOT_ON_CHAIN')
      mkdirSync(path.join(locations.directory, 'provisional'), { recursive: true })
      const provisional = { schemaVersion: 1, storyId, state: 'PROVISIONAL_DONE', chain_id: record.chain.chainId, chainBaseCommit: record.chain.chainBaseCommit,
        chain_merge_commit: chainMergeCommit, story_final_commit: storyFinalCommit, branch: record.branch, markedAt: new Date().toISOString(),
        // The morning Human Gate has no claim: owner-payload finds the checkout and its pin here.
        worktree: record.worktree, controlPlaneCommit: record.controlPlaneCommit }
      atomicRecord(path.join(locations.directory, 'provisional', `${storyId}.json`), provisional)
      unlinkSync(locations.record)
      if (existsSync(locations.record)) return failure('STALE', 'GENERATION_FENCED')
      return { status: 'APPLIED', reasons: [], storyId, state: 'PROVISIONAL_DONE', record: provisional }
    })
  } catch (error) { return failure('ERROR', error.message) }
}

function currentBoundary(record, storyId) {
  if (!pointerIdle(record.worktree)) return failure('BLOCKED', 'V3_POINTER_NOT_IDLE')
  const plan = frontmatter(readFileSync(path.join(record.worktree, planRelative(storyId)), 'utf8'))
  return { status: 'READY', plan, boundary: phaseBoundary(plan) }
}

/**
 * PB-2: a fresh session of the same Lead vendor rebinds the claim at a phase
 * boundary. Same generation, same vendor; the Lead may run it. Anything else
 * (vendor switch, crash, context threshold) stays an owner takeover.
 */
export function resumeStory(root, storyId, generation, session) {
  try {
    if (!STORY_ID.test(storyId ?? '') || !Number.isSafeInteger(generation) || generation < 1 || !text(session)) return failure('INVALID', 'RESUME_INPUT_INVALID')
    return compareAndSwap(root, storyId, generation, record => {
      const current = currentBoundary(record, storyId)
      if (current.status !== 'READY') return current
      if (!current.boundary) return failure('BLOCKED', 'RESUME_NOT_AT_BOUNDARY')
      const used = [record.lead.sessionId, record.takeover?.previous?.session, ...(record.resumes ?? []).map(item => item.previousSession)]
      if (used.includes(session)) return failure('INVALID', 'RESUME_SESSION_NOT_FRESH')
      const now = new Date().toISOString()
      return applied({ ...record, lead: { vendor: record.lead.vendor, sessionId: session, claimedAt: now, boundary: current.boundary },
        heartbeatAt: now, resumes: [...(record.resumes ?? []), { at: now, boundary: current.boundary, previousSession: record.lead.sessionId }] })
    })
  } catch (error) { return failure('ERROR', error.message) }
}

/**
 * PB-3, owner-only like --extend-autopilot: lets the current Lead session pass
 * one boundary (consumed once the session reaches the next one), or every
 * boundary of a LOW-risk Story (`"boundary":"story"`). Not fenced.
 */
export function allowSameSession(root, storyId, waiver) {
  try {
    if (!STORY_ID.test(storyId ?? '') || !waiver || typeof waiver !== 'object' || Array.isArray(waiver) ||
        Object.keys(waiver).length !== 3 || waiver.action !== 'allow_same_session' || waiver.story_id !== storyId ||
        !text(waiver.boundary)) return failure('INVALID', 'WAIVER_INPUT_INVALID')
    const loaded = readRegistryRecord(root, storyId)
    if (loaded.status !== 'READY') return loaded
    return compareAndSwap(root, storyId, loaded.record.generation, record => {
      const current = currentBoundary(record, storyId)
      if (current.status !== 'READY') return current
      const lead = { ...record.lead }
      if (waiver.boundary === 'story') {
        if (current.plan.risk?.level !== 'LOW') return failure('BLOCKED', 'WAIVER_STORY_REQUIRES_LOW_RISK')
        lead.waiver = 'story'
      } else {
        if (waiver.boundary !== current.boundary) return failure('BLOCKED', 'WAIVER_BOUNDARY_NOT_CURRENT', { boundary: current.boundary })
        lead.boundary = current.boundary
      }
      return applied({ ...record, lead,
        waivers: [...(record.waivers ?? []), { at: new Date().toISOString(), boundary: waiver.boundary, session: record.lead.sessionId }] })
    })
  } catch (error) { return failure('ERROR', error.message) }
}

// V4 loosening P1: the activity ledger behind the slice time budget. A heartbeat adds the minutes the Story was actually worked.
const ACTIVE_STATES = new Set(['IMPLEMENTING', 'WAITING_WORKER', 'REVIEWING', 'INTEGRATING'])
export const ACTIVITY_KEEP = 200
export const ACTIVE_MS_CAP = 4 * 60 * 60 * 1000
export const IDLE_GAP_CAP_MS = 15 * 60 * 1000

function currentSliceOf(record) {
  try { return frontmatter(readFileSync(path.join(record.worktree, planRelative(record.storyId)), 'utf8')).current_slice ?? null } catch { return null }
}

/**
 * `options.activeMs` (the driver's measured child duration, capped at 4 h) or, without it, the gap since the last heartbeat (capped at
 * 15 min) when the previous state was a working one, is appended to `record.activity` as `{ at, slice, ms }`. BLOCKED, WAITING_HUMAN
 * and PR_OPEN add nothing; the ledger keeps the last 200 entries.
 */
export function heartbeatStory(root, storyId, generation, state, options = {}) {
  try {
    if (!Number.isSafeInteger(generation) || generation < 1 || !RUN_STATES.has(state)) return failure('INVALID', 'HEARTBEAT_INPUT_INVALID')
    const { activeMs, slice } = options
    if (activeMs !== undefined && (!Number.isFinite(activeMs) || activeMs < 0)) return failure('INVALID', 'HEARTBEAT_INPUT_INVALID')
    return compareAndSwap(root, storyId, generation, record => {
      const now = Date.now()
      const measured = activeMs !== undefined ? Math.min(Math.round(activeMs), ACTIVE_MS_CAP)
        : ACTIVE_STATES.has(record.state) && ACTIVE_STATES.has(state) ? Math.min(Math.max(0, now - Date.parse(record.heartbeatAt)), IDLE_GAP_CAP_MS) : 0
      const next = { ...record, state, heartbeatAt: new Date(now).toISOString() }
      if (measured > 0) next.activity = [...(record.activity ?? []), { at: next.heartbeatAt, slice: slice ?? currentSliceOf(record), ms: measured }].slice(-ACTIVITY_KEEP)
      return applied(next)
    })
  } catch (error) { return failure('ERROR', error.message) }
}

/** Active minutes recorded for `sliceId` since `sinceMs` (epoch ms, default all of it). A record with no ledger counts 0. */
export function activeMinutes(record, sliceId, sinceMs = 0) {
  const total = (Array.isArray(record?.activity) ? record.activity : [])
    .filter(item => item?.slice === sliceId && Number.isFinite(item.ms) && Date.parse(item.at) >= sinceMs).reduce((sum, item) => sum + item.ms, 0)
  return total / 60000
}

/** --orphaned is owner-only; abort changes no worktree files. */
export function releaseStory(root, storyId, generation, disposition) {
  try {
    if (!Number.isSafeInteger(generation) || generation < 1 || !['merged', 'abort', 'orphaned'].includes(disposition)) return failure('INVALID', 'RELEASE_INPUT_INVALID')
    return withMutationLock(root, storyId, locations => {
      const loaded = readRegistryRecord(root, storyId)
      if (loaded.status !== 'READY') return loaded
      if (loaded.record.generation !== generation) return failure('STALE', 'GENERATION_FENCED')
      if (disposition === 'orphaned' && existsSync(loaded.record.worktree)) return failure('BLOCKED', 'WORKTREE_NOT_ORPHANED')
      const reread = readRegistryRecord(root, storyId)
      if (reread.status !== 'READY') return reread
      if (reread.record.generation !== generation) return failure('STALE', 'GENERATION_FENCED')
      if (disposition === 'abort') {
        mkdirSync(locations.aborted, { recursive: true })
        renameSync(locations.record, path.join(locations.aborted, `${storyId}-${generation}-${randomUUID()}.json`))
      } else unlinkSync(locations.record)
      if (existsSync(locations.record)) return failure('STALE', 'GENERATION_FENCED')
      return { status: 'APPLIED', reasons: [], storyId, disposition }
    })
  } catch (error) { return failure('ERROR', error.message) }
}

export function registryStatus(root, now = Date.now()) {
  try {
    const locations = registryPaths(root)
    if (!existsSync(locations.stories)) return { status: 'READY', reasons: [], records: [] }
    const records = []
    for (const name of readdirSync(locations.stories).sort()) {
      if (!name.endsWith('.json')) continue
      const loaded = readRegistryRecord(root, name.slice(0, -5))
      if (loaded.status !== 'READY') return { ...loaded, records }
      const record = loaded.record, flags = []
      let plan = null
      if (existsSync(record.worktree)) {
        try { plan = frontmatter(readFileSync(path.join(record.worktree, planRelative(record.storyId)), 'utf8')) } catch { /* dashboard retains the record */ }
      }
      const minutes = plan?.autopilot?.budgets?.max_minutes_per_slice ?? 60
      if (now - Date.parse(record.heartbeatAt) > minutes * 60000) flags.push('STALE?')
      if (!existsSync(record.worktree)) flags.push('ORPHANED')
      let stop = null
      if (plan?.autopilot && plan.autopilot.revoked === false) {
        stop = autopilotStatus(record.worktree, record.storyId, git(record.worktree, ['rev-parse', 'HEAD']), record.generation, record.lead.sessionId)
      }
      if (record.state === 'WAITING_HUMAN' || stop?.status === 'STOP') flags.push('WAITING_OWNER')
      let integrationStatus = record.state === 'INTEGRATING' ? 'INTEGRATING' : (record.state === 'PR_OPEN' ? 'PR_OPEN' : null)
      let integrationPaths = []
      let prNumber = null, prUrl = null
      const marker = path.join(locations.directory, 'integration', `${record.storyId}.json`)
      if (record.state === 'PR_OPEN' && existsSync(marker)) {
        try {
          const attempt = JSON.parse(readFileSync(marker, 'utf8'))
          if (attempt.storyId === record.storyId && attempt.generation === record.generation) {
            if (attempt.prNumber !== undefined) prNumber = attempt.prNumber
            if (attempt.prUrl !== undefined) prUrl = attempt.prUrl
          }
        } catch { /* an unreadable attempt cannot grant integration readiness */ }
      }
      if (!integrationStatus && record.state === 'BLOCKED' && existsSync(marker)) {
        try {
          const attempt = JSON.parse(readFileSync(marker, 'utf8'))
          if (attempt.storyId === record.storyId && attempt.generation === record.generation && attempt.status === 'MERGE_CONFLICT') {
            integrationStatus = 'MERGE_CONFLICT'
            integrationPaths = Array.isArray(attempt.paths) ? attempt.paths : []
          }
        } catch { /* an unreadable attempt cannot grant integration readiness */ }
      }
      if (!integrationStatus && plan?.lifecycle_snapshot === 'done' &&
          inspectCompletion(record.worktree, record.storyId, git(record.worktree, ['rev-parse', 'HEAD'])).status === 'READY') {
        integrationStatus = 'READY_TO_INTEGRATE'
      }
      records.push({ ...record, currentSlice: plan?.current_slice ?? null, flags, integrationStatus,
        hotPaths: heldHotPaths(record.declaredScope), ...(integrationPaths.length ? { integrationPaths } : {}),
        ...(prNumber !== null ? { prNumber } : {}),
        ...(prUrl !== null ? { prUrl } : {}),
        ...(stop?.status === 'STOP' ? { stopReasons: stop.reasons } : {}) })
    }
    return { status: 'READY', reasons: [], records }
  } catch (error) { return failure('ERROR', error.message) }
}

function parseArguments(argv) {
  const [command, ...tail] = argv
  if (command === 'status') return tail.length === 0 || (tail.length === 1 && tail[0] === '--json') ? { command } : null
  if (!['claim', 'heartbeat', 'release', 'refresh-scope', 'link-detour', 'resume', 'allow-same-session', 'mark-provisional-done', 'record-action'].includes(command) || !STORY_ID.test(tail[0] ?? '')) return null
  const result = { command, storyId: tail.shift() }
  const names = { '--worktree': 'worktree', '--lead-vendor': 'leadVendor', '--session': 'session', '--orca-run': 'orcaRun', '--lead-terminal': 'leadTerminal', '--agy-terminal': 'agyTerminal', '--generation': 'generation', '--state': 'state', '--allow-overlap': 'allowOverlap', '--branch': 'branch', '--pr': 'pr', '--waiver': 'waiver', '--chain-merge-commit': 'chainMergeCommit', '--chain-maintenance': 'chainMaintenance', '--slice': 'slice', '--active-ms': 'activeMs', '--kind': 'kind', '--detail': 'detail' }
  const allowedByCommand = { heartbeat: ['generation', 'state', 'slice', 'activeMs'], 'link-detour': ['generation', 'branch', 'pr'], resume: ['generation', 'session'], 'allow-same-session': ['waiver'], 'mark-provisional-done': ['generation', 'chainMergeCommit'], 'refresh-scope': ['generation', 'chainMaintenance'], 'record-action': ['generation', 'kind', 'detail'] }
  const allowed = command === 'claim' ? new Set(['worktree', 'leadVendor', 'session', 'orcaRun', 'leadTerminal', 'agyTerminal', 'allowOverlap']) : new Set(allowedByCommand[command] ?? ['generation'])
  for (let index = 0; index < tail.length; index++) {
    const flag = tail[index], name = names[flag]
    if (command === 'claim' && flag === '--takeover' && !result.takeover) result.takeover = true
    else if (command === 'claim' && flag === '--chain' && !result.chain) result.chain = true
    else if (command === 'refresh-scope' && flag === '--derive' && !result.derive) result.derive = true
    else if (command === 'release' && ['--merged', '--abort', '--orphaned'].includes(flag) && !result.disposition) result.disposition = flag.slice(2)
    else if (name && allowed.has(name) && result[name] === undefined && text(tail[index + 1]) && !tail[index + 1].startsWith('--')) result[name] = tail[++index]
    else return null
  }
  if (result.activeMs !== undefined) {
    if (!/^\d+$/.test(result.activeMs) || !Number.isSafeInteger(Number(result.activeMs))) return null
    result.activeMs = Number(result.activeMs)
  }
  for (const name of ['generation', 'pr']) {
    if (result[name] === undefined) continue
    if (!/^[1-9]\d*$/.test(result[name]) || !Number.isSafeInteger(Number(result[name]))) return null
    result[name] = Number(result[name])
  }
  if (result.derive && result.chainMaintenance !== undefined) return null
  if (result.takeover && result.chain) return null
  if (result.takeover && ['worktree', 'orcaRun', 'leadTerminal', 'agyTerminal', 'allowOverlap'].some(key => result[key] !== undefined)) return null
  return result
}

function main() {
  const args = parseArguments(process.argv.slice(2))
  if (!args) return failure('INVALID', 'REGISTRY_USAGE')
  const root = path.resolve(git(process.cwd(), ['rev-parse', '--show-toplevel']))
  if (args.command === 'claim') return claimStory(root, args.storyId, args)
  if (args.command === 'refresh-scope') {
    return args.generation === undefined ? failure('INVALID', 'REGISTRY_USAGE')
      : refreshStoryScope(root, args.storyId, args.generation, args.derive ? { derive: true } : args.chainMaintenance === undefined ? {} : { chainMaintenance: args.chainMaintenance })
  }
  if (args.command === 'record-action') {
    if ([args.generation, args.kind, args.detail].includes(undefined)) return failure('INVALID', 'REGISTRY_USAGE')
    let detail
    try { detail = JSON.parse(args.detail) } catch { return failure('INVALID', 'ACTION_INPUT_INVALID') }
    return recordLeadAction(root, args.storyId, args.generation, args.kind, detail)
  }
  if (args.command === 'mark-provisional-done') {
    return [args.generation, args.chainMergeCommit].includes(undefined) ? failure('INVALID', 'REGISTRY_USAGE')
      : markProvisionalDone(root, args.storyId, args.generation, args.chainMergeCommit)
  }
  if (args.command === 'link-detour') {
    return [args.generation, args.branch, args.pr].includes(undefined) ? failure('INVALID', 'REGISTRY_USAGE')
      : linkDetour(root, args.storyId, args.generation, args.branch, args.pr)
  }
  if (args.command === 'resume') {
    if (args.generation === undefined || args.session === undefined) return failure('INVALID', 'REGISTRY_USAGE')
    const mismatch = sessionEnvMismatch(args.session)
    return mismatch ? failure('INVALID', mismatch) : resumeStory(root, args.storyId, args.generation, args.session)
  }
  if (args.command === 'allow-same-session') {
    if (args.waiver === undefined) return failure('INVALID', 'REGISTRY_USAGE')
    let waiver
    try { waiver = JSON.parse(args.waiver) } catch { return failure('INVALID', 'WAIVER_JSON_INVALID') }
    return allowSameSession(root, args.storyId, waiver)
  }
  if (args.command === 'heartbeat') return heartbeatStory(root, args.storyId, args.generation, args.state, { activeMs: args.activeMs, slice: args.slice })
  if (args.command === 'release') return releaseStory(root, args.storyId, args.generation, args.disposition)
  return registryStatus(root)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let result
  try { result = main() } catch (error) { result = failure('ERROR', error.message) }
  process.stdout.write(JSON.stringify(result) + '\n')
  process.exitCode = ['NONE', 'INFO_DRIFT'].includes(result.status) ? 0 : exitCodeForStatus(result.status)
}

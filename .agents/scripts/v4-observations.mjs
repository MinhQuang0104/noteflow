import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, writeSync } from 'node:fs'
import path from 'node:path'

const EVENT_SCHEMA_VERSION = 1
const MAX_EVENT_BYTES = 64 * 1024
const EVENT_TYPES = new Set([
  'action_started',
  'action_finished',
  'check_finished',
  'context_delivered',
  'story_review_snapshot',
  'story_completed',
  'diagnostic',
])
const COVERAGE = new Set(['MEASURED', 'PARTIAL', 'UNKNOWN'])
const SHA = /^[0-9a-f]{40,64}$/i
const DIGEST = /^sha256:[0-9a-f]{64}$/i
const EVENT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/
const SECRET_KEY = /(?:secret|password|passphrase|authorization|api[_-]?key|private[_-]?key|access[_-]?token|refresh[_-]?token|cookie|credential|transcript|chain[_-]?of[_-]?thought|raw[_-]?(?:prompt|response)|product[_-]?text)/i

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue)
  if (!isObject(value)) return value
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]))
}

function stableJson(value) {
  return JSON.stringify(stableValue(value))
}

function digest(value) {
  return `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`
}

function runGit(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10_000 })
  if (result.error || result.status !== 0) throw new Error('GIT_UNAVAILABLE')
  return result.stdout.trim()
}

function normalizedPath(value) {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function repositoryContext(inputRoot) {
  const root = realpathSync(inputRoot)
  const top = realpathSync(runGit(root, ['rev-parse', '--show-toplevel']))
  const common = realpathSync(path.resolve(root, runGit(root, ['rev-parse', '--git-common-dir'])))
  const sourceHead = runGit(root, ['rev-parse', 'HEAD'])
  return {
    root: top,
    repository_id: digest(normalizedPath(common)),
    worktree_id: digest(normalizedPath(top)),
    source_head: sourceHead,
    architecture_fingerprint: digest(sourceHead),
  }
}

function invalid(reason, extra = {}) {
  return { status: 'ERROR', reason, ...extra }
}

function safeIdentifier(value, { pathSafe = false } = {}) {
  if (typeof value !== 'string' || !value || value.length > 256 || /[\u0000-\u001f]/.test(value)) return false
  if (value.includes('/') || value.includes('\\')) return false
  return (pathSafe ? EVENT_ID : SAFE_ID).test(value)
}

function findUnsafeKey(value) {
  if (Array.isArray(value)) return value.map(findUnsafeKey).find(Boolean) ?? null
  if (!isObject(value)) return null
  for (const [key, child] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) return key
    const nested = findUnsafeKey(child)
    if (nested) return nested
  }
  return null
}

export function createObservation(inputRoot, input = {}) {
  const identity = repositoryContext(inputRoot)
  return {
    schema_version: EVENT_SCHEMA_VERSION,
    event_id: input.event_id ?? randomUUID(),
    observed_at: input.observed_at ?? new Date().toISOString(),
    source_kind: input.source_kind ?? 'local',
    source_id: input.source_id ?? 'codex-local',
    story_id: input.story_id ?? null,
    slice_id: input.slice_id ?? null,
    action: input.action ?? null,
    invocation_id: input.invocation_id ?? null,
    session_id: input.session_id ?? null,
    repository_id: input.repository_id ?? identity.repository_id,
    worktree_id: input.worktree_id ?? identity.worktree_id,
    source_head: input.source_head ?? identity.source_head,
    architecture_fingerprint: input.architecture_fingerprint ?? identity.architecture_fingerprint,
    event_type: input.event_type ?? 'diagnostic',
    coverage: input.coverage ?? 'UNKNOWN',
    payload: input.payload ?? {},
    provenance: input.provenance ?? { kind: 'local_observation', source: 'v4-observations' },
  }
}

function validateEvent(root, event) {
  if (!isObject(event)) return 'INVALID_EVENT'
  if (event.schema_version !== EVENT_SCHEMA_VERSION) return 'INVALID_SCHEMA_VERSION'
  if (!safeIdentifier(event.event_id, { pathSafe: true })) return 'INVALID_EVENT_ID'
  if (typeof event.observed_at !== 'string' || Number.isNaN(Date.parse(event.observed_at))) return 'INVALID_OBSERVED_AT'
  if (typeof event.source_kind !== 'string' || !event.source_kind) return 'INVALID_SOURCE_KIND'
  if (!safeIdentifier(event.source_id)) return 'INVALID_SOURCE_ID'
  if (!EVENT_TYPES.has(event.event_type)) return 'INVALID_EVENT_TYPE'
  if (!COVERAGE.has(event.coverage)) return 'INVALID_COVERAGE'
  for (const field of ['story_id', 'slice_id', 'action', 'invocation_id', 'session_id']) {
    if (event[field] != null && !safeIdentifier(event[field])) return `INVALID_${field.toUpperCase()}`
  }
  let identity
  try { identity = repositoryContext(root) } catch { return 'REPOSITORY_UNAVAILABLE' }
  if (event.repository_id !== identity.repository_id) return 'REPOSITORY_ID_MISMATCH'
  if (event.worktree_id !== identity.worktree_id) return 'WORKTREE_ID_MISMATCH'
  if (!SHA.test(event.source_head ?? '')) return 'INVALID_SOURCE_HEAD'
  if (!DIGEST.test(event.architecture_fingerprint ?? '')) return 'INVALID_ARCHITECTURE_FINGERPRINT'
  if (!isObject(event.payload)) return 'INVALID_PAYLOAD'
  if (!isObject(event.provenance)) return 'INVALID_PROVENANCE'
  if (findUnsafeKey(event.payload) ?? findUnsafeKey(event.provenance)) return 'SECRET_FIELD'
  if (Buffer.byteLength(JSON.stringify(event), 'utf8') > MAX_EVENT_BYTES) return 'EVENT_TOO_LARGE'
  return null
}

function eventsDirectory(root) {
  return path.join(root, '.agent-state', 'v4-observations', 'events')
}

export function recordObservation(canonicalRoot, inputEvent) {
  let root
  try { root = repositoryContext(canonicalRoot).root } catch { return invalid('REPOSITORY_UNAVAILABLE', { coverage: 'UNKNOWN' }) }
  const event = JSON.parse(JSON.stringify(inputEvent))
  const validationError = validateEvent(root, event)
  if (validationError) return invalid(validationError, { coverage: 'UNKNOWN' })
  const directory = eventsDirectory(root)
  const file = path.join(directory, `${event.event_id}.json`)
  let descriptor = null
  try {
    mkdirSync(directory, { recursive: true })
    descriptor = openSync(file, 'wx')
    writeSync(descriptor, `${stableJson(event)}\n`, null, 'utf8')
    fsyncSync(descriptor)
    closeSync(descriptor)
    descriptor = null
    return { status: 'RECORDED', event_id: event.event_id, path: file, coverage: event.coverage }
  } catch (error) {
    if (descriptor !== null) {
      try { closeSync(descriptor) } catch { /* best effort */ }
    }
    if (error?.code === 'EEXIST') {
      try {
        const comparable = value => {
          const copy = { ...value }
          delete copy.observed_at
          return stableJson(copy)
        }
        const existing = JSON.parse(readFileSync(file, 'utf8'))
        if (comparable(existing) === comparable(event)) return { status: 'NOOP', event_id: event.event_id, path: file, coverage: existing.coverage }
        return { status: 'CONFLICT', event_id: event.event_id, path: file, coverage: 'UNKNOWN', reason: 'EVENT_ID_PAYLOAD_CONFLICT' }
      } catch {
        return invalid('OBSERVATION_STORE_CORRUPT', { event_id: event.event_id, coverage: 'UNKNOWN' })
      }
    }
    return invalid('OBSERVATION_WRITE_FAILED', { event_id: event.event_id, coverage: 'UNKNOWN', warning: 'telemetry write failure does not change lifecycle state' })
  }
}

/** Raw event files only (tests and diagnosis); malformed files are skipped. */
export function readObservationEvents(canonicalRoot, selection = {}) {
  let root
  try { root = repositoryContext(canonicalRoot).root } catch { return [] }
  const directory = eventsDirectory(root)
  if (!existsSync(directory)) return []
  const events = []
  for (const name of readdirSync(directory).filter(item => item.endsWith('.json')).sort()) {
    try {
      const event = JSON.parse(readFileSync(path.join(directory, name), 'utf8'))
      if (selection.story_id !== undefined && event.story_id !== selection.story_id) continue
      events.push(event)
    } catch { /* malformed event is excluded; the raw file remains for diagnosis */ }
  }
  return events
}

function hookEventId(input) {
  if (input.event_id !== undefined) return input.event_id
  const stable = stableJson({
    event_type: input.event_type,
    story_id: input.story_id ?? null,
    slice_id: input.slice_id ?? null,
    action: input.action ?? null,
    invocation_id: input.invocation_id ?? null,
    session_id: input.session_id ?? null,
    attempt_id: input.attempt_id ?? null,
    subject: input.payload?.subject ?? null,
  })
  return `hook-${input.event_type}-${digest(stable).slice('sha256:'.length, 'sha256:'.length + 48)}`
}

/**
 * Observational adapter used by the real action/check/context paths. It never
 * throws: a failed write is returned to the caller, but never becomes lifecycle
 * authority or a reason to fail or rerun an already completed action.
 */
function recordHookObservation(canonicalRoot, input = {}) {
  try {
    return recordObservation(canonicalRoot, createObservation(canonicalRoot, { ...input, event_id: hookEventId(input) }))
  } catch (error) {
    return invalid(error.message || 'OBSERVATION_HOOK_FAILED', { coverage: 'UNKNOWN', warning: 'observational failure does not change lifecycle state' })
  }
}

const hook = eventType => (root, input = {}) =>
  recordHookObservation(root, { ...input, event_type: eventType, coverage: input.coverage ?? 'MEASURED' })

export const recordActionStarted = hook('action_started')
export const recordActionFinished = hook('action_finished')
export const recordCheckFinished = hook('check_finished')
export const recordContextDelivered = hook('context_delivered')

export function recordStoryReviewSnapshot(root, input = {}) {
  if (input.finalization_status !== 'HUMAN_GATE_REQUIRED') return invalid('REVIEW_SNAPSHOT_REQUIRES_FINALIZATION', { coverage: 'UNKNOWN' })
  return hook('story_review_snapshot')(root, input)
}

export function recordStoryCompleted(root, input = {}) {
  if (input.approval_present !== true || input.approval_fresh !== true) return invalid('COMPLETION_APPROVAL_REQUIRED', { coverage: 'UNKNOWN' })
  return hook('story_completed')(root, input)
}

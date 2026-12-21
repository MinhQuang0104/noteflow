import type { components } from './schema.generated'

export type Challenge = components['schemas']['Challenge']
export type ChallengeSnapshot = components['schemas']['ChallengeSnapshot']
export type ChallengeListResult = components['schemas']['ChallengeListResult']
export type ChallengeListItem = components['schemas']['ChallengeListItem']
export type WeekProgress = components['schemas']['WeekProgress']
export type TodayCompletion = components['schemas']['TodayCompletion']
export type CompletionSnapshot = components['schemas']['CompletionSnapshot']
export type CompletionMutationResult = components['schemas']['CompletionMutationResult']
export type MarkCompletionRequest = components['schemas']['MarkCompletionRequest']
export type ChallengeDetailResult = components['schemas']['ChallengeDetailResult']
export type ChallengeMutationResult = components['schemas']['ChallengeMutationResult']
export type JournalSnapshot = components['schemas']['JournalSnapshot']
export type JournalReadResult = components['schemas']['JournalReadResult']
export type JournalMutationResult = components['schemas']['JournalMutationResult']
export type SaveJournalRequest = components['schemas']['SaveJournalRequest']
export type CreateChallengeRequest = components['schemas']['CreateChallengeRequest']
export type UpdateChallengeMetadataRequest = components['schemas']['UpdateChallengeMetadataRequest']
export type ArchiveChallengeRequest = components['schemas']['ArchiveChallengeRequest']
export type ChallengeArchivedProblemDetails = components['schemas']['ChallengeArchivedProblemDetails']
export type AfterArchiveProblemDetails = components['schemas']['AfterArchiveProblemDetails']
export type StateProblemDetails = components['schemas']['StateProblemDetails']
export type ChallengeConflictProblemDetails = components['schemas']['ChallengeConflictProblemDetails']
export type JournalConflictProblemDetails = components['schemas']['JournalConflictProblemDetails']
export type CompletionConflictProblemDetails = components['schemas']['CompletionConflictProblemDetails']
export type CompletionProblemDetails = components['schemas']['CompletionProblemDetails']
export type ChallengeWeek = components['schemas']['ChallengeWeek']
export type ChallengeWeekDay = components['schemas']['ChallengeWeekDay']
export type ChallengeWeekDaysResult = components['schemas']['ChallengeWeekDaysResult']
export type WeekEvaluation = components['schemas']['WeekEvaluation']
export type ChallengeProgressSummary = components['schemas']['ChallengeProgressSummary']
export type PendingTarget = components['schemas']['PendingTarget']
export type SetPendingTargetRequest = components['schemas']['SetPendingTargetRequest']
export type CancelPendingTargetRequest = components['schemas']['CancelPendingTargetRequest']
export type PendingTargetMutationResult = components['schemas']['PendingTargetMutationResult']
export type CompletionRangeItem = components['schemas']['CompletionRangeItem']
export type CompletionRangeResult = components['schemas']['CompletionRangeResult']
export type ProblemDetails =
  | StateProblemDetails
  | ChallengeConflictProblemDetails
  | JournalConflictProblemDetails
  | CompletionConflictProblemDetails
  | ChallengeArchivedProblemDetails
  | AfterArchiveProblemDetails
export type ValidationError = components['schemas']['ValidationError']
export type ChallengeProblemDetails = components['schemas']['ChallengeProblemDetails']
export type JournalProblemDetails = components['schemas']['JournalProblemDetails']

const stateProblemCodes: ReadonlySet<StateProblemDetails['code']> = new Set([
  'stale_data_epoch',
  'idempotency_key_reused',
  'write_fence_active',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[], optional: readonly string[] = []): boolean {
  const allowed = new Set([...keys, ...optional])
  return Object.keys(value).every((key) => allowed.has(key)) && keys.every((key) => key in value)
}

const calendarDate = /^\d{4}-\d{2}-\d{2}$/

function isCalendarDate(value: unknown): value is string {
  return typeof value === 'string' && calendarDate.test(value)
}

/** archived_on is null while active and a calendar date once archived. */
function isArchivedOn(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || isCalendarDate(value)
}

function parseStateProblemDetails(value: unknown): StateProblemDetails | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['message', 'code']) ||
    typeof value.message !== 'string' || typeof value.code !== 'string' ||
    !stateProblemCodes.has(value.code as StateProblemDetails['code'])) {
    return undefined
  }

  return {
    message: value.message,
    code: value.code as StateProblemDetails['code'],
  }
}

export function isChallengeSnapshot(value: unknown): value is ChallengeSnapshot {
  if (!isRecord(value) || !hasExactKeys(value, [
    'id',
    'name',
    'description',
    'start_date',
    'target_days',
    'row_version',
  ], ['archived_on'])) return false

  return typeof value.id === 'string' && value.id.length > 0 &&
    typeof value.name === 'string' &&
    (typeof value.description === 'string' || value.description === null) &&
    typeof value.start_date === 'string' && value.start_date.length > 0 &&
    typeof value.target_days === 'number' && Number.isInteger(value.target_days) &&
    value.target_days >= 1 && value.target_days <= 7 &&
    isPositiveInteger(value.row_version) && isArchivedOn(value.archived_on)
}

function parseChallengeConflictProblemDetails(value: unknown): ChallengeConflictProblemDetails | undefined {
  if (!isRecord(value) || !hasExactKeys(value, [
    'message',
    'code',
    'resource_id',
    'current_version',
    'current_snapshot',
  ]) || value.code !== 'version_conflict' || typeof value.message !== 'string' ||
    typeof value.resource_id !== 'string' || value.resource_id.length === 0 ||
    !isPositiveInteger(value.current_version) || !isChallengeSnapshot(value.current_snapshot)) {
    return undefined
  }

  return {
    message: value.message,
    code: 'version_conflict',
    resource_id: value.resource_id,
    current_version: value.current_version,
    current_snapshot: value.current_snapshot,
  }
}

function parseArchiveProblemDetails<TCode extends 'challenge_archived' | 'after_archive'>(
  value: unknown,
  code: TCode,
): { message: string, code: TCode, archived_on: string } | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['message', 'code', 'archived_on']) ||
    value.code !== code || typeof value.message !== 'string' || !isCalendarDate(value.archived_on)) {
    return undefined
  }

  return { message: value.message, code, archived_on: value.archived_on }
}

/** challenge_archived: the challenge is archived, so it cannot be archived again or renamed. */
export function parseChallengeArchivedProblemDetails(value: unknown): ChallengeArchivedProblemDetails | undefined {
  return parseArchiveProblemDetails(value, 'challenge_archived')
}

/** after_archive: the day is after the archive date of an archived challenge. */
export function parseAfterArchiveProblemDetails(value: unknown): AfterArchiveProblemDetails | undefined {
  return parseArchiveProblemDetails(value, 'after_archive')
}

export function parseChallengeProblemDetails(value: unknown): ChallengeProblemDetails | undefined {
  return parseStateProblemDetails(value) ??
    parseChallengeConflictProblemDetails(value) ??
    parseChallengeArchivedProblemDetails(value)
}

export function isJournalSnapshot(value: unknown): value is JournalSnapshot {
  if (!isRecord(value) || !hasExactKeys(value, ['challenge_id', 'local_date', 'journal', 'journal_version'])) return false
  return typeof value.challenge_id === 'string' && value.challenge_id.length > 0 &&
    typeof value.local_date === 'string' && value.local_date.length > 0 &&
    (typeof value.journal === 'string' || value.journal === null) &&
    isNonNegativeInteger(value.journal_version)
}

function parseJournalConflictProblemDetails(value: unknown): JournalConflictProblemDetails | undefined {
  if (!isRecord(value) || !hasExactKeys(value, [
    'message',
    'code',
    'resource_id',
    'current_version',
    'current_snapshot',
  ]) || value.code !== 'version_conflict' || typeof value.message !== 'string' ||
    typeof value.resource_id !== 'string' || value.resource_id.length === 0 ||
    !isPositiveInteger(value.current_version) || !isJournalSnapshot(value.current_snapshot) ||
    value.current_version !== value.current_snapshot.journal_version) {
    return undefined
  }

  return {
    message: value.message,
    code: 'version_conflict',
    resource_id: value.resource_id,
    current_version: value.current_version,
    current_snapshot: value.current_snapshot,
  }
}

function parseJournalProblemDetails(value: unknown): JournalProblemDetails | undefined {
  return parseStateProblemDetails(value) ??
    parseJournalConflictProblemDetails(value) ??
    parseAfterArchiveProblemDetails(value)
}

export class ChallengeApiError<TProblem extends ProblemDetails = ChallengeProblemDetails> extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly problem?: TProblem,
    readonly validation?: ValidationError,
  ) {
    super(message)
    this.name = 'ChallengeApiError'
  }
}

type ProblemParser<TProblem extends ProblemDetails> = (value: unknown) => TProblem | undefined

export function xsrfToken(): string | null {
  if (typeof document === 'undefined') return null
  const encodedToken = document.cookie
    .split('; ')
    .find((cookie) => cookie.startsWith('XSRF-TOKEN='))
    ?.slice('XSRF-TOKEN='.length)

  return encodedToken ? decodeURIComponent(encodedToken) : null
}

export function generateCommandId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

async function requestJson<T, TProblem extends ProblemDetails = ChallengeProblemDetails>(
  path: string,
  init?: RequestInit,
  problemParser?: ProblemParser<TProblem>,
): Promise<T> {
  const token = xsrfToken()
  const headers: Record<string, string> = {
    Accept: 'application/json, application/problem+json',
    ...(init?.headers as Record<string, string> | undefined),
  }

  if (init?.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json'
  }

  if (token && init?.method && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(init.method.toUpperCase())) {
    headers['X-XSRF-TOKEN'] = token
  }

  const response = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers,
  })

  if (response.ok) {
    return (await response.json()) as T
  }

  let problem: TProblem | undefined
  let validation: ValidationError | undefined
  let message = `Challenge request failed with status ${response.status}`

  try {
    const errorBody = await response.json()
    if (response.status === 422) {
      validation = errorBody as ValidationError
      message = validation.message || 'Dữ liệu không hợp lệ.'
    } else if (response.status === 409 || response.status === 423) {
      problem = problemParser ? problemParser(errorBody) : errorBody as TProblem
      if (problem) message = problem.message || 'Xung đột phiên bản dữ liệu.'
      else if (isRecord(errorBody) && typeof errorBody.message === 'string') message = errorBody.message
    } else if (errorBody?.message) {
      message = errorBody.message
    }
  } catch {
    // Non-JSON response
  }

  throw new ChallengeApiError<TProblem>(message, response.status, problem, validation)
}

/** Active challenges only; Today and the active list never include an archived challenge. */
export async function getChallenges(): Promise<ChallengeListResult> {
  return requestJson<ChallengeListResult>('/api/v1/challenges')
}

/** Archived challenges, newest archive date first. */
export async function getArchivedChallenges(): Promise<ChallengeListResult> {
  return requestJson<ChallengeListResult>('/api/v1/challenges?status=archived')
}

export async function getChallenge(id: string): Promise<ChallengeDetailResult> {
  return requestJson<ChallengeDetailResult>(`/api/v1/challenges/${encodeURIComponent(id)}`)
}

export async function createChallenge(payload: CreateChallengeRequest): Promise<ChallengeMutationResult> {
  return requestJson<ChallengeMutationResult, ChallengeProblemDetails>('/api/v1/challenges', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, parseChallengeProblemDetails)
}

export async function updateChallengeMetadata(
  id: string,
  payload: UpdateChallengeMetadataRequest,
): Promise<ChallengeMutationResult> {
  return requestJson<ChallengeMutationResult, ChallengeProblemDetails>(`/api/v1/challenges/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  }, parseChallengeProblemDetails)
}

/**
 * Archive a challenge on the server account-today. base_version is the row_version the caller
 * last saw; there is no reopen. A stale base is a version_conflict with the current snapshot and
 * an archived challenge is a challenge_archived problem.
 */
export async function archiveChallenge(
  id: string,
  payload: ArchiveChallengeRequest,
): Promise<ChallengeMutationResult> {
  const result = await requestJson<ChallengeMutationResult, ChallengeProblemDetails>(
    `/api/v1/challenges/${encodeURIComponent(id)}/archive`,
    { method: 'POST', body: JSON.stringify(payload) },
    parseChallengeProblemDetails,
  )
  if (!isRecord(result) || !isRecord(result.challenge) || result.challenge.id !== id ||
    !isCalendarDate(result.challenge.archived_on)) {
    throw new ChallengeApiError('Archive acknowledgement did not match the contract.', 200)
  }
  return result
}

export async function getChallengeJournal(id: string, date: string): Promise<JournalReadResult> {
  return requestJson<JournalReadResult, JournalProblemDetails>(
    `/api/v1/challenges/${encodeURIComponent(id)}/journals/${encodeURIComponent(date)}`,
  )
}

export async function saveChallengeJournal(
  id: string,
  date: string,
  payload: SaveJournalRequest,
): Promise<JournalMutationResult> {
  return requestJson<JournalMutationResult, JournalProblemDetails>(
    `/api/v1/challenges/${encodeURIComponent(id)}/journals/${encodeURIComponent(date)}`,
    { method: 'PUT', body: JSON.stringify(payload) },
    parseJournalProblemDetails,
  )
}

function isWeekProgress(value: unknown): value is WeekProgress {
  if (!isRecord(value) || !hasExactKeys(value, ['start_date', 'end_date', 'done_days', 'target_days'])) return false
  return typeof value.start_date === 'string' && value.start_date.length > 0 &&
    typeof value.end_date === 'string' && value.end_date.length > 0 &&
    isNonNegativeInteger(value.done_days) && value.done_days <= 7 &&
    isPositiveInteger(value.target_days) && value.target_days <= 7
}

export function isCompletionSnapshot(value: unknown): value is CompletionSnapshot {
  if (!isRecord(value) || !hasExactKeys(value, ['challenge_id', 'local_date', 'is_done', 'completion_version'])) return false
  return typeof value.challenge_id === 'string' && value.challenge_id.length > 0 &&
    typeof value.local_date === 'string' && value.local_date.length > 0 &&
    typeof value.is_done === 'boolean' && isNonNegativeInteger(value.completion_version) &&
    // A Done day always has a stored completion; version 0 only describes a day that is not Done.
    (value.completion_version > 0 || value.is_done === false)
}

/** A completion acknowledgement is trusted only when it matches the contract exactly. */
export function isCompletionMutationResult(value: unknown): value is CompletionMutationResult {
  if (!isRecord(value) || !hasExactKeys(value, ['completion', 'week_progress', 'account_revision', 'data_epoch'])) return false
  return isCompletionSnapshot(value.completion) &&
    isWeekProgress(value.week_progress) &&
    isNonNegativeInteger(value.account_revision) && isPositiveInteger(value.data_epoch)
}

function parseCompletionConflictProblemDetails(value: unknown): CompletionConflictProblemDetails | undefined {
  if (!isRecord(value) || !hasExactKeys(value, [
    'message',
    'code',
    'resource_id',
    'current_version',
    'current_snapshot',
  ]) || value.code !== 'version_conflict' || typeof value.message !== 'string' ||
    typeof value.resource_id !== 'string' || value.resource_id.length === 0 ||
    !isNonNegativeInteger(value.current_version) || !isCompletionSnapshot(value.current_snapshot) ||
    value.current_version !== value.current_snapshot.completion_version) {
    return undefined
  }

  return {
    message: value.message,
    code: 'version_conflict',
    resource_id: value.resource_id,
    current_version: value.current_version,
    current_snapshot: value.current_snapshot,
  }
}

export function parseCompletionProblemDetails(value: unknown): CompletionProblemDetails | undefined {
  return parseStateProblemDetails(value) ??
    parseCompletionConflictProblemDetails(value) ??
    parseAfterArchiveProblemDetails(value)
}

/**
 * Done (is_done true) or undo (is_done false) for one day. base_completion_version is the
 * completion_version the caller last saw for that day; an opposite change from a stale base
 * rejects with a version_conflict problem carrying the current snapshot.
 */
export async function markChallengeCompletion(
  id: string,
  date: string,
  payload: MarkCompletionRequest,
): Promise<CompletionMutationResult> {
  const result = await requestJson<unknown, CompletionProblemDetails>(
    `/api/v1/challenges/${encodeURIComponent(id)}/completions/${encodeURIComponent(date)}`,
    { method: 'PUT', body: JSON.stringify(payload) },
    parseCompletionProblemDetails,
  )
  if (!isCompletionMutationResult(result) || result.completion.is_done !== payload.is_done) {
    throw new ChallengeApiError<CompletionProblemDetails>('Completion acknowledgement did not match the contract.', 200)
  }
  return result
}

const notEditableReasons: ReadonlySet<string> = new Set(['before_start', 'future', 'after_archive'])

function isChallengeWeekDay(value: unknown): value is ChallengeWeekDay {
  if (!isRecord(value) || !hasExactKeys(value, [
    'local_date',
    'is_done',
    'completion_version',
    'has_journal',
    'editable',
    'not_editable_reason',
  ])) return false
  const reasonMatches = value.editable === true
    ? value.not_editable_reason === null
    : typeof value.not_editable_reason === 'string' && notEditableReasons.has(value.not_editable_reason)
  return typeof value.local_date === 'string' && value.local_date.length > 0 &&
    typeof value.is_done === 'boolean' && isNonNegativeInteger(value.completion_version) &&
    typeof value.has_journal === 'boolean' && typeof value.editable === 'boolean' && reasonMatches
}

const weekEvaluationStatuses: ReadonlySet<string> = new Set(['in_progress', 'met', 'not_met', 'tracking_ended'])

function isDayCount(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= 7
}

/**
 * The server's weekly result; Done days may exceed the target, up to seven. warm_up marks
 * the warm-up week, whose Done days and status are kept but never count toward a streak.
 * tracking_ended marks the unmet archive week of an archived challenge.
 */
export function isWeekEvaluation(value: unknown): value is WeekEvaluation {
  return isRecord(value) && hasExactKeys(value, ['done_days', 'target_days', 'status'], ['warm_up']) &&
    isDayCount(value.done_days, 0) && isDayCount(value.target_days, 1) &&
    typeof value.status === 'string' && weekEvaluationStatuses.has(value.status) &&
    (!('warm_up' in value) || typeof value.warm_up === 'boolean')
}

/**
 * A week is trusted only with exactly seven well-formed days in date order. The server
 * sends the evaluation with every week; when present it must be well-formed.
 */
export function isChallengeWeekDaysResult(value: unknown): value is ChallengeWeekDaysResult {
  if (!isRecord(value) || !hasExactKeys(value, ['week', 'days'], ['evaluation'])) return false
  if ('evaluation' in value && !isWeekEvaluation(value.evaluation)) return false
  const week = value.week
  if (!isRecord(week) || !hasExactKeys(week, ['start_date', 'end_date', 'has_previous', 'has_next']) ||
    typeof week.start_date !== 'string' || typeof week.end_date !== 'string' ||
    typeof week.has_previous !== 'boolean' || typeof week.has_next !== 'boolean') return false
  const days = value.days
  if (!Array.isArray(days) || days.length !== 7 || !days.every(isChallengeWeekDay)) return false
  const dates = days.map(day => day.local_date)
  return dates[0] === week.start_date && dates[6] === week.end_date &&
    dates.every((date, index) => index === 0 || date > (dates[index - 1] ?? date))
}

export async function getChallengeWeekDays(id: string, weekStart: string): Promise<ChallengeWeekDaysResult> {
  const result = await requestJson<unknown>(
    `/api/v1/challenges/${encodeURIComponent(id)}/weeks/${encodeURIComponent(weekStart)}/days`,
  )
  if (!isChallengeWeekDaysResult(result)) {
    throw new ChallengeApiError('Week day history did not match the contract.', 200)
  }
  return result
}

/**
 * A streak carries its unit, week for a 1–6/7 target or day for 7/7, with non-negative counts,
 * the longest never below the current. A null unit (no streak) comes with both counts null.
 */
function isProgressStreak(unit: unknown, current: unknown, longest: unknown): boolean {
  if (unit === null) {
    return current === null && longest === null
  }
  return (unit === 'week' || unit === 'day') &&
    isNonNegativeInteger(current) && isNonNegativeInteger(longest) && longest >= current
}

function isTargetDays(value: unknown): value is number {
  return isPositiveInteger(value) && value <= 7
}

/** The one pending target, effective on a Monday; null when none is pending. */
export function isPendingTarget(value: unknown): value is PendingTarget | null {
  if (value === null) return true
  return isRecord(value) && hasExactKeys(value, ['target_days', 'effective_from']) &&
    isTargetDays(value.target_days) && isCalendarDate(value.effective_from) &&
    new Date(`${value.effective_from}T00:00:00Z`).getUTCDay() === 1
}

/**
 * The record of each unit is kept separately: null for a unit never in effect, and the record of
 * the current unit equals longest_streak.
 */
function isLongestStreakByUnit(value: unknown, unit: unknown, longest: unknown): boolean {
  if (!isRecord(value) || !hasExactKeys(value, ['week', 'day'])) return false
  const { week, day } = value
  if (!(week === null || isNonNegativeInteger(week)) || !(day === null || isNonNegativeInteger(day))) return false
  if (unit === 'week') return week === longest
  if (unit === 'day') return day === longest
  return true
}

/**
 * The archive freeze: an active challenge has no final week status; an archived one has met or
 * tracking_ended for its archive week in the week unit, and none in the day unit.
 */
function isFinalWeekStatus(value: unknown, final: unknown, unit: unknown): boolean {
  if (typeof final !== 'boolean') return false
  if (final && unit === 'week') return value === 'met' || value === 'tracking_ended'
  return value === null
}

/**
 * The server decides when streaks start counting, whether the warm-up week is running, the
 * current and longest streak with its unit, the record of each unit, the target in effect, the
 * pending target and, for an archived challenge, the frozen final streak; clients render them and
 * never derive them.
 */
export function isChallengeProgressSummary(value: unknown): value is ChallengeProgressSummary {
  return isRecord(value) &&
    hasExactKeys(value, [
      'counting_from', 'warm_up_active', 'streak_unit', 'current_streak', 'longest_streak',
      'current_target', 'pending_target', 'longest_streak_by_unit', 'final', 'final_week_status',
    ]) &&
    isFinalWeekStatus(value.final_week_status, value.final, value.streak_unit) &&
    isCalendarDate(value.counting_from) && typeof value.warm_up_active === 'boolean' &&
    isProgressStreak(value.streak_unit, value.current_streak, value.longest_streak) &&
    isTargetDays(value.current_target) && isPendingTarget(value.pending_target) &&
    isLongestStreakByUnit(value.longest_streak_by_unit, value.streak_unit, value.longest_streak)
}

export async function getChallengeProgressSummary(id: string): Promise<ChallengeProgressSummary> {
  const result = await requestJson<unknown>(`/api/v1/challenges/${encodeURIComponent(id)}/progress`)
  if (!isChallengeProgressSummary(result)) {
    throw new ChallengeApiError('Progress summary did not match the contract.', 200)
  }
  return result
}

/** The widest span of account-local days one completions request may cover. */
export const COMPLETION_RANGE_MAX_DAYS = 42

function isCompletionRangeItem(value: unknown): value is CompletionRangeItem {
  return isRecord(value) && hasExactKeys(value, ['local_date', 'challenge_id', 'challenge_name']) &&
    isCalendarDate(value.local_date) &&
    typeof value.challenge_id === 'string' && value.challenge_id.length > 0 &&
    typeof value.challenge_name === 'string' && value.challenge_name.length > 0
}

/**
 * A completions span is trusted only with the exact contract keys and every item on a day from
 * (inclusive) to to (exclusive), ordered by local_date.
 */
export function isCompletionRangeResult(value: unknown): value is CompletionRangeResult {
  if (!isRecord(value) || !hasExactKeys(value, ['timezone', 'from', 'to', 'items']) ||
    typeof value.timezone !== 'string' || value.timezone.length === 0 ||
    !isCalendarDate(value.from) || !isCalendarDate(value.to) || !Array.isArray(value.items)) return false
  const from = value.from
  const to = value.to
  const items: unknown[] = value.items
  return items.every(isCompletionRangeItem) &&
    (items as CompletionRangeItem[]).every((item, index, all) =>
      item.local_date >= from && item.local_date < to &&
      (index === 0 || item.local_date >= (all[index - 1] as CompletionRangeItem).local_date))
}

/**
 * Lives under ['challenges'] so revision polling, the completion acknowledgement and an epoch reset
 * refresh it with every other challenge read.
 */
export function completionRangeQueryKey(from: string, to: string) {
  return ['challenges', 'completions', from, to] as const
}

/**
 * The owner's Done records on the account-local days from (inclusive) to to (exclusive), at most
 * 42 days, active and archived challenges alike, ordered by day, then name. A bad span is a
 * ChallengeApiError with its field errors; a failed load is an error, never an empty list.
 */
export async function getCompletionsInRange(from: string, to: string): Promise<CompletionRangeResult> {
  const params = new URLSearchParams({ from, to })
  const result = await requestJson<unknown>(`/api/v1/challenge-completions?${params.toString()}`)
  if (!isCompletionRangeResult(result) || result.from !== from || result.to !== to) {
    throw new ChallengeApiError('Completions did not match the contract.', 200)
  }
  return result
}

function checkPendingTargetResult(id: string, result: unknown, expectPending: boolean): PendingTargetMutationResult {
  if (!isRecord(result) || !hasExactKeys(result, ['challenge', 'pending_target', 'account_revision', 'data_epoch']) ||
    !isRecord(result.challenge) || result.challenge.id !== id || !isTargetDays(result.challenge.target_days) ||
    !isPositiveInteger(result.challenge.row_version) || !isPendingTarget(result.pending_target) ||
    (expectPending ? result.pending_target === null : result.pending_target !== null) ||
    !isNonNegativeInteger(result.account_revision) || !isPositiveInteger(result.data_epoch)) {
    throw new ChallengeApiError('Pending target acknowledgement did not match the contract.', 200)
  }
  return result as PendingTargetMutationResult
}

/**
 * Set or replace the one pending target, effective the Monday after the server account-today; the
 * target in effect never changes. base_version is the challenge row_version the caller last saw. A
 * stale base is a version_conflict with the current snapshot and an archived challenge is a
 * challenge_archived problem.
 */
export async function setPendingTarget(
  id: string,
  payload: SetPendingTargetRequest,
): Promise<PendingTargetMutationResult> {
  const result = await requestJson<unknown, ChallengeProblemDetails>(
    `/api/v1/challenges/${encodeURIComponent(id)}/pending-target`,
    { method: 'PUT', body: JSON.stringify(payload) },
    parseChallengeProblemDetails,
  )
  return checkPendingTargetResult(id, result, true)
}

/** Cancel the pending target before it takes effect; cancelling when none is pending changes nothing. */
export async function cancelPendingTarget(
  id: string,
  payload: CancelPendingTargetRequest,
): Promise<PendingTargetMutationResult> {
  const result = await requestJson<unknown, ChallengeProblemDetails>(
    `/api/v1/challenges/${encodeURIComponent(id)}/pending-target`,
    { method: 'DELETE', body: JSON.stringify(payload) },
    parseChallengeProblemDetails,
  )
  return checkPendingTargetResult(id, result, false)
}

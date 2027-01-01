import { generateCommandId, xsrfToken } from './challenges'
import type { components } from './schema.generated'

export type CalendarEvent = components['schemas']['Event']
export type EventRangeItem = components['schemas']['EventRangeItem']
export type EventRangeResult = components['schemas']['EventRangeResult']
export type EventResult = components['schemas']['EventResult']
export type EventMutationResult = components['schemas']['EventMutationResult']
export type EventDeletionResult = components['schemas']['EventDeletionResult']
export type CreateEventRequest = components['schemas']['CreateEventRequest']
export type UpdateEventRequest = components['schemas']['UpdateEventRequest']
export type DeleteEventRequest = components['schemas']['DeleteEventRequest']
export type StateProblemDetails = components['schemas']['StateProblemDetails']
export type EventConflictProblemDetails = components['schemas']['EventConflictProblemDetails']
export type EventProblemDetails = components['schemas']['EventProblemDetails']
export type ValidationError = components['schemas']['ValidationError']

export { generateCommandId }

/** Limits the contract states; the server checks them again after trimming. */
export const EVENT_NAME_MAX_LENGTH = 200
export const EVENT_DESCRIPTION_MAX_LENGTH = 5000
export const EVENT_RANGE_MAX_DAYS = 42

const eventKeys = ['id', 'name', 'description', 'starts_at', 'ends_at', 'start_local', 'end_local', 'row_version'] as const
const rangeItemKeys = [...eventKeys, 'local_dates'] as const

const localDateTimePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
const datePattern = /^\d{4}-\d{2}-\d{2}$/

const stateProblemCodes: ReadonlySet<string> = new Set(['stale_data_epoch', 'idempotency_key_reused', 'write_fence_active'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const allowed = new Set(keys)
  return Object.keys(value).every((key) => allowed.has(key)) && keys.every((key) => key in value)
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isPositiveInteger(value: unknown): value is number {
  return isNonNegativeInteger(value) && value >= 1
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isLocalDateTime(value: unknown): value is string {
  return typeof value === 'string' && localDateTimePattern.test(value)
}

function isDate(value: unknown): value is string {
  return typeof value === 'string' && datePattern.test(value)
}

function isInstant(value: unknown): value is string {
  return isNonEmptyString(value) && !Number.isNaN(Date.parse(value))
}

/**
 * Length in Unicode code points, as the server (mb_strlen), PostgreSQL
 * (char_length) and OpenAPI maxLength count it; String.length counts UTF-16
 * code units and would reject saved text with emoji near the limit.
 */
function codePointLength(value: string): number {
  let count = 0
  for (const _ of value) count += 1
  return count
}

function hasEventFields(value: Record<string, unknown>): boolean {
  return isNonEmptyString(value.id) &&
    isNonEmptyString(value.name) && codePointLength(value.name) <= EVENT_NAME_MAX_LENGTH &&
    (value.description === null || (isNonEmptyString(value.description) && codePointLength(value.description) <= EVENT_DESCRIPTION_MAX_LENGTH)) &&
    isInstant(value.starts_at) &&
    isInstant(value.ends_at) &&
    Date.parse(value.ends_at) > Date.parse(value.starts_at) &&
    isLocalDateTime(value.start_local) &&
    isLocalDateTime(value.end_local) &&
    isPositiveInteger(value.row_version)
}

/**
 * An event is trusted only with the exact contract keys, an end after its
 * start and server-computed account-local times; clients display start_local
 * and end_local and never convert the instants with the device timezone.
 */
export function isCalendarEvent(value: unknown): value is CalendarEvent {
  return isRecord(value) && hasExactKeys(value, eventKeys) && hasEventFields(value)
}

/** A range item also carries the account-local dates it covers, in order and without repeats. */
export function isEventRangeItem(value: unknown): value is EventRangeItem {
  if (!isRecord(value) || !hasExactKeys(value, rangeItemKeys) || !hasEventFields(value)) return false
  const dates = value.local_dates
  return Array.isArray(dates) && dates.length >= 1 && dates.length <= EVENT_RANGE_MAX_DAYS &&
    dates.every(isDate) &&
    dates.every((date, index) => index === 0 || (dates[index - 1] as string) < (date as string))
}

export function isEventRangeResult(value: unknown): value is EventRangeResult {
  return isRecord(value) && hasExactKeys(value, ['timezone', 'from', 'to', 'events']) &&
    isNonEmptyString(value.timezone) &&
    isDate(value.from) &&
    isDate(value.to) &&
    Array.isArray(value.events) &&
    (value.events as unknown[]).every(isEventRangeItem)
}

export function isEventResult(value: unknown): value is EventResult {
  return isRecord(value) && hasExactKeys(value, ['event']) && isCalendarEvent(value.event)
}

export function isEventMutationResult(value: unknown): value is EventMutationResult {
  return isRecord(value) && hasExactKeys(value, ['event', 'account_revision', 'data_epoch']) &&
    isCalendarEvent(value.event) &&
    isNonNegativeInteger(value.account_revision) &&
    isPositiveInteger(value.data_epoch)
}

export function isEventDeletionResult(value: unknown): value is EventDeletionResult {
  return isRecord(value) && hasExactKeys(value, ['deleted_event_id', 'account_revision', 'data_epoch']) &&
    isNonEmptyString(value.deleted_event_id) &&
    isPositiveInteger(value.account_revision) &&
    isPositiveInteger(value.data_epoch)
}

function parseStateProblem(value: unknown): StateProblemDetails | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['message', 'code']) ||
    typeof value.message !== 'string' || typeof value.code !== 'string' || !stateProblemCodes.has(value.code)) {
    return undefined
  }
  return { message: value.message, code: value.code as StateProblemDetails['code'] }
}

function parseConflictProblem(value: unknown): EventConflictProblemDetails | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['message', 'code', 'resource_id', 'current_version', 'current_snapshot']) ||
    value.code !== 'version_conflict' || typeof value.message !== 'string' ||
    !isNonEmptyString(value.resource_id) || !isPositiveInteger(value.current_version) ||
    !isCalendarEvent(value.current_snapshot) ||
    value.current_snapshot.id !== value.resource_id ||
    value.current_snapshot.row_version !== value.current_version) {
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

/** A 409 or 423 problem of an event update or delete: a state problem or a version conflict with the saved event. */
export function parseEventProblem(value: unknown): EventProblemDetails | undefined {
  return parseStateProblem(value) ?? parseConflictProblem(value)
}

function parseValidationError(value: unknown): ValidationError | undefined {
  if (!isRecord(value) || typeof value.message !== 'string' || !isRecord(value.errors)) return undefined
  const errors: Record<string, string[]> = {}
  for (const [field, messages] of Object.entries(value.errors)) {
    if (!Array.isArray(messages) || !messages.every((message) => typeof message === 'string')) return undefined
    errors[field] = messages
  }
  return { message: value.message, errors }
}

export class EventApiError<TProblem extends EventProblemDetails = EventProblemDetails> extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly problem?: TProblem,
    readonly validation?: ValidationError,
  ) {
    super(message)
    this.name = 'EventApiError'
  }
}

/** True for a 404 answer: the event does not exist for the owner. A network failure is never an EventApiError. */
export function isEventNotFoundError(error: unknown): error is EventApiError {
  return error instanceof EventApiError && error.status === 404
}

/** True for a stale base_version; the problem carries the saved event so the form keeps its input. */
export function isEventVersionConflict(error: unknown): error is EventApiError<EventConflictProblemDetails> {
  return error instanceof EventApiError && error.problem?.code === 'version_conflict'
}

async function request<T, TProblem extends EventProblemDetails>(
  path: string,
  guard: (value: unknown) => value is T,
  init?: RequestInit,
  parseProblem?: (value: unknown) => TProblem | undefined,
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json, application/problem+json' }
  if (init?.body) headers['Content-Type'] = 'application/json'
  const token = xsrfToken()
  if (token && init?.method && init.method !== 'GET') headers['X-XSRF-TOKEN'] = token

  const response = await fetch(path, { credentials: 'same-origin', ...init, headers })

  let body: unknown
  try {
    body = await response.json()
  } catch {
    body = undefined
  }

  if (response.ok) {
    // An answer that does not match the contract is never shown or reported as saved.
    if (!guard(body)) {
      throw new EventApiError<TProblem>('Phản hồi sự kiện không khớp hợp đồng API.', response.status)
    }
    return body
  }

  if (response.status === 422) {
    const validation = parseValidationError(body)
    throw new EventApiError<TProblem>(validation?.message ?? 'Dữ liệu không hợp lệ.', 422, undefined, validation)
  }

  const problem = (response.status === 409 || response.status === 423) ? parseProblem?.(body) : undefined
  const fallback = isRecord(body) && typeof body.message === 'string'
    ? body.message
    : `Event request failed with status ${response.status}`
  throw new EventApiError<TProblem>(problem?.message ?? fallback, response.status, problem)
}

/**
 * Events on the account-local days from (inclusive) to to (exclusive), at
 * most 42 days, ordered by start. Each event lists the account-local dates it
 * covers; a failed load is an error, never an empty list.
 */
export async function getEventsInRange(from: string, to: string): Promise<EventRangeResult> {
  const params = new URLSearchParams({ from, to })
  return request<EventRangeResult, never>(`/api/v1/events?${params.toString()}`, isEventRangeResult)
}

export async function getEvent(id: string): Promise<EventResult> {
  return request<EventResult, never>(`/api/v1/events/${encodeURIComponent(id)}`, isEventResult)
}

/** Creates an event from account-local start and end; field errors come back on their field. */
export async function createEvent(payload: CreateEventRequest): Promise<EventMutationResult> {
  return request<EventMutationResult, StateProblemDetails>('/api/v1/events', isEventMutationResult, {
    method: 'POST',
    body: JSON.stringify(payload),
  }, parseStateProblem)
}

/** Replaces an event at base_version (its row_version); a stale version carries the saved event. */
export async function updateEvent(id: string, payload: UpdateEventRequest): Promise<EventMutationResult> {
  return request<EventMutationResult, EventProblemDetails>(`/api/v1/events/${encodeURIComponent(id)}`, isEventMutationResult, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  }, parseEventProblem)
}

/** Permanently deletes an event after the owner confirmed; there is no trash or restore. */
export async function deleteEvent(id: string, payload: DeleteEventRequest): Promise<EventDeletionResult> {
  return request<EventDeletionResult, EventProblemDetails>(`/api/v1/events/${encodeURIComponent(id)}`, isEventDeletionResult, {
    method: 'DELETE',
    body: JSON.stringify(payload),
  }, parseEventProblem)
}

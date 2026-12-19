import { generateCommandId, xsrfToken } from './challenges'
import type { components } from './schema.generated'

export type Note = components['schemas']['Note']
export type NoteListResult = components['schemas']['NoteListResult']
export type NoteMutationResult = components['schemas']['NoteMutationResult']
export type CreateNoteRequest = components['schemas']['CreateNoteRequest']
export type UpdateNoteRequest = components['schemas']['UpdateNoteRequest']
export type MoveNoteRequest = components['schemas']['MoveNoteRequest']
export type DeleteNoteRequest = components['schemas']['DeleteNoteRequest']
export type NoteDeletionResult = components['schemas']['NoteDeletionResult']
export type StateProblemDetails = components['schemas']['StateProblemDetails']
export type NoteConflictProblemDetails = components['schemas']['NoteConflictProblemDetails']
export type NoteContentProblemDetails = components['schemas']['NoteContentProblemDetails']
export type NoteUpdateProblemDetails = components['schemas']['NoteUpdateProblemDetails']
export type NoteCreateProblemDetails = StateProblemDetails | NoteContentProblemDetails
export type NoteProblemDetails = StateProblemDetails | NoteConflictProblemDetails | NoteContentProblemDetails
export type ValidationError = components['schemas']['ValidationError']
export type NoteSearchResult = components['schemas']['NoteSearchResult']
export type NoteSearchResultList = components['schemas']['NoteSearchResultList']

export { generateCommandId }

/** Most results one search returns, and the longest accepted query, as the contract states. */
export const NOTE_SEARCH_MAX_RESULTS = 50
export const NOTE_SEARCH_MAX_QUERY_LENGTH = 200

const noteKeys = [
  'id', 'notebook_id', 'title', 'body', 'label', 'row_version', 'content_version', 'membership_version', 'created_at', 'updated_at',
] as const
const searchResultKeys = ['id', 'notebook_id', 'notebook_name', 'label', 'snippet', 'row_version'] as const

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

/**
 * A note is trusted only with the exact contract keys and a non-empty server
 * label; clients display that label and never derive their own.
 */
export function isNote(value: unknown): value is Note {
  return isRecord(value) && hasExactKeys(value, noteKeys) &&
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.notebook_id) &&
    typeof value.title === 'string' &&
    typeof value.body === 'string' &&
    isNonEmptyString(value.label) &&
    isPositiveInteger(value.row_version) &&
    isPositiveInteger(value.content_version) &&
    isPositiveInteger(value.membership_version) &&
    isNonEmptyString(value.created_at) &&
    isNonEmptyString(value.updated_at)
}

export function isNoteListResult(value: unknown): value is NoteListResult {
  return isRecord(value) && hasExactKeys(value, ['notes']) && Array.isArray(value.notes) &&
    (value.notes as unknown[]).every(isNote)
}

export function isNoteMutationResult(value: unknown): value is NoteMutationResult {
  return isRecord(value) && hasExactKeys(value, ['note', 'account_revision', 'data_epoch']) &&
    isNote(value.note) &&
    isNonNegativeInteger(value.account_revision) &&
    isPositiveInteger(value.data_epoch)
}

export function isNoteDeletionResult(value: unknown): value is NoteDeletionResult {
  return isRecord(value) && hasExactKeys(value, ['deleted_note_id', 'notebook_id', 'account_revision', 'data_epoch']) &&
    isNonEmptyString(value.deleted_note_id) &&
    isNonEmptyString(value.notebook_id) &&
    isPositiveInteger(value.account_revision) &&
    isPositiveInteger(value.data_epoch)
}

/** A search result is trusted only with the exact contract keys; its snippet is plain text. */
export function isNoteSearchResult(value: unknown): value is NoteSearchResult {
  return isRecord(value) && hasExactKeys(value, searchResultKeys) &&
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.notebook_id) &&
    isNonEmptyString(value.notebook_name) &&
    isNonEmptyString(value.label) &&
    typeof value.snippet === 'string' &&
    isPositiveInteger(value.row_version)
}

export function isNoteSearchResultList(value: unknown): value is NoteSearchResultList {
  return isRecord(value) && hasExactKeys(value, ['results']) && Array.isArray(value.results) &&
    value.results.length <= NOTE_SEARCH_MAX_RESULTS &&
    (value.results as unknown[]).every(isNoteSearchResult)
}

function parseStateProblem(value: unknown): StateProblemDetails | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['message', 'code']) ||
    typeof value.message !== 'string' || typeof value.code !== 'string' || !stateProblemCodes.has(value.code)) {
    return undefined
  }
  return { message: value.message, code: value.code as StateProblemDetails['code'] }
}

function parseContentProblem(value: unknown): NoteContentProblemDetails | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['message', 'code']) ||
    typeof value.message !== 'string' || value.code !== 'note_empty') {
    return undefined
  }
  return { message: value.message, code: 'note_empty' }
}

/**
 * The version a conflict reports is the one the command compared:
 * content_version for an update, membership_version for a move and
 * row_version for a delete, which checks both components.
 */
type ConflictVersion = (note: Note) => number

const contentVersionOf: ConflictVersion = (note) => note.content_version
const membershipVersionOf: ConflictVersion = (note) => note.membership_version
const rowVersionOf: ConflictVersion = (note) => note.row_version

function parseConflictProblem(value: unknown, versionOf: ConflictVersion): NoteConflictProblemDetails | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['message', 'code', 'resource_id', 'current_version', 'current_snapshot']) ||
    value.code !== 'version_conflict' || typeof value.message !== 'string' ||
    !isNonEmptyString(value.resource_id) || !isPositiveInteger(value.current_version) ||
    !isNote(value.current_snapshot) ||
    value.current_snapshot.id !== value.resource_id ||
    versionOf(value.current_snapshot) !== value.current_version) {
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

export function parseNoteUpdateProblem(value: unknown): NoteUpdateProblemDetails | undefined {
  return parseStateProblem(value) ?? parseConflictProblem(value, contentVersionOf)
}

export function parseNoteMoveProblem(value: unknown): NoteUpdateProblemDetails | undefined {
  return parseStateProblem(value) ?? parseConflictProblem(value, membershipVersionOf)
}

export function parseNoteDeleteProblem(value: unknown): NoteUpdateProblemDetails | undefined {
  return parseStateProblem(value) ?? parseConflictProblem(value, rowVersionOf)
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

export class NoteApiError<TProblem extends NoteProblemDetails = NoteProblemDetails> extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly problem?: TProblem,
    readonly validation?: ValidationError,
  ) {
    super(message)
    this.name = 'NoteApiError'
  }
}

/**
 * True for a 404 answer: the note (or, for a create, its notebook) does not
 * exist for the owner. It is distinct from a network failure, which never
 * produces a NoteApiError, and from a 422 validation error.
 */
export function isNoteNotFoundError(error: unknown): error is NoteApiError {
  return error instanceof NoteApiError && error.status === 404
}

interface ProblemParsers<TProblem extends NoteProblemDetails> {
  /** Parses a 409 or 423 problem body. */
  state?: (value: unknown) => TProblem | undefined
  /** Parses a 422 problem body that is not a field validation error. */
  unprocessable?: (value: unknown) => TProblem | undefined
}

async function request<T, TProblem extends NoteProblemDetails>(
  path: string,
  guard: (value: unknown) => value is T,
  init?: RequestInit,
  parsers: ProblemParsers<TProblem> = {},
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
    // An acknowledgement that does not match the contract is never reported as saved.
    if (!guard(body)) {
      throw new NoteApiError<TProblem>('Phản hồi ghi chú không khớp hợp đồng API.', response.status)
    }
    return body
  }

  if (response.status === 422) {
    const problem = parsers.unprocessable?.(body)
    if (problem) throw new NoteApiError<TProblem>(problem.message, 422, problem)
    const validation = parseValidationError(body)
    throw new NoteApiError<TProblem>(validation?.message ?? 'Dữ liệu không hợp lệ.', 422, undefined, validation)
  }

  const problem = (response.status === 409 || response.status === 423) ? parsers.state?.(body) : undefined
  const fallback = isRecord(body) && typeof body.message === 'string'
    ? body.message
    : `Note request failed with status ${response.status}`
  throw new NoteApiError<TProblem>(problem?.message ?? fallback, response.status, problem)
}

/** Notes of one notebook, most recently updated first. A failed load is an error, never an empty list. */
export async function getNotebookNotes(notebookId: string): Promise<NoteListResult> {
  return request<NoteListResult, never>(`/api/v1/notebooks/${encodeURIComponent(notebookId)}/notes`, isNoteListResult)
}

/**
 * Searches the owner's saved notes with the trimmed query. A blank query is
 * refused without a request. Aborting the signal rejects with the fetch
 * AbortError, which is not a NoteApiError, so a superseded search is never
 * reported as a failure.
 */
export async function searchNotes(query: string, signal?: AbortSignal): Promise<NoteSearchResultList> {
  const trimmed = query.trim()
  if (trimmed === '') {
    throw new NoteApiError<never>('Nhập từ khóa để tìm.', 422)
  }
  const params = new URLSearchParams({ q: trimmed })
  return request<NoteSearchResultList, never>(`/api/v1/notes/search?${params.toString()}`, isNoteSearchResultList, signal ? { signal } : undefined)
}

export interface LatestNoteSearch {
  /** Starts a search and aborts the previous one that is still running. */
  search(query: string): Promise<NoteSearchResultList>
  /** Aborts the running search, if any. */
  cancel(): void
}

/** Keeps at most one search in flight: each new search aborts the superseded one through its signal. */
export function createLatestNoteSearch(): LatestNoteSearch {
  let controller: AbortController | undefined
  return {
    search(query: string) {
      controller?.abort()
      const current = new AbortController()
      controller = current
      return searchNotes(query, current.signal).finally(() => {
        if (controller === current) controller = undefined
      })
    },
    cancel() {
      controller?.abort()
      controller = undefined
    },
  }
}

export function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError'
}

/** Creates a note; the server refuses a blank title and body with note_empty. */
export async function createNote(payload: CreateNoteRequest): Promise<NoteMutationResult> {
  return request<NoteMutationResult, NoteCreateProblemDetails>('/api/v1/notes', isNoteMutationResult, {
    method: 'POST',
    body: JSON.stringify(payload),
  }, { state: parseStateProblem, unprocessable: parseContentProblem })
}

/**
 * Replaces title and body at base_version, which is the content_version; a
 * move of the same note never makes it stale. A stale version carries the
 * current note.
 */
export async function updateNote(id: string, payload: UpdateNoteRequest): Promise<NoteMutationResult> {
  return request<NoteMutationResult, NoteUpdateProblemDetails>(`/api/v1/notes/${encodeURIComponent(id)}`, isNoteMutationResult, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  }, { state: parseNoteUpdateProblem })
}

/**
 * Moves a note to another notebook of the owner at base_membership_version.
 * The note keeps its id and content; a stale version carries the current note
 * and an unknown note or notebook is a 404.
 */
export async function moveNote(id: string, payload: MoveNoteRequest): Promise<NoteMutationResult> {
  return request<NoteMutationResult, NoteUpdateProblemDetails>(`/api/v1/notes/${encodeURIComponent(id)}/move`, isNoteMutationResult, {
    method: 'POST',
    body: JSON.stringify(payload),
  }, { state: parseNoteMoveProblem })
}

/**
 * Permanently deletes a note at its acknowledged content and membership
 * versions; there is no trash. A stale version carries the current note and
 * nothing is deleted.
 */
export async function deleteNote(id: string, payload: DeleteNoteRequest): Promise<NoteDeletionResult> {
  return request<NoteDeletionResult, NoteUpdateProblemDetails>(`/api/v1/notes/${encodeURIComponent(id)}`, isNoteDeletionResult, {
    method: 'DELETE',
    body: JSON.stringify(payload),
  }, { state: parseNoteDeleteProblem })
}

import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  createLatestNoteSearch,
  createNote,
  deleteNote,
  getNotebookNotes,
  isAbortError,
  isNoteNotFoundError,
  moveNote,
  NoteApiError,
  searchNotes,
  updateNote,
  type Note,
  type NoteSearchResult,
} from '../notes'

const notebookId = '00000000-0000-4000-8000-000000000001'
const otherNotebookId = '00000000-0000-4000-8000-000000000002'

const bodyOnlyNote: Note = {
  id: '00000000-0000-4000-8000-0000000000a1',
  notebook_id: notebookId,
  title: '',
  body: '\nMua sữa\r\nMua bánh',
  label: 'Mua sữa',
  row_version: 1,
  content_version: 1,
  membership_version: 1,
  created_at: '2026-11-14T10:00:00+00:00',
  updated_at: '2026-11-14T10:00:00+00:00',
}

const titledNote: Note = {
  ...bodyOnlyNote,
  id: '00000000-0000-4000-8000-0000000000a2',
  title: 'Kế hoạch',
  body: '',
  label: 'Kế hoạch',
  updated_at: '2026-11-14T09:00:00+00:00',
}

const createPayload = {
  command_id: '11111111-1111-4111-8111-111111111111',
  data_epoch: 1,
  notebook_id: notebookId,
  title: '',
  body: '\nMua sữa\r\nMua bánh',
}

const updatePayload = {
  command_id: '22222222-2222-4222-8222-222222222222',
  data_epoch: 1,
  base_version: 1,
  title: 'Kế hoạch mới',
  body: '',
}

function jsonResponse(body: unknown, status = 200, contentType = 'application/json'): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': contentType } })
}

function stubFetch(response: Response) {
  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

async function rejection(promise: Promise<unknown>): Promise<NoteApiError> {
  const error: unknown = await promise.then(() => undefined, (reason: unknown) => reason)
  expect(error).toBeInstanceOf(NoteApiError)
  return error as NoteApiError
}

beforeEach(() => {
  vi.restoreAllMocks()
  document.cookie = 'XSRF-TOKEN=test-csrf-token; path=/'
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;'
})

test('getNotebookNotes reads the same-origin note list of one notebook with the server label', async () => {
  const fetchSpy = stubFetch(jsonResponse({ notes: [bodyOnlyNote, titledNote] }))

  const result = await getNotebookNotes(notebookId)

  expect(result.notes.map((note) => note.label)).toEqual(['Mua sữa', 'Kế hoạch'])
  const [path, init] = fetchSpy.mock.calls[0]!
  expect(path).toBe(`/api/v1/notebooks/${notebookId}/notes`)
  expect(init).toMatchObject({ credentials: 'same-origin' })
  expect(init?.headers).not.toHaveProperty('X-XSRF-TOKEN')
})

test('an empty list is returned only from a successful load', async () => {
  stubFetch(jsonResponse({ notes: [] }))
  expect((await getNotebookNotes(notebookId)).notes).toEqual([])

  stubFetch(jsonResponse({ message: 'Server Error' }, 500))
  const error = await rejection(getNotebookNotes(notebookId))
  expect(error.status).toBe(500)
  expect(error.message).toBe('Server Error')

  stubFetch(jsonResponse({ message: 'Notebook not found' }, 404))
  expect((await rejection(getNotebookNotes(notebookId))).status).toBe(404)
})

test.each([
  ['a missing label', { notes: [{ ...bodyOnlyNote, label: undefined }] }],
  ['an empty label', { notes: [{ ...bodyOnlyNote, label: '' }] }],
  ['an unknown note key', { notes: [{ ...bodyOnlyNote, excerpt: 'Mua' }] }],
  ['a non-string body', { notes: [{ ...bodyOnlyNote, body: null }] }],
  ['a zero row_version', { notes: [{ ...bodyOnlyNote, row_version: 0 }] }],
  ['a missing content_version', { notes: [{ ...bodyOnlyNote, content_version: undefined }] }],
  ['a zero content_version', { notes: [{ ...bodyOnlyNote, content_version: 0 }] }],
  ['a missing membership_version', { notes: [{ ...bodyOnlyNote, membership_version: undefined }] }],
  ['a non-integer membership_version', { notes: [{ ...bodyOnlyNote, membership_version: 1.5 }] }],
  ['an extra top-level key', { notes: [bodyOnlyNote], total: 1 }],
])('getNotebookNotes rejects a list with %s instead of rendering it', async (_label, body) => {
  stubFetch(jsonResponse(body))

  const error = await rejection(getNotebookNotes(notebookId))

  expect(error.status).toBe(200)
  expect(error.problem).toBeUndefined()
})

test('createNote posts one command with the XSRF token and the text exactly as typed', async () => {
  const fetchSpy = stubFetch(jsonResponse({ note: bodyOnlyNote, account_revision: 3, data_epoch: 1 }, 201))

  const result = await createNote(createPayload)

  expect(result.note.label).toBe('Mua sữa')
  expect(result.note.title).toBe('')
  expect(fetchSpy).toHaveBeenCalledTimes(1)
  const [path, init] = fetchSpy.mock.calls[0]!
  expect(path).toBe('/api/v1/notes')
  expect(init?.method).toBe('POST')
  expect(JSON.parse(init?.body as string)).toEqual(createPayload)
  expect(init?.headers).toMatchObject({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 'test-csrf-token' })
})

test('an acknowledgement that does not match the contract is not treated as saved', async () => {
  stubFetch(jsonResponse({ note: { ...bodyOnlyNote, label: undefined }, account_revision: 3, data_epoch: 1 }, 201))
  expect((await rejection(createNote(createPayload))).status).toBe(201)

  stubFetch(jsonResponse({ note: titledNote, account_revision: 3 }))
  expect((await rejection(updateNote(titledNote.id, updatePayload))).status).toBe(200)
})

test('a create refused with note_empty exposes the problem, not a field error', async () => {
  stubFetch(jsonResponse({ message: 'Note cần có tiêu đề hoặc nội dung.', code: 'note_empty' }, 422, 'application/problem+json'))

  const error = await rejection(createNote({ ...createPayload, title: ' ', body: '' }))

  expect(error.status).toBe(422)
  expect(error.problem).toEqual({ message: 'Note cần có tiêu đề hoặc nội dung.', code: 'note_empty' })
  expect(error.validation).toBeUndefined()
  expect(error.message).toBe('Note cần có tiêu đề hoặc nội dung.')
})

test('a 422 field error keeps the title and body errors for the editor', async () => {
  stubFetch(jsonResponse({ message: 'Validation failed', errors: { title: ['Tiêu đề tối đa 255 ký tự.'] } }, 422))

  const error = await rejection(createNote({ ...createPayload, title: 'a'.repeat(256) }))

  expect(error.status).toBe(422)
  expect(error.problem).toBeUndefined()
  expect(error.validation?.errors.title).toEqual(['Tiêu đề tối đa 255 ký tự.'])
})

test.each([
  ['stale_data_epoch', 409],
  ['idempotency_key_reused', 409],
  ['write_fence_active', 423],
] as const)('createNote and updateNote expose the %s state problem', async (code, status) => {
  stubFetch(jsonResponse({ message: 'Problem', code }, status, 'application/problem+json'))
  const created = await rejection(createNote(createPayload))
  expect(created.status).toBe(status)
  expect(created.problem).toEqual({ message: 'Problem', code })

  stubFetch(jsonResponse({ message: 'Problem', code }, status, 'application/problem+json'))
  const updated = await rejection(updateNote(titledNote.id, updatePayload))
  expect(updated.problem).toEqual({ message: 'Problem', code })
})

test('updateNote patches the note with base_version and returns the new version', async () => {
  const saved = { ...titledNote, title: 'Kế hoạch mới', label: 'Kế hoạch mới', row_version: 2 }
  const fetchSpy = stubFetch(jsonResponse({ note: saved, account_revision: 4, data_epoch: 1 }))

  const result = await updateNote(titledNote.id, updatePayload)

  expect(result.note.row_version).toBe(2)
  const [path, init] = fetchSpy.mock.calls[0]!
  expect(path).toBe(`/api/v1/notes/${titledNote.id}`)
  expect(init?.method).toBe('PATCH')
  expect(JSON.parse(init?.body as string)).toEqual(updatePayload)
  expect(init?.headers).toMatchObject({ 'X-XSRF-TOKEN': 'test-csrf-token' })
})

test('a version conflict carries the current note snapshot with its label', async () => {
  const current = { ...titledNote, body: 'Từ thiết bị khác', row_version: 2, content_version: 2 }
  stubFetch(jsonResponse({
    message: 'Conflict', code: 'version_conflict', resource_id: titledNote.id, current_version: 2, current_snapshot: current,
  }, 409, 'application/problem+json'))

  const error = await rejection(updateNote(titledNote.id, updatePayload))

  expect(error.problem).toEqual({
    message: 'Conflict', code: 'version_conflict', resource_id: titledNote.id, current_version: 2, current_snapshot: current,
  })
})

test.each([
  ['a snapshot that does not match its version', { current_version: 3, current_snapshot: titledNote }],
  ['a snapshot of another note', { current_version: 1, current_snapshot: bodyOnlyNote }],
  ['a snapshot without a label', { current_version: 1, current_snapshot: { ...titledNote, label: undefined } }],
])('a conflict with %s is not trusted', async (_label, fields) => {
  stubFetch(jsonResponse({
    message: 'Conflict', code: 'version_conflict', resource_id: titledNote.id, ...fields,
  }, 409, 'application/problem+json'))

  const error = await rejection(updateNote(titledNote.id, updatePayload))

  expect(error.status).toBe(409)
  expect(error.problem).toBeUndefined()
})

const searchResult: NoteSearchResult = {
  id: '00000000-0000-4000-8000-0000000000b1',
  notebook_id: notebookId,
  notebook_name: 'Ghi chú nhanh',
  label: 'Học tiếng Anh',
  snippet: 'Ôn <b>từ vựng</b> mỗi sáng',
  row_version: 3,
}

/** A fetch that never settles by itself and rejects with AbortError when its signal aborts. */
function abortableFetch() {
  return vi.fn<typeof fetch>().mockImplementation((_path, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')))
  }))
}

test('searchNotes sends the trimmed query as q with a same-origin GET and returns the results', async () => {
  const fetchSpy = stubFetch(jsonResponse({ results: [searchResult] }))

  const result = await searchNotes('  HOC TIENG & ANH \n')

  expect(result.results).toEqual([searchResult])
  expect(result.results[0]!.snippet).toBe('Ôn <b>từ vựng</b> mỗi sáng')
  const [path, init] = fetchSpy.mock.calls[0]!
  expect(path).toBe('/api/v1/notes/search?q=HOC+TIENG+%26+ANH')
  expect(new URL(path as string, 'http://localhost').searchParams.get('q')).toBe('HOC TIENG & ANH')
  expect(init).toMatchObject({ credentials: 'same-origin' })
  expect(init?.method).toBeUndefined()
  expect(init?.headers).not.toHaveProperty('X-XSRF-TOKEN')
})

test('searchNotes refuses a blank query without a request', async () => {
  const fetchSpy = stubFetch(jsonResponse({ results: [] }))

  const error = await rejection(searchNotes(' \n\t '))

  expect(error.status).toBe(422)
  expect(fetchSpy).not.toHaveBeenCalled()
})

test('searchNotes passes its signal to fetch and an aborted search rejects with AbortError, not NoteApiError', async () => {
  const fetchSpy = abortableFetch()
  vi.stubGlobal('fetch', fetchSpy)
  const controller = new AbortController()

  const pending = searchNotes('học', controller.signal)
  controller.abort()
  const error: unknown = await pending.then(() => undefined, (reason: unknown) => reason)

  expect(fetchSpy.mock.calls[0]![1]?.signal).toBe(controller.signal)
  expect(isAbortError(error)).toBe(true)
  expect(error).not.toBeInstanceOf(NoteApiError)
})

test('a new latest search aborts the superseded request through its signal', async () => {
  const fetchSpy = abortableFetch()
  vi.stubGlobal('fetch', fetchSpy)
  const latest = createLatestNoteSearch()

  const first = latest.search('học')
  const firstSignal = fetchSpy.mock.calls[0]![1]?.signal
  fetchSpy.mockResolvedValueOnce(jsonResponse({ results: [searchResult] }))
  const second = latest.search('học tiếng')
  const secondSignal = fetchSpy.mock.calls[1]![1]?.signal

  expect(firstSignal?.aborted).toBe(true)
  expect(isAbortError(await first.then(() => undefined, (reason: unknown) => reason))).toBe(true)
  expect((await second).results).toEqual([searchResult])
  expect(secondSignal?.aborted).toBe(false)

  const third = latest.search('anh')
  latest.cancel()
  expect(fetchSpy.mock.calls[2]![1]?.signal?.aborted).toBe(true)
  expect(isAbortError(await third.then(() => undefined, (reason: unknown) => reason))).toBe(true)
})

test.each([
  ['a missing snippet', { results: [{ ...searchResult, snippet: undefined }] }],
  ['a non-string snippet', { results: [{ ...searchResult, snippet: 1 }] }],
  ['an empty label', { results: [{ ...searchResult, label: '' }] }],
  ['an empty notebook name', { results: [{ ...searchResult, notebook_name: '' }] }],
  ['a zero row_version', { results: [{ ...searchResult, row_version: 0 }] }],
  ['an unknown result key', { results: [{ ...searchResult, body: 'x' }] }],
  ['an extra top-level key', { results: [searchResult], total: 1 }],
  ['a missing results list', { notes: [] }],
  ['more than 50 results', { results: Array.from({ length: 51 }, () => searchResult) }],
])('searchNotes rejects a response with %s instead of rendering it', async (_label, body) => {
  stubFetch(jsonResponse(body))

  const error = await rejection(searchNotes('học'))

  expect(error.status).toBe(200)
  expect(error.problem).toBeUndefined()
})

test('a refused search keeps the validation errors and a failed search is an error, not an empty list', async () => {
  stubFetch(jsonResponse({ message: 'Validation failed', errors: { q: ['Từ khóa tối đa 200 ký tự.'] } }, 422))
  const refused = await rejection(searchNotes('a'.repeat(201)))
  expect(refused.validation?.errors.q).toEqual(['Từ khóa tối đa 200 ký tự.'])

  stubFetch(jsonResponse({ message: 'Unauthenticated.' }, 401))
  expect((await rejection(searchNotes('học'))).status).toBe(401)

  stubFetch(jsonResponse({ results: [] }))
  expect((await searchNotes('học')).results).toEqual([])
})

test('create never accepts a version conflict and update never accepts note_empty', async () => {
  stubFetch(jsonResponse({
    message: 'Conflict', code: 'version_conflict', resource_id: titledNote.id, current_version: 1, current_snapshot: titledNote,
  }, 409, 'application/problem+json'))
  expect((await rejection(createNote(createPayload))).problem).toBeUndefined()

  stubFetch(jsonResponse({ message: 'Rỗng', code: 'note_empty' }, 422, 'application/problem+json'))
  const updated = await rejection(updateNote(titledNote.id, updatePayload))
  expect(updated.problem).toBeUndefined()
  expect(updated.status).toBe(422)

  stubFetch(jsonResponse({ message: 'Note not found' }, 404))
  const notFound = await rejection(updateNote(titledNote.id, updatePayload))
  expect(notFound.status).toBe(404)
  expect(notFound.problem).toBeUndefined()
})

test('Story 4.5: a 404 on a content save is a not-found error distinct from network and validation errors', async () => {
  stubFetch(jsonResponse({ message: 'Note not found' }, 404))
  const notFound = await rejection(updateNote(titledNote.id, updatePayload))
  expect(notFound.status).toBe(404)
  expect(notFound.message).toBe('Note not found')
  expect(isNoteNotFoundError(notFound)).toBe(true)

  stubFetch(jsonResponse({ message: 'Dữ liệu không hợp lệ.', errors: { title: ['Quá dài.'] } }, 422))
  const invalid = await rejection(updateNote(titledNote.id, updatePayload))
  expect(invalid.status).toBe(422)
  expect(isNoteNotFoundError(invalid)).toBe(false)

  stubFetch(jsonResponse({ message: 'Server error' }, 503))
  expect(isNoteNotFoundError(await rejection(updateNote(titledNote.id, updatePayload)))).toBe(false)

  // A transport failure never becomes a NoteApiError, so it is never read as not found.
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch')))
  const network: unknown = await updateNote(titledNote.id, updatePayload).then(() => undefined, (reason: unknown) => reason)
  expect(network).toBeInstanceOf(TypeError)
  expect(isNoteNotFoundError(network)).toBe(false)
  expect(isNoteNotFoundError({ status: 404 })).toBe(false)
  expect(isNoteNotFoundError(undefined)).toBe(false)
})

test('a conflict on PATCH reports the content_version, so a move of the note does not mismatch it', async () => {
  const moved = { ...titledNote, notebook_id: otherNotebookId, row_version: 3, content_version: 2, membership_version: 2 }
  stubFetch(jsonResponse({
    message: 'Conflict', code: 'version_conflict', resource_id: titledNote.id, current_version: 2, current_snapshot: moved,
  }, 409, 'application/problem+json'))

  expect((await rejection(updateNote(titledNote.id, updatePayload))).problem).toMatchObject({ current_snapshot: moved })
})

const movePayload = {
  command_id: '33333333-3333-4333-8333-333333333333',
  data_epoch: 1,
  base_membership_version: 1,
  notebook_id: otherNotebookId,
}

const deletePayload = {
  command_id: '44444444-4444-4444-8444-444444444444',
  data_epoch: 1,
  base_content_version: 1,
  base_membership_version: 1,
}

test('moveNote posts one command to the move endpoint and returns the note in its new notebook', async () => {
  const moved = { ...titledNote, notebook_id: otherNotebookId, row_version: 2, membership_version: 2 }
  const fetchSpy = stubFetch(jsonResponse({ note: moved, account_revision: 5, data_epoch: 1 }))

  const result = await moveNote(titledNote.id, movePayload)

  expect(result.note).toEqual(moved)
  expect(fetchSpy).toHaveBeenCalledTimes(1)
  const [path, init] = fetchSpy.mock.calls[0]!
  expect(path).toBe(`/api/v1/notes/${titledNote.id}/move`)
  expect(init?.method).toBe('POST')
  expect(JSON.parse(init?.body as string)).toEqual(movePayload)
  expect(init?.headers).toMatchObject({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 'test-csrf-token' })
})

test('deleteNote sends the command in a DELETE body and returns the acknowledgement', async () => {
  const acknowledgement = { deleted_note_id: titledNote.id, notebook_id: notebookId, account_revision: 6, data_epoch: 1 }
  const fetchSpy = stubFetch(jsonResponse(acknowledgement))

  expect(await deleteNote(titledNote.id, deletePayload)).toEqual(acknowledgement)
  const [path, init] = fetchSpy.mock.calls[0]!
  expect(path).toBe(`/api/v1/notes/${titledNote.id}`)
  expect(init?.method).toBe('DELETE')
  expect(JSON.parse(init?.body as string)).toEqual(deletePayload)
  expect(init?.headers).toMatchObject({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 'test-csrf-token' })
})

test.each([
  ['a missing notebook_id', { deleted_note_id: titledNote.id, account_revision: 6, data_epoch: 1 }],
  ['an extra key', { deleted_note_id: titledNote.id, notebook_id: notebookId, account_revision: 6, data_epoch: 1, trashed: true }],
  ['a zero account_revision', { deleted_note_id: titledNote.id, notebook_id: notebookId, account_revision: 0, data_epoch: 1 }],
  ['an empty deleted_note_id', { deleted_note_id: '', notebook_id: notebookId, account_revision: 6, data_epoch: 1 }],
])('a delete acknowledgement with %s is never treated as deleted', async (_label, body) => {
  stubFetch(jsonResponse(body))

  const error = await rejection(deleteNote(titledNote.id, deletePayload))

  expect(error.status).toBe(200)
})

test('a move acknowledgement without the component versions is never treated as moved', async () => {
  const { membership_version: _membership, ...withoutMembership } = { ...titledNote, notebook_id: otherNotebookId }
  stubFetch(jsonResponse({ note: withoutMembership, account_revision: 5, data_epoch: 1 }))

  expect((await rejection(moveNote(titledNote.id, movePayload))).status).toBe(200)
})

test('a stale move carries the current snapshot whose membership_version is the current_version', async () => {
  const current = { ...titledNote, notebook_id: otherNotebookId, row_version: 2, membership_version: 2 }
  stubFetch(jsonResponse({
    message: 'Conflict', code: 'version_conflict', resource_id: titledNote.id, current_version: 2, current_snapshot: current,
  }, 409, 'application/problem+json'))
  expect((await rejection(moveNote(titledNote.id, movePayload))).problem).toMatchObject({ code: 'version_conflict', current_snapshot: current })

  stubFetch(jsonResponse({
    message: 'Conflict', code: 'version_conflict', resource_id: titledNote.id, current_version: 1, current_snapshot: current,
  }, 409, 'application/problem+json'))
  expect((await rejection(moveNote(titledNote.id, movePayload))).problem).toBeUndefined()
})

test('a stale delete carries the current snapshot whose row_version is the current_version', async () => {
  const current = { ...titledNote, body: 'Đã sửa', row_version: 3, content_version: 2, membership_version: 2 }
  stubFetch(jsonResponse({
    message: 'Conflict', code: 'version_conflict', resource_id: titledNote.id, current_version: 3, current_snapshot: current,
  }, 409, 'application/problem+json'))
  expect((await rejection(deleteNote(titledNote.id, deletePayload))).problem).toMatchObject({ code: 'version_conflict', current_snapshot: current })

  stubFetch(jsonResponse({
    message: 'Conflict', code: 'version_conflict', resource_id: titledNote.id, current_version: 2, current_snapshot: current,
  }, 409, 'application/problem+json'))
  expect((await rejection(deleteNote(titledNote.id, deletePayload))).problem).toBeUndefined()
})

test.each([
  ['stale_data_epoch', 409],
  ['idempotency_key_reused', 409],
  ['write_fence_active', 423],
] as const)('moveNote and deleteNote expose the %s state problem', async (code, status) => {
  stubFetch(jsonResponse({ message: 'Problem', code }, status, 'application/problem+json'))
  const moved = await rejection(moveNote(titledNote.id, movePayload))
  expect(moved.status).toBe(status)
  expect(moved.problem).toEqual({ message: 'Problem', code })

  stubFetch(jsonResponse({ message: 'Problem', code }, status, 'application/problem+json'))
  const deleted = await rejection(deleteNote(titledNote.id, deletePayload))
  expect(deleted.problem).toEqual({ message: 'Problem', code })
})

test('an unknown note or notebook and a validation error reject move and delete without a problem', async () => {
  stubFetch(jsonResponse({ message: 'Notebook not found' }, 404))
  const notFound = await rejection(moveNote(titledNote.id, movePayload))
  expect(notFound.status).toBe(404)
  expect(notFound.message).toBe('Notebook not found')
  expect(notFound.problem).toBeUndefined()

  stubFetch(jsonResponse({ message: 'Validation failed', errors: { base_content_version: ['The base content version field must be at least 1.'] } }, 422))
  const invalid = await rejection(deleteNote(titledNote.id, { ...deletePayload, base_content_version: 0 }))
  expect(invalid.status).toBe(422)
  expect(invalid.validation?.errors.base_content_version).toHaveLength(1)
})

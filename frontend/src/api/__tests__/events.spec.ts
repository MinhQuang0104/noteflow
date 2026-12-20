import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  createEvent,
  deleteEvent,
  EventApiError,
  getEvent,
  getEventsInRange,
  isEventNotFoundError,
  isEventVersionConflict,
  updateEvent,
  type CalendarEvent,
  type EventRangeItem,
} from '../events'

const eventId = '00000000-0000-4000-8000-0000000000e1'
const otherEventId = '00000000-0000-4000-8000-0000000000e2'

const overnight: CalendarEvent = {
  id: eventId,
  name: 'Trực đêm',
  description: null,
  starts_at: '2026-12-01T15:00:00+00:00',
  ends_at: '2026-12-01T19:30:00+00:00',
  start_local: '2026-12-01T22:00',
  end_local: '2026-12-02T02:30',
  row_version: 1,
}

const overnightItem: EventRangeItem = { ...overnight, local_dates: ['2026-12-01', '2026-12-02'] }

const createPayload = {
  command_id: '11111111-1111-4111-8111-111111111111',
  data_epoch: 1,
  name: 'Trực đêm',
  start_local: '2026-12-01T22:00',
  end_local: '2026-12-02T02:30',
}

const updatePayload = {
  command_id: '22222222-2222-4222-8222-222222222222',
  data_epoch: 1,
  base_version: 1,
  name: 'Trực đêm muộn',
  description: 'Mang áo khoác',
  start_local: '2026-12-01T23:00',
  end_local: '2026-12-02T03:00',
}

const deletePayload = {
  command_id: '33333333-3333-4333-8333-333333333333',
  data_epoch: 1,
  base_version: 1,
}

function jsonResponse(body: unknown, status = 200, contentType = 'application/json'): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': contentType } })
}

function stubFetch(response: Response) {
  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

async function rejection(promise: Promise<unknown>): Promise<EventApiError> {
  const error: unknown = await promise.then(() => undefined, (reason: unknown) => reason)
  expect(error).toBeInstanceOf(EventApiError)
  return error as EventApiError
}

beforeEach(() => {
  vi.restoreAllMocks()
  document.cookie = 'XSRF-TOKEN=test-csrf-token; path=/'
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;'
})

test('getEventsInRange sends from and to as account-local dates and returns the server-computed days', async () => {
  const range = { timezone: 'Asia/Ho_Chi_Minh', from: '2026-12-01', to: '2026-12-03', events: [overnightItem] }
  const fetchSpy = stubFetch(jsonResponse(range))

  const result = await getEventsInRange('2026-12-01', '2026-12-03')

  expect(result).toEqual(range)
  expect(result.events[0]!.local_dates).toEqual(['2026-12-01', '2026-12-02'])
  expect(result.events[0]!.start_local).toBe('2026-12-01T22:00')
  const [path, init] = fetchSpy.mock.calls[0]!
  expect(path).toBe('/api/v1/events?from=2026-12-01&to=2026-12-03')
  expect(init).toMatchObject({ credentials: 'same-origin' })
  expect(init?.method).toBeUndefined()
  expect(init?.headers).not.toHaveProperty('X-XSRF-TOKEN')
})

test('an empty range is returned only from a successful load', async () => {
  stubFetch(jsonResponse({ timezone: 'Asia/Ho_Chi_Minh', from: '2026-12-01', to: '2026-12-02', events: [] }))
  expect((await getEventsInRange('2026-12-01', '2026-12-02')).events).toEqual([])

  stubFetch(jsonResponse({ message: 'Server Error' }, 500))
  const failed = await rejection(getEventsInRange('2026-12-01', '2026-12-02'))
  expect(failed.status).toBe(500)
  expect(failed.message).toBe('Server Error')

  stubFetch(jsonResponse({ message: 'Validation failed', errors: { to: ['Mỗi lần xem tối đa 42 ngày.'] } }, 422))
  const refused = await rejection(getEventsInRange('2026-12-01', '2027-02-01'))
  expect(refused.status).toBe(422)
  expect(refused.validation?.errors.to).toEqual(['Mỗi lần xem tối đa 42 ngày.'])
})

test.each([
  ['a missing local_dates', { ...overnight }],
  ['an empty local_dates', { ...overnightItem, local_dates: [] }],
  ['unordered local_dates', { ...overnightItem, local_dates: ['2026-12-02', '2026-12-01'] }],
  ['a malformed local date', { ...overnightItem, local_dates: ['01/12/2026'] }],
  ['an unknown event key', { ...overnightItem, all_day: false }],
  ['an end not after the start', { ...overnightItem, ends_at: overnight.starts_at }],
  ['a start_local with seconds', { ...overnightItem, start_local: '2026-12-01T22:00:00' }],
  ['an empty name', { ...overnightItem, name: '' }],
  ['an empty description', { ...overnightItem, description: '' }],
  ['a zero row_version', { ...overnightItem, row_version: 0 }],
])('getEventsInRange rejects an event with %s instead of rendering it', async (_label, item) => {
  stubFetch(jsonResponse({ timezone: 'Asia/Ho_Chi_Minh', from: '2026-12-01', to: '2026-12-03', events: [item] }))

  const error = await rejection(getEventsInRange('2026-12-01', '2026-12-03'))

  expect(error.status).toBe(200)
  expect(error.problem).toBeUndefined()
})

test('a name and description at their limits in non-BMP characters count code points like the server', async () => {
  const emojiName = '🎉'.repeat(200)
  const emojiDescription = '📅'.repeat(5000)
  expect(emojiName.length).toBe(400)
  const saved = { ...overnight, name: emojiName, description: emojiDescription }

  stubFetch(jsonResponse({ timezone: 'Asia/Ho_Chi_Minh', from: '2026-12-01', to: '2026-12-03', events: [{ ...overnightItem, ...saved }] }))
  expect((await getEventsInRange('2026-12-01', '2026-12-03')).events[0]!.name).toBe(emojiName)

  stubFetch(jsonResponse({ event: saved, account_revision: 3, data_epoch: 1 }, 201))
  expect((await createEvent({ ...createPayload, name: emojiName, description: emojiDescription })).event).toEqual(saved)

  stubFetch(jsonResponse({ event: { ...saved, row_version: 2 }, account_revision: 4, data_epoch: 1 }))
  expect((await updateEvent(eventId, { ...updatePayload, name: emojiName, description: emojiDescription })).event.row_version).toBe(2)
})

test.each([
  ['a name one code point over 200', { name: '🎉'.repeat(201) }],
  ['a description one code point over 5000', { description: '📅'.repeat(5001) }],
])('an event with %s is still rejected', async (_label, fields) => {
  stubFetch(jsonResponse({ timezone: 'Asia/Ho_Chi_Minh', from: '2026-12-01', to: '2026-12-03', events: [{ ...overnightItem, ...fields }] }))
  expect((await rejection(getEventsInRange('2026-12-01', '2026-12-03'))).status).toBe(200)

  stubFetch(jsonResponse({ event: { ...overnight, ...fields }, account_revision: 3, data_epoch: 1 }, 201))
  expect((await rejection(createEvent(createPayload))).status).toBe(201)
})

test('a range without its timezone or with an extra key is rejected', async () => {
  stubFetch(jsonResponse({ from: '2026-12-01', to: '2026-12-03', events: [] }))
  expect((await rejection(getEventsInRange('2026-12-01', '2026-12-03'))).status).toBe(200)

  stubFetch(jsonResponse({ timezone: 'Asia/Ho_Chi_Minh', from: '2026-12-01', to: '2026-12-03', events: [], total: 0 }))
  expect((await rejection(getEventsInRange('2026-12-01', '2026-12-03'))).status).toBe(200)
})

test('getEvent reads one event and a 404 is a not-found error distinct from a network failure', async () => {
  const fetchSpy = stubFetch(jsonResponse({ event: overnight }))
  expect((await getEvent(eventId)).event).toEqual(overnight)
  expect(fetchSpy.mock.calls[0]![0]).toBe(`/api/v1/events/${eventId}`)

  stubFetch(jsonResponse({ message: 'Event not found' }, 404))
  const notFound = await rejection(getEvent(otherEventId))
  expect(isEventNotFoundError(notFound)).toBe(true)
  expect(notFound.message).toBe('Event not found')

  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch')))
  const network: unknown = await getEvent(eventId).then(() => undefined, (reason: unknown) => reason)
  expect(network).toBeInstanceOf(TypeError)
  expect(isEventNotFoundError(network)).toBe(false)
})

test('createEvent posts one command with the XSRF token and the account-local times as typed', async () => {
  const fetchSpy = stubFetch(jsonResponse({ event: overnight, account_revision: 3, data_epoch: 1 }, 201))

  const result = await createEvent(createPayload)

  expect(result.event.end_local).toBe('2026-12-02T02:30')
  expect(fetchSpy).toHaveBeenCalledTimes(1)
  const [path, init] = fetchSpy.mock.calls[0]!
  expect(path).toBe('/api/v1/events')
  expect(init?.method).toBe('POST')
  expect(JSON.parse(init?.body as string)).toEqual(createPayload)
  expect(init?.headers).toMatchObject({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 'test-csrf-token' })
})

test('a refused create keeps the field errors for name, start_local, end_local and description', async () => {
  const errors = {
    name: ['Nhập tên sự kiện.'],
    start_local: ['Giờ bắt đầu không tồn tại ở múi giờ America/New_York do chuyển giờ.'],
    end_local: ['Thời gian kết thúc phải sau thời gian bắt đầu.'],
    description: ['Mô tả tối đa 5000 ký tự.'],
  }
  stubFetch(jsonResponse({ message: 'Validation failed', errors }, 422))

  const error = await rejection(createEvent({ ...createPayload, name: ' ' }))

  expect(error.status).toBe(422)
  expect(error.problem).toBeUndefined()
  expect(error.validation?.errors).toEqual(errors)
})

test('an acknowledgement that does not match the contract is never treated as saved', async () => {
  stubFetch(jsonResponse({ event: { ...overnight, start_local: undefined }, account_revision: 3, data_epoch: 1 }, 201))
  expect((await rejection(createEvent(createPayload))).status).toBe(201)

  stubFetch(jsonResponse({ event: overnight, account_revision: 3 }))
  expect((await rejection(updateEvent(eventId, updatePayload))).status).toBe(200)

  stubFetch(jsonResponse({ event: { ...overnight, recurrence: null }, account_revision: 3, data_epoch: 1 }))
  expect((await rejection(updateEvent(eventId, updatePayload))).status).toBe(200)
})

test('updateEvent patches the event at base_version and returns the new version', async () => {
  const saved = { ...overnight, name: 'Trực đêm muộn', description: 'Mang áo khoác', row_version: 2 }
  const fetchSpy = stubFetch(jsonResponse({ event: saved, account_revision: 4, data_epoch: 1 }))

  const result = await updateEvent(eventId, updatePayload)

  expect(result.event.row_version).toBe(2)
  const [path, init] = fetchSpy.mock.calls[0]!
  expect(path).toBe(`/api/v1/events/${eventId}`)
  expect(init?.method).toBe('PATCH')
  expect(JSON.parse(init?.body as string)).toEqual(updatePayload)
  expect(init?.headers).toMatchObject({ 'X-XSRF-TOKEN': 'test-csrf-token' })
})

test('a stale update carries the saved event whose row_version is the current_version', async () => {
  const current = { ...overnight, name: 'Từ thiết bị khác', row_version: 2 }
  stubFetch(jsonResponse({
    message: 'Conflict', code: 'version_conflict', resource_id: eventId, current_version: 2, current_snapshot: current,
  }, 409, 'application/problem+json'))

  const error = await rejection(updateEvent(eventId, updatePayload))

  expect(isEventVersionConflict(error)).toBe(true)
  expect(error.problem).toEqual({
    message: 'Conflict', code: 'version_conflict', resource_id: eventId, current_version: 2, current_snapshot: current,
  })
})

test.each([
  ['a snapshot that does not match its version', { current_version: 3, current_snapshot: overnight }],
  ['a snapshot of another event', { current_version: 1, current_snapshot: { ...overnight, id: otherEventId } }],
  ['a snapshot without local times', { current_version: 1, current_snapshot: { ...overnight, end_local: undefined } }],
])('a conflict with %s is not trusted', async (_label, fields) => {
  stubFetch(jsonResponse({ message: 'Conflict', code: 'version_conflict', resource_id: eventId, ...fields }, 409, 'application/problem+json'))

  const error = await rejection(updateEvent(eventId, updatePayload))

  expect(error.status).toBe(409)
  expect(error.problem).toBeUndefined()
  expect(isEventVersionConflict(error)).toBe(false)
})

test.each([
  ['stale_data_epoch', 409],
  ['idempotency_key_reused', 409],
  ['write_fence_active', 423],
] as const)('create, update and delete expose the %s state problem', async (code, status) => {
  stubFetch(jsonResponse({ message: 'Problem', code }, status, 'application/problem+json'))
  const created = await rejection(createEvent(createPayload))
  expect(created.status).toBe(status)
  expect(created.problem).toEqual({ message: 'Problem', code })

  stubFetch(jsonResponse({ message: 'Problem', code }, status, 'application/problem+json'))
  expect((await rejection(updateEvent(eventId, updatePayload))).problem).toEqual({ message: 'Problem', code })

  stubFetch(jsonResponse({ message: 'Problem', code }, status, 'application/problem+json'))
  expect((await rejection(deleteEvent(eventId, deletePayload))).problem).toEqual({ message: 'Problem', code })
})

test('create never accepts a version conflict as its problem', async () => {
  stubFetch(jsonResponse({
    message: 'Conflict', code: 'version_conflict', resource_id: eventId, current_version: 1, current_snapshot: overnight,
  }, 409, 'application/problem+json'))

  expect((await rejection(createEvent(createPayload))).problem).toBeUndefined()
})

test('deleteEvent sends the command in a DELETE body and returns the acknowledgement', async () => {
  const acknowledgement = { deleted_event_id: eventId, account_revision: 6, data_epoch: 1 }
  const fetchSpy = stubFetch(jsonResponse(acknowledgement))

  expect(await deleteEvent(eventId, deletePayload)).toEqual(acknowledgement)
  const [path, init] = fetchSpy.mock.calls[0]!
  expect(path).toBe(`/api/v1/events/${eventId}`)
  expect(init?.method).toBe('DELETE')
  expect(JSON.parse(init?.body as string)).toEqual(deletePayload)
  expect(init?.headers).toMatchObject({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 'test-csrf-token' })
})

test.each([
  ['an extra key', { deleted_event_id: eventId, account_revision: 6, data_epoch: 1, trashed: true }],
  ['a zero account_revision', { deleted_event_id: eventId, account_revision: 0, data_epoch: 1 }],
  ['an empty deleted_event_id', { deleted_event_id: '', account_revision: 6, data_epoch: 1 }],
])('a delete acknowledgement with %s is never treated as deleted', async (_label, body) => {
  stubFetch(jsonResponse(body))

  expect((await rejection(deleteEvent(eventId, deletePayload))).status).toBe(200)
})

test('a stale delete carries the saved event and a missing event is not found', async () => {
  const current = { ...overnight, row_version: 3 }
  stubFetch(jsonResponse({
    message: 'Conflict', code: 'version_conflict', resource_id: eventId, current_version: 3, current_snapshot: current,
  }, 409, 'application/problem+json'))
  expect((await rejection(deleteEvent(eventId, deletePayload))).problem).toMatchObject({ code: 'version_conflict', current_snapshot: current })

  stubFetch(jsonResponse({ message: 'Event not found' }, 404))
  const missing = await rejection(deleteEvent(eventId, deletePayload))
  expect(isEventNotFoundError(missing)).toBe(true)
  expect(missing.problem).toBeUndefined()
})

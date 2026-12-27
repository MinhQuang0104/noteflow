import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import * as eventsApi from '../../api/events'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import { EPOCH_CHANGED_MESSAGE, useSyncStore } from '../../stores/sync'
import EventDeleteDialog from '../EventDeleteDialog.vue'
import EventFormDialog from '../EventFormDialog.vue'

const savedEvent: eventsApi.CalendarEvent = {
  id: 'e1111111-2026-4444-9999-000000000001',
  name: 'Họp nhóm',
  description: 'Phòng A',
  starts_at: '2026-09-19T02:00:00Z',
  ends_at: '2026-09-19T03:00:00Z',
  start_local: '2026-09-19T09:00',
  end_local: '2026-09-19T10:00',
  row_version: 3,
}

let queryClient: QueryClient
let opener: HTMLButtonElement

function mountForm(event: eventsApi.CalendarEvent | null = null) {
  opener = document.createElement('button')
  opener.textContent = 'Tạo sự kiện'
  document.body.appendChild(opener)
  opener.focus()
  return mount(EventFormDialog, {
    attachTo: document.body,
    props: { event, defaultDate: '2026-09-19' },
    global: { plugins: [[VueQueryPlugin, { queryClient }]] },
  })
}

type Wrapper = ReturnType<typeof mountForm>

async function fill(wrapper: Wrapper, values: Record<string, string>) {
  for (const [id, value] of Object.entries(values)) {
    await wrapper.get(`[data-testid="event-form-${id}"]`).setValue(value)
  }
}

function mutationResult(event: eventsApi.CalendarEvent): eventsApi.EventMutationResult {
  return { event, account_revision: 5, data_epoch: 2 }
}

beforeEach(() => {
  setActivePinia(createPinia())
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.restoreAllMocks()

  const auth = useAuthStore()
  auth.owner = { id: 1, name: 'NoteFlow Owner', email: 'owner@example.test' }
  auth.status = 'authenticated'
  auth.generation = 1

  const account = useAccountStore()
  account.context = {
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: '2026-09-19',
    week: { start_date: '2026-09-14', end_date: '2026-09-20' },
    account_revision: 4,
    data_epoch: 2,
    write_state: 'open',
  }
  account.status = 'ready'
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
})

test('Lưu sends nothing while the account write fence is held and keeps every entered value', async () => {
  const create = vi.spyOn(eventsApi, 'createEvent').mockResolvedValue(mutationResult(savedEvent))
  const account = useAccountStore()
  account.context = { ...account.context!, write_state: 'locked_for_import' }
  const wrapper = mountForm()

  await fill(wrapper, { name: 'Họp nhóm', 'start-time': '09:00', 'end-time': '10:00', description: 'Phòng B' })
  await wrapper.get('[data-testid="event-form"]').trigger('submit')
  await flushPromises()

  expect(create).not.toHaveBeenCalled()
  expect(useSyncStore().reconcileBeforeWrite).not.toHaveBeenCalled()
  expect(wrapper.get('[data-testid="event-form-error"]').text()).toContain('tạm khóa ghi')
  expect(wrapper.emitted('saved')).toBeUndefined()
  expect(wrapper.get('[data-testid="event-form-name"]').element).toHaveProperty('value', 'Họp nhóm')
  expect(wrapper.get('[data-testid="event-form-description"]').element).toHaveProperty('value', 'Phòng B')
  expect(wrapper.get('[data-testid="event-form-save"]').attributes('disabled')).toBeUndefined()
  wrapper.unmount()
})

test('an edit sends no update while a local restore outcome is unknown', async () => {
  const update = vi.spyOn(eventsApi, 'updateEvent').mockResolvedValue(mutationResult(savedEvent))
  const release = useSyncStore().registerWriteBlocker(() => 'Chưa rõ kết quả khôi phục.')
  const wrapper = mountForm(savedEvent)

  await fill(wrapper, { name: 'Họp nhóm tuần' })
  await wrapper.get('[data-testid="event-form"]').trigger('submit')
  await flushPromises()

  expect(update).not.toHaveBeenCalled()
  expect(wrapper.get('[data-testid="event-form-error"]').text()).toContain('Chưa rõ kết quả khôi phục.')
  expect(wrapper.get('[data-testid="event-form-name"]').element).toHaveProperty('value', 'Họp nhóm tuần')
  release()
  wrapper.unmount()
})

test('Lưu sends nothing when the write check finds the fence closed on the server', async () => {
  const create = vi.spyOn(eventsApi, 'createEvent').mockResolvedValue(mutationResult(savedEvent))
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockResolvedValue({ allowed: false, reason: 'Đang khôi phục.', fenced: true })
  const wrapper = mountForm()

  await fill(wrapper, { name: 'Họp nhóm' })
  await wrapper.get('[data-testid="event-form"]').trigger('submit')
  await flushPromises()

  expect(useSyncStore().reconcileBeforeWrite).toHaveBeenCalledTimes(1)
  expect(create).not.toHaveBeenCalled()
  expect(wrapper.get('[data-testid="event-form-error"]').text()).toContain('Đang khôi phục.')
  expect(wrapper.emitted('saved')).toBeUndefined()
  wrapper.unmount()
})

afterEach(() => {
  document.body.innerHTML = ''
})

test.each([['create', null], ['edit', savedEvent]] as const)('Story 7.11: %s sends nothing when the data was restored while the form was open, and keeps the input', async (_action, event) => {
  const create = vi.spyOn(eventsApi, 'createEvent').mockResolvedValue(mutationResult(savedEvent))
  const update = vi.spyOn(eventsApi, 'updateEvent').mockResolvedValue(mutationResult(savedEvent))
  const wrapper = mountForm(event)
  await fill(wrapper, { name: 'Họp trước khôi phục' })
  // The write check itself finds the restore: writes are open again, but in a new data epoch.
  const account = useAccountStore()
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockImplementation(async () => {
    account.context = { ...account.context!, data_epoch: 3 }
    return { allowed: true }
  })

  for (let attempt = 0; attempt < 2; attempt += 1) {
    await wrapper.get('[data-testid="event-form"]').trigger('submit')
    await flushPromises()
    expect(create).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="event-form-error"]').text()).toContain(EPOCH_CHANGED_MESSAGE)
  }

  expect(wrapper.emitted('saved')).toBeUndefined()
  expect(wrapper.get('[data-testid="event-form-name"]').element).toHaveProperty('value', 'Họp trước khôi phục')
  expect(wrapper.get('[data-testid="event-form-cancel"]').attributes('disabled')).toBeUndefined()
  wrapper.unmount()
})

test('it shows labelled fields and states the account timezone', () => {
  const wrapper = mountForm()
  const labelOf = (id: string) => wrapper.get(`label[for="event-form-${id}"]`).text()

  expect(labelOf('name')).toBe('Tên sự kiện')
  expect(labelOf('start-date')).toBe('Ngày bắt đầu')
  expect(labelOf('start-time')).toBe('Giờ bắt đầu')
  expect(labelOf('end-date')).toBe('Ngày kết thúc')
  expect(labelOf('end-time')).toBe('Giờ kết thúc')
  expect(labelOf('description')).toContain('Mô tả')
  expect(wrapper.get('[data-testid="event-form-timezone"]').text()).toContain('Asia/Ho_Chi_Minh')
  expect(wrapper.get('[data-testid="event-form-start-date"]').element).toHaveProperty('value', '2026-09-19')
  wrapper.unmount()
})

test('Lưu sends one create with the account-local times and invalidates every events query', async () => {
  const create = vi.spyOn(eventsApi, 'createEvent').mockResolvedValue(mutationResult(savedEvent))
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const wrapper = mountForm()

  await fill(wrapper, { name: '  Họp nhóm  ', 'start-time': '09:00', 'end-time': '10:30', description: '' })
  await wrapper.get('[data-testid="event-form"]').trigger('submit')
  await flushPromises()

  expect(create).toHaveBeenCalledTimes(1)
  expect(create).toHaveBeenCalledWith(expect.objectContaining({
    name: 'Họp nhóm',
    start_local: '2026-09-19T09:00',
    end_local: '2026-09-19T10:30',
    description: null,
    data_epoch: 2,
  }))
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['events'] })
  expect(wrapper.emitted('saved')).toEqual([[savedEvent]])
  wrapper.unmount()
})

test('an event may cross midnight', async () => {
  const create = vi.spyOn(eventsApi, 'createEvent').mockResolvedValue(mutationResult(savedEvent))
  const wrapper = mountForm()

  await fill(wrapper, { name: 'Trực đêm', 'start-time': '22:00', 'end-date': '2026-09-20', 'end-time': '01:00' })
  await wrapper.get('[data-testid="event-form"]').trigger('submit')
  await flushPromises()

  expect(create).toHaveBeenCalledWith(expect.objectContaining({
    start_local: '2026-09-19T22:00',
    end_local: '2026-09-20T01:00',
  }))
  wrapper.unmount()
})

test('Lưu on an edit sends one update with the latest base_version and invalidates every events query', async () => {
  const update = vi.spyOn(eventsApi, 'updateEvent').mockResolvedValue(mutationResult({ ...savedEvent, row_version: 4 }))
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const wrapper = mountForm(savedEvent)

  expect(wrapper.get('[data-testid="event-form-name"]').element).toHaveProperty('value', 'Họp nhóm')
  expect(wrapper.get('[data-testid="event-form-end-time"]').element).toHaveProperty('value', '10:00')
  await fill(wrapper, { name: 'Họp nhóm tuần' })
  await wrapper.get('[data-testid="event-form"]').trigger('submit')
  await flushPromises()

  expect(update).toHaveBeenCalledTimes(1)
  expect(update).toHaveBeenCalledWith(savedEvent.id, expect.objectContaining({
    base_version: 3,
    name: 'Họp nhóm tuần',
    description: 'Phòng A',
  }))
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['events'] })
  wrapper.unmount()
})

test('an end not after the start is flagged on the end field before submit and nothing is sent', async () => {
  const create = vi.spyOn(eventsApi, 'createEvent')
  const wrapper = mountForm()

  await fill(wrapper, { name: 'Sai giờ', 'start-time': '10:00', 'end-time': '09:00' })
  expect(wrapper.get('[data-testid="event-form-end-error"]').text()).toContain('sau thời gian bắt đầu')
  expect(wrapper.find('[data-testid="event-form-start-error"]').exists()).toBe(false)

  await wrapper.get('[data-testid="event-form"]').trigger('submit')
  await flushPromises()

  expect(create).not.toHaveBeenCalled()
  expect(wrapper.emitted('saved')).toBeUndefined()
  expect(document.activeElement).toBe(wrapper.get('[data-testid="event-form-end-date"]').element)
  wrapper.unmount()
})

test('Story 7.15 AC-2: a start before 1900 is flagged on the start field and nothing is sent', async () => {
  const create = vi.spyOn(eventsApi, 'createEvent')
  const wrapper = mountForm()
  expect(wrapper.get('[data-testid="event-form-start-date"]').attributes('min')).toBe('1900-01-01')
  expect(wrapper.get('[data-testid="event-form-end-date"]').attributes('min')).toBe('1900-01-01')

  await fill(wrapper, { name: 'Quá xa', 'start-date': '1899-12-31', 'end-date': '1900-01-01' })
  // A year being typed passes through small values, so nothing is flagged before a submit.
  expect(wrapper.find('[data-testid="event-form-start-error"]').exists()).toBe(false)
  await wrapper.get('[data-testid="event-form"]').trigger('submit')
  await flushPromises()

  expect(create).not.toHaveBeenCalled()
  expect(wrapper.get('[data-testid="event-form-start-error"]').text()).toContain('từ năm 1900')
  expect(wrapper.find('[data-testid="event-form-end-error"]').exists()).toBe(false)
  expect(document.activeElement).toBe(wrapper.get('[data-testid="event-form-start-date"]').element)
  wrapper.unmount()
})

test('Story 7.15 AC-2: start and end before 1900 are both flagged on an edit, and 1900-01-01 is sent', async () => {
  const update = vi.spyOn(eventsApi, 'updateEvent').mockResolvedValue(mutationResult(savedEvent))
  const wrapper = mountForm({ ...savedEvent, start_local: '1899-12-31T09:00', end_local: '1899-12-31T10:00' })

  await wrapper.get('[data-testid="event-form"]').trigger('submit')
  await flushPromises()
  expect(update).not.toHaveBeenCalled()
  expect(wrapper.get('[data-testid="event-form-start-error"]').text()).toContain('từ năm 1900')
  expect(wrapper.get('[data-testid="event-form-end-error"]').text()).toContain('từ năm 1900')

  await fill(wrapper, { 'start-date': '1900-01-01', 'end-date': '1900-01-01' })
  await wrapper.get('[data-testid="event-form"]').trigger('submit')
  await flushPromises()
  expect(update).toHaveBeenCalledWith(savedEvent.id, expect.objectContaining({
    start_local: '1900-01-01T09:00',
    end_local: '1900-01-01T10:00',
  }))
  wrapper.unmount()
})

test('a blank name is flagged on the name field and nothing is sent', async () => {
  const create = vi.spyOn(eventsApi, 'createEvent')
  const wrapper = mountForm()

  await wrapper.get('[data-testid="event-form"]').trigger('submit')
  await flushPromises()

  expect(wrapper.get('[data-testid="event-form-name-error"]').text()).toContain('Nhập tên')
  expect(create).not.toHaveBeenCalled()
  wrapper.unmount()
})

test('a field error from the server appears next to its field and keeps every entered value', async () => {
  vi.spyOn(eventsApi, 'createEvent').mockRejectedValue(
    new eventsApi.EventApiError('Dữ liệu không hợp lệ.', 422, undefined, {
      message: 'Dữ liệu không hợp lệ.',
      errors: { start_local: ['Thời gian bắt đầu không tồn tại trong múi giờ tài khoản.'] },
    }),
  )
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const wrapper = mountForm()

  await fill(wrapper, { name: 'Họp', 'start-time': '09:00', 'end-time': '10:00', description: 'Ghi chú' })
  await wrapper.get('[data-testid="event-form"]').trigger('submit')
  await flushPromises()

  expect(wrapper.get('[data-testid="event-form-start-error"]').text()).toContain('không tồn tại')
  expect(wrapper.find('[data-testid="event-form-end-error"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="event-form-name"]').element).toHaveProperty('value', 'Họp')
  expect(wrapper.get('[data-testid="event-form-start-time"]').element).toHaveProperty('value', '09:00')
  expect(wrapper.get('[data-testid="event-form-end-time"]').element).toHaveProperty('value', '10:00')
  expect(wrapper.get('[data-testid="event-form-description"]').element).toHaveProperty('value', 'Ghi chú')
  expect(wrapper.emitted('saved')).toBeUndefined()
  expect(invalidate).not.toHaveBeenCalled()
  wrapper.unmount()
})

test('Hủy closes without a request', async () => {
  const create = vi.spyOn(eventsApi, 'createEvent')
  const update = vi.spyOn(eventsApi, 'updateEvent')
  const wrapper = mountForm()

  await fill(wrapper, { name: 'Bỏ dở' })
  await wrapper.get('[data-testid="event-form-cancel"]').trigger('click')

  expect(wrapper.emitted('cancel')).toHaveLength(1)
  expect(create).not.toHaveBeenCalled()
  expect(update).not.toHaveBeenCalled()
  wrapper.unmount()
})

test('a stale-version response keeps the input, shows the saved values and the next save uses the saved version', async () => {
  const saved = { ...savedEvent, name: 'Tên đã lưu ở máy khác', row_version: 7 }
  const update = vi.spyOn(eventsApi, 'updateEvent')
    .mockRejectedValueOnce(new eventsApi.EventApiError('Phiên bản cũ.', 409, {
      message: 'Phiên bản cũ.',
      code: 'version_conflict',
      resource_id: savedEvent.id,
      current_version: 7,
      current_snapshot: saved,
    }))
    .mockResolvedValueOnce(mutationResult({ ...saved, row_version: 8 }))
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const wrapper = mountForm(savedEvent)

  await fill(wrapper, { name: 'Tên tôi nhập' })
  await wrapper.get('[data-testid="event-form"]').trigger('submit')
  await flushPromises()

  expect(wrapper.get('[data-testid="event-form-conflict"]').text()).toContain('Sự kiện đã thay đổi')
  expect(wrapper.get('[data-testid="event-form-conflict-name"]').text()).toBe('Tên đã lưu ở máy khác')
  expect(wrapper.get('[data-testid="event-form-conflict-start"]').text()).toBe('2026-09-19 09:00')
  expect(wrapper.get('[data-testid="event-form-name"]').element).toHaveProperty('value', 'Tên tôi nhập')
  expect(wrapper.emitted('saved')).toBeUndefined()
  expect(invalidate).not.toHaveBeenCalled()

  await wrapper.get('[data-testid="event-form"]').trigger('submit')
  await flushPromises()

  expect(update).toHaveBeenCalledTimes(2)
  expect(update).toHaveBeenLastCalledWith(savedEvent.id, expect.objectContaining({ base_version: 7, name: 'Tên tôi nhập' }))
  expect(wrapper.emitted('saved')).toHaveLength(1)
  wrapper.unmount()
})

async function save(wrapper: Wrapper): Promise<string> {
  await wrapper.get('[data-testid="event-form"]').trigger('submit')
  await flushPromises()
  const error = wrapper.find('[data-testid="event-form-error"]')
  return error.exists() ? error.text() : ''
}

const UNKNOWN = 'Chưa xác định được sự kiện đã được lưu hay chưa.'

test.each([
  [401, 'đăng nhập lại'],
  [419, 'Phiên bảo mật đã hết hạn'],
  [429, 'Quá nhiều yêu cầu'],
])('Story 7.16 AC-1: a %i is explained in Vietnamese without the server text, and the next save is a new command', async (status, reason) => {
  const create = vi.spyOn(eventsApi, 'createEvent').mockRejectedValue(new eventsApi.EventApiError('Refused by server', status))
  const wrapper = mountForm()
  await fill(wrapper, { name: 'Họp' })

  const text = await save(wrapper)
  expect(text).toContain('Chưa lưu được sự kiện.')
  expect(text).toContain(reason)
  expect(text).not.toContain('Refused')

  await save(wrapper)
  expect(create.mock.calls[1]![0].command_id).not.toBe(create.mock.calls[0]![0].command_id)
  wrapper.unmount()
})

test('Story 7.16 AC-1: an English field error of the server is replaced by a Vietnamese one at the same field', async () => {
  vi.spyOn(eventsApi, 'createEvent').mockRejectedValue(new eventsApi.EventApiError('Validation failed', 422, undefined, {
    message: 'Validation failed',
    errors: { name: ['The name field must be a string.'], command_id: ['The command_id field is required.'] },
  }))
  const wrapper = mountForm()
  await fill(wrapper, { name: 'Họp' })

  const text = await save(wrapper)
  expect(wrapper.get('[data-testid="event-form-name-error"]').text()).toBe('Tên sự kiện không hợp lệ.')
  expect(text).not.toContain('The command_id')
  wrapper.unmount()
})

test.each([
  ['a lost answer', () => new TypeError('Failed to fetch')],
  ['a server error', () => new eventsApi.EventApiError('Server Error', 503)],
])('Story 7.16 AC-2: %s to a create is shown as unknown, the events are loaded again and the same form repeats the command', async (_label, error) => {
  const create = vi.spyOn(eventsApi, 'createEvent')
    .mockRejectedValueOnce(error())
    .mockResolvedValueOnce(mutationResult(savedEvent))
  const update = vi.spyOn(eventsApi, 'updateEvent')
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const wrapper = mountForm()
  await fill(wrapper, { name: 'Họp nhóm', description: 'Phòng A' })

  const text = await save(wrapper)
  expect(text).toContain(UNKNOWN)
  expect(text).not.toContain('Chưa lưu được')
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['events'] })
  expect(wrapper.emitted('saved')).toBeUndefined()

  await save(wrapper)
  expect(create).toHaveBeenCalledTimes(2)
  expect(create.mock.calls[1]).toEqual(create.mock.calls[0])
  expect(update).not.toHaveBeenCalled()
  expect(wrapper.emitted('saved')).toEqual([[savedEvent]])
  wrapper.unmount()
})

test('Story 7.16 AC-3: after a lost create answer an edited form first repeats the first command and then updates the returned event', async () => {
  const created = { ...savedEvent, name: 'Họp nhóm', row_version: 1 }
  const updated = { ...created, name: 'Họp nhóm tuần', row_version: 2 }
  const create = vi.spyOn(eventsApi, 'createEvent')
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(mutationResult(created))
  const update = vi.spyOn(eventsApi, 'updateEvent').mockResolvedValue(mutationResult(updated))
  const wrapper = mountForm()
  await fill(wrapper, { name: 'Họp nhóm' })
  await save(wrapper)

  await fill(wrapper, { name: 'Họp nhóm tuần', description: 'Phòng B' })
  await save(wrapper)

  expect(create).toHaveBeenCalledTimes(2)
  expect(create.mock.calls[1]).toEqual(create.mock.calls[0])
  expect(update).toHaveBeenCalledExactlyOnceWith(created.id, expect.objectContaining({
    base_version: 1, name: 'Họp nhóm tuần', description: 'Phòng B', data_epoch: 2,
  }))
  expect(update.mock.calls[0]![1].command_id).not.toBe(create.mock.calls[0]![0].command_id)
  expect(create.mock.invocationCallOrder[1]).toBeLessThan(update.mock.invocationCallOrder[0]!)
  expect(wrapper.emitted('saved')).toEqual([[updated]])
  wrapper.unmount()
})

test('Story 7.16 AC-3: a refused repeat keeps the first command, and a failed update never creates a second event', async () => {
  const created = { ...savedEvent, row_version: 1 }
  const create = vi.spyOn(eventsApi, 'createEvent')
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockRejectedValueOnce(new eventsApi.EventApiError('Too Many Attempts.', 429))
    .mockResolvedValueOnce(mutationResult(created))
  const update = vi.spyOn(eventsApi, 'updateEvent')
    .mockRejectedValueOnce(new eventsApi.EventApiError('Too Many Attempts.', 429))
    .mockResolvedValueOnce(mutationResult({ ...created, row_version: 2 }))
  const wrapper = mountForm()
  await fill(wrapper, { name: 'Bản đầu' })
  await save(wrapper)
  await fill(wrapper, { name: 'Bản sửa' })

  const refused = await save(wrapper)
  expect(refused).toContain(UNKNOWN)
  expect(refused).toContain('Quá nhiều yêu cầu')
  expect(update).not.toHaveBeenCalled()

  // The create is acknowledged now, but its edits are refused.
  expect(await save(wrapper)).toContain('Quá nhiều yêu cầu')
  expect(create).toHaveBeenCalledTimes(3)
  expect(new Set(create.mock.calls.map(([payload]) => payload.command_id)).size).toBe(1)
  expect(wrapper.emitted('saved')).toBeUndefined()

  await save(wrapper)
  expect(create).toHaveBeenCalledTimes(3)
  expect(update).toHaveBeenCalledTimes(2)
  expect(update).toHaveBeenLastCalledWith(created.id, expect.objectContaining({ base_version: 1, name: 'Bản sửa' }))
  expect(wrapper.emitted('saved')).toHaveLength(1)
  wrapper.unmount()
})

test('Story 7.16: an edited form repeats an update with a lost answer before it sends the newer values', async () => {
  const first = { ...savedEvent, name: 'Lần một', row_version: 4 }
  const update = vi.spyOn(eventsApi, 'updateEvent')
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(mutationResult(first))
    .mockResolvedValueOnce(mutationResult({ ...first, name: 'Lần hai', row_version: 5 }))
  const wrapper = mountForm(savedEvent)
  await fill(wrapper, { name: 'Lần một' })
  await save(wrapper)
  await fill(wrapper, { name: 'Lần hai' })
  await save(wrapper)

  expect(update).toHaveBeenCalledTimes(3)
  expect(update.mock.calls[1]).toEqual(update.mock.calls[0])
  expect(update).toHaveBeenLastCalledWith(savedEvent.id, expect.objectContaining({ base_version: 4, name: 'Lần hai' }))
  expect(wrapper.emitted('saved')).toHaveLength(1)
  wrapper.unmount()
})

test('Story 7.16: a repeat refused with stale_data_epoch leaves the outcome unknown and nothing goes into the new epoch', async () => {
  const create = vi.spyOn(eventsApi, 'createEvent')
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockRejectedValueOnce(new eventsApi.EventApiError('Epoch', 409, { code: 'stale_data_epoch', message: 'Epoch' }))
  const wrapper = mountForm()
  await fill(wrapper, { name: 'Họp' })
  await save(wrapper)

  const refused = await save(wrapper)
  expect(refused).toContain(UNKNOWN)
  expect(refused).toContain('Hãy tải lại')
  expect(refused).not.toContain('Chưa lưu được')
  expect(create.mock.calls[1]).toEqual(create.mock.calls[0])

  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 3 }
  const held = await save(wrapper)
  expect(held).toContain(UNKNOWN)
  expect(held).toContain(EPOCH_CHANGED_MESSAGE)
  expect(create).toHaveBeenCalledTimes(2)
  wrapper.unmount()
})

test('Story 7.16: a create with a lost answer is never repeated in another data epoch', async () => {
  const create = vi.spyOn(eventsApi, 'createEvent').mockRejectedValue(new TypeError('Failed to fetch'))
  const wrapper = mountForm()
  await fill(wrapper, { name: 'Họp' })
  await save(wrapper)
  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 3 }

  expect(await save(wrapper)).toContain(EPOCH_CHANGED_MESSAGE)
  expect(create).toHaveBeenCalledTimes(1)
  wrapper.unmount()
})

const lost = () => new TypeError('Failed to fetch')
const tooMany = () => new eventsApi.EventApiError('Too Many Attempts.', 429)
const nameOf = (wrapper: Wrapper) => wrapper.get<HTMLInputElement>('[data-testid="event-form-name"]').element.value

/** Saves this name in a form of its own, which is closed afterwards. */
async function saveOnce(event: eventsApi.CalendarEvent | null, name: string) {
  const wrapper = mountForm(event)
  await fill(wrapper, { name })
  const text = await save(wrapper)
  const saved = wrapper.emitted('saved')
  wrapper.unmount()
  return { text, saved }
}

test('Story 7.19 AC-1: a lost update is still unknown in a form opened again, which continues it with the identical request, also after a 429', async () => {
  const update = vi.spyOn(eventsApi, 'updateEvent')
    .mockRejectedValueOnce(lost())
    .mockRejectedValueOnce(tooMany())
    .mockResolvedValueOnce(mutationResult({ ...savedEvent, name: 'Lần một', row_version: 4 }))
  await saveOnce(savedEvent, 'Lần một')

  const second = mountForm(savedEvent)
  expect(second.get('[data-testid="event-form-error"]').text()).toContain(UNKNOWN)
  expect(nameOf(second)).toBe('Lần một')
  const refused = await save(second)
  expect(refused).toContain(UNKNOWN)
  expect(refused).toContain('Quá nhiều yêu cầu')
  second.unmount()

  // The list was read again meanwhile: the form still continues the lost save.
  const third = mountForm({ ...savedEvent, name: 'Lần một', row_version: 4 })
  await save(third)
  expect(update).toHaveBeenCalledTimes(3)
  expect(update.mock.calls[1]).toEqual(update.mock.calls[0])
  expect(update.mock.calls[2]).toEqual(update.mock.calls[0])
  expect(third.emitted('saved')).toHaveLength(1)
  third.unmount()
})

test('Story 7.19 AC-2: other content waits for the lost update and follows on its version, then the first content again', async () => {
  const update = vi.spyOn(eventsApi, 'updateEvent')
    .mockRejectedValueOnce(lost())
    .mockResolvedValueOnce(mutationResult({ ...savedEvent, name: 'Một', row_version: 4 }))
    .mockRejectedValueOnce(lost())
    .mockResolvedValueOnce(mutationResult({ ...savedEvent, name: 'Hai', row_version: 5 }))
    .mockResolvedValueOnce(mutationResult({ ...savedEvent, name: 'Một', row_version: 6 }))
  await saveOnce(savedEvent, 'Một')
  await saveOnce(savedEvent, 'Hai')
  const last = await saveOnce(savedEvent, 'Một')

  expect(update.mock.calls.map(([, request]) => [request.name, request.base_version]))
    .toEqual([['Một', 3], ['Một', 3], ['Hai', 4], ['Hai', 4], ['Một', 5]])
  expect(update.mock.calls[1]).toEqual(update.mock.calls[0])
  expect(update.mock.calls[3]).toEqual(update.mock.calls[2])
  expect(last.saved).toHaveLength(1)
})

test('Story 7.19 AC-4: a new form repeats a cancelled lost create only for the same content, and other content is a new event', async () => {
  const create = vi.spyOn(eventsApi, 'createEvent')
    .mockRejectedValueOnce(lost())
    .mockResolvedValueOnce(mutationResult({ ...savedEvent, id: 'other', name: 'Khác' }))
    .mockRejectedValueOnce(tooMany())
    .mockResolvedValueOnce(mutationResult(savedEvent))
  const update = vi.spyOn(eventsApi, 'updateEvent')
  await saveOnce(null, 'Họp nhóm')
  expect((await saveOnce(null, 'Khác')).saved).toHaveLength(1)
  expect((await saveOnce(null, 'Họp nhóm')).text).toContain(UNKNOWN)
  expect((await saveOnce(null, 'Họp nhóm')).saved).toHaveLength(1)

  expect(create.mock.calls[1]![0].command_id).not.toBe(create.mock.calls[0]![0].command_id)
  expect(create.mock.calls[2]).toEqual(create.mock.calls[0])
  expect(create.mock.calls[3]).toEqual(create.mock.calls[0])
  expect(update).not.toHaveBeenCalled()
})

test('Story 7.19 AC-3: a time edited after a lost create, also after a refused repeat, is saved on the one created event', async () => {
  const created = { ...savedEvent, row_version: 1 }
  const updated = { ...created, start_local: '2026-09-20T13:15', end_local: '2026-09-20T14:45', row_version: 2 }
  const create = vi.spyOn(eventsApi, 'createEvent')
    .mockRejectedValueOnce(lost())
    .mockRejectedValueOnce(tooMany())
    .mockResolvedValueOnce(mutationResult(created))
  const update = vi.spyOn(eventsApi, 'updateEvent').mockResolvedValue(mutationResult(updated))
  const wrapper = mountForm()
  await fill(wrapper, { name: 'Họp nhóm', 'start-time': '09:00', 'end-time': '10:00', description: 'Phòng A' })
  await save(wrapper)
  await fill(wrapper, { 'start-date': '2026-09-20', 'start-time': '13:15', 'end-date': '2026-09-20', 'end-time': '14:45' })
  expect(await save(wrapper)).toContain(UNKNOWN)
  await save(wrapper)

  expect(create.mock.calls[0]![0]).toMatchObject({ start_local: '2026-09-19T09:00', end_local: '2026-09-19T10:00' })
  expect(create.mock.calls[1]).toEqual(create.mock.calls[0])
  expect(create.mock.calls[2]).toEqual(create.mock.calls[0])
  expect(update).toHaveBeenCalledExactlyOnceWith(created.id, expect.objectContaining({
    base_version: 1,
    name: 'Họp nhóm',
    start_local: '2026-09-20T13:15',
    end_local: '2026-09-20T14:45',
    description: 'Phòng A',
  }))
  expect(wrapper.emitted('saved')).toEqual([[updated]])
  wrapper.unmount()
})

test('Story 7.19 AC-3: an open form whose lost create was invalid creates the event with the corrected content', async () => {
  const create = vi.spyOn(eventsApi, 'createEvent')
    .mockRejectedValueOnce(lost())
    .mockRejectedValueOnce(new eventsApi.EventApiError('Invalid', 422))
    .mockResolvedValueOnce(mutationResult(savedEvent))
  const wrapper = mountForm()
  await fill(wrapper, { name: 'Sai' })
  await save(wrapper)
  await fill(wrapper, { name: 'Đúng' })
  await save(wrapper)
  expect(create.mock.calls.map(([request]) => request.name)).toEqual(['Sai', 'Sai', 'Đúng'])
  expect(wrapper.emitted('saved')).toHaveLength(1)
  wrapper.unmount()
})

test.each([
  ['create', null],
  ['update', savedEvent],
] as const)('Story 7.19 AC-6: a lost %s is not sent into a new data epoch by a form opened there', async (kind, event) => {
  const answer = { ...mutationResult(savedEvent), data_epoch: 3 }
  const create = vi.spyOn(eventsApi, 'createEvent').mockRejectedValueOnce(lost()).mockResolvedValueOnce(answer)
  const update = vi.spyOn(eventsApi, 'updateEvent').mockRejectedValueOnce(lost()).mockResolvedValueOnce(answer)
  await saveOnce(event, 'Họp nhóm')
  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 3 }
  await flushPromises()
  await saveOnce(event, 'Họp nhóm')

  const requests = kind === 'create'
    ? create.mock.calls.map(([request]) => request)
    : update.mock.calls.map(([, request]) => request)
  expect(requests.map((request) => request.data_epoch)).toEqual([2, 3])
  expect(requests[1]!.command_id).not.toBe(requests[0]!.command_id)
})

test('Story 7.19 AC-4: the event of a lost create that was deleted since then is created again by the same content', async () => {
  const create = vi.spyOn(eventsApi, 'createEvent')
    .mockRejectedValueOnce(lost())
    .mockResolvedValueOnce(mutationResult(savedEvent))
  vi.spyOn(eventsApi, 'deleteEvent').mockResolvedValue({ deleted_event_id: savedEvent.id, account_revision: 5, data_epoch: 2 })
  await saveOnce(null, 'Họp nhóm')

  const dialog = mount(EventDeleteDialog, {
    props: { event: { ...savedEvent, description: null, row_version: 1 } },
    global: { plugins: [[VueQueryPlugin, { queryClient }]] },
  })
  await dialog.get('[data-testid="event-delete-confirm"]').trigger('click')
  await flushPromises()
  dialog.unmount()

  await saveOnce(null, 'Họp nhóm')
  expect(create.mock.calls[1]![0].command_id).not.toBe(create.mock.calls[0]![0].command_id)
})

test('the focus starts on the name, is trapped and returns to the trigger on close', async () => {
  const wrapper = mountForm()
  const name = wrapper.get<HTMLElement>('[data-testid="event-form-name"]').element
  const save = wrapper.get<HTMLElement>('[data-testid="event-form-save"]').element
  expect(document.activeElement).toBe(name)

  save.focus()
  const forward = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
  save.dispatchEvent(forward)
  expect(forward.defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(name)

  const backward = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
  name.dispatchEvent(backward)
  expect(backward.defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(wrapper.get('[data-testid="event-form-save"]').element)

  await wrapper.get('[data-testid="event-form"]').trigger('keydown', { key: 'Escape' })
  expect(wrapper.emitted('cancel')).toHaveLength(1)
  wrapper.unmount()
  expect(document.activeElement).toBe(opener)
})

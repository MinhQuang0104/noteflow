import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import * as eventsApi from '../../api/events'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import { EPOCH_CHANGED_MESSAGE, useSyncStore } from '../../stores/sync'
import EventDeleteDialog from '../EventDeleteDialog.vue'

const savedEvent: eventsApi.CalendarEvent = {
  id: 'e1111111-2026-4444-9999-000000000001',
  name: 'Họp nhóm',
  description: null,
  starts_at: '2026-09-19T02:00:00Z',
  ends_at: '2026-09-19T03:00:00Z',
  start_local: '2026-09-19T09:00',
  end_local: '2026-09-19T10:00',
  row_version: 3,
}

let queryClient: QueryClient
let opener: HTMLButtonElement

function mountDialog() {
  opener = document.createElement('button')
  opener.textContent = 'Xóa'
  document.body.appendChild(opener)
  opener.focus()
  return mount(EventDeleteDialog, {
    attachTo: document.body,
    props: { event: savedEvent },
    global: { plugins: [[VueQueryPlugin, { queryClient }]] },
  })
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

test('confirming sends no delete while the account write fence is held and keeps the event', async () => {
  const remove = vi.spyOn(eventsApi, 'deleteEvent')
  const account = useAccountStore()
  account.context = { ...account.context!, write_state: 'locked_for_import' }
  const wrapper = mountDialog()

  await wrapper.get('[data-testid="event-delete-confirm"]').trigger('click')
  await flushPromises()

  expect(remove).not.toHaveBeenCalled()
  expect(wrapper.emitted('deleted')).toBeUndefined()
  expect(wrapper.get('[data-testid="event-delete-error"]').text()).toContain('được giữ nguyên')
  expect(wrapper.get('[data-testid="event-delete-error"]').text()).toContain('tạm khóa ghi')
  wrapper.unmount()
})

test('confirming sends no delete while a local restore outcome is unknown', async () => {
  const remove = vi.spyOn(eventsApi, 'deleteEvent')
  const release = useSyncStore().registerWriteBlocker(() => 'Chưa rõ kết quả khôi phục.')
  const wrapper = mountDialog()

  await wrapper.get('[data-testid="event-delete-confirm"]').trigger('click')
  await flushPromises()

  expect(remove).not.toHaveBeenCalled()
  expect(wrapper.get('[data-testid="event-delete-error"]').text()).toContain('Chưa rõ kết quả khôi phục.')
  release()
  wrapper.unmount()
})

test('confirming sends no delete when the write check finds the fence closed on the server', async () => {
  const remove = vi.spyOn(eventsApi, 'deleteEvent')
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockResolvedValue({ allowed: false, reason: 'Đang khôi phục.', fenced: true })
  const wrapper = mountDialog()

  await wrapper.get('[data-testid="event-delete-confirm"]').trigger('click')
  await flushPromises()

  expect(useSyncStore().reconcileBeforeWrite).toHaveBeenCalledTimes(1)
  expect(remove).not.toHaveBeenCalled()
  expect(wrapper.emitted('deleted')).toBeUndefined()
  expect(wrapper.get('[data-testid="event-delete-error"]').text()).toContain('Đang khôi phục.')
  wrapper.unmount()
})

afterEach(() => {
  document.body.innerHTML = ''
})

test('Story 7.11: confirming sends no delete when the data was restored while the dialog was open', async () => {
  const remove = vi.spyOn(eventsApi, 'deleteEvent')
  const wrapper = mountDialog()
  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 3 }

  await wrapper.get('[data-testid="event-delete-confirm"]').trigger('click')
  await flushPromises()

  expect(remove).not.toHaveBeenCalled()
  expect(wrapper.emitted('deleted')).toBeUndefined()
  expect(wrapper.get('[data-testid="event-delete-error"]').text()).toContain(EPOCH_CHANGED_MESSAGE)
  wrapper.unmount()
})

test('it names the event and says there is no restore', () => {
  const wrapper = mountDialog()
  expect(wrapper.get('[data-testid="event-delete-name"]').text()).toBe('Họp nhóm')
  expect(wrapper.get('[data-testid="event-delete-no-restore"]').text()).toContain('Không thể khôi phục')
  wrapper.unmount()
})

test('"Hủy" has the focus by default', () => {
  const wrapper = mountDialog()
  expect(document.activeElement).toBe(wrapper.get('[data-testid="event-delete-cancel"]').element)
  wrapper.unmount()
})

test('cancelling or Escape sends nothing and changes nothing', async () => {
  const remove = vi.spyOn(eventsApi, 'deleteEvent')
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const wrapper = mountDialog()

  await wrapper.get('[data-testid="event-delete-cancel"]').trigger('click')
  await wrapper.get('[data-testid="event-delete-dialog"]').trigger('keydown', { key: 'Escape' })

  expect(wrapper.emitted('cancel')).toHaveLength(2)
  expect(wrapper.emitted('deleted')).toBeUndefined()
  expect(remove).not.toHaveBeenCalled()
  expect(invalidate).not.toHaveBeenCalled()
  wrapper.unmount()
  expect(document.activeElement).toBe(opener)
})

test('the focus is trapped in the dialog', () => {
  const wrapper = mountDialog()
  const cancel = wrapper.get<HTMLElement>('[data-testid="event-delete-cancel"]').element
  const confirm = wrapper.get<HTMLElement>('[data-testid="event-delete-confirm"]').element

  confirm.focus()
  const forward = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
  confirm.dispatchEvent(forward)
  expect(forward.defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(cancel)
  wrapper.unmount()
})

test('confirming sends one delete at the saved version and invalidates every events query', async () => {
  const remove = vi.spyOn(eventsApi, 'deleteEvent').mockResolvedValue({
    deleted_event_id: savedEvent.id,
    account_revision: 5,
    data_epoch: 2,
  })
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const wrapper = mountDialog()

  await wrapper.get('[data-testid="event-delete-confirm"]').trigger('click')
  await flushPromises()

  expect(remove).toHaveBeenCalledTimes(1)
  expect(remove).toHaveBeenCalledWith(savedEvent.id, expect.objectContaining({ base_version: 3, data_epoch: 2 }))
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['events'] })
  expect(wrapper.emitted('deleted')).toEqual([[savedEvent.id]])
  wrapper.unmount()
})

const UNKNOWN = 'Chưa xác định được sự kiện đã bị xóa hay chưa.'

async function confirmDelete(wrapper: ReturnType<typeof mountDialog>): Promise<string> {
  await wrapper.get('[data-testid="event-delete-confirm"]').trigger('click')
  await flushPromises()
  const error = wrapper.find('[data-testid="event-delete-error"]')
  return error.exists() ? error.text() : ''
}

const conflictAt = (version: number) => new eventsApi.EventApiError('Changed', 409, {
  code: 'version_conflict',
  message: 'Changed',
  resource_id: savedEvent.id,
  current_version: version,
  current_snapshot: { ...savedEvent, row_version: version },
})
const lost = () => new TypeError('Failed to fetch')
const deleted = { deleted_event_id: savedEvent.id, account_revision: 5, data_epoch: 2 }

test('Story 7.19 AC-1: a lost delete is still unknown in a dialog opened again, also after a 429, and the identical request is repeated', async () => {
  const remove = vi.spyOn(eventsApi, 'deleteEvent')
    .mockRejectedValueOnce(lost())
    .mockRejectedValueOnce(new eventsApi.EventApiError('Too Many Attempts.', 429))
    .mockResolvedValueOnce(deleted)
  const first = mountDialog()
  expect(first.find('[data-testid="event-delete-error"]').exists()).toBe(false)
  await confirmDelete(first)
  first.unmount()

  const second = mountDialog()
  expect(second.get('[data-testid="event-delete-error"]').text()).toContain(UNKNOWN)
  const refused = await confirmDelete(second)
  expect(refused).toContain(UNKNOWN)
  expect(refused).toContain('Quá nhiều yêu cầu')
  second.unmount()

  const third = mountDialog()
  expect(third.get('[data-testid="event-delete-error"]').text()).toContain(UNKNOWN)
  await confirmDelete(third)
  expect(remove).toHaveBeenCalledTimes(3)
  expect(remove.mock.calls[1]).toEqual(remove.mock.calls[0])
  expect(remove.mock.calls[2]).toEqual(remove.mock.calls[0])
  expect(third.emitted('deleted')).toEqual([[savedEvent.id]])
  third.unmount()
})

test('Story 7.19 AC-2: a lost delete that never arrived is settled by its conflict, and the delete of the version now shown follows', async () => {
  const remove = vi.spyOn(eventsApi, 'deleteEvent')
    .mockRejectedValueOnce(lost())
    .mockRejectedValueOnce(conflictAt(4))
    .mockResolvedValueOnce(deleted)
  const first = mountDialog()
  await confirmDelete(first)
  first.unmount()

  const second = mountDialog()
  await second.setProps({ event: { ...savedEvent, row_version: 4 } })
  await confirmDelete(second)
  expect(remove).toHaveBeenCalledTimes(3)
  expect(remove.mock.calls[1]).toEqual(remove.mock.calls[0])
  expect(remove.mock.calls[2]![1]).toMatchObject({ base_version: 4 })
  expect(remove.mock.calls[2]![1].command_id).not.toBe(remove.mock.calls[0]![1].command_id)
  expect(second.emitted('deleted')).toHaveLength(1)
  second.unmount()
})

test('Story 7.19 AC-6: a lost delete is not sent into a new data epoch by a dialog opened there', async () => {
  const remove = vi.spyOn(eventsApi, 'deleteEvent')
    .mockRejectedValueOnce(lost())
    .mockResolvedValueOnce({ ...deleted, data_epoch: 3 })
  const first = mountDialog()
  await confirmDelete(first)
  first.unmount()
  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 3 }
  await flushPromises()

  const second = mountDialog()
  expect(second.find('[data-testid="event-delete-error"]').exists()).toBe(false)
  await confirmDelete(second)
  expect(remove.mock.calls[1]![1].data_epoch).toBe(3)
  expect(remove.mock.calls[1]![1].command_id).not.toBe(remove.mock.calls[0]![1].command_id)
  second.unmount()
})

test('Story 7.16 AC-1: a refused delete keeps the event and gives the reason in Vietnamese, without invalidating', async () => {
  vi.spyOn(eventsApi, 'deleteEvent').mockRejectedValue(new eventsApi.EventApiError('Too Many Attempts.', 429))
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const wrapper = mountDialog()

  const text = await confirmDelete(wrapper)

  expect(text).toContain('Sự kiện chưa bị xóa và được giữ nguyên.')
  expect(text).toContain('Quá nhiều yêu cầu')
  expect(text).not.toContain('Too Many')
  expect(wrapper.emitted('deleted')).toBeUndefined()
  expect(invalidate).not.toHaveBeenCalled()
  wrapper.unmount()
})

test.each([
  ['a lost answer', () => new TypeError('Failed to fetch')],
  ['a server error', () => new eventsApi.EventApiError('Server Error', 500)],
  ['an unreadable acknowledgement', () => new eventsApi.EventApiError('Contract', 200)],
])('Story 7.16 AC-2: %s is shown as unknown, the events are loaded again and the retry sends the identical command', async (_label, error) => {
  const remove = vi.spyOn(eventsApi, 'deleteEvent')
    .mockRejectedValueOnce(error())
    .mockResolvedValueOnce({ deleted_event_id: savedEvent.id, account_revision: 5, data_epoch: 2 })
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const wrapper = mountDialog()

  const text = await confirmDelete(wrapper)
  expect(text).toContain(UNKNOWN)
  expect(text).not.toContain('được giữ nguyên')
  expect(wrapper.emitted('deleted')).toBeUndefined()
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['events'] })

  // A refreshed event never changes the command that waits for its answer.
  await wrapper.setProps({ event: { ...savedEvent, row_version: 9 } })
  await confirmDelete(wrapper)
  expect(remove).toHaveBeenCalledTimes(2)
  expect(remove.mock.calls[1]).toEqual(remove.mock.calls[0])
  expect(wrapper.emitted('deleted')).toEqual([[savedEvent.id]])
  wrapper.unmount()
})

test('Story 7.16 AC-2: a repeat refused with stale_data_epoch leaves the outcome unknown and nothing goes into the new epoch', async () => {
  const remove = vi.spyOn(eventsApi, 'deleteEvent')
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockRejectedValueOnce(new eventsApi.EventApiError('Epoch', 409, { code: 'stale_data_epoch', message: 'Epoch' }))
  const wrapper = mountDialog()
  await confirmDelete(wrapper)

  const refused = await confirmDelete(wrapper)
  expect(refused).toContain(UNKNOWN)
  expect(refused).toContain('Hãy tải lại')
  expect(refused).not.toContain('chưa bị xóa')
  expect(remove.mock.calls[1]).toEqual(remove.mock.calls[0])

  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 3 }
  const held = await confirmDelete(wrapper)
  expect(held).toContain(UNKNOWN)
  expect(held).toContain(EPOCH_CHANGED_MESSAGE)
  expect(remove).toHaveBeenCalledTimes(2)
  wrapper.unmount()
})

test('Story 7.16 AC-2: a refusal of the repeat says nothing about the first try, so the outcome stays unknown', async () => {
  const remove = vi.spyOn(eventsApi, 'deleteEvent')
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockRejectedValueOnce(new eventsApi.EventApiError('CSRF token mismatch.', 419))
    .mockResolvedValueOnce({ deleted_event_id: savedEvent.id, account_revision: 5, data_epoch: 2 })
  const wrapper = mountDialog()
  await confirmDelete(wrapper)

  const refused = await confirmDelete(wrapper)
  expect(refused).toContain(UNKNOWN)
  expect(refused).toContain('Phiên bảo mật đã hết hạn')
  expect(refused).not.toContain('được giữ nguyên')

  vi.mocked(useSyncStore().reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason: 'Không có mạng.' })
  const held = await confirmDelete(wrapper)
  expect(held).toContain(UNKNOWN)
  expect(held).toContain('Không có mạng.')

  await confirmDelete(wrapper)
  expect(remove).toHaveBeenCalledTimes(3)
  expect(remove.mock.calls[2]).toEqual(remove.mock.calls[0])
  expect(wrapper.emitted('deleted')).toHaveLength(1)
  wrapper.unmount()
})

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

test('a failed delete keeps the event and says so, without invalidating', async () => {
  vi.spyOn(eventsApi, 'deleteEvent').mockRejectedValue(new Error('offline'))
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const wrapper = mountDialog()

  await wrapper.get('[data-testid="event-delete-confirm"]').trigger('click')
  await flushPromises()

  expect(wrapper.get('[data-testid="event-delete-error"]').text()).toContain('được giữ nguyên')
  expect(wrapper.emitted('deleted')).toBeUndefined()
  expect(invalidate).not.toHaveBeenCalled()
  wrapper.unmount()
})

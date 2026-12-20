import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import * as eventsApi from '../../api/events'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import CalendarView from '../CalendarView.vue'

let queryClient: QueryClient

function rangeItem(
  id: string,
  name: string,
  startLocal: string,
  endLocal: string,
  localDates: string[],
  startsAt: string,
): eventsApi.EventRangeItem {
  return {
    id,
    name,
    description: null,
    starts_at: startsAt,
    ends_at: new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
    start_local: startLocal,
    end_local: endLocal,
    row_version: 1,
    local_dates: localDates,
  }
}

function range(events: eventsApi.EventRangeItem[], from = '2026-09-19'): eventsApi.EventRangeResult {
  return { timezone: 'Asia/Ho_Chi_Minh', from, to: from, events }
}

async function mountCalendar() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/calendar', component: CalendarView }],
  })
  await router.push('/calendar')
  const wrapper = mount(CalendarView, {
    attachTo: document.body,
    global: { plugins: [[VueQueryPlugin, { queryClient }], router] },
  })
  await flushPromises()
  return wrapper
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
    account_revision: 1,
    data_epoch: 1,
    write_state: 'open',
  }
  account.status = 'ready'
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

test('the day panel starts on the account-local today, not the device date', async () => {
  // The device clock says another day; only the account context decides.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2031-01-01T12:00:00Z'))
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))

  const wrapper = await mountCalendar()

  expect(wrapper.find('[data-testid="calendar-view"]').exists()).toBe(true)
  expect(wrapper.get('[data-testid="calendar-selected-date"]').text()).toBe('2026-09-19')
  expect(load).toHaveBeenCalledWith('2026-09-19', '2026-09-20')
  expect(wrapper.get('[data-testid="calendar-create-event"]').text()).toBe('Tạo sự kiện')
  expect(wrapper.find('[data-testid="calendar-empty"]').exists()).toBe(true)
  wrapper.unmount()
})

test('previous, next and "Hôm nay" change the selected day', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountCalendar()
  const date = () => wrapper.get('[data-testid="calendar-selected-date"]').text()

  await wrapper.get('[data-testid="calendar-next-day"]').trigger('click')
  await flushPromises()
  expect(date()).toBe('2026-09-20')
  expect(load).toHaveBeenLastCalledWith('2026-09-20', '2026-09-21')

  await wrapper.get('[data-testid="calendar-prev-day"]').trigger('click')
  await wrapper.get('[data-testid="calendar-prev-day"]').trigger('click')
  await flushPromises()
  expect(date()).toBe('2026-09-18')
  expect(load).toHaveBeenLastCalledWith('2026-09-18', '2026-09-19')

  await wrapper.get('[data-testid="calendar-today"]').trigger('click')
  await flushPromises()
  expect(date()).toBe('2026-09-19')
  wrapper.unmount()
})

test('moving across a month end uses calendar dates', async () => {
  useAccountStore().context!.account_date = '2026-09-30'
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountCalendar()

  await wrapper.get('[data-testid="calendar-next-day"]').trigger('click')
  expect(wrapper.get('[data-testid="calendar-selected-date"]').text()).toBe('2026-10-01')
  wrapper.unmount()
})

test('events are listed in time order and an event crossing midnight shows both dates', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([
    rangeItem('b', 'Trực đêm', '2026-09-19T22:00', '2026-09-20T01:00', ['2026-09-19', '2026-09-20'], '2026-09-19T15:00:00Z'),
    rangeItem('a', 'Họp sáng', '2026-09-19T09:00', '2026-09-19T10:00', ['2026-09-19'], '2026-09-19T02:00:00Z'),
  ]))
  const wrapper = await mountCalendar()

  const names = wrapper.findAll('[data-testid="calendar-event-name"]').map((node) => node.text())
  expect(names).toEqual(['Họp sáng', 'Trực đêm'])
  const whens = wrapper.findAll('[data-testid="calendar-event-when"]').map((node) => node.text())
  expect(whens[0]).toBe('09:00 – 10:00')
  expect(whens[1]).toContain('2026-09-19 22:00')
  expect(whens[1]).toContain('2026-09-20 01:00')
  wrapper.unmount()
})

test('a list load error shows retry instead of the empty state, and retry loads the day', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange')
    .mockRejectedValueOnce(new Error('Network failure'))
    .mockResolvedValueOnce(range([
      rangeItem('a', 'Họp sáng', '2026-09-19T09:00', '2026-09-19T10:00', ['2026-09-19'], '2026-09-19T02:00:00Z'),
    ]))
  const wrapper = await mountCalendar()

  expect(wrapper.get('[data-testid="calendar-error"]').text()).toContain('Không thể tải sự kiện')
  expect(wrapper.find('[data-testid="calendar-empty"]').exists()).toBe(false)

  await wrapper.get('[data-testid="calendar-retry"]').trigger('click')
  await flushPromises()

  expect(load).toHaveBeenCalledTimes(2)
  expect(wrapper.find('[data-testid="calendar-error"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="calendar-event-name"]').text()).toBe('Họp sáng')
  wrapper.unmount()
})

test('an account revision change refetches the day', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountCalendar()
  expect(load).toHaveBeenCalledTimes(1)

  useAccountStore().context = { ...useAccountStore().context!, account_revision: 2 }
  await flushPromises()

  expect(load).toHaveBeenCalledTimes(2)
  wrapper.unmount()
})

test('"Tạo sự kiện" opens the form on the selected day and "Hủy" closes it', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountCalendar()

  await wrapper.get('[data-testid="calendar-next-day"]').trigger('click')
  await wrapper.get('[data-testid="calendar-create-event"]').trigger('click')
  expect(wrapper.get('[data-testid="event-form-start-date"]').element).toHaveProperty('value', '2026-09-20')

  await wrapper.get('[data-testid="event-form-cancel"]').trigger('click')
  expect(wrapper.find('[data-testid="event-form"]').exists()).toBe(false)
  wrapper.unmount()
})

test('Xóa opens a confirmation naming the event', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([
    rangeItem('a', 'Họp sáng', '2026-09-19T09:00', '2026-09-19T10:00', ['2026-09-19'], '2026-09-19T02:00:00Z'),
  ]))
  const wrapper = await mountCalendar()

  await wrapper.get('[data-testid="calendar-event-delete"]').trigger('click')
  expect(wrapper.get('[data-testid="event-delete-name"]').text()).toBe('Họp sáng')
  expect(document.activeElement).toBe(wrapper.get('[data-testid="event-delete-cancel"]').element)
  wrapper.unmount()
})

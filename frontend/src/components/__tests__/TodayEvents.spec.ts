import { onlineManager, QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import * as eventsApi from '../../api/events'
import { useAccountStore } from '../../stores/account'
import TodayEvents from '../TodayEvents.vue'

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

function range(events: eventsApi.EventRangeItem[]): eventsApi.EventRangeResult {
  return { timezone: 'Asia/Ho_Chi_Minh', from: '2026-09-19', to: '2026-09-19', events }
}

async function mountEvents() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/today', component: TodayEvents },
      { path: '/calendar', component: { template: '<div />' } },
    ],
  })
  await router.push('/today')
  const wrapper = mount(TodayEvents, {
    global: { plugins: [[VueQueryPlugin, { queryClient }], router] },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  setActivePinia(createPinia())
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.restoreAllMocks()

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
  onlineManager.setOnline(true)
  vi.useRealTimers()
})

test('requests the account-today day to the next day, not the device date', async () => {
  // The device clock says another day; only the account context decides.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2031-01-01T12:00:00Z'))
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))

  const wrapper = await mountEvents()

  expect(load).toHaveBeenCalledTimes(1)
  expect(load).toHaveBeenCalledWith('2026-09-19', '2026-09-20')
  expect(wrapper.get('h2').text()).toBe('Sự kiện hôm nay')
})

test('lists events in starts_at order with account-local times', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([
    rangeItem('c', 'Tối', '2026-09-19T20:15', '2026-09-19T21:00', ['2026-09-19'], '2026-09-19T13:15:00Z'),
    rangeItem('a', 'Họp sáng', '2026-09-19T09:00', '2026-09-19T10:30', ['2026-09-19'], '2026-09-19T02:00:00Z'),
    rangeItem('b', 'Trưa', '2026-09-19T12:00', '2026-09-19T13:00', ['2026-09-19'], '2026-09-19T05:00:00Z'),
  ]))

  const wrapper = await mountEvents()

  expect(wrapper.findAll('[data-testid="today-event-name"]').map((node) => node.text())).toEqual(['Họp sáng', 'Trưa', 'Tối'])
  expect(wrapper.findAll('[data-testid="today-event-when"]').map((node) => node.text())).toEqual([
    '09:00 – 10:30',
    '12:00 – 13:00',
    '20:15 – 21:00',
  ])
})

test('labels an event that started on an earlier day or ends on a later day with that date', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([
    rangeItem('x', 'Từ hôm qua', '2026-09-18T22:00', '2026-09-19T01:00', ['2026-09-18', '2026-09-19'], '2026-09-18T15:00:00Z'),
    rangeItem('y', 'Qua đêm', '2026-09-19T22:00', '2026-09-20T01:00', ['2026-09-19', '2026-09-20'], '2026-09-19T15:00:00Z'),
  ]))

  const wrapper = await mountEvents()

  expect(wrapper.findAll('[data-testid="today-event-when"]').map((node) => node.text())).toEqual([
    '2026-09-18 22:00 – 01:00',
    '22:00 – 2026-09-20 01:00',
  ])
})

test('shows the empty state only after a successful empty load', async () => {
  let release: (value: eventsApi.EventRangeResult) => void = () => {}
  vi.spyOn(eventsApi, 'getEventsInRange').mockReturnValue(new Promise((resolve) => { release = resolve }))

  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: TodayEvents }] })
  await router.push('/')
  const wrapper = mount(TodayEvents, { global: { plugins: [[VueQueryPlugin, { queryClient }], router] } })
  await flushPromises()

  expect(wrapper.text()).not.toContain('Không có sự kiện hôm nay')
  expect(wrapper.find('[data-testid="today-events-loading"]').exists()).toBe(true)

  release(range([]))
  await flushPromises()

  expect(wrapper.get('[data-testid="today-events-empty"]').text()).toBe('Không có sự kiện hôm nay')
})

test('a load error shows retry instead of the empty state, and retry loads the day', async () => {
  let calls = 0
  vi.spyOn(eventsApi, 'getEventsInRange').mockImplementation(async () => {
    calls += 1
    if (calls === 1) throw new Error('Network failure')
    return range([rangeItem('a', 'Họp sáng', '2026-09-19T09:00', '2026-09-19T10:00', ['2026-09-19'], '2026-09-19T02:00:00Z')])
  })

  const wrapper = await mountEvents()

  expect(wrapper.get('[data-testid="today-events-error"]').text()).toContain('Không thể tải sự kiện hôm nay')
  expect(wrapper.find('[data-testid="today-events-empty"]').exists()).toBe(false)

  await wrapper.get('[data-testid="today-events-retry"]').trigger('click')
  await flushPromises()

  expect(calls).toBe(2)
  expect(wrapper.find('[data-testid="today-events-error"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="today-event-name"]').text()).toBe('Họp sáng')
})

test('Story 7.12 AC-1: an offline first load says so instead of the empty state, and loads when the network is back', async () => {
  onlineManager.setOnline(false)
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountEvents()

  expect(wrapper.find('[data-testid="today-events-empty"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="today-events-offline"]').text()).toContain('Đang mất mạng')

  onlineManager.setOnline(true)
  await flushPromises()
  expect(wrapper.find('[data-testid="today-events-offline"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="today-events-empty"]').exists()).toBe(true)
})

test('Story 7.12 AC-2: a failed refetch keeps the events with a message and a retry', async () => {
  const loaded = range([rangeItem('a', 'Họp sáng', '2026-09-19T09:00', '2026-09-19T10:00', ['2026-09-19'], '2026-09-19T02:00:00Z')])
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(loaded)
  const wrapper = await mountEvents()

  load.mockRejectedValue(new Error('Network failure'))
  await queryClient.refetchQueries({ queryKey: ['events'] })
  await flushPromises()
  expect(wrapper.get('[data-testid="today-event-name"]').text()).toBe('Họp sáng')
  expect(wrapper.get('[data-testid="today-events-error"]').text()).toContain('Không thể tải lại')

  load.mockResolvedValue(loaded)
  await wrapper.get('[data-testid="today-events-retry"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('[data-testid="today-events-error"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="today-event-name"]').text()).toBe('Họp sáng')
})

test('links to the Calendar day of account-today', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))

  const wrapper = await mountEvents()

  expect(wrapper.get('[data-testid="today-events-calendar-link"]').attributes('href')).toBe('/calendar?date=2026-09-19')
})

test('does not request events before the account date is known', async () => {
  const account = useAccountStore()
  account.context = null
  account.status = 'loading'
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))

  const wrapper = await mountEvents()

  expect(load).not.toHaveBeenCalled()
  expect(wrapper.find('[data-testid="today-events-no-date"]').exists()).toBe(true)
  expect(wrapper.find('[data-testid="today-events-empty"]').exists()).toBe(false)
})

test('a refetch of an earlier day still held in the cache asks for that day', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  await mountEvents()
  useAccountStore().context = { ...useAccountStore().context!, account_date: '2026-09-20' }
  await flushPromises()
  load.mockClear()

  await queryClient.refetchQueries({ queryKey: ['events', 'day', '2026-09-19'] })
  expect(load.mock.calls).toEqual([['2026-09-19', '2026-09-20']])
})

test('Story 7.8 AC-2: a new account context with the same revision requests nothing', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  await mountEvents()
  expect(load).toHaveBeenCalledTimes(1)

  // Every poll replaces the context; the sync store alone decides when the events are read again.
  useAccountStore().context = { ...useAccountStore().context! }
  await flushPromises()

  expect(load).toHaveBeenCalledTimes(1)
})

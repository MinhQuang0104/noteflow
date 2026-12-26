import { onlineManager, QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'

import * as challengesApi from '../../api/challenges'
import * as eventsApi from '../../api/events'
import TodayEvents from '../../components/TodayEvents.vue'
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

/** The Done records the mocked completions endpoint serves; a test edits it and invalidates ["challenges"]. */
let doneRecords: challengesApi.CompletionRangeItem[] = []

function done(date: string, id: string, name: string): challengesApi.CompletionRangeItem {
  return { local_date: date, challenge_id: id, challenge_name: name }
}

let currentRouter: Router

async function mountCalendar(path = '/calendar') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/calendar', component: CalendarView }],
  })
  currentRouter = router
  await router.push(path)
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
  doneRecords = []
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 })
  vi.spyOn(challengesApi, 'getCompletionsInRange').mockImplementation(async (from, to) => ({
    timezone: 'Asia/Ho_Chi_Minh',
    from,
    to,
    items: doneRecords.filter((entry) => entry.local_date >= from && entry.local_date < to),
  }))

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
  onlineManager.setOnline(true)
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
  expect(load).toHaveBeenCalledWith('2026-09-20', '2026-09-21')

  await wrapper.get('[data-testid="calendar-prev-day"]').trigger('click')
  await wrapper.get('[data-testid="calendar-prev-day"]').trigger('click')
  await flushPromises()
  expect(date()).toBe('2026-09-18')
  expect(load).toHaveBeenCalledWith('2026-09-18', '2026-09-19')

  await wrapper.get('[data-testid="calendar-today"]').trigger('click')
  await flushPromises()
  expect(date()).toBe('2026-09-19')
  wrapper.unmount()
})

test('a refetch while another day is shown keeps the events and the Done list of each day under its own key', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const loadDone = vi.mocked(challengesApi.getCompletionsInRange)
  doneRecords = [done('2026-09-19', 'a', 'Đọc sách')]
  const wrapper = await mountCalendar()
  expect(wrapper.get('[data-testid="calendar-done-name"]').text()).toBe('Đọc sách')
  await wrapper.get('[data-testid="calendar-next-day"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('[data-testid="calendar-done-empty"]').exists()).toBe(true)

  load.mockClear()
  await queryClient.refetchQueries({ queryKey: ['challenges'] })
  await queryClient.refetchQueries({ queryKey: ['events', 'day', '2026-09-19'] })
  expect.soft(load.mock.calls).toEqual([['2026-09-19', '2026-09-20']])

  // Read from the cache alone: no reload may repair it on the way back.
  loadDone.mockReturnValue(new Promise(() => {}))
  await wrapper.get('[data-testid="calendar-prev-day"]').trigger('click')
  await flushPromises()
  expect(wrapper.get('[data-testid="calendar-done-name"]').text()).toBe('Đọc sách')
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
  let dayCalls = 0
  vi.spyOn(eventsApi, 'getEventsInRange').mockImplementation(async (_from, to) => {
    if (to !== '2026-09-20') return range([])
    dayCalls += 1
    if (dayCalls === 1) throw new Error('Network failure')
    return range([
      rangeItem('a', 'Họp sáng', '2026-09-19T09:00', '2026-09-19T10:00', ['2026-09-19'], '2026-09-19T02:00:00Z'),
    ])
  })
  const wrapper = await mountCalendar()

  expect(wrapper.get('[data-testid="calendar-error"]').text()).toContain('Không thể tải sự kiện')
  expect(wrapper.find('[data-testid="calendar-empty"]').exists()).toBe(false)

  await wrapper.get('[data-testid="calendar-retry"]').trigger('click')
  await flushPromises()

  expect(dayCalls).toBe(2)
  expect(wrapper.find('[data-testid="calendar-error"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="calendar-event-name"]').text()).toBe('Họp sáng')
  wrapper.unmount()
})

test.each(['pending', 'failed', 'offline'] as const)('Story 7.12 AC-1: a %s first load shows no empty text for the events or the Done list', async (state) => {
  const never = () => new Promise<never>(() => {})
  const fail = () => Promise.reject(new Error('Network failure'))
  onlineManager.setOnline(state !== 'offline')
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockImplementation(state === 'failed' ? fail : never)
  vi.mocked(challengesApi.getCompletionsInRange).mockImplementation(state === 'failed' ? fail : never)
  const wrapper = await mountCalendar()

  expect(wrapper.find('[data-testid="calendar-empty"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="calendar-done-empty"]').exists()).toBe(false)
  const panel = wrapper.get('[data-testid="calendar-day-panel"]')
  const shown = {
    pending: ['Đang tải sự kiện…', 'Đang tải challenge đã Done…'],
    failed: ['Không thể tải sự kiện của ngày này.', 'Không thể tải challenge đã Done của ngày này.'],
    offline: ['Đang mất mạng. Sự kiện', 'Đang mất mạng. Challenge đã Done'],
  }
  for (const text of shown[state]) expect(panel.text()).toContain(text)
  expect(panel.find('[data-testid="calendar-retry"]').exists()).toBe(state === 'failed')
  expect(panel.find('[data-testid="calendar-day-done-retry"]').exists()).toBe(state === 'failed')
  expect(load.mock.calls.length > 0).toBe(state !== 'offline')
  wrapper.unmount()
})

test('Story 7.12 AC-1, AC-2: an empty success shows the empty texts, and a failed refetch keeps the rows with a retry', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountCalendar()
  const find = (testId: string) => wrapper.find(`[data-testid="${testId}"]`)
  expect(find('calendar-empty').exists()).toBe(true)
  expect(find('calendar-done-empty').exists()).toBe(true)

  load.mockResolvedValue(range([
    rangeItem('a', 'Họp sáng', '2026-09-19T09:00', '2026-09-19T10:00', ['2026-09-19'], '2026-09-19T02:00:00Z'),
  ]))
  doneRecords = [done('2026-09-19', 'a', 'Đọc sách')]
  await queryClient.refetchQueries()
  await flushPromises()
  load.mockRejectedValue(new Error('Network failure'))
  vi.mocked(challengesApi.getCompletionsInRange).mockRejectedValue(new Error('Network failure'))
  await queryClient.refetchQueries()
  await flushPromises()

  expect(find('calendar-event-name').text()).toBe('Họp sáng')
  expect(find('calendar-done-name').text()).toBe('Đọc sách')
  expect(find('calendar-error').text()).toContain('Không thể tải lại')
  expect(find('calendar-day-done-error').text()).toContain('Không thể tải lại')
  expect(find('calendar-retry').exists()).toBe(true)
  expect(find('calendar-day-done-retry').exists()).toBe(true)
  wrapper.unmount()
})

test('Story 7.8 AC-2: a new account context with the same revision requests nothing', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountCalendar()
  // One request for the day panel and one for the six-week grid.
  expect(load).toHaveBeenCalledTimes(2)

  useAccountStore().context = { ...useAccountStore().context! }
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

const dateText = (wrapper: Awaited<ReturnType<typeof mountCalendar>>) =>
  wrapper.get('[data-testid="calendar-selected-date"]').text()

test('selecting a day in the grid loads it in the day panel and carries it in the /calendar query', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountCalendar()

  await wrapper.get('[data-testid="calendar-day-2026-09-22"]').trigger('click')
  await flushPromises()

  expect(dateText(wrapper)).toBe('2026-09-22')
  expect(currentRouter.currentRoute.value.query.date).toBe('2026-09-22')
  expect(load).toHaveBeenCalledWith('2026-09-22', '2026-09-23')
  wrapper.unmount()
})

test('a link with ?date= opens that day and its month', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountCalendar('/calendar?date=2026-11-05')

  expect(dateText(wrapper)).toBe('2026-11-05')
  expect(wrapper.get('[data-testid="calendar-month-title"]').text()).toBe('Tháng 11 năm 2026')
  expect(load).toHaveBeenCalledWith('2026-11-05', '2026-11-06')
  wrapper.unmount()
})

test('browser back and forward return to the previous selected day', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountCalendar()

  await wrapper.get('[data-testid="calendar-day-2026-09-22"]').trigger('click')
  await flushPromises()
  await wrapper.get('[data-testid="calendar-day-2026-09-23"]').trigger('click')
  await flushPromises()
  expect(dateText(wrapper)).toBe('2026-09-23')

  currentRouter.back()
  await flushPromises()
  expect(dateText(wrapper)).toBe('2026-09-22')

  currentRouter.back()
  await flushPromises()
  expect(dateText(wrapper)).toBe('2026-09-19')

  currentRouter.forward()
  await flushPromises()
  expect(dateText(wrapper)).toBe('2026-09-22')
  wrapper.unmount()
})

test('an invalid date in the query falls back to account-today', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  for (const bad of ['2026-02-30', 'abc', '2026-9-1']) {
    const wrapper = await mountCalendar(`/calendar?date=${bad}`)
    expect(dateText(wrapper)).toBe('2026-09-19')
    wrapper.unmount()
  }
})

test('previous month, next month and "Hôm nay" move the month; today is the account date, not the device date', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2031-01-01T12:00:00Z'))
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountCalendar()
  const title = () => wrapper.get('[data-testid="calendar-month-title"]').text()
  expect(title()).toBe('Tháng 9 năm 2026')

  await wrapper.get('[data-testid="calendar-next-month"]').trigger('click')
  await flushPromises()
  expect(title()).toBe('Tháng 10 năm 2026')
  // October 2026 starts on a Thursday: its six weeks start on Monday 2026-09-28.
  expect(load).toHaveBeenCalledWith('2026-09-28', '2026-11-09')

  await wrapper.get('[data-testid="calendar-prev-month"]').trigger('click')
  await wrapper.get('[data-testid="calendar-prev-month"]').trigger('click')
  expect(title()).toBe('Tháng 8 năm 2026')
  // Moving the month does not change the selected day.
  expect(dateText(wrapper)).toBe('2026-09-19')

  await wrapper.get('[data-testid="calendar-today"]').trigger('click')
  await flushPromises()
  expect(title()).toBe('Tháng 9 năm 2026')
  expect(dateText(wrapper)).toBe('2026-09-19')
  expect(wrapper.get('[data-testid="calendar-day-2026-09-19"]').find('[data-testid="calendar-day-today-label"]').text()).toBe('Hôm nay')
  wrapper.unmount()
})

test('Calendar and Today read the day under the same ["events"] key prefix and converge after a mutation', async () => {
  const saved: eventsApi.EventRangeItem[] = []
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockImplementation(async () => range([...saved]))
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/calendar', component: CalendarView }],
  })
  await router.push('/calendar')
  const host = defineComponent({
    render: () => h('div', [h(TodayEvents), h(CalendarView)]),
  })
  const wrapper = mount(host, {
    attachTo: document.body,
    global: { plugins: [[VueQueryPlugin, { queryClient }], router] },
  })
  await flushPromises()

  // Both views use the one account-today day query, so it is fetched once and shared.
  const dayKeys = queryClient.getQueryCache().findAll({ queryKey: ['events'] }).map((query) => query.queryKey)
  expect(dayKeys).toContainEqual(['events', 'day', '2026-09-19'])
  expect(load.mock.calls.filter(([from, to]) => from === '2026-09-19' && to === '2026-09-20')).toHaveLength(1)
  expect(wrapper.find('[data-testid="today-events-empty"]').exists()).toBe(true)
  expect(wrapper.find('[data-testid="calendar-empty"]').exists()).toBe(true)

  // An event created, edited or deleted in Calendar invalidates the ["events"] prefix.
  saved.push(rangeItem('a', 'Họp sáng', '2026-09-19T09:00', '2026-09-19T10:00', ['2026-09-19'], '2026-09-19T02:00:00Z'))
  await queryClient.invalidateQueries({ queryKey: ['events'] })
  await flushPromises()
  expect(wrapper.get('[data-testid="today-event-name"]').text()).toBe('Họp sáng')
  expect(wrapper.get('[data-testid="calendar-event-name"]').text()).toBe('Họp sáng')

  saved[0] = { ...saved[0]!, name: 'Họp sáng (sửa)', row_version: 2 }
  await queryClient.invalidateQueries({ queryKey: ['events'] })
  await flushPromises()
  expect(wrapper.get('[data-testid="today-event-name"]').text()).toBe('Họp sáng (sửa)')
  expect(wrapper.get('[data-testid="calendar-event-name"]').text()).toBe('Họp sáng (sửa)')

  saved.length = 0
  await queryClient.invalidateQueries({ queryKey: ['events'] })
  await flushPromises()
  expect(wrapper.find('[data-testid="today-event-name"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="calendar-empty"]').exists()).toBe(true)
  wrapper.unmount()
})

test('a viewport change keeps the day panel and an open event form mounted with their input', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountCalendar()
  await wrapper.get('[data-testid="calendar-create-event"]').trigger('click')
  await wrapper.get('[data-testid="event-form-name"]').setValue('Họp dở dang')
  const panel = wrapper.get('[data-testid="calendar-day-panel"]').element
  const form = wrapper.get('[data-testid="event-form"]').element

  for (const width of [390, 1440, 390]) {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    window.dispatchEvent(new Event('resize'))
    await flushPromises()
  }

  expect(wrapper.get('[data-testid="calendar-day-panel"]').element).toBe(panel)
  expect(wrapper.get('[data-testid="event-form"]').element).toBe(form)
  expect((wrapper.get('[data-testid="event-form-name"]').element as HTMLInputElement).value).toBe('Họp dở dang')  // One layout holds every action: month and day navigation, the grid and create.
  for (const id of ['calendar-prev-month', 'calendar-next-month', 'calendar-today', 'calendar-prev-day', 'calendar-next-day', 'calendar-create-event', 'calendar-month-grid']) {
    expect(wrapper.find(`[data-testid="${id}"]`).exists()).toBe(true)
  }
  wrapper.unmount()
})

const doneNames = (wrapper: Awaited<ReturnType<typeof mountCalendar>>) =>
  wrapper.findAll('[data-testid="calendar-done-name"]').map((node) => node.text())

test('the day panel lists every Done challenge of the selected day with its badge and full name', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  doneRecords = [
    done('2026-09-19', 'c1', 'Chạy bộ buổi sáng'),
    done('2026-09-19', 'c2', 'Đọc sách'),
    done('2026-09-19', 'c3', 'Thiền'),
    done('2026-09-19', 'c4', 'Viết nhật ký'),
    done('2026-09-20', 'c1', 'Chạy bộ buổi sáng'),
  ]
  const wrapper = await mountCalendar()

  const section = wrapper.get('[data-testid="calendar-done-section"]')
  expect(section.get('h3').text()).toBe('Challenge đã Done')
  // The panel lists all four, even though the cell shows at most three badges.
  expect(doneNames(wrapper)).toEqual(['Chạy bộ buổi sáng', 'Đọc sách', 'Thiền', 'Viết nhật ký'])
  const items = section.findAll('[data-testid="calendar-done-item"]')
  expect(items.map((node) => node.get('[data-testid="challenge-done-badge"]').text())).toEqual(['C', 'Đ', 'T', 'V'])
  expect(section.find('[data-testid="calendar-done-empty"]').exists()).toBe(false)
  wrapper.unmount()
})

test('the day panel says when no challenge is Done', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  doneRecords = [done('2026-09-20', 'c1', 'Đọc sách')]
  const wrapper = await mountCalendar()

  expect(wrapper.get('[data-testid="calendar-done-empty"]').text()).toContain('Không có challenge nào Done')
  expect(wrapper.find('[data-testid="calendar-done-list"]').exists()).toBe(false)
  wrapper.unmount()
})

test('selecting a cell with +N by click, Enter or touch shows the full Done list', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  doneRecords = ['a', 'b', 'c', 'd', 'e'].map((id) => done('2026-09-22', id, 'Challenge ' + id))
  const wrapper = await mountCalendar()
  const cell = () => wrapper.get('[data-testid="calendar-day-2026-09-22"]')
  expect(cell().get('[data-testid="calendar-day-done-more"]').text()).toBe('+2')

  for (const open of [
    () => cell().trigger('click'),
    () => cell().trigger('keydown', { key: 'Enter' }),
    () => cell().trigger('pointerdown', { pointerType: 'touch' }).then(() => cell().trigger('click')),
  ]) {
    await wrapper.get('[data-testid="calendar-day-2026-09-19"]').trigger('click')
    await flushPromises()
    expect(doneNames(wrapper)).toEqual([])
    await open()
    await flushPromises()
    expect(dateText(wrapper)).toBe('2026-09-22')
    expect(doneNames(wrapper)).toEqual(['Challenge a', 'Challenge b', 'Challenge c', 'Challenge d', 'Challenge e'])
  }
  wrapper.unmount()
})

test('a ["challenges"] invalidation updates the badges, +N and the list', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  doneRecords = [done('2026-09-19', 'a', 'Đọc sách')]
  const wrapper = await mountCalendar()
  const cellDone = () => wrapper.get('[data-testid="calendar-day-2026-09-19"]')
  expect(cellDone().findAll('[data-testid="challenge-done-badge"]')).toHaveLength(1)
  expect(doneNames(wrapper)).toEqual(['Đọc sách'])

  // A completion acknowledgement (or a revision change) invalidates the ["challenges"] prefix.
  doneRecords = ['a', 'b', 'c', 'd', 'e'].map((id) => done('2026-09-19', id, 'Challenge ' + id))
  await queryClient.invalidateQueries({ queryKey: ['challenges'] })
  await flushPromises()
  expect(cellDone().findAll('[data-testid="challenge-done-badge"]')).toHaveLength(3)
  expect(cellDone().get('[data-testid="calendar-day-done-more"]').text()).toBe('+2')
  expect(doneNames(wrapper)).toHaveLength(5)

  // Undo: every record is gone, so the badges and +N go and the panel says nothing is Done.
  doneRecords = []
  await queryClient.invalidateQueries({ queryKey: ['challenges'] })
  await flushPromises()
  expect(cellDone().find('[data-testid="calendar-day-done"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="calendar-done-empty"]').exists()).toBe(true)
  wrapper.unmount()
})

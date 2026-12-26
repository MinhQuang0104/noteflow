import { onlineManager, QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import * as challengesApi from '../../api/challenges'
import * as eventsApi from '../../api/events'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import CalendarMonthGrid from '../CalendarMonthGrid.vue'

let queryClient: QueryClient

function item(id: string, localDates: string[]): eventsApi.EventRangeItem {
  return {
    id,
    name: 'Sự kiện ' + id,
    description: null,
    starts_at: '2026-09-19T15:00:00Z',
    ends_at: '2026-09-19T16:00:00Z',
    start_local: '2026-09-19T22:00',
    end_local: '2026-09-19T23:00',
    row_version: 1,
    local_dates: localDates,
  }
}

function range(events: eventsApi.EventRangeItem[]): eventsApi.EventRangeResult {
  return { timezone: 'Asia/Ho_Chi_Minh', from: '2026-08-31', to: '2026-10-12', events }
}

async function mountGrid(props: Partial<{ monthStart: string; selectedDate: string | null; today: string | null }> = {}) {
  const wrapper = mount(CalendarMonthGrid, {
    attachTo: document.body,
    props: { monthStart: '2026-09-01', selectedDate: '2026-09-19', today: '2026-09-19', ...props },
    global: { plugins: [[VueQueryPlugin, { queryClient }]] },
  })
  await flushPromises()
  return wrapper
}

const cell = (wrapper: Awaited<ReturnType<typeof mountGrid>>, date: string) =>
  wrapper.get(`[data-testid="calendar-day-${date}"]`)

let doneRecords: challengesApi.CompletionRangeItem[] = []
let loadDone: ReturnType<typeof vi.spyOn>

function done(date: string, id: string, name: string): challengesApi.CompletionRangeItem {
  return { local_date: date, challenge_id: id, challenge_name: name }
}

function setWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  window.dispatchEvent(new Event('resize'))
}

beforeEach(() => {
  setActivePinia(createPinia())
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.restoreAllMocks()
  doneRecords = []
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 })
  loadDone = vi.spyOn(challengesApi, 'getCompletionsInRange').mockImplementation(async (from, to) => ({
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
  document.body.innerHTML = ''
})

test('shows six Monday-first weeks and loads exactly those 42 days with one request', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountGrid()

  // September 2026 starts on a Tuesday: the grid runs Monday 2026-08-31 to Sunday 2026-10-11.
  const dates = wrapper.findAll('[data-date]').map((node) => node.attributes('data-date'))
  expect(dates).toHaveLength(42)
  expect(dates[0]).toBe('2026-08-31')
  expect(dates[41]).toBe('2026-10-11')
  expect(wrapper.findAll('tbody tr')).toHaveLength(6)
  expect(wrapper.findAll('thead th').map((node) => node.text())).toEqual(['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'])
  expect(load).toHaveBeenCalledTimes(1)
  // The range is half-open: 42 days from the first Monday, ending on the Monday after the last Sunday.
  expect(load).toHaveBeenCalledWith('2026-08-31', '2026-10-12')
  wrapper.unmount()
})

test('a month starting on Monday begins its grid on its first day', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountGrid({ monthStart: '2026-06-01', selectedDate: null, today: null })

  expect(wrapper.findAll('[data-date]')[0]?.attributes('data-date')).toBe('2026-06-01')
  expect(load).toHaveBeenCalledWith('2026-06-01', '2026-07-13')
  wrapper.unmount()
})

test('counts events from the server dates: a midnight crossing counts on both days, an end at midnight not on the next', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([
    item('night', ['2026-09-19', '2026-09-20']),
    // Ends exactly at 00:00 on the 21st: the server lists only the 20th.
    item('to-midnight', ['2026-09-20']),
    item('plain', ['2026-09-19']),
  ]))
  const wrapper = await mountGrid()

  const count = (date: string) => cell(wrapper, date).find('[data-testid="calendar-day-count"]')
  expect(count('2026-09-19').text()).toBe('2 sự kiện')
  expect(count('2026-09-20').text()).toBe('2 sự kiện')
  expect(count('2026-09-21').exists()).toBe(false)
  expect(cell(wrapper, '2026-09-21').attributes('aria-label')).toContain('không có sự kiện')
  expect(cell(wrapper, '2026-09-19').attributes('aria-label')).toContain('2 sự kiện')
  wrapper.unmount()
})

test.each(['pending', 'failed', 'offline'] as const)('Story 7.12 AC-1: with a %s first load a day name says nothing about events or Done', async (state) => {
  const never = () => new Promise<never>(() => {})
  const fail = () => Promise.reject(new Error('Network failure'))
  onlineManager.setOnline(state !== 'offline')
  vi.spyOn(eventsApi, 'getEventsInRange').mockImplementation(state === 'failed' ? fail : never)
  loadDone.mockImplementation(state === 'failed' ? fail : never)
  const wrapper = await mountGrid()

  const name = cell(wrapper, '2026-09-21').attributes('aria-label')
  expect(name).toBe('21 tháng 9 năm 2026')
  const shown = { pending: 'calendar-month-loading', failed: 'calendar-month-error', offline: 'calendar-month-offline' }
  expect(wrapper.find(`[data-testid="${shown[state]}"]`).exists()).toBe(true)
  expect(wrapper.find('[data-testid="calendar-done-error"]').exists()).toBe(state === 'failed')
  wrapper.unmount()
})

test('Story 7.12 AC-1: Done records that still load are announced while the events are already shown', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  loadDone.mockImplementation(() => new Promise<never>(() => {}))
  const wrapper = await mountGrid()

  expect(wrapper.find('[data-testid="calendar-done-loading"]').exists()).toBe(true)
  expect(cell(wrapper, '2026-09-21').attributes('aria-label')).toBe('21 tháng 9 năm 2026, không có sự kiện')
  wrapper.unmount()
})

test('Story 7.12 AC-2: a failed refetch keeps the counts and badges with a message and a retry', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([item('a', ['2026-09-19'])]))
  doneRecords = [done('2026-09-19', 'c', 'Đọc sách')]
  const wrapper = await mountGrid()

  load.mockRejectedValue(new Error('Network failure'))
  loadDone.mockRejectedValue(new Error('Network failure'))
  await queryClient.refetchQueries()
  await flushPromises()

  expect(cell(wrapper, '2026-09-19').attributes('aria-label')).toContain('1 sự kiện, 1 challenge đã Done: Đọc sách')
  expect(wrapper.find('[data-testid="calendar-month-retry"]').exists()).toBe(true)
  expect(wrapper.find('[data-testid="calendar-done-retry"]').exists()).toBe(true)
  wrapper.unmount()
})

test('exactly one day is focusable and it starts on the selected day', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountGrid({ selectedDate: '2026-09-23' })

  const tabbable = wrapper.findAll('[data-date]').filter((node) => node.attributes('tabindex') === '0')
  expect(tabbable).toHaveLength(1)
  expect(tabbable[0]?.attributes('data-date')).toBe('2026-09-23')
  wrapper.unmount()
})

test('arrow keys move by day and week, Home and End within the week', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountGrid({ selectedDate: '2026-09-23' })
  const focused = () => document.activeElement?.getAttribute('data-date')
  const press = async (key: string) => {
    await wrapper.get(`[data-date="${focused()}"]`).trigger('keydown', { key })
    await flushPromises()
  }

  ;(cell(wrapper, '2026-09-23').element as HTMLElement).focus()
  await press('ArrowRight')
  expect(focused()).toBe('2026-09-24')
  await press('ArrowLeft')
  await press('ArrowLeft')
  expect(focused()).toBe('2026-09-22')
  await press('ArrowDown')
  expect(focused()).toBe('2026-09-29')
  await press('ArrowUp')
  await press('ArrowUp')
  expect(focused()).toBe('2026-09-15')
  // 2026-09-15 is a Tuesday: its week runs from Monday the 14th to Sunday the 20th.
  await press('Home')
  expect(focused()).toBe('2026-09-14')
  await press('End')
  expect(focused()).toBe('2026-09-20')
  // Still exactly one focusable day, and it is the one that moved.
  const tabbable = wrapper.findAll('[data-date]').filter((node) => node.attributes('tabindex') === '0')
  expect(tabbable.map((node) => node.attributes('data-date'))).toEqual(['2026-09-20'])
  wrapper.unmount()
})

test('Page Up and Page Down move by month and ask for that month', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountGrid({ selectedDate: '2026-10-31', monthStart: '2026-10-01' })
  const lastMonthChange = () => {
    const events = wrapper.emitted('month-change') ?? []
    return events[events.length - 1]
  }

  await cell(wrapper, '2026-10-31').trigger('keydown', { key: 'PageUp' })
  await flushPromises()
  // 31 October clamps to the end of September.
  expect(lastMonthChange()).toEqual(['2026-09-01'])

  await wrapper.setProps({ monthStart: '2026-09-01' })
  await cell(wrapper, '2026-09-30').trigger('keydown', { key: 'PageDown' })
  await flushPromises()
  expect(lastMonthChange()).toEqual(['2026-10-01'])
  wrapper.unmount()
})

test('Enter, Space and a tap select the day', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountGrid()

  await cell(wrapper, '2026-09-22').trigger('keydown', { key: 'Enter' })
  await cell(wrapper, '2026-09-23').trigger('keydown', { key: ' ' })
  await cell(wrapper, '2026-09-24').trigger('click')

  expect(wrapper.emitted('select')).toEqual([['2026-09-22'], ['2026-09-23'], ['2026-09-24']])
  wrapper.unmount()
})

test('today and the selected day carry visible text labels and accessible names, not colour alone', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountGrid({ selectedDate: '2026-09-22', today: '2026-09-19' })

  const today = cell(wrapper, '2026-09-19')
  expect(today.text()).toContain('Hôm nay')
  expect(today.text()).not.toContain('Đã chọn')
  expect(today.attributes('aria-label')).toContain('hôm nay')
  expect(today.attributes('aria-current')).toBe('date')

  const selected = cell(wrapper, '2026-09-22')
  expect(selected.text()).toContain('Đã chọn')
  expect(selected.text()).not.toContain('Hôm nay')
  expect(selected.attributes('aria-label')).toContain('đã chọn')

  const plain = cell(wrapper, '2026-09-23')
  expect(plain.text()).not.toContain('Hôm nay')
  expect(plain.text()).not.toContain('Đã chọn')
  expect(plain.attributes('aria-label')).not.toContain('hôm nay')
  expect(wrapper.findAll('[data-testid="calendar-day-today-label"]')).toHaveLength(1)
  expect(wrapper.findAll('[data-testid="calendar-day-selected-label"]')).toHaveLength(1)

  // When one day is both, it carries both labels.
  await wrapper.setProps({ selectedDate: '2026-09-19' })
  expect(cell(wrapper, '2026-09-19').text()).toContain('Hôm nay')
  expect(cell(wrapper, '2026-09-19').text()).toContain('Đã chọn')
  wrapper.unmount()
})

test('loads the completions of exactly the 42 days shown with one request next to the events request', async () => {
  const events = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountGrid()

  expect(loadDone).toHaveBeenCalledTimes(1)
  expect(loadDone).toHaveBeenCalledWith('2026-08-31', '2026-10-12')
  expect(events).toHaveBeenCalledTimes(1)
  wrapper.unmount()
})

test('shows up to 3 badges from 640 px wide and 2 below, with +N for exactly the hidden count', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  doneRecords = [
    ...['a', 'b', 'c', 'd'].map((id) => done('2026-09-19', id, 'Challenge ' + id)),
    ...['a', 'b', 'c'].map((id) => done('2026-09-20', id, 'Challenge ' + id)),
    done('2026-09-21', 'a', 'Challenge a'),
  ]
  const wrapper = await mountGrid()
  const badges = (date: string) => cell(wrapper, date).findAll('[data-testid="challenge-done-badge"]').length
  const more = (date: string) => cell(wrapper, date).find('[data-testid="calendar-day-done-more"]')

  setWidth(640)
  await flushPromises()
  expect([badges('2026-09-19'), more('2026-09-19').text()]).toEqual([3, '+1'])
  expect(badges('2026-09-20')).toBe(3)
  expect(more('2026-09-20').exists()).toBe(false)
  expect(badges('2026-09-21')).toBe(1)

  setWidth(639)
  await flushPromises()
  expect([badges('2026-09-19'), more('2026-09-19').text()]).toEqual([2, '+2'])
  expect([badges('2026-09-20'), more('2026-09-20').text()]).toEqual([2, '+1'])
  expect(badges('2026-09-21')).toBe(1)

  // Badges plus N always equal the day's Done challenges.
  for (const [date, total] of [['2026-09-19', 4], ['2026-09-20', 3], ['2026-09-21', 1]] as const) {
    const hidden = Number(more(date).exists() ? more(date).text().slice(1) : 0)
    expect(badges(date) + hidden).toBe(total)
  }
  // A day without Done records shows no badge and no +N.
  expect(cell(wrapper, '2026-09-22').find('[data-testid="calendar-day-done"]').exists()).toBe(false)
  wrapper.unmount()
})

test('the cell stays the only focusable element and its accessible name states the Done challenges', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  doneRecords = ['a', 'b', 'c', 'd'].map((id) => done('2026-09-19', id, 'Challenge ' + id))
  const wrapper = await mountGrid()

  const label = cell(wrapper, '2026-09-19').attributes('aria-label') ?? ''
  expect(label).toContain('4 challenge đã Done: Challenge a, Challenge b, Challenge c, Challenge d')
  // The +N hides names only visually: the accessible name still lists all four.
  expect(cell(wrapper, '2026-09-20').attributes('aria-label')).not.toContain('Done')
  expect(wrapper.findAll('button')).toHaveLength(42)
  expect(wrapper.findAll('[tabindex]').filter((node) => node.attributes('tabindex') === '0')).toHaveLength(1)
  expect(wrapper.findAll('[data-testid="challenge-done-badge"]').every((node) => node.element.closest('button') !== null)).toBe(true)
  expect(wrapper.find('[data-testid="challenge-done-badge"]').attributes('tabindex')).toBeUndefined()
  wrapper.unmount()
})

test('the focused cell shows the names of its Done challenges', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  doneRecords = [done('2026-09-19', 'a', 'Đọc sách'), done('2026-09-19', 'b', 'Thiền'), done('2026-09-20', 'a', 'Đọc sách')]
  const wrapper = await mountGrid()
  const names = () => wrapper.findAll('[data-testid="calendar-day-done-names"]')

  expect(names()).toHaveLength(0)
  ;(cell(wrapper, '2026-09-19').element as HTMLElement).focus()
  await cell(wrapper, '2026-09-19').trigger('focusin')
  await flushPromises()
  expect(names()).toHaveLength(1)
  expect(names()[0]?.text()).toBe('Đọc sách, Thiền')
  expect(cell(wrapper, '2026-09-19').find('[data-testid="calendar-day-done-names"]').exists()).toBe(true)
  wrapper.unmount()
})

test('a completions load error shows retry and never an empty badge list', async () => {
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  loadDone.mockRejectedValueOnce(new Error('Network failure'))
  doneRecords = [done('2026-09-19', 'a', 'Đọc sách')]
  const wrapper = await mountGrid()

  expect(wrapper.get('[data-testid="calendar-done-error"]').text()).toContain('Không thể tải challenge đã Done')
  await wrapper.get('[data-testid="calendar-done-retry"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('[data-testid="calendar-done-error"]').exists()).toBe(false)
  expect(cell(wrapper, '2026-09-19').findAll('[data-testid="challenge-done-badge"]')).toHaveLength(1)
  wrapper.unmount()
})

test('a refetch while another month is shown keeps the events and Done days of each month under its own key', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockImplementation(async (from) =>
    range(from === '2026-08-31' ? [item('a', ['2026-09-19'])] : []))
  doneRecords = [done('2026-09-19', 'a', 'Đọc sách')]
  const wrapper = await mountGrid()
  await wrapper.setProps({ monthStart: '2026-11-01' })
  await flushPromises()

  load.mockClear()
  loadDone.mockClear()
  await queryClient.refetchQueries({ queryKey: ['challenges'] })
  await queryClient.refetchQueries({ queryKey: ['events'] })
  expect.soft(load.mock.calls).toContainEqual(['2026-08-31', '2026-10-12'])
  expect.soft(loadDone.mock.calls).toContainEqual(['2026-08-31', '2026-10-12'])

  // Read from the cache alone: no reload may repair it on the way back.
  load.mockReturnValue(new Promise(() => {}))
  loadDone.mockReturnValue(new Promise(() => {}))
  await wrapper.setProps({ monthStart: '2026-09-01' })
  await flushPromises()
  expect(cell(wrapper, '2026-09-19').text()).toContain('1 sự kiện')
  expect(cell(wrapper, '2026-09-19').findAll('[data-testid="challenge-done-badge"]')).toHaveLength(1)
  wrapper.unmount()
})

test('Story 7.8 AC-2: a new account context with the same revision requests nothing', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(range([]))
  const wrapper = await mountGrid()
  expect([load.mock.calls.length, loadDone.mock.calls.length]).toEqual([1, 1])

  useAccountStore().context = { ...useAccountStore().context! }
  await flushPromises()

  expect([load.mock.calls.length, loadDone.mock.calls.length]).toEqual([1, 1])
  wrapper.unmount()
})

test('a load error shows retry and retry loads the six weeks again', async () => {
  const load = vi.spyOn(eventsApi, 'getEventsInRange')
    .mockRejectedValueOnce(new Error('Network failure'))
    .mockResolvedValueOnce(range([item('a', ['2026-09-19'])]))
  const wrapper = await mountGrid()

  expect(wrapper.get('[data-testid="calendar-month-error"]').text()).toContain('Không thể tải sự kiện')
  await wrapper.get('[data-testid="calendar-month-retry"]').trigger('click')
  await flushPromises()

  expect(load).toHaveBeenCalledTimes(2)
  expect(wrapper.find('[data-testid="calendar-month-error"]').exists()).toBe(false)
  expect(cell(wrapper, '2026-09-19').text()).toContain('1 sự kiện')
  wrapper.unmount()
})

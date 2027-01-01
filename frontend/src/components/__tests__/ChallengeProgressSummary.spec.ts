import { onlineManager, QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import * as challengesApi from '../../api/challenges'
import { useAuthStore } from '../../stores/auth'
import { useSyncStore } from '../../stores/sync'
import ChallengeProgressSummary from '../ChallengeProgressSummary.vue'

/** The target and per-unit record fields of the summary (Story 3.5). */
const summaryTargets = { current_target: 3, pending_target: null, longest_streak_by_unit: { week: 0, day: null }, final: false, final_week_status: null }

const challengeId = 'c1111111-2026-4444-9999-000000000001'

let queryClient: QueryClient
let wrapper: VueWrapper | null = null

beforeEach(() => {
  setActivePinia(createPinia())
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.restoreAllMocks()

  const auth = useAuthStore()
  auth.owner = { id: 1, name: 'NoteFlow Owner', email: 'owner@example.test' }
  auth.status = 'authenticated'
  auth.generation = 1
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient.clear()
  onlineManager.setOnline(true)
})

function mountSummary(id = challengeId): VueWrapper {
  wrapper = mount(ChallengeProgressSummary, {
    props: { challengeId: id },
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  return wrapper
}

test('shows warm-up notice with kept Done days and stated Monday during warm-up week', async () => {
  vi.spyOn(challengesApi, 'getChallengeProgressSummary').mockResolvedValue({
    counting_from: '2026-09-21',
    warm_up_active: true,
    streak_unit: 'week',
    current_streak: 0,
    longest_streak: 0,
    ...summaryTargets,
  })

  const mounted = mountSummary()
  await flushPromises()

  expect(mounted.find('#challenge-warm-up-badge').text()).toBe('Tuần khởi động')
  const notice = mounted.find('#challenge-warm-up-notice').text()
  expect(notice).toContain('tuần khởi động')
  expect(notice).toContain('Done vẫn được lưu lại')
  expect(notice).toContain('chưa tính vào hay làm ngắt streak')
  expect(notice).toContain('2026-09-21')
  expect(mounted.find('#challenge-counting-from').text()).toBe('2026-09-21')
})

test('shows nothing about warm-up from counting_from on when warm_up_active is false', async () => {
  vi.spyOn(challengesApi, 'getChallengeProgressSummary').mockResolvedValue({
    counting_from: '2026-09-14',
    warm_up_active: false,
    streak_unit: 'week',
    current_streak: 0,
    longest_streak: 0,
    ...summaryTargets,
  })

  const mounted = mountSummary()
  await flushPromises()

  expect(mounted.find('#challenge-warm-up-badge').exists()).toBe(false)
  expect(mounted.find('#challenge-warm-up-notice').exists()).toBe(false)
  expect(mounted.find('#challenge-streak-anchor').text()).toContain('2026-09-14')
  expect(mounted.text().toLowerCase()).not.toContain('khởi động')
  expect(mounted.text().toLowerCase()).not.toContain('warm-up')
})

test('shows loading state while fetching progress summary', async () => {
  let resolveRequest!: (value: challengesApi.ChallengeProgressSummary) => void
  vi.spyOn(challengesApi, 'getChallengeProgressSummary').mockImplementation(
    () => new Promise((resolve) => {
      resolveRequest = resolve
    }),
  )

  const mounted = mountSummary()
  await flushPromises()

  expect(mounted.find('#challenge-progress-loading').exists()).toBe(true)
  expect(mounted.find('#challenge-progress-loading').text()).toContain('Đang tải tóm tắt tiến độ')
  expect(mounted.find('#challenge-progress-error').exists()).toBe(false)

  resolveRequest({ counting_from: '2026-09-21', warm_up_active: true, streak_unit: 'week', current_streak: 0, longest_streak: 0, ...summaryTargets })
  await flushPromises()

  expect(mounted.find('#challenge-progress-loading').exists()).toBe(false)
  expect(mounted.find('#challenge-warm-up-notice').exists()).toBe(true)
})

function summaryWith(current: number, longest: number): challengesApi.ChallengeProgressSummary {
  return {
    counting_from: '2026-09-07',
    warm_up_active: false,
    streak_unit: 'week',
    current_streak: current,
    longest_streak: longest,
    ...summaryTargets,
  }
}

test('shows the current and record weekly streak as a named list, apart from the done days of the week', async () => {
  vi.spyOn(challengesApi, 'getChallengeProgressSummary').mockResolvedValue(summaryWith(2, 5))

  const mounted = mountSummary()
  await flushPromises()

  const streak = mounted.get('ul[aria-label="Chuỗi theo tuần"]')
  expect(streak.findAll('li').map(item => item.text())).toEqual([
    'Chuỗi hiện tại: 2 tuần',
    'Kỷ lục: 5 tuần',
  ])
  expect(mounted.text()).not.toContain('ngày tuần này')
  expect(streak.text()).not.toMatch(/\d+\/\d+/)
})

test('shows the current and record daily streak of a 7/7 challenge in days', async () => {
  vi.spyOn(challengesApi, 'getChallengeProgressSummary').mockResolvedValue({
    ...summaryWith(9, 12),
    streak_unit: 'day',
    longest_streak_by_unit: { week: null, day: 12 },
  })

  const mounted = mountSummary()
  await flushPromises()

  const streak = mounted.get('ul[aria-label="Chuỗi theo ngày"]')
  expect(streak.findAll('li').map(item => item.text())).toEqual([
    'Chuỗi hiện tại: 9 ngày',
    'Kỷ lục: 12 ngày',
  ])
  expect(mounted.find('#challenge-weekly-streak').exists()).toBe(false)
})

test('shows a record per unit once both exist and the current streak in the current unit only', async () => {
  vi.spyOn(challengesApi, 'getChallengeProgressSummary').mockResolvedValue({
    ...summaryWith(0, 6),
    streak_unit: 'day',
    current_target: 7,
    longest_streak_by_unit: { week: 4, day: 6 },
  })

  const mounted = mountSummary()
  await flushPromises()

  expect(mounted.findAll('#challenge-daily-streak li').map(item => item.text())).toEqual([
    'Chuỗi hiện tại: 0 ngày',
    'Kỷ lục: 6 ngày',
    'Kỷ lục: 4 tuần',
  ])
})

test('shows no weekly streak when the server reports none', async () => {
  vi.spyOn(challengesApi, 'getChallengeProgressSummary').mockResolvedValue({
    ...summaryWith(0, 0),
    streak_unit: null,
    current_streak: null,
    longest_streak: null,
    ...summaryTargets,
  })

  const mounted = mountSummary()
  await flushPromises()

  expect(mounted.find('#challenge-streak-anchor').exists()).toBe(true)
  expect(mounted.find('#challenge-weekly-streak').exists()).toBe(false)
  expect(mounted.text()).not.toContain('Kỷ lục')
})

test.each([
  { unit: 'week' as const, finalWeek: 'tracking_ended' as const, suffix: 'tuần', list: '#challenge-weekly-streak' },
  { unit: 'week' as const, finalWeek: 'met' as const, suffix: 'tuần', list: '#challenge-weekly-streak' },
  { unit: 'day' as const, finalWeek: null, suffix: 'ngày', list: '#challenge-daily-streak' },
])('labels the frozen $unit streak of an archived challenge (final week $finalWeek) and keeps the record', async ({ unit, finalWeek, suffix, list }) => {
  vi.spyOn(challengesApi, 'getChallengeProgressSummary').mockResolvedValue({
    ...summaryWith(3, 5),
    streak_unit: unit,
    longest_streak_by_unit: unit === 'week' ? { week: 5, day: null } : { week: null, day: 5 },
    final: true,
    final_week_status: finalWeek,
  })

  const mounted = mountSummary()
  await flushPromises()

  expect(mounted.findAll(`${list} li`).map(item => item.text())).toEqual([
    `Chuỗi khi kết thúc theo dõi: 3 ${suffix}`,
    `Kỷ lục: 5 ${suffix}`,
  ])
  expect(mounted.text()).not.toContain('Chuỗi hiện tại')
})

test.each([true, false])('Story 7.16 AC-6: a final summary says nothing about the day the streak starts (warm-up %s)', async (warmUp) => {
  vi.spyOn(challengesApi, 'getChallengeProgressSummary').mockResolvedValue({
    ...summaryWith(0, 0),
    counting_from: '2026-09-21',
    warm_up_active: warmUp,
    final: true,
    final_week_status: 'tracking_ended',
  })

  const mounted = mountSummary()
  await flushPromises()

  expect(mounted.find('#challenge-streak-anchor').exists()).toBe(false)
  expect(mounted.find('#challenge-warm-up-notice').exists()).toBe(false)
  expect(mounted.text()).not.toContain('2026-09-21')
  expect(mounted.get('#challenge-current-streak').text()).toBe('Chuỗi khi kết thúc theo dõi: 0 tuần')
})

test('refetches the final streak and record of an archived challenge after an acknowledged history edit', async () => {
  const archived = (current: number, longest: number): challengesApi.ChallengeProgressSummary => ({
    ...summaryWith(current, longest),
    final: true,
    final_week_status: 'tracking_ended',
  })
  vi.spyOn(challengesApi, 'getChallengeProgressSummary')
    .mockResolvedValueOnce(archived(1, 2))
    .mockResolvedValueOnce(archived(3, 3))
  const sync = useSyncStore()
  sync.setQueryClient(queryClient)

  const mounted = mountSummary()
  await flushPromises()
  await sync.recordMutationAck(2, 1)
  await flushPromises()

  expect(mounted.findAll('#challenge-weekly-streak li').map(item => item.text())).toEqual([
    'Chuỗi khi kết thúc theo dõi: 3 tuần',
    'Kỷ lục: 3 tuần',
  ])
})

// Done, backfill and undo all converge through the same acknowledged-write path.
test('refetches the streak after each acknowledged Done, backfill or undo', async () => {
  const spy = vi.spyOn(challengesApi, 'getChallengeProgressSummary')
    .mockResolvedValueOnce(summaryWith(1, 4))
    .mockResolvedValueOnce(summaryWith(2, 4))
    .mockResolvedValueOnce(summaryWith(5, 5))
    .mockResolvedValueOnce(summaryWith(0, 5))
  const sync = useSyncStore()
  sync.setQueryClient(queryClient)

  const mounted = mountSummary()
  await flushPromises()
  const lines = () => mounted.findAll('#challenge-weekly-streak li').map(item => item.text())
  expect(lines()).toEqual(['Chuỗi hiện tại: 1 tuần', 'Kỷ lục: 4 tuần'])

  for (const [revision, current, longest] of [[2, 2, 4], [3, 5, 5], [4, 0, 5]] as const) {
    await sync.recordMutationAck(revision, 1)
    await flushPromises()
    expect(lines()).toEqual([`Chuỗi hiện tại: ${current} tuần`, `Kỷ lục: ${longest} tuần`])
  }
  expect(spy).toHaveBeenCalledTimes(4)
})

test('Story 7.12 AC-1: an offline first load says so, and the summary loads when the network is back', async () => {
  onlineManager.setOnline(false)
  const load = vi.spyOn(challengesApi, 'getChallengeProgressSummary').mockResolvedValue(summaryWith(2, 5))
  const mounted = mountSummary()
  await flushPromises()

  expect(load).not.toHaveBeenCalled()
  expect(mounted.get('[data-testid="challenge-progress-offline"]').text())
    .toBe('Đang mất mạng. Tóm tắt tiến độ sẽ được tải khi có mạng lại.')
  expect(mounted.find('#challenge-progress-loading').exists()).toBe(false)
  expect(mounted.find('#challenge-progress-error').exists()).toBe(false)

  onlineManager.setOnline(true)
  await flushPromises()
  expect(mounted.find('[data-testid="challenge-progress-offline"]').exists()).toBe(false)
  expect(mounted.get('#challenge-current-streak').text()).toBe('Chuỗi hiện tại: 2 tuần')
})

test('Story 7.12 AC-2: a failed refetch keeps the summary with a message and a retry', async () => {
  const load = vi.spyOn(challengesApi, 'getChallengeProgressSummary')
    .mockResolvedValueOnce(summaryWith(2, 5))
    .mockRejectedValueOnce(new challengesApi.ChallengeApiError('Network error', 500))
    .mockResolvedValueOnce(summaryWith(3, 5))
  const mounted = mountSummary()
  await flushPromises()
  expect(mounted.find('[data-testid="challenge-progress-stale"]').exists()).toBe(false)

  await queryClient.refetchQueries({ queryKey: ['challenges'] })
  await flushPromises()
  const stale = mounted.get('[data-testid="challenge-progress-stale"]')
  expect(stale.attributes('role')).toBe('alert')
  expect(stale.text()).toContain('Không thể tải lại tóm tắt tiến độ.')
  expect(mounted.get('#challenge-current-streak').text()).toBe('Chuỗi hiện tại: 2 tuần')

  await stale.get('button').trigger('click')
  await flushPromises()
  expect(load).toHaveBeenCalledTimes(3)
  expect(mounted.find('[data-testid="challenge-progress-stale"]').exists()).toBe(false)
  expect(mounted.get('#challenge-current-streak').text()).toBe('Chuỗi hiện tại: 3 tuần')
})

test('shows error state and retries loading when request fails', async () => {
  const spy = vi.spyOn(challengesApi, 'getChallengeProgressSummary')
    .mockRejectedValueOnce(new challengesApi.ChallengeApiError('Network error', 500))
    .mockResolvedValueOnce({ counting_from: '2026-09-21', warm_up_active: true, streak_unit: 'week', current_streak: 0, longest_streak: 0, ...summaryTargets })

  const mounted = mountSummary()
  await flushPromises()

  expect(mounted.find('#challenge-progress-error').exists()).toBe(true)
  expect(mounted.find('#challenge-progress-error').text()).toContain('Không thể tải tóm tắt tiến độ.')
  expect(mounted.find('#challenge-progress-loading').exists()).toBe(false)

  await mounted.find('#challenge-progress-retry').trigger('click')
  await flushPromises()

  expect(spy).toHaveBeenCalledTimes(2)
  expect(mounted.find('#challenge-progress-error').exists()).toBe(false)
  expect(mounted.find('#challenge-warm-up-notice').exists()).toBe(true)
})

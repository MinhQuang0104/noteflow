import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import * as challengesApi from '../../api/challenges'
import { useAuthStore } from '../../stores/auth'
import ChallengeProgressSummary from '../ChallengeProgressSummary.vue'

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

  resolveRequest({ counting_from: '2026-09-21', warm_up_active: true, streak_unit: 'week', current_streak: 0, longest_streak: 0 })
  await flushPromises()

  expect(mounted.find('#challenge-progress-loading').exists()).toBe(false)
  expect(mounted.find('#challenge-warm-up-notice').exists()).toBe(true)
})

test('shows error state and retries loading when request fails', async () => {
  const spy = vi.spyOn(challengesApi, 'getChallengeProgressSummary')
    .mockRejectedValueOnce(new challengesApi.ChallengeApiError('Network error', 500))
    .mockResolvedValueOnce({ counting_from: '2026-09-21', warm_up_active: true, streak_unit: 'week', current_streak: 0, longest_streak: 0 })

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

import { onlineManager, QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, expect, test, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import * as accountApi from '../../api/account'
import * as challengesApi from '../../api/challenges'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import { useCompletionConflictsStore } from '../../stores/completionConflicts'
import { useJournalDraftsStore } from '../../stores/journalDrafts'
import { useSyncStore } from '../../stores/sync'
import ChallengesView from '../ChallengesView.vue'

/** The target and per-unit record fields of the summary (Story 3.5). */
const summaryTargets = { current_target: 3, pending_target: null, longest_streak_by_unit: { week: 0, day: null }, final: false, final_week_status: null }

// List rows carry the shared week projection and today state (Story 2.2).
const listItem = (challenge: challengesApi.Challenge): challengesApi.ChallengeListItem => ({
  ...challenge,
  week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 0, target_days: challenge.target_days },
  today: { local_date: '2026-09-19', is_done: false, completion_version: 0 },
})

let queryClient: QueryClient

// A Monday to Sunday week day history for a challenge started on 2026-09-16 (Story 2.4).
function historyWeek(): challengesApi.ChallengeWeekDaysResult {
  const dates = ['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20']
  return {
    week: { start_date: '2026-09-14', end_date: '2026-09-20', has_previous: false, has_next: false },
    days: dates.map(local_date => ({
      local_date,
      is_done: local_date === '2026-09-16',
      completion_version: local_date === '2026-09-16' ? 1 : 0,
      has_journal: false,
      editable: local_date >= '2026-09-16' && local_date <= '2026-09-19',
      not_editable_reason: local_date < '2026-09-16' ? 'before_start' : local_date > '2026-09-19' ? 'future' : null,
    })),
    evaluation: { done_days: 1, target_days: 3, status: 'in_progress' },
  }
}

beforeEach(() => {
  onlineManager.setOnline(true)
  setActivePinia(createPinia())
  queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  })
  vi.restoreAllMocks()

  const auth = useAuthStore()
  auth.owner = { id: 1, name: 'NoteFlow Owner', email: 'owner@example.test' }
  auth.status = 'authenticated'
  auth.generation = 1

  vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: '2026-09-19',
    week: { start_date: '2026-09-14', end_date: '2026-09-20' },
    account_revision: 1,
    data_epoch: 1,
    write_state: 'open',
  })

  const sync = useSyncStore()
  sync.setQueryClient(queryClient)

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

  vi.spyOn(challengesApi, 'getChallengeWeekDays').mockImplementation(async () => historyWeek())
  vi.spyOn(challengesApi, 'getChallengeProgressSummary').mockResolvedValue({
    counting_from: '2026-09-21',
    warm_up_active: true,
    streak_unit: 'week',
    current_streak: 0,
    longest_streak: 0,
    ...summaryTargets,
  })
})

function createTestRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/challenges', component: ChallengesView },
      { path: '/challenges/:id', component: ChallengesView },
    ],
  })
}

test('renders challenges list and empty state when none exist', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })
  const router = createTestRouter()
  await router.push('/challenges')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()

  expect(wrapper.text()).toContain('Chưa có challenge nào. Hãy tạo challenge đầu tiên!')
  expect(wrapper.text()).toContain('0 challenge')
})

test('challenge list exposes keyboard-operable named links and selected state', async () => {
  const challenges = [
    {
      id: 'c1111111-2026-4444-9999-000000000001',
      name: 'Đọc sách mỗi ngày',
      description: null,
      start_date: '2026-09-19',
      target_days: 5,
      row_version: 1,
      created_at: '2026-09-19T10:00:00Z',
      updated_at: '2026-09-19T10:00:00Z',
    },
  ]
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: challenges.map(listItem) })
  const router = createTestRouter()
  await router.push('/challenges')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()

  const link = wrapper.get('li a')
  expect(link.attributes('href')).toBe(`/challenges/${challenges[0]!.id}`)
  expect(link.attributes('aria-label')).toBe('Mở challenge Đọc sách mỗi ngày')
  expect(link.attributes('aria-current')).toBeUndefined()

  await link.trigger('keydown.enter')
  await flushPromises()

  expect(router.currentRoute.value.path).toBe(`/challenges/${challenges[0]!.id}`)
  expect(link.attributes('aria-current')).toBe('page')
})

test('detail shows the week history and the list shows the stored week progress', async () => {
  const challenge = {
    id: 'c1111111-2026-4444-9999-000000000001',
    name: 'Đọc sách mỗi ngày',
    description: null,
    start_date: '2026-09-16',
    target_days: 3,
    row_version: 1,
    created_at: '2026-09-16T10:00:00Z',
    updated_at: '2026-09-16T10:00:00Z',
  }
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({
    challenges: [{ ...listItem(challenge), week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 1, target_days: 3 } }],
  })
  vi.spyOn(challengesApi, 'getChallengeJournal').mockImplementation(async (challengeId, localDate) => ({
    journal: { challenge_id: challengeId, local_date: localDate, journal: null, journal_version: 0 },
  }))
  const router = createTestRouter()
  await router.push(`/challenges/${challenge.id}`)

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  expect(wrapper.get('[data-testid="challenge-list-progress"]').text()).toBe('1/3 ngày tuần này')
  expect(challengesApi.getChallengeWeekDays).toHaveBeenCalledWith(challenge.id, '2026-09-14')
  expect(wrapper.get('#week-history-progress').text()).toBe('1/3 ngày')
  expect(wrapper.get('#week-history-status').text()).toBe('Đang diễn ra')
  expect(wrapper.findAll('[data-testid^="history-day-"]')).toHaveLength(7)
  expect(wrapper.get('[data-testid="history-day-2026-09-19"]').attributes('aria-pressed')).toBe('true')
  expect(wrapper.get('#challenge-journal-date').text()).toBe('Ngày ghi nhật ký: 2026-09-19')

  await wrapper.get('[data-testid="history-day-2026-09-16"]').trigger('click')
  await flushPromises()
  expect(wrapper.get('#history-action-btn').text()).toBe('Bỏ Done')
  expect(wrapper.get('#challenge-journal-date').text()).toBe('Ngày ghi nhật ký: 2026-09-16')
})

test('observes challenge list in completion conflicts store when challenges data loads', async () => {
  const challenge = {
    id: 'c1111111-2026-4444-9999-000000000001',
    name: 'Đọc sách mỗi ngày',
    description: null,
    start_date: '2026-09-16',
    target_days: 3,
    row_version: 1,
    created_at: '2026-09-16T10:00:00Z',
    updated_at: '2026-09-16T10:00:00Z',
  }
  const conflictsStore = useCompletionConflictsStore()
  const observeSpy = vi.spyOn(conflictsStore, 'observeChallengeList')

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({
    challenges: [{ ...listItem(challenge), week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 1, target_days: 3 } }],
  })
  const router = createTestRouter()
  await router.push('/challenges')

  mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  expect(observeSpy).toHaveBeenCalled()
})

test('AC1 — create form captures account-today and does not have weekday or start-date picker', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })
  const router = createTestRouter()
  await router.push('/challenges')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()

  // Click "+ Tạo challenge"
  await wrapper.get('#create-challenge-btn').trigger('click')

  expect(wrapper.text()).toContain('Tạo challenge mới')
  // Verify account-today is displayed
  expect(wrapper.get('#create-start-date-display').text()).toContain('2026-09-19')

  // Invariant verification: NO start-date picker input, NO weekday picker
  expect(wrapper.find('input[name="start_date"]').exists()).toBe(false)
  expect(wrapper.find('input[type="date"]').exists()).toBe(false)
  expect(wrapper.find('select[name="weekday"]').exists()).toBe(false)
  expect(wrapper.find('input[name="weekday"]').exists()).toBe(false)
})

test('AC2 — create form rejects invalid target days and retains valid input', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })
  const createSpy = vi.spyOn(challengesApi, 'createChallenge')
  const router = createTestRouter()
  await router.push('/challenges')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()
  await wrapper.get('#create-challenge-btn').trigger('click')

  // Set valid name but invalid target_days (> 7)
  await wrapper.get('#create-name').setValue('Chạy bộ 10km')
  await wrapper.get('#create-target').setValue(9)

  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()

  // Form should display target error
  expect(wrapper.find('#create-target-error').exists()).toBe(true)
  expect(wrapper.get('#create-target-error').text()).toBe('Mục tiêu số ngày phải là số nguyên từ 1 đến 7.')

  // Input retained
  expect((wrapper.get('#create-name').element as HTMLInputElement).value).toBe('Chạy bộ 10km')

  // Server API was not called
  expect(createSpy).not.toHaveBeenCalled()
})

test('Story 7.15 AC-3: a create with a description over 5,000 characters shows the error at the field and sends nothing', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })
  const createSpy = vi.spyOn(challengesApi, 'createChallenge').mockRejectedValue(
    new challengesApi.ChallengeApiError('Validation failed', 422, undefined, {
      message: 'Validation failed',
      errors: { description: ['Mô tả tối đa 5000 ký tự.'] },
    }),
  )
  const router = createTestRouter()
  await router.push('/challenges')
  const wrapper = mount(ChallengesView, { global: { plugins: [[VueQueryPlugin, { queryClient }], router] } })
  await flushPromises()
  await wrapper.get('#create-challenge-btn').trigger('click')
  await wrapper.get('#create-name').setValue('Mô tả dài')
  await wrapper.get('#create-description').setValue('ữ'.repeat(5001))
  expect(wrapper.find('#create-description-error').exists()).toBe(false)

  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()
  expect(createSpy).not.toHaveBeenCalled()
  expect(wrapper.get('#create-description-error').text()).toBe('Mô tả tối đa 5000 ký tự.')
  expect(wrapper.get('#create-description').attributes('aria-invalid')).toBe('true')
  expect(wrapper.get('#create-description').attributes('aria-describedby')).toBe('create-description-error')

  // 5,000 code points are sent, also when each one takes two UTF-16 units; a server refusal lands at the same field.
  await wrapper.get('#create-description').setValue('😀'.repeat(5000))
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()
  expect(createSpy).toHaveBeenCalledTimes(1)
  expect(wrapper.get('#create-description-error').text()).toBe('Mô tả tối đa 5000 ký tự.')
})

test('Story 7.15 AC-3: an edit with a description over 5,000 characters shows the error at the field and sends nothing', async () => {
  const challenge = {
    id: 'c1111111-2026-4444-9999-000000000001',
    name: 'Đọc sách',
    description: 'a'.repeat(5001),
    start_date: '2026-09-19',
    target_days: 5,
    row_version: 1,
    created_at: '2026-09-19T10:00:00Z',
    updated_at: '2026-09-19T10:00:00Z',
  }
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(challenge)] })
  const updateSpy = vi.spyOn(challengesApi, 'updateChallengeMetadata').mockResolvedValue({
    challenge: { ...challenge, description: 'a'.repeat(5000), row_version: 2 },
    account_revision: 2,
    data_epoch: 1,
  })
  const router = createTestRouter()
  await router.push(`/challenges/${challenge.id}`)
  const wrapper = mount(ChallengesView, { global: { plugins: [[VueQueryPlugin, { queryClient }], router] } })
  await flushPromises()
  await wrapper.get('#edit-challenge-btn').trigger('click')
  await wrapper.get('#edit-name').setValue('Đọc sách mới')

  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()
  expect(updateSpy).not.toHaveBeenCalled()
  expect(wrapper.get('#edit-description-error').text()).toBe('Mô tả tối đa 5000 ký tự.')
  expect(wrapper.get('#edit-description').attributes('aria-invalid')).toBe('true')

  await wrapper.get('#edit-description').setValue('a'.repeat(5000))
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()
  expect(updateSpy).toHaveBeenCalledTimes(1)
})

test('AC1 & AC3 — creates valid challenge and allows editing name/description while preserving start_date and target', async () => {
  const mockChallenge = {
    id: 'c1111111-2026-4444-9999-000000000001',
    name: 'Uống đủ 2L nước',
    description: 'Nước lọc mỗi ngày',
    start_date: '2026-09-19',
    target_days: 7,
    row_version: 1,
    created_at: '2026-09-19T10:00:00Z',
    updated_at: '2026-09-19T10:00:00Z',
  }

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [mockChallenge].map(listItem) })
  const updateSpy = vi.spyOn(challengesApi, 'updateChallengeMetadata').mockResolvedValue({
    challenge: {
      ...mockChallenge,
      name: 'Uống 2.5L nước',
      description: 'Nước lọc và nước ấm',
      row_version: 2,
    },
    account_revision: 2,
    data_epoch: 1,
  })

  const router = createTestRouter()
  await router.push('/challenges')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()

  // Select challenge
  await wrapper.get('li a').trigger('click')
  await flushPromises()

  // Detail view check
  expect(wrapper.get('#challenge-detail-name').text()).toBe('Uống đủ 2L nước')
  expect(wrapper.get('#challenge-detail-target').text()).toContain('7 ngày / tuần')
  expect(wrapper.get('#challenge-detail-start-date').text()).toBe('2026-09-19')

  // Click edit
  await wrapper.get('#edit-challenge-btn').trigger('click')

  // Edit form: start_date and target_days are NOT inputs
  expect(wrapper.find('input[name="start_date"]').exists()).toBe(false)
  expect(wrapper.find('input[name="target_days"]').exists()).toBe(false)
  expect(wrapper.text()).toContain('7 ngày/tuần')
  expect(wrapper.text()).toContain('2026-09-19')

  // Edit name and description
  await wrapper.get('#edit-name').setValue('Uống 2.5L nước')
  await wrapper.get('#edit-description').setValue('Nước lọc và nước ấm')

  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()

  // Verified update API call only sends name and description, not start_date or target_days
  expect(updateSpy).toHaveBeenCalledWith(
    mockChallenge.id,
    expect.objectContaining({
      name: 'Uống 2.5L nước',
      description: 'Nước lọc và nước ấm',
      base_version: 1,
    }),
  )
})

test('create command_id: retains command_id across unknown-outcome retries of an open form, also when its payload changes', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })
  const createSpy = vi.spyOn(challengesApi, 'createChallenge')

  const router = createTestRouter()
  await router.push('/challenges')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()
  await wrapper.get('#create-challenge-btn').trigger('click')

  await wrapper.get('#create-name').setValue('Chạy bộ sáng sớm')
  await wrapper.get('#create-description').setValue('5km mỗi ngày')
  await wrapper.get('#create-target').setValue(3)

  // First attempt fails with unknown outcome / network error
  createSpy.mockRejectedValueOnce(new Error('Network error'))
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()

  expect(createSpy).toHaveBeenCalledTimes(1)
  const firstCommandId = createSpy.mock.calls[0]![0].command_id
  expect(firstCommandId).toBeTruthy()

  // Retry with IDENTICAL payload -> must reuse firstCommandId
  createSpy.mockRejectedValueOnce(new Error('Network error 2'))
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()

  expect(createSpy).toHaveBeenCalledTimes(2)
  const secondCommandId = createSpy.mock.calls[1]![0].command_id
  expect(secondCommandId).toBe(firstCommandId)

  // Now user changes payload (e.g. name changed)
  await wrapper.get('#create-name').setValue('Chạy bộ chiều tối')
  createSpy.mockRejectedValueOnce(new Error('Network error 3'))
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()

  expect(createSpy).toHaveBeenCalledTimes(3)
  // Story 7.19: the form belongs to its lost create, which is repeated unchanged first.
  expect(createSpy.mock.calls[2]).toEqual(createSpy.mock.calls[0])
})

test('update command_id: a lost update is repeated unchanged until it is answered, then other content follows with a new ID', async () => {
  const mockChallenge = {
    id: 'c1111111-2026-4444-9999-000000000001',
    name: 'Đọc sách 30 phút',
    description: 'Mỗi ngày sau khi thức dậy',
    start_date: '2026-09-19',
    target_days: 5,
    row_version: 1,
    created_at: '2026-09-19T10:00:00Z',
    updated_at: '2026-09-19T10:00:00Z',
  }

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [mockChallenge].map(listItem) })
  const updateSpy = vi.spyOn(challengesApi, 'updateChallengeMetadata')

  const router = createTestRouter()
  await router.push('/challenges')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()
  await wrapper.get('li a').trigger('click')
  await flushPromises()
  await wrapper.get('#edit-challenge-btn').trigger('click')

  // 1. First update attempt with changes fails with network error
  await wrapper.get('#edit-name').setValue('Đọc sách 45 phút')
  await wrapper.get('#edit-description').setValue('Mỗi buổi sáng và tối')

  updateSpy.mockRejectedValueOnce(new Error('Network failure during update'))
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()

  expect(updateSpy).toHaveBeenCalledTimes(1)
  const firstCommandId = updateSpy.mock.calls[0]![1].command_id
  expect(firstCommandId).toBeTruthy()

  // 2. Retry with IDENTICAL payload after network failure -> must reuse the same command_id
  updateSpy.mockRejectedValueOnce(new Error('Second network failure'))
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()

  expect(updateSpy).toHaveBeenCalledTimes(2)
  const secondCommandId = updateSpy.mock.calls[1]![1].command_id
  expect(secondCommandId).toBe(firstCommandId)

  // 3. User changes description after unknown outcome -> the lost update is still repeated first
  await wrapper.get('#edit-description').setValue('Mỗi buổi tối trước khi ngủ')
  updateSpy.mockRejectedValueOnce(new Error('Third network failure'))
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()

  expect(updateSpy).toHaveBeenCalledTimes(3)
  expect(updateSpy.mock.calls[2]).toEqual(updateSpy.mock.calls[0])

  // 4. The repeat is answered -> the new content follows on the returned version with a new command_id
  await wrapper.get('#edit-name').setValue('Đọc sách 60 phút')
  updateSpy.mockResolvedValueOnce({
    challenge: { ...mockChallenge, name: 'Đọc sách 45 phút', description: 'Mỗi buổi sáng và tối', row_version: 2 },
    account_revision: 2,
    data_epoch: 1,
  }).mockResolvedValueOnce({
    challenge: {
      ...mockChallenge,
      name: 'Đọc sách 60 phút',
      description: 'Mỗi buổi tối trước khi ngủ',
      row_version: 3,
    },
    account_revision: 3,
    data_epoch: 1,
  })
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()

  expect(updateSpy).toHaveBeenCalledTimes(5)
  expect(updateSpy.mock.calls[3]).toEqual(updateSpy.mock.calls[0])
  expect(updateSpy.mock.calls[4]![1]).toMatchObject({ name: 'Đọc sách 60 phút', base_version: 2 })
  expect(updateSpy.mock.calls[4]![1].command_id).not.toBe(firstCommandId)
})

test('does not retarget an edit to a newly selected challenge while preflight is pending', async () => {
  const challengeA = {
    id: 'c1111111-2026-4444-9999-000000000001',
    name: 'Challenge A',
    description: 'Mô tả A',
    start_date: '2026-09-19',
    target_days: 3,
    row_version: 1,
    created_at: '2026-09-19T10:00:00Z',
    updated_at: '2026-09-19T10:00:00Z',
  }
  const challengeB = {
    ...challengeA,
    id: 'c2222222-2026-4444-9999-000000000002',
    name: 'Challenge B',
    description: 'Mô tả B',
  }

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [challengeA, challengeB].map(listItem) })
  const updateSpy = vi.spyOn(challengesApi, 'updateChallengeMetadata').mockResolvedValue({
    challenge: { ...challengeA, name: 'A đã sửa', row_version: 2 },
    account_revision: 2,
    data_epoch: 1,
  })

  let releasePreflight!: (result: { allowed: boolean; reason?: string }) => void
  const preflight = new Promise<{ allowed: boolean; reason?: string }>(resolve => { releasePreflight = resolve })
  const sync = useSyncStore()
  const reconcile = vi.spyOn(sync, 'reconcileBeforeWrite').mockReturnValue(preflight)

  const router = createTestRouter()
  await router.push('/challenges')
  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  const rows = wrapper.findAll('li a')
  await rows[0]!.trigger('click')
  await flushPromises()
  await wrapper.get('#edit-challenge-btn').trigger('click')
  await wrapper.get('#edit-name').setValue('A đã sửa')

  const submit = wrapper.get('form').trigger('submit.prevent')
  await vi.waitFor(() => expect(reconcile).toHaveBeenCalledOnce())

  await wrapper.findAll('li a')[1]!.trigger('click')
  releasePreflight({ allowed: true })
  await submit
  await flushPromises()

  expect(updateSpy).not.toHaveBeenCalled()
  wrapper.unmount()
})

test('sends only one edit command when submit is repeated during preflight', async () => {
  const challenge = {
    id: 'c1111111-2026-4444-9999-000000000001',
    name: 'Challenge A',
    description: 'Mô tả A',
    start_date: '2026-09-19',
    target_days: 3,
    row_version: 1,
    created_at: '2026-09-19T10:00:00Z',
    updated_at: '2026-09-19T10:00:00Z',
  }

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [challenge].map(listItem) })
  const updateSpy = vi.spyOn(challengesApi, 'updateChallengeMetadata').mockResolvedValue({
    challenge: { ...challenge, name: 'A đã sửa', row_version: 2 },
    account_revision: 2,
    data_epoch: 1,
  })

  let releasePreflight!: (result: { allowed: boolean; reason?: string }) => void
  const preflight = new Promise<{ allowed: boolean; reason?: string }>(resolve => { releasePreflight = resolve })
  const sync = useSyncStore()
  const reconcile = vi.spyOn(sync, 'reconcileBeforeWrite').mockReturnValue(preflight)
  vi.spyOn(sync, 'recordMutationAck').mockResolvedValue(true)

  const router = createTestRouter()
  await router.push('/challenges')
  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()
  await wrapper.get('li a').trigger('click')
  await flushPromises()
  await wrapper.get('#edit-challenge-btn').trigger('click')
  await wrapper.get('#edit-name').setValue('A đã sửa')

  const firstSubmit = wrapper.get('form').trigger('submit.prevent')
  await vi.waitFor(() => expect(reconcile).toHaveBeenCalledOnce())
  const secondSubmit = wrapper.get('form').trigger('submit.prevent')
  await Promise.resolve()
  expect(reconcile).toHaveBeenCalledOnce()

  releasePreflight({ allowed: true })
  await Promise.all([firstSubmit, secondSubmit])
  await flushPromises()

  expect(updateSpy).toHaveBeenCalledTimes(1)
  wrapper.unmount()
})

test('finding 4: on version conflict, preserves dirty inputs, does not advance editBaseVersion, and disables repeated save', async () => {
  const mockChallenge = {
    id: 'c1111111-2026-4444-9999-000000000001',
    name: 'Học tiếng Nhật ban đầu',
    description: 'Bài 1',
    start_date: '2026-09-19',
    target_days: 5,
    row_version: 1,
    created_at: '2026-09-19T10:00:00Z',
    updated_at: '2026-09-19T10:00:00Z',
  }

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [mockChallenge].map(listItem) })

  const conflictError = new challengesApi.ChallengeApiError(
    'Xung đột phiên bản.',
    409,
    {
      message: 'Xung đột phiên bản.',
      code: 'version_conflict',
      resource_id: mockChallenge.id,
      current_version: 2,
      current_snapshot: {
        id: mockChallenge.id,
        name: 'Học tiếng Nhật đã sửa trên Tab 2',
        description: 'Bài 2',
        start_date: '2026-09-19',
        target_days: 5,
        row_version: 2,
      },
    },
  )

  const updateSpy = vi.spyOn(challengesApi, 'updateChallengeMetadata').mockRejectedValue(conflictError)

  const router = createTestRouter()
  await router.push('/challenges')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()
  await wrapper.get('li a').trigger('click')
  await flushPromises()
  await wrapper.get('#edit-challenge-btn').trigger('click')

  // Edit on Tab 1
  await wrapper.get('#edit-name').setValue('Học tiếng Nhật trên Tab 1')
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()

  // 1. Conflict alert must be displayed
  expect(wrapper.find('#conflict-alert').exists()).toBe(true)
  expect(wrapper.get('#conflict-alert').text()).toContain('Học tiếng Nhật đã sửa trên Tab 2')

  // 2. Invariant: User's form input must be retained and NOT overwritten!
  expect((wrapper.get('#edit-name').element as HTMLInputElement).value).toBe('Học tiếng Nhật trên Tab 1')

  // 3. Submit button must be disabled to prevent blind resubmission
  const submitBtn = wrapper.get('#edit-submit-btn')
  expect(submitBtn.attributes('disabled')).toBeDefined()

  // 4. Repeated save via form submit is blocked and does not call API again
  updateSpy.mockClear()
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()
  expect(updateSpy).not.toHaveBeenCalled()
})

test('finding 5: fail-closed and disable mutation when account context is not ready or write_state is non-open', async () => {
  const account = useAccountStore()
  account.status = 'loading'
  account.context = null
  vi.spyOn(accountApi, 'getAccountContext').mockRejectedValue(new Error('Context not ready'))

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })
  const createSpy = vi.spyOn(challengesApi, 'createChallenge')

  const router = createTestRouter()
  await router.push('/challenges')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()

  // Account warning banner is displayed
  expect(wrapper.find('#account-status-alert').exists()).toBe(true)
  expect(wrapper.get('#account-status-alert').text()).toContain('Ngữ cảnh tài khoản chưa sẵn sàng')

  // Click create
  await wrapper.get('#create-challenge-btn').trigger('click')

  // Submit button is disabled
  const submitBtn = wrapper.get('#create-submit-btn')
  expect(submitBtn.attributes('disabled')).toBeDefined()

  // Trigger form submit programmatically -> fails closed
  await wrapper.get('#create-name').setValue('Thói quen mới')
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()

  expect(createSpy).not.toHaveBeenCalled()
  expect(wrapper.text()).toContain('Ngữ cảnh tài khoản chưa sẵn sàng')

  // Now test non-open write_state
  account.status = 'ready'
  account.context = {
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: '2026-09-19',
    week: { start_date: '2026-09-14', end_date: '2026-09-20' },
    account_revision: 1,
    data_epoch: 1,
    write_state: 'locked_for_import',
  }
  vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: '2026-09-19',
    week: { start_date: '2026-09-14', end_date: '2026-09-20' },
    account_revision: 1,
    data_epoch: 1,
    write_state: 'locked_for_import',
  })
  await flushPromises()

  expect(wrapper.get('#account-status-alert').text()).toContain('tạm khóa ghi')
  expect(submitBtn.attributes('disabled')).toBeDefined()

  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()
  expect(createSpy).not.toHaveBeenCalled()
  expect(wrapper.text()).toContain('tạm khóa ghi')
  // Story 7.16 AC-1: the state of the account is never printed as a code.
  expect(wrapper.text()).not.toContain('locked_for_import')
})

test.each([
  ['a lost answer', () => new TypeError('Failed to fetch'), '[role="alert"]','Chưa xác định được kết quả'],
  ['a 429', () => new challengesApi.ChallengeApiError('Too Many Attempts.', 429), '[role="alert"]','Quá nhiều yêu cầu'],
  ['an English field error', () => new challengesApi.ChallengeApiError('Validation failed', 422, undefined, {
    message: 'Validation failed', errors: { name: ['Challenge name must be non-empty and less than 255 characters.'] },
  }), '#create-name-error', 'Tên challenge'],
] as const)('Story 7.16 AC-1: a create that ends with %s is explained in Vietnamese', async (_label, error, target, reason) => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })
  vi.spyOn(challengesApi, 'createChallenge').mockRejectedValue(error())
  const router = createTestRouter()
  await router.push('/challenges')
  const wrapper = mount(ChallengesView, { global: { plugins: [[VueQueryPlugin, { queryClient }], router] } })
  await flushPromises()
  await wrapper.get('#create-challenge-btn').trigger('click')
  await wrapper.get('#create-name').setValue('Đọc sách')
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()

  expect(wrapper.get(target).text()).toContain(reason)
  expect(wrapper.text()).not.toMatch(/Failed to fetch|Too Many|must be non-empty|Validation failed/)
})

test('AC4 — failed background refetch does not destroy existing challenge list and shows actionable retry banner', async () => {
  const existingChallenge = {
    id: 'c1000000-0000-4000-8000-000000000001',
    name: 'Chạy bộ 5km',
    description: 'Chạy bộ buổi sáng',
    start_date: '2026-09-19',
    target_days: 3,
    row_version: 1,
    created_at: '2026-09-19T08:00:00Z',
    updated_at: '2026-09-19T08:00:00Z',
  }

  // Initial load succeeds
  const getSpy = vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({
    challenges: [existingChallenge].map(listItem),
  })

  const router = createTestRouter()
  await router.push('/challenges')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()

  // Challenge is visible
  expect(wrapper.text()).toContain('Chạy bộ 5km')

  // Background refetch fails
  getSpy.mockRejectedValue(new Error('Network sync failure'))
  await queryClient.refetchQueries({ queryKey: ['challenges'] })
  await flushPromises()

  // Existing challenge is STILL VISIBLE (not replaced with empty state or full error!)
  expect(wrapper.text()).toContain('Chạy bộ 5km')
  // Actionable error banner with retry is shown
  expect(wrapper.text()).toContain('Không thể đồng bộ danh sách mới nhất')
  expect(wrapper.text()).toContain('Thử lại')
})

test('preserves dirty edit draft during background query refetches and alerts on remote version change', async () => {
  const originalChallenge = {
    id: 'c1000000-0000-4000-8000-000000000001',
    name: 'Đọc sách 20 trang',
    description: 'Đọc sách trước khi ngủ',
    start_date: '2026-09-19',
    target_days: 5,
    row_version: 1,
    created_at: '2026-09-19T08:00:00Z',
    updated_at: '2026-09-19T08:00:00Z',
  }

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({
    challenges: [originalChallenge].map(listItem),
  })

  const router = createTestRouter()
  await router.push('/challenges/c1000000-0000-4000-8000-000000000001')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()

  // Enter edit mode
  await wrapper.get('#edit-challenge-btn').trigger('click')
  await flushPromises()

  // User types dirty edit draft
  await wrapper.get('#edit-name').setValue('Đọc sách 50 trang chuyên sâu')
  expect((wrapper.get('#edit-name').element as HTMLInputElement).value).toBe('Đọc sách 50 trang chuyên sâu')

  // Another device updates this challenge on the server (row_version 2)
  const updatedRemotely = {
    ...originalChallenge,
    name: 'Đọc sách 30 trang (cập nhật từ máy khác)',
    row_version: 2,
  }
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({
    challenges: [updatedRemotely].map(listItem),
  })

  // Vue Query refetches in background
  await queryClient.refetchQueries({ queryKey: ['challenges'] })
  await flushPromises()

  // The dirty draft in the form is PRESERVED
  expect((wrapper.get('#edit-name').element as HTMLInputElement).value).toBe('Đọc sách 50 trang chuyên sâu')

  // Remote version change notice is displayed
  expect(wrapper.text()).toContain('phiên bản 2')
  expect(wrapper.text()).toContain('Nội dung bạn đang soạn thảo vẫn được giữ nguyên')
})

test('S14-F03 — blocks dirty draft submission on epoch change until explicit rebase', async () => {
  const account = useAccountStore()
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })
  const createSpy = vi.spyOn(challengesApi, 'createChallenge')

  const router = createTestRouter()
  await router.push('/challenges')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()
  await wrapper.get('#create-challenge-btn').trigger('click')

  // Type a dirty draft
  await wrapper.get('#create-name').setValue('Thiền định 15 phút')
  expect((wrapper.get('#create-submit-btn').element as HTMLButtonElement).disabled).toBe(false)

  // Remote server bumps data_epoch (e.g. restore or epoch rotation)
  account.context = {
    ...account.context!,
    data_epoch: 2,
    account_revision: 0,
  }
  await flushPromises()

  // Epoch change alert must be visible and submit button must be disabled
  expect(wrapper.find('#create-epoch-alert').exists()).toBe(true)
  expect((wrapper.get('#create-submit-btn').element as HTMLButtonElement).disabled).toBe(true)

  // Attempt to submit form anyway: must be blocked
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()
  expect(createSpy).not.toHaveBeenCalled()
  expect(wrapper.text()).toContain('Dữ liệu máy chủ đã chuyển chu kỳ mới')

  // Draft input is PRESERVED
  expect((wrapper.get('#create-name').element as HTMLInputElement).value).toBe('Thiền định 15 phút')

  // User clicks "Tải lại dữ liệu mới nhất" (rebase)
  await wrapper.get('#create-epoch-rebase-btn').trigger('click')
  await flushPromises()

  // Alert disappears and submit button is enabled again
  expect(wrapper.find('#create-epoch-alert').exists()).toBe(false)
  expect((wrapper.get('#create-submit-btn').element as HTMLButtonElement).disabled).toBe(false)
})

test('S14-F02 — deferred Challenge mutation response crossing logout/re-login performs no new-session UI/cache/draft side effects', async () => {
  const auth = useAuthStore()
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })

  let resolveCreate!: (val: Awaited<ReturnType<typeof challengesApi.createChallenge>>) => void
  vi.spyOn(challengesApi, 'createChallenge').mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveCreate = resolve
      }),
  )

  const router = createTestRouter()
  await router.push('/challenges')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()

  // Start create in session 1 (auth generation 1)
  await wrapper.get('#create-challenge-btn').trigger('click')
  await wrapper.get('#create-name').setValue('Thói quen phiên cũ')
  await wrapper.get('form').trigger('submit.prevent')
  await flushPromises()

  // While mutation is pending on network, user logs out and logs in as new session (auth generation 2)
  auth.generation = 2
  auth.status = 'authenticated'

  // User starts typing a new draft in the new session
  await wrapper.get('#create-name').setValue('Thói quen phiên mới')

  // Now the deferred mutation response from session 1 arrives
  resolveCreate({
    challenge: {
      id: 'old-chal-id',
      name: 'Thói quen phiên cũ',
      description: null,
      start_date: '2026-09-19',
      target_days: 1,
      row_version: 1,
      created_at: '2026-09-19T00:00:00Z',
      updated_at: '2026-09-19T00:00:00Z',
    },
    account_revision: 2,
    data_epoch: 1,
  })

  await flushPromises()

  // The new session draft MUST NOT be wiped, mode MUST stay create (not changed to detail of old-chal-id), and router must not navigate
  expect((wrapper.get('#create-name').element as HTMLInputElement).value).toBe('Thói quen phiên mới')
  expect(wrapper.find('#challenge-detail-name').exists()).toBe(false)
  expect(router.currentRoute.value.path).toBe('/challenges')
})

test('S14-F04 & S14-F07 — renders actionable sync error text with retry when coordinator syncError occurs', async () => {
  const sync = useSyncStore()
  const existingChallenge: challengesApi.Challenge = {
    id: 'c1',
    name: 'Đang tập yoga',
    description: null,
    start_date: '2026-09-19',
    target_days: 3,
    row_version: 1,
    created_at: '2026-09-19T00:00:00Z',
    updated_at: '2026-09-19T00:00:00Z',
  }
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({
    challenges: [existingChallenge].map(listItem),
  })

  const router = createTestRouter()
  await router.push('/challenges')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()
  expect(wrapper.text()).toContain('Đang tập yoga')

  // Trigger sync error on coordinator
  sync.syncStatus = 'error'
  sync.syncError = 'Không thể đồng bộ danh sách challenge mới nhất. Đang thử lại...'
  await flushPromises()

  // Error alert must be visible with actionable message and retry button
  expect(wrapper.find('[role="alert"]').exists()).toBe(true)
  expect(wrapper.text()).toContain('Không thể đồng bộ danh sách mới nhất')
  expect(wrapper.text()).toContain('Không thể đồng bộ danh sách challenge mới nhất. Đang thử lại...')
  expect(wrapper.text()).toContain('Thử lại')
})

test('a confirmed archive removes the challenge from the active list at once and opens its archived detail', async () => {
  const challenge = {
    id: 'c2000000-0000-4000-8000-000000000001',
    name: 'Thói quen học từ vựng',
    description: '10 từ mỗi ngày',
    start_date: '2026-09-15',
    target_days: 4,
    row_version: 1,
    created_at: '2026-09-15T00:00:00Z',
    updated_at: '2026-09-15T00:00:00Z',
  }

  const sync = useSyncStore()
  vi.spyOn(sync, 'recordMutationAck').mockResolvedValue(true)
  vi.spyOn(challengesApi, 'getChallengeJournal').mockResolvedValue({
    journal: { challenge_id: challenge.id, local_date: '2026-09-19', journal: null, journal_version: 0 },
  })

  vi.spyOn(challengesApi, 'getChallenges')
    .mockResolvedValueOnce({ challenges: [listItem(challenge)] })
    .mockResolvedValue({ challenges: [] })
  vi.spyOn(challengesApi, 'getArchivedChallenges').mockResolvedValue({
    challenges: [],
  })

  const archiveResult: challengesApi.ChallengeMutationResult = {
    challenge: {
      ...challenge,
      archived_on: '2026-09-19',
      row_version: 2,
    },
    account_revision: 2,
    data_epoch: 1,
  }
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge').mockResolvedValue(archiveResult)

  const router = createTestRouter()
  await router.push(`/challenges/${challenge.id}`)

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
    attachTo: document.body,
  })

  await flushPromises()

  // Challenge detail is open and currently active
  expect(wrapper.get('#challenge-detail-name').text()).toBe(challenge.name)
  expect(wrapper.find('#edit-challenge-btn').exists()).toBe(true)
  const archiveBtn = wrapper.get('#archive-challenge-btn')
  expect(archiveBtn.text()).toContain('Lưu trữ')

  // Open archive confirmation dialog
  await archiveBtn.trigger('click')
  await flushPromises()

  const dialog = wrapper.get('#challenge-archive-dialog')
  expect(dialog.attributes('open')).toBeDefined()
  expect(wrapper.get('[data-testid="archive-dialog-challenge-name"]').text()).toBe(challenge.name)

  // Confirm archive
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  expect(archiveSpy).toHaveBeenCalledTimes(1)
  expect(archiveSpy).toHaveBeenCalledWith(challenge.id, expect.objectContaining({
    base_version: 1,
  }))

  // Challenge is removed from active list at once
  expect(wrapper.text()).toContain('0 challenge')
  expect(wrapper.text()).toContain('Chưa có challenge nào. Hãy tạo challenge đầu tiên!')

  // Opened its archived detail
  expect(wrapper.get('#challenge-detail-name').text()).toBe(challenge.name)
  const archivedLabel = wrapper.get('[data-testid="challenge-archived-label"]')
  expect(archivedLabel.text()).toContain('Đã lưu trữ ngày 2026-09-19')

  // No edit, archive or reopen actions exist
  expect(wrapper.find('#edit-challenge-btn').exists()).toBe(false)
  expect(wrapper.find('#archive-challenge-btn').exists()).toBe(false)
  expect(wrapper.find('button[id*="reopen"]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('Mở lại')
})

test('after a version_conflict during archive, the list is refetched, challenge remains active, and a dialog opened again sends the refreshed base_version', async () => {
  const challengeV1 = {
    id: 'c2000000-0000-4000-8000-000000000002',
    name: 'Uống đủ 2 lít nước',
    description: null,
    start_date: '2026-09-16',
    target_days: 7,
    row_version: 1,
    created_at: '2026-09-16T00:00:00Z',
    updated_at: '2026-09-16T00:00:00Z',
  }
  const challengeV2 = {
    ...challengeV1,
    row_version: 2,
    updated_at: '2026-09-19T00:00:00Z',
  }
  const challengeV3Archived = {
    ...challengeV2,
    row_version: 3,
    archived_on: '2026-09-19',
    updated_at: '2026-09-19T10:00:00Z',
  }

  const getChallengesSpy = vi.spyOn(challengesApi, 'getChallenges')
    .mockResolvedValueOnce({ challenges: [listItem(challengeV1)] })
    .mockResolvedValueOnce({ challenges: [listItem(challengeV2)] })
    .mockResolvedValue({ challenges: [] })

  vi.spyOn(challengesApi, 'getArchivedChallenges').mockResolvedValue({
    challenges: [listItem(challengeV3Archived)],
  })

  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge')
    .mockRejectedValueOnce(
      new challengesApi.ChallengeApiError('Xung đột phiên bản dữ liệu.', 409, {
        code: 'version_conflict',
        message: 'Xung đột phiên bản dữ liệu.',
        resource_id: challengeV1.id,
        current_version: 2,
        current_snapshot: { ...challengeV2, archived_on: null },
      }),
    )
    .mockResolvedValueOnce({
      challenge: challengeV3Archived,
      account_revision: 5,
      data_epoch: 1,
    })

  const router = createTestRouter()
  await router.push(`/challenges/${challengeV1.id}`)

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
    attachTo: document.body,
  })

  await flushPromises()

  // Click archive button
  await wrapper.get('#archive-challenge-btn').trigger('click')
  await flushPromises()

  // First confirm sends base_version 1 -> fails with 409
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  expect(archiveSpy).toHaveBeenCalledTimes(1)
  expect(archiveSpy).toHaveBeenNthCalledWith(1, challengeV1.id, expect.objectContaining({
    base_version: 1,
  }))

  // Message displayed
  expect(wrapper.text()).toContain('Challenge đã thay đổi ở nơi khác nên chưa được lưu trữ.')

  // Challenge remains active in the list
  expect(wrapper.text()).toContain('1 challenge')
  expect(wrapper.text()).toContain(challengeV1.name)

  // getChallenges was refetched
  expect(getChallengesSpy).toHaveBeenCalledTimes(2)

  // Story 7.9: the dialog keeps the version it was opened with, so it never archives the newer one
  expect(wrapper.get('#archive-dialog-confirm').attributes('disabled')).toBeDefined()
  await wrapper.get('#archive-dialog-cancel').trigger('click')
  await flushPromises()

  // Opened again, it shows the refreshed challenge and sends base_version 2 -> succeeds
  await wrapper.get('#archive-challenge-btn').trigger('click')
  await flushPromises()
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  expect(archiveSpy).toHaveBeenCalledTimes(2)
  expect(archiveSpy).toHaveBeenNthCalledWith(2, challengeV1.id, expect.objectContaining({
    base_version: 2,
  }))

  // Success state: removed from active list, opened archived detail
  expect(wrapper.find('[data-testid="challenge-archived-label"]').exists()).toBe(true)
  expect(wrapper.get('[data-testid="challenge-archived-label"]').text()).toContain('Đã lưu trữ ngày 2026-09-19')
  expect(wrapper.find('#edit-challenge-btn').exists()).toBe(false)
  expect(wrapper.find('#archive-challenge-btn').exists()).toBe(false)
})

// Story 7.9: a cancel, a Back or another route never changes what is written, or where.
const storyA: challengesApi.Challenge = {
  id: 'c7900000-0000-4000-8000-000000000001',
  name: 'Challenge A',
  description: 'Mô tả A',
  start_date: '2026-09-15',
  target_days: 4,
  row_version: 1,
  created_at: '2026-09-15T00:00:00Z',
  updated_at: '2026-09-15T00:00:00Z',
}
const storyB: challengesApi.Challenge = {
  ...storyA,
  id: 'c7900000-0000-4000-8000-000000000002',
  name: 'Challenge B',
  description: 'Mô tả B',
  row_version: 5,
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

async function mountStory(path: string) {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [storyA, storyB].map(listItem) })
  vi.spyOn(challengesApi, 'getArchivedChallenges').mockResolvedValue({ challenges: [] })
  vi.spyOn(challengesApi, 'getChallengeJournal').mockImplementation(async (challengeId, localDate) => ({
    journal: { challenge_id: challengeId, local_date: localDate, journal: null, journal_version: 0 },
  }))
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const router = createTestRouter()
  await router.push(path)
  const wrapper = mount(ChallengesView, {
    attachTo: document.body,
    global: { plugins: [[VueQueryPlugin, { queryClient }], router] },
  })
  await flushPromises()
  return { router, wrapper }
}

/** A restore on another device: the account moves to a new data epoch that holds only these challenges. */
async function restoreChallenges(list: challengesApi.Challenge[]): Promise<boolean> {
  vi.mocked(challengesApi.getChallenges).mockResolvedValue({ challenges: list.map(listItem) })
  vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...useAccountStore().context!, account_revision: 1, data_epoch: 2 })
  const completed = await useSyncStore().reconcile(true)
  await flushPromises()
  return completed
}

test.each(['create', 'edit'] as const)('Story 7.17 AC-5: an empty name in the %s form focuses the field, marked invalid and described by its error', async (form) => {
  const { wrapper } = await mountStory(form === 'edit' ? `/challenges/${storyA.id}` : '/challenges')
  await wrapper.get(form === 'edit' ? '#edit-challenge-btn' : '#create-challenge-btn').trigger('click')
  const name = wrapper.get(`#${form}-name`)
  const description = wrapper.get(`#${form}-description`)
  expect(name.attributes('aria-invalid')).toBe('false')
  expect(name.attributes('aria-describedby')).toBeUndefined()

  // Two fields are wrong: the first one takes the focus.
  await name.setValue('  ')
  await description.setValue('a'.repeat(5001))
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(document.activeElement).toBe(name.element)
  expect(name.attributes('aria-invalid')).toBe('true')
  expect(name.attributes('aria-describedby')).toBe(`${form}-name-error`)
  expect(wrapper.get(`#${form}-name-error`).text()).toBe('Tên challenge không được để trống.')

  await name.setValue('Có tên')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(document.activeElement).toBe(description.element)
  expect(name.attributes('aria-invalid')).toBe('false')
  wrapper.unmount()
})

test('Story 7.17 AC-5: a target the server refuses focuses its field, marked invalid and described by its error', async () => {
  vi.spyOn(challengesApi, 'createChallenge').mockRejectedValue(
    new challengesApi.ChallengeApiError('Validation failed', 422, undefined, { message: 'Validation failed', errors: { target_days: ['Sai mục tiêu.'] } }),
  )
  const { wrapper } = await mountStory('/challenges')
  await wrapper.get('#create-challenge-btn').trigger('click')
  await wrapper.get('#create-name').setValue('Có tên')
  await wrapper.get('form').trigger('submit')
  await flushPromises()

  const target = wrapper.get('#create-target')
  expect(document.activeElement).toBe(target.element)
  expect(target.attributes('aria-invalid')).toBe('true')
  expect(target.attributes('aria-describedby')).toBe('create-target-error')
  wrapper.unmount()
})

test('Story 7.17 AC-5: the two challenge lists are chosen with pressed buttons', async () => {
  const { wrapper } = await mountStory('/challenges')
  const pressed = () => ['active', 'archived'].map((list) => wrapper.get(`#${list}-challenges-tab`).attributes('aria-pressed'))
  expect(wrapper.find('[role="tab"]').exists()).toBe(false)
  expect(pressed()).toEqual(['true', 'false'])
  await wrapper.get('#archived-challenges-tab').trigger('click')
  expect(pressed()).toEqual(['false', 'true'])
  wrapper.unmount()
})

test('Story 7.11: an unsaved journal of a challenge the restored data does not have is listed, copied and discarded', async () => {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
  const { wrapper } = await mountStory(`/challenges/${storyA.id}`)
  const drafts = useJournalDraftsStore()
  await wrapper.get('#journal-editor').setValue('Nhật ký của challenge đã mất')

  expect(await restoreChallenges([storyB])).toBe(true)

  expect(wrapper.find('#challenge-detail-name').exists()).toBe(false)
  const notice = wrapper.get('[data-testid="quarantined-draft"]')
  expect(notice.text()).toContain('2026-09-19')
  expect(notice.get('[data-testid="quarantined-draft-text"]').text()).toBe('Nhật ký của challenge đã mất')
  expect(notice.find('textarea, input').exists()).toBe(false)
  await notice.get('[data-testid="quarantined-draft-copy"]').trigger('click')
  await flushPromises()
  expect(writeText).toHaveBeenCalledWith('Nhật ký của challenge đã mất')

  expect(drafts.hasUnsavedDrafts()).toBe(true)
  await notice.get('[data-testid="quarantined-draft-discard"]').trigger('click')
  expect(wrapper.find('[data-testid="quarantined-draft"]').exists()).toBe(false)
  expect(drafts.hasUnsavedDrafts()).toBe(false)
  expect(save).not.toHaveBeenCalled()
  wrapper.unmount()
  Reflect.deleteProperty(navigator, 'clipboard')
})

test('Story 7.11: the old journal of the open day is shown once in its editor, and in the list from another challenge', async () => {
  const { wrapper } = await mountStory(`/challenges/${storyA.id}`)
  await wrapper.get('#journal-editor').setValue('Nháp cũ của A')

  await restoreChallenges([storyA, storyB])
  expect(wrapper.findAll('[data-testid="quarantined-draft"]')).toHaveLength(1)
  expect(wrapper.find('#challenge-journal [data-testid="quarantined-draft"]').exists()).toBe(true)

  await wrapper.get(`a[href="/challenges/${storyB.id}"]`).trigger('click')
  await flushPromises()
  expect(wrapper.findAll('[data-testid="quarantined-draft"]')).toHaveLength(1)
  expect(wrapper.find('#challenge-journal [data-testid="quarantined-draft"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="quarantined-draft"]').text()).toContain('Challenge A')
  wrapper.unmount()
})

test('Story 7.11: a challenge archived just before a restore that does not have it is left, and writes are open again', async () => {
  const sync = useSyncStore()
  const { wrapper } = await mountStory(`/challenges/${storyA.id}`)
  vi.spyOn(challengesApi, 'archiveChallenge').mockResolvedValue({
    challenge: { ...storyA, archived_on: '2026-09-19', row_version: 2 }, account_revision: 1, data_epoch: 1,
  })
  await wrapper.get('#archive-challenge-btn').trigger('click')
  vi.mocked(challengesApi.getChallenges).mockResolvedValue({ challenges: [listItem(storyB)] })
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()
  expect(wrapper.find('[data-testid="challenge-archived-label"]').exists()).toBe(true)

  const missing = () => Promise.reject(new challengesApi.ChallengeApiError('Không tìm thấy challenge.', 404))
  vi.mocked(challengesApi.getChallengeWeekDays).mockImplementation(missing)
  vi.mocked(challengesApi.getChallengeProgressSummary).mockImplementation(missing)
  vi.mocked(challengesApi.getChallengeJournal).mockImplementation(missing)

  expect(await restoreChallenges([storyB])).toBe(true)

  expect(wrapper.find('#challenge-detail-name').exists()).toBe(false)
  expect(wrapper.text()).toContain('Không tìm thấy challenge này.')
  expect(sync.writeFenceHeld).toBe(false)
  wrapper.unmount()
})

test('Story 7.11: an archive answered after a restore does not bring the old challenge back', async () => {
  const { wrapper } = await mountStory(`/challenges/${storyA.id}`)
  const request = deferred<challengesApi.ChallengeMutationResult>()
  const archive = vi.spyOn(challengesApi, 'archiveChallenge').mockReturnValue(request.promise)
  await wrapper.get('#archive-challenge-btn').trigger('click')
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()
  expect(archive).toHaveBeenCalledOnce()

  await restoreChallenges([storyB])
  request.resolve({ challenge: { ...storyA, archived_on: '2026-09-19', row_version: 2 }, account_revision: 2, data_epoch: 1 })
  await flushPromises()

  expect(wrapper.find('#challenge-detail-name').exists()).toBe(false)
  expect(wrapper.text()).toContain('Không tìm thấy challenge này.')
  wrapper.unmount()
})

const DETAIL = '[aria-label="Chi tiết hoặc chỉnh sửa Challenge"]'

async function mountChallenges(path: string) {
  const router = createTestRouter()
  await router.push(path)
  const wrapper = mount(ChallengesView, {
    attachTo: document.body,
    global: { plugins: [[VueQueryPlugin, { queryClient }], router] },
  })
  await flushPromises()
  return { wrapper, router, detail: () => wrapper.get(DETAIL).text() }
}

test.each(['pending', 'failed', 'offline'] as const)('Story 7.12 AC-1: a selected challenge with a %s first load says so', async (state) => {
  onlineManager.setOnline(state !== 'offline')
  const load = state === 'failed' ? () => Promise.reject(new Error('Network failure')) : () => new Promise<never>(() => {})
  vi.spyOn(challengesApi, 'getChallenges').mockImplementation(load)
  vi.spyOn(challengesApi, 'getArchivedChallenges').mockImplementation(load)
  const { wrapper, detail } = await mountChallenges(`/challenges/${storyA.id}`)

  const shown = { pending: 'Đang tải challenge…', failed: 'Không thể tải challenge này.', offline: 'Đang mất mạng' }
  expect(detail()).toContain(shown[state])
  expect(detail()).not.toContain('Không tìm thấy')
  expect(wrapper.text()).not.toContain('Chưa chọn challenge')
  expect(wrapper.text()).not.toContain('Chưa có challenge')
  expect(wrapper.text()).not.toContain('0 challenge')
  expect(wrapper.find('[data-testid="challenge-detail-retry"]').exists()).toBe(state === 'failed')
  wrapper.unmount()
})

test('Story 7.12 AC-1: the retry of a selected challenge that failed to load opens it', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockRejectedValue(new Error('Network failure'))
  vi.spyOn(challengesApi, 'getArchivedChallenges').mockRejectedValue(new Error('Network failure'))
  const { wrapper } = await mountChallenges(`/challenges/${storyA.id}`)

  vi.mocked(challengesApi.getChallenges).mockResolvedValue({ challenges: [listItem(storyA)] })
  await wrapper.get('[data-testid="challenge-detail-retry"]').trigger('click')
  await flushPromises()
  expect(wrapper.get('#challenge-detail-name').text()).toBe(storyA.name)
  wrapper.unmount()
})

test('Story 7.12 AC-1: a selected ID in neither list is reported as not found only when both lists are loaded', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(storyB)] })
  const archived = deferred<challengesApi.ChallengeListResult>()
  vi.spyOn(challengesApi, 'getArchivedChallenges').mockReturnValue(archived.promise)
  const { wrapper, detail } = await mountChallenges(`/challenges/${storyA.id}`)
  expect(detail()).toContain('Đang tải challenge…')

  archived.resolve({ challenges: [] })
  await flushPromises()
  expect(detail()).toBe('Không tìm thấy challenge này.')
  wrapper.unmount()
})

test('Story 7.12 AC-2: archived rows stay after a failed refetch, together with a message and a retry', async () => {
  const archivedA = listItem({ ...storyA, archived_on: '2026-09-19' })
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(storyB)] })
  const load = vi.spyOn(challengesApi, 'getArchivedChallenges').mockResolvedValue({ challenges: [archivedA] })
  const { wrapper } = await mountChallenges('/challenges')
  await wrapper.get('#archived-challenges-tab').trigger('click')
  await flushPromises()
  const rows = () => wrapper.get('[data-testid="archived-challenge-list"]').text()
  expect(rows()).toContain(storyA.name)
  expect(wrapper.find('[data-testid="archived-stale-alert"]').exists()).toBe(false)

  load.mockRejectedValue(new Error('Network failure'))
  await queryClient.refetchQueries({ queryKey: ['archived-challenges'] })
  await flushPromises()
  expect(rows()).toContain(storyA.name)
  const alert = wrapper.get('[data-testid="archived-stale-alert"]')
  expect(alert.attributes('role')).toBe('alert')
  expect(alert.text()).toContain('Dữ liệu hiển thị có thể chưa cập nhật.')

  load.mockResolvedValue({ challenges: [{ ...archivedA, name: 'Challenge A mới' }] })
  await alert.get('button').trigger('click')
  await flushPromises()
  expect(rows()).toContain('Challenge A mới')
  expect(wrapper.find('[data-testid="archived-stale-alert"]').exists()).toBe(false)
  wrapper.unmount()
})

test.each([['narrow', true], ['wide', false]] as const)('Story 7.12 AC-5: on a %s screen only an action of the owner may move to the detail heading', async (_label, narrow) => {
  window.matchMedia = () => ({ matches: narrow }) as unknown as MediaQueryList
  const scroll = vi.fn<() => void>()
  Element.prototype.scrollIntoView = scroll
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(storyA), listItem(storyB)] })
  try {
    const { wrapper } = await mountChallenges(`/challenges/${storyA.id}`)
    expect(wrapper.get('#challenge-detail-name').text()).toBe(storyA.name)
    expect(scroll).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.body)

    await wrapper.get(`a[href="/challenges/${storyB.id}"]`).trigger('click')
    await flushPromises()
    expect(wrapper.get('#challenge-detail-name').text()).toBe(storyB.name)
    expect(scroll).toHaveBeenCalledTimes(narrow ? 1 : 0)
    expect(document.activeElement).toBe(narrow ? wrapper.get('#challenge-detail-name').element : document.body)

    await wrapper.get('#create-challenge-btn').trigger('click')
    await flushPromises()
    expect(scroll).toHaveBeenCalledTimes(narrow ? 2 : 0)
    expect(document.activeElement).toBe(narrow ? wrapper.get(`${DETAIL} h3`).element : document.body)
    wrapper.unmount()
  } finally {
    Reflect.deleteProperty(window, 'matchMedia')
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  }
})

test('Story 7.12 AC-6: ?new=1 opens the create form once and leaves the location', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })
  const { wrapper, router } = await mountChallenges('/challenges?new=1')
  expect(wrapper.find('#create-name').exists()).toBe(true)
  expect(router.currentRoute.value.fullPath).toBe('/challenges')

  await wrapper.get('#create-cancel-btn').trigger('click')
  await flushPromises()
  expect(wrapper.find('#create-name').exists()).toBe(false)
  wrapper.unmount()
})

test.each(['cancel', 'other challenge', 'unmount'])('Story 7.9: a create left by %s during the preflight sends nothing',async (how) => {
  const preflight = deferred<{ allowed: boolean }>()
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockReturnValue(preflight.promise)
  const create = vi.spyOn(challengesApi, 'createChallenge').mockReturnValue(new Promise(() => {}))
  const { wrapper } = await mountStory('/challenges')
  await wrapper.get('#create-challenge-btn').trigger('click')
  await wrapper.get('#create-name').setValue('Không được tạo')
  await wrapper.get('form').trigger('submit')

  if (how === 'cancel') await wrapper.get('#create-cancel-btn').trigger('click')
  else if (how === 'other challenge') await wrapper.findAll('li a')[1]!.trigger('click')
  else wrapper.unmount()
  preflight.resolve({ allowed: true })
  await flushPromises()

  expect(create).not.toHaveBeenCalled()
  if (how !== 'unmount') wrapper.unmount()
})

test.each(['a challenge', 'the list'])('Story 7.9: Back to %s during the create preflight leaves the form and sends nothing', async (backTo) => {
  const preflight = deferred<{ allowed: boolean }>()
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockReturnValue(preflight.promise)
  const create = vi.spyOn(challengesApi, 'createChallenge').mockReturnValue(new Promise(() => {}))
  const pathA = `/challenges/${storyA.id}`
  const [first, second] = backTo === 'a challenge' ? [pathA, '/challenges'] : ['/challenges', pathA]
  const { router, wrapper } = await mountStory(first)
  await router.push(second)
  await flushPromises()
  await wrapper.get('#create-challenge-btn').trigger('click')
  await wrapper.get('#create-name').setValue('Không được tạo')
  await wrapper.get('form').trigger('submit')

  router.back()
  await flushPromises()
  expect(router.currentRoute.value.path).toBe(first)
  expect(wrapper.find('#create-name').exists()).toBe(false)
  expect(wrapper.get('#challenge-detail-name').text()).toBe('Challenge A')

  preflight.resolve({ allowed: true })
  await flushPromises()
  expect(create).not.toHaveBeenCalled()

  // A form opened again starts empty.
  await wrapper.get('#create-challenge-btn').trigger('click')
  expect((wrapper.get('#create-name').element as HTMLInputElement).value).toBe('')
  wrapper.unmount()
})

test('Story 7.9: a create form opened again after a cancel is not submitted by the old preflight', async () => {
  const preflight = deferred<{ allowed: boolean }>()
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockReturnValue(preflight.promise)
  const create = vi.spyOn(challengesApi, 'createChallenge').mockReturnValue(new Promise(() => {}))
  const { wrapper } = await mountStory('/challenges')
  await wrapper.get('#create-challenge-btn').trigger('click')
  await wrapper.get('#create-name').setValue('Đã hủy')
  await wrapper.get('form').trigger('submit')
  await wrapper.get('#create-cancel-btn').trigger('click')
  await wrapper.get('#create-challenge-btn').trigger('click')
  await wrapper.get('#create-name').setValue('Đang nhập')

  preflight.resolve({ allowed: true })
  await flushPromises()

  expect(create).not.toHaveBeenCalled()
  expect((wrapper.get('#create-name').element as HTMLInputElement).value).toBe('Đang nhập')
  wrapper.unmount()
})

test('Story 7.9: a create sends the fields as they were at the submit', async () => {
  const preflight = deferred<{ allowed: boolean }>()
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockReturnValue(preflight.promise)
  const create = vi.spyOn(challengesApi, 'createChallenge').mockReturnValue(new Promise(() => {}))
  const { wrapper } = await mountStory('/challenges')
  await wrapper.get('#create-challenge-btn').trigger('click')
  await wrapper.get('#create-name').setValue('Chạy bộ')
  await wrapper.get('#create-description').setValue('Trước khi gửi')
  await wrapper.get('form').trigger('submit')
  await wrapper.get('#create-description').setValue('Gõ thêm sau khi gửi')

  preflight.resolve({ allowed: true })
  await flushPromises()

  expect(create).toHaveBeenCalledTimes(1)
  expect(create.mock.calls[0]![0]).toMatchObject({ name: 'Chạy bộ', description: 'Trước khi gửi', target_days: 1 })
  wrapper.unmount()
})

test('Story 7.9: a sent create cannot be cancelled, and its late result does not take over another challenge', async () => {
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  const request = deferred<challengesApi.ChallengeMutationResult>()
  vi.spyOn(challengesApi, 'createChallenge').mockReturnValue(request.promise)
  const { router, wrapper } = await mountStory('/challenges')
  await wrapper.get('#create-challenge-btn').trigger('click')
  await wrapper.get('#create-name').setValue('Mới')
  await wrapper.get('form').trigger('submit')
  await flushPromises()

  await wrapper.get('#create-cancel-btn').trigger('click')
  expect(wrapper.find('#create-name').exists()).toBe(true)

  await wrapper.findAll('li a')[1]!.trigger('click')
  await flushPromises()
  request.resolve({ challenge: { ...storyA, id: 'c7900000-0000-4000-8000-000000000003' }, account_revision: 2, data_epoch: 1 })
  await flushPromises()

  expect(router.currentRoute.value.path).toBe(`/challenges/${storyB.id}`)
  expect(wrapper.get('#challenge-detail-name').text()).toBe('Challenge B')
  wrapper.unmount()
})

test.each(['before the submit', 'during the preflight'])('Story 7.9: a route change %s never sends the edit to the other challenge', async (when) => {
  const preflight = deferred<{ allowed: boolean }>()
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockReturnValue(preflight.promise)
  const update = vi.spyOn(challengesApi, 'updateChallengeMetadata').mockReturnValue(new Promise(() => {}))
  const { router, wrapper } = await mountStory(`/challenges/${storyB.id}`)
  await router.push(`/challenges/${storyA.id}`)
  await flushPromises()
  await wrapper.get('#edit-challenge-btn').trigger('click')
  await wrapper.get('#edit-name').setValue('Chỉ dành cho A')
  if (when === 'during the preflight') await wrapper.get('form').trigger('submit')

  router.back()
  await flushPromises()

  // The edit form is left: it never stays open over the other challenge.
  expect(router.currentRoute.value.path).toBe(`/challenges/${storyB.id}`)
  expect(wrapper.find('#edit-name').exists()).toBe(false)
  expect(wrapper.get('#challenge-detail-name').text()).toBe('Challenge B')
  preflight.resolve({ allowed: true })
  await flushPromises()
  expect(update).not.toHaveBeenCalled()

  // An edit started for B is sent to B with its own version.
  await wrapper.get('#edit-challenge-btn').trigger('click')
  expect((wrapper.get('#edit-name').element as HTMLInputElement).value).toBe('Challenge B')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(update).toHaveBeenCalledTimes(1)
  expect(update).toHaveBeenCalledWith(storyB.id, expect.objectContaining({ name: 'Challenge B', base_version: 5 }))
  wrapper.unmount()
})

test('Story 7.9: an edit cancelled during the preflight closes the form and sends nothing', async () => {
  const preflight = deferred<{ allowed: boolean }>()
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockReturnValue(preflight.promise)
  const update = vi.spyOn(challengesApi, 'updateChallengeMetadata').mockReturnValue(new Promise(() => {}))
  const { wrapper } = await mountStory(`/challenges/${storyA.id}`)
  await wrapper.get('#edit-challenge-btn').trigger('click')
  await wrapper.get('#edit-name').setValue('Không được lưu')
  await wrapper.get('form').trigger('submit')

  await wrapper.get('#edit-cancel-btn').trigger('click')
  expect(wrapper.find('#edit-name').exists()).toBe(false)
  preflight.resolve({ allowed: true })
  await flushPromises()

  expect(update).not.toHaveBeenCalled()
  expect(wrapper.find('#edit-name').exists()).toBe(false)
  expect(wrapper.get('#challenge-detail-name').text()).toBe('Challenge A')
  wrapper.unmount()
})

test('Story 7.9: a sent edit cannot be cancelled and stays open until its result', async () => {
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  const request = deferred<challengesApi.ChallengeMutationResult>()
  const update = vi.spyOn(challengesApi, 'updateChallengeMetadata').mockReturnValue(request.promise)
  const { wrapper } = await mountStory(`/challenges/${storyA.id}`)
  await wrapper.get('#edit-challenge-btn').trigger('click')
  await wrapper.get('#edit-name').setValue('A đổi tên')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(update).toHaveBeenCalledTimes(1)

  const cancel = wrapper.get('#edit-cancel-btn')
  expect(cancel.attributes('disabled')).toBeDefined()
  // A native event also reaches the handler's own guard, which trigger() skips on a disabled button.
  ;(cancel.element as HTMLButtonElement).disabled = false
  cancel.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await flushPromises()
  expect((wrapper.get('#edit-name').element as HTMLInputElement).value).toBe('A đổi tên')

  request.resolve({ challenge: { ...storyA, name: 'A đổi tên', row_version: 2 }, account_revision: 2, data_epoch: 1 })
  await flushPromises()
  expect(wrapper.find('#edit-name').exists()).toBe(false)
  wrapper.unmount()
})

test('Story 7.9: a route change closes the archive dialog during the preflight and nothing is archived', async () => {
  const preflight = deferred<{ allowed: boolean }>()
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockReturnValue(preflight.promise)
  const archive = vi.spyOn(challengesApi, 'archiveChallenge').mockReturnValue(new Promise(() => {}))
  const { router, wrapper } = await mountStory(`/challenges/${storyA.id}`)
  await wrapper.get('#archive-challenge-btn').trigger('click')
  await wrapper.get('#archive-dialog-confirm').trigger('click')

  await router.push(`/challenges/${storyB.id}`)
  await flushPromises()
  expect(wrapper.find('#challenge-archive-dialog').exists()).toBe(false)
  preflight.resolve({ allowed: true })
  await flushPromises()

  expect(archive).not.toHaveBeenCalled()
  wrapper.unmount()
})

test('Story 7.9: a sent archive keeps its dialog and its challenge over a route change', async () => {
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  const request = deferred<challengesApi.ChallengeMutationResult>()
  const archive = vi.spyOn(challengesApi, 'archiveChallenge').mockReturnValue(request.promise)
  const { router, wrapper } = await mountStory(`/challenges/${storyA.id}`)
  await wrapper.get('#archive-challenge-btn').trigger('click')
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  await router.push(`/challenges/${storyB.id}`)
  await flushPromises()
  expect(wrapper.get('#challenge-archive-dialog').attributes('open')).toBeDefined()
  expect(wrapper.get('[data-testid="archive-dialog-challenge-name"]').text()).toBe('Challenge A')

  request.resolve({ challenge: { ...storyA, archived_on: '2026-09-19', row_version: 2 }, account_revision: 2, data_epoch: 1 })
  await flushPromises()

  expect(archive).toHaveBeenCalledTimes(1)
  expect(archive).toHaveBeenCalledWith(storyA.id, expect.objectContaining({ base_version: 1 }))
  expect(wrapper.find('#challenge-archive-dialog').exists()).toBe(false)
  expect(wrapper.get('#challenge-detail-name').text()).toBe('Challenge B')
  expect(wrapper.find('[data-testid="challenge-archived-label"]').exists()).toBe(false)
  wrapper.unmount()
})

test('Story 7.9: Back to another challenge does not show the archive failure of the one left', async () => {
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  vi.spyOn(challengesApi, 'archiveChallenge').mockRejectedValue(new Error('Không lưu trữ được B'))
  const { router, wrapper } = await mountStory(`/challenges/${storyA.id}`)
  await router.push('/challenges')
  await flushPromises()
  await wrapper.findAll('li a')[1]!.trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.path).toBe(`/challenges/${storyB.id}`)
  await wrapper.get('#archive-challenge-btn').trigger('click')
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()
  await wrapper.get('#archive-dialog-cancel').trigger('click')
  expect(wrapper.get('#archive-general-error').text()).toContain('Chưa xác định được kết quả')

  router.back()
  await flushPromises()

  expect(router.currentRoute.value.path).toBe(`/challenges/${storyA.id}`)
  expect(wrapper.get('#challenge-detail-name').text()).toBe('Challenge A')
  expect(wrapper.find('#archive-general-error').exists()).toBe(false)
  wrapper.unmount()
})

test('Story 7.9: a challenge created after a failed archive does not show the archive failure of the other one', async () => {
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  vi.spyOn(challengesApi, 'archiveChallenge').mockRejectedValue(new Error('Không lưu trữ được A'))
  const storyC = { ...storyA, id: 'c7900000-0000-4000-8000-000000000003', name: 'Challenge C' }
  vi.spyOn(challengesApi, 'createChallenge').mockResolvedValue({ challenge: storyC, account_revision: 2, data_epoch: 1 })
  const { router, wrapper } = await mountStory(`/challenges/${storyA.id}`)
  await wrapper.get('#archive-challenge-btn').trigger('click')
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()
  await wrapper.get('#archive-dialog-cancel').trigger('click')
  expect(wrapper.get('#archive-general-error').text()).toContain('Chưa xác định được kết quả')

  await wrapper.get('#create-challenge-btn').trigger('click')
  await wrapper.get('#create-name').setValue('Challenge C')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  queryClient.setQueryData(['challenges'], { challenges: [storyA, storyB, storyC].map(listItem) })
  await flushPromises()

  expect(router.currentRoute.value.path).toBe(`/challenges/${storyC.id}`)
  expect(wrapper.get('#challenge-detail-name').text()).toBe('Challenge C')
  expect(wrapper.find('#archive-general-error').exists()).toBe(false)
  wrapper.unmount()
})

test('Story 7.9: a list refresh while the archive dialog is open does not raise the version it sends', async () => {
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  const archive = vi.spyOn(challengesApi, 'archiveChallenge').mockReturnValue(new Promise(() => {}))
  const { wrapper } = await mountStory(`/challenges/${storyA.id}`)
  await wrapper.get('#archive-challenge-btn').trigger('click')

  queryClient.setQueryData(['challenges'], { challenges: [listItem({ ...storyA, name: 'A đổi tên', row_version: 2 })] })
  await flushPromises()
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  expect(archive).toHaveBeenCalledWith(storyA.id, expect.objectContaining({ base_version: 1 }))
  wrapper.unmount()
})

/** The server archived A: every later list read shows it, as the next poll does. */
async function refreshWithArchivedA() {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(storyB)] })
  vi.spyOn(challengesApi, 'getArchivedChallenges').mockResolvedValue({
    challenges: [listItem({ ...storyA, archived_on: '2026-09-19', row_version: 2 })],
  })
  await queryClient.invalidateQueries({ queryKey: ['challenges'] })
  await queryClient.invalidateQueries({ queryKey: ['archived-challenges'] })
  await flushPromises()
}

test.each(['after', 'before'])('Story 7.9: a list refresh %s a lost archive answer keeps the retry, which sends the same command and succeeds', async (when) => {
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  const request = deferred<challengesApi.ChallengeMutationResult>()
  const archive = vi.spyOn(challengesApi, 'archiveChallenge')
    .mockReturnValueOnce(request.promise)
    .mockResolvedValueOnce({ challenge: { ...storyA, archived_on: '2026-09-19', row_version: 2 }, account_revision: 2, data_epoch: 1 })
  const { wrapper } = await mountStory(`/challenges/${storyA.id}`)
  await wrapper.get('#archive-challenge-btn').trigger('click')
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  if (when === 'before') await refreshWithArchivedA()
  request.reject(new TypeError('Failed to fetch'))
  await flushPromises()
  if (when === 'after') await refreshWithArchivedA()

  expect(wrapper.find('[data-testid="challenge-archived-label"]').exists()).toBe(true)
  expect(wrapper.find('#archive-general-error').exists()).toBe(false)
  expect(wrapper.get('#challenge-archive-dialog').attributes('open')).toBeDefined()

  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()
  expect(archive).toHaveBeenCalledTimes(2)
  expect(archive.mock.calls[1]).toEqual(archive.mock.calls[0])
  expect(wrapper.find('#challenge-archive-dialog').exists()).toBe(false)
  expect(wrapper.find('#archive-general-error').exists()).toBe(false)
  expect(wrapper.find('[data-testid="challenge-archived-label"]').exists()).toBe(true)
  wrapper.unmount()
})

test('Story 7.9: a lost archive answer is no longer shown as a failure once the list shows the challenge archived', async () => {
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  vi.spyOn(challengesApi, 'archiveChallenge').mockRejectedValue(new TypeError('Failed to fetch'))
  const { wrapper } = await mountStory(`/challenges/${storyA.id}`)
  await wrapper.get('#archive-challenge-btn').trigger('click')
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()
  await wrapper.get('#archive-dialog-cancel').trigger('click')
  expect(wrapper.find('#archive-general-error').exists()).toBe(true)

  await refreshWithArchivedA()

  expect(wrapper.find('[data-testid="challenge-archived-label"]').exists()).toBe(true)
  expect(wrapper.find('#archive-general-error').exists()).toBe(false)
  wrapper.unmount()
})

test.each([
  [true, 'Chưa xác định được challenge đã được lưu trữ hay chưa.'],
  [false, 'Challenge chưa được lưu trữ.'],
])('Story 7.16: an epoch change that closes the archive dialog (lost answer: %s) says "%s"', async (lostAnswer, expected) => {
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  vi.spyOn(challengesApi, 'archiveChallenge').mockRejectedValue(new TypeError('Failed to fetch'))
  const { wrapper } = await mountStory(`/challenges/${storyA.id}`)
  await wrapper.get('#archive-challenge-btn').trigger('click')
  if (lostAnswer) {
    await wrapper.get('#archive-dialog-confirm').trigger('click')
    await flushPromises()
  }

  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
  await flushPromises()

  expect(wrapper.find('#challenge-archive-dialog').exists()).toBe(false)
  expect(wrapper.get('#archive-general-error').text()).toContain(expected)
  wrapper.unmount()
})

const CREATE_UNKNOWN = 'Chưa xác định được challenge đã được tạo hay chưa.'
const EDIT_UNKNOWN = 'Chưa xác định được thay đổi đã được lưu hay chưa.'

/** Opens the create form of a new challenge and submits it once. */
async function submitNewChallenge() {
  const { wrapper } = await mountStory('/challenges')
  await wrapper.get('#create-challenge-btn').trigger('click')
  await wrapper.get('#create-name').setValue('Đọc sách')
  const submit = async () => {
    await wrapper.get('form').trigger('submit')
    await flushPromises()
  }
  await submit()
  return { wrapper, submit }
}

function restoreDuringPreflight() {
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockImplementationOnce(async () => {
    useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
    return { allowed: true }
  })
}

test('Story 7.16: a lost create stays unknown through a refused preflight and a 429, and is repeated unchanged', async () => {
  const preflight = vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  const create = vi.spyOn(challengesApi, 'createChallenge').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const { wrapper, submit } = await submitNewChallenge()

  preflight.mockResolvedValueOnce({ allowed: false, reason: 'Không có mạng.' })
  await submit()
  expect(wrapper.text()).toContain(`${CREATE_UNKNOWN} Không có mạng.`)

  create.mockRejectedValueOnce(new challengesApi.ChallengeApiError('Too Many Attempts.', 429))
  await submit()
  expect(wrapper.text()).toContain(`${CREATE_UNKNOWN} Quá nhiều yêu cầu.`)

  // A refusal that settles the earlier try ends it.
  create.mockRejectedValueOnce(new challengesApi.ChallengeApiError('Validation failed', 422))
  await submit()
  expect(create.mock.calls[2]).toEqual(create.mock.calls[0])
  expect(wrapper.text()).not.toContain(CREATE_UNKNOWN)
  preflight.mockResolvedValueOnce({ allowed: false, reason: 'Không có mạng.' })
  await submit()
  expect(wrapper.text()).not.toContain(CREATE_UNKNOWN)
  wrapper.unmount()
})

test('Story 7.16: a lost create stays unknown when the retry finds a new data epoch, and is not sent into it', async () => {
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  const create = vi.spyOn(challengesApi, 'createChallenge').mockRejectedValue(new TypeError('Failed to fetch'))
  const { wrapper, submit } = await submitNewChallenge()

  restoreDuringPreflight()
  await submit()
  expect(wrapper.text()).toContain(CREATE_UNKNOWN)
  expect(wrapper.text()).not.toContain('Challenge chưa được tạo')
  await submit()
  expect(wrapper.text()).toContain(`${CREATE_UNKNOWN} Dữ liệu máy chủ đã chuyển chu kỳ mới`)
  expect(create).toHaveBeenCalledTimes(1)

  // A form that is started again knows nothing of the earlier create.
  await wrapper.get('#create-challenge-btn').trigger('click')
  await wrapper.get('#create-name').setValue('Đọc sách')
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason: 'Không có mạng.' })
  await submit()
  expect(wrapper.text()).toContain('Không có mạng.')
  expect(wrapper.text()).not.toContain(CREATE_UNKNOWN)
  wrapper.unmount()
})

test('Story 7.16: a first create refused by an epoch change keeps its text', async () => {
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  const create = vi.spyOn(challengesApi, 'createChallenge')
  restoreDuringPreflight()
  const { wrapper } = await submitNewChallenge()
  expect(wrapper.text()).toContain('Challenge chưa được tạo. ')
  expect(wrapper.text()).not.toContain(CREATE_UNKNOWN)
  expect(create).not.toHaveBeenCalled()
  wrapper.unmount()
})

test('Story 7.16: a lost metadata edit stays unknown through a refused preflight, a 429 and an epoch change', async () => {
  const preflight = vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  const update = vi.spyOn(challengesApi, 'updateChallengeMetadata').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const { wrapper } = await mountStory(`/challenges/${storyA.id}`)
  await wrapper.get('#edit-challenge-btn').trigger('click')
  await wrapper.get('#edit-name').setValue('A đổi tên')
  const submit = async () => {
    await wrapper.get('form').trigger('submit')
    await flushPromises()
  }
  await submit()

  preflight.mockResolvedValueOnce({ allowed: false, reason: 'Không có mạng.' })
  await submit()
  expect(wrapper.text()).toContain(`${EDIT_UNKNOWN} Không có mạng.`)
  update.mockRejectedValueOnce(new challengesApi.ChallengeApiError('Too Many Attempts.', 429))
  await submit()
  expect(wrapper.text()).toContain(`${EDIT_UNKNOWN} Quá nhiều yêu cầu.`)
  expect(update.mock.calls[1]).toEqual(update.mock.calls[0])

  // Story 7.19: another content does not answer what became of the earlier one.
  await wrapper.get('#edit-name').setValue('A tên khác')
  update.mockRejectedValueOnce(new challengesApi.ChallengeApiError('Too Many Attempts.', 429))
  await submit()
  expect(wrapper.text()).toContain(EDIT_UNKNOWN)
  expect(update.mock.calls[2]).toEqual(update.mock.calls[0])

  await wrapper.get('#edit-name').setValue('A đổi tên')
  restoreDuringPreflight()
  await submit()
  expect(wrapper.text()).toContain(EDIT_UNKNOWN)
  expect(update).toHaveBeenCalledTimes(3)
  wrapper.unmount()
})

const createdD: challengesApi.Challenge = {
  ...storyA, id: 'c7900000-0000-4000-8000-000000000004', name: 'Đọc sách', description: null, target_days: 1,
}
const mutation = (challenge: challengesApi.Challenge, dataEpoch = 1): challengesApi.ChallengeMutationResult => ({
  challenge, account_revision: 2, data_epoch: dataEpoch,
})
const tooMany = () => new challengesApi.ChallengeApiError('Too Many Attempts.', 429)

/** Loses one create of "Đọc sách" with target 1 and keeps its form open. */
async function loseCreate() {
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  const create = vi.spyOn(challengesApi, 'createChallenge').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const update = vi.spyOn(challengesApi, 'updateChallengeMetadata')
  return { create, update, ...await submitNewChallenge() }
}

async function reopenCreate(wrapper: Awaited<ReturnType<typeof mountStory>>['wrapper'], name: string) {
  await wrapper.get('#create-cancel-btn').trigger('click')
  await wrapper.get('#create-challenge-btn').trigger('click')
  await wrapper.get('#create-name').setValue(name)
}

test('Story 7.19 AC-3: a lost create whose form was edited, also after a 429, creates one challenge and saves name and description as one edit', async () => {
  const set = vi.spyOn(challengesApi, 'setPendingTarget')
  const { create, update, wrapper, submit } = await loseCreate()
  await wrapper.get('#create-name').setValue('Đọc truyện')
  create.mockRejectedValueOnce(tooMany())
  await submit()
  expect(wrapper.text()).toContain(CREATE_UNKNOWN)

  await wrapper.get('#create-description').setValue('Buổi tối')
  await wrapper.get('#create-target').setValue(5)
  create.mockResolvedValueOnce(mutation(createdD))
  const saved = { ...createdD, name: 'Đọc truyện', description: 'Buổi tối', row_version: 2 }
  update.mockResolvedValueOnce(mutation(saved))
  await submit()

  expect(create).toHaveBeenCalledTimes(3)
  for (const call of create.mock.calls) expect(call).toEqual(create.mock.calls[0])
  expect(update).toHaveBeenCalledExactlyOnceWith(createdD.id, expect.objectContaining({
    name: 'Đọc truyện', description: 'Buổi tối', base_version: 1,
  }))
  // The target is never changed by itself: the owner reads which one it has and where to change it.
  expect(set).not.toHaveBeenCalled()
  expect(wrapper.get('#challenge-detail-name').text()).toBe('Đọc truyện')
  const notice = wrapper.get('#created-target-notice').text()
  expect(notice).toContain('được tạo với mục tiêu 1 ngày/tuần')
  expect(notice).toContain('5 ngày/tuần')
  expect(notice).toContain('tuần sau')

  // The notice belongs to this challenge only.
  await wrapper.findAll('li a')[0]!.trigger('click')
  await flushPromises()
  expect(wrapper.find('#created-target-notice').exists()).toBe(false)
  wrapper.unmount()
})

test('Story 7.19 AC-3: the first content sent again after an edit is just the lost create', async () => {
  const { create, update, wrapper, submit } = await loseCreate()
  await wrapper.get('#create-name').setValue('Đọc truyện')
  create.mockRejectedValueOnce(tooMany())
  await submit()
  await wrapper.get('#create-name').setValue('Đọc sách')
  create.mockResolvedValueOnce(mutation(createdD))
  await submit()

  expect(create.mock.calls[2]).toEqual(create.mock.calls[0])
  expect(update).not.toHaveBeenCalled()
  expect(wrapper.find('#create-name').exists()).toBe(false)
  expect(wrapper.find('#created-target-notice').exists()).toBe(false)
  wrapper.unmount()
})

test.each([
  ['refused', () => tooMany(), 'Quá nhiều yêu cầu'],
  ['lost', () => new TypeError('Failed to fetch'), EDIT_UNKNOWN],
])('Story 7.19 AC-3: a %s edit after the repeated create goes on in the edit form and creates nothing more', async (_label, error, text) => {
  const { create, update, wrapper, submit } = await loseCreate()
  await wrapper.get('#create-name').setValue('Đọc truyện')
  create.mockResolvedValueOnce(mutation(createdD))
  update.mockRejectedValueOnce(error())
  await submit()

  expect((wrapper.get('#edit-name').element as HTMLInputElement).value).toBe('Đọc truyện')
  expect(wrapper.get('[role="alert"]').text()).toContain('Challenge đã được tạo')
  expect(wrapper.get('[role="alert"]').text()).toContain(text)

  update.mockResolvedValueOnce(mutation({ ...createdD, name: 'Đọc truyện', row_version: 2 }))
  await submit()
  expect(create).toHaveBeenCalledTimes(2)
  expect(update).toHaveBeenCalledTimes(2)
  expect(update.mock.calls[1]![1]).toMatchObject({ name: 'Đọc truyện', base_version: 1 })
  expect(update.mock.calls[1]![1].command_id === update.mock.calls[0]![1].command_id).toBe(text === EDIT_UNKNOWN)
  expect(wrapper.find('#edit-name').exists()).toBe(false)
  wrapper.unmount()
})

test('Story 7.19 AC-4: in a new form the same content repeats the lost create, and other content creates a new challenge', async () => {
  const { create, wrapper, submit } = await loseCreate()
  await reopenCreate(wrapper, 'Chạy bộ')
  create.mockResolvedValueOnce(mutation({ ...createdD, id: 'c7900000-0000-4000-8000-000000000005', name: 'Chạy bộ' }))
  await submit()
  expect(create.mock.calls[1]![0]).toMatchObject({ name: 'Chạy bộ' })
  expect(create.mock.calls[1]![0].command_id).not.toBe(create.mock.calls[0]![0].command_id)

  await wrapper.get('#create-challenge-btn').trigger('click')
  await wrapper.get('#create-name').setValue('Đọc sách')
  create.mockResolvedValueOnce(mutation(createdD))
  await submit()
  expect(create.mock.calls[2]).toEqual(create.mock.calls[0])
  wrapper.unmount()
})

test('Story 7.19 AC-6: a lost create is never sent into a new data epoch, also with the same content', async () => {
  const { create, wrapper, submit } = await loseCreate()
  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
  await flushPromises()
  await wrapper.get('#create-epoch-rebase-btn').trigger('click')
  await flushPromises()
  create.mockResolvedValueOnce(mutation(createdD, 2))
  await submit()
  expect(create).toHaveBeenCalledTimes(2)
  expect(create.mock.calls[1]![0].data_epoch).toBe(2)
  expect(create.mock.calls[1]![0].command_id).not.toBe(create.mock.calls[0]![0].command_id)
  wrapper.unmount()
})

/** Loses one rename of challenge A to "A đổi tên", then leaves its form. */
async function loseEdit() {
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  const update = vi.spyOn(challengesApi, 'updateChallengeMetadata').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const { wrapper } = await mountStory(`/challenges/${storyA.id}`)
  const submit = async () => {
    await wrapper.get('form').trigger('submit')
    await flushPromises()
  }
  await wrapper.get('#edit-challenge-btn').trigger('click')
  await wrapper.get('#edit-name').setValue('A đổi tên')
  await submit()
  await wrapper.get('#edit-cancel-btn').trigger('click')
  return { update, wrapper, submit }
}

test('Story 7.19 AC-1: a lost edit is still unknown in a form opened again and repeated unchanged, also after a 429', async () => {
  const { update, wrapper, submit } = await loseEdit()
  // The list already shows the applied edit: it is the owner's own change, not one of another device.
  queryClient.setQueryData(['challenges'], { challenges: [{ ...storyA, name: 'A đổi tên', row_version: 2 }, storyB].map(listItem) })
  await flushPromises()
  await wrapper.get('#edit-challenge-btn').trigger('click')
  expect(wrapper.text()).toContain(EDIT_UNKNOWN)
  expect(wrapper.text()).not.toContain('vừa được cập nhật ở thiết bị khác')
  expect((wrapper.get('#edit-name').element as HTMLInputElement).value).toBe('A đổi tên')

  update.mockRejectedValueOnce(tooMany())
  await submit()
  expect(wrapper.text()).toContain(EDIT_UNKNOWN)
  update.mockResolvedValueOnce(mutation({ ...storyA, name: 'A đổi tên', row_version: 2 }))
  await submit()
  expect(update).toHaveBeenCalledTimes(3)
  for (const call of update.mock.calls) expect(call).toEqual(update.mock.calls[0])
  expect(wrapper.find('#edit-name').exists()).toBe(false)
  wrapper.unmount()
})

test('Story 7.19 AC-2: other content after a lost edit follows on the version of its repeat, without a conflict', async () => {
  const { update, wrapper, submit } = await loseEdit()
  await wrapper.get('#edit-challenge-btn').trigger('click')
  await wrapper.get('#edit-name').setValue('A tên khác')
  update
    .mockResolvedValueOnce(mutation({ ...storyA, name: 'A đổi tên', row_version: 2 }))
    .mockResolvedValueOnce(mutation({ ...storyA, name: 'A tên khác', row_version: 3 }))
  await submit()
  expect(update.mock.calls[1]).toEqual(update.mock.calls[0])
  expect(update.mock.calls[2]![1]).toMatchObject({ name: 'A tên khác', base_version: 2 })
  expect(wrapper.find('#conflict-alert').exists()).toBe(false)
  expect(wrapper.find('#edit-name').exists()).toBe(false)
  wrapper.unmount()
})

test('Story 7.19 AC-6: a lost edit is not shown in a new data epoch and never sent there', async () => {
  const { update, wrapper, submit } = await loseEdit()
  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
  await flushPromises()
  await wrapper.get('#edit-challenge-btn').trigger('click')
  expect(wrapper.text()).not.toContain(EDIT_UNKNOWN)
  expect((wrapper.get('#edit-name').element as HTMLInputElement).value).toBe('Challenge A')
  await wrapper.get('#edit-name').setValue('A đổi tên')
  update.mockResolvedValueOnce(mutation({ ...storyA, name: 'A đổi tên', row_version: 2 }, 2))
  await submit()
  expect(update).toHaveBeenCalledTimes(2)
  expect(update.mock.calls[1]![1].data_epoch).toBe(2)
  expect(update.mock.calls[1]![1].command_id).not.toBe(update.mock.calls[0]![1].command_id)
  wrapper.unmount()
})

const renamedD: challengesApi.Challenge = { ...createdD, name: 'Đọc truyện', row_version: 2 }

/** Loses and cancels the create of each content, then opens the challenge the first one created after all. */
async function loseCreatesAndOpenD(...names: string[]) {
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  const create = vi.spyOn(challengesApi, 'createChallenge').mockRejectedValue(new TypeError('Failed to fetch'))
  const update = vi.spyOn(challengesApi, 'updateChallengeMetadata')
  const { wrapper } = await mountStory('/challenges')
  const submit = async () => {
    await wrapper.get('form').trigger('submit')
    await flushPromises()
  }
  const sendCreate = async (name: string) => {
    await wrapper.get('#create-challenge-btn').trigger('click')
    await wrapper.get('#create-name').setValue(name)
    await submit()
    return create.mock.lastCall![0].command_id
  }
  const lostIds: string[] = []
  for (const name of names) {
    lostIds.push(await sendCreate(name))
    await wrapper.get('#create-cancel-btn').trigger('click')
  }
  const showD = async (challenge: challengesApi.Challenge) => {
    const list = { challenges: [challenge].map(listItem) }
    vi.mocked(challengesApi.getChallenges).mockResolvedValue(list)
    queryClient.setQueryData(['challenges'], list)
    await flushPromises()
  }
  await showD(createdD)
  await wrapper.get('li a').trigger('click')
  await flushPromises()
  const rename = async (name: string) => {
    await wrapper.get('#edit-challenge-btn').trigger('click')
    await wrapper.get('#edit-name').setValue(name)
    await submit()
  }
  const archive = async (challenge: challengesApi.Challenge) => {
    vi.spyOn(challengesApi, 'archiveChallenge')
      .mockResolvedValue(mutation({ ...challenge, archived_on: '2026-09-19', row_version: challenge.row_version + 1 }))
    await wrapper.get('#archive-challenge-btn').trigger('click')
    await wrapper.get('#archive-dialog-confirm').trigger('click')
    await flushPromises()
  }
  return { update, wrapper, submit, sendCreate, lostIds, showD, rename, archive }
}

test('Story 7.19 AC-4: after an archive of the challenge a lost create made, the same content is a new create', async () => {
  const { wrapper, sendCreate, lostIds, archive } = await loseCreatesAndOpenD('Đọc sách')
  await archive(createdD)
  expect(await sendCreate('Đọc sách')).not.toBe(lostIds[0])
  wrapper.unmount()
})

test('Story 7.19 AC-4: after an edit of the challenge a lost create made, its first content is a new create and the edited content still repeats its own lost create', async () => {
  const { update, wrapper, sendCreate, lostIds, rename } = await loseCreatesAndOpenD('Đọc sách', 'Đọc truyện')
  update.mockResolvedValueOnce(mutation(renamedD))
  await rename('Đọc truyện')
  expect(await sendCreate('Đọc sách')).not.toBe(lostIds[0])
  expect(await sendCreate('Đọc truyện')).toBe(lostIds[1])
  wrapper.unmount()
})

test.each([
  ['the open form', false, 'Đọc truyện'],
  ['a form opened again', true, 'Đọc truyện'],
  ['a form opened again with other content', true, 'Đọc báo'],
])('Story 7.19 AC-4: a lost edit repeated from %s after the list was refreshed settles the create of the content before it', async (_label, reopened, name) => {
  const { update, wrapper, submit, sendCreate, lostIds, showD, rename } = await loseCreatesAndOpenD('Đọc sách', 'Đọc truyện')
  update.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  await rename('Đọc truyện')
  if (reopened) await wrapper.get('#edit-cancel-btn').trigger('click')
  // The edit was applied: the read before the next save already shows it.
  await showD(renamedD)

  update.mockResolvedValueOnce(mutation(renamedD)).mockResolvedValueOnce(mutation({ ...renamedD, name, row_version: 3 }))
  if (reopened) await rename(name)
  else await submit()
  expect(update.mock.calls[1]).toEqual(update.mock.calls[0])
  expect(update).toHaveBeenCalledTimes(name === renamedD.name ? 2 : 3)

  expect(await sendCreate('Đọc sách')).not.toBe(lostIds[0])
  expect(await sendCreate('Đọc truyện')).toBe(lostIds[1])
  wrapper.unmount()
})

test('Story 7.19 AC-4: an archive after a lost edit settles the create of the content before that edit', async () => {
  const { update, wrapper, sendCreate, lostIds, showD, rename, archive } = await loseCreatesAndOpenD('Đọc sách', 'Đọc truyện')
  update.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  await rename('Đọc truyện')
  await wrapper.get('#edit-cancel-btn').trigger('click')
  await showD(renamedD)
  await archive(renamedD)

  expect(await sendCreate('Đọc sách')).not.toBe(lostIds[0])
  expect(await sendCreate('Đọc truyện')).toBe(lostIds[1])
  wrapper.unmount()
})

test('Story 7.9: the archive dialog without a sent command closes when another device archived the challenge', async () => {
  const { wrapper } = await mountStory(`/challenges/${storyA.id}`)
  await wrapper.get('#archive-challenge-btn').trigger('click')

  await refreshWithArchivedA()

  expect(wrapper.find('#challenge-archive-dialog').exists()).toBe(false)
  expect(wrapper.find('[data-testid="challenge-archived-label"]').exists()).toBe(true)
  wrapper.unmount()
})

test('when archive fails with challenge_archived, refetches both active and archived lists and updates detail', async () => {
  const challengeActive = {
    id: 'c2000000-0000-4000-8000-000000000002',
    name: 'Uống đủ 2 lít nước',
    description: null,
    start_date: '2026-09-16',
    target_days: 7,
    row_version: 1,
    created_at: '2026-09-16T00:00:00Z',
    updated_at: '2026-09-16T00:00:00Z',
  }
  const challengeArchivedOnServer = {
    ...challengeActive,
    row_version: 2,
    archived_on: '2026-09-19',
    updated_at: '2026-09-19T08:00:00Z',
  }

  const getChallengesSpy = vi.spyOn(challengesApi, 'getChallenges')
    .mockResolvedValueOnce({ challenges: [listItem(challengeActive)] })
    .mockResolvedValue({ challenges: [] })

  const getArchivedSpy = vi.spyOn(challengesApi, 'getArchivedChallenges')
    .mockResolvedValueOnce({ challenges: [] })
    .mockResolvedValue({ challenges: [listItem(challengeArchivedOnServer)] })

  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge').mockRejectedValue(
    new challengesApi.ChallengeApiError('Challenge đã được lưu trữ trên thiết bị khác.', 409, {
      code: 'challenge_archived',
      message: 'Challenge đã được lưu trữ trên thiết bị khác.',
      archived_on: '2026-09-19',
    }),
  )

  const router = createTestRouter()
  await router.push(`/challenges/${challengeActive.id}`)

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
    attachTo: document.body,
  })

  await flushPromises()

  // Click archive button
  await wrapper.get('#archive-challenge-btn').trigger('click')
  await flushPromises()

  // Confirm in dialog -> fails with 409 challenge_archived
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  expect(archiveSpy).toHaveBeenCalledTimes(1)

  // Invalidation refetches BOTH active challenges and archived challenges
  expect(getChallengesSpy).toHaveBeenCalledTimes(2)
  expect(getArchivedSpy).toHaveBeenCalledTimes(2)

  // Message displayed
  expect(wrapper.text()).toContain('Challenge đã được lưu trữ nên không thể thay đổi.')

  // Detail now reflects archived state: shows archived label, no edit/archive buttons
  expect(wrapper.find('[data-testid="challenge-archived-label"]').exists()).toBe(true)
  expect(wrapper.get('[data-testid="challenge-archived-label"]').text()).toContain('Đã lưu trữ ngày 2026-09-19')
  expect(wrapper.find('#edit-challenge-btn').exists()).toBe(false)
  expect(wrapper.find('#archive-challenge-btn').exists()).toBe(false)
})

test('the "Đã lưu trữ" entry lists archived challenges with "Chưa có challenge đã lưu trữ." when empty', async () => {
  const activeChallenge = {
    id: 'c2000000-0000-4000-8000-000000000003',
    name: 'Đang theo dõi thói quen',
    description: null,
    start_date: '2026-09-10',
    target_days: 5,
    row_version: 1,
    created_at: '2026-09-10T00:00:00Z',
    updated_at: '2026-09-10T00:00:00Z',
  }
  const archivedChallenge = {
    id: 'c2000000-0000-4000-8000-000000000004',
    name: 'Challenge đã kết thúc kỳ',
    description: 'Đã hoàn thành xuất sắc',
    start_date: '2026-08-01',
    archived_on: '2026-09-01',
    target_days: 3,
    row_version: 5,
    created_at: '2026-08-01T00:00:00Z',
    updated_at: '2026-09-01T00:00:00Z',
  }

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({
    challenges: [listItem(activeChallenge)],
  })
  const archivedQuerySpy = vi.spyOn(challengesApi, 'getArchivedChallenges').mockResolvedValue({
    challenges: [],
  })

  const router = createTestRouter()
  await router.push('/challenges')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()

  // Both tabs visible
  expect(wrapper.get('#active-challenges-tab').text()).toContain('Đang theo dõi')
  const archivedTab = wrapper.get('#archived-challenges-tab')
  expect(archivedTab.text()).toContain('Đã lưu trữ')

  // Switch to "Đã lưu trữ" tab when empty
  await archivedTab.trigger('click')
  await flushPromises()

  expect(wrapper.find('[data-testid="archived-empty-state"]').exists()).toBe(true)
  expect(wrapper.text()).toContain('Chưa có challenge đã lưu trữ.')
  expect(wrapper.find('#back-to-active-btn').text()).toContain('Quay lại đang hoạt động')

  // When archived challenges exist
  archivedQuerySpy.mockResolvedValue({
    challenges: [listItem(archivedChallenge)],
  })
  await queryClient.refetchQueries({ queryKey: ['archived-challenges'] })
  await flushPromises()

  // The "Đã lưu trữ" entry lists archived challenges
  expect(wrapper.text()).not.toContain('Chưa có challenge đã lưu trữ.')
  expect(wrapper.text()).toContain('Challenge đã kết thúc kỳ')
  expect(wrapper.text()).toContain('Lưu trữ ngày 2026-09-01')
})

test('the "Đã lưu trữ" entry under the active list never shows a count that disagrees with the archived list', async () => {
  const activeChallenge = {
    id: 'c2000000-0000-4000-8000-000000000010',
    name: 'Đang theo dõi thói quen',
    description: null,
    start_date: '2026-09-10',
    target_days: 5,
    row_version: 1,
    created_at: '2026-09-10T00:00:00Z',
    updated_at: '2026-09-10T00:00:00Z',
  }
  const archivedChallenge = {
    id: 'c2000000-0000-4000-8000-000000000011',
    name: 'Challenge đã kết thúc kỳ',
    description: 'Đã hoàn thành',
    start_date: '2026-08-01',
    archived_on: '2026-09-01',
    target_days: 3,
    row_version: 5,
    created_at: '2026-08-01T00:00:00Z',
    updated_at: '2026-09-01T00:00:00Z',
  }

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({
    challenges: [listItem(activeChallenge)],
  })
  vi.spyOn(challengesApi, 'getArchivedChallenges').mockResolvedValue({
    challenges: [listItem(archivedChallenge)],
  })

  const router = createTestRouter()
  await router.push('/challenges')

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()

  // On active view, the entry under the active list does not display a misleading count (e.g. 0) that disagrees with the archived list
  const entry = wrapper.get('#archived-challenges-entry-btn')
  expect(entry.text()).toContain('Đã lưu trữ')
  expect(entry.text()).not.toContain('0')

  // Clicking entry switches to archived tab
  await entry.trigger('click')
  await flushPromises()

  expect(wrapper.text()).toContain('Challenge đã kết thúc kỳ')
  expect(wrapper.text()).toContain('1 challenge')
})

test('the archived detail shows the archived label with its date and offers no edit, archive or reopen action', async () => {
  const archivedChallenge = {
    id: 'c2000000-0000-4000-8000-000000000005',
    name: 'Khóa thiền 21 ngày',
    description: 'Thiền định chánh niệm',
    start_date: '2026-08-10',
    archived_on: '2026-08-31',
    target_days: 7,
    row_version: 4,
    created_at: '2026-08-10T00:00:00Z',
    updated_at: '2026-08-31T00:00:00Z',
  }

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })
  vi.spyOn(challengesApi, 'getArchivedChallenges').mockResolvedValue({
    challenges: [listItem(archivedChallenge)],
  })

  const router = createTestRouter()
  await router.push(`/challenges/${archivedChallenge.id}`)

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()

  // Shows archived detail
  expect(wrapper.get('#challenge-detail-name').text()).toBe('Khóa thiền 21 ngày')
  const label = wrapper.get('[data-testid="challenge-archived-label"]')
  expect(label.text()).toContain('Đã lưu trữ ngày 2026-08-31')

  // Offers no edit, archive or reopen action
  expect(wrapper.find('#edit-challenge-btn').exists()).toBe(false)
  expect(wrapper.find('#archive-challenge-btn').exists()).toBe(false)
  expect(wrapper.find('button[id*="reopen"]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('Mở lại')
  // No target change either (Story 3.5).
  expect(wrapper.find('#challenge-target-editor').exists()).toBe(false)
})

test('challenge detail shows the target editor of an active challenge', async () => {
  const challenge = {
    id: 'c1111111-2026-4444-9999-000000000001',
    name: 'Đọc sách mỗi ngày',
    description: null,
    start_date: '2026-09-16',
    target_days: 3,
    row_version: 1,
    created_at: '2026-09-16T10:00:00Z',
    updated_at: '2026-09-16T10:00:00Z',
  }
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(challenge)] })
  const router = createTestRouter()
  await router.push(`/challenges/${challenge.id}`)

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  expect(wrapper.get('#challenge-target-current').text()).toBe('Mục tiêu hiện tại: 3 ngày/tuần')
  expect(wrapper.find('#challenge-target-input').exists()).toBe(true)
})

test('challenge detail shows the daily streak of a 7/7 challenge beside the week progress', async () => {
  const challenge = {
    id: 'c3400000-0000-4000-8000-000000000001',
    name: 'Thiền mỗi ngày',
    description: null,
    start_date: '2026-09-07',
    target_days: 7,
    row_version: 1,
    created_at: '2026-09-07T00:00:00Z',
    updated_at: '2026-09-07T00:00:00Z',
  }

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({
    challenges: [{
      ...listItem(challenge),
      week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 4, target_days: 7 },
    }],
  })
  vi.spyOn(challengesApi, 'getChallengeProgressSummary').mockResolvedValue({
    counting_from: '2026-09-07',
    warm_up_active: false,
    streak_unit: 'day',
    current_streak: 11,
    longest_streak: 11,
    ...summaryTargets,
    current_target: 7,
    longest_streak_by_unit: { week: null, day: 11 },
  })

  const router = createTestRouter()
  await router.push(`/challenges/${challenge.id}`)
  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
    attachTo: document.body,
  })
  await flushPromises()

  expect(wrapper.findAll('#challenge-daily-streak li').map(item => item.text())).toEqual([
    'Chuỗi hiện tại: 11 ngày',
    'Kỷ lục: 11 ngày',
  ])
  expect(wrapper.get('[data-testid="challenge-list-progress"]').text()).toBe('4/7 ngày tuần này')
  wrapper.unmount()
})

test('challenge detail refreshes the weekly streak after Done, backfill and undo, apart from the week progress', async () => {
  const challenge = {
    id: 'c3300000-0000-4000-8000-000000000001',
    name: 'Đọc sách mỗi ngày',
    description: null,
    start_date: '2026-09-16',
    target_days: 3,
    row_version: 1,
    created_at: '2026-09-16T00:00:00Z',
    updated_at: '2026-09-16T00:00:00Z',
  }
  const weekProgress = { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 1, target_days: 3 }
  let streak = { current_streak: 1, longest_streak: 2 }

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({
    challenges: [{ ...listItem(challenge), week_progress: weekProgress }],
  })
  vi.spyOn(challengesApi, 'getChallengeJournal').mockImplementation(async (challengeId, localDate) => ({
    journal: { challenge_id: challengeId, local_date: localDate, journal: null, journal_version: 0 },
  }))
  vi.spyOn(challengesApi, 'getChallengeProgressSummary').mockImplementation(async () => ({
    counting_from: '2026-09-07',
    warm_up_active: false,
    streak_unit: 'week',
    ...streak,
    ...summaryTargets,
    longest_streak_by_unit: { week: streak.longest_streak, day: null },
  }))
  let revision = 1
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockImplementation(async (challengeId, localDate, command) => {
    revision += 1
    streak = { current_streak: revision, longest_streak: revision + 1 }
    return {
      completion: {
        challenge_id: challengeId,
        local_date: localDate,
        is_done: command.is_done,
        completion_version: command.base_completion_version + 1,
      },
      week_progress: weekProgress,
      account_revision: revision,
      data_epoch: 1,
    }
  })

  const router = createTestRouter()
  await router.push(`/challenges/${challenge.id}`)
  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
    attachTo: document.body,
  })
  await flushPromises()

  const streakLines = () => wrapper.findAll('#challenge-weekly-streak li').map(item => item.text())
  expect(streakLines()).toEqual(['Chuỗi hiện tại: 1 tuần', 'Kỷ lục: 2 tuần'])
  expect(wrapper.get('[data-testid="challenge-list-progress"]').text()).toBe('1/3 ngày tuần này')

  // Done on account-today, backfill of a past day, then undo of a Done day.
  for (const [date, expected] of [['2026-09-19', 2], ['2026-09-17', 3], ['2026-09-16', 4]] as const) {
    await wrapper.get(`[data-testid="history-day-${date}"]`).trigger('click')
    await wrapper.get('#history-action-btn').trigger('click')
    await flushPromises()
    if (date === '2026-09-16') {
      await wrapper.get('#history-undo-confirm').trigger('click')
      await flushPromises()
    }
    expect(streakLines()).toEqual([`Chuỗi hiện tại: ${expected} tuần`, `Kỷ lục: ${expected + 1} tuần`])
  }
  expect(mark.mock.calls.map(call => [call[1], call[2].is_done])).toEqual([
    ['2026-09-19', true],
    ['2026-09-17', true],
    ['2026-09-16', false],
  ])
  wrapper.unmount()
})

test('challenge detail renders progress summary with warm-up notice when warm_up_active is true', async () => {
  const challenge = {
    id: 'c3200000-0000-4000-8000-000000000001',
    name: 'Viết nhật ký mỗi ngày',
    description: null,
    start_date: '2026-09-16',
    target_days: 3,
    row_version: 1,
    created_at: '2026-09-16T00:00:00Z',
    updated_at: '2026-09-16T00:00:00Z',
  }

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(challenge)] })
  vi.spyOn(challengesApi, 'getChallengeProgressSummary').mockResolvedValue({
    counting_from: '2026-09-21',
    warm_up_active: true,
    streak_unit: 'week',
    current_streak: 0,
    longest_streak: 0,
    ...summaryTargets,
  })

  const router = createTestRouter()
  await router.push(`/challenges/${challenge.id}`)

  const wrapper = mount(ChallengesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()

  expect(wrapper.find('#challenge-progress-summary').exists()).toBe(true)
  expect(wrapper.find('#challenge-warm-up-notice').text()).toContain('2026-09-21')
})

test.each(['active', 'archived'] as const)('a click with Ctrl, Cmd or Shift on the link of an %s challenge is left to the browser', async (list) => {
  const row = listItem({ ...storyA, archived_on: list === 'archived' ? '2026-09-18' : null } as challengesApi.Challenge)
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: list === 'active' ? [row] : [] })
  vi.spyOn(challengesApi, 'getArchivedChallenges').mockResolvedValue({ challenges: list === 'archived' ? [row] : [] })
  const { wrapper, router } = await mountChallenges('/challenges')
  if (list === 'archived') {
    await wrapper.get('#archived-challenges-tab').trigger('click')
    await flushPromises()
  }
  const link = wrapper.get(`a[href="/challenges/${storyA.id}"]`).element
  // Records what the view did with each event, then keeps the test page from following the link.
  const prevented: boolean[] = []
  const stop = (event: Event) => { prevented.push(event.defaultPrevented); event.preventDefault() }
  document.addEventListener('click', stop)
  document.addEventListener('keydown', stop)

  for (const modifier of ['ctrlKey', 'metaKey', 'shiftKey']) {
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true }))
    link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, [modifier]: true }))
  }
  await flushPromises()
  expect(prevented).toEqual(Array(6).fill(false))
  expect(router.currentRoute.value.path).toBe('/challenges')

  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await flushPromises()
  document.removeEventListener('click', stop)
  document.removeEventListener('keydown', stop)
  expect(prevented[6]).toBe(true)
  expect(router.currentRoute.value.path).toBe(`/challenges/${storyA.id}`)
  wrapper.unmount()
})

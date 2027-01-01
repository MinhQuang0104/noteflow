import { onlineManager, QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, expect, test, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import * as accountApi from '../../api/account'
import * as authApi from '../../api/auth'
import * as challengesApi from '../../api/challenges'
import * as eventsApi from '../../api/events'
import * as notebooksApi from '../../api/notebooks'
import * as notesApi from '../../api/notes'
import ChallengeWeekHistory from '../../components/ChallengeWeekHistory.vue'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import { useCompletionConflictsStore } from '../../stores/completionConflicts'
import { EPOCH_CHANGED_MESSAGE, EPOCH_RESULT_DROPPED_MESSAGE, useSyncStore } from '../../stores/sync'
import { commandKeys, useUnknownCommandsStore } from '../../stores/unknownCommands'
import NotesView from '../NotesView.vue'
import TodayView from '../TodayView.vue'

// List rows carry the shared week projection and today state (Story 2.2).
const listItem = (
  challengeData: challengesApi.Challenge,
  overrides?: Partial<challengesApi.ChallengeListItem>,
): challengesApi.ChallengeListItem => ({
  ...challengeData,
  week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 0, target_days: challengeData.target_days },
  today: { local_date: '2026-09-19', is_done: false, completion_version: 0 },
  ...overrides,
})

let queryClient: QueryClient

const challenge = {
  id: 'c1111111-2026-4444-9999-000000000001',
  name: 'Đọc sách 30 phút',
  description: 'Mỗi ngày sau khi thức dậy',
  start_date: '2026-09-19',
  target_days: 5,
  row_version: 1,
  created_at: '2026-09-19T10:00:00Z',
  updated_at: '2026-09-19T10:00:00Z',
}

function createTestRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/today', component: TodayView },
      { path: '/challenges/:id', component: TodayView },
      { path: '/notes', component: NotesView },
      { path: '/calendar', component: TodayView },
    ],
  })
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

  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })

  vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: '2026-09-19',
    week: { start_date: '2026-09-14', end_date: '2026-09-20' },
    account_revision: 1,
    data_epoch: 1,
    write_state: 'open',
  })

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

  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(emptyRange)
})

const emptyRange: eventsApi.EventRangeResult = { timezone: 'Asia/Ho_Chi_Minh', from: '2026-09-19', to: '2026-09-19', events: [] }

function eventItem(id: string, name: string, startsAt: string, startLocal: string, endLocal: string): eventsApi.EventRangeItem {
  return {
    id,
    name,
    description: null,
    starts_at: startsAt,
    ends_at: new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
    start_local: startLocal,
    end_local: endLocal,
    row_version: 1,
    local_dates: ['2026-09-19'],
  }
}

async function mountToday() {
  const router = createTestRouter()
  await router.push('/today')
  const wrapper = mount(TodayView, {
    global: { plugins: [[VueQueryPlugin, { queryClient }], router] },
  })
  await flushPromises()
  return wrapper
}

test('Story 7.18 AC-2: opening Today again leaves one registered reset, which runs once', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })
  vi.spyOn(authApi, 'logout').mockResolvedValue(undefined)
  const auth = useAuthStore()
  // These stores register their own reset once; only the resets of the view are counted below.
  useCompletionConflictsStore()
  useUnknownCommandsStore()
  const register = auth.registerPrivateStateReset
  const registered = new Set<unknown>()
  let runs = 0
  vi.spyOn(auth, 'registerPrivateStateReset').mockImplementation((reset) => {
    const unregister = register((reason) => {
      runs += 1
      reset(reason)
    })
    registered.add(reset)
    return () => {
      registered.delete(reset)
      unregister()
    }
  })

  for (let visit = 0; visit < 2; visit += 1) {
    const visited = await mountToday()
    expect(registered.size).toBe(1)
    visited.unmount()
    expect(registered.size).toBe(0)
  }
  await mountToday()
  expect(registered.size).toBe(1)

  await auth.logOut()
  expect(runs).toBe(1)
})

test('the events section follows the challenge list in reading order and keeps the challenge rows unchanged', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(challenge)] })
  vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue({
    ...emptyRange,
    events: [eventItem('e1', 'Họp sáng', '2026-09-19T02:00:00Z', '2026-09-19T09:00', '2026-09-19T10:00')],
  })

  const wrapper = await mountToday()

  const challengesSection = wrapper.get('#today-challenges').element
  const eventsSection = wrapper.get('#today-events').element
  expect(challengesSection.compareDocumentPosition(eventsSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(wrapper.get('[data-testid="today-event-name"]').text()).toBe('Họp sáng')
  expect(wrapper.get('[data-testid="today-event-when"]').text()).toBe('09:00 – 10:00')
  expect(wrapper.get(`[data-testid="today-challenge-${challenge.id}"]`).get('[data-testid="challenge-today-state"]').text()).toBe('Chưa xong')
  expect(wrapper.get('[data-testid="challenge-done-button"]').text()).toBe('Done')
  expect(wrapper.get('[data-testid="today-journal-link"]').attributes('href')).toBe(`/challenges/${challenge.id}`)
})

test('a failing events load does not disturb the challenge list', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(challenge)] })
  vi.spyOn(eventsApi, 'getEventsInRange').mockRejectedValue(new Error('Network failure'))

  const wrapper = await mountToday()

  expect(wrapper.get('[data-testid="today-events-error"]').text()).toContain('Không thể tải sự kiện hôm nay')
  expect(wrapper.get('#today-challenges').text()).toContain('Đọc sách 30 phút')
  expect(wrapper.find('#today-challenges-error').exists()).toBe(false)
})

test('a successful event mutation invalidating the events prefix refreshes the section', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(emptyRange)
  const wrapper = await mountToday()
  expect(wrapper.find('[data-testid="today-events-empty"]').exists()).toBe(true)

  load.mockResolvedValue({
    ...emptyRange,
    events: [eventItem('e1', 'Mới tạo', '2026-09-19T02:00:00Z', '2026-09-19T09:00', '2026-09-19T10:00')],
  })
  await queryClient.invalidateQueries({ queryKey: ['events'] })
  await flushPromises()

  expect(load).toHaveBeenCalledTimes(2)
  expect(wrapper.get('[data-testid="today-event-name"]').text()).toBe('Mới tạo')
})

test('Story 7.8 AC-1, AC-2: a sync reads the events section again only for a higher account revision', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })
  const load = vi.spyOn(eventsApi, 'getEventsInRange').mockResolvedValue(emptyRange)
  const sync = useSyncStore()
  sync.setQueryClient(queryClient)
  await mountToday()
  expect(await sync.reconcile()).toBe(true)
  await flushPromises()
  expect(load).toHaveBeenCalledTimes(1)

  vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...useAccountStore().context!, account_revision: 2 })
  expect(await sync.reconcile()).toBe(true)
  await flushPromises()

  expect(load).toHaveBeenCalledTimes(2)
})

test.each(['pending', 'failed', 'offline'] as const)('Story 7.12 AC-1: a %s first load of the challenges shows no empty text and no count', async (state) => {
  onlineManager.setOnline(state !== 'offline')
  vi.spyOn(challengesApi, 'getChallenges').mockImplementation(
    state === 'failed' ? () => Promise.reject(new Error('Network failure')) : () => new Promise<never>(() => {}),
  )
  const wrapper = await mountToday()

  const section = wrapper.get('#today-challenges')
  expect(section.text()).not.toContain('Chưa có challenge')
  expect(section.text()).not.toContain('0 challenge')
  expect(wrapper.find('[data-testid="today-create-challenge-button"]').exists()).toBe(false)
  const shown = { pending: 'Đang tải challenge…', failed: 'Không thể tải danh sách challenge', offline: 'Đang mất mạng' }
  expect(section.text()).toContain(shown[state])
  expect(section.find('#today-challenges-retry').exists()).toBe(state === 'failed')
})

test('Story 7.12 AC-2: a failed refetch keeps the challenge rows and Done with a message and a retry', async () => {
  const load = vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(challenge)] })
  const wrapper = await mountToday()

  load.mockRejectedValue(new Error('Network failure'))
  await queryClient.refetchQueries({ queryKey: ['challenges'] })
  await flushPromises()
  expect(wrapper.get('[data-testid="challenge-name"]').text()).toBe('Đọc sách 30 phút')
  expect(wrapper.get('[data-testid="challenge-done-button"]').text()).toBe('Done')
  expect(wrapper.get('#today-challenges-error').text()).toContain('Không thể tải lại')

  load.mockResolvedValue({ challenges: [listItem(challenge)] })
  await wrapper.get('#today-challenges-retry').trigger('click')
  await flushPromises()
  expect(wrapper.find('#today-challenges-error').exists()).toBe(false)
  expect(wrapper.find('[data-testid="challenge-done-button"]').exists()).toBe(true)
})

test('Story 7.12 AC-6: the empty challenge list offers "Tạo challenge", which asks the Challenge page for its create form', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })
  const router = createTestRouter()
  router.addRoute({ path: '/challenges', component: { template: '<div />' } })
  await router.push('/today')
  const wrapper = mount(TodayView, { global: { plugins: [[VueQueryPlugin, { queryClient }], router] } })
  await flushPromises()

  expect(wrapper.get('#today-challenges').text()).toContain('Chưa có challenge đang theo dõi.')
  const create = wrapper.get('[data-testid="today-create-challenge-button"]')
  expect(create.text()).toBe('Tạo challenge')
  await create.trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe('/challenges?new=1')
})

test('shows the account-day challenge list with an entry point to the optional journal detail', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [challenge].map((c) => listItem(c)) })
  const router = createTestRouter()
  await router.push('/today')

  const wrapper = mount(TodayView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()

  expect(wrapper.get('#today-challenges').text()).toContain('Đọc sách 30 phút')
  const journalLink = wrapper.get('[data-testid="today-journal-link"]')
  expect(journalLink.text()).toContain('Mở chi tiết và nhật ký')
  expect(journalLink.attributes('href')).toBe(`/challenges/${challenge.id}`)
  expect(wrapper.text()).toContain('2026-09-19')
})

test('keeps Today actionable when the private challenge read fails', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockRejectedValue(new Error('Network failure'))
  const router = createTestRouter()
  await router.push('/today')

  const wrapper = mount(TodayView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })

  await flushPromises()

  expect(wrapper.get('#today-challenges-error').text()).toContain('Không thể tải danh sách challenge')
  expect(wrapper.get('#today-challenges-retry').text()).toContain('Thử lại')
})

test('renders name, Done/target this week and today state directly from projection fields without local derivation', async () => {
  const item1 = listItem(challenge, {
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 2, target_days: 5 },
    today: { local_date: '2026-09-19', is_done: false, completion_version: 0 },
  })
  const item2: challengesApi.ChallengeListItem = {
    id: 'c2222222-2026-4444-9999-000000000002',
    name: 'Tập thể dục 20 phút',
    description: null,
    start_date: '2026-09-14',
    target_days: 4,
    row_version: 1,
    created_at: '2026-09-14T08:00:00Z',
    updated_at: '2026-09-14T08:00:00Z',
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 4, target_days: 4 },
    today: { local_date: '2026-09-19', is_done: true, completion_version: 1 },
  }

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [item1, item2] })
  const router = createTestRouter()
  await router.push('/today')

  const wrapper = mount(TodayView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  const row1 = wrapper.get(`[data-testid="today-challenge-${item1.id}"]`)
  expect(row1.get('[data-testid="challenge-name"]').text()).toBe('Đọc sách 30 phút')
  expect(row1.get('[data-testid="challenge-progress"]').text()).toContain('2/5 ngày tuần này')
  expect(row1.get('[data-testid="challenge-today-state"]').text()).toBe('Chưa xong')

  const row2 = wrapper.get(`[data-testid="today-challenge-${item2.id}"]`)
  expect(row2.get('[data-testid="challenge-name"]').text()).toBe('Tập thể dục 20 phút')
  expect(row2.get('[data-testid="challenge-progress"]').text()).toContain('4/4 ngày tuần này')
  expect(row2.get('[data-testid="challenge-today-state"]').text()).toBe('Đã xong')
})

test('one tap sends a single Done command for account-today without journal', async () => {
  const item = listItem(challenge, { today: { local_date: '2026-09-19', is_done: false, completion_version: 2 } })
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [item] })

  const doneResult: challengesApi.CompletionMutationResult = {
    completion: {
      challenge_id: challenge.id,
      local_date: '2026-09-19',
      is_done: true,
      completion_version: 1,
    },
    week_progress: {
      start_date: '2026-09-14',
      end_date: '2026-09-20',
      done_days: 1,
      target_days: 5,
    },
    account_revision: 2,
    data_epoch: 1,
  }

  const markDoneSpy = vi.spyOn(challengesApi, 'markChallengeCompletion').mockResolvedValue(doneResult)

  const router = createTestRouter()
  await router.push('/today')

  const wrapper = mount(TodayView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  const doneButton = wrapper.get('[data-testid="challenge-done-button"]')
  expect(doneButton.text()).toBe('Done')

  await doneButton.trigger('click')
  await flushPromises()

  expect(markDoneSpy).toHaveBeenCalledTimes(1)
  expect(markDoneSpy).toHaveBeenCalledWith(
    challenge.id,
    '2026-09-19',
    expect.objectContaining({
      command_id: expect.any(String),
      data_epoch: 1,
      is_done: true,
      base_completion_version: 2,
    }),
  )

  const callArgs = markDoneSpy.mock.calls[0]
  expect(callArgs).toBeDefined()
  const payload = callArgs![2]
  expect(payload).not.toHaveProperty('journal')
  expect(payload).not.toHaveProperty('journal_version')
})

test('a write_state other than open holds Done and Thử lại: nothing is sent and nothing is shown as saved', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(challenge)] })
  const markDoneSpy = vi.spyOn(challengesApi, 'markChallengeCompletion')
  useAccountStore().context!.write_state = 'locked_for_import'

  const wrapper = await mountToday()
  await wrapper.get('[data-testid="challenge-done-button"]').trigger('click')
  await flushPromises()

  expect(markDoneSpy).not.toHaveBeenCalled()
  expect(useSyncStore().reconcileBeforeWrite).not.toHaveBeenCalled()
  expect(wrapper.find('[data-testid="challenge-saved-status"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toContain('Chưa ghi nhận Done.')
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Chưa xong')

  await wrapper.get('[data-testid="challenge-retry-button"]').trigger('click')
  await flushPromises()
  expect(markDoneSpy).not.toHaveBeenCalled()
})

test('an unknown local restore outcome or an epoch reset still loading holds Done', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(challenge)] })
  const markDoneSpy = vi.spyOn(challengesApi, 'markChallengeCompletion')
  const sync = useSyncStore()
  const release = sync.registerWriteBlocker(() => 'Chưa rõ kết quả khôi phục.')

  const wrapper = await mountToday()
  await wrapper.get('[data-testid="challenge-done-button"]').trigger('click')
  await flushPromises()
  expect(markDoneSpy).not.toHaveBeenCalled()
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toContain('Chưa rõ kết quả khôi phục.')

  release()
  sync.epochResetPending = true
  await wrapper.get('[data-testid="challenge-retry-button"]').trigger('click')
  await flushPromises()
  expect(markDoneSpy).not.toHaveBeenCalled()
  expect(wrapper.find('[data-testid="challenge-saved-status"]').exists()).toBe(false)
})

test('a preflight that refuses the write holds Done', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(challenge)] })
  const markDoneSpy = vi.spyOn(challengesApi, 'markChallengeCompletion')
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockResolvedValue({ allowed: false, reason: 'Đang khôi phục.', fenced: true })

  const wrapper = await mountToday()
  await wrapper.get('[data-testid="challenge-done-button"]').trigger('click')
  await flushPromises()

  expect(useSyncStore().reconcileBeforeWrite).toHaveBeenCalledTimes(1)
  expect(markDoneSpy).not.toHaveBeenCalled()
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toBe('Chưa ghi nhận Done. Đang khôi phục.')
})

test('an epoch change detected by the preflight refuses the Done clicked in the old epoch', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(challenge)] })
  const markDoneSpy = vi.spyOn(challengesApi, 'markChallengeCompletion')
  // The preflight finds a new epoch, resets and refetches every owner query, and then allows writes.
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockImplementation(async () => {
    useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
    return { allowed: true }
  })

  const wrapper = await mountToday()
  await wrapper.get('[data-testid="challenge-done-button"]').trigger('click')
  await flushPromises()

  expect(useSyncStore().reconcileBeforeWrite).toHaveBeenCalledTimes(1)
  expect(markDoneSpy).not.toHaveBeenCalled()
  expect(wrapper.find('[data-testid="challenge-saved-status"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toBe(`Chưa ghi nhận Done. ${EPOCH_CHANGED_MESSAGE}`)
})

test('Thử lại after an epoch change sends a new command in the new epoch, never the old-epoch command', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(challenge)] })
  const markDoneSpy = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValue(new Error('Network failure'))

  const wrapper = await mountToday()
  await wrapper.get('[data-testid="challenge-done-button"]').trigger('click')
  await flushPromises()
  expect(markDoneSpy).toHaveBeenCalledTimes(1)
  const oldCommandId = markDoneSpy.mock.calls[0]![2].command_id
  expect(markDoneSpy.mock.calls[0]![2].data_epoch).toBe(1)

  // Within the same epoch the unknown outcome is retried with the same command.
  await wrapper.get('[data-testid="challenge-retry-button"]').trigger('click')
  await flushPromises()
  expect(markDoneSpy).toHaveBeenCalledTimes(2)
  expect(markDoneSpy.mock.calls[1]![2].command_id).toBe(oldCommandId)

  // A restore replaced the data: the next retry is a new command stamped with the new epoch.
  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
  await flushPromises()
  await wrapper.get('[data-testid="challenge-retry-button"]').trigger('click')
  await flushPromises()
  expect(markDoneSpy).toHaveBeenCalledTimes(3)
  const retried = markDoneSpy.mock.calls[2]![2]
  expect(retried.command_id).not.toBe(oldCommandId)
  expect(retried.data_epoch).toBe(2)
})

test('saved appears only after server acknowledgement', async () => {
  const item = listItem(challenge)
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [item] })

  let resolveDone!: (value: challengesApi.CompletionMutationResult) => void
  const donePromise = new Promise<challengesApi.CompletionMutationResult>((resolve) => {
    resolveDone = resolve
  })
  vi.spyOn(challengesApi, 'markChallengeCompletion').mockReturnValue(donePromise)

  const router = createTestRouter()
  await router.push('/today')

  const wrapper = mount(TodayView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  const doneButton = wrapper.get('[data-testid="challenge-done-button"]')
  await doneButton.trigger('click')

  // In-flight saving state: not yet saved
  expect(wrapper.find('[data-testid="challenge-saving-status"]').exists()).toBe(true)
  expect(wrapper.find('[data-testid="challenge-saved-status"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Chưa xong')

  // Fulfill server acknowledgement
  resolveDone({
    completion: {
      challenge_id: challenge.id,
      local_date: '2026-09-19',
      is_done: true,
      completion_version: 1,
    },
    week_progress: {
      start_date: '2026-09-14',
      end_date: '2026-09-20',
      done_days: 1,
      target_days: 5,
    },
    account_revision: 2,
    data_epoch: 1,
  })

  await flushPromises()

  // Saved appears now
  expect(wrapper.find('[data-testid="challenge-saved-status"]').exists()).toBe(true)
  expect(wrapper.get('[data-testid="challenge-saved-status"]').text()).toBe('Đã lưu')
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Đã xong')
  expect(wrapper.get('[data-testid="challenge-progress"]').text()).toContain('1/5 ngày tuần này')
})

test('a failed request keeps previous state and offers retry', async () => {
  const item = listItem(challenge, {
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 0, target_days: 5 },
    today: { local_date: '2026-09-19', is_done: false, completion_version: 0 },
  })
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [item] })

  const markDoneSpy = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(
    new Error('Mất kết nối máy chủ.'),
  )

  const router = createTestRouter()
  await router.push('/today')

  const wrapper = mount(TodayView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  await wrapper.get('[data-testid="challenge-done-button"]').trigger('click')
  await flushPromises()

  // State preserved without reporting saved
  expect(wrapper.find('[data-testid="challenge-saved-status"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Chưa xong')
  expect(wrapper.get('[data-testid="challenge-progress"]').text()).toContain('0/5 ngày tuần này')
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toContain('Chưa xác định được kết quả')

  // Retry is offered
  const retryBtn = wrapper.get('[data-testid="challenge-retry-button"]')
  expect(retryBtn.text()).toBe('Thử lại')

  // On retry, request succeeds
  markDoneSpy.mockResolvedValueOnce({
    completion: {
      challenge_id: challenge.id,
      local_date: '2026-09-19',
      is_done: true,
      completion_version: 1,
    },
    week_progress: {
      start_date: '2026-09-14',
      end_date: '2026-09-20',
      done_days: 1,
      target_days: 5,
    },
    account_revision: 2,
    data_epoch: 1,
  })

  await retryBtn.trigger('click')
  await flushPromises()

  expect(markDoneSpy).toHaveBeenCalledTimes(2)
  expect(wrapper.find('[data-testid="challenge-saved-status"]').exists()).toBe(true)
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Đã xong')
  expect(wrapper.get('[data-testid="challenge-progress"]').text()).toContain('1/5 ngày tuần này')
})

test('a stale Done conflict keeps the latest saved state with unapplied warning and "Chọn trạng thái" across refetches, and Today offers no undo control', async () => {
  const item = listItem(challenge, {
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 0, target_days: 5 },
    today: { local_date: '2026-09-19', is_done: false, completion_version: 0 },
  })
  // Another device marked Done then undid the day: the server is at version 2, not Done.
  const refreshed = listItem(challenge, {
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 0, target_days: 5 },
    today: { local_date: '2026-09-19', is_done: false, completion_version: 2 },
  })
  const listSpy = vi.spyOn(challengesApi, 'getChallenges')
    .mockResolvedValueOnce({ challenges: [item] })
    .mockResolvedValue({ challenges: [refreshed] })
  const markSpy = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(
    new challengesApi.ChallengeApiError<challengesApi.CompletionProblemDetails>('Conflict', 409, {
      message: 'The resource has been updated by another session or device.',
      code: 'version_conflict',
      resource_id: challenge.id,
      current_version: 2,
      current_snapshot: { challenge_id: challenge.id, local_date: '2026-09-19', is_done: false, completion_version: 2 },
    }),
  )

  const router = createTestRouter()
  await router.push('/today')
  const wrapper = mount(TodayView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  await wrapper.get('[data-testid="challenge-done-button"]').trigger('click')
  await flushPromises()

  expect(markSpy).toHaveBeenCalledTimes(1)
  expect(listSpy).toHaveBeenCalledTimes(2)
  expect(wrapper.get('[data-testid="challenge-conflict-status"]').text()).toContain('chưa được áp dụng')
  expect(wrapper.get('[data-testid="challenge-conflict-choose-button"]').text()).toBe('Chọn trạng thái')
  expect(wrapper.find('[data-testid="challenge-saved-status"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Chưa xong')

  // Today offers no undo control
  expect(wrapper.text()).not.toContain('Bỏ Done')

  // Across refetches, the conflict warning and "Chọn trạng thái" are kept
  await queryClient.refetchQueries({ queryKey: ['challenges'] })
  await flushPromises()

  expect(wrapper.get('[data-testid="challenge-conflict-status"]').text()).toContain('chưa được áp dụng')
  expect(wrapper.get('[data-testid="challenge-conflict-choose-button"]').text()).toBe('Chọn trạng thái')
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Chưa xong')
})

test('choosing "Đã hoàn thành" sends one Done from the snapshot version and updates the row and week progress from the result', async () => {
  const item = listItem(challenge, {
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 0, target_days: 5 },
    today: { local_date: '2026-09-19', is_done: false, completion_version: 0 },
  })
  const refreshed = listItem(challenge, {
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 0, target_days: 5 },
    today: { local_date: '2026-09-19', is_done: false, completion_version: 2 },
  })
  const resolved = listItem(challenge, {
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 1, target_days: 5 },
    today: { local_date: '2026-09-19', is_done: true, completion_version: 3 },
  })
  vi.spyOn(challengesApi, 'getChallenges')
    .mockResolvedValueOnce({ challenges: [item] })
    .mockResolvedValueOnce({ challenges: [refreshed] })
    .mockResolvedValue({ challenges: [resolved] })
  const markSpy = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(
    new challengesApi.ChallengeApiError<challengesApi.CompletionProblemDetails>('Conflict', 409, {
      message: 'The resource has been updated by another session or device.',
      code: 'version_conflict',
      resource_id: challenge.id,
      current_version: 2,
      current_snapshot: { challenge_id: challenge.id, local_date: '2026-09-19', is_done: false, completion_version: 2 },
    }),
  )

  const router = createTestRouter()
  await router.push('/today')
  const wrapper = mount(TodayView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  await wrapper.get('[data-testid="challenge-done-button"]').trigger('click')
  await flushPromises()

  expect(wrapper.get('[data-testid="challenge-conflict-choose-button"]').text()).toBe('Chọn trạng thái')

  // Open the conflict dialog
  await wrapper.get('[data-testid="challenge-conflict-choose-button"]').trigger('click')
  await flushPromises()

  // Choosing "Đã hoàn thành" sends one Done from snapshot version
  markSpy.mockResolvedValueOnce({
    completion: { challenge_id: challenge.id, local_date: '2026-09-19', is_done: true, completion_version: 3 },
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 1, target_days: 5 },
    account_revision: 5,
    data_epoch: 1,
  })

  await wrapper.get('[data-testid="choice-done"]').setValue()
  await wrapper.get('[data-testid="completion-conflict-confirm"]').trigger('click')
  await flushPromises()

  expect(markSpy).toHaveBeenCalledTimes(2)
  const resolveCall = markSpy.mock.calls[1]![2]
  expect(resolveCall.base_completion_version).toBe(2)
  expect(resolveCall.is_done).toBe(true)

  // Row and week progress update from the result
  expect(wrapper.find('[data-testid="challenge-conflict-status"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="challenge-conflict-choose-button"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Đã xong')
  expect(wrapper.get('[data-testid="challenge-progress"]').text()).toContain('1/5 ngày tuần này')
})

test('choosing "Chưa hoàn thành" sends no request and clears the warning', async () => {
  const item = listItem(challenge, {
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 0, target_days: 5 },
    today: { local_date: '2026-09-19', is_done: false, completion_version: 0 },
  })
  const refreshed = listItem(challenge, {
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 0, target_days: 5 },
    today: { local_date: '2026-09-19', is_done: false, completion_version: 2 },
  })
  vi.spyOn(challengesApi, 'getChallenges')
    .mockResolvedValueOnce({ challenges: [item] })
    .mockResolvedValue({ challenges: [refreshed] })
  const markSpy = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(
    new challengesApi.ChallengeApiError<challengesApi.CompletionProblemDetails>('Conflict', 409, {
      message: 'The resource has been updated by another session or device.',
      code: 'version_conflict',
      resource_id: challenge.id,
      current_version: 2,
      current_snapshot: { challenge_id: challenge.id, local_date: '2026-09-19', is_done: false, completion_version: 2 },
    }),
  )

  const router = createTestRouter()
  await router.push('/today')
  const wrapper = mount(TodayView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  await wrapper.get('[data-testid="challenge-done-button"]').trigger('click')
  await flushPromises()

  expect(markSpy).toHaveBeenCalledTimes(1)
  expect(wrapper.get('[data-testid="challenge-conflict-status"]').text()).toContain('chưa được áp dụng')

  // Open dialog and choose "Chưa hoàn thành" (equal to saved state)
  await wrapper.get('[data-testid="challenge-conflict-choose-button"]').trigger('click')
  await flushPromises()

  await wrapper.get('[data-testid="choice-not-done"]').setValue()
  await wrapper.get('[data-testid="completion-conflict-confirm"]').trigger('click')
  await flushPromises()

  // Sends no request
  expect(markSpy).toHaveBeenCalledTimes(1)

  // Clears the warning and restores normal row state
  expect(wrapper.find('[data-testid="challenge-conflict-status"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="challenge-conflict-choose-button"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Chưa xong')
  expect(wrapper.get('[data-testid="challenge-done-button"]').text()).toBe('Done')
})

test('clicking confirm in conflict dialog calls completionConflicts.resolve exactly once and a failed outcome keeps the dialog open with error', async () => {
  const item = listItem(challenge, {
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 0, target_days: 5 },
    today: { local_date: '2026-09-19', is_done: false, completion_version: 0 },
  })
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [item] })
  const markSpy = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(
    new challengesApi.ChallengeApiError<challengesApi.CompletionProblemDetails>('Conflict', 409, {
      message: 'Conflict',
      code: 'version_conflict',
      resource_id: challenge.id,
      current_version: 2,
      current_snapshot: { challenge_id: challenge.id, local_date: '2026-09-19', is_done: false, completion_version: 2 },
    }),
  )

  const router = createTestRouter()
  await router.push('/today')
  const wrapper = mount(TodayView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  // Trigger initial Done -> 409 conflict
  await wrapper.get('[data-testid="challenge-done-button"]').trigger('click')
  await flushPromises()

  // Open dialog
  await wrapper.get('[data-testid="challenge-conflict-choose-button"]').trigger('click')
  await flushPromises()

  // Spy on resolve
  const conflictsStore = useCompletionConflictsStore()
  const resolveSpy = vi.spyOn(conflictsStore, 'resolve')

  // Simulate network failure on resolution
  markSpy.mockRejectedValueOnce(new Error('Lỗi kết nối khi gửi resolution'))

  // Select "Đã hoàn thành" and click confirm ONCE
  await wrapper.get('[data-testid="choice-done"]').setValue()
  await wrapper.get('[data-testid="completion-conflict-confirm"]').trigger('click')
  await flushPromises()

  // Proves resolve was called exactly once on one click (F-26B-1)
  expect(resolveSpy).toHaveBeenCalledTimes(1)
  expect(markSpy).toHaveBeenCalledTimes(2)

  // Proves dialog stays open with error message (F-26B-1)
  expect(wrapper.find('#completion-conflict-dialog').exists()).toBe(true)
  expect(wrapper.get('[data-testid="completion-conflict-error"]').text()).toContain('Chưa xác định được kết quả')
})

test('a second 409 conflict keeps the dialog open and updates the shown saved state', async () => {
  const item = listItem(challenge, {
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 0, target_days: 5 },
    today: { local_date: '2026-09-19', is_done: false, completion_version: 0 },
  })
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [item] })
  const markSpy = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(
    new challengesApi.ChallengeApiError<challengesApi.CompletionProblemDetails>('Conflict', 409, {
      message: 'Conflict',
      code: 'version_conflict',
      resource_id: challenge.id,
      current_version: 2,
      current_snapshot: { challenge_id: challenge.id, local_date: '2026-09-19', is_done: false, completion_version: 2 },
    }),
  )

  const router = createTestRouter()
  await router.push('/today')
  const wrapper = mount(TodayView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  // Trigger initial Done -> 409 conflict
  await wrapper.get('[data-testid="challenge-done-button"]').trigger('click')
  await flushPromises()

  // Open dialog
  await wrapper.get('[data-testid="challenge-conflict-choose-button"]').trigger('click')
  await flushPromises()

  // Initially shows saved state "Chưa hoàn thành" (version 2)
  expect(wrapper.get('[data-testid="completion-conflict-saved-state"]').text()).toContain('Chưa hoàn thành')

  // Resolution attempt encounters another 409 (server advanced to version 3, still opposite to chosen state)
  markSpy.mockRejectedValueOnce(
    new challengesApi.ChallengeApiError<challengesApi.CompletionProblemDetails>('Conflict 2', 409, {
      message: 'Conflict 2',
      code: 'version_conflict',
      resource_id: challenge.id,
      current_version: 3,
      current_snapshot: { challenge_id: challenge.id, local_date: '2026-09-19', is_done: false, completion_version: 3 },
    }),
  )

  await wrapper.get('[data-testid="choice-done"]').setValue()
  await wrapper.get('[data-testid="completion-conflict-confirm"]').trigger('click')
  await flushPromises()

  // Dialog stays open (F-26B-1, F-26B-2)
  expect(wrapper.find('#completion-conflict-dialog').exists()).toBe(true)

  // Conflict store reflects the newer snapshot version 3
  const conflictsStore = useCompletionConflictsStore()
  expect(conflictsStore.getConflict(challenge.id, '2026-09-19')?.snapshot.completion_version).toBe(3)

  // Confirm button is disabled again until user selects a new choice against the updated state
  const confirmBtn = wrapper.get('[data-testid="completion-conflict-confirm"]').element as HTMLButtonElement
  expect(confirmBtn.disabled).toBe(true)
})

test('a newer snapshot from refetch updates the shown saved state or closes when conflict disappears', async () => {
  const item = listItem(challenge, {
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 0, target_days: 5 },
    today: { local_date: '2026-09-19', is_done: false, completion_version: 0 },
  })
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [item] })
  vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(
    new challengesApi.ChallengeApiError<challengesApi.CompletionProblemDetails>('Conflict', 409, {
      message: 'Conflict',
      code: 'version_conflict',
      resource_id: challenge.id,
      current_version: 2,
      current_snapshot: { challenge_id: challenge.id, local_date: '2026-09-19', is_done: false, completion_version: 2 },
    }),
  )

  const router = createTestRouter()
  await router.push('/today')
  const wrapper = mount(TodayView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  // Trigger initial Done -> 409 conflict (intended is_done=true, server is_done=false v2)
  await wrapper.get('[data-testid="challenge-done-button"]').trigger('click')
  await flushPromises()

  // Open dialog
  await wrapper.get('[data-testid="challenge-conflict-choose-button"]').trigger('click')
  await flushPromises()

  expect(wrapper.find('#completion-conflict-dialog').exists()).toBe(true)
  expect(wrapper.get('[data-testid="completion-conflict-saved-state"]').text()).toContain('Chưa hoàn thành')

  // Background refetch / observation updates to newer snapshot v3 (still is_done=false, so still opposite)
  const conflictsStore = useCompletionConflictsStore()
  conflictsStore.observeChallengeList({
    challenges: [
      listItem(challenge, {
        today: { local_date: '2026-09-19', is_done: false, completion_version: 3 },
      }),
    ],
  })
  await flushPromises()

  // Dialog stays open and reflects the latest snapshot version (v3)
  expect(wrapper.find('#completion-conflict-dialog').exists()).toBe(true)
  expect(conflictsStore.getConflict(challenge.id, '2026-09-19')?.snapshot.completion_version).toBe(3)

  // Another refetch arrives where server has converged to is_done=true (matching intended choice!)
  conflictsStore.observeChallengeList({
    challenges: [
      listItem(challenge, {
        today: { local_date: '2026-09-19', is_done: true, completion_version: 4 },
      }),
    ],
  })
  await flushPromises()

  // Conflict disappeared -> dialog automatically closes (F-26B-2)
  expect(wrapper.find('#completion-conflict-dialog').exists()).toBe(false)
})

test('Story 7.9: the late result of one Done conflict changes nothing in the dialog of another challenge', async () => {
  const other = { ...challenge, id: 'c1111111-2026-4444-9999-000000000002', name: 'Chạy bộ' }
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(challenge), listItem(other)] })
  vi.spyOn(challengesApi, 'markChallengeCompletion').mockImplementation(async (id) => {
    throw new challengesApi.ChallengeApiError<challengesApi.CompletionProblemDetails>('Conflict', 409, {
      message: 'Conflict',
      code: 'version_conflict',
      resource_id: id,
      current_version: 2,
      current_snapshot: { challenge_id: id, local_date: '2026-09-19', is_done: false, completion_version: 2 },
    })
  })
  const wrapper = await mountToday()
  for (const button of wrapper.findAll('[data-testid="challenge-done-button"]')) {
    await button.trigger('click')
    await flushPromises()
  }
  const choose = (id: string) =>
    wrapper.get(`[data-testid="today-challenge-${id}"] [data-testid="challenge-conflict-choose-button"]`).trigger('click')
  type Outcome = Awaited<ReturnType<ReturnType<typeof useCompletionConflictsStore>['resolve']>>
  const answers: Array<(outcome: Outcome) => void> = []
  vi.spyOn(useCompletionConflictsStore(), 'resolve')
    .mockImplementation(() => new Promise((resolve) => { answers.push(resolve) }))

  await choose(challenge.id)
  await wrapper.get('[data-testid="choice-done"]').setValue()
  await wrapper.get('[data-testid="completion-conflict-confirm"]').trigger('click')

  // The dialog stays with its request.
  await wrapper.get('#completion-conflict-cancel').trigger('click')
  await wrapper.get('#completion-conflict-dialog').trigger('keydown', { key: 'Escape' })
  expect(wrapper.get('#completion-conflict-dialog').attributes('open')).toBeDefined()
  expect(wrapper.get('[data-testid="completion-conflict-challenge-name"]').text()).toBe(challenge.name)

  // The dialog of another challenge takes its place and sends its own choice.
  await choose(other.id)
  await wrapper.get('[data-testid="choice-done"]').setValue()
  await wrapper.get('[data-testid="completion-conflict-confirm"]').trigger('click')
  const busy = () => wrapper.get('[data-testid="completion-conflict-confirm"]').attributes('aria-busy')
  expect(busy()).toBe('true')

  answers[0]!({ status: 'failed', error: 'Lỗi của challenge đầu tiên' })
  await flushPromises()
  expect(wrapper.get('[data-testid="completion-conflict-challenge-name"]').text()).toBe('Chạy bộ')
  expect(wrapper.find('[data-testid="completion-conflict-error"]').exists()).toBe(false)
  expect(busy()).toBe('true')

  answers[1]!({ status: 'failed', error: 'Lỗi của Chạy bộ' })
  await flushPromises()
  expect(wrapper.get('[data-testid="completion-conflict-error"]').text()).toBe('Lỗi của Chạy bộ')
  expect(busy()).toBe('false')
})

test('Story 7.9: a late applied result does not close the dialog of another challenge', async () => {
  const other = { ...challenge, id: 'c1111111-2026-4444-9999-000000000002', name: 'Chạy bộ' }
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [listItem(challenge), listItem(other)] })
  const store = useCompletionConflictsStore()
  for (const id of [challenge.id, other.id]) {
    store.recordConflict(id, '2026-09-19', true, { challenge_id: id, local_date: '2026-09-19', is_done: false, completion_version: 2 })
  }
  const wrapper = await mountToday()
  let answer!: (outcome: Awaited<ReturnType<typeof store.resolve>>) => void
  vi.spyOn(store, 'resolve').mockImplementation(() => new Promise((resolve) => { answer = resolve }))

  const buttons = wrapper.findAll('[data-testid="challenge-conflict-choose-button"]')
  await buttons[0]!.trigger('click')
  await wrapper.get('[data-testid="choice-done"]').setValue()
  await wrapper.get('[data-testid="completion-conflict-confirm"]').trigger('click')
  await buttons[1]!.trigger('click')
  answer({ status: 'applied', result: doneAck('2026-09-19', 3) })
  await flushPromises()

  expect(wrapper.get('#completion-conflict-dialog').attributes('open')).toBeDefined()
  expect(wrapper.get('[data-testid="completion-conflict-challenge-name"]').text()).toBe('Chạy bộ')
})

test('an already-done day shows Done without a second request', async () => {
  const item = listItem(challenge, {
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 3, target_days: 5 },
    today: { local_date: '2026-09-19', is_done: true, completion_version: 1 },
  })
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [item] })
  const markDoneSpy = vi.spyOn(challengesApi, 'markChallengeCompletion')

  const router = createTestRouter()
  await router.push('/today')

  const wrapper = mount(TodayView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  // Shows Done directly from projection
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Đã xong')
  expect(wrapper.get('[data-testid="challenge-progress"]').text()).toContain('3/5 ngày tuần này')

  // No API call made
  expect(markDoneSpy).not.toHaveBeenCalled()

  // Done button is disabled and clicking it does not trigger any call
  const doneButton = wrapper.get('[data-testid="challenge-done-button"]')
  expect(doneButton.attributes()).toHaveProperty('disabled')
  await doneButton.trigger('click')
  await flushPromises()

  expect(markDoneSpy).not.toHaveBeenCalled()
})

const NEW_DAY_MESSAGE = 'Đã sang ngày mới nên Done chưa được ghi. Hãy kiểm tra danh sách rồi bấm lại.'

function dayRow(localDate: string, completionVersion = 0, isDone = false): challengesApi.ChallengeListResult {
  return {
    challenges: [listItem(challenge, {
      today: { local_date: localDate, is_done: isDone, completion_version: completionVersion },
    })],
  }
}

function doneAck(localDate: string, completionVersion: number, dataEpoch = 1): challengesApi.CompletionMutationResult {
  return {
    completion: { challenge_id: challenge.id, local_date: localDate, is_done: true, completion_version: completionVersion },
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 1, target_days: 5 },
    account_revision: 2,
    data_epoch: dataEpoch,
  }
}

/** Runs the real coordinator on this test's query client instead of the stubbed preflight. */
function useRealSync() {
  const sync = useSyncStore()
  sync.setQueryClient(queryClient)
  vi.mocked(sync.reconcileBeforeWrite).mockRestore()
  return sync
}

function serveAccountDate(accountDate: string) {
  vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...useAccountStore().context!, account_date: accountDate })
}

async function clickDone(wrapper: Awaited<ReturnType<typeof mountToday>>) {
  await wrapper.get('[data-testid="challenge-done-button"]').trigger('click')
  await flushPromises()
}

async function clickRetry(wrapper: Awaited<ReturnType<typeof mountToday>>) {
  await wrapper.get('[data-testid="challenge-retry-button"]').trigger('click')
  await flushPromises()
}

function deferredDone() {
  let resolve!: (value: challengesApi.CompletionMutationResult) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<challengesApi.CompletionMutationResult>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

test('a poll that finds a new account day at the same revision moves the rows, and Done writes the new day', async () => {
  const load = vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19', 1, true))
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockResolvedValue(doneAck('2026-09-20', 1))
  const sync = useRealSync()
  const wrapper = await mountToday()
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Đã xong')

  serveAccountDate('2026-09-20')
  load.mockResolvedValue(dayRow('2026-09-20'))
  expect(await sync.reconcile()).toBe(true)
  await flushPromises()
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Chưa xong')

  await clickDone(wrapper)
  expect(mark).toHaveBeenCalledTimes(1)
  expect(mark.mock.calls[0]![1]).toBe('2026-09-20')
  sync.stop()
})

test('a day change found by the preflight sends nothing and says so; the next click sends the new day with a new command', async () => {
  const load = vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockResolvedValue(doneAck('2026-09-20', 1))
  const newId = vi.spyOn(challengesApi, 'generateCommandId')
  const sync = useRealSync()
  const wrapper = await mountToday()

  serveAccountDate('2026-09-20')
  load.mockResolvedValue(dayRow('2026-09-20'))
  await clickDone(wrapper)

  expect(mark).not.toHaveBeenCalled()
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toBe(NEW_DAY_MESSAGE)
  expect(wrapper.find('[data-testid="challenge-retry-button"]').exists()).toBe(false)
  // The abandoned click left no command that a later one could take over.
  expect(newId).not.toHaveBeenCalled()
  expect(useUnknownCommandsStore().isUnknown(commandKeys.challengeDay(challenge.id, '2026-09-19'))).toBe(false)

  load.mockResolvedValue(dayRow('2026-09-20', 1, true))
  await clickDone(wrapper)
  expect(mark).toHaveBeenCalledTimes(1)
  expect(mark.mock.calls[0]![1]).toBe('2026-09-20')
  expect(wrapper.find('[data-testid="challenge-error-status"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="challenge-saved-status"]').text()).toBe('Đã lưu')
  sync.stop()
})

test.each([
  ['the account day moved but the row did not', '2026-09-20', '2026-09-19'],
  ['the row moved but the account day did not', '2026-09-19', '2026-09-20'],
])('Done is not sent when %s', async (_label, accountDate, rowDate) => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion')
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockImplementation(async () => {
    useAccountStore().context = { ...useAccountStore().context!, account_date: accountDate }
    queryClient.setQueryData(['challenges'], dayRow(rowDate))
    return { allowed: true }
  })
  const wrapper = await mountToday()

  await clickDone(wrapper)
  expect(mark).not.toHaveBeenCalled()
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toBe(NEW_DAY_MESSAGE)
})

test('after the day change a failed Done of the old day names that day beside the normal Done button, without a retry', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(new Error('Network failure'))
  const wrapper = await mountToday()
  await clickDone(wrapper)
  expect(wrapper.find('[data-testid="challenge-retry-button"]').exists()).toBe(true)

  useAccountStore().context = { ...useAccountStore().context!, account_date: '2026-09-20' }
  queryClient.setQueryData(['challenges'], dayRow('2026-09-20'))
  await flushPromises()

  expect(wrapper.get('[data-testid="challenge-error-status"]').text())
    .toBe('Chưa xác nhận được Done của ngày 2026-09-19. Mở chi tiết challenge để kiểm tra.')
  expect(wrapper.find('[data-testid="challenge-retry-button"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="challenge-done-button"]').text()).toBe('Done')

  mark.mockResolvedValue(doneAck('2026-09-20', 1))
  await clickDone(wrapper)
  expect(mark.mock.calls[1]![1]).toBe('2026-09-20')
  expect(mark.mock.calls[1]![2].command_id).not.toBe(mark.mock.calls[0]![2].command_id)
})

test('a retry that crosses the day change sends nothing and still names the unconfirmed old day', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValue(new Error('Network failure'))
  const wrapper = await mountToday()
  await clickDone(wrapper)

  vi.mocked(useSyncStore().reconcileBeforeWrite).mockImplementation(async () => {
    useAccountStore().context = { ...useAccountStore().context!, account_date: '2026-09-20' }
    queryClient.setQueryData(['challenges'], dayRow('2026-09-20'))
    return { allowed: true }
  })
  await clickRetry(wrapper)

  expect(mark).toHaveBeenCalledTimes(1)
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toContain('Done của ngày 2026-09-19')
  expect(wrapper.find('[data-testid="challenge-retry-button"]').exists()).toBe(false)
})

test('a conflict of the old day that arrives after the rows moved names that day and leaves the new row alone', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  const request = deferredDone()
  vi.spyOn(challengesApi, 'markChallengeCompletion').mockReturnValue(request.promise)
  const wrapper = await mountToday()
  await clickDone(wrapper)

  vi.mocked(challengesApi.getChallenges).mockResolvedValue(dayRow('2026-09-20'))
  useAccountStore().context = { ...useAccountStore().context!, account_date: '2026-09-20' }
  queryClient.setQueryData(['challenges'], dayRow('2026-09-20'))
  request.reject(new challengesApi.ChallengeApiError<challengesApi.CompletionProblemDetails>('Conflict', 409, {
    message: 'Conflict',
    code: 'version_conflict',
    resource_id: challenge.id,
    current_version: 2,
    current_snapshot: { challenge_id: challenge.id, local_date: '2026-09-19', is_done: false, completion_version: 2 },
  }))
  await flushPromises()

  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toContain('Done của ngày 2026-09-19')
  expect(wrapper.find('[data-testid="challenge-conflict-status"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="challenge-done-button"]').text()).toBe('Done')
})

test('an old-day answer that arrives after the rows moved never overwrites the new day', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  const request = deferredDone()
  vi.spyOn(challengesApi, 'markChallengeCompletion').mockReturnValue(request.promise)
  const wrapper = await mountToday()
  await clickDone(wrapper)

  useAccountStore().context = { ...useAccountStore().context!, account_date: '2026-09-20' }
  queryClient.setQueryData(['challenges'], dayRow('2026-09-20'))
  request.resolve(doneAck('2026-09-19', 1))
  await flushPromises()

  expect(queryClient.getQueryData<challengesApi.ChallengeListResult>(['challenges'])?.challenges[0]?.today)
    .toEqual({ local_date: '2026-09-20', is_done: false, completion_version: 0 })
  expect(wrapper.get('[data-testid="challenge-done-button"]').text()).toBe('Done')
  expect(wrapper.find('[data-testid="challenge-saved-status"]').exists()).toBe(false)
})

test('Done again after another device undid a saved Done is a new command on the new base version', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockResolvedValueOnce(doneAck('2026-09-19', 1))
  const wrapper = await mountToday()
  await clickDone(wrapper)
  expect(wrapper.find('[data-testid="challenge-saved-status"]').exists()).toBe(true)

  queryClient.setQueryData(['challenges'], dayRow('2026-09-19', 2))
  await flushPromises()
  mark.mockResolvedValueOnce(doneAck('2026-09-19', 3))
  await clickDone(wrapper)

  expect(mark).toHaveBeenCalledTimes(2)
  expect(mark.mock.calls[1]![2].command_id).not.toBe(mark.mock.calls[0]![2].command_id)
  expect(mark.mock.calls[1]![2].base_completion_version).toBe(2)
})

test('Story 7.19 AC-5: a retry resends the identical command, also for a day refetched as changed, and its answer settles it', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValue(new Error('Network failure'))
  const wrapper = await mountToday()
  await clickDone(wrapper)
  await clickRetry(wrapper)
  expect(mark.mock.calls[1]).toEqual(mark.mock.calls[0])

  // The Done was applied as version 1 and undone on another device as version 2.
  queryClient.setQueryData(['challenges'], dayRow('2026-09-19', 2))
  vi.mocked(challengesApi.getChallenges).mockResolvedValue(dayRow('2026-09-19', 2))
  await flushPromises()
  mark.mockResolvedValueOnce(doneAck('2026-09-19', 1))
  await clickRetry(wrapper)
  expect(mark).toHaveBeenCalledTimes(3)
  expect(mark.mock.calls[2]).toEqual(mark.mock.calls[0])
  // The older answer never overwrites the newer day.
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Chưa xong')
  expect(wrapper.find('[data-testid="challenge-error-status"]').exists()).toBe(false)

  mark.mockResolvedValueOnce(doneAck('2026-09-19', 3))
  await clickDone(wrapper)
  expect(mark.mock.calls[3]![2].command_id).not.toBe(mark.mock.calls[0]![2].command_id)
  expect(mark.mock.calls[3]![2].base_completion_version).toBe(2)
})

test.each(['after', 'before'] as const)('a failed Done shows no error or retry when its row is read as Done %s the failure', async (order) => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  const request = deferredDone()
  vi.spyOn(challengesApi, 'markChallengeCompletion').mockReturnValue(request.promise)
  const wrapper = await mountToday()
  await clickDone(wrapper)

  const readAsDone = async () => {
    queryClient.setQueryData(['challenges'], dayRow('2026-09-19', 1, true))
    await flushPromises()
  }
  if (order === 'before') await readAsDone()
  request.reject(new Error('Network failure'))
  await flushPromises()
  if (order === 'after') await readAsDone()

  expect(wrapper.find('[data-testid="challenge-error-status"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="challenge-retry-button"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="challenge-done-button"]').text()).toBe('Đã xong')

  // The error does not come back when another device undoes the day later.
  queryClient.setQueryData(['challenges'], dayRow('2026-09-19', 2))
  await flushPromises()
  expect(wrapper.find('[data-testid="challenge-error-status"]').exists()).toBe(false)
})

test.each(['success', 'conflict'] as const)('a late %s of an old data epoch changes no list, no label and records no conflict', async (outcome) => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  const request = deferredDone()
  vi.spyOn(challengesApi, 'markChallengeCompletion').mockReturnValue(request.promise)
  const wrapper = await mountToday()
  await clickDone(wrapper)

  // A restore replaced the data while the answer was on its way.
  const restored = dayRow('2026-09-19', 7)
  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
  queryClient.setQueryData(['challenges'], restored)
  await flushPromises()
  if (outcome === 'success') request.resolve(doneAck('2026-09-19', 1))
  else {
    request.reject(new challengesApi.ChallengeApiError<challengesApi.CompletionProblemDetails>('Conflict', 409, {
      message: 'Conflict',
      code: 'version_conflict',
      resource_id: challenge.id,
      current_version: 9,
      current_snapshot: { challenge_id: challenge.id, local_date: '2026-09-19', is_done: false, completion_version: 9 },
    }))
  }
  await flushPromises()

  expect(queryClient.getQueryData(['challenges'])).toEqual(restored)
  expect(useCompletionConflictsStore().hasConflict(challenge.id, '2026-09-19')).toBe(false)
  expect(wrapper.find('[data-testid="challenge-conflict-status"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="challenge-saved-status"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="challenge-saving-status"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Chưa xong')
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toBe(EPOCH_RESULT_DROPPED_MESSAGE)
})

test('an answer that arrives in another session changes nothing and shows no message', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  const request = deferredDone()
  vi.spyOn(challengesApi, 'markChallengeCompletion').mockReturnValue(request.promise)
  const wrapper = await mountToday()
  await clickDone(wrapper)

  useAuthStore().generation = 2
  request.resolve(doneAck('2026-09-19', 1))
  await flushPromises()

  expect(queryClient.getQueryData(['challenges'])).toEqual(dayRow('2026-09-19'))
  expect(wrapper.find('[data-testid="challenge-saving-status"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="challenge-saved-status"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="challenge-error-status"]').exists()).toBe(false)
})

const DONE_UNKNOWN = 'Chưa xác định được Done đã được ghi hay chưa.'

test.each(['a held fence', 'a refused preflight', 'a 429'] as const)(
  'Story 7.16: a lost Done followed by %s stays unknown, and the next retry sends the identical command',
  async (refusal) => {
    vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
    const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const wrapper = await mountToday()
    await clickDone(wrapper)

    const sync = useSyncStore()
    let release = () => {}
    let reason = 'Đang bận khôi phục.'
    if (refusal === 'a held fence') release = sync.registerWriteBlocker(() => reason)
    else if (refusal === 'a refused preflight') vi.mocked(sync.reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason })
    else {
      reason = 'Quá nhiều yêu cầu'
      mark.mockRejectedValueOnce(new challengesApi.ChallengeApiError('Too Many Attempts.', 429))
    }
    // Refused twice: the first refusal must not make the command look like one that was never sent.
    await clickRetry(wrapper)
    const text = wrapper.get('[data-testid="challenge-error-status"]').text()
    expect(text.startsWith(DONE_UNKNOWN)).toBe(true)
    expect(text).toContain(reason)
    expect(text).not.toContain('Chưa ghi nhận Done')
    release()

    vi.mocked(sync.reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason: 'Vẫn mất mạng.' })
    await clickRetry(wrapper)
    expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toBe(`${DONE_UNKNOWN} Vẫn mất mạng.`)

    mark.mockResolvedValueOnce(doneAck('2026-09-19', 1))
    await clickRetry(wrapper)
    expect(mark.mock.calls[mark.mock.calls.length - 1]).toEqual(mark.mock.calls[0])
    expect(wrapper.find('[data-testid="challenge-error-status"]').exists()).toBe(false)
  },
)

test('Story 7.16: a lost Done stays unknown when the retry finds a new data epoch, and is never sent into it', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const wrapper = await mountToday()
  await clickDone(wrapper)
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockImplementationOnce(async () => {
    useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
    return { allowed: true }
  })
  await clickRetry(wrapper)
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toBe(`${DONE_UNKNOWN} ${EPOCH_CHANGED_MESSAGE}`)

  // Held once more in the new epoch: the earlier try is still the one the owner asks about.
  const release = useSyncStore().registerWriteBlocker(() => 'Đang tải dữ liệu mới.')
  await clickRetry(wrapper)
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toBe(`${DONE_UNKNOWN} Đang tải dữ liệu mới.`)
  release()
  expect(mark).toHaveBeenCalledTimes(1)

  mark.mockResolvedValueOnce(doneAck('2026-09-19', 1, 2))
  await clickRetry(wrapper)
  expect(mark.mock.calls[1]![2].data_epoch).toBe(2)
  expect(mark.mock.calls[1]![2].command_id).not.toBe(mark.mock.calls[0]![2].command_id)
})

test('Story 7.16: a lost Done whose retry finds a new account day is not reported as not recorded', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const wrapper = await mountToday()
  await clickDone(wrapper)
  // The account day moved, the row not yet.
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockImplementationOnce(async () => {
    useAccountStore().context = { ...useAccountStore().context!, account_date: '2026-09-20' }
    return { allowed: true }
  })
  await clickRetry(wrapper)

  const text = wrapper.get('[data-testid="challenge-error-status"]').text()
  expect(text.startsWith(DONE_UNKNOWN)).toBe(true)
  expect(text).toContain('Đã sang ngày mới')
  expect(text).not.toContain('chưa được ghi')
  expect(mark).toHaveBeenCalledTimes(1)
})

test('Story 7.16: a Done whose only try was refused is not unknown', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValue(new challengesApi.ChallengeApiError('Too Many Attempts.', 429))
  const wrapper = await mountToday()
  await clickDone(wrapper)
  await clickRetry(wrapper)
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toBe('Quá nhiều yêu cầu. Hãy chờ một lát rồi thử lại.')
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason: 'Mất mạng.' })
  await clickRetry(wrapper)
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toBe('Chưa ghi nhận Done. Mất mạng.')
})

function mountHistory() {
  return mount(ChallengeWeekHistory, {
    props: { challengeId: challenge.id, challengeName: challenge.name, accountDate: '2026-09-19', initialWeekStart: '2026-09-14' },
    global: { plugins: [[VueQueryPlugin, { queryClient }]] },
  })
}

/** The week of the row, with today as the server holds it. */
function serveWeek(today: Partial<challengesApi.ChallengeWeekDay>) {
  vi.spyOn(challengesApi, 'getChallengeWeekDays').mockResolvedValue({
    week: { start_date: '2026-09-14', end_date: '2026-09-20', has_previous: false, has_next: false },
    days: Array.from({ length: 7 }, (_, index) => ({
      local_date: `2026-09-${14 + index}`,
      is_done: false,
      completion_version: 0,
      has_journal: false,
      editable: true,
      not_editable_reason: null,
      ...(index === 5 ? today : {}),
    })),
  })
}

test('Story 7.19 AC-1, AC-5: a lost Done is still unknown when Today is opened again, and repeated unchanged after a 429', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const first = await mountToday()
  await clickDone(first)
  first.unmount()

  const wrapper = await mountToday()
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toContain(DONE_UNKNOWN)
  mark.mockRejectedValueOnce(new challengesApi.ChallengeApiError('Too Many Attempts.', 429))
  await clickRetry(wrapper)
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toContain(DONE_UNKNOWN)

  mark.mockResolvedValueOnce(doneAck('2026-09-19', 1))
  await clickRetry(wrapper)
  expect(mark).toHaveBeenCalledTimes(3)
  expect(mark.mock.calls[1]).toEqual(mark.mock.calls[0])
  expect(mark.mock.calls[2]).toEqual(mark.mock.calls[0])
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Đã xong')
  expect(wrapper.find('[data-testid="challenge-error-status"]').exists()).toBe(false)
})

test('Story 7.19 AC-5: a Done lost on Today is repeated by the main button of the week history, and settled for both', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  serveWeek({})
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const today = await mountToday()
  await clickDone(today)
  today.unmount()

  const history = mountHistory()
  await flushPromises()
  expect(history.get('#history-error-status').text()).toContain('Chưa xác định được ngày này đã được ghi hay chưa.')
  mark.mockResolvedValueOnce(doneAck('2026-09-19', 1))
  serveWeek({ is_done: true, completion_version: 1 })
  await history.get('#history-action-btn').trigger('click')
  await flushPromises()
  expect(mark).toHaveBeenCalledTimes(2)
  expect(mark.mock.calls[1]).toEqual(mark.mock.calls[0])
  expect(history.find('#history-error-status').exists()).toBe(false)
  history.unmount()

  vi.mocked(challengesApi.getChallenges).mockResolvedValue(dayRow('2026-09-19', 1, true))
  const again = await mountToday()
  expect(again.find('[data-testid="challenge-error-status"]').exists()).toBe(false)
})

test('Story 7.19 AC-5: an undo lost in the week history is unknown on Today and repeated by its retry', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19', 1, true))
  serveWeek({ is_done: true, completion_version: 1 })
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const history = mountHistory()
  await flushPromises()
  await history.get('#history-action-btn').trigger('click')
  await history.get('#history-undo-confirm').trigger('click')
  await flushPromises()
  history.unmount()

  const wrapper = await mountToday()
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Đã xong')
  expect(wrapper.get('[data-testid="challenge-error-status"]').text()).toContain('Chưa xác định được Done đã được bỏ hay chưa.')
  mark.mockResolvedValueOnce({
    ...doneAck('2026-09-19', 2),
    completion: { challenge_id: challenge.id, local_date: '2026-09-19', is_done: false, completion_version: 2 },
  })
  await clickRetry(wrapper)
  expect(mark).toHaveBeenCalledTimes(2)
  expect(mark.mock.calls[1]).toEqual(mark.mock.calls[0])
  expect(mark.mock.calls[1]![2].is_done).toBe(false)
  expect(wrapper.get('[data-testid="challenge-today-state"]').text()).toBe('Chưa xong')
  expect(wrapper.find('[data-testid="challenge-error-status"]').exists()).toBe(false)
})

test('Story 7.19 AC-6: a lost Done is not shown in a new data epoch and never sent there', async () => {
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue(dayRow('2026-09-19'))
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const first = await mountToday()
  await clickDone(first)
  first.unmount()
  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }

  const wrapper = await mountToday()
  expect(wrapper.find('[data-testid="challenge-error-status"]').exists()).toBe(false)
  mark.mockResolvedValueOnce(doneAck('2026-09-19', 1, 2))
  await clickDone(wrapper)
  expect(mark.mock.calls[1]![2].data_epoch).toBe(2)
  expect(mark.mock.calls[1]![2].command_id).not.toBe(mark.mock.calls[0]![2].command_id)
})

test('the "Ghi chú mới" header entry opens the Notes workspace with a new editor in the default notebook', async () => {
  const defaultNotebook: notebooksApi.Notebook = {
    id: 'nb-default-1',
    name: 'Ghi chú nhanh',
    is_default: true,
    row_version: 1,
    note_count: 0,
    created_at: '2026-11-01T08:00:00Z',
    updated_at: '2026-11-01T08:00:00Z',
  }
  const otherNotebook: notebooksApi.Notebook = {
    id: 'nb-other-2',
    name: 'Vở công việc',
    is_default: false,
    row_version: 1,
    note_count: 0,
    created_at: '2026-11-02T08:00:00Z',
    updated_at: '2026-11-02T08:00:00Z',
  }
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [otherNotebook, defaultNotebook],
  })
  vi.spyOn(notesApi, 'getNotebookNotes').mockResolvedValue({ notes: [] })
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })

  const router = createTestRouter()
  await router.push('/today')

  const AppWrapper = {
    template: '<router-view />',
  }

  const wrapper = mount(AppWrapper, {
    attachTo: document.body,
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  const newNoteButton = wrapper.get('[data-testid="today-new-note-button"]')
  expect(newNoteButton.text()).toContain('Ghi chú mới')

  await newNoteButton.trigger('click')
  await flushPromises()

  expect(router.currentRoute.value.path).toBe('/notes')
  expect(router.currentRoute.value.query.new).toBeUndefined()

  expect(wrapper.get('[data-testid="selected-notebook-title"]').text()).toBe('Ghi chú nhanh')
  const bodyInput = wrapper.get('[data-testid="note-body-input"]')
  expect(bodyInput.element).toBeDefined()
  expect(document.activeElement).toBe(bodyInput.element)

  wrapper.unmount()
})


import { onlineManager, QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import * as accountApi from '../../api/account'
import * as challengesApi from '../../api/challenges'
import ChallengeJournalEditor from '../../components/ChallengeJournalEditor.vue'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import { useJournalDraftsStore } from '../../stores/journalDrafts'
import { useSyncStore } from '../../stores/sync'
import ChallengesView from '../ChallengesView.vue'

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
  }
}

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

const emptyJournal = {
  challenge_id: challenge.id,
  local_date: '2026-09-19',
  journal: null,
  journal_version: 0,
}

function createTestRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/challenges', component: ChallengesView },
      { path: '/challenges/:id', component: ChallengesView },
    ],
  })
}

async function mountChallengeDetail() {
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
  return wrapper
}

async function mountJournalEditor(challengeId = challenge.id, localDate = '2026-09-19') {
  const wrapper = mount(ChallengeJournalEditor, {
    props: { challengeId, localDate },
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })

  await flushPromises()
  return wrapper
}

beforeEach(() => {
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
  auth.status = 'authenticated'
  auth.generation = 1
  auth.owner = { id: 42, name: 'Owner', email: 'owner@example.test' }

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

  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [challenge].map(listItem) })
  vi.spyOn(challengesApi, 'getChallengeJournal').mockImplementation(async (challengeId, localDate) => ({
    journal: { ...emptyJournal, challenge_id: challengeId, local_date: localDate },
  }))
  vi.spyOn(challengesApi, 'getChallengeWeekDays').mockImplementation(async () => historyWeek())
})

afterEach(() => {
  onlineManager.setOnline(true)
})

test('Story 7.12 AC-1: a journal opened offline says so instead of a blank or empty panel, and loads when the network is back', async () => {
  onlineManager.setOnline(false)
  const wrapper = await mountJournalEditor()

  expect(challengesApi.getChallengeJournal).not.toHaveBeenCalled()
  expect(wrapper.get('[data-testid="journal-offline"]').text())
    .toBe('Đang mất mạng. Nhật ký sẽ được tải khi có mạng lại.')
  expect(wrapper.find('#journal-form').exists()).toBe(false)
  expect(wrapper.find('#journal-empty-state').exists()).toBe(false)

  onlineManager.setOnline(true)
  await flushPromises()
  expect(wrapper.find('[data-testid="journal-offline"]').exists()).toBe(false)
  expect(wrapper.get('#journal-empty-state').text()).toContain('Chưa có nhật ký')
})

test('Story 7.12 AC-1: a draft kept in memory stays editable offline without its journal loaded', async () => {
  onlineManager.setOnline(false)
  const drafts = useJournalDraftsStore()
  drafts.hydrate({ ...emptyJournal, journal: 'đã lưu', journal_version: 1 })
  drafts.setDraftText(challenge.id, '2026-09-19', 'chưa lưu')
  const wrapper = await mountJournalEditor()

  expect(wrapper.find('[data-testid="journal-offline"]').exists()).toBe(false)
  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('chưa lưu')
})

test('renders an optional account-day journal editor for the selected challenge', async () => {
  const getJournalSpy = vi.mocked(challengesApi.getChallengeJournal)

  const wrapper = await mountChallengeDetail()

  expect(getJournalSpy).toHaveBeenCalledWith(challenge.id, '2026-09-19')
  expect(wrapper.get('#challenge-journal').text()).toContain('Nhật ký (tùy chọn)')
  expect(wrapper.get('#journal-editor').attributes('aria-label')).toContain('2026-09-19')
  expect(wrapper.get('#journal-save-btn').text()).toContain('Lưu nhật ký')
  expect(wrapper.get('#journal-empty-state').text()).toContain('Chưa có nhật ký')
})

test('selecting a history day opens the journal editor for that day and keeps each day draft', async () => {
  const getJournalSpy = vi.mocked(challengesApi.getChallengeJournal)
  const wrapper = await mountChallengeDetail()

  expect(wrapper.get('#challenge-week-history').text()).toContain('Lịch sử tuần')
  await wrapper.get('#journal-editor').setValue('draft for today')

  await wrapper.get('[data-testid="history-day-2026-09-17"]').trigger('click')
  await flushPromises()

  expect(getJournalSpy).toHaveBeenCalledWith(challenge.id, '2026-09-17')
  expect(wrapper.get('#challenge-journal-date').text()).toBe('Ngày ghi nhật ký: 2026-09-17')
  expect(wrapper.get('#journal-editor').attributes('aria-label')).toBe('Nhật ký ngày 2026-09-17')
  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('')

  // A day outside the challenge window has no journal editor.
  await wrapper.get('[data-testid="history-day-2026-09-15"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('#challenge-journal').exists()).toBe(false)

  await wrapper.get('[data-testid="history-day-2026-09-19"]').trigger('click')
  await flushPromises()
  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('draft for today')
})

test('a refetch of a journal day that is no longer shown asks for that day', async () => {
  const load = vi.mocked(challengesApi.getChallengeJournal)
  const wrapper = await mountJournalEditor()
  await wrapper.setProps({ localDate: '2026-09-18' })
  await flushPromises()
  load.mockClear()

  await queryClient.refetchQueries({ queryKey: ['challenge-journal', challenge.id, '2026-09-19'] })
  expect(load.mock.calls).toEqual([[challenge.id, '2026-09-19']])
  expect(queryClient.getQueryData<challengesApi.JournalReadResult>(['challenge-journal', challenge.id, '2026-09-19'])?.journal.local_date)
    .toBe('2026-09-19')
})

test('loads existing journal text and saves it with the typed journal version only', async () => {
  const existingJournal = {
    ...emptyJournal,
    journal: 'Tập trung tốt hơn sau khi đi bộ.',
    journal_version: 4,
  }
  vi.mocked(challengesApi.getChallengeJournal).mockResolvedValue({ journal: existingJournal })
  const saveSpy = vi.spyOn(challengesApi, 'saveChallengeJournal').mockResolvedValue({
    journal: { ...existingJournal, journal: 'Bản cập nhật trong ngày.', journal_version: 5 },
    account_revision: 2,
    data_epoch: 1,
  })

  const wrapper = await mountChallengeDetail()

  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe(existingJournal.journal)
  await wrapper.get('#journal-editor').setValue('Bản cập nhật trong ngày.')
  await wrapper.get('#journal-form').trigger('submit.prevent')
  await flushPromises()

  expect(saveSpy).toHaveBeenCalledWith(
    challenge.id,
    '2026-09-19',
    expect.objectContaining({
      command_id: expect.any(String),
      data_epoch: 1,
      base_version: 4,
      journal: 'Bản cập nhật trong ngày.',
    }),
  )
  const payload = saveSpy.mock.calls[0]?.[2]
  expect(payload).not.toHaveProperty('completion')
  expect(payload).not.toHaveProperty('is_done')
  expect(wrapper.get('#journal-save-status').text()).toContain('Đã lưu nhật ký')
})

test('a restore shows the old unsaved journal read-only with copy and discard, keeps the restored text and sends nothing', async () => {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  const saved = { ...emptyJournal, journal: 'Nhật ký đã lưu', journal_version: 3 }
  vi.mocked(challengesApi.getChallengeJournal).mockResolvedValue({ journal: saved })
  const saveSpy = vi.spyOn(challengesApi, 'saveChallengeJournal')
  const wrapper = await mountJournalEditor()
  const sync = useSyncStore()
  await sync.reconcile(true)

  await wrapper.get('#journal-editor').setValue('Bản nháp chưa lưu của thiết bị cũ')
  expect(wrapper.find('[data-testid="quarantined-draft"]').exists()).toBe(false)

  // Another device restored a backup: new data epoch with its own journal.
  const restored = { ...saved, journal: 'Nhật ký của bản sao lưu', journal_version: 1 }
  vi.mocked(challengesApi.getChallengeJournal).mockResolvedValue({ journal: restored })
  vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({ ...useAccountStore().context!, account_revision: 2, data_epoch: 2 })
  await sync.reconcile(true)
  await flushPromises()

  expect(wrapper.get('[data-testid="quarantined-draft-text"]').text()).toBe('Bản nháp chưa lưu của thiết bị cũ')
  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('Nhật ký của bản sao lưu')

  await wrapper.get('[data-testid="quarantined-draft-copy"]').trigger('click')
  await flushPromises()
  expect(writeText).toHaveBeenCalledWith('Bản nháp chưa lưu của thiết bị cũ')

  await wrapper.get('[data-testid="quarantined-draft-discard"]').trigger('click')
  expect(wrapper.find('[data-testid="quarantined-draft"]').exists()).toBe(false)
  expect(useJournalDraftsStore().getQuarantined(challenge.id, '2026-09-19')).toEqual([])
  expect(saveSpy).not.toHaveBeenCalled()
  Reflect.deleteProperty(navigator, 'clipboard')
})

test('Story 7.11: "Bỏ thay đổi chưa lưu" returns to the newest saved journal and sends nothing', async () => {
  const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
  vi.mocked(challengesApi.getChallengeJournal).mockResolvedValue({ journal: { ...emptyJournal, journal: 'Đã lưu', journal_version: 1 } })
  const wrapper = await mountJournalEditor()
  const text = () => (wrapper.get('#journal-editor').element as HTMLTextAreaElement).value
  expect(wrapper.find('#journal-discard-btn').exists()).toBe(false)
  await wrapper.get('#journal-editor').setValue('Đang gõ dở')

  // A newer version arrived meanwhile; the draft kept its own base.
  vi.mocked(challengesApi.getChallengeJournal).mockResolvedValue({ journal: { ...emptyJournal, journal: 'Mới hơn', journal_version: 2 } })
  await queryClient.refetchQueries({ queryKey: ['challenge-journal'] })
  await flushPromises()
  expect(text()).toBe('Đang gõ dở')

  await wrapper.get('#journal-discard-btn').trigger('click')
  await flushPromises()

  expect(text()).toBe('Mới hơn')
  expect(wrapper.find('#journal-discard-btn').exists()).toBe(false)
  expect(wrapper.find('#journal-save-status').exists()).toBe(false)
  expect(useJournalDraftsStore().hasUnsavedDrafts()).toBe(false)
  expect(save).not.toHaveBeenCalled()
})

test('the journal save is disabled while the restore lock holds writes', async () => {
  const wrapper = await mountJournalEditor()

  useAccountStore().context = { ...useAccountStore().context!, write_state: 'locked_for_import' }
  await flushPromises()

  expect(wrapper.get('#journal-save-btn').attributes('disabled')).toBeDefined()
})

test('rejects whitespace-only journal text without sending a mutation', async () => {
  const saveSpy = vi.spyOn(challengesApi, 'saveChallengeJournal')
  const wrapper = await mountChallengeDetail()

  await wrapper.get('#journal-editor').setValue(' \n  ')
  await wrapper.get('#journal-form').trigger('submit.prevent')
  await flushPromises()

  expect(wrapper.get('#journal-error').text()).toContain('không được để trống')
  expect(saveSpy).not.toHaveBeenCalled()
  expect(wrapper.find('#journal-save-status').text()).not.toContain('Đã lưu nhật ký')
})

test('preserves both journal versions until the owner explicitly confirms the server choice', async () => {
  const serverSnapshot = {
    ...emptyJournal,
    journal: 'Nội dung đã lưu trên thiết bị khác.',
    journal_version: 2,
  }
  const saveSpy = vi.spyOn(challengesApi, 'saveChallengeJournal')
    .mockRejectedValueOnce(new challengesApi.ChallengeApiError(
      'Xung đột phiên bản.',
      409,
      {
        message: 'Xung đột phiên bản.',
        code: 'version_conflict',
        resource_id: challenge.id,
        current_version: 2,
        current_snapshot: serverSnapshot,
      },
    ))
    .mockResolvedValueOnce({ journal: serverSnapshot, account_revision: 2, data_epoch: 1 })
  const wrapper = await mountChallengeDetail()

  await wrapper.get('#journal-editor').setValue('Bản nháp chưa gửi của tôi.')
  await wrapper.get('#journal-form').trigger('submit.prevent')
  await flushPromises()

  expect(saveSpy).toHaveBeenCalledTimes(1)
  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('Bản nháp chưa gửi của tôi.')
  expect(wrapper.get('#journal-conflict-alert').text()).not.toContain('Nội dung đã lưu trên thiết bị khác.')
  expect(wrapper.get('#journal-conflict-alert').text()).toContain('Bản đang nhập vẫn được giữ nguyên')
  expect(wrapper.get('#journal-save-status').text()).toBe('Chưa lưu thay đổi.')
  expect(wrapper.get('#journal-save-btn').attributes('disabled')).toBeDefined()

  await wrapper.get('#journal-conflict-open').trigger('click')
  const dialog = wrapper.get('#content-conflict-dialog')
  expect(dialog.text()).toContain('Bản nháp chưa gửi của tôi.')
  expect(dialog.text()).toContain('Nội dung đã lưu trên thiết bị khác.')
  expect(wrapper.findAll('#content-conflict-dialog input:checked')).toHaveLength(0)

  await wrapper.get('#conflict-server').setValue()
  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('Bản nháp chưa gửi của tôi.')
  await wrapper.get('#content-conflict-confirm').trigger('click')
  await flushPromises()

  expect(saveSpy).toHaveBeenCalledTimes(2)
  expect(saveSpy.mock.calls[1]?.[2]).toMatchObject({
    base_version: 2,
    journal: 'Nội dung đã lưu trên thiết bị khác.',
  })
  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('Nội dung đã lưu trên thiết bị khác.')
  expect(wrapper.find('#journal-conflict-alert').exists()).toBe(false)
  expect(wrapper.find('#content-conflict-dialog').attributes('open')).toBeUndefined()
})

test('keeps the editor editable while saving and does not mark an older ACK as saved', async () => {
  let resolveSave!: (result: challengesApi.JournalMutationResult) => void
  const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
  save
    .mockImplementationOnce(() => new Promise((resolve) => {
      resolveSave = resolve
    }))
    .mockResolvedValueOnce({
      journal: { ...emptyJournal, journal: 'revision two', journal_version: 2 },
      account_revision: 3,
      data_epoch: 1,
    })
  const wrapper = await mountJournalEditor()

  await wrapper.get('#journal-editor').setValue('revision one')
  await wrapper.get('#journal-form').trigger('submit.prevent')
  await vi.waitFor(() => expect(challengesApi.saveChallengeJournal).toHaveBeenCalledOnce())

  expect(wrapper.get('#journal-editor').attributes('disabled')).toBeUndefined()
  expect(wrapper.get('#journal-save-status').text()).toContain('Đang lưu')

  await wrapper.get('#journal-editor').setValue('revision two')
  resolveSave({
    journal: { ...emptyJournal, journal: 'revision one', journal_version: 1 },
    account_revision: 2,
    data_epoch: 1,
  })
  await flushPromises()

  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('revision two')
  expect(wrapper.get('#journal-save-status').text()).toContain('Chưa lưu thay đổi')
  expect(wrapper.get('#journal-save-status').text()).not.toContain('Đã lưu nhật ký')

  await wrapper.get('#journal-form').trigger('submit.prevent')
  await flushPromises()
  expect(save).toHaveBeenCalledTimes(2)
  expect(wrapper.get('#journal-save-status').text()).toContain('Đã lưu nhật ký')
})

test('retains resource drafts across challenge changes and editor remounts', async () => {
  const wrapper = await mountJournalEditor()
  await wrapper.get('#journal-editor').setValue('draft for A')

  await wrapper.setProps({ challengeId: 'challenge-b', localDate: '2026-09-20' })
  await flushPromises()
  await wrapper.get('#journal-editor').setValue('draft for B')

  await wrapper.setProps({ challengeId: challenge.id, localDate: '2026-09-19' })
  await flushPromises()
  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('draft for A')
  wrapper.unmount()

  const remounted = await mountJournalEditor()
  expect((remounted.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('draft for A')
  remounted.unmount()
})

test('shows a stored draft while the remounted editor is still loading its server snapshot', async () => {
  const drafts = useJournalDraftsStore()
  drafts.hydrate(emptyJournal)
  drafts.setDraftText(challenge.id, '2026-09-19', 'draft survives pending GET')
  vi.mocked(challengesApi.getChallengeJournal).mockReturnValue(new Promise(() => undefined))

  const wrapper = await mountJournalEditor()

  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('draft survives pending GET')
  wrapper.unmount()
})

test('does not let a journal refetch replace dirty text or its acknowledged base version', async () => {
  vi.spyOn(challengesApi, 'saveChallengeJournal').mockResolvedValue({
    journal: { ...emptyJournal, journal: 'local draft', journal_version: 1 },
    account_revision: 2,
    data_epoch: 1,
  })
  const wrapper = await mountJournalEditor()
  await wrapper.get('#journal-editor').setValue('local draft')

  queryClient.setQueryData(['challenge-journal', challenge.id, '2026-09-19'], {
    journal: { ...emptyJournal, journal: 'new server snapshot', journal_version: 8 },
  })
  await flushPromises()

  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('local draft')
  await wrapper.get('#journal-form').trigger('submit.prevent')
  await flushPromises()

  expect(challengesApi.saveChallengeJournal).toHaveBeenCalledWith(
    challenge.id,
    '2026-09-19',
    expect.objectContaining({ base_version: 0, journal: 'local draft' }),
  )
})

test('an ACK for challenge A does not change the active challenge B draft', async () => {
  let resolveSave!: (result: challengesApi.JournalMutationResult) => void
  vi.spyOn(challengesApi, 'saveChallengeJournal').mockReturnValue(new Promise((resolve) => {
    resolveSave = resolve
  }))
  const wrapper = await mountJournalEditor()

  await wrapper.get('#journal-editor').setValue('draft A')
  await wrapper.get('#journal-form').trigger('submit.prevent')
  await vi.waitFor(() => expect(challengesApi.saveChallengeJournal).toHaveBeenCalledOnce())
  await wrapper.setProps({ challengeId: 'challenge-b' })
  await flushPromises()
  await wrapper.get('#journal-editor').setValue('draft B')

  resolveSave({
    journal: { ...emptyJournal, journal: 'draft A', journal_version: 1 },
    account_revision: 2,
    data_epoch: 1,
  })
  await flushPromises()

  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('draft B')
  // The acknowledgement of A leaves the unsaved label of B alone.
  expect(wrapper.get('[role="status"]').text()).toBe('Chưa lưu thay đổi.')
})

test('keeps a network-failed draft and offers an explicit retry of the same command', async () => {
  const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
  save
    .mockRejectedValueOnce(new TypeError('network timeout'))
    .mockResolvedValueOnce({
      journal: { ...emptyJournal, journal: 'retry me', journal_version: 1 },
      account_revision: 2,
      data_epoch: 1,
    })
  const wrapper = await mountJournalEditor()

  await wrapper.get('#journal-editor').setValue('retry me')
  await wrapper.get('#journal-form').trigger('submit.prevent')
  await flushPromises()

  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('retry me')
  expect(wrapper.get('#journal-save-error').text()).toContain('Chưa xác định được kết quả lưu')
  expect(wrapper.get('#journal-save-btn').text()).toContain('Thử lại')

  const firstRequest = save.mock.calls[0]
  await wrapper.get('#journal-form').trigger('submit.prevent')
  await flushPromises()

  expect(save).toHaveBeenCalledTimes(2)
  expect(save.mock.calls[1]).toEqual(firstRequest)
  expect(wrapper.get('[role="status"]').text()).toContain('Đã lưu nhật ký')
})

test('Story 7.16 AC-1: a journal refused with a 404 shows a Vietnamese reason, not the server text', async () => {
  vi.spyOn(challengesApi, 'saveChallengeJournal')
    .mockRejectedValue(new challengesApi.ChallengeApiError('Challenge not found', 404))
  const wrapper = await mountJournalEditor()
  await wrapper.get('#journal-editor').setValue('giữ lại')
  await wrapper.get('#journal-form').trigger('submit.prevent')
  await flushPromises()

  expect(wrapper.get('#journal-save-error').text()).toContain('Challenge này không còn tồn tại')
  expect(wrapper.text()).not.toContain('not found')
  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('giữ lại')
})

test.each([
  [419, 'Phiên bảo mật đã hết hạn'],
  [429, 'Quá nhiều yêu cầu'],
])('Story 7.13: the save button sends the journal again after a %i without an edit', async (status, reason) => {
  const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
    .mockRejectedValueOnce(new challengesApi.ChallengeApiError('Refused', status))
    .mockResolvedValueOnce({
      journal: { ...emptyJournal, journal: 'giữ lại', journal_version: 1 },
      account_revision: 2,
      data_epoch: 1,
    })
  const wrapper = await mountJournalEditor()
  await wrapper.get('#journal-editor').setValue('giữ lại')
  await wrapper.get('#journal-form').trigger('submit.prevent')
  await flushPromises()

  expect((wrapper.get('#journal-editor').element as HTMLTextAreaElement).value).toBe('giữ lại')
  expect(wrapper.get('#journal-save-error').text()).toContain(reason)
  expect(wrapper.get('#journal-save-btn').text()).toBe('Thử lại')
  expect(wrapper.get('#journal-save-btn').attributes('disabled')).toBeUndefined()

  await wrapper.get('#journal-form').trigger('submit.prevent')
  await flushPromises()

  expect(save).toHaveBeenCalledTimes(2)
  expect(save.mock.calls[1]?.[2].command_id).not.toBe(save.mock.calls[0]?.[2].command_id)
  expect(wrapper.find('#journal-save-error').exists()).toBe(false)
  expect(wrapper.get('[role="status"]').text()).toContain('Đã lưu nhật ký')
})

test('keeps journal Saved when challenge query convergence fails after a committed ACK', async () => {
  const sync = useSyncStore()
  let rejectInvalidation!: (error: Error) => void
  vi.spyOn(queryClient, 'invalidateQueries').mockReturnValue(new Promise((_, reject) => {
    rejectInvalidation = reject
  }))
  vi.spyOn(challengesApi, 'saveChallengeJournal').mockResolvedValue({
    journal: { ...emptyJournal, journal: 'committed journal', journal_version: 1 },
    account_revision: 2,
    data_epoch: 1,
  })
  const wrapper = await mountJournalEditor()

  await wrapper.get('#journal-editor').setValue('committed journal')
  await wrapper.get('#journal-form').trigger('submit.prevent')
  await flushPromises()

  expect(wrapper.get('[role="status"]').text()).toContain('Đã lưu nhật ký')
  rejectInvalidation(new Error('challenge refetch failed'))
  await vi.waitFor(() => expect(sync.syncStatus).toBe('error'))
  expect(sync.syncStatus).toBe('error')
  expect(sync.syncError).toContain('đồng bộ danh sách challenge')

  await wrapper.get('#journal-editor').setValue('new edit')
  expect(wrapper.get('[role="status"]').text()).toContain('Chưa lưu thay đổi')
  expect(wrapper.get('[role="status"]').text()).not.toContain('Đã lưu nhật ký')
})

// Story 7.2: text being composed with an IME reaches the draft, and unsaved text is labelled.

/** Puts text into the journal as an IME does while the word is still being composed: no compositionend. */
async function composeJournal(wrapper: Awaited<ReturnType<typeof mountJournalEditor>>, text: string) {
  const field = wrapper.get<HTMLTextAreaElement>('#journal-editor')
  await field.trigger('compositionstart')
  field.element.value = text
  await field.trigger('input')
  return field
}

test('journal text composed without compositionend reaches the draft, is saved in full and is not reported saved before that', async () => {
  const save = vi.spyOn(challengesApi, 'saveChallengeJournal').mockResolvedValue({
    journal: { ...emptyJournal, journal: 'đang ghép', journal_version: 1 },
    account_revision: 2,
    data_epoch: 1,
  })
  const wrapper = await mountJournalEditor()

  const field = await composeJournal(wrapper, 'đang ghép')
  expect(useJournalDraftsStore().getDraft(challenge.id, '2026-09-19')?.text).toBe('đang ghép')
  expect(wrapper.get('#journal-save-status').text()).toBe('Chưa lưu thay đổi.')

  await wrapper.get('#journal-form').trigger('submit.prevent')
  await flushPromises()
  expect(save.mock.calls[0]?.[2]).toMatchObject({ journal: 'đang ghép' })

  await field.trigger('compositionend')
  expect(wrapper.get('#journal-save-status').text()).toBe('Đã lưu nhật ký.')
  expect(save).toHaveBeenCalledTimes(1)
})

test('a newer journal arriving while a word is composed on a clean draft keeps the text and the old base version', async () => {
  const remote = { ...emptyJournal, journal: 'Bản từ thiết bị khác', journal_version: 8 }
  const save = vi.spyOn(challengesApi, 'saveChallengeJournal').mockRejectedValue(
    new challengesApi.ChallengeApiError('Xung đột phiên bản.', 409, {
      message: 'Xung đột phiên bản.',
      code: 'version_conflict',
      resource_id: challenge.id,
      current_version: 8,
      current_snapshot: remote,
    }),
  )
  const wrapper = await mountJournalEditor()

  const field = await composeJournal(wrapper, 'đang ghép')
  queryClient.setQueryData(['challenge-journal', challenge.id, '2026-09-19'], { journal: remote })
  await flushPromises()
  expect(field.element.value).toBe('đang ghép')

  await wrapper.get('#journal-form').trigger('submit.prevent')
  await flushPromises()

  expect(save.mock.calls[0]?.[2]).toMatchObject({ base_version: 0, journal: 'đang ghép' })
  expect(field.element.value).toBe('đang ghép')
  await wrapper.get('#journal-conflict-open').trigger('click')
  expect(wrapper.get('#content-conflict-dialog').text()).toContain('Bản từ thiết bị khác')
})

test('an unsaved journal is labelled before the first save, after a new edit and after leaving and returning', async () => {
  vi.spyOn(challengesApi, 'saveChallengeJournal').mockResolvedValue({
    journal: { ...emptyJournal, journal: 'lần đầu', journal_version: 1 },
    account_revision: 2,
    data_epoch: 1,
  })
  const wrapper = await mountJournalEditor()
  const expectUnsaved = (view: typeof wrapper) => {
    const label = view.get('#journal-save-status')
    expect(label.text()).toBe('Chưa lưu thay đổi.')
    expect(label.classes().join(' ')).not.toContain('emerald')
  }

  expect(wrapper.find('#journal-save-status').exists()).toBe(false)
  await wrapper.get('#journal-editor').setValue('lần đầu')
  expectUnsaved(wrapper)

  await wrapper.get('#journal-form').trigger('submit.prevent')
  await flushPromises()
  expect(wrapper.get('#journal-save-status').classes()).toContain('text-emerald-800')

  await wrapper.get('#journal-editor').setValue('sửa tiếp')
  expectUnsaved(wrapper)

  await wrapper.setProps({ localDate: '2026-09-18' })
  await flushPromises()
  expect(wrapper.find('#journal-save-status').exists()).toBe(false)
  await wrapper.setProps({ localDate: '2026-09-19' })
  await flushPromises()
  expectUnsaved(wrapper)

  wrapper.unmount()
  const remounted = await mountJournalEditor()
  expectUnsaved(remounted)
  remounted.unmount()
})

test('the journal field stays in place while the session is checked again', async () => {
  const wrapper = await mountJournalEditor()
  const field = wrapper.get('textarea')
  await field.setValue('Đang gõ')

  useAuthStore().status = 'loading'
  await flushPromises()

  expect(wrapper.get('textarea').element).toBe(field.element)
  expect(field.element.value).toBe('Đang gõ')
  expect(wrapper.text()).not.toContain('Phiên làm việc chưa được xác thực')
  wrapper.unmount()
})

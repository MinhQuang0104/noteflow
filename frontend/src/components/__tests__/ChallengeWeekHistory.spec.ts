import { onlineManager, QueryClient, QueryObserver, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { h } from 'vue'

import * as challengesApi from '../../api/challenges'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import { useCompletionConflictsStore } from '../../stores/completionConflicts'
import { useJournalDraftsStore } from '../../stores/journalDrafts'
import { EPOCH_RESULT_DROPPED_MESSAGE, useSyncStore } from '../../stores/sync'
import ChallengeWeekHistory from '../ChallengeWeekHistory.vue'

const challengeId = 'c1111111-2026-4444-9999-000000000001'
const challengeName = 'Đọc sách 30 phút'

type WeekDay = challengesApi.ChallengeWeekDay

function day(local_date: string, overrides: Partial<WeekDay> = {}): WeekDay {
  return {
    local_date,
    is_done: false,
    completion_version: 0,
    has_journal: false,
    editable: true,
    not_editable_reason: null,
    ...overrides,
  }
}

// Start date 2026-09-16, account-today 2026-09-19.
function currentWeek(evaluationOverrides: Partial<challengesApi.WeekEvaluation> = {}): challengesApi.ChallengeWeekDaysResult {
  return {
    week: { start_date: '2026-09-14', end_date: '2026-09-20', has_previous: false, has_next: false },
    days: [
      day('2026-09-14', { editable: false, not_editable_reason: 'before_start' }),
      day('2026-09-15', { editable: false, not_editable_reason: 'before_start' }),
      day('2026-09-16', { is_done: true, completion_version: 1, has_journal: true }),
      day('2026-09-17'),
      day('2026-09-18', { is_done: true, completion_version: 2 }),
      day('2026-09-19', { has_journal: true }),
      day('2026-09-20', { editable: false, not_editable_reason: 'future' }),
    ],
    evaluation: {
      done_days: 2,
      target_days: 3,
      status: 'in_progress',
      ...evaluationOverrides,
    },
  }
}

function weekStarting(
  start: string,
  has_previous: boolean,
  has_next: boolean,
  evaluation?: challengesApi.WeekEvaluation,
): challengesApi.ChallengeWeekDaysResult {
  const dates = Array.from({ length: 7 }, (_, index) => {
    const value = new Date(`${start}T00:00:00Z`)
    value.setUTCDate(value.getUTCDate() + index)
    return value.toISOString().slice(0, 10)
  })
  return {
    week: { start_date: dates[0]!, end_date: dates[6]!, has_previous, has_next },
    days: dates.map(date => day(date)),
    evaluation: evaluation ?? { done_days: 0, target_days: 3, status: 'in_progress' },
  }
}

function ack(local_date: string, is_done: boolean, completion_version: number): challengesApi.CompletionMutationResult {
  return {
    completion: { challenge_id: challengeId, local_date, is_done, completion_version },
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: is_done ? 3 : 1, target_days: 3 },
    account_revision: 5,
    data_epoch: 1,
  }
}

let queryClient: QueryClient
let wrapper: VueWrapper | null = null
// The fake server's stored week: every read returns it, every acknowledged change updates it.
let serverWeek: challengesApi.ChallengeWeekDaysResult

function stored(result: challengesApi.CompletionMutationResult): challengesApi.CompletionMutationResult {
  serverWeek.days = serverWeek.days.map(d => d.local_date === result.completion.local_date
    ? { ...d, is_done: result.completion.is_done, completion_version: result.completion.completion_version }
    : d)
  if (serverWeek.evaluation) {
    const doneDays = result.week_progress.done_days
    const targetDays = result.week_progress.target_days
    serverWeek.evaluation = {
      done_days: doneDays,
      target_days: targetDays,
      status: doneDays >= targetDays ? 'met' : 'in_progress',
    }
  }
  return result
}

beforeEach(() => {
  setActivePinia(createPinia())
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.restoreAllMocks()

  const auth = useAuthStore()
  auth.owner = { id: 1, name: 'NoteFlow Owner', email: 'owner@example.test' }
  auth.status = 'authenticated'
  auth.generation = 1

  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })

  useSyncStore().setQueryClient(queryClient)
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

  serverWeek = currentWeek()
  vi.spyOn(challengesApi, 'getChallengeWeekDays').mockImplementation(async () => structuredClone(serverWeek))
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  onlineManager.setOnline(true)
})

async function mountHistory() {
  wrapper = mount(ChallengeWeekHistory, {
    attachTo: document.body,
    props: { challengeId, challengeName, accountDate: '2026-09-19', initialWeekStart: '2026-09-14' },
    slots: { journal: ({ date }: { date: string }) => h('p', { id: 'slot-journal' }, `journal ${date}`) },
    global: { plugins: [[VueQueryPlugin, { queryClient }]] },
  })
  await flushPromises()
  return wrapper
}

function dayButton(w: VueWrapper, date: string) {
  return w.get(`[data-testid="history-day-${date}"]`)
}

async function select(w: VueWrapper, date: string) {
  await dayButton(w, date).trigger('click')
  await flushPromises()
}

test('Story 7.11: an unsaved journal of a day that no longer accepts writes is read-only text that can be discarded', async () => {
  const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
  const drafts = useJournalDraftsStore()
  drafts.hydrate({ challenge_id: challengeId, local_date: '2026-09-19', journal: 'đã lưu', journal_version: 1 })
  drafts.setDraftText(challengeId, '2026-09-19', 'chưa lưu trước khi lưu trữ')
  const w = await mountHistory()
  expect(w.find('[data-testid="quarantined-draft"]').exists()).toBe(false)

  // Another device archived the challenge the day before.
  serverWeek.days = serverWeek.days.map((d) => d.local_date === '2026-09-19'
    ? { ...d, editable: false, not_editable_reason: 'after_archive' as const }
    : d)
  await queryClient.refetchQueries({ queryKey: ['challenges'] })
  await flushPromises()

  expect(w.find('#slot-journal').exists()).toBe(false)
  expect(w.get('[data-testid="quarantined-draft-text"]').text()).toBe('chưa lưu trước khi lưu trữ')
  expect(w.get('[data-testid="quarantined-draft-message"]').text()).toContain('không còn nhận thay đổi')

  await w.get('[data-testid="quarantined-draft-discard"]').trigger('click')
  expect(w.find('[data-testid="quarantined-draft"]').exists()).toBe(false)
  expect(drafts.hasUnsavedDrafts()).toBe(false)
  expect(save).not.toHaveBeenCalled()
})

test('shows seven labelled day buttons that distinguish today, Done, journal and not editable with a readable reason', async () => {
  const w = await mountHistory()

  expect(challengesApi.getChallengeWeekDays).toHaveBeenCalledWith(challengeId, '2026-09-14')
  const buttons = w.findAll('[data-testid^="history-day-"]')
  expect(buttons).toHaveLength(7)
  expect(dayButton(w, '2026-09-14').attributes('aria-label'))
    .toBe('Thứ Hai 2026-09-14, chưa Done, không thể chỉnh sửa: Trước ngày bắt đầu challenge nên không thể ghi Done.')
  expect(dayButton(w, '2026-09-16').attributes('aria-label')).toBe('Thứ Tư 2026-09-16, đã Done, có nhật ký')
  expect(dayButton(w, '2026-09-17').attributes('aria-label')).toBe('Thứ Năm 2026-09-17, chưa Done')
  expect(dayButton(w, '2026-09-19').attributes('aria-label')).toBe('Thứ Bảy 2026-09-19, hôm nay, chưa Done, có nhật ký')
  expect(dayButton(w, '2026-09-20').attributes('aria-label'))
    .toBe('Chủ Nhật 2026-09-20, chưa Done, không thể chỉnh sửa: Ngày trong tương lai nên chưa thể ghi Done.')

  // Today is selected first and shows its journal editor.
  expect(dayButton(w, '2026-09-19').attributes('aria-pressed')).toBe('true')
  expect(w.get('#slot-journal').text()).toBe('journal 2026-09-19')
})

test('a not editable day offers no action and no journal, only its reason', async () => {
  const w = await mountHistory()

  await select(w, '2026-09-15')
  expect(w.find('#history-action-btn').exists()).toBe(false)
  expect(w.find('#slot-journal').exists()).toBe(false)
  expect(w.get('#history-not-editable-reason').text()).toBe('Trước ngày bắt đầu challenge nên không thể ghi Done.')

  await select(w, '2026-09-20')
  expect(w.find('#history-action-btn').exists()).toBe(false)
  expect(w.get('#history-not-editable-reason').text()).toBe('Ngày trong tương lai nên chưa thể ghi Done.')
})

test('previous and next navigation follow has_previous and has_next', async () => {
  vi.mocked(challengesApi.getChallengeWeekDays).mockImplementation(async (_id, start) => {
    if (start === '2026-09-14') return weekStarting('2026-09-14', true, false)
    if (start === '2026-09-07') return weekStarting('2026-09-07', false, true)
    throw new Error(`unexpected week ${start}`)
  })
  const w = await mountHistory()

  expect(w.get('#week-history-previous').attributes('disabled')).toBeUndefined()
  expect(w.get('#week-history-next').attributes('disabled')).toBeDefined()

  await w.get('#week-history-previous').trigger('click')
  await flushPromises()
  expect(challengesApi.getChallengeWeekDays).toHaveBeenLastCalledWith(challengeId, '2026-09-07')
  expect(w.get('#week-history-range').text()).toBe('2026-09-07 – 2026-09-13')
  expect(w.get('#week-history-previous').attributes('disabled')).toBeDefined()
  expect(w.get('#week-history-next').attributes('disabled')).toBeUndefined()
  // Today is not in this week, so nothing is selected and no journal is offered.
  expect(w.find('#slot-journal').exists()).toBe(false)

  await w.get('#week-history-next').trigger('click')
  await flushPromises()
  expect(w.get('#week-history-range').text()).toBe('2026-09-14 – 2026-09-20')
  expect(challengesApi.getChallengeWeekDays).toHaveBeenLastCalledWith(challengeId, '2026-09-14')
  expect(w.get('#week-history-next').attributes('disabled')).toBeDefined()
  expect(w.get('#slot-journal').text()).toBe('journal 2026-09-19')
})

test('"Đánh dấu Done" sends one completion with the day\'s version and shows Done only after the acknowledgement', async () => {
  let resolveAck!: (value: challengesApi.CompletionMutationResult) => void
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockReturnValue(new Promise((resolve) => {
    resolveAck = resolve
  }))
  const w = await mountHistory()

  await select(w, '2026-09-17')
  expect(w.get('#slot-journal').text()).toBe('journal 2026-09-17')
  const action = w.get('#history-action-btn')
  expect(action.text()).toBe('Đánh dấu Done')

  await action.trigger('click')
  await action.trigger('click')
  await flushPromises()

  expect(mark).toHaveBeenCalledTimes(1)
  expect(mark).toHaveBeenCalledWith(challengeId, '2026-09-17', {
    command_id: expect.any(String),
    data_epoch: 1,
    is_done: true,
    base_completion_version: 0,
  })
  expect(w.find('[role="dialog"]').exists()).toBe(false)
  expect(w.get('#history-selected-state').text()).toBe('Chưa Done')
  expect(w.get('#history-action-btn').text()).toBe('Đang lưu…')
  expect(w.get('#history-action-btn').attributes('aria-busy')).toBe('true')

  resolveAck(stored(ack('2026-09-17', true, 1)))
  await flushPromises()

  expect(w.get('#history-selected-state').text()).toBe('Đã Done')
  expect(dayButton(w, '2026-09-17').attributes('aria-label')).toContain('đã Done')
  expect(w.get('#history-save-status').text()).toBe('Đã lưu Done cho ngày này.')
  expect(w.get('#history-action-btn').text()).toBe('Bỏ Done')
})

test('"Bỏ Done" asks for confirmation naming the challenge and day; cancel sends nothing and returns focus', async () => {
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion')
  const w = await mountHistory()

  await select(w, '2026-09-16')
  const action = w.get('#history-action-btn')
  expect(action.text()).toBe('Bỏ Done')
  ;(action.element as HTMLButtonElement).focus()
  await action.trigger('click')
  await flushPromises()

  const dialog = w.get('[role="dialog"]')
  expect(dialog.attributes('aria-modal')).toBe('true')
  expect(dialog.get('#history-undo-description').text()).toContain(`“${challengeName}”`)
  expect(dialog.get('#history-undo-description').text()).toContain('2026-09-16')
  expect(dialog.get('#history-undo-description').text()).toContain('Nhật ký của ngày này vẫn được giữ nguyên')
  // The safe action has focus first.
  expect(document.activeElement?.id).toBe('history-undo-cancel')

  await w.get('#history-undo-cancel').trigger('click')
  await flushPromises()

  expect(w.find('[role="dialog"]').exists()).toBe(false)
  expect(mark).not.toHaveBeenCalled()
  expect(document.activeElement?.id).toBe('history-action-btn')

  // Escape also closes without sending.
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()
  await w.get('#history-undo-dialog').trigger('keydown', { key: 'Escape' })
  await flushPromises()
  expect(w.find('[role="dialog"]').exists()).toBe(false)
  expect(mark).not.toHaveBeenCalled()
  expect(document.activeElement?.id).toBe('history-action-btn')
})

test('confirming "Bỏ Done" sends one undo with the day\'s version, keeps the journal and returns focus', async () => {
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockImplementation(async () => stored(ack('2026-09-16', false, 2)))
  const w = await mountHistory()

  await select(w, '2026-09-16')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()
  await w.get('#history-undo-confirm').trigger('click')
  await flushPromises()

  expect(mark).toHaveBeenCalledTimes(1)
  expect(mark).toHaveBeenCalledWith(challengeId, '2026-09-16', {
    command_id: expect.any(String),
    data_epoch: 1,
    is_done: false,
    base_completion_version: 1,
  })
  expect(w.find('[role="dialog"]').exists()).toBe(false)
  expect(document.activeElement?.id).toBe('history-action-btn')
  expect(w.get('#history-selected-state').text()).toBe('Chưa Done')
  expect(w.get('#history-save-status').text()).toBe('Đã bỏ Done. Nhật ký của ngày này vẫn được giữ.')
  expect(dayButton(w, '2026-09-16').attributes('aria-label')).toBe('Thứ Tư 2026-09-16, chưa Done, có nhật ký')
  expect(w.get('#slot-journal').text()).toBe('journal 2026-09-16')
})

test('an acknowledged change updates the shared challenge list projection for Today and the list', async () => {
  vi.spyOn(challengesApi, 'markChallengeCompletion').mockResolvedValue(ack('2026-09-17', true, 1))
  vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue()
  queryClient.setQueryData<challengesApi.ChallengeListResult>(['challenges'], {
    challenges: [{
      id: challengeId,
      name: challengeName,
      description: null,
      start_date: '2026-09-16',
      target_days: 3,
      row_version: 1,
      created_at: '2026-09-16T10:00:00Z',
      updated_at: '2026-09-16T10:00:00Z',
      week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 2, target_days: 3 },
      today: { local_date: '2026-09-19', is_done: false, completion_version: 0 },
    }],
  })
  const w = await mountHistory()

  await select(w, '2026-09-17')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  const list = queryClient.getQueryData<challengesApi.ChallengeListResult>(['challenges'])
  expect(list?.challenges[0]?.week_progress.done_days).toBe(3)
  // A backfilled past day never changes today's state.
  expect(list?.challenges[0]?.today).toEqual({ local_date: '2026-09-19', is_done: false, completion_version: 0 })
  expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['challenges'] }, { throwOnError: true })
})

test('a conflicting backfill on a day keeps latest saved state with warning, dialog resolves with one request only when choice differs, and week refetches', async () => {
  // Stale backfill: device B attempts Done (intendedIsDone=true) from base version 0,
  // but another device already marked and undid the day, leaving server at version 2 (is_done=false).
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(
    new challengesApi.ChallengeApiError('conflict', 409, {
      message: 'conflict',
      code: 'version_conflict',
      resource_id: challengeId,
      current_version: 2,
      current_snapshot: { challenge_id: challengeId, local_date: '2026-09-17', is_done: false, completion_version: 2 },
    }),
  )
  const w = await mountHistory()
  serverWeek.days[3] = day('2026-09-17', { is_done: false, completion_version: 2 })

  await select(w, '2026-09-17')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  expect(mark).toHaveBeenCalledTimes(1)
  expect(w.get('#history-conflict-status').text()).toContain('Thao tác chưa được áp dụng')
  expect(w.get('#history-selected-state').text()).toBe('Chưa Done')
  expect(w.find('#history-save-status').exists()).toBe(false)
  expect(w.get('#history-action-btn').text()).toBe('Chọn trạng thái')

  // Open the conflict dialog
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  expect(w.find('#completion-conflict-dialog').exists()).toBe(true)

  // Resolve with "Đã hoàn thành" (differs from saved state is_done=false)
  mark.mockImplementationOnce(async () => stored(ack('2026-09-17', true, 3)))
  await w.get('[data-testid="choice-done"]').setValue()
  await w.get('[data-testid="completion-conflict-confirm"]').trigger('click')
  await flushPromises()

  // One request sent with snapshot's completion_version and chosen is_done
  expect(mark).toHaveBeenCalledTimes(2)
  expect(mark.mock.calls[1]?.[2]).toMatchObject({ is_done: true, base_completion_version: 2 })

  // Week refetches after resolution and updates to Đã Done
  expect(challengesApi.getChallengeWeekDays).toHaveBeenCalled()
  expect(w.get('#history-selected-state').text()).toBe('Đã Done')
  expect(w.find('#history-conflict-status').exists()).toBe(false)
})

test('a conflicting choice equal to saved state sends no request and clears the warning', async () => {
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(
    new challengesApi.ChallengeApiError('conflict', 409, {
      message: 'conflict',
      code: 'version_conflict',
      resource_id: challengeId,
      current_version: 2,
      current_snapshot: { challenge_id: challengeId, local_date: '2026-09-17', is_done: false, completion_version: 2 },
    }),
  )
  const w = await mountHistory()
  serverWeek.days[3] = day('2026-09-17', { is_done: false, completion_version: 2 })

  await select(w, '2026-09-17')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  expect(mark).toHaveBeenCalledTimes(1)
  expect(w.get('#history-action-btn').text()).toBe('Chọn trạng thái')

  // Open dialog and select choice equal to saved state ("Chưa hoàn thành")
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  await w.get('[data-testid="choice-not-done"]').setValue()
  await w.get('[data-testid="completion-conflict-confirm"]').trigger('click')
  await flushPromises()

  // No second request is made
  expect(mark).toHaveBeenCalledTimes(1)
  expect(w.find('#history-conflict-status').exists()).toBe(false)
  expect(w.get('#history-selected-state').text()).toBe('Chưa Done')
  expect(w.get('#history-action-btn').text()).toBe('Đánh dấu Done')
})

test('a conflicting undo on a day keeps latest saved state and dialog resolves with one request', async () => {
  // Day 2026-09-16 is Done (version 1). Device B tries to undo (intendedIsDone=false).
  // Server is already at version 2, still is_done=true (e.g. updated by another session).
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(
    new challengesApi.ChallengeApiError('conflict', 409, {
      message: 'conflict',
      code: 'version_conflict',
      resource_id: challengeId,
      current_version: 2,
      current_snapshot: { challenge_id: challengeId, local_date: '2026-09-16', is_done: true, completion_version: 2 },
    }),
  )
  const w = await mountHistory()
  serverWeek.days[2] = day('2026-09-16', { is_done: true, completion_version: 2 })

  await select(w, '2026-09-16')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()
  await w.get('#history-undo-confirm').trigger('click')
  await flushPromises()

  expect(mark).toHaveBeenCalledTimes(1)
  expect(w.get('#history-conflict-status').text()).toContain('Thao tác chưa được áp dụng')
  expect(w.get('#history-selected-state').text()).toBe('Đã Done')
  expect(w.get('#history-action-btn').text()).toBe('Chọn trạng thái')

  // Open conflict dialog
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  // Choose "Chưa hoàn thành" (differs from saved state is_done=true)
  mark.mockImplementationOnce(async () => stored(ack('2026-09-16', false, 3)))
  await w.get('[data-testid="choice-not-done"]').setValue()
  await w.get('[data-testid="completion-conflict-confirm"]').trigger('click')
  await flushPromises()

  expect(mark).toHaveBeenCalledTimes(2)
  expect(mark.mock.calls[1]?.[2]).toMatchObject({ is_done: false, base_completion_version: 2 })
  expect(w.get('#history-selected-state').text()).toBe('Chưa Done')
  expect(w.find('#history-conflict-status').exists()).toBe(false)
})

test('clicking confirm in history conflict dialog calls completionConflicts.resolve exactly once and failed outcome keeps dialog open with error', async () => {
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(
    new challengesApi.ChallengeApiError('conflict', 409, {
      message: 'conflict',
      code: 'version_conflict',
      resource_id: challengeId,
      current_version: 2,
      current_snapshot: { challenge_id: challengeId, local_date: '2026-09-17', is_done: false, completion_version: 2 },
    }),
  )
  const w = await mountHistory()
  serverWeek.days[3] = day('2026-09-17', { is_done: false, completion_version: 2 })

  await select(w, '2026-09-17')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  // Open dialog
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  const conflictsStore = useCompletionConflictsStore()
  const resolveSpy = vi.spyOn(conflictsStore, 'resolve')

  // Mock resolution failure
  mark.mockRejectedValueOnce(new Error('Mạng bị lỗi khi gửi resolution'))

  await w.get('[data-testid="choice-done"]').setValue()
  await w.get('[data-testid="completion-conflict-confirm"]').trigger('click')
  await flushPromises()

  // Called exactly once per click (F-26B-1)
  expect(resolveSpy).toHaveBeenCalledTimes(1)
  expect(mark).toHaveBeenCalledTimes(2)

  // Dialog stays open with error (F-26B-1)
  expect(w.find('#completion-conflict-dialog').exists()).toBe(true)
  expect(w.get('[data-testid="completion-conflict-error"]').text()).toContain('Chưa xác định được kết quả')
})

test('Story 7.9: the late result of one day changes nothing in the conflict dialog of another day', async () => {
  const store = useCompletionConflictsStore()
  for (const date of ['2026-09-17', '2026-09-18']) {
    store.recordConflict(challengeId, date, true, { challenge_id: challengeId, local_date: date, is_done: false, completion_version: 2 })
  }
  serverWeek.days[3] = day('2026-09-17', { is_done: false, completion_version: 2 })
  serverWeek.days[4] = day('2026-09-18', { is_done: false, completion_version: 2 })
  const answers: Array<(outcome: Awaited<ReturnType<typeof store.resolve>>) => void> = []
  vi.spyOn(store, 'resolve').mockImplementation(() => new Promise((resolve) => { answers.push(resolve) }))
  const w = await mountHistory()
  const choose = async (date: string) => {
    await select(w, date)
    await w.get('#history-action-btn').trigger('click')
    await w.get('[data-testid="choice-done"]').setValue()
    await w.get('[data-testid="completion-conflict-confirm"]').trigger('click')
  }

  await choose('2026-09-17')
  await w.get('#completion-conflict-cancel').trigger('click')
  expect(w.get('[data-testid="completion-conflict-date"]').text()).toBe('2026-09-17')

  await choose('2026-09-18')
  answers[0]!({ status: 'failed', error: 'Lỗi của ngày 17' })
  await flushPromises()
  expect(w.get('[data-testid="completion-conflict-date"]').text()).toBe('2026-09-18')
  expect(w.find('[data-testid="completion-conflict-error"]').exists()).toBe(false)
  expect(w.get('[data-testid="completion-conflict-confirm"]').attributes('aria-busy')).toBe('true')

  answers[1]!({ status: 'failed', error: 'Lỗi của ngày 18' })
  await flushPromises()
  expect(w.get('[data-testid="completion-conflict-error"]').text()).toBe('Lỗi của ngày 18')
})

test('a second 409 conflict keeps the history conflict dialog open with updated saved state', async () => {
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(
    new challengesApi.ChallengeApiError('conflict', 409, {
      message: 'conflict',
      code: 'version_conflict',
      resource_id: challengeId,
      current_version: 2,
      current_snapshot: { challenge_id: challengeId, local_date: '2026-09-17', is_done: false, completion_version: 2 },
    }),
  )
  const w = await mountHistory()
  serverWeek.days[3] = day('2026-09-17', { is_done: false, completion_version: 2 })

  await select(w, '2026-09-17')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  // Open dialog
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  expect(w.get('[data-testid="completion-conflict-saved-state"]').text()).toContain('Chưa hoàn thành')

  // Mock second 409 arriving during resolution (server advances to version 3, still opposite to choice)
  mark.mockRejectedValueOnce(
    new challengesApi.ChallengeApiError('conflict 2', 409, {
      message: 'conflict 2',
      code: 'version_conflict',
      resource_id: challengeId,
      current_version: 3,
      current_snapshot: { challenge_id: challengeId, local_date: '2026-09-17', is_done: false, completion_version: 3 },
    }),
  )

  await w.get('[data-testid="choice-done"]').setValue()
  await w.get('[data-testid="completion-conflict-confirm"]').trigger('click')
  await flushPromises()

  // Dialog stays open (F-26B-1, F-26B-2)
  expect(w.find('#completion-conflict-dialog').exists()).toBe(true)

  const conflictsStore = useCompletionConflictsStore()
  expect(conflictsStore.getConflict(challengeId, '2026-09-17')?.snapshot.completion_version).toBe(3)
  const confirmBtn = w.get('[data-testid="completion-conflict-confirm"]').element as HTMLButtonElement
  expect(confirmBtn.disabled).toBe(true)
})

test('a newer snapshot from week refetch updates the history conflict dialog or closes it if resolved', async () => {
  vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(
    new challengesApi.ChallengeApiError('conflict', 409, {
      message: 'conflict',
      code: 'version_conflict',
      resource_id: challengeId,
      current_version: 2,
      current_snapshot: { challenge_id: challengeId, local_date: '2026-09-17', is_done: false, completion_version: 2 },
    }),
  )
  const w = await mountHistory()
  serverWeek.days[3] = day('2026-09-17', { is_done: false, completion_version: 2 })

  await select(w, '2026-09-17')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  // Open dialog
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  expect(w.find('#completion-conflict-dialog').exists()).toBe(true)

  // Refetch observes updated week data with version 3 (still is_done=false)
  const conflictsStore = useCompletionConflictsStore()
  conflictsStore.observeWeekDays(challengeId, {
    week: serverWeek.week,
    days: [
      day('2026-09-14'),
      day('2026-09-15'),
      day('2026-09-16'),
      day('2026-09-17', { is_done: false, completion_version: 3 }),
      day('2026-09-18'),
      day('2026-09-19'),
      day('2026-09-20'),
    ],
  })
  await flushPromises()

  // Still open with version 3
  expect(w.find('#completion-conflict-dialog').exists()).toBe(true)
  expect(conflictsStore.getConflict(challengeId, '2026-09-17')?.snapshot.completion_version).toBe(3)

  // Another refetch observes server has converged to matching state (is_done=true, version 4)
  conflictsStore.observeWeekDays(challengeId, {
    week: serverWeek.week,
    days: [
      day('2026-09-14'),
      day('2026-09-15'),
      day('2026-09-16'),
      day('2026-09-17', { is_done: true, completion_version: 4 }),
      day('2026-09-18'),
      day('2026-09-19'),
      day('2026-09-20'),
    ],
  })
  await flushPromises()

  // Conflict resolved -> dialog closes automatically (F-26B-2)
  expect(w.find('#completion-conflict-dialog').exists()).toBe(false)
})

test('day grid retains aria-label "Các ngày trong tuần", styling and markers, and retry button styling (F-26B-3)', async () => {
  const w = await mountHistory()

  // Day grid ol has aria-label="Các ngày trong tuần" and no role="list"
  const ol = w.get('ol')
  expect(ol.attributes('aria-label')).toBe('Các ngày trong tuần')
  expect(ol.attributes('role')).toBeUndefined()

  // Day button has correct classes (Story 2.4 ring-2 ring-indigo-500)
  const selectedBtn = dayButton(w, '2026-09-19')
  expect(selectedBtn.classes()).toContain('ring-2')
  expect(selectedBtn.classes()).toContain('ring-indigo-500')

  // Unselected day button
  const otherBtn = dayButton(w, '2026-09-14')
  expect(otherBtn.classes()).toContain('border-slate-200')
  expect(otherBtn.classes()).not.toContain('ring-2')
})

test('a failed change keeps the latest saved state and retries the same command', async () => {
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion')
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockImplementationOnce(async () => stored(ack('2026-09-17', true, 1)))
  const w = await mountHistory()

  await select(w, '2026-09-17')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  expect(w.get('#history-error-status').text()).toContain('Chưa xác định được kết quả')
  expect(w.text()).not.toContain('Failed to fetch')
  expect(w.get('#history-selected-state').text()).toBe('Chưa Done')

  await w.get('#history-retry-btn').trigger('click')
  await flushPromises()

  expect(mark).toHaveBeenCalledTimes(2)
  expect(mark.mock.calls[1]?.[2]).toEqual(mark.mock.calls[0]?.[2])
  expect(w.get('#history-selected-state').text()).toBe('Đã Done')
  expect(w.find('#history-error-status').exists()).toBe(false)
})

test('does not send a change while account writes are blocked', async () => {
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion')
  const account = useAccountStore()
  account.context = { ...account.context!, write_state: 'locked_for_import' }
  const w = await mountHistory()

  await select(w, '2026-09-17')
  expect(w.get('#history-action-btn').attributes('aria-disabled')).toBe('true')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()
  expect(mark).not.toHaveBeenCalled()
  expect(w.text()).toContain('tạm khóa ghi')
  expect(w.text()).not.toContain('locked_for_import')
})

test('does not send a change while the local restore outcome is unknown, and sends it once released', async () => {
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion')
    .mockImplementation(async () => stored(ack('2026-09-17', true, 1)))
  const release = useSyncStore().registerWriteBlocker(() => 'Chưa rõ kết quả khôi phục.')
  const w = await mountHistory()

  await select(w, '2026-09-17')
  expect(w.get('#history-action-btn').attributes('aria-disabled')).toBe('true')
  expect(w.text()).toContain('Chưa rõ kết quả khôi phục.')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()
  expect(mark).not.toHaveBeenCalled()
  expect(w.get('#history-selected-state').text()).toBe('Chưa Done')

  release()
  await flushPromises()
  expect(w.get('#history-action-btn').attributes('aria-disabled')).toBe('false')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()
  expect(mark).toHaveBeenCalledTimes(1)
})

test('does not send a change while a new epoch\'s caches are still loading', async () => {
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion')
  useSyncStore().epochResetPending = true
  const w = await mountHistory()

  await select(w, '2026-09-17')
  expect(w.get('#history-action-btn').attributes('aria-disabled')).toBe('true')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()
  expect(mark).not.toHaveBeenCalled()
})

test('a preflight that refuses the write sends nothing and never shows the change as saved', async () => {
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion')
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockResolvedValue({ allowed: false, reason: 'Đang khôi phục.', fenced: true })
  const w = await mountHistory()

  await select(w, '2026-09-17')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  expect(useSyncStore().reconcileBeforeWrite).toHaveBeenCalledTimes(1)
  expect(mark).not.toHaveBeenCalled()
  expect(w.get('#history-error-status').text()).toBe('Chưa thể ghi nhận. Đang khôi phục.')
  expect(w.get('#history-selected-state').text()).toBe('Chưa Done')
})

test('a failed week load offers a retry and keeps today\'s journal', async () => {
  vi.mocked(challengesApi.getChallengeWeekDays)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(currentWeek())
  const w = await mountHistory()

  expect(w.get('#week-history-error').text()).toContain('Không thể tải lịch sử tuần')
  expect(w.get('#slot-journal').text()).toBe('journal 2026-09-19')

  await w.get('#week-history-load-retry').trigger('click')
  await flushPromises()
  expect(w.findAll('[data-testid^="history-day-"]')).toHaveLength(7)
})

test('proves an archived challenge\'s history allows backfill, undo and journal edits from the start date to the archive date, shows days after the archive date as not editable with a readable reason, and has no next week after the archive week', async () => {
  // Start date: 2026-09-15, archived_on: 2026-09-17, accountDate: 2026-09-19
  const archivedWeekData: challengesApi.ChallengeWeekDaysResult = {
    week: {
      start_date: '2026-09-14',
      end_date: '2026-09-20',
      has_previous: true,
      has_next: false, // No next week after archive week
    },
    days: [
      day('2026-09-14', { editable: false, not_editable_reason: 'before_start' }),
      day('2026-09-15', { editable: true, is_done: false, completion_version: 0 }),
      day('2026-09-16', { editable: true, is_done: true, completion_version: 1, has_journal: true }),
      day('2026-09-17', { editable: true, is_done: false, completion_version: 0 }), // archive date
      day('2026-09-18', { editable: false, not_editable_reason: 'after_archive' }),
      day('2026-09-19', { editable: false, not_editable_reason: 'after_archive' }),
      day('2026-09-20', { editable: false, not_editable_reason: 'after_archive' }),
    ],
  }

  vi.spyOn(challengesApi, 'getChallengeWeekDays').mockResolvedValue(archivedWeekData)
  const markSpy = vi.spyOn(challengesApi, 'markChallengeCompletion')
    .mockImplementation(async (_id, date, req) => stored(ack(date, req.is_done, 2)))

  const w = await mountHistory()

  // 1. Has no next week after the archive week: next button is disabled
  const nextBtn = w.get('#week-history-next').element as HTMLButtonElement
  expect(nextBtn.disabled).toBe(true)

  // 2. Shows days after the archive date as not editable with a readable reason
  await select(w, '2026-09-18')
  expect(dayButton(w, '2026-09-18').attributes('aria-label'))
    .toContain('không thể chỉnh sửa: Sau ngày lưu trữ challenge nên không thể ghi Done.')
  expect(w.get('#history-not-editable-reason').text()).toBe('Sau ngày lưu trữ challenge nên không thể ghi Done.')
  expect(w.find('#history-action-btn').exists()).toBe(false)
  expect(w.find('#slot-journal').exists()).toBe(false)

  await select(w, '2026-09-19')
  expect(w.get('#history-not-editable-reason').text()).toBe('Sau ngày lưu trữ challenge nên không thể ghi Done.')
  expect(w.find('#history-action-btn').exists()).toBe(false)

  // 3. Allows backfill from start date to archive date
  await select(w, '2026-09-15')
  expect(w.find('#history-action-btn').exists()).toBe(true)
  expect(w.get('#history-action-btn').text()).toBe('Đánh dấu Done')
  expect(w.get('#slot-journal').text()).toBe('journal 2026-09-15')

  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  expect(markSpy).toHaveBeenCalledWith(challengeId, '2026-09-15', expect.objectContaining({
    is_done: true,
  }))

  // 4. Allows undo for completed day between start date and archive date
  await select(w, '2026-09-16')
  expect(w.get('#history-action-btn').text()).toBe('Bỏ Done')
  expect(w.get('#slot-journal').text()).toBe('journal 2026-09-16')

  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  // Undo confirmation dialog opens
  expect(w.find('#history-undo-dialog').exists()).toBe(true)
  await w.get('#history-undo-confirm').trigger('click')
  await flushPromises()

  expect(markSpy).toHaveBeenCalledWith(challengeId, '2026-09-16', expect.objectContaining({
    is_done: false,
  }))

  // 5. On the archive date itself (2026-09-17): still editable and journal can be edited
  await select(w, '2026-09-17')
  expect(w.find('#history-action-btn').exists()).toBe(true)
  expect(w.get('#slot-journal').text()).toBe('journal 2026-09-17')
})

test('proves the week shows "x/y ngày" with the week\'s target and "Đạt mục tiêu", "Chưa đạt" or "Đang diễn ra" from the evaluation', async () => {
  // 1. in_progress: 2/3 ngày, "Đang diễn ra"
  serverWeek = currentWeek({ done_days: 2, target_days: 3, status: 'in_progress' })
  let w = await mountHistory()

  expect(w.get('#week-history-progress').text()).toBe('2/3 ngày')
  expect(w.get('#week-history-status').text()).toBe('Đang diễn ra')
  w.unmount()
  queryClient.clear()

  // 2. met: 3/3 ngày, "Đạt mục tiêu"
  serverWeek = currentWeek({ done_days: 3, target_days: 3, status: 'met' })
  w = await mountHistory()

  expect(w.get('#week-history-progress').text()).toBe('3/3 ngày')
  expect(w.get('#week-history-status').text()).toBe('Đạt mục tiêu')
  w.unmount()
  queryClient.clear()

  // 3. not_met: 1/3 ngày, "Chưa đạt"
  serverWeek = currentWeek({ done_days: 1, target_days: 3, status: 'not_met' })
  w = await mountHistory()

  expect(w.get('#week-history-progress').text()).toBe('1/3 ngày')
  expect(w.get('#week-history-status').text()).toBe('Chưa đạt')
})

test('proves more Done days than the target such as 4/3 are shown with "Đạt mục tiêu"', async () => {
  serverWeek = currentWeek({ done_days: 4, target_days: 3, status: 'met' })
  const w = await mountHistory()

  expect(w.get('#week-history-progress').text()).toBe('4/3 ngày')
  expect(w.get('#week-history-status').text()).toBe('Đạt mục tiêu')
})

test('proves loading shows a status and never renders the empty state or days grid', async () => {
  vi.mocked(challengesApi.getChallengeWeekDays).mockReturnValue(new Promise(() => {}))
  const w = await mountHistory()

  expect(w.get('#week-history-loading').text()).toBe('Đang tải lịch sử tuần…')
  expect(w.get('#week-history-loading').attributes('role')).toBe('status')
  expect(w.find('#week-history-empty').exists()).toBe(false)
  expect(w.find('#week-history-error').exists()).toBe(false)
  expect(w.findAll('[data-testid^="history-day-"]')).toHaveLength(0)
})

test('proves an error shows retry and never renders the empty state', async () => {
  vi.mocked(challengesApi.getChallengeWeekDays).mockRejectedValue(new Error('network error'))
  const w = await mountHistory()

  expect(w.get('#week-history-error').attributes('role')).toBe('alert')
  expect(w.get('#week-history-error').text()).toContain('Không thể tải lịch sử tuần.')
  expect(w.get('#week-history-load-retry').text()).toBe('Thử lại')
  // Boundary: an error never renders as empty
  expect(w.find('#week-history-empty').exists()).toBe(false)
  expect(w.findAll('[data-testid^="history-day-"]')).toHaveLength(0)
})

test('Story 7.12 AC-1: an offline first load says so instead of a blank or empty week, and loads when the network is back', async () => {
  onlineManager.setOnline(false)
  const w = await mountHistory()

  expect(challengesApi.getChallengeWeekDays).not.toHaveBeenCalled()
  expect(w.get('[data-testid="week-history-offline"]').text())
    .toBe('Đang mất mạng. Lịch sử tuần sẽ được tải khi có mạng lại.')
  expect(w.find('#week-history-loading').exists()).toBe(false)
  expect(w.find('#week-history-error').exists()).toBe(false)
  expect(w.find('#week-history-empty').exists()).toBe(false)

  onlineManager.setOnline(true)
  await flushPromises()
  expect(w.find('[data-testid="week-history-offline"]').exists()).toBe(false)
  expect(w.findAll('[data-testid^="history-day-"]')).toHaveLength(7)
})

test('Story 7.12 AC-2: a failed refetch keeps the days and the Done button with a message and a retry', async () => {
  const w = await mountHistory()
  expect(w.find('[data-testid="week-history-stale"]').exists()).toBe(false)

  vi.mocked(challengesApi.getChallengeWeekDays).mockRejectedValueOnce(new Error('network error'))
  await queryClient.refetchQueries({ queryKey: ['challenges'] })
  await flushPromises()
  const stale = w.get('[data-testid="week-history-stale"]')
  expect(stale.attributes('role')).toBe('alert')
  expect(stale.text()).toContain('Không thể tải lại lịch sử tuần.')
  expect(w.findAll('[data-testid^="history-day-"]')).toHaveLength(7)
  expect(dayButton(w, '2026-09-16').attributes('aria-label')).toContain('đã Done')
  expect(w.get('#history-action-btn').text()).toBe('Đánh dấu Done')

  serverWeek.days[3] = day('2026-09-17', { is_done: true, completion_version: 1 })
  await stale.get('button').trigger('click')
  await flushPromises()
  expect(w.find('[data-testid="week-history-stale"]').exists()).toBe(false)
  expect(dayButton(w, '2026-09-17').attributes('aria-label')).toContain('đã Done')
})

test('proves a loaded seven-day week with no Done day shows the no-data state while keeping the seven days and no error', async () => {
  const noDoneWeek = weekStarting('2026-09-14', false, false, { done_days: 0, target_days: 3, status: 'in_progress' })
  vi.mocked(challengesApi.getChallengeWeekDays).mockResolvedValue(noDoneWeek)
  const w = await mountHistory()

  expect(w.get('#week-history-empty').text()).toBe('Chưa có ngày hoàn thành.')
  expect(w.get('#week-history-empty').attributes('role')).toBe('status')
  expect(w.findAll('[data-testid^="history-day-"]')).toHaveLength(7)
  expect(w.find('#week-history-error').exists()).toBe(false)
})

test('marking Done invalidates the week query and renders the server evaluation rather than computing +1 on the client', async () => {
  const initialWeek = currentWeek({ done_days: 1, target_days: 3, status: 'in_progress' })
  const refetchedWeek = currentWeek({ done_days: 3, target_days: 4, status: 'in_progress' })
  refetchedWeek.days = refetchedWeek.days.map((d) =>
    d.local_date === '2026-09-17' ? { ...d, is_done: true, completion_version: 1 } : d,
  )

  vi.mocked(challengesApi.getChallengeWeekDays)
    .mockResolvedValueOnce(initialWeek)
    .mockResolvedValue(refetchedWeek)
  vi.spyOn(challengesApi, 'markChallengeCompletion').mockResolvedValueOnce({
    completion: { challenge_id: challengeId, local_date: '2026-09-17', is_done: true, completion_version: 1 },
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 2, target_days: 3 },
    account_revision: 5,
    data_epoch: 1,
  })

  const w = await mountHistory()
  expect(w.get('#week-history-progress').text()).toBe('1/3 ngày')
  expect(w.get('#week-history-status').text()).toBe('Đang diễn ra')

  await select(w, '2026-09-17')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  expect(vi.mocked(challengesApi.getChallengeWeekDays).mock.calls.length).toBeGreaterThanOrEqual(2)
  expect(w.get('#week-history-progress').text()).toBe('3/4 ngày')
  expect(w.get('#week-history-status').text()).toBe('Đang diễn ra')
})

test('marking Done updates the week evaluation in the history immediately', async () => {
  serverWeek = currentWeek({ done_days: 2, target_days: 3, status: 'in_progress' })
  vi.spyOn(challengesApi, 'markChallengeCompletion').mockImplementation(async () => stored({
    completion: { challenge_id: challengeId, local_date: '2026-09-17', is_done: true, completion_version: 1 },
    week_progress: { start_date: '2026-09-14', end_date: '2026-09-20', done_days: 3, target_days: 3 },
    account_revision: 5,
    data_epoch: 1,
  }))

  const w = await mountHistory()
  expect(w.get('#week-history-progress').text()).toBe('2/3 ngày')
  expect(w.get('#week-history-status').text()).toBe('Đang diễn ra')

  await select(w, '2026-09-17')
  await w.get('#history-action-btn').trigger('click')
  await flushPromises()

  expect(w.get('#week-history-progress').text()).toBe('3/3 ngày')
  expect(w.get('#week-history-status').text()).toBe('Đạt mục tiêu')
})

test('labels an unmet archive week "Kết thúc theo dõi"', async () => {
  serverWeek = currentWeek({ done_days: 2, target_days: 3, status: 'tracking_ended' })

  const w = await mountHistory()

  expect(w.get('#week-history-progress').text()).toBe('2/3 ngày')
  expect(w.get('#week-history-status').text()).toBe('Kết thúc theo dõi')
})

test('refetches the summary, Today and history after each successful Done, backfill, undo and conflict resolution', async () => {
  // Stand-ins for the mounted progress summary and for the Today list, under their own query keys.
  const summaryFetch = vi.fn<() => Promise<object>>(async () => ({}))
  const todayFetch = vi.fn<() => Promise<object>>(async () => ({ challenges: [] }))
  const stopWatching = [
    new QueryObserver(queryClient, { queryKey: ['challenges', challengeId, 'progress'], queryFn: summaryFetch }),
    new QueryObserver(queryClient, { queryKey: ['challenges'], queryFn: todayFetch }),
  ].map(observer => observer.subscribe(() => {}))
  const conflict = (local_date: string, completion_version: number, is_done = false) => new challengesApi.ChallengeApiError('conflict', 409, {
    message: 'conflict',
    code: 'version_conflict',
    resource_id: challengeId,
    current_version: completion_version,
    current_snapshot: { challenge_id: challengeId, local_date, is_done, completion_version },
  })
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion')
    .mockImplementation(async (_id, date, req) => stored(ack(date, req.is_done, req.base_completion_version + 1)))
  const w = await mountHistory()

  const historyFetch = vi.mocked(challengesApi.getChallengeWeekDays)
  const expectRefetch = async (change: () => Promise<void>) => {
    const before = [summaryFetch, todayFetch, historyFetch].map(fetch => fetch.mock.calls.length)
    await change()
    await flushPromises()
    for (const [index, fetch] of [summaryFetch, todayFetch, historyFetch].entries()) {
      expect(fetch.mock.calls.length).toBeGreaterThan(before[index]!)
    }
  }
  const click = async (selector: string) => {
    await w.get(selector).trigger('click')
    await flushPromises()
  }

  // Done today.
  await expectRefetch(() => click('#history-action-btn'))
  // Backfill of a past day.
  await select(w, '2026-09-17')
  await expectRefetch(() => click('#history-action-btn'))
  // Undo.
  await click('#history-action-btn')
  await expectRefetch(() => click('#history-undo-confirm'))
  // Conflict resolved by sending the other choice.
  mark.mockRejectedValueOnce(conflict('2026-09-17', 3))
  serverWeek.days[3] = day('2026-09-17', { completion_version: 3 })
  await click('#history-action-btn')
  await click('#history-action-btn')
  await w.get('[data-testid="choice-done"]').setValue()
  await expectRefetch(() => click('[data-testid="completion-conflict-confirm"]'))
  // Conflict resolved by keeping the saved state: the undo is refused and Done is chosen again.
  await select(w, '2026-09-19')
  mark.mockRejectedValueOnce(conflict('2026-09-19', 5, true))
  serverWeek.days[5] = day('2026-09-19', { is_done: true, completion_version: 5 })
  await click('#history-action-btn')
  await click('#history-undo-confirm')
  await click('#history-action-btn')
  await w.get('[data-testid="choice-done"]').setValue()
  const sent = mark.mock.calls.length
  await expectRefetch(() => click('[data-testid="completion-conflict-confirm"]'))
  expect(mark).toHaveBeenCalledTimes(sent)

  stopWatching.forEach(stop => stop())
})

test('warm-up week is labelled "Tuần khởi động" with its done days still shown', async () => {
  serverWeek = currentWeek({ done_days: 2, target_days: 3, status: 'in_progress', warm_up: true })

  const w = await mountHistory()

  expect(w.get('#week-history-warm-up').text()).toBe('Tuần khởi động')
  expect(w.get('#week-history-progress').text()).toBe('2/3 ngày')
  expect(w.get('#week-history-status').text()).toBe('Đang diễn ra')
  expect(w.get('[data-testid="history-day-2026-09-16"]').text()).toContain('✓')
  expect(w.get('[data-testid="history-day-2026-09-18"]').text()).toContain('✓')
})

async function press(w: VueWrapper, selector: string) {
  await w.get(selector).trigger('click')
  await flushPromises()
}

function dayConflict(local_date: string, completion_version: number, is_done = false) {
  return new challengesApi.ChallengeApiError('conflict', 409, {
    message: 'conflict',
    code: 'version_conflict',
    resource_id: challengeId,
    current_version: completion_version,
    current_snapshot: { challenge_id: challengeId, local_date, is_done, completion_version },
  })
}

test('an undo refused by the write fence after a saved Done is retried with a new command ID', async () => {
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion')
    .mockImplementation(async (_id, date, req) => stored(ack(date, req.is_done, req.base_completion_version + 1)))
  const w = await mountHistory()
  await select(w, '2026-09-17')
  await press(w, '#history-action-btn')
  expect(w.find('#history-save-status').exists()).toBe(true)

  await press(w, '#history-action-btn')
  const release = useSyncStore().registerWriteBlocker(() => 'Chưa rõ kết quả khôi phục.')
  await press(w, '#history-undo-confirm')
  expect(mark).toHaveBeenCalledTimes(1)
  expect(w.get('#history-error-status').text()).toContain('Chưa rõ kết quả khôi phục.')

  release()
  await press(w, '#history-retry-btn')
  expect(mark).toHaveBeenCalledTimes(2)
  expect(mark.mock.calls[1]![2]).toMatchObject({ is_done: false, base_completion_version: 1 })
  expect(mark.mock.calls[1]![2].command_id).not.toBe(mark.mock.calls[0]![2].command_id)
})

test('a retry of an unknown outcome keeps its ID and base version, also when the fence refused one retry between', async () => {
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValue(new TypeError('Failed to fetch'))
  const w = await mountHistory()
  await select(w, '2026-09-17')
  await press(w, '#history-action-btn')

  // The list moved on meanwhile; the unknown command is still the one to settle.
  serverWeek.days[3] = day('2026-09-17', { completion_version: 2 })
  await queryClient.refetchQueries({ queryKey: ['challenges'] })
  const release = useSyncStore().registerWriteBlocker(() => 'Chưa rõ kết quả khôi phục.')
  await flushPromises()
  await press(w, '#history-retry-btn')
  expect(mark).toHaveBeenCalledTimes(1)

  release()
  await press(w, '#history-retry-btn')
  expect(mark).toHaveBeenCalledTimes(2)
  expect(mark.mock.calls[1]).toEqual(mark.mock.calls[0])
})

test('Story 7.16: a lost day change stays unknown through a refused preflight, a held fence and a 429', async () => {
  const unknown = 'Chưa xác định được ngày này đã được ghi hay chưa.'
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const w = await mountHistory()
  await select(w, '2026-09-17')
  await press(w, '#history-action-btn')

  const preflight = vi.spyOn(useSyncStore(), 'reconcileBeforeWrite')
  preflight.mockResolvedValueOnce({ allowed: false, reason: 'Không có mạng.' })
  await press(w, '#history-retry-btn')
  expect(w.get('#history-error-status').text()).toBe(`${unknown} Không có mạng.`)

  // Pressing Done again instead of the retry changes nothing about the earlier try.
  preflight.mockResolvedValueOnce({ allowed: false, reason: 'Không có mạng.' })
  await press(w, '#history-action-btn')
  expect(w.get('#history-error-status').text()).toBe(`${unknown} Không có mạng.`)

  const release = useSyncStore().registerWriteBlocker(() => 'Chưa rõ kết quả khôi phục.')
  await press(w, '#history-retry-btn')
  expect(w.get('#history-error-status').text().startsWith(unknown)).toBe(true)
  release()
  await flushPromises()

  mark.mockRejectedValueOnce(new challengesApi.ChallengeApiError('Too Many Attempts.', 429))
  await press(w, '#history-retry-btn')
  expect(w.get('#history-error-status').text()).toBe(`${unknown} Quá nhiều yêu cầu. Hãy chờ một lát rồi thử lại.`)
  mark.mockImplementationOnce(async (_id, date, req) => stored(ack(date, req.is_done, 1)))
  await press(w, '#history-retry-btn')
  expect(w.find('#history-error-status').exists()).toBe(false)
  expect(mark.mock.calls[2]).toEqual(mark.mock.calls[0])
})

/** The two writes of a day; each runs the same table of cases. */
const dayWrites = [
  {
    write: 'Done',
    date: '2026-09-17',
    isDone: true,
    act: (w: VueWrapper) => press(w, '#history-action-btn'),
  },
  {
    write: 'undo',
    date: '2026-09-16',
    isDone: false,
    act: async (w: VueWrapper) => {
      await press(w, '#history-action-btn')
      await press(w, '#history-undo-confirm')
    },
  },
] as const

async function loseDayWrite({ date, act }: (typeof dayWrites)[number]) {
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const w = await mountHistory()
  await select(w, date)
  await act(w)
  w.unmount()
  return mark
}

const DAY_UNKNOWN = 'Chưa xác định được ngày này đã được ghi hay chưa.'

test.each(dayWrites)('Story 7.19 AC-1, AC-5: a lost $write is still unknown after leaving the screen; Retry and the main button repeat it, also after a 429', async (row) => {
  const mark = await loseDayWrite(row)
  const w = await mountHistory()
  await select(w, row.date)
  expect(w.get('#history-error-status').text()).toContain(DAY_UNKNOWN)

  mark.mockRejectedValueOnce(new challengesApi.ChallengeApiError('Too Many Attempts.', 429))
  await press(w, '#history-retry-btn')
  expect(w.get('#history-error-status').text()).toContain(DAY_UNKNOWN)
  mark.mockRejectedValueOnce(new challengesApi.ChallengeApiError('Too Many Attempts.', 429))
  await row.act(w)
  expect(w.get('#history-error-status').text()).toContain(DAY_UNKNOWN)

  mark.mockImplementationOnce(async (_id, date, req) => stored(ack(date, req.is_done, req.base_completion_version + 1)))
  await row.act(w)
  expect(mark).toHaveBeenCalledTimes(4)
  for (const call of mark.mock.calls) expect(call).toEqual(mark.mock.calls[0])
  expect(w.get('#history-selected-state').text()).toBe(row.isDone ? 'Đã Done' : 'Chưa Done')
  expect(w.find('#history-error-status').exists()).toBe(false)
})

test.each(dayWrites)('Story 7.19 AC-6: a lost $write is not shown in a new data epoch and never sent there', async (row) => {
  const mark = await loseDayWrite(row)
  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
  const w = await mountHistory()
  await select(w, row.date)
  expect(w.find('#history-error-status').exists()).toBe(false)

  mark.mockImplementationOnce(async (_id, date, req) => ({ ...stored(ack(date, req.is_done, 2)), data_epoch: 2 }))
  await row.act(w)
  expect(mark).toHaveBeenCalledTimes(2)
  expect(mark.mock.calls[1]![2].data_epoch).toBe(2)
  expect(mark.mock.calls[1]![2].command_id).not.toBe(mark.mock.calls[0]![2].command_id)
})

test('Story 7.19 AC-2, AC-5: for a day refetched as changed the main button repeats the lost Done, then sends a new one on the day shown', async () => {
  const mark = await loseDayWrite(dayWrites[0])
  // Applied as version 1 and undone on another device as version 2.
  serverWeek.days[3] = day('2026-09-17', { completion_version: 2 })
  const w = await mountHistory()
  await select(w, '2026-09-17')
  expect(w.get('#history-error-status').text()).toContain(DAY_UNKNOWN)

  mark
    .mockResolvedValueOnce(ack('2026-09-17', true, 1))
    .mockImplementationOnce(async (_id, date, req) => stored(ack(date, req.is_done, 3)))
  await press(w, '#history-action-btn')
  expect(mark.mock.calls[1]).toEqual(mark.mock.calls[0])
  expect(mark.mock.calls[2]![2]).toMatchObject({ is_done: true, base_completion_version: 2 })
  expect(mark.mock.calls[2]![2].command_id).not.toBe(mark.mock.calls[0]![2].command_id)
  expect(useCompletionConflictsStore().hasConflict(challengeId, '2026-09-17')).toBe(false)
  expect(w.get('#history-selected-state').text()).toBe('Đã Done')
})

test('the not-applied text and an error disappear once the saved state is the intended one', async () => {
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValueOnce(dayConflict('2026-09-17', 2))
  const w = await mountHistory()
  serverWeek.days[3] = day('2026-09-17', { completion_version: 2 })
  await select(w, '2026-09-17')
  await press(w, '#history-action-btn')
  expect(w.find('#history-conflict-status').exists()).toBe(true)

  // Another device marks the day Done: the store closes the conflict.
  serverWeek.days[3] = day('2026-09-17', { is_done: true, completion_version: 3 })
  await queryClient.refetchQueries({ queryKey: ['challenges'] })
  await flushPromises()
  expect(useCompletionConflictsStore().hasConflict(challengeId, '2026-09-17')).toBe(false)
  expect(w.find('#history-conflict-status').exists()).toBe(false)

  mark.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  await select(w, '2026-09-19')
  await press(w, '#history-action-btn')
  expect(w.find('#history-error-status').exists()).toBe(true)
  serverWeek.days[5] = day('2026-09-19', { is_done: true, completion_version: 1 })
  await queryClient.refetchQueries({ queryKey: ['challenges'] })
  await flushPromises()
  expect(w.get('#history-selected-state').text()).toBe('Đã Done')
  expect(w.find('#history-error-status').exists()).toBe(false)
})

test.each([
  'after the failure',
  'before the failure',
  'before the failure, with the undo',
  'while another week is shown',
] as const)('a failed Done that a read shows as saved %s stays settled after another device undoes it', async (order) => {
  let fail!: () => void
  const mark = vi.spyOn(challengesApi, 'markChallengeCompletion')
    .mockReturnValueOnce(new Promise((_resolve, reject) => {
      fail = () => reject(new TypeError('Failed to fetch'))
    }))
    .mockImplementation(async (_id, date, req) => stored(ack(date, req.is_done, req.base_completion_version + 1)))
  serverWeek.week.has_previous = true
  vi.mocked(challengesApi.getChallengeWeekDays).mockImplementation(async (_id, start) =>
    start === '2026-09-14' ? structuredClone(serverWeek) : weekStarting(start, false, true))
  const w = await mountHistory()
  await select(w, '2026-09-17')
  await press(w, '#history-action-btn')
  const read = async (saved: Partial<WeekDay>) => {
    serverWeek.days[3] = day('2026-09-17', saved)
    await queryClient.refetchQueries({ queryKey: ['challenges'] })
    await flushPromises()
  }
  const failNow = async () => {
    fail()
    await flushPromises()
  }

  // The Done was applied as version 1 but its answer is lost; then another device undoes it as version 2.
  const readsFirst = order.startsWith('before')
  if (!readsFirst) await failNow()
  expect(w.find('#history-error-status').exists()).toBe(!readsFirst)
  if (order === 'while another week is shown') await press(w, '#week-history-previous')
  await read({ is_done: true, completion_version: 1 })
  if (order === 'before the failure') await failNow()
  await read({ completion_version: 2 })
  if (order === 'before the failure, with the undo') await failNow()
  if (order === 'while another week is shown') await press(w, '#week-history-next')

  expect(w.get('#history-selected-state').text()).toBe('Chưa Done')
  expect(w.find('#history-error-status').exists()).toBe(false)
  expect(w.find('#history-retry-btn').exists()).toBe(false)

  await press(w, '#history-action-btn')
  expect(mark).toHaveBeenCalledTimes(2)
  expect(mark.mock.calls[1]![2]).toMatchObject({ is_done: true, base_completion_version: 2 })
  expect(mark.mock.calls[1]![2].command_id).not.toBe(mark.mock.calls[0]![2].command_id)
  expect(w.get('#history-selected-state').text()).toBe('Đã Done')
})

test('a refetch while another week is shown keeps each week under its own key and the next-week button working', async () => {
  vi.mocked(challengesApi.getChallengeWeekDays).mockImplementation(async (_id, start) =>
    weekStarting(start, start === '2026-09-14', start === '2026-09-07'))
  const w = await mountHistory()
  await press(w, '#week-history-previous')
  await queryClient.refetchQueries({ queryKey: ['challenges'] })
  await flushPromises()

  // Read from the cache alone: no reload may repair it on the way back.
  vi.mocked(challengesApi.getChallengeWeekDays).mockReturnValue(new Promise(() => {}))
  await press(w, '#week-history-next')
  expect(w.get('#week-history-range').text()).toBe('2026-09-14 – 2026-09-20')
  await press(w, '#week-history-previous')
  expect(w.get('#week-history-range').text()).toBe('2026-09-07 – 2026-09-13')
  expect(w.get('#week-history-next').attributes('disabled')).toBeUndefined()
})

test.each(['success', 'conflict'] as const)('a late %s of an old data epoch changes no list, no label and records no conflict', async (outcome) => {
  let settle!: () => void
  vi.spyOn(challengesApi, 'markChallengeCompletion').mockReturnValue(new Promise((resolve, reject) => {
    settle = () => outcome === 'success' ? resolve(ack('2026-09-17', true, 1)) : reject(dayConflict('2026-09-17', 9))
  }))
  const w = await mountHistory()
  await select(w, '2026-09-17')
  await press(w, '#history-action-btn')

  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
  const weekKey = ['challenges', challengeId, 'week-days', '2026-09-14']
  const restoredList = { challenges: [] }
  queryClient.setQueryData(['challenges'], restoredList)
  const restoredWeek = queryClient.getQueryData(weekKey)
  const writes = vi.spyOn(queryClient, 'setQueryData')
  settle()
  await flushPromises()

  expect(writes).not.toHaveBeenCalled()
  expect(queryClient.getQueryData(['challenges'])).toEqual(restoredList)
  expect(queryClient.getQueryData(weekKey)).toEqual(restoredWeek)
  expect(useCompletionConflictsStore().hasConflict(challengeId, '2026-09-17')).toBe(false)
  expect(w.find('#history-conflict-status').exists()).toBe(false)
  expect(w.find('#history-save-status').exists()).toBe(false)
  expect(w.get('#history-action-btn').attributes('aria-busy')).toBe('false')
  expect(w.get('#history-error-status').text()).toBe(EPOCH_RESULT_DROPPED_MESSAGE)
})

test('non-warm-up week does not show the warm-up label', async () => {
  serverWeek = currentWeek({ done_days: 2, target_days: 3, status: 'in_progress', warm_up: false })

  const w = await mountHistory()

  expect(w.find('#week-history-warm-up').exists()).toBe(false)
})

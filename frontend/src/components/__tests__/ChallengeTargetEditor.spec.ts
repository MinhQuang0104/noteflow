import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import * as challengesApi from '../../api/challenges'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import { EPOCH_RESULT_DROPPED_MESSAGE, useSyncStore } from '../../stores/sync'
import ChallengeTargetEditor from '../ChallengeTargetEditor.vue'

const challengeId = 'c1111111-2026-4444-9999-000000000001'
const effectiveFrom = '2026-09-21'

let queryClient: QueryClient
let wrapper: VueWrapper | null = null
/** The state of the fake server behind the summary. */
let serverPending: challengesApi.PendingTarget | null

beforeEach(() => {
  setActivePinia(createPinia())
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.restoreAllMocks()
  serverPending = null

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

  const sync = useSyncStore()
  sync.setQueryClient(queryClient)
  vi.spyOn(sync, 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })

  vi.spyOn(challengesApi, 'getChallengeProgressSummary').mockImplementation(async () => ({
    counting_from: '2026-09-07',
    warm_up_active: false,
    streak_unit: 'week',
    current_streak: 1,
    longest_streak: 1,
    current_target: 3,
    pending_target: serverPending,
    longest_streak_by_unit: { week: 1, day: null },
    final: false,
    final_week_status: null,
  }))
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  queryClient.clear()
})

function ack(targetDays: number | null, rowVersion: number): challengesApi.PendingTargetMutationResult {
  serverPending = targetDays === null ? null : { target_days: targetDays, effective_from: effectiveFrom }
  return {
    challenge: {
      id: challengeId,
      name: 'Đọc sách',
      description: null,
      start_date: '2026-09-07',
      target_days: 3,
      row_version: rowVersion,
      created_at: '2026-09-07T01:00:00Z',
      updated_at: '2026-09-19T01:00:00Z',
    },
    pending_target: serverPending,
    account_revision: rowVersion,
    data_epoch: 1,
  }
}

async function mountEditor(props: { archivedOn?: string } = {}): Promise<VueWrapper> {
  wrapper = mount(ChallengeTargetEditor, {
    props: { challengeId, baseVersion: 1, ...props },
    global: { plugins: [[VueQueryPlugin, { queryClient }]] },
  })
  await flushPromises()
  return wrapper
}

async function submitTarget(mounted: VueWrapper, value: string): Promise<void> {
  await mounted.get('#challenge-target-input').setValue(value)
  await mounted.get('form').trigger('submit')
  await flushPromises()
}

test('shows the current target and no pending target or cancel action', async () => {
  const mounted = await mountEditor()

  expect(mounted.get('#challenge-target-current').text()).toBe('Mục tiêu hiện tại: 3 ngày/tuần')
  expect(mounted.find('#challenge-target-pending').exists()).toBe(false)
  expect(mounted.find('#challenge-target-cancel').exists()).toBe(false)
})

test('sets, changes and cancels the pending target with one command each on the latest base_version', async () => {
  const set = vi.spyOn(challengesApi, 'setPendingTarget')
    .mockImplementationOnce(async () => ack(5, 2))
    .mockImplementationOnce(async () => ack(7, 3))
  const cancel = vi.spyOn(challengesApi, 'cancelPendingTarget').mockImplementation(async () => ack(null, 4))
  const mounted = await mountEditor()

  await submitTarget(mounted, '5')
  expect(mounted.get('#challenge-target-pending').text())
    .toBe(`Mục tiêu chờ: 5 ngày/tuần, áp dụng từ thứ Hai ngày ${effectiveFrom}.`)
  expect(mounted.get('#challenge-target-current').text()).toContain('3 ngày/tuần')

  // The view passes the refreshed row_version down.
  await mounted.setProps({ baseVersion: 2 })
  await submitTarget(mounted, '7')
  expect(mounted.get('#challenge-target-pending').text()).toContain('7 ngày/tuần')
  expect(mounted.get('#challenge-target-unit-notice').text()).toContain('bắt đầu lại từ 0')

  await mounted.setProps({ baseVersion: 3 })
  await mounted.get('#challenge-target-cancel').trigger('click')
  await flushPromises()
  expect(mounted.find('#challenge-target-pending').exists()).toBe(false)

  expect(set.mock.calls.map(([id, payload]) => [id, payload.base_version, payload.target_days, payload.data_epoch]))
    .toEqual([[challengeId, 1, 5, 1], [challengeId, 2, 7, 1]])
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(cancel.mock.calls[0]![1]).toMatchObject({ base_version: 3, data_epoch: 1 })
  const commandIds = [...set.mock.calls, ...cancel.mock.calls].map(([, payload]) => payload.command_id)
  expect(new Set(commandIds).size).toBe(3)
})

test('shows a field error for a target outside 1 to 7, keeps the input and sends nothing', async () => {
  const set = vi.spyOn(challengesApi, 'setPendingTarget')
  const mounted = await mountEditor()

  for (const value of ['0', '8', '2.5', '']) {
    await submitTarget(mounted, value)
    expect(mounted.get('#challenge-target-input-error').text()).toContain('từ 1 đến 7')
    expect((mounted.get('#challenge-target-input').element as HTMLInputElement).value).toBe(value)
  }
  expect(set).not.toHaveBeenCalled()
})

test('shows the server field error on the target field', async () => {
  vi.spyOn(challengesApi, 'setPendingTarget').mockRejectedValue(new challengesApi.ChallengeApiError(
    'Validation failed', 422, undefined, { message: 'Validation failed', errors: { target_days: ['Mục tiêu không hợp lệ.'] } },
  ))
  const mounted = await mountEditor()

  await submitTarget(mounted, '5')

  expect(mounted.get('#challenge-target-input-error').text()).toBe('Mục tiêu không hợp lệ.')
})

test('a stale change keeps the previous state with a message', async () => {
  serverPending = { target_days: 5, effective_from: effectiveFrom }
  const set = vi.spyOn(challengesApi, 'setPendingTarget').mockRejectedValue(new challengesApi.ChallengeApiError(
    'stale', 409, {
      code: 'version_conflict',
      message: 'stale',
      resource_id: challengeId,
      current_version: 2,
      current_snapshot: { id: challengeId, name: 'Đọc sách', description: null, start_date: '2026-09-07', target_days: 3, row_version: 2, archived_on: null },
    },
  ))
  const mounted = await mountEditor()

  await submitTarget(mounted, '4')

  expect(set).toHaveBeenCalledTimes(1)
  expect(mounted.get('#challenge-target-error').text()).toContain('thay đổi ở nơi khác')
  expect(mounted.get('#challenge-target-pending').text()).toContain('5 ngày/tuần')
  expect((mounted.get('#challenge-target-input').element as HTMLInputElement).value).toBe('4')
})

test('a failed cancel keeps the pending target with a message and a retry reuses its command', async () => {
  serverPending = { target_days: 5, effective_from: effectiveFrom }
  const cancel = vi.spyOn(challengesApi, 'cancelPendingTarget')
    .mockRejectedValue(new challengesApi.ChallengeApiError('Mất kết nối.', 500))
  const mounted = await mountEditor()

  for (let attempt = 0; attempt < 2; attempt++) {
    await mounted.get('#challenge-target-cancel').trigger('click')
    await flushPromises()
  }

  expect(mounted.get('#challenge-target-error').text()).toContain('Chưa xác định được kết quả')
  expect(mounted.get('#challenge-target-pending').text()).toContain('5 ngày/tuần')
  expect(cancel.mock.calls[1]![1].command_id).toBe(cancel.mock.calls[0]![1].command_id)
})

test('Story 7.16 AC-5: a pending target that took effect before the cancel is shown as the current one, with a notice', async () => {
  serverPending = { target_days: 5, effective_from: effectiveFrom }
  const answer = ack(null, 2)
  serverPending = { target_days: 5, effective_from: effectiveFrom }
  vi.spyOn(challengesApi, 'cancelPendingTarget')
    .mockResolvedValue({ ...answer, challenge: { ...answer.challenge, target_days: 5 } })
  // The refetch after the acknowledgement does not land: the answer itself brings the new target.
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const mounted = await mountEditor()
  expect(mounted.get('#challenge-target-current').text()).toContain('3 ngày/tuần')

  await mounted.get('#challenge-target-cancel').trigger('click')
  await flushPromises()

  expect(mounted.get('#challenge-target-current').text()).toBe('Mục tiêu hiện tại: 5 ngày/tuần')
  expect(mounted.find('#challenge-target-pending').exists()).toBe(false)
  const notice = mounted.get('#challenge-target-applied')
  expect(notice.attributes('role')).toBe('status')
  expect(notice.text()).toContain('5 ngày/tuần đã có hiệu lực')
})

test('Story 7.16 AC-5: a cancel in time says nothing about a target that took effect', async () => {
  serverPending = { target_days: 5, effective_from: effectiveFrom }
  vi.spyOn(challengesApi, 'cancelPendingTarget').mockImplementation(async () => ack(null, 2))
  const mounted = await mountEditor()

  await mounted.get('#challenge-target-cancel').trigger('click')
  await flushPromises()

  expect(mounted.get('#challenge-target-current').text()).toContain('3 ngày/tuần')
  expect(mounted.find('#challenge-target-applied').exists()).toBe(false)
})

test('sends nothing when the write preflight refuses', async () => {
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockResolvedValue({ allowed: false, reason: 'Không thể kết nối mạng.' })
  const set = vi.spyOn(challengesApi, 'setPendingTarget')
  const mounted = await mountEditor()

  await submitTarget(mounted, '5')

  expect(set).not.toHaveBeenCalled()
  expect(mounted.get('#challenge-target-error').text()).toBe('Không thể kết nối mạng.')
})

test('Story 7.16: a lost target change stays unknown through a refused preflight and a 429, and is repeated unchanged', async () => {
  const unknown = 'Chưa xác định được mục tiêu đã được đổi hay chưa.'
  const set = vi.spyOn(challengesApi, 'setPendingTarget').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const mounted = await mountEditor()
  await submitTarget(mounted, '5')

  vi.mocked(useSyncStore().reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason: 'Không có mạng.' })
  await submitTarget(mounted, '5')
  expect(mounted.get('#challenge-target-error').text()).toBe(`${unknown} Không có mạng.`)

  set.mockRejectedValueOnce(new challengesApi.ChallengeApiError('Too Many Attempts.', 429))
  await submitTarget(mounted, '5')
  expect(mounted.get('#challenge-target-error').text()).toBe(`${unknown} Quá nhiều yêu cầu. Hãy chờ một lát rồi thử lại.`)

  // Story 7.19: another target does not answer what became of the earlier one.
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason: 'Không có mạng.' })
  await submitTarget(mounted, '4')
  expect(mounted.get('#challenge-target-error').text()).toBe(`${unknown} Không có mạng.`)

  set.mockImplementationOnce(async () => ack(5, 2))
  await submitTarget(mounted, '5')
  expect(set.mock.calls[2]).toEqual(set.mock.calls[0])
  expect(mounted.find('#challenge-target-error').exists()).toBe(false)
})

const TARGET_UNKNOWN = 'Chưa xác định được mục tiêu đã được đổi hay chưa.'

/** The two writes of this editor; each runs the same table of cases. */
const targetWrites = [
  {
    write: 'set',
    spy: () => vi.spyOn(challengesApi, 'setPendingTarget'),
    acknowledged: 5,
    act: (mounted: VueWrapper) => submitTarget(mounted, '5'),
  },
  {
    write: 'cancel',
    spy: () => vi.spyOn(challengesApi, 'cancelPendingTarget'),
    acknowledged: null,
    act: async (mounted: VueWrapper) => {
      await mounted.get('#challenge-target-cancel').trigger('click')
      await flushPromises()
    },
  },
] as const

async function loseTargetWrite({ spy, act }: (typeof targetWrites)[number]) {
  serverPending = { target_days: 6, effective_from: effectiveFrom }
  const send = spy()
  send.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  await act(await mountEditor())
  wrapper!.unmount()
  return send
}

test.each(targetWrites)('Story 7.19 AC-1: a lost target $write is still unknown in a new editor and repeated unchanged, also after a 429', async (row) => {
  const send = await loseTargetWrite(row)
  const mounted = await mountEditor()
  expect(mounted.get('#challenge-target-error').text()).toContain(TARGET_UNKNOWN)

  send.mockRejectedValueOnce(new challengesApi.ChallengeApiError('Too Many Attempts.', 429))
  await row.act(mounted)
  expect(mounted.get('#challenge-target-error').text()).toContain(TARGET_UNKNOWN)
  send.mockImplementationOnce(async () => ack(row.acknowledged, 2))
  await row.act(mounted)

  expect(send).toHaveBeenCalledTimes(3)
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0])
  expect(send.mock.calls[2]).toEqual(send.mock.calls[0])
  expect(mounted.find('#challenge-target-error').exists()).toBe(false)
})

test.each(targetWrites)('Story 7.19 AC-2: after a lost target $write another target repeats it first and follows on its version', async (row) => {
  const send = await loseTargetWrite(row)
  const mounted = await mountEditor()
  const set = vi.spyOn(challengesApi, 'setPendingTarget')
  if (row.write === 'set') {
    set.mockImplementationOnce(async () => ack(5, 2)).mockImplementationOnce(async () => ack(4, 3))
  } else {
    send.mockImplementationOnce(async () => ack(null, 2))
    set.mockImplementationOnce(async () => ack(4, 3))
  }
  await submitTarget(mounted, '4')

  const repeated = send.mock.calls[1]
  expect(repeated).toEqual(send.mock.calls[0])
  const last = set.mock.calls[set.mock.calls.length - 1]!
  expect(last[1]).toMatchObject({ base_version: 2, target_days: 4 })
  expect(last[1].command_id).not.toBe(send.mock.calls[0]![1].command_id)
  expect(mounted.get('#challenge-target-pending').text()).toContain('4 ngày/tuần')
  expect(mounted.find('#challenge-target-error').exists()).toBe(false)
})

test.each(targetWrites)('Story 7.19 AC-6: a lost target $write is never sent into a new data epoch', async (row) => {
  const send = await loseTargetWrite(row)
  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
  const mounted = await mountEditor()
  expect(mounted.find('#challenge-target-error').exists()).toBe(false)

  send.mockImplementationOnce(async () => ({ ...ack(row.acknowledged, 2), data_epoch: 2 }))
  await row.act(mounted)
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.calls[1]![1].data_epoch).toBe(2)
  expect(send.mock.calls[1]![1].command_id).not.toBe(send.mock.calls[0]![1].command_id)
})

type Send = (targetDays: number | null) => Promise<'applied' | 'not-applied' | 'gone'>

test('Story 7.9: a send refused because the editor is gone tells the caller and sends nothing', async () => {
  let release!: (result: { allowed: boolean }) => void
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockReturnValue(new Promise((resolve) => { release = resolve }))
  const set = vi.spyOn(challengesApi, 'setPendingTarget')
  const mounted = await mountEditor()

  const vm = mounted.vm as unknown as { send: Send, isSubmitting: boolean }
  const outcome = vm.send(5)
  mounted.unmount()
  wrapper = null
  release({ allowed: true })

  expect(await outcome).toBe('gone')
  expect(vm.isSubmitting).toBe(false)
  expect(set).not.toHaveBeenCalled()
})

test('Story 7.9: an answer that no longer counts is shown and frees the button', async () => {
  vi.spyOn(challengesApi, 'setPendingTarget').mockImplementation(async () => ack(5, 2))
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(false)
  const mounted = await mountEditor()

  await submitTarget(mounted, '5')

  expect(mounted.get('#challenge-target-error').text()).toBe(EPOCH_RESULT_DROPPED_MESSAGE)
  expect(mounted.get('#challenge-target-submit').attributes('disabled')).toBeUndefined()
  expect((mounted.get('#challenge-target-input').element as HTMLInputElement).value).toBe('5')
})

test('shows no editor for an archived challenge', async () => {
  const mounted = await mountEditor({ archivedOn: '2026-09-19' })

  expect(mounted.find('#challenge-target-editor').exists()).toBe(false)
  expect(mounted.find('#challenge-target-input').exists()).toBe(false)
})

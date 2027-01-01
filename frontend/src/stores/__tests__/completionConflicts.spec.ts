import { QueryClient } from '@tanstack/vue-query'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import * as accountApi from '../../api/account'
import * as authApi from '../../api/auth'
import * as challengesApi from '../../api/challenges'
import { useAccountStore } from '../account'
import { useAuthStore } from '../auth'
import { completionConflictSnapshot, useCompletionConflictsStore } from '../completionConflicts'
import { useSyncStore } from '../sync'

const DATE = '2026-09-21'
const OTHER_DATE = '2026-09-22'

function saved(challengeId: string, isDone: boolean, version: number, date = DATE): challengesApi.CompletionSnapshot {
  return { challenge_id: challengeId, local_date: date, is_done: isDone, completion_version: version }
}

function versionConflict(snapshot: challengesApi.CompletionSnapshot): challengesApi.ChallengeApiError<challengesApi.CompletionProblemDetails> {
  return new challengesApi.ChallengeApiError<challengesApi.CompletionProblemDetails>('Version conflict', 409, {
    message: 'Version conflict',
    code: 'version_conflict',
    resource_id: snapshot.challenge_id,
    current_version: snapshot.completion_version,
    current_snapshot: snapshot,
  })
}

function stateProblem(code: 'stale_data_epoch' | 'idempotency_key_reused' | 'write_fence_active', status: number) {
  return new challengesApi.ChallengeApiError<challengesApi.CompletionProblemDetails>(code, status, { message: code, code })
}

function mutation(snapshot: challengesApi.CompletionSnapshot, dataEpoch = 4): challengesApi.CompletionMutationResult {
  return {
    completion: snapshot,
    week_progress: { start_date: '2026-09-21', end_date: '2026-09-27', done_days: snapshot.is_done ? 1 : 0, target_days: 3 },
    account_revision: 12,
    data_epoch: dataEpoch,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

describe('useCompletionConflictsStore', () => {
  let conflicts: ReturnType<typeof useCompletionConflictsStore>
  let auth: ReturnType<typeof useAuthStore>
  let account: ReturnType<typeof useAccountStore>
  let sync: ReturnType<typeof useSyncStore>
  let mark: MockInstance<typeof challengesApi.markChallengeCompletion>
  let preflight: MockInstance<ReturnType<typeof useSyncStore>['reconcileBeforeWrite']>
  let ack: MockInstance<ReturnType<typeof useSyncStore>['recordMutationAck']>

  beforeEach(() => {
    setActivePinia(createPinia())
    auth = useAuthStore()
    account = useAccountStore()
    sync = useSyncStore()
    conflicts = useCompletionConflictsStore()

    auth.owner = { id: 42, name: 'Owner', email: 'owner@example.test' }
    auth.status = 'authenticated'
    auth.generation = 3
    account.status = 'ready'
    account.context = {
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: DATE,
      week: { start_date: '2026-09-21', end_date: '2026-09-27' },
      account_revision: 11,
      data_epoch: 4,
      write_state: 'open',
    }
    preflight = vi.spyOn(sync, 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
    ack = vi.spyOn(sync, 'recordMutationAck').mockResolvedValue(true)
    vi.spyOn(sync, 'reconcile').mockResolvedValue(true)
    vi.spyOn(challengesApi, 'generateCommandId')
      .mockReturnValueOnce('command-1')
      .mockReturnValueOnce('command-2')
      .mockReturnValueOnce('command-3')
    mark = vi.spyOn(challengesApi, 'markChallengeCompletion')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('records the intended state and the saved snapshot from a 409 version_conflict for that day only', () => {
    expect(conflicts.recordFromError('challenge-a', DATE, true, versionConflict(saved('challenge-a', false, 2)))).toBe(true)

    expect(conflicts.getConflict('challenge-a', DATE)).toMatchObject({
      ownerId: 42,
      authGeneration: 3,
      dataEpoch: 4,
      challengeId: 'challenge-a',
      localDate: DATE,
      intendedIsDone: true,
      snapshot: saved('challenge-a', false, 2),
      status: 'open',
      error: null,
    })
    expect(conflicts.hasConflict('challenge-a', OTHER_DATE)).toBe(false)
    expect(conflicts.hasConflict('challenge-b', DATE)).toBe(false)
  })

  it('ignores errors that are not a completion conflict for the same day', () => {
    expect(conflicts.recordFromError('challenge-a', DATE, true, new Error('offline'))).toBe(false)
    expect(conflicts.recordFromError('challenge-a', DATE, true, stateProblem('write_fence_active', 423))).toBe(false)
    expect(conflicts.recordFromError('challenge-a', DATE, true, versionConflict(saved('challenge-b', false, 2)))).toBe(false)
    expect(conflicts.recordFromError('challenge-a', DATE, true, versionConflict(saved('challenge-a', false, 2, OTHER_DATE)))).toBe(false)
    expect(completionConflictSnapshot(versionConflict(saved('challenge-a', false, 2)), 'challenge-a', DATE))
      .toEqual(saved('challenge-a', false, 2))
    expect(conflicts.conflicts).toEqual({})
  })

  it('does not record a conflict whose saved state already equals the intended state', () => {
    expect(conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', true, 3))).toBe(false)
    expect(conflicts.hasConflict('challenge-a', DATE)).toBe(false)
  })

  it('keeps the conflict across refetches that still show the same or an older saved state', () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))

    conflicts.observeSaved('challenge-a', { local_date: DATE, is_done: false, completion_version: 2 })
    // A late read from before the other device's undo must not close or roll back the conflict.
    conflicts.observeSaved('challenge-a', { local_date: DATE, is_done: true, completion_version: 1 })

    expect(conflicts.getConflict('challenge-a', DATE)).toMatchObject({
      intendedIsDone: true,
      snapshot: saved('challenge-a', false, 2),
      status: 'open',
    })
  })

  it('clears the conflict when a refetch shows the saved state equal to the intended state', () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))

    conflicts.observeChallengeList({
      challenges: [{
        id: 'challenge-a',
        name: 'Stretch',
        description: null,
        start_date: '2026-09-19',
        target_days: 3,
        row_version: 1,
        week_progress: { start_date: '2026-09-21', end_date: '2026-09-27', done_days: 1, target_days: 3 },
        today: { local_date: DATE, is_done: true, completion_version: 3 },
      }],
    } as unknown as challengesApi.ChallengeListResult)

    expect(conflicts.hasConflict('challenge-a', DATE)).toBe(false)
  })

  it('takes a newer saved snapshot from a refetch that still differs so a resolution uses the latest version', async () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))

    conflicts.observeWeekDays('challenge-a', {
      week: { start_date: '2026-09-21', end_date: '2026-09-27', has_previous: true, has_next: false },
      days: [{ local_date: DATE, is_done: false, completion_version: 4, has_journal: true, editable: true, not_editable_reason: null }],
    } as unknown as challengesApi.ChallengeWeekDaysResult)

    expect(conflicts.getConflict('challenge-a', DATE)?.snapshot).toEqual(saved('challenge-a', false, 4))

    mark.mockResolvedValue(mutation(saved('challenge-a', true, 5)))
    await conflicts.resolve('challenge-a', DATE, true)

    expect(mark).toHaveBeenCalledWith('challenge-a', DATE, {
      command_id: 'command-1',
      data_epoch: 4,
      is_done: true,
      base_completion_version: 4,
    })
  })

  it('discards conflicts on logout', async () => {
    vi.spyOn(authApi, 'logout').mockResolvedValue(undefined)
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))

    await auth.logOut()

    expect(conflicts.conflicts).toEqual({})
    expect(conflicts.getConflict('challenge-a', DATE)).toBeUndefined()
  })

  it('discards conflicts when the data epoch changes and does not bring them back', async () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))
    const context = account.context!

    account.context = { ...context, data_epoch: 5 }
    expect(conflicts.getConflict('challenge-a', DATE)).toBeUndefined()
    await nextTick()
    account.context = { ...context, data_epoch: 4 }
    await nextTick()

    expect(conflicts.conflicts).toEqual({})
    expect(conflicts.getConflict('challenge-a', DATE)).toBeUndefined()
  })

  it('keeps one owner conflict out of another owner session', async () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))

    auth.owner = { id: 7, name: 'Other', email: 'other@example.test' }
    auth.generation = 4
    expect(conflicts.getConflict('challenge-a', DATE)).toBeUndefined()
    await nextTick()

    expect(conflicts.conflicts).toEqual({})
  })

  it('closes the conflict with no request when the choice equals the saved state', async () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))

    const outcome = await conflicts.resolve('challenge-a', DATE, false)

    expect(outcome).toEqual({ status: 'kept', snapshot: saved('challenge-a', false, 2) })
    expect(mark).not.toHaveBeenCalled()
    expect(preflight).not.toHaveBeenCalled()
    expect(conflicts.hasConflict('challenge-a', DATE)).toBe(false)
  })

  it('sends exactly one new command from the snapshot version with the current epoch for the other choice', async () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))
    const result = mutation(saved('challenge-a', true, 3))
    mark.mockResolvedValue(result)

    const outcome = await conflicts.resolve('challenge-a', DATE, true)

    expect(outcome).toEqual({ status: 'applied', result })
    expect(preflight).toHaveBeenCalledTimes(1)
    expect(mark).toHaveBeenCalledTimes(1)
    expect(mark).toHaveBeenCalledWith('challenge-a', DATE, {
      command_id: 'command-1',
      data_epoch: 4,
      is_done: true,
      base_completion_version: 2,
    })
    expect(ack).toHaveBeenCalledWith(12, 4, 3)
    expect(conflicts.hasConflict('challenge-a', DATE)).toBe(false)
  })

  it('can resolve to not Done from the history when the other device saved Done', async () => {
    conflicts.recordConflict('challenge-a', DATE, false, saved('challenge-a', true, 3))
    mark.mockResolvedValue(mutation(saved('challenge-a', false, 4)))

    await conflicts.resolve('challenge-a', DATE, false)

    expect(mark).toHaveBeenCalledWith('challenge-a', DATE, {
      command_id: 'command-1',
      data_epoch: 4,
      is_done: false,
      base_completion_version: 3,
    })
  })

  it('replaces the snapshot with the newer one when the resolution gets a second 409', async () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))
    mark.mockRejectedValueOnce(versionConflict(saved('challenge-a', false, 4)))

    const outcome = await conflicts.resolve('challenge-a', DATE, true)

    expect(outcome).toEqual({ status: 'conflict', snapshot: saved('challenge-a', false, 4) })
    expect(conflicts.getConflict('challenge-a', DATE)).toMatchObject({
      intendedIsDone: true,
      snapshot: saved('challenge-a', false, 4),
      status: 'open',
      pendingResolution: null,
    })
    expect(ack).not.toHaveBeenCalled()

    mark.mockResolvedValueOnce(mutation(saved('challenge-a', true, 5)))
    await conflicts.resolve('challenge-a', DATE, true)

    expect(mark).toHaveBeenLastCalledWith('challenge-a', DATE, {
      command_id: 'command-2',
      data_epoch: 4,
      is_done: true,
      base_completion_version: 4,
    })
  })

  it('leaves another challenge and another day untouched while resolving one conflict', async () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))
    conflicts.recordConflict('challenge-a', OTHER_DATE, false, saved('challenge-a', true, 1, OTHER_DATE))
    conflicts.recordConflict('challenge-b', DATE, true, saved('challenge-b', false, 6))
    mark.mockResolvedValue(mutation(saved('challenge-a', true, 3)))

    await conflicts.resolve('challenge-a', DATE, true)
    conflicts.observeSaved('challenge-a', { local_date: DATE, is_done: true, completion_version: 3 })

    expect(conflicts.hasConflict('challenge-a', DATE)).toBe(false)
    expect(conflicts.getConflict('challenge-a', OTHER_DATE)?.snapshot).toEqual(saved('challenge-a', true, 1, OTHER_DATE))
    expect(conflicts.getConflict('challenge-b', DATE)?.snapshot).toEqual(saved('challenge-b', false, 6))
  })

  it('uses the snapshot advanced by the preflight refetch, and sends nothing if it already shows the choice', async () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))
    preflight.mockImplementationOnce(async () => {
      conflicts.observeSaved('challenge-a', { local_date: DATE, is_done: true, completion_version: 3 })
      return { allowed: true }
    })

    const outcome = await conflicts.resolve('challenge-a', DATE, true)

    expect(outcome).toEqual({ status: 'kept', snapshot: saved('challenge-a', true, 3) })
    expect(mark).not.toHaveBeenCalled()
    expect(conflicts.hasConflict('challenge-a', DATE)).toBe(false)
  })

  it('keeps the conflict and sends nothing when the write preflight is refused', async () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))
    preflight.mockResolvedValueOnce({ allowed: false, reason: 'Tài khoản đang tạm khóa ghi.' })

    const outcome = await conflicts.resolve('challenge-a', DATE, true)

    expect(outcome).toEqual({ status: 'failed', error: 'Tài khoản đang tạm khóa ghi.' })
    expect(mark).not.toHaveBeenCalled()
    expect(conflicts.getConflict('challenge-a', DATE)).toMatchObject({ status: 'failed', snapshot: saved('challenge-a', false, 2) })
  })

  it('discards the conflict without sending when the epoch changed during the preflight', async () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))
    const context = account.context!
    preflight.mockImplementationOnce(async () => {
      account.context = { ...context, data_epoch: 5 }
      return { allowed: true }
    })

    const outcome = await conflicts.resolve('challenge-a', DATE, true)

    expect(outcome).toEqual({ status: 'discarded' })
    expect(mark).not.toHaveBeenCalled()
  })

  it('discards the conflict when the server rejects the resolution with a stale data epoch', async () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))
    mark.mockRejectedValueOnce(stateProblem('stale_data_epoch', 409))

    const outcome = await conflicts.resolve('challenge-a', DATE, true)

    expect(outcome).toEqual({ status: 'discarded' })
    expect(conflicts.hasConflict('challenge-a', DATE)).toBe(false)
    expect(sync.reconcile).toHaveBeenCalledWith(true)
    expect(ack).not.toHaveBeenCalled()
  })

  it('keeps the conflict after a transport failure and retries the same choice with the same command ID', async () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))
    mark.mockRejectedValueOnce(new TypeError('Failed to fetch'))

    const failed = await conflicts.resolve('challenge-a', DATE, true)

    expect(failed).toEqual({ status: 'failed', error: expect.stringContaining('Chưa xác định được kết quả') })
    expect(conflicts.getConflict('challenge-a', DATE)).toMatchObject({ status: 'failed', snapshot: saved('challenge-a', false, 2) })

    mark.mockResolvedValueOnce(mutation(saved('challenge-a', true, 3)))
    await conflicts.resolve('challenge-a', DATE, true)

    expect(mark).toHaveBeenCalledTimes(2)
    expect(mark.mock.calls[1]?.[2]).toEqual({
      command_id: 'command-1',
      data_epoch: 4,
      is_done: true,
      base_completion_version: 2,
    })
  })

  it('Story 7.16: a lost choice stays unknown through a refused preflight and a 429, and is repeated unchanged', async () => {
    const unknown = 'Chưa xác định được lựa chọn đã được lưu hay chưa.'
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))
    mark.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await conflicts.resolve('challenge-a', DATE, true)

    preflight.mockResolvedValueOnce({ allowed: false, reason: 'Không có mạng.' })
    expect(await conflicts.resolve('challenge-a', DATE, true)).toEqual({ status: 'failed', error: `${unknown} Không có mạng.` })
    mark.mockRejectedValueOnce(new challengesApi.ChallengeApiError('Too Many Attempts.', 429))
    expect(await conflicts.resolve('challenge-a', DATE, true))
      .toEqual({ status: 'failed', error: `${unknown} Quá nhiều yêu cầu. Hãy chờ một lát rồi thử lại.` })

    mark.mockResolvedValueOnce(mutation(saved('challenge-a', true, 3)))
    expect((await conflicts.resolve('challenge-a', DATE, true)).status).toBe('applied')
    expect(mark.mock.calls[2]).toEqual(mark.mock.calls[0])
  })

  it('sends a new command after a definite rejection', async () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))
    mark.mockRejectedValueOnce(stateProblem('write_fence_active', 423))
    await conflicts.resolve('challenge-a', DATE, true)

    mark.mockResolvedValueOnce(mutation(saved('challenge-a', true, 3)))
    await conflicts.resolve('challenge-a', DATE, true)

    expect(mark.mock.calls.map((call) => call[2].command_id)).toEqual(['command-1', 'command-2'])
  })

  it('refuses a second resolution while one is in flight', async () => {
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))
    const pending = deferred<challengesApi.CompletionMutationResult>()
    mark.mockReturnValueOnce(pending.promise)

    const first = conflicts.resolve('challenge-a', DATE, true)
    await vi.waitFor(() => expect(mark).toHaveBeenCalledTimes(1))
    expect(await conflicts.resolve('challenge-a', DATE, true)).toEqual({ status: 'busy' })
    pending.resolve(mutation(saved('challenge-a', true, 3)))

    expect((await first).status).toBe('applied')
    expect(mark).toHaveBeenCalledTimes(1)
  })

  it('does not record a late resolution acknowledgement after logout', async () => {
    vi.spyOn(authApi, 'logout').mockResolvedValue(undefined)
    conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))
    const pending = deferred<challengesApi.CompletionMutationResult>()
    mark.mockReturnValueOnce(pending.promise)

    const resolution = conflicts.resolve('challenge-a', DATE, true)
    await vi.waitFor(() => expect(mark).toHaveBeenCalledTimes(1))
    await auth.logOut()
    pending.resolve(mutation(saved('challenge-a', true, 3)))

    expect(await resolution).toEqual({ status: 'discarded' })
    expect(ack).not.toHaveBeenCalled()
    expect(conflicts.conflicts).toEqual({})
  })

  it('reports a missing conflict without sending anything', async () => {
    expect(await conflicts.resolve('challenge-a', DATE, true)).toEqual({ status: 'missing' })
    expect(mark).not.toHaveBeenCalled()
  })

  describe('Story 6.4: restore epoch change', () => {
    /** Drives the real sync coordinator to a new data epoch, as a poll after a restore does. */
    async function changeEpoch(nextEpoch: number): Promise<void> {
      vi.mocked(sync.reconcile).mockRestore()
      sync.setQueryClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }))
      sync.lastEpoch = account.context!.data_epoch
      sync.lastRevision = account.context!.account_revision
      vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({ ...account.context!, account_revision: 1, data_epoch: nextEpoch })
      await sync.reconcile(true)
      sync.stop()
    }

    it('drops every conflict of the old epoch as soon as the coordinator reports the new epoch, and never sends it', async () => {
      const epochsSeen: number[] = []
      sync.onDataEpochChange(() => epochsSeen.push(Object.keys(conflicts.conflicts).length))
      conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))
      conflicts.recordConflict('challenge-b', OTHER_DATE, false, saved('challenge-b', true, 5, OTHER_DATE))

      await changeEpoch(5)

      // Dropped synchronously with the epoch report, before any cache reset or refetch.
      expect(epochsSeen).toEqual([0])
      expect(conflicts.conflicts).toEqual({})
      expect(await conflicts.resolve('challenge-a', DATE, true)).toEqual({ status: 'missing' })
      expect(await conflicts.resolve('challenge-b', OTHER_DATE, false)).toEqual({ status: 'missing' })
      expect(mark).not.toHaveBeenCalled()
      expect(preflight).not.toHaveBeenCalled()
    })

    it('never acknowledges an old-epoch resolution whose response arrives after the epoch change', async () => {
      conflicts.recordConflict('challenge-a', DATE, true, saved('challenge-a', false, 2))
      const pending = deferred<challengesApi.CompletionMutationResult>()
      mark.mockReturnValueOnce(pending.promise)

      const resolution = conflicts.resolve('challenge-a', DATE, true)
      await vi.waitFor(() => expect(mark).toHaveBeenCalledTimes(1))
      await changeEpoch(5)
      pending.resolve(mutation(saved('challenge-a', true, 3), 4))

      expect(await resolution).toEqual({ status: 'discarded' })
      expect(ack).not.toHaveBeenCalled()
      expect(conflicts.conflicts).toEqual({})
      expect(mark).toHaveBeenCalledTimes(1)
    })
  })
})

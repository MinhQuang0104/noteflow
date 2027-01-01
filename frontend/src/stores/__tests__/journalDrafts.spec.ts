import { QueryClient } from '@tanstack/vue-query'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as challengesApi from '../../api/challenges'
import * as accountApi from '../../api/account'
import * as authApi from '../../api/auth'
import { useAccountStore } from '../account'
import { useAuthStore } from '../auth'
import { useJournalDraftsStore } from '../journalDrafts'
import { useSyncStore } from '../sync'

const DATE = '2026-09-27'

function snapshot(
  challengeId: string,
  journal: string | null,
  journalVersion: number,
): challengesApi.JournalSnapshot {
  return { challenge_id: challengeId, local_date: DATE, journal, journal_version: journalVersion }
}

function mutation(
  challengeId: string,
  journal: string | null,
  journalVersion: number,
  dataEpoch = 4,
): challengesApi.JournalMutationResult {
  return {
    journal: snapshot(challengeId, journal, journalVersion),
    account_revision: 12,
    data_epoch: dataEpoch,
  }
}

function versionConflict(
  currentSnapshot: challengesApi.JournalSnapshot,
  currentVersion = currentSnapshot.journal_version,
): challengesApi.ChallengeApiError<challengesApi.JournalProblemDetails> {
  return new challengesApi.ChallengeApiError<challengesApi.JournalProblemDetails>(
    'Version conflict',
    409,
    {
      message: 'Version conflict',
      code: 'version_conflict',
      resource_id: currentSnapshot.challenge_id,
      current_version: currentVersion,
      current_snapshot: currentSnapshot,
    },
  )
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

describe('useJournalDraftsStore', () => {
  let drafts: ReturnType<typeof useJournalDraftsStore>
  let auth: ReturnType<typeof useAuthStore>
  let account: ReturnType<typeof useAccountStore>
  let sync: ReturnType<typeof useSyncStore>

  beforeEach(() => {
    setActivePinia(createPinia())
    auth = useAuthStore()
    account = useAccountStore()
    sync = useSyncStore()
    drafts = useJournalDraftsStore()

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
    vi.spyOn(sync, 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
    vi.spyOn(sync, 'recordMutationAck').mockResolvedValue(true)
    vi.spyOn(challengesApi, 'generateCommandId').mockReturnValue('command-1')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('marks a changed journal dirty immediately after an acknowledged save', async () => {
    vi.spyOn(challengesApi, 'saveChallengeJournal').mockResolvedValue(mutation('challenge-a', 'saved text', 2))
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'saved text')

    await drafts.save('challenge-a', DATE)
    drafts.setDraftText('challenge-a', DATE, 'edited after save')

    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'edited after save',
      status: 'dirty',
      clientRevision: 2,
      acknowledgedClientRevision: 1,
    })
  })

  it('keeps a newer edit dirty when an older revision is acknowledged', async () => {
    const response = deferred<challengesApi.JournalMutationResult>()
    vi.spyOn(challengesApi, 'saveChallengeJournal').mockReturnValue(response.promise)
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'revision one')

    const saving = drafts.save('challenge-a', DATE)
    await vi.waitFor(() => expect(challengesApi.saveChallengeJournal).toHaveBeenCalledOnce())
    drafts.setDraftText('challenge-a', DATE, 'revision two')
    response.resolve(mutation('challenge-a', 'revision one', 2))
    await saving

    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'revision two',
      journalVersion: 2,
      clientRevision: 2,
      acknowledgedClientRevision: 1,
      status: 'dirty',
    })
  })

  it('keeps resource drafts separate and ignores refetches over dirty text and version', () => {
    drafts.hydrate(snapshot('challenge-a', 'server A', 3))
    drafts.hydrate(snapshot('challenge-b', 'server B', 8))
    drafts.setDraftText('challenge-a', DATE, 'local A')

    drafts.hydrate(snapshot('challenge-a', 'refetched A', 9))

    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'local A',
      journalVersion: 3,
      status: 'dirty',
    })
    expect(drafts.getDraft('challenge-b', DATE)).toMatchObject({
      text: 'server B',
      journalVersion: 8,
      status: 'saved',
    })
  })

  it('Story 7.11: a journal loaded in a newer data epoch replaces the old draft, which is kept read-only and never rebased', async () => {
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
    drafts.hydrate(snapshot('challenge-a', 'old server text', 3))
    drafts.setDraftText('challenge-a', DATE, 'local draft')
    account.context!.data_epoch = 5

    drafts.hydrate(snapshot('challenge-a', 'restored server text', 1))

    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'restored server text',
      acknowledgedText: 'restored server text',
      journalVersion: 1,
      dataEpoch: 5,
      status: 'saved',
      pendingCommand: null,
    })
    expect(drafts.getQuarantined('challenge-a', DATE)).toMatchObject([{ text: 'local draft', dataEpoch: 4, status: 'quarantined' }])
    await drafts.save('challenge-a', DATE)
    expect(save).not.toHaveBeenCalled()
  })

  it('does not expose a draft to another owner', () => {
    drafts.hydrate(snapshot('challenge-a', 'owner 42', 1))
    drafts.setDraftText('challenge-a', DATE, 'private draft')
    auth.owner = { id: 43, name: 'Other owner', email: 'other@example.test' }

    expect(drafts.getDraft('challenge-a', DATE)).toBeUndefined()
    drafts.hydrate(snapshot('challenge-a', 'owner 43', 7))
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ text: 'owner 43', ownerId: 43 })

    auth.owner = { id: 42, name: 'Owner', email: 'owner@example.test' }
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ text: 'private draft', ownerId: 42 })
  })

  it('serializes double submissions from preflight through the server acknowledgement', async () => {
    const preflight = deferred<{ allowed: boolean; reason?: string }>()
    const response = deferred<challengesApi.JournalMutationResult>()
    vi.mocked(sync.reconcileBeforeWrite).mockReturnValue(preflight.promise)
    vi.spyOn(challengesApi, 'saveChallengeJournal').mockReturnValue(response.promise)
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'draft')

    const first = drafts.save('challenge-a', DATE)
    const second = drafts.save('challenge-a', DATE)
    await Promise.resolve()

    expect(sync.reconcileBeforeWrite).toHaveBeenCalledOnce()
    expect(challengesApi.saveChallengeJournal).not.toHaveBeenCalled()

    preflight.resolve({ allowed: true })
    await vi.waitFor(() => expect(challengesApi.saveChallengeJournal).toHaveBeenCalledOnce())
    response.resolve(mutation('challenge-a', 'draft', 2))
    await Promise.all([first, second])

    expect(challengesApi.saveChallengeJournal).toHaveBeenCalledOnce()
  })

  it('replays an uncertain command unchanged before allowing a newer revision to save', async () => {
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
    save.mockRejectedValueOnce(new TypeError('network timeout'))
    save.mockResolvedValueOnce(mutation('challenge-a', 'first revision', 2))
    save.mockResolvedValueOnce(mutation('challenge-a', 'second revision', 3))
    vi.mocked(challengesApi.generateCommandId)
      .mockReturnValueOnce('command-original')
      .mockReturnValueOnce('command-newer')
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'first revision')

    await drafts.save('challenge-a', DATE)
    const originalRequest = save.mock.calls[0]
    drafts.setDraftText('challenge-a', DATE, 'second revision')
    await drafts.save('challenge-a', DATE)

    expect(save.mock.calls[1]).toEqual(originalRequest)
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'second revision',
      journalVersion: 2,
      clientRevision: 2,
      acknowledgedClientRevision: 1,
      status: 'dirty',
      pendingCommand: null,
    })
    expect(save).toHaveBeenCalledTimes(2)

    await drafts.save('challenge-a', DATE)

    expect(save).toHaveBeenCalledTimes(3)
    expect(save.mock.calls[2]?.[2]).toMatchObject({
      command_id: 'command-newer',
      data_epoch: 4,
      base_version: 2,
      journal: 'second revision',
    })
  })

  it.each([
    [404, undefined, 'không còn tồn tại'],
    [400, undefined, 'không được chấp nhận'],
    [423, undefined, 'tạm khóa ghi'],
    [422, { journal: ['The journal field must be a string.'] }, 'Dữ liệu nhật ký không hợp lệ.'],
    [422, { local_date: ['The day must be from the challenge start date to the account-today date.'] }, 'Dữ liệu nhật ký không hợp lệ.'],
  ])('Story 7.16 AC-1: a save refused with %i keeps the text and gives a Vietnamese reason', async (status, errors, reason) => {
    vi.spyOn(challengesApi, 'saveChallengeJournal').mockRejectedValue(new challengesApi.ChallengeApiError(
      'Challenge not found', status, undefined, errors ? { message: 'Validation failed', errors } : undefined,
    ))
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'mine')

    await drafts.save('challenge-a', DATE)

    const record = drafts.getDraft('challenge-a', DATE)
    expect(record?.text).toBe('mine')
    expect(record?.error?.message).toContain(reason)
    expect(record?.error?.message).not.toMatch(/Challenge not found|Validation|The /)
  })

  describe('Story 7.13: a save refused for now', () => {
    const refusal = (status: number) => new challengesApi.ChallengeApiError('Refused', status)

    beforeEach(() => {
      let sequence = 0
      vi.mocked(challengesApi.generateCommandId).mockImplementation(() => `command-${++sequence}`)
      drafts.hydrate(snapshot('challenge-a', 'original', 1))
      drafts.setDraftText('challenge-a', DATE, 'mine')
    })

    it.each([419, 429])('sends again after %i without an edit and with a new command', async (status) => {
      const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
        .mockRejectedValueOnce(refusal(status))
        .mockResolvedValueOnce(mutation('challenge-a', 'mine', 2))

      await drafts.save('challenge-a', DATE)
      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
        text: 'mine', status: 'error', error: { kind: 'temporary' }, pendingCommand: null,
      })

      await drafts.save('challenge-a', DATE)
      expect(save.mock.calls.map((call) => call[2].command_id)).toEqual(['command-1', 'command-2'])
      expect(save.mock.calls[1]?.[2]).toMatchObject({ base_version: 1, journal: 'mine' })
      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ text: 'mine', status: 'saved' })
    })

    it('sends the same command again after 408', async () => {
      const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
        .mockRejectedValueOnce(refusal(408))
        .mockResolvedValueOnce(mutation('challenge-a', 'mine', 2))

      await drafts.save('challenge-a', DATE)
      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ text: 'mine', status: 'error', error: { kind: 'network' } })

      await drafts.save('challenge-a', DATE)
      expect(save).toHaveBeenCalledTimes(2)
      expect(save.mock.calls[1]).toEqual(save.mock.calls[0])
      expect(drafts.getDraft('challenge-a', DATE)?.status).toBe('saved')
    })

    it.each([419, 429])('a %i after a try with a lost answer keeps the command, because that try may be saved', async (status) => {
      const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockRejectedValueOnce(refusal(status))
        .mockResolvedValueOnce(mutation('challenge-a', 'mine', 2))

      for (let i = 0; i < 3; i += 1) await drafts.save('challenge-a', DATE)

      expect(save.mock.calls.map((call) => call[2].command_id)).toEqual(['command-1', 'command-1', 'command-1'])
      expect(drafts.getDraft('challenge-a', DATE)?.status).toBe('saved')
    })

    it.each([true, false])('Story 7.16: a held save after a lost answer says that the earlier try is unknown (fenced: %s)', async (fenced) => {
      vi.spyOn(challengesApi, 'saveChallengeJournal').mockRejectedValueOnce(new TypeError('Failed to fetch'))
      await drafts.save('challenge-a', DATE)
      vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValueOnce({
        allowed: false, fenced, reason: 'Tài khoản đang tạm khóa ghi. Nhật ký được giữ lại và chưa được lưu.',
      })
      await drafts.save('challenge-a', DATE)

      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
        text: 'mine',
        status: 'blocked',
        error: { message: 'Chưa xác định được kết quả của lần lưu trước. Tài khoản đang tạm khóa ghi. Nhật ký được giữ lại.' },
      })
    })

    it.each([419, 429])('a conflict choice refused with %i can be made again with a new command', async (status) => {
      const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
        .mockRejectedValueOnce(versionConflict(snapshot('challenge-a', 'theirs', 5)))
        .mockRejectedValueOnce(refusal(status))
        .mockResolvedValueOnce(mutation('challenge-a', 'mine', 6))
      await drafts.save('challenge-a', DATE)

      await drafts.resolveConflict('challenge-a', DATE, 'local', 5, 1)
      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ text: 'mine', status: 'conflict', pendingCommand: null })
      // A plain save never passes the open conflict.
      await drafts.save('challenge-a', DATE)
      expect(save).toHaveBeenCalledTimes(2)

      await drafts.resolveConflict('challenge-a', DATE, 'local', 5, 1)
      expect(save.mock.calls[2]?.[2]).toMatchObject({ command_id: 'command-3', base_version: 5, journal: 'mine' })
      expect(drafts.getDraft('challenge-a', DATE)?.status).toBe('saved')
    })
  })

  it('Story 7.13: tells only an expired session about its own retained drafts', async () => {
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'private draft')
    expect(drafts.hasRetainedDrafts()).toBe(false)

    vi.spyOn(authApi, 'getSession').mockResolvedValue(null)
    await auth.refreshSession()
    expect(drafts.hasRetainedDrafts()).toBe(true)

    // Another owner signs in and that session ends as well, without a draft of its own.
    auth.owner = { id: 43, name: 'Other owner', email: 'other@example.test' }
    auth.status = 'authenticated'
    expect(drafts.hasRetainedDrafts()).toBe(false)
    await auth.refreshSession()
    expect(drafts.hasRetainedDrafts()).toBe(false)
  })

  it('does not apply a late acknowledgement after the authentication generation changes', async () => {
    const response = deferred<challengesApi.JournalMutationResult>()
    vi.spyOn(challengesApi, 'saveChallengeJournal').mockReturnValue(response.promise)
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'pending draft')

    const saving = drafts.save('challenge-a', DATE)
    await vi.waitFor(() => expect(challengesApi.saveChallengeJournal).toHaveBeenCalledOnce())
    auth.generation += 1
    response.resolve(mutation('challenge-a', 'pending draft', 2))
    await saving

    expect(drafts.getDraft('challenge-a', DATE)).toBeUndefined()
    expect(Object.values(drafts.drafts)[0]).toMatchObject({
      text: 'pending draft',
      journalVersion: 1,
      acknowledgedClientRevision: 0,
      status: 'quarantined',
    })
    expect(sync.recordMutationAck).not.toHaveBeenCalled()
  })

  it('does not apply a late transport error after the authentication generation changes', async () => {
    const response = deferred<challengesApi.JournalMutationResult>()
    vi.spyOn(challengesApi, 'saveChallengeJournal').mockReturnValue(response.promise)
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'pending draft')

    const saving = drafts.save('challenge-a', DATE)
    await vi.waitFor(() => expect(challengesApi.saveChallengeJournal).toHaveBeenCalledOnce())
    auth.generation += 1
    response.reject(new TypeError('network timeout'))
    await saving

    expect(drafts.getDraft('challenge-a', DATE)).toBeUndefined()
    expect(Object.values(drafts.drafts)[0]).toMatchObject({
      status: 'quarantined',
      error: { kind: 'stale_context' },
    })
  })

  it('does not apply a late acknowledgement from an earlier data epoch', async () => {
    const response = deferred<challengesApi.JournalMutationResult>()
    vi.spyOn(challengesApi, 'saveChallengeJournal').mockReturnValue(response.promise)
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'pending draft')

    const saving = drafts.save('challenge-a', DATE)
    await vi.waitFor(() => expect(challengesApi.saveChallengeJournal).toHaveBeenCalledOnce())
    account.context!.data_epoch = 5
    response.resolve(mutation('challenge-a', 'pending draft', 2, 4))
    await saving

    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'pending draft',
      journalVersion: 1,
      acknowledgedClientRevision: 0,
      status: 'quarantined',
    })
    expect(sync.recordMutationAck).not.toHaveBeenCalled()
  })

  it('does not apply a late transport error from an earlier data epoch', async () => {
    const response = deferred<challengesApi.JournalMutationResult>()
    vi.spyOn(challengesApi, 'saveChallengeJournal').mockReturnValue(response.promise)
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'pending draft')

    const saving = drafts.save('challenge-a', DATE)
    await vi.waitFor(() => expect(challengesApi.saveChallengeJournal).toHaveBeenCalledOnce())
    account.context!.data_epoch = 5
    response.reject(new TypeError('network timeout'))
    await saving

    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      status: 'quarantined',
      error: { kind: 'stale_context' },
    })
  })

  it('does not submit an existing draft in a different authentication generation', async () => {
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'private draft')
    auth.generation += 1

    await drafts.save('challenge-a', DATE)

    expect(sync.reconcileBeforeWrite).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    expect(drafts.getDraft('challenge-a', DATE)).toBeUndefined()
    expect(Object.values(drafts.drafts)[0]).toMatchObject({ status: 'quarantined' })
  })

  it('keeps an expired draft hidden until same-owner epoch and version reconciliation, then replays the same command', async () => {
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
    save
      .mockRejectedValueOnce(new TypeError('network timeout'))
      .mockResolvedValueOnce(mutation('challenge-a', 'private draft', 2))
    const base = snapshot('challenge-a', 'server baseline', 1)
    drafts.hydrate(base)
    drafts.setDraftText('challenge-a', DATE, 'private draft')

    await drafts.save('challenge-a', DATE)
    const originalRequest = save.mock.calls[0]
    expect(originalRequest).toBeDefined()
    expect(drafts.getDraft('challenge-a', DATE)?.pendingCommand?.request).toEqual(originalRequest?.[2])

    vi.spyOn(authApi, 'getSession').mockResolvedValue(null)
    await auth.refreshSession()

    expect(auth.status).toBe('guest')
    expect(account.context).toBeNull()
    expect(drafts.getDraft('challenge-a', DATE)).toBeUndefined()
    expect(Object.values(drafts.drafts)).toMatchObject([
      { text: 'private draft', status: 'quarantined', pendingCommand: { request: originalRequest?.[2] } },
    ])

    vi.spyOn(authApi, 'login').mockResolvedValue({
      owner: { id: 42, name: 'Owner', email: 'owner@example.test' },
      redirect_to: '/challenges',
    } as authApi.LoginResult)
    await auth.logIn({ email: 'owner@example.test', password: 'secret' })
    expect(drafts.getDraft('challenge-a', DATE)).toBeUndefined()

    vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: DATE,
      week: { start_date: '2026-09-21', end_date: '2026-09-27' },
      account_revision: 12,
      data_epoch: 4,
      write_state: 'open',
    })
    await account.refresh()
    expect(drafts.getDraft('challenge-a', DATE)).toBeUndefined()

    drafts.hydrate(base)
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'private draft',
      status: 'error',
      pendingCommand: { request: originalRequest?.[2] },
    })

    await drafts.save('challenge-a', DATE)

    expect(save).toHaveBeenCalledTimes(2)
    expect(save.mock.calls[1]).toEqual(originalRequest)
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'private draft',
      status: 'saved',
      acknowledgedClientRevision: 1,
      pendingCommand: null,
    })
  })

  it('keeps an expired draft quarantined when the owner returns in a different data epoch', async () => {
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
    save.mockRejectedValueOnce(new TypeError('network timeout'))
    const base = snapshot('challenge-a', 'server baseline', 1)
    drafts.hydrate(base)
    drafts.setDraftText('challenge-a', DATE, 'private draft')

    await drafts.save('challenge-a', DATE)
    const originalRequest = save.mock.calls[0]?.[2]
    expect(originalRequest).toBeDefined()

    vi.spyOn(authApi, 'getSession').mockResolvedValue(null)
    await auth.refreshSession()
    vi.spyOn(authApi, 'login').mockResolvedValue({
      owner: { id: 42, name: 'Owner', email: 'owner@example.test' },
      redirect_to: '/challenges',
    } as authApi.LoginResult)
    await auth.logIn({ email: 'owner@example.test', password: 'secret' })
    vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: DATE,
      week: { start_date: '2026-09-21', end_date: '2026-09-27' },
      account_revision: 13,
      data_epoch: 5,
      write_state: 'open',
    })
    await account.refresh()

    expect(drafts.getDraft('challenge-a', DATE)).toBeUndefined()
    drafts.hydrate(snapshot('challenge-a', 'new epoch server text', 7))
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'new epoch server text',
      dataEpoch: 5,
      status: 'saved',
      pendingCommand: null,
    })
    expect(drafts.getQuarantined('challenge-a', DATE)).toMatchObject([
      { text: 'private draft', dataEpoch: 4, status: 'quarantined', pendingCommand: null },
    ])

    await drafts.save('challenge-a', DATE)

    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0]?.[2]).toEqual(originalRequest)
  })

  it('does not send a journal mutation while the account write state is locked', async () => {
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
    drafts.hydrate(snapshot('challenge-a', 'server baseline', 1))
    drafts.setDraftText('challenge-a', DATE, 'private draft')
    account.context!.write_state = 'locked_for_import'

    await drafts.save('challenge-a', DATE)

    // Story 6.4: the known fence holds the draft without a preflight; it stays dirty and unsaved.
    expect(sync.reconcileBeforeWrite).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ status: 'dirty', text: 'private draft', error: { kind: 'preflight' } })
  })

  it('refreshes auth after a 401 and never retries or exposes the draft before reconciliation', async () => {
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
    save.mockRejectedValueOnce(Object.assign(new Error('expired'), { status: 401 }))
    vi.spyOn(authApi, 'getSession').mockResolvedValue(null)
    drafts.hydrate(snapshot('challenge-a', 'server baseline', 1))
    drafts.setDraftText('challenge-a', DATE, 'private draft')

    await drafts.save('challenge-a', DATE)
    await drafts.save('challenge-a', DATE)

    expect(auth.status).toBe('guest')
    expect(drafts.getDraft('challenge-a', DATE)).toBeUndefined()
    expect(Object.values(drafts.drafts)[0]).toMatchObject({
      text: 'private draft',
      status: 'quarantined',
      requiresReconciliation: true,
    })
    expect(save).toHaveBeenCalledOnce()
  })

  it('counts quarantined work only for the owner currently signed in after session expiry', async () => {
    drafts.hydrate(snapshot('challenge-a', 'server baseline', 1))
    drafts.setDraftText('challenge-a', DATE, 'owner 42 private draft')

    vi.spyOn(authApi, 'getSession').mockResolvedValue(null)
    await auth.refreshSession()

    expect(auth.status).toBe('guest')
    expect(Object.values(drafts.drafts)[0]).toMatchObject({ ownerId: 42, status: 'quarantined' })
    expect(drafts.hasUnsavedDrafts()).toBe(false)

    vi.spyOn(authApi, 'login').mockResolvedValue({
      owner: { id: 43, name: 'Other owner', email: 'other@example.test' },
      redirect_to: '/challenges',
    } as authApi.LoginResult)
    await auth.logIn({ email: 'other@example.test', password: 'secret' })

    expect(drafts.getDraft('challenge-a', DATE)).toBeUndefined()
    expect(drafts.hasUnsavedDrafts()).toBe(false)

    vi.mocked(authApi.login).mockResolvedValue({
      owner: { id: 42, name: 'Owner', email: 'owner@example.test' },
      redirect_to: '/challenges',
    } as authApi.LoginResult)
    await auth.logIn({ email: 'owner@example.test', password: 'secret' })

    expect(drafts.getDraft('challenge-a', DATE)).toBeUndefined()
    expect(drafts.hasUnsavedDrafts()).toBe(true)
  })

  it('keeps same-owner warning work visible while session refresh is pending', async () => {
    const session = deferred<authApi.OwnerSession | null>()
    vi.spyOn(authApi, 'getSession').mockReturnValue(session.promise)
    drafts.hydrate(snapshot('challenge-a', 'server baseline', 1))
    drafts.setDraftText('challenge-a', DATE, 'owner 42 private draft')

    const refreshing = auth.refreshSession()
    await Promise.resolve()

    expect(auth.status).toBe('loading')
    expect(auth.owner).toMatchObject({ id: 42 })
    expect(drafts.hasUnsavedDrafts()).toBe(true)

    session.resolve({ owner: { id: 42, name: 'Owner', email: 'owner@example.test' } })
    await refreshing
  })

  it('keeps typing and accepts a save answer while the same session is checked again', async () => {
    const session = deferred<authApi.OwnerSession | null>()
    vi.spyOn(authApi, 'getSession').mockReturnValue(session.promise)
    const answer = deferred<challengesApi.JournalMutationResult>()
    vi.spyOn(challengesApi, 'saveChallengeJournal').mockReturnValue(answer.promise)
    drafts.hydrate(snapshot('challenge-a', 'server baseline', 1))
    drafts.setDraftText('challenge-a', DATE, 'sent text')
    const saving = drafts.save('challenge-a', DATE)
    await vi.waitFor(() => expect(challengesApi.saveChallengeJournal).toHaveBeenCalled())

    const refreshing = auth.refreshSession()
    expect(auth.status).toBe('loading')
    answer.resolve(mutation('challenge-a', 'sent text', 2))
    await saving
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ status: 'saved', journalVersion: 2 })
    drafts.setDraftText('challenge-a', DATE, 'typed during the check')

    session.resolve({ owner: { id: 42, name: 'Owner', email: 'owner@example.test' } })
    await refreshing
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ text: 'typed during the check', status: 'dirty' })
  })

  it('treats error, conflict, blocked, and unresolved command states as unsaved work', () => {
    drafts.hydrate(snapshot('challenge-a', 'server baseline', 1))
    const record = drafts.getDraft('challenge-a', DATE)
    expect(record).toBeDefined()
    expect(drafts.hasUnsavedDrafts()).toBe(false)

    record!.status = 'error'
    expect(drafts.hasUnsavedDrafts()).toBe(true)
    record!.status = 'conflict'
    expect(drafts.hasUnsavedDrafts()).toBe(true)
    record!.status = 'blocked'
    expect(drafts.hasUnsavedDrafts()).toBe(true)
    record!.status = 'saving'
    record!.pendingCommand = Object.freeze({
      revision: 0,
      ownerId: 42,
      authGeneration: auth.generation,
      dataEpoch: 4,
      request: Object.freeze({ command_id: 'uncertain', data_epoch: 4, base_version: 1, journal: 'server baseline' }),
    })
    expect(drafts.hasUnsavedDrafts()).toBe(true)

    record!.status = 'saved'
    record!.pendingCommand = null
    expect(drafts.hasUnsavedDrafts()).toBe(false)
  })

  it('reconciles a changed same-epoch version as a conflict without changing the local base', () => {
    drafts.hydrate(snapshot('challenge-a', 'server baseline', 1))
    drafts.setDraftText('challenge-a', DATE, 'private draft')
    auth.generation += 1

    drafts.hydrate(snapshot('challenge-a', 'updated on server', 2))

    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'private draft',
      journalVersion: 1,
      status: 'conflict',
      conflictSnapshot: snapshot('challenge-a', 'updated on server', 2),
    })
  })

  it('resolves a conflict with a frozen local choice using the server version and a new command', async () => {
    const serverSnapshot = snapshot('challenge-a', 'server text', 2)
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
      .mockRejectedValueOnce(versionConflict(serverSnapshot))
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'local text')
    await drafts.save('challenge-a', DATE)

    const expectedClientRevision = drafts.getDraft('challenge-a', DATE)!.clientRevision
    vi.mocked(challengesApi.generateCommandId).mockReturnValue('resolve-local')
    const response = deferred<challengesApi.JournalMutationResult>()
    save.mockReturnValueOnce(response.promise)

    const resolving = drafts.resolveConflict('challenge-a', DATE, 'local', 2, expectedClientRevision)
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2))

    expect(save.mock.calls[1]?.[2]).toEqual({
      command_id: 'resolve-local',
      data_epoch: 4,
      base_version: 2,
      journal: 'local text',
    })
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'local text',
      journalVersion: 1,
      pendingCommand: {
        resolution: {
          choice: 'local',
          expectedServerVersion: 2,
          expectedClientRevision,
        },
      },
    })

    response.resolve(mutation('challenge-a', 'local text', 3))
    await resolving

    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'local text',
      acknowledgedText: 'local text',
      journalVersion: 3,
      status: 'saved',
      pendingCommand: null,
      conflictSnapshot: null,
    })
  })

  it('resolves a conflict with the validated server choice and does not retain local text', async () => {
    const serverSnapshot = snapshot('challenge-a', 'server text', 2)
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
      .mockRejectedValueOnce(versionConflict(serverSnapshot))
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'local text')
    await drafts.save('challenge-a', DATE)

    vi.mocked(challengesApi.generateCommandId).mockReturnValue('resolve-server')
    save.mockResolvedValueOnce(mutation('challenge-a', 'server text', 3))
    await drafts.resolveConflict('challenge-a', DATE, 'server', 2, 1)

    expect(save.mock.calls[1]?.[2]).toEqual({
      command_id: 'resolve-server',
      data_epoch: 4,
      base_version: 2,
      journal: 'server text',
    })
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'server text',
      acknowledgedText: 'server text',
      journalVersion: 3,
      status: 'saved',
      conflictSnapshot: null,
    })
  })

  it('cancels a resolution when the owner supplied version or revision is stale', async () => {
    const serverSnapshot = snapshot('challenge-a', 'server text', 2)
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
      .mockRejectedValueOnce(versionConflict(serverSnapshot))
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'local text')
    await drafts.save('challenge-a', DATE)

    await drafts.resolveConflict('challenge-a', DATE, 'local', 1, 1)

    expect(save).toHaveBeenCalledOnce()
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'local text',
      journalVersion: 1,
      status: 'conflict',
      conflictSnapshot: serverSnapshot,
      error: { kind: 'conflict' },
    })
  })

  it('does not send a choice if the conflict snapshot changes during preflight', async () => {
    const serverSnapshot = snapshot('challenge-a', 'server text', 2)
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
      .mockRejectedValueOnce(versionConflict(serverSnapshot))
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'local text')
    await drafts.save('challenge-a', DATE)

    const preflight = deferred<{ allowed: boolean }>()
    vi.mocked(sync.reconcileBeforeWrite).mockReturnValue(preflight.promise)
    const resolving = drafts.resolveConflict('challenge-a', DATE, 'local', 2, 1)
    drafts.getDraft('challenge-a', DATE)!.conflictSnapshot = snapshot('challenge-a', 'new server text', 3)
    preflight.resolve({ allowed: true })
    await resolving

    expect(save).toHaveBeenCalledOnce()
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'local text',
      journalVersion: 1,
      status: 'conflict',
      conflictSnapshot: snapshot('challenge-a', 'new server text', 3),
    })
  })

  it('serializes double conflict resolution submissions from preflight through acknowledgement', async () => {
    const serverSnapshot = snapshot('challenge-a', 'server text', 2)
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
      .mockRejectedValueOnce(versionConflict(serverSnapshot))
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'local text')
    await drafts.save('challenge-a', DATE)

    const preflight = deferred<{ allowed: boolean }>()
    const response = deferred<challengesApi.JournalMutationResult>()
    vi.mocked(sync.reconcileBeforeWrite).mockClear()
    vi.mocked(sync.reconcileBeforeWrite).mockReturnValue(preflight.promise)
    save.mockReturnValueOnce(response.promise)
    vi.mocked(challengesApi.generateCommandId).mockReturnValue('resolve-once')

    const first = drafts.resolveConflict('challenge-a', DATE, 'local', 2, 1)
    const second = drafts.resolveConflict('challenge-a', DATE, 'local', 2, 1)
    await Promise.resolve()

    expect(sync.reconcileBeforeWrite).toHaveBeenCalledOnce()
    expect(save).toHaveBeenCalledOnce()

    preflight.resolve({ allowed: true })
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    response.resolve(mutation('challenge-a', 'local text', 3))
    await Promise.all([first, second])

    expect(save).toHaveBeenCalledTimes(2)
  })

  it('replays an uncertain resolution unchanged even after a newer local edit', async () => {
    const serverSnapshot = snapshot('challenge-a', 'server text', 2)
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
      .mockRejectedValueOnce(versionConflict(serverSnapshot))
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'local text')
    await drafts.save('challenge-a', DATE)

    vi.mocked(challengesApi.generateCommandId).mockReturnValue('resolve-uncertain')
    save.mockRejectedValueOnce(new TypeError('network timeout'))
    save.mockResolvedValueOnce(mutation('challenge-a', 'local text', 3))
    await drafts.resolveConflict('challenge-a', DATE, 'local', 2, 1)

    const firstResolutionRequest = save.mock.calls[1]?.[2]
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'local text',
      status: 'error',
      pendingCommand: {
        request: firstResolutionRequest,
        resolution: { choice: 'local', expectedServerVersion: 2, expectedClientRevision: 1 },
      },
    })

    drafts.setDraftText('challenge-a', DATE, 'newer local text')
    await drafts.save('challenge-a', DATE)

    expect(save.mock.calls[2]?.[2]).toEqual(firstResolutionRequest)
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'newer local text',
      acknowledgedText: 'local text',
      journalVersion: 3,
      acknowledgedClientRevision: 1,
      clientRevision: 2,
      status: 'dirty',
      pendingCommand: null,
    })
  })

  it('updates the conflict snapshot and clears the pending choice when resolution conflicts again', async () => {
    const firstSnapshot = snapshot('challenge-a', 'server text', 2)
    const secondSnapshot = snapshot('challenge-a', 'new server text', 3)
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
      .mockRejectedValueOnce(versionConflict(firstSnapshot))
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'local text')
    await drafts.save('challenge-a', DATE)

    vi.mocked(challengesApi.generateCommandId).mockReturnValue('resolve-conflict-again')
    save.mockRejectedValueOnce(versionConflict(secondSnapshot))
    await drafts.resolveConflict('challenge-a', DATE, 'local', 2, 1)

    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'local text',
      journalVersion: 1,
      status: 'conflict',
      conflictSnapshot: secondSnapshot,
      pendingCommand: null,
      error: { kind: 'conflict' },
    })
  })

  it('does not blind-retry a resolution after a terminal not-found response', async () => {
    const serverSnapshot = snapshot('challenge-a', 'server text', 2)
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
      .mockRejectedValueOnce(versionConflict(serverSnapshot))
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'local text')
    await drafts.save('challenge-a', DATE)

    vi.mocked(challengesApi.generateCommandId).mockReturnValue('resolve-not-found')
    save.mockRejectedValueOnce(Object.assign(new Error('missing resource'), { status: 404 }))
    await drafts.resolveConflict('challenge-a', DATE, 'local', 2, 1)
    await drafts.save('challenge-a', DATE)

    expect(save).toHaveBeenCalledTimes(2)
    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'local text',
      status: 'error',
      pendingCommand: null,
      conflictSnapshot: serverSnapshot,
      error: { kind: 'unexpected' },
    })
  })

  it('quarantines a late resolution acknowledgement after the account epoch changes', async () => {
    const serverSnapshot = snapshot('challenge-a', 'server text', 2)
    const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
      .mockRejectedValueOnce(versionConflict(serverSnapshot))
    drafts.hydrate(snapshot('challenge-a', 'original', 1))
    drafts.setDraftText('challenge-a', DATE, 'local text')
    await drafts.save('challenge-a', DATE)

    const response = deferred<challengesApi.JournalMutationResult>()
    vi.mocked(challengesApi.generateCommandId).mockReturnValue('resolve-epoch')
    save.mockReturnValueOnce(response.promise)
    const resolving = drafts.resolveConflict('challenge-a', DATE, 'local', 2, 1)
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    account.context!.data_epoch = 5
    response.resolve(mutation('challenge-a', 'local text', 3, 4))
    await resolving

    expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
      text: 'local text',
      journalVersion: 1,
      status: 'quarantined',
      pendingCommand: { resolution: { choice: 'local' } },
    })
  })

  describe('Story 7.11: old drafts, clean drafts and refused resolutions', () => {
    async function settle(): Promise<void> {
      for (let i = 0; i < 30; i += 1) await Promise.resolve()
    }

    /** Ends the session and signs an owner in again; the account answers with this data epoch. */
    async function signInAgain(dataEpoch: number, ownerId = 42): Promise<void> {
      vi.spyOn(authApi, 'getSession').mockResolvedValue(null)
      await auth.refreshSession()
      vi.spyOn(authApi, 'login').mockResolvedValue({
        owner: { id: ownerId, name: 'Owner', email: 'owner@example.test' },
        redirect_to: '/challenges',
      } as authApi.LoginResult)
      await auth.logIn({ email: 'owner@example.test', password: 'secret' })
      vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({
        timezone: 'Asia/Ho_Chi_Minh',
        account_date: DATE,
        week: { start_date: '2026-09-21', end_date: '2026-09-27' },
        account_revision: 13,
        data_epoch: dataEpoch,
        write_state: 'open',
      })
      await account.refresh()
      await settle()
    }

    /** Leaves challenge-a in conflict: local text at revision 1 against server text at version 2. */
    async function openConflict() {
      const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
      save.mockRejectedValueOnce(versionConflict(snapshot('challenge-a', 'server text', 2)))
      drafts.hydrate(snapshot('challenge-a', 'original', 1))
      drafts.setDraftText('challenge-a', DATE, 'local text')
      await drafts.save('challenge-a', DATE)
      expect(drafts.getDraft('challenge-a', DATE)?.status).toBe('conflict')
      return save
    }
    const locked = () => new challengesApi.ChallengeApiError('Tài khoản đang tạm khóa ghi.', 423)

    it('AC-1: two restores keep two quarantined drafts of the same day, each discarded on its own', () => {
      drafts.hydrate(snapshot('challenge-a', 'first', 1))
      drafts.setDraftText('challenge-a', DATE, 'before restore one')
      account.context!.data_epoch = 5
      drafts.hydrate(snapshot('challenge-a', 'second', 1))
      drafts.setDraftText('challenge-a', DATE, 'before restore two')
      account.context!.data_epoch = 6
      drafts.hydrate(snapshot('challenge-a', 'third', 1))

      const kept = drafts.getQuarantined('challenge-a', DATE)
      expect(kept.map((record) => record.text)).toEqual(['before restore one', 'before restore two'])
      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ text: 'third', status: 'saved' })

      expect(drafts.discardQuarantined(kept[0]!.quarantineId)).toBe(true)
      expect(drafts.getQuarantined('challenge-a', DATE).map((record) => record.text)).toEqual(['before restore two'])
    })

    it('AC-1, AC-2: after a new login in a newer epoch the old draft is quarantined without opening its day', async () => {
      const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
      drafts.hydrate(snapshot('challenge-gone', 'saved', 1))
      drafts.hydrate(snapshot('challenge-clean', 'saved', 1))
      drafts.setDraftText('challenge-gone', DATE, 'text of a missing challenge')

      await signInAgain(5)

      expect(drafts.quarantinedJournals()).toMatchObject([{ challengeId: 'challenge-gone', text: 'text of a missing challenge' }])
      expect(drafts.drafts).toEqual({})
      drafts.discardQuarantined(drafts.quarantinedJournals()[0]!.quarantineId)
      expect(drafts.hasUnsavedDrafts()).toBe(false)
      expect(save).not.toHaveBeenCalled()
    })

    it('keeps the old drafts of another owner hidden after a login', async () => {
      drafts.hydrate(snapshot('challenge-a', 'saved', 1))
      drafts.setDraftText('challenge-a', DATE, 'text of owner 42')

      await signInAgain(5, 43)

      expect(drafts.quarantinedJournals()).toEqual([])
      expect(drafts.unsavedJournals()).toEqual([])
      expect(drafts.getUnsaved('challenge-a', DATE)).toBeUndefined()
      expect(drafts.discardChanges('challenge-a', DATE)).toBe(false)
      expect(drafts.hasUnsavedDrafts()).toBe(false)
    })

    it('AC-1: ignores a lower journal_version of the same epoch and accepts one of a newer epoch', () => {
      drafts.hydrate(snapshot('challenge-a', 'newer', 5))
      drafts.hydrate(snapshot('challenge-a', 'older', 4))
      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ text: 'newer', journalVersion: 5 })

      drafts.setDraftText('challenge-a', DATE, 'typed')
      auth.generation += 1
      drafts.hydrate(snapshot('challenge-a', 'older', 4))
      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ text: 'typed', acknowledgedText: 'newer', journalVersion: 5, status: 'dirty' })

      account.context!.data_epoch = 5
      drafts.hydrate(snapshot('challenge-a', 'restored', 1))
      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ text: 'restored', journalVersion: 1 })
    })

    it('AC-5: typing and restoring the saved text leaves no unsaved draft', async () => {
      const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
      drafts.hydrate(snapshot('challenge-a', 'saved', 1))
      drafts.setDraftText('challenge-a', DATE, 'saved and more')
      expect(drafts.hasUnsavedDrafts()).toBe(true)

      drafts.setDraftText('challenge-a', DATE, 'saved')

      expect(drafts.getDraft('challenge-a', DATE)?.status).toBe('saved')
      expect(drafts.isDirty('challenge-a', DATE)).toBe(false)
      expect(drafts.hasUnsavedDrafts()).toBe(false)
      await drafts.save('challenge-a', DATE)
      expect(save).not.toHaveBeenCalled()
    })

    it('AC-5: the saved text typed again is still unsaved while a command has an unknown outcome', async () => {
      vi.spyOn(challengesApi, 'saveChallengeJournal').mockRejectedValueOnce(new TypeError('network timeout'))
      drafts.hydrate(snapshot('challenge-a', 'saved', 1))
      drafts.setDraftText('challenge-a', DATE, 'maybe saved')
      await drafts.save('challenge-a', DATE)

      drafts.setDraftText('challenge-a', DATE, 'saved')

      expect(drafts.hasUnsavedDrafts()).toBe(true)
      expect(drafts.getDraft('challenge-a', DATE)?.pendingCommand).not.toBeNull()
    })

    it('AC-5: a draft that returned to the sent text while the save ran is clean after the acknowledgement', async () => {
      const response = deferred<challengesApi.JournalMutationResult>()
      const save = vi.spyOn(challengesApi, 'saveChallengeJournal').mockReturnValue(response.promise)
      drafts.hydrate(snapshot('challenge-a', 'saved', 1))
      drafts.setDraftText('challenge-a', DATE, 'sent')
      const saving = drafts.save('challenge-a', DATE)
      await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
      expect(drafts.discardChanges('challenge-a', DATE)).toBe(false)
      drafts.setDraftText('challenge-a', DATE, 'sent, and more')
      drafts.setDraftText('challenge-a', DATE, 'sent')
      response.resolve(mutation('challenge-a', 'sent', 2))
      await saving

      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ text: 'sent', status: 'saved' })
      expect(drafts.hasUnsavedDrafts()).toBe(false)
    })

    it('AC-5: discarding the changes returns to the saved text, or to the server version of a conflict, and sends nothing', async () => {
      drafts.hydrate(snapshot('challenge-b', 'saved', 1))
      drafts.setDraftText('challenge-b', DATE, 'typed')
      expect(drafts.discardChanges('challenge-b', DATE)).toBe(true)
      expect(drafts.getDraft('challenge-b', DATE)).toMatchObject({ text: 'saved', status: 'saved' })

      const save = await openConflict()
      expect(drafts.discardChanges('challenge-a', DATE)).toBe(true)
      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ text: 'server text', journalVersion: 2, status: 'saved', conflictSnapshot: null })
      expect(drafts.hasUnsavedDrafts()).toBe(false)
      expect(save).toHaveBeenCalledOnce()
    })

    it('a draft waiting for reconciliation after a login of the same epoch can be read and discarded', async () => {
      drafts.hydrate(snapshot('challenge-a', 'saved', 1))
      drafts.setDraftText('challenge-a', DATE, 'typed')
      await signInAgain(4)

      expect(drafts.getDraft('challenge-a', DATE)).toBeUndefined()
      expect(drafts.getUnsaved('challenge-a', DATE)).toMatchObject({ text: 'typed' })
      expect(drafts.discardChanges('challenge-a', DATE)).toBe(true)
      expect(drafts.getUnsaved('challenge-a', DATE)).toBeUndefined()
      expect(drafts.hasUnsavedDrafts()).toBe(false)
    })

    it('AC-6: a 423 on a resolution allows the other choice with a new command', async () => {
      const save = await openConflict()
      vi.mocked(challengesApi.generateCommandId).mockReturnValueOnce('resolve-local').mockReturnValueOnce('resolve-server')
      save.mockRejectedValueOnce(locked())
      await drafts.resolveConflict('challenge-a', DATE, 'local', 2, 1)

      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({
        status: 'conflict',
        pendingCommand: null,
        conflictSnapshot: { journal_version: 2 },
        error: { message: expect.stringContaining('Tài khoản đang tạm khóa ghi.') },
      })

      save.mockResolvedValueOnce(mutation('challenge-a', 'server text', 3))
      await drafts.resolveConflict('challenge-a', DATE, 'server', 2, 1)

      expect(save.mock.calls.slice(1).map((call) => [call[2].command_id, call[2].journal])).toEqual([
        ['resolve-local', 'local text'],
        ['resolve-server', 'server text'],
      ])
      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ text: 'server text', status: 'saved' })
    })

    it('AC-6: a resolution with an unknown outcome is never replaced, also when its repeat is refused with 423', async () => {
      const save = await openConflict()
      vi.mocked(challengesApi.generateCommandId).mockReturnValue('resolve-local')
      save.mockRejectedValueOnce(new TypeError('network timeout'))
      await drafts.resolveConflict('challenge-a', DATE, 'local', 2, 1)
      await drafts.resolveConflict('challenge-a', DATE, 'server', 2, 1)
      expect(save).toHaveBeenCalledTimes(2)

      // The first request may have been applied, so this refusal says nothing about it.
      save.mockRejectedValueOnce(locked())
      await drafts.resolveConflict('challenge-a', DATE, 'local', 2, 1)
      expect(save).toHaveBeenCalledTimes(3)
      await drafts.resolveConflict('challenge-a', DATE, 'server', 2, 1)
      expect(save).toHaveBeenCalledTimes(3)

      save.mockResolvedValueOnce(mutation('challenge-a', 'local text', 3))
      await drafts.resolveConflict('challenge-a', DATE, 'local', 2, 1)
      expect(save.mock.calls[2]).toEqual(save.mock.calls[1])
      expect(save.mock.calls[3]).toEqual(save.mock.calls[1])
      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ text: 'local text', status: 'saved' })
    })
  })

  describe('Story 6.4: restore epoch quarantine and the write fence', () => {
    async function settle(): Promise<void> {
      for (let i = 0; i < 30; i += 1) await Promise.resolve()
    }

    /** Drives the real sync coordinator to a new data epoch, as a poll after a restore does. */
    async function changeEpoch(nextEpoch: number): Promise<void> {
      sync.setQueryClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }))
      sync.lastEpoch = account.context!.data_epoch
      sync.lastRevision = account.context!.account_revision
      vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({
        ...account.context!,
        account_revision: 1,
        data_epoch: nextEpoch,
        write_state: 'open',
      })
      await sync.reconcile(true)
      sync.stop()
      await settle()
    }

    it('quarantines dirty, saving and retrying journals of the old epoch with their text and never sends them again', async () => {
      const saving = deferred<challengesApi.JournalMutationResult>()
      const save = vi.spyOn(challengesApi, 'saveChallengeJournal').mockImplementation((challengeId) => {
        if (challengeId === 'challenge-saving') return saving.promise
        return Promise.reject(new TypeError('Failed to fetch'))
      })
      for (const id of ['challenge-dirty', 'challenge-saving', 'challenge-retry', 'challenge-clean']) {
        drafts.hydrate(snapshot(id, 'saved', 1))
      }
      drafts.setDraftText('challenge-saving', DATE, 'saving text')
      void drafts.save('challenge-saving', DATE)
      drafts.setDraftText('challenge-retry', DATE, 'retry text')
      await drafts.save('challenge-retry', DATE)
      expect(drafts.getDraft('challenge-retry', DATE)).toMatchObject({ status: 'error', error: { kind: 'network' } })
      drafts.setDraftText('challenge-dirty', DATE, 'dirty text')
      await settle()
      expect(save).toHaveBeenCalledTimes(2)

      await changeEpoch(5)

      for (const id of ['challenge-dirty', 'challenge-saving', 'challenge-retry', 'challenge-clean']) {
        expect(drafts.getDraft(id, DATE)).toBeUndefined()
      }
      expect(drafts.getQuarantined('challenge-clean', DATE)).toEqual([])
      expect(drafts.getQuarantined('challenge-dirty', DATE)).toMatchObject([{ status: 'quarantined', text: 'dirty text', pendingCommand: null }])
      expect(drafts.getQuarantined('challenge-saving', DATE)).toMatchObject([{ status: 'quarantined', text: 'saving text', pendingCommand: null }])
      expect(drafts.getQuarantined('challenge-retry', DATE)).toMatchObject([{ status: 'quarantined', text: 'retry text', pendingCommand: null }])
      expect(drafts.quarantinedJournals()).toHaveLength(3)

      // The late ACK of the old epoch is dropped.
      saving.resolve(mutation('challenge-saving', 'saving text', 2, 4))
      await settle()
      expect(sync.recordMutationAck).not.toHaveBeenCalled()

      // The restored journal seeds a fresh saved draft; the old ones are never sent.
      drafts.hydrate(snapshot('challenge-dirty', 'restored', 1))
      expect(drafts.getDraft('challenge-dirty', DATE)).toMatchObject({ status: 'saved', text: 'restored', dataEpoch: 5 })
      for (const id of ['challenge-saving', 'challenge-retry']) await drafts.save(id, DATE)
      expect(save).toHaveBeenCalledTimes(2)
      expect(drafts.hasUnsavedDrafts()).toBe(true)

      const oldDraft = drafts.getQuarantined('challenge-dirty', DATE)[0]!
      expect(drafts.discardQuarantined(oldDraft.quarantineId)).toBe(true)
      expect(drafts.discardQuarantined(oldDraft.quarantineId)).toBe(false)
      for (const record of drafts.quarantinedJournals()) expect(drafts.discardQuarantined(record.quarantineId)).toBe(true)
      expect(drafts.quarantinedJournals()).toHaveLength(0)
      expect(drafts.getDraft('challenge-dirty', DATE)).toMatchObject({ status: 'saved', text: 'restored' })
      expect(drafts.hasUnsavedDrafts()).toBe(false)
    })

    it('keeps a journal typed while importing dirty and sends it once only after the fence opens in the same epoch', async () => {
      const save = vi.spyOn(challengesApi, 'saveChallengeJournal').mockImplementation(async (challengeId, _date, request) =>
        mutation(challengeId, request.journal, 2, 4))
      drafts.hydrate(snapshot('challenge-a', 'saved', 1))
      account.context = { ...account.context!, write_state: 'locked_for_import' }

      drafts.setDraftText('challenge-a', DATE, 'typed while importing')
      await drafts.save('challenge-a', DATE)
      expect(save).not.toHaveBeenCalled()
      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ status: 'dirty', text: 'typed while importing' })

      account.context = { ...account.context!, write_state: 'open' }
      await settle()

      expect(save).toHaveBeenCalledOnce()
      expect(save.mock.calls[0]?.[2]).toMatchObject({ journal: 'typed while importing', data_epoch: 4 })
      expect(drafts.getDraft('challenge-a', DATE)).toMatchObject({ status: 'saved', text: 'typed while importing' })
    })

    it('quarantines a journal typed while importing when the fence opens in a new epoch, and never sends it', async () => {
      const save = vi.spyOn(challengesApi, 'saveChallengeJournal')
      drafts.hydrate(snapshot('challenge-a', 'saved', 1))
      account.context = { ...account.context!, write_state: 'locked_for_import' }
      drafts.setDraftText('challenge-a', DATE, 'typed while importing')
      await drafts.save('challenge-a', DATE)

      await changeEpoch(5)

      expect(save).not.toHaveBeenCalled()
      expect(drafts.getDraft('challenge-a', DATE)).toBeUndefined()
      expect(drafts.getQuarantined('challenge-a', DATE)).toMatchObject([{ status: 'quarantined', text: 'typed while importing' }])
    })

    it('drops epoch-quarantined journals on logout', async () => {
      vi.spyOn(authApi, 'logout').mockResolvedValue(undefined)
      drafts.hydrate(snapshot('challenge-a', 'saved', 1))
      drafts.setDraftText('challenge-a', DATE, 'private')
      await changeEpoch(5)
      expect(drafts.quarantinedJournals()).toHaveLength(1)

      await auth.logOut()

      expect(drafts.quarantinedDrafts).toEqual({})
    })
  })
})

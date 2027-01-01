import { QueryClient, QueryObserver, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as accountApi from '../../api/account'
import * as authApi from '../../api/auth'
import * as backupApi from '../../api/backup'
import type { BackupImportOperation } from '../../api/backup'
import { completionRangeQueryKey } from '../../api/challenges'
import * as notebooksApi from '../../api/notebooks'
import type { Notebook } from '../../api/notebooks'
import * as notesApi from '../../api/notes'
import NotesView from '../../views/NotesView.vue'
import { useAccountStore } from '../account'
import { useAuthStore } from '../auth'
import { NOTE_SAVE_DELAY_MS, useNoteDraftsStore } from '../noteDrafts'
import { OWNER_QUERY_ROOTS, useSyncStore } from '../sync'

/**
 * One key of each owner query the app registers, spelled as its component builds it,
 * so the epoch reset is proven against the real caches and not against keys made up
 * for the test.
 */
const APP_OWNER_QUERY_KEYS = [
  ['challenges'], // ChallengesView, TodayView
  completionRangeQueryKey('2026-09-01', '2026-10-13'), // CalendarMonthGrid, CalendarView
  ['challenges', 'challenge-a', 'progress'], // ChallengeProgressSummary, ChallengeTargetEditor
  ['challenges', 'challenge-a', 'week-days', '2026-09-15'], // ChallengeWeekHistory
  ['archived-challenges'], // ChallengesView
  ['challenge-journal', 'challenge-a', '2026-09-19'], // ChallengeJournalEditor
  ['notebooks'], // NotesView
  ['notes', 'nb'], // NotesView
  ['events', 'day', '2026-09-19'], // TodayEvents, CalendarView
  ['events', 'month', '2026-08-31'], // CalendarMonthGrid
] as const

/** True for a refetch or invalidation whose caller waits for its failure. */
const asksForFailures = (options: unknown) => (options as { throwOnError?: boolean } | undefined)?.throwOnError === true

describe('OWNER_QUERY_ROOTS', () => {
  it('names exactly the roots of the owner queries the app registers, with no key that matches nothing', () => {
    const appRoots = [...new Set(APP_OWNER_QUERY_KEYS.map((key) => key[0]))].sort()
    expect(OWNER_QUERY_ROOTS.map((root) => root[0]).sort()).toEqual(appRoots)
    // Note search keeps no query cache; the open search overlay reruns itself on an epoch change.
    expect(OWNER_QUERY_ROOTS.map((root) => root[0])).not.toContain('note-search')
  })
})

describe('useSyncStore', () => {
  let queryClient: QueryClient
  let pinia: ReturnType<typeof createPinia>

  beforeEach(() => {
    vi.useFakeTimers()
    pinia = createPinia()
    setActivePinia(pinia)
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    })

    // Default mock account context
    vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    })
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function prepareAuthenticatedSync() {
    const auth = useAuthStore()
    const account = useAccountStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.generation = 1
    auth.status = 'authenticated'
    account.context = {
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    }
    account.status = 'ready'
    sync.lastEpoch = 1
    sync.lastRevision = 1
    return sync
  }

  function createDeferredInvalidation() {
    let resolve!: () => void
    let reject!: (error: Error) => void
    const promise = new Promise<void>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise
      reject = rejectPromise
    })
    return { promise, resolve, reject }
  }

  async function flushPendingConvergence() {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  }

  function observeDelayedJournal() {
    const deferred = createDeferredInvalidation()
    const queryKey = ['challenge-journal', 'challenge-a', '2026-09-19'] as const
    let delayFetch = true
    const observer = new QueryObserver(queryClient, {
      queryKey,
      initialData: {
        journal: { challenge_id: 'challenge-a', local_date: '2026-09-19', journal: 'cached journal', journal_version: 1 },
      },
      staleTime: Infinity,
      queryFn: async () => {
        if (delayFetch) await deferred.promise
        return {
          journal: { challenge_id: 'challenge-a', local_date: '2026-09-19', journal: 'fresh journal', journal_version: 2 },
        }
      },
      retry: false,
    })
    const unsubscribe = observer.subscribe(() => {})
    return {
      queryKey,
      deferred,
      finish: (outcome: 'success' | 'failure') => {
        delayFetch = false
        if (outcome === 'failure') deferred.reject(new Error('journal request failed'))
        else deferred.resolve()
      },
      unsubscribe,
    }
  }

  it.each(['logout', 'reset', 'expiry', 'epoch'] as const)(
    'fences late journal refetch callbacks after %s (D-F1)',
    async (transition) => {
      for (const outcome of ['success', 'failure'] as const) {
        const sync = prepareAuthenticatedSync()
        const auth = useAuthStore()
        const account = useAccountStore()
        vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...account.context!, account_revision: 2 })
        const journal = observeDelayedJournal()
        const pending = sync.start()
        await flushPendingConvergence()
        expect(queryClient.getQueryState(journal.queryKey)?.fetchStatus).toBe('fetching')

        if (transition === 'logout') {
          auth.generation++
          auth.status = 'guest'
          sync.reset()
        } else if (transition === 'reset') {
          sync.reset()
        } else if (transition === 'expiry') {
          vi.spyOn(authApi, 'getSession').mockResolvedValue(null)
          await auth.refreshSession()
        } else {
          account.context = { ...account.context!, data_epoch: 2 }
          sync.lastEpoch = 2
        }
        await flushPendingConvergence()
        const state = {
          status: sync.syncStatus,
          error: sync.syncError,
          pending: sync.pendingConvergence,
          failures: sync.consecutiveFailures,
        }

        journal.finish(outcome)
        try {
          expect(await pending).toBe(false)
          expect({
            status: sync.syncStatus,
            error: sync.syncError,
            pending: sync.pendingConvergence,
            failures: sync.consecutiveFailures,
          }).toEqual(state)
        } finally {
          journal.unsubscribe()
          sync.stop()
          sync.reset()
          queryClient.clear()
        }
      }
    },
  )

  it.each([
    ['offline', 'failure'], ['hidden', 'failure'],
    ['offline', 'success'], ['hidden', 'success'],
  ] as const)('keeps %s paused after journal refetch %s and retries the same revision (D-F2)', async (transition, outcome) => {
    const sync = prepareAuthenticatedSync()
    vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...useAccountStore().context!, account_revision: 2 })
    const journal = observeDelayedJournal()
    const pending = sync.start()
    await flushPendingConvergence()
    expect(queryClient.getQueryState(journal.queryKey)?.fetchStatus).toBe('fetching')
    if (transition === 'offline') sync.handleOnlineStatusChange(false)
    else sync.handleVisibilityChange(false)
    journal.finish(outcome)

    try {
      expect(await pending).toBe(false)
      expect(sync.syncStatus).toBe('paused')
      expect(sync.syncError).toBeNull()
      expect(sync.consecutiveFailures).toBe(0)
      expect(sync.pendingConvergence).toBe(true)
      const expectedJournal = outcome === 'failure'
        ? { journal: 'cached journal', journal_version: 1 }
        : { journal: 'fresh journal', journal_version: 2 }
      expect(queryClient.getQueryData(journal.queryKey)).toMatchObject({ journal: expectedJournal })

      // Avoid an automatic resume: explicitly exercise equal-revision convergence.
      sync.stop()
      sync.isOnline = true
      sync.isVisible = true
      expect(await sync.reconcile()).toBe(true)
      expect(sync.lastRevision).toBe(2)
      expect(queryClient.getQueryData(journal.queryKey)).toMatchObject({ journal: { journal: 'fresh journal', journal_version: 2 } })
      expect(sync.pendingConvergence).toBe(false)
      expect(sync.syncStatus).toBe('synced')
    } finally {
      journal.unsubscribe()
      sync.stop()
    }
  })

  it.each([
    ['offline', 'success'], ['hidden', 'success'],
    ['offline', 'failure'], ['hidden', 'failure'],
  ] as const)('keeps %s paused after ACK invalidation %s without losing the committed revision (D-F3)', async (transition, outcome) => {
    const sync = prepareAuthenticatedSync()
    const journal = observeDelayedJournal()
    expect(await sync.recordMutationAck(2, 1, 1)).toBe(true)
    await flushPendingConvergence()
    expect(queryClient.getQueryState(journal.queryKey)?.fetchStatus).toBe('fetching')
    if (transition === 'offline') sync.handleOnlineStatusChange(false)
    else sync.handleVisibilityChange(false)
    journal.finish(outcome)

    try {
      await vi.waitFor(() => expect(queryClient.getQueryState(journal.queryKey)?.fetchStatus).toBe('idle'))
      await flushPendingConvergence()
      expect(sync.syncStatus).toBe('paused')
      expect(sync.syncError).toBeNull()
      expect(sync.pendingConvergence).toBe(true)
      expect(sync.consecutiveFailures).toBe(0)
      expect(sync.lastRevision).toBe(2)
      expect(useAccountStore().context?.account_revision).toBe(2)
    } finally {
      journal.unsubscribe()
      sync.stop()
    }
  })

  it.each(['success', 'failure'] as const)('does not let an older poll %s overwrite a newer ACK convergence failure', async (outcome) => {
    const sync = prepareAuthenticatedSync()
    const refetch = createDeferredInvalidation()
    const invalidation = createDeferredInvalidation()
    vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...useAccountStore().context!, account_revision: 2 })
    // Only calls that ask for it report a failure, as the real client does.
    vi.spyOn(queryClient, 'refetchQueries').mockImplementation((_filters, options) =>
      asksForFailures(options) ? refetch.promise : Promise.resolve())
    vi.spyOn(queryClient, 'invalidateQueries').mockImplementation((_filters, options) =>
      asksForFailures(options) ? invalidation.promise : Promise.resolve())

    const pending = sync.start()
    await flushPendingConvergence()
    expect(sync.lastRevision).toBe(2)
    expect(await sync.recordMutationAck(3, 1, 1)).toBe(true)
    invalidation.reject(new Error('newer ACK convergence failed'))
    await vi.waitFor(() => expect(sync.syncStatus).toBe('error'))
    const error = sync.syncError
    if (outcome === 'success') refetch.resolve()
    else refetch.reject(new Error('older poll failed'))

    try {
      expect(await pending).toBe(false)
      expect(sync.lastRevision).toBe(3)
      expect(sync.syncStatus).toBe('error')
      expect(sync.syncError).toBe(error)
      expect(sync.pendingConvergence).toBe(true)
      expect(sync.consecutiveFailures).toBe(1)
    } finally {
      sync.stop()
    }
  })

  it('initializes in idle state and starts polling when authenticated', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)

    expect(sync.syncStatus).toBe('idle')

    auth.status = 'authenticated'
    await sync.start()

    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(1)
    expect(sync.lastRevision).toBe(1)
    expect(sync.lastEpoch).toBe(1)
    expect(sync.lastWriteState).toBe('open')
    expect(sync.syncStatus).toBe('synced')
    expect(sync.syncError).toBeNull()

    // Advance 5 seconds: second poll executes
    await vi.advanceTimersByTimeAsync(5000)
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(2)

    sync.stop()
  })

  it('serializes a timer poll and foreground reconcile through one account request', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    await sync.start()

    let resolveTimerRequest!: (value: accountApi.AccountContext) => void
    vi.mocked(accountApi.getAccountContext).mockImplementationOnce(
      () => new Promise(resolve => { resolveTimerRequest = resolve }),
    )
    vi.spyOn(queryClient, 'refetchQueries').mockResolvedValue()

    vi.advanceTimersByTime(5000)
    await Promise.resolve()
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(2)

    const foreground = sync.reconcile()
    await Promise.resolve()
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(2)

    resolveTimerRequest({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 2,
      data_epoch: 1,
      write_state: 'open',
    })

    expect(await foreground).toBe(true)
    sync.stop()
  })

  it('preserves paused state when an account request fails after going offline', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    let rejectAccount!: (error: Error) => void
    vi.mocked(accountApi.getAccountContext).mockImplementationOnce(
      () => new Promise((_, reject) => { rejectAccount = reject }),
    )

    const pending = sync.start()
    sync.handleOnlineStatusChange(false)
    rejectAccount(new Error('network disconnected'))

    expect(await pending).toBe(false)
    expect(sync.syncStatus).toBe('paused')
    expect(sync.syncError).toBeNull()
    expect(sync.consecutiveFailures).toBe(0)
    sync.stop()
  })

  it('keeps auth recoverable and retries after session refresh rejects', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'
    auth.owner = { id: 1, name: 'Owner', email: 'owner@example.test' }

    vi.mocked(accountApi.getAccountContext).mockRejectedValueOnce({ status: 401 })
    vi.spyOn(authApi, 'getSession').mockRejectedValueOnce(new Error('session endpoint unavailable'))

    const firstAttempt = sync.start()
    expect(await firstAttempt).toBe(false)
    expect(auth.status).toBe('authenticated')
    expect(sync.syncStatus).toBe('error')
    expect(sync.syncError).toContain('phiên')

    vi.mocked(accountApi.getAccountContext).mockResolvedValueOnce({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    })
    await vi.advanceTimersByTimeAsync(10000)

    expect(auth.status).toBe('authenticated')
    expect(sync.syncStatus).toBe('synced')
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(2)
    sync.stop()
  })

  it('detects higher revision, refetches query caches, and does not regress revision', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    const refetchSpy = vi.spyOn(queryClient, 'refetchQueries').mockResolvedValue()

    await sync.start()
    expect(sync.lastRevision).toBe(1)
    refetchSpy.mockClear()

    // Second poll returns revision 2
    vi.spyOn(accountApi, 'getAccountContext').mockResolvedValueOnce({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 2,
      data_epoch: 1,
      write_state: 'open',
    })

    await vi.advanceTimersByTimeAsync(5000)

    expect(sync.lastRevision).toBe(2)
    expect(refetchSpy).toHaveBeenCalledWith({ queryKey: ['challenges'], type: 'active' }, { throwOnError: true })
    expect(refetchSpy).toHaveBeenCalledWith({ queryKey: ['challenge-journal'], type: 'active' }, { throwOnError: true })

    // Third poll returns revision 2 (same): does not refetch again
    refetchSpy.mockClear()
    vi.spyOn(accountApi, 'getAccountContext').mockResolvedValueOnce({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 2,
      data_epoch: 1,
      write_state: 'open',
    })

    await vi.advanceTimersByTimeAsync(5000)
    expect(refetchSpy).not.toHaveBeenCalled()

    sync.stop()
  })

  it('refetches an active journal QueryObserver when the account revision advances', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    const queryKey = ['challenge-journal', 'challenge-a', '2026-09-19'] as const
    let fetchCount = 0
    const observer = new QueryObserver(queryClient, {
      queryKey,
      queryFn: async () => {
        fetchCount += 1
        return {
          journal: {
            challenge_id: 'challenge-a',
            local_date: '2026-09-19',
            journal: `journal ${fetchCount}`,
            journal_version: fetchCount,
          },
        }
      },
      retry: false,
    })
    const unsubscribe = observer.subscribe(() => {})

    try {
      await vi.waitFor(() => expect(fetchCount).toBe(1))
      await sync.start()
      vi.mocked(accountApi.getAccountContext).mockResolvedValueOnce({
        timezone: 'Asia/Ho_Chi_Minh',
        account_date: '2026-09-19',
        week: { start_date: '2026-09-15', end_date: '2026-09-21' },
        account_revision: 2,
        data_epoch: 1,
        write_state: 'open',
      })

      expect(await sync.reconcile()).toBe(true)
      expect(fetchCount).toBe(2)
      expect(queryClient.getQueryData(queryKey)).toMatchObject({
        journal: { journal: 'journal 2', journal_version: 2 },
      })
    } finally {
      unsubscribe()
      sync.stop()
    }
  })

  it('detects epoch change, resets queries, and updates lastEpoch (S14-F03)', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    const resetSpy = vi.spyOn(queryClient, 'resetQueries').mockResolvedValue()

    await sync.start()
    expect(sync.lastEpoch).toBe(1)
    resetSpy.mockClear()

    // Epoch changes to 2
    vi.spyOn(accountApi, 'getAccountContext').mockResolvedValueOnce({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 2,
      write_state: 'open',
    })

    await vi.advanceTimersByTimeAsync(5000)

    expect(sync.lastEpoch).toBe(2)
    expect(resetSpy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['challenges'] }), { throwOnError: true })
    expect(resetSpy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['challenge-journal'] }), { throwOnError: true })

    sync.stop()
  })

  it('resets and refetches an active journal QueryObserver on an epoch change', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    const queryKey = ['challenge-journal', 'challenge-a', '2026-09-19'] as const
    let epoch = 1
    let fetchCount = 0
    const observer = new QueryObserver(queryClient, {
      queryKey,
      queryFn: async () => {
        fetchCount += 1
        return {
          journal: {
            challenge_id: 'challenge-a',
            local_date: '2026-09-19',
            journal: `epoch ${epoch}`,
            journal_version: epoch,
          },
        }
      },
      retry: false,
    })
    const unsubscribe = observer.subscribe(() => {})

    try {
      await vi.waitFor(() => expect(fetchCount).toBe(1))
      await sync.start()
      epoch = 2
      vi.mocked(accountApi.getAccountContext).mockResolvedValueOnce({
        timezone: 'Asia/Ho_Chi_Minh',
        account_date: '2026-09-19',
        week: { start_date: '2026-09-15', end_date: '2026-09-21' },
        account_revision: 1,
        data_epoch: 2,
        write_state: 'open',
      })

      expect(await sync.reconcile()).toBe(true)
      expect(fetchCount).toBe(2)
      expect(queryClient.getQueryData(queryKey)).toMatchObject({
        journal: { journal: 'epoch 2', journal_version: 2 },
      })
    } finally {
      unsubscribe()
      sync.stop()
    }
  })

  it('pauses polling when document becomes hidden, resumes and reconciles on visible', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    await sync.start()
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(1)

    // Simulate tab hidden
    sync.handleVisibilityChange(false)
    expect(sync.isVisible).toBe(false)
    expect(sync.syncStatus).toBe('paused')

    // Advance 15 seconds: no polling occurs while hidden
    await vi.advanceTimersByTimeAsync(15000)
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(1)

    // Tab becomes visible: immediate reconcile happens
    sync.handleVisibilityChange(true)
    expect(sync.isVisible).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(2)

    sync.stop()
  })

  it('pauses polling when offline, resumes and reconciles on online (AC2)', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    await sync.start()
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(1)

    // Offline event
    sync.handleOnlineStatusChange(false)
    expect(sync.isOnline).toBe(false)
    expect(sync.syncStatus).toBe('paused')

    // Advance 15 seconds: no polling occurs while offline
    await vi.advanceTimersByTimeAsync(15000)
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(1)

    // Online event: immediate reconcile happens
    sync.handleOnlineStatusChange(true)
    expect(sync.isOnline).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(2)

    sync.stop()
  })

  it('stops polling immediately on logout or 401', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    await sync.start()
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(1)

    // Log out
    auth.status = 'guest'
    sync.handleAuthStatusChange('guest')

    await vi.advanceTimersByTimeAsync(15000)
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(1)

    // Test 401 handling
    auth.status = 'authenticated'
    const refreshSessionSpy = vi.spyOn(auth, 'refreshSession').mockResolvedValue(false)
    vi.spyOn(accountApi, 'getAccountContext').mockRejectedValueOnce({ status: 401 })

    await sync.start()

    expect(refreshSessionSpy).toHaveBeenCalled()
    expect(sync.syncStatus).toBe('idle')

    sync.stop()
  })

  it('joins active in-flight reconcile promise instead of returning false immediately (S14-F01)', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    let resolveSlowCall: ((value: accountApi.AccountContext) => void) | null = null
    vi.spyOn(accountApi, 'getAccountContext').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSlowCall = resolve
        }),
    )

    // First call starts reconcile and is in flight
    const p1 = sync.reconcile()
    expect(sync.inFlight).toBe(true)
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(1)

    // Second call starts while first is in flight: it must JOIN the in-flight promise
    const p2 = sync.reconcile()
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(1)

    resolveSlowCall!({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    })

    const [res1, res2] = await Promise.all([p1, p2])
    expect(res1).toBe(true)
    expect(res2).toBe(true)
    expect(sync.inFlight).toBe(false)

    sync.stop()
  })

  it('reconcileBeforeWrite fails closed when cached context is ready/open but reconcile fails (S14-F01)', async () => {
    const auth = useAuthStore()
    const account = useAccountStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    // Seed account store with cached open context
    account.context = {
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    }
    account.status = 'ready'

    // Server request now fails
    vi.spyOn(accountApi, 'getAccountContext').mockRejectedValueOnce(new Error('Network disconnected'))

    // reconcileBeforeWrite MUST fail closed and not blindly allow write based on stale cache
    const check = await sync.reconcileBeforeWrite()
    expect(check.allowed).toBe(false)
    expect(check.reason).toContain('Không thể đồng bộ')

    sync.stop()
  })

  it('reconcileBeforeWrite fails closed when offline or hidden (S14-F01)', async () => {
    const auth = useAuthStore()
    const account = useAccountStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    account.context = {
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    }
    account.status = 'ready'

    // Offline test
    sync.handleOnlineStatusChange(false)
    const offlineCheck = await sync.reconcileBeforeWrite()
    expect(offlineCheck.allowed).toBe(false)
    expect(offlineCheck.reason).toContain('kết nối mạng')

    sync.handleOnlineStatusChange(true)

    // Hidden test
    sync.handleVisibilityChange(false)
    const hiddenCheck = await sync.reconcileBeforeWrite()
    expect(hiddenCheck.allowed).toBe(false)
    expect(hiddenCheck.reason).toContain('ẩn')

    sync.stop()
  })

  it('prevents stale account response from overwriting newer mutation ACK (S14-F02)', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    await sync.start()
    expect(sync.lastRevision).toBe(1)

    // Client performs mutation and records ACK at revision 3
    sync.recordMutationAck(3, 1, auth.generation)
    expect(sync.lastRevision).toBe(3)

    // Server poll returns stale revision 2 (e.g. from replica lag or delayed request)
    vi.spyOn(accountApi, 'getAccountContext').mockResolvedValueOnce({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 2,
      data_epoch: 1,
      write_state: 'open',
    })

    await vi.advanceTimersByTimeAsync(5000)

    // lastRevision MUST NOT regress to 2!
    expect(sync.lastRevision).toBe(3)

    sync.stop()
  })

  it('discards stale mutation ACK with outdated auth generation or older epoch (S14-F02)', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'
    auth.generation = 2

    await sync.start()
    expect(sync.lastRevision).toBe(1)

    // Mutation ACK from previous session (generation 1) is discarded
    sync.recordMutationAck(5, 1, 1)
    expect(sync.lastRevision).toBe(1)

    // Mutation ACK from newer session (generation 2) is accepted
    sync.recordMutationAck(5, 1, 2)
    expect(sync.lastRevision).toBe(5)

    // Mutation ACK with older epoch is discarded
    sync.lastEpoch = 2
    sync.recordMutationAck(10, 1, 2)
    expect(sync.lastRevision).toBe(5)

    sync.stop()
  })

  it('Story 7.6: accepts a mutation ACK during a session check only for the owner and generation of its request', async () => {
    const sync = prepareAuthenticatedSync()
    const auth = useAuthStore()
    auth.owner = { id: 1, name: 'Owner', email: 'owner@example.test' }
    auth.status = 'loading'

    expect(await sync.recordMutationAck(4, 1, 2)).toBe(false)
    expect(await sync.recordMutationAck(4, 1)).toBe(false)
    expect(sync.lastRevision).toBe(1)

    expect(await sync.recordMutationAck(4, 1, 1)).toBe(true)
    expect(sync.lastRevision).toBe(4)
    expect(useAccountStore().context?.account_revision).toBe(4)

    auth.owner = null
    expect(await sync.recordMutationAck(5, 1, 1)).toBe(false)
    auth.status = 'guest'
    expect(await sync.recordMutationAck(5, 1, 1)).toBe(false)
    expect(sync.lastRevision).toBe(4)
  })

  it('Story 7.6: reports each successful reconcile that finds writes open, with the order of its request', async () => {
    const sync = prepareAuthenticatedSync()
    const seen: Array<[number, number]> = []
    const stopListening = sync.onReconciledOpen((epoch, sequence) => seen.push([epoch, sequence]))
    const before = sync.reconcileSequence()
    await sync.reconcile()
    expect(seen).toEqual([[1, before + 1]])

    vi.mocked(accountApi.getAccountContext).mockResolvedValueOnce({ ...useAccountStore().context!, write_state: 'locked_for_import' })
    await sync.reconcile()
    vi.mocked(accountApi.getAccountContext).mockRejectedValueOnce(new Error('offline'))
    await sync.reconcile()
    expect(seen).toHaveLength(1)

    await sync.reconcile()
    expect(seen).toHaveLength(2)
    stopListening()
    await sync.reconcile()
    expect(seen).toHaveLength(2)
    sync.stop()
  })

  it('fences auth generation changes during async query refetch (S14-F02)', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'
    auth.generation = 1

    await sync.start()

    const refetchResolvers: Array<() => void> = []
    const refetch = vi.spyOn(queryClient, 'refetchQueries').mockImplementation(
      () => new Promise<void>((resolve) => refetchResolvers.push(resolve)),
    )

    vi.spyOn(accountApi, 'getAccountContext').mockResolvedValueOnce({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 2,
      data_epoch: 1,
      write_state: 'open',
    })

    const pollPromise = sync.reconcile()
    await vi.waitFor(() => expect(refetch).toHaveBeenCalledWith({ queryKey: ['challenges'], type: 'active' }, { throwOnError: true }))
    expect(refetch).toHaveBeenCalledWith({ queryKey: ['challenge-journal'], type: 'active' }, { throwOnError: true })

    // While refetch is pending, user logs out / rotates generation
    auth.generation = 2
    refetchResolvers.forEach((resolve) => resolve())

    const result = await pollPromise
    // Must return false and not mark as synced
    expect(result).toBe(false)

    sync.stop()
  })

  it('handles invalidation failure: sets error status, tracks pendingConvergence, and retries on equal revision (S14-F04)', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    await sync.start()
    expect(sync.syncStatus).toBe('synced')

    // Refetch fails with network error
    const refetchSpy = vi.spyOn(queryClient, 'refetchQueries').mockImplementation(async (filters) => {
      if (filters?.queryKey?.[0] === 'challenges') throw new Error('Refetch failed')
    })

    vi.spyOn(accountApi, 'getAccountContext').mockResolvedValueOnce({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 2,
      data_epoch: 1,
      write_state: 'open',
    })

    await vi.advanceTimersByTimeAsync(5000)

    expect(sync.syncStatus).toBe('error')
    expect(sync.pendingConvergence).toBe(true)

    // Next poll: server still returns revision 2 (no new mutations)
    // Because pendingConvergence is true, coordinator MUST retry refetch!
    refetchSpy.mockReset()
    refetchSpy.mockResolvedValue()
    vi.spyOn(accountApi, 'getAccountContext').mockResolvedValueOnce({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 2,
      data_epoch: 1,
      write_state: 'open',
    })

    // Advance through backoff delay
    await vi.advanceTimersByTimeAsync(10000)

    // The lists were already read for revision 2: only the failed block is read again.
    expect(refetchSpy.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([['challenges'], ['challenge-journal']])
    expect(sync.pendingConvergence).toBe(false)
    expect(sync.syncStatus).toBe('synced')

    sync.stop()
  })

  it('re-login without page remount restarts coordinator (S14-F05)', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    await sync.start()
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(1)

    // User logs out
    auth.status = 'guest'
    sync.handleAuthStatusChange('guest')
    expect(sync.syncStatus).toBe('idle')

    // Advance time: no polls
    await vi.advanceTimersByTimeAsync(15000)
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(1)

    // User logs in again in same SPA session (no page remount)
    auth.status = 'authenticated'
    sync.handleAuthStatusChange('authenticated')
    await vi.advanceTimersByTimeAsync(1)

    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(2)
    expect(sync.syncStatus).toBe('synced')

    sync.stop()
  })

  it('hidden transition mid-request preserves paused state (S14-F05)', async () => {
    const auth = useAuthStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    let resolveContext: ((value: accountApi.AccountContext) => void) | null = null
    vi.spyOn(accountApi, 'getAccountContext').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveContext = resolve
        }),
    )

    const startPromise = sync.start()
    expect(sync.inFlight).toBe(true)

    // Tab becomes hidden mid-flight
    sync.handleVisibilityChange(false)
    expect(sync.isVisible).toBe(false)

    // Context resolves
    resolveContext!({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    })

    await startPromise
    // Must preserve paused state, NOT claim synced!
    expect(sync.syncStatus).toBe('paused')

    sync.stop()
  })

  it('applies bounded backoff on errors and does not wipe valid data (AC4)', async () => {
    const auth = useAuthStore()
    const account = useAccountStore()
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    auth.status = 'authenticated'

    // First call succeeds: sets baseline data
    await sync.start()
    expect(sync.syncStatus).toBe('synced')
    expect(account.context).not.toBeNull()

    // Subsequent calls fail with 500 error
    vi.spyOn(accountApi, 'getAccountContext').mockRejectedValue(new Error('Network error'))

    // Advance 5 seconds: attempt 1 fails -> backoff delay becomes 10s
    await vi.advanceTimersByTimeAsync(5000)
    expect(sync.syncStatus).toBe('error')
    expect(sync.syncError).toBeTruthy()
    // Valid data is PRESERVED (AC4)!
    expect(account.context).not.toBeNull()

    // Advance 5 seconds: nothing should fire yet because backoff is 10s
    await vi.advanceTimersByTimeAsync(5000)
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(2)

    // Advance remaining 5 seconds (total 10s from failure): attempt 2 fires and fails -> backoff 20s
    await vi.advanceTimersByTimeAsync(5000)
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(3)

    // Advance 10s: nothing should fire yet because backoff is 20s
    await vi.advanceTimersByTimeAsync(10000)
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(3)

    // Advance another 10s (total 20s): attempt 3 fires -> backoff capped at 30s
    await vi.advanceTimersByTimeAsync(10000)
    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(4)

    // Manual retry with reconcile(true) immediately attempts and resets backoff
    vi.spyOn(accountApi, 'getAccountContext').mockResolvedValueOnce({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 3,
      data_epoch: 1,
      write_state: 'open',
    })

    await sync.reconcile(true)
    expect(sync.syncStatus).toBe('synced')
    expect(sync.syncError).toBeNull()
    expect(sync.lastRevision).toBe(3)

    sync.stop()
  })

  it('S14-F04 real QueryClient refetch failure must remain observable', async () => {
    const sync = useSyncStore()
    const auth = useAuthStore()
    auth.status = 'authenticated'
    sync.setQueryClient(queryClient)

    const observer = new QueryObserver(queryClient, {
      queryKey: ['challenges'],
      queryFn: async () => {
        throw new Error('server down')
      },
      initialData: { challenges: [{ id: 'existing' }] },
      retry: false,
    })
    const unsubscribe = observer.subscribe(() => {})

    try {
      await sync.start()
      vi.mocked(accountApi.getAccountContext).mockResolvedValueOnce({
        timezone: 'Asia/Ho_Chi_Minh',
        account_date: '2026-09-19',
        week: { start_date: '2026-09-15', end_date: '2026-09-21' },
        account_revision: 2,
        data_epoch: 1,
        write_state: 'open',
      })
      const result = await sync.reconcile()

      expect(result).toBe(false)
      expect(sync.syncStatus).toBe('error')
      expect(sync.pendingConvergence).toBe(true)
      expect(queryClient.getQueryData(['challenges'])).toEqual({ challenges: [{ id: 'existing' }] })
    } finally {
      unsubscribe()
      sync.stop()
    }
  })

  it('S14-F05 hidden transition must not start Challenge refetch after account response', async () => {
    const sync = useSyncStore()
    const auth = useAuthStore()
    auth.status = 'authenticated'
    sync.setQueryClient(queryClient)

    let resolveAccount!: (value: accountApi.AccountContext) => void
    vi.mocked(accountApi.getAccountContext).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAccount = resolve
        }),
    )
    const refetch = vi.spyOn(queryClient, 'refetchQueries')

    sync.lastRevision = 1
    sync.lastEpoch = 1
    const pending = sync.start()
    sync.handleVisibilityChange(false)
    resolveAccount({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 2,
      data_epoch: 1,
      write_state: 'open',
    })
    await pending

    expect(refetch).not.toHaveBeenCalled()
    expect(sync.syncStatus).toBe('paused')
    sync.stop()
  })

  it('S14-F01 reconcile-before-write fails closed if connection drops mid-reconcile', async () => {
    const sync = useSyncStore()
    const auth = useAuthStore()
    const account = useAccountStore()
    auth.status = 'authenticated'
    sync.setQueryClient(queryClient)
    account.context = {
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    }
    account.status = 'ready'

    let resolveAccount!: (value: accountApi.AccountContext) => void
    vi.mocked(accountApi.getAccountContext).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAccount = resolve
        }),
    )

    const pending = sync.reconcileBeforeWrite()
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    sync.handleOnlineStatusChange(false)
    resolveAccount({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    })

    expect((await pending).allowed).toBe(false)
    sync.stop()
  })

  it('S14-F05 stop and relogin never overlap account requests', async () => {
    const sync = useSyncStore()
    const auth = useAuthStore()
    auth.status = 'authenticated'
    sync.setQueryClient(queryClient)

    let resolveFirst!: (value: accountApi.AccountContext) => void
    vi.mocked(accountApi.getAccountContext).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve
        }),
    )

    const first = sync.start()
    sync.stop()
    auth.generation += 1
    auth.status = 'guest'
    auth.generation += 1
    auth.status = 'authenticated'
    const second = sync.start()

    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(1)
    resolveFirst({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    })
    await first
    await second
    sync.stop()
  })

  it('S14-F05 relogin waits for old transport then starts a fresh reconcile without overlap', async () => {
    const sync = useSyncStore()
    const auth = useAuthStore()
    auth.status = 'authenticated'
    sync.setQueryClient(queryClient)

    let resolveFirst!: (value: accountApi.AccountContext) => void
    vi.spyOn(accountApi, 'getAccountContext')
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve
          }),
      )
      .mockResolvedValueOnce({
        timezone: 'Asia/Ho_Chi_Minh',
        account_date: '2026-09-19',
        week: { start_date: '2026-09-15', end_date: '2026-09-21' },
        account_revision: 2,
        data_epoch: 1,
        write_state: 'open',
      })

    const first = sync.start()
    sync.stop()
    auth.generation += 1
    auth.status = 'guest'
    auth.generation += 1
    auth.status = 'authenticated'
    const restarted = sync.start()

    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(1)
    resolveFirst({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    })
    await first
    await restarted

    expect(accountApi.getAccountContext).toHaveBeenCalledTimes(2)
    expect(sync.syncStatus).toBe('synced')
    sync.stop()
  })

  it('S14-F02 mutation ACK convergence callback is fenced after invalidation', async () => {
    const sync = useSyncStore()
    const auth = useAuthStore()
    const account = useAccountStore()
    sync.setQueryClient(queryClient)
    auth.generation = 1
    auth.status = 'authenticated'
    account.context = {
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    }
    account.status = 'ready'
    sync.lastEpoch = 1
    sync.lastRevision = 1

    const finishInvalidations: Array<() => void> = []
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockImplementation(
      () => new Promise<void>((resolve) => finishInvalidations.push(resolve)),
    )

    const staleAck = sync.recordMutationAck(2, 1, 1)
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalledTimes(2))
    auth.generation = 2
    auth.status = 'guest'
    account.context = null
    account.status = 'unknown'
    sync.reset()
    auth.generation = 3
    auth.status = 'authenticated'

    finishInvalidations.forEach((finish) => finish())

    expect(await staleAck).toBe(true)
    expect(sync.syncStatus).not.toBe('synced')
    expect(account.context).toBeNull()
    sync.stop()
  })

  it('keeps the committed account revision when query convergence fails after a mutation ACK', async () => {
    const auth = useAuthStore()
    const account = useAccountStore()
    auth.generation = 1
    auth.status = 'authenticated'
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    account.context = {
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    }
    account.status = 'ready'
    sync.lastEpoch = 1
    sync.lastRevision = 1
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockRejectedValue(new Error('challenge refetch failed'))

    const accepted = await sync.recordMutationAck(2, 1, 1)

    expect(accepted).toBe(true)
    await vi.waitFor(() => expect(sync.syncStatus).toBe('error'))
    expect(invalidate).toHaveBeenCalledTimes(2)
    expect(account.context?.account_revision).toBe(2)
    expect(sync.syncStatus).toBe('error')
    expect(sync.syncError).toBeTruthy()
    expect(sync.pendingConvergence).toBe(true)
    sync.stop()
  })

  it('invalidates journal queries on ACK, preserves their cache on failure, and retries at the same revision', async () => {
    const sync = prepareAuthenticatedSync()
    const challengesKey = ['challenges'] as const
    const journalKey = ['challenge-journal', 'challenge-a', '2026-09-19'] as const
    let challengeFetchCount = 0
    let journalFetchCount = 0
    let failJournalFetch = false

    const challengesObserver = new QueryObserver(queryClient, {
      queryKey: challengesKey,
      queryFn: async () => {
        challengeFetchCount += 1
        return { challenges: [`challenge ${challengeFetchCount}`] }
      },
      retry: false,
    })
    const journalObserver = new QueryObserver(queryClient, {
      queryKey: journalKey,
      queryFn: async () => {
        journalFetchCount += 1
        if (failJournalFetch) throw new Error('journal temporarily unavailable')
        return {
          journal: {
            challenge_id: 'challenge-a',
            local_date: '2026-09-19',
            journal: `journal ${journalFetchCount}`,
            journal_version: journalFetchCount,
          },
        }
      },
      retry: false,
    })
    const unsubscribeChallenges = challengesObserver.subscribe(() => {})
    const unsubscribeJournal = journalObserver.subscribe(() => {})
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    try {
      await vi.waitFor(() => {
        expect(challengeFetchCount).toBe(1)
        expect(journalFetchCount).toBe(1)
      })
      failJournalFetch = true

      expect(await sync.recordMutationAck(2, 1, 1)).toBe(true)
      await vi.waitFor(() => expect(sync.syncStatus).toBe('error'))

      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['challenges'] }, { throwOnError: true })
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['challenge-journal'] }, { throwOnError: true })
      expect(challengeFetchCount).toBe(2)
      expect(journalFetchCount).toBe(2)
      expect(queryClient.getQueryData(journalKey)).toMatchObject({
        journal: { journal: 'journal 1', journal_version: 1 },
      })
      expect(queryClient.getQueryData(challengesKey)).toEqual({ challenges: ['challenge 2'] })
      expect(sync.pendingConvergence).toBe(true)
      expect(sync.syncError).toBeTruthy()

      failJournalFetch = false
      vi.mocked(accountApi.getAccountContext).mockResolvedValueOnce({
        timezone: 'Asia/Ho_Chi_Minh',
        account_date: '2026-09-19',
        week: { start_date: '2026-09-15', end_date: '2026-09-21' },
        account_revision: 2,
        data_epoch: 1,
        write_state: 'open',
      })

      expect(await sync.reconcile()).toBe(true)
      expect(challengeFetchCount).toBe(3)
      expect(journalFetchCount).toBe(3)
      expect(queryClient.getQueryData(journalKey)).toMatchObject({
        journal: { journal: 'journal 3', journal_version: 3 },
      })
      expect(sync.pendingConvergence).toBe(false)
      expect(sync.syncStatus).toBe('synced')
    } finally {
      unsubscribeChallenges()
      unsubscribeJournal()
      sync.stop()
    }
  })

  it('keeps a newer same-epoch failure when an older ACK later converges successfully', async () => {
    const sync = prepareAuthenticatedSync()
    const olderInvalidation = createDeferredInvalidation()
    const newerInvalidation = createDeferredInvalidation()
    let invalidationCallCount = 0
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockImplementation(() => {
      invalidationCallCount += 1
      return invalidationCallCount <= 2 ? olderInvalidation.promise : newerInvalidation.promise
    })

    expect(await sync.recordMutationAck(2, 1, 1)).toBe(true)
    await flushPendingConvergence()
    expect(invalidate).toHaveBeenCalledTimes(2)
    expect(await sync.recordMutationAck(3, 1, 1)).toBe(true)
    await flushPendingConvergence()
    expect(invalidate).toHaveBeenCalledTimes(4)

    newerInvalidation.reject(new Error('newer challenge refetch failed'))
    await vi.waitFor(() => expect(sync.syncStatus).toBe('error'))
    expect(sync.syncError).toBeTruthy()
    expect(sync.pendingConvergence).toBe(true)
    expect(sync.consecutiveFailures).toBe(1)

    olderInvalidation.resolve()
    await flushPendingConvergence()

    expect(sync.syncStatus).toBe('error')
    expect(sync.syncError).toBeTruthy()
    expect(sync.pendingConvergence).toBe(true)
    expect(sync.consecutiveFailures).toBe(1)
    sync.stop()
  })

  it('keeps a newer same-epoch success when an older ACK later fails', async () => {
    const sync = prepareAuthenticatedSync()
    const olderInvalidation = createDeferredInvalidation()
    const newerInvalidation = createDeferredInvalidation()
    let invalidationCallCount = 0
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockImplementation(() => {
      invalidationCallCount += 1
      return invalidationCallCount <= 2 ? olderInvalidation.promise : newerInvalidation.promise
    })

    expect(await sync.recordMutationAck(2, 1, 1)).toBe(true)
    await flushPendingConvergence()
    expect(invalidate).toHaveBeenCalledTimes(2)
    expect(await sync.recordMutationAck(3, 1, 1)).toBe(true)
    await flushPendingConvergence()
    expect(invalidate).toHaveBeenCalledTimes(4)

    newerInvalidation.resolve()
    await vi.waitFor(() => expect(sync.syncStatus).toBe('synced'))
    expect(sync.syncError).toBeNull()
    expect(sync.pendingConvergence).toBe(false)
    expect(sync.consecutiveFailures).toBe(0)

    olderInvalidation.reject(new Error('older challenge refetch failed'))
    await flushPendingConvergence()

    expect(sync.syncStatus).toBe('synced')
    expect(sync.syncError).toBeNull()
    expect(sync.pendingConvergence).toBe(false)
    expect(sync.consecutiveFailures).toBe(0)
    sync.stop()
  })

  it('ignores a lower same-epoch ACK that arrives after a newer revision has converged', async () => {
    const sync = prepareAuthenticatedSync()
    sync.lastRevision = 2
    const newerInvalidation = createDeferredInvalidation()
    const olderInvalidation = createDeferredInvalidation()
    let invalidationCallCount = 0
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockImplementation(() => {
      invalidationCallCount += 1
      return invalidationCallCount <= 2 ? newerInvalidation.promise : olderInvalidation.promise
    })

    expect(await sync.recordMutationAck(3, 1, 1)).toBe(true)
    await flushPendingConvergence()
    expect(invalidate).toHaveBeenCalledTimes(2)
    newerInvalidation.resolve()
    await vi.waitFor(() => expect(sync.syncStatus).toBe('synced'))

    expect(await sync.recordMutationAck(2, 1, 1)).toBe(true)
    await flushPendingConvergence()
    expect(invalidate).toHaveBeenCalledTimes(4)
    olderInvalidation.reject(new Error('older challenge refetch failed'))
    await flushPendingConvergence()

    expect(sync.lastRevision).toBe(3)
    expect(sync.syncStatus).toBe('synced')
    expect(sync.syncError).toBeNull()
    expect(sync.pendingConvergence).toBe(false)
    expect(sync.consecutiveFailures).toBe(0)
    sync.stop()
  })

  it('suppresses a late convergence error after the account epoch changes', async () => {
    const auth = useAuthStore()
    const account = useAccountStore()
    auth.generation = 1
    auth.status = 'authenticated'
    const sync = useSyncStore()
    sync.setQueryClient(queryClient)
    account.context = {
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    }
    account.status = 'ready'
    sync.lastEpoch = 1

    let rejectInvalidation!: (error: Error) => void
    vi.spyOn(queryClient, 'invalidateQueries').mockReturnValue(new Promise<void>((_, reject) => {
      rejectInvalidation = reject
    }))
    expect(await sync.recordMutationAck(2, 1, 1)).toBe(true)
    await Promise.resolve()

    account.context = { ...account.context!, data_epoch: 2 }
    rejectInvalidation(new Error('old epoch convergence failed'))
    await Promise.resolve()
    await Promise.resolve()

    expect(sync.syncStatus).not.toBe('error')
    expect(sync.syncError).toBeNull()
    sync.stop()
  })

  describe('Story 7.1: the account day changes while the revision stays the same', () => {
    const newDay = {
      timezone: 'Asia/Ho_Chi_Minh' as const,
      account_date: '2026-09-20',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open' as const,
    }

    function observeChallenges(queryFn: () => Promise<unknown>) {
      const observer = new QueryObserver(queryClient, {
        queryKey: ['challenges'],
        initialData: { day: '2026-09-19' },
        staleTime: Infinity,
        queryFn,
        retry: false,
      })
      return observer.subscribe(() => {})
    }

    it('refetches the challenges queries once for the new day and not while the date is unchanged', async () => {
      const sync = prepareAuthenticatedSync()
      const load = vi.fn<() => Promise<unknown>>(async () => ({ day: useAccountStore().context?.account_date }))
      const unsubscribe = observeChallenges(load)

      expect(await sync.reconcile()).toBe(true)
      expect(load).not.toHaveBeenCalled()

      vi.mocked(accountApi.getAccountContext).mockResolvedValue(newDay)
      expect(await sync.reconcile()).toBe(true)
      expect(load).toHaveBeenCalledTimes(1)
      expect(queryClient.getQueryData(['challenges'])).toEqual({ day: '2026-09-20' })
      expect(sync.pendingConvergence).toBe(false)

      expect(await sync.reconcile()).toBe(true)
      expect(load).toHaveBeenCalledTimes(1)

      unsubscribe()
      sync.stop()
    })

    it('retries a failed refetch after the day change on the next poll and refuses writes until it succeeds', async () => {
      const sync = prepareAuthenticatedSync()
      const load = vi.fn<() => Promise<unknown>>().mockRejectedValue(new Error('offline'))
      const unsubscribe = observeChallenges(load)
      vi.mocked(accountApi.getAccountContext).mockResolvedValue(newDay)

      expect(await sync.reconcile()).toBe(false)
      expect(useAccountStore().context?.account_date).toBe('2026-09-20')
      expect(sync.pendingConvergence).toBe(true)
      expect(sync.syncStatus).toBe('error')

      expect((await sync.reconcileBeforeWrite()).allowed).toBe(false)
      expect(load).toHaveBeenCalledTimes(2)

      load.mockResolvedValue({ day: '2026-09-20' })
      expect(await sync.reconcileBeforeWrite()).toEqual({ allowed: true })
      expect(load).toHaveBeenCalledTimes(3)
      expect(sync.pendingConvergence).toBe(false)

      unsubscribe()
      sync.stop()
    })

    it('an older ACK convergence that ends after the day change never clears the refetch owed to the new day', async () => {
      const sync = prepareAuthenticatedSync()
      const olderAck = createDeferredInvalidation()
      vi.spyOn(queryClient, 'invalidateQueries').mockReturnValue(olderAck.promise)
      vi.spyOn(queryClient, 'refetchQueries').mockRejectedValue(new Error('offline'))
      expect(await sync.recordMutationAck(1, 1, 1)).toBe(true)
      await flushPendingConvergence()

      vi.mocked(accountApi.getAccountContext).mockResolvedValue(newDay)
      expect(await sync.reconcile()).toBe(false)
      expect(sync.pendingConvergence).toBe(true)

      olderAck.resolve()
      await flushPendingConvergence()
      expect(sync.pendingConvergence).toBe(true)
      expect(sync.syncStatus).toBe('error')
      sync.stop()
    })
  })

  describe('Story 6.4: write fence, active restore operation and epoch reset', () => {
    const baseContext = {
      timezone: 'Asia/Ho_Chi_Minh' as const,
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open' as const,
    }
    const locked = { ...baseContext, write_state: 'locked_for_import' as const, active_import_operation_id: 'op-1' }

    function operation(status: 'pending' | 'succeeded' | 'failed', dataEpoch = 1): BackupImportOperation {
      return {
        operation_id: 'op-1',
        status,
        error_code: status === 'failed' ? 'restore_failed' : null,
        account_revision: 1,
        data_epoch: dataEpoch,
        finished_at: status === 'pending' ? null : '2026-09-19T10:00:00Z',
      }
    }

    function prepareOwner() {
      const sync = prepareAuthenticatedSync()
      useAuthStore().owner = { id: 42, name: 'Owner', email: 'owner@example.test' }
      return sync
    }

    it('refuses every write while write_state is locked and holds a draft without marking it saved', async () => {
      const sync = prepareOwner()
      vi.mocked(accountApi.getAccountContext).mockResolvedValue(locked)
      vi.spyOn(backupApi, 'getBackupImport').mockResolvedValue(operation('pending'))
      const update = vi.spyOn(notesApi, 'updateNote')

      const preflight = await sync.reconcileBeforeWrite()

      expect(preflight).toMatchObject({ allowed: false, fenced: true })
      expect(sync.writeFenceHeld).toBe(true)
      expect(sync.writeFenceReason).toBeTruthy()

      const drafts = useNoteDraftsStore()
      drafts.hydrate({
        id: 'note-a', notebook_id: 'nb', title: 'T', body: 'saved', label: 'T',
        row_version: 1, content_version: 1, membership_version: 1,
        created_at: '2026-09-19T08:00:00Z', updated_at: '2026-09-19T08:00:00Z',
      })
      drafts.editDraft('note-a', { body: 'kept in memory' })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 3)
      drafts.flush('note-a')
      await flushPendingConvergence()

      expect(update).not.toHaveBeenCalled()
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'dirty', body: 'kept in memory' })
      expect(drafts.isDirty('note-a')).toBe(true)
      sync.stop()
    })

    it('reads the active operation status by ID on each poll while the fence is closed', async () => {
      const sync = prepareOwner()
      vi.mocked(accountApi.getAccountContext).mockResolvedValue(locked)
      const read = vi.spyOn(backupApi, 'getBackupImport').mockResolvedValue(operation('pending'))

      await sync.start()
      expect(read).toHaveBeenCalledTimes(1)
      expect(read).toHaveBeenLastCalledWith('op-1')
      expect(sync.activeImport).toMatchObject({ operation_id: 'op-1', status: 'pending' })

      await vi.advanceTimersByTimeAsync(5000)
      expect(read).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(5000)
      expect(read).toHaveBeenCalledTimes(3)
      expect(sync.writeFenceHeld).toBe(true)

      // An open account needs no operation read.
      vi.mocked(accountApi.getAccountContext).mockResolvedValue(baseContext)
      await vi.advanceTimersByTimeAsync(5000)
      await vi.advanceTimersByTimeAsync(5000)
      expect(read).toHaveBeenCalledTimes(3)
      expect(sync.writeFenceHeld).toBe(false)
      sync.stop()
    })

    it('keeps the fence while an unreadable operation status leaves the account locked', async () => {
      const sync = prepareOwner()
      vi.mocked(accountApi.getAccountContext).mockResolvedValue(locked)
      vi.spyOn(backupApi, 'getBackupImport').mockRejectedValue(new backupApi.BackupImportError('lost', 'unknown_outcome', null, 'op-1'))

      expect(await sync.reconcileBeforeWrite()).toMatchObject({ allowed: false, fenced: true })
      expect(sync.writeFenceHeld).toBe(true)
      sync.stop()
    })

    it('after a failed operation reopens writes only once the account context reports open', async () => {
      const sync = prepareOwner()
      const resumed = vi.fn<(dataEpoch: number) => void>()
      sync.onWritesResumed(resumed)
      // The operation read settles it as failed, but the fresh account read still reports the lock.
      vi.mocked(accountApi.getAccountContext).mockResolvedValue(locked)
      const read = vi.spyOn(backupApi, 'getBackupImport').mockResolvedValue(operation('failed'))

      expect(await sync.reconcileBeforeWrite()).toMatchObject({ allowed: false, fenced: true })
      expect(read).toHaveBeenCalledWith('op-1')
      expect(accountApi.getAccountContext).toHaveBeenCalledTimes(2)
      expect(sync.activeImport).toMatchObject({ status: 'failed' })
      await flushPendingConvergence()
      expect(resumed).not.toHaveBeenCalled()

      // The account context opens: writes resume in the same epoch with the previous data.
      vi.mocked(accountApi.getAccountContext).mockResolvedValue(baseContext)
      expect(await sync.reconcileBeforeWrite()).toEqual({ allowed: true })
      await flushPendingConvergence()
      expect(resumed).toHaveBeenCalledExactlyOnceWith(1)
      expect(sync.lastEpoch).toBe(1)
      sync.stop()
    })

    it('settles an interrupted operation through the status read and uses the fresh account context', async () => {
      const sync = prepareOwner()
      vi.mocked(accountApi.getAccountContext).mockResolvedValueOnce(locked).mockResolvedValue(baseContext)
      vi.spyOn(backupApi, 'getBackupImport').mockResolvedValue({ ...operation('failed'), error_code: 'restore_interrupted' })

      expect(await sync.reconcileBeforeWrite()).toEqual({ allowed: true })
      expect(accountApi.getAccountContext).toHaveBeenCalledTimes(2)
      expect(useAccountStore().context?.write_state).toBe('open')
      sync.stop()
    })

    it('on a new epoch reports it, resets every owner query and refetches them before writes are allowed', async () => {
      const sync = prepareOwner()
      const order: string[] = []
      sync.onDataEpochChange((previous, next) => order.push(`epoch ${previous}->${next}`))
      const keys: unknown[][] = APP_OWNER_QUERY_KEYS.map((key) => [...key])
      const fetches = new Map<string, number>()
      const notesFetch = createDeferredInvalidation()
      const unsubscribers = keys.map((queryKey) => {
        const name = JSON.stringify(queryKey)
        const observer = new QueryObserver(queryClient, {
          queryKey,
          initialData: { epoch: 1 },
          staleTime: Infinity,
          retry: false,
          queryFn: async () => {
            order.push(`fetch ${name}`)
            fetches.set(name, (fetches.get(name) ?? 0) + 1)
            if (queryKey[0] === 'notes') await notesFetch.promise
            return { epoch: 2 }
          },
        })
        return observer.subscribe(() => {})
      })
      vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...baseContext, data_epoch: 2, account_revision: 1 })

      const reconciling = sync.reconcile(true)
      await flushPendingConvergence()

      // The epoch report comes first, then every owner query refetches; writes stay held meanwhile.
      expect(order[0]).toBe('epoch 1->2')
      for (const queryKey of keys) expect(fetches.get(JSON.stringify(queryKey))).toBe(1)
      expect(sync.epochResetPending).toBe(true)
      expect(sync.writeFenceHeld).toBe(true)

      notesFetch.resolve()
      expect(await reconciling).toBe(true)
      expect(sync.epochResetPending).toBe(false)
      expect(sync.writeFenceHeld).toBe(false)
      expect(sync.lastEpoch).toBe(2)
      for (const queryKey of keys) expect(queryClient.getQueryData(queryKey)).toEqual({ epoch: 2 })
      expect(await sync.reconcileBeforeWrite()).toEqual({ allowed: true })
      expect(order.filter((entry) => entry.startsWith('epoch'))).toEqual(['epoch 1->2'])

      unsubscribers.forEach((unsubscribe) => unsubscribe())
      sync.stop()
    })

    it('keeps writes held while the owner caches of a new epoch cannot be refetched', async () => {
      const sync = prepareOwner()
      vi.spyOn(queryClient, 'resetQueries').mockRejectedValue(new Error('refetch failed'))
      vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...baseContext, data_epoch: 2 })

      expect(await sync.reconcileBeforeWrite()).toMatchObject({ allowed: false, fenced: true })
      expect(sync.epochResetPending).toBe(true)
      // The next try resets the caches again before anything is written.
      expect(await sync.reconcileBeforeWrite()).toMatchObject({ allowed: false, fenced: true })
      expect(queryClient.resetQueries).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['notes'] }), { throwOnError: true })

      vi.mocked(queryClient.resetQueries).mockResolvedValue()
      expect(await sync.reconcileBeforeWrite()).toEqual({ allowed: true })
      expect(sync.epochResetPending).toBe(false)
      sync.stop()
    })

    describe('Story 7.11: a query that the restored data answers with an error', () => {
      /** Moves the account to epoch 2 while these active queries answer with a status, or with data for null. */
      async function resetWith(answers: Array<{ queryKey: readonly unknown[]; status: number | null }>) {
        const sync = prepareOwner()
        const loads = answers.map(({ queryKey, status }, index) => {
          const load = vi.fn<() => Promise<unknown>>(async () => {
            // Later queries answer later, so a 404 arrives before the other error.
            for (let tick = 0; tick < index * 3; tick++) await Promise.resolve()
            if (status !== null) throw Object.assign(new Error('refused'), { status })
            return { epoch: 2 }
          })
          new QueryObserver(queryClient, {
            queryKey: [...queryKey], initialData: { epoch: 1 }, staleTime: Infinity, retry: false, queryFn: load,
          }).subscribe(() => {})
          return load
        })
        vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...baseContext, data_epoch: 2 })
        const completed = await sync.reconcile(true)
        for (const load of loads) expect(load).toHaveBeenCalledTimes(1)
        sync.stop()
        return { completed, sync }
      }
      const details: Array<readonly unknown[]> = [
        ['challenges', 'challenge-a', 'progress'],
        ['challenges', 'challenge-a', 'week-days', '2026-09-15'],
        ['challenge-journal', 'challenge-a', '2026-09-19'],
        ['notes', 'nb'],
      ]
      const lists: Array<readonly unknown[]> = [
        ['challenges'],
        completionRangeQueryKey('2026-09-01', '2026-10-13'),
        ['archived-challenges'],
        ['notebooks'],
        ['events', 'day', '2026-09-19'],
      ]

      it('AC-4: a 404 of every active detail query completes the epoch reset and opens writes', async () => {
        const { completed, sync } = await resetWith([
          { queryKey: ['challenges'], status: null },
          ...details.map((queryKey) => ({ queryKey, status: 404 })),
        ])
        expect(completed).toBe(true)
        expect(sync.epochResetPending).toBe(false)
        expect(sync.writeFenceHeld).toBe(false)
      })

      it.each(details.map((queryKey) => ({ queryKey })))('AC-4: a 500 of $queryKey keeps the write lock, also after a 404 of another one', async ({ queryKey }) => {
        const missing = details.find((key) => key !== queryKey)!
        const { completed, sync } = await resetWith([{ queryKey: missing, status: 404 }, { queryKey, status: 500 }])
        expect(completed).toBe(false)
        expect(sync.epochResetPending).toBe(true)
        expect(sync.writeFenceHeld).toBe(true)
      })

      it.each(lists.map((queryKey) => ({ queryKey })))('AC-4: a 404 of the list $queryKey is no final answer and keeps the write lock', async ({ queryKey }) => {
        const { completed, sync } = await resetWith([{ queryKey, status: 404 }])
        expect(completed).toBe(false)
        expect(sync.writeFenceHeld).toBe(true)
      })
    })

    it('drops late account responses and ACKs of the old epoch', async () => {
      const sync = prepareOwner()
      vi.spyOn(queryClient, 'resetQueries').mockResolvedValue()
      vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...baseContext, data_epoch: 2, account_revision: 1 })
      expect(await sync.reconcile(true)).toBe(true)
      const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

      // A late ACK of epoch 1 is refused and starts no convergence.
      expect(await sync.recordMutationAck(9, 1, 1)).toBe(false)
      expect(invalidate).not.toHaveBeenCalled()
      expect(sync.lastRevision).toBe(1)

      // A late account answer of epoch 1 never moves the client back.
      vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...baseContext, data_epoch: 1, account_revision: 9 })
      expect(await sync.reconcile(true)).toBe(false)
      expect(sync.lastEpoch).toBe(2)
      expect(useAccountStore().context?.data_epoch).toBe(2)
      sync.stop()
    })

    it('holds every write while a local blocker is set, without a network preflight', async () => {
      const sync = prepareOwner()
      let blocked = true
      const unregister = sync.registerWriteBlocker(() => (blocked ? 'Chưa xác định được kết quả nhập.' : null))
      await flushPendingConvergence()
      const accountReads = vi.mocked(accountApi.getAccountContext).mock.calls.length

      expect(await sync.reconcileBeforeWrite()).toEqual({ allowed: false, reason: 'Chưa xác định được kết quả nhập.', fenced: true })
      expect(accountApi.getAccountContext).toHaveBeenCalledTimes(accountReads)
      expect(sync.writeFenceHeld).toBe(true)

      blocked = false
      unregister()
      expect(sync.writeFenceHeld).toBe(false)
      expect(await sync.reconcileBeforeWrite()).toEqual({ allowed: true })
      sync.stop()
    })
  })

  describe('Story 7.8: the lists follow the changes of another device', () => {
    const LIST_KEYS = {
      notebooks: ['notebooks'],
      notes: ['notes', 'nb'],
      events: ['events', 'day', '2026-09-19'],
      archived: ['archived-challenges'],
    } as const
    type ListName = keyof typeof LIST_KEYS
    const names = Object.keys(LIST_KEYS) as ListName[]
    const subscriptions: Array<() => void> = []

    afterEach(() => {
      useSyncStore().stop()
      subscriptions.splice(0).forEach((unsubscribe) => unsubscribe())
    })

    function observe(queryKey: readonly unknown[], queryFn: () => Promise<unknown>, initialData: unknown = { from: 'cache' }) {
      const observer = new QueryObserver(queryClient, {
        queryKey, queryFn, staleTime: Infinity, retry: false, ...(initialData === null ? {} : { initialData }),
      })
      const unsubscribe = observer.subscribe(() => {})
      subscriptions.push(unsubscribe)
      return unsubscribe
    }

    function observeLists() {
      const loads = Object.fromEntries(names.map((name) =>
        [name, vi.fn<() => Promise<unknown>>(async () => ({ from: 'server' }))],
      )) as Record<ListName, ReturnType<typeof vi.fn<() => Promise<unknown>>>>
      for (const name of names) observe(LIST_KEYS[name], loads[name])
      return loads
    }

    const calls = (loads: ReturnType<typeof observeLists>) => names.map((name) => loads[name].mock.calls.length)

    function serverRevision(account_revision: number) {
      vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...useAccountStore().context!, account_revision })
    }

    it('AC-1, AC-2: a higher revision reads the four lists once and an equal one requests nothing', async () => {
      const sync = prepareAuthenticatedSync()
      const loads = observeLists()
      expect(await sync.reconcile()).toBe(true)
      expect(calls(loads)).toEqual([0, 0, 0, 0])

      serverRevision(2)
      expect(await sync.reconcile()).toBe(true)
      await flushPromises()
      expect(calls(loads)).toEqual([1, 1, 1, 1])
      for (const name of names) expect(queryClient.getQueryData(LIST_KEYS[name])).toEqual({ from: 'server' })

      expect(await sync.reconcile()).toBe(true)
      await flushPromises()
      expect(calls(loads)).toEqual([1, 1, 1, 1])
    })

    it('AC-1: a list that is not shown is marked stale, not fetched', async () => {
      const sync = prepareAuthenticatedSync()
      const loads = observeLists()
      subscriptions.splice(0).forEach((unsubscribe) => unsubscribe())
      serverRevision(2)

      expect(await sync.reconcile()).toBe(true)
      expect(calls(loads)).toEqual([0, 0, 0, 0])
      for (const name of names) expect(queryClient.getQueryState(LIST_KEYS[name])?.isInvalidated).toBe(true)
    })

    it('AC-1: a first load that was requested before the change is requested again', async () => {
      const sync = prepareAuthenticatedSync()
      const older = createDeferredInvalidation()
      const load = vi.fn<() => Promise<unknown>>()
        .mockImplementationOnce(async () => { await older.promise; return { from: 'before the change' } })
        .mockResolvedValue({ from: 'after the change' })
      observe(LIST_KEYS.notes, load, null)
      expect(load).toHaveBeenCalledTimes(1)

      serverRevision(2)
      expect(await sync.reconcile()).toBe(true)
      await flushPromises()
      older.resolve()
      await flushPromises()
      expect(load).toHaveBeenCalledTimes(2)
      expect(queryClient.getQueryData(LIST_KEYS.notes)).toEqual({ from: 'after the change' })
    })

    it('AC-3: a failed list leaves the sync synced and writes allowed, and only it is read again after the next reconcile', async () => {
      const sync = prepareAuthenticatedSync()
      const loads = observeLists()
      loads.events.mockRejectedValueOnce(new Error('offline'))
      serverRevision(2)

      expect(await sync.reconcileBeforeWrite()).toEqual({ allowed: true })
      await flushPromises()
      expect(queryClient.getQueryState(LIST_KEYS.events)?.status).toBe('error')
      expect(sync.syncStatus).toBe('synced')
      expect(sync.syncError).toBeNull()
      expect(sync.pendingConvergence).toBe(false)
      expect(sync.consecutiveFailures).toBe(0)

      // A reconcile that fails reads nothing again.
      vi.mocked(accountApi.getAccountContext).mockRejectedValueOnce(new Error('offline'))
      expect(await sync.reconcile()).toBe(false)
      expect(calls(loads)).toEqual([1, 1, 1, 1])

      expect(await sync.reconcileBeforeWrite()).toEqual({ allowed: true })
      await flushPromises()
      expect(calls(loads)).toEqual([1, 1, 2, 1])
      expect(queryClient.getQueryData(LIST_KEYS.events)).toEqual({ from: 'server' })

      expect(await sync.reconcile()).toBe(true)
      await flushPromises()
      expect(calls(loads)).toEqual([1, 1, 2, 1])
    })

    it('AC-3: a list that never answers does not hold a write back', async () => {
      const sync = prepareAuthenticatedSync()
      const loads = observeLists()
      loads.notes.mockReturnValue(new Promise(() => {}))
      serverRevision(2)
      expect(await sync.reconcileBeforeWrite()).toEqual({ allowed: true })
      expect(loads.notes).toHaveBeenCalledTimes(1)
    })

    it('AC-3: a failed list of an ended session is not read again in the next one', async () => {
      const sync = prepareAuthenticatedSync()
      const loads = observeLists()
      loads.events.mockRejectedValueOnce(new Error('offline'))
      serverRevision(2)
      expect(await sync.reconcile()).toBe(true)
      await flushPromises()

      sync.reset()
      expect(await sync.reconcile()).toBe(true)
      await flushPromises()
      expect(loads.events).toHaveBeenCalledTimes(1)
    })

    it('AC-4: an acknowledgement two revisions ahead reads the four lists, one that is one ahead none of them', async () => {
      const sync = prepareAuthenticatedSync()
      const loads = observeLists()
      expect(await sync.recordMutationAck(2, 1, 1)).toBe(true)
      await flushPromises()
      expect(calls(loads)).toEqual([0, 0, 0, 0])

      expect(await sync.recordMutationAck(4, 1, 1)).toBe(true)
      await flushPromises()
      expect(calls(loads)).toEqual([1, 1, 1, 1])

      // An older acknowledgement brings nothing new.
      expect(await sync.recordMutationAck(3, 1, 1)).toBe(true)
      await flushPromises()
      expect(calls(loads)).toEqual([1, 1, 1, 1])
    })

    it('AC-4: the first acknowledgement of a session compares with the loaded account context', async () => {
      const sync = prepareAuthenticatedSync()
      sync.lastRevision = null
      sync.lastEpoch = null
      const loads = observeLists()
      expect(await sync.recordMutationAck(3, 1, 1)).toBe(true)
      await flushPromises()
      expect(calls(loads)).toEqual([1, 1, 1, 1])
    })

    it('AC-1: challenge queries that are not shown are stale but not fetched, and cannot fail the reconcile', async () => {
      const sync = prepareAuthenticatedSync()
      const active = vi.fn<() => Promise<unknown>>(async () => ({ from: 'server' }))
      const inactive = vi.fn<() => Promise<unknown>>().mockRejectedValue(new Error('gone'))
      const journalKey = ['challenge-journal', 'challenge-a', '2026-09-19']
      const progressKey = ['challenges', 'challenge-a', 'progress']
      observe(['challenges'], active)
      observe(progressKey, inactive)()
      observe(journalKey, inactive)()
      serverRevision(2)

      expect(await sync.reconcile()).toBe(true)
      expect(active).toHaveBeenCalledTimes(1)
      expect(inactive).not.toHaveBeenCalled()
      expect(queryClient.getQueryState(progressKey)?.isInvalidated).toBe(true)
      expect(queryClient.getQueryState(journalKey)?.isInvalidated).toBe(true)
    })

    const CHALLENGE_KEYS = [['challenges'], ['challenge-journal', 'challenge-a', '2026-09-19']]

    /** Another device's change reaches this one by a poll, or by an acknowledgement that shows a gap. */
    const arrivals = {
      poll: async (sync: ReturnType<typeof useSyncStore>) => {
        serverRevision(3)
        expect(await sync.reconcile()).toBe(true)
      },
      acknowledgement: async (sync: ReturnType<typeof useSyncStore>) => {
        expect(await sync.recordMutationAck(3, 1, 1)).toBe(true)
      },
    }

    /** The first answer is held back until resolve() and is older than the change; the next ones are newer. */
    function loadAcrossChange() {
      const older = createDeferredInvalidation()
      const load = vi.fn<() => Promise<unknown>>()
        .mockImplementationOnce(async () => { await older.promise; return { from: 'before the change' } })
        .mockResolvedValue({ from: 'after the change' })
      return { load, resolve: older.resolve }
    }

    it.each(['poll', 'acknowledgement'] as const)('AC-1, AC-4: a first challenge or journal load requested before the change is requested again (%s)', async (arrival) => {
      const sync = prepareAuthenticatedSync()
      const loads = CHALLENGE_KEYS.map((queryKey) => {
        const running = loadAcrossChange()
        observe(queryKey, running.load, null)
        expect(running.load).toHaveBeenCalledTimes(1)
        return running
      })

      const arrived = arrivals[arrival](sync)
      await flushPromises()
      loads.forEach((running) => running.resolve())
      await arrived
      await flushPromises()

      loads.forEach((running) => expect(running.load).toHaveBeenCalledTimes(2))
      for (const queryKey of CHALLENGE_KEYS) {
        expect(queryClient.getQueryData(queryKey)).toEqual({ from: 'after the change' })
      }
      expect(sync.syncStatus).toBe('synced')
      expect(sync.pendingConvergence).toBe(false)
    })

    it.each(['poll', 'acknowledgement'] as const)('AC-1, AC-4: a challenge or journal view closed during its refetch stays stale after the old answer (%s)', async (arrival) => {
      const sync = prepareAuthenticatedSync()
      const loads = CHALLENGE_KEYS.map((queryKey) => {
        const running = loadAcrossChange()
        const close = observe(queryKey, running.load)
        void queryClient.refetchQueries({ queryKey, exact: true })
        expect(running.load).toHaveBeenCalledTimes(1)
        close()
        return running
      })

      const arrived = arrivals[arrival](sync)
      await flushPromises()
      loads.forEach((running) => running.resolve())
      await arrived
      await flushPromises()

      loads.forEach((running) => expect(running.load).toHaveBeenCalledTimes(1))
      for (const queryKey of CHALLENGE_KEYS) {
        expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(true)
        expect(queryClient.getQueryData(queryKey)).toEqual({ from: 'cache' })
      }
      expect(sync.syncStatus).not.toBe('error')
    })

    it('AC-1: a restarted first challenge load that fails still fails the reconcile and is retried', async () => {
      const sync = prepareAuthenticatedSync()
      const load = vi.fn<() => Promise<unknown>>()
        .mockReturnValueOnce(new Promise(() => {}))
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue({ from: 'after the change' })
      observe(['challenges'], load, null)
      serverRevision(2)

      expect(await sync.reconcile()).toBe(false)
      expect(sync.syncStatus).toBe('error')
      expect(sync.pendingConvergence).toBe(true)

      expect(await sync.reconcile()).toBe(true)
      expect(queryClient.getQueryData(['challenges'])).toEqual({ from: 'after the change' })
    })
  })

  describe('Story 7.7: the first sync after the coordinator starts', () => {
    const baseContext = {
      timezone: 'Asia/Ho_Chi_Minh' as const,
      account_date: '2026-09-19',
      week: { start_date: '2026-09-15', end_date: '2026-09-21' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open' as const,
    }

    function setBrowser(state: { online?: boolean; visible?: boolean }) {
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state.visible === false ? 'hidden' : 'visible')
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(state.online !== false)
      return visibility
    }

    /** The account context is loaded, but no reconcile has run in this session yet. */
    function prepareFirstReconcile() {
      const sync = prepareAuthenticatedSync()
      sync.lastRevision = null
      sync.lastEpoch = null
      return sync
    }

    const accountReads = () => vi.mocked(accountApi.getAccountContext).mock.calls.length

    it.each(['hidden', 'offline'] as const)('AC-1: a coordinator stopped while %s reads the browser again at its next start', async (kind) => {
      const sync = prepareAuthenticatedSync()
      await sync.start()
      setBrowser(kind === 'hidden' ? { visible: false } : { online: false })
      if (kind === 'hidden') document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
      else window.dispatchEvent(new Event('offline'))
      expect(sync.syncStatus).toBe('paused')
      sync.stop()

      // Nothing listens while the coordinator is stopped.
      setBrowser({})
      const reads = accountReads()

      expect(await sync.start()).toBe(true)
      expect(sync.isVisible).toBe(true)
      expect(sync.isOnline).toBe(true)
      expect(sync.syncStatus).toBe('synced')
      expect(accountReads()).toBe(reads + 1)
      sync.stop()
    })

    it.each(['hidden', 'offline'] as const)('AC-1: a coordinator started while the browser went %s waits for it to come back', async (kind) => {
      const sync = prepareAuthenticatedSync()
      await sync.start()
      sync.stop()
      setBrowser(kind === 'hidden' ? { visible: false } : { online: false })
      const reads = accountReads()

      expect(await sync.start()).toBe(false)
      expect(accountReads()).toBe(reads)
      expect((await sync.reconcileBeforeWrite()).allowed).toBe(false)

      setBrowser({})
      if (kind === 'hidden') document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
      else window.dispatchEvent(new Event('online'))
      await vi.advanceTimersByTimeAsync(1)
      expect(sync.syncStatus).toBe('synced')
      expect(accountReads()).toBe(reads + 1)
      sync.stop()
    })

    it('AC-1: handles one visibilitychange once, and none after a stop', async () => {
      const sync = prepareAuthenticatedSync()
      await sync.start()
      const visibility = setBrowser({})
      visibility.mockClear()
      const reads = accountReads()

      // A browser fires it on the document, from where it bubbles to the window.
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
      await vi.advanceTimersByTimeAsync(1)
      expect(visibility).toHaveBeenCalledTimes(1)
      expect(accountReads()).toBe(reads + 1)

      sync.stop()
      visibility.mockClear()
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
      expect(visibility).not.toHaveBeenCalled()
      expect(accountReads()).toBe(reads + 1)
    })

    it('AC-2: refetches when the first reconcile finds a newer revision than the loaded context', async () => {
      const sync = prepareFirstReconcile()
      const refetch = vi.spyOn(queryClient, 'refetchQueries').mockResolvedValue()
      vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...baseContext, account_revision: 2 })

      expect(await sync.start()).toBe(true)
      // Every owner query is read once: the lists of Story 7.8 beside the challenges and journals.
      expect(refetch.mock.calls.map(([filters]) => String(filters?.queryKey?.[0])).sort())
        .toEqual(OWNER_QUERY_ROOTS.map(([root]) => root).sort())
      expect(sync.lastRevision).toBe(2)

      expect(await sync.reconcile()).toBe(true)
      expect(refetch).toHaveBeenCalledTimes(OWNER_QUERY_ROOTS.length)
      sync.stop()
    })

    it('AC-2: reports a newer data epoch once and resets every owner query before the first write', async () => {
      const sync = prepareFirstReconcile()
      const epochs = vi.fn<(previous: number, next: number) => void>()
      sync.onDataEpochChange(epochs)
      const resetting = createDeferredInvalidation()
      const reset = vi.spyOn(queryClient, 'resetQueries').mockReturnValue(resetting.promise)
      vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...baseContext, data_epoch: 2 })

      const preflight = sync.reconcileBeforeWrite()
      await flushPendingConvergence()
      expect(epochs).toHaveBeenCalledExactlyOnceWith(1, 2)
      expect(sync.writeFenceHeld).toBe(true)
      expect(reset.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(OWNER_QUERY_ROOTS.map((root) => [...root]))

      resetting.resolve()
      expect(await preflight).toEqual({ allowed: true })
      expect(await sync.reconcile()).toBe(true)
      expect(epochs).toHaveBeenCalledTimes(1)
      expect(reset).toHaveBeenCalledTimes(OWNER_QUERY_ROOTS.length)
      sync.stop()
    })

    it('AC-2: refetches nothing when the account did not change since the context was loaded', async () => {
      const sync = prepareFirstReconcile()
      const epochs = vi.fn<(previous: number, next: number) => void>()
      sync.onDataEpochChange(epochs)
      const refetch = vi.spyOn(queryClient, 'refetchQueries')
      const reset = vi.spyOn(queryClient, 'resetQueries')

      expect(await sync.start()).toBe(true)
      expect(refetch).not.toHaveBeenCalled()
      expect(reset).not.toHaveBeenCalled()
      expect(epochs).not.toHaveBeenCalled()
      expect(sync.lastRevision).toBe(1)
      expect(sync.lastEpoch).toBe(1)
      sync.stop()
    })

    it('AC-2: a first answer older than the loaded context never moves the client back', async () => {
      const sync = prepareFirstReconcile()
      const account = useAccountStore()
      account.context = { ...baseContext, account_revision: 5, data_epoch: 2 }
      const epochs = vi.fn<(previous: number, next: number) => void>()
      sync.onDataEpochChange(epochs)

      vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...baseContext, account_revision: 9 })
      expect(await sync.reconcile()).toBe(false)
      expect(account.context).toMatchObject({ account_revision: 5, data_epoch: 2 })
      expect(epochs).not.toHaveBeenCalled()

      vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...baseContext, account_revision: 4, data_epoch: 2 })
      expect(await sync.reconcile()).toBe(true)
      expect(sync.lastRevision).toBe(5)
      expect(account.context?.account_revision).toBe(5)
      sync.stop()
    })

    /** The refetches a reconcile waits for ask for their failures; the lists beside it do not. */
    const convergenceCalls = () =>
      vi.mocked(queryClient.refetchQueries).mock.calls.filter(([, options]) => asksForFailures(options)).length

    function holdConvergence(promise: Promise<void>, calls = Infinity) {
      let held = 0
      vi.mocked(queryClient.refetchQueries).mockImplementation((_filters, options) =>
        asksForFailures(options) && held++ < calls ? promise : Promise.resolve())
    }

    /** Preflights whose refetch for revision 2 is still running when the acknowledgement of revision 3 arrives. */
    async function overtakePreflights(sync: ReturnType<typeof useSyncStore>, count = 1) {
      const refetch = createDeferredInvalidation()
      vi.spyOn(queryClient, 'refetchQueries').mockResolvedValue()
      holdConvergence(refetch.promise, 2)
      vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue()
      vi.mocked(accountApi.getAccountContext)
        .mockResolvedValueOnce({ ...baseContext, account_revision: 2 })
        .mockResolvedValue({ ...baseContext, account_revision: 3 })
      const preflights = Array.from({ length: count }, () => sync.reconcileBeforeWrite())
      await flushPendingConvergence()
      expect(convergenceCalls()).toBe(2)
      expect(await sync.recordMutationAck(3, 1, 1)).toBe(true)
      return { preflights, refetch }
    }

    it.each(['success', 'failure'] as const)('AC-3: allows a preflight overtaken by an acknowledgement after one more reconcile (older refetch %s)', async (outcome) => {
      const sync = prepareAuthenticatedSync()
      const { preflights, refetch } = await overtakePreflights(sync)
      if (outcome === 'success') refetch.resolve()
      else refetch.reject(new Error('cancelled by the newer refetch'))

      expect(await preflights[0]).toEqual({ allowed: true })
      expect(accountReads()).toBe(2)
      expect(sync.syncStatus).toBe('synced')
      sync.stop()
    })

    it('AC-3: two preflights waiting on the overtaken reconcile share the second one', async () => {
      const sync = prepareAuthenticatedSync()
      const { preflights, refetch } = await overtakePreflights(sync, 2)
      refetch.resolve()

      expect(await Promise.all(preflights)).toEqual([{ allowed: true }, { allowed: true }])
      expect(accountReads()).toBe(2)
      sync.stop()
    })

    it('AC-3: refuses the write when the second reconcile fails', async () => {
      const sync = prepareAuthenticatedSync()
      const { preflights, refetch } = await overtakePreflights(sync)
      vi.mocked(accountApi.getAccountContext).mockRejectedValue(new Error('network lost'))
      refetch.resolve()

      expect((await preflights[0])!.allowed).toBe(false)
      expect(accountReads()).toBe(2)
      expect(sync.syncStatus).toBe('error')
      sync.stop()
    })

    it('AC-3: runs no third reconcile when the second one is overtaken as well', async () => {
      const sync = prepareAuthenticatedSync()
      const { preflights, refetch } = await overtakePreflights(sync)
      const second = createDeferredInvalidation()
      holdConvergence(second.promise)
      vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...baseContext, account_revision: 4 })
      refetch.resolve()
      await vi.waitFor(() => expect(convergenceCalls()).toBe(4))
      expect(await sync.recordMutationAck(5, 1, 1)).toBe(true)
      second.resolve()

      expect((await preflights[0])!.allowed).toBe(false)
      expect(accountReads()).toBe(2)
      sync.stop()
    })

    it('AC-3: runs no second reconcile when the session changed as well', async () => {
      const sync = prepareAuthenticatedSync()
      // Started before, so that only the preflight waits on the overtaken reconcile.
      await sync.start()
      const reads = accountReads()
      const { preflights, refetch } = await overtakePreflights(sync)
      useAuthStore().generation++
      refetch.resolve()

      expect((await preflights[0])!.allowed).toBe(false)
      expect(accountReads()).toBe(reads + 1)
      sync.stop()
    })

    it('AC-4: an account read without an answer ends after 15 seconds, refuses the waiting write and never overlaps the next read', async () => {
      const sync = prepareAuthenticatedSync()
      vi.mocked(accountApi.getAccountContext).mockRestore()
      let open = 0
      let mostOpen = 0
      let hang = true
      const fetchSpy = vi.fn<typeof fetch>((_input, init) => {
        mostOpen = Math.max(mostOpen, ++open)
        if (!hang) {
          open--
          return Promise.resolve(new Response(JSON.stringify(baseContext), { status: 200 }))
        }
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            open--
            reject(init.signal!.reason)
          })
        })
      })
      vi.stubGlobal('fetch', fetchSpy)

      try {
        void sync.start()
        const settled = vi.fn<(preflight: unknown) => void>()
        void sync.reconcileBeforeWrite().then(settled)

        await vi.advanceTimersByTimeAsync(14_999)
        expect(settled).not.toHaveBeenCalled()
        expect(sync.syncStatus).toBe('syncing')

        await vi.advanceTimersByTimeAsync(1)
        expect(settled).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ allowed: false }))
        expect(sync.syncStatus).toBe('error')
        expect(sync.syncError).toBeTruthy()
        expect(sync.consecutiveFailures).toBe(1)
        expect(fetchSpy).toHaveBeenCalledTimes(1)

        // The existing backoff after one failure is 10 seconds.
        hang = false
        await vi.advanceTimersByTimeAsync(10_000)
        expect(fetchSpy).toHaveBeenCalledTimes(2)
        expect(sync.syncStatus).toBe('synced')
        expect(await sync.reconcileBeforeWrite()).toEqual({ allowed: true })
        expect(mostOpen).toBe(1)
      } finally {
        sync.stop()
        vi.unstubAllGlobals()
      }
    })
  })

  describe('polling goes on after a session check that ran beside it', () => {
    const POLL_MS = 5000
    const accountReads = () => vi.mocked(accountApi.getAccountContext).mock.calls.length

    /** A started coordinator that has synced once and has its next poll scheduled. */
    async function prepareStartedSync() {
      const sync = prepareAuthenticatedSync()
      useAuthStore().owner = { id: 1, name: 'Owner', email: 'owner@example.test' }
      expect(await sync.start()).toBe(true)
      return sync
    }

    /** Starts the session check another request asks for after a 401; confirm() lets the server answer it. */
    async function beginSessionCheck() {
      const auth = useAuthStore()
      let answer!: (session: Awaited<ReturnType<typeof authApi.getSession>>) => void
      vi.spyOn(authApi, 'getSession').mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
      const check = auth.refreshSession()
      await flushPromises()
      expect(auth.status).toBe('loading')
      return async () => {
        answer({ owner: auth.owner! } as NonNullable<Awaited<ReturnType<typeof authApi.getSession>>>)
        expect(await check).toBe(true)
        await flushPromises()
      }
    }

    async function expectPollingGoesOn(sync: ReturnType<typeof useSyncStore>, reads: number) {
      expect(sync.syncStatus).toBe('synced')
      expect(accountReads()).toBe(reads)
      await vi.advanceTimersByTimeAsync(POLL_MS)
      expect(accountReads()).toBe(reads + 1)
      expect(sync.syncStatus).toBe('synced')
    }

    it('after a hide and show with a save answer in between', async () => {
      const sync = await prepareStartedSync()
      const confirm = await beginSessionCheck()
      sync.handleVisibilityChange(false)
      sync.handleVisibilityChange(true)
      expect(await sync.recordMutationAck(2, 1, 1)).toBe(true)
      await flushPromises()
      expect(sync.syncStatus).toBe('synced')
      vi.mocked(accountApi.getAccountContext).mockResolvedValue({ ...useAccountStore().context!, account_revision: 2 })
      const reads = accountReads()

      await confirm()
      await expectPollingGoesOn(sync, reads + 1)
      sync.stop()
    })

    it('after the poll timer fired during the check', async () => {
      const sync = await prepareStartedSync()
      const confirm = await beginSessionCheck()
      const reads = accountReads()
      await vi.advanceTimersByTimeAsync(POLL_MS)
      expect(accountReads()).toBe(reads)

      await confirm()
      await expectPollingGoesOn(sync, reads + 1)
      sync.stop()
    })

    it('after the answer of an account read arrived during the check', async () => {
      const sync = await prepareStartedSync()
      let answer!: (context: accountApi.AccountContext) => void
      vi.mocked(accountApi.getAccountContext).mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
      await vi.advanceTimersByTimeAsync(POLL_MS)
      const confirm = await beginSessionCheck()
      answer(useAccountStore().context!)
      await flushPromises()
      // The answer is dropped, so nothing has ended the sync yet.
      expect(sync.syncStatus).toBe('syncing')
      const reads = accountReads()

      await confirm()
      await expectPollingGoesOn(sync, reads + 1)
      sync.stop()
    })

    it('after a failed sync whose retry was cancelled by a hide', async () => {
      const sync = await prepareStartedSync()
      vi.mocked(accountApi.getAccountContext).mockRejectedValueOnce(new Error('unavailable'))
      await vi.advanceTimersByTimeAsync(POLL_MS)
      expect(sync.syncStatus).toBe('error')
      const confirm = await beginSessionCheck()
      sync.handleVisibilityChange(false)
      sync.handleVisibilityChange(true)
      expect(sync.syncStatus).toBe('error')
      const reads = accountReads()

      await confirm()
      await expectPollingGoesOn(sync, reads + 1)
      sync.stop()
    })

    it('reads nothing extra while the next poll is still scheduled, and keeps the backoff of a failed sync', async () => {
      const sync = await prepareStartedSync()
      const reads = accountReads()
      await (await beginSessionCheck())()
      expect(accountReads()).toBe(reads)

      vi.mocked(accountApi.getAccountContext).mockRejectedValueOnce(new Error('unavailable'))
      await vi.advanceTimersByTimeAsync(POLL_MS)
      expect(sync.syncStatus).toBe('error')
      await (await beginSessionCheck())()
      expect(sync.consecutiveFailures).toBe(1)
      await vi.advanceTimersByTimeAsync(2 * POLL_MS - 1)
      expect(accountReads()).toBe(reads + 1)
      await vi.advanceTimersByTimeAsync(1)
      expect(accountReads()).toBe(reads + 2)
      expect(sync.syncStatus).toBe('synced')
      sync.stop()
    })

    it('leaves an account read that is still running when the check ends alone', async () => {
      const sync = await prepareStartedSync()
      let answer!: (context: accountApi.AccountContext) => void
      vi.mocked(accountApi.getAccountContext).mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
      await vi.advanceTimersByTimeAsync(POLL_MS)
      const reads = accountReads()
      await (await beginSessionCheck())()
      expect(accountReads()).toBe(reads)

      answer(useAccountStore().context!)
      await flushPromises()
      await expectPollingGoesOn(sync, reads)
      sync.stop()
    })
  })
})

describe('the write fence holds every notebook change of the Notes view', () => {
  const notebook: Notebook = {
    id: 'nb-reg-2',
    name: 'Dự án Alpha',
    is_default: false,
    row_version: 1,
    note_count: 0,
    created_at: '2026-11-02T08:00:00Z',
    updated_at: '2026-11-02T08:00:00Z',
  }
  let viewQueryClient: QueryClient

  beforeEach(() => {
    setActivePinia(createPinia())
    viewQueryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const auth = useAuthStore()
    auth.owner = { id: 1, name: 'NoteFlow Owner', email: 'owner@example.test' }
    auth.status = 'authenticated'
    auth.generation = 1
    const account = useAccountStore()
    account.context = {
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-11-14',
      week: { start_date: '2026-11-09', end_date: '2026-11-15' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    }
    account.status = 'ready'
    vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
    vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({ notebooks: [notebook] })
    vi.spyOn(notesApi, 'getNotebookNotes').mockResolvedValue({ notes: [] })
  })

  afterEach(() => {
    useNoteDraftsStore().reset()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  async function mountNotes() {
    const wrapper = mount(NotesView, { global: { plugins: [[VueQueryPlugin, { queryClient: viewQueryClient }]] } })
    await flushPromises()
    return wrapper
  }

  /** Each way the fence can be held: the account reports a restore, the local restore outcome is unknown, or the server check refuses. */
  const fences: Array<[string, () => string]> = [
    ['the account reports write_state locked_for_import', () => {
      useAccountStore().context = { ...useAccountStore().context!, write_state: 'locked_for_import' }
      return 'tạm khóa ghi'
    }],
    ['a local restore outcome is unknown', () => {
      useSyncStore().registerWriteBlocker(() => 'Chưa rõ kết quả khôi phục.')
      return 'Chưa rõ kết quả khôi phục.'
    }],
    ['the write check finds the fence closed on the server', () => {
      vi.mocked(useSyncStore().reconcileBeforeWrite).mockResolvedValue({ allowed: false, reason: 'Đang khôi phục.', fenced: true })
      return 'Đang khôi phục.'
    }],
  ]

  it.each(fences)('creating a notebook sends nothing while %s and keeps the typed name', async (_label, hold) => {
    const create = vi.spyOn(notebooksApi, 'createNotebook')
    const wrapper = await mountNotes()
    const reason = hold()

    await wrapper.get('[data-testid="create-notebook-button"]').trigger('click')
    await wrapper.get('[data-testid="create-notebook-name-input"]').setValue('Vở mới')
    await wrapper.get('[data-testid="create-notebook-form"]').trigger('submit')
    await flushPromises()

    expect(create).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="create-notebook-error"]').text()).toContain(reason)
    expect(wrapper.get<HTMLInputElement>('[data-testid="create-notebook-name-input"]').element.value).toBe('Vở mới')
    expect(wrapper.get('[data-testid="notebook-list"]').text()).not.toContain('Vở mới')
    wrapper.unmount()
  })

  it.each(fences)('renaming a notebook sends nothing while %s and keeps the typed name', async (_label, hold) => {
    const rename = vi.spyOn(notebooksApi, 'renameNotebook')
    const wrapper = await mountNotes()
    const reason = hold()

    await wrapper.get(`[data-testid="rename-notebook-button-${notebook.id}"]`).trigger('click')
    await wrapper.get(`[data-testid="rename-notebook-name-input-${notebook.id}"]`).setValue('Tên mới')
    await wrapper.get(`[data-testid="rename-notebook-form-${notebook.id}"]`).trigger('submit')
    await flushPromises()

    expect(rename).not.toHaveBeenCalled()
    expect(wrapper.get(`[data-testid="rename-notebook-error-${notebook.id}"]`).text()).toContain(reason)
    expect(wrapper.get<HTMLInputElement>(`[data-testid="rename-notebook-name-input-${notebook.id}"]`).element.value).toBe('Tên mới')
    wrapper.unmount()
  })

  it.each(fences)('deleting a notebook sends nothing while %s and keeps the notebook', async (_label, hold) => {
    const remove = vi.spyOn(notebooksApi, 'deleteNotebook')
    const wrapper = await mountNotes()
    const reason = hold()

    await wrapper.get(`[data-testid="delete-notebook-button-${notebook.id}"]`).trigger('click')
    await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    await flushPromises()

    expect(remove).not.toHaveBeenCalled()
    expect(wrapper.get(`[data-testid="delete-error-${notebook.id}"]`).text()).toContain(reason)
    expect(wrapper.get('[data-testid="notebook-list"]').text()).toContain('Dự án Alpha')
    wrapper.unmount()
  })

  it('sends each notebook change once the write check allows it', async () => {
    const created: Notebook = { ...notebook, id: 'nb-new', name: 'Vở mới' }
    const create = vi.spyOn(notebooksApi, 'createNotebook').mockResolvedValue({ notebook: created, account_revision: 2, data_epoch: 1 })
    vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
    const wrapper = await mountNotes()

    await wrapper.get('[data-testid="create-notebook-button"]').trigger('click')
    await wrapper.get('[data-testid="create-notebook-name-input"]').setValue('Vở mới')
    await wrapper.get('[data-testid="create-notebook-form"]').trigger('submit')
    await flushPromises()

    expect(useSyncStore().reconcileBeforeWrite).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledTimes(1)
    expect(wrapper.get('[data-testid="notebook-list"]').text()).toContain('Vở mới')
    wrapper.unmount()
  })
})

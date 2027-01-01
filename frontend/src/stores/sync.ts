import type { QueryClient, QueryFilters, QueryKey } from '@tanstack/vue-query'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

import * as accountApi from '../api/account'
import type { AccountContext } from '../api/account'
import * as backupApi from '../api/backup'
import type { BackupImportOperation } from '../api/backup'
import { queryClient as defaultQueryClient } from '../queryClient'
import { useAccountStore } from './account'
import { useAuthStore, type AuthStatus } from './auth'

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'paused' | 'error'

/** The result of the write preflight. fenced is true when writes wait for the account write fence to open. */
export interface WritePreflight {
  allowed: boolean
  reason?: string
  fenced?: boolean
}

/** A local reason to hold every write, for example a restore whose outcome is not known yet; null when none. */
export type WriteBlocker = () => string | null

/** Called once per data epoch change, before the owner caches are reset and refetched. */
export type DataEpochListener = (previousEpoch: number, nextEpoch: number) => void

/** Called when the write fence opens again in the current data epoch. */
export type WritesResumedListener = (dataEpoch: number) => void

/** Called after each successful reconcile that finds writes open; sequence orders its account request, see reconcileSequence(). */
export type ReconciledOpenListener = (dataEpoch: number, sequence: number) => void

/**
 * The root key of every owner query cache the app registers. A new data epoch
 * resets each of them (challenges with their completions, progress and week
 * days, archived challenges, journals, notebooks, notes and events) and
 * refetches the active ones before writes are allowed again. Note search keeps
 * no query cache: the open search overlay listens to onDataEpochChange, drops
 * its old-epoch results and searches again.
 */
export const OWNER_QUERY_ROOTS = [
  ['challenges'],
  ['archived-challenges'],
  ['challenge-journal'],
  ['notebooks'],
  ['notes'],
  ['events'],
] as const

/**
 * A query about one challenge, challenge day or notebook. The restored data may
 * not have that item, so its 404 is a final answer. A list always exists.
 */
function isDetailQuery({ queryKey: [root, item] }: { queryKey: QueryKey }): boolean {
  if (root === 'challenges') return item !== undefined && item !== 'completions'
  return root === 'challenge-journal' || root === 'notes'
}

/** Every error but a 404 keeps the epoch reset open and the writes locked. */
function ignoreNotFound(error: unknown): void {
  if (typeof error === 'object' && error !== null && 'status' in error && error.status === 404) return
  throw error
}

/**
 * The lists that another device can change without this one knowing. They are
 * refreshed beside the reconcile: a failure here is no sync error and never
 * refuses a write.
 */
const LIST_QUERY_ROOTS = [['notebooks'], ['notes'], ['events'], ['archived-challenges']] as const

/**
 * Drops the running requests that a refetch would not replace: it replaces only
 * that of a shown query that already has data. Their answers may be older than
 * the change, and would clear the stale mark.
 */
function dropRunningRequests(queryClient: QueryClient, filters: QueryFilters): void {
  for (const query of queryClient.getQueryCache().findAll({ ...filters, fetchStatus: 'fetching' })) {
    if (query.state.data === undefined || !query.isActive()) void query.cancel({ revert: true })
  }
}

/**
 * Marks the matching queries stale and reads the shown ones again. A request
 * that is still running may have been answered before the change, so it is
 * dropped, also when it is the first load or its view is gone. Rejects only
 * with throwOnError, when a shown query cannot be read.
 */
export function restartQueries(queryClient: QueryClient, filters: QueryFilters, options?: { throwOnError: boolean }): Promise<void> {
  dropRunningRequests(queryClient, filters)
  // Two calls: the refetch of invalidateQueries starts a tick later, and until then the list would look idle.
  void queryClient.invalidateQueries({ ...filters, refetchType: 'none' })
  return queryClient.refetchQueries({ ...filters, type: 'active' }, options)
}

/**
 * Applies an acknowledged change to a cached list. The edit makes the list look
 * fresh, so a list that was stale, or whose running request may not hold the
 * change yet, is read again; also when it has no data yet.
 */
export function editCachedList<T>(queryClient: QueryClient, queryKey: QueryKey, update: (old: T) => T): void {
  const state = queryClient.getQueryState<T>(queryKey)
  if (!state) return
  const outdated = state.fetchStatus !== 'idle' || state.isInvalidated
  if (state.data !== undefined) {
    const edited = update(state.data)
    // An edit that changes nothing must not make an older list look just loaded.
    if (edited !== state.data) queryClient.setQueryData<T>(queryKey, edited)
  }
  if (outdated) void restartQueries(queryClient, { queryKey, exact: true })
}

export const WRITE_FENCE_MESSAGE = 'Tài khoản đang khôi phục dữ liệu nên tạm khóa ghi. Nội dung đang nhập được giữ lại và chưa được lưu.'
const EPOCH_RESET_MESSAGE = 'Dữ liệu tài khoản vừa được thay thế. Đang tải lại dữ liệu mới trước khi cho phép ghi.'
/** A write started in an older data epoch is refused: it was based on data that a restore has replaced. */
export const EPOCH_CHANGED_MESSAGE = 'Dữ liệu tài khoản vừa được thay thế nên thao tác này không được gửi. Hãy kiểm tra dữ liệu mới rồi thử lại.'
/** Follows EPOCH_CHANGED_MESSAGE in a form: it belongs to the replaced data and stays only to be read and copied. */
export const EPOCH_FORM_HINT = 'Nội dung đã nhập vẫn còn để sao chép; hãy đóng rồi mở lại form.'
/** A write was sent, but its answer belongs to a data epoch that a restore has replaced meanwhile. */
export const EPOCH_RESULT_DROPPED_MESSAGE = 'Dữ liệu tài khoản vừa được thay thế nên kết quả của thao tác này không còn áp dụng. Hãy kiểm tra dữ liệu mới rồi thử lại.'

/** 'overtaken': the refetch no longer counts, only because a newer mutation ACK of the same session and epoch arrived. */
type ReconcileResult = boolean | 'overtaken'

const BASE_POLL_INTERVAL_MS = 5000
const MAX_BACKOFF_DELAY_MS = 30000

export const useSyncStore = defineStore('sync', () => {
  const auth = useAuthStore()
  const account = useAccountStore()

  // Injected queryClient for testability and runtime
  let currentQueryClient: QueryClient = defaultQueryClient

  // Reactive state
  const syncStatus = ref<SyncStatus>('idle')
  const syncError = ref<string | null>(null)
  const isOnline = ref<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true)
  const isVisible = ref<boolean>(typeof document !== 'undefined' ? document.visibilityState === 'visible' : true)
  const lastSyncedAt = ref<Date | null>(null)
  const lastRevision = ref<number | null>(null)
  const lastEpoch = ref<number | null>(null)
  const lastWriteState = ref<string | null>(null)
  const inFlight = ref<boolean>(false)
  const consecutiveFailures = ref<number>(0)
  const pendingConvergence = ref<boolean>(false)
  /** True from a data epoch change until every owner query was reset and refetched for the new epoch. */
  const epochResetPending = ref<boolean>(false)
  /** The last status read of the account's active restore operation while the write fence was closed. */
  const activeImport = ref<BackupImportOperation | null>(null)

  const writeBlockers = new Set<WriteBlocker>()
  const epochListeners = new Set<DataEpochListener>()
  const writesResumedListeners = new Set<WritesResumedListener>()
  const reconciledOpenListeners = new Set<ReconciledOpenListener>()
  // Bumped by every registration so the fence recomputes when a blocker comes or goes.
  const blockerRegistrations = ref(0)

  function localWriteBlock(): string | null {
    void blockerRegistrations.value
    for (const blocker of writeBlockers) {
      const reason = blocker()
      if (reason) return reason
    }
    return null
  }

  /**
   * True while a known fence holds every write: the account context reports a
   * write_state other than open, an epoch reset is outstanding, or a local
   * blocker (an unknown restore outcome) is set. Drafts typed meanwhile stay
   * unsaved in memory and are sent only after it is released in their epoch.
   */
  const writeFenceHeld = computed<boolean>(() =>
    epochResetPending.value ||
    localWriteBlock() !== null ||
    (account.context !== null && account.context.write_state !== 'open'),
  )

  /** The reason the fence holds writes, for drafts and actions to show; null when it does not. */
  const writeFenceReason = computed<string | null>(() => {
    const local = localWriteBlock()
    if (local) return local
    if (epochResetPending.value) return EPOCH_RESET_MESSAGE
    if (account.context !== null && account.context.write_state !== 'open') return WRITE_FENCE_MESSAGE
    return null
  })

  function registerWriteBlocker(blocker: WriteBlocker): () => void {
    writeBlockers.add(blocker)
    blockerRegistrations.value++
    return () => {
      writeBlockers.delete(blocker)
      blockerRegistrations.value++
    }
  }

  function onDataEpochChange(listener: DataEpochListener): () => void {
    epochListeners.add(listener)
    return () => epochListeners.delete(listener)
  }

  function onWritesResumed(listener: WritesResumedListener): () => void {
    writesResumedListeners.add(listener)
    return () => writesResumedListeners.delete(listener)
  }

  function onReconciledOpen(listener: ReconciledOpenListener): () => void {
    reconciledOpenListeners.add(listener)
    return () => reconciledOpenListeners.delete(listener)
  }

  /** The order of the newest account request; a reconcile proves something about now only when its own is higher. */
  function reconcileSequence(): number {
    return requestGeneration.value
  }

  function notifyReconciledOpen(dataEpoch: number, sequence: number): void {
    for (const listener of reconciledOpenListeners) {
      try {
        listener(dataEpoch, sequence)
      } catch {
        // A failing listener keeps its own drafts unsaved; the reconcile itself succeeded.
      }
    }
  }

  function notifyEpochChange(previousEpoch: number, nextEpoch: number): void {
    for (const listener of epochListeners) {
      try {
        listener(previousEpoch, nextEpoch)
      } catch {
        // One store's failure never stops the others from quarantining their old-epoch state.
      }
    }
  }

  // Fires on the held → released edge only, so a draft held by the fence is sent once, in the epoch it was typed in.
  watch(writeFenceHeld, (held, wasHeld) => {
    if (held || !wasHeld) return
    if (auth.status !== 'authenticated' || account.context === null || account.context.write_state !== 'open') return
    const epoch = account.context.data_epoch
    for (const listener of writesResumedListeners) {
      try {
        listener(epoch)
      } catch {
        // A failing listener keeps its own drafts unsaved; the others still resume.
      }
    }
  })

  // Internal concurrency & generation tracking
  let pollTimer: ReturnType<typeof setTimeout> | null = null
  let isStarted = false
  const requestGeneration = ref<number>(0)
  const latestCompletedRequestGeneration = ref<number>(0)
  let ackConvergenceGeneration = 0
  let activeReconcileInfo: { promise: Promise<ReconcileResult>; authGen: number } | null = null
  /** Hashes of the list queries read for a newer revision, until a later reconcile finds them loaded. */
  const owedLists = new Set<string>()

  function setQueryClient(qc: QueryClient): void {
    currentQueryClient = qc
  }

  /** Reads the lists again for a newer revision and remembers the shown ones until they are known to be loaded. */
  function refreshLists(): void {
    for (const root of LIST_QUERY_ROOTS) {
      const queryKey = [...root]
      for (const query of currentQueryClient.getQueryCache().findAll({ queryKey, type: 'active' })) {
        owedLists.add(query.queryHash)
      }
      void restartQueries(currentQueryClient, { queryKey })
    }
  }

  /** Reads only the shown lists whose refresh failed; one that is no longer shown is stale and is read when it opens. */
  function retryOwedLists(): void {
    for (const hash of owedLists) {
      const query = currentQueryClient.getQueryCache().get(hash)
      if (!query?.isActive()) {
        owedLists.delete(hash)
      } else if (query.state.fetchStatus === 'idle') {
        if (query.state.isInvalidated) void restartQueries(currentQueryClient, { queryKey: query.queryKey, exact: true })
        else owedLists.delete(hash)
      }
    }
  }

  function getBackoffDelay(): number {
    if (consecutiveFailures.value === 0) return BASE_POLL_INTERVAL_MS
    const backoff = BASE_POLL_INTERVAL_MS * Math.min(Math.pow(2, consecutiveFailures.value), 6)
    return Math.min(backoff, MAX_BACKOFF_DELAY_MS)
  }

  function clearTimer(): void {
    if (pollTimer !== null) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
  }

  function scheduleNextPoll(delayMs?: number): void {
    clearTimer()
    if (!isStarted || auth.status !== 'authenticated') return
    if (!isVisible.value || !isOnline.value) {
      syncStatus.value = 'paused'
      return
    }

    const delay = delayMs ?? (consecutiveFailures.value > 0 ? getBackoffDelay() : BASE_POLL_INTERVAL_MS)
    pollTimer = setTimeout(() => {
      pollTimer = null
      void poll()
    }, delay)
  }

  /** True while the next poll is scheduled, or a reconcile of this session is running that will schedule it. */
  function isPollingAlive(): boolean {
    return pollTimer !== null || activeReconcileInfo?.authGen === auth.generation
  }

  /** Reads a restore operation by ID; an unreadable status is null and the fence stays as the account reports it. */
  async function readActiveImport(operationId: string): Promise<BackupImportOperation | null> {
    try {
      const operation = await backupApi.getBackupImport(operationId)
      return operation.operation_id === operationId ? operation : null
    } catch {
      return null
    }
  }

  async function reconcileInternal(): Promise<ReconcileResult> {
    if (auth.status !== 'authenticated') {
      syncStatus.value = 'idle'
      return false
    }

    if (!isVisible.value || !isOnline.value) {
      syncStatus.value = 'paused'
      return false
    }

    inFlight.value = true
    syncStatus.value = 'syncing'

    const capturedAuthGen = auth.generation
    const currentReqGen = ++requestGeneration.value

    try {
      let nextContext: AccountContext = await accountApi.getAccountContext()

      // Fencing check 1: Auth generation rotated or status changed while request was in flight (S14-F02)
      if (auth.generation !== capturedAuthGen || auth.status !== 'authenticated') {
        return false
      }

      // Fencing check 2: Newer request already finished (out of order response)
      if (currentReqGen < latestCompletedRequestGeneration.value) {
        return false
      }

      // While the write fence is closed, each poll reads the active restore
      // operation by its ID; that read also lets the server settle an
      // interrupted operation. A settled operation is followed by a fresh
      // account read, so the fence state used below is the server's latest.
      if (nextContext.write_state !== 'open' && nextContext.active_import_operation_id) {
        const operation = await readActiveImport(nextContext.active_import_operation_id)
        if (auth.generation !== capturedAuthGen || auth.status !== 'authenticated' || currentReqGen !== requestGeneration.value) {
          return false
        }
        if (operation) activeImport.value = operation
        if (operation && operation.status !== 'pending') {
          nextContext = await accountApi.getAccountContext()
          if (auth.generation !== capturedAuthGen || auth.status !== 'authenticated' || currentReqGen !== requestGeneration.value) {
            return false
          }
        }
      }

      // The first reconcile of a session compares with the account context the app loaded
      // before it: the views already show data of that revision and epoch.
      const loadedContext = account.status === 'ready' ? account.context : null
      const prevRevision = lastRevision.value ?? loadedContext?.account_revision ?? null
      const prevEpoch = lastEpoch.value ?? loadedContext?.data_epoch ?? null

      // Data epochs only grow: a response carrying an older epoch is a late answer and is dropped.
      if (prevEpoch !== null && nextContext.data_epoch < prevEpoch) {
        return false
      }
      latestCompletedRequestGeneration.value = currentReqGen

      // Lifecycle check (S14-F01, S14-F05): If hidden or offline while /account was pending, pause and do not start downstream refetch!
      if (!isVisible.value || !isOnline.value) {
        syncStatus.value = 'paused'
        return false
      }

      // Cache invalidation & epoch change handling (S14-F02, S14-F03, S14-F04)
      const epochChanged = prevEpoch !== null && nextContext.data_epoch !== prevEpoch
      const revisionAdvanced = prevRevision !== null && nextContext.account_revision > prevRevision
      // At midnight the account day changes without a new revision, but every challenge row is about "today".
      // Compared before the context is replaced below.
      const dateChanged = account.context !== null && account.context.account_date !== nextContext.account_date
      const needsConvergence = epochChanged || revisionAdvanced || dateChanged || pendingConvergence.value || epochResetPending.value

      // Monotonic revision check: if same epoch, do NOT regress revision on late responses
      if (prevEpoch === null || nextContext.data_epoch === prevEpoch) {
        if (prevRevision !== null && nextContext.account_revision < prevRevision) {
          lastRevision.value = prevRevision
        } else {
          lastRevision.value = nextContext.account_revision
        }
      } else {
        lastRevision.value = nextContext.account_revision
      }

      lastEpoch.value = nextContext.data_epoch
      lastWriteState.value = nextContext.write_state
      lastSyncedAt.value = new Date()

      // Update account store context with preserved monotonic revision
      account.context = {
        ...nextContext,
        account_revision: lastRevision.value ?? nextContext.account_revision,
        data_epoch: nextContext.data_epoch,
      }
      account.status = 'ready'

      if (epochChanged && prevEpoch !== null) {
        // Writes stay closed until every owner query of the new epoch is
        // refetched. Old-epoch ACK convergence is cancelled, and the draft and
        // conflict stores quarantine or drop their old-epoch state now, so no
        // old retry, ACK or draft reaches the server or the editor.
        epochResetPending.value = true
        owedLists.clear()
        ackConvergenceGeneration++
        notifyEpochChange(prevEpoch, nextContext.data_epoch)
      } else if (dateChanged) {
        // An ACK convergence that began on the old day must not settle the refetch owed to the new one.
        ackConvergenceGeneration++
      }

      // Beside the convergence below: these lists never delay, fail or refuse anything. An epoch reset reads them itself.
      const listsRefreshed = revisionAdvanced && !epochChanged && !epochResetPending.value
      if (listsRefreshed) refreshLists()

      // Observable query convergence (S14-F03, S14-F04)
      if (needsConvergence) {
        // Carry the debt across any async boundary; clear it only after both query refetches succeed.
        pendingConvergence.value = true
        const capturedAckGeneration = ackConvergenceGeneration
        const isSameSessionAndEpoch = () =>
          auth.generation === capturedAuthGen && auth.status === 'authenticated' &&
          currentReqGen === requestGeneration.value &&
          lastEpoch.value === nextContext.data_epoch &&
          account.context?.data_epoch === nextContext.data_epoch
        const isOvertaken = () => capturedAckGeneration !== ackConvergenceGeneration

        try {
          if (epochChanged || epochResetPending.value) {
            // S14-F03, S14-F04: resetQueries preserves active query listeners; throwOnError ensures failures reject.
            // A new epoch resets every owner cache, not only challenges and journals.
            // A detail query is reset on its own, so that its 404 hides no other error.
            const details = currentQueryClient.getQueryCache().findAll({ predicate: isDetailQuery })
            await Promise.all([
              ...OWNER_QUERY_ROOTS.map((queryKey) => currentQueryClient.resetQueries(
                { queryKey: [...queryKey], predicate: (query) => !isDetailQuery(query) },
                { throwOnError: true },
              )),
              ...details.map(({ queryKey }) =>
                currentQueryClient.resetQueries({ queryKey, exact: true }, { throwOnError: true }).catch(ignoreNotFound)),
            ])
          } else {
            // S14-F04: throwOnError ensures refetch rejection is not swallowed by TanStack Query.
            // Every query becomes stale, but only the shown ones are read now.
            await Promise.all([['challenges'], ['challenge-journal']].map((queryKey) =>
              restartQueries(currentQueryClient, { queryKey }, { throwOnError: true }),
            ))
          }

          // Boundary check after async refetch (S14-F02)
          if (!isSameSessionAndEpoch()) return false
          if (isOvertaken()) return 'overtaken'

          // Lifecycle check after refetch (S14-F01, S14-F05)
          if (!isVisible.value || !isOnline.value) {
            pendingConvergence.value = true
            syncStatus.value = 'paused'
            return false
          }

          pendingConvergence.value = false
          // Every owner query of this epoch is refetched: only now may writes resume.
          epochResetPending.value = false
        } catch {
          if (!isSameSessionAndEpoch()) return false
          if (isOvertaken()) return 'overtaken'
          pendingConvergence.value = true
          if (!isVisible.value || !isOnline.value) {
            syncStatus.value = 'paused'
            return false
          }
          // S14-F04: Invalidation failure leaves coordinator in error state and retries on equal revision
          consecutiveFailures.value++
          syncError.value = 'Không thể đồng bộ danh sách challenge và nhật ký mới nhất. Đang thử lại...'
          syncStatus.value = 'error'
          return false
        }
      } else {
        pendingConvergence.value = false
      }

      consecutiveFailures.value = 0
      syncError.value = null
      syncStatus.value = 'synced'
      if (!listsRefreshed) retryOwedLists()
      if (!writeFenceHeld.value) notifyReconciledOpen(nextContext.data_epoch, currentReqGen)

      return true
    } catch (error: unknown) {
      // Fencing check: auth/session/request changed during flight
      if (
        auth.generation !== capturedAuthGen ||
        auth.status !== 'authenticated' ||
        currentReqGen !== requestGeneration.value
      ) {
        return false
      }

      if (!isVisible.value || !isOnline.value) {
        syncStatus.value = 'paused'
        return false
      }

      const responseStatus =
        typeof error === 'object' && error !== null && 'status' in error
          ? (error as { status: number }).status
          : null

      if (responseStatus === 401 || responseStatus === 403) {
        try {
          const refreshed = await auth.refreshSession()
          if (!refreshed || auth.status !== 'authenticated') {
            stop()
            return false
          }
        } catch {
          if (auth.generation !== capturedAuthGen || auth.status !== 'authenticated') {
            stop()
            return false
          }
        }

        consecutiveFailures.value++
        syncError.value = 'Không thể kiểm tra phiên đăng nhập. Đang thử lại...'
        syncStatus.value = 'error'
        scheduleNextPoll(getBackoffDelay())
        return false
      }

      consecutiveFailures.value++
      syncError.value = 'Không thể đồng bộ dữ liệu. Đang thử lại...'
      syncStatus.value = 'error'

      // Important (AC4): DO NOT wipe existing valid account context!
      if (!account.context) {
        account.status = 'error'
      }

      return false
    } finally {
      if (currentReqGen === requestGeneration.value) {
        inFlight.value = false
      }
    }
  }

  async function poll(): Promise<void> {
    if (!isStarted || auth.status !== 'authenticated') return
    await reconcile()
  }

  async function reconcile(force = false): Promise<boolean> {
    return (await runReconcile(force)) === true
  }

  async function runReconcile(force: boolean): Promise<ReconcileResult> {
    clearTimer()
    if (force) {
      consecutiveFailures.value = 0
      syncError.value = null
    }

    if (!isOnline.value || !isVisible.value) {
      syncStatus.value = 'paused'
      return false
    }

    if (auth.status !== 'authenticated') {
      syncStatus.value = 'idle'
      return false
    }

    // S14-F05: If transport is in flight, await it without overlapping requests
    while (activeReconcileInfo) {
      const { promise: inFlightPromise, authGen: inFlightAuthGen } = activeReconcileInfo
      const priorResult = await inFlightPromise
      // If the in-flight request was started for the CURRENT auth generation, return its result
      if (inFlightAuthGen === auth.generation && auth.status === 'authenticated') {
        return priorResult
      }
      // Otherwise (old transport belonged to a prior session/generation), recheck lifecycle
      if (!isStarted || auth.status !== 'authenticated') {
        return false
      }
      if (!isOnline.value || !isVisible.value) {
        syncStatus.value = 'paused'
        return false
      }
      // If another caller already created a new activeReconcileInfo for current generation, loop will await it!
    }

    const capturedAuthGen = auth.generation
    let currentPromise: Promise<ReconcileResult> | null = null
    currentPromise = (async () => {
      try {
        return await reconcileInternal()
      } finally {
        if ((activeReconcileInfo as { promise: Promise<ReconcileResult>; authGen: number } | null)?.promise === currentPromise) {
          activeReconcileInfo = null
        }
      }
    })()

    activeReconcileInfo = { promise: currentPromise, authGen: capturedAuthGen }
    const result = await currentPromise

    if (auth.generation !== capturedAuthGen || auth.status !== 'authenticated') return false

    if (isStarted && isVisible.value && isOnline.value) {
      scheduleNextPoll(result === true ? BASE_POLL_INTERVAL_MS : getBackoffDelay())
    }

    return result
  }

  async function recordMutationAck(
    revision: number,
    epoch: number,
    originatingAuthGen?: number,
  ): Promise<boolean> {
    // `true` means this server ACK was accepted; query convergence continues
    // independently and reports any failure through the global sync state.
    // S14-F02: Auth generation fencing for mutation ACKs
    if (originatingAuthGen !== undefined && originatingAuthGen !== auth.generation) {
      return false
    }
    // A session check keeps the owner and the generation while the status is loading, so
    // the answer to a request of exactly that generation is still this session's.
    const isAckSession = () => auth.status === 'authenticated' ||
      (auth.status === 'loading' && auth.owner !== null && originatingAuthGen === auth.generation)
    if (!isAckSession()) {
      return false
    }

    // S14-F02: Epoch check to discard stale ACKs from previous epochs
    if (lastEpoch.value !== null && epoch < lastEpoch.value) {
      return false
    }
    if (account.context && account.context.data_epoch !== epoch) {
      return false
    }

    // More than one revision ahead: another device changed the account before this acknowledgement.
    const knownRevision = lastRevision.value ?? account.context?.account_revision ?? null
    const hasGap = (lastEpoch.value === null || epoch === lastEpoch.value) &&
      knownRevision !== null && revision > knownRevision + 1

    const isLatestRevisionForEpoch = lastEpoch.value === null || epoch > lastEpoch.value ||
      lastRevision.value === null || revision >= lastRevision.value

    if (lastEpoch.value === null || epoch === lastEpoch.value) {
      lastRevision.value = lastRevision.value !== null ? Math.max(lastRevision.value, revision) : revision
    } else {
      lastRevision.value = revision
    }
    lastEpoch.value = epoch

    if (account.context) {
      account.context = {
        ...account.context,
        account_revision: lastRevision.value,
        data_epoch: epoch,
      }
    }

    if (hasGap) refreshLists()

    if (isLatestRevisionForEpoch) ackConvergenceGeneration++
    const capturedAckConvergenceGeneration = ackConvergenceGeneration

    // The server ACK commits the journal independently from query convergence. Start
    // invalidation in the background so the editor can show Saved from this ACK.
    // Re-fence both callbacks against newer ACKs, revisions, auth, and data epochs.
    const isCurrentAck = () =>
      capturedAckConvergenceGeneration === ackConvergenceGeneration &&
      (originatingAuthGen === undefined || originatingAuthGen === auth.generation) &&
      isAckSession() &&
      (lastEpoch.value === null || epoch >= lastEpoch.value) &&
      (lastRevision.value === null || revision >= lastRevision.value) &&
      (!account.context || account.context.data_epoch === epoch)

    void Promise.resolve()
      .then(() => Promise.all([['challenges'], ['challenge-journal']].map((queryKey) => {
        // An older acknowledgement must not drop the requests of a newer one or of a reconcile.
        if (isCurrentAck()) dropRunningRequests(currentQueryClient, { queryKey })
        return currentQueryClient.invalidateQueries({ queryKey }, { throwOnError: true })
      })))
      .then(
        () => {
          if (!isCurrentAck()) return
          if (!isVisible.value || !isOnline.value) {
            pendingConvergence.value = true
            syncStatus.value = 'paused'
            return
          }
          consecutiveFailures.value = 0
          syncError.value = null
          pendingConvergence.value = false
          syncStatus.value = 'synced'
        },
        () => {
          if (!isCurrentAck()) return
          pendingConvergence.value = true
          if (!isVisible.value || !isOnline.value) {
            syncStatus.value = 'paused'
            return
          }
          consecutiveFailures.value++
          syncError.value = 'Không thể đồng bộ danh sách challenge và nhật ký mới nhất. Đang thử lại...'
          syncStatus.value = 'error'
        },
      )

    return true
  }

  async function reconcileBeforeWrite(): Promise<WritePreflight> {
    // A local restore whose outcome is unknown holds every write until it is reconciled by operation ID.
    const localBlock = localWriteBlock()
    if (localBlock) {
      return { allowed: false, reason: localBlock, fenced: true }
    }

    // S14-F01: Guard connectivity & visibility before attempting write
    if (!isOnline.value) {
      return {
        allowed: false,
        reason: 'Không thể kết nối mạng. Vui lòng kiểm tra đường truyền và thử lại.',
      }
    }
    if (!isVisible.value) {
      return {
        allowed: false,
        reason: 'Ứng dụng đang ở trạng thái ẩn. Vui lòng quay lại ứng dụng để đồng bộ trước khi ghi.',
      }
    }
    if (auth.status !== 'authenticated') {
      return {
        allowed: false,
        reason: auth.sessionOpen
          ? 'Đang kiểm tra lại phiên đăng nhập. Vui lòng thử lại.'
          : 'Phiên làm việc chưa được xác thực. Vui lòng đăng nhập lại.',
      }
    }

    const startAuthGen = auth.generation
    let ok = false
    try {
      let result = await runReconcile(true)
      // Another write was acknowledged during the refetch: that says nothing against this one, so
      // look once more. Polls do not, or an older poll would hide a newer ACK convergence failure.
      if (result === 'overtaken' && auth.generation === startAuthGen) result = await runReconcile(true)
      ok = result === true
    } catch {
      ok = false
    }

    // A restore that became unknown or an epoch reset that started while this preflight ran still holds the write.
    const lateLocalBlock = localWriteBlock()
    if (lateLocalBlock) {
      return { allowed: false, reason: lateLocalBlock, fenced: true }
    }
    if (epochResetPending.value) {
      return { allowed: false, reason: EPOCH_RESET_MESSAGE, fenced: true }
    }

    // S14-F01: Fail closed if reconcile returned false, auth changed, or connection/visibility dropped mid-flight
    if (
      !ok ||
      auth.generation !== startAuthGen ||
      auth.status !== 'authenticated' ||
      !isOnline.value ||
      !isVisible.value ||
      syncStatus.value === 'paused' ||
      syncStatus.value === 'error'
    ) {
      return {
        allowed: false,
        reason: 'Không thể đồng bộ trạng thái mới nhất trước khi ghi. Vui lòng thử lại.',
      }
    }

    if (account.status !== 'ready' || !account.context) {
      return {
        allowed: false,
        reason: 'Chưa thể ghi nhận dữ liệu: Ngữ cảnh tài khoản chưa sẵn sàng. Vui lòng thử lại sau.',
      }
    }

    if (account.context.write_state !== 'open') {
      // The write is held, not failed: input stays in memory and is never reported as saved.
      return { allowed: false, reason: WRITE_FENCE_MESSAGE, fenced: true }
    }

    return { allowed: true }
  }

  function handleVisibilityChange(visible: boolean): void {
    isVisible.value = visible
    if (!visible) {
      clearTimer()
      if (syncStatus.value !== 'error') {
        syncStatus.value = 'paused'
      }
    } else {
      if (isStarted && auth.status === 'authenticated' && isOnline.value) {
        // Reconcile immediately upon regaining visibility before resuming edits
        void reconcile(true)
      }
    }
  }

  function handleOnlineStatusChange(online: boolean): void {
    isOnline.value = online
    if (!online) {
      clearTimer()
      syncStatus.value = 'paused'
    } else {
      if (isStarted && auth.status === 'authenticated' && isVisible.value) {
        // Reconcile immediately upon reconnecting before resuming edits
        void reconcile(true)
      }
    }
  }

  function handleAuthStatusChange(status: AuthStatus): void {
    if (status === 'authenticated') {
      // S14-F05: Ensure coordinator starts/resumes on re-login even without page remount
      void start()
    } else if (status === 'guest') {
      stop()
    }
  }

  // Watch auth status changes
  watch(
    () => auth.status,
    (newStatus) => {
      handleAuthStatusChange(newStatus)
    },
  )

  // Window event listeners
  const onVisibilityChange = () => {
    handleVisibilityChange(document.visibilityState === 'visible')
  }

  const onWindowFocus = () => {
    handleVisibilityChange(true)
  }

  const onOnline = () => {
    handleOnlineStatusChange(true)
  }

  const onOffline = () => {
    handleOnlineStatusChange(false)
  }

  function attachListeners(): void {
    if (typeof window !== 'undefined') {
      // On the document only: the event bubbles to the window and would be handled twice.
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onVisibilityChange)
      }
      window.addEventListener('focus', onWindowFocus)
      window.addEventListener('online', onOnline)
      window.addEventListener('offline', onOffline)
    }
  }

  function detachListeners(): void {
    if (typeof window !== 'undefined') {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange)
      }
      window.removeEventListener('focus', onWindowFocus)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }

  function reset(): void {
    clearTimer()
    owedLists.clear()
    ackConvergenceGeneration++
    syncStatus.value = 'idle'
    syncError.value = null
    lastSyncedAt.value = null
    lastRevision.value = null
    lastEpoch.value = null
    lastWriteState.value = null
    inFlight.value = false
    pendingConvergence.value = false
    epochResetPending.value = false
    activeImport.value = null
    consecutiveFailures.value = 0
    requestGeneration.value++
    latestCompletedRequestGeneration.value = 0
  }

  auth.registerPrivateStateReset(reset)

  async function start(): Promise<boolean> {
    if (isStarted) {
      // While a session check runs, polls and account answers are dropped and a hide cancels the next
      // poll. The status does not tell: a save answer may have set it to synced since.
      const needsReconcile = syncStatus.value === 'idle' || syncStatus.value === 'paused' || !isPollingAlive()
      if (auth.status === 'authenticated' && isVisible.value && isOnline.value && needsReconcile) {
        return await reconcile(true)
      }
      return false
    }
    isStarted = true
    // Nothing listened while the coordinator was stopped, so its last known browser state may be old.
    if (typeof navigator !== 'undefined') isOnline.value = navigator.onLine
    if (typeof document !== 'undefined') isVisible.value = document.visibilityState === 'visible'
    attachListeners()

    if (auth.status === 'authenticated' && isVisible.value && isOnline.value) {
      return await reconcile(true)
    }
    return false
  }

  function stop(): void {
    isStarted = false
    requestGeneration.value++
    clearTimer()
    detachListeners()
    syncStatus.value = 'idle'
  }

  return {
    syncStatus,
    syncError,
    isOnline,
    isVisible,
    lastSyncedAt,
    lastRevision,
    lastEpoch,
    lastWriteState,
    inFlight,
    consecutiveFailures,
    pendingConvergence,
    epochResetPending,
    activeImport,
    writeFenceHeld,
    writeFenceReason,
    registerWriteBlocker,
    onDataEpochChange,
    onWritesResumed,
    onReconciledOpen,
    reconcileSequence,
    start,
    stop,
    poll,
    reconcile,
    reconcileBeforeWrite,
    recordMutationAck,
    reset,
    setQueryClient,
    handleVisibilityChange,
    handleOnlineStatusChange,
    handleAuthStatusChange,
  }
})

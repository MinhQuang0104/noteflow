import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

import * as backupApi from '../api/backup'
import type { BackupImportFailure, BackupImportOperation } from '../api/backup'
import { generateCommandId } from '../api/challenges'
import { useAccountStore } from './account'
import { useAuthStore, type PrivateStateResetReason } from './auth'
import { useSyncStore } from './sync'

/**
 * The initiating device's restore, for this session only.
 * - idle: no restore was confirmed.
 * - importing: the import request is in flight.
 * - unknown: the request was sent but its outcome is not known (connection
 *   lost, timeout, aborted or unreadable answer). Import and every write stay
 *   blocked until the operation status, read by its ID, says succeeded or failed.
 * - succeeded / failed: the server settled the operation.
 * - refused: the server refused the request before restoring; nothing changed.
 */
export type RestoreStatus = 'idle' | 'importing' | 'unknown' | 'succeeded' | 'failed' | 'refused'

/** How long the import request may run before its outcome counts as unknown. */
export const IMPORT_RESPONSE_TIMEOUT_MS = 120_000

export interface RestoreConfirmation {
  /** The same file the preflight checked. */
  file: Blob
  /** The preflight fingerprint of file. */
  fingerprint: string
}

const UNKNOWN_BLOCK_MESSAGE =
  'Chưa xác định được kết quả nhập. Mọi thao tác ghi tạm dừng cho đến khi kiểm tra được kết quả lần khôi phục này.'
const IMPORTING_BLOCK_MESSAGE = 'Đang khôi phục dữ liệu. Mọi thao tác ghi tạm dừng cho đến khi có kết quả.'
const UNKNOWN_MESSAGE =
  'Chưa xác định được kết quả nhập. Ứng dụng sẽ kiểm tra lại lần khôi phục này khi có kết nối; bạn cũng có thể kiểm tra ngay.'
const SUCCEEDED_MESSAGE = 'Đã khôi phục dữ liệu từ bản sao lưu.'
const FAILED_MESSAGE = 'Khôi phục không thành công. Dữ liệu trước đó được giữ nguyên; bạn có thể thử lại.'
const NOT_FOUND_MESSAGE = 'Máy chủ không ghi nhận lần khôi phục này. Dữ liệu hiện tại không thay đổi; bạn có thể thử lại.'

class ImportTimeout extends Error {}

export const useBackupImportStore = defineStore('backupImport', () => {
  const auth = useAuthStore()
  const account = useAccountStore()
  const sync = useSyncStore()

  const status = ref<RestoreStatus>('idle')
  /** The operation ID of the current restore; it lives in memory only. */
  const operationId = ref<string | null>(null)
  /** The settled operation as the server reported it. */
  const operation = ref<BackupImportOperation | null>(null)
  const message = ref<string | null>(null)
  /** Why the server refused the request, when status is refused. */
  const refusal = ref<BackupImportFailure | null>(null)
  const checking = ref(false)

  /** Bumped by every confirm and reset; a late answer of an older attempt changes nothing. */
  let attempt = 0
  let ownerId: number | null = null
  let activeCheck: Promise<RestoreStatus> | null = null
  let listening = false

  /** True while the restore holds every write and any new import. */
  const blocksWrites = computed(() => status.value === 'importing' || status.value === 'unknown')
  /** True when a confirm may send an import now. */
  const canImport = computed(() => !blocksWrites.value)

  sync.registerWriteBlocker(() => {
    if (status.value === 'unknown') return UNKNOWN_BLOCK_MESSAGE
    if (status.value === 'importing') return IMPORTING_BLOCK_MESSAGE
    return null
  })

  function onReconnect(): void {
    void check()
  }

  function attachListeners(): void {
    if (listening || typeof window === 'undefined') return
    window.addEventListener('online', onReconnect)
    window.addEventListener('focus', onReconnect)
    listening = true
  }

  function detachListeners(): void {
    if (!listening || typeof window === 'undefined') return
    window.removeEventListener('online', onReconnect)
    window.removeEventListener('focus', onReconnect)
    listening = false
  }

  function sameSession(capturedAttempt: number, capturedGeneration: number): boolean {
    return capturedAttempt === attempt && capturedGeneration === auth.generation && auth.status === 'authenticated'
  }

  function markUnknown(): void {
    status.value = 'unknown'
    message.value = UNKNOWN_MESSAGE
    attachListeners()
  }

  /**
   * Settles the restore from the operation read by its ID. The sync
   * coordinator then reads the account context: a success brings the new data
   * epoch (cache reset, draft quarantine, refetch) before writes resume, and a
   * failure reopens writes only when the account reports write_state open.
   */
  function settle(settled: BackupImportOperation): void {
    if (settled.status === 'pending') return
    detachListeners()
    operation.value = settled
    refusal.value = null
    status.value = settled.status
    message.value = settled.status === 'succeeded' ? SUCCEEDED_MESSAGE : FAILED_MESSAGE
    void sync.reconcile(true).catch(() => undefined)
  }

  /** Runs the request until the wait ends; then its upload is aborted, so the server cannot receive it later. */
  function withTimeout<T>(send: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | null = null
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new ImportTimeout())
        controller.abort()
      }, IMPORT_RESPONSE_TIMEOUT_MS)
    })
    return Promise.race([send(controller.signal), timeout]).finally(() => {
      if (timer !== null) clearTimeout(timer)
    })
  }

  /**
   * Sends the confirmed restore once with a fresh operation ID. Nothing is
   * sent while a restore is in flight or unknown, without a ready account, or
   * while the account is already locked. Returns true when the import was sent.
   */
  async function confirm(confirmation: RestoreConfirmation): Promise<boolean> {
    if (blocksWrites.value) return false
    if (auth.status !== 'authenticated' || !auth.owner) return false
    if (account.status !== 'ready' || !account.context || account.context.write_state !== 'open') return false

    attempt += 1
    const capturedAttempt = attempt
    const capturedGeneration = auth.generation
    const id = generateCommandId()
    ownerId = auth.owner.id
    operationId.value = id
    operation.value = null
    refusal.value = null
    message.value = null
    status.value = 'importing'

    const request: backupApi.BackupImportRequest = {
      operationId: id,
      dataEpoch: account.context.data_epoch,
      fingerprint: confirmation.fingerprint,
      file: confirmation.file,
    }
    let result: BackupImportOperation
    try {
      result = await withTimeout((signal) => backupApi.importBackup(request, signal))
    } catch (error) {
      if (!sameSession(capturedAttempt, capturedGeneration)) return true
      if (error instanceof backupApi.BackupImportError && !error.outcomeUnknown) {
        // The server answered with a refusal, so nothing was restored.
        status.value = 'refused'
        refusal.value = error.reason
        message.value = error.message
        void sync.reconcile(true).catch(() => undefined)
        return true
      }
      // A network error, a timeout, an aborted or unreadable answer: the restore may have happened.
      markUnknown()
      return true
    }

    if (!sameSession(capturedAttempt, capturedGeneration)) return true
    if (result.operation_id !== id || result.status === 'pending') {
      markUnknown()
      return true
    }
    settle(result)
    return true
  }

  async function runCheck(capturedAttempt: number, capturedGeneration: number, id: string): Promise<RestoreStatus> {
    let read: BackupImportOperation
    try {
      read = await backupApi.getBackupImport(id)
    } catch (error) {
      if (!sameSession(capturedAttempt, capturedGeneration) || status.value !== 'unknown') return status.value
      if (
        error instanceof backupApi.BackupImportError && error.reason === 'not_found' &&
        account.context?.write_state === 'open' && account.context.active_import_operation_id !== id
      ) {
        // The server holds no such operation and the account is open: the restore never started.
        detachListeners()
        status.value = 'refused'
        refusal.value = 'not_found'
        message.value = NOT_FOUND_MESSAGE
        return status.value
      }
      // Still unknown: the import is never resent; the status is read again later.
      message.value = UNKNOWN_MESSAGE
      return status.value
    }

    if (!sameSession(capturedAttempt, capturedGeneration) || status.value !== 'unknown') return status.value
    if (read.operation_id !== id) return status.value
    settle(read)
    return status.value
  }

  /**
   * Reconciles an unknown outcome by reading the operation status by its ID,
   * on reconnect, on focus or on "Kiểm tra kết quả". It never resends the
   * import, and only a succeeded or failed operation settles the state.
   */
  function check(): Promise<RestoreStatus> {
    if (status.value !== 'unknown' || operationId.value === null) return Promise.resolve(status.value)
    if (auth.status !== 'authenticated' || auth.owner?.id !== ownerId) return Promise.resolve(status.value)
    if (activeCheck) return activeCheck

    const capturedAttempt = attempt
    const capturedGeneration = auth.generation
    checking.value = true
    const running = runCheck(capturedAttempt, capturedGeneration, operationId.value).finally(() => {
      if (activeCheck === running) {
        activeCheck = null
        checking.value = false
      }
    })
    activeCheck = running
    return running
  }

  // The coordinator reads the active operation by ID on each poll while the fence is closed;
  // a settled read of this restore's operation settles an unknown outcome as well.
  watch(() => sync.activeImport, (observed) => {
    if (!observed || status.value !== 'unknown' || observed.operation_id !== operationId.value) return
    if (auth.status !== 'authenticated' || auth.owner?.id !== ownerId) return
    settle(observed)
  })

  /** Forgets a settled or refused restore so the panel shows the start state again. */
  function dismiss(): void {
    if (blocksWrites.value) return
    status.value = 'idle'
    operationId.value = null
    operation.value = null
    message.value = null
    refusal.value = null
  }

  function reset(reason: PrivateStateResetReason = 'logout'): void {
    // An expired session keeps a restore in flight or unknown as unknown for the same owner,
    // so writes stay blocked until it is reconciled; logout drops the store with the session.
    if (reason === 'session_expired' && blocksWrites.value) {
      attempt += 1
      activeCheck = null
      checking.value = false
      markUnknown()
      return
    }
    attempt += 1
    activeCheck = null
    checking.value = false
    detachListeners()
    ownerId = null
    status.value = 'idle'
    operationId.value = null
    operation.value = null
    message.value = null
    refusal.value = null
  }

  auth.registerPrivateStateReset(reset)

  // Another owner signing in never inherits this restore.
  watch(() => auth.owner?.id, (nextOwner) => {
    if (ownerId !== null && nextOwner !== undefined && nextOwner !== ownerId) reset('logout')
  })

  return {
    status,
    operationId,
    operation,
    message,
    refusal,
    checking,
    blocksWrites,
    canImport,
    confirm,
    check,
    dismiss,
    reset,
  }
})

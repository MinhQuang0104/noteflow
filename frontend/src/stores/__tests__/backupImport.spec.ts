import { QueryClient } from '@tanstack/vue-query'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import * as accountApi from '../../api/account'
import type { AccountContext } from '../../api/account'
import * as authApi from '../../api/auth'
import * as backupApi from '../../api/backup'
import type { BackupImportOperation } from '../../api/backup'
import * as challengesApi from '../../api/challenges'
import { useAccountStore } from '../account'
import { useAuthStore } from '../auth'
import { IMPORT_RESPONSE_TIMEOUT_MS, useBackupImportStore } from '../backupImport'
import { useSyncStore } from '../sync'

const FILE = new Blob(['{"format":"noteflow-backup"}'], { type: 'application/json' })
const FINGERPRINT = 'a'.repeat(64)

const openContext: AccountContext = {
  timezone: 'Asia/Ho_Chi_Minh',
  account_date: '2026-12-20',
  week: { start_date: '2026-12-14', end_date: '2026-12-20' },
  account_revision: 7,
  data_epoch: 3,
  write_state: 'open',
}

function operation(id: string, status: 'pending' | 'succeeded' | 'failed', dataEpoch = 3): BackupImportOperation {
  return {
    operation_id: id,
    status,
    error_code: status === 'failed' ? 'restore_failed' : null,
    account_revision: status === 'succeeded' ? 1 : 7,
    data_epoch: dataEpoch,
    finished_at: status === 'pending' ? null : '2026-12-20T10:00:00Z',
  }
}

function unknownOutcome(id: string): backupApi.BackupImportError {
  return new backupApi.BackupImportError('lost', 'unknown_outcome', null, id)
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

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i += 1) await Promise.resolve()
}

describe('useBackupImportStore', () => {
  let store: ReturnType<typeof useBackupImportStore>
  let auth: ReturnType<typeof useAuthStore>
  let account: ReturnType<typeof useAccountStore>
  let sync: ReturnType<typeof useSyncStore>
  let importBackup: MockInstance<typeof backupApi.importBackup>
  let readOperation: MockInstance<typeof backupApi.getBackupImport>
  let reconcile: MockInstance<ReturnType<typeof useSyncStore>['reconcile']>
  let ids: number

  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    auth = useAuthStore()
    account = useAccountStore()
    sync = useSyncStore()
    sync.setQueryClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }))
    store = useBackupImportStore()

    auth.owner = { id: 42, name: 'Owner', email: 'owner@example.test' }
    auth.status = 'authenticated'
    auth.generation = 3
    account.status = 'ready'
    account.context = { ...openContext }

    ids = 0
    vi.spyOn(challengesApi, 'generateCommandId').mockImplementation(() => {
      ids += 1
      return `00000000-0000-4000-8000-00000000000${ids}`
    })
    vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({ ...openContext })
    importBackup = vi.spyOn(backupApi, 'importBackup')
    readOperation = vi.spyOn(backupApi, 'getBackupImport')
    reconcile = vi.spyOn(sync, 'reconcile').mockResolvedValue(true)
  })

  afterEach(() => {
    // Detach the window listeners of this test's store before the next one starts.
    store.reset('logout')
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('sends one import per confirm with a fresh operation ID, the confirmed epoch and the fingerprint', async () => {
    importBackup.mockImplementation(async ({ operationId }) => operation(operationId, 'succeeded', 4))

    expect(await store.confirm({ file: FILE, fingerprint: FINGERPRINT })).toBe(true)
    expect(importBackup).toHaveBeenCalledExactlyOnceWith({
      operationId: '00000000-0000-4000-8000-000000000001',
      dataEpoch: 3,
      fingerprint: FINGERPRINT,
      file: FILE,
    }, expect.any(AbortSignal))
    expect(store.status).toBe('succeeded')

    expect(await store.confirm({ file: FILE, fingerprint: FINGERPRINT })).toBe(true)
    expect(importBackup).toHaveBeenCalledTimes(2)
    expect(importBackup.mock.calls[1]?.[0].operationId).toBe('00000000-0000-4000-8000-000000000002')
  })

  it('sends nothing while an import is in flight and blocks every write meanwhile', async () => {
    const response = deferred<BackupImportOperation>()
    importBackup.mockReturnValue(response.promise)

    const first = store.confirm({ file: FILE, fingerprint: FINGERPRINT })
    expect(store.status).toBe('importing')
    expect(await store.confirm({ file: FILE, fingerprint: FINGERPRINT })).toBe(false)
    expect(importBackup).toHaveBeenCalledOnce()
    expect(sync.writeFenceHeld).toBe(true)
    expect(await sync.reconcileBeforeWrite()).toMatchObject({ allowed: false, fenced: true })

    response.resolve(operation(store.operationId!, 'succeeded', 4))
    expect(await first).toBe(true)
    expect(store.status).toBe('succeeded')
  })

  it('settles a succeeded response and lets the coordinator read the new epoch before writes resume', async () => {
    importBackup.mockImplementation(async ({ operationId }) => operation(operationId, 'succeeded', 4))

    await store.confirm({ file: FILE, fingerprint: FINGERPRINT })

    expect(store.status).toBe('succeeded')
    expect(store.operation).toMatchObject({ status: 'succeeded', data_epoch: 4 })
    expect(store.blocksWrites).toBe(false)
    expect(reconcile).toHaveBeenCalledWith(true)
  })

  it('settles a failed response, keeps the data and allows a retry with a new operation ID', async () => {
    importBackup.mockImplementationOnce(async ({ operationId }) => operation(operationId, 'failed'))
      .mockImplementationOnce(async ({ operationId }) => operation(operationId, 'succeeded', 4))

    await store.confirm({ file: FILE, fingerprint: FINGERPRINT })
    expect(store.status).toBe('failed')
    expect(store.operation).toMatchObject({ status: 'failed', error_code: 'restore_failed' })
    expect(store.message).toContain('giữ nguyên')
    expect(store.canImport).toBe(true)
    expect(reconcile).toHaveBeenCalledWith(true)

    await store.confirm({ file: FILE, fingerprint: FINGERPRINT })
    expect(importBackup).toHaveBeenCalledTimes(2)
    expect(importBackup.mock.calls[1]?.[0].operationId).not.toBe(importBackup.mock.calls[0]?.[0].operationId)
    expect(store.status).toBe('succeeded')
  })

  it('records a refusal the server answered as nothing restored', async () => {
    importBackup.mockRejectedValue(new backupApi.BackupImportError('stale', 'stale_data_epoch', 409, 'x'))

    await store.confirm({ file: FILE, fingerprint: FINGERPRINT })

    expect(store.status).toBe('refused')
    expect(store.refusal).toBe('stale_data_epoch')
    expect(store.blocksWrites).toBe(false)
  })

  describe('unknown outcome', () => {
    it('makes a network error unknown, sends no second import and blocks every write', async () => {
      importBackup.mockImplementation(async ({ operationId }) => {
        throw unknownOutcome(operationId)
      })

      await store.confirm({ file: FILE, fingerprint: FINGERPRINT })

      expect(store.status).toBe('unknown')
      expect(store.blocksWrites).toBe(true)
      expect(store.canImport).toBe(false)
      expect(await store.confirm({ file: FILE, fingerprint: FINGERPRINT })).toBe(false)
      expect(importBackup).toHaveBeenCalledOnce()
      expect(sync.writeFenceHeld).toBe(true)
      expect(await sync.reconcileBeforeWrite()).toMatchObject({ allowed: false, fenced: true })
    })

    it('makes an aborted response unknown', async () => {
      importBackup.mockRestore()
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('The user aborted a request.', 'AbortError'))

      await store.confirm({ file: FILE, fingerprint: FINGERPRINT })

      expect(store.status).toBe('unknown')
      expect(store.operationId).toBe('00000000-0000-4000-8000-000000000001')
    })

    it('makes a timeout unknown and ignores the late response of the timed-out request', async () => {
      const response = deferred<BackupImportOperation>()
      importBackup.mockReturnValue(response.promise)

      const confirming = store.confirm({ file: FILE, fingerprint: FINGERPRINT })
      await vi.advanceTimersByTimeAsync(IMPORT_RESPONSE_TIMEOUT_MS - 1)
      expect(store.status).toBe('importing')
      await vi.advanceTimersByTimeAsync(1)
      await confirming
      expect(store.status).toBe('unknown')

      response.resolve(operation(store.operationId!, 'succeeded', 4))
      await settle()
      expect(store.status).toBe('unknown')
      expect(importBackup).toHaveBeenCalledOnce()
    })

    it('aborts the upload itself when the wait ends, and stays unknown until the check', async () => {
      importBackup.mockRestore()
      let signal: AbortSignal | null | undefined
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => new Promise((_resolve, reject) => {
        signal = init?.signal
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      }))

      const confirming = store.confirm({ file: FILE, fingerprint: FINGERPRINT })
      await vi.advanceTimersByTimeAsync(IMPORT_RESPONSE_TIMEOUT_MS - 1)
      expect(signal).toBeInstanceOf(AbortSignal)
      expect(signal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await confirming

      expect(signal?.aborted).toBe(true)
      expect(fetchSpy).toHaveBeenCalledOnce()
      expect(store.status).toBe('unknown')
      expect(store.blocksWrites).toBe(true)

      readOperation.mockRejectedValue(new backupApi.BackupImportError('gone', 'not_found', 404, store.operationId!))
      expect(await store.check()).toBe('refused')
      expect(store.message).toContain('không thay đổi')
    })

    it('never aborts a request that was answered in time', async () => {
      importBackup.mockImplementation(async ({ operationId }) => operation(operationId, 'succeeded', 4))

      await store.confirm({ file: FILE, fingerprint: FINGERPRINT })
      await vi.advanceTimersByTimeAsync(IMPORT_RESPONSE_TIMEOUT_MS)

      expect(importBackup.mock.calls[0]?.[1]?.aborted).toBe(false)
      expect(store.status).toBe('succeeded')
    })

    it('reconciles by operation status on reconnect, on focus and on an explicit check until it is settled', async () => {
      importBackup.mockImplementation(async ({ operationId }) => {
        throw unknownOutcome(operationId)
      })
      await store.confirm({ file: FILE, fingerprint: FINGERPRINT })
      const id = store.operationId!
      readOperation.mockRejectedValueOnce(unknownOutcome(id))
        .mockResolvedValueOnce(operation(id, 'pending'))
        .mockResolvedValueOnce(operation(id, 'succeeded', 4))

      window.dispatchEvent(new Event('online'))
      await settle()
      expect(readOperation).toHaveBeenCalledTimes(1)
      expect(store.status).toBe('unknown')

      window.dispatchEvent(new Event('focus'))
      await settle()
      expect(readOperation).toHaveBeenCalledTimes(2)
      expect(store.status).toBe('unknown')

      expect(await store.check()).toBe('succeeded')
      expect(readOperation).toHaveBeenCalledTimes(3)
      expect(readOperation).toHaveBeenLastCalledWith(id)
      expect(store.operation).toMatchObject({ status: 'succeeded', data_epoch: 4 })
      expect(store.blocksWrites).toBe(false)
      expect(reconcile).toHaveBeenCalledWith(true)

      // Settled: no listener reads the operation again, and the import was never resent.
      window.dispatchEvent(new Event('online'))
      window.dispatchEvent(new Event('focus'))
      await settle()
      expect(readOperation).toHaveBeenCalledTimes(3)
      expect(importBackup).toHaveBeenCalledOnce()
    })

    it('settles a failed operation read as failed and allows a retry', async () => {
      importBackup.mockImplementationOnce(async ({ operationId }) => {
        throw unknownOutcome(operationId)
      })
      await store.confirm({ file: FILE, fingerprint: FINGERPRINT })
      readOperation.mockResolvedValue({ ...operation(store.operationId!, 'failed'), error_code: 'restore_interrupted' })

      expect(await store.check()).toBe('failed')
      expect(store.canImport).toBe(true)
    })

    it('runs one status read at a time', async () => {
      importBackup.mockImplementation(async ({ operationId }) => {
        throw unknownOutcome(operationId)
      })
      await store.confirm({ file: FILE, fingerprint: FINGERPRINT })
      const read = deferred<BackupImportOperation>()
      readOperation.mockReturnValue(read.promise)

      const first = store.check()
      const second = store.check()
      expect(store.checking).toBe(true)
      read.resolve(operation(store.operationId!, 'succeeded', 4))

      expect(await first).toBe('succeeded')
      expect(await second).toBe('succeeded')
      expect(readOperation).toHaveBeenCalledOnce()
      expect(store.checking).toBe(false)
    })

    it('survives an account poll that still shows the import running, and settles from the polled operation status', async () => {
      importBackup.mockImplementation(async ({ operationId }) => {
        throw unknownOutcome(operationId)
      })
      await store.confirm({ file: FILE, fingerprint: FINGERPRINT })
      const id = store.operationId!
      reconcile.mockRestore()
      vi.mocked(accountApi.getAccountContext).mockResolvedValue({
        ...openContext,
        write_state: 'locked_for_import',
        active_import_operation_id: id,
      })
      readOperation.mockResolvedValue(operation(id, 'pending'))

      await sync.reconcile(true)
      await settle()

      expect(readOperation).toHaveBeenCalledWith(id)
      expect(store.status).toBe('unknown')
      expect(store.blocksWrites).toBe(true)

      // A later poll reads the operation as succeeded: the unknown state settles from that status.
      readOperation.mockResolvedValue(operation(id, 'succeeded', 4))
      vi.mocked(accountApi.getAccountContext)
        .mockResolvedValueOnce({ ...openContext, write_state: 'locked_for_import', active_import_operation_id: id })
        .mockResolvedValue({ ...openContext, data_epoch: 4, account_revision: 1 })
      await sync.reconcile(true)
      await settle()

      expect(store.status).toBe('succeeded')
      expect(importBackup).toHaveBeenCalledOnce()
      sync.stop()
    })

    it('never resolves an unknown outcome from the connection state or an open account alone', async () => {
      importBackup.mockImplementation(async ({ operationId }) => {
        throw unknownOutcome(operationId)
      })
      await store.confirm({ file: FILE, fingerprint: FINGERPRINT })
      reconcile.mockRestore()
      readOperation.mockRejectedValue(unknownOutcome(store.operationId!))

      sync.handleOnlineStatusChange(true)
      await sync.reconcile(true)
      await settle()

      expect(account.context?.write_state).toBe('open')
      expect(store.status).toBe('unknown')
      expect(store.blocksWrites).toBe(true)
      sync.stop()
    })

    it('settles as refused when the server holds no such operation and the account is open', async () => {
      importBackup.mockImplementation(async ({ operationId }) => {
        throw unknownOutcome(operationId)
      })
      await store.confirm({ file: FILE, fingerprint: FINGERPRINT })
      readOperation.mockRejectedValue(new backupApi.BackupImportError('gone', 'not_found', 404, store.operationId!))

      expect(await store.check()).toBe('refused')
      expect(store.refusal).toBe('not_found')
      expect(store.blocksWrites).toBe(false)
    })
  })

  it('clears the restore, its operation ID and its listeners on logout', async () => {
    vi.spyOn(authApi, 'logout').mockResolvedValue(undefined)
    importBackup.mockImplementation(async ({ operationId }) => {
      throw unknownOutcome(operationId)
    })
    await store.confirm({ file: FILE, fingerprint: FINGERPRINT })
    expect(store.status).toBe('unknown')

    await auth.logOut()

    expect(store.status).toBe('idle')
    expect(store.operationId).toBeNull()
    expect(store.operation).toBeNull()
    expect(store.blocksWrites).toBe(false)
    window.dispatchEvent(new Event('online'))
    await settle()
    expect(readOperation).not.toHaveBeenCalled()
  })

  it('keeps an unknown restore blocking writes across a session expiry of the same owner', async () => {
    vi.spyOn(authApi, 'getSession').mockResolvedValue(null)
    importBackup.mockImplementation(async ({ operationId }) => {
      throw unknownOutcome(operationId)
    })
    await store.confirm({ file: FILE, fingerprint: FINGERPRINT })

    await auth.refreshSession()

    expect(store.status).toBe('unknown')
    expect(store.blocksWrites).toBe(true)
  })

  it('persists nothing to browser storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    importBackup.mockImplementation(async ({ operationId }) => {
      throw unknownOutcome(operationId)
    })

    await store.confirm({ file: FILE, fingerprint: FINGERPRINT })

    expect(setItem).not.toHaveBeenCalled()
  })
})

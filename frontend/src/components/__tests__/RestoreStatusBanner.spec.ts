import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import * as backupApi from '../../api/backup'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import { useBackupImportStore } from '../../stores/backupImport'
import { useSyncStore } from '../../stores/sync'
import RestoreStatusBanner from '../RestoreStatusBanner.vue'

beforeEach(() => {
  setActivePinia(createPinia())
  vi.restoreAllMocks()
  const auth = useAuthStore()
  auth.owner = { id: 1, name: 'Owner', email: 'owner@example.test' }
  auth.status = 'authenticated'
  auth.generation = 1
  const account = useAccountStore()
  account.context = {
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: '2026-09-21',
    week: { start_date: '2026-09-21', end_date: '2026-09-27' },
    account_revision: 1,
    data_epoch: 1,
    write_state: 'open',
  }
  account.status = 'ready'
  vi.spyOn(useSyncStore(), 'reconcile').mockResolvedValue(true)
})

afterEach(() => {
  document.body.innerHTML = ''
})

const mountBanner = () => mount(RestoreStatusBanner, { attachTo: document.body })
const banner = (wrapper: ReturnType<typeof mountBanner>) => wrapper.find('[data-testid="restore-status-banner"]')

test('shows nothing while the account is open and no restore is running', () => {
  expect(banner(mountBanner()).exists()).toBe(false)
})

test('shows the lock on a device that did not start the restore, as a live region', async () => {
  const wrapper = mountBanner()

  useAccountStore().context = { ...useAccountStore().context!, write_state: 'locked_for_import' }
  await flushPromises()

  const lock = banner(wrapper)
  expect(lock.exists()).toBe(true)
  expect(lock.attributes('role')).toBe('status')
  expect(lock.attributes('aria-live')).toBe('assertive')
  expect(lock.text()).toContain('tạm khóa ghi')
  expect(lock.find('button').exists()).toBe(false)
})

test('disappears only when the account is open again and no epoch reset is pending', async () => {
  const wrapper = mountBanner()
  const account = useAccountStore()
  account.context = { ...account.context!, write_state: 'locked_for_import' }
  await flushPromises()

  account.context = { ...account.context!, write_state: 'open' }
  useSyncStore().epochResetPending = true
  await flushPromises()
  expect(banner(wrapper).attributes('data-kind')).toBe('refreshing')

  useSyncStore().epochResetPending = false
  await flushPromises()
  expect(banner(wrapper).exists()).toBe(false)
})

test('an unknown outcome shows "Kiểm tra kết quả", which reads the status and removes the banner once settled', async () => {
  const restore = useBackupImportStore()
  vi.spyOn(backupApi, 'importBackup').mockRejectedValue(new backupApi.BackupImportError('mất kết nối', 'unknown_outcome', null, 'op'))
  const statusSpy = vi.spyOn(backupApi, 'getBackupImport').mockImplementation(async (id) => ({
    operation_id: id,
    status: 'succeeded',
    error_code: null,
    account_revision: 2,
    data_epoch: 2,
    finished_at: '2026-09-21T10:00:00Z',
  } as backupApi.BackupImportOperation))
  const wrapper = mountBanner()

  await restore.confirm({ file: new Blob(['{}']), fingerprint: 'a'.repeat(64) })
  await flushPromises()

  expect(banner(wrapper).attributes('data-kind')).toBe('unknown')
  expect(banner(wrapper).text()).toContain('Chưa xác định được kết quả nhập')
  await wrapper.get('[data-testid="restore-status-check"]').trigger('click')
  await flushPromises()

  expect(statusSpy).toHaveBeenCalledTimes(1)
  expect(banner(wrapper).exists()).toBe(false)
})

test('shows "Đang khôi phục dữ liệu…" while the import is in flight and keeps the writes held', async () => {
  const restore = useBackupImportStore()
  vi.spyOn(backupApi, 'importBackup').mockReturnValue(new Promise(() => {}))
  const wrapper = mountBanner()

  void restore.confirm({ file: new Blob(['{}']), fingerprint: 'a'.repeat(64) })
  await flushPromises()

  expect(banner(wrapper).attributes('data-kind')).toBe('importing')
  expect(banner(wrapper).text()).toContain('Đang khôi phục dữ liệu…')
  expect(useSyncStore().writeFenceHeld).toBe(true)
})

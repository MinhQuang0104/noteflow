import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import * as backupApi from '../../api/backup'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import BackupImportPanel from '../BackupImportPanel.vue'

const summary: backupApi.BackupPreflightSummary = {
  schema_version: 1,
  exported_at: '2026-09-21T03:04:05Z',
  timezone: 'Asia/Ho_Chi_Minh',
  fingerprint: 'a'.repeat(64),
  counts: {
    notebooks: 2,
    notes: 5,
    challenges: 1,
    challenge_target_periods: 1,
    challenge_daily_records: 4,
    events: 3,
  },
  done_days: 3,
  journals: 1,
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.restoreAllMocks()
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
})

afterEach(() => {
  document.body.innerHTML = ''
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function backupFile(name = 'noteflow-backup.json'): File {
  return new File(['{}'], name, { type: 'application/json' })
}

async function choose(wrapper: ReturnType<typeof mount>, file: File): Promise<void> {
  const input = wrapper.get('#backup-import-file')
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
  await input.trigger('change')
}

const mountPanel = () => mount(BackupImportPanel, { attachTo: document.body })

test('offers a labelled .json file chooser under "Nhập bản sao lưu"', () => {
  const wrapper = mountPanel()

  expect(wrapper.get('h2').text()).toBe('Nhập bản sao lưu')
  const input = wrapper.get('#backup-import-file')
  expect(input.attributes('type')).toBe('file')
  expect(input.attributes('accept')).toContain('.json')
  expect(wrapper.get('label[for="backup-import-file"]').text()).toContain('.json')
  expect(wrapper.find('[data-testid="backup-import-dialog"]').exists()).toBe(false)
})

test('runs one preflight per chosen file with a checking status, then opens the inspect dialog', async () => {
  const pending = deferred<backupApi.BackupPreflightSummary>()
  const spy = vi.spyOn(backupApi, 'preflightBackup').mockReturnValue(pending.promise)
  const wrapper = mountPanel()
  const file = backupFile()

  await choose(wrapper, file)

  expect(spy).toHaveBeenCalledTimes(1)
  expect(spy).toHaveBeenCalledWith(file)
  const status = wrapper.get('[data-testid="backup-import-status"]')
  expect(status.text()).toContain('Đang kiểm tra tệp…')
  expect(status.attributes('role')).toBe('status')
  expect(status.attributes('aria-live')).toBe('polite')
  expect(wrapper.get('#backup-import-file').attributes('aria-busy')).toBe('true')

  pending.resolve(summary)
  await flushPromises()

  expect(wrapper.find('[data-testid="backup-import-dialog"]').exists()).toBe(true)
  expect(wrapper.get('[data-testid="backup-import-file"]').text()).toBe('noteflow-backup.json')
  expect(status.text()).not.toContain('Đang kiểm tra tệp…')
  expect(spy).toHaveBeenCalledTimes(1)
})

test('an invalid file shows its reason and offers no way to continue', async () => {
  vi.spyOn(backupApi, 'preflightBackup').mockRejectedValue(
    new backupApi.BackupPreflightError('Bản sao lưu bị sửa đổi: mã băm không khớp. Dữ liệu hiện tại không thay đổi.', 'backup_invalid', 422, 'hash_mismatch', ''),
  )
  const wrapper = mountPanel()

  await choose(wrapper, backupFile('hong.json'))
  await flushPromises()

  const error = wrapper.get('[data-testid="backup-import-error"]')
  expect(error.attributes('role')).toBe('alert')
  expect(error.text()).toContain('hong.json')
  expect(error.text()).toContain('mã băm không khớp')
  expect(error.text()).toContain('Dữ liệu hiện tại không thay đổi')
  expect(wrapper.find('[data-testid="backup-import-dialog"]').exists()).toBe(false)
  expect(wrapper.findAll('button')).toHaveLength(0)
  expect(wrapper.get('#backup-import-file').attributes('aria-describedby')).toBe('backup-import-error')
})

test('an unexpected failure still says the data is unchanged', async () => {
  vi.spyOn(backupApi, 'preflightBackup').mockRejectedValue(new Error('boom'))
  const wrapper = mountPanel()

  await choose(wrapper, backupFile())
  await flushPromises()

  expect(wrapper.get('[data-testid="backup-import-error"]').text()).toContain('Dữ liệu hiện tại không thay đổi')
  expect(wrapper.find('[data-testid="backup-import-dialog"]').exists()).toBe(false)
})

test('a file over 5 MB is rejected before any upload', async () => {
  const fetchSpy = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchSpy)
  const wrapper = mountPanel()
  const big = backupFile('lon.json')
  Object.defineProperty(big, 'size', { value: backupApi.BACKUP_IMPORT_MAX_BYTES + 1 })

  await choose(wrapper, big)
  await flushPromises()

  expect(fetchSpy).not.toHaveBeenCalled()
  const error = wrapper.get('[data-testid="backup-import-error"]')
  expect(error.text()).toContain('lớn hơn 5 MB')
  expect(error.text()).toContain('Dữ liệu hiện tại không thay đổi')
  expect(wrapper.find('[data-testid="backup-import-dialog"]').exists()).toBe(false)
  vi.unstubAllGlobals()
})

test('choosing another file replaces the previous result', async () => {
  const spy = vi.spyOn(backupApi, 'preflightBackup')
    .mockRejectedValueOnce(new backupApi.BackupPreflightError('Tệp này không phải bản sao lưu NoteFlow.', 'backup_invalid', 422, 'not_a_backup', ''))
    .mockResolvedValueOnce(summary)
  const wrapper = mountPanel()

  await choose(wrapper, backupFile('sai.json'))
  await flushPromises()
  expect(wrapper.find('[data-testid="backup-import-error"]').exists()).toBe(true)

  await choose(wrapper, backupFile('dung.json'))
  await flushPromises()

  expect(spy).toHaveBeenCalledTimes(2)
  expect(wrapper.find('[data-testid="backup-import-error"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="backup-import-file"]').text()).toBe('dung.json')
})

test('a slow answer for an older file does not replace the newer result', async () => {
  const first = deferred<backupApi.BackupPreflightSummary>()
  vi.spyOn(backupApi, 'preflightBackup')
    .mockReturnValueOnce(first.promise)
    .mockRejectedValueOnce(new backupApi.BackupPreflightError('Tệp này không phải bản sao lưu NoteFlow.', 'backup_invalid', 422, 'not_a_backup', ''))
  const wrapper = mountPanel()

  await choose(wrapper, backupFile('cu.json'))
  await choose(wrapper, backupFile('moi.json'))
  await flushPromises()
  first.resolve(summary)
  await flushPromises()

  expect(wrapper.find('[data-testid="backup-import-dialog"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="backup-import-error"]').text()).toContain('moi.json')
})

test('the replace action appears only for a valid file, and an invalid one offers none', async () => {
  vi.spyOn(backupApi, 'preflightBackup')
    .mockRejectedValueOnce(new backupApi.BackupPreflightError('Tệp này không phải bản sao lưu NoteFlow.', 'backup_invalid', 422, 'not_a_backup', ''))
    .mockResolvedValueOnce(summary)
  const wrapper = mountPanel()

  await choose(wrapper, backupFile('sai.json'))
  await flushPromises()
  expect(wrapper.find('[data-testid="backup-import-confirm"]').exists()).toBe(false)

  await choose(wrapper, backupFile('dung.json'))
  await flushPromises()
  expect(wrapper.get('[data-testid="backup-import-confirm"]').text()).toBe('Thay thế toàn bộ dữ liệu')
  expect(document.activeElement).toBe(wrapper.get('[data-testid="backup-import-cancel"]').element)
})

test('confirming sends the chosen file once and shows the running restore with no cancel', async () => {
  const auth = useAuthStore()
  auth.owner = { id: 1, name: 'Owner', email: 'owner@example.test' }
  auth.status = 'authenticated'
  vi.spyOn(backupApi, 'preflightBackup').mockResolvedValue(summary)
  const importSpy = vi.spyOn(backupApi, 'importBackup').mockReturnValue(new Promise(() => {}))
  const wrapper = mountPanel()
  const file = backupFile()

  await choose(wrapper, file)
  await flushPromises()
  await wrapper.get('[data-testid="backup-import-confirm"]').trigger('click')
  await flushPromises()

  expect(importSpy).toHaveBeenCalledTimes(1)
  expect(importSpy.mock.calls[0]![0].file).toBe(file)
  expect(wrapper.get('[data-testid="backup-import-status"]').text()).toContain('Đang khôi phục dữ liệu…')
  expect(wrapper.find('[data-testid="backup-import-cancel"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="backup-import-confirm"]').exists()).toBe(false)
})

test('cancelling the dialog closes it, sends nothing more and returns focus to the chooser', async () => {
  const spy = vi.spyOn(backupApi, 'preflightBackup').mockResolvedValue(summary)
  const fetchSpy = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchSpy)
  const wrapper = mountPanel()
  const chooser = wrapper.get('#backup-import-file').element as HTMLInputElement
  chooser.focus()

  await choose(wrapper, backupFile())
  await flushPromises()
  await wrapper.get('[data-testid="backup-import-cancel"]').trigger('click')
  await flushPromises()

  expect(wrapper.find('[data-testid="backup-import-dialog"]').exists()).toBe(false)
  expect(document.activeElement).toBe(chooser)
  expect(spy).toHaveBeenCalledTimes(1)
  expect(fetchSpy).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

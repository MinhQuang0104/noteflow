import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import * as backupApi from '../../api/backup'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import { useNoteDraftsStore } from '../../stores/noteDrafts'
import BackupExportPanel from '../BackupExportPanel.vue'

const exported: backupApi.ExportedBackup = {
  fileName: 'noteflow-backup-2026-09-21.json',
  file: new Blob(['{}'], { type: 'application/json' }),
  exportedAt: '2026-09-21T03:04:05Z',
  counts: {
    notebooks: 1,
    notes: 2,
    challenges: 1,
    challenge_target_periods: 1,
    challenge_daily_records: 3,
    events: 0,
  },
}

let createObjectURL: ReturnType<typeof vi.fn<(blob: Blob) => string>>
let revokeObjectURL: ReturnType<typeof vi.fn<(url: string) => void>>
let clickedDownloads: string[]

beforeEach(() => {
  setActivePinia(createPinia())
  vi.restoreAllMocks()

  createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:backup')
  revokeObjectURL = vi.fn<(url: string) => void>()
  Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true, writable: true })
  Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true, writable: true })

  clickedDownloads = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clickedDownloads.push(this.download)
  })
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

const exportButton = (wrapper: ReturnType<typeof mount>) => wrapper.get('#backup-export-btn')

test('Xuất bản sao lưu starts one export and is disabled while it runs with a live status', async () => {
  const pending = deferred<backupApi.ExportedBackup>()
  const spy = vi.spyOn(backupApi, 'exportBackup').mockReturnValue(pending.promise)
  const wrapper = mount(BackupExportPanel)

  expect(exportButton(wrapper).text()).toBe('Xuất bản sao lưu')
  expect(exportButton(wrapper).attributes('disabled')).toBeUndefined()

  await exportButton(wrapper).trigger('click')
  await exportButton(wrapper).trigger('click')

  expect(spy).toHaveBeenCalledTimes(1)
  expect(exportButton(wrapper).attributes('disabled')).toBeDefined()
  const status = wrapper.get('[data-testid="backup-status"]')
  expect(status.text()).toContain('Đang tạo bản sao lưu…')
  expect(status.attributes('role')).toBe('status')
  expect(status.attributes('aria-live')).toBe('polite')

  pending.resolve(exported)
  await flushPromises()
  expect(exportButton(wrapper).attributes('disabled')).toBeUndefined()
})

test('a success saves exactly one file and shows its name and time', async () => {
  vi.spyOn(backupApi, 'exportBackup').mockResolvedValue(exported)
  const wrapper = mount(BackupExportPanel)

  await exportButton(wrapper).trigger('click')
  await flushPromises()

  expect(createObjectURL).toHaveBeenCalledTimes(1)
  expect(createObjectURL).toHaveBeenCalledWith(exported.file)
  expect(clickedDownloads).toEqual([exported.fileName])
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:backup')

  const status = wrapper.get('[data-testid="backup-status"]')
  expect(status.text()).toContain(exported.fileName)
  expect(status.text()).toMatch(/lúc .*\d/)
  expect(wrapper.find('[data-testid="backup-error"]').exists()).toBe(false)
  expect(wrapper.find('#backup-retry-btn').exists()).toBe(false)
})

/** Exports a file of the given size and proves it was handed over as one download. */
async function exportFileOfSize(size: number) {
  const file = new Blob([new Uint8Array(size)], { type: 'application/json' })
  vi.spyOn(backupApi, 'exportBackup').mockResolvedValue({ ...exported, file })
  const wrapper = mount(BackupExportPanel)

  await exportButton(wrapper).trigger('click')
  await flushPromises()

  expect(createObjectURL).toHaveBeenCalledTimes(1)
  expect(createObjectURL.mock.calls[0]![0]).toBe(file)
  expect(clickedDownloads).toEqual([exported.fileName])
  expect(wrapper.get('[data-testid="backup-status"]').text()).toContain('Đã lưu tệp')
  return wrapper
}

test('a file one byte over the import limit is saved with a warning that it cannot be imported', async () => {
  const wrapper = await exportFileOfSize(backupApi.BACKUP_IMPORT_MAX_BYTES + 1)

  const warning = wrapper.get('[data-testid="backup-too-large-warning"]')
  expect(warning.text()).toContain('5 MB')
  expect(warning.text()).toContain('không nhập lại được tệp này')
})

test('a file exactly at the import limit is saved without a warning', async () => {
  const wrapper = await exportFileOfSize(backupApi.BACKUP_IMPORT_MAX_BYTES)

  expect(wrapper.find('[data-testid="backup-too-large-warning"]').exists()).toBe(false)
})

test('a failure shows the reason and Thử lại and saves no file', async () => {
  vi.spyOn(backupApi, 'exportBackup').mockRejectedValue(
    new backupApi.BackupExportError('Không tạo được bản sao lưu. Chưa có tệp nào được tạo, hãy thử lại.', 'backup_export_failed', 500),
  )
  const wrapper = mount(BackupExportPanel)

  await exportButton(wrapper).trigger('click')
  await flushPromises()

  const alert = wrapper.get('[data-testid="backup-error"]')
  expect(alert.attributes('role')).toBe('alert')
  expect(alert.text()).toContain('Không tạo được bản sao lưu')
  expect(wrapper.get('#backup-retry-btn').text()).toBe('Thử lại')
  expect(createObjectURL).not.toHaveBeenCalled()
  expect(clickedDownloads).toEqual([])
  expect(wrapper.get('[data-testid="backup-status"]').text()).not.toContain('Đã lưu tệp')
  expect(exportButton(wrapper).attributes('disabled')).toBeUndefined()
})

test('an unexpected failure still shows a clear reason and saves no file', async () => {
  vi.spyOn(backupApi, 'exportBackup').mockRejectedValue(new Error('boom'))
  const wrapper = mount(BackupExportPanel)

  await exportButton(wrapper).trigger('click')
  await flushPromises()

  expect(wrapper.get('[data-testid="backup-error"]').text()).toContain('Chưa có tệp nào được tạo')
  expect(wrapper.find('#backup-retry-btn').exists()).toBe(true)
  expect(clickedDownloads).toEqual([])
})

test('Thử lại starts a new export that can succeed', async () => {
  const spy = vi.spyOn(backupApi, 'exportBackup')
    .mockRejectedValueOnce(new backupApi.BackupExportError('Mất kết nối khi xuất bản sao lưu.', 'network', null))
    .mockResolvedValueOnce(exported)
  const wrapper = mount(BackupExportPanel)

  await exportButton(wrapper).trigger('click')
  await flushPromises()
  expect(wrapper.find('[data-testid="backup-error"]').exists()).toBe(true)

  await wrapper.get('#backup-retry-btn').trigger('click')
  await flushPromises()

  expect(spy).toHaveBeenCalledTimes(2)
  expect(clickedDownloads).toEqual([exported.fileName])
  expect(wrapper.find('[data-testid="backup-error"]').exists()).toBe(false)
  expect(wrapper.find('#backup-retry-btn').exists()).toBe(false)
  expect(wrapper.get('[data-testid="backup-status"]').text()).toContain(exported.fileName)
})

function openOwnerSession(): ReturnType<typeof useNoteDraftsStore> {
  const auth = useAuthStore()
  auth.owner = { id: 42, name: 'Owner', email: 'owner@example.test' }
  auth.status = 'authenticated'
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
  return useNoteDraftsStore()
}

test('the unsaved-data notice appears only while a note draft is dirty', async () => {
  const drafts = openOwnerSession()
  const wrapper = mount(BackupExportPanel)

  expect(wrapper.find('[data-testid="backup-unsaved-notice"]').exists()).toBe(false)

  const draftId = drafts.createDraft('notebook-1')!
  drafts.editDraft(draftId, { title: 'Chưa lưu', body: 'Nội dung chưa lưu' })
  await wrapper.vm.$nextTick()

  expect(drafts.getDraft(draftId)?.status).toBe('dirty')
  expect(wrapper.get('[data-testid="backup-unsaved-notice"]').text()).toContain('chỉ chứa dữ liệu đã lưu')

  drafts.reset()
  await wrapper.vm.$nextTick()
  expect(wrapper.find('[data-testid="backup-unsaved-notice"]').exists()).toBe(false)
})

test('the unsaved-data notice covers a journal draft that is dirty, saving, failed or conflicting', async () => {
  openOwnerSession()
  const journal = (await import('../../stores/journalDrafts')).useJournalDraftsStore()
  const spy = vi.spyOn(journal, 'hasUnsavedDrafts')

  spy.mockReturnValue(false)
  expect(mount(BackupExportPanel).find('[data-testid="backup-unsaved-notice"]').exists()).toBe(false)

  spy.mockReturnValue(true)
  expect(mount(BackupExportPanel).find('[data-testid="backup-unsaved-notice"]').exists()).toBe(true)
})

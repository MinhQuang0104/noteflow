import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { BackupPreflightSummary } from '../../api/backup'
import * as backupApi from '../../api/backup'
import { flushPromises } from '@vue/test-utils'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import { useBackupImportStore } from '../../stores/backupImport'
import { useJournalDraftsStore } from '../../stores/journalDrafts'
import { useNoteDraftsStore } from '../../stores/noteDrafts'
import { useSyncStore } from '../../stores/sync'
import BackupImportDialog from '../BackupImportDialog.vue'

const summary: BackupPreflightSummary = {
  schema_version: 1,
  // 2026-09-21T20:30:00Z is already the next day (03:30) in Asia/Ho_Chi_Minh.
  exported_at: '2026-09-21T20:30:00Z',
  timezone: 'Asia/Ho_Chi_Minh',
  fingerprint: 'b'.repeat(64),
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

const backupBlob = new Blob(['{}'], { type: 'application/json' })

let fetchSpy: ReturnType<typeof vi.fn<typeof fetch>>

beforeEach(() => {
  setActivePinia(createPinia())
  vi.restoreAllMocks()
  const auth = useAuthStore()
  auth.owner = { id: 1, name: 'Owner', email: 'owner@example.test' }
  auth.status = 'authenticated'
  auth.generation = 1
  fetchSpy = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchSpy)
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
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

function mountDialog() {
  const opener = document.createElement('input')
  opener.type = 'file'
  document.body.appendChild(opener)
  opener.focus()
  const wrapper = mount(BackupImportDialog, {
    props: { summary, fileName: 'noteflow-backup-2026-09-21.json', file: backupBlob },
    attachTo: document.body,
  })
  return { wrapper, opener }
}

test('shows the export time in the account timezone and the timezone', () => {
  const { wrapper } = mountDialog()

  const time = wrapper.get('[data-testid="backup-import-exported-at"]').text()
  expect(time).toContain('22/9/')
  expect(time).toContain('03:30:00')
  expect(wrapper.get('[data-testid="backup-import-timezone"]').text()).toBe('Asia/Ho_Chi_Minh')
})

test('shows the timezone of the file when it differs from the account, and the export time in the account timezone', () => {
  const wrapper = mount(BackupImportDialog, {
    props: { summary: { ...summary, timezone: 'Europe/Paris' }, fileName: 'paris.json', file: backupBlob },
    attachTo: document.body,
  })

  expect(wrapper.get('[data-testid="backup-import-timezone"]').text()).toBe('Europe/Paris')
  expect(wrapper.get('[data-testid="backup-import-exported-at"]').text()).toContain('03:30:00')
})

test('shows the counts of notebooks, notes, challenges, Done days, journals and events, each labelled', () => {
  const { wrapper } = mountDialog()

  const pairs: Array<[string, string, string]> = [
    ['notebooks', 'Sổ ghi chú', '2'],
    ['notes', 'Ghi chú', '5'],
    ['challenges', 'Thử thách', '1'],
    ['done-days', 'Ngày Done', '3'],
    ['journals', 'Nhật ký', '1'],
    ['events', 'Sự kiện', '3'],
  ]
  for (const [key, label, value] of pairs) {
    const dd = wrapper.get(`[data-testid="backup-import-count-${key}"]`)
    expect(dd.text()).toBe(value)
    expect(dd.element.tagName).toBe('DD')
    expect(dd.element.previousElementSibling?.tagName).toBe('DT')
    expect(dd.element.previousElementSibling?.textContent).toBe(label)
  }
  expect(wrapper.get('dl').findAll('dt')).toHaveLength(8)
  expect(wrapper.get('dl').findAll('dd')).toHaveLength(8)
})

test('warns that current data is replaced and not merged', () => {
  const { wrapper } = mountDialog()

  const warning = wrapper.get('[data-testid="backup-import-warning"]').text()
  expect(warning).toContain('thay toàn bộ dữ liệu hiện tại')
  expect(warning).toContain('không gộp')
})

test('is a labelled modal dialog offering Hủy (focused on open) and the replace action', () => {
  const { wrapper } = mountDialog()

  const dialog = wrapper.get('[role="alertdialog"]')
  expect(dialog.attributes('aria-modal')).toBe('true')
  expect(dialog.attributes('aria-labelledby')).toBe('backup-import-title')
  expect(dialog.attributes('aria-describedby')).toBe('backup-import-description')
  expect(wrapper.get('#backup-import-title').text()).toBe('Kiểm tra bản sao lưu')
  expect(wrapper.findAll('button').map((button) => button.text())).toEqual(['Hủy', 'Thay thế toàn bộ dữ liệu'])
  expect(document.activeElement).toBe(wrapper.get('[data-testid="backup-import-cancel"]').element)
})

test('Hủy, Escape and the backdrop each emit cancel and send no request', async () => {
  const { wrapper } = mountDialog()

  await wrapper.get('[data-testid="backup-import-cancel"]').trigger('click')
  await wrapper.get('[data-testid="backup-import-dialog"]').trigger('keydown', { key: 'Escape' })
  await wrapper.get('[data-testid="backup-import-backdrop"]').trigger('click')

  expect(wrapper.emitted('cancel')).toHaveLength(3)
  expect(fetchSpy).not.toHaveBeenCalled()
})

test('a click inside the dialog does not close it', async () => {
  const { wrapper } = mountDialog()

  await wrapper.get('[data-testid="backup-import-dialog"]').trigger('click')

  expect(wrapper.emitted('cancel')).toBeUndefined()
})

test('Tab and Shift+Tab keep focus inside the dialog', async () => {
  const { wrapper, opener } = mountDialog()
  const cancel = wrapper.get('[data-testid="backup-import-cancel"]').element as HTMLElement
  const dialog = wrapper.get('[data-testid="backup-import-dialog"]')

  const confirm = wrapper.get('[data-testid="backup-import-confirm"]').element as HTMLElement
  confirm.focus()
  const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
  confirm.dispatchEvent(tab)
  expect(tab.defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(cancel)

  const back = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
  cancel.dispatchEvent(back)
  expect(back.defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(confirm)

  // Focus that escaped the dialog is pulled back in.
  opener.focus()
  await dialog.trigger('keydown', { key: 'Tab' })
  expect(document.activeElement).toBe(cancel)
})

test('returns focus to the chooser when it closes', () => {
  const { wrapper, opener } = mountDialog()
  expect(document.activeElement).not.toBe(opener)

  wrapper.unmount()

  expect(document.activeElement).toBe(opener)
})

test('has a scrollable body that fits a 360 px phone viewport', () => {
  const { wrapper } = mountDialog()

  const dialog = wrapper.get('[data-testid="backup-import-dialog"]')
  expect(dialog.classes()).toContain('max-h-[90vh]')
  expect(dialog.classes()).toContain('w-full')
  expect(wrapper.get('[data-testid="backup-import-body"]').classes()).toContain('overflow-y-auto')
  expect(wrapper.get('[data-testid="backup-import-backdrop"]').classes()).toContain('px-4')
})

test('falls back to the file timezone when the account has none loaded', () => {
  useAccountStore().context = null

  const { wrapper } = mountDialog()

  expect(wrapper.get('[data-testid="backup-import-timezone"]').text()).toBe('Asia/Ho_Chi_Minh')
})

function operation(status: 'pending' | 'succeeded' | 'failed', id: string): backupApi.BackupImportOperation {
  return {
    operation_id: id,
    status,
    error_code: status === 'failed' ? 'restore_failed' : null,
    account_revision: 2,
    data_epoch: 2,
    finished_at: status === 'pending' ? null : '2026-09-21T10:00:00Z',
  } as backupApi.BackupImportOperation
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const confirmButton = (wrapper: ReturnType<typeof mountDialog>['wrapper']) => wrapper.get('[data-testid="backup-import-confirm"]')

test('Story 7.11: a journal typed back to its saved text does not block the restore', async () => {
  const confirm = vi.spyOn(useBackupImportStore(), 'confirm').mockResolvedValue(true)
  const drafts = useJournalDraftsStore()
  drafts.hydrate({ challenge_id: 'challenge-a', local_date: '2026-09-21', journal: 'đã lưu', journal_version: 1 })
  drafts.setDraftText('challenge-a', '2026-09-21', 'đang gõ')
  const { wrapper } = mountDialog()
  await confirmButton(wrapper).trigger('click')
  expect(wrapper.find('[data-testid="backup-import-guard"]').exists()).toBe(true)
  expect(confirm).not.toHaveBeenCalled()

  drafts.setDraftText('challenge-a', '2026-09-21', 'đã lưu')
  await flushPromises()
  expect(wrapper.find('[data-testid="backup-import-guard"]').exists()).toBe(false)
  await confirmButton(wrapper).trigger('click')
  expect(confirm).toHaveBeenCalledOnce()
})

describe('restore confirmation', () => {
  beforeEach(() => {
    vi.spyOn(useSyncStore(), 'reconcile').mockResolvedValue(true)
  })

  afterEach(() => {
    useNoteDraftsStore().reset()
    useJournalDraftsStore().reset()
  })

  test('Hủy keeps the default focus and the replace action is a separate button', () => {
    const { wrapper } = mountDialog()

    expect(document.activeElement).toBe(wrapper.get('[data-testid="backup-import-cancel"]').element)
    expect(confirmButton(wrapper).text()).toBe('Thay thế toàn bộ dữ liệu')
  })

  test('confirming sends exactly one import with the preflight fingerprint and the same file', async () => {
    const spy = vi.spyOn(backupApi, 'importBackup').mockReturnValue(deferred<backupApi.BackupImportOperation>().promise)
    const { wrapper } = mountDialog()

    await confirmButton(wrapper).trigger('click')
    await flushPromises()

    expect(spy).toHaveBeenCalledTimes(1)
    const request = spy.mock.calls[0]![0]
    expect(request.fingerprint).toBe(summary.fingerprint)
    expect(request.file).toBe(backupBlob)
    expect(request.dataEpoch).toBe(1)
  })

  test('"Đang khôi phục dữ liệu…" has no cancel, ignores Escape and the backdrop', async () => {
    vi.spyOn(backupApi, 'importBackup').mockReturnValue(deferred<backupApi.BackupImportOperation>().promise)
    const { wrapper } = mountDialog()

    await confirmButton(wrapper).trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="backup-import-dialog"]').trigger('keydown', { key: 'Escape' })
    await wrapper.get('[data-testid="backup-import-backdrop"]').trigger('click')

    expect(wrapper.get('#backup-import-title').text()).toBe('Đang khôi phục dữ liệu…')
    expect(wrapper.findAll('button')).toHaveLength(0)
    expect(wrapper.emitted('cancel')).toBeUndefined()
  })

  test('a success shows the result and closing it leaves the restore store idle', async () => {
    vi.spyOn(backupApi, 'importBackup').mockImplementation(async (request) => operation('succeeded', request.operationId))
    const { wrapper } = mountDialog()

    await confirmButton(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="backup-import-success"]').text()).toContain('Đã khôi phục dữ liệu')
    await wrapper.get('[data-testid="backup-import-close"]').trigger('click')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(useBackupImportStore().status).toBe('idle')
  })

  test('a dialog opened with another file never shows the result of an earlier import', async () => {
    vi.spyOn(backupApi, 'importBackup').mockImplementation(async (request) => operation('succeeded', request.operationId))
    await useBackupImportStore().confirm({ file: new Blob(['other']), fingerprint: 'd'.repeat(64) })
    expect(useBackupImportStore().status).toBe('succeeded')

    const { wrapper } = mountDialog()

    expect(wrapper.get('[data-testid="backup-import-dialog"]').attributes('data-phase')).toBe('review')
    expect(wrapper.find('[data-testid="backup-import-success"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="backup-import-warning"]').exists()).toBe(true)
  })

  test('a failure says the previous data is kept and "Thử lại" sends a new import', async () => {
    const spy = vi.spyOn(backupApi, 'importBackup').mockImplementation(async (request) => operation('failed', request.operationId))
    const { wrapper } = mountDialog()

    await confirmButton(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="backup-import-failure"]').text()).toContain('Dữ liệu trước đó được giữ nguyên')
    await wrapper.get('[data-testid="backup-import-retry"]').trigger('click')
    await flushPromises()

    expect(spy).toHaveBeenCalledTimes(2)
    expect(spy.mock.calls[1]![0].operationId).not.toBe(spy.mock.calls[0]![0].operationId)
  })

  test('a lost response shows "Chưa xác định được kết quả nhập" and "Kiểm tra kết quả" reads the status without a new import', async () => {
    const importSpy = vi.spyOn(backupApi, 'importBackup').mockRejectedValue(
      new backupApi.BackupImportError('mất kết nối', 'unknown_outcome', null, 'op'),
    )
    const statusSpy = vi.spyOn(backupApi, 'getBackupImport').mockImplementation(async (id) => operation('succeeded', id))
    const { wrapper } = mountDialog()

    await confirmButton(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.get('#backup-import-title').text()).toBe('Chưa xác định được kết quả nhập')
    expect(wrapper.findAll('button').map((button) => button.text())).toEqual(['Kiểm tra kết quả'])
    await wrapper.get('[data-testid="backup-import-dialog"]').trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('cancel')).toBeUndefined()

    await wrapper.get('[data-testid="backup-import-check"]').trigger('click')
    await flushPromises()

    expect(statusSpy).toHaveBeenCalledTimes(1)
    expect(importSpy).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="backup-import-success"]').exists()).toBe(true)
  })

  test.each(['dirty', 'error', 'conflict'] as const)('a %s note draft blocks the confirm: it asks to save or resolve and sends nothing', async (kind) => {
    const spy = vi.spyOn(backupApi, 'importBackup')
    const notes = useNoteDraftsStore()
    const id = notes.createDraft('nb-1')!
    notes.editDraft(id, { body: 'chưa lưu' })
    if (kind !== 'dirty') notes.getDraft(id)!.status = kind
    const { wrapper } = mountDialog()

    await confirmButton(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="backup-import-guard"]').text()).toContain('Lưu bản nháp')
    expect(confirmButton(wrapper).attributes('disabled')).toBeDefined()
    expect(spy).not.toHaveBeenCalled()
  })

  test('the guard clears once no draft is left, and then the confirm sends one import', async () => {
    const spy = vi.spyOn(backupApi, 'importBackup').mockImplementation(async (request) => operation('succeeded', request.operationId))
    const notes = useNoteDraftsStore()
    const id = notes.createDraft('nb-1')!
    notes.editDraft(id, { body: 'chưa lưu' })
    const { wrapper } = mountDialog()

    await confirmButton(wrapper).trigger('click')
    expect(spy).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="backup-import-guard"]').exists()).toBe(true)

    const record = notes.getDraft(id)!
    record.acknowledgedClientRevision = record.clientRevision
    record.status = 'saved'
    await flushPromises()
    expect(wrapper.find('[data-testid="backup-import-guard"]').exists()).toBe(false)

    await confirmButton(wrapper).trigger('click')
    await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)
  })
})

import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { BackupPreflightSummary } from '../../api/backup'
import { useAccountStore } from '../../stores/account'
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

let fetchSpy: ReturnType<typeof vi.fn<typeof fetch>>

beforeEach(() => {
  setActivePinia(createPinia())
  vi.restoreAllMocks()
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
    props: { summary, fileName: 'noteflow-backup-2026-09-21.json' },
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

test('is a labelled modal dialog and offers only Hủy, focused on open', () => {
  const { wrapper } = mountDialog()

  const dialog = wrapper.get('[role="alertdialog"]')
  expect(dialog.attributes('aria-modal')).toBe('true')
  expect(dialog.attributes('aria-labelledby')).toBe('backup-import-title')
  expect(dialog.attributes('aria-describedby')).toBe('backup-import-description')
  expect(wrapper.get('#backup-import-title').text()).toBe('Kiểm tra bản sao lưu')
  expect(wrapper.findAll('button').map((button) => button.text())).toEqual(['Hủy'])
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

  const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
  cancel.dispatchEvent(tab)
  expect(tab.defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(cancel)

  const back = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
  cancel.dispatchEvent(back)
  expect(back.defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(cancel)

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

import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import * as challengesApi from '../../api/challenges'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import { EPOCH_CHANGED_MESSAGE, useSyncStore } from '../../stores/sync'
import ChallengeArchiveDialog from '../ChallengeArchiveDialog.vue'

const challengeId = 'c1000000-0000-4000-8000-000000000001'
const challengeName = 'Thử thách chạy bộ buổi sáng'
const accountDate = '2026-09-19'
const baseVersion = 3

const baseProps = {
  open: true,
  challengeId,
  challengeName,
  accountDate,
  baseVersion,
}

const attachedWrappers: VueWrapper[] = []

beforeEach(() => {
  setActivePinia(createPinia())
  vi.restoreAllMocks()

  const auth = useAuthStore()
  auth.owner = { id: 1, name: 'NoteFlow Owner', email: 'owner@example.test' }
  auth.status = 'authenticated'
  auth.generation = 1

  const account = useAccountStore()
  account.context = {
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: accountDate,
    week: { start_date: '2026-09-14', end_date: '2026-09-20' },
    account_revision: 5,
    data_epoch: 2,
    write_state: 'open',
  }
  account.status = 'ready'

  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
})

afterEach(() => {
  attachedWrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  document.body.innerHTML = ''
})

function mountAttached(props = baseProps) {
  const wrapper = mount(ChallengeArchiveDialog, { props, attachTo: document.body })
  attachedWrappers.push(wrapper)
  return wrapper
}

test('proves the dialog names the challenge', async () => {
  const wrapper = mount(ChallengeArchiveDialog, { props: baseProps })

  const dialog = wrapper.get('dialog')
  expect(dialog.attributes('open')).toBeDefined()
  expect(dialog.attributes('aria-labelledby')).toBe('challenge-archive-title')
  expect(dialog.attributes('aria-describedby')).toBe('challenge-archive-description')

  expect(wrapper.get('[data-testid="archive-dialog-challenge-name"]').text()).toBe(challengeName)
  expect(wrapper.get('#challenge-archive-description').text()).toContain(challengeName)
})

test('states account-today as the archive date', async () => {
  const wrapper = mount(ChallengeArchiveDialog, { props: baseProps })

  const dateSection = wrapper.get('[data-testid="archive-dialog-date"]')
  expect(dateSection.text()).toContain(accountDate)
  expect(dateSection.text()).toContain('hôm nay theo tài khoản')
})

test('says it cannot be reopened, that a pending target is cancelled and that history and journals are kept', async () => {
  const wrapper = mount(ChallengeArchiveDialog, { props: baseProps })

  // Cannot be reopened
  const noReopen = wrapper.get('[data-testid="archive-dialog-no-reopen"]')
  expect(noReopen.text()).toContain('không thể mở lại')
  expect(noReopen.text()).toContain('không có tính năng Reopen')

  // Pending target is cancelled
  const cancelTarget = wrapper.get('[data-testid="archive-dialog-cancel-target"]')
  expect(cancelTarget.text()).toContain('Mục tiêu đang chờ')
  expect(cancelTarget.text()).toContain('bị hủy')

  // History and journals are kept
  const keepHistory = wrapper.get('[data-testid="archive-dialog-keep-history"]')
  expect(keepHistory.text()).toContain('Lịch sử hoàn thành và nhật ký')
  expect(keepHistory.text()).toContain('giữ nguyên')
})

test('focuses "Hủy" by default', async () => {
  const triggerBtn = document.createElement('button')
  triggerBtn.id = 'trigger-archive-btn'
  triggerBtn.textContent = 'Lưu trữ'
  document.body.appendChild(triggerBtn)
  triggerBtn.focus()
  expect(document.activeElement).toBe(triggerBtn)

  const wrapper = mountAttached()
  await flushPromises()

  const cancelBtn = wrapper.get('#archive-dialog-cancel').element as HTMLButtonElement
  expect(cancelBtn.textContent?.trim()).toBe('Hủy')
  expect(document.activeElement).toBe(cancelBtn)
})

test('traps focus inside the dialog using Tab and Shift+Tab', async () => {
  const wrapper = mountAttached()
  await flushPromises()

  const cancelBtn = wrapper.get('#archive-dialog-cancel').element as HTMLButtonElement
  const confirmBtn = wrapper.get('#archive-dialog-confirm').element as HTMLButtonElement

  // Default focus is on cancel button (first element)
  cancelBtn.focus()
  expect(document.activeElement).toBe(cancelBtn)

  const dialog = wrapper.get('dialog')

  // Shift+Tab from cancel button (first) wraps to confirm button (last)
  await dialog.trigger('keydown', { key: 'Tab', shiftKey: true })
  expect(document.activeElement).toBe(confirmBtn)

  // Tab from confirm button (last) wraps back to cancel button (first)
  await dialog.trigger('keydown', { key: 'Tab', shiftKey: false })
  expect(document.activeElement).toBe(cancelBtn)
})

test('cancelling or Escape sends nothing and changes nothing', async () => {
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge')

  const triggerBtn = document.createElement('button')
  triggerBtn.id = 'trigger-archive-btn'
  triggerBtn.textContent = 'Lưu trữ'
  document.body.appendChild(triggerBtn)
  triggerBtn.focus()

  const wrapper = mountAttached()
  await flushPromises()

  // Press Escape
  const dialog = wrapper.get('dialog')
  await dialog.trigger('keydown', { key: 'Escape' })
  await flushPromises()

  expect(wrapper.emitted('close')).toHaveLength(1)
  expect(wrapper.emitted('success')).toBeUndefined()
  expect(archiveSpy).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(triggerBtn)

  // Test clicking "Hủy"
  const wrapper2 = mountAttached()
  await flushPromises()
  await wrapper2.get('#archive-dialog-cancel').trigger('click')
  await flushPromises()

  expect(wrapper2.emitted('close')).toHaveLength(1)
  expect(wrapper2.emitted('success')).toBeUndefined()
  expect(archiveSpy).not.toHaveBeenCalled()
})

test('confirming sends one archive with the latest base_version', async () => {
  const sync = useSyncStore()
  const syncAckSpy = vi.spyOn(sync, 'recordMutationAck').mockResolvedValue(true)

  const mutationResult: challengesApi.ChallengeMutationResult = {
    challenge: {
      id: challengeId,
      name: challengeName,
      description: null,
      start_date: '2026-09-01',
      archived_on: accountDate,
      target_days: 3,
      row_version: baseVersion + 1,
      created_at: '2026-09-01T00:00:00Z',
      updated_at: '2026-09-19T00:00:00Z',
    },
    account_revision: 6,
    data_epoch: 2,
  }

  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge').mockResolvedValue(mutationResult)

  const wrapper = mountAttached()
  await flushPromises()

  const confirmBtn = wrapper.get('#archive-dialog-confirm')
  expect(confirmBtn.text()).toContain('Lưu trữ')

  await confirmBtn.trigger('click')
  await flushPromises()

  // Proves confirming sends one archive with the latest base_version
  expect(archiveSpy).toHaveBeenCalledTimes(1)
  expect(archiveSpy).toHaveBeenCalledWith(challengeId, {
    command_id: expect.stringMatching(/^[0-9a-f-]+$/),
    data_epoch: 2,
    base_version: baseVersion,
  })

  // Proves mutation acknowledgement is recorded
  expect(syncAckSpy).toHaveBeenCalledWith(6, 2, 1)

  // Emits success with the result and closes
  expect(wrapper.emitted('success')).toEqual([[mutationResult]])
  expect(wrapper.emitted('close')).toHaveLength(1)
})

test('a write_state other than open holds the archive: nothing is sent and the dialog stays open', async () => {
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge')
  useAccountStore().context!.write_state = 'locked_for_import'

  const wrapper = mountAttached()
  await flushPromises()
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  expect(archiveSpy).not.toHaveBeenCalled()
  expect(useSyncStore().reconcileBeforeWrite).not.toHaveBeenCalled()
  expect(wrapper.get('#archive-dialog-error').text()).toContain('Challenge chưa được lưu trữ.')
  expect(wrapper.emitted('success')).toBeUndefined()
  expect(wrapper.emitted('close')).toBeUndefined()
})

test('an unknown local restore outcome holds the archive until it is released', async () => {
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge').mockResolvedValue({
    challenge: {
      id: challengeId,
      name: challengeName,
      description: null,
      start_date: '2026-09-01',
      archived_on: accountDate,
      target_days: 3,
      row_version: baseVersion + 1,
      created_at: '2026-09-01T00:00:00Z',
      updated_at: '2026-09-19T00:00:00Z',
    },
    account_revision: 6,
    data_epoch: 2,
  })
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const release = useSyncStore().registerWriteBlocker(() => 'Chưa rõ kết quả khôi phục.')

  const wrapper = mountAttached()
  await flushPromises()
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  expect(archiveSpy).not.toHaveBeenCalled()
  expect(wrapper.get('#archive-dialog-error').text()).toContain('Chưa rõ kết quả khôi phục.')

  release()
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()
  expect(archiveSpy).toHaveBeenCalledTimes(1)
})

test('an epoch reset still loading holds the archive', async () => {
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge')
  useSyncStore().epochResetPending = true

  const wrapper = mountAttached()
  await flushPromises()
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  expect(archiveSpy).not.toHaveBeenCalled()
  expect(wrapper.find('#archive-dialog-error').exists()).toBe(true)
})

test('a preflight that refuses the write holds the archive', async () => {
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge')
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockResolvedValue({ allowed: false, reason: 'Đang khôi phục.', fenced: true })

  const wrapper = mountAttached()
  await flushPromises()
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  expect(useSyncStore().reconcileBeforeWrite).toHaveBeenCalledTimes(1)
  expect(archiveSpy).not.toHaveBeenCalled()
  expect(wrapper.get('#archive-dialog-error').text()).toBe('Challenge chưa được lưu trữ. Đang khôi phục.')
})

test('an epoch change detected by the preflight refuses the archive confirmed in the old epoch', async () => {
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge')
  // The preflight finds a new epoch, resets and refetches every owner query, and then allows writes.
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockImplementation(async () => {
    useAccountStore().context = { ...useAccountStore().context!, data_epoch: 3 }
    return { allowed: true }
  })

  const wrapper = mountAttached()
  await flushPromises()
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  expect(useSyncStore().reconcileBeforeWrite).toHaveBeenCalledTimes(1)
  expect(archiveSpy).not.toHaveBeenCalled()
  expect(wrapper.emitted('success')).toBeUndefined()
  expect(wrapper.get('#archive-dialog-error').text()).toBe(`Challenge chưa được lưu trữ. ${EPOCH_CHANGED_MESSAGE}`)
  expect(wrapper.get('#archive-dialog-confirm').attributes('disabled')).toBeUndefined()
})

test('shows error message and keeps dialog open when archive fails', async () => {
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge').mockRejectedValue(
    new challengesApi.ChallengeApiError('Xung đột phiên bản dữ liệu.', 409),
  )

  const wrapper = mountAttached()
  await flushPromises()

  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  expect(archiveSpy).toHaveBeenCalledTimes(1)
  expect(wrapper.find('[role="alert"]').exists()).toBe(true)
  expect(wrapper.get('#archive-dialog-error').text()).toBe('Xung đột phiên bản dữ liệu.')
  expect(wrapper.emitted('success')).toBeUndefined()
  expect(wrapper.emitted('close')).toBeUndefined()
})

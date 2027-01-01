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

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

const archivedResult: challengesApi.ChallengeMutationResult = {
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

/** What the browser does on a repeated system Back: it closes the dialog without a cancel event. */
async function closeNatively(wrapper: VueWrapper) {
  const dialog = wrapper.get('dialog').element as HTMLDialogElement
  dialog.removeAttribute('open')
  dialog.dispatchEvent(new Event('close'))
  await flushPromises()
}

test.each(['button', 'Escape', 'native close', 'parent', 'unmount'])(
  'Story 7.9: a cancel during the preflight sends nothing (%s)', async (how) => {
    const preflight = deferred<{ allowed: boolean }>()
    vi.mocked(useSyncStore().reconcileBeforeWrite).mockReturnValue(preflight.promise)
    const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge').mockResolvedValue(archivedResult)
    const wrapper = mountAttached()
    await flushPromises()
    await wrapper.get('#archive-dialog-confirm').trigger('click')

    if (how === 'button') await wrapper.get('#archive-dialog-cancel').trigger('click')
    else if (how === 'Escape') await wrapper.get('dialog').trigger('keydown', { key: 'Escape' })
    else if (how === 'native close') await closeNatively(wrapper)
    else if (how === 'parent') await wrapper.setProps({ open: false })
    else {
      attachedWrappers.length = 0
      wrapper.unmount()
    }
    preflight.resolve({ allowed: true })
    await flushPromises()

    expect(archiveSpy).not.toHaveBeenCalled()
    expect(wrapper.emitted('success')).toBeUndefined()
  },
)

test('Story 7.9: the preflight of a cancelled attempt never sends or unlocks a newer one', async () => {
  const first = deferred<{ allowed: boolean }>()
  const second = deferred<{ allowed: boolean }>()
  vi.mocked(useSyncStore().reconcileBeforeWrite)
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge').mockResolvedValue(archivedResult)
  const wrapper = mountAttached()
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await wrapper.get('#archive-dialog-cancel').trigger('click')
  await wrapper.setProps({ open: false })
  await wrapper.setProps({ open: true })
  await wrapper.get('#archive-dialog-confirm').trigger('click')

  first.resolve({ allowed: true })
  await flushPromises()
  expect(archiveSpy).not.toHaveBeenCalled()
  expect(wrapper.get('#archive-dialog-confirm').attributes('disabled')).toBeDefined()

  second.resolve({ allowed: true })
  await flushPromises()
  expect(archiveSpy).toHaveBeenCalledTimes(1)
})

test('Story 7.9: a cancel during the request does not close the dialog', async () => {
  const request = deferred<challengesApi.ChallengeMutationResult>()
  vi.spyOn(challengesApi, 'archiveChallenge').mockReturnValue(request.promise)
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const wrapper = mountAttached()
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  await wrapper.get('#archive-dialog-cancel').trigger('click')
  await wrapper.get('dialog').trigger('keydown', { key: 'Escape' })
  await closeNatively(wrapper)
  await closeNatively(wrapper)
  expect(wrapper.get('dialog').attributes('open')).toBeDefined()
  expect(wrapper.emitted('close')).toBeUndefined()

  request.resolve(archivedResult)
  await flushPromises()
  expect(wrapper.emitted('success')).toEqual([[archivedResult]])
  expect(wrapper.emitted('close')).toHaveLength(1)
})

test('Story 7.9: a version changed while the dialog is open sends the version it was opened with and shows the conflict', async () => {
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge').mockRejectedValue(
    new challengesApi.ChallengeApiError('Xung đột phiên bản dữ liệu.', 409, {
      code: 'version_conflict',
      message: 'Xung đột phiên bản dữ liệu.',
      resource_id: challengeId,
      current_version: 4,
      current_snapshot: { ...archivedResult.challenge, archived_on: null },
    }),
  )
  const wrapper = mountAttached()
  await wrapper.setProps({ baseVersion: 4, challengeId: 'c1000000-0000-4000-8000-000000000002' })
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  expect(archiveSpy).toHaveBeenCalledTimes(1)
  expect(archiveSpy).toHaveBeenCalledWith(challengeId, expect.objectContaining({ base_version: baseVersion }))
  expect(wrapper.get('#archive-dialog-error').text()).toContain('đã thay đổi ở nơi khác')
  expect(wrapper.emitted('success')).toBeUndefined()
  // The version the owner saw is gone: only a dialog opened again can archive.
  expect(wrapper.get('#archive-dialog-confirm').attributes('disabled')).toBeDefined()
  expect(document.activeElement).toBe(wrapper.get('#archive-dialog-cancel').element)
})

test('Story 7.9: a retry after a lost answer sends the identical command and reports the success', async () => {
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge')
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockRejectedValueOnce(new challengesApi.ChallengeApiError('Lỗi máy chủ.', 503))
    .mockResolvedValueOnce(archivedResult)
  const wrapper = mountAttached()

  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()
  // Story 7.16 AC-1: neither done nor failed, and no English text.
  expect(wrapper.get('#archive-dialog-error').text()).toContain('Chưa xác định được kết quả')
  expect(wrapper.text()).not.toContain('Failed to fetch')
  await wrapper.setProps({ baseVersion: 4 })
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()

  expect(archiveSpy).toHaveBeenCalledTimes(3)
  expect(archiveSpy.mock.calls[1]).toEqual(archiveSpy.mock.calls[0])
  expect(archiveSpy.mock.calls[2]).toEqual(archiveSpy.mock.calls[0])
  expect(wrapper.emitted('success')).toEqual([[archivedResult]])
})

const ARCHIVE_UNKNOWN = 'Chưa xác định được challenge đã được lưu trữ hay chưa.'

async function confirmArchive(wrapper: VueWrapper): Promise<string> {
  await wrapper.get('#archive-dialog-confirm').trigger('click')
  await flushPromises()
  const error = wrapper.find('#archive-dialog-error')
  return error.exists() ? error.text() : ''
}

test.each([
  ['a refused preflight', 'Không có mạng.', () => {
    vi.mocked(useSyncStore().reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason: 'Không có mạng.' })
    return () => {}
  }],
  ['a held write fence', 'Chưa rõ kết quả khôi phục.', () =>
    useSyncStore().registerWriteBlocker(() => 'Chưa rõ kết quả khôi phục.')],
])('Story 7.16: after a lost answer %s leaves the outcome unknown and the next retry sends the identical command', async (_label, reason, hold) => {
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge')
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(archivedResult)
  const wrapper = mountAttached()
  await confirmArchive(wrapper)

  const release = hold()
  const held = await confirmArchive(wrapper)
  expect(held).toBe(`${ARCHIVE_UNKNOWN} ${reason}`)
  expect(archiveSpy).toHaveBeenCalledTimes(1)
  release()

  await confirmArchive(wrapper)
  expect(archiveSpy).toHaveBeenCalledTimes(2)
  expect(archiveSpy.mock.calls[1]).toEqual(archiveSpy.mock.calls[0])
  expect(wrapper.emitted('success')).toEqual([[archivedResult]])
})

test('Story 7.16: after a lost answer an epoch change leaves the outcome unknown and sends nothing', async () => {
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge').mockRejectedValue(new TypeError('Failed to fetch'))
  const wrapper = mountAttached()
  await confirmArchive(wrapper)
  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 3 }

  expect(await confirmArchive(wrapper)).toBe(`${ARCHIVE_UNKNOWN} ${EPOCH_CHANGED_MESSAGE}`)
  expect(archiveSpy).toHaveBeenCalledTimes(1)
})

test.each([
  ['401', () => new challengesApi.ChallengeApiError('Unauthenticated.', 401), 'đăng nhập lại'],
  ['419', () => new challengesApi.ChallengeApiError('CSRF token mismatch.', 419), 'Phiên bảo mật đã hết hạn'],
  ['429', () => new challengesApi.ChallengeApiError('Too Many Attempts.', 429), 'Quá nhiều yêu cầu'],
  ['stale_data_epoch', () => new challengesApi.ChallengeApiError('Epoch', 409, { code: 'stale_data_epoch', message: 'Epoch' }), 'Hãy tải lại'],
])('Story 7.16: a repeat refused with %s keeps the unknown outcome and the command', async (_label, error, reason) => {
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge')
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockRejectedValueOnce(error())
    .mockResolvedValueOnce(archivedResult)
  const wrapper = mountAttached()
  await confirmArchive(wrapper)

  const refused = await confirmArchive(wrapper)
  expect(refused).toContain(ARCHIVE_UNKNOWN)
  expect(refused).toContain(reason)
  expect(wrapper.emitted('error')![1]![0]).toBe(refused)
  expect((wrapper.vm as unknown as { hasUnknownOutcome: () => boolean }).hasUnknownOutcome()).toBe(true)

  await confirmArchive(wrapper)
  expect(archiveSpy).toHaveBeenCalledTimes(3)
  expect(archiveSpy.mock.calls[1]).toEqual(archiveSpy.mock.calls[0])
  expect(archiveSpy.mock.calls[2]).toEqual(archiveSpy.mock.calls[0])
})

test('Story 7.16: a repeat refused after the server looked for the command settles the earlier try', async () => {
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge')
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockRejectedValueOnce(new challengesApi.ChallengeApiError('Not found', 404))
    .mockRejectedValueOnce(new challengesApi.ChallengeApiError('Not found', 404))
  const wrapper = mountAttached()
  await confirmArchive(wrapper)

  expect(await confirmArchive(wrapper)).not.toContain('Chưa xác định')
  await confirmArchive(wrapper)
  expect(archiveSpy.mock.calls[2]![1].command_id).not.toBe(archiveSpy.mock.calls[0]![1].command_id)
})

test('Story 7.9: a definitive refusal ends the command, so the next confirm is a new one', async () => {
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge')
    .mockRejectedValue(new challengesApi.ChallengeApiError('Dữ liệu không hợp lệ.', 422))
  const wrapper = mountAttached()

  for (let attempt = 0; attempt < 2; attempt++) {
    await wrapper.get('#archive-dialog-confirm').trigger('click')
    await flushPromises()
  }

  expect(archiveSpy).toHaveBeenCalledTimes(2)
  expect(archiveSpy.mock.calls[1]![1].command_id).not.toBe(archiveSpy.mock.calls[0]![1].command_id)
})

test('Story 7.9: a native close without a cancel event tells the parent once, and the dialog opens again', async () => {
  const wrapper = mountAttached()
  await flushPromises()

  await closeNatively(wrapper)
  await closeNatively(wrapper)
  expect(wrapper.emitted('close')).toHaveLength(1)

  await wrapper.setProps({ open: false })
  await closeNatively(wrapper)
  expect(wrapper.emitted('close')).toHaveLength(1)

  await wrapper.setProps({ open: true })
  await flushPromises()
  expect(wrapper.get('dialog').attributes('open')).toBeDefined()

  // An IME composition is never a request to close.
  await wrapper.get('dialog').trigger('keydown', { key: 'Escape', isComposing: true })
  await closeNatively(wrapper)
  expect(wrapper.get('dialog').attributes('open')).toBeDefined()
  expect(wrapper.emitted('close')).toHaveLength(1)

  await wrapper.get('dialog').trigger('keyup', { key: 'Escape' })
  await closeNatively(wrapper)
  expect(wrapper.emitted('close')).toHaveLength(2)
})

/** Loses one archive in a dialog, closes it and opens a new one, as another visit of the screen does. */
async function loseAndReopen(props = baseProps) {
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const archiveSpy = vi.spyOn(challengesApi, 'archiveChallenge').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const first = mountAttached()
  await confirmArchive(first)
  first.unmount()
  attachedWrappers.length = 0
  const wrapper = mountAttached(props)
  await flushPromises()
  return { archiveSpy, wrapper }
}

test('Story 7.19 AC-1: a lost archive, closed and opened again, is still unknown and repeated unchanged, also after a 429', async () => {
  // The list was read again meanwhile, so the new dialog knows a newer version.
  const { archiveSpy, wrapper } = await loseAndReopen({ ...baseProps, baseVersion: 4 })
  expect(wrapper.get('#archive-dialog-error').text()).toContain(ARCHIVE_UNKNOWN)

  archiveSpy.mockRejectedValueOnce(new challengesApi.ChallengeApiError('Too Many Attempts.', 429))
  expect(await confirmArchive(wrapper)).toContain(ARCHIVE_UNKNOWN)
  archiveSpy.mockResolvedValueOnce(archivedResult)
  await confirmArchive(wrapper)

  expect(archiveSpy).toHaveBeenCalledTimes(3)
  expect(archiveSpy.mock.calls[1]).toEqual(archiveSpy.mock.calls[0])
  expect(archiveSpy.mock.calls[2]).toEqual(archiveSpy.mock.calls[0])
  expect(wrapper.emitted('success')).toEqual([[archivedResult]])
})

test('Story 7.19 AC-2: a lost archive that was never applied makes way for one on the version shown now', async () => {
  const { archiveSpy, wrapper } = await loseAndReopen({ ...baseProps, baseVersion: 4 })
  archiveSpy
    .mockRejectedValueOnce(new challengesApi.ChallengeApiError('Conflict', 409))
    .mockResolvedValueOnce(archivedResult)
  await confirmArchive(wrapper)

  expect(archiveSpy.mock.calls.map(([, request]) => request.base_version)).toEqual([3, 3, 4])
  expect(archiveSpy.mock.calls[2]![1].command_id).not.toBe(archiveSpy.mock.calls[0]![1].command_id)
  expect(wrapper.emitted('success')).toEqual([[archivedResult]])
})

test('Story 7.19 AC-6: a lost archive is never sent into a new data epoch', async () => {
  const { archiveSpy, wrapper } = await loseAndReopen()
  wrapper.unmount()
  attachedWrappers.length = 0
  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 3 }
  const restored = mountAttached()
  await flushPromises()
  expect(restored.find('#archive-dialog-error').exists()).toBe(false)

  archiveSpy.mockResolvedValueOnce({ ...archivedResult, data_epoch: 3 })
  await confirmArchive(restored)
  expect(archiveSpy).toHaveBeenCalledTimes(2)
  expect(archiveSpy.mock.calls[1]![1].data_epoch).toBe(3)
  expect(archiveSpy.mock.calls[1]![1].command_id).not.toBe(archiveSpy.mock.calls[0]![1].command_id)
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
  expect(wrapper.get('#archive-dialog-error').text()).toContain('đã thay đổi ở nơi khác')
  expect(wrapper.emitted('success')).toBeUndefined()
  expect(wrapper.emitted('close')).toBeUndefined()
})

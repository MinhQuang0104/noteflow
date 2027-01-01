import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, test, vi } from 'vitest'

import QuarantinedDraftNotice from '../QuarantinedDraftNotice.vue'

afterEach(() => {
  vi.unstubAllGlobals()
})

const mountNotice = (props: Record<string, unknown> = {}) =>
  mount(QuarantinedDraftNotice, { props: { kind: 'note', label: 'Họp', title: 'Họp', text: 'Nội dung cũ', ...props } })

test('shows the old text read-only, without any field to type in', () => {
  const wrapper = mountNotice()

  expect(wrapper.get('[data-testid="quarantined-draft-text"]').text()).toBe('Nội dung cũ')
  expect(wrapper.find('textarea, input').exists()).toBe(false)
  expect(wrapper.get('[data-testid="quarantined-draft-message"]').text()).toContain('không bao giờ được gửi')
})

test.each(['note', 'journal'])('a %s copy without a reason, or with the restore reason, keeps the restore text', (kind) => {
  const name = kind === 'note' ? 'Bản nháp ghi chú' : 'Bản nháp nhật ký'
  const restoreText = `Dữ liệu đã được thay bằng bản khôi phục. ${name} “Họp” chưa lưu trước đó chỉ được giữ để đọc và sao chép; nó không bao giờ được gửi lên máy chủ.`

  for (const props of [{ kind }, { kind, reason: 'restore' }]) {
    const message = mountNotice(props).get('[data-testid="quarantined-draft-message"]').text()
    expect(message.replace(/\s+/g, ' ')).toBe(restoreText)
  }
})

test('a copy of an ended session names that reason and that the note may already be in the list', () => {
  const message = mountNotice({ reason: 'session' }).get('[data-testid="quarantined-draft-message"]').text()

  expect(message).toContain('Phiên đăng nhập đã kết thúc trước khi')
  expect(message).toContain('“Họp”')
  expect(message).toContain('có thể đã có trong danh sách')
  expect(message).not.toContain('bản khôi phục')
})

test('Story 7.11: a draft of a day that no longer accepts writes names that reason', () => {
  const message = mountNotice({ kind: 'journal', label: 'ngày 2026-09-19', title: undefined, reason: 'closed' })
    .get('[data-testid="quarantined-draft-message"]').text()

  expect(message).toContain('không còn nhận thay đổi')
  expect(message).toContain('“ngày 2026-09-19”')
  expect(message).not.toContain('bản khôi phục')
})

test('"Sao chép nội dung" copies the title and the text', async () => {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const wrapper = mountNotice()

  await wrapper.get('[data-testid="quarantined-draft-copy"]').trigger('click')
  await flushPromises()

  expect(writeText).toHaveBeenCalledWith('Họp\n\nNội dung cũ')
  expect(wrapper.get('[data-testid="quarantined-draft-copy-status"]').text()).toContain('Đã sao chép')
})

test('a journal copies only its text, and a refused clipboard says so', async () => {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockRejectedValue(new Error('denied'))
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const wrapper = mountNotice({ kind: 'journal', title: undefined, text: 'Nhật ký cũ' })

  await wrapper.get('[data-testid="quarantined-draft-copy"]').trigger('click')
  await flushPromises()

  expect(writeText).toHaveBeenCalledWith('Nhật ký cũ')
  expect(wrapper.get('[data-testid="quarantined-draft-copy-status"]').text()).toContain('Không sao chép được')
})

test('"Bỏ bản nháp" emits discard and sends no request', async () => {
  const fetchSpy = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchSpy)
  const wrapper = mountNotice()

  await wrapper.get('[data-testid="quarantined-draft-discard"]').trigger('click')

  expect(wrapper.emitted('discard')).toHaveLength(1)
  expect(fetchSpy).not.toHaveBeenCalled()
})

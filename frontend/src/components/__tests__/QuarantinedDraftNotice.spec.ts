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

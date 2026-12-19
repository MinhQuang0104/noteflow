import { mount } from '@vue/test-utils'
import { afterEach, expect, test } from 'vitest'

import NoteDeleteDialog from '../NoteDeleteDialog.vue'

let opener: HTMLButtonElement

function mountDialog(props: Record<string, unknown> = {}) {
  opener = document.createElement('button')
  opener.textContent = 'Tùy chọn ghi chú'
  document.body.appendChild(opener)
  opener.focus()
  return mount(NoteDeleteDialog, {
    attachTo: document.body,
    props: { noteLabel: 'Ghi chú A', notebookName: 'Dự án Alpha', ...props },
  })
}

afterEach(() => {
  document.body.innerHTML = ''
})

test('it names the note label and the notebook and says there is no trash', () => {
  const wrapper = mountDialog()
  expect(wrapper.get('[data-testid="note-delete-label"]').text()).toBe('Ghi chú A')
  expect(wrapper.get('[data-testid="note-delete-notebook"]').text()).toBe('Dự án Alpha')
  expect(wrapper.get('[data-testid="note-delete-no-trash"]').text()).toContain('Không có thùng rác')
  wrapper.unmount()
})

test('the unsaved-draft warning appears only when the note has a draft', async () => {
  const wrapper = mountDialog()
  expect(wrapper.find('[data-testid="note-delete-draft-warning"]').exists()).toBe(false)

  await wrapper.setProps({ hasDraft: true })
  expect(wrapper.get('[data-testid="note-delete-draft-warning"]').text()).toContain('Bản nháp chưa lưu sẽ bị mất')
  wrapper.unmount()
})

test('"Hủy" has the focus by default', () => {
  const wrapper = mountDialog()
  expect(document.activeElement).toBe(wrapper.get('[data-testid="note-delete-cancel"]').element)
  wrapper.unmount()
})

test('the focus is trapped in the dialog', () => {
  const wrapper = mountDialog()
  const cancel = wrapper.get<HTMLElement>('[data-testid="note-delete-cancel"]').element
  const confirm = wrapper.get<HTMLElement>('[data-testid="note-delete-confirm"]').element

  confirm.focus()
  const forward = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
  confirm.dispatchEvent(forward)
  expect(forward.defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(cancel)

  const backward = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
  cancel.dispatchEvent(backward)
  expect(backward.defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(confirm)
  wrapper.unmount()
})

test('cancelling or Escape sends and changes nothing, and the focus returns to the note menu', async () => {
  const wrapper = mountDialog({ hasDraft: true })

  await wrapper.get('[data-testid="note-delete-cancel"]').trigger('click')
  expect(wrapper.emitted('cancel')).toHaveLength(1)
  expect(document.activeElement).toBe(opener)

  wrapper.get<HTMLElement>('[data-testid="note-delete-confirm"]').element.focus()
  await wrapper.get('[data-testid="note-delete-dialog"]').trigger('keydown', { key: 'Escape' })
  expect(wrapper.emitted('cancel')).toHaveLength(2)
  expect(document.activeElement).toBe(opener)

  expect(wrapper.emitted('confirm')).toBeUndefined()
  wrapper.unmount()
})

test('confirming sends one delete', async () => {
  const wrapper = mountDialog()
  await wrapper.get('[data-testid="note-delete-confirm"]').trigger('click')
  expect(wrapper.emitted('confirm')).toHaveLength(1)
  expect(wrapper.emitted('cancel')).toBeUndefined()
  wrapper.unmount()
})

test('while the delete runs it cannot be confirmed again or dismissed', async () => {
  const wrapper = mountDialog({ busy: true })
  const confirm = wrapper.get<HTMLButtonElement>('[data-testid="note-delete-confirm"]')
  expect(confirm.element.disabled).toBe(true)
  await confirm.trigger('click')
  await wrapper.get('[data-testid="note-delete-dialog"]').trigger('keydown', { key: 'Escape' })
  expect(wrapper.emitted('confirm')).toBeUndefined()
  expect(wrapper.emitted('cancel')).toBeUndefined()
  wrapper.unmount()
})

test('a failure is shown and says the note was kept', () => {
  const wrapper = mountDialog({ error: 'Ghi chú chưa bị xóa. Ghi chú được giữ nguyên.' })
  expect(wrapper.get('[data-testid="note-delete-error"]').text()).toContain('chưa bị xóa')
  wrapper.unmount()
})

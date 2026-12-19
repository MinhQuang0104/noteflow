import { mount } from '@vue/test-utils'
import { afterEach, expect, test } from 'vitest'

import type { Notebook } from '../../api/notebooks'
import NoteMoveDialog from '../NoteMoveDialog.vue'

const notebook = (id: string, name: string): Notebook => ({
  id,
  name,
  is_default: false,
  row_version: 1,
  note_count: 0,
  created_at: '2026-11-01T08:00:00Z',
  updated_at: '2026-11-01T08:00:00Z',
})

const notebooks = [notebook('nb-1', 'Ghi chú nhanh'), notebook('nb-2', 'Dự án Alpha'), notebook('nb-3', 'Việc nhà')]

let opener: HTMLButtonElement

function mountDialog(props: Record<string, unknown> = {}) {
  opener = document.createElement('button')
  opener.textContent = 'Tùy chọn ghi chú'
  document.body.appendChild(opener)
  opener.focus()
  return mount(NoteMoveDialog, {
    attachTo: document.body,
    props: { notebooks, currentNotebookId: 'nb-1', noteLabel: 'Ghi chú A', ...props },
  })
}

afterEach(() => {
  document.body.innerHTML = ''
})

test('it lists only the other notebooks of the owner', () => {
  const wrapper = mountDialog()
  expect(wrapper.find('[data-testid="note-move-option-nb-1"]').exists()).toBe(false)
  expect(wrapper.findAll('input[type="radio"]').map((radio) => radio.attributes('data-testid'))).toEqual([
    'note-move-option-nb-2',
    'note-move-option-nb-3',
  ])
  expect(wrapper.text()).toContain('Dự án Alpha')
  expect(wrapper.text()).not.toContain('Ghi chú nhanh')
  wrapper.unmount()
})

test('"Chuyển" is disabled until a target is chosen', async () => {
  const wrapper = mountDialog()
  const confirm = wrapper.get<HTMLButtonElement>('[data-testid="note-move-confirm"]')
  expect(confirm.text()).toBe('Chuyển')
  expect(confirm.element.disabled).toBe(true)
  await confirm.trigger('click')
  expect(wrapper.emitted('confirm')).toBeUndefined()

  await wrapper.get('[data-testid="note-move-option-nb-2"]').setValue(true)
  expect(confirm.element.disabled).toBe(false)
  wrapper.unmount()
})

test('cancelling or Escape sends nothing and gives the focus back to the note menu', async () => {
  const wrapper = mountDialog()
  await wrapper.get('[data-testid="note-move-option-nb-2"]').setValue(true)

  await wrapper.get('[data-testid="note-move-cancel"]').trigger('click')
  expect(wrapper.emitted('cancel')).toHaveLength(1)
  expect(wrapper.emitted('confirm')).toBeUndefined()
  expect(document.activeElement).toBe(opener)

  wrapper.get<HTMLElement>('input[type="radio"]').element.focus()
  await wrapper.get('[data-testid="note-move-dialog"]').trigger('keydown', { key: 'Escape' })
  expect(wrapper.emitted('cancel')).toHaveLength(2)
  expect(wrapper.emitted('confirm')).toBeUndefined()
  expect(document.activeElement).toBe(opener)
  wrapper.unmount()
})

test('confirming sends one move to the chosen notebook', async () => {
  const wrapper = mountDialog()
  await wrapper.get('[data-testid="note-move-option-nb-3"]').setValue(true)
  await wrapper.get('[data-testid="note-move-confirm"]').trigger('click')
  expect(wrapper.emitted('confirm')).toEqual([['nb-3']])
  wrapper.unmount()
})

test('while it is open the focus starts in the dialog, stays in it and returns to the note menu on close', async () => {
  const wrapper = mountDialog()
  const dialog = wrapper.get<HTMLElement>('[data-testid="note-move-dialog"]').element
  expect(dialog.contains(document.activeElement)).toBe(true)

  const first = wrapper.get<HTMLElement>('[data-testid="note-move-option-nb-2"]').element
  const confirm = wrapper.get<HTMLButtonElement>('[data-testid="note-move-confirm"]')
  const cancel = wrapper.get<HTMLButtonElement>('[data-testid="note-move-cancel"]').element

  // "Chuyển" is disabled, so "Hủy" is the last control and Tab wraps to the first radio.
  expect(confirm.element.disabled).toBe(true)
  cancel.focus()
  const forward = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
  cancel.dispatchEvent(forward)
  expect(forward.defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(first)

  const backward = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
  first.dispatchEvent(backward)
  expect(backward.defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(cancel)

  wrapper.unmount()
  expect(document.activeElement).toBe(opener)
})

test('a failure is shown at the dialog and the dialog stays open without a success message', () => {
  const wrapper = mountDialog({ error: 'Ghi chú chưa được chuyển. Thử lại sau.' })
  expect(wrapper.get('[data-testid="note-move-error"]').text()).toContain('Ghi chú chưa được chuyển')
  expect(wrapper.find('[data-testid="note-move-dialog"]').exists()).toBe(true)
  expect(wrapper.text()).not.toContain('Đã chuyển')
  wrapper.unmount()
})

test('while the move runs it cannot be confirmed again or dismissed', async () => {
  const wrapper = mountDialog({ busy: true })
  expect(wrapper.get<HTMLButtonElement>('[data-testid="note-move-confirm"]').element.disabled).toBe(true)
  await wrapper.get('[data-testid="note-move-dialog"]').trigger('keydown', { key: 'Escape' })
  expect(wrapper.emitted('cancel')).toBeUndefined()
  wrapper.unmount()
})

test('with no other notebook it says so and offers nothing to confirm', () => {
  const wrapper = mountDialog({ notebooks: [notebooks[0]] })
  expect(wrapper.find('[data-testid="note-move-empty"]').exists()).toBe(true)
  expect(wrapper.findAll('input[type="radio"]')).toHaveLength(0)
  expect(wrapper.get<HTMLButtonElement>('[data-testid="note-move-confirm"]').element.disabled).toBe(true)
  wrapper.unmount()
})

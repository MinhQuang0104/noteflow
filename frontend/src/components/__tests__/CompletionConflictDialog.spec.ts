import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, test } from 'vitest'

import CompletionConflictDialog from '../CompletionConflictDialog.vue'

const baseProps = {
  open: true,
  challengeName: 'Đọc sách 30 phút',
  localDate: '2026-09-19',
  savedIsDone: false,
  savedVersion: 2,
  busy: false,
  error: null,
}

const attachedWrappers: ReturnType<typeof mount>[] = []
afterEach(() => {
  attachedWrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  document.body.innerHTML = ''
})

function mountAttached(props = baseProps) {
  const wrapper = mount(CompletionConflictDialog, { props, attachTo: document.body })
  attachedWrappers.push(wrapper)
  return wrapper
}

test('names the challenge and the day, shows the latest saved state, and says the journal is kept', async () => {
  const wrapper = mount(CompletionConflictDialog, { props: baseProps })

  const dialog = wrapper.get('dialog')
  expect(dialog.attributes('open')).toBeDefined()
  expect(dialog.attributes('aria-labelledby')).toBe('completion-conflict-title')
  expect(dialog.attributes('aria-describedby')).toBe('completion-conflict-description')

  // Proves the dialog names the challenge and the day
  expect(wrapper.get('[data-testid="completion-conflict-challenge-name"]').text()).toBe('Đọc sách 30 phút')
  expect(wrapper.get('[data-testid="completion-conflict-date"]').text()).toBe('2026-09-19')

  // Proves it shows the latest saved state
  expect(wrapper.get('[data-testid="completion-conflict-saved-state"]').text()).toBe('Chưa hoàn thành')

  // Proves it says the journal is kept
  expect(wrapper.get('[data-testid="completion-conflict-journal-note"]').text()).toContain('Nhật ký của ngày này vẫn được giữ')

  // When saved state is true
  await wrapper.setProps({ savedIsDone: true, savedVersion: 3 })
  expect(wrapper.get('[data-testid="completion-conflict-saved-state"]').text()).toBe('Đã hoàn thành')
})

test('offers "Đã hoàn thành" and "Chưa hoàn thành" with no default choice so confirm is disabled until one is chosen', async () => {
  const wrapper = mount(CompletionConflictDialog, { props: baseProps })

  // Radios exist
  const choiceDone = wrapper.get('[data-testid="choice-done"]')
  const choiceNotDone = wrapper.get('[data-testid="choice-not-done"]')
  expect(wrapper.text()).toContain('Đã hoàn thành')
  expect(wrapper.text()).toContain('Chưa hoàn thành')

  // No default choice
  expect(wrapper.findAll('input[type="radio"]:checked')).toHaveLength(0)

  // Confirm button is disabled
  const confirmBtn = wrapper.get('[data-testid="completion-conflict-confirm"]')
  expect((confirmBtn.element as HTMLButtonElement).disabled).toBe(true)

  // Choosing "Đã hoàn thành" enables confirm and emits true
  await choiceDone.setValue()
  expect((confirmBtn.element as HTMLButtonElement).disabled).toBe(false)
  await confirmBtn.trigger('click')
  expect(wrapper.emitted('resolve')).toEqual([[true]])
  expect(wrapper.emitted('confirm')).toBeUndefined()

  // Selecting "Chưa hoàn thành" emits false
  await choiceNotDone.setValue()
  await confirmBtn.trigger('click')
  expect(wrapper.emitted('resolve')).toEqual([[true], [false]])
  expect(wrapper.emitted('confirm')).toBeUndefined()
})

test('resets choice when savedIsDone or savedVersion props change', async () => {
  const wrapper = mount(CompletionConflictDialog, { props: baseProps })
  const choiceDone = wrapper.get('[data-testid="choice-done"]')
  const confirmBtn = wrapper.get('[data-testid="completion-conflict-confirm"]')

  await choiceDone.setValue()
  expect((confirmBtn.element as HTMLButtonElement).disabled).toBe(false)

  // Newer snapshot arrives
  await wrapper.setProps({ savedIsDone: true, savedVersion: 3 })
  await flushPromises()

  // Choice is reset, confirm is disabled
  expect(wrapper.findAll('input[type="radio"]:checked')).toHaveLength(0)
  expect((confirmBtn.element as HTMLButtonElement).disabled).toBe(true)
})

test('closes on Escape with no change and returns focus to "Chọn trạng thái"', async () => {
  // Create a trigger button with text "Chọn trạng thái" in document.body
  const triggerBtn = document.createElement('button')
  triggerBtn.id = 'choose-status-btn'
  triggerBtn.textContent = 'Chọn trạng thái'
  document.body.appendChild(triggerBtn)
  triggerBtn.focus()
  expect(document.activeElement).toBe(triggerBtn)

  const wrapper = mountAttached()
  await flushPromises()

  // Press Escape on the dialog
  const dialog = wrapper.get('dialog')
  await dialog.trigger('keydown', { key: 'Escape' })
  await flushPromises()

  // Proves it closes with no change
  expect(wrapper.emitted('close')).toHaveLength(1)
  expect(wrapper.emitted('confirm')).toBeUndefined()
  expect(wrapper.emitted('resolve')).toBeUndefined()

  // Proves it returns focus to "Chọn trạng thái"
  expect(document.activeElement).toBe(triggerBtn)
})

/** What the browser does on a repeated system Back: it closes the dialog without a cancel event. */
async function closeNatively(wrapper: ReturnType<typeof mount>) {
  const dialog = wrapper.get('dialog').element as HTMLDialogElement
  dialog.removeAttribute('open')
  dialog.dispatchEvent(new Event('close'))
  await flushPromises()
}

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
  await closeNatively(wrapper)
  expect(wrapper.emitted('close')).toHaveLength(2)
})

test('Story 7.9: while busy neither Escape, "Hủy" nor a native close closes the dialog', async () => {
  const wrapper = mountAttached()
  await wrapper.setProps({ busy: true })

  await wrapper.get('dialog').trigger('keydown', { key: 'Escape' })
  await wrapper.get('#completion-conflict-close').trigger('click')
  await wrapper.get('#completion-conflict-cancel').trigger('click')
  await closeNatively(wrapper)
  expect(wrapper.get('dialog').attributes('open')).toBeDefined()
  expect(wrapper.emitted('close')).toBeUndefined()

  await wrapper.setProps({ busy: false })
  await wrapper.get('dialog').trigger('keydown', { key: 'Escape', isComposing: true })
  await closeNatively(wrapper)
  expect(wrapper.get('dialog').attributes('open')).toBeDefined()
  expect(wrapper.emitted('close')).toBeUndefined()

  await wrapper.get('dialog').trigger('keyup', { key: 'Escape' })
  await wrapper.get('#completion-conflict-cancel').trigger('click')
  expect(wrapper.emitted('close')).toHaveLength(1)
})

test('traps focus inside the dialog using Tab and Shift+Tab', async () => {
  const wrapper = mountAttached()
  await flushPromises()

  const closeBtn = wrapper.get('#completion-conflict-close').element as HTMLButtonElement
  const confirmBtn = wrapper.get('#completion-conflict-confirm').element as HTMLButtonElement
  const cancelBtn = wrapper.get('#completion-conflict-cancel').element as HTMLButtonElement

  // Focus close button (first element)
  closeBtn.focus()
  expect(document.activeElement).toBe(closeBtn)

  // Shift+Tab from first element wraps to the last focusable element
  // Since confirm is disabled, cancelBtn is the last focusable element
  const dialog = wrapper.get('dialog')
  await dialog.trigger('keydown', { key: 'Tab', shiftKey: true })
  expect(document.activeElement).toBe(cancelBtn)

  // Tab from last element wraps back to the first element
  await dialog.trigger('keydown', { key: 'Tab', shiftKey: false })
  expect(document.activeElement).toBe(closeBtn)

  // When a choice is selected, confirm button becomes enabled and is the last element
  await wrapper.get('[data-testid="choice-done"]').setValue()
  expect(confirmBtn.disabled).toBe(false)

  confirmBtn.focus()
  expect(document.activeElement).toBe(confirmBtn)
  await dialog.trigger('keydown', { key: 'Tab', shiftKey: false })
  expect(document.activeElement).toBe(closeBtn)
})

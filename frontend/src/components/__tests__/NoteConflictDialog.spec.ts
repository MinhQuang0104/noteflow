import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, test } from 'vitest'

import NoteConflictDialog from '../NoteConflictDialog.vue'

const baseProps = {
  localTitle: 'Tiêu đề trên thiết bị này',
  localBody: 'Dòng một của bản local\nDòng hai của bản local\n'.repeat(30),
  savedTitle: 'Tiêu đề đã lưu',
  savedBody: 'Dòng một của bản đã lưu\nDòng hai của bản đã lưu',
  savedContentVersion: 7,
  clientRevision: 3,
  busy: false,
  error: null,
}

const attachedWrappers: ReturnType<typeof mount>[] = []
afterEach(() => {
  attachedWrappers.splice(0).forEach((wrapper) => wrapper.unmount())
})

function mountAttached(props: Partial<typeof baseProps> = {}) {
  const wrapper = mount(NoteConflictDialog, { props: { ...baseProps, ...props }, attachTo: document.body })
  attachedWrappers.push(wrapper)
  return wrapper
}

const confirmButton = (wrapper: ReturnType<typeof mount>) =>
  wrapper.get('[data-testid="note-conflict-confirm"]').element as HTMLButtonElement

test('labels both versions and shows each title and body in full with scrolling', () => {
  const wrapper = mount(NoteConflictDialog, { props: baseProps })

  expect(wrapper.get('dialog').attributes('aria-modal')).toBe('true')
  const local = wrapper.get('[data-testid="note-conflict-local"]')
  const saved = wrapper.get('[data-testid="note-conflict-saved"]')
  expect(local.get('h3').text()).toBe('Bản trên thiết bị này')
  expect(saved.get('h3').text()).toBe('Bản đã lưu')

  // The full text is in the page, not an excerpt; long text scrolls inside its own box.
  expect(wrapper.get('[data-testid="note-conflict-local-title"]').text()).toBe(baseProps.localTitle)
  expect(wrapper.get('[data-testid="note-conflict-local-body"]').element.textContent).toBe(baseProps.localBody)
  expect(wrapper.get('[data-testid="note-conflict-saved-title"]').text()).toBe(baseProps.savedTitle)
  expect(wrapper.get('[data-testid="note-conflict-saved-body"]').element.textContent).toBe(baseProps.savedBody)
  for (const id of ['local-title', 'local-body', 'saved-title', 'saved-body']) {
    const classes = wrapper.get(`[data-testid="note-conflict-${id}"]`).classes()
    expect(classes).toContain('overflow-auto')
    expect(classes).toContain('whitespace-pre-wrap')
    expect(classes).toContain('break-words')
  }
})

test('places the versions side by side on a wide viewport and stacked on a narrow one', () => {
  const wrapper = mount(NoteConflictDialog, { props: baseProps })
  const classes = wrapper.get('[data-testid="note-conflict-versions"]').classes()

  // One column by default (narrow, stacked); two columns from the md breakpoint (wide, side by side).
  expect(classes).toContain('grid')
  expect(classes).toContain('grid-cols-1')
  expect(classes).toContain('md:grid-cols-2')
})

test('has no default choice, so confirm stays disabled until one is chosen', async () => {
  const wrapper = mount(NoteConflictDialog, { props: baseProps })

  expect(wrapper.findAll('input[type="radio"]')).toHaveLength(2)
  expect(wrapper.findAll('input[type="radio"]:checked')).toHaveLength(0)
  expect(confirmButton(wrapper).disabled).toBe(true)
  await wrapper.get('[data-testid="note-conflict-confirm"]').trigger('click')
  expect(wrapper.emitted('confirm')).toBeUndefined()

  await wrapper.get('[data-testid="note-conflict-choice-saved"]').setValue()
  expect(confirmButton(wrapper).disabled).toBe(false)
})

test.each([
  ['local', 'note-conflict-choice-local'],
  ['saved', 'note-conflict-choice-saved'],
] as const)('emits the %s choice with the snapshot content_version and the draft client revision', async (choice, testId) => {
  const wrapper = mount(NoteConflictDialog, { props: baseProps })

  await wrapper.get(`[data-testid="${testId}"]`).setValue()
  await wrapper.get('[data-testid="note-conflict-confirm"]').trigger('click')

  expect(wrapper.emitted('confirm')).toEqual([[
    { choice, expectedContentVersion: 7, expectedClientRevision: 3 },
  ]])
})

test('requires a fresh choice when the saved snapshot or the draft changes', async () => {
  const wrapper = mount(NoteConflictDialog, { props: baseProps })
  await wrapper.get('[data-testid="note-conflict-choice-local"]').setValue()
  expect(confirmButton(wrapper).disabled).toBe(false)

  await wrapper.setProps({ savedContentVersion: 8, savedBody: 'Bản đã lưu mới' })
  await flushPromises()
  expect(wrapper.findAll('input[type="radio"]:checked')).toHaveLength(0)
  expect(confirmButton(wrapper).disabled).toBe(true)

  await wrapper.get('[data-testid="note-conflict-choice-saved"]').setValue()
  await wrapper.setProps({ clientRevision: 4 })
  await flushPromises()
  expect(wrapper.findAll('input[type="radio"]:checked')).toHaveLength(0)
  expect(confirmButton(wrapper).disabled).toBe(true)
})

test('does not confirm while busy', async () => {
  const wrapper = mount(NoteConflictDialog, { props: { ...baseProps, busy: true } })
  await wrapper.get('[data-testid="note-conflict-choice-local"]').setValue()

  expect(confirmButton(wrapper).disabled).toBe(true)
  await wrapper.get('[data-testid="note-conflict-confirm"]').trigger('click')
  expect(wrapper.emitted('confirm')).toBeUndefined()
})

test('closes on Escape and on "Để sau" without a change', async () => {
  const wrapper = mount(NoteConflictDialog, { props: baseProps })
  await wrapper.get('[data-testid="note-conflict-choice-local"]').setValue()

  await wrapper.get('dialog').trigger('keydown', { key: 'Escape' })
  expect(wrapper.emitted('close')).toHaveLength(1)
  await wrapper.get('[data-testid="note-conflict-later"]').trigger('click')
  await wrapper.get('[data-testid="note-conflict-close"]').trigger('click')
  expect(wrapper.emitted('close')).toHaveLength(3)
  expect(wrapper.emitted('confirm')).toBeUndefined()
})

test('Escape during IME composition is not consumed as a close', async () => {
  const wrapper = mountAttached()
  await flushPromises()

  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }))
  expect(wrapper.emitted('close')).toBeUndefined()
})

test('focus starts in the dialog and Tab and Shift+Tab wrap inside it', async () => {
  const opener = document.createElement('button')
  document.body.append(opener)
  opener.focus()
  const wrapper = mountAttached()
  try {
    await flushPromises()
    const close = wrapper.get('[data-testid="note-conflict-close"]').element
    expect(document.activeElement).toBe(close)

    // Before a choice, confirm is disabled: Shift+Tab from the first control wraps to "Để sau".
    close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(wrapper.get('[data-testid="note-conflict-later"]').element)

    // With a choice made, confirm is the last control; Tab from it returns to the first.
    await wrapper.get('[data-testid="note-conflict-choice-local"]').setValue()
    const confirm = confirmButton(wrapper)
    confirm.focus()
    confirm.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(close)

    close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(confirm)
  } finally {
    wrapper.unmount()
    attachedWrappers.length = 0
    // The control that opened the dialog gets the focus back.
    expect(document.activeElement).toBe(opener)
    opener.remove()
  }
})

test('keeps focus in the dialog when busy disables the focused control', async () => {
  const wrapper = mountAttached()
  await flushPromises()
  await wrapper.get('[data-testid="note-conflict-choice-local"]').setValue()
  const confirm = confirmButton(wrapper)
  confirm.focus()

  await wrapper.setProps({ busy: true })
  await flushPromises()

  expect(confirm.matches(':disabled')).toBe(true)
  expect(document.activeElement).toBe(wrapper.get('[data-testid="note-conflict-close"]').element)
  expect(wrapper.emitted('confirm')).toBeUndefined()
})

/** What the browser does on a repeated system Back: it closes the dialog without a cancel event. */
async function closeNatively(wrapper: ReturnType<typeof mount>) {
  const dialog = wrapper.get('dialog').element as HTMLDialogElement
  dialog.removeAttribute('open')
  dialog.dispatchEvent(new Event('close'))
  await flushPromises()
}

test('Story 7.9: a native close without a cancel event tells the parent once, and a new dialog opens', async () => {
  const wrapper = mountAttached()
  await flushPromises()

  await closeNatively(wrapper)
  await closeNatively(wrapper)
  expect(wrapper.emitted('close')).toHaveLength(1)

  // The parent answers by removing the dialog, and mounts it again to open it.
  wrapper.unmount()
  attachedWrappers.length = 0
  const again = mountAttached()
  await flushPromises()
  expect(again.get('dialog').attributes('open')).toBeDefined()
  await closeNatively(again)
  expect(again.emitted('close')).toHaveLength(1)
})

test('Story 7.9: while busy neither Escape, "Để sau" nor a native close closes the dialog', async () => {
  const wrapper = mountAttached({ busy: true })

  await wrapper.get('dialog').trigger('keydown', { key: 'Escape' })
  await wrapper.get('[data-testid="note-conflict-close"]').trigger('click')
  await wrapper.get('[data-testid="note-conflict-later"]').trigger('click')
  await closeNatively(wrapper)
  expect(wrapper.get('dialog').attributes('open')).toBeDefined()
  expect(wrapper.emitted('close')).toBeUndefined()

  await wrapper.setProps({ busy: false })
  await wrapper.get('dialog').trigger('keydown', { key: 'Escape', isComposing: true })
  await closeNatively(wrapper)
  expect(wrapper.get('dialog').attributes('open')).toBeDefined()
  expect(wrapper.emitted('close')).toBeUndefined()

  await wrapper.get('dialog').trigger('keyup', { key: 'Escape' })
  await wrapper.get('[data-testid="note-conflict-later"]').trigger('click')
  expect(wrapper.emitted('close')).toHaveLength(1)
})

test('shows a failed resolution as an alert', () => {
  const wrapper = mount(NoteConflictDialog, { props: { ...baseProps, error: 'Chưa lưu được lựa chọn.' } })

  const alert = wrapper.get('[data-testid="note-conflict-error"]')
  expect(alert.attributes('role')).toBe('alert')
  expect(alert.text()).toBe('Chưa lưu được lựa chọn.')
})

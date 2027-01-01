import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, test } from 'vitest'

import ContentConflictDialog from '../ContentConflictDialog.vue'

const baseProps = {
  open: true,
  resourceLabel: 'Challenge Đọc sách · ngày 2026-09-19',
  localText: 'Bản nháp của thiết bị này\nDòng thứ hai',
  serverText: 'Bản đã lưu trên máy chủ\nDòng thứ hai',
  serverVersion: 7,
  clientRevision: 3,
  busy: false,
  error: null,
}

const attachedWrappers: ReturnType<typeof mount>[] = []
afterEach(() => {
  attachedWrappers.splice(0).forEach(wrapper => wrapper.unmount())
})

function mountAttached() {
  const wrapper = mount(ContentConflictDialog, { props: baseProps, attachTo: document.body })
  attachedWrappers.push(wrapper)
  return wrapper
}

test('shows both complete snapshots without a default choice and emits the acknowledged choice', async () => {
  const wrapper = mount(ContentConflictDialog, { props: baseProps })

  const dialog = wrapper.get('dialog')
  expect(dialog.attributes('open')).toBeDefined()
  expect(dialog.attributes('aria-labelledby')).toBe('content-conflict-title')
  expect(dialog.attributes('aria-describedby')).toBe('content-conflict-description')
  expect(dialog.text()).toContain(baseProps.resourceLabel)
  expect(dialog.text()).toContain(baseProps.localText)
  expect(dialog.text()).toContain(baseProps.serverText)
  expect(wrapper.findAll('input[type="radio"]:checked')).toHaveLength(0)
  expect(wrapper.get('label[for="conflict-local"]').text()).toContain('Giữ bản đang nhập')
  expect(wrapper.get('label[for="conflict-server"]').text()).toContain('Dùng bản đã lưu')

  await wrapper.get('#conflict-local').setValue()
  await wrapper.get('#content-conflict-confirm').trigger('click')

  expect(wrapper.emitted('confirm')).toEqual([[
    { choice: 'local', expectedServerVersion: 7, expectedClientRevision: 3 },
  ]])
})

test('requires a fresh choice when the server snapshot or local revision changes', async () => {
  const wrapper = mount(ContentConflictDialog, { props: baseProps })
  await wrapper.get('#conflict-server').setValue()
  expect((wrapper.get('#content-conflict-confirm').element as HTMLButtonElement).disabled).toBe(false)

  await wrapper.setProps({ serverVersion: 8, serverText: 'Bản máy chủ mới', clientRevision: 4 })
  await flushPromises()

  expect(wrapper.findAll('input[type="radio"]:checked')).toHaveLength(0)
  expect((wrapper.get('#content-conflict-confirm').element as HTMLButtonElement).disabled).toBe(true)
})

test('Story 7.11: while the outcome of a choice is unknown only that choice can be sent again, and the dialog says why', async () => {
  const wrapper = mount(ContentConflictDialog, { props: { ...baseProps, lockedChoice: 'local' } })

  expect((wrapper.get('#conflict-server').element as HTMLInputElement).disabled).toBe(true)
  expect((wrapper.get('#conflict-local').element as HTMLInputElement).disabled).toBe(false)
  expect(wrapper.get('#content-conflict-locked').text()).toContain('Chưa rõ kết quả')
  expect(wrapper.get('#conflict-server').attributes('aria-describedby')).toBe('content-conflict-locked')

  await wrapper.setProps({ lockedChoice: null })
  expect((wrapper.get('#conflict-server').element as HTMLInputElement).disabled).toBe(false)
  expect(wrapper.find('#content-conflict-locked').exists()).toBe(false)
})

test('Story 7.9: both "Để sau" buttons keep their padding, rounding and shrink classes', () => {
  const wrapper = mount(ContentConflictDialog, { props: baseProps })
  const [header, footer] = wrapper.findAll('button').filter(button => button.text() === 'Để sau')

  expect(header!.classes()).toEqual(expect.arrayContaining(['shrink-0', 'rounded-md', 'px-3', 'py-2']))
  expect(footer!.classes()).toEqual(expect.arrayContaining(['rounded-md', 'px-4', 'py-2']))
})

test('Story 7.9: while busy neither Escape nor "Để sau" closes the dialog, and both work again after the result', async () => {
  const wrapper = mount(ContentConflictDialog, { props: { ...baseProps, busy: true } })
  const laterButtons = wrapper.findAll('button').filter(button => button.text() === 'Để sau')
  expect(laterButtons).toHaveLength(2)

  expect((wrapper.get('#content-conflict-confirm').element as HTMLButtonElement).disabled).toBe(true)
  for (const button of laterButtons) {
    // Focusable, so that the focus stays in the dialog, but announced as unavailable.
    expect((button.element as HTMLButtonElement).disabled).toBe(false)
    expect(button.attributes('aria-disabled')).toBe('true')
    await button.trigger('click')
  }
  await wrapper.get('dialog').trigger('keydown', { key: 'Escape' })
  expect(wrapper.emitted('close')).toBeUndefined()
  expect(wrapper.get('dialog').attributes('open')).toBeDefined()
  expect(wrapper.get('[role="status"]').text()).not.toContain('đóng hộp thoại')

  await wrapper.setProps({ busy: false })
  for (const button of laterButtons) {
    expect(button.attributes('aria-disabled')).toBeUndefined()
    await button.trigger('click')
  }
  await wrapper.get('dialog').trigger('keydown', { key: 'Escape' })
  expect(wrapper.emitted('close')).toHaveLength(3)
})

test.each([{ serverVersion: 8 }, { clientRevision: 4 }])(
  'recovers focus from invalidated confirmation before Escape (%j)', async changed => {
    const wrapper = mountAttached()
    await flushPromises()
    await wrapper.get('#conflict-local').setValue()
    const confirm = wrapper.get('#content-conflict-confirm').element as HTMLButtonElement
    confirm.focus()
    expect(document.activeElement).toBe(confirm)

    await wrapper.setProps(changed)
    await flushPromises()

    expect(confirm.disabled).toBe(true)
    expect(wrapper.findAll('input:checked')).toHaveLength(0)
    expect(document.activeElement).toBe(wrapper.get('#content-conflict-close').element)
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('confirm')).toBeUndefined()
  },
)

test.each(['#content-conflict-confirm', '#conflict-local'])(
  'keeps focus in the dialog when busy disables %s', async selector => {
    const wrapper = mountAttached()
    await flushPromises()
    await wrapper.get('#conflict-local').setValue()
    const control = wrapper.get(selector).element as HTMLElement
    control.focus()

    await wrapper.setProps({ busy: true })
    await flushPromises()

    expect(control.matches(':disabled')).toBe(true)
    expect(document.activeElement).toBe(wrapper.get('#content-conflict-close').element)
    expect(wrapper.emitted('confirm')).toBeUndefined()
  },
)

test('snapshot and error announcements do not steal focus from an enabled control', async () => {
  const wrapper = mountAttached()
  await flushPromises()
  const radio = wrapper.get('#conflict-server').element as HTMLElement
  radio.focus()

  await wrapper.setProps({ serverVersion: 8, error: 'Máy chủ đã thay đổi' })
  await flushPromises()

  expect(document.activeElement).toBe(radio)
  await wrapper.setProps({ busy: true })
  wrapper.get('button').element.focus()
  await flushPromises()
  expect(document.activeElement).toBe(wrapper.get('button').element)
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

test('Story 7.9: a native close while busy or composing opens the dialog again', async () => {
  const wrapper = mountAttached()
  await wrapper.setProps({ busy: true })
  await closeNatively(wrapper)
  expect(wrapper.get('dialog').attributes('open')).toBeDefined()
  expect(wrapper.emitted('close')).toBeUndefined()

  await wrapper.setProps({ busy: false })
  await wrapper.get('dialog').trigger('keydown', { key: 'Escape', isComposing: true })
  await closeNatively(wrapper)
  expect(wrapper.get('dialog').attributes('open')).toBeDefined()
  expect(wrapper.emitted('close')).toBeUndefined()

  await wrapper.get('dialog').trigger('keyup', { key: 'Escape' })
  await closeNatively(wrapper)
  expect(wrapper.emitted('close')).toHaveLength(1)
})

test('focus recovery does not consume IME Escape or restore focus into a closed dialog', async () => {
  const trigger = document.createElement('button')
  document.body.append(trigger)
  trigger.focus()
  const wrapper = mountAttached()
  try {
    await flushPromises()
    await wrapper.get('#conflict-local').setValue()
    ;(wrapper.get('#content-conflict-confirm').element as HTMLButtonElement).focus()
    await wrapper.setProps({ serverVersion: 8 })
    await flushPromises()
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }))
    expect(wrapper.emitted('close')).toBeUndefined()

    await wrapper.get('#conflict-local').setValue()
    ;(wrapper.get('#content-conflict-confirm').element as HTMLButtonElement).focus()
    await wrapper.setProps({ open: false, busy: true })
    await flushPromises()
    expect(wrapper.get('dialog').attributes('open')).toBeUndefined()
    expect(document.activeElement).toBe(trigger)
  } finally {
    trigger.remove()
  }
})

import { onlineManager, QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ref, type Ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import NoteDeleteDialog from '../../components/NoteDeleteDialog.vue'
import { SEARCH_OPEN_REQUEST, type SearchOpenRequest } from '../../components/NoteSearchOverlay.vue'
import * as accountApi from '../../api/account'
import * as notebooksApi from '../../api/notebooks'
import { NotebookApiError, type Notebook } from '../../api/notebooks'
import * as notesApi from '../../api/notes'
import type { Note } from '../../api/notes'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import { useNoteDraftsStore } from '../../stores/noteDrafts'
import { EPOCH_CHANGED_MESSAGE, EPOCH_RESULT_DROPPED_MESSAGE, useSyncStore } from '../../stores/sync'
import NotesView from '../NotesView.vue'

let queryClient: QueryClient

const defaultNotebook: Notebook = {
  id: 'nb-default-1',
  name: 'Ghi chú nhanh',
  is_default: true,
  row_version: 1,
  note_count: 0,
  created_at: '2026-11-01T08:00:00Z',
  updated_at: '2026-11-01T08:00:00Z',
}

const regularNotebook: Notebook = {
  id: 'nb-reg-2',
  name: 'Dự án Alpha',
  is_default: false,
  row_version: 1,
  note_count: 0,
  created_at: '2026-11-02T08:00:00Z',
  updated_at: '2026-11-02T08:00:00Z',
}

beforeEach(() => {
  setActivePinia(createPinia())
  queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  })
  vi.restoreAllMocks()

  const auth = useAuthStore()
  auth.owner = { id: 1, name: 'NoteFlow Owner', email: 'owner@example.test' }
  auth.status = 'authenticated'
  auth.generation = 1

  const account = useAccountStore()
  account.context = {
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: '2026-11-14',
    week: { start_date: '2026-11-09', end_date: '2026-11-15' },
    account_revision: 1,
    data_epoch: 1,
    write_state: 'open',
  }
  account.status = 'ready'
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
  vi.spyOn(notesApi, 'getNotebookNotes').mockResolvedValue({ notes: [] })
  // The store keeps the lists of the view up to date.
  useNoteDraftsStore().setQueryClient(queryClient)
})

afterEach(() => {
  onlineManager.setOnline(true)
  useNoteDraftsStore().reset()
  vi.useRealTimers()
  delete (window as Partial<Window>).matchMedia
  document.body.innerHTML = ''
})

test('the default notebook renders first with the "Mặc định" label from is_default', async () => {
  const renamedDefault: Notebook = {
    id: 'nb-renamed-default',
    name: 'Vở Cá Nhân Đổi Tên',
    is_default: true,
    row_version: 2,
    note_count: 0,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-05T00:00:00Z',
  }
  const regularZ: Notebook = {
    id: 'nb-regular-z',
    name: 'A-First Alphabetical Regular',
    is_default: false,
    row_version: 1,
    note_count: 0,
    created_at: '2026-11-02T00:00:00Z',
    updated_at: '2026-11-02T00:00:00Z',
  }

  // Even if backend payload had regular notebook first
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [renamedDefault, regularZ],
  })

  const wrapper = mount(NotesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  const rows = wrapper.findAll('[data-testid="notebook-list"] > li')
  expect(rows.length).toBe(2)

  // Default notebook is first
  expect(rows[0]?.text()).toContain('Vở Cá Nhân Đổi Tên')
  const defaultBadge = rows[0]?.find('[data-testid="default-badge"]')
  expect(defaultBadge?.exists()).toBe(true)
  expect(defaultBadge?.text()).toBe('Mặc định')

  // Regular notebook is second and does NOT have default badge
  expect(rows[1]?.text()).toContain('A-First Alphabetical Regular')
  expect(rows[1]?.find('[data-testid="default-badge"]').exists()).toBe(false)
})

test('the list has one level', async () => {
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook, regularNotebook],
  })

  const wrapper = mount(NotesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  // Exactly one list element, no nested ul or ol
  const rootList = wrapper.find('[data-testid="notebook-list"]')
  expect(rootList.exists()).toBe(true)
  expect(rootList.findAll('ul').length).toBe(0)
  expect(rootList.findAll('ol').length).toBe(0)

  // Children are direct li items
  const items = rootList.findAll(':scope > li')
  expect(items.length).toBe(2)
})

test('create and rename send one command each and show the new name only after the acknowledgement', async () => {
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook],
  })

  let resolveCreate!: (res: notebooksApi.NotebookMutationResult) => void
  const createPromise = new Promise<notebooksApi.NotebookMutationResult>((resolve) => {
    resolveCreate = resolve
  })
  const createSpy = vi.spyOn(notebooksApi, 'createNotebook').mockReturnValue(createPromise)

  const wrapper = mount(NotesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  // 1. CREATE FLOW
  await wrapper.get('[data-testid="create-notebook-button"]').trigger('click')
  const createInput = wrapper.get('[data-testid="create-notebook-name-input"]')
  await createInput.setValue('Vở Dự Án Mới')

  // Submit create
  await wrapper.get('[data-testid="create-notebook-form"]').trigger('submit')

  // In-flight: new name not yet rendered in list
  expect(wrapper.get('[data-testid="notebook-list"]').text()).not.toContain('Vở Dự Án Mới')
  expect(createSpy).toHaveBeenCalledTimes(1)
  expect(createSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      name: 'Vở Dự Án Mới',
      data_epoch: 1,
    }),
  )

  // Repeat submit while in flight does not send a duplicate command
  await wrapper.get('[data-testid="create-notebook-form"]').trigger('submit')
  expect(createSpy).toHaveBeenCalledTimes(1)

  // Resolve acknowledgement
  const createdNotebook: Notebook = {
    id: 'nb-created-99',
    name: 'Vở Dự Án Mới',
    is_default: false,
    row_version: 1,
    note_count: 0,
    created_at: '2026-11-14T08:30:00Z',
    updated_at: '2026-11-14T08:30:00Z',
  }
  resolveCreate({
    notebook: createdNotebook,
    account_revision: 2,
    data_epoch: 1,
  })
  await flushPromises()

  // Now the new name appears in the list
  expect(wrapper.get('[data-testid="notebook-list"]').text()).toContain('Vở Dự Án Mới')
  expect(wrapper.find('[data-testid="create-notebook-form"]').exists()).toBe(false)

  // 2. RENAME FLOW
  let resolveRename!: (res: notebooksApi.NotebookMutationResult) => void
  const renamePromise = new Promise<notebooksApi.NotebookMutationResult>((resolve) => {
    resolveRename = resolve
  })
  const renameSpy = vi.spyOn(notebooksApi, 'renameNotebook').mockReturnValue(renamePromise)

  await wrapper.get(`[data-testid="rename-notebook-button-${createdNotebook.id}"]`).trigger('click')
  const renameInput = wrapper.get(`[data-testid="rename-notebook-name-input-${createdNotebook.id}"]`)
  await renameInput.setValue('Vở Dự Án Đổi Tên')

  // Submit rename
  await wrapper.get(`[data-testid="rename-notebook-form-${createdNotebook.id}"]`).trigger('submit')

  // In-flight: list still shows original name, not new name
  expect(wrapper.get(`[data-testid="notebook-name-${createdNotebook.id}"]`).text()).toBe('Vở Dự Án Mới')
  expect(renameSpy).toHaveBeenCalledTimes(1)
  expect(renameSpy).toHaveBeenCalledWith(
    createdNotebook.id,
    expect.objectContaining({
      name: 'Vở Dự Án Đổi Tên',
      base_version: 1,
      data_epoch: 1,
    }),
  )

  // Repeat submit while in flight does not send a duplicate command
  await wrapper.get(`[data-testid="rename-notebook-form-${createdNotebook.id}"]`).trigger('submit')
  expect(renameSpy).toHaveBeenCalledTimes(1)

  // Resolve acknowledgement
  resolveRename({
    notebook: { ...createdNotebook, name: 'Vở Dự Án Đổi Tên', row_version: 2 },
    account_revision: 3,
    data_epoch: 1,
  })
  await flushPromises()

  // Now updated name appears in the list
  expect(wrapper.get(`[data-testid="notebook-name-${createdNotebook.id}"]`).text()).toBe('Vở Dự Án Đổi Tên')
  expect(wrapper.find(`[data-testid="rename-notebook-form-${createdNotebook.id}"]`).exists()).toBe(false)
})

test('a field error keeps the typed name', async () => {
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook, regularNotebook],
  })

  const wrapper = mount(NotesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  // 1. Create field error retains typed input
  await wrapper.get('[data-testid="create-notebook-button"]').trigger('click')
  const createInput = wrapper.get<HTMLInputElement>('[data-testid="create-notebook-name-input"]')
  await createInput.setValue('   ')
  await wrapper.get('[data-testid="create-notebook-form"]').trigger('submit')

  expect(wrapper.get('[data-testid="create-notebook-error"]').text()).toContain('Tên cuốn vở không được để trống')
  expect(createInput.element.value).toBe('   ')

  // Over-length name
  const longName = 'A'.repeat(256)
  await createInput.setValue(longName)
  await wrapper.get('[data-testid="create-notebook-form"]').trigger('submit')
  expect(wrapper.get('[data-testid="create-notebook-error"]').text()).toContain('không được vượt quá 255 ký tự')
  expect(createInput.element.value).toBe(longName)

  // Server 422 validation error
  vi.spyOn(notebooksApi, 'createNotebook').mockRejectedValue(
    new NotebookApiError('Validation error', 422, undefined, {
      message: 'Validation error',
      errors: { name: ['Tên cuốn vở đã được sử dụng.'] },
    }),
  )
  await createInput.setValue('Tên Trùng Lặp')
  await wrapper.get('[data-testid="create-notebook-form"]').trigger('submit')
  await flushPromises()

  expect(wrapper.get('[data-testid="create-notebook-error"]').text()).toContain('Tên cuốn vở đã được sử dụng.')
  expect(createInput.element.value).toBe('Tên Trùng Lặp')

  // 2. Rename field error retains typed input
  await wrapper.get(`[data-testid="rename-notebook-button-${regularNotebook.id}"]`).trigger('click')
  const renameInput = wrapper.get<HTMLInputElement>(`[data-testid="rename-notebook-name-input-${regularNotebook.id}"]`)
  await renameInput.setValue('   ')
  await wrapper.get(`[data-testid="rename-notebook-form-${regularNotebook.id}"]`).trigger('submit')

  expect(wrapper.get(`[data-testid="rename-notebook-error-${regularNotebook.id}"]`).text()).toContain('Tên cuốn vở không được để trống')
  expect(renameInput.element.value).toBe('   ')
})

test('delete of the default or a non-empty notebook explains the reason without sending a request', async () => {
  const nonEmptyNotebook: Notebook = {
    id: 'nb-non-empty',
    name: 'Vở Có Ghi Chú',
    is_default: false,
    row_version: 1,
    note_count: 5,
    created_at: '2026-11-03T00:00:00Z',
    updated_at: '2026-11-03T00:00:00Z',
  }

  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook, nonEmptyNotebook],
  })
  const deleteSpy = vi.spyOn(notebooksApi, 'deleteNotebook')

  const wrapper = mount(NotesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  // 1. Attempt delete of default notebook
  await wrapper.get(`[data-testid="delete-notebook-button-${defaultNotebook.id}"]`).trigger('click')
  const defaultError = wrapper.get(`[data-testid="delete-error-${defaultNotebook.id}"]`)
  expect(defaultError.text()).toContain('Không thể xóa cuốn vở mặc định.')
  expect(deleteSpy).toHaveBeenCalledTimes(0)
  expect(wrapper.find('dialog[open]').exists()).toBe(false)

  // 2. Attempt delete of non-empty notebook
  await wrapper.get(`[data-testid="delete-notebook-button-${nonEmptyNotebook.id}"]`).trigger('click')
  const nonEmptyError = wrapper.get(`[data-testid="delete-error-${nonEmptyNotebook.id}"]`)
  expect(nonEmptyError.text()).toContain('Không thể xóa cuốn vở còn chứa ghi chú.')
  expect(deleteSpy).toHaveBeenCalledTimes(0)
  expect(wrapper.find('dialog[open]').exists()).toBe(false)
})

test('a server notebook_is_default or notebook_not_empty rejection is shown at the action', async () => {
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook, regularNotebook],
  })

  // Mock server returning notebook_not_empty rejection
  vi.spyOn(notebooksApi, 'deleteNotebook').mockRejectedValueOnce(
    new NotebookApiError('Cuốn vở vẫn còn ghi chú trên máy chủ.', 409, {
      code: 'notebook_not_empty',
      message: 'Cuốn vở vẫn còn ghi chú trên máy chủ.',
    }),
  )

  const wrapper = mount(NotesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  // Trigger delete on regular notebook and confirm
  await wrapper.get(`[data-testid="delete-notebook-button-${regularNotebook.id}"]`).trigger('click')
  await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
  await flushPromises()

  // Server error is shown at the action
  const errorEl = wrapper.get(`[data-testid="delete-error-${regularNotebook.id}"]`)
  expect(errorEl.text()).toContain('Không thể xóa cuốn vở còn chứa ghi chú.')

  // Mock server returning notebook_is_default rejection
  vi.spyOn(notebooksApi, 'deleteNotebook').mockRejectedValueOnce(
    new NotebookApiError('Cuốn vở mặc định không thể xóa.', 409, {
      code: 'notebook_is_default',
      message: 'Cuốn vở mặc định không thể xóa.',
    }),
  )

  await wrapper.get(`[data-testid="delete-notebook-button-${regularNotebook.id}"]`).trigger('click')
  await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
  await flushPromises()

  expect(wrapper.get(`[data-testid="delete-error-${regularNotebook.id}"]`).text()).toContain('Không thể xóa cuốn vở mặc định.')
})

test('the confirm dialog focuses Hủy', async () => {
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook, regularNotebook],
  })

  const wrapper = mount(NotesView, {
    attachTo: document.body,
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  await wrapper.get(`[data-testid="delete-notebook-button-${regularNotebook.id}"]`).trigger('click')
  await flushPromises()

  const cancelButton = wrapper.get('[data-testid="confirm-dialog-cancel"]')
  expect(document.activeElement).toBe(cancelButton.element)

  wrapper.unmount()
})

test('cancel keeps the notebook', async () => {
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook, regularNotebook],
  })
  const deleteSpy = vi.spyOn(notebooksApi, 'deleteNotebook')

  const wrapper = mount(NotesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  await wrapper.get(`[data-testid="delete-notebook-button-${regularNotebook.id}"]`).trigger('click')
  expect(wrapper.find('dialog[open]').exists()).toBe(true)

  await wrapper.get('[data-testid="confirm-dialog-cancel"]').trigger('click')
  await flushPromises()

  // Dialog closed, notebook retained, no API call
  expect(wrapper.find('dialog[open]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="notebook-list"]').text()).toContain('Dự án Alpha')
  expect(deleteSpy).toHaveBeenCalledTimes(0)
})

test('a confirmed delete moves selection and focus to the notebook above', async () => {
  const notebook3: Notebook = {
    id: 'nb-gamma-3',
    name: 'Dự án Gamma',
    is_default: false,
    row_version: 1,
    note_count: 0,
    created_at: '2026-11-04T00:00:00Z',
    updated_at: '2026-11-04T00:00:00Z',
  }

  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook, regularNotebook, notebook3],
  })
  vi.spyOn(notebooksApi, 'deleteNotebook').mockResolvedValue({
    deleted_notebook_id: notebook3.id,
    account_revision: 2,
    data_epoch: 1,
  })

  const wrapper = mount(NotesView, {
    attachTo: document.body,
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  // Select the 3rd notebook
  await wrapper.get(`[data-testid="notebook-item-${notebook3.id}"]`).trigger('click')
  expect(wrapper.get('[data-testid="selected-notebook-title"]').text()).toBe('Dự án Gamma')

  // Click delete on 3rd notebook and confirm
  await wrapper.get(`[data-testid="delete-notebook-button-${notebook3.id}"]`).trigger('click')
  await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
  await flushPromises()

  // Notebook 3 is removed
  expect(wrapper.find(`[data-testid="notebook-row-${notebook3.id}"]`).exists()).toBe(false)

  // Selection moved to the notebook above (notebook 2: "Dự án Alpha")
  expect(wrapper.get('[data-testid="selected-notebook-title"]').text()).toBe('Dự án Alpha')

  // Focus moved to the notebook above
  const notebookAboveButton = wrapper.get(`[data-testid="notebook-item-${regularNotebook.id}"]`)
  expect(document.activeElement).toBe(notebookAboveButton.element)

  // Now delete regularNotebook (at index 1)
  vi.spyOn(notebooksApi, 'deleteNotebook').mockResolvedValueOnce({
    deleted_notebook_id: regularNotebook.id,
    account_revision: 3,
    data_epoch: 1,
  })

  await wrapper.get(`[data-testid="delete-notebook-button-${regularNotebook.id}"]`).trigger('click')
  await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
  await flushPromises()

  // Selection and focus move to defaultNotebook (at index 0, the notebook above)
  expect(wrapper.get('[data-testid="selected-notebook-title"]').text()).toBe('Ghi chú nhanh')
  const defaultButton = wrapper.get(`[data-testid="notebook-item-${defaultNotebook.id}"]`)
  expect(document.activeElement).toBe(defaultButton.element)

  wrapper.unmount()
})

test.each([
  ['create', true], ['rename', true], ['delete', true],
  ['create', false], ['rename', false], ['delete', false],
] as const)('a late notebook %s acknowledgement is dropped (same session: %s)', async (action, sameSession) => {
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({ notebooks: [defaultNotebook, regularNotebook] })
  const changed: Notebook = { ...regularNotebook, name: 'Tên của chu kỳ cũ', row_version: 2 }
  let settle!: () => void
  const create = vi.spyOn(notebooksApi, 'createNotebook').mockReturnValue(new Promise((resolve) => {
    if (action === 'create') settle = () => resolve({ notebook: { ...changed, id: 'nb-old-epoch' }, account_revision: 9, data_epoch: 1 })
  }))
  const rename = vi.spyOn(notebooksApi, 'renameNotebook').mockReturnValue(new Promise((resolve) => {
    if (action === 'rename') settle = () => resolve({ notebook: changed, account_revision: 9, data_epoch: 1 })
  }))
  const remove = vi.spyOn(notebooksApi, 'deleteNotebook').mockReturnValue(new Promise((resolve) => {
    if (action === 'delete') settle = () => resolve({ deleted_notebook_id: regularNotebook.id, account_revision: 9, data_epoch: 1 })
  }))
  const wrapper = mount(NotesView, { global: { plugins: [[VueQueryPlugin, { queryClient }]] } })
  await flushPromises()
  const id = regularNotebook.id
  await wrapper.get(`[data-testid="notebook-item-${id}"]`).trigger('click')

  if (action === 'create') {
    await wrapper.get('[data-testid="create-notebook-button"]').trigger('click')
    await wrapper.get('[data-testid="create-notebook-name-input"]').setValue(changed.name)
  } else if (action === 'rename') {
    await wrapper.get(`[data-testid="rename-notebook-button-${id}"]`).trigger('click')
    await wrapper.get(`[data-testid="rename-notebook-name-input-${id}"]`).setValue(changed.name)
  }
  const send = async () => {
    if (action === 'create') await wrapper.get('[data-testid="create-notebook-form"]').trigger('submit')
    else if (action === 'rename') await wrapper.get(`[data-testid="rename-notebook-form-${id}"]`).trigger('submit')
    else {
      await wrapper.get(`[data-testid="delete-notebook-button-${id}"]`).trigger('click')
      await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
    }
    await flushPromises()
  }
  await send()

  // A restore, or another session, replaced the data while the answer was on its way.
  if (sameSession) useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
  else useAuthStore().generation = 2
  const restored = { notebooks: [defaultNotebook, { ...regularNotebook, name: 'Bản khôi phục', row_version: 5 }] }
  queryClient.setQueryData(['notebooks'], restored)
  await flushPromises()
  settle()
  await flushPromises()

  expect(queryClient.getQueryData(['notebooks'])).toEqual(restored)
  expect(wrapper.get('[data-testid="selected-notebook-title"]').text()).toBe('Bản khôi phục')
  expect(wrapper.text().includes(EPOCH_RESULT_DROPPED_MESSAGE)).toBe(sameSession)

  // Nothing is left saving. A form of the replaced data is never sent into the restored data; one opened again is.
  await send()
  const refused = sameSession && action !== 'delete'
  expect({ create, rename, delete: remove }[action]).toHaveBeenCalledTimes(refused ? 1 : 2)
  expect(wrapper.text().includes(EPOCH_CHANGED_MESSAGE)).toBe(refused)
  if (refused) {
    const suffix = action === 'rename' ? `-${id}` : ''
    await wrapper.get(`[data-testid="${action}-notebook-cancel${suffix}"]`).trigger('click')
    await wrapper.get(`[data-testid="${action}-notebook-button${suffix}"]`).trigger('click')
    await wrapper.get(`[data-testid="${action}-notebook-name-input${suffix}"]`).setValue(changed.name)
    await send()
  }
  expect({ create, rename, delete: remove }[action]).toHaveBeenCalledTimes(2)
  wrapper.unmount()
})

test('a dropped delete is reported even when the restored data no longer has the notebook', async () => {
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({ notebooks: [defaultNotebook, regularNotebook] })
  let settle!: () => void
  vi.spyOn(notebooksApi, 'deleteNotebook').mockReturnValue(new Promise((resolve) => {
    settle = () => resolve({ deleted_notebook_id: regularNotebook.id, account_revision: 9, data_epoch: 1 })
  }))
  const wrapper = mount(NotesView, { global: { plugins: [[VueQueryPlugin, { queryClient }]] } })
  await flushPromises()
  await wrapper.get(`[data-testid="delete-notebook-button-${regularNotebook.id}"]`).trigger('click')
  await wrapper.get('[data-testid="confirm-dialog-confirm"]').trigger('click')
  await flushPromises()

  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
  queryClient.setQueryData(['notebooks'], { notebooks: [defaultNotebook] })
  settle()
  await flushPromises()

  expect(wrapper.get('[data-testid="dropped-result-notice"]').text()).toContain(EPOCH_RESULT_DROPPED_MESSAGE)
  await wrapper.get('[data-testid="dropped-result-notice-dismiss"]').trigger('click')
  expect(wrapper.find('[data-testid="dropped-result-notice"]').exists()).toBe(false)
  wrapper.unmount()
})

test('a load error shows retry instead of the empty state', async () => {
  const getSpy = vi.spyOn(notebooksApi, 'getNotebooks').mockRejectedValue(new Error('Network failure'))

  const wrapper = mount(NotesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  // Error state and retry button exist
  const errorContainer = wrapper.get('[data-testid="notebooks-load-error"]')
  expect(errorContainer.text()).toContain('Không thể tải danh sách cuốn vở.')
  const retryButton = wrapper.get('[data-testid="retry-load-button"]')
  expect(retryButton.text()).toBe('Thử lại')

  // Empty state does NOT exist on load error
  expect(wrapper.find('[data-testid="notebooks-empty"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="notebook-notes-empty"]').exists()).toBe(false)

  // Retry triggers refetch
  getSpy.mockResolvedValueOnce({ notebooks: [defaultNotebook] })
  await retryButton.trigger('click')
  await flushPromises()

  expect(wrapper.find('[data-testid="notebooks-load-error"]').exists()).toBe(false)
  expect(wrapper.get('[data-testid="notebook-list"]').text()).toContain('Ghi chú nhanh')
})

test('"+ Ghi chú mới" opens an empty editor in the selected notebook with focus in the body', async () => {
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook, regularNotebook],
  })
  vi.spyOn(notesApi, 'getNotebookNotes').mockResolvedValue({ notes: [] })

  const wrapper = mount(NotesView, {
    attachTo: document.body,
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  // Select the regular notebook
  await wrapper.get(`[data-testid="notebook-item-${regularNotebook.id}"]`).trigger('click')
  await flushPromises()

  // Click "+ Ghi chú mới"
  const createNoteButton = wrapper.get('[data-testid="create-note-button"]')
  expect(createNoteButton.text()).toContain('+ Ghi chú mới')
  await createNoteButton.trigger('click')
  await flushPromises()

  // Empty editor is open in the selected notebook
  expect(wrapper.get('[data-testid="editor-notebook-name"]').text()).toBe('Dự án Alpha')
  const titleInput = wrapper.get<HTMLInputElement>('[data-testid="note-title-input"]')
  const bodyInput = wrapper.get<HTMLTextAreaElement>('[data-testid="note-body-input"]')
  expect(titleInput.element.value).toBe('')
  expect(bodyInput.element.value).toBe('')

  // Focus is in the body
  expect(document.activeElement).toBe(bodyInput.element)

  wrapper.unmount()
})

test('the first typing pause with content sends exactly one create and later pauses send updates with the latest base_version, and "Đã lưu" appears only after acknowledgement', async () => {
  vi.useFakeTimers()
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook],
  })
  vi.spyOn(notesApi, 'getNotebookNotes').mockResolvedValue({ notes: [] })

  let resolveCreate!: (res: notesApi.NoteMutationResult) => void
  const createPromise = new Promise<notesApi.NoteMutationResult>((resolve) => {
    resolveCreate = resolve
  })
  const createSpy = vi.spyOn(notesApi, 'createNote').mockReturnValue(createPromise)

  let resolveUpdate!: (res: notesApi.NoteMutationResult) => void
  const updatePromise = new Promise<notesApi.NoteMutationResult>((resolve) => {
    resolveUpdate = resolve
  })
  const updateSpy = vi.spyOn(notesApi, 'updateNote').mockReturnValue(updatePromise)

  const wrapper = mount(NotesView, {
    attachTo: document.body,
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  // Open new note
  await wrapper.get('[data-testid="create-note-button"]').trigger('click')
  await flushPromises()

  const bodyInput = wrapper.get('[data-testid="note-body-input"]')
  await bodyInput.setValue('Nội dung ghi chú đầu tiên')

  // Before typing pause, no create sent yet, and the text is labelled unsaved
  expect(createSpy).toHaveBeenCalledTimes(0)
  expect(wrapper.get('[data-testid="note-save-status"]').text()).toBe('Chưa lưu')

  // Nothing is sent before the 800 ms pause
  vi.advanceTimersByTime(799)
  await flushPromises()
  expect(createSpy).toHaveBeenCalledTimes(0)
  vi.advanceTimersByTime(1)
  await flushPromises()

  // Exactly one create command sent
  expect(createSpy).toHaveBeenCalledTimes(1)
  expect(createSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      notebook_id: defaultNotebook.id,
      body: 'Nội dung ghi chú đầu tiên',
      title: '',
    }),
  )

  // In-flight: "Đang lưu…" is shown, "Đã lưu" is NOT shown
  expect(wrapper.get('[data-testid="note-save-status"]').text()).toBe('Đang lưu…')

  // Resolve create acknowledgement
  const createdNote: Note = {
    id: 'note-uuid-1',
    notebook_id: defaultNotebook.id,
    title: '',
    body: 'Nội dung ghi chú đầu tiên',
    label: 'Nội dung ghi chú đầu tiên',
    row_version: 1,
    content_version: 1,
    membership_version: 1,
    created_at: '2026-11-14T09:00:00Z',
    updated_at: '2026-11-14T09:00:00Z',
  }
  resolveCreate({
    note: createdNote,
    account_revision: 2,
    data_epoch: 1,
  })
  await flushPromises()

  // "Đã lưu" appears ONLY AFTER acknowledgement
  expect(wrapper.get('[data-testid="note-save-status"]').text()).toBe('Đã lưu')

  // Later typing pause: update body
  await bodyInput.setValue('Nội dung ghi chú đã được chỉnh sửa')
  // Immediate typing replaces "Đã lưu" with "Chưa lưu"
  expect(wrapper.get('[data-testid="note-save-status"]').text()).toBe('Chưa lưu')

  vi.advanceTimersByTime(800)
  await flushPromises()

  // Exactly one update command sent with the latest base_version (1)
  expect(updateSpy).toHaveBeenCalledTimes(1)
  expect(updateSpy).toHaveBeenCalledWith(
    'note-uuid-1',
    expect.objectContaining({
      base_version: 1,
      body: 'Nội dung ghi chú đã được chỉnh sửa',
      title: '',
    }),
  )
  expect(wrapper.get('[data-testid="note-save-status"]').text()).toBe('Đang lưu…')

  // Resolve update acknowledgement
  const updatedNote: Note = {
    ...createdNote,
    body: 'Nội dung ghi chú đã được chỉnh sửa',
    label: 'Nội dung ghi chú đã được chỉnh sửa',
    row_version: 2,
  }
  resolveUpdate({
    note: updatedNote,
    account_revision: 3,
    data_epoch: 1,
  })
  await flushPromises()

  // "Đã lưu" appears after update acknowledgement
  expect(wrapper.get('[data-testid="note-save-status"]').text()).toBe('Đã lưu')

  vi.useRealTimers()
  wrapper.unmount()
})

test('a failed save keeps the text and shows an error', async () => {
  vi.useFakeTimers()
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook],
  })
  vi.spyOn(notesApi, 'getNotebookNotes').mockResolvedValue({ notes: [] })
  vi.spyOn(notesApi, 'createNote').mockRejectedValue(new Error('Máy chủ đang bận, vui lòng thử lại.'))

  const wrapper = mount(NotesView, {
    attachTo: document.body,
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  await wrapper.get('[data-testid="create-note-button"]').trigger('click')
  await flushPromises()

  const titleInput = wrapper.get<HTMLInputElement>('[data-testid="note-title-input"]')
  const bodyInput = wrapper.get<HTMLTextAreaElement>('[data-testid="note-body-input"]')

  await titleInput.setValue('Tiêu đề cần giữ')
  await bodyInput.setValue('Nội dung cần giữ không được mất')

  // Advance timers
  vi.advanceTimersByTime(800)
  await flushPromises()

  // Error is shown: the outcome is unknown, so the draft is kept for a retry
  const errorEl = wrapper.get('[data-testid="note-save-error"]')
  expect(errorEl.text()).toContain('Chưa xác định được kết quả lưu.')

  // The failed text is still unsaved, never "Đã lưu"
  expect(wrapper.get('[data-testid="note-save-status"]').text()).toBe('Chưa lưu')

  // Text is preserved exactly
  expect(titleInput.element.value).toBe('Tiêu đề cần giữ')
  expect(bodyInput.element.value).toBe('Nội dung cần giữ không được mất')

  vi.useRealTimers()
  wrapper.unmount()
})

test('a brand-new editor that never had text sends no request when left', async () => {
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook, regularNotebook],
  })
  vi.spyOn(notesApi, 'getNotebookNotes').mockResolvedValue({ notes: [] })
  const createSpy = vi.spyOn(notesApi, 'createNote')
  const updateSpy = vi.spyOn(notesApi, 'updateNote')

  const wrapper = mount(NotesView, {
    attachTo: document.body,
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  // Open brand-new editor
  await wrapper.get('[data-testid="create-note-button"]').trigger('click')
  await flushPromises()

  expect(wrapper.find('[data-testid="note-body-input"]').exists()).toBe(true)

  // Leave by selecting another notebook without ever typing text
  await wrapper.get(`[data-testid="notebook-item-${regularNotebook.id}"]`).trigger('click')
  await flushPromises()

  // No create or update requests sent
  expect(createSpy).not.toHaveBeenCalled()
  expect(updateSpy).not.toHaveBeenCalled()

  wrapper.unmount()
})

test('switching note with a pending change opens the next note at once and saves in the background', async () => {
  const note1: Note = {
    id: 'note-uuid-1',
    notebook_id: defaultNotebook.id,
    title: 'Note 1',
    body: 'Nội dung note 1',
    label: 'Note 1',
    row_version: 1,
    content_version: 1,
    membership_version: 1,
    created_at: '2026-11-14T09:00:00Z',
    updated_at: '2026-11-14T09:00:00Z',
  }
  const note2: Note = {
    id: 'note-uuid-2',
    notebook_id: defaultNotebook.id,
    title: 'Note 2',
    body: 'Nội dung note 2',
    label: 'Note 2',
    row_version: 1,
    content_version: 1,
    membership_version: 1,
    created_at: '2026-11-14T08:00:00Z',
    updated_at: '2026-11-14T08:00:00Z',
  }

  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook],
  })
  vi.spyOn(notesApi, 'getNotebookNotes').mockResolvedValue({
    notes: [note1, note2],
  })

  let resolveUpdate!: (res: notesApi.NoteMutationResult) => void
  const updateSpy = vi.spyOn(notesApi, 'updateNote').mockImplementation(
    () =>
      new Promise<notesApi.NoteMutationResult>((resolve) => {
        resolveUpdate = resolve
      }),
  )

  const wrapper = mount(NotesView, {
    attachTo: document.body,
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  // Select note 1 (which is selected by default as first note)
  expect(wrapper.get<HTMLInputElement>('[data-testid="note-title-input"]').element.value).toBe('Note 1')

  // User edits note 1 without waiting for pause
  const titleInput = wrapper.get<HTMLInputElement>('[data-testid="note-title-input"]')
  await titleInput.setValue('Note 1 Edited')
  await titleInput.trigger('input')

  // User clicks note 2 immediately with pending changes
  const note2Item = wrapper.get(`[data-testid="note-item-${note2.id}"]`)
  const clickPromise = note2Item.trigger('click')

  await clickPromise

  // Note 2 is open at once, before the save of note 1 has returned
  const openTitle = wrapper.get<HTMLInputElement>('[data-testid="note-title-input"]')
  expect(openTitle.element.value).toBe('Note 2')
  await flushPromises()
  expect(updateSpy).toHaveBeenCalledTimes(1)
  expect(updateSpy).toHaveBeenCalledWith(
    note1.id,
    expect.objectContaining({
      title: 'Note 1 Edited',
      base_version: 1,
    }),
  )
  expect(wrapper.get(`[data-testid="note-mark-${note1.id}"]`).text()).toBe('Chưa lưu')

  const bodyElement = wrapper.get<HTMLTextAreaElement>('[data-testid="note-body-input"]').element
  bodyElement.focus()
  bodyElement.setSelectionRange(2, 5)

  // Acknowledgement of note 1 arrives while note 2 is open
  resolveUpdate({
    note: { ...note1, title: 'Note 1 Edited', label: 'Note 1 Edited', row_version: 2 },
    account_revision: 2,
    data_epoch: 1,
  })

  // Only note 1's row changes; note 2 keeps its text, focus and caret
  await vi.waitFor(() => {
    expect(wrapper.get(`[data-testid="note-label-${note1.id}"]`).text()).toBe('Note 1 Edited')
  })
  expect(wrapper.find(`[data-testid="note-mark-${note1.id}"]`).exists()).toBe(false)
  expect(openTitle.element.value).toBe('Note 2')
  expect(bodyElement.value).toBe('Nội dung note 2')
  expect(document.activeElement).toBe(bodyElement)
  expect([bodyElement.selectionStart, bodyElement.selectionEnd]).toEqual([2, 5])

  // Returning to note 1 shows its latest text
  await wrapper.get(`[data-testid="note-item-${note1.id}"]`).trigger('click')
  await flushPromises()
  expect(openTitle.element.value).toBe('Note 1 Edited')

  wrapper.unmount()
})

test('the note list shows the server label and a short excerpt ordered by most recent update', async () => {
  const noteRecent: Note = {
    id: 'note-uuid-recent',
    notebook_id: defaultNotebook.id,
    title: '',
    body: 'First body line used as label\nSecond line excerpt information here',
    label: 'First body line used as label',
    row_version: 1,
    content_version: 1,
    membership_version: 1,
    created_at: '2026-11-14T10:00:00Z',
    updated_at: '2026-11-14T10:00:00Z',
  }
  const noteOlder: Note = {
    id: 'note-uuid-older',
    notebook_id: defaultNotebook.id,
    title: 'Older Note Title',
    body: 'Older note description body excerpt',
    label: 'Older Note Title',
    row_version: 1,
    content_version: 1,
    membership_version: 1,
    created_at: '2026-11-14T08:00:00Z',
    updated_at: '2026-11-14T08:00:00Z',
  }

  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook],
  })
  vi.spyOn(notesApi, 'getNotebookNotes').mockResolvedValue({
    notes: [noteRecent, noteOlder],
  })

  const wrapper = mount(NotesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  const listItems = wrapper.findAll('[data-testid="note-list"] > li')
  expect(listItems.length).toBe(2)

  // First item is most recent
  expect(listItems[0]?.get(`[data-testid="note-label-${noteRecent.id}"]`).text()).toBe('First body line used as label')
  expect(listItems[0]?.get(`[data-testid="note-excerpt-${noteRecent.id}"]`).text()).toContain('First body line')

  // Second item is older
  expect(listItems[1]?.get(`[data-testid="note-label-${noteOlder.id}"]`).text()).toBe('Older Note Title')
  expect(listItems[1]?.get(`[data-testid="note-excerpt-${noteOlder.id}"]`).text()).toContain('Older note description')
})

test('a note list load error shows retry instead of the empty state', async () => {
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook],
  })
  const notesSpy = vi.spyOn(notesApi, 'getNotebookNotes').mockRejectedValue(new Error('Lỗi kết nối máy chủ ghi chú.'))

  const wrapper = mount(NotesView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  // Error state and retry button exist
  const errorContainer = wrapper.get('[data-testid="notes-load-error"]')
  expect(errorContainer.text()).toContain('Không thể tải danh sách ghi chú.')
  const retryButton = wrapper.get('[data-testid="retry-load-notes-button"]')
  expect(retryButton.text()).toBe('Thử lại')

  // Empty state does NOT exist on note load error
  expect(wrapper.find('[data-testid="notebook-notes-empty"]').exists()).toBe(false)

  // Clicking retry refetches notes
  notesSpy.mockResolvedValueOnce({ notes: [] })
  await retryButton.trigger('click')
  await flushPromises()

  expect(wrapper.find('[data-testid="notes-load-error"]').exists()).toBe(false)
  expect(wrapper.find('[data-testid="notebook-notes-empty"]').exists()).toBe(true)
})

test('regression F-42B-1: switching while a create is in flight opens the next note at once and records the created note without a duplicate create', async () => {
  vi.useFakeTimers()
  try {
    const existingNote: Note = {
      id: 'existing-note-1',
      notebook_id: defaultNotebook.id,
      title: 'Existing Note',
      body: 'Existing Body',
      label: 'Existing Note',
      row_version: 1,
      content_version: 1,
      membership_version: 1,
      created_at: '2026-11-14T08:00:00Z',
      updated_at: '2026-11-14T08:00:00Z',
    }

    vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
      notebooks: [defaultNotebook],
    })
    vi.spyOn(notesApi, 'getNotebookNotes').mockResolvedValue({
      notes: [existingNote],
    })

    let resolveCreate!: (res: notesApi.NoteMutationResult) => void
    const createSpy = vi.spyOn(notesApi, 'createNote').mockImplementation(
      () =>
        new Promise<notesApi.NoteMutationResult>((resolve) => {
          resolveCreate = resolve
        }),
    )
    const updateSpy = vi.spyOn(notesApi, 'updateNote').mockResolvedValue({
      note: { ...existingNote, row_version: 2 },
      account_revision: 2,
      data_epoch: 1,
    })

    const wrapper = mount(NotesView, {
      attachTo: document.body,
      global: {
        plugins: [[VueQueryPlugin, { queryClient }]],
      },
    })
    await flushPromises()

    // Click "Ghi chú mới"
    const newNoteButton = wrapper.get('[data-testid="create-note-button"]')
    await newNoteButton.trigger('click')
    await flushPromises()

    // Type text into brand-new note
    const titleInput = wrapper.get<HTMLInputElement>('[data-testid="note-title-input"]')
    await titleInput.setValue('Brand New Note')
    await titleInput.trigger('input')

    // Advance timers so the 800 ms pause fires the save
    await vi.advanceTimersByTimeAsync(800)

    // createNote is now in flight (called exactly 1 time)
    expect(createSpy).toHaveBeenCalledTimes(1)
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Brand New Note',
      }),
    )

    // While createNote is in flight, user clicks on existingNote to switch
    const existingNoteItem = wrapper.get(`[data-testid="note-item-${existingNote.id}"]`)
    const switchPromise = existingNoteItem.trigger('click')

    await vi.advanceTimersByTimeAsync(50)

    // The existing note is open although the create has not returned
    expect(wrapper.get<HTMLInputElement>('[data-testid="note-title-input"]').element.value).toBe('Existing Note')
    expect(wrapper.get('[data-testid="pending-note-row"]').text()).toContain('Brand New Note')
    expect(createSpy).toHaveBeenCalledTimes(1)
    expect(updateSpy).toHaveBeenCalledTimes(0)

    // Resolve the in-flight createNote
    const createdNote: Note = {
      id: 'created-note-uuid',
      notebook_id: defaultNotebook.id,
      title: 'Brand New Note',
      body: '',
      label: 'Brand New Note',
      row_version: 1,
      content_version: 1,
      membership_version: 1,
      created_at: '2026-11-14T09:00:00Z',
      updated_at: '2026-11-14T09:00:00Z',
    }
    resolveCreate({
      note: createdNote,
      account_revision: 2,
      data_epoch: 1,
    })

    await switchPromise
    await vi.advanceTimersByTimeAsync(50)

    // Still exactly 1 create call, and the created note is listed
    expect(createSpy).toHaveBeenCalledTimes(1)
    expect(wrapper.find(`[data-testid="note-item-${createdNote.id}"]`).exists()).toBe(true)
    expect(wrapper.find('[data-testid="pending-note-row"]').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('[data-testid="note-title-input"]').element.value).toBe('Existing Note')

    wrapper.unmount()
  } finally {
    vi.useRealTimers()
  }
})

test('regression F-42B-2: a failed save of a note that was left is marked and announced, and keeps the typed text', async () => {
  const note1: Note = {
    id: 'note-failing-1',
    notebook_id: defaultNotebook.id,
    title: 'Note 1 Original',
    body: 'Body 1 Original',
    label: 'Note 1 Original',
    row_version: 1,
    content_version: 1,
    membership_version: 1,
    created_at: '2026-11-14T09:00:00Z',
    updated_at: '2026-11-14T09:00:00Z',
  }
  const note2: Note = {
    id: 'note-failing-2',
    notebook_id: defaultNotebook.id,
    title: 'Note 2 Original',
    body: 'Body 2 Original',
    label: 'Note 2 Original',
    row_version: 1,
    content_version: 1,
    membership_version: 1,
    created_at: '2026-11-14T08:00:00Z',
    updated_at: '2026-11-14T08:00:00Z',
  }

  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook],
  })
  vi.spyOn(notesApi, 'getNotebookNotes').mockResolvedValue({
    notes: [note1, note2],
  })

  // updateNote fails with a network/server error
  const updateSpy = vi.spyOn(notesApi, 'updateNote').mockRejectedValue(new Error('Máy chủ đang bận, không thể lưu ghi chú.'))

  const wrapper = mount(NotesView, {
    attachTo: document.body,
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
    },
  })
  await flushPromises()

  // Initially note 1 is selected
  const titleInput = wrapper.get<HTMLInputElement>('[data-testid="note-title-input"]')
  expect(titleInput.element.value).toBe('Note 1 Original')

  // User edits note 1
  await titleInput.setValue('Note 1 Unsaved Changes')
  await titleInput.trigger('input')

  // User attempts to switch to note 2
  const note2Item = wrapper.get(`[data-testid="note-item-${note2.id}"]`)
  await note2Item.trigger('click')
  await flushPromises()

  // Verify updateNote was attempted
  expect(updateSpy).toHaveBeenCalledTimes(1)

  // Note 2 is open and shows no error of note 1
  expect(wrapper.get<HTMLInputElement>('[data-testid="note-title-input"]').element.value).toBe('Note 2 Original')
  expect(wrapper.find('[data-testid="note-save-error"]').exists()).toBe(false)

  // Note 1 is marked in the list and its failure is announced in a live region
  expect(wrapper.get(`[data-testid="note-mark-${note1.id}"]`).text()).toBe('Lỗi lưu')
  const announcement = wrapper.get('[data-testid="note-save-announcement"]')
  expect(announcement.attributes('aria-live')).toBe('polite')
  expect(announcement.text()).toContain('Note 1 Unsaved Changes')

  // Returning to note 1 shows the typed text with the error
  await wrapper.get(`[data-testid="note-item-${note1.id}"]`).trigger('click')
  await flushPromises()
  expect(wrapper.get<HTMLInputElement>('[data-testid="note-title-input"]').element.value).toBe('Note 1 Unsaved Changes')
  expect(wrapper.get('[data-testid="note-save-error"]').text()).toContain('Chưa xác định được kết quả lưu.')
  expect(wrapper.get('[data-testid="note-save-announcement"]').text()).toBe('')

  wrapper.unmount()
})

test('mounting with ?new=1 consumes query once, preserves typed body after save, and sends updateNote on subsequent edit (F-42B-3)', async () => {
  vi.useFakeTimers()
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({
    notebooks: [defaultNotebook, regularNotebook],
  })
  vi.spyOn(notesApi, 'getNotebookNotes').mockResolvedValue({ notes: [] })

  let resolveCreate!: (res: notesApi.NoteMutationResult) => void
  const createPromise = new Promise<notesApi.NoteMutationResult>((resolve) => {
    resolveCreate = resolve
  })
  const createSpy = vi.spyOn(notesApi, 'createNote').mockReturnValue(createPromise)

  let resolveUpdate!: (res: notesApi.NoteMutationResult) => void
  const updatePromise = new Promise<notesApi.NoteMutationResult>((resolve) => {
    resolveUpdate = resolve
  })
  const updateSpy = vi.spyOn(notesApi, 'updateNote').mockReturnValue(updatePromise)

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/notes', component: NotesView }],
  })
  await router.push('/notes?new=1')

  const wrapper = mount(NotesView, {
    attachTo: document.body,
    global: {
      plugins: [[VueQueryPlugin, { queryClient }], router],
    },
  })
  await flushPromises()

  // The route query ?new=1 is cleared upon consuming
  expect(router.currentRoute.value.path).toBe('/notes')
  expect(router.currentRoute.value.query.new).toBeUndefined()

  // Default notebook is selected and new editor is open with focused body
  expect(wrapper.get('[data-testid="selected-notebook-title"]').text()).toBe('Ghi chú nhanh')
  const bodyInput = wrapper.get<HTMLTextAreaElement>('[data-testid="note-body-input"]')
  expect(bodyInput.element).toBeDefined()
  expect(document.activeElement).toBe(bodyInput.element)

  // Type body content into new note
  await bodyInput.setValue('Nội dung ghi chú đầu tiên từ Today')

  // Advance timers past typing pause debounce
  vi.advanceTimersByTime(800)
  await flushPromises()

  // Exactly one createNote sent
  expect(createSpy).toHaveBeenCalledTimes(1)
  expect(createSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      notebook_id: defaultNotebook.id,
      body: 'Nội dung ghi chú đầu tiên từ Today',
      title: '',
    }),
  )
  expect(wrapper.get('[data-testid="note-save-status"]').text()).toBe('Đang lưu…')

  // Resolve create acknowledgement
  const createdNote: Note = {
    id: 'note-uuid-new-1',
    notebook_id: defaultNotebook.id,
    title: '',
    body: 'Nội dung ghi chú đầu tiên từ Today',
    label: 'Nội dung ghi chú đầu tiên từ Today',
    row_version: 1,
    content_version: 1,
    membership_version: 1,
    created_at: '2026-11-14T09:00:00Z',
    updated_at: '2026-11-14T09:00:00Z',
  }
  resolveCreate({
    note: createdNote,
    account_revision: 2,
    data_epoch: 1,
  })
  await flushPromises()

  // "Đã lưu" appears
  expect(wrapper.get('[data-testid="note-save-status"]').text()).toBe('Đã lưu')

  // Regression assertion for F-42B-3: editor still shows the typed body bound to created note
  expect(bodyInput.element.value).toBe('Nội dung ghi chú đầu tiên từ Today')
  expect(router.currentRoute.value.query.new).toBeUndefined()

  // Later edit: type additional content
  await bodyInput.setValue('Nội dung ghi chú đầu tiên từ Today - cập nhật')
  vi.advanceTimersByTime(800)
  await flushPromises()

  // Sends updateNote with created row_version (1), NOT a second createNote
  expect(createSpy).toHaveBeenCalledTimes(1)
  expect(updateSpy).toHaveBeenCalledTimes(1)
  expect(updateSpy).toHaveBeenCalledWith(
    'note-uuid-new-1',
    expect.objectContaining({
      base_version: 1,
      body: 'Nội dung ghi chú đầu tiên từ Today - cập nhật',
      title: '',
    }),
  )

  const updatedNote: Note = {
    ...createdNote,
    body: 'Nội dung ghi chú đầu tiên từ Today - cập nhật',
    label: 'Nội dung ghi chú đầu tiên từ Today - cập nhật',
    row_version: 2,
  }
  resolveUpdate({
    note: updatedNote,
    account_revision: 3,
    data_epoch: 1,
  })
  await flushPromises()

  expect(wrapper.get('[data-testid="note-save-status"]').text()).toBe('Đã lưu')
  expect(bodyInput.element.value).toBe('Nội dung ghi chú đầu tiên từ Today - cập nhật')

  vi.useRealTimers()
  wrapper.unmount()
})

const serverNote = (id: string, title: string, body: string, rowVersion = 1): Note => ({
  id,
  notebook_id: defaultNotebook.id,
  title,
  body,
  label: title,
  row_version: rowVersion,
  content_version: rowVersion,
  membership_version: 1,
  created_at: '2026-11-14T09:00:00Z',
  updated_at: '2026-11-14T09:00:00Z',
})
const noteA = serverNote('note-a', 'Ghi chú A', 'Nội dung của ghi chú A')
const noteB = serverNote('note-b', 'Ghi chú B', 'Nội dung của ghi chú B')

function mockViewport(narrow: boolean) {
  let listener: ((event: MediaQueryListEvent) => void) | undefined
  const media = {
    matches: narrow,
    addEventListener: (_type: string, next: (event: MediaQueryListEvent) => void) => {
      listener = next
    },
    removeEventListener: () => {},
  }
  window.matchMedia = () => media as unknown as MediaQueryList
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  return {
    async resize(next: boolean) {
      media.matches = next
      listener?.({ matches: next } as MediaQueryListEvent)
      await flushPromises()
    },
  }
}

async function mountWorkspace(url = '/notes', provide: Record<symbol, unknown> = {}) {
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({ notebooks: [defaultNotebook, regularNotebook] })
  vi.spyOn(notesApi, 'getNotebookNotes').mockImplementation(async (notebookId) => ({
    notes: notebookId === defaultNotebook.id ? [noteA, noteB] : [],
  }))
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/notes', component: NotesView },
      { path: '/today', component: { template: '<div />' } },
    ],
  })
  await router.push(url)
  const wrapper = mount(NotesView, {
    attachTo: document.body,
    global: { plugins: [[VueQueryPlugin, { queryClient }], router], provide },
  })
  await flushPromises()

  const element = <T extends Element>(selector: string) => wrapper.get(selector).element as T
  return {
    wrapper,
    router,
    title: () => element<HTMLInputElement>('[data-testid="note-title-input"]'),
    body: () => element<HTMLTextAreaElement>('[data-testid="note-body-input"]'),
    hidden: (label: string) => element<HTMLElement>(`[aria-label="${label}"]`).style.display === 'none',
    async click(testId: string) {
      await wrapper.get(`[data-testid="${testId}"]`).trigger('click')
      await flushPromises()
    },
    async history(step: 'back' | 'forward') {
      router[step]()
      await flushPromises()
    },
  }
}

const NOTEBOOKS = 'Danh sách cuốn vở'
const LIST = 'Danh sách ghi chú'
const EDITOR = 'Nội dung ghi chú'

test('creating a note, changing notebook and leaving the route never wait for a save', async () => {
  const updateSpy = vi.spyOn(notesApi, 'updateNote').mockReturnValue(new Promise(() => {}))
  const createSpy = vi.spyOn(notesApi, 'createNote').mockReturnValue(new Promise(() => {}))
  const view = await mountWorkspace()

  await view.wrapper.get('[data-testid="note-body-input"]').setValue('A đang sửa')
  await view.click('create-note-button')
  expect(view.body().value).toBe('')
  expect(updateSpy).toHaveBeenCalledTimes(1)

  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Ghi chú mới đang sửa')
  await view.click(`notebook-item-${regularNotebook.id}`)
  expect(view.wrapper.get('[data-testid="selected-notebook-title"]').text()).toBe('Dự án Alpha')
  expect(createSpy).toHaveBeenCalledTimes(1)

  await view.click(`notebook-item-${defaultNotebook.id}`)
  await view.wrapper.get(`[data-testid="note-item-${noteB.id}"]`).trigger('click')
  await view.wrapper.get('[data-testid="note-body-input"]').setValue('B đang sửa')
  await view.router.push('/today')
  expect(view.router.currentRoute.value.path).toBe('/today')
  view.wrapper.unmount()
  await flushPromises()

  expect(updateSpy).toHaveBeenCalledWith(noteB.id, expect.objectContaining({ body: 'B đang sửa' }))
})

test('a new notebook stays selected although the location changes before the list includes it', async () => {
  const created: Notebook = { ...regularNotebook, id: 'nb-new-3', name: 'Vở vừa tạo' }
  vi.spyOn(notebooksApi, 'createNotebook').mockResolvedValue({ notebook: created, account_revision: 2, data_epoch: 1 })
  const view = await mountWorkspace()

  await view.click('create-notebook-button')
  await view.wrapper.get('[data-testid="create-notebook-name-input"]').setValue(created.name)
  await view.wrapper.get('[data-testid="create-notebook-form"]').trigger('submit')

  await vi.waitFor(() => {
    expect(view.wrapper.get('[data-testid="selected-notebook-title"]').text()).toBe(created.name)
  })
  await flushPromises()
  expect(view.router.currentRoute.value.query.notebook).toBe(created.id)

  view.wrapper.unmount()
})

test('on a narrow viewport the /notes query carries the panes and back and forward keep one editor', async () => {
  mockViewport(true)
  const view = await mountWorkspace()

  expect([view.hidden(NOTEBOOKS), view.hidden(LIST), view.hidden(EDITOR)]).toEqual([false, true, true])

  await view.click(`notebook-item-${defaultNotebook.id}`)
  expect(view.router.currentRoute.value.query).toEqual({ notebook: defaultNotebook.id, note: noteA.id, pane: 'list' })
  expect([view.hidden(NOTEBOOKS), view.hidden(LIST), view.hidden(EDITOR)]).toEqual([true, false, true])

  await view.click(`note-item-${noteB.id}`)
  expect(view.router.currentRoute.value.query).toEqual({ notebook: defaultNotebook.id, note: noteB.id, pane: 'editor' })
  expect([view.hidden(NOTEBOOKS), view.hidden(LIST), view.hidden(EDITOR)]).toEqual([true, true, false])
  const editor = view.body()

  await view.history('back')
  expect([view.hidden(NOTEBOOKS), view.hidden(LIST), view.hidden(EDITOR)]).toEqual([true, false, true])
  await view.history('back')
  expect([view.hidden(NOTEBOOKS), view.hidden(LIST), view.hidden(EDITOR)]).toEqual([false, true, true])
  await view.history('forward')
  await view.history('forward')

  expect(view.hidden(EDITOR)).toBe(false)
  expect(view.body()).toBe(editor)
  expect(editor.value).toBe(noteB.body)

  await view.click('editor-back-button')
  expect(view.router.currentRoute.value.query.pane).toBe('list')
  await view.click('list-back-button')
  expect(view.router.currentRoute.value.query.pane).toBe('notebooks')

  view.wrapper.unmount()
})

test('a viewport change keeps the same editor with its text, caret and scroll', async () => {
  const viewport = mockViewport(false)
  vi.spyOn(notesApi, 'updateNote').mockReturnValue(new Promise(() => {}))
  const view = await mountWorkspace()

  const editor = view.body()
  editor.focus()
  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Bản đang nhập chưa lưu')
  editor.setSelectionRange(3, 7)
  Object.defineProperty(editor, 'scrollTop', { value: 120, writable: true, configurable: true })

  await viewport.resize(true)
  expect(view.router.currentRoute.value.query.pane).toBe('editor')
  expect(view.hidden(EDITOR)).toBe(false)
  expect(view.hidden(LIST)).toBe(true)

  await viewport.resize(false)
  expect(view.router.currentRoute.value.query.pane).toBeUndefined()
  expect(view.body()).toBe(editor)
  expect(editor.value).toBe('Bản đang nhập chưa lưu')
  expect([editor.selectionStart, editor.selectionEnd]).toEqual([3, 7])
  expect(editor.scrollTop).toBe(120)

  view.wrapper.unmount()
})

test('a reopened note restores its caret, selection and scroll, clamped to the text', async () => {
  const view = await mountWorkspace()
  const editor = view.body()
  Object.defineProperty(editor, 'scrollTop', { value: 0, writable: true, configurable: true })

  editor.setSelectionRange(9, 15)
  editor.scrollTop = 80
  await view.wrapper.get('[data-testid="note-body-input"]').trigger('keyup')

  await view.click(`note-item-${noteB.id}`)
  expect(editor.scrollTop).toBe(0)

  await view.click(`note-item-${noteA.id}`)
  expect([editor.selectionStart, editor.selectionEnd]).toEqual([9, 15])
  expect(editor.scrollTop).toBe(80)

  await view.click(`note-item-${noteB.id}`)
  queryClient.setQueryData(['notes', defaultNotebook.id], {
    notes: [serverNote(noteA.id, noteA.title, 'Ngắn', 2), noteB],
  })
  await vi.waitFor(() => {
    expect(useNoteDraftsStore().getDraft(noteA.id)?.body).toBe('Ngắn')
  })
  await view.click(`note-item-${noteA.id}`)
  expect(editor.value).toBe('Ngắn')
  expect([editor.selectionStart, editor.selectionEnd]).toEqual([4, 4])

  view.wrapper.unmount()
})

test('the note list scroll is kept when returning from the editor', async () => {
  mockViewport(true)
  const view = await mountWorkspace()
  await view.click(`notebook-item-${defaultNotebook.id}`)
  const list = view.wrapper.get('[data-testid="note-list"]').element
  Object.defineProperty(list, 'scrollTop', { value: 140, writable: true, configurable: true })

  await view.click(`note-item-${noteB.id}`)
  list.scrollTop = 0
  await view.click('editor-back-button')

  expect(list.scrollTop).toBe(140)
  view.wrapper.unmount()
})

/** The workspace as the shell leaves it after a search result is opened. */
async function openSearchResult(view: Awaited<ReturnType<typeof mountWorkspace>>, request: Ref<SearchOpenRequest | null>, notebookId: string, noteId: string) {
  request.value = { notebookId, noteId }
  await view.router.push({ path: '/notes', query: { notebook: notebookId, note: noteId } })
  // The reload waits for one timer turn after the lists arrive.
  await new Promise((resolve) => setTimeout(resolve, 10))
  await flushPromises()
}

async function mountSearchable() {
  const request = ref<SearchOpenRequest | null>(null)
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 30_000 } })
  const view = await mountWorkspace('/notes', { [SEARCH_OPEN_REQUEST as symbol]: request })
  return { view, request }
}

test('a search deep link selects the notebook and note and reloads a newer saved version', async () => {
  const { view, request } = await mountSearchable()
  await view.click(`notebook-item-${regularNotebook.id}`)

  const newer = serverNote(noteB.id, noteB.title, 'Bản mới hơn từ máy chủ', 3)
  vi.mocked(notesApi.getNotebookNotes).mockImplementation(async (notebookId) => ({
    notes: notebookId === defaultNotebook.id ? [newer, noteA] : [],
  }))
  await openSearchResult(view, request, defaultNotebook.id, noteB.id)

  expect(view.wrapper.get('[data-testid="selected-notebook-title"]').text()).toBe(defaultNotebook.name)
  expect(view.title().value).toBe(noteB.title)
  expect(view.body().value).toBe('Bản mới hơn từ máy chủ')
  expect(request.value).toBeNull()

  view.wrapper.unmount()
})

test('a search deep link shows a note the cached list does not hold yet', async () => {
  const { view, request } = await mountSearchable()

  const added = serverNote('note-new', 'Ghi chú từ thiết bị khác', 'Nội dung mới')
  vi.mocked(notesApi.getNotebookNotes).mockImplementation(async () => ({ notes: [added, noteA, noteB] }))
  await openSearchResult(view, request, defaultNotebook.id, added.id)

  expect(view.title().value).toBe(added.title)
  expect(view.router.currentRoute.value.query.note).toBe(added.id)

  view.wrapper.unmount()
})

test('a search deep link reaches a notebook the cached list does not hold yet', async () => {
  const { view, request } = await mountSearchable()

  const other: Notebook = { ...regularNotebook, id: 'nb-other-device', name: 'Vở từ thiết bị khác' }
  const remote: Note = { ...serverNote('note-remote', 'Ghi chú xa', 'Nội dung xa'), notebook_id: other.id }
  vi.mocked(notebooksApi.getNotebooks).mockResolvedValue({ notebooks: [defaultNotebook, regularNotebook, other] })
  vi.mocked(notesApi.getNotebookNotes).mockImplementation(async (notebookId) => ({
    notes: notebookId === other.id ? [remote] : [noteA, noteB],
  }))
  await openSearchResult(view, request, other.id, remote.id)

  expect(view.wrapper.get('[data-testid="selected-notebook-title"]').text()).toBe(other.name)
  expect(view.title().value).toBe(remote.title)

  view.wrapper.unmount()
})

test('a search deep link shows the dirty draft of that note instead of the saved version', async () => {
  vi.spyOn(notesApi, 'updateNote').mockReturnValue(new Promise(() => {}))
  const { view, request } = await mountSearchable()
  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Bản nháp chưa lưu')
  await view.click(`notebook-item-${regularNotebook.id}`)

  await openSearchResult(view, request, defaultNotebook.id, noteA.id)

  expect(view.body().value).toBe('Bản nháp chưa lưu')

  view.wrapper.unmount()
})

test('a search deep link to an unknown or foreign note falls back to the list', async () => {
  mockViewport(true)
  const { view, request } = await mountSearchable()

  await openSearchResult(view, request, defaultNotebook.id, 'someone-elses-note')

  expect([view.hidden(LIST), view.hidden(EDITOR)]).toEqual([false, true])
  expect(view.router.currentRoute.value.query).toEqual({ notebook: defaultNotebook.id, pane: 'list' })

  view.wrapper.unmount()
})

test('an unknown or foreign note ID in the query falls back to the list', async () => {
  mockViewport(true)
  const view = await mountWorkspace(`/notes?notebook=${defaultNotebook.id}&note=someone-elses-note&pane=editor`)

  expect([view.hidden(LIST), view.hidden(EDITOR)]).toEqual([false, true])
  expect(view.router.currentRoute.value.query).toEqual({ notebook: defaultNotebook.id, pane: 'list' })

  view.wrapper.unmount()
})

// Story 4.4: move and delete from the editor's note menu.
async function setupManage() {
  useNoteDraftsStore().setQueryClient(queryClient)
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  vi.spyOn(notesApi, 'updateNote').mockReturnValue(new Promise(() => {}))
  const view = await mountWorkspace()
  const find = (testId: string) => view.wrapper.find(`[data-testid="${testId}"]`)
  return {
    ...view,
    find,
    async openAction(testId: 'note-menu-move' | 'note-menu-delete') {
      await view.click('note-menu-button')
      await view.click(testId)
    },
  }
}

test('the editor header menu offers "Chuyển đến…" and "Xóa ghi chú"', async () => {
  const view = await setupManage()

  expect(view.find('note-menu').exists()).toBe(false)
  await view.click('note-menu-button')
  expect(view.find('note-menu-move').text()).toBe('Chuyển đến…')
  expect(view.find('note-menu-delete').text()).toBe('Xóa ghi chú')

  view.wrapper.unmount()
})

test('a successful move keeps the editor open with its draft and switches the list to the target notebook', async () => {
  const moved: Note = { ...noteA, notebook_id: regularNotebook.id, row_version: 2, membership_version: 2 }
  const moveSpy = vi.spyOn(notesApi, 'moveNote').mockResolvedValue({ note: moved, account_revision: 2, data_epoch: 1 })
  const view = await setupManage()
  // The server lists the moved note in its new notebook.
  vi.spyOn(notesApi, 'getNotebookNotes').mockImplementation(async (notebookId) => ({
    notes: notebookId === regularNotebook.id ? [moved] : [noteA, noteB],
  }))

  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Bản nháp chưa lưu')
  await view.openAction('note-menu-move')
  expect(view.find('note-move-option-' + defaultNotebook.id).exists()).toBe(false)
  await view.wrapper.get(`[data-testid="note-move-option-${regularNotebook.id}"]`).setValue(true)
  await view.click('note-move-confirm')

  expect(moveSpy).toHaveBeenCalledTimes(1)
  expect(moveSpy).toHaveBeenCalledWith(noteA.id, expect.objectContaining({
    notebook_id: regularNotebook.id,
    base_membership_version: 1,
  }))
  expect(view.find('note-move-dialog').exists()).toBe(false)
  expect(view.wrapper.get('[data-testid="selected-notebook-title"]').text()).toBe('Dự án Alpha')
  expect(view.title().value).toBe('Ghi chú A')
  expect(view.body().value).toBe('Bản nháp chưa lưu')
  expect(view.wrapper.get('[data-testid="editor-notebook-name"]').text()).toBe('Dự án Alpha')
  expect(view.find(`note-row-${noteA.id}`).exists()).toBe(true)
  expect(view.router.currentRoute.value.query).toMatchObject({ notebook: regularNotebook.id, note: noteA.id })

  view.wrapper.unmount()
})

test('a move of a note without unsaved text shows the newer text of another device from the answer', async () => {
  const moved: Note = {
    ...noteA, body: 'Bản mới từ thiết bị khác', notebook_id: regularNotebook.id,
    row_version: 3, content_version: noteA.content_version + 1, membership_version: 2,
  }
  vi.spyOn(notesApi, 'moveNote').mockResolvedValue({ note: moved, account_revision: 2, data_epoch: 1 })
  const view = await setupManage()
  // The target list never answers, so only the move answer can bring the text.
  vi.spyOn(notesApi, 'getNotebookNotes').mockReturnValue(new Promise(() => {}))

  await view.openAction('note-menu-move')
  await view.wrapper.get(`[data-testid="note-move-option-${regularNotebook.id}"]`).setValue(true)
  await view.click('note-move-confirm')

  expect(view.wrapper.get('[data-testid="selected-notebook-title"]').text()).toBe('Dự án Alpha')
  expect(view.body().value).toBe('Bản mới từ thiết bị khác')
  expect(view.find('note-save-status').text()).toBe('Đã lưu')

  view.wrapper.unmount()
})

test('a failed or stale move keeps the note in its notebook with its draft and shows no success', async () => {
  const moveSpy = vi.spyOn(notesApi, 'moveNote').mockRejectedValue(new notesApi.NoteApiError('Lỗi máy chủ.', 500))
  const view = await setupManage()

  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Bản nháp chưa lưu')
  await view.openAction('note-menu-move')
  await view.wrapper.get(`[data-testid="note-move-option-${regularNotebook.id}"]`).setValue(true)
  await view.click('note-move-confirm')

  expect(moveSpy).toHaveBeenCalledTimes(1)
  expect(view.find('note-move-dialog').exists()).toBe(true)
  expect(view.find('note-move-error').text()).toContain('Chưa xác định được ghi chú đã được chuyển hay chưa')
  expect(view.find('note-move-error').text()).not.toContain('Ghi chú chưa được chuyển')
  expect(view.wrapper.get('[data-testid="selected-notebook-title"]').text()).toBe('Ghi chú nhanh')
  expect(view.find(`note-row-${noteA.id}`).exists()).toBe(true)
  expect(view.body().value).toBe('Bản nháp chưa lưu')
  expect(view.wrapper.text()).not.toContain('Đã chuyển')

  // A stale version carries the current note; the note still stays where it was.
  moveSpy.mockRejectedValue(new notesApi.NoteApiError('Ghi chú đã thay đổi.', 409, {
    message: 'Ghi chú đã thay đổi.',
    code: 'version_conflict',
    resource_id: noteA.id,
    current_version: 2,
    current_snapshot: { ...noteA, notebook_id: defaultNotebook.id, row_version: 2, membership_version: 2 },
  }))
  await view.click('note-move-confirm')
  expect(view.find('note-move-error').text()).toContain('thay đổi ở nơi khác')
  expect(view.wrapper.get('[data-testid="selected-notebook-title"]').text()).toBe('Ghi chú nhanh')
  expect(view.body().value).toBe('Bản nháp chưa lưu')

  view.wrapper.unmount()
})

test.each([
  ['a refused preflight', null, 'Không có mạng.'],
  ['a 429', () => new notesApi.NoteApiError('Too Many Attempts.', 429), 'Quá nhiều yêu cầu'],
  ['stale_data_epoch', () => new notesApi.NoteApiError('Epoch', 409, { message: 'Epoch', code: 'stale_data_epoch' }), 'Hãy tải lại'],
] as const)('Story 7.16: a lost move followed by %s is still shown as unknown, and the retry repeats it', async (_label, error, reason) => {
  const moved: Note = { ...noteA, notebook_id: regularNotebook.id, row_version: 2, membership_version: 2 }
  const moveSpy = vi.spyOn(notesApi, 'moveNote').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const view = await setupManage()
  await view.openAction('note-menu-move')
  await view.wrapper.get(`[data-testid="note-move-option-${regularNotebook.id}"]`).setValue(true)
  await view.click('note-move-confirm')

  if (error) moveSpy.mockRejectedValueOnce(error())
  else vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockResolvedValueOnce({ allowed: false, reason })
  await view.click('note-move-confirm')
  const text = view.find('note-move-error').text()
  expect(text).toContain('Chưa xác định được ghi chú đã được chuyển hay chưa')
  expect(text).toContain(reason)
  expect(text).not.toContain('Ghi chú chưa được chuyển')

  moveSpy.mockResolvedValueOnce({ note: moved, account_revision: 2, data_epoch: 1 })
  await view.click('note-move-confirm')
  expect(moveSpy.mock.calls[moveSpy.mock.calls.length - 1]).toEqual(moveSpy.mock.calls[0])
  expect(view.find('note-move-dialog').exists()).toBe(false)
  view.wrapper.unmount()
})

const thirdNotebook: Notebook = { ...regularNotebook, id: 'nb-third', name: 'Dự án Beta' }

/** The server holds a third notebook and lists note A wherever `home()` says that it is. */
async function serveThirdNotebook(home: () => Note) {
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({ notebooks: [defaultNotebook, regularNotebook, thirdNotebook] })
  vi.spyOn(notesApi, 'getNotebookNotes').mockImplementation(async (notebookId) => ({
    notes: [home(), noteB].filter((item) => item.notebook_id === notebookId),
  }))
  await queryClient.refetchQueries({ queryKey: ['notebooks'] })
  await flushPromises()
}

test('Story 7.16: a lost move followed by a move to another notebook ends in the chosen notebook', async () => {
  const third = thirdNotebook
  const inNotebook = (id: string, version: number): Note =>
    ({ ...noteA, notebook_id: id, row_version: version, membership_version: version })
  let home = noteA
  const applied = (moved: Note) => async () => {
    home = moved
    return { note: moved, account_revision: moved.row_version, data_epoch: 1 }
  }
  const moveSpy = vi.spyOn(notesApi, 'moveNote')
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockImplementationOnce(applied(inNotebook(regularNotebook.id, 2)))
    .mockImplementationOnce(applied(inNotebook(third.id, 3)))
  const view = await setupManage()
  await serveThirdNotebook(() => home)
  await view.openAction('note-menu-move')
  await view.wrapper.get(`[data-testid="note-move-option-${regularNotebook.id}"]`).setValue(true)
  await view.click('note-move-confirm')
  await view.wrapper.get(`[data-testid="note-move-option-${third.id}"]`).setValue(true)
  await view.click('note-move-confirm')

  expect(moveSpy.mock.calls[1]).toEqual(moveSpy.mock.calls[0])
  expect(moveSpy.mock.calls[2]![1]).toMatchObject({ notebook_id: third.id, base_membership_version: 2 })
  expect(useNoteDraftsStore().getDraft(noteA.id)?.notebookId).toBe(third.id)
  view.wrapper.unmount()
})

test('Story 7.16: when only the earlier lost move was applied, the dialog names that and not the old notebook', async () => {
  const third = thirdNotebook
  const moved: Note = { ...noteA, notebook_id: regularNotebook.id, row_version: 2, membership_version: 2 }
  let home = noteA
  vi.spyOn(notesApi, 'moveNote')
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockImplementationOnce(async () => {
      home = moved
      return { note: moved, account_revision: 2, data_epoch: 1 }
    })
    .mockRejectedValueOnce(new notesApi.NoteApiError('Changed', 409, {
      message: 'Changed', code: 'version_conflict', resource_id: noteA.id, current_version: 3,
      current_snapshot: { ...moved, row_version: 3, membership_version: 3 },
    }))
  const view = await setupManage()
  await serveThirdNotebook(() => home)
  await view.openAction('note-menu-move')
  await view.wrapper.get(`[data-testid="note-move-option-${regularNotebook.id}"]`).setValue(true)
  await view.click('note-move-confirm')
  await view.wrapper.get(`[data-testid="note-move-option-${third.id}"]`).setValue(true)
  await view.click('note-move-confirm')

  const text = view.find('note-move-error').text()
  expect(text).toContain('Lần chuyển trước đã được ghi nhận')
  expect(text).not.toContain('vẫn ở cuốn vở cũ')
  // The view follows the note to the notebook the earlier move brought it to.
  expect(view.wrapper.get('[data-testid="selected-notebook-title"]').text()).toBe('Dự án Alpha')
  expect(view.title().value).toBe('Ghi chú A')
  view.wrapper.unmount()
})

test('a confirmed delete selects the adjacent note and moves the focus there', async () => {
  const deleteSpy = vi.spyOn(notesApi, 'deleteNote').mockResolvedValue({
    deleted_note_id: noteA.id,
    notebook_id: defaultNotebook.id,
    account_revision: 2,
    data_epoch: 1,
  })
  const view = await setupManage()

  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Bản nháp sẽ mất')
  await view.openAction('note-menu-delete')
  expect(view.find('note-delete-label').text()).toBe('Ghi chú A')
  expect(view.find('note-delete-notebook').text()).toBe('Ghi chú nhanh')
  expect(view.find('note-delete-draft-warning').exists()).toBe(true)
  expect(document.activeElement).toBe(view.find('note-delete-cancel').element)
  expect(deleteSpy).not.toHaveBeenCalled()

  await view.click('note-delete-confirm')
  expect(deleteSpy).toHaveBeenCalledTimes(1)
  expect(view.find('note-delete-dialog').exists()).toBe(false)
  expect(view.find(`note-row-${noteA.id}`).exists()).toBe(false)
  expect(view.title().value).toBe('Ghi chú B')
  expect(document.activeElement).toBe(view.find(`note-item-${noteB.id}`).element)

  view.wrapper.unmount()
})

test('deleting the only note selects the empty notebook state and moves the focus there', async () => {
  vi.spyOn(notesApi, 'deleteNote').mockResolvedValue({
    deleted_note_id: noteA.id,
    notebook_id: defaultNotebook.id,
    account_revision: 2,
    data_epoch: 1,
  })
  const view = await setupManage()
  vi.spyOn(notesApi, 'getNotebookNotes').mockImplementation(async () => ({ notes: [noteA] }))
  await queryClient.refetchQueries({ queryKey: ['notes', defaultNotebook.id] })
  await flushPromises()
  expect(view.find(`note-row-${noteB.id}`).exists()).toBe(false)

  await view.openAction('note-menu-delete')
  expect(view.find('note-delete-draft-warning').exists()).toBe(false)
  await view.click('note-delete-confirm')

  expect(view.find('notebook-notes-empty').exists()).toBe(true)
  expect(view.find('note-title-input').exists()).toBe(false)
  expect(document.activeElement).toBe(view.find('empty-create-note-button').element)

  view.wrapper.unmount()
})

test('cancelling a delete changes nothing and a failed delete keeps the note, its draft and the selection', async () => {
  const deleteSpy = vi.spyOn(notesApi, 'deleteNote').mockRejectedValue(new notesApi.NoteApiError('Lỗi máy chủ.', 500))
  const view = await setupManage()

  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Bản nháp giữ lại')
  await view.openAction('note-menu-delete')
  await view.click('note-delete-cancel')
  expect(deleteSpy).not.toHaveBeenCalled()
  expect(view.find('note-delete-dialog').exists()).toBe(false)
  expect(document.activeElement).toBe(view.find('note-menu-button').element)
  expect(view.body().value).toBe('Bản nháp giữ lại')

  await view.openAction('note-menu-delete')
  await view.click('note-delete-confirm')
  expect(deleteSpy).toHaveBeenCalledTimes(1)
  expect(view.find('note-delete-error').text()).toContain('Chưa xác định được ghi chú đã bị xóa hay chưa')
  expect(view.find('note-delete-error').text()).not.toContain('Ghi chú chưa bị xóa')
  expect(view.find(`note-row-${noteA.id}`).exists()).toBe(true)
  expect(view.title().value).toBe('Ghi chú A')
  expect(view.body().value).toBe('Bản nháp giữ lại')

  view.wrapper.unmount()
})

test('Story 7.16 AC-2: a repeated note delete that finds the note gone removes it like an acknowledged one', async () => {
  const deleteSpy = vi.spyOn(notesApi, 'deleteNote')
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockRejectedValueOnce(new notesApi.NoteApiError('Note not found', 404))
  const view = await setupManage()
  await view.openAction('note-menu-delete')
  await view.click('note-delete-confirm')
  expect(view.find('note-delete-dialog').exists()).toBe(true)

  await view.click('note-delete-confirm')
  expect(deleteSpy.mock.calls[1]).toEqual(deleteSpy.mock.calls[0])
  expect(view.find('note-delete-dialog').exists()).toBe(false)
  expect(view.title().value).toBe('Ghi chú B')

  view.wrapper.unmount()
})

test('Story 7.16 AC-1: a refused note delete says that the note was not deleted, with a Vietnamese reason', async () => {
  vi.spyOn(notesApi, 'deleteNote').mockRejectedValue(new notesApi.NoteApiError('Too Many Attempts.', 429))
  const view = await setupManage()
  await view.openAction('note-menu-delete')
  await view.click('note-delete-confirm')

  const text = view.find('note-delete-error').text()
  expect(text).toContain('Ghi chú chưa bị xóa')
  expect(text).toContain('Quá nhiều yêu cầu')
  expect(text).not.toContain('Too Many')
  view.wrapper.unmount()
})

describe('Story 7.16: notebook create with a lost answer', () => {
  const created = (name: string, rowVersion = 1): Notebook => ({ ...regularNotebook, id: 'nb-new', name, row_version: rowVersion })
  const answer = (notebook: Notebook): notebooksApi.NotebookMutationResult => ({ notebook, account_revision: 2, data_epoch: 1 })

  async function setupCreate(name: string) {
    vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
    const view = await mountWorkspace()
    const find = (testId: string) => view.wrapper.find(`[data-testid="${testId}"]`)
    const type = (value: string) => view.wrapper.get('[data-testid="create-notebook-name-input"]').setValue(value)
    const submit = async () => {
      await view.wrapper.get('[data-testid="create-notebook-form"]').trigger('submit')
      await flushPromises()
    }
    await view.click('create-notebook-button')
    await type(name)
    return { ...view, find, type, submit }
  }

  test.each([
    ['a lost answer', () => new TypeError('Failed to fetch')],
    ['a server error', () => new NotebookApiError('Server Error', 500)],
  ])('AC-3: after %s the same name repeats the identical command, also from a form opened again', async (_label, error) => {
    const create = vi.spyOn(notebooksApi, 'createNotebook')
      .mockRejectedValueOnce(error())
      .mockRejectedValueOnce(error())
      .mockResolvedValueOnce(answer(created('Vở mới')))
    const view = await setupCreate('Vở mới')
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    await view.submit()
    expect(view.find('create-notebook-error').text()).toContain('Chưa xác định được cuốn vở đã được tạo hay chưa')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['notebooks'] })
    await view.submit()
    await view.click('create-notebook-cancel')
    await view.click('create-notebook-button')
    await view.type(' Vở mới ')
    await view.submit()

    expect(create).toHaveBeenCalledTimes(3)
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0])
    expect(create.mock.calls[2]).toEqual(create.mock.calls[0])
    expect(view.find('create-notebook-form').exists()).toBe(false)
    view.wrapper.unmount()
  })

  test('AC-3: a name edited after the lost answer renames the one notebook the first command created', async () => {
    const create = vi.spyOn(notebooksApi, 'createNotebook')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(answer(created('Vở mới')))
    const rename = vi.spyOn(notebooksApi, 'renameNotebook').mockResolvedValue(answer(created('Vở đã sửa', 2)))
    const view = await setupCreate('Vở mới')
    await view.submit()
    await view.type('Vở đã sửa')
    vi.mocked(notebooksApi.getNotebooks).mockResolvedValue({ notebooks: [defaultNotebook, regularNotebook, created('Vở đã sửa', 2)] })
    await view.submit()

    expect(create).toHaveBeenCalledTimes(2)
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0])
    expect(rename).toHaveBeenCalledExactlyOnceWith('nb-new', expect.objectContaining({ base_version: 1, name: 'Vở đã sửa', data_epoch: 1 }))
    expect(view.find('notebook-name-nb-new').text()).toBe('Vở đã sửa')
    expect(view.find('create-notebook-form').exists()).toBe(false)
    view.wrapper.unmount()
  })

  test('AC-3: a refused rename after the repeat keeps the typed name in the rename form of the created notebook', async () => {
    const create = vi.spyOn(notebooksApi, 'createNotebook')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(answer(created('Vở mới')))
    vi.spyOn(notebooksApi, 'renameNotebook').mockRejectedValue(new NotebookApiError('Too Many Attempts.', 429))
    const view = await setupCreate('Vở mới')
    await view.submit()
    await view.type('Vở đã sửa')
    vi.mocked(notebooksApi.getNotebooks).mockResolvedValue({ notebooks: [defaultNotebook, regularNotebook, created('Vở mới')] })
    await view.submit()

    expect(create).toHaveBeenCalledTimes(2)
    expect(view.find('create-notebook-form').exists()).toBe(false)
    expect((view.find('rename-notebook-name-input-nb-new').element as HTMLInputElement).value).toBe('Vở đã sửa')
    expect(view.find('rename-notebook-error-nb-new').text()).toContain('Quá nhiều yêu cầu')
    view.wrapper.unmount()
  })

  test('a repeat refused with stale_data_epoch leaves the outcome unknown and nothing goes into the new epoch', async () => {
    const create = vi.spyOn(notebooksApi, 'createNotebook')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new NotebookApiError('Epoch', 409, { code: 'stale_data_epoch', message: 'Epoch' }))
    const view = await setupCreate('Vở mới')
    await view.submit()
    await view.submit()
    const refused = view.find('create-notebook-error').text()
    expect(refused).toContain('Chưa xác định được cuốn vở đã được tạo hay chưa')
    expect(refused).toContain('Hãy tải lại')
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0])

    vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockImplementation(async () => {
      useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
      return { allowed: true }
    })
    await view.submit()
    const held = view.find('create-notebook-error').text()
    expect(held).toContain('Chưa xác định được cuốn vở đã được tạo hay chưa')
    expect(held).toContain(EPOCH_CHANGED_MESSAGE)
    expect(create).toHaveBeenCalledTimes(2)
    view.wrapper.unmount()
  })

  test('a refused repeat leaves the outcome unknown, and a refused first try ends its command', async () => {
    const create = vi.spyOn(notebooksApi, 'createNotebook')
      .mockRejectedValueOnce(new NotebookApiError('Too Many Attempts.', 429))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new NotebookApiError('Too Many Attempts.', 429))
      .mockResolvedValueOnce(answer(created('Vở mới')))
    const view = await setupCreate('Vở mới')
    await view.submit()
    expect(view.find('create-notebook-error').text()).toContain('Quá nhiều yêu cầu')
    expect(view.find('create-notebook-error').text()).not.toContain('Chưa xác định')
    await view.submit()
    await view.submit()
    expect(view.find('create-notebook-error').text()).toContain('Chưa xác định được cuốn vở đã được tạo hay chưa')
    expect(view.find('create-notebook-error').text()).toContain('Quá nhiều yêu cầu')
    await view.submit()

    const ids = create.mock.calls.map(([payload]) => payload.command_id)
    expect(ids[1]).not.toBe(ids[0])
    expect(ids.slice(1)).toEqual([ids[1], ids[1], ids[1]])
    view.wrapper.unmount()
  })
})

describe('Story 7.19: notebook requests with a lost answer', () => {
  const id = regularNotebook.id
  const lost = () => new TypeError('Failed to fetch')
  const tooMany = () => new NotebookApiError('Too Many Attempts.', 429)
  const answer = (name: string, rowVersion: number, notebookId = id): notebooksApi.NotebookMutationResult => ({
    notebook: { ...regularNotebook, id: notebookId, name, row_version: rowVersion },
    account_revision: 2,
    data_epoch: 1,
  })
  const RENAME_UNKNOWN = 'Chưa xác định được cuốn vở đã được đổi tên hay chưa'
  const DELETE_UNKNOWN = 'Chưa xác định được cuốn vở đã bị xóa hay chưa'

  beforeEach(() => {
    vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  })

  /** Runs one step in a view of its own, as after a change of the screen. */
  async function visit<T>(step: (view: Awaited<ReturnType<typeof mountWorkspace>>) => Promise<T>): Promise<T> {
    const view = await mountWorkspace()
    const result = await step(view)
    view.wrapper.unmount()
    return result
  }

  /** Renames the notebook; without a name the form is sent as it opened. */
  const rename = (name?: string) => visit(async ({ wrapper, click }) => {
    await click(`rename-notebook-button-${id}`)
    const input = wrapper.get<HTMLInputElement>(`[data-testid="rename-notebook-name-input-${id}"]`)
    const error = () => {
      const element = wrapper.find(`[data-testid="rename-notebook-error-${id}"]`)
      return element.exists() ? element.text() : ''
    }
    const opened = { name: input.element.value, text: error() }
    if (name !== undefined) await input.setValue(name)
    await wrapper.get(`[data-testid="rename-notebook-form-${id}"]`).trigger('submit')
    await flushPromises()
    return { opened, text: error() }
  })

  const remove = () => visit(async ({ wrapper, click }) => {
    await click(`delete-notebook-button-${id}`)
    const opened = wrapper.get('dialog[aria-labelledby="confirm-delete-title"]').text()
    await click('confirm-dialog-confirm')
    const error = wrapper.find(`[data-testid="delete-error-${id}"]`)
    return { opened, text: error.exists() ? error.text() : '' }
  })

  const create = (name: string) => visit(async ({ wrapper, click }) => {
    await click('create-notebook-button')
    await wrapper.get('[data-testid="create-notebook-name-input"]').setValue(name)
    await wrapper.get('[data-testid="create-notebook-form"]').trigger('submit')
    await flushPromises()
    const error = wrapper.find('[data-testid="create-notebook-error"]')
    return error.exists() ? error.text() : ''
  })

  test('AC-1: a lost rename is still unknown on the screen opened again and is repeated unchanged, also after a 429', async () => {
    const send = vi.spyOn(notebooksApi, 'renameNotebook')
      .mockRejectedValueOnce(lost())
      .mockRejectedValueOnce(tooMany())
      .mockResolvedValueOnce(answer('Tên mới', 2))
    expect((await rename('Tên mới')).text).toContain(RENAME_UNKNOWN)
    const second = await rename()
    expect(second.opened.name).toBe('Tên mới')
    expect(second.opened.text).toContain(RENAME_UNKNOWN)
    expect(second.text).toContain(RENAME_UNKNOWN)
    expect(second.text).toContain('Quá nhiều yêu cầu')
    expect((await rename()).text).toBe('')

    expect(send).toHaveBeenCalledTimes(3)
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0])
    expect(send.mock.calls[2]).toEqual(send.mock.calls[0])
  })

  test('AC-2: another name waits for the lost rename and follows on its version, then the first name again', async () => {
    const send = vi.spyOn(notebooksApi, 'renameNotebook')
      .mockRejectedValueOnce(lost())
      .mockResolvedValueOnce(answer('Một', 2))
      .mockRejectedValueOnce(lost())
      .mockResolvedValueOnce(answer('Hai', 3))
      .mockResolvedValueOnce(answer('Một', 4))
    await rename('Một')
    await rename('Hai')
    expect((await rename('Một')).text).toBe('')

    expect(send.mock.calls.map(([, request]) => [request.name, request.base_version]))
      .toEqual([['Một', 1], ['Một', 1], ['Hai', 2], ['Hai', 2], ['Một', 3]])
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0])
    expect(send.mock.calls[3]).toEqual(send.mock.calls[2])
  })

  test('AC-2: a refused new name after the acknowledged lost rename says which of the two was saved', async () => {
    vi.spyOn(notebooksApi, 'renameNotebook')
      .mockRejectedValueOnce(lost())
      .mockResolvedValueOnce(answer('Một', 2))
      .mockRejectedValueOnce(tooMany())
    await rename('Một')
    const { text } = await rename('Hai')
    expect(text).toContain('Lần đổi tên trước đã được ghi nhận')
    expect(text).toContain('Quá nhiều yêu cầu')
    expect(text).not.toContain(RENAME_UNKNOWN)
  })

  const conflict = () => new NotebookApiError('Conflict', 409, {
    code: 'version_conflict',
    message: 'Conflict',
    resource_id: id,
    current_version: 5,
    current_snapshot: { ...regularNotebook, name: 'Tên từ máy khác', row_version: 5 },
  })

  /** A view whose list was read again after another device changed the notebook; later reads stay open. */
  async function mountWithNewerList(newer: Notebook) {
    const view = await mountWorkspace()
    const list = vi.mocked(notebooksApi.getNotebooks).mockResolvedValue({ notebooks: [defaultNotebook, newer] })
    await queryClient.refetchQueries({ queryKey: ['notebooks'] })
    await flushPromises()
    list.mockClear()
    list.mockReturnValue(new Promise(() => {}))
    const row = () => queryClient.getQueryData<notebooksApi.NotebookListResult>(['notebooks'])!.notebooks.find((nb) => nb.id === newer.id)
    return { ...view, list, row }
  }

  test.each([
    ['a newer name', { name: 'Tên từ máy khác', row_version: 5, note_count: 3 }, { name: 'Tên từ máy khác', row_version: 5, note_count: 3 }],
    ['a newer note count', { name: 'Một', row_version: 2, note_count: 3 }, { name: 'Một', row_version: 2, note_count: 3 }],
    ['an older name', { name: 'Dự án Alpha', row_version: 1, note_count: 3 }, { name: 'Một', row_version: 2, note_count: 3 }],
  ])('F-1: the replayed answer of a lost rename does not put back %s, and the list is read again', async (_label, listed, expected) => {
    vi.spyOn(notebooksApi, 'renameNotebook')
      .mockRejectedValueOnce(lost())
      .mockResolvedValueOnce(answer('Một', 2))
    await rename('Một')

    const view = await mountWithNewerList({ ...regularNotebook, ...listed })
    await view.click(`rename-notebook-button-${id}`)
    await view.wrapper.get(`[data-testid="rename-notebook-form-${id}"]`).trigger('submit')
    await flushPromises()

    expect(view.row()).toMatchObject(expected)
    expect(view.list).toHaveBeenCalled()
    view.wrapper.unmount()
  })

  test('F-1: the replayed answer of a lost create does not put back an older name or note count, and the list is read again', async () => {
    vi.spyOn(notebooksApi, 'createNotebook')
      .mockRejectedValueOnce(lost())
      .mockResolvedValueOnce(answer('Vở mới', 1, 'nb-new'))
    await create('Vở mới')

    const newer = { ...regularNotebook, id: 'nb-new', name: 'Tên từ máy khác', row_version: 2, note_count: 3 }
    const view = await mountWithNewerList(newer)
    await view.click('create-notebook-button')
    await view.wrapper.get('[data-testid="create-notebook-name-input"]').setValue('Vở mới')
    await view.wrapper.get('[data-testid="create-notebook-form"]').trigger('submit')
    await flushPromises()

    expect(view.row()).toEqual(newer)
    expect(view.list).toHaveBeenCalled()
    view.wrapper.unmount()
  })

  test('F-1: after a conflict the form opened again is based on the version of the list read again', async () => {
    const send = vi.spyOn(notebooksApi, 'renameNotebook')
      .mockRejectedValueOnce(lost())
      .mockResolvedValueOnce(answer('Một', 2))
      .mockRejectedValueOnce(conflict())
      .mockResolvedValueOnce(answer('Hai', 6))
    await rename('Một')

    const view = await mountWorkspace()
    vi.mocked(notebooksApi.getNotebooks).mockResolvedValue({
      notebooks: [defaultNotebook, { ...regularNotebook, name: 'Tên từ máy khác', row_version: 5 }],
    })
    const submit = async () => {
      await view.wrapper.get(`[data-testid="rename-notebook-name-input-${id}"]`).setValue('Hai')
      await view.wrapper.get(`[data-testid="rename-notebook-form-${id}"]`).trigger('submit')
      await flushPromises()
    }
    await view.click(`rename-notebook-button-${id}`)
    await submit()
    expect(view.wrapper.get(`[data-testid="rename-notebook-error-${id}"]`).text()).toContain('đã thay đổi ở nơi khác')
    await view.click(`rename-notebook-cancel-${id}`)
    await view.click(`rename-notebook-button-${id}`)
    await submit()

    expect(send.mock.calls.map(([, request]) => [request.name, request.base_version]))
      .toEqual([['Một', 1], ['Một', 1], ['Hai', 2], ['Hai', 5]])
    view.wrapper.unmount()
  })

  test('F-1: a conflict of a rename without an earlier try reads the list again', async () => {
    vi.spyOn(notebooksApi, 'renameNotebook')
      .mockRejectedValue(conflict())
    const view = await mountWithNewerList(regularNotebook)
    await view.click(`rename-notebook-button-${id}`)
    await view.wrapper.get(`[data-testid="rename-notebook-name-input-${id}"]`).setValue('Hai')
    await view.wrapper.get(`[data-testid="rename-notebook-form-${id}"]`).trigger('submit')
    await flushPromises()
    expect(view.list).toHaveBeenCalled()
    view.wrapper.unmount()
  })

  test('AC-1: a lost delete is still unknown in the dialog opened again and is repeated unchanged, also after a 429', async () => {
    const send = vi.spyOn(notebooksApi, 'deleteNotebook')
      .mockRejectedValueOnce(lost())
      .mockRejectedValueOnce(tooMany())
      .mockResolvedValueOnce({ deleted_notebook_id: id, account_revision: 2, data_epoch: 1 })
    const first = await remove()
    expect(first.opened).not.toContain(DELETE_UNKNOWN)
    expect(first.text).toContain(DELETE_UNKNOWN)
    const second = await remove()
    expect(second.opened).toContain(DELETE_UNKNOWN)
    expect(second.text).toContain(DELETE_UNKNOWN)
    expect(second.text).toContain('Quá nhiều yêu cầu')
    expect((await remove()).text).toBe('')

    expect(send).toHaveBeenCalledTimes(3)
    expect(send.mock.calls[1]).toEqual(send.mock.calls[0])
    expect(send.mock.calls[2]).toEqual(send.mock.calls[0])
  })

  test('AC-4: after a change of the screen the same name repeats the lost create and another name creates a notebook', async () => {
    const send = vi.spyOn(notebooksApi, 'createNotebook')
      .mockRejectedValueOnce(lost())
      .mockResolvedValueOnce(answer('Khác', 1, 'nb-other'))
      .mockRejectedValueOnce(tooMany())
      .mockResolvedValueOnce(answer('Vở mới', 1, 'nb-new'))
    const renames = vi.spyOn(notebooksApi, 'renameNotebook')
    await create('Vở mới')
    expect(await create('Khác')).toBe('')
    expect(await create('Vở mới')).toContain('Chưa xác định được cuốn vở đã được tạo hay chưa')
    expect(await create('Vở mới')).toBe('')

    expect(send.mock.calls[1]![0].command_id).not.toBe(send.mock.calls[0]![0].command_id)
    expect(send.mock.calls[2]).toEqual(send.mock.calls[0])
    expect(send.mock.calls[3]).toEqual(send.mock.calls[0])
    expect(renames).not.toHaveBeenCalled()
  })

  test.each(['create', 'rename', 'delete'] as const)('AC-6: a lost %s is not sent into a new data epoch', async (action) => {
    const spies = {
      create: vi.spyOn(notebooksApi, 'createNotebook').mockRejectedValue(lost()),
      rename: vi.spyOn(notebooksApi, 'renameNotebook').mockRejectedValue(lost()),
      delete: vi.spyOn(notebooksApi, 'deleteNotebook').mockRejectedValue(lost()),
    }
    const run = async () => {
      if (action === 'create') await create('Vở mới')
      else if (action === 'rename') await rename('Tên mới')
      else await remove()
    }
    await run()
    useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
    await flushPromises()
    await run()

    const requests = spies[action].mock.calls.map((call) => call[call.length - 1] as { command_id: string; data_epoch: number })
    expect(requests.map((request) => request.data_epoch)).toEqual([1, 2])
    expect(requests[1]!.command_id).not.toBe(requests[0]!.command_id)
  })
})

test('Story 7.16 AC-4: notebook names are counted in characters, not in UTF-16 units', async () => {
  const create = vi.spyOn(notebooksApi, 'createNotebook').mockRejectedValue(new NotebookApiError('x', 429))
  const rename = vi.spyOn(notebooksApi, 'renameNotebook').mockRejectedValue(new NotebookApiError('x', 429))
  const view = await mountWorkspace()
  const run = async (form: string, input: string, name: string) => {
    await view.wrapper.get(`[data-testid="${input}"]`).setValue(name)
    await view.wrapper.get(`[data-testid="${form}"]`).trigger('submit')
    await flushPromises()
  }
  await view.click('create-notebook-button')
  await run('create-notebook-form', 'create-notebook-name-input', '📓'.repeat(256))
  expect(create).not.toHaveBeenCalled()
  await run('create-notebook-form', 'create-notebook-name-input', '📓'.repeat(255))
  expect(create).toHaveBeenCalledOnce()

  await view.click(`rename-notebook-button-${regularNotebook.id}`)
  await run(`rename-notebook-form-${regularNotebook.id}`, `rename-notebook-name-input-${regularNotebook.id}`, '📓'.repeat(256))
  expect(rename).not.toHaveBeenCalled()
  await run(`rename-notebook-form-${regularNotebook.id}`, `rename-notebook-name-input-${regularNotebook.id}`, '📓'.repeat(255))
  expect(rename).toHaveBeenCalledOnce()
  view.wrapper.unmount()
})

test.each([
  ['a conflict', () => new NotebookApiError('The notebook has changed.', 409, {
    code: 'version_conflict',
    message: 'The notebook has changed.',
    resource_id: regularNotebook.id,
    current_version: 2,
    current_snapshot: { ...regularNotebook, row_version: 2 },
  }), 'Cuốn vở đã thay đổi ở nơi khác'],
  ['a missing notebook', () => new NotebookApiError('Notebook not found', 404), 'Cuốn vở không còn tồn tại'],
])('Story 7.16 AC-4: %s is explained in Vietnamese on rename and delete', async (_label, error, reason) => {
  vi.spyOn(notebooksApi, 'renameNotebook').mockRejectedValue(error())
  vi.spyOn(notebooksApi, 'deleteNotebook').mockRejectedValue(error())
  const view = await mountWorkspace()
  await view.click(`rename-notebook-button-${regularNotebook.id}`)
  await view.wrapper.get(`[data-testid="rename-notebook-form-${regularNotebook.id}"]`).trigger('submit')
  await flushPromises()
  expect(view.wrapper.get(`[data-testid="rename-notebook-error-${regularNotebook.id}"]`).text()).toContain(reason)

  await view.click(`delete-notebook-button-${regularNotebook.id}`)
  await view.click('confirm-dialog-confirm')
  expect(view.wrapper.get(`[data-testid="delete-error-${regularNotebook.id}"]`).text()).toContain(reason)
  expect(view.wrapper.text()).not.toMatch(/not found|has changed/)
  view.wrapper.unmount()
})

test('Story 7.9: the note delete dialog stays open while its request runs', async () => {
  let fail!: (reason: unknown) => void
  vi.spyOn(notesApi, 'deleteNote').mockReturnValue(new Promise((_resolve, reject) => { fail = reject }))
  const view = await setupManage()
  await view.openAction('note-menu-delete')
  await view.click('note-delete-confirm')

  await view.click('note-delete-cancel')
  await view.find('note-delete-dialog').trigger('keydown', { key: 'Escape' })
  // Neither the dialog's own cancel event nor another note takes the dialog away from its request.
  view.wrapper.findComponent(NoteDeleteDialog).vm.$emit('cancel')
  await flushPromises()
  expect(view.find('note-delete-dialog').exists()).toBe(true)
  expect(view.find('note-delete-label').text()).toBe('Ghi chú A')

  fail(new notesApi.NoteApiError('Lỗi máy chủ.', 500))
  await flushPromises()
  expect(view.find('note-delete-error').text()).toContain('Chưa xác định được ghi chú đã bị xóa hay chưa')
  await view.click('note-delete-cancel')
  expect(view.find('note-delete-dialog').exists()).toBe(false)

  view.wrapper.unmount()
})

test('Story 7.9: the notebook delete dialog stays open while its request runs and follows a native close', async () => {
  let fail!: (reason: unknown) => void
  vi.spyOn(notebooksApi, 'deleteNotebook').mockReturnValue(new Promise((_resolve, reject) => { fail = reject }))
  const view = await mountWorkspace()
  const dialog = () => view.wrapper.get('dialog[aria-labelledby="confirm-delete-title"]')
  const closeNatively = async () => {
    const element = dialog().element as HTMLDialogElement
    element.removeAttribute('open')
    element.dispatchEvent(new Event('close'))
    await flushPromises()
  }
  const open = () => view.click(`delete-notebook-button-${regularNotebook.id}`)

  // Closed by the browser, it is closed for the view as well and opens again.
  await open()
  await closeNatively()
  await open()
  expect(dialog().attributes('open')).toBeDefined()

  await view.click('confirm-dialog-confirm')
  await view.click('confirm-dialog-cancel')
  await dialog().trigger('cancel')
  await closeNatively()
  expect(dialog().attributes('open')).toBeDefined()
  expect(dialog().text()).toContain(regularNotebook.name)

  fail(new NotebookApiError('Lỗi máy chủ.', 500))
  await flushPromises()
  expect(dialog().attributes('open')).toBeUndefined()

  view.wrapper.unmount()
})

// Story 4.5: whole-note conflict dialog and remote-delete notice.
const LOCAL_BODY = 'Bản nháp trên máy này'
const savedSnapshot: Note = {
  ...noteA,
  title: 'Ghi chú A từ thiết bị khác',
  body: 'Nội dung đã lưu từ thiết bị khác',
  label: 'Ghi chú A từ thiết bị khác',
  row_version: 2,
  content_version: 2,
}

function versionConflict(snapshot: Note) {
  return new notesApi.NoteApiError('Ghi chú đã thay đổi.', 409, {
    message: 'Ghi chú đã thay đổi.',
    code: 'version_conflict',
    resource_id: snapshot.id,
    current_version: snapshot.content_version,
    current_snapshot: snapshot,
  })
}

/** Note A has an edit whose save the server refused as a conflict with `savedSnapshot`. */
async function setupConflict() {
  useNoteDraftsStore().setQueryClient(queryClient)
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const updateSpy = vi.spyOn(notesApi, 'updateNote').mockRejectedValueOnce(versionConflict(savedSnapshot))
  const view = await mountWorkspace()
  const find = (testId: string) => view.wrapper.find(`[data-testid="${testId}"]`)

  await view.wrapper.get('[data-testid="note-body-input"]').setValue(LOCAL_BODY)
  useNoteDraftsStore().flush(noteA.id)
  await flushPromises()
  return { ...view, find, updateSpy }
}

test('a conflict shows a notice in its editor and a marker on its list row, without opening the dialog', async () => {
  const view = await setupConflict()

  expect(view.updateSpy).toHaveBeenCalledTimes(1)
  expect(view.find('note-conflict-notice').exists()).toBe(true)
  expect(view.find('note-conflict-open').text()).toBe('Giải quyết xung đột')
  expect(view.find(`note-conflict-marker-${noteA.id}`).text()).toBe('Xung đột')
  expect(view.find(`note-conflict-marker-${noteB.id}`).exists()).toBe(false)
  expect(view.find('note-conflict-dialog').exists()).toBe(false)
  // The draft stays as typed; nothing is merged.
  expect(view.body().value).toBe(LOCAL_BODY)

  view.wrapper.unmount()
})

test('the dialog shows both versions, no default choice, and Escape closes it without a change', async () => {
  const view = await setupConflict()

  await view.click('note-conflict-open')
  expect(view.find('note-conflict-dialog').exists()).toBe(true)
  expect(view.find('note-conflict-local-body').text()).toBe(LOCAL_BODY)
  expect(view.find('note-conflict-saved-title').text()).toBe(savedSnapshot.title)
  expect(view.find('note-conflict-saved-body').text()).toBe(savedSnapshot.body)
  expect((view.find('note-conflict-confirm').element as HTMLButtonElement).disabled).toBe(true)

  await view.find('note-conflict-dialog').trigger('keydown', { key: 'Escape' })
  await flushPromises()
  expect(view.find('note-conflict-dialog').exists()).toBe(false)
  expect(view.updateSpy).toHaveBeenCalledTimes(1)
  expect(view.find('note-conflict-notice').exists()).toBe(true)
  expect(view.body().value).toBe(LOCAL_BODY)

  view.wrapper.unmount()
})

test('choosing the saved version shows the saved text marked saved without sending a request', async () => {
  const view = await setupConflict()

  await view.click('note-conflict-open')
  await view.find('note-conflict-choice-saved').setValue()
  await view.click('note-conflict-confirm')

  expect(view.updateSpy).toHaveBeenCalledTimes(1)
  expect(view.find('note-conflict-dialog').exists()).toBe(false)
  expect(view.find('note-conflict-notice').exists()).toBe(false)
  expect(view.find(`note-conflict-marker-${noteA.id}`).exists()).toBe(false)
  expect(view.title().value).toBe(savedSnapshot.title)
  expect(view.body().value).toBe(savedSnapshot.body)
  expect(view.find('note-save-status').text()).toBe('Đã lưu')

  view.wrapper.unmount()
})

test('choosing the local version shows "Đã lưu" only after the acknowledgement', async () => {
  const view = await setupConflict()
  let acknowledge!: (value: Awaited<ReturnType<typeof notesApi.updateNote>>) => void
  view.updateSpy.mockReturnValueOnce(new Promise((resolve) => { acknowledge = resolve }))

  await view.click('note-conflict-open')
  await view.find('note-conflict-choice-local').setValue()
  await view.click('note-conflict-confirm')

  // One whole-note save on top of the saved snapshot the owner saw; not acknowledged yet.
  expect(view.updateSpy).toHaveBeenCalledTimes(2)
  expect(view.updateSpy).toHaveBeenLastCalledWith(noteA.id, expect.objectContaining({
    base_version: savedSnapshot.content_version,
    title: noteA.title,
    body: LOCAL_BODY,
  }))
  expect(view.find('note-save-status').text()).toBe('Đang lưu…')
  expect(view.find('note-save-status').text()).not.toBe('Đã lưu')
  expect(view.find('note-conflict-dialog').exists()).toBe(true)

  acknowledge({
    note: { ...savedSnapshot, title: noteA.title, body: LOCAL_BODY, row_version: 3, content_version: 3 },
    account_revision: 3,
    data_epoch: 1,
  })
  await flushPromises()

  expect(view.find('note-conflict-dialog').exists()).toBe(false)
  expect(view.find('note-conflict-notice').exists()).toBe(false)
  expect(view.find('note-save-status').text()).toBe('Đã lưu')
  expect(view.body().value).toBe(LOCAL_BODY)

  view.wrapper.unmount()
})

test('Story 7.9: the late result of a conflict choice changes nothing in a dialog opened later', async () => {
  const view = await setupConflict()
  const answers: Array<(outcome: 'failed') => void> = []
  vi.spyOn(useNoteDraftsStore(), 'resolveConflict')
    .mockImplementation(() => new Promise((resolve) => { answers.push(resolve) }))
  const choose = async () => {
    await view.click(`note-conflict-marker-${noteA.id}`)
    await view.find('note-conflict-choice-local').setValue()
    await view.click('note-conflict-confirm')
  }

  await choose()
  await view.click('note-conflict-close')
  expect(view.find('note-conflict-dialog').exists()).toBe(true)

  // Another note closes the dialog; opened again it belongs to its own request only.
  await view.click(`note-item-${noteB.id}`)
  await choose()
  answers[0]!('failed')
  await flushPromises()
  expect(view.find('note-conflict-error').exists()).toBe(false)
  expect(view.find('note-conflict-confirm').attributes('aria-busy')).toBe('true')

  answers[1]!('failed')
  await flushPromises()
  expect(view.find('note-conflict-error').exists()).toBe(true)
  expect(view.find('note-conflict-confirm').attributes('aria-busy')).toBe('false')

  view.wrapper.unmount()
})

test('a server change after the choice shows a new conflict with the newer saved version', async () => {
  const view = await setupConflict()
  const newer: Note = { ...savedSnapshot, body: 'Bản lưu mới hơn nữa', row_version: 3, content_version: 3 }
  view.updateSpy.mockRejectedValueOnce(versionConflict(newer))

  await view.click('note-conflict-open')
  await view.find('note-conflict-choice-local').setValue()
  await view.click('note-conflict-confirm')

  expect(view.find('note-conflict-dialog').exists()).toBe(true)
  expect(view.find('note-conflict-error').text()).toContain('lại thay đổi ở nơi khác')
  expect(view.find('note-conflict-saved-body').text()).toBe('Bản lưu mới hơn nữa')
  expect((view.find('note-conflict-confirm').element as HTMLButtonElement).disabled).toBe(true)

  view.wrapper.unmount()
})

test('Story 7.16 AC-4: the dialog shows why the server refused the chosen local version', async () => {
  const view = await setupConflict()
  view.updateSpy.mockRejectedValueOnce(new notesApi.NoteApiError('Validation failed', 422, undefined, {
    message: 'Validation failed', errors: { title: ['Tiêu đề tối đa 255 ký tự.'] },
  }))

  await view.click('note-conflict-open')
  await view.find('note-conflict-choice-local').setValue()
  await view.click('note-conflict-confirm')

  expect(view.find('note-conflict-dialog').exists()).toBe(true)
  expect(view.find('note-conflict-error').text()).toContain('Tiêu đề tối đa 255 ký tự.')
  view.wrapper.unmount()
})

test('Story 7.16 AC-4: after an unknown outcome the dialog stays open with its text and repeats the identical choice', async () => {
  const view = await setupConflict()
  view.updateSpy.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce({
    note: { ...savedSnapshot, title: noteA.title, body: LOCAL_BODY, row_version: 3, content_version: 3 },
    account_revision: 3,
    data_epoch: 1,
  })

  await view.click('note-conflict-open')
  await view.find('note-conflict-choice-local').setValue()
  await view.click('note-conflict-confirm')

  expect(view.find('note-conflict-dialog').exists()).toBe(true)
  expect(view.find('note-conflict-error').text()).toContain('Chưa xác định được kết quả lưu')
  expect(view.find('note-conflict-local-body').text()).toBe(LOCAL_BODY)
  // The sent choice waits for its answer, so the other one cannot be taken instead.
  expect(view.find('note-conflict-choice-saved').attributes('disabled')).toBeDefined()

  await view.click('note-conflict-confirm')
  expect(view.updateSpy).toHaveBeenCalledTimes(3)
  expect(view.updateSpy.mock.calls[2]).toEqual(view.updateSpy.mock.calls[1])
  expect(view.find('note-conflict-dialog').exists()).toBe(false)
  view.wrapper.unmount()
})

test('the dialog opens from the list marker on that note only and never over another open note', async () => {
  const view = await setupConflict()

  // Another note is open: no dialog and no conflict notice cover it.
  await view.click(`note-item-${noteB.id}`)
  expect(view.title().value).toBe('Ghi chú B')
  expect(view.find('note-conflict-dialog').exists()).toBe(false)
  expect(view.find('note-conflict-notice').exists()).toBe(false)
  expect(view.find(`note-conflict-marker-${noteA.id}`).exists()).toBe(true)

  // The marker brings its own note into the editor first, then opens its dialog.
  await view.click(`note-conflict-marker-${noteA.id}`)
  expect(view.title().value).toBe('Ghi chú A')
  expect(view.find('note-conflict-dialog').exists()).toBe(true)
  expect(view.find('note-conflict-local-body').text()).toBe(LOCAL_BODY)

  // Leaving that note closes the dialog instead of keeping it over another note.
  await view.find('note-conflict-close').trigger('click')
  await view.click('note-conflict-open')
  expect(view.find('note-conflict-dialog').exists()).toBe(true)
  await view.click(`note-item-${noteB.id}`)
  expect(view.find('note-conflict-dialog').exists()).toBe(false)
  expect(view.title().value).toBe('Ghi chú B')

  view.wrapper.unmount()
})

async function setupRemoteDeleted() {
  useNoteDraftsStore().setQueryClient(queryClient)
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const updateSpy = vi.spyOn(notesApi, 'updateNote')
    .mockRejectedValue(new notesApi.NoteApiError('Không tìm thấy ghi chú.', 404))
  const view = await mountWorkspace()
  const find = (testId: string) => view.wrapper.find(`[data-testid="${testId}"]`)

  await view.wrapper.get('[data-testid="note-body-input"]').setValue(LOCAL_BODY)
  useNoteDraftsStore().flush(noteA.id)
  await flushPromises()
  return { ...view, find, updateSpy }
}

test('a remote-deleted note shows the notice with its text read-only and no further save', async () => {
  const view = await setupRemoteDeleted()

  expect(view.updateSpy).toHaveBeenCalledTimes(1)
  expect(view.find('note-remote-deleted-notice').text()).toContain('đã bị xóa ở thiết bị khác')
  expect(view.find(`note-mark-${noteA.id}`).text()).toBe('Đã bị xóa')
  expect(view.title().value).toBe('Ghi chú A')
  expect(view.body().value).toBe(LOCAL_BODY)
  expect(view.title().readOnly).toBe(true)
  expect(view.body().readOnly).toBe(true)
  expect(view.find('note-menu-button').exists()).toBe(false)
  expect(view.find('note-conflict-notice').exists()).toBe(false)

  // Typing into it changes nothing and sends nothing.
  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Gõ thêm')
  expect(useNoteDraftsStore().getDraft(noteA.id)?.body).toBe(LOCAL_BODY)
  expect(view.updateSpy).toHaveBeenCalledTimes(1)

  view.wrapper.unmount()
})

test('the copy action copies the title and body of the remote-deleted draft', async () => {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  const view = await setupRemoteDeleted()

  await view.click('note-remote-deleted-copy')

  expect(writeText).toHaveBeenCalledWith(`Ghi chú A\n\n${LOCAL_BODY}`)
  expect(view.find('note-remote-deleted-copy-status').text()).toContain('Đã sao chép')

  writeText.mockRejectedValueOnce(new Error('denied'))
  await view.click('note-remote-deleted-copy')
  expect(view.find('note-remote-deleted-copy-status').text()).toContain('Không sao chép được')

  view.wrapper.unmount()
  Reflect.deleteProperty(navigator, 'clipboard')
})

test('closing a remote-deleted draft asks to discard it and then removes the note from the view', async () => {
  const view = await setupRemoteDeleted()

  await view.click('note-remote-deleted-close')
  expect(view.find('note-remote-deleted-confirm').exists()).toBe(true)
  // Keeping it changes nothing.
  await view.click('note-remote-deleted-keep')
  expect(view.find('note-remote-deleted-confirm').exists()).toBe(false)
  expect(view.find('note-remote-deleted-notice').exists()).toBe(true)
  expect(view.body().value).toBe(LOCAL_BODY)

  await view.click('note-remote-deleted-close')
  await view.click('note-remote-deleted-discard')

  expect(view.find(`note-row-${noteA.id}`).exists()).toBe(false)
  expect(view.find('note-remote-deleted-notice').exists()).toBe(false)
  expect(useNoteDraftsStore().getDraft(noteA.id)).toBeUndefined()
  expect(view.title().value).toBe('Ghi chú B')
  expect(view.updateSpy).toHaveBeenCalledTimes(1)

  view.wrapper.unmount()
})

test('a list refetch without a note that has an unsaved draft leaves it editable until its save answers 404', async () => {
  useNoteDraftsStore().setQueryClient(queryClient)
  const updateSpy = vi.spyOn(notesApi, 'updateNote')
    .mockRejectedValue(new notesApi.NoteApiError('Không tìm thấy ghi chú.', 404))
  const view = await mountWorkspace()
  const find = (testId: string) => view.wrapper.find(`[data-testid="${testId}"]`)

  await view.wrapper.get('[data-testid="note-body-input"]').setValue(LOCAL_BODY)
  expect(find('note-remote-deleted-notice').exists()).toBe(false)

  // Another device deleted note A: the next list no longer holds it, which alone concludes nothing.
  vi.mocked(notesApi.getNotebookNotes).mockImplementation(async () => ({ notes: [noteB] }))
  await queryClient.refetchQueries({ queryKey: ['notes', defaultNotebook.id] })
  await flushPromises()

  expect(find('note-remote-deleted-notice').exists()).toBe(false)
  expect(view.body().value).toBe(LOCAL_BODY)
  expect(view.body().readOnly).toBe(false)
  expect(updateSpy).not.toHaveBeenCalled()

  useNoteDraftsStore().flush(noteA.id)
  await flushPromises()

  expect(updateSpy).toHaveBeenCalledTimes(1)
  expect(find('note-remote-deleted-notice').text()).toContain('đã bị xóa ở thiết bị khác')
  expect(view.body().value).toBe(LOCAL_BODY)
  expect(view.title().readOnly).toBe(true)
  expect(view.body().readOnly).toBe(true)
  expect(useNoteDraftsStore().getDraft(noteA.id)?.status).toBe('remote_deleted')

  view.wrapper.unmount()
})

// Story 7.8: the open note or its notebook disappears on another device.
/** The keys the owner goes on typing reach whatever has the focus, as in a browser. */
async function typeOn(text: string) {
  const field = document.activeElement as HTMLElement
  for (const key of [...text, 'Enter', ' ']) {
    field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
      field.value += key
      field.dispatchEvent(new Event('input', { bubbles: true }))
    } else if (field instanceof HTMLButtonElement && (key === 'Enter' || key === ' ')) {
      field.click()
    }
    field.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }))
  }
  await flushPromises()
}

async function openNoteAndFocus(narrow: boolean, url = '/notes') {
  mockViewport(narrow)
  const updateSpy = vi.spyOn(notesApi, 'updateNote').mockReturnValue(new Promise(() => {}))
  const createSpy = vi.spyOn(notesApi, 'createNote').mockReturnValue(new Promise(() => {}))
  const view = await mountWorkspace(url)
  if (narrow) {
    await view.click(`notebook-item-${defaultNotebook.id}`)
    await view.click(`note-item-${noteA.id}`)
  }
  expect(view.title().value).toBe('Ghi chú A')
  view.body().focus()
  expect(document.activeElement).toBe(view.body())
  const find = (testId: string) => view.wrapper.find(`[data-testid="${testId}"]`)
  return {
    ...view,
    find,
    async expectClosed(notebookName: string) {
      const drafts = () => JSON.stringify(Object.values(useNoteDraftsStore().drafts).map(({ noteId, title, body, status }) => [noteId, title, body, status]))
      expect(find('note-title-input').exists()).toBe(false)
      expect(find('selected-notebook-title').text()).toBe(notebookName)
      expect(document.activeElement).toBe(view.wrapper.get(`[aria-label="${LIST}"]`).element)
      expect(view.hidden(LIST)).toBe(false)
      expect(view.router.currentRoute.value.query.note).toBeUndefined()

      const before = drafts()
      await typeOn('gõ tiếp')
      expect(drafts()).toBe(before)
      expect(find('note-title-input').exists()).toBe(false)
      expect(updateSpy).not.toHaveBeenCalled()
      expect(createSpy).not.toHaveBeenCalled()
    },
  }
}

const refetchLists = async () => {
  await Promise.all([queryClient.refetchQueries({ queryKey: ['notebooks'] }), queryClient.refetchQueries({ queryKey: ['notes'], type: 'active' })])
  await settleReloads()
}

test.each([['wide', false], ['narrow', true]] as const)('Story 7.8 AC-5: a refetch without the open clean note opens no other note on a %s screen', async (_label, narrow) => {
  const view = await openNoteAndFocus(narrow)

  vi.mocked(notesApi.getNotebookNotes).mockImplementation(async () => ({ notes: [noteB] }))
  await refetchLists()

  expect(useNoteDraftsStore().getDraft(noteA.id)).toBeUndefined()
  expect(view.find(`note-item-${noteA.id}`).exists()).toBe(false)
  expect(view.find('note-gone-notice').text()).toContain('Ghi chú bạn đang mở đã bị xóa hoặc chuyển')
  await view.expectClosed(defaultNotebook.name)

  // The next refreshes open nothing either; only the owner does.
  await refetchLists()
  await view.expectClosed(defaultNotebook.name)
  await view.click(`note-item-${noteB.id}`)
  expect(view.title().value).toBe('Ghi chú B')
  expect(view.find('note-gone-notice').exists()).toBe(false)

  view.wrapper.unmount()
})

test.each([['wide', false], ['narrow', true]] as const)('Story 7.8 AC-5: a refetch without the open notebook opens no other note on a %s screen', async (_label, narrow) => {
  const other: Notebook = { ...regularNotebook, is_default: true }
  const noteC: Note = { ...serverNote('note-c', 'Ghi chú C', 'Nội dung C'), notebook_id: other.id }
  const view = await openNoteAndFocus(narrow)

  vi.mocked(notebooksApi.getNotebooks).mockResolvedValue({ notebooks: [other] })
  vi.mocked(notesApi.getNotebookNotes).mockImplementation(async (id) => {
    if (id !== other.id) throw new notesApi.NoteApiError('Không tìm thấy cuốn vở.', 404)
    return { notes: [noteC] }
  })
  await refetchLists()

  expect(view.find('note-gone-notice').text()).toContain('Cuốn vở bạn đang mở không còn')
  expect(view.find(`note-item-${noteC.id}`).exists()).toBe(true)
  await view.expectClosed(other.name)
  expect(view.router.currentRoute.value.query.notebook).toBe(other.id)

  await view.click('note-gone-notice-dismiss')
  expect(view.find('note-gone-notice').exists()).toBe(false)
  view.wrapper.unmount()
})

test('Story 7.8 AC-5: a note that another device adds to an empty notebook does not take the focus', async () => {
  const view = await mountWorkspace(`/notes?notebook=${regularNotebook.id}`)
  await view.click('create-notebook-button')
  const field = view.wrapper.get('[data-testid="create-notebook-name-input"]').element
  expect(document.activeElement).toBe(field)

  const added: Note = { ...serverNote('note-added', 'Từ máy khác', 'Nội dung'), notebook_id: regularNotebook.id }
  vi.mocked(notesApi.getNotebookNotes).mockImplementation(async (id) => ({ notes: id === regularNotebook.id ? [added] : [noteA] }))
  await refetchLists()

  expect(view.wrapper.find(`[data-testid="note-item-${added.id}"]`).exists()).toBe(true)
  expect(document.activeElement).toBe(field)
  expect(view.wrapper.find('[data-testid="note-title-input"]').exists()).toBe(false)
  view.wrapper.unmount()
})

test('Story 7.8 AC-5: a first load opens the newest note without a notice', async () => {
  const view = await mountWorkspace()
  expect(view.title().value).toBe('Ghi chú A')
  expect(view.wrapper.find('[data-testid="note-gone-notice"]').exists()).toBe(false)
  view.wrapper.unmount()
})

test('Story 7.8 AC-5: a delete by this device opens the neighbour, also when a refreshed list arrives before its answer', async () => {
  let answer!: () => void
  vi.spyOn(notesApi, 'deleteNote').mockReturnValue(new Promise((resolve) => {
    answer = () => resolve({ deleted_note_id: noteA.id, notebook_id: defaultNotebook.id, account_revision: 2, data_epoch: 1 })
  }))
  const view = await setupManage()
  await view.openAction('note-menu-delete')
  await view.click('note-delete-confirm')

  vi.mocked(notesApi.getNotebookNotes).mockImplementation(async () => ({ notes: [noteB] }))
  await refetchLists()
  answer()
  await settleReloads()

  expect(view.find('note-delete-dialog').exists()).toBe(false)
  expect(view.title().value).toBe('Ghi chú B')
  expect(document.activeElement).toBe(view.find(`note-item-${noteB.id}`).element)
  expect(view.find('note-gone-notice').exists()).toBe(false)
  view.wrapper.unmount()
})

test('Story 7.8 AC-3: a failed refresh keeps the notebooks and notes already shown', async () => {
  const view = await mountWorkspace()
  vi.mocked(notebooksApi.getNotebooks).mockRejectedValue(new Error('offline'))
  vi.mocked(notesApi.getNotebookNotes).mockRejectedValue(new Error('offline'))
  await refetchLists()

  expect(view.wrapper.find(`[data-testid="notebook-item-${regularNotebook.id}"]`).exists()).toBe(true)
  expect(view.wrapper.find(`[data-testid="note-item-${noteB.id}"]`).exists()).toBe(true)
  expect(view.title().value).toBe('Ghi chú A')
  view.wrapper.unmount()
})

// Story 7.12: empty texts, focus and the client ID in the location.
const never = () => new Promise<never>(() => {})
const failLoad = () => Promise.reject(new Error('Network failure'))

test.each(['pending', 'failed', 'offline'] as const)('Story 7.12 AC-1: a %s first load of the notebooks shows no empty text', async (state) => {
  onlineManager.setOnline(state !== 'offline')
  vi.spyOn(notebooksApi, 'getNotebooks').mockImplementation(state === 'failed' ? failLoad : never)
  const wrapper = mount(NotesView, { global: { plugins: [[VueQueryPlugin, { queryClient }]] } })
  await flushPromises()

  expect(wrapper.find('[data-testid="notebooks-empty"]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('Chọn hoặc tạo một cuốn vở')
  const shown = { pending: 'Đang tải danh sách vở…', failed: 'Không thể tải danh sách cuốn vở.', offline: 'Đang mất mạng' }
  expect(wrapper.text()).toContain(shown[state])
  wrapper.unmount()
})

/** The notebooks are cached; the notes of the open one load for the first time, with the editor pane in the location. */
async function mountWithoutNotes(narrow: boolean, load: () => Promise<never>) {
  mockViewport(narrow)
  queryClient.setQueryData(['notebooks'], { notebooks: [defaultNotebook, regularNotebook] })
  queryClient.setQueryDefaults(['notebooks'], { staleTime: Infinity })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/notes', component: NotesView }] })
  await router.push(`/notes?notebook=${defaultNotebook.id}&note=${noteA.id}&pane=editor`)
  vi.mocked(notesApi.getNotebookNotes).mockImplementation(load)
  const wrapper = mount(NotesView, { attachTo: document.body, global: { plugins: [[VueQueryPlugin, { queryClient }], router] } })
  await flushPromises()
  return wrapper
}

test.each([
  ['pending', false], ['failed', false], ['offline', false],
  ['pending', true], ['failed', true], ['offline', true],
] as const)('Story 7.12 AC-1: a %s first load of the notes shows no empty text in the list or the editor pane (narrow: %s)', async (state, narrow) => {
  onlineManager.setOnline(state !== 'offline')
  const wrapper = await mountWithoutNotes(narrow, state === 'failed' ? failLoad : never)

  const shown = { pending: 'Đang tải', failed: 'Không thể tải danh sách ghi chú.', offline: 'Đang mất mạng' }
  for (const label of [LIST, EDITOR]) {
    const section = wrapper.get(`[aria-label="${label}"]`)
    expect(section.text()).toContain(shown[state])
    expect(section.text()).not.toContain('Ghi lại ý tưởng đầu tiên của bạn.')
  }
  expect(wrapper.find('[data-testid="empty-create-note-button"]').exists()).toBe(false)

  expect(wrapper.find('[data-testid="editor-back-button"]').exists()).toBe(narrow)
  wrapper.unmount()
})

test('Story 7.12 AC-1: a narrow editor pane without a note leads back to the list, and its retry shows the empty state', async () => {
  const wrapper = await mountWithoutNotes(true, failLoad)
  vi.mocked(notesApi.getNotebookNotes).mockResolvedValue({ notes: [] })
  await wrapper.get('[data-testid="editor-retry-load-notes-button"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('[data-testid="notebook-notes-empty"]').exists()).toBe(true)
  expect(wrapper.find('[data-testid="empty-create-note-button"]').exists()).toBe(true)
  wrapper.unmount()

  queryClient.removeQueries({ queryKey: ['notes'] })
  const failed = await mountWithoutNotes(true, failLoad)
  const list = () => failed.get(`[aria-label="${LIST}"]`).element as HTMLElement
  expect(list().style.display).toBe('none')
  await failed.get('[data-testid="editor-back-button"]').trigger('click')
  await flushPromises()
  expect(list().style.display).toBe('')
  failed.unmount()
})

test('Story 7.12 AC-2: a failed refresh says so above the notebooks and notes already shown, with a retry', async () => {
  const view = await mountWorkspace()
  vi.mocked(notebooksApi.getNotebooks).mockRejectedValue(new Error('offline'))
  vi.mocked(notesApi.getNotebookNotes).mockRejectedValue(new Error('offline'))
  await refetchLists()

  expect(view.wrapper.find(`[data-testid="notebook-item-${regularNotebook.id}"]`).exists()).toBe(true)
  expect(view.wrapper.find(`[data-testid="note-item-${noteB.id}"]`).exists()).toBe(true)
  expect(view.wrapper.get('[data-testid="notebooks-load-error"]').text()).toContain('Không thể tải lại')
  expect(view.wrapper.get('[data-testid="notes-load-error"]').text()).toContain('Không thể tải lại')

  vi.mocked(notebooksApi.getNotebooks).mockResolvedValue({ notebooks: [defaultNotebook, regularNotebook] })
  vi.mocked(notesApi.getNotebookNotes).mockResolvedValue({ notes: [noteA, noteB] })
  await view.click('retry-load-button')
  await view.click('retry-load-notes-button')
  expect(view.wrapper.find('[data-testid="notebooks-load-error"]').exists()).toBe(false)
  expect(view.wrapper.find('[data-testid="notes-load-error"]').exists()).toBe(false)
  view.wrapper.unmount()
})

test('Story 7.12 AC-1: a new note not saved yet stays reachable while its list cannot be loaded', async () => {
  vi.spyOn(notesApi, 'createNote').mockReturnValue(new Promise(() => {}))
  const view = await mountWorkspace()
  onlineManager.setOnline(false)
  await view.click(`notebook-item-${regularNotebook.id}`)
  await view.click('create-note-button')
  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Viết khi mất mạng')
  await view.click('create-note-button')

  expect(view.wrapper.get(`[aria-label="${LIST}"]`).text()).toContain('Đang mất mạng')
  await view.click('pending-note-item')
  expect(view.body().value).toBe('Viết khi mất mạng')
  view.wrapper.unmount()
})

test.each(['cached', 'late'] as const)('Story 7.12 AC-3: a notebook delete leaves the focus on the notebook above, which has notes in a %s list', async (kind) => {
  vi.spyOn(notebooksApi, 'deleteNotebook').mockResolvedValue({
    deleted_notebook_id: regularNotebook.id, account_revision: 2, data_epoch: 1,
  })
  const updateSpy = vi.spyOn(notesApi, 'updateNote').mockReturnValue(new Promise(() => {}))
  const view = await mountWorkspace(`/notes?notebook=${regularNotebook.id}`)
  let answer = () => {}
  if (kind === 'cached') {
    await view.click(`notebook-item-${defaultNotebook.id}`)
    await view.click(`notebook-item-${regularNotebook.id}`)
  } else {
    vi.mocked(notesApi.getNotebookNotes).mockReturnValue(new Promise((resolve) => {
      answer = () => resolve({ notes: [noteA, noteB] })
    }))
  }

  await view.click(`delete-notebook-button-${regularNotebook.id}`)
  await view.click('confirm-dialog-confirm')
  const above = view.wrapper.get(`[data-testid="notebook-item-${defaultNotebook.id}"]`).element
  expect(document.activeElement).toBe(above)
  answer()
  await flushPromises()

  expect(view.title().value).toBe('Ghi chú A')
  expect(document.activeElement).toBe(above)
  await typeOn('gõ tiếp')
  expect(view.body().value).toBe(noteA.body)
  expect(updateSpy).not.toHaveBeenCalled()
  view.wrapper.unmount()
})

test('Story 7.12 AC-3: opening the page or a note takes no focus, and a note just created does', async () => {
  const view = await mountWorkspace()
  expect(view.title().value).toBe('Ghi chú A')
  expect(document.activeElement).toBe(document.body)

  await view.click(`notebook-item-${regularNotebook.id}`)
  await view.click(`notebook-item-${defaultNotebook.id}`)
  expect(view.title().value).toBe('Ghi chú A')
  expect(document.activeElement).toBe(document.body)

  await view.click('create-note-button')
  expect(document.activeElement).toBe(view.body())
  view.wrapper.unmount()
})

test('Story 7.12 AC-3: a client ID in the location is replaced on the first render, and a delete then opens the neighbour', async () => {
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const created: Note = { ...serverNote('note-created', '', 'Vừa tạo'), label: 'Vừa tạo' }
  vi.spyOn(notesApi, 'createNote').mockResolvedValue({ note: created, account_revision: 2, data_epoch: 1 })
  vi.spyOn(notesApi, 'deleteNote').mockResolvedValue({
    deleted_note_id: created.id, notebook_id: defaultNotebook.id, account_revision: 3, data_epoch: 1,
  })
  // The note was created and saved while the page was elsewhere; Back returns to its first location.
  const drafts = useNoteDraftsStore()
  const clientId = drafts.createDraft(defaultNotebook.id)!
  drafts.editDraft(clientId, { body: 'Vừa tạo' })
  drafts.flush(clientId)
  await flushPromises()
  expect(drafts.getDraft(clientId)?.noteId).toBe(created.id)
  queryClient.setQueryData(['notebooks'], { notebooks: [defaultNotebook, regularNotebook] })
  queryClient.setQueryData(['notes', defaultNotebook.id], { notes: [created, noteA, noteB] })
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } })

  const view = await mountWorkspace(`/notes?notebook=${defaultNotebook.id}&note=${clientId}`)
  expect(view.router.currentRoute.value.query.note).toBe(created.id)
  expect(view.body().value).toBe('Vừa tạo')

  await view.click('note-menu-button')
  await view.click('note-menu-delete')
  await view.click('note-delete-confirm')
  expect(view.title().value).toBe('Ghi chú A')
  expect(document.activeElement).toBe(view.wrapper.get(`[data-testid="note-item-${noteA.id}"]`).element)
  view.wrapper.unmount()
})

// Story 7.4: a note moved or deleted on another device keeps its draft reachable.
const TYPED = 'Đang gõ trên máy này'

/** Note A is being edited; `answer` settles its save, which is on the wire. */
async function setupTyping() {
  useNoteDraftsStore().setQueryClient(queryClient)
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  let answer!: (value: Awaited<ReturnType<typeof notesApi.updateNote>>) => void
  const updateSpy = vi.spyOn(notesApi, 'updateNote')
    .mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    .mockReturnValue(new Promise(() => {}))
  const view = await mountWorkspace()
  const find = (testId: string) => view.wrapper.find(`[data-testid="${testId}"]`)
  return {
    ...view,
    find,
    updateSpy,
    async typeAndSave() {
      const editor = view.body()
      editor.focus()
      await view.wrapper.get('[data-testid="note-body-input"]').setValue(TYPED)
      useNoteDraftsStore().flush(noteA.id)
      await flushPromises()
      return editor
    },
    async answerFrom(notebookId: string) {
      const saved: Note = {
        ...noteA, notebook_id: notebookId, body: TYPED, row_version: 3, content_version: 2, membership_version: 2,
      }
      vi.mocked(notesApi.getNotebookNotes).mockImplementation(async (id) => ({
        notes: id === notebookId ? [saved] : id === defaultNotebook.id ? [noteB] : [],
      }))
      answer({ note: saved, account_revision: 2, data_epoch: 1 })
      await flushPromises()
    },
    rest: settleReloads,
  }
}

/** Lets the list reloads and their timer turns end; a reload left running would reach the stores of the next test. */
async function settleReloads() {
  await new Promise((resolve) => setTimeout(resolve, 30))
  await flushPromises()
}

test.each([
  ['has no cached list', false],
  ['has a cached list that lacks the note', true],
])('the editor keeps its element and focus and the selection follows when a save answer names a notebook that %s', async (_case, cached) => {
  const view = await setupTyping()
  if (cached) {
    await view.click(`notebook-item-${regularNotebook.id}`)
    await view.click(`notebook-item-${defaultNotebook.id}`)
    await view.click(`note-item-${noteA.id}`)
  }
  expect(queryClient.getQueryData(['notes', regularNotebook.id])).toEqual(cached ? { notes: [] } : undefined)
  const historyLength = vi.spyOn(view.router, 'push')
  const editor = await view.typeAndSave()

  await view.answerFrom(regularNotebook.id)
  for (const settle of [async () => {}, view.rest]) {
    await settle()
    expect(view.body()).toBe(editor)
    expect(document.activeElement).toBe(editor)
    expect(editor.value).toBe(TYPED)
    expect(view.find('selected-notebook-title').text()).toBe(regularNotebook.name)
    expect(view.find('editor-notebook-name').text()).toBe(regularNotebook.name)
  }
  expect(view.find(`note-row-${noteA.id}`).exists()).toBe(true)
  expect(view.router.currentRoute.value.query).toMatchObject({ notebook: regularNotebook.id, note: noteA.id })
  // The location is replaced, not pushed.
  expect(historyLength).not.toHaveBeenCalled()

  // Typing goes on in the same draft.
  await view.wrapper.get('[data-testid="note-body-input"]').setValue(`${TYPED}, gõ tiếp`)
  expect(useNoteDraftsStore().getDraft(noteA.id)).toMatchObject({
    body: `${TYPED}, gõ tiếp`, status: 'dirty', notebookId: regularNotebook.id,
  })

  view.wrapper.unmount()
})

test.each([
  ['still', [defaultNotebook]],
  ['no longer', []],
])('the editor stays open until a notebook that is not listed yet is loaded, when the old notebook is %s listed', async (_case, kept) => {
  const other: Notebook = { ...regularNotebook, id: 'nb-other-device', name: 'Vở từ thiết bị khác' }
  const view = await setupTyping()
  const editor = await view.typeAndSave()
  let load!: () => void
  vi.mocked(notebooksApi.getNotebooks).mockReturnValue(new Promise((resolve) => {
    load = () => resolve({ notebooks: [...kept, regularNotebook, other] })
  }))

  await view.answerFrom(other.id)
  await view.rest()
  expect(view.body()).toBe(editor)
  expect(document.activeElement).toBe(editor)
  expect(view.find('selected-notebook-title').text()).toBe(defaultNotebook.name)

  load()
  await view.rest()
  expect(view.body()).toBe(editor)
  expect(document.activeElement).toBe(editor)
  expect(editor.value).toBe(TYPED)
  expect(view.find('selected-notebook-title').text()).toBe(other.name)
  expect(view.find(`note-row-${noteA.id}`).exists()).toBe(true)
  expect(view.router.currentRoute.value.query).toMatchObject({ notebook: other.id, note: noteA.id })

  view.wrapper.unmount()
})

test('a conflict that names another notebook keeps the editor open there and its row opens it again', async () => {
  const view = await setupConflictIn(regularNotebook.id)
  expect(view.find('selected-notebook-title').text()).toBe(regularNotebook.name)
  expect(view.find('note-conflict-notice').exists()).toBe(true)
  expect(view.body().value).toBe(LOCAL_BODY)

  // Another note is opened; the conflicting draft is reached again from the announcement.
  await view.click(`notebook-item-${defaultNotebook.id}`)
  expect(view.title().value).toBe('Ghi chú B')
  await view.click(`note-save-open-${noteA.id}`)
  expect(view.find('selected-notebook-title').text()).toBe(regularNotebook.name)
  expect(view.body().value).toBe(LOCAL_BODY)
  expect(document.activeElement).toBe(view.body())

  // The reloads end by themselves: a list that lacks the note never starts another one.
  await settleReloads()
  const loads = vi.mocked(notesApi.getNotebookNotes).mock.calls.length
  await settleReloads()
  expect(notesApi.getNotebookNotes).toHaveBeenCalledTimes(loads)
  expect(view.find('selected-notebook-title').text()).toBe(regularNotebook.name)
  expect(view.body().value).toBe(LOCAL_BODY)

  view.wrapper.unmount()
})

/** Note A has an edit refused by a conflict with a snapshot in another notebook, whose list does not hold it. */
async function setupConflictIn(notebookId: string) {
  useNoteDraftsStore().setQueryClient(queryClient)
  vi.spyOn(notesApi, 'updateNote').mockRejectedValueOnce(versionConflict({ ...savedSnapshot, notebook_id: notebookId, membership_version: 2 }))
  const view = await mountWorkspace()
  vi.mocked(notesApi.getNotebookNotes).mockImplementation(async (id) => ({ notes: id === defaultNotebook.id ? [noteB] : [] }))
  await view.wrapper.get('[data-testid="note-body-input"]').setValue(LOCAL_BODY)
  useNoteDraftsStore().flush(noteA.id)
  await flushPromises()
  return { ...view, find: (testId: string) => view.wrapper.find(`[data-testid="${testId}"]`) }
}

test.each([
  ['in its notebook', false],
  ['in the default notebook when its own is gone', true],
])('a remote-deleted draft that is neither listed nor open is reached by its row and its announcement %s', async (_case, notebookGone) => {
  const home = notebookGone ? defaultNotebook : regularNotebook
  const noteC: Note = { ...serverNote('note-c', 'Ghi chú C', 'Nội dung C'), notebook_id: regularNotebook.id }
  useNoteDraftsStore().setQueryClient(queryClient)
  const updateSpy = vi.spyOn(notesApi, 'updateNote')
    .mockRejectedValue(new notesApi.NoteApiError('Không tìm thấy ghi chú.', 404))
  const view = await mountWorkspace()
  const find = (testId: string) => view.wrapper.find(`[data-testid="${testId}"]`)
  const drafts = useNoteDraftsStore()
  drafts.hydrate(noteC)
  drafts.editDraft(noteC.id, { body: LOCAL_BODY })
  drafts.flush(noteC.id)
  await flushPromises()
  if (notebookGone) {
    vi.mocked(notebooksApi.getNotebooks).mockResolvedValue({ notebooks: [defaultNotebook] })
    await queryClient.refetchQueries({ queryKey: ['notebooks'] })
    await flushPromises()
  }
  expect(view.title().value).toBe('Ghi chú A')
  expect(drafts.getDraft(noteC.id)).toMatchObject({ status: 'remote_deleted', body: LOCAL_BODY })

  const expectNotice = () => {
    expect(find('selected-notebook-title').text()).toBe(home.name)
    expect(find('note-remote-deleted-notice').exists()).toBe(true)
    expect(view.body().value).toBe(LOCAL_BODY)
  }

  // The announcement opens it.
  await view.click(`note-save-open-${noteC.id}`)
  expectNotice()
  expect(find(`note-save-open-${noteC.id}`).exists()).toBe(false)

  // Its row, with the mark of any other row, opens it.
  await view.click(`notebook-item-${defaultNotebook.id}`)
  await view.click(`note-item-${noteB.id}`)
  if (!notebookGone) await view.click(`notebook-item-${regularNotebook.id}`)
  expect(find(`note-row-${noteC.id}`).text()).toContain('Đã bị xóa')
  await view.click(`note-item-${noteC.id}`)
  expectNotice()

  // Discarding removes both.
  await view.click('note-remote-deleted-close')
  await view.click('note-remote-deleted-discard')
  expect(find(`note-row-${noteC.id}`).exists()).toBe(false)
  expect(find(`note-save-open-${noteC.id}`).exists()).toBe(false)
  expect(find('note-save-announcement').text()).toBe('')
  expect(drafts.getDraft(noteC.id)).toBeUndefined()
  expect(updateSpy).toHaveBeenCalledTimes(1)
  await settleReloads()

  view.wrapper.unmount()
})

test('the rename form sends the row_version it was opened with after the notebook list was refreshed', async () => {
  const renameSpy = vi.spyOn(notebooksApi, 'renameNotebook')
    .mockRejectedValue(new NotebookApiError('Cuốn vở đã thay đổi ở nơi khác.', 409))
  const view = await mountWorkspace()
  await view.click(`rename-notebook-button-${regularNotebook.id}`)
  await view.wrapper.get(`[data-testid="rename-notebook-name-input-${regularNotebook.id}"]`).setValue('Tên của máy này')

  const renamed: Notebook = { ...regularNotebook, name: 'Tên từ thiết bị khác', row_version: 2 }
  vi.mocked(notebooksApi.getNotebooks).mockResolvedValue({ notebooks: [defaultNotebook, renamed] })
  await queryClient.refetchQueries({ queryKey: ['notebooks'] })
  await vi.waitFor(() => {
    expect(view.wrapper.get(`[data-testid="notebook-name-${regularNotebook.id}"]`).text()).toBe(renamed.name)
  })
  await view.wrapper.get(`[data-testid="rename-notebook-form-${regularNotebook.id}"]`).trigger('submit')
  await flushPromises()

  expect(renameSpy).toHaveBeenCalledWith(regularNotebook.id, expect.objectContaining({ base_version: 1, name: 'Tên của máy này' }))
  expect(view.wrapper.get(`[data-testid="rename-notebook-error-${regularNotebook.id}"]`).text()).toContain('đã thay đổi ở nơi khác')
  expect(view.wrapper.get(`[data-testid="notebook-name-${regularNotebook.id}"]`).text()).toBe(renamed.name)

  view.wrapper.unmount()
})

/** The account moves to a new data epoch (a restore) with these notes and notebooks. */
async function restoreTo(notes: Note[], notebooks: Notebook[]) {
  const sync = useSyncStore()
  sync.setQueryClient(queryClient)
  const context = { ...useAccountStore().context!, account_revision: 2, data_epoch: 2 }
  vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue(context)
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({ notebooks })
  vi.mocked(notesApi.getNotebookNotes).mockImplementation(async () => ({ notes }))
  await sync.reconcile(true)
  await flushPromises()
}

async function setupRestore(url = '/notes') {
  useNoteDraftsStore().setQueryClient(queryClient)
  const updateSpy = vi.spyOn(notesApi, 'updateNote').mockReturnValue(new Promise(() => {}))
  const view = await mountWorkspace(url)
  const find = (testId: string) => view.wrapper.find(`[data-testid="${testId}"]`)
  // The sync coordinator has seen epoch 1 before the restore.
  vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({ ...useAccountStore().context! })
  await useSyncStore().reconcile(true)
  return { ...view, find, updateSpy }
}

test('a restore quarantines the open unsaved note: read-only, copied, discarded, never sent, restored content stays', async () => {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  const view = await setupRestore()
  await view.wrapper.get('[data-testid="note-body-input"]').setValue(LOCAL_BODY)

  await restoreTo([noteB], [defaultNotebook, regularNotebook])

  expect(view.find('quarantined-draft-text').text()).toBe(LOCAL_BODY)
  expect(view.find('quarantined-draft-message').text()).toContain('Dữ liệu đã được thay bằng bản khôi phục.')
  expect(view.find('quarantined-draft').element.querySelector('textarea, input')).toBeNull()
  expect(view.title().value).toBe('Ghi chú B')
  expect(view.body().value).toBe('Nội dung của ghi chú B')

  await view.click('quarantined-draft-copy')
  expect(writeText).toHaveBeenCalledWith(`Ghi chú A\n\n${LOCAL_BODY}`)

  await view.click('quarantined-draft-discard')
  expect(view.find('quarantined-draft').exists()).toBe(false)
  expect(useNoteDraftsStore().quarantinedNotes()).toHaveLength(0)
  expect(view.updateSpy).not.toHaveBeenCalled()

  view.wrapper.unmount()
  Reflect.deleteProperty(navigator, 'clipboard')
})

test('a new note left unsaved by an ended session is shown as a copy with the session text after the same owner returns', async () => {
  const createSpy = vi.spyOn(notesApi, 'createNote').mockReturnValue(new Promise(() => {}))
  const context = { ...useAccountStore().context! }
  const drafts = useNoteDraftsStore()
  const clientId = drafts.createDraft(defaultNotebook.id)!
  drafts.editDraft(clientId, { title: 'Kế hoạch', body: LOCAL_BODY })

  const auth = useAuthStore()
  const account = useAccountStore()
  const owner = auth.owner
  drafts.reset('session_expired')
  account.reset()
  auth.$patch({ owner: null, status: 'guest', generation: 2 })
  auth.$patch({ owner, status: 'authenticated', generation: 3 })
  account.$patch({ context, status: 'ready' })
  const view = await mountWorkspace()

  const message = view.wrapper.get('[data-testid="quarantined-draft-message"]').text()
  expect(message).toContain('Phiên đăng nhập đã kết thúc trước khi')
  expect(message).toContain('“Kế hoạch”')
  expect(view.wrapper.get('[data-testid="quarantined-draft-text"]').text()).toBe(LOCAL_BODY)

  await view.click('quarantined-draft-discard')
  expect(view.wrapper.find('[data-testid="quarantined-draft"]').exists()).toBe(false)
  expect(drafts.hasUnsavedNotes()).toBe(false)
  expect(createSpy).not.toHaveBeenCalled()

  view.wrapper.unmount()
})

test('after a restore an open note the restored data no longer has returns to the list with a notice', async () => {
  const view = await setupRestore(`/notes?notebook=${defaultNotebook.id}&note=${noteA.id}`)
  expect(view.title().value).toBe('Ghi chú A')

  await restoreTo([noteB], [defaultNotebook, regularNotebook])

  expect(view.find('restore-navigation-notice').text()).toContain('Ghi chú bạn đang mở không còn')
  expect(view.router.currentRoute.value.query.note).not.toBe(noteA.id)

  await view.click('restore-navigation-notice-dismiss')
  expect(view.find('restore-navigation-notice').exists()).toBe(false)

  view.wrapper.unmount()
})

test('after a restore an open notebook the restored data no longer has returns to the notebook list with a notice', async () => {
  const view = await setupRestore(`/notes?notebook=${regularNotebook.id}`)
  expect(view.find('selected-notebook-title').text()).toBe(regularNotebook.name)

  await restoreTo([noteB], [defaultNotebook])

  expect(view.find('restore-navigation-notice').text()).toContain('Cuốn vở bạn đang mở không còn')
  expect(view.find(`notebook-item-${regularNotebook.id}`).exists()).toBe(false)

  view.wrapper.unmount()
})

test('after a restore the selection is kept, without a notice, when the note still exists', async () => {
  const view = await setupRestore(`/notes?notebook=${defaultNotebook.id}&note=${noteB.id}`)
  expect(view.title().value).toBe('Ghi chú B')

  await restoreTo([noteA, noteB], [defaultNotebook, regularNotebook])

  expect(view.find('restore-navigation-notice').exists()).toBe(false)
  expect(view.router.currentRoute.value.query.note).toBe(noteB.id)
  expect(view.title().value).toBe('Ghi chú B')

  view.wrapper.unmount()
})

test('Story 7.11: a restore from /notes without a note in the location keeps the note that was open, without a notice', async () => {
  const view = await setupRestore()
  expect(view.title().value).toBe('Ghi chú A')
  expect(view.router.currentRoute.value.query.note).toBeUndefined()

  // The restored list has another note first, which the fallback would open.
  await restoreTo([noteB, noteA], [defaultNotebook, regularNotebook])

  expect(view.title().value).toBe('Ghi chú A')
  expect(view.find('restore-navigation-notice').exists()).toBe(false)
  view.wrapper.unmount()
})

test('Story 7.11: a restore without the open notebook leaves it although its notes answer 404, and writes are open again', async () => {
  const view = await setupRestore(`/notes?notebook=${regularNotebook.id}`)
  const sync = useSyncStore()
  sync.setQueryClient(queryClient)
  vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({ ...useAccountStore().context!, account_revision: 2, data_epoch: 2 })
  vi.spyOn(notebooksApi, 'getNotebooks').mockResolvedValue({ notebooks: [defaultNotebook] })
  vi.mocked(notesApi.getNotebookNotes).mockImplementation(async (notebookId) => {
    if (notebookId !== defaultNotebook.id) throw new notesApi.NoteApiError('Không tìm thấy cuốn vở.', 404)
    return { notes: [noteB] }
  })

  expect(await sync.reconcile(true)).toBe(true)
  await flushPromises()

  expect(sync.writeFenceHeld).toBe(false)
  expect(view.find('restore-navigation-notice').text()).toContain('Cuốn vở bạn đang mở không còn')
  view.wrapper.unmount()
})

test.each(['create', 'rename', 'delete'] as const)('Story 7.11: a notebook %s form opened before a restore sends nothing and says why', async (action) => {
  const requests = [
    vi.spyOn(notebooksApi, 'createNotebook').mockReturnValue(new Promise(() => {})),
    vi.spyOn(notebooksApi, 'renameNotebook').mockReturnValue(new Promise(() => {})),
    vi.spyOn(notebooksApi, 'deleteNotebook').mockReturnValue(new Promise(() => {})),
  ]
  const view = await mountWorkspace()
  const suffix = action === 'create' ? '' : `-${regularNotebook.id}`
  const input = `[data-testid="${action}-notebook-name-input${suffix}"]`
  await view.click(`${action}-notebook-button${suffix}`)
  if (action !== 'delete') await view.wrapper.get(input).setValue('Tên trước khôi phục')

  useAccountStore().context = { ...useAccountStore().context!, data_epoch: 2 }
  if (action === 'delete') await view.click('confirm-dialog-confirm')
  else await view.wrapper.get(`[data-testid="${action}-notebook-form${suffix}"]`).trigger('submit')
  await flushPromises()

  // The typed name stays in its form; the delete dialog has none.
  expect(view.wrapper.findAll<HTMLInputElement>(input).map((field) => field.element.value))
    .toEqual(action === 'delete' ? [] : ['Tên trước khôi phục'])
  for (const request of requests) expect(request).not.toHaveBeenCalled()
  expect(view.wrapper.text()).toContain(EPOCH_CHANGED_MESSAGE)
  view.wrapper.unmount()
})

/** The write check of the next change finds a restore that no longer has the regular notebook. */
function restoreDuringWriteCheck(check: { allowed: boolean; reason?: string }) {
  vi.spyOn(useSyncStore(), 'reconcileBeforeWrite').mockImplementation(async () => {
    await restoreTo([noteB], [defaultNotebook])
    return check
  })
}

test.each([
  [{ allowed: true }, EPOCH_CHANGED_MESSAGE],
  [{ allowed: false, reason: 'Chưa đồng bộ xong.' }, 'Chưa đồng bộ xong.'],
])('Story 7.11: a rename whose write check %o finds a restore without the notebook says why and keeps the typed name', async (check, message) => {
  const request = vi.spyOn(notebooksApi, 'renameNotebook').mockReturnValue(new Promise(() => {}))
  const view = await setupRestore()
  await view.click(`rename-notebook-button-${regularNotebook.id}`)
  await view.wrapper.get(`[data-testid="rename-notebook-name-input-${regularNotebook.id}"]`).setValue('Tên trước khôi phục')
  restoreDuringWriteCheck(check)

  await view.wrapper.get(`[data-testid="rename-notebook-form-${regularNotebook.id}"]`).trigger('submit')
  await vi.waitFor(() => expect(view.find('lost-rename-notice').text()).toContain(message))

  expect(view.find(`notebook-row-${regularNotebook.id}`).exists()).toBe(false)
  expect(view.find('lost-rename-name').text()).toBe('Tên trước khôi phục')
  expect(request).not.toHaveBeenCalled()
  await view.click('lost-rename-dismiss')
  expect(view.find('lost-rename-notice').exists()).toBe(false)
  view.wrapper.unmount()
})

test.each([
  [{ allowed: true }],
  [{ allowed: false, reason: 'Chưa đồng bộ xong.' }],
])('Story 7.11: a delete whose write check %o finds a restore without the notebook says why above the list', async (check) => {
  const request = vi.spyOn(notebooksApi, 'deleteNotebook').mockReturnValue(new Promise(() => {}))
  const view = await setupRestore()
  await view.click(`delete-notebook-button-${regularNotebook.id}`)
  restoreDuringWriteCheck(check)

  await view.click('confirm-dialog-confirm')
  await vi.waitFor(() => expect(view.find('dropped-result-notice').text()).toContain(EPOCH_CHANGED_MESSAGE))

  expect(view.find(`notebook-row-${regularNotebook.id}`).exists()).toBe(false)
  expect(request).not.toHaveBeenCalled()
  view.wrapper.unmount()
})

test('Story 7.11: a name typed before a restore stays readable when the restored data has no such notebook', async () => {
  const view = await setupRestore()
  await view.click(`rename-notebook-button-${regularNotebook.id}`)
  await view.wrapper.get(`[data-testid="rename-notebook-name-input-${regularNotebook.id}"]`).setValue('Tên trước khôi phục')

  await restoreTo([noteB], [defaultNotebook])

  expect(view.find('lost-rename-name').text()).toBe('Tên trước khôi phục')
  view.wrapper.unmount()
})

test('Story 7.11: a notebook being renamed is not reported as gone while the restored list could not be loaded', async () => {
  const view = await setupRestore()
  await view.click(`rename-notebook-button-${regularNotebook.id}`)
  const sync = useSyncStore()
  sync.setQueryClient(queryClient)
  vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({ ...useAccountStore().context!, account_revision: 2, data_epoch: 2 })
  vi.spyOn(notebooksApi, 'getNotebooks').mockRejectedValue(new Error('Network failure'))

  await sync.reconcile(true)
  await flushPromises()

  expect(useAccountStore().context?.data_epoch).toBe(2)
  expect(view.find('notebooks-load-error').exists()).toBe(true)
  expect(view.find('lost-rename-notice').exists()).toBe(false)
  view.wrapper.unmount()
})

test('writes are disabled under the restore lock', async () => {
  const view = await setupRestore()

  useAccountStore().context = { ...useAccountStore().context!, write_state: 'locked_for_import' }
  await flushPromises()

  expect(view.find('create-note-button').attributes('disabled')).toBeDefined()
  expect(view.find('create-notebook-button').attributes('disabled')).toBeDefined()

  view.wrapper.unmount()
})

// Story 7.2: text being composed with an IME reaches the draft, and unsaved text is labelled.

/** Puts text into a field as an IME does while the word is still being composed: no compositionend. */
async function compose(wrapper: Awaited<ReturnType<typeof mountWorkspace>>['wrapper'], testId: string, text: string) {
  const field = wrapper.get<HTMLInputElement | HTMLTextAreaElement>(`[data-testid="${testId}"]`)
  await field.trigger('compositionstart')
  field.element.value = text
  await field.trigger('input')
  return field
}

test('text composed without compositionend reaches the draft, is saved in full and compositionend sends nothing more', async () => {
  useNoteDraftsStore().setQueryClient(queryClient)
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const updateSpy = vi.spyOn(notesApi, 'updateNote').mockResolvedValue({
    note: { ...noteA, title: 'Tiêu đề đang ghép', body: 'Nội dung đang ghép', row_version: 2, content_version: 2 },
    account_revision: 2,
    data_epoch: 1,
  })
  const view = await mountWorkspace()
  vi.useFakeTimers()

  const title = await compose(view.wrapper, 'note-title-input', 'Tiêu đề đang ghép')
  const body = await compose(view.wrapper, 'note-body-input', 'Nội dung đang ghép')
  const draft = () => useNoteDraftsStore().getDraft(noteA.id)

  expect(draft()?.title).toBe('Tiêu đề đang ghép')
  expect(draft()?.body).toBe('Nội dung đang ghép')
  expect(view.wrapper.get('[data-testid="note-save-status"]').text()).toBe('Chưa lưu')

  vi.advanceTimersByTime(800)
  await flushPromises()
  expect(updateSpy).toHaveBeenCalledTimes(1)
  expect(updateSpy).toHaveBeenCalledWith(noteA.id, expect.objectContaining({
    title: 'Tiêu đề đang ghép',
    body: 'Nội dung đang ghép',
  }))

  await title.trigger('compositionend')
  await body.trigger('compositionend')
  vi.advanceTimersByTime(800)
  await flushPromises()
  expect(updateSpy).toHaveBeenCalledTimes(1)
  expect(view.wrapper.get('[data-testid="note-save-status"]').text()).toBe('Đã lưu')

  view.wrapper.unmount()
})

test('a newer saved version arriving while a word is composed on a clean draft ends in a conflict choice, not an overwrite', async () => {
  useNoteDraftsStore().setQueryClient(queryClient)
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const updateSpy = vi.spyOn(notesApi, 'updateNote').mockRejectedValueOnce(versionConflict(savedSnapshot))
  const view = await mountWorkspace()

  const body = await compose(view.wrapper, 'note-body-input', LOCAL_BODY)
  useNoteDraftsStore().hydrate(savedSnapshot)
  await flushPromises()
  expect(body.element.value).toBe(LOCAL_BODY)

  useNoteDraftsStore().flush(noteA.id)
  await flushPromises()

  expect(updateSpy).toHaveBeenCalledWith(noteA.id, expect.objectContaining({
    base_version: noteA.content_version,
    body: LOCAL_BODY,
  }))
  expect(body.element.value).toBe(LOCAL_BODY)
  await view.click('note-conflict-open')
  expect(view.wrapper.get('[data-testid="note-conflict-saved-body"]').text()).toBe(savedSnapshot.body)
  // A conflict keeps what it showed before: no save status.
  expect(view.wrapper.find('[data-testid="note-save-status"]').exists()).toBe(false)

  view.wrapper.unmount()
})

/** Note A is open with LOCAL_BODY typed and its first save refused as `failure` says. */
async function setupRefusedSave(failure: () => Error) {
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const updateSpy = vi.spyOn(notesApi, 'updateNote').mockRejectedValueOnce(failure())
  updateSpy.mockImplementation(async (_id, request) => ({
    note: { ...noteA, title: request.title, body: request.body, row_version: 2, content_version: 2 },
    account_revision: 2,
    data_epoch: 1,
  }))
  const view = await mountWorkspace()
  const find = (testId: string) => view.wrapper.find(`[data-testid="${testId}"]`)
  await view.wrapper.get('[data-testid="note-body-input"]').setValue(LOCAL_BODY)
  useNoteDraftsStore().flush(noteA.id)
  await flushPromises()
  return { ...view, find, updateSpy }
}

test('Story 7.6: "Thử lại" after a network error repeats the identical request once', async () => {
  const view = await setupRefusedSave(() => new TypeError('Failed to fetch'))
  expect(view.updateSpy).toHaveBeenCalledTimes(1)
  expect(view.find('note-save-retry').text()).toBe('Thử lại')

  await view.click('note-save-retry')

  expect(view.updateSpy).toHaveBeenCalledTimes(2)
  expect(view.updateSpy.mock.calls[1]).toEqual(view.updateSpy.mock.calls[0])
  expect(view.find('note-save-retry').exists()).toBe(false)
  expect(view.find('note-save-status').text()).toBe('Đã lưu')
  view.wrapper.unmount()
})

test.each([
  [419, 'Phiên bảo mật đã hết hạn'],
  [429, 'Quá nhiều yêu cầu'],
])('Story 7.13: "Thử lại" sends the note again after a %i without an edit', async (status, reason) => {
  const view = await setupRefusedSave(() => new notesApi.NoteApiError('Refused', status))
  expect(view.find('note-save-error').text()).toContain(reason)
  expect(view.find('note-save-status').text()).toBe('Chưa lưu')
  expect((view.find('note-body-input').element as HTMLTextAreaElement).value).toBe(LOCAL_BODY)

  await view.click('note-save-retry')

  expect(view.updateSpy).toHaveBeenCalledTimes(2)
  expect(view.updateSpy.mock.calls[1]?.[1]).toMatchObject({ body: LOCAL_BODY, base_version: 1 })
  expect(view.updateSpy.mock.calls[1]?.[1].command_id).not.toBe(view.updateSpy.mock.calls[0]?.[1].command_id)
  expect(view.find('note-save-error').exists()).toBe(false)
  expect(view.find('note-save-status').text()).toBe('Đã lưu')
  view.wrapper.unmount()
})

test('Story 7.6: "Thử lại" of a blocked draft saves the latest text with one request', async () => {
  vi.mocked(useSyncStore().reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason: 'Ứng dụng đang ở trạng thái ẩn.' })
  const view = await setupRefusedSave(() => new Error('unused'))
  view.updateSpy.mockReset()
  view.updateSpy.mockResolvedValue({
    note: { ...noteA, body: LOCAL_BODY, row_version: 2, content_version: 2 }, account_revision: 2, data_epoch: 1,
  })
  expect(view.find('note-save-error').text()).toContain('Ứng dụng đang ở trạng thái ẩn.')

  await view.click('note-save-retry')

  expect(view.updateSpy).toHaveBeenCalledExactlyOnceWith(noteA.id, expect.objectContaining({ body: LOCAL_BODY, base_version: 1 }))
  expect(view.find('note-save-error').exists()).toBe(false)
  view.wrapper.unmount()
})

test('Story 7.6: a conflict, a validation error and a remote-deleted draft offer no "Thử lại"', async () => {
  const refusals = [
    [versionConflict(savedSnapshot), 'note-conflict-notice'],
    [new notesApi.NoteApiError('Dữ liệu không hợp lệ.', 422, undefined, { message: 'Dữ liệu không hợp lệ.', errors: { title: ['Quá dài.'] } }), 'note-save-error'],
    [new notesApi.NoteApiError('Không tìm thấy ghi chú.', 404), 'note-remote-deleted-notice'],
  ] as const
  for (const [refusal, shown] of refusals) {
    const view = await setupRefusedSave(() => refusal)
    expect(view.find(shown).exists()).toBe(true)
    expect(view.find('note-save-retry').exists()).toBe(false)
    expect(view.find('note-save-to-default').exists()).toBe(false)
    view.wrapper.unmount()
    useNoteDraftsStore().reset()
    queryClient.clear()
  }
})

/** A new note in the regular notebook whose create finds the notebook deleted on another device. */
async function setupNotebookGone() {
  useNoteDraftsStore().setQueryClient(queryClient)
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  const createSpy = vi.spyOn(notesApi, 'createNote').mockRejectedValueOnce(new notesApi.NoteApiError('Not found', 404))
  const view = await mountWorkspace(`/notes?notebook=${regularNotebook.id}`)
  const find = (testId: string) => view.wrapper.find(`[data-testid="${testId}"]`)
  await view.click('create-note-button')
  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Ý tưởng mới')
  vi.mocked(notebooksApi.getNotebooks).mockResolvedValue({ notebooks: [defaultNotebook] })
  useNoteDraftsStore().flushAll()
  await flushPromises()
  await settleReloads()
  return { ...view, find, createSpy }
}

test('Story 7.6: a new note whose notebook is gone stays open in the default notebook and is saved there on request', async () => {
  const view = await setupNotebookGone()

  expect(view.createSpy).toHaveBeenCalledTimes(1)
  expect(view.find(`notebook-item-${regularNotebook.id}`).exists()).toBe(false)
  expect(view.find('selected-notebook-title').text()).toBe(defaultNotebook.name)
  expect(view.find('note-save-error').text()).toContain('Cuốn vở của ghi chú này đã bị xóa.')
  expect(view.find('note-save-retry').exists()).toBe(false)

  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Ý tưởng mới, bản cuối')
  // Another note is opened: the draft stays reachable from the default list.
  await view.click(`note-item-${noteB.id}`)
  expect(view.createSpy).toHaveBeenCalledTimes(1)
  await view.click('pending-note-item')
  expect(view.body().value).toBe('Ý tưởng mới, bản cuối')

  view.createSpy.mockResolvedValueOnce({
    note: { ...serverNote('note-new', '', 'Ý tưởng mới, bản cuối'), notebook_id: defaultNotebook.id }, account_revision: 2, data_epoch: 1,
  })
  expect(view.find('note-save-to-default').text()).toBe('Lưu vào vở mặc định')
  await view.click('note-save-to-default')

  expect(view.createSpy).toHaveBeenCalledTimes(2)
  const [refused, saved] = view.createSpy.mock.calls.map(([request]) => request)
  expect(saved).toMatchObject({ notebook_id: defaultNotebook.id, body: 'Ý tưởng mới, bản cuối' })
  expect(saved!.command_id).not.toBe(refused!.command_id)
  expect(view.find('note-save-error').exists()).toBe(false)
  expect(view.find('note-save-status').text()).toBe('Đã lưu')
  view.wrapper.unmount()
})

test('Story 7.6: a notebook with a new note that this device has not saved is not deleted', async () => {
  vi.spyOn(notesApi, 'createNote').mockReturnValue(new Promise(() => {}))
  const deleteSpy = vi.spyOn(notebooksApi, 'deleteNotebook')
  const view = await mountWorkspace(`/notes?notebook=${regularNotebook.id}`)
  const find = (testId: string) => view.wrapper.find(`[data-testid="${testId}"]`)
  await view.click('create-note-button')

  // The dialog was opened while the note was still blank: the confirmation checks again.
  await view.click(`delete-notebook-button-${regularNotebook.id}`)
  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Chưa lưu')
  await view.click('confirm-dialog-confirm')
  expect(find(`delete-error-${regularNotebook.id}`).text()).toContain('ghi chú mới chưa lưu')
  expect(deleteSpy).not.toHaveBeenCalled()

  await view.click(`delete-notebook-button-${regularNotebook.id}`)
  expect(find(`delete-error-${regularNotebook.id}`).text()).toContain('ghi chú mới chưa lưu')
  expect(view.wrapper.find('dialog[open]').exists()).toBe(false)
  expect(deleteSpy).not.toHaveBeenCalled()
  view.wrapper.unmount()
})

// Story 7.17: the last note of a notebook, a note that is gone, the keyboard and the form errors.
const NOT_FOUND = 'Không tìm thấy ghi chú'

test('Story 7.17 AC-1: the note open last in a notebook opens again, also after leaving the screen, and only while it exists', async () => {
  const view = await mountWorkspace()
  await view.click(`note-item-${noteB.id}`)
  await view.click(`notebook-item-${regularNotebook.id}`)
  expect(view.wrapper.find('[data-testid="note-title-input"]').exists()).toBe(false)
  await view.click(`notebook-item-${defaultNotebook.id}`)
  expect(view.title().value).toBe('Ghi chú B')
  view.wrapper.unmount()

  const again = await mountWorkspace()
  expect(again.title().value).toBe('Ghi chú B')

  await again.click(`notebook-item-${regularNotebook.id}`)
  queryClient.removeQueries({ queryKey: ['notes', defaultNotebook.id] })
  vi.mocked(notesApi.getNotebookNotes).mockImplementation(async (id) => ({ notes: id === defaultNotebook.id ? [noteA] : [] }))
  await again.click(`notebook-item-${defaultNotebook.id}`)
  expect(again.title().value).toBe('Ghi chú A')
  expect(again.wrapper.find('[data-testid="note-gone-notice"]').exists()).toBe(false)
  again.wrapper.unmount()
})

test('Story 7.17 AC-1: a new note not saved yet opens again, a blank one is forgotten', async () => {
  vi.spyOn(notesApi, 'createNote').mockReturnValue(new Promise(() => {}))
  const view = await mountWorkspace()
  await view.click('create-note-button')
  await view.click(`notebook-item-${regularNotebook.id}`)
  await view.click(`notebook-item-${defaultNotebook.id}`)
  expect(view.title().value).toBe('Ghi chú A')

  await view.click('create-note-button')
  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Đang viết dở')
  await view.click(`notebook-item-${regularNotebook.id}`)
  await view.click(`notebook-item-${defaultNotebook.id}`)
  expect(view.body().value).toBe('Đang viết dở')
  view.wrapper.unmount()
})

test('Story 7.17 AC-1: Back to the location before a note was chosen still shows the newest note', async () => {
  const view = await mountWorkspace(`/notes?notebook=${defaultNotebook.id}`)
  await view.click(`note-item-${noteB.id}`)
  await view.history('back')
  expect(view.title().value).toBe('Ghi chú A')
  view.wrapper.unmount()
})

test.each([['wide', false], ['narrow', true]] as const)('Story 7.17 AC-2: a link to a note that is gone says so and opens no other note on a %s screen', async (_label, narrow) => {
  mockViewport(narrow)
  const view = await mountWorkspace(`/notes?notebook=${defaultNotebook.id}&note=note-gone&pane=editor`)

  const expectNotFound = () => {
    expect(view.wrapper.get('[data-testid="note-gone-notice"]').text()).toContain(NOT_FOUND)
    expect(view.wrapper.find('[data-testid="note-title-input"]').exists()).toBe(false)
    expect(view.router.currentRoute.value.query.note).toBeUndefined()
    expect(view.hidden(LIST)).toBe(false)
  }
  expectNotFound()
  await refetchLists()
  expectNotFound()

  await view.click(`note-item-${noteB.id}`)
  expect(view.title().value).toBe('Ghi chú B')
  expect(view.wrapper.find('[data-testid="note-gone-notice"]').exists()).toBe(false)
  view.wrapper.unmount()
})

test.each(['another device', 'this device'])('Story 7.17 AC-2: Back to a note deleted on %s says so and opens no other note', async (where) => {
  const view = await setupManage()
  await view.click(`note-item-${noteA.id}`)
  await view.click(`note-item-${noteB.id}`)
  if (where === 'this device') {
    vi.spyOn(notesApi, 'deleteNote').mockResolvedValue({
      deleted_note_id: noteB.id, notebook_id: defaultNotebook.id, account_revision: 2, data_epoch: 1,
    })
    await view.openAction('note-menu-delete')
    vi.mocked(notesApi.getNotebookNotes).mockImplementation(async () => ({ notes: [noteA] }))
    await view.click('note-delete-confirm')
    await settleReloads()
    // The entry of the deleted note was replaced; an older one still names it.
    await view.router.push({ path: '/notes', query: { notebook: defaultNotebook.id, note: noteB.id } })
    await flushPromises()
  } else {
    vi.mocked(notesApi.getNotebookNotes).mockImplementation(async () => ({ notes: [noteB] }))
    await refetchLists()
    await view.history('back')
  }

  expect(view.find('note-gone-notice').text()).toContain(NOT_FOUND)
  expect(view.find('note-title-input').exists()).toBe(false)
  view.wrapper.unmount()
})

const rowKey = (view: Awaited<ReturnType<typeof mountWorkspace>>, key: string) =>
  view.wrapper.get('[data-testid="note-list"]').element.querySelector<HTMLElement>(`[data-testid="note-item-${key}"]`)!

async function pressOnFocus(key: string): Promise<boolean> {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  document.activeElement!.dispatchEvent(event)
  await flushPromises()
  return event.defaultPrevented
}

test('Story 7.17 AC-3: the arrow keys move between the rows, stop at both ends and open nothing; one row is in the tab order', async () => {
  vi.spyOn(notesApi, 'createNote').mockReturnValue(new Promise(() => {}))
  const view = await mountWorkspace()
  await view.click('create-note-button')
  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Chưa lưu')
  await view.click(`note-item-${noteB.id}`)
  const tabbable = () => [...view.wrapper.get('[data-testid="note-list"]').element.querySelectorAll('button')].filter((button) => button.tabIndex === 0)
  expect(tabbable()).toEqual([rowKey(view, noteB.id)])

  rowKey(view, noteB.id).focus()
  expect(await pressOnFocus('ArrowDown')).toBe(true)
  expect(document.activeElement).toBe(rowKey(view, noteB.id))
  await pressOnFocus('ArrowUp')
  expect(document.activeElement).toBe(rowKey(view, noteA.id))
  expect(tabbable()).toEqual([rowKey(view, noteA.id)])
  await pressOnFocus('ArrowUp')
  const pending = view.wrapper.get('[data-testid="pending-note-item"]').element
  expect(document.activeElement).toBe(pending)
  await pressOnFocus('ArrowUp')
  expect(document.activeElement).toBe(pending)
  expect(await pressOnFocus('ArrowLeft')).toBe(false)

  expect(view.title().value).toBe('Ghi chú B')
  view.wrapper.unmount()
})

test('Story 7.17 AC-3: a focused row that moves after a save keeps the focus, and a row that is gone leaves it on the list', async () => {
  const view = await mountWorkspace()
  rowKey(view, noteB.id).focus()
  const order = () => view.wrapper.findAll('[data-testid^="note-item-"]').map((row) => row.attributes('data-testid'))

  queryClient.setQueryData(['notes', defaultNotebook.id], { notes: [serverNote(noteB.id, noteB.title, 'Vừa lưu', 2), noteA] })
  await settleReloads()
  expect(order()).toEqual([`note-item-${noteB.id}`, `note-item-${noteA.id}`])
  expect(document.activeElement).toBe(rowKey(view, noteB.id))

  queryClient.setQueryData(['notes', defaultNotebook.id], { notes: [noteA] })
  await settleReloads()
  expect(document.activeElement).toBe(view.wrapper.get(`[aria-label="${LIST}"]`).element)
  view.wrapper.unmount()
})

test('Story 7.17 AC-3: the focused row of a new note keeps the focus when the server creates the note', async () => {
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  let answer!: () => void
  const created: Note = { ...serverNote('note-made', '', 'Vừa viết'), label: 'Vừa viết' }
  vi.spyOn(notesApi, 'createNote').mockReturnValue(new Promise((resolve) => {
    answer = () => resolve({ note: created, account_revision: 2, data_epoch: 1 })
  }))
  const view = await mountWorkspace()
  await view.click('create-note-button')
  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Vừa viết')
  await view.click(`note-item-${noteA.id}`)
  ;(view.wrapper.get('[data-testid="pending-note-item"]').element as HTMLElement).focus()

  answer()
  await settleReloads()
  expect(view.wrapper.find('[data-testid="pending-note-item"]').exists()).toBe(false)
  expect(document.activeElement).toBe(rowKey(view, created.id))
  view.wrapper.unmount()
})

test('Story 7.17 AC-3: a list change never takes the focus from the editor', async () => {
  const view = await mountWorkspace()
  view.body().focus()
  queryClient.setQueryData(['notes', defaultNotebook.id], { notes: [noteB, noteA] })
  await settleReloads()
  expect(document.activeElement).toBe(view.body())
  expect(view.title().value).toBe('Ghi chú A')
  view.wrapper.unmount()
})

test('Story 7.17 AC-4: a notebook created after a failed list asks for the list and hides no other notebook', async () => {
  const created: Notebook = { ...regularNotebook, id: 'nb-made', name: 'Vở mới' }
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
  vi.spyOn(notebooksApi, 'createNotebook').mockResolvedValue({ notebook: created, account_revision: 2, data_epoch: 1 })
  const getSpy = vi.spyOn(notebooksApi, 'getNotebooks').mockRejectedValueOnce(new Error('Network failure'))
    .mockResolvedValue({ notebooks: [defaultNotebook, regularNotebook, created] })
  const wrapper = mount(NotesView, { attachTo: document.body, global: { plugins: [[VueQueryPlugin, { queryClient }]] } })
  await flushPromises()
  expect(wrapper.find('[data-testid="notebooks-load-error"]').exists()).toBe(true)

  await wrapper.get('[data-testid="create-notebook-button"]').trigger('click')
  await wrapper.get('[data-testid="create-notebook-name-input"]').setValue(created.name)
  await wrapper.get('[data-testid="create-notebook-form"]').trigger('submit')
  await settleReloads()

  expect(getSpy).toHaveBeenCalledTimes(2)
  for (const { id } of [defaultNotebook, regularNotebook, created]) {
    expect(wrapper.find(`[data-testid="notebook-item-${id}"]`).exists()).toBe(true)
  }
  wrapper.unmount()
})

test('Story 7.17 AC-5: an empty or refused notebook name focuses its field, marked invalid and described by the error', async () => {
  const refusal = () => new NotebookApiError('Validation error', 422, undefined, { message: 'Validation error', errors: { name: ['Tên không hợp lệ.'] } })
  vi.spyOn(notebooksApi, 'createNotebook').mockRejectedValue(refusal())
  vi.spyOn(notebooksApi, 'renameNotebook').mockRejectedValue(refusal())
  const view = await mountWorkspace()
  await view.click('create-notebook-button')
  await view.click(`rename-notebook-button-${regularNotebook.id}`)

  for (const [form, input, error] of [
    ['create-notebook-form', 'create-notebook-name-input', 'create-notebook-error'],
    [`rename-notebook-form-${regularNotebook.id}`, `rename-notebook-name-input-${regularNotebook.id}`, `rename-notebook-error-${regularNotebook.id}`],
  ] as const) {
    const field = view.wrapper.get<HTMLInputElement>(`[data-testid="${input}"]`)
    expect(field.attributes('aria-invalid')).toBe('false')
    expect(field.attributes('aria-describedby')).toBeUndefined()
    for (const typed of ['  ', 'Tên bị từ chối']) {
      await field.setValue(typed)
      field.element.blur()
      await view.wrapper.get(`[data-testid="${form}"]`).trigger('submit')
      await flushPromises()

      expect(document.activeElement).toBe(field.element)
      expect(field.attributes('aria-invalid')).toBe('true')
      expect(field.attributes('aria-describedby')).toBe(view.wrapper.get(`[data-testid="${error}"]`).attributes('id'))
    }
  }
  view.wrapper.unmount()
})

test('Story 7.17 AC-5: a notebook error that is not about the name does not mark the field invalid', async () => {
  vi.spyOn(notebooksApi, 'createNotebook').mockRejectedValue(new NotebookApiError('Server error', 500))
  const view = await mountWorkspace()
  await view.click('create-notebook-button')
  const field = view.wrapper.get('[data-testid="create-notebook-name-input"]')
  await field.setValue('Vở mới')
  await view.wrapper.get('[data-testid="create-notebook-form"]').trigger('submit')
  await flushPromises()

  expect(field.attributes('aria-invalid')).toBe('false')
  expect(field.attributes('aria-describedby')).toBe(view.wrapper.get('[data-testid="create-notebook-error"]').attributes('id'))
  view.wrapper.unmount()
})

test('Story 7.17 AC-5: the open notebook and note are marked for a screen reader', async () => {
  const view = await mountWorkspace()
  const current = () => view.wrapper.findAll('[aria-current]').map((item) => item.attributes('data-testid'))
  expect(current()).toEqual([`notebook-item-${defaultNotebook.id}`, `note-item-${noteA.id}`])
  await view.click(`note-item-${noteB.id}`)
  expect(current()).toEqual([`notebook-item-${defaultNotebook.id}`, `note-item-${noteB.id}`])
  view.wrapper.unmount()
})

test('Story 7.17 AC-5: a save is announced once after "Thử lại" and never on an autosave', async () => {
  const view = await setupRefusedSave(() => new TypeError('Failed to fetch'))
  const announced = () => view.find('note-saved-announcement').text()
  expect(view.find('note-saved-announcement').attributes('role')).toBe('status')
  expect(announced()).toBe('')

  await view.click('note-save-retry')
  expect(announced()).toBe('Đã lưu ghi chú.')

  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Sửa tiếp')
  expect(announced()).toBe('')
  let answer!: () => void
  view.updateSpy.mockImplementationOnce((_id, request) => new Promise((resolve) => {
    answer = () => resolve({ note: { ...noteA, body: request.body, row_version: 3, content_version: 3 }, account_revision: 3, data_epoch: 1 })
  }))
  useNoteDraftsStore().flush(noteA.id)
  await flushPromises()
  expect(view.find('note-save-status').text()).toBe('Đang lưu…')
  expect(view.find('note-save-status').attributes('role')).toBeUndefined()
  answer()
  await flushPromises()
  expect(view.find('note-save-status').text()).toBe('Đã lưu')
  expect(announced()).toBe('')
  view.wrapper.unmount()
})

test('a dirty draft held by the write fence shows "Chưa lưu" with its reason, and a new blank note shows no status', async () => {
  const updateSpy = vi.spyOn(notesApi, 'updateNote')
  const view = await mountWorkspace()
  const find = (testId: string) => view.wrapper.find(`[data-testid="${testId}"]`)

  await view.click('create-note-button')
  expect(view.body().value).toBe('')
  expect(find('note-save-status').exists()).toBe(false)
  expect(find('note-unsaved-reason').exists()).toBe(false)
  await view.click(`note-item-${noteA.id}`)

  useAccountStore().context = { ...useAccountStore().context!, write_state: 'locked_for_import' }
  await flushPromises()
  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Đang bị khóa ghi')
  useNoteDraftsStore().flush(noteA.id)
  await flushPromises()

  const reason = useNoteDraftsStore().getDraft(noteA.id)?.error?.message
  expect(reason).toBeTruthy()
  expect(find('note-save-status').text()).toBe('Chưa lưu')
  expect(find('note-save-status').attributes('role')).toBeUndefined()
  expect(find('note-save-status').attributes('aria-live')).toBeUndefined()
  expect(find('note-unsaved-reason').text()).toBe(reason)
  expect(updateSpy).not.toHaveBeenCalled()

  view.wrapper.unmount()
})

test('Enter on a row opens the note and moves the focus to its text; a modified Enter and Space are left to the button', async () => {
  vi.spyOn(notesApi, 'createNote').mockReturnValue(new Promise(() => {}))
  const view = await mountWorkspace()
  await view.click('create-note-button')
  await view.wrapper.get('[data-testid="note-body-input"]').setValue('Chưa lưu')
  await view.click(`note-item-${noteB.id}`)

  rowKey(view, noteA.id).focus()
  expect(await pressOnFocus(' ')).toBe(false)
  expect(document.activeElement).toBe(rowKey(view, noteA.id))
  expect(await pressOnFocus('Enter')).toBe(true)
  expect(view.title().value).toBe('Ghi chú A')
  expect(document.activeElement).toBe(view.body())

  view.wrapper.get<HTMLElement>('[data-testid="pending-note-item"]').element.focus()
  expect(await pressOnFocus('Enter')).toBe(true)
  expect(view.body().value).toBe('Chưa lưu')
  expect(document.activeElement).toBe(view.body())
  view.wrapper.unmount()
})

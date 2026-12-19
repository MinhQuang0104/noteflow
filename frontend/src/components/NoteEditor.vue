<script lang="ts">
interface FieldSelection {
  start: number
  end: number
}

interface DraftViewState {
  title: FieldSelection
  body: FieldSelection
  scrollTop: number
}

/** Caret, selection and scroll of each draft; an entry lives exactly as long as its draft. */
const viewStates = new WeakMap<object, DraftViewState>()
</script>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'

import { useNoteDraftsStore } from '../stores/noteDrafts'

const props = withDefaults(
  defineProps<{
    draftId: string
    notebookName?: string
    autoFocus?: boolean
    /** False while a narrow viewport shows another pane; the editor stays mounted. */
    visible?: boolean
    showBack?: boolean
  }>(),
  {
    notebookName: 'Ghi chú',
    autoFocus: true,
    visible: true,
    showBack: false,
  },
)

const emit = defineEmits<{
  (e: 'back'): void
  (e: 'move-request'): void
  (e: 'delete-request'): void
}>()

const drafts = useNoteDraftsStore()
const draft = computed(() => drafts.getDraft(props.draftId) ?? null)

const title = computed({
  get: () => draft.value?.title ?? '',
  set: (value: string) => drafts.editDraft(props.draftId, { title: value }),
})

const body = computed({
  get: () => draft.value?.body ?? '',
  set: (value: string) => drafts.editDraft(props.draftId, { body: value }),
})

const isSaved = computed(() => draft.value?.status === 'saved' && draft.value.acknowledgedNote !== null)

const saveError = computed(() => {
  const record = draft.value
  if (!record || record.status === 'saved' || record.status === 'saving' || record.status === 'dirty') return null
  return record.error?.message ?? 'Lưu ghi chú thất bại.'
})

/** Only a note the server has created can be moved or deleted. */
const canManage = computed(() => draft.value?.noteId != null && draft.value.acknowledgedNote !== null)

const menuOpen = ref(false)
const menuRef = ref<HTMLElement | null>(null)
const menuButtonRef = ref<HTMLButtonElement | null>(null)

function menuItems(): HTMLElement[] {
  return [...(menuRef.value?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
}

function closeMenu(restoreFocus: boolean): void {
  menuOpen.value = false
  if (restoreFocus) menuButtonRef.value?.focus()
}

function toggleMenu(): void {
  if (menuOpen.value) {
    closeMenu(true)
    return
  }
  menuOpen.value = true
  void nextTick(() => menuItems()[0]?.focus())
}

function onMenuKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeMenu(true)
    return
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const items = menuItems()
  if (items.length === 0) return
  event.preventDefault()
  const at = items.indexOf(document.activeElement as HTMLElement)
  const step = event.key === 'ArrowDown' ? 1 : -1
  items[(at + step + items.length) % items.length]?.focus()
}

function onMenuFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget
  if (next instanceof Node && menuRef.value?.parentElement?.contains(next)) return
  menuOpen.value = false
}

/** The focus rests on the menu button while a dialog is open, so that it returns there on close. */
function chooseAction(action: 'move-request' | 'delete-request'): void {
  closeMenu(true)
  if (action === 'move-request') emit('move-request')
  else emit('delete-request')
}

// Another note must not inherit an open menu.
watch(() => props.draftId, () => {
  menuOpen.value = false
})

const titleInputRef = ref<HTMLInputElement | null>(null)
const bodyInputRef = ref<HTMLTextAreaElement | null>(null)

function selectionOf(field: HTMLInputElement | HTMLTextAreaElement): FieldSelection {
  return { start: field.selectionStart ?? 0, end: field.selectionEnd ?? 0 }
}

function rememberView(): void {
  const record = draft.value
  const titleField = titleInputRef.value
  const bodyField = bodyInputRef.value
  // A hidden field reports no scroll position; keep what was recorded while it was visible.
  if (!props.visible || !record || !titleField || !bodyField) return
  viewStates.set(record, {
    title: selectionOf(titleField),
    body: selectionOf(bodyField),
    scrollTop: bodyField.scrollTop,
  })
}

function restoreSelection(field: HTMLInputElement | HTMLTextAreaElement, selection: FieldSelection): void {
  const length = field.value.length
  field.setSelectionRange(Math.min(selection.start, length), Math.min(selection.end, length))
}

function restoreView(): void {
  const record = draft.value
  const titleField = titleInputRef.value
  const bodyField = bodyInputRef.value
  if (!props.visible || !record || !titleField || !bodyField) return
  const state = viewStates.get(record)
  if (!state) {
    bodyField.scrollTop = 0
    return
  }
  // Read the state before touching the fields: restoring a selection reports itself as a selection change.
  const { title: titleSelection, body: bodySelection, scrollTop } = state
  bodyField.scrollTop = scrollTop
  restoreSelection(titleField, titleSelection)
  restoreSelection(bodyField, bodySelection)
}

function focusIfNew(): void {
  const record = draft.value
  if (props.autoFocus && props.visible && record && record.noteId === null && record.clientRevision === 0) {
    bodyInputRef.value?.focus()
  }
}

// The record, not the ID: a new note keeps its draft when the server gives it an ID.
watch([draft, () => props.visible], () => {
  void nextTick(() => {
    restoreView()
    focusIfNew()
  })
})

onMounted(() => {
  void nextTick(() => {
    restoreView()
    if (props.autoFocus && props.visible) bodyInputRef.value?.focus()
  })
})
</script>

<template>
  <div class="flex h-full flex-col space-y-4">
    <!-- Header of editor -->
    <div class="flex items-center justify-between border-b border-slate-200 pb-3">
      <div class="flex items-center gap-2">
        <button
          v-if="showBack"
          type="button"
          data-testid="editor-back-button"
          class="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
          @click="emit('back')"
        >
          ← Danh sách
        </button>
        <span class="text-xs font-medium text-slate-500" data-testid="editor-notebook-name">
          {{ notebookName }}
        </span>
      </div>

      <div class="flex items-center gap-2 text-xs">
        <span
          v-if="draft?.status === 'saving'"
          role="status"
          data-testid="note-save-status"
          class="text-slate-500"
        >
          Đang lưu…
        </span>
        <span
          v-else-if="isSaved"
          data-testid="note-save-status"
          class="font-medium text-emerald-600"
        >
          Đã lưu
        </span>

        <div v-if="canManage" class="relative" @focusout="onMenuFocusOut">
          <button
            ref="menuButtonRef"
            type="button"
            aria-haspopup="menu"
            :aria-expanded="menuOpen"
            aria-label="Tùy chọn ghi chú"
            data-testid="note-menu-button"
            class="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
            @click="toggleMenu"
          >
            ⋯
          </button>
          <div
            v-if="menuOpen"
            ref="menuRef"
            role="menu"
            aria-label="Tùy chọn ghi chú"
            data-testid="note-menu"
            class="absolute right-0 z-30 mt-1 w-44 rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
            @keydown="onMenuKeydown"
          >
            <button
              type="button"
              role="menuitem"
              data-testid="note-menu-move"
              class="block w-full px-3 py-1.5 text-left text-sm text-slate-800 hover:bg-slate-50 focus:bg-slate-100 focus:outline-none"
              @click="chooseAction('move-request')"
            >
              Chuyển đến…
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid="note-menu-delete"
              class="block w-full px-3 py-1.5 text-left text-sm text-rose-700 hover:bg-rose-50 focus:bg-rose-50 focus:outline-none"
              @click="chooseAction('delete-request')"
            >
              Xóa ghi chú
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Error message if save failed -->
    <div
      v-if="saveError"
      role="alert"
      data-testid="note-save-error"
      class="rounded-md bg-rose-50 p-2 text-xs text-rose-700"
    >
      {{ saveError }}
    </div>

    <!-- Title field: separately labelled -->
    <div class="space-y-1">
      <label for="note-title" class="block text-xs font-medium text-slate-700">
        Tiêu đề
      </label>
      <input
        id="note-title"
        ref="titleInputRef"
        v-model="title"
        type="text"
        placeholder="Tiêu đề (tùy chọn)"
        data-testid="note-title-input"
        class="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base font-semibold text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
        @input="rememberView"
        @keyup="rememberView"
        @mouseup="rememberView"
        @select="rememberView"
        @blur="rememberView"
      />
    </div>

    <!-- Body field: separately labelled -->
    <div class="flex-1 space-y-1 flex flex-col">
      <label for="note-body" class="block text-xs font-medium text-slate-700">
        Nội dung
      </label>
      <textarea
        id="note-body"
        ref="bodyInputRef"
        v-model="body"
        placeholder="Bắt đầu viết…"
        data-testid="note-body-input"
        class="w-full flex-1 min-h-[300px] resize-y rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-900 placeholder-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
        @input="rememberView"
        @keyup="rememberView"
        @mouseup="rememberView"
        @select="rememberView"
        @scroll="rememberView"
        @blur="rememberView"
      />
    </div>
  </div>
</template>

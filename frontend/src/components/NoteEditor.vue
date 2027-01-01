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
  /** The owner asks to resolve the open note's conflict; the view shows the dialog. */
  (e: 'conflict-request'): void
  /** The owner confirmed discarding the remote-deleted draft; the view removes the note. */
  (e: 'discard-request'): void
  /** The owner saves the note in the default notebook, because its own was deleted; the view knows which one that is. */
  (e: 'save-to-default-request'): void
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

/**
 * v-model holds a field back while an IME composes a word, so each input event
 * also passes what the field shows to the draft. v-model stays for its guard
 * against rewriting the field during composition.
 */
function onFieldInput(field: 'title' | 'body', event: Event): void {
  const value = (event.target as HTMLInputElement | HTMLTextAreaElement).value
  if (field === 'title') title.value = value
  else body.value = value
  rememberView()
}

const isSaved = computed(() => draft.value?.status === 'saved' && draft.value.acknowledgedNote !== null)

/** A whole-note conflict: the draft and the saved snapshot are kept for the owner to choose. */
const isConflict = computed(() => draft.value?.status === 'conflict' && draft.value.conflictSnapshot !== null)

/** The note was deleted on another device: the text stays here, read-only, and is never saved again. */
const isRemoteDeleted = computed(() => draft.value?.status === 'remote_deleted')

const saveError = computed(() => {
  const record = draft.value
  if (!record || record.status === 'saved' || record.status === 'saving' || record.status === 'dirty') return null
  // Conflict and remote delete have their own notice with their own actions.
  if (isConflict.value || isRemoteDeleted.value) return null
  return record.error?.message ?? 'Lưu ghi chú thất bại.'
})

/** The save can be sent again as it is: it was held back or refused for now, or its outcome is unknown. */
const canRetry = computed(() => {
  const record = draft.value
  if (!record || saveError.value === null) return false
  const kind = record.error?.kind
  return record.status === 'blocked' || (record.status === 'error' && (kind === 'network' || kind === 'temporary'))
})

/** An autosave only shows its result; the save the owner asked for with "Thử lại" is also announced, once. */
const savedAnnouncement = ref('')
let retried = false

function retrySave(): void {
  retried = true
  drafts.flush(props.draftId)
}

// The record, not the ID: a retried create gets its server ID while it is saved.
watch([draft, () => draft.value?.status], ([record, status], [previousRecord]) => {
  if (record !== previousRecord) retried = false
  const answered = record === previousRecord && retried && status === 'saved'
  savedAnnouncement.value = answered ? 'Đã lưu ghi chú.' : ''
  // A later autosave is not the answer to a retry that failed.
  if (status !== 'saving' && status !== 'dirty') retried = false
})

/** The server refused to create the note because its notebook was deleted. */
const isNotebookGone = computed(() => saveError.value !== null && draft.value?.error?.kind === 'notebook_gone')

/** Text the server has not acknowledged; a conflict, quarantine or remote delete has its own notice. */
const isUnsaved = computed(() => {
  const record = draft.value
  if (!record || record.status === 'saving' || record.status === 'quarantined') return false
  if (isConflict.value || isRemoteDeleted.value) return false
  return drafts.isDirty(props.draftId)
})

/** Why a dirty draft is held, such as by the write fence; a failed or blocked save shows it in the error. */
const unsavedReason = computed(() =>
  isUnsaved.value && saveError.value === null ? draft.value?.error?.message ?? null : null,
)

/** Only a note the server has created can be moved or deleted. */
const canManage = computed(() =>
  draft.value?.noteId != null && draft.value.acknowledgedNote !== null && !isRemoteDeleted.value,
)

const copyState = ref<'idle' | 'copied' | 'failed'>('idle')
const confirmingDiscard = ref(false)

async function copyText(): Promise<void> {
  const record = draft.value
  if (!record) return
  const text = record.title !== '' && record.body !== '' ? `${record.title}\n\n${record.body}` : record.title + record.body
  try {
    await navigator.clipboard.writeText(text)
    copyState.value = 'copied'
  } catch {
    copyState.value = 'failed'
  }
}

function askDiscard(): void {
  confirmingDiscard.value = true
}

function keepDraft(): void {
  confirmingDiscard.value = false
}

function confirmDiscard(): void {
  confirmingDiscard.value = false
  emit('discard-request')
}

// Another note, or a note that is no longer remote-deleted, must not inherit the notice state.
watch([() => props.draftId, isRemoteDeleted], () => {
  copyState.value = 'idle'
  confirmingDiscard.value = false
})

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

/** Only a note the owner just created takes the focus; any other one opens without it, so typing goes on where it was. */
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
    focusIfNew()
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
        <span class="sr-only" role="status" aria-live="polite" data-testid="note-saved-announcement">{{ savedAnnouncement }}</span>
        <span
          v-if="draft?.status === 'saving'"
          data-testid="note-save-status"
          class="text-slate-500"
        >
          Đang lưu…
        </span>
        <span
          v-else-if="isUnsaved"
          data-testid="note-save-status"
          class="font-medium text-amber-700"
        >
          Chưa lưu
        </span>
        <span
          v-else-if="isSaved"
          data-testid="note-save-status"
          class="font-medium text-emerald-700"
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
      class="flex flex-wrap items-center justify-between gap-2 rounded-md bg-rose-50 p-2 text-xs text-rose-700"
    >
      <p>{{ saveError }}</p>
      <button
        v-if="canRetry"
        type="button"
        data-testid="note-save-retry"
        class="rounded-md border border-rose-300 bg-white px-2.5 py-1 font-semibold text-rose-900 hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-rose-700"
        @click="retrySave"
      >
        Thử lại
      </button>
      <button
        v-else-if="isNotebookGone"
        type="button"
        data-testid="note-save-to-default"
        class="rounded-md border border-rose-300 bg-white px-2.5 py-1 font-semibold text-rose-900 hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-rose-700"
        @click="emit('save-to-default-request')"
      >
        Lưu vào vở mặc định
      </button>
    </div>

    <p
      v-if="unsavedReason"
      data-testid="note-unsaved-reason"
      class="rounded-md bg-amber-50 p-2 text-xs text-amber-800"
    >
      {{ unsavedReason }}
    </p>

    <!-- Whole-note conflict: nothing is merged; the owner opens the dialog to choose. -->
    <div
      v-if="isConflict"
      role="alert"
      data-testid="note-conflict-notice"
      class="flex flex-wrap items-center justify-between gap-2 rounded-md bg-amber-50 p-3 text-sm text-amber-900"
    >
      <p>Ghi chú đã thay đổi ở nơi khác. Bản đang nhập được giữ lại cùng bản đã lưu; hãy chọn bản cần giữ.</p>
      <button
        type="button"
        data-testid="note-conflict-open"
        class="rounded-md bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 focus-visible:outline-2 focus-visible:outline-amber-700"
        @click="emit('conflict-request')"
      >
        Giải quyết xung đột
      </button>
    </div>

    <!-- Remote delete: the text stays for this session, read-only, and is never saved again. -->
    <div
      v-if="isRemoteDeleted"
      role="alert"
      data-testid="note-remote-deleted-notice"
      class="space-y-2 rounded-md bg-rose-50 p-3 text-sm text-rose-900"
    >
      <p>
        Ghi chú này đã bị xóa ở thiết bị khác. Nội dung bên dưới chỉ được giữ trong phiên này,
        không thể chỉnh sửa hay lưu lại.
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="note-remote-deleted-copy"
          class="rounded-md border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-900 hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-rose-700"
          @click="copyText"
        >
          Sao chép nội dung
        </button>
        <button
          v-if="!confirmingDiscard"
          type="button"
          data-testid="note-remote-deleted-close"
          class="rounded-md bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 focus-visible:outline-2 focus-visible:outline-rose-700"
          @click="askDiscard"
        >
          Đóng
        </button>
        <span v-if="copyState === 'copied'" role="status" data-testid="note-remote-deleted-copy-status" class="text-xs font-medium">
          Đã sao chép tiêu đề và nội dung.
        </span>
        <span v-else-if="copyState === 'failed'" role="status" data-testid="note-remote-deleted-copy-status" class="text-xs font-medium">
          Không sao chép được. Hãy chọn và sao chép thủ công.
        </span>
      </div>
      <div
        v-if="confirmingDiscard"
        role="group"
        aria-label="Xác nhận bỏ bản nháp"
        data-testid="note-remote-deleted-confirm"
        class="space-y-2 rounded-md border border-rose-300 bg-white p-2"
      >
        <p class="font-medium">Đóng sẽ bỏ bản nháp này và không thể lấy lại. Bạn đã sao chép nội dung cần giữ chưa?</p>
        <div class="flex gap-2">
          <button
            type="button"
            data-testid="note-remote-deleted-keep"
            class="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
            @click="keepDraft"
          >
            Giữ lại
          </button>
          <button
            type="button"
            data-testid="note-remote-deleted-discard"
            class="rounded-md bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 focus-visible:outline-2 focus-visible:outline-rose-700"
            @click="confirmDiscard"
          >
            Bỏ bản nháp
          </button>
        </div>
      </div>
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
        :readonly="isRemoteDeleted"
        data-testid="note-title-input"
        class="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base font-semibold text-slate-900 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
        @input="onFieldInput('title', $event)"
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
        :readonly="isRemoteDeleted"
        data-testid="note-body-input"
        class="w-full flex-1 min-h-[300px] resize-y rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-900 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
        @input="onFieldInput('body', $event)"
        @keyup="rememberView"
        @mouseup="rememberView"
        @select="rememberView"
        @scroll="rememberView"
        @blur="rememberView"
      />
    </div>
  </div>
</template>

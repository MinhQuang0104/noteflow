<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

type NoteConflictChoice = 'local' | 'saved'

const props = withDefaults(
  defineProps<{
    localTitle: string
    localBody: string
    savedTitle: string
    savedBody: string
    /** content_version of the saved snapshot shown; the choice is bound to it. */
    savedContentVersion: number
    /** Client revision of the draft shown; the choice is bound to it. */
    clientRevision: number
    busy?: boolean
    error?: string | null
    /** The choice already sent whose outcome is unknown: only this one can be confirmed, which sends it again. */
    lockedChoice?: NoteConflictChoice | null
  }>(),
  { busy: false, error: null, lockedChoice: null },
)

const emit = defineEmits<{
  confirm: [payload: {
    choice: NoteConflictChoice
    expectedContentVersion: number
    expectedClientRevision: number
  }]
  close: []
}>()

const dialogElement = ref<HTMLDialogElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
/** No default: the owner must pick one side before the choice can be confirmed. */
const selectedChoice = ref<NoteConflictChoice | null>(null)
let returnFocusElement: HTMLElement | null = null
/** The last key belonged to an IME composition, so a close that follows it is no request to close. */
let composing = false
/** A native close was already reported; the parent answers it by removing this dialog. */
let nativeCloseReported = false

function restoreFocus(): void {
  if (returnFocusElement?.isConnected) returnFocusElement.focus()
  returnFocusElement = null
}

function open(): void {
  const dialog = dialogElement.value
  if (!dialog || dialog.open) return
  const active = document.activeElement
  returnFocusElement = active instanceof HTMLElement ? active : null
  showDialog(dialog)
}

function showDialog(dialog: HTMLDialogElement): void {
  if (typeof dialog.showModal === 'function') {
    try {
      dialog.showModal()
    } catch {
      dialog.setAttribute('open', '')
    }
  } else {
    dialog.setAttribute('open', '')
  }
  void nextTick(() => closeButton.value?.focus())
}

/** The dialog stays with its request until the result is known. */
function close(): void {
  if (props.busy) return
  emit('close')
}

/** The browser can close a dialog without a cancel event, for example on a repeated system Back. */
function handleNativeClose(): void {
  const dialog = dialogElement.value
  if (!dialog?.isConnected || dialog.open) return
  if (props.busy || composing) {
    showDialog(dialog)
    return
  }
  if (nativeCloseReported) return
  nativeCloseReported = true
  close()
}

function recoverDisabledFocus(): void {
  const dialog = dialogElement.value
  const active = document.activeElement
  if (!dialog?.open || !(active instanceof HTMLElement) || !dialog.contains(active)) return

  // Capture before Vue disables the focused control; the browser may then blur it to BODY.
  void nextTick(() => {
    if (!dialog.open || !active.isConnected || !active.matches(':disabled')) return
    const focused = document.activeElement
    if (focused === active || focused === document.body) closeButton.value?.focus()
  })
}

function handleKeydown(event: KeyboardEvent): void {
  composing = event.isComposing || event.keyCode === 229
  if (event.key === 'Escape') {
    if (event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    close()
    return
  }

  if (event.key !== 'Tab' || event.isComposing || event.keyCode === 229) return
  const dialog = dialogElement.value
  if (!dialog) return
  const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
    'button:not([disabled]), input:not([disabled])',
  )).filter((element) => !element.matches(':disabled') && !element.hidden && element.getAttribute('aria-hidden') !== 'true')
  if (!focusable.length) {
    event.preventDefault()
    dialog.focus()
    return
  }

  const first = focusable[0]!
  const last = focusable[focusable.length - 1]!
  const active = document.activeElement
  if (event.shiftKey && (active === first || !dialog.contains(active))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
    event.preventDefault()
    first.focus()
  }
}

function preventNativeCancel(event: Event): void {
  // Escape is handled above so IME composition is never consumed as a dialog shortcut.
  event.preventDefault()
}

function confirmChoice(): void {
  if (!selectedChoice.value || props.busy) return
  emit('confirm', {
    choice: selectedChoice.value,
    expectedContentVersion: props.savedContentVersion,
    expectedClientRevision: props.clientRevision,
  })
}

watch(() => props.busy, recoverDisabledFocus)
// A newer saved snapshot or a changed draft needs a fresh choice.
watch(() => [props.savedContentVersion, props.clientRevision], () => {
  recoverDisabledFocus()
  selectedChoice.value = null
})
watch(() => props.lockedChoice, (locked) => {
  if (locked) selectedChoice.value = locked
}, { immediate: true })

onMounted(open)

onBeforeUnmount(() => {
  const dialog = dialogElement.value
  if (dialog?.open) {
    if (typeof dialog.close === 'function') dialog.close()
    else dialog.removeAttribute('open')
  }
  restoreFocus()
})
</script>

<template>
  <dialog
    id="note-conflict-dialog"
    ref="dialogElement"
    data-testid="note-conflict-dialog"
    aria-modal="true"
    aria-labelledby="note-conflict-title"
    aria-describedby="note-conflict-description"
    class="max-h-[min(90dvh,52rem)] w-[min(64rem,calc(100vw-2rem))] max-w-none overflow-y-auto rounded-xl border border-slate-300 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/50"
    @keydown="handleKeydown"
    @keyup="composing = false"
    @cancel="preventNativeCancel"
    @close="handleNativeClose"
  >
    <div class="space-y-5 p-4 sm:p-6">
      <header class="flex items-start justify-between gap-4">
        <div>
          <h2 id="note-conflict-title" class="text-lg font-semibold">Giải quyết xung đột ghi chú</h2>
          <p id="note-conflict-description" class="mt-1 text-sm text-slate-600">
            Ghi chú đã thay đổi ở nơi khác. Chọn rõ bản cần giữ; tiêu đề và nội dung được giữ cùng nhau, không gộp,
            và bản còn lại sẽ bị thay thế sau khi lưu.
          </p>
        </div>
        <button
          id="note-conflict-close"
          ref="closeButton"
          type="button"
          data-testid="note-conflict-close"
          :aria-disabled="busy ? 'true' : undefined"
          class="shrink-0 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
          @click="close"
        >
          Để sau
        </button>
      </header>

      <!-- Side by side from the md breakpoint up, stacked below it. -->
      <div data-testid="note-conflict-versions" class="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section
          aria-labelledby="note-conflict-local-heading"
          data-testid="note-conflict-local"
          class="min-w-0 rounded-lg border border-slate-200 p-3"
        >
          <h3 id="note-conflict-local-heading" class="font-semibold">Bản trên thiết bị này</h3>
          <p class="mt-2 text-xs font-medium text-slate-500">Tiêu đề</p>
          <p
            data-testid="note-conflict-local-title"
            class="mt-1 max-h-24 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-50 p-3 text-sm font-semibold"
          >{{ localTitle }}</p>
          <p class="mt-2 text-xs font-medium text-slate-500">Nội dung</p>
          <p
            data-testid="note-conflict-local-body"
            class="mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-50 p-3 text-sm leading-relaxed"
          >{{ localBody }}</p>
        </section>
        <section
          aria-labelledby="note-conflict-saved-heading"
          data-testid="note-conflict-saved"
          class="min-w-0 rounded-lg border border-slate-200 p-3"
        >
          <h3 id="note-conflict-saved-heading" class="font-semibold">Bản đã lưu</h3>
          <p class="mt-2 text-xs font-medium text-slate-500">Tiêu đề</p>
          <p
            data-testid="note-conflict-saved-title"
            class="mt-1 max-h-24 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-50 p-3 text-sm font-semibold"
          >{{ savedTitle }}</p>
          <p class="mt-2 text-xs font-medium text-slate-500">Nội dung</p>
          <p
            data-testid="note-conflict-saved-body"
            class="mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-50 p-3 text-sm leading-relaxed"
          >{{ savedBody }}</p>
        </section>
      </div>

      <fieldset :disabled="busy" class="space-y-3">
        <legend class="font-medium">Chọn bản ghi chú sẽ giữ lại</legend>
        <p v-if="lockedChoice" id="note-conflict-locked" data-testid="note-conflict-locked" class="text-sm text-amber-900">
          Lựa chọn trước đã được gửi nhưng chưa rõ kết quả, nên chưa thể đổi sang bản kia.
        </p>
        <label
          for="note-conflict-choice-local"
          class="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-300 p-3 has-[:checked]:border-indigo-600 has-[:checked]:bg-indigo-50"
        >
          <input
            id="note-conflict-choice-local"
            v-model="selectedChoice"
            type="radio"
            name="note-conflict-choice"
            value="local"
            :disabled="lockedChoice === 'saved'"
            :aria-describedby="lockedChoice === 'saved' ? 'note-conflict-locked' : undefined"
            data-testid="note-conflict-choice-local"
            class="mt-1 accent-indigo-700"
          >
          <span>
            <span class="block font-medium">Giữ bản trên thiết bị này</span>
            <span class="mt-1 block text-sm text-slate-600">Bản đã lưu sẽ được thay bằng bản trên thiết bị này sau khi lưu.</span>
          </span>
        </label>
        <label
          for="note-conflict-choice-saved"
          class="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-300 p-3 has-[:checked]:border-indigo-600 has-[:checked]:bg-indigo-50"
        >
          <input
            id="note-conflict-choice-saved"
            v-model="selectedChoice"
            type="radio"
            name="note-conflict-choice"
            value="saved"
            :disabled="lockedChoice === 'local'"
            :aria-describedby="lockedChoice === 'local' ? 'note-conflict-locked' : undefined"
            data-testid="note-conflict-choice-saved"
            class="mt-1 accent-indigo-700"
          >
          <span>
            <span class="block font-medium">Dùng bản đã lưu</span>
            <span class="mt-1 block text-sm text-slate-600">Bản trên thiết bị này sẽ được thay bằng bản đã lưu.</span>
          </span>
        </label>
      </fieldset>

      <p
        v-if="error"
        role="alert"
        aria-live="polite"
        data-testid="note-conflict-error"
        class="rounded-md bg-rose-50 p-3 text-sm text-rose-800"
      >
        {{ error }}
      </p>
      <p v-if="busy" role="status" aria-live="polite" class="text-sm text-slate-600">Đang lưu lựa chọn…</p>

      <footer class="flex flex-wrap justify-end gap-3 border-t border-slate-100 pt-4">
        <button
          type="button"
          data-testid="note-conflict-later"
          :aria-disabled="busy ? 'true' : undefined"
          class="rounded-md border border-slate-300 px-4 py-2 text-sm font-semibold hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
          @click="close"
        >
          Để sau
        </button>
        <button
          id="note-conflict-confirm"
          type="button"
          data-testid="note-conflict-confirm"
          :disabled="!selectedChoice || busy"
          :aria-busy="busy ? 'true' : 'false'"
          class="rounded-md bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-indigo-600"
          @click="confirmChoice"
        >
          Xác nhận lựa chọn
        </button>
      </footer>
    </div>
  </dialog>
</template>

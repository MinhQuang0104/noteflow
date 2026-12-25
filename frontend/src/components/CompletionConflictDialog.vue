<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{
  open: boolean
  challengeName: string
  localDate: string
  savedIsDone: boolean
  savedVersion?: number
  busy?: boolean
  error?: string | null
}>()

const emit = defineEmits<{
  resolve: [chosenIsDone: boolean]
  close: []
}>()

const dialogElement = ref<HTMLDialogElement | null>(null)
const closeButton = ref<HTMLButtonElement | null>(null)
const confirmButton = ref<HTMLButtonElement | null>(null)
const selectedChoice = ref<boolean | null>(null)
let returnFocusElement: HTMLElement | null = null
/** The last key belonged to an IME composition, so a close that follows it is no request to close. */
let composing = false
/** A native close was already reported for this opening. */
let nativeCloseReported = false

function restoreFocus(): void {
  if (returnFocusElement?.isConnected) {
    returnFocusElement.focus()
  }
  returnFocusElement = null
}

function showDialog(dialog: HTMLDialogElement): void {
  if (typeof dialog.showModal === 'function') {
    dialog.showModal()
  } else {
    dialog.setAttribute('open', '')
  }
  void nextTick(() => closeButton.value?.focus())
}

/** The browser can close a dialog without a cancel event, for example on a repeated system Back. */
function handleNativeClose(): void {
  const dialog = dialogElement.value
  if (!dialog?.isConnected || !props.open || dialog.open) return
  if (props.busy || composing) {
    showDialog(dialog)
    return
  }
  if (nativeCloseReported) return
  nativeCloseReported = true
  close()
}

function syncDialog(open: boolean): void {
  const dialog = dialogElement.value
  if (!dialog) return

  if (open) {
    if (dialog.open) return
    const activeElement = document.activeElement
    returnFocusElement = activeElement instanceof HTMLElement ? activeElement : null
    composing = false
    nativeCloseReported = false
    showDialog(dialog)
    return
  }

  selectedChoice.value = null
  if (dialog.open) {
    if (typeof dialog.close === 'function') {
      dialog.close()
    } else {
      dialog.removeAttribute('open')
    }
  }
  restoreFocus()
}

/** The dialog stays with its request until the result is known. */
function close(): void {
  if (props.busy) return
  emit('close')
  restoreFocus()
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
  )).filter(element => !element.matches(':disabled') && !element.hidden && element.getAttribute('aria-hidden') !== 'true')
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
  event.preventDefault()
}

function confirmChoice(): void {
  if (selectedChoice.value === null || props.busy) return
  emit('resolve', selectedChoice.value)
}

watch(() => props.open, syncDialog, { flush: 'post' })
watch(() => [props.savedIsDone, props.savedVersion], () => {
  selectedChoice.value = null
})

onMounted(() => {
  if (props.open) syncDialog(true)
})

onBeforeUnmount(() => {
  const dialog = dialogElement.value
  if (dialog?.open) {
    if (typeof dialog.close === 'function') {
      dialog.close()
    } else {
      dialog.removeAttribute('open')
    }
  }
})
</script>

<template>
  <dialog
    id="completion-conflict-dialog"
    ref="dialogElement"
    aria-modal="true"
    aria-labelledby="completion-conflict-title"
    aria-describedby="completion-conflict-description"
    class="max-h-[min(90dvh,40rem)] w-[min(38rem,calc(100vw-2rem))] max-w-none overflow-y-auto rounded-xl border border-slate-300 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/50"
    @keydown="handleKeydown"
    @keyup="composing = false"
    @cancel="preventNativeCancel"
    @close="handleNativeClose"
  >
    <div class="space-y-4 p-5 sm:p-6">
      <header class="flex items-start justify-between gap-4 border-b border-slate-100 pb-3">
        <div>
          <h2 id="completion-conflict-title" class="text-lg font-semibold text-slate-900">
            Giải quyết xung đột hoàn thành
          </h2>
          <p id="completion-conflict-description" class="mt-1 text-xs text-slate-600">
            Challenge “<strong data-testid="completion-conflict-challenge-name">{{ challengeName }}</strong>” ngày
            <span data-testid="completion-conflict-date" class="font-medium text-slate-800">{{ localDate }}</span>.
          </p>
        </div>
        <button
          id="completion-conflict-close"
          ref="closeButton"
          type="button"
          :aria-disabled="busy ? 'true' : undefined"
          class="shrink-0 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
          @click="close"
        >
          Hủy
        </button>
      </header>

      <div class="space-y-3">
        <div class="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
          <span class="block text-xs font-medium text-slate-500 uppercase tracking-wider">
            Trạng thái đã lưu trên máy chủ:
          </span>
          <p data-testid="completion-conflict-saved-state" class="mt-1 font-semibold text-slate-900">
            {{ savedIsDone ? 'Đã hoàn thành' : 'Chưa hoàn thành' }}
          </p>
        </div>

        <p
          id="completion-conflict-journal-note"
          data-testid="completion-conflict-journal-note"
          class="rounded-lg bg-emerald-50 p-3 text-xs text-emerald-800"
        >
          Nhật ký của ngày này vẫn được giữ nguyên.
        </p>

        <fieldset :disabled="busy" class="space-y-2">
          <legend class="text-xs font-semibold text-slate-700 uppercase tracking-wider">
            Chọn trạng thái cuối cùng cho ngày này:
          </legend>
          <label
            for="choice-done"
            class="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-300 p-3 has-[:checked]:border-indigo-600 has-[:checked]:bg-indigo-50"
          >
            <input
              id="choice-done"
              v-model="selectedChoice"
              type="radio"
              name="completion-conflict-choice"
              :value="true"
              class="mt-1 accent-indigo-700"
              data-testid="choice-done"
            />
            <span>
              <span class="block text-sm font-semibold text-slate-900">Đã hoàn thành</span>
              <span class="mt-0.5 block text-xs text-slate-500">Xác nhận ngày này đã hoàn thành mục tiêu.</span>
            </span>
          </label>
          <label
            for="choice-not-done"
            class="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-300 p-3 has-[:checked]:border-indigo-600 has-[:checked]:bg-indigo-50"
          >
            <input
              id="choice-not-done"
              v-model="selectedChoice"
              type="radio"
              name="completion-conflict-choice"
              :value="false"
              class="mt-1 accent-indigo-700"
              data-testid="choice-not-done"
            />
            <span>
              <span class="block text-sm font-semibold text-slate-900">Chưa hoàn thành</span>
              <span class="mt-0.5 block text-xs text-slate-500">Giữ ngày này ở trạng thái chưa hoàn thành.</span>
            </span>
          </label>
        </fieldset>

        <p
          v-if="error"
          id="completion-conflict-error"
          data-testid="completion-conflict-error"
          role="alert"
          aria-live="polite"
          class="rounded-md bg-rose-50 p-2.5 text-xs text-rose-800"
        >
          {{ error }}
        </p>
        <p v-if="busy" role="status" aria-live="polite" class="text-xs text-slate-600">
          Đang lưu lựa chọn…
        </p>
      </div>

      <footer class="flex flex-wrap justify-end gap-2.5 border-t border-slate-100 pt-3">
        <button
          id="completion-conflict-cancel"
          type="button"
          :aria-disabled="busy ? 'true' : undefined"
          class="rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
          @click="close"
        >
          Hủy
        </button>
        <button
          id="completion-conflict-confirm"
          ref="confirmButton"
          type="button"
          :disabled="selectedChoice === null || busy"
          :aria-busy="busy ? 'true' : 'false'"
          data-testid="completion-conflict-confirm"
          class="rounded-lg bg-indigo-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
          @click="confirmChoice"
        >
          Xác nhận
        </button>
      </footer>
    </div>
  </dialog>
</template>

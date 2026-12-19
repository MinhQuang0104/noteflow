<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

const props = withDefaults(
  defineProps<{
    noteLabel: string
    notebookName: string
    /** True when the note holds text that the server has not saved yet. */
    hasDraft?: boolean
    /** True while the delete command runs; the dialog cannot be dismissed meanwhile. */
    busy?: boolean
    /** Why the last delete did not happen; the note is still there. */
    error?: string | null
  }>(),
  { hasDraft: false, busy: false, error: null },
)

const emit = defineEmits<{
  (e: 'confirm'): void
  (e: 'cancel'): void
}>()

const dialogRef = ref<HTMLElement | null>(null)
const cancelRef = ref<HTMLButtonElement | null>(null)

/** The control that had focus when the dialog opened: the note menu. */
const opener = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
  ? document.activeElement
  : null

function restoreFocus(): void {
  if (opener?.isConnected) opener.focus()
}

function cancel(): void {
  if (props.busy) return
  emit('cancel')
  restoreFocus()
}

function confirm(): void {
  if (props.busy) return
  emit('confirm')
}

function trapFocus(event: KeyboardEvent): void {
  const controls = [...(dialogRef.value?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
    .filter((element) => element.tabIndex >= 0 && !element.disabled)
  const first = controls[0]
  const last = controls[controls.length - 1]
  if (!first || !last) return
  const active = document.activeElement
  if (!dialogRef.value?.contains(active)) {
    event.preventDefault()
    first.focus()
    return
  }
  const edge = event.shiftKey ? first : last
  if (active === edge) {
    event.preventDefault()
    ;(event.shiftKey ? last : first).focus()
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    cancel()
  } else if (event.key === 'Tab') {
    trapFocus(event)
  }
}

// "Hủy" is the safe default: Enter on a freshly opened dialog changes nothing.
onMounted(() => cancelRef.value?.focus())

// A cancelled or failed dialog gives the focus back to the note menu; after a
// delete the note is gone, so the opener is no longer connected and the view
// places the focus itself.
onBeforeUnmount(restoreFocus)
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
    data-testid="note-delete-backdrop"
    @keydown="onKeydown"
    @click.self="cancel"
  >
    <div
      ref="dialogRef"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="note-delete-title"
      aria-describedby="note-delete-description"
      data-testid="note-delete-dialog"
      class="w-full max-w-md space-y-3 rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl"
    >
      <h3 id="note-delete-title" class="text-lg font-semibold">Xóa ghi chú?</h3>
      <div id="note-delete-description" class="space-y-2 text-sm text-slate-600">
        <p>
          Ghi chú <strong class="font-semibold text-slate-900" data-testid="note-delete-label">{{ noteLabel }}</strong>
          trong cuốn vở <strong class="font-semibold text-slate-900" data-testid="note-delete-notebook">{{ notebookName }}</strong>
          sẽ bị xóa vĩnh viễn.
        </p>
        <p data-testid="note-delete-no-trash">Không có thùng rác, nên không thể khôi phục ghi chú đã xóa.</p>
        <p
          v-if="hasDraft"
          data-testid="note-delete-draft-warning"
          class="rounded-md bg-amber-50 p-2 font-medium text-amber-800"
        >
          Ghi chú có thay đổi chưa lưu. Bản nháp chưa lưu sẽ bị mất.
        </p>
      </div>

      <p v-if="error" role="alert" data-testid="note-delete-error" class="rounded-md bg-rose-50 p-2 text-xs text-rose-700">
        {{ error }}
      </p>

      <div class="flex justify-end gap-3 pt-2">
        <button
          ref="cancelRef"
          type="button"
          data-testid="note-delete-cancel"
          class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          @click="cancel"
        >
          Hủy
        </button>
        <button
          type="button"
          data-testid="note-delete-confirm"
          :disabled="busy"
          class="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-500 disabled:opacity-50"
          @click="confirm"
        >
          {{ busy ? 'Đang xóa…' : 'Xóa ghi chú' }}
        </button>
      </div>
    </div>
  </div>
</template>

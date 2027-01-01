<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

import type { Notebook } from '../api/notebooks'

const props = withDefaults(
  defineProps<{
    /** Every notebook of the owner; the one the note is in is left out of the choices. */
    notebooks: Notebook[]
    currentNotebookId: string
    noteLabel: string
    /** True while the move command runs; the dialog cannot be dismissed meanwhile. */
    busy?: boolean
    /** Why the last move did not happen; shown without any success message. */
    error?: string | null
  }>(),
  { busy: false, error: null },
)

const emit = defineEmits<{
  (e: 'confirm', notebookId: string): void
  (e: 'cancel'): void
}>()

const targets = computed(() => props.notebooks.filter((notebook) => notebook.id !== props.currentNotebookId))
const chosenId = ref<string | null>(null)
const dialogRef = ref<HTMLElement | null>(null)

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
  if (props.busy || chosenId.value === null) return
  emit('confirm', chosenId.value)
}

function trapFocus(event: KeyboardEvent): void {
  const controls = [...(dialogRef.value?.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button') ?? [])]
    .filter((element) => element.tabIndex >= 0 && !element.disabled && !element.closest('fieldset:disabled'))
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

onMounted(() => {
  const first = dialogRef.value?.querySelector<HTMLElement>('input[type="radio"]')
  ;(first ?? dialogRef.value?.querySelector<HTMLElement>('button'))?.focus()
})

// Closing by success unmounts the dialog; the focus goes back to the note menu then too.
onBeforeUnmount(restoreFocus)
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
    data-testid="note-move-backdrop"
    @keydown="onKeydown"
    @click.self="cancel"
  >
    <div
      ref="dialogRef"
      role="dialog"
      aria-modal="true"
      aria-labelledby="note-move-title"
      data-testid="note-move-dialog"
      class="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col space-y-4 overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl *:shrink-0"
    >
      <h3 id="note-move-title" class="text-lg font-semibold">Chuyển ghi chú đến cuốn vở khác</h3>
      <p class="text-sm text-slate-600">
        Chọn cuốn vở mới cho ghi chú
        <strong class="font-semibold text-slate-900" data-testid="note-move-label">{{ noteLabel }}</strong>.
        Nội dung được giữ nguyên.
      </p>

      <!-- Only the list scrolls, so the buttons stay in view; on a low screen it keeps some height and the dialog scrolls too. -->
      <div
        v-if="targets.length > 0"
        data-testid="note-move-list"
        class="min-h-0 shrink! overflow-y-auto [@media(max-height:640px)]:min-h-24"
      >
        <fieldset class="min-w-0 space-y-1" :disabled="busy">
          <legend class="mb-1 text-xs font-medium text-slate-700">Cuốn vở đích</legend>
          <label
            v-for="notebook in targets"
            :key="notebook.id"
            class="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm hover:bg-slate-50"
            :class="chosenId === notebook.id ? 'border-indigo-400 bg-indigo-50' : ''"
          >
            <input
              v-model="chosenId"
              type="radio"
              name="note-move-target"
              :value="notebook.id"
              :data-testid="'note-move-option-' + notebook.id"
              class="h-4 w-4 shrink-0"
            />
            <span class="min-w-0 truncate">{{ notebook.name }}</span>
          </label>
        </fieldset>
      </div>
      <p v-else data-testid="note-move-empty" class="text-sm text-slate-500">
        Không có cuốn vở nào khác để chuyển đến.
      </p>

      <p v-if="error" role="alert" data-testid="note-move-error" class="rounded-md bg-rose-50 p-2 text-xs text-rose-700">
        {{ error }}
      </p>

      <div class="flex justify-end gap-3">
        <button
          type="button"
          data-testid="note-move-cancel"
          class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          @click="cancel"
        >
          Hủy
        </button>
        <button
          type="button"
          data-testid="note-move-confirm"
          :disabled="busy || chosenId === null"
          class="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
          @click="confirm"
        >
          {{ busy ? 'Đang chuyển…' : 'Chuyển' }}
        </button>
      </div>
    </div>
  </div>
</template>

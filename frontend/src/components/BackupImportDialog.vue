<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

import type { BackupPreflightSummary } from '../api/backup'
import { useAccountStore } from '../stores/account'

const props = defineProps<{
  /** The server's summary of a backup file that passed preflight. */
  summary: BackupPreflightSummary
  /** The name of the chosen file, shown so the owner knows which file this is. */
  fileName: string
}>()

const emit = defineEmits<{
  (e: 'cancel'): void
}>()

const account = useAccountStore()
const dialogRef = ref<HTMLElement | null>(null)
const cancelRef = ref<HTMLButtonElement | null>(null)

const timezone = computed(() => account.context?.timezone ?? props.summary.timezone)

const exportedAt = computed(() => {
  const date = new Date(props.summary.exported_at)
  try {
    return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'medium', timeZone: timezone.value }).format(date)
  } catch {
    return date.toISOString()
  }
})

const rows = computed(() => [
  { key: 'notebooks', label: 'Sổ ghi chú', value: props.summary.counts.notebooks },
  { key: 'notes', label: 'Ghi chú', value: props.summary.counts.notes },
  { key: 'challenges', label: 'Thử thách', value: props.summary.counts.challenges },
  { key: 'done-days', label: 'Ngày Done', value: props.summary.done_days },
  { key: 'journals', label: 'Nhật ký', value: props.summary.journals },
  { key: 'events', label: 'Sự kiện', value: props.summary.counts.events },
])

/** The control that had focus when the dialog opened: the file chooser. */
const opener = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
  ? document.activeElement
  : null

function cancel(): void {
  emit('cancel')
}

function trapFocus(event: KeyboardEvent): void {
  const controls = [...(dialogRef.value?.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]') ?? [])]
    .filter((element) => element.tabIndex >= 0 && !(element as HTMLButtonElement).disabled)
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

// "Hủy" is the safe default: nothing but cancelling is offered in this Story.
onMounted(() => cancelRef.value?.focus())
onBeforeUnmount(() => {
  if (opener?.isConnected) opener.focus()
})
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4 py-4"
    data-testid="backup-import-backdrop"
    @keydown="onKeydown"
    @click.self="cancel"
  >
    <div
      ref="dialogRef"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="backup-import-title"
      aria-describedby="backup-import-description"
      data-testid="backup-import-dialog"
      class="flex max-h-[90vh] w-full max-w-md flex-col rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl"
    >
      <div class="space-y-3 overflow-y-auto p-6" data-testid="backup-import-body">
        <h3 id="backup-import-title" class="text-lg font-semibold">Kiểm tra bản sao lưu</h3>
        <div id="backup-import-description" class="space-y-2 text-sm text-slate-600">
          <p class="rounded-md bg-amber-50 p-3 text-amber-900" data-testid="backup-import-warning">
            Nhập bản sao lưu sẽ thay toàn bộ dữ liệu hiện tại bằng dữ liệu trong tệp, không gộp với dữ liệu đang có.
          </p>
          <p>
            Tệp <span class="break-all font-mono" data-testid="backup-import-file">{{ fileName }}</span> hợp lệ. Chưa có dữ liệu nào bị thay đổi.
          </p>
        </div>

        <dl class="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm" data-testid="backup-import-summary">
          <dt class="text-slate-600">Thời điểm xuất</dt>
          <dd class="text-right font-medium" data-testid="backup-import-exported-at">{{ exportedAt }}</dd>
          <dt class="text-slate-600">Múi giờ</dt>
          <dd class="text-right font-mono" data-testid="backup-import-timezone">{{ timezone }}</dd>
          <template v-for="row in rows" :key="row.key">
            <dt class="text-slate-600">{{ row.label }}</dt>
            <dd class="text-right font-medium" :data-testid="`backup-import-count-${row.key}`">{{ row.value }}</dd>
          </template>
        </dl>
      </div>

      <div class="flex justify-end gap-3 border-t border-slate-200 p-4">
        <button
          ref="cancelRef"
          type="button"
          data-testid="backup-import-cancel"
          class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          @click="cancel"
        >
          Hủy
        </button>
      </div>
    </div>
  </div>
</template>

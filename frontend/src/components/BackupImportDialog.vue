<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import type { BackupPreflightSummary } from '../api/backup'
import { useAccountStore } from '../stores/account'
import { useBackupImportStore } from '../stores/backupImport'
import { useJournalDraftsStore } from '../stores/journalDrafts'
import { useNoteDraftsStore } from '../stores/noteDrafts'

const props = defineProps<{
  /** The server's summary of a backup file that passed preflight. */
  summary: BackupPreflightSummary
  /** The name of the chosen file, shown so the owner knows which file this is. */
  fileName: string
  /** The same file the preflight checked; it is sent unchanged when the restore is confirmed. */
  file: Blob
}>()

const emit = defineEmits<{
  (e: 'cancel'): void
}>()

const account = useAccountStore()
const restore = useBackupImportStore()
const noteDrafts = useNoteDraftsStore()
const journalDrafts = useJournalDraftsStore()

const dialogRef = ref<HTMLElement | null>(null)
const cancelRef = ref<HTMLButtonElement | null>(null)
const guardShown = ref(false)
const savingDrafts = ref(false)
const startError = ref<string | null>(null)

/** The export time reads in the account timezone; the timezone row shows the one of the file. */
const exportedAt = computed(() => {
  const date = new Date(props.summary.exported_at)
  const timeZone = account.context?.timezone ?? props.summary.timezone
  try {
    return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'medium', timeZone }).format(date)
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

type Phase = 'review' | 'importing' | 'unknown' | 'succeeded' | 'failed' | 'refused'
/** The operation this dialog started for its own file; the result of any other import is not shown here. */
const ownOperationId = ref<string | null>(null)
const phase = computed<Phase>(() => {
  if (restore.status === 'idle' || ownOperationId.value === null || restore.operationId !== ownOperationId.value) return 'review'
  return restore.status
})

/** A note or journal draft that holds anything the server has not saved: dirty, failed, saving, conflicting or held. */
const unsavedNotes = computed(() => Object.values(noteDrafts.drafts).filter((record) => {
  const blank = record.noteId === null && record.pendingCommand === null &&
    record.title.trim() === '' && record.body.trim() === ''
  if (blank) return false
  return record.clientRevision !== record.acknowledgedClientRevision || record.pendingCommand !== null ||
    ['saving', 'error', 'conflict', 'blocked', 'quarantined', 'remote_deleted'].includes(record.status)
}))
const unsavedJournals = computed(() => Object.values(journalDrafts.drafts).filter((record) =>
  record.clientRevision !== record.acknowledgedClientRevision || record.pendingCommand !== null ||
  ['saving', 'error', 'conflict', 'blocked', 'quarantined'].includes(record.status),
))
const unsavedCount = computed(() => unsavedNotes.value.length + unsavedJournals.value.length)
const guardActive = computed(() => guardShown.value && unsavedCount.value > 0)

const canRetry = computed(() => account.context?.write_state === 'open' && !restore.blocksWrites)

/** The control that had focus when the dialog opened: the file chooser. */
const opener = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
  ? document.activeElement
  : null

/** While the restore runs or its result is unknown, nothing can close the dialog. */
const closable = computed(() => phase.value !== 'importing' && phase.value !== 'unknown')

function close(): void {
  if (!closable.value) return
  if (phase.value === 'succeeded' || phase.value === 'failed' || phase.value === 'refused') restore.dismiss()
  emit('cancel')
}

async function confirmRestore(): Promise<void> {
  startError.value = null
  if (unsavedCount.value > 0) {
    // Nothing is sent until every unsaved, failed or conflicting draft is saved or resolved.
    guardShown.value = true
    return
  }
  guardShown.value = false
  const previousId = restore.operationId
  const sending = restore.confirm({ file: props.file, fingerprint: props.summary.fingerprint })
  // The store sets a fresh operation ID at once when it sends, and keeps the old one when it refuses to.
  if (restore.operationId !== previousId) ownOperationId.value = restore.operationId
  const sent = await sending
  if (!sent) startError.value = 'Chưa thể bắt đầu khôi phục lúc này. Dữ liệu hiện tại không thay đổi; hãy thử lại sau giây lát.'
}

async function saveDrafts(): Promise<void> {
  savingDrafts.value = true
  try {
    await Promise.all([
      ...unsavedNotes.value.map((record) => noteDrafts.save(record.noteId ?? record.clientId!)),
      ...unsavedJournals.value.map((record) => journalDrafts.save(record.challengeId, record.localDate)),
    ])
  } finally {
    savingDrafts.value = false
  }
}

async function retry(): Promise<void> {
  restore.dismiss()
  await confirmRestore()
}

function trapFocus(event: KeyboardEvent): void {
  const controls = [...(dialogRef.value?.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]') ?? [])]
    .filter((element) => element.tabIndex >= 0 && !(element as HTMLButtonElement).disabled)
  const first = controls[0]
  const last = controls[controls.length - 1]
  if (!first || !last) {
    event.preventDefault()
    dialogRef.value?.focus()
    return
  }
  const active = document.activeElement
  if (!dialogRef.value?.contains(active) || active === dialogRef.value) {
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
    close()
  } else if (event.key === 'Tab') {
    trapFocus(event)
  }
}

function onBackdrop(): void {
  close()
}

// "Hủy" is the safe default; a later phase moves focus to its first control, or the dialog itself.
onMounted(() => cancelRef.value?.focus())
watch(phase, async () => {
  await nextTick()
  const first = dialogRef.value?.querySelector<HTMLElement>('[data-focus-first]')
  ;(first ?? dialogRef.value)?.focus()
})
onBeforeUnmount(() => {
  if (opener?.isConnected) opener.focus()
})
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4 py-4"
    data-testid="backup-import-backdrop"
    @keydown="onKeydown"
    @click.self="onBackdrop"
  >
    <div
      ref="dialogRef"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="backup-import-title"
      aria-describedby="backup-import-description"
      tabindex="-1"
      data-testid="backup-import-dialog"
      :data-phase="phase"
      class="flex max-h-[90vh] w-full max-w-md flex-col rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl focus:outline-none"
    >
      <div class="space-y-3 overflow-y-auto p-6" data-testid="backup-import-body">
        <h3 id="backup-import-title" class="text-lg font-semibold">
          <template v-if="phase === 'review'">Kiểm tra bản sao lưu</template>
          <template v-else-if="phase === 'importing'">Đang khôi phục dữ liệu…</template>
          <template v-else-if="phase === 'unknown'">Chưa xác định được kết quả nhập</template>
          <template v-else-if="phase === 'succeeded'">Đã khôi phục dữ liệu</template>
          <template v-else>Khôi phục không thành công</template>
        </h3>

        <div id="backup-import-description" class="space-y-2 text-sm text-slate-600">
          <template v-if="phase === 'review'">
            <p class="rounded-md bg-amber-50 p-3 text-amber-900" data-testid="backup-import-warning">
              Nhập bản sao lưu sẽ thay toàn bộ dữ liệu hiện tại bằng dữ liệu trong tệp, không gộp với dữ liệu đang có.
            </p>
            <p>
              Tệp <span class="break-all font-mono" data-testid="backup-import-file">{{ fileName }}</span> hợp lệ. Chưa có dữ liệu nào bị thay đổi.
            </p>
          </template>
          <p v-else-if="phase === 'importing'" data-testid="backup-import-progress">
            Đừng đóng trang. Mọi thao tác ghi trên các thiết bị tạm dừng cho đến khi có kết quả. Không thể hủy khi đã bắt đầu.
          </p>
          <p v-else-if="phase === 'unknown'" role="alert" data-testid="backup-import-unknown">
            {{ restore.message }} Ứng dụng không gửi lại lần nhập này; hãy kiểm tra kết quả bằng mã lần khôi phục.
          </p>
          <p v-else-if="phase === 'succeeded'" role="status" data-testid="backup-import-success">
            {{ restore.message }} Ghi chú, sổ ghi chú, thử thách hoặc sự kiện không còn trong bản sao lưu đã được gỡ khỏi màn hình.
          </p>
          <p v-else role="alert" data-testid="backup-import-failure">
            {{ restore.message }}
          </p>
        </div>

        <dl
          v-if="phase === 'review' || phase === 'succeeded'"
          class="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm"
          data-testid="backup-import-summary"
        >
          <dt class="text-slate-600">Thời điểm xuất</dt>
          <dd class="text-right font-medium" data-testid="backup-import-exported-at">{{ exportedAt }}</dd>
          <dt class="text-slate-600">Múi giờ</dt>
          <dd class="text-right font-mono" data-testid="backup-import-timezone">{{ summary.timezone }}</dd>
          <template v-for="row in rows" :key="row.key">
            <dt class="text-slate-600">{{ row.label }}</dt>
            <dd class="text-right font-medium" :data-testid="`backup-import-count-${row.key}`">{{ row.value }}</dd>
          </template>
        </dl>

        <div
          v-if="guardActive"
          role="alert"
          data-testid="backup-import-guard"
          class="space-y-2 rounded-md border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900"
        >
          <p class="font-semibold">Còn {{ unsavedCount }} bản nháp chưa lưu, đang lỗi hoặc đang xung đột.</p>
          <p>
            Hãy lưu từng bản nháp, hoặc mở nó trong trình soạn thảo để giải quyết hay bỏ bằng các thao tác sẵn có.
            Chỉ khi không còn bản nháp nào mới thay được dữ liệu; chưa có gì được gửi đi.
          </p>
          <button
            type="button"
            data-testid="backup-import-save-drafts"
            :disabled="savingDrafts"
            class="rounded-md border border-rose-400 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-rose-100 disabled:opacity-60"
            @click="saveDrafts"
          >
            {{ savingDrafts ? 'Đang lưu…' : 'Lưu bản nháp' }}
          </button>
        </div>
        <p v-if="startError && phase === 'review'" role="alert" data-testid="backup-import-start-error" class="text-sm text-rose-800">
          {{ startError }}
        </p>
      </div>

      <div v-if="phase !== 'importing'" class="flex justify-end gap-3 border-t border-slate-200 p-4">
        <template v-if="phase === 'review'">
          <button
            ref="cancelRef"
            type="button"
            data-testid="backup-import-cancel"
            data-focus-first
            class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            @click="close"
          >
            Hủy
          </button>
          <button
            type="button"
            data-testid="backup-import-confirm"
            :disabled="guardActive || !restore.canImport"
            class="rounded-lg bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800 focus:outline-none focus:ring-2 focus:ring-rose-500 disabled:opacity-50"
            @click="confirmRestore"
          >
            Thay thế toàn bộ dữ liệu
          </button>
        </template>
        <button
          v-else-if="phase === 'unknown'"
          type="button"
          data-testid="backup-import-check"
          data-focus-first
          :disabled="restore.checking"
          class="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
          @click="restore.check()"
        >
          {{ restore.checking ? 'Đang kiểm tra…' : 'Kiểm tra kết quả' }}
        </button>
        <template v-else>
          <button
            type="button"
            data-testid="backup-import-close"
            data-focus-first
            class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            @click="close"
          >
            Đóng
          </button>
          <button
            v-if="phase !== 'succeeded'"
            type="button"
            data-testid="backup-import-retry"
            :disabled="!canRetry"
            class="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-60"
            @click="retry"
          >
            Thử lại
          </button>
        </template>
      </div>
    </div>
  </div>
</template>

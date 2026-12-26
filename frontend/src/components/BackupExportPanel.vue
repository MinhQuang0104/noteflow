<script setup lang="ts">
import { computed, ref } from 'vue'

import { BACKUP_IMPORT_MAX_BYTES, BackupExportError, exportBackup, type ExportedBackup } from '../api/backup'
import { useAccountStore } from '../stores/account'
import { useJournalDraftsStore } from '../stores/journalDrafts'
import { useNoteDraftsStore } from '../stores/noteDrafts'

type ExportState =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'saved'; fileName: string; savedAt: string; tooLargeToImport: boolean }
  | { kind: 'failed'; message: string }

const account = useAccountStore()
const noteDrafts = useNoteDraftsStore()
const journalDrafts = useJournalDraftsStore()

const maxMegabytes = BACKUP_IMPORT_MAX_BYTES / (1024 * 1024)
const state = ref<ExportState>({ kind: 'idle' })
const running = computed(() => state.value.kind === 'running')
// A note or journal draft that is dirty, saving, failed or conflicting is not in the saved data.
const hasUnsavedData = computed(() => noteDrafts.hasUnsavedNotes() || journalDrafts.hasUnsavedDrafts())

function formatTime(instant: string): string {
  const date = new Date(instant)
  const timeZone = account.context?.timezone
  try {
    return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'medium', ...(timeZone ? { timeZone } : {}) }).format(date)
  } catch {
    return date.toISOString()
  }
}

/** Hands the complete file to the browser as exactly one download. */
function saveFile(backup: ExportedBackup): void {
  const url = URL.createObjectURL(backup.file)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = backup.fileName
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function startExport(): Promise<void> {
  if (running.value) return
  state.value = { kind: 'running' }
  try {
    const backup = await exportBackup()
    saveFile(backup)
    state.value = {
      kind: 'saved',
      fileName: backup.fileName,
      savedAt: formatTime(new Date().toISOString()),
      tooLargeToImport: backup.file.size > BACKUP_IMPORT_MAX_BYTES,
    }
  } catch (error) {
    state.value = {
      kind: 'failed',
      message: error instanceof BackupExportError
        ? error.message
        : 'Không tạo được bản sao lưu. Chưa có tệp nào được tạo, hãy thử lại.',
    }
  }
}
</script>

<template>
  <section class="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10" aria-labelledby="backup-heading">
    <h2 id="backup-heading" class="text-2xl font-semibold">Sao lưu dữ liệu</h2>
    <p class="mt-2 text-sm text-slate-600">
      Tải về một tệp chứa toàn bộ dữ liệu đã lưu của tài khoản. Mật khẩu và phiên đăng nhập không nằm trong tệp.
    </p>

    <p v-if="hasUnsavedData" id="backup-unsaved-notice" class="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" data-testid="backup-unsaved-notice">
      Có ghi chú hoặc nhật ký chưa được lưu. Bản sao lưu chỉ chứa dữ liệu đã lưu.
    </p>

    <div class="mt-4 flex flex-wrap items-center gap-3">
      <button
        id="backup-export-btn"
        type="button"
        class="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
        :disabled="running"
        :aria-busy="running"
        @click="startExport"
      >
        Xuất bản sao lưu
      </button>
      <button
        v-if="state.kind === 'failed'"
        id="backup-retry-btn"
        type="button"
        class="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium"
        @click="startExport"
      >
        Thử lại
      </button>
    </div>

    <div id="backup-status" class="mt-4 text-sm" role="status" aria-live="polite" data-testid="backup-status">
      <template v-if="state.kind === 'running'">Đang tạo bản sao lưu…</template>
      <template v-else-if="state.kind === 'saved'">
        Đã lưu tệp <span class="font-mono">{{ state.fileName }}</span> lúc {{ state.savedAt }}.
      </template>
    </div>
    <p
      v-if="state.kind === 'saved' && state.tooLargeToImport"
      class="mt-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900"
      role="alert"
      data-testid="backup-too-large-warning"
    >
      Tệp này lớn hơn {{ maxMegabytes }} MB nên NoteFlow hiện không nhập lại được tệp này. Hãy vẫn giữ tệp; dữ liệu trong tài khoản không thay đổi.
    </p>
    <p v-if="state.kind === 'failed'" id="backup-error" class="mt-2 text-sm text-rose-800" role="alert" data-testid="backup-error">
      {{ state.message }}
    </p>
  </section>
</template>

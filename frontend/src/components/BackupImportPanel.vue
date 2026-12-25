<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'

import {
  BACKUP_IMPORT_MAX_BYTES,
  BackupPreflightError,
  preflightBackup,
  type BackupPreflightSummary,
} from '../api/backup'
import { useAccountStore } from '../stores/account'
import { useBackupImportStore } from '../stores/backupImport'
import BackupImportDialog from './BackupImportDialog.vue'

const account = useAccountStore()
const restore = useBackupImportStore()

type ImportState =
  | { kind: 'idle' }
  | { kind: 'checking'; fileName: string }
  | { kind: 'invalid'; fileName: string; message: string }
  | { kind: 'valid'; fileName: string; summary: BackupPreflightSummary; file: File }

const state = ref<ImportState>({ kind: 'idle' })
const chooserRef = ref<HTMLInputElement | null>(null)
const checking = computed(() => state.value.kind === 'checking')
/** The server holds an import this session may not know: started on another device, or before a page reload. */
const accountLocked = computed(() => account.context !== null && account.context.write_state !== 'open')
/** While an import runs or its result is unknown, no other file can be chosen. */
const chooserBlocked = computed(() => restore.blocksWrites || accountLocked.value)
// Only the latest chosen file may set the result; an older answer is dropped.
let attempt = 0

const maxMegabytes = BACKUP_IMPORT_MAX_BYTES / (1024 * 1024)

async function onChoose(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (chooserBlocked.value) {
    // A file picker opened before the import started can still answer; that file is not used.
    input.value = ''
    return
  }
  // The result of an earlier import does not belong to this file.
  restore.dismiss()

  const current = ++attempt
  state.value = { kind: 'checking', fileName: file.name }
  try {
    const summary = await preflightBackup(file)
    if (current !== attempt) return
    if (chooserBlocked.value) {
      // An import started elsewhere during the check; the file can be chosen again when it ends.
      state.value = { kind: 'idle' }
      input.value = ''
      return
    }
    state.value = { kind: 'valid', fileName: file.name, summary, file }
  } catch (error) {
    if (current !== attempt) return
    state.value = {
      kind: 'invalid',
      fileName: file.name,
      message: error instanceof BackupPreflightError
        ? error.message
        : 'Không kiểm tra được bản sao lưu, hãy thử lại. Dữ liệu hiện tại không thay đổi.',
    }
  }
}

async function closeDialog(): Promise<void> {
  attempt += 1
  state.value = { kind: 'idle' }
  // The same file can be chosen again, and focus returns to the chooser.
  if (chooserRef.value) chooserRef.value.value = ''
  await nextTick()
  chooserRef.value?.focus()
}
</script>

<template>
  <section class="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10" aria-labelledby="backup-import-heading">
    <h2 id="backup-import-heading" class="text-2xl font-semibold">Nhập bản sao lưu</h2>
    <p class="mt-2 text-sm text-slate-600">
      Chọn tệp sao lưu (.json, tối đa {{ maxMegabytes }} MB) để kiểm tra trước khi nhập. Việc kiểm tra không thay đổi dữ liệu hiện tại.
    </p>

    <div class="mt-4">
      <label for="backup-import-file" class="block text-sm font-medium text-slate-700">Tệp bản sao lưu (.json)</label>
      <input
        id="backup-import-file"
        ref="chooserRef"
        type="file"
        accept=".json,application/json"
        class="mt-1 block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-900 file:px-4 file:py-2 file:text-sm file:font-medium file:text-white disabled:cursor-not-allowed disabled:opacity-60"
        :disabled="chooserBlocked"
        :aria-busy="checking"
        :aria-describedby="state.kind === 'invalid' ? 'backup-import-error' : undefined"
        @change="onChoose"
      />
    </div>

    <div id="backup-import-status" class="mt-4 text-sm" role="status" aria-live="polite" data-testid="backup-import-status">
      <template v-if="state.kind === 'checking'">Đang kiểm tra tệp…</template>
      <template v-else-if="restore.status === 'importing'">Đang khôi phục dữ liệu…</template>
      <template v-else-if="restore.status === 'unknown'">Chưa xác định được kết quả nhập.</template>
      <template v-else-if="state.kind === 'valid'">Tệp hợp lệ. Hãy xem tóm tắt trong hộp thoại.</template>
      <template v-else-if="accountLocked">Đang khôi phục dữ liệu…</template>
    </div>
    <p v-if="state.kind === 'invalid'" id="backup-import-error" class="mt-2 text-sm text-rose-800" role="alert" data-testid="backup-import-error">
      Không thể dùng tệp {{ state.fileName }}. {{ state.message }}
    </p>

    <BackupImportDialog
      v-if="state.kind === 'valid'"
      :summary="state.summary"
      :file-name="state.fileName"
      :file="state.file"
      @cancel="closeDialog"
    />
  </section>
</template>

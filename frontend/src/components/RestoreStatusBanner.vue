<script setup lang="ts">
import { computed } from 'vue'

import { useAccountStore } from '../stores/account'
import { useAuthStore } from '../stores/auth'
import { useBackupImportStore } from '../stores/backupImport'
import { useSyncStore } from '../stores/sync'

const auth = useAuthStore()
const account = useAccountStore()
const sync = useSyncStore()
const restore = useBackupImportStore()

type Kind = 'importing' | 'unknown' | 'locked' | 'refreshing'

/** The reason writes are paused, or null when the account is open and every outcome is settled. */
const kind = computed<Kind | null>(() => {
  if (auth.status !== 'authenticated') return null
  if (restore.status === 'unknown') return 'unknown'
  if (restore.status === 'importing') return 'importing'
  if (account.context && account.context.write_state !== 'open') return 'locked'
  if (sync.epochResetPending) return 'refreshing'
  return null
})

const message = computed(() => {
  switch (kind.value) {
    case 'importing':
      return 'Đang khôi phục dữ liệu… Mọi thao tác ghi tạm dừng cho đến khi có kết quả.'
    case 'unknown':
      return 'Chưa xác định được kết quả nhập. Mọi thao tác ghi tạm dừng cho đến khi kiểm tra được kết quả.'
    case 'locked':
      return 'Tài khoản đang khôi phục dữ liệu từ bản sao lưu nên tạm khóa ghi. Nội dung đang nhập được giữ lại và chưa được lưu.'
    case 'refreshing':
      return 'Dữ liệu tài khoản vừa được thay thế. Đang tải lại dữ liệu mới trước khi cho phép ghi.'
    default:
      return ''
  }
})
</script>

<template>
  <div
    v-if="kind"
    role="status"
    aria-live="assertive"
    aria-atomic="true"
    data-testid="restore-status-banner"
    :data-kind="kind"
    class="flex flex-wrap items-center justify-center gap-3 border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-center text-sm font-medium text-amber-900 sm:px-6"
  >
    <span data-testid="restore-status-message">{{ message }}</span>
    <button
      v-if="kind === 'unknown'"
      type="button"
      data-testid="restore-status-check"
      :disabled="restore.checking"
      class="rounded-md border border-amber-500 bg-white px-3 py-1 text-xs font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-60"
      @click="restore.check()"
    >
      {{ restore.checking ? 'Đang kiểm tra…' : 'Kiểm tra kết quả' }}
    </button>
  </div>
</template>

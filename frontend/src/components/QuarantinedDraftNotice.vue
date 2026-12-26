<script setup lang="ts">
import { ref } from 'vue'

const props = defineProps<{
  /** What the draft was: a note or a journal. */
  kind: 'note' | 'journal'
  /** Short name of the draft, for example the note title or the journal date. */
  label: string
  title?: string
  text: string
  /** Why only a copy is left: a restore replaced the data (default), the session ended before the save, or the day accepts no more writes. */
  reason?: 'restore' | 'session' | 'closed'
}>()

const emit = defineEmits<{
  (e: 'discard'): void
}>()

const copyState = ref<'idle' | 'copied' | 'failed'>('idle')

async function copyText(): Promise<void> {
  const text = props.title && props.text ? `${props.title}\n\n${props.text}` : (props.title ?? '') + props.text
  try {
    await navigator.clipboard.writeText(text)
    copyState.value = 'copied'
  } catch {
    copyState.value = 'failed'
  }
}
</script>

<template>
  <section
    role="group"
    :aria-label="`Bản nháp cũ: ${label}`"
    data-testid="quarantined-draft"
    class="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
  >
    <p v-if="reason === 'session'" data-testid="quarantined-draft-message">
      Phiên đăng nhập đã kết thúc trước khi {{ kind === 'note' ? 'bản nháp ghi chú' : 'bản nháp nhật ký' }}
      “{{ label }}” được lưu. Bản này chỉ được giữ để đọc và sao chép; nó không tự gửi lên máy chủ.
      Nếu lần lưu cuối chưa có phản hồi, nội dung này có thể đã có trong danh sách.
    </p>
    <p v-else-if="reason === 'closed'" data-testid="quarantined-draft-message">
      {{ kind === 'note' ? 'Bản nháp ghi chú' : 'Bản nháp nhật ký' }} “{{ label }}” chưa được lưu và ngày này không còn nhận thay đổi.
      Bản này chỉ được giữ để đọc và sao chép; nó không được gửi lên máy chủ.
    </p>
    <p v-else data-testid="quarantined-draft-message">
      Dữ liệu đã được thay bằng bản khôi phục. {{ kind === 'note' ? 'Bản nháp ghi chú' : 'Bản nháp nhật ký' }}
      “{{ label }}” chưa lưu trước đó chỉ được giữ để đọc và sao chép; nó không bao giờ được gửi lên máy chủ.
    </p>
    <p v-if="title" class="font-semibold" data-testid="quarantined-draft-title">{{ title }}</p>
    <pre
      tabindex="0"
      aria-label="Nội dung bản nháp cũ (chỉ đọc)"
      data-testid="quarantined-draft-text"
      class="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded border border-amber-200 bg-white p-2 font-sans text-sm"
    >{{ text }}</pre>
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        data-testid="quarantined-draft-copy"
        class="rounded-md border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-amber-100"
        @click="copyText"
      >
        Sao chép nội dung
      </button>
      <button
        type="button"
        data-testid="quarantined-draft-discard"
        class="rounded-md bg-amber-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-900"
        @click="emit('discard')"
      >
        Bỏ bản nháp
      </button>
      <span v-if="copyState === 'copied'" role="status" data-testid="quarantined-draft-copy-status" class="text-xs font-medium">
        Đã sao chép nội dung.
      </span>
      <span v-else-if="copyState === 'failed'" role="status" data-testid="quarantined-draft-copy-status" class="text-xs font-medium">
        Không sao chép được. Hãy chọn và sao chép thủ công.
      </span>
    </div>
  </section>
</template>

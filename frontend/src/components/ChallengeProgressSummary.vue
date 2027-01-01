<script setup lang="ts">
import { useQuery } from '@tanstack/vue-query'
import { computed } from 'vue'

import { getChallengeProgressSummary } from '../api/challenges'
import { useAuthStore } from '../stores/auth'

const props = defineProps<{
  challengeId: string
}>()

const auth = useAuthStore()

/** Lives under ['challenges'] so every acknowledged write, poll and epoch reset refreshes it. */
const {
  data: summary,
  isError,
  isPaused,
  refetch,
} = useQuery({
  queryKey: computed(() => ['challenges', props.challengeId, 'progress'] as const),
  queryFn: () => getChallengeProgressSummary(props.challengeId),
  enabled: computed(() => auth.status === 'authenticated' && Boolean(props.challengeId)),
  retry: false,
})

/** An archived challenge's streak is frozen at its archive date, so it is not "current". */
const streakLabel = computed(() => (summary.value?.final ? 'Chuỗi khi kết thúc theo dõi' : 'Chuỗi hiện tại'))

/** The record of the other unit, shown once both units have one. */
const otherRecord = computed(() => {
  if (!summary.value?.streak_unit) return null
  const unit = summary.value.streak_unit === 'day' ? 'week' : 'day'
  const value = summary.value.longest_streak_by_unit[unit]
  return value === null ? null : { value, label: unit === 'day' ? 'ngày' : 'tuần' }
})

async function retryLoad(): Promise<void> {
  await refetch()
}
</script>

<template>
  <section
    id="challenge-progress-summary"
    data-testid="challenge-progress-summary"
    aria-labelledby="challenge-progress-summary-heading"
    class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h4 id="challenge-progress-summary-heading" class="text-base font-semibold text-slate-900">
        Tóm tắt tiến độ
      </h4>
      <span
        v-if="summary?.warm_up_active"
        id="challenge-warm-up-badge"
        data-testid="challenge-warm-up-badge"
        class="inline-flex items-center rounded-md border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800"
      >
        Tuần khởi động
      </span>
    </div>

    <div
      v-if="isError && !summary"
      id="challenge-progress-error"
      data-testid="challenge-progress-error"
      class="mt-3 space-y-2 text-sm text-rose-800"
      role="alert"
    >
      <p>Không thể tải tóm tắt tiến độ.</p>
      <button
        id="challenge-progress-retry"
        data-testid="challenge-progress-retry"
        type="button"
        class="font-semibold text-indigo-700 underline hover:text-indigo-900 focus-visible:outline-2 focus-visible:outline-indigo-600"
        @click="retryLoad"
      >
        Thử lại
      </button>
    </div>

    <p
      v-else-if="!summary && isPaused"
      data-testid="challenge-progress-offline"
      class="mt-3 text-sm text-slate-500"
      role="status"
    >
      Đang mất mạng. Tóm tắt tiến độ sẽ được tải khi có mạng lại.
    </p>

    <p
      v-else-if="!summary"
      id="challenge-progress-loading"
      data-testid="challenge-progress-loading"
      class="mt-3 text-sm text-slate-500"
      role="status"
    >
      Đang tải tóm tắt tiến độ…
    </p>

    <div v-else class="mt-3">
      <div v-if="isError" class="mb-3 space-y-2 text-sm text-rose-800" role="alert" data-testid="challenge-progress-stale">
        <p>Không thể tải lại tóm tắt tiến độ. Dữ liệu bên dưới có thể chưa cập nhật.</p>
        <button
          type="button"
          class="font-semibold text-indigo-700 underline hover:text-indigo-900 focus-visible:outline-2 focus-visible:outline-indigo-600"
          @click="retryLoad"
        >
          Thử lại
        </button>
      </div>

      <!-- A 7/7 target counts its streak in days, other targets in weeks. -->
      <ul
        v-if="summary.streak_unit"
        :id="summary.streak_unit === 'day' ? 'challenge-daily-streak' : 'challenge-weekly-streak'"
        :data-testid="summary.streak_unit === 'day' ? 'challenge-daily-streak' : 'challenge-weekly-streak'"
        :aria-label="summary.streak_unit === 'day' ? 'Chuỗi theo ngày' : 'Chuỗi theo tuần'"
        class="mb-3 space-y-1 text-sm text-slate-900"
      >
        <li id="challenge-current-streak" data-testid="challenge-current-streak" class="font-semibold">
          {{ streakLabel }}: {{ summary.current_streak }} {{ summary.streak_unit === 'day' ? 'ngày' : 'tuần' }}
        </li>
        <li id="challenge-longest-streak" data-testid="challenge-longest-streak">
          Kỷ lục: {{ summary.longest_streak }} {{ summary.streak_unit === 'day' ? 'ngày' : 'tuần' }}
        </li>
        <li v-if="otherRecord" id="challenge-other-unit-record" data-testid="challenge-other-unit-record">
          Kỷ lục: {{ otherRecord.value }} {{ otherRecord.label }}
        </li>
      </ul>

      <!-- A final summary counts nothing more, so it names no day from which the streak counts. -->
      <div
        v-if="summary.warm_up_active && !summary.final"
        id="challenge-warm-up-notice"
        data-testid="challenge-warm-up-notice"
        class="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-sm text-amber-950"
      >
        <p>
          Đây là tuần khởi động: các ngày Done vẫn được lưu lại nhưng chưa tính vào hay làm ngắt streak.
          Streak sẽ bắt đầu tính từ thứ Hai ngày
          <strong id="challenge-counting-from" data-testid="challenge-counting-from">{{ summary.counting_from }}</strong>.
        </p>
      </div>
      <p
        v-else-if="!summary.final"
        id="challenge-streak-anchor"
        data-testid="challenge-streak-anchor"
        class="text-sm text-slate-700"
      >
        Bắt đầu tính streak từ ngày
        <strong id="challenge-counting-from" data-testid="challenge-counting-from">{{ summary.counting_from }}</strong>.
      </p>
    </div>
  </section>
</template>

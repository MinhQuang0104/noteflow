<script setup lang="ts">
import { useQuery } from '@tanstack/vue-query'
import { computed } from 'vue'

import { getEventsInRange, type EventRangeItem } from '../api/events'
import { useAccountStore } from '../stores/account'

const account = useAccountStore()

/** Calendar arithmetic on a date string only; the device timezone and clock never take part. */
function shiftDate(date: string, days: number): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

/** The account's own today; the device date never decides which events appear. */
const today = computed(() => account.context?.account_date ?? null)

// Same ['events', 'day', date] key as the Calendar day panel: one event mutation invalidates both. The
// sync store reads every ['events'] query again when another device changed the account.
const {
  data: rangeData,
  isError,
  isPaused,
  refetch,
} = useQuery({
  queryKey: computed(() => ['events', 'day', today.value]),
  // The key, not today: a cached earlier day can be reloaded after the account day changed.
  queryFn: ({ queryKey }) => {
    const day = queryKey[2] as string
    return getEventsInRange(day, shiftDate(day, 1))
  },
  enabled: computed(() => today.value !== null),
})

const events = computed<EventRangeItem[]>(() => {
  const list = rangeData.value?.events ?? []
  return [...list].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.id.localeCompare(b.id))
})

function datePart(local: string): string {
  return local.slice(0, 10)
}

function timePart(local: string): string {
  return local.slice(11, 16)
}

/** Account-local times; an end or start on another day than today carries that date. */
function whenLabel(event: EventRangeItem): string {
  const startDate = datePart(event.start_local)
  const endDate = datePart(event.end_local)
  const start = startDate === today.value ? timePart(event.start_local) : `${startDate} ${timePart(event.start_local)}`
  const end = endDate === today.value ? timePart(event.end_local) : `${endDate} ${timePart(event.end_local)}`
  return `${start} – ${end}`
}

const calendarLink = computed(() => (today.value ? `/calendar?date=${today.value}` : '/calendar'))
</script>

<template>
  <section id="today-events" aria-labelledby="today-events-heading" class="min-w-0 rounded-xl border border-slate-200 p-4" data-testid="today-events">
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
      <div>
        <h2 id="today-events-heading" class="text-lg font-semibold text-slate-900">Sự kiện hôm nay</h2>
        <p class="mt-1 text-xs text-slate-500">Giờ theo múi giờ tài khoản.</p>
      </div>
      <RouterLink
        :to="calendarLink"
        data-testid="today-events-calendar-link"
        class="rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
      >
        Mở lịch ngày này
      </RouterLink>
    </div>

    <p v-if="today === null" class="py-6 text-sm text-slate-500" data-testid="today-events-no-date">
      Chưa có ngày tài khoản để hiển thị sự kiện.
    </p>
    <template v-else>
      <div v-if="isError" class="py-6 text-sm text-rose-800" role="alert" data-testid="today-events-error">
        <p>{{ rangeData ? 'Không thể tải lại sự kiện hôm nay. Danh sách bên dưới có thể chưa cập nhật.' : 'Không thể tải sự kiện hôm nay.' }}</p>
        <button
          type="button"
          data-testid="today-events-retry"
          class="mt-2 font-semibold text-indigo-700 underline hover:text-indigo-900"
          @click="() => refetch()"
        >
          Thử lại
        </button>
      </div>
      <p v-else-if="!rangeData && isPaused" class="py-6 text-sm text-slate-500" role="status" data-testid="today-events-offline">
        Đang mất mạng. Sự kiện sẽ được tải khi có mạng lại.
      </p>
      <p v-else-if="!rangeData" class="py-6 text-sm text-slate-500" role="status" data-testid="today-events-loading">
        Đang tải sự kiện…
      </p>
      <p v-if="rangeData && events.length === 0" class="py-6 text-sm text-slate-500" data-testid="today-events-empty">
        Không có sự kiện hôm nay
      </p>
      <ul v-else-if="rangeData" class="mt-3 divide-y divide-slate-100" role="list" data-testid="today-events-list">
        <li
          v-for="event in events"
          :key="event.id"
          :data-testid="'today-event-' + event.id"
          class="py-3"
        >
          <h3 class="font-medium text-slate-900" data-testid="today-event-name">{{ event.name }}</h3>
          <p class="mt-1 text-sm text-slate-600" data-testid="today-event-when">{{ whenLabel(event) }}</p>
        </li>
      </ul>
    </template>
  </section>
</template>

<script setup lang="ts">
import { useQuery } from '@tanstack/vue-query'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import { completionRangeQueryKey, getCompletionsInRange } from '../api/challenges'
import { getEventsInRange } from '../api/events'
import ChallengeDoneBadge from './ChallengeDoneBadge.vue'

const props = defineProps<{
  /** First day (YYYY-MM-01) of the month shown. */
  monthStart: string
  /** The day shown in the day panel. */
  selectedDate: string | null
  /** The account's own date, never the device date. */
  today: string | null
}>()

const emit = defineEmits<{
  select: [date: string]
  'month-change': [monthStart: string]
}>()

const GRID_DAYS = 42
const weekdayLabels = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']

/** Calendar arithmetic on a date string only; the device timezone and clock never take part. */
function parseDate(date: string): [number, number, number] {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  return [year, month, day]
}

function shiftDate(date: string, days: number): string {
  const [year, month, day] = parseDate(date)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

/** 0 for Monday … 6 for Sunday. */
function mondayIndex(date: string): number {
  const [year, month, day] = parseDate(date)
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7
}

function monthOf(date: string): string {
  return `${date.slice(0, 7)}-01`
}

/** The same day of another month, clamped to that month's last day. */
function shiftMonth(date: string, months: number): string {
  const [year, month, day] = parseDate(date)
  const target = new Date(Date.UTC(year, month - 1 + months, 1))
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(day, lastDay))).toISOString().slice(0, 10)
}

const gridStart = computed(() => shiftDate(props.monthStart, -mondayIndex(props.monthStart)))
const gridEnd = computed(() => shiftDate(gridStart.value, GRID_DAYS))

const weeks = computed(() =>
  Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: 7 }, (_, day) => shiftDate(gridStart.value, week * 7 + day)),
  ),
)

const dayList = computed(() => weeks.value.flat())

const { data, isError, isPaused, refetch } = useQuery({
  queryKey: computed(() => ['events', 'month', gridStart.value]),
  // The key, not the month shown: a cached month can be reloaded after another one is shown.
  queryFn: ({ queryKey }) => {
    const from = queryKey[2] as string
    return getEventsInRange(from, shiftDate(from, GRID_DAYS))
  },
})

/** Counts come only from the server's account-local dates of each event. */
const counts = computed(() => {
  const result: Record<string, number> = {}
  for (const event of data.value?.events ?? []) {
    for (const date of event.local_dates) result[date] = (result[date] ?? 0) + 1
  }
  return result
})

// Done records of the same six weeks, one request. They live under ['challenges'], so a completion
// acknowledgement, revision polling or an epoch reset refreshes them without a watcher here.
const {
  data: doneData,
  isError: isDoneError,
  isPaused: isDonePaused,
  refetch: refetchDone,
} = useQuery({
  queryKey: computed(() => completionRangeQueryKey(gridStart.value, gridEnd.value)),
  queryFn: ({ queryKey: [, , from, to] }) => getCompletionsInRange(from, to),
})

/** A part of the month has never been loaded and waits for the network. */
const isOffline = computed(() => (!data.value && isPaused.value) || (!doneData.value && isDonePaused.value))

interface DoneChallenge {
  id: string
  name: string
}

/** Done challenges per account-local day, in the server's order (day, then name). */
const doneByDate = computed(() => {
  const result: Record<string, DoneChallenge[]> = {}
  for (const entry of doneData.value?.items ?? []) {
    ;(result[entry.local_date] ??= []).push({ id: entry.challenge_id, name: entry.challenge_name })
  }
  return result
})

function doneOf(date: string): DoneChallenge[] {
  return doneByDate.value[date] ?? []
}

/** Badges a cell holds: 3 from 640 px wide, 2 below. */
const WIDE_VIEWPORT = 640
const viewportWidth = ref(typeof window === 'undefined' ? WIDE_VIEWPORT : window.innerWidth)
const badgeCapacity = computed(() => (viewportWidth.value >= WIDE_VIEWPORT ? 3 : 2))

function onResize(): void {
  viewportWidth.value = window.innerWidth
}

onMounted(() => {
  onResize()
  window.addEventListener('resize', onResize)
})
onBeforeUnmount(() => window.removeEventListener('resize', onResize))

function shownDone(date: string): DoneChallenge[] {
  return doneOf(date).slice(0, badgeCapacity.value)
}

function hiddenDoneCount(date: string): number {
  return Math.max(0, doneOf(date).length - badgeCapacity.value)
}

/** The grid has keyboard focus: only then does the focused cell spell out its Done names. */
const gridFocused = ref(false)

function onFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget
  if (!(next instanceof Node) || !root.value?.contains(next)) gridFocused.value = false
}

/** The one focusable day: the day last moved to, else the selected day, else the month's first day. */
const focusedRaw = ref<string | null>(null)
const focusedDate = computed(() => {
  const days = dayList.value
  if (focusedRaw.value !== null && days.includes(focusedRaw.value)) return focusedRaw.value
  if (props.selectedDate !== null && days.includes(props.selectedDate)) return props.selectedDate
  return props.monthStart
})

watch(
  () => props.selectedDate,
  (date) => {
    if (date !== null) focusedRaw.value = date
  },
)

const root = ref<HTMLElement | null>(null)

async function moveFocus(date: string): Promise<void> {
  focusedRaw.value = date
  if (monthOf(date) !== props.monthStart) emit('month-change', monthOf(date))
  await nextTick()
  root.value?.querySelector<HTMLButtonElement>(`[data-date="${date}"]`)?.focus()
}

function onKeydown(event: KeyboardEvent, date: string): void {
  let target: string | null = null
  switch (event.key) {
    case 'ArrowLeft':
      target = shiftDate(date, -1)
      break
    case 'ArrowRight':
      target = shiftDate(date, 1)
      break
    case 'ArrowUp':
      target = shiftDate(date, -7)
      break
    case 'ArrowDown':
      target = shiftDate(date, 7)
      break
    case 'Home':
      target = shiftDate(date, -mondayIndex(date))
      break
    case 'End':
      target = shiftDate(date, 6 - mondayIndex(date))
      break
    case 'PageUp':
      target = shiftMonth(date, -1)
      break
    case 'PageDown':
      target = shiftMonth(date, 1)
      break
    case 'Enter':
    case ' ':
      event.preventDefault()
      emit('select', date)
      return
    default:
      return
  }
  event.preventDefault()
  void moveFocus(target)
}

function countLabel(date: string): string {
  const count = counts.value[date] ?? 0
  return count === 0 ? '' : `${count} sự kiện`
}

function dayName(date: string): string {
  const [year, month, day] = parseDate(date)
  const parts = [`${day} tháng ${month} năm ${year}`]
  if (date === props.today) parts.push('hôm nay')
  if (date === props.selectedDate) parts.push('đã chọn')
  // Counts that were never loaded are unknown, not zero: the name leaves them out.
  if (data.value) parts.push(countLabel(date) || 'không có sự kiện')
  const done = doneOf(date)
  if (done.length > 0) parts.push(`${done.length} challenge đã Done: ${done.map((entry) => entry.name).join(', ')}`)
  return parts.join(', ')
}

function dayNumber(date: string): number {
  return parseDate(date)[2]
}
</script>

<template>
  <div ref="root" data-testid="calendar-month-grid" @focusin="gridFocused = true" @focusout="onFocusOut">
    <div v-if="isDoneError" class="mb-3 text-sm text-rose-800" role="alert" data-testid="calendar-done-error">
      <p>{{ doneData ? 'Không thể tải lại challenge đã Done của tháng này. Lịch có thể chưa cập nhật.' : 'Không thể tải challenge đã Done của tháng này.' }}</p>
      <button
        type="button"
        data-testid="calendar-done-retry"
        class="mt-1 font-semibold text-indigo-700 underline hover:text-indigo-900"
        @click="() => refetchDone()"
      >
        Thử lại
      </button>
    </div>
    <div v-if="isError" class="mb-3 text-sm text-rose-800" role="alert" data-testid="calendar-month-error">
      <p>{{ data ? 'Không thể tải lại sự kiện của tháng này. Lịch có thể chưa cập nhật.' : 'Không thể tải sự kiện của tháng này.' }}</p>
      <button
        type="button"
        data-testid="calendar-month-retry"
        class="mt-1 font-semibold text-indigo-700 underline hover:text-indigo-900"
        @click="() => refetch()"
      >
        Thử lại
      </button>
    </div>
    <p v-if="isOffline" class="mb-3 text-sm text-slate-500" role="status" data-testid="calendar-month-offline">
      Đang mất mạng. Dữ liệu của tháng sẽ được tải khi có mạng lại.
    </p>
    <p v-else-if="!data && !isError" class="mb-3 text-sm text-slate-500" role="status" data-testid="calendar-month-loading">
      Đang tải sự kiện của tháng…
    </p>
    <p v-else-if="!doneData && !isDoneError" class="mb-3 text-sm text-slate-500" role="status" data-testid="calendar-done-loading">
      Đang tải challenge đã Done của tháng…
    </p>

    <!-- Below sm the table also takes most of the panel's side padding: at 320 px "chọn" needs it. -->
    <table role="grid" aria-label="Lịch tháng" class="-mx-3 w-[calc(100%+1.5rem)] table-fixed border-collapse sm:mx-0 sm:w-full">
      <thead>
        <tr role="row">
          <th v-for="label in weekdayLabels" :key="label" role="columnheader" scope="col" class="pb-2 text-xs font-semibold text-slate-500">
            {{ label }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(week, index) in weeks" :key="index" role="row">
          <td v-for="date in week" :key="date" role="gridcell" class="p-px sm:p-0.5" :aria-selected="date === selectedDate">
            <button
              type="button"
              :data-date="date"
              :data-testid="'calendar-day-' + date"
              :tabindex="date === focusedDate ? 0 : -1"
              :aria-label="dayName(date)"
              :aria-current="date === today ? 'date' : undefined"
              class="flex min-h-14 w-full flex-col items-start gap-0.5 rounded-lg border px-0 py-1 sm:px-1.5 text-left text-sm focus-visible:outline-2 focus-visible:outline-indigo-600 sm:min-h-20"
              :class="[
                date === selectedDate ? 'border-indigo-600 bg-indigo-50 ring-2 ring-indigo-600' : 'border-slate-200 bg-white hover:bg-slate-50',
                date.slice(0, 7) === monthStart.slice(0, 7) ? 'text-slate-900' : 'text-slate-600',
              ]"
              @click="emit('select', date)"
              @keydown="onKeydown($event, date)"
            >
              <span class="font-semibold" aria-hidden="true">{{ dayNumber(date) }}</span>
              <span v-if="date === today" class="text-[0.7rem] font-semibold text-emerald-700" aria-hidden="true" data-testid="calendar-day-today-label">Hôm nay</span>
              <span v-if="date === selectedDate" class="text-[0.7rem] font-semibold text-indigo-700" aria-hidden="true" data-testid="calendar-day-selected-label">Đã chọn</span>
              <span v-if="countLabel(date)" class="text-[0.7rem] text-slate-600" aria-hidden="true" data-testid="calendar-day-count">{{ countLabel(date) }}</span>
              <span v-if="doneOf(date).length > 0" class="flex flex-wrap items-center gap-0.5" aria-hidden="true" data-testid="calendar-day-done">
                <ChallengeDoneBadge v-for="entry in shownDone(date)" :key="entry.id" :challenge-id="entry.id" :name="entry.name" />
                <span v-if="hiddenDoneCount(date) > 0" class="text-[0.7rem] font-semibold text-slate-700" data-testid="calendar-day-done-more">+{{ hiddenDoneCount(date) }}</span>
              </span>
              <span
                v-if="gridFocused && date === focusedDate && doneOf(date).length > 0"
                class="text-[0.7rem] leading-tight wrap-anywhere text-slate-700"
                aria-hidden="true"
                data-testid="calendar-day-done-names"
              >{{ doneOf(date).map((entry) => entry.name).join(', ') }}</span>
            </button>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup lang="ts">
import { useQuery } from '@tanstack/vue-query'
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { getEventsInRange, type CalendarEvent, type EventRangeItem } from '../api/events'
import { completionRangeQueryKey, getCompletionsInRange } from '../api/challenges'
import CalendarMonthGrid from '../components/CalendarMonthGrid.vue'
import ChallengeDoneBadge from '../components/ChallengeDoneBadge.vue'
import EventDeleteDialog from '../components/EventDeleteDialog.vue'
import EventFormDialog from '../components/EventFormDialog.vue'
import { useAccountStore } from '../stores/account'
import { useSyncStore } from '../stores/sync'

defineProps<{ title?: string }>()

const account = useAccountStore()
const sync = useSyncStore()

const route = useRoute()
const router = useRouter()

/** Calendar arithmetic on a date string only; the device timezone and clock never take part. */
function shiftDate(date: string, days: number): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

/** A date from the link counts only when it is a real calendar date; anything else falls back to account-today. */
function validDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  return shiftDate(value, 0) === value ? value : null
}

/** The day the owner picked, carried in the /calendar query; until then the panel follows the account's own today. */
const pickedDate = ref<string | null>(validDate(route.query.date))
const today = computed(() => account.context?.account_date ?? null)
const selectedDate = computed(() => pickedDate.value ?? today.value)

// Browser back and forward (or a link) change the query: follow it.
watch(
  () => route.query.date,
  (value) => {
    pickedDate.value = validDate(value)
  },
)

function pickDate(date: string | null): void {
  pickedDate.value = date
  const query = { ...route.query }
  if (date === null) delete query.date
  else query.date = date
  if (query.date !== route.query.date) void router.push({ query })
}

const isToday = computed(() => selectedDate.value !== null && selectedDate.value === today.value)

function monthOf(date: string): string {
  return `${date.slice(0, 7)}-01`
}

/** The month the grid shows: it follows the selected day and also moves with month navigation. */
const shownMonth = ref<string | null>(selectedDate.value === null ? null : monthOf(selectedDate.value))
watch(selectedDate, (date) => {
  if (date !== null) shownMonth.value = monthOf(date)
})

const monthTitle = computed(() => {
  if (shownMonth.value === null) return ''
  const [year, month] = shownMonth.value.split('-')
  return `Tháng ${Number(month)} năm ${year}`
})

function moveMonth(delta: number): void {
  if (shownMonth.value === null) return
  const [year = 0, month = 1] = shownMonth.value.split('-').map(Number)
  shownMonth.value = new Date(Date.UTC(year, month - 1 + delta, 1)).toISOString().slice(0, 10)
}

function goPrevious(): void {
  if (selectedDate.value) pickDate(shiftDate(selectedDate.value, -1))
}

function goNext(): void {
  if (selectedDate.value) pickDate(shiftDate(selectedDate.value, 1))
}

function goToday(): void {
  pickDate(null)
  if (today.value !== null) shownMonth.value = monthOf(today.value)
}

const {
  data: rangeData,
  isError,
  isPaused,
  refetch,
} = useQuery({
  queryKey: computed(() => ['events', 'day', selectedDate.value]),
  // The key, not the current selection: a cached day can be reloaded after another one is selected.
  queryFn: ({ queryKey }) => {
    const day = queryKey[2] as string
    return getEventsInRange(day, shiftDate(day, 1))
  },
  enabled: computed(() => selectedDate.value !== null),
})

// Done challenges of the selected day. Under ['challenges'], so a completion acknowledgement or a
// revision change refreshes the list together with the month badges.
const {
  data: doneData,
  isError: isDoneError,
  isPaused: isDonePaused,
  refetch: refetchDone,
} = useQuery({
  queryKey: computed(() => completionRangeQueryKey(selectedDate.value as string, shiftDate(selectedDate.value as string, 1))),
  queryFn: ({ queryKey: [, , from, to] }) => getCompletionsInRange(from, to),
  enabled: computed(() => selectedDate.value !== null),
})

const doneChallenges = computed(() => doneData.value?.items ?? [])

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

/** Same-day events show times; an event crossing midnight shows both dates with their times. */
function whenLabel(event: CalendarEvent): string {
  const startDate = datePart(event.start_local)
  const endDate = datePart(event.end_local)
  if (startDate === endDate) return `${timePart(event.start_local)} – ${timePart(event.end_local)}`
  return `${startDate} ${timePart(event.start_local)} – ${endDate} ${timePart(event.end_local)}`
}

const formState = ref<{ open: boolean; event: CalendarEvent | null }>({ open: false, event: null })
const deleteTarget = ref<CalendarEvent | null>(null)
const createButton = ref<HTMLButtonElement | null>(null)
const notice = ref<string | null>(null)

function openCreate(): void {
  notice.value = null
  formState.value = { open: true, event: null }
}

function openEdit(event: CalendarEvent): void {
  notice.value = null
  formState.value = { open: true, event }
}

function closeForm(): void {
  formState.value = { open: false, event: null }
}

function onSaved(event: CalendarEvent): void {
  notice.value = `Đã lưu sự kiện “${event.name}”.`
  closeForm()
}

function openDelete(event: CalendarEvent): void {
  notice.value = null
  deleteTarget.value = event
}

async function onDeleted(): Promise<void> {
  const name = deleteTarget.value?.name ?? ''
  deleteTarget.value = null
  notice.value = `Đã xóa sự kiện “${name}”.`
  // The deleted event's button is gone; keep the focus inside the page.
  await nextTick()
  createButton.value?.focus()
}
</script>

<template>
  <section class="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10" data-testid="calendar-view">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p class="text-sm font-semibold uppercase tracking-[0.16em] text-emerald-700">Lịch</p>
        <p v-if="account.status === 'loading' || account.status === 'unknown'" class="mt-4" role="status">
          Đang lấy ngày tài khoản…
        </p>
        <p v-else-if="account.status === 'error' && !account.context" class="mt-4 text-rose-800" role="alert">
          Không thể xác định ngày tài khoản. Hãy thử tải lại.
        </p>
        <div v-else-if="selectedDate" class="mt-4 space-y-1">
          <h2 class="text-3xl font-semibold" data-testid="calendar-selected-date">{{ selectedDate }}</h2>
          <p class="text-sm text-slate-500">Giờ theo múi giờ tài khoản: {{ account.context?.timezone }}</p>
        </div>
      </div>
      <button
        ref="createButton"
        type="button"
        data-testid="calendar-create-event"
        :disabled="selectedDate === null || sync.writeFenceHeld"
        class="inline-flex items-center rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-semibold text-white shadow-xs hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-50"
        @click="openCreate"
      >
        Tạo sự kiện
      </button>
    </div>

    <div class="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start" data-testid="calendar-layout">
    <section v-if="shownMonth" aria-labelledby="calendar-month-heading" class="min-w-0 rounded-xl border border-slate-200 p-4" data-testid="calendar-month-panel">
      <div class="flex flex-wrap items-center justify-between gap-3 pb-3">
        <h2 id="calendar-month-heading" class="text-lg font-semibold text-slate-900" data-testid="calendar-month-title">{{ monthTitle }}</h2>
        <div class="flex items-center gap-2">
          <button
            type="button"
            data-testid="calendar-prev-month"
            class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
            @click="moveMonth(-1)"
          >
            Tháng trước
          </button>
          <button
            type="button"
            data-testid="calendar-today"
            :disabled="selectedDate === null || (isToday && shownMonth === monthOf(selectedDate))"
            class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-50"
            @click="goToday"
          >
            Hôm nay
          </button>
          <button
            type="button"
            data-testid="calendar-next-month"
            class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
            @click="moveMonth(1)"
          >
            Tháng sau
          </button>
        </div>
      </div>
      <CalendarMonthGrid
        :month-start="shownMonth"
        :selected-date="selectedDate"
        :today="today"
        @select="pickDate"
        @month-change="shownMonth = $event"
      />
    </section>

    <section aria-labelledby="calendar-day-heading" class="min-w-0 rounded-xl border border-slate-200 p-4" data-testid="calendar-day-panel">
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <h2 id="calendar-day-heading" class="text-lg font-semibold text-slate-900">Sự kiện trong ngày</h2>
        <div class="flex items-center gap-2">
          <button
            type="button"
            data-testid="calendar-prev-day"
            :disabled="selectedDate === null"
            class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
            @click="goPrevious"
          >
            Ngày trước
          </button>
          <button
            type="button"
            data-testid="calendar-next-day"
            :disabled="selectedDate === null"
            class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
            @click="goNext"
          >
            Ngày sau
          </button>
        </div>
      </div>

      <p v-if="notice" role="status" data-testid="calendar-notice" class="mt-3 rounded-md bg-emerald-50 p-2 text-sm text-emerald-800">
        {{ notice }}
      </p>

      <p v-if="selectedDate === null" class="py-6 text-sm text-slate-500">Chưa có ngày tài khoản để hiển thị sự kiện.</p>
      <div v-else-if="isError" class="py-6 text-sm text-rose-800" role="alert" data-testid="calendar-error">
        <p>{{ rangeData ? 'Không thể tải lại sự kiện của ngày này. Danh sách bên dưới có thể chưa cập nhật.' : 'Không thể tải sự kiện của ngày này.' }}</p>
        <button
          type="button"
          data-testid="calendar-retry"
          class="mt-2 font-semibold text-indigo-700 underline hover:text-indigo-900"
          @click="() => refetch()"
        >
          Thử lại
        </button>
      </div>
      <p v-else-if="!rangeData && isPaused" class="py-6 text-sm text-slate-500" role="status" data-testid="calendar-offline">
        Đang mất mạng. Sự kiện sẽ được tải khi có mạng lại.
      </p>
      <p v-else-if="!rangeData" class="py-6 text-sm text-slate-500" role="status">Đang tải sự kiện…</p>

      <p v-if="rangeData && events.length === 0" class="py-6 text-sm text-slate-500" data-testid="calendar-empty">
        Không có sự kiện nào trong ngày này.
      </p>
      <ul v-else-if="rangeData" class="mt-3 divide-y divide-slate-100" role="list" data-testid="calendar-event-list">
        <li
          v-for="event in events"
          :key="event.id"
          :data-testid="'calendar-event-' + event.id"
          class="flex flex-wrap items-start justify-between gap-3 py-3"
        >
          <div class="min-w-0 flex-1">
            <h3 class="font-medium text-slate-900" data-testid="calendar-event-name">{{ event.name }}</h3>
            <p class="mt-1 text-sm text-slate-600" data-testid="calendar-event-when">{{ whenLabel(event) }}</p>
            <p v-if="event.description" class="mt-1 whitespace-pre-line text-sm text-slate-500" data-testid="calendar-event-description">
              {{ event.description }}
            </p>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              data-testid="calendar-event-edit"
              class="rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
              @click="openEdit(event)"
            >
              Sửa
            </button>
            <button
              type="button"
              data-testid="calendar-event-delete"
              class="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-sm font-semibold text-rose-700 hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-rose-600"
              @click="openDelete(event)"
            >
              Xóa
            </button>
          </div>
        </li>
      </ul>

      <section v-if="selectedDate !== null" aria-labelledby="calendar-done-heading" class="mt-4 border-t border-slate-100 pt-4" data-testid="calendar-done-section">
        <h3 id="calendar-done-heading" class="text-base font-semibold text-slate-900">Challenge đã Done</h3>
        <div v-if="isDoneError" class="py-3 text-sm text-rose-800" role="alert" data-testid="calendar-day-done-error">
          <p>{{ doneData ? 'Không thể tải lại challenge đã Done của ngày này. Danh sách bên dưới có thể chưa cập nhật.' : 'Không thể tải challenge đã Done của ngày này.' }}</p>
          <button
            type="button"
            data-testid="calendar-day-done-retry"
            class="mt-2 font-semibold text-indigo-700 underline hover:text-indigo-900"
            @click="() => refetchDone()"
          >
            Thử lại
          </button>
        </div>
        <p v-else-if="!doneData && isDonePaused" class="py-3 text-sm text-slate-500" role="status" data-testid="calendar-day-done-offline">
          Đang mất mạng. Challenge đã Done sẽ được tải khi có mạng lại.
        </p>
        <p v-else-if="!doneData" class="py-3 text-sm text-slate-500" role="status">Đang tải challenge đã Done…</p>

        <p v-if="doneData && doneChallenges.length === 0" class="py-3 text-sm text-slate-500" data-testid="calendar-done-empty">
          Không có challenge nào Done trong ngày này.
        </p>
        <ul v-else-if="doneData" class="mt-2 space-y-2" role="list" data-testid="calendar-done-list">
          <li
            v-for="entry in doneChallenges"
            :key="entry.challenge_id"
            class="flex items-center gap-2 text-sm text-slate-900"
            data-testid="calendar-done-item"
          >
            <ChallengeDoneBadge :challenge-id="entry.challenge_id" :name="entry.challenge_name" />
            <span data-testid="calendar-done-name">{{ entry.challenge_name }}</span>
          </li>
        </ul>
      </section>
    </section>
    </div>

    <EventFormDialog
      v-if="formState.open && selectedDate"
      :event="formState.event"
      :default-date="selectedDate"
      @saved="onSaved"
      @cancel="closeForm"
    />
    <EventDeleteDialog
      v-if="deleteTarget"
      :event="deleteTarget"
      @deleted="onDeleted"
      @cancel="deleteTarget = null"
    />
  </section>
</template>

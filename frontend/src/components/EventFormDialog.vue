<script setup lang="ts">
import { useQueryClient } from '@tanstack/vue-query'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

import {
  createEvent,
  EVENT_DESCRIPTION_MAX_LENGTH,
  EVENT_NAME_MAX_LENGTH,
  EventApiError,
  generateCommandId,
  isEventVersionConflict,
  updateEvent,
  type CalendarEvent,
} from '../api/events'
import { useAccountStore } from '../stores/account'
import { useAuthStore } from '../stores/auth'
import { EPOCH_CHANGED_MESSAGE, EPOCH_FORM_HINT, useSyncStore, WRITE_FENCE_MESSAGE } from '../stores/sync'

type FieldKey = 'name' | 'start' | 'end' | 'description'

const props = defineProps<{
  /** The saved event to edit; absent when creating. */
  event?: CalendarEvent | null
  /** Account-local date a new event starts on. */
  defaultDate: string
}>()

const emit = defineEmits<{
  (e: 'saved', event: CalendarEvent): void
  (e: 'cancel'): void
}>()

const account = useAccountStore()
const auth = useAuthStore()
const sync = useSyncStore()
const queryClient = useQueryClient()

const isEdit = computed(() => Boolean(props.event))

function datePart(local: string): string {
  return local.slice(0, 10)
}

function timePart(local: string): string {
  return local.slice(11, 16)
}

const name = ref(props.event?.name ?? '')
const startDate = ref(props.event ? datePart(props.event.start_local) : props.defaultDate)
const startTime = ref(props.event ? timePart(props.event.start_local) : '09:00')
const endDate = ref(props.event ? datePart(props.event.end_local) : props.defaultDate)
const endTime = ref(props.event ? timePart(props.event.end_local) : '10:00')
const description = ref(props.event?.description ?? '')

/** The version the next save is based on; a stale answer moves it to the saved one. */
const baseVersion = ref(props.event?.row_version ?? 0)

const busy = ref(false)
const submitted = ref(false)
const serverErrors = ref<Partial<Record<FieldKey, string>>>({})
const generalError = ref<string | null>(null)
const conflict = ref<CalendarEvent | null>(null)
let commandId: string | null = null
/** The form belongs to the data it was opened on: after a restore it is never sent. */
const openedEpoch = account.context?.data_epoch

const dialogRef = ref<HTMLElement | null>(null)
const nameRef = ref<HTMLInputElement | null>(null)

/** The control that had focus when the dialog opened: the button that opened it. */
const opener = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
  ? document.activeElement
  : null

const timezone = computed(() => account.context?.timezone ?? '')

function codePointLength(value: string): number {
  return [...value].length
}

const startLocal = computed(() => (startDate.value && startTime.value ? `${startDate.value}T${startTime.value}` : ''))
const endLocal = computed(() => (endDate.value && endTime.value ? `${endDate.value}T${endTime.value}` : ''))

/** The server refuses a start or end in an earlier year. ISO dates compare in calendar order. */
const MIN_DATE = '1900-01-01'

/** Checks that need no server: shown beside their field, an end not after the start live. */
const clientErrors = computed<Partial<Record<FieldKey, string>>>(() => {
  const errors: Partial<Record<FieldKey, string>> = {}
  const trimmed = name.value.trim()
  if (submitted.value && trimmed === '') errors.name = 'Nhập tên sự kiện.'
  else if (codePointLength(trimmed) > EVENT_NAME_MAX_LENGTH) errors.name = `Tên sự kiện tối đa ${EVENT_NAME_MAX_LENGTH} ký tự.`
  // The early-year checks wait for a submit: a year being typed passes through small values.
  if (submitted.value && !startLocal.value) errors.start = 'Nhập ngày và giờ bắt đầu.'
  else if (submitted.value && startDate.value < MIN_DATE) errors.start = 'Thời gian bắt đầu phải từ năm 1900 trở đi.'
  if (!endLocal.value) {
    if (submitted.value) errors.end = 'Nhập ngày và giờ kết thúc.'
  } else if (submitted.value && endDate.value < MIN_DATE) {
    errors.end = 'Thời gian kết thúc phải từ năm 1900 trở đi.'
  } else if (startLocal.value && endLocal.value <= startLocal.value) {
    errors.end = 'Thời gian kết thúc phải sau thời gian bắt đầu.'
  }
  if (codePointLength(description.value) > EVENT_DESCRIPTION_MAX_LENGTH) {
    errors.description = `Mô tả tối đa ${EVENT_DESCRIPTION_MAX_LENGTH} ký tự.`
  }
  return errors
})

function errorFor(field: FieldKey): string | undefined {
  return clientErrors.value[field] ?? serverErrors.value[field]
}

function clearServerError(field: FieldKey): void {
  if (serverErrors.value[field]) {
    const rest = { ...serverErrors.value }
    delete rest[field]
    serverErrors.value = rest
  }
}

function touch(field: FieldKey): void {
  clearServerError(field)
  // An edit changes what the server would see, so the earlier attempt's command is not replayed.
  commandId = null
}

function focusFirstInvalid(): void {
  const order: Array<[FieldKey, string]> = [
    ['name', 'event-form-name'],
    ['start', 'event-form-start-date'],
    ['end', 'event-form-end-date'],
    ['description', 'event-form-description'],
  ]
  for (const [field, id] of order) {
    if (errorFor(field)) {
      dialogRef.value?.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.focus()
      return
    }
  }
}

function applyServerValidation(errors: Record<string, string[]>): void {
  const next: Partial<Record<FieldKey, string>> = {}
  const map: Record<string, FieldKey> = {
    name: 'name',
    start_local: 'start',
    end_local: 'end',
    description: 'description',
  }
  const unplaced: string[] = []
  for (const [field, messages] of Object.entries(errors)) {
    const key = map[field]
    const message = messages[0]
    if (!message) continue
    if (key) next[key] = message
    else unplaced.push(message)
  }
  serverErrors.value = next
  generalError.value = unplaced.length > 0 ? unplaced.join(' ') : null
}

async function submit(): Promise<void> {
  if (busy.value) return
  submitted.value = true
  generalError.value = null
  conflict.value = null
  await nextTick()
  if (Object.keys(clientErrors.value).length > 0) {
    focusFirstInvalid()
    return
  }

  busy.value = true
  // The account write fence (a restore in progress, an unknown restore outcome or a
  // new data epoch still loading) holds the save: nothing is sent, the input stays.
  if (sync.writeFenceHeld) {
    busy.value = false
    generalError.value = `Chưa lưu được sự kiện. ${sync.writeFenceReason ?? WRITE_FENCE_MESSAGE}`
    return
  }
  const writeCheck = await sync.reconcileBeforeWrite()
  if (!writeCheck.allowed) {
    busy.value = false
    generalError.value = `Chưa lưu được sự kiện. ${writeCheck.reason ?? WRITE_FENCE_MESSAGE}`
    return
  }
  if (account.context?.data_epoch !== openedEpoch) {
    busy.value = false
    generalError.value = `Chưa lưu được sự kiện. ${EPOCH_CHANGED_MESSAGE} ${EPOCH_FORM_HINT}`
    return
  }
  commandId ??= generateCommandId()
  const common = {
    command_id: commandId,
    data_epoch: account.context?.data_epoch ?? 1,
    name: name.value.trim(),
    start_local: startLocal.value,
    end_local: endLocal.value,
  }
  const text = description.value.trim() === '' ? null : description.value

  try {
    const result = props.event
      ? await updateEvent(props.event.id, { ...common, base_version: baseVersion.value, description: text })
      : await createEvent({ ...common, description: text })
    commandId = null
    await queryClient.invalidateQueries({ queryKey: ['events'] })
    if (auth.status === 'authenticated') {
      await sync.recordMutationAck(result.account_revision, result.data_epoch, auth.generation)
    }
    busy.value = false
    emit('saved', result.event)
  } catch (err: unknown) {
    busy.value = false
    if (isEventVersionConflict(err) && err.problem) {
      // The event changed elsewhere: keep every entered value, show what is saved and base the next save on it.
      commandId = null
      conflict.value = err.problem.current_snapshot
      baseVersion.value = err.problem.current_version
      return
    }
    if (err instanceof EventApiError && err.status === 422 && err.validation) {
      commandId = null
      applyServerValidation(err.validation.errors)
      await nextTick()
      focusFirstInvalid()
      return
    }
    if (err instanceof EventApiError && err.status === 404) {
      commandId = null
      generalError.value = 'Sự kiện không còn tồn tại. Hãy hủy và tải lại lịch.'
      return
    }
    if (err instanceof EventApiError) {
      // A state problem (stale epoch, write fence, reused key) was not applied; keep the input.
      if (err.problem) commandId = null
      generalError.value = `Chưa lưu được sự kiện. ${err.message}`
      return
    }
    generalError.value = 'Chưa lưu được sự kiện vì lỗi kết nối. Dữ liệu bạn nhập vẫn được giữ; hãy thử lại.'
  }
}

function cancel(): void {
  if (busy.value) return
  emit('cancel')
}

function focusables(): HTMLElement[] {
  return [...(dialogRef.value?.querySelectorAll<HTMLElement>('input, textarea, button') ?? [])]
    .filter((element) => element.tabIndex >= 0 && !(element as HTMLInputElement).disabled)
}

function trapFocus(event: KeyboardEvent): void {
  const controls = focusables()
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

onMounted(() => nameRef.value?.focus())

// The focus returns to the button that opened the form; after a save the view may place it itself.
onBeforeUnmount(() => {
  if (opener?.isConnected) opener.focus()
})

const inputClass = 'mt-1 block w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500'
function borderFor(field: FieldKey): string {
  return errorFor(field) ? 'border-rose-400' : 'border-slate-300'
}
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex overflow-y-auto bg-black/40 px-4 py-6"
    data-testid="event-form-backdrop"
    @keydown="onKeydown"
  >
    <!-- Centred by its own margins: a centring container would cut its first lines off on a low screen. -->
    <form
      ref="dialogRef"
      role="dialog"
      aria-modal="true"
      aria-labelledby="event-form-title"
      novalidate
      data-testid="event-form"
      class="m-auto w-full max-w-lg space-y-4 rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl"
      @submit.prevent="submit"
    >
      <h3 id="event-form-title" class="text-lg font-semibold">{{ isEdit ? 'Sửa sự kiện' : 'Tạo sự kiện' }}</h3>
      <p class="text-xs text-slate-500" data-testid="event-form-timezone">
        Giờ theo múi giờ tài khoản: <strong class="font-semibold text-slate-700">{{ timezone }}</strong>
      </p>

      <div
        v-if="conflict"
        role="alert"
        data-testid="event-form-conflict"
        class="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
      >
        <p class="font-semibold">Sự kiện đã thay đổi trên thiết bị khác. Dữ liệu bạn nhập vẫn được giữ.</p>
        <p>
          Đã lưu: <strong data-testid="event-form-conflict-name">{{ conflict.name }}</strong>,
          <span data-testid="event-form-conflict-start">{{ conflict.start_local.replace('T', ' ') }}</span>
          –
          <span data-testid="event-form-conflict-end">{{ conflict.end_local.replace('T', ' ') }}</span>
        </p>
        <p v-if="conflict.description" data-testid="event-form-conflict-description">Mô tả đã lưu: {{ conflict.description }}</p>
        <p>Chọn Lưu để ghi đè bằng dữ liệu bạn nhập, hoặc Hủy để giữ bản đã lưu.</p>
      </div>

      <p v-if="generalError" role="alert" data-testid="event-form-error" class="rounded-md bg-rose-50 p-2 text-sm text-rose-700">
        {{ generalError }}
      </p>

      <div>
        <label for="event-form-name" class="block text-sm font-medium text-slate-700">Tên sự kiện</label>
        <input
          id="event-form-name"
          ref="nameRef"
          v-model="name"
          type="text"
          data-testid="event-form-name"
          autocomplete="off"
          :aria-invalid="errorFor('name') ? 'true' : 'false'"
          :aria-describedby="errorFor('name') ? 'event-form-name-error' : undefined"
          :class="[inputClass, borderFor('name')]"
          @input="touch('name')"
        >
        <p v-if="errorFor('name')" id="event-form-name-error" data-testid="event-form-name-error" class="mt-1 text-xs text-rose-700">
          {{ errorFor('name') }}
        </p>
      </div>

      <fieldset class="grid grid-cols-2 gap-3">
        <legend class="sr-only">Bắt đầu</legend>
        <div>
          <label for="event-form-start-date" class="block text-sm font-medium text-slate-700">Ngày bắt đầu</label>
          <input
            id="event-form-start-date"
            v-model="startDate"
            type="date"
            :min="MIN_DATE"
            data-testid="event-form-start-date"
            :aria-invalid="errorFor('start') ? 'true' : 'false'"
            :aria-describedby="errorFor('start') ? 'event-form-start-error' : undefined"
            :class="[inputClass, borderFor('start')]"
            @input="touch('start')"
          >
        </div>
        <div>
          <label for="event-form-start-time" class="block text-sm font-medium text-slate-700">Giờ bắt đầu</label>
          <input
            id="event-form-start-time"
            v-model="startTime"
            type="time"
            data-testid="event-form-start-time"
            :aria-invalid="errorFor('start') ? 'true' : 'false'"
            :aria-describedby="errorFor('start') ? 'event-form-start-error' : undefined"
            :class="[inputClass, borderFor('start')]"
            @input="touch('start')"
          >
        </div>
        <p v-if="errorFor('start')" id="event-form-start-error" data-testid="event-form-start-error" class="col-span-2 text-xs text-rose-700">
          {{ errorFor('start') }}
        </p>
      </fieldset>

      <fieldset class="grid grid-cols-2 gap-3">
        <legend class="sr-only">Kết thúc</legend>
        <div>
          <label for="event-form-end-date" class="block text-sm font-medium text-slate-700">Ngày kết thúc</label>
          <input
            id="event-form-end-date"
            v-model="endDate"
            type="date"
            :min="MIN_DATE"
            data-testid="event-form-end-date"
            :aria-invalid="errorFor('end') ? 'true' : 'false'"
            :aria-describedby="errorFor('end') ? 'event-form-end-error' : undefined"
            :class="[inputClass, borderFor('end')]"
            @input="touch('end')"
          >
        </div>
        <div>
          <label for="event-form-end-time" class="block text-sm font-medium text-slate-700">Giờ kết thúc</label>
          <input
            id="event-form-end-time"
            v-model="endTime"
            type="time"
            data-testid="event-form-end-time"
            :aria-invalid="errorFor('end') ? 'true' : 'false'"
            :aria-describedby="errorFor('end') ? 'event-form-end-error' : undefined"
            :class="[inputClass, borderFor('end')]"
            @input="touch('end')"
          >
        </div>
        <p v-if="errorFor('end')" id="event-form-end-error" data-testid="event-form-end-error" class="col-span-2 text-xs text-rose-700">
          {{ errorFor('end') }}
        </p>
      </fieldset>

      <div>
        <label for="event-form-description" class="block text-sm font-medium text-slate-700">Mô tả (không bắt buộc)</label>
        <textarea
          id="event-form-description"
          v-model="description"
          rows="3"
          data-testid="event-form-description"
          :aria-invalid="errorFor('description') ? 'true' : 'false'"
          :aria-describedby="errorFor('description') ? 'event-form-description-error' : undefined"
          :class="[inputClass, borderFor('description')]"
          @input="touch('description')"
        />
        <p v-if="errorFor('description')" id="event-form-description-error" data-testid="event-form-description-error" class="mt-1 text-xs text-rose-700">
          {{ errorFor('description') }}
        </p>
      </div>

      <div class="flex justify-end gap-3 pt-2">
        <button
          type="button"
          data-testid="event-form-cancel"
          :disabled="busy"
          class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          @click="cancel"
        >
          Hủy
        </button>
        <button
          type="submit"
          data-testid="event-form-save"
          :disabled="busy"
          class="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
        >
          {{ busy ? 'Đang lưu…' : 'Lưu' }}
        </button>
      </div>
    </form>
  </div>
</template>

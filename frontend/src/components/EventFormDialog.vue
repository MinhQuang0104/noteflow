<script setup lang="ts">
import { useQueryClient } from '@tanstack/vue-query'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

import { apiErrorMessage, fieldErrorMessage, isUnknownOutcome, unknownEarlierTry } from '../api/errorMessage'
import {
  createEvent,
  EVENT_DESCRIPTION_MAX_LENGTH,
  EVENT_NAME_MAX_LENGTH,
  EventApiError,
  isEventVersionConflict,
  updateEvent,
  type CalendarEvent,
  type CreateEventRequest,
  type EventMutationResult,
  type UpdateEventRequest,
} from '../api/events'
import { useAccountStore } from '../stores/account'
import {
  EPOCH_CHANGED_MESSAGE,
  EPOCH_FORM_HINT,
  EPOCH_RESULT_DROPPED_MESSAGE,
  useSyncStore,
  WRITE_FENCE_MESSAGE,
} from '../stores/sync'
import { commandKeys, useUnknownCommandsStore } from '../stores/unknownCommands'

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
const sync = useSyncStore()
const unknownCommands = useUnknownCommandsStore()
const queryClient = useQueryClient()

type EventValues = Pick<CreateEventRequest, 'name' | 'start_local' | 'end_local'> & { description: string | null }

/** The event a save updates: the edited one, or the one this form already created; null while it is still to be created. */
const targetId = ref<string | null>(props.event?.id ?? null)
const isEdit = computed(() => targetId.value !== null)

function datePart(local: string): string {
  return local.slice(0, 10)
}

function timePart(local: string): string {
  return local.slice(11, 16)
}

const SAVE_UNKNOWN = 'Chưa xác định được sự kiện đã được lưu hay chưa.'

/**
 * The key of the save without an answer that this form continues: its own, or
 * an update of this event from a form closed before. The next save repeats that
 * request before anything new.
 */
let unknownKey: string | null = null
const lostUpdate = props.event
  ? unknownCommands.requestOf<UpdateEventRequest>(commandKeys.eventUpdate(props.event.id))
  : null
if (props.event && lostUpdate) unknownKey = commandKeys.eventUpdate(props.event.id)
/** The lost save is shown with the version it was based on, so that saving the form as it opens is exactly its retry. */
const initial = lostUpdate ?? props.event

const name = ref(initial?.name ?? '')
const startDate = ref(initial ? datePart(initial.start_local) : props.defaultDate)
const startTime = ref(initial ? timePart(initial.start_local) : '09:00')
const endDate = ref(initial ? datePart(initial.end_local) : props.defaultDate)
const endTime = ref(initial ? timePart(initial.end_local) : '10:00')
const description = ref(initial?.description ?? '')

/** The version the next save is based on; a stale answer moves it to the saved one. */
const baseVersion = ref(lostUpdate?.base_version ?? props.event?.row_version ?? 0)

const busy = ref(false)
const submitted = ref(false)
const serverErrors = ref<Partial<Record<FieldKey, string>>>({})
const generalError = ref<string | null>(
  lostUpdate
    ? `${SAVE_UNKNOWN} Lần lưu trước không nhận được phản hồi; nội dung của lần đó được điền sẵn và sẽ được gửi lại đúng như cũ trước.`
    : null,
)
const conflict = ref<CalendarEvent | null>(null)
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
  const fallbacks: Record<FieldKey, string> = {
    name: 'Tên sự kiện không hợp lệ.',
    start: 'Thời gian bắt đầu không hợp lệ.',
    end: 'Thời gian kết thúc không hợp lệ.',
    description: 'Mô tả không hợp lệ.',
  }
  const unplaced = new Set<string>()
  for (const [field, messages] of Object.entries(errors)) {
    const key = map[field]
    if (messages.length === 0) continue
    if (key) next[key] = fieldErrorMessage(messages, fallbacks[key])
    else unplaced.add(fieldErrorMessage(messages, 'Dữ liệu sự kiện không hợp lệ.'))
  }
  serverErrors.value = next
  generalError.value = unplaced.size > 0 ? [...unplaced].join(' ') : null
}

const EDITS_NOT_SAVED = 'Lần lưu trước đã được ghi nhận, nhưng phần sửa sau đó chưa được lưu.'

/** Why the form is not saved now; an earlier try without an answer may have been saved all the same. */
function notSaved(reason: string, outcomeUnknown = unknownKey !== null): string {
  return outcomeUnknown ? unknownEarlierTry(SAVE_UNKNOWN, reason) : `Chưa lưu được sự kiện. ${reason}`
}

function currentValues(): EventValues {
  return {
    name: name.value.trim(),
    start_local: startLocal.value,
    end_local: endLocal.value,
    description: description.value.trim() === '' ? null : description.value,
  }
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
  const values = currentValues()
  /** The key of the save on its way; first the create, if there is one. */
  let key = targetId.value === null ? commandKeys.eventCreate(values) : commandKeys.eventUpdate(targetId.value)
  // Asked before the write check, which can bring a new data epoch.
  const outcomeUnknown = unknownKey !== null || unknownCommands.isUnknown(key)
  // The account write fence (a restore in progress, an unknown restore outcome or a
  // new data epoch still loading) holds the save: nothing is sent, the input stays.
  if (sync.writeFenceHeld) {
    busy.value = false
    generalError.value = notSaved(sync.writeFenceReason ?? WRITE_FENCE_MESSAGE, outcomeUnknown)
    return
  }
  const writeCheck = await sync.reconcileBeforeWrite()
  if (!writeCheck.allowed) {
    busy.value = false
    generalError.value = notSaved(writeCheck.reason ?? WRITE_FENCE_MESSAGE, outcomeUnknown)
    return
  }
  if (account.context?.data_epoch !== openedEpoch) {
    busy.value = false
    generalError.value = notSaved(`${EPOCH_CHANGED_MESSAGE} ${EPOCH_FORM_HINT}`, outcomeUnknown)
    return
  }

  let earlierSaved = false
  /** An acknowledged event is what the next save of this form updates. */
  const onAcknowledged = async ({ event }: EventMutationResult) => {
    earlierSaved = true
    unknownKey = null
    targetId.value = event.id
    baseVersion.value = event.row_version
    // The edited event was there, so a lost create with its content was applied.
    if (props.event) unknownCommands.settle(commandKeys.eventCreate(props.event))
    await queryClient.invalidateQueries({ queryKey: ['events'] })
  }

  try {
    let accepted = true
    let saved: CalendarEvent | null = null
    if (targetId.value === null) {
      const created = await unknownCommands.send<CreateEventRequest, EventMutationResult>({
        key,
        continues: unknownKey,
        content: values,
        submit: createEvent,
        onAcknowledged,
      })
      accepted = created.accepted
      // What was edited after a lost create follows as an update of its event.
      if (commandKeys.eventCreate(created.request) === key) saved = created.result.event
    }
    if (accepted && saved === null && targetId.value !== null) {
      const id = targetId.value
      key = commandKeys.eventUpdate(id)
      const updated = await unknownCommands.send<UpdateEventRequest, EventMutationResult>({
        key,
        content: { ...values, base_version: baseVersion.value },
        submit: (request) => updateEvent(id, request),
        versionOf: (result) => result.event.row_version,
        onAcknowledged,
      })
      accepted = updated.accepted
      saved = updated.result.event
    }
    busy.value = false
    if (accepted && saved) {
      emit('saved', saved)
    } else {
      unknownKey = null
      generalError.value = `${EPOCH_RESULT_DROPPED_MESSAGE} ${EPOCH_FORM_HINT}`
    }
  } catch (err: unknown) {
    busy.value = false
    // A lost create that stays unknown is still the one to repeat, whatever was typed since then.
    unknownKey = [unknownKey, key].find((candidate) => candidate !== null && unknownCommands.isUnknown(candidate)) ??
      (isUnknownOutcome(err) ? key : null)
    if (isUnknownOutcome(err)) {
      generalError.value = notSaved('Dữ liệu bạn nhập vẫn được giữ. Hãy kiểm tra kết nối rồi lưu lại; lần lưu lại không tạo thêm sự kiện.')
      await queryClient.invalidateQueries({ queryKey: ['events'] })
      return
    }
    if (isEventVersionConflict(err) && err.problem) {
      // The event changed elsewhere: keep every entered value, show what is saved and base the next save on it.
      conflict.value = err.problem.current_snapshot
      baseVersion.value = err.problem.current_version
      return
    }
    if (err instanceof EventApiError && err.status === 422 && err.validation) {
      applyServerValidation(err.validation.errors)
      await nextTick()
      focusFirstInvalid()
      return
    }
    if (err instanceof EventApiError && err.status === 404) {
      generalError.value = 'Sự kiện không còn tồn tại. Hãy hủy và tải lại lịch.'
      return
    }
    generalError.value = earlierSaved ? `${EDITS_NOT_SAVED} ${apiErrorMessage(err)}` : notSaved(apiErrorMessage(err))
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
          @input="clearServerError('name')"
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
            @input="clearServerError('start')"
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
            @input="clearServerError('start')"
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
            @input="clearServerError('end')"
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
            @input="clearServerError('end')"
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
          @input="clearServerError('description')"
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

<script setup lang="ts">
import { useQueryClient } from '@tanstack/vue-query'
import { onBeforeUnmount, onMounted, ref } from 'vue'

import { apiErrorMessage, isUnknownOutcome, unknownEarlierTry } from '../api/errorMessage'
import {
  deleteEvent,
  isEventVersionConflict,
  type CalendarEvent,
  type DeleteEventRequest,
  EventApiError,
  type EventDeletionResult,
} from '../api/events'
import { useAccountStore } from '../stores/account'
import { EPOCH_CHANGED_MESSAGE, EPOCH_RESULT_DROPPED_MESSAGE, useSyncStore, WRITE_FENCE_MESSAGE } from '../stores/sync'
import { commandKeys, useUnknownCommandsStore } from '../stores/unknownCommands'

const props = defineProps<{
  /** The saved event the owner is about to delete; its name is shown in the question. */
  event: CalendarEvent
}>()

const emit = defineEmits<{
  (e: 'deleted', id: string): void
  (e: 'cancel'): void
}>()

const account = useAccountStore()
const sync = useSyncStore()
const unknownCommands = useUnknownCommandsStore()
const queryClient = useQueryClient()

const deleteKey = commandKeys.eventDelete(props.event.id)
const DELETE_UNKNOWN = 'Chưa xác định được sự kiện đã bị xóa hay chưa.'

const dialogRef = ref<HTMLElement | null>(null)
const cancelRef = ref<HTMLButtonElement | null>(null)
const busy = ref(false)
/** An earlier delete, of this dialog or of one closed before, has no known outcome; a retry sends exactly that request again. */
let outcomeUnknown = unknownCommands.isUnknown(deleteKey)
const error = ref<string | null>(
  outcomeUnknown ? `${DELETE_UNKNOWN} Lần xóa trước không nhận được phản hồi; xóa lại sẽ gửi đúng yêu cầu đó.` : null,
)
/** The question is about the data it was opened on: after a restore the delete is never sent. */
const openedEpoch = account.context?.data_epoch

/** The control that had focus when the dialog opened: the delete button of the event. */
const opener = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
  ? document.activeElement
  : null

function restoreFocus(): void {
  if (opener?.isConnected) opener.focus()
}

function cancel(): void {
  if (busy.value) return
  emit('cancel')
}

/** Why nothing was deleted now; an earlier try without an answer may have deleted the event all the same. */
function notDeleted(reason: string): string {
  return outcomeUnknown
    ? unknownEarlierTry(DELETE_UNKNOWN, reason)
    : `Sự kiện chưa bị xóa và được giữ nguyên. ${reason}`
}

async function confirm(): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = null
  // The account write fence holds the delete: nothing is sent and the event stays.
  if (sync.writeFenceHeld) {
    busy.value = false
    error.value = notDeleted(sync.writeFenceReason ?? WRITE_FENCE_MESSAGE)
    return
  }
  const writeCheck = await sync.reconcileBeforeWrite()
  if (!writeCheck.allowed) {
    busy.value = false
    error.value = notDeleted(writeCheck.reason ?? WRITE_FENCE_MESSAGE)
    return
  }
  if (account.context?.data_epoch !== openedEpoch) {
    busy.value = false
    error.value = notDeleted(EPOCH_CHANGED_MESSAGE)
    return
  }
  const { id } = props.event

  try {
    const { result, accepted } = await unknownCommands.send<DeleteEventRequest, EventDeletionResult>({
      key: deleteKey,
      content: { base_version: props.event.row_version },
      submit: (request) => deleteEvent(id, request),
    })
    outcomeUnknown = false
    // The event was there, so a lost create with its content was applied: that content is a new event from now on.
    unknownCommands.settle(commandKeys.eventCreate(props.event))
    await queryClient.invalidateQueries({ queryKey: ['events'] })
    busy.value = false
    if (accepted) emit('deleted', result.deleted_event_id)
    else error.value = EPOCH_RESULT_DROPPED_MESSAGE
  } catch (err: unknown) {
    busy.value = false
    outcomeUnknown = isUnknownOutcome(err) || unknownCommands.isUnknown(deleteKey)
    if (isUnknownOutcome(err)) {
      error.value = notDeleted('Hãy kiểm tra kết nối rồi thử lại; lần thử lại gửi đúng yêu cầu xóa này.')
      await queryClient.invalidateQueries({ queryKey: ['events'] })
      return
    }
    if (isEventVersionConflict(err)) {
      error.value = 'Sự kiện đã thay đổi trên thiết bị khác nên chưa bị xóa. Sự kiện được giữ nguyên; hãy đóng hộp thoại và xem lại.'
      await queryClient.invalidateQueries({ queryKey: ['events'] })
      return
    }
    if (err instanceof EventApiError && err.status === 404) {
      error.value = 'Sự kiện không còn tồn tại.'
      await queryClient.invalidateQueries({ queryKey: ['events'] })
      return
    }
    error.value = notDeleted(apiErrorMessage(err))
  }
}

function trapFocus(event: KeyboardEvent): void {
  const controls = [...(dialogRef.value?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
    .filter((element) => element.tabIndex >= 0 && !element.disabled)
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

// "Hủy" is the safe default: Enter on a freshly opened dialog deletes nothing.
onMounted(() => cancelRef.value?.focus())

// A cancelled or failed dialog gives the focus back to its opener; after a delete the
// opener is gone and the view places the focus itself.
onBeforeUnmount(restoreFocus)
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
    data-testid="event-delete-backdrop"
    @keydown="onKeydown"
    @click.self="cancel"
  >
    <div
      ref="dialogRef"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="event-delete-title"
      aria-describedby="event-delete-description"
      data-testid="event-delete-dialog"
      class="w-full max-w-md space-y-3 rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl"
    >
      <h3 id="event-delete-title" class="text-lg font-semibold">Xóa sự kiện?</h3>
      <div id="event-delete-description" class="space-y-2 text-sm text-slate-600">
        <p>
          Sự kiện <strong class="font-semibold text-slate-900" data-testid="event-delete-name">{{ event.name }}</strong>
          sẽ bị xóa vĩnh viễn.
        </p>
        <p data-testid="event-delete-no-restore">Không thể khôi phục sự kiện đã xóa.</p>
      </div>

      <p v-if="error" role="alert" data-testid="event-delete-error" class="rounded-md bg-rose-50 p-2 text-xs text-rose-700">
        {{ error }}
      </p>

      <div class="flex justify-end gap-3 pt-2">
        <button
          ref="cancelRef"
          type="button"
          data-testid="event-delete-cancel"
          :disabled="busy"
          class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          @click="cancel"
        >
          Hủy
        </button>
        <button
          type="button"
          data-testid="event-delete-confirm"
          :disabled="busy"
          class="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-500 disabled:opacity-50"
          @click="confirm"
        >
          {{ busy ? 'Đang xóa…' : 'Xóa sự kiện' }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import {
  archiveChallenge,
  ChallengeApiError,
  type ArchiveChallengeRequest,
  type ChallengeMutationResult,
} from '../api/challenges'
import { apiErrorMessage, CHALLENGE_ERROR_TEXTS, isUnknownOutcome, unknownEarlierTry } from '../api/errorMessage'
import { useAccountStore } from '../stores/account'
import { EPOCH_CHANGED_MESSAGE, useSyncStore, WRITE_FENCE_MESSAGE } from '../stores/sync'
import { commandKeys, useUnknownCommandsStore } from '../stores/unknownCommands'

const props = defineProps<{
  open: boolean
  challengeId: string
  challengeName: string
  accountDate: string
  baseVersion: number
}>()

const emit = defineEmits<{
  close: []
  success: [result: ChallengeMutationResult]
  error: [message: string, error?: unknown]
}>()

const account = useAccountStore()
const sync = useSyncStore()
const unknownCommands = useUnknownCommandsStore()

const ARCHIVE_UNKNOWN = 'Chưa xác định được challenge đã được lưu trữ hay chưa.'

const dialogElement = ref<HTMLDialogElement | null>(null)
const cancelButton = ref<HTMLButtonElement | null>(null)
const confirmButton = ref<HTMLButtonElement | null>(null)
/** From the confirmation until its result, the preflight included. */
const isSubmitting = ref(false)
/** The archive request itself is in flight: from here on the dialog waits for the result. */
const isSending = ref(false)
/** The server holds a newer version than this dialog was opened with: only a new dialog can archive. */
const isOutdated = ref(false)
const errorMessage = ref<string | null>(null)
let returnFocusElement: HTMLElement | null = null
/** The last key belonged to an IME composition, so a close that follows it is no request to close. */
let composing = false
/** A native close was already reported for this opening. */
let nativeCloseReported = false

/** What the owner saw when the dialog opened; a later refresh never changes what is archived. */
let target: { challengeId: string, baseVersion: number, dataEpoch: number | undefined } | null = null
/** An earlier archive, of this dialog or of one closed before, has no known outcome; the store repeats it. */
let outcomeUnknown = false
/** Every opening and closing starts a new attempt, so an earlier preflight can no longer send. */
let attempt = 0

function endAttempt(): void {
  attempt += 1
  isSubmitting.value = false
  isSending.value = false
}

function restoreFocus(): void {
  if (returnFocusElement?.isConnected) {
    returnFocusElement.focus()
  }
  returnFocusElement = null
}

function showDialog(dialog: HTMLDialogElement): void {
  if (typeof dialog.showModal === 'function') {
    dialog.showModal()
  } else {
    dialog.setAttribute('open', '')
  }
  void nextTick(() => cancelButton.value?.focus())
}

function syncDialog(open: boolean): void {
  const dialog = dialogElement.value
  if (!dialog) return

  if (open) {
    if (dialog.open) return
    endAttempt()
    target = {
      challengeId: props.challengeId,
      baseVersion: props.baseVersion,
      dataEpoch: account.context?.data_epoch,
    }
    outcomeUnknown = unknownCommands.isUnknown(commandKeys.challengeArchive(props.challengeId))
    isOutdated.value = false
    composing = false
    nativeCloseReported = false
    errorMessage.value = outcomeUnknown
      ? `${ARCHIVE_UNKNOWN} Lần lưu trữ trước không nhận được phản hồi; lưu trữ lại sẽ gửi đúng yêu cầu đó.`
      : null
    const activeElement = document.activeElement
    returnFocusElement = activeElement instanceof HTMLElement ? activeElement : null
    showDialog(dialog)
    return
  }

  endAttempt()
  errorMessage.value = null
  if (dialog.open) {
    if (typeof dialog.close === 'function') {
      dialog.close()
    } else {
      dialog.removeAttribute('open')
    }
  }
  restoreFocus()
}

/** Refused while the archive request is in flight; before that it cancels the archive. */
function close(): void {
  if (isSending.value) return
  endAttempt()
  emit('close')
  restoreFocus()
}

/** A sent command still waits for its answer, or its answer was lost: only a retry can tell the result. */
function hasUnknownOutcome(): boolean {
  return outcomeUnknown || isSending.value
}

defineExpose({ requestClose: close, hasUnknownOutcome })

/** The browser can close a dialog without a cancel event, for example on a repeated system Back. */
function handleNativeClose(): void {
  const dialog = dialogElement.value
  if (!dialog?.isConnected || !props.open || dialog.open) return
  if (isSending.value || composing) {
    showDialog(dialog)
    return
  }
  if (nativeCloseReported) return
  nativeCloseReported = true
  close()
}

/** Why nothing was archived now; an earlier try without an answer may have archived the challenge all the same. */
function notArchived(reason: string): string {
  return outcomeUnknown
    ? unknownEarlierTry(ARCHIVE_UNKNOWN, reason)
    : `Challenge chưa được lưu trữ. ${reason}`
}

function handleKeydown(event: KeyboardEvent): void {
  composing = event.isComposing || event.keyCode === 229
  if (event.key === 'Escape') {
    if (event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    close()
    return
  }

  if (event.key !== 'Tab' || event.isComposing || event.keyCode === 229) return
  const dialog = dialogElement.value
  if (!dialog) return
  const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
    'button:not([disabled])',
  )).filter((element) => !element.matches(':disabled') && !element.hidden && element.getAttribute('aria-hidden') !== 'true')
  if (!focusable.length) {
    event.preventDefault()
    dialog.focus()
    return
  }

  const first = focusable[0]!
  const last = focusable[focusable.length - 1]!
  const active = document.activeElement
  if (event.shiftKey && (active === first || !dialog.contains(active))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
    event.preventDefault()
    first.focus()
  }
}

function preventNativeCancel(event: Event): void {
  event.preventDefault()
}

async function confirmArchive(): Promise<void> {
  if (isSubmitting.value || isOutdated.value || !target) return
  const { challengeId, baseVersion } = target
  const currentAttempt = attempt
  isSubmitting.value = true
  errorMessage.value = null

  // The write fence (write_state not open, an unknown restore outcome or an epoch reset) holds the archive: nothing is sent.
  if (sync.writeFenceHeld) {
    isSubmitting.value = false
    errorMessage.value = notArchived(sync.writeFenceReason ?? WRITE_FENCE_MESSAGE)
    return
  }
  // The dialog belongs to the epoch it was opened in: an epoch change refuses the archive instead of stamping it with the new epoch.
  const confirmedEpoch = target.dataEpoch ?? account.context?.data_epoch
  const writeCheck = await sync.reconcileBeforeWrite()
  // Cancelled, closed or left during the preflight: nothing is sent, and a newer attempt keeps its own state.
  if (attempt !== currentAttempt) return
  if (!writeCheck.allowed) {
    isSubmitting.value = false
    errorMessage.value = notArchived(writeCheck.reason ?? WRITE_FENCE_MESSAGE)
    return
  }
  if (account.context?.data_epoch !== confirmedEpoch) {
    isSubmitting.value = false
    errorMessage.value = notArchived(EPOCH_CHANGED_MESSAGE)
    return
  }

  const key = commandKeys.challengeArchive(challengeId)
  isSending.value = true
  try {
    const { result } = await unknownCommands.send<ArchiveChallengeRequest, ChallengeMutationResult>({
      key,
      content: { base_version: baseVersion },
      submit: (request) => archiveChallenge(challengeId, request),
    })
    if (attempt !== currentAttempt) return
    outcomeUnknown = false
    isSending.value = false
    emit('success', result)
    close()
  } catch (error: unknown) {
    if (attempt !== currentAttempt) return
    // The answer is here: whoever handles the error asks for the outcome.
    isSending.value = false
    const reason = apiErrorMessage(error, {
      ...CHALLENGE_ERROR_TEXTS,
      conflict: 'Challenge đã thay đổi ở nơi khác nên chưa được lưu trữ.',
    })
    const refused = !isUnknownOutcome(error)
    // Only some refusals tell what became of an earlier try; the store still keeps the request after the others.
    outcomeUnknown = !refused || unknownCommands.isUnknown(key)
    const message = refused && outcomeUnknown ? notArchived(reason) : reason
    errorMessage.value = message
    if (error instanceof ChallengeApiError && error.problem?.code === 'version_conflict') {
      isOutdated.value = true
      errorMessage.value = `${message} Hãy đóng hộp thoại, xem lại challenge rồi lưu trữ lại.`
      void nextTick(() => cancelButton.value?.focus())
    }
    emit('error', message, error)
  } finally {
    if (attempt === currentAttempt) {
      isSubmitting.value = false
      isSending.value = false
    }
  }
}

watch(() => props.open, syncDialog, { flush: 'post' })

onMounted(() => {
  if (props.open) syncDialog(true)
})

onBeforeUnmount(() => {
  endAttempt()
  const dialog = dialogElement.value
  if (dialog?.open) {
    if (typeof dialog.close === 'function') {
      dialog.close()
    } else {
      dialog.removeAttribute('open')
    }
  }
})
</script>

<template>
  <dialog
    id="challenge-archive-dialog"
    ref="dialogElement"
    aria-modal="true"
    aria-labelledby="challenge-archive-title"
    aria-describedby="challenge-archive-description"
    class="max-h-[min(90dvh,40rem)] w-[min(38rem,calc(100vw-2rem))] max-w-none overflow-y-auto rounded-xl border border-slate-300 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-950/50"
    @keydown="handleKeydown"
    @keyup="composing = false"
    @cancel="preventNativeCancel"
    @close="handleNativeClose"
  >
    <div class="space-y-4 p-5 sm:p-6">
      <header class="flex items-start justify-between gap-4 border-b border-slate-100 pb-3">
        <div>
          <h2 id="challenge-archive-title" class="text-lg font-semibold text-slate-900">
            Lưu trữ challenge
          </h2>
          <p id="challenge-archive-description" class="mt-1 text-sm text-slate-600">
            Bạn có chắc chắn muốn lưu trữ challenge “<strong data-testid="archive-dialog-challenge-name">{{ challengeName }}</strong>”?
          </p>
        </div>
      </header>

      <div class="space-y-3 text-sm text-slate-700">
        <div class="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <p data-testid="archive-dialog-date" class="font-medium text-slate-900">
            Ngày lưu trữ: <span>{{ accountDate }}</span> (hôm nay theo tài khoản).
          </p>
        </div>

        <ul class="space-y-2 text-xs leading-relaxed text-slate-600">
          <li data-testid="archive-dialog-no-reopen" class="flex items-start gap-2">
            <span class="text-amber-600">⚠️</span>
            <span>Challenge sau khi lưu trữ sẽ không thể mở lại (không có tính năng Reopen trong MVP).</span>
          </li>
          <li data-testid="archive-dialog-cancel-target" class="flex items-start gap-2">
            <span class="text-slate-400">•</span>
            <span>Mục tiêu đang chờ có hiệu lực sau ngày lưu trữ (nếu có) sẽ bị hủy.</span>
          </li>
          <li data-testid="archive-dialog-keep-history" class="flex items-start gap-2">
            <span class="text-emerald-600">✓</span>
            <span>Lịch sử hoàn thành và nhật ký đến ngày lưu trữ vẫn được giữ nguyên đầy đủ.</span>
          </li>
        </ul>

        <p
          v-if="errorMessage"
          id="archive-dialog-error"
          data-testid="archive-dialog-error"
          role="alert"
          class="rounded-md bg-rose-50 p-2.5 text-xs text-rose-800"
        >
          {{ errorMessage }}
        </p>
      </div>

      <footer class="flex flex-wrap justify-end gap-2.5 border-t border-slate-100 pt-3">
        <button
          id="archive-dialog-cancel"
          ref="cancelButton"
          type="button"
          :aria-disabled="isSending ? 'true' : undefined"
          data-testid="archive-dialog-cancel"
          class="rounded-lg border border-slate-300 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
          @click="close"
        >
          Hủy
        </button>
        <button
          id="archive-dialog-confirm"
          ref="confirmButton"
          type="button"
          :disabled="isSubmitting || isOutdated"
          :aria-busy="isSubmitting ? 'true' : 'false'"
          data-testid="archive-dialog-confirm"
          class="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-rose-600"
          @click="confirmArchive"
        >
          {{ isSubmitting ? 'Đang lưu trữ…' : 'Lưu trữ' }}
        </button>
      </footer>
    </div>
  </dialog>
</template>

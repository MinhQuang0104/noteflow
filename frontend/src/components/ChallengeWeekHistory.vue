<script setup lang="ts">
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'

import {
  ChallengeApiError,
  getChallengeWeekDays,
  type ChallengeListResult,
  type ChallengeWeekDay,
  type ChallengeWeekDaysResult,
  type CompletionMutationResult,
  type CompletionSnapshot,
  type WeekEvaluation,
} from '../api/challenges'
import {
  apiErrorMessage,
  CHALLENGE_ERROR_TEXTS,
  isUnknownOutcome,
  unknownEarlierTry,
} from '../api/errorMessage'
import CompletionConflictDialog from './CompletionConflictDialog.vue'
import QuarantinedDraftNotice from './QuarantinedDraftNotice.vue'
import { useAccountStore } from '../stores/account'
import { useAuthStore } from '../stores/auth'
import { completionConflictSnapshot, useCompletionConflictsStore } from '../stores/completionConflicts'
import { useJournalDraftsStore } from '../stores/journalDrafts'
import { EPOCH_CHANGED_MESSAGE, EPOCH_RESULT_DROPPED_MESSAGE, useSyncStore, WRITE_FENCE_MESSAGE } from '../stores/sync'
import { commandKeys, submitDay, useUnknownCommandsStore, type DayRequest } from '../stores/unknownCommands'

const props = defineProps<{
  challengeId: string
  challengeName: string
  accountDate: string
  initialWeekStart: string
}>()

defineSlots<{
  journal(props: { date: string }): unknown
}>()

const account = useAccountStore()
const auth = useAuthStore()
const sync = useSyncStore()
const completionConflicts = useCompletionConflictsStore()
const journalDrafts = useJournalDraftsStore()
const unknownCommands = useUnknownCommandsStore()
const queryClient = useQueryClient()

const weekdayLabels = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'] as const

const notEditableLabels: Record<NonNullable<ChallengeWeekDay['not_editable_reason']>, string> = {
  before_start: 'Trước ngày bắt đầu challenge nên không thể ghi Done.',
  future: 'Ngày trong tương lai nên chưa thể ghi Done.',
  after_archive: 'Sau ngày lưu trữ challenge nên không thể ghi Done.',
}

const conflictMessage =
  'Thao tác chưa được áp dụng vì trạng thái đã thay đổi trên thiết bị khác. Đang hiển thị trạng thái đã lưu mới nhất.'

/** What a day shows about its last action. A request without an answer is kept by the unknownCommands store alone. */
interface DayActionState {
  status: 'saving' | 'saved' | 'failed' | 'conflict'
  isDone: boolean
  dataEpoch: number
  /** The click this state belongs to. */
  attempt?: number
  message?: string
  /** A read showed the intended state while the change was still being saved. */
  seenSaved?: boolean
  /** The failure shown leaves the outcome open: the server may have applied the change. */
  outcomeUnknown?: boolean
}

const DAY_UNKNOWN_MESSAGE = 'Chưa xác định được ngày này đã được ghi hay chưa.'

const weekStart = ref(props.initialWeekStart)
const selectedDate = ref<string | null>(props.accountDate)
const actionStates = ref<Record<string, DayActionState>>({})
let attempts = 0
const undoDialogDay = ref<ChallengeWeekDay | null>(null)
const conflictDialogDay = ref<ChallengeWeekDay | null>(null)
const conflictDialogBusy = ref(false)
const conflictDialogError = ref<string | null>(null)

const actionButton = ref<HTMLButtonElement | null>(null)
const dialogCancelButton = ref<HTMLButtonElement | null>(null)
const dialogConfirmButton = ref<HTMLButtonElement | null>(null)

const unregisterPrivateStateReset = auth.registerPrivateStateReset(() => {
  actionStates.value = {}
  undoDialogDay.value = null
  conflictDialogDay.value = null
})
onBeforeUnmount(unregisterPrivateStateReset)

watch(() => props.challengeId, () => {
  weekStart.value = props.initialWeekStart
  selectedDate.value = props.accountDate
  undoDialogDay.value = null
  conflictDialogDay.value = null
})

/** Lives under ['challenges'] so every acknowledged write, poll and epoch reset refreshes it. */
function weekQueryKey(challengeId: string, start: string) {
  return ['challenges', challengeId, 'week-days', start] as const
}

const {
  data: weekData,
  isError,
  isPaused,
  refetch,
} = useQuery({
  queryKey: computed(() => weekQueryKey(props.challengeId, weekStart.value)),
  // The key, not the week shown: a cached week can be reloaded after another one is shown.
  queryFn: ({ queryKey: [, challengeId, , start] }) => getChallengeWeekDays(challengeId, start),
  enabled: computed(() => auth.status === 'authenticated' && Boolean(props.challengeId && weekStart.value)),
  retry: false,
})

watch(
  weekData,
  (data) => {
    if (!data) return
    completionConflicts.observeWeekDays(props.challengeId, data)
    settleFromWeek(props.challengeId, data)
  },
  { immediate: true },
)

/** A change whose intended state was read back has its final result: its error and its request never come back. */
function settleFromWeek(challengeId: string, data: ChallengeWeekDaysResult): void {
  for (const day of data.days) {
    const key = stateKey(challengeId, day.local_date)
    const commandKey = commandKeys.challengeDay(challengeId, day.local_date)
    const state = actionStates.value[key]
    const applied = unknownCommands.isDayApplied(challengeId, day)
    if (state?.status === 'saving') {
      // A running change brings its own answer; this read counts only if that answer is lost or refused.
      if (state.isDone === day.is_done && (applied || !unknownCommands.isUnknown(commandKey))) state.seenSaved = true
      continue
    }
    if (applied) unknownCommands.settle(commandKey)
    if (state?.status === 'failed' && state.isDone === day.is_done && !unknownCommands.isUnknown(commandKey)) {
      delete actionStates.value[key]
    }
  }
}

// Every cached week is watched, not only the one shown: a poll also reloads the weeks viewed before.
const unsubscribeWeekReads = queryClient.getQueryCache().subscribe((event) => {
  if (event.type !== 'updated' || event.action.type !== 'success') return
  const [root, challengeId, kind] = event.query.queryKey
  if (root !== 'challenges' || kind !== 'week-days' || typeof challengeId !== 'string') return
  const data = event.query.state.data as ChallengeWeekDaysResult | undefined
  if (data) settleFromWeek(challengeId, data)
})
onBeforeUnmount(unsubscribeWeekReads)

/** Keeps a failure only while its outcome is still open; the read that settled it may have arrived first. */
function setFailed(challengeId: string, date: string, start: string, state: Omit<DayActionState, 'status'>): void {
  const key = stateKey(challengeId, date)
  const current = actionStates.value[key]
  const seenSaved = current?.status === 'saving' && current.seenSaved && account.context?.data_epoch === state.dataEpoch
  if (seenSaved) {
    unknownCommands.settle(commandKeys.challengeDay(challengeId, date))
    delete actionStates.value[key]
    return
  }
  actionStates.value[key] = { ...state, status: 'failed' }
  const week = queryClient.getQueryData<ChallengeWeekDaysResult>(weekQueryKey(challengeId, start))
  if (week) settleFromWeek(challengeId, week)
}

const days = computed<ChallengeWeekDay[]>(() => weekData.value?.days ?? [])
const evaluation = computed<WeekEvaluation | undefined>(() => weekData.value?.evaluation)
const hasDoneDay = computed<boolean>(() => days.value.some((day) => day.is_done))

const statusLabels: Record<WeekEvaluation['status'], string> = {
  met: 'Đạt mục tiêu',
  not_met: 'Chưa đạt',
  in_progress: 'Đang diễn ra',
  tracking_ended: 'Kết thúc theo dõi',
}

const statusLabel = computed<string>(() => {
  if (!evaluation.value) return ''
  return statusLabels[evaluation.value.status] ?? ''
})

const statusBadgeClass = computed<string>(() => {
  switch (evaluation.value?.status) {
    case 'met':
      return 'border border-emerald-300 bg-emerald-50 text-emerald-800'
    case 'not_met':
      return 'border border-rose-300 bg-rose-50 text-rose-800'
    case 'in_progress':
      return 'border border-indigo-200 bg-indigo-50 text-indigo-700'
    case 'tracking_ended':
    default:
      return 'border border-slate-200 bg-slate-50 text-slate-700'
  }
})

const selectedDay = computed<ChallengeWeekDay | null>(
  () => days.value.find((day) => day.local_date === selectedDate.value) ?? null,
)
/** The request of the selected day that still waits for an answer, sent from here or from Today. */
const lostRequest = computed(() => selectedDate.value
  ? unknownCommands.requestOf<DayRequest>(commandKeys.challengeDay(props.challengeId, selectedDate.value))
  : null)
const selectedState = computed<DayActionState | null>(() => {
  if (!selectedDate.value) return null
  const state = actionStates.value[stateKey(props.challengeId, selectedDate.value)]
  if (state || !lostRequest.value) return state ?? null
  return {
    status: 'failed',
    isDone: lostRequest.value.is_done,
    dataEpoch: lostRequest.value.data_epoch,
    outcomeUnknown: true,
    message: `${DAY_UNKNOWN_MESSAGE} Lần gửi trước chưa nhận được phản hồi; thử lại sẽ gửi đúng yêu cầu đó.`,
  }
})
const isSelectedSaving = computed(() => selectedState.value?.status === 'saving')

const selectedDayConflict = computed(() => {
  if (!selectedDate.value) return undefined
  return completionConflicts.getConflict(props.challengeId, selectedDate.value)
})

const hasSelectedConflict = computed(() => selectedDayConflict.value !== undefined)

const activeConflictDay = computed(() => {
  if (!props.challengeId || !conflictDialogDay.value) return undefined
  return completionConflicts.getConflict(props.challengeId, conflictDialogDay.value.local_date)
})

watch(activeConflictDay, (conflict) => {
  if (conflictDialogDay.value && !conflict) {
    closeConflictDialog()
  }
})

// Before the week loads, today keeps its journal editor as it had before the history existed;
// the server still validates every journal write against the challenge day window.
const journalDate = computed<string | null>(() => {
  if (selectedDay.value) return selectedDay.value.editable ? selectedDay.value.local_date : null
  if (!weekData.value && selectedDate.value === props.accountDate) return props.accountDate
  return null
})
/** The day whose journal editor is open, for the view around it. */
defineExpose({ journalDate })

/** The selected day no longer accepts writes, for example after an archive, but its journal was not saved. */
const closedJournal = computed(() => {
  const day = selectedDay.value
  return day && !day.editable ? journalDrafts.getUnsaved(props.challengeId, day.local_date) : undefined
})
function discardClosedJournal(): void {
  if (closedJournal.value) journalDrafts.discardChanges(props.challengeId, closedJournal.value.localDate)
}

const mutationBlockedReason = computed<string | null>(() => {
  if (account.status !== 'ready' || !account.context) {
    return 'Chưa thể ghi nhận: ngữ cảnh tài khoản chưa sẵn sàng.'
  }
  if (account.context.write_state !== 'open') {
    return 'Chưa thể ghi nhận: tài khoản đang tạm khóa ghi.'
  }
  // An unknown restore outcome or an epoch reset still loading holds the write as well.
  if (sync.writeFenceHeld) {
    return `Chưa thể ghi nhận. ${sync.writeFenceReason ?? WRITE_FENCE_MESSAGE}`
  }
  return null
})

function stateKey(challengeId: string, date: string): string {
  return `${challengeId}:${date}`
}

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

function weekdayLabel(index: number): string {
  return weekdayLabels[index] ?? ''
}

function dayLabel(day: ChallengeWeekDay, index: number): string {
  const parts = [`${weekdayLabel(index)} ${day.local_date}`]
  if (day.local_date === props.accountDate) parts.push('hôm nay')
  parts.push(day.is_done ? 'đã Done' : 'chưa Done')
  if (day.has_journal) parts.push('có nhật ký')
  if (!day.editable && day.not_editable_reason) parts.push(`không thể chỉnh sửa: ${notEditableLabels[day.not_editable_reason]}`)
  return parts.join(', ')
}

function reasonText(day: ChallengeWeekDay): string {
  return day.not_editable_reason ? notEditableLabels[day.not_editable_reason] : 'Ngày này không thể chỉnh sửa.'
}

function goToWeek(offset: -1 | 1): void {
  const week = weekData.value?.week
  if (!week || (offset < 0 ? !week.has_previous : !week.has_next)) return
  weekStart.value = shiftDate(week.start_date, offset * 7)
}

function selectDay(day: ChallengeWeekDay): void {
  selectedDate.value = day.local_date
}

function writeWeekDay(challengeId: string, start: string, snapshot: CompletionSnapshot): void {
  queryClient.setQueryData<ChallengeWeekDaysResult>(weekQueryKey(challengeId, start), (old) => {
    if (!old) return old
    return {
      ...old,
      days: old.days.map((day) =>
        day.local_date === snapshot.local_date
          ? { ...day, is_done: snapshot.is_done, completion_version: snapshot.completion_version }
          : day,
      ),
    }
  })
}

/** Shows an acknowledged change in the week and in the list; the late answer of a repeated command never replaces a newer state of the day. */
function writeCompletion(challengeId: string, start: string, result: CompletionMutationResult): void {
  const { completion } = result
  const shown = queryClient.getQueryData<ChallengeWeekDaysResult>(weekQueryKey(challengeId, start))
    ?.days.find((day) => day.local_date === completion.local_date)
  if (shown && shown.completion_version > completion.completion_version) return
  writeWeekDay(challengeId, start, completion)
  queryClient.setQueryData<ChallengeListResult>(['challenges'], (old) => {
    if (!old) return old
    return {
      ...old,
      challenges: old.challenges.map((item) =>
        item.id === challengeId
          ? {
              ...item,
              week_progress: result.week_progress,
              today: item.today.local_date === completion.local_date
                ? {
                    local_date: completion.local_date,
                    is_done: completion.is_done,
                    completion_version: completion.completion_version,
                  }
                : item.today,
            }
          : item,
      ),
    }
  })
}

async function changeCompletion(day: ChallengeWeekDay, isDone: boolean, baseVersion = day.completion_version): Promise<void> {
  const challengeId = props.challengeId
  const date = day.local_date
  const start = weekStart.value
  const key = stateKey(challengeId, date)
  const commandKey = commandKeys.challengeDay(challengeId, date)
  const current = actionStates.value[key]
  if (current?.status === 'saving') return

  const context = account.context
  const change = { isDone, dataEpoch: context?.data_epoch ?? 0, attempt: ++attempts }
  /** This day was sent before without a known outcome, in this data epoch or in the one a restore replaced. */
  const wasUnknown = unknownCommands.isUnknown(commandKey) || (current?.status === 'failed' && current.outcomeUnknown === true)
  /** Nothing is sent now. An earlier try without an answer stays unknown. */
  const refuse = (reason: string, refused: string) => setFailed(challengeId, date, start, {
    ...change,
    outcomeUnknown: wasUnknown,
    message: wasUnknown ? unknownEarlierTry(DAY_UNKNOWN_MESSAGE, reason) : refused,
  })

  if (mutationBlockedReason.value || !context) {
    const message = mutationBlockedReason.value ?? 'Chưa thể ghi nhận.'
    refuse(message, message)
    return
  }

  const authGeneration = auth.generation
  actionStates.value[key] = { ...change, status: 'saving' }

  const isSameSession = () => auth.status === 'authenticated' && auth.generation === authGeneration
  /** The answer belongs to replaced data or to another session: it changes nothing but this day's own state. */
  const dropAnswer = () => {
    if (isSameSession()) {
      setFailed(challengeId, date, start, { ...change, message: EPOCH_RESULT_DROPPED_MESSAGE })
    } else if (actionStates.value[key]?.attempt === change.attempt) {
      delete actionStates.value[key]
    }
  }

  // Reconcile first: a fence that closed, a restore that became unknown or an epoch change since the last poll holds the write.
  const writeCheck = await sync.reconcileBeforeWrite()
  if (!isSameSession()) {
    dropAnswer()
    return
  }
  if (!writeCheck.allowed || account.context?.data_epoch !== context.data_epoch) {
    const held = writeCheck.reason ?? sync.writeFenceReason ?? WRITE_FENCE_MESSAGE
    refuse(writeCheck.allowed ? EPOCH_CHANGED_MESSAGE : held, `Chưa thể ghi nhận. ${held}`)
    return
  }

  try {
    // The coordinator decides first whether an answer still counts; a refused one never reaches a cache.
    const { accepted } = await unknownCommands.send<DayRequest, CompletionMutationResult>({
      key: commandKey,
      content: { is_done: isDone, base_version: baseVersion },
      submit: submitDay(challengeId, date),
      versionOf: (result) => result.completion.completion_version,
      onAcknowledged: (result) => writeCompletion(challengeId, start, result),
    })
    if (!accepted) {
      dropAnswer()
      return
    }
    actionStates.value[key] = { ...change, status: 'saved' }
    void queryClient.invalidateQueries({ queryKey: weekQueryKey(challengeId, start) })
  } catch (error: unknown) {
    // A late refusal of replaced data or of another session is no conflict of the data shown now.
    if (!isSameSession() || account.context?.data_epoch !== context.data_epoch) {
      dropAnswer()
      return
    }
    const snapshot = completionConflictSnapshot(error, challengeId, date)
    if (snapshot) {
      // Never show the unapplied change: show the latest saved state the server returned.
      if (snapshot.challenge_id === challengeId && snapshot.local_date === date) {
        writeWeekDay(challengeId, start, snapshot)
      }
      completionConflicts.recordConflict(challengeId, date, isDone, snapshot)
      actionStates.value[key] = { ...change, status: 'conflict', message: conflictMessage }
      void queryClient.invalidateQueries({ queryKey: weekQueryKey(challengeId, start) })
      return
    }
    const message = error instanceof ChallengeApiError && error.status === 422
      ? 'Ngày này không thể ghi Done. Đang tải lại trạng thái mới nhất.'
      : apiErrorMessage(error, CHALLENGE_ERROR_TEXTS)
    const unknown = isUnknownOutcome(error)
    // A refused repeat that does not settle the earlier try leaves it unknown.
    const staysUnknown = !unknown && unknownCommands.isUnknown(commandKey)
    setFailed(challengeId, date, start, {
      ...change,
      message: staysUnknown ? unknownEarlierTry(DAY_UNKNOWN_MESSAGE, message) : message,
      outcomeUnknown: unknown || staysUnknown,
    })
    if (error instanceof ChallengeApiError && error.status === 422) {
      void queryClient.invalidateQueries({ queryKey: weekQueryKey(challengeId, start) })
    }
  }
}

function openConflictDialog(day: ChallengeWeekDay): void {
  conflictDialogDay.value = day
  conflictDialogBusy.value = false
  conflictDialogError.value = null
}

function closeConflictDialog(): void {
  conflictDialogDay.value = null
  conflictDialogBusy.value = false
  conflictDialogError.value = null
}

async function handleResolveConflict(chosenIsDone: boolean): Promise<void> {
  const day = conflictDialogDay.value
  if (!day) return

  const challengeId = props.challengeId
  const start = weekStart.value
  conflictDialogBusy.value = true
  conflictDialogError.value = null

  const outcome = await completionConflicts.resolve(challengeId, day.local_date, chosenIsDone)
  // The dialog may show another day by now: the result belongs only to the one it was chosen in.
  const isStillShown = props.challengeId === challengeId && conflictDialogDay.value?.local_date === day.local_date

  if (outcome.status === 'applied') {
    const result = outcome.result
    writeCompletion(challengeId, start, result)
    const key = stateKey(challengeId, day.local_date)
    actionStates.value[key] = { status: 'saved', isDone: result.completion.is_done, dataEpoch: result.data_epoch }
    if (isStillShown) closeConflictDialog()
    await refetch()
    await queryClient.invalidateQueries({ queryKey: ['challenges'] })
    return
  }

  if (outcome.status === 'kept') {
    const key = stateKey(challengeId, day.local_date)
    delete actionStates.value[key]
    if (isStillShown) closeConflictDialog()
    await refetch()
    await queryClient.invalidateQueries({ queryKey: ['challenges'] })
    return
  }

  if (outcome.status === 'conflict') {
    if (isStillShown) conflictDialogBusy.value = false
    return
  }

  if (outcome.status === 'failed') {
    if (isStillShown) {
      conflictDialogBusy.value = false
      conflictDialogError.value = outcome.error
    }
    return
  }

  if (isStillShown) closeConflictDialog()
  await refetch()
}

function handleAction(): void {
  const day = selectedDay.value
  if (!day || !day.editable || isSelectedSaving.value) return
  if (hasSelectedConflict.value) {
    openConflictDialog(day)
    return
  }
  if (day.is_done) {
    undoDialogDay.value = day
    void nextTick(() => dialogCancelButton.value?.focus())
    return
  }
  void changeCompletion(day, true)
}

function retryAction(): void {
  const day = selectedDay.value
  const state = selectedState.value
  if (!day || !state || state.status !== 'failed') return
  // A request without an answer is repeated exactly; a refused change is sent again on the state shown now.
  const lost = lostRequest.value
  void changeCompletion(day, lost?.is_done ?? state.isDone, lost?.base_version)
}

function closeUndoDialog(): void {
  undoDialogDay.value = null
  void nextTick(() => actionButton.value?.focus())
}

function confirmUndo(): void {
  const day = undoDialogDay.value
  closeUndoDialog()
  if (day) void changeCompletion(day, false)
}

function handleDialogKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    closeUndoDialog()
    return
  }
  if (event.key !== 'Tab') return
  const first = dialogCancelButton.value
  const last = dialogConfirmButton.value
  if (!first || !last) return
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

async function retryLoad(): Promise<void> {
  await refetch()
}
</script>

<template>
  <section
    id="challenge-week-history"
    aria-labelledby="challenge-week-history-heading"
    class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
  >
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
      <div>
        <h4 id="challenge-week-history-heading" class="text-base font-semibold text-slate-900">Lịch sử tuần</h4>
        <p id="week-history-range" class="mt-1 text-xs text-slate-500">
          {{ weekData ? `${weekData.week.start_date} – ${weekData.week.end_date}` : weekStart }}
        </p>
      </div>
      <div class="flex gap-2">
        <button
          id="week-history-previous"
          type="button"
          class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
          :disabled="!weekData?.week.has_previous"
          @click="goToWeek(-1)"
        >
          Tuần trước
        </button>
        <button
          id="week-history-next"
          type="button"
          class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
          :disabled="!weekData?.week.has_next"
          @click="goToWeek(1)"
        >
          Tuần sau
        </button>
      </div>
    </div>

    <div v-if="isError && !weekData" id="week-history-error" class="mt-4 space-y-2 text-sm text-rose-800" role="alert">
      <p>Không thể tải lịch sử tuần.</p>
      <button
        id="week-history-load-retry"
        type="button"
        class="font-semibold text-indigo-700 underline hover:text-indigo-900"
        @click="retryLoad"
      >
        Thử lại
      </button>
    </div>

    <p v-else-if="!weekData && isPaused" class="mt-4 text-sm text-slate-500" role="status" data-testid="week-history-offline">
      Đang mất mạng. Lịch sử tuần sẽ được tải khi có mạng lại.
    </p>

    <p v-else-if="!weekData" id="week-history-loading" class="mt-4 text-sm text-slate-500" role="status">
      Đang tải lịch sử tuần…
    </p>

    <template v-else>
      <div v-if="isError" class="mt-4 space-y-2 text-sm text-rose-800" role="alert" data-testid="week-history-stale">
        <p>Không thể tải lại lịch sử tuần. Dữ liệu bên dưới có thể chưa cập nhật.</p>
        <button
          type="button"
          class="font-semibold text-indigo-700 underline hover:text-indigo-900"
          @click="retryLoad"
        >
          Thử lại
        </button>
      </div>

      <div v-if="evaluation" id="week-history-result" class="mt-3 flex flex-wrap items-center gap-2 text-xs">
        <span id="week-history-progress" class="font-semibold text-slate-700">{{ evaluation.done_days }}/{{ evaluation.target_days }} ngày</span>
        <span
          id="week-history-status"
          class="inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium"
          :class="statusBadgeClass"
        >{{ statusLabel }}</span>
        <span
          v-if="evaluation.warm_up"
          id="week-history-warm-up"
          data-testid="week-history-warm-up"
          class="inline-flex items-center rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800"
        >Tuần khởi động</span>
      </div>

      <p v-if="!hasDoneDay" id="week-history-empty" class="mt-3 text-sm text-slate-500" role="status">
        Chưa có ngày hoàn thành.
      </p>

      <ol class="-mx-3 mt-4 grid grid-cols-7 gap-0.5 sm:mx-0 sm:gap-1.5" aria-label="Các ngày trong tuần">
        <li v-for="(day, index) in days" :key="day.local_date">
          <button
            type="button"
            :data-testid="`history-day-${day.local_date}`"
            :aria-label="dayLabel(day, index)"
            :aria-pressed="selectedDate === day.local_date ? 'true' : 'false'"
            class="flex w-full flex-col items-center rounded-lg border px-0 py-2 text-center text-xs sm:px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
            :class="[
              selectedDate === day.local_date ? 'ring-2 ring-indigo-500' : '',
              day.is_done
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : day.editable ? 'border-slate-200 bg-white text-slate-700' : 'border-slate-200 bg-slate-50 text-slate-600',
            ]"
            @click="selectDay(day)"
          >
            <span class="font-semibold">{{ index < 6 ? `T${index + 2}` : 'CN' }}</span>
            <span>{{ day.local_date.slice(8) }}</span>
            <span aria-hidden="true" class="mt-0.5 h-4">
              {{ day.is_done ? '✓' : day.editable ? '' : '–' }}{{ day.has_journal ? '✎' : '' }}
            </span>
            <span v-if="day.local_date === accountDate" aria-hidden="true" class="text-[10px] font-semibold text-indigo-700">
              Hôm nay
            </span>
          </button>
        </li>
      </ol>

      <div v-if="selectedDay" id="history-selected-day" class="mt-4 space-y-3 rounded-lg bg-slate-50 p-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-sm font-semibold text-slate-900">
            Ngày {{ selectedDay.local_date }}<span v-if="selectedDay.local_date === accountDate"> (hôm nay)</span>:
            <span id="history-selected-state">{{ selectedDay.is_done ? 'Đã Done' : 'Chưa Done' }}</span>
          </p>
          <button
            v-if="selectedDay.editable"
            id="history-action-btn"
            ref="actionButton"
            type="button"
            :aria-disabled="isSelectedSaving || !!mutationBlockedReason ? 'true' : 'false'"
            :aria-busy="isSelectedSaving ? 'true' : 'false'"
            data-testid="history-action-btn"
            class="rounded-lg px-3 py-1.5 text-sm font-semibold shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
            :class="hasSelectedConflict
              ? 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 focus-visible:outline-amber-600'
              : selectedDay.is_done
                ? 'border border-rose-300 bg-white text-rose-700 hover:bg-rose-50 focus-visible:outline-rose-600'
                : 'bg-emerald-700 text-white hover:bg-emerald-800 focus-visible:outline-emerald-600'"
            @click="mutationBlockedReason ? undefined : handleAction()"
          >
            {{ isSelectedSaving ? 'Đang lưu…' : hasSelectedConflict ? 'Chọn trạng thái' : selectedDay.is_done ? 'Bỏ Done' : 'Đánh dấu Done' }}
          </button>
        </div>

        <p v-if="!selectedDay.editable" id="history-not-editable-reason" class="text-xs text-slate-600">
          {{ reasonText(selectedDay) }}
        </p>
        <p v-else-if="mutationBlockedReason" class="text-xs text-amber-800" role="status">{{ mutationBlockedReason }}</p>

        <p
          v-if="selectedState?.status === 'saved' && selectedState.isDone === selectedDay.is_done && !hasSelectedConflict"
          id="history-save-status"
          role="status"
          class="text-xs font-medium text-emerald-700"
        >
          {{ selectedState.isDone ? 'Đã lưu Done cho ngày này.' : 'Đã bỏ Done. Nhật ký của ngày này vẫn được giữ.' }}
        </p>
        <p v-if="hasSelectedConflict" id="history-conflict-status" role="status" class="text-xs text-amber-800">
          {{ conflictMessage }}
        </p>
        <div v-if="selectedState?.status === 'failed' && !hasSelectedConflict" class="flex flex-wrap items-center gap-2">
          <p id="history-error-status" role="alert" class="text-xs text-rose-700">{{ selectedState.message }}</p>
          <button
            v-if="selectedDay.editable"
            id="history-retry-btn"
            type="button"
            class="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-rose-600"
            @click="retryAction"
          >
            Thử lại
          </button>
        </div>
      </div>
      <p v-else-if="days.length > 0" class="mt-4 text-xs text-slate-500">Chọn một ngày trong tuần để xem chi tiết.</p>
    </template>

    <div v-if="journalDate" class="mt-4">
      <slot name="journal" :date="journalDate" />
    </div>
    <QuarantinedDraftNotice
      v-else-if="closedJournal"
      class="mt-4"
      kind="journal"
      reason="closed"
      :label="`ngày ${closedJournal.localDate}`"
      :text="closedJournal.text"
      @discard="discardClosedJournal"
    />

    <!-- Undo confirmation dialog -->
    <div
      v-if="undoDialogDay"
      class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      @keydown="handleDialogKeydown"
    >
      <div
        id="history-undo-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="history-undo-title"
        aria-describedby="history-undo-description"
        class="w-full max-w-md rounded-xl bg-white p-5 shadow-xl"
      >
        <h5 id="history-undo-title" class="text-base font-semibold text-slate-900">Bỏ Done?</h5>
        <p id="history-undo-description" class="mt-2 text-sm text-slate-700">
          Bỏ Done cho challenge “{{ challengeName }}” ngày {{ undoDialogDay.local_date }}.
          Nhật ký của ngày này vẫn được giữ nguyên.
        </p>
        <div class="mt-4 flex justify-end gap-2">
          <button
            id="history-undo-cancel"
            ref="dialogCancelButton"
            type="button"
            class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
            @click="closeUndoDialog"
          >
            Hủy
          </button>
          <button
            id="history-undo-confirm"
            ref="dialogConfirmButton"
            type="button"
            class="rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-rose-500 focus-visible:outline-2 focus-visible:outline-rose-600"
            @click="confirmUndo"
          >
            Bỏ Done
          </button>
        </div>
      </div>
    </div>

    <!-- Completion Conflict Dialog -->
    <CompletionConflictDialog
      v-if="conflictDialogDay && activeConflictDay"
      :open="Boolean(conflictDialogDay)"
      :challenge-name="challengeName"
      :local-date="conflictDialogDay.local_date"
      :saved-is-done="activeConflictDay.snapshot.is_done"
      :saved-version="activeConflictDay.snapshot.completion_version"
      :busy="conflictDialogBusy"
      :error="conflictDialogError"
      @resolve="handleResolveConflict"
      @close="closeConflictDialog"
    />
  </section>
</template>

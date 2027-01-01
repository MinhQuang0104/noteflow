<script setup lang="ts">
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import {
  getChallenges,
  type ChallengeListItem,
  type ChallengeListResult,
  type CompletionMutationResult,
} from '../api/challenges'
import {
  apiErrorMessage,
  CHALLENGE_ERROR_TEXTS,
  isUnknownOutcome,
  unknownEarlierTry,
} from '../api/errorMessage'
import CompletionConflictDialog from '../components/CompletionConflictDialog.vue'
import TodayEvents from '../components/TodayEvents.vue'
import { useAccountStore } from '../stores/account'
import { useAuthStore } from '../stores/auth'
import { completionConflictSnapshot, useCompletionConflictsStore } from '../stores/completionConflicts'
import { EPOCH_CHANGED_MESSAGE, EPOCH_RESULT_DROPPED_MESSAGE, useSyncStore, WRITE_FENCE_MESSAGE } from '../stores/sync'
import { commandKeys, submitDay, useUnknownCommandsStore, type DayRequest } from '../stores/unknownCommands'

const account = useAccountStore()
const auth = useAuthStore()
const sync = useSyncStore()
const unknownCommands = useUnknownCommandsStore()
const completionConflicts = useCompletionConflictsStore()
const queryClient = useQueryClient()
const router = useRouter()

function goToNewNote() {
  void router?.push('/notes?new=1')
}

function goToNewChallenge() {
  void router?.push('/challenges?new=1')
}

const {
  data: challengesData,
  isError: isChallengesError,
  isPaused: isChallengesPaused,
  refetch: refetchChallenges,
} = useQuery({
  queryKey: ['challenges'],
  queryFn: getChallenges,
})

const challenges = computed<ChallengeListItem[]>(() => challengesData.value?.challenges ?? [])

async function retryChallengesLoad(): Promise<void> {
  await refetchChallenges()
}

const NEW_DAY_MESSAGE = 'Đã sang ngày mới nên Done chưa được ghi. Hãy kiểm tra danh sách rồi bấm lại.'

/** This screen offers only Done; an undo is here only to repeat one that was lost in the week history. */
const unknownMessage = (isDone: boolean) =>
  isDone ? 'Chưa xác định được Done đã được ghi hay chưa.' : 'Chưa xác định được Done đã được bỏ hay chưa.'

/** What this row shows about its last action. A request without an answer is kept by the unknownCommands store alone. */
export interface RowActionState {
  /** 'new-day': the click crossed the account day change, so nothing was sent. */
  status: 'idle' | 'saving' | 'saved' | 'failed' | 'conflict' | 'new-day'
  error?: string | null
  localDate?: string
  isDone?: boolean
  /** The failure shown leaves the outcome open: the server may have applied the change. */
  outcomeUnknown?: boolean
  /** The click this state belongs to. */
  attempt?: number
}

const actionStates = ref<Record<string, RowActionState>>({})
let attempts = 0

/** A failure is not kept beside a row that the server already reports as the change asked for. */
function clearSettledFailure(challenge: ChallengeListItem): void {
  const { id, today } = challenge
  const state = actionStates.value[id]
  // A running change brings its own answer, also for a row that was refetched as changed meanwhile.
  if (state?.status === 'saving') return
  const key = commandKeys.challengeDay(id, today.local_date)
  if (unknownCommands.isDayApplied(id, today)) unknownCommands.settle(key)
  if (!state) return
  // An unconfirmed Done of an earlier day says nothing about this row's day, so it stays.
  const settled = state.status === 'new-day'
    ? today.is_done
    : state.status === 'failed' && today.is_done === (state.isDone ?? true) &&
      (!state.localDate || state.localDate === today.local_date) && !unknownCommands.isUnknown(key)
  if (settled) delete actionStates.value[id]
}

watch(
  challengesData,
  (data) => {
    if (!data) return
    completionConflicts.observeChallengeList(data)
    for (const challenge of data.challenges) clearSettledFailure(challenge)
  },
  { immediate: true },
)

/** The row as the query cache holds it now; a clicked row may be older than a refetch that ran meanwhile. */
function cachedRow(challengeId: string): ChallengeListItem | undefined {
  return queryClient.getQueryData<ChallengeListResult>(['challenges'])?.challenges.find((c) => c.id === challengeId)
}

function setFailed(challengeId: string, state: Omit<RowActionState, 'status'>): void {
  actionStates.value[challengeId] = { ...state, status: 'failed' }
  const row = cachedRow(challengeId)
  if (row) clearSettledFailure(row)
}

/** Shows an acknowledged completion in the list; a row that moved to another day or week keeps its own state. */
function writeCompletion(result: CompletionMutationResult): void {
  const { completion, week_progress: weekProgress } = result
  // The late answer of a repeated command never replaces a newer state of the day.
  const shown = cachedRow(completion.challenge_id)?.today
  if (shown?.local_date === completion.local_date && shown.completion_version > completion.completion_version) return
  queryClient.setQueryData<ChallengeListResult>(['challenges'], (old) => {
    if (!old) return old
    return {
      ...old,
      challenges: old.challenges.map((c) =>
        c.id === completion.challenge_id
          ? {
              ...c,
              week_progress: c.week_progress.start_date === weekProgress.start_date ? weekProgress : c.week_progress,
              today: c.today.local_date === completion.local_date
                ? {
                    local_date: completion.local_date,
                    is_done: completion.is_done,
                    completion_version: completion.completion_version,
                  }
                : c.today,
            }
          : c,
      ),
    }
  })
}

function closeConflictDialog() {
  conflictDialogState.value.open = false
}

const unregisterPrivateStateReset = auth.registerPrivateStateReset(() => {
  actionStates.value = {}
  closeConflictDialog()
})
onBeforeUnmount(unregisterPrivateStateReset)

function targetDateFor(challenge: ChallengeListItem): string | undefined {
  return challenge.today.local_date || account.context?.account_date
}

/** The request of the day of this row that still waits for an answer, sent from here or from the week history. */
function lostRequest(challenge: ChallengeListItem): Readonly<DayRequest> | null {
  const date = targetDateFor(challenge)
  return date ? unknownCommands.requestOf<DayRequest>(commandKeys.challengeDay(challenge.id, date)) : null
}

function getRowState(challenge: ChallengeListItem): RowActionState {
  const state = actionStates.value[challenge.id]
  if (state && state.status !== 'idle') return state
  const lost = lostRequest(challenge)
  if (!lost) return { status: 'idle' }
  return {
    status: 'failed',
    localDate: targetDateFor(challenge),
    isDone: lost.is_done,
    outcomeUnknown: true,
    error: `${unknownMessage(lost.is_done)} Lần gửi trước chưa nhận được phản hồi; thử lại sẽ gửi đúng yêu cầu đó.`,
  }
}

function hasConflict(challenge: ChallengeListItem): boolean {
  const date = targetDateFor(challenge)
  if (!date) return false
  return completionConflicts.hasConflict(challenge.id, date)
}

/** The earlier day whose Done was not confirmed before the row moved to a new day, if any. */
function unconfirmedDay(challenge: ChallengeListItem): string | null {
  const { status, localDate } = getRowState(challenge)
  if (!localDate || localDate === targetDateFor(challenge)) return null
  if (status === 'failed') return localDate
  return status === 'conflict' && completionConflicts.hasConflict(challenge.id, localDate) ? localDate : null
}

/** A message shown beside the normal Done button: there is nothing to retry for the day of this row. */
function dayChangeNotice(challenge: ChallengeListItem): string | null {
  const state = getRowState(challenge)
  if (state.status === 'new-day') return state.error ?? NEW_DAY_MESSAGE
  const day = unconfirmedDay(challenge)
  return day ? `Chưa xác nhận được Done của ngày ${day}. Mở chi tiết challenge để kiểm tra.` : null
}

const conflictDialogState = ref<{
  open: boolean
  challenge: ChallengeListItem | null
  date: string
  busy: boolean
  error: string | null
}>({
  open: false,
  challenge: null,
  date: '',
  busy: false,
  error: null,
})

const activeConflict = computed(() => {
  const { challenge, date } = conflictDialogState.value
  if (!challenge || !date) return undefined
  return completionConflicts.getConflict(challenge.id, date)
})

watch(activeConflict, (conflict) => {
  if (conflictDialogState.value.open && !conflict) {
    closeConflictDialog()
  }
})

function openConflictDialog(challenge: ChallengeListItem) {
  const date = targetDateFor(challenge) ?? ''
  conflictDialogState.value = {
    open: true,
    challenge,
    date,
    busy: false,
    error: null,
  }
}

async function handleResolveConflict(chosenIsDone: boolean) {
  const { challenge, date } = conflictDialogState.value
  if (!challenge || !date) return

  conflictDialogState.value.busy = true
  conflictDialogState.value.error = null

  const outcome = await completionConflicts.resolve(challenge.id, date, chosenIsDone)
  // The dialog may show another conflict by now: the result belongs only to the one it was chosen in.
  const shown = conflictDialogState.value
  const isStillShown = shown.open && shown.challenge?.id === challenge.id && shown.date === date

  if (outcome.status === 'applied') {
    writeCompletion(outcome.result)
    actionStates.value[challenge.id] = {
      status: 'saved',
      localDate: date,
    }
    if (isStillShown) closeConflictDialog()
    await refetchChallenges()
    return
  }

  if (outcome.status === 'kept') {
    actionStates.value[challenge.id] = { status: 'idle' }
    if (isStillShown) closeConflictDialog()
    await refetchChallenges()
    return
  }

  if (outcome.status === 'conflict') {
    if (isStillShown) shown.busy = false
    return
  }

  if (outcome.status === 'failed') {
    if (isStillShown) {
      shown.busy = false
      shown.error = outcome.error
    }
    return
  }

  if (isStillShown) closeConflictDialog()
  await refetchChallenges()
}

async function handleMarkDone(challenge: ChallengeListItem): Promise<void> {
  if (challenge.today.is_done) {
    return
  }
  await changeToday(challenge, true, challenge.today.completion_version)
}

/** Repeats the request without an answer exactly; a change that was refused is sent again on the state shown now. */
async function handleRetry(challenge: ChallengeListItem): Promise<void> {
  const lost = lostRequest(challenge)
  await changeToday(
    challenge,
    lost?.is_done ?? getRowState(challenge).isDone ?? true,
    lost?.base_version ?? challenge.today.completion_version,
  )
}

async function changeToday(challenge: ChallengeListItem, isDone: boolean, baseVersion: number): Promise<void> {
  const currentState = getRowState(challenge)
  if (currentState.status === 'saving') {
    return
  }

  // The click belongs to this data epoch; a preflight that crosses an epoch change refuses it.
  const clickEpoch = account.context?.data_epoch
  const authGeneration = auth.generation
  const targetDate = targetDateFor(challenge)

  if (!targetDate) {
    setFailed(challenge.id, { error: 'Không xác định được ngày tài khoản.', isDone })
    return
  }

  const key = commandKeys.challengeDay(challenge.id, targetDate)
  const change = { localDate: targetDate, isDone, attempt: ++attempts }

  /** This day was sent before without a known outcome, in this data epoch or in the one a restore replaced. */
  const wasUnknown = unknownCommands.isUnknown(key) || (currentState.status === 'failed' &&
    currentState.outcomeUnknown === true && currentState.localDate === targetDate)
  /** Nothing is sent now. An earlier try without an answer stays unknown. */
  const refuse = (reason: string) => setFailed(challenge.id, {
    ...change,
    outcomeUnknown: wasUnknown,
    error: wasUnknown
      ? unknownEarlierTry(unknownMessage(isDone), reason)
      : `${isDone ? 'Chưa ghi nhận Done.' : 'Chưa bỏ Done.'} ${reason}`,
  })

  /** The answer belongs to replaced data or to another session: it changes nothing but this row's own state. */
  const dropAnswer = () => {
    if (auth.status === 'authenticated' && auth.generation === authGeneration) {
      setFailed(challenge.id, { ...change, error: EPOCH_RESULT_DROPPED_MESSAGE })
    } else if (actionStates.value[challenge.id]?.attempt === change.attempt) {
      delete actionStates.value[challenge.id]
    }
  }

  // The write fence (write_state not open, an unknown restore outcome or an epoch reset) holds the change: nothing is sent.
  if (sync.writeFenceHeld) {
    refuse(sync.writeFenceReason ?? WRITE_FENCE_MESSAGE)
    return
  }

  actionStates.value[challenge.id] = { ...change, status: 'saving' }

  const writeCheck = await sync.reconcileBeforeWrite()
  if (auth.status !== 'authenticated' || auth.generation !== authGeneration) {
    dropAnswer()
    return
  }
  if (!writeCheck.allowed) {
    refuse(writeCheck.reason ?? WRITE_FENCE_MESSAGE)
    return
  }
  // The preflight may have detected a new epoch and refetched everything: the click and its base belong to the old one.
  if (account.context?.data_epoch !== clickEpoch) {
    refuse(EPOCH_CHANGED_MESSAGE)
    return
  }
  // The preflight may also have moved the account to a new day: a Done of the clicked day is no longer "today".
  const rowDate = cachedRow(challenge.id)?.today.local_date ?? targetDate
  if (account.context?.account_date !== targetDate || rowDate !== targetDate) {
    if (wasUnknown) {
      // The earlier attempt may have been applied: keep it as the unconfirmed Done of its own day.
      refuse('Đã sang ngày mới nên lần thử lại không được gửi. Hãy kiểm tra danh sách.')
    } else {
      actionStates.value[challenge.id] = { status: 'new-day', error: NEW_DAY_MESSAGE }
      const row = cachedRow(challenge.id)
      if (row) clearSettledFailure(row)
    }
    return
  }

  try {
    // The coordinator decides first whether an answer still counts; a refused one never reaches the cache.
    const { accepted } = await unknownCommands.send<DayRequest, CompletionMutationResult>({
      key,
      content: { is_done: isDone, base_version: baseVersion },
      submit: submitDay(challenge.id, targetDate),
      versionOf: (result) => result.completion.completion_version,
      onAcknowledged: writeCompletion,
    })
    if (!accepted) {
      dropAnswer()
      return
    }
    actionStates.value[challenge.id] = { ...change, status: 'saved' }
  } catch (err: unknown) {
    // A late refusal of replaced data or of another session is no conflict of the data shown now.
    if (auth.status !== 'authenticated' || auth.generation !== authGeneration || account.context?.data_epoch !== clickEpoch) {
      dropAnswer()
      return
    }
    const snapshot = completionConflictSnapshot(err, challenge.id, targetDate)
    if (snapshot) {
      completionConflicts.recordConflict(challenge.id, targetDate, isDone, snapshot)
      queryClient.setQueryData<ChallengeListResult>(['challenges'], (old) => {
        if (!old) return old
        return {
          ...old,
          challenges: old.challenges.map((c) =>
            c.id === snapshot.challenge_id && c.today.local_date === snapshot.local_date
              ? { ...c, today: { local_date: snapshot.local_date, is_done: snapshot.is_done, completion_version: snapshot.completion_version } }
              : c,
          ),
        }
      })
      actionStates.value[challenge.id] = {
        ...change,
        status: 'conflict',
        error: 'Thao tác chưa được áp dụng vì trạng thái đã thay đổi trên thiết bị khác. Đang hiển thị trạng thái đã lưu mới nhất.',
      }
      void refetchChallenges()
      return
    }
    const reason = apiErrorMessage(err, CHALLENGE_ERROR_TEXTS)
    const unknown = isUnknownOutcome(err)
    // A refused repeat that does not settle the earlier try leaves it unknown.
    const staysUnknown = !unknown && unknownCommands.isUnknown(key)
    setFailed(challenge.id, {
      ...change,
      error: staysUnknown ? unknownEarlierTry(unknownMessage(isDone), reason) : reason,
      outcomeUnknown: unknown || staysUnknown,
    })
  }
}
</script>

<template>
  <section class="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p class="text-sm font-semibold uppercase tracking-[0.16em] text-emerald-700">Hôm nay</p>
        <p v-if="account.status === 'loading' || account.status === 'unknown'" class="mt-4" role="status">
          Đang lấy ngày tài khoản…
        </p>
        <p v-else-if="account.status === 'error'" class="mt-4 text-rose-800" role="alert">
          Không thể xác định ngày tài khoản. Hãy thử tải lại.
        </p>
        <div v-else-if="account.context" class="mt-4 space-y-2">
          <h2 class="text-3xl font-semibold">{{ account.context.account_date }}</h2>
          <p class="text-slate-600">
            Tuần {{ account.context.week.start_date }} – {{ account.context.week.end_date }}
          </p>
        </div>
      </div>
      <button
        type="button"
        data-testid="today-new-note-button"
        class="inline-flex items-center rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-semibold text-white shadow-xs hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600"
        @click="goToNewNote"
      >
        Ghi chú mới
      </button>
    </div>

    <div class="grid gap-6 lg:grid-cols-2 lg:items-start" data-testid="today-layout">
    <section id="today-challenges" aria-labelledby="today-challenges-heading" class="min-w-0 rounded-xl border border-slate-200 p-4">
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <h2 id="today-challenges-heading" class="text-lg font-semibold text-slate-900">Challenge hôm nay</h2>
          <p class="mt-1 text-xs text-slate-500">Mở chi tiết để xem và ghi nhật ký tùy chọn theo ngày tài khoản.</p>
        </div>
        <span v-if="challengesData" class="text-xs font-medium text-slate-500">{{ challenges.length }} challenge</span>
      </div>

      <div v-if="isChallengesError" id="today-challenges-error" class="py-6 text-sm text-rose-800" role="alert">
        <p>{{ challengesData ? 'Không thể tải lại danh sách challenge. Danh sách bên dưới có thể chưa cập nhật.' : 'Không thể tải danh sách challenge.' }}</p>
        <button
          id="today-challenges-retry"
          type="button"
          class="mt-2 font-semibold text-indigo-700 underline hover:text-indigo-900"
          @click="retryChallengesLoad"
        >
          Thử lại
        </button>
      </div>
      <p v-else-if="!challengesData && isChallengesPaused" class="py-6 text-sm text-slate-500" role="status">
        Đang mất mạng. Danh sách challenge sẽ được tải khi có mạng lại.
      </p>
      <p v-else-if="!challengesData" class="py-6 text-sm text-slate-500" role="status">
        Đang tải challenge…
      </p>

      <div v-if="challengesData && challenges.length === 0" class="py-6 text-sm text-slate-500">
        <p>Chưa có challenge đang theo dõi.</p>
        <button
          type="button"
          data-testid="today-create-challenge-button"
          class="mt-3 inline-flex items-center rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600"
          @click="goToNewChallenge"
        >
          Tạo challenge
        </button>
      </div>
      <ul v-else-if="challengesData" class="mt-3 divide-y divide-slate-100" role="list">
        <li
          v-for="challenge in challenges"
          :key="challenge.id"
          :data-testid="'today-challenge-' + challenge.id"
          class="flex flex-wrap items-center justify-between gap-3 py-3"
        >
          <div class="min-w-0 flex-1">
            <h3 class="font-medium text-slate-900" data-testid="challenge-name">{{ challenge.name }}</h3>
            <p class="mt-1 text-xs text-slate-500" data-testid="challenge-progress">
              {{ challenge.week_progress.done_days }}/{{ challenge.week_progress.target_days }} ngày tuần này · Bắt đầu {{ challenge.start_date }}
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <!-- Today state badge -->
            <span
              v-if="challenge.today.is_done"
              data-testid="challenge-today-state"
              class="inline-flex items-center rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700"
            >
              Đã xong
            </span>
            <span
              v-else
              data-testid="challenge-today-state"
              class="inline-flex items-center rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600"
            >
              Chưa xong
            </span>

            <!-- Saved status notification -->
            <span
              v-if="challenge.today.is_done && getRowState(challenge).status === 'saved' && getRowState(challenge).localDate === targetDateFor(challenge) && !hasConflict(challenge)"
              data-testid="challenge-saved-status"
              class="text-xs font-medium text-emerald-700"
            >
              Đã lưu
            </span>

            <!-- The day changed: this row is about the new day, so there is no retry here -->
            <span
              v-if="dayChangeNotice(challenge)"
              data-testid="challenge-error-status"
              class="text-xs text-rose-700"
              role="alert"
            >
              {{ dayChangeNotice(challenge) }}
            </span>

            <!-- Conflict warning and "Chọn trạng thái" action -->
            <template v-if="hasConflict(challenge)">
              <span
                data-testid="challenge-conflict-status"
                class="text-xs text-amber-800"
                role="status"
              >
                Thao tác chưa được áp dụng vì trạng thái đã thay đổi trên thiết bị khác. Đang hiển thị trạng thái đã lưu mới nhất.
              </span>
              <button
                type="button"
                data-testid="challenge-conflict-choose-button"
                class="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm font-semibold text-amber-900 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-amber-600"
                @click="openConflictDialog(challenge)"
              >
                Chọn trạng thái
              </button>
            </template>

            <!-- Saving state -->
            <template v-else-if="getRowState(challenge).status === 'saving'">
              <span
                data-testid="challenge-saving-status"
                class="text-xs text-slate-500"
                role="status"
              >
                Đang lưu…
              </span>
              <button
                type="button"
                disabled
                data-testid="challenge-done-button"
                class="inline-flex items-center rounded-lg bg-emerald-400 px-3 py-1.5 text-sm font-semibold text-white opacity-70 cursor-not-allowed"
              >
                Đang lưu…
              </button>
            </template>

            <!-- Failed state with retry -->
            <template v-else-if="getRowState(challenge).status === 'failed' && !unconfirmedDay(challenge)">
              <span
                data-testid="challenge-error-status"
                class="text-xs text-rose-700"
                role="alert"
              >
                {{ getRowState(challenge).error || 'Lưu thất bại.' }}
              </span>
              <button
                type="button"
                data-testid="challenge-retry-button"
                class="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-sm font-semibold text-rose-700 hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-rose-600"
                @click="handleRetry(challenge)"
              >
                Thử lại
              </button>
            </template>

            <!-- Already done / saved state -->
            <template v-else-if="challenge.today.is_done">
              <button
                type="button"
                disabled
                data-testid="challenge-done-button"
                class="inline-flex items-center rounded-lg bg-slate-100 px-3 py-1.5 text-sm font-semibold text-slate-600 cursor-not-allowed"
              >
                Đã xong
              </button>
            </template>

            <!-- Idle uncompleted state -->
            <template v-else>
              <button
                type="button"
                data-testid="challenge-done-button"
                class="inline-flex items-center rounded-lg bg-emerald-700 px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-emerald-600"
                @click="handleMarkDone(challenge)"
              >
                Done
              </button>
            </template>

            <!-- Journal link -->
            <RouterLink
              :to="`/challenges/${challenge.id}`"
              data-testid="today-journal-link"
              class="rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
            >
              Mở chi tiết và nhật ký
            </RouterLink>
          </div>
        </li>
      </ul>
    </section>

    <TodayEvents />
    </div>

    <!-- Completion Conflict Choice Dialog -->
    <CompletionConflictDialog
      v-if="conflictDialogState.challenge && activeConflict"
      :open="conflictDialogState.open"
      :challenge-name="conflictDialogState.challenge.name"
      :local-date="conflictDialogState.date"
      :saved-is-done="activeConflict.snapshot.is_done"
      :saved-version="activeConflict.snapshot.completion_version"
      :busy="conflictDialogState.busy"
      :error="conflictDialogState.error"
      @resolve="handleResolveConflict"
      @close="closeConflictDialog"
    />
  </section>
</template>

<script setup lang="ts">
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import {
  getChallenges,
  markChallengeCompletion,
  generateCommandId,
  type ChallengeListItem,
  type ChallengeListResult,
} from '../api/challenges'
import CompletionConflictDialog from '../components/CompletionConflictDialog.vue'
import TodayEvents from '../components/TodayEvents.vue'
import { useAccountStore } from '../stores/account'
import { useAuthStore } from '../stores/auth'
import { completionConflictSnapshot, useCompletionConflictsStore } from '../stores/completionConflicts'
import { EPOCH_CHANGED_MESSAGE, useSyncStore, WRITE_FENCE_MESSAGE } from '../stores/sync'

const account = useAccountStore()
const auth = useAuthStore()
const sync = useSyncStore()
const completionConflicts = useCompletionConflictsStore()
const queryClient = useQueryClient()
const router = useRouter()

function goToNewNote() {
  void router?.push('/notes?new=1')
}

const {
  data: challengesData,
  isLoading: isChallengesLoading,
  isError: isChallengesError,
  refetch: refetchChallenges,
} = useQuery({
  queryKey: ['challenges'],
  queryFn: getChallenges,
})

watch(
  challengesData,
  (data) => {
    if (data) completionConflicts.observeChallengeList(data)
  },
  { immediate: true },
)

const challenges = computed<ChallengeListItem[]>(() => challengesData.value?.challenges ?? [])

async function retryChallengesLoad(): Promise<void> {
  await refetchChallenges()
}

export interface RowActionState {
  status: 'idle' | 'saving' | 'saved' | 'failed' | 'conflict'
  error?: string | null
  commandId?: string
  /** The data epoch the command was created in; a command is reused only within that epoch. */
  dataEpoch?: number
}

const actionStates = ref<Record<string, RowActionState>>({})

function closeConflictDialog() {
  conflictDialogState.value.open = false
}

auth.registerPrivateStateReset(() => {
  actionStates.value = {}
  closeConflictDialog()
})

function getRowState(challengeId: string): RowActionState {
  return actionStates.value[challengeId] ?? { status: 'idle' }
}

function targetDateFor(challenge: ChallengeListItem): string | undefined {
  return challenge.today.local_date || account.context?.account_date
}

function hasConflict(challenge: ChallengeListItem): boolean {
  const date = targetDateFor(challenge)
  if (!date) return false
  return completionConflicts.hasConflict(challenge.id, date)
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

  if (outcome.status === 'applied') {
    const result = outcome.result
    queryClient.setQueryData<ChallengeListResult>(['challenges'], (old) => {
      if (!old) return old
      return {
        ...old,
        challenges: old.challenges.map((c) =>
          c.id === result.completion.challenge_id
            ? {
                ...c,
                week_progress: result.week_progress,
                today: {
                  local_date: result.completion.local_date,
                  is_done: result.completion.is_done,
                  completion_version: result.completion.completion_version,
                },
              }
            : c,
        ),
      }
    })
    actionStates.value[challenge.id] = {
      status: 'saved',
    }
    closeConflictDialog()
    await refetchChallenges()
    return
  }

  if (outcome.status === 'kept') {
    actionStates.value[challenge.id] = { status: 'idle' }
    closeConflictDialog()
    await refetchChallenges()
    return
  }

  if (outcome.status === 'conflict') {
    conflictDialogState.value.busy = false
    return
  }

  if (outcome.status === 'failed') {
    conflictDialogState.value.busy = false
    conflictDialogState.value.error = outcome.error
    return
  }

  closeConflictDialog()
  await refetchChallenges()
}

async function handleMarkDone(challenge: ChallengeListItem): Promise<void> {
  if (challenge.today.is_done) {
    return
  }

  const currentState = getRowState(challenge.id)
  if (currentState.status === 'saving') {
    return
  }

  // The click belongs to this data epoch; a preflight that crosses an epoch change refuses it.
  const clickEpoch = account.context?.data_epoch
  // A conflicted command was never applied; the next attempt is a new command on the new base.
  // A command of another data epoch is never replayed: the restore replaced the data it was based on.
  const commandId = currentState.status !== 'conflict'
    && currentState.commandId
    && currentState.dataEpoch === clickEpoch
    ? currentState.commandId
    : generateCommandId()
  const targetDate = targetDateFor(challenge)

  if (!targetDate) {
    actionStates.value[challenge.id] = {
      status: 'failed',
      error: 'Không xác định được ngày tài khoản.',
      commandId,
      dataEpoch: clickEpoch,
    }
    return
  }

  // The write fence (write_state not open, an unknown restore outcome or an epoch reset) holds the change: nothing is sent.
  if (sync.writeFenceHeld) {
    actionStates.value[challenge.id] = {
      status: 'failed',
      error: `Chưa ghi nhận Done. ${sync.writeFenceReason ?? WRITE_FENCE_MESSAGE}`,
      commandId,
      dataEpoch: clickEpoch,
    }
    return
  }

  actionStates.value[challenge.id] = {
    status: 'saving',
    commandId,
    dataEpoch: clickEpoch,
  }

  const writeCheck = await sync.reconcileBeforeWrite()
  if (!writeCheck.allowed) {
    actionStates.value[challenge.id] = {
      status: 'failed',
      error: `Chưa ghi nhận Done. ${writeCheck.reason ?? WRITE_FENCE_MESSAGE}`,
      commandId,
      dataEpoch: clickEpoch,
    }
    return
  }
  // The preflight may have detected a new epoch and refetched everything: the click and its base belong to the old one.
  if (account.context?.data_epoch !== clickEpoch) {
    actionStates.value[challenge.id] = {
      status: 'failed',
      error: `Chưa ghi nhận Done. ${EPOCH_CHANGED_MESSAGE}`,
      commandId,
      dataEpoch: clickEpoch,
    }
    return
  }
  const epoch = clickEpoch ?? 1

  try {
    const result = await markChallengeCompletion(challenge.id, targetDate, {
      command_id: commandId,
      data_epoch: epoch,
      is_done: true,
      base_completion_version: challenge.today.completion_version,
    })

    // Server-authoritative update: update Vue Query cache with exact server projection
    queryClient.setQueryData<ChallengeListResult>(['challenges'], (old) => {
      if (!old) return old
      return {
        ...old,
        challenges: old.challenges.map((c) =>
          c.id === result.completion.challenge_id
            ? {
                ...c,
                week_progress: result.week_progress,
                today: {
                  local_date: result.completion.local_date,
                  is_done: result.completion.is_done,
                  completion_version: result.completion.completion_version,
                },
              }
            : c,
        ),
      }
    })

    if (auth.status === 'authenticated') {
      await sync.recordMutationAck(result.account_revision, result.data_epoch, auth.generation)
    }

    actionStates.value[challenge.id] = {
      status: 'saved',
      commandId,
      dataEpoch: clickEpoch,
    }
  } catch (err: unknown) {
    const snapshot = completionConflictSnapshot(err, challenge.id, targetDate)
    if (snapshot) {
      completionConflicts.recordConflict(challenge.id, targetDate, true, snapshot)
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
        status: 'conflict',
        error: 'Thao tác chưa được áp dụng vì trạng thái đã thay đổi trên thiết bị khác. Đang hiển thị trạng thái đã lưu mới nhất.',
        commandId,
        dataEpoch: clickEpoch,
      }
      void refetchChallenges()
      return
    }
    const message = err instanceof Error ? err.message : 'Lưu thất bại.'
    actionStates.value[challenge.id] = {
      status: 'failed',
      error: message,
      commandId,
      dataEpoch: clickEpoch,
    }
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
        <span class="text-xs font-medium text-slate-500">{{ challenges.length }} challenge</span>
      </div>

      <p v-if="isChallengesLoading" class="py-6 text-sm text-slate-500" role="status">
        Đang tải challenge…
      </p>
      <div v-else-if="isChallengesError" id="today-challenges-error" class="py-6 text-sm text-rose-800" role="alert">
        <p>Không thể tải danh sách challenge.</p>
        <button
          id="today-challenges-retry"
          type="button"
          class="mt-2 font-semibold text-indigo-700 underline hover:text-indigo-900"
          @click="retryChallengesLoad"
        >
          Thử lại
        </button>
      </div>
      <p v-else-if="challenges.length === 0" class="py-6 text-sm text-slate-500">
        Chưa có challenge đang theo dõi.
      </p>
      <ul v-else class="mt-3 divide-y divide-slate-100" role="list">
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
              v-if="challenge.today.is_done && getRowState(challenge.id).status === 'saved' && !hasConflict(challenge)"
              data-testid="challenge-saved-status"
              class="text-xs font-medium text-emerald-600"
            >
              Đã lưu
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
            <template v-else-if="getRowState(challenge.id).status === 'saving'">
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
            <template v-else-if="getRowState(challenge.id).status === 'failed'">
              <span
                data-testid="challenge-error-status"
                class="text-xs text-rose-700"
                role="alert"
              >
                {{ getRowState(challenge.id).error || 'Lưu thất bại.' }}
              </span>
              <button
                type="button"
                data-testid="challenge-retry-button"
                class="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-sm font-semibold text-rose-700 hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-rose-600"
                @click="handleMarkDone(challenge)"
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
                class="inline-flex items-center rounded-lg bg-slate-100 px-3 py-1.5 text-sm font-semibold text-slate-400 cursor-not-allowed"
              >
                Đã xong
              </button>
            </template>

            <!-- Idle uncompleted state -->
            <template v-else>
              <button
                type="button"
                data-testid="challenge-done-button"
                class="inline-flex items-center rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-emerald-600"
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

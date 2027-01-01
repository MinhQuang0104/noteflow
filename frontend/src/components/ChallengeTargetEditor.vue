<script setup lang="ts">
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, onBeforeUnmount, ref } from 'vue'

import {
  cancelPendingTarget,
  ChallengeApiError,
  getChallengeProgressSummary,
  setPendingTarget,
  type CancelPendingTargetRequest,
  type ChallengeListItem,
  type ChallengeListResult,
  type ChallengeProgressSummary,
  type PendingTargetMutationResult,
} from '../api/challenges'
import {
  apiErrorMessage,
  CHALLENGE_ERROR_TEXTS,
  fieldErrorMessage,
  isUnknownOutcome,
  unknownEarlierTry,
} from '../api/errorMessage'
import { useAccountStore } from '../stores/account'
import { useAuthStore } from '../stores/auth'
import { EPOCH_RESULT_DROPPED_MESSAGE, useSyncStore } from '../stores/sync'
import { commandKeys, useUnknownCommandsStore } from '../stores/unknownCommands'

/** A change of the pending target; `target_days` null cancels it. */
type TargetRequest = CancelPendingTargetRequest & { readonly target_days: number | null }

const props = defineProps<{
  challengeId: string
  baseVersion: number
  archivedOn?: string | null
}>()

const account = useAccountStore()
const auth = useAuthStore()
const sync = useSyncStore()
const unknownCommands = useUnknownCommandsStore()
const queryClient = useQueryClient()

const progressKey = computed(() => ['challenges', props.challengeId, 'progress'] as const)

/** The same query as the progress summary, so both render one server state. */
const { data: summary } = useQuery({
  queryKey: progressKey,
  queryFn: () => getChallengeProgressSummary(props.challengeId),
  enabled: computed(() => auth.status === 'authenticated' && Boolean(props.challengeId) && !props.archivedOn),
  retry: false,
})

const TARGET_UNKNOWN_MESSAGE = 'Chưa xác định được mục tiêu đã được đổi hay chưa.'
/** A change of this challenge, also from an editor left before, without a known outcome; the store repeats it first. */
const lost = unknownCommands.requestOf<TargetRequest>(commandKeys.challengeTarget(props.challengeId))
let outcomeUnknown = lost !== null

const input = ref<number | string>(lost?.target_days ?? '')
const fieldError = ref<string | null>(null)
const generalError = ref<string | null>(
  lost ? `${TARGET_UNKNOWN_MESSAGE} Lần đổi trước không nhận được phản hồi; lần đổi tới sẽ gửi lại đúng yêu cầu đó trước.` : null,
)
const isSubmitting = ref(false)
/** The target that turned out to be in effect already when the last change was acknowledged. */
const appliedTarget = ref<number | null>(null)

let isUnmounted = false
onBeforeUnmount(() => {
  isUnmounted = true
})

const isBlocked = computed(() => account.status !== 'ready' || account.context?.write_state !== 'open')

/** A switch between 1–6/7 and 7/7 changes the streak unit. */
const switchesUnit = computed(() => {
  if (!summary.value) return false
  const typed = Number(input.value)
  const next = Number.isInteger(typed) && typed >= 1 && typed <= 7
    ? typed
    : summary.value.pending_target?.target_days
  return next !== undefined && (next === 7) !== (summary.value.current_target === 7)
})

/** 'gone': the editor was left before the write, so nothing was sent and there is no one to show a message to. */
type SendOutcome = 'applied' | 'not-applied' | 'gone'

/** `targetDays` null cancels the pending target. */
async function send(targetDays: number | null): Promise<SendOutcome> {
  if (isSubmitting.value) return 'not-applied'
  isSubmitting.value = true
  generalError.value = null
  appliedTarget.value = null
  // What the owner saw when they acted; the acknowledgement may name a target that took effect since then.
  const shownTarget = summary.value?.current_target
  /** Why nothing is sent now; an earlier try without an answer may have changed the target all the same. */
  const notSent = (reason: string) =>
    outcomeUnknown ? unknownEarlierTry(TARGET_UNKNOWN_MESSAGE, reason) : reason

  try {
    const context = account.context
    if (account.status !== 'ready' || !context || context.write_state !== 'open') {
      generalError.value = notSent('Chưa thể đổi mục tiêu: Tài khoản chưa sẵn sàng để ghi.')
      return 'not-applied'
    }

    const id = props.challengeId
    const baseVersion = props.baseVersion
    const dataEpoch = context.data_epoch
    const authGeneration = auth.generation

    const writeCheck = await sync.reconcileBeforeWrite()
    if (isUnmounted) return 'gone'
    if (!writeCheck.allowed) {
      generalError.value = notSent(writeCheck.reason ?? 'Chưa thể đổi mục tiêu. Vui lòng thử lại.')
      return 'not-applied'
    }
    if (auth.generation !== authGeneration || account.context?.data_epoch !== dataEpoch) {
      generalError.value = notSent('Dữ liệu đã thay đổi trong lúc chuẩn bị lưu. Vui lòng thử lại.')
      return 'not-applied'
    }

    const { result, accepted } = await unknownCommands.send<TargetRequest, PendingTargetMutationResult>({
      key: commandKeys.challengeTarget(id),
      content: { target_days: targetDays, base_version: baseVersion },
      submit: ({ target_days, ...command }) => target_days === null
        ? cancelPendingTarget(id, command)
        : setPendingTarget(id, { ...command, target_days }),
      versionOf: (answer) => answer.challenge.row_version,
      onAcknowledged: (answer) => applyAcknowledged(id, answer),
    })
    outcomeUnknown = false
    if (!accepted) {
      generalError.value = EPOCH_RESULT_DROPPED_MESSAGE
      return 'not-applied'
    }
    input.value = ''
    if (id === props.challengeId && result.challenge.target_days !== shownTarget) {
      appliedTarget.value = result.challenge.target_days
    }
    return 'applied'
  } catch (error: unknown) {
    const refused = !isUnknownOutcome(error)
    outcomeUnknown = !refused || unknownCommands.isUnknown(commandKeys.challengeTarget(props.challengeId))
    handleError(error, refused && outcomeUnknown)
    return 'not-applied'
  } finally {
    isSubmitting.value = false
  }
}

/** Show the acknowledged state and base the next write on it before the refetch lands; the late answer of a repeat never replaces newer data. */
function applyAcknowledged(id: string, result: PendingTargetMutationResult): void {
  const shown = queryClient.getQueryData<ChallengeListResult>(['challenges'])?.challenges.find(item => item.id === id)
  if (shown && shown.row_version > result.challenge.row_version) return
  queryClient.setQueryData<ChallengeProgressSummary>(['challenges', id, 'progress'], old =>
    old && { ...old, current_target: result.challenge.target_days, pending_target: result.pending_target })
  queryClient.setQueryData<{ challenges: ChallengeListItem[] }>(['challenges'], old =>
    old && {
      ...old,
      challenges: old.challenges.map(item =>
        item.id === id ? { ...item, row_version: result.challenge.row_version } : item),
    })
}

/** `staysUnknown`: this refusal says nothing about an earlier try of the same command without an answer. */
function handleError(error: unknown, staysUnknown: boolean): void {
  if (error instanceof ChallengeApiError && error.status === 422 && error.validation?.errors.target_days) {
    fieldError.value = fieldErrorMessage(error.validation.errors.target_days, 'Mục tiêu số ngày phải là số nguyên từ 1 đến 7.')
    return
  }
  const code = error instanceof ChallengeApiError ? error.problem?.code : undefined
  if (code === 'version_conflict') {
    generalError.value = 'Challenge đã được thay đổi ở nơi khác. Mục tiêu chưa được lưu; vui lòng kiểm tra dữ liệu mới nhất rồi thử lại.'
  } else if (code === 'challenge_archived') {
    generalError.value = 'Challenge đã được lưu trữ nên không thể đổi mục tiêu.'
    void queryClient.invalidateQueries({ queryKey: ['archived-challenges'] })
  } else {
    const reason = apiErrorMessage(error, CHALLENGE_ERROR_TEXTS)
    generalError.value = staysUnknown ? unknownEarlierTry(TARGET_UNKNOWN_MESSAGE, reason) : reason
    return
  }
  void queryClient.invalidateQueries({ queryKey: ['challenges'] })
}

async function submit(): Promise<void> {
  fieldError.value = null
  const target = Number(input.value)
  if (!Number.isInteger(target) || target < 1 || target > 7) {
    fieldError.value = 'Mục tiêu số ngày phải là số nguyên từ 1 đến 7.'
    return
  }
  await send(target)
}

async function cancel(): Promise<void> {
  fieldError.value = null
  await send(null)
}
</script>

<template>
  <section
    v-if="!archivedOn && summary"
    id="challenge-target-editor"
    data-testid="challenge-target-editor"
    aria-labelledby="challenge-target-editor-heading"
    class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
  >
    <h4 id="challenge-target-editor-heading" class="text-base font-semibold text-slate-900">
      Đổi mục tiêu
    </h4>

    <p id="challenge-target-current" class="mt-2 text-sm text-slate-900">
      Mục tiêu hiện tại: {{ summary.current_target }} ngày/tuần
    </p>

    <p
      v-if="appliedTarget !== null"
      id="challenge-target-applied"
      role="status"
      class="mt-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
    >
      Mục tiêu {{ appliedTarget }} ngày/tuần đã có hiệu lực trước khi thay đổi này được lưu.
    </p>

    <div v-if="summary.pending_target" class="mt-1 flex flex-wrap items-center gap-3">
      <p id="challenge-target-pending" class="text-sm font-semibold text-indigo-700">
        Mục tiêu chờ: {{ summary.pending_target.target_days }} ngày/tuần, áp dụng từ thứ Hai ngày
        {{ summary.pending_target.effective_from }}.
      </p>
      <button
        type="button"
        id="challenge-target-cancel"
        :disabled="isSubmitting || isBlocked"
        class="text-sm font-semibold text-rose-700 underline hover:text-rose-900 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-rose-600"
        @click="cancel"
      >
        Hủy mục tiêu chờ
      </button>
    </div>

    <form novalidate class="mt-3" @submit.prevent="submit">
      <label for="challenge-target-input" class="block text-sm font-medium text-slate-700">
        Mục tiêu mới (1–7 ngày/tuần), áp dụng từ thứ Hai tuần sau
      </label>
      <div class="mt-1 flex flex-wrap items-center gap-3">
        <input
          id="challenge-target-input"
          v-model="input"
          type="number"
          min="1"
          max="7"
          step="1"
          :aria-invalid="fieldError ? 'true' : undefined"
          :aria-describedby="fieldError ? 'challenge-target-input-error' : undefined"
          class="block w-28 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          :class="{ 'border-rose-500 focus:border-rose-500 focus:ring-rose-500': fieldError }"
        />
        <button
          type="submit"
          id="challenge-target-submit"
          :disabled="isSubmitting || isBlocked"
          class="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-indigo-600"
        >
          {{ summary.pending_target ? 'Đổi mục tiêu chờ' : 'Đặt mục tiêu' }}
        </button>
      </div>
      <p v-if="fieldError" id="challenge-target-input-error" role="alert" class="mt-1 text-xs font-medium text-rose-600">
        {{ fieldError }}
      </p>
    </form>

    <p v-if="switchesUnit" id="challenge-target-unit-notice" class="mt-2 text-xs text-amber-800">
      Đổi giữa mục tiêu 1–6 và 7 ngày/tuần: chuỗi hiện tại bắt đầu lại từ 0 khi có hiệu lực, kỷ lục của mỗi đơn vị được giữ riêng.
    </p>

    <p v-if="generalError" id="challenge-target-error" role="alert" class="mt-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
      {{ generalError }}
    </p>
  </section>
</template>

import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

import * as challengesApi from '../api/challenges'
import type {
  ChallengeListResult,
  ChallengeWeekDaysResult,
  CompletionMutationResult,
  CompletionProblemDetails,
  CompletionSnapshot,
} from '../api/challenges'
import {
  apiErrorMessage,
  CHALLENGE_ERROR_TEXTS,
  isUnknownOutcome,
  settlesEarlierTry,
  UNKNOWN_OUTCOME_MESSAGE,
  unknownEarlierTry,
} from '../api/errorMessage'
import { useAccountStore } from './account'
import { useAuthStore } from './auth'
import { useSyncStore } from './sync'

export type CompletionConflictStatus = 'open' | 'resolving' | 'failed'

/** A sent resolution whose outcome is unknown; a retry of the same choice reuses its command ID. */
export interface PendingCompletionResolution {
  readonly commandId: string
  readonly isDone: boolean
  readonly baseCompletionVersion: number
  readonly dataEpoch: number
}

/**
 * A completion command that the server rejected with a version_conflict. It holds the state the
 * owner intended and the latest saved snapshot until the owner chooses the final state.
 */
export interface CompletionConflict {
  readonly ownerId: number
  readonly authGeneration: number
  readonly dataEpoch: number
  readonly challengeId: string
  readonly localDate: string
  intendedIsDone: boolean
  snapshot: CompletionSnapshot
  status: CompletionConflictStatus
  error: string | null
  pendingResolution: PendingCompletionResolution | null
}

export type CompletionResolutionOutcome =
  /** The choice equals the latest saved state: the conflict is closed and nothing was sent. */
  | { status: 'kept'; snapshot: CompletionSnapshot }
  /** The server applied the chosen state; views update from this result and refetch. */
  | { status: 'applied'; result: CompletionMutationResult }
  /** The server changed again: the conflict stays open with the newer saved snapshot. */
  | { status: 'conflict'; snapshot: CompletionSnapshot }
  /** The write was not attempted or failed; the conflict stays open with this message. */
  | { status: 'failed'; error: string }
  /** The conflict no longer belongs to this session, owner or data epoch. */
  | { status: 'discarded' }
  /** There is no open conflict for this day, or a resolution is already in flight. */
  | { status: 'missing' }
  | { status: 'busy' }

/** The saved state of one day as read from the challenge list or the week day history. */
export interface SavedCompletionDay {
  readonly local_date: string
  readonly is_done: boolean
  readonly completion_version: number
}

function conflictKey(ownerId: number, challengeId: string, localDate: string): string {
  return JSON.stringify([ownerId, challengeId, localDate])
}

/** The current saved snapshot from a completion version_conflict for exactly this day, if any. */
export function completionConflictSnapshot(
  error: unknown,
  challengeId: string,
  localDate: string,
): CompletionSnapshot | undefined {
  if (!(error instanceof challengesApi.ChallengeApiError) || error.status !== 409) return undefined
  const problem = error.problem as CompletionProblemDetails | undefined
  if (!problem || problem.code !== 'version_conflict' || !('current_snapshot' in problem)) return undefined
  const snapshot: unknown = problem.current_snapshot
  if (!challengesApi.isCompletionSnapshot(snapshot)) return undefined
  if (snapshot.challenge_id !== challengeId || snapshot.local_date !== localDate) return undefined
  return snapshot
}

function problemCode(error: unknown): string | undefined {
  if (!(error instanceof challengesApi.ChallengeApiError)) return undefined
  const problem: unknown = error.problem
  return typeof problem === 'object' && problem !== null && 'code' in problem && typeof problem.code === 'string'
    ? problem.code
    : undefined
}

const CHOICE_UNKNOWN_MESSAGE = 'Chưa xác định được lựa chọn đã được lưu hay chưa.'

/** A definite rejection never applied this try of the command. */
function isDefiniteRejection(error: unknown): boolean {
  return !isUnknownOutcome(error)
}

export const useCompletionConflictsStore = defineStore('completionConflicts', () => {
  const auth = useAuthStore()
  const account = useAccountStore()
  const sync = useSyncStore()
  // Session-only: conflicts are never persisted and die with logout or a data epoch change.
  const conflicts = ref<Record<string, CompletionConflict>>({})

  function reset(): void {
    conflicts.value = {}
  }

  auth.registerPrivateStateReset(reset)

  function currentEpoch(): number | null {
    return account.context?.data_epoch ?? null
  }

  function belongsToSession(record: CompletionConflict): boolean {
    return auth.status === 'authenticated' &&
      auth.owner?.id === record.ownerId &&
      auth.generation === record.authGeneration &&
      currentEpoch() === record.dataEpoch
  }

  function discardForeign(): void {
    const kept: Record<string, CompletionConflict> = {}
    let changed = false
    for (const [key, record] of Object.entries(conflicts.value)) {
      if (belongsToSession(record)) kept[key] = record
      else changed = true
    }
    if (changed) conflicts.value = kept
  }

  // A new data epoch (import/reset) or another owner makes every conflict meaningless.
  watch(() => [account.context?.data_epoch, auth.owner?.id, auth.generation], discardForeign)

  // The sync coordinator reports a new epoch before it resets the caches: every conflict of an
  // earlier epoch is dropped at once with its pending resolution, so none is ever sent again.
  sync.onDataEpochChange((_previousEpoch, nextEpoch) => {
    const kept: Record<string, CompletionConflict> = {}
    let changed = false
    for (const [key, record] of Object.entries(conflicts.value)) {
      if (record.dataEpoch === nextEpoch) kept[key] = record
      else changed = true
    }
    if (changed) conflicts.value = kept
  })

  function currentKey(challengeId: string, localDate: string): string | null {
    if (auth.status !== 'authenticated' || !auth.owner) return null
    return conflictKey(auth.owner.id, challengeId, localDate)
  }

  function getConflict(challengeId: string, localDate: string): CompletionConflict | undefined {
    const key = currentKey(challengeId, localDate)
    const record = key ? conflicts.value[key] : undefined
    return record && belongsToSession(record) ? record : undefined
  }

  function hasConflict(challengeId: string, localDate: string): boolean {
    return getConflict(challengeId, localDate) !== undefined
  }

  function remove(challengeId: string, localDate: string): void {
    const key = currentKey(challengeId, localDate)
    if (!key || !(key in conflicts.value)) return
    const next = { ...conflicts.value }
    delete next[key]
    conflicts.value = next
  }

  /**
   * Records a completion command the server rejected. The snapshot must describe the same day;
   * a snapshot already equal to the intended state is not a conflict and closes any open one.
   */
  function recordConflict(challengeId: string, localDate: string, intendedIsDone: boolean, snapshot: CompletionSnapshot): boolean {
    const key = currentKey(challengeId, localDate)
    const epoch = currentEpoch()
    if (!key || !auth.owner || epoch === null) return false
    if (!challengesApi.isCompletionSnapshot(snapshot) ||
      snapshot.challenge_id !== challengeId || snapshot.local_date !== localDate) return false

    if (snapshot.is_done === intendedIsDone) {
      remove(challengeId, localDate)
      return false
    }

    const existing = getConflict(challengeId, localDate)
    if (existing && existing.snapshot.completion_version > snapshot.completion_version) {
      // A late response with an older snapshot never replaces newer saved state.
      if (existing.snapshot.is_done === intendedIsDone) {
        remove(challengeId, localDate)
        return false
      }
      existing.intendedIsDone = intendedIsDone
      return true
    }

    conflicts.value = {
      ...conflicts.value,
      [key]: {
        ownerId: auth.owner.id,
        authGeneration: auth.generation,
        dataEpoch: epoch,
        challengeId,
        localDate,
        intendedIsDone,
        snapshot: { ...snapshot },
        status: 'open',
        error: null,
        pendingResolution: null,
      },
    }
    return true
  }

  /** Records the conflict from a failed completion command; false when the error is not one. */
  function recordFromError(challengeId: string, localDate: string, intendedIsDone: boolean, error: unknown): boolean {
    const snapshot = completionConflictSnapshot(error, challengeId, localDate)
    return snapshot ? recordConflict(challengeId, localDate, intendedIsDone, snapshot) : false
  }

  /**
   * Applies a refetched saved state to an open conflict. Saved state equal to the intended state
   * closes it; a newer saved state that still differs replaces the snapshot; older reads are ignored.
   * While a resolution is in flight the snapshot only advances; the resolution decides the outcome.
   */
  function observeSaved(challengeId: string, day: SavedCompletionDay): void {
    const record = getConflict(challengeId, day.local_date)
    if (!record) return
    if (day.completion_version < record.snapshot.completion_version) return

    if (record.status !== 'resolving' && day.is_done === record.intendedIsDone) {
      remove(challengeId, day.local_date)
      return
    }
    if (day.completion_version > record.snapshot.completion_version) {
      record.snapshot = {
        challenge_id: challengeId,
        local_date: day.local_date,
        is_done: day.is_done,
        completion_version: day.completion_version,
      }
    }
  }

  function observeChallengeList(result: ChallengeListResult): void {
    for (const challenge of result.challenges) observeSaved(challenge.id, challenge.today)
  }

  function observeWeekDays(challengeId: string, result: ChallengeWeekDaysResult): void {
    for (const day of result.days) observeSaved(challengeId, day)
  }

  /** Closes a conflict without a choice (for example when its challenge is gone). */
  function discard(challengeId: string, localDate: string): void {
    remove(challengeId, localDate)
  }

  /**
   * Resolves an open conflict with the owner's final state. The choice equal to the latest saved
   * state sends nothing; the other sends one completion command from the snapshot's
   * completion_version with the current data epoch.
   */
  async function resolve(challengeId: string, localDate: string, chosenIsDone: boolean): Promise<CompletionResolutionOutcome> {
    const initial = getConflict(challengeId, localDate)
    if (!initial) return { status: 'missing' }
    if (initial.status === 'resolving') return { status: 'busy' }

    if (chosenIsDone === initial.snapshot.is_done) {
      remove(challengeId, localDate)
      return { status: 'kept', snapshot: { ...initial.snapshot } }
    }

    initial.status = 'resolving'
    initial.error = null
    const ownerId = initial.ownerId
    const authGeneration = initial.authGeneration

    let preflight: { allowed: boolean; reason?: string }
    try {
      preflight = await sync.reconcileBeforeWrite()
    } catch {
      preflight = { allowed: false, reason: 'Không thể đồng bộ trạng thái mới nhất trước khi ghi. Vui lòng thử lại.' }
    }

    // The preflight refetch may have discarded, closed or advanced the conflict.
    const record = getConflict(challengeId, localDate)
    if (!record || record.ownerId !== ownerId || record.authGeneration !== authGeneration) {
      return { status: 'discarded' }
    }
    if (chosenIsDone === record.snapshot.is_done) {
      remove(challengeId, localDate)
      return { status: 'kept', snapshot: { ...record.snapshot } }
    }
    if (!preflight.allowed) {
      record.status = 'failed'
      const reason = preflight.reason ?? 'Không thể ghi lúc này. Vui lòng thử lại.'
      const unknown = record.pendingResolution
      record.error = unknown?.isDone === chosenIsDone &&
        unknown.baseCompletionVersion === record.snapshot.completion_version
        ? unknownEarlierTry(CHOICE_UNKNOWN_MESSAGE, reason)
        : reason
      return { status: 'failed', error: record.error }
    }

    const epoch = currentEpoch()
    if (epoch === null || epoch !== record.dataEpoch) {
      remove(challengeId, localDate)
      return { status: 'discarded' }
    }

    const base = record.snapshot.completion_version
    const previous = record.pendingResolution
    const pending: PendingCompletionResolution = previous &&
      previous.isDone === chosenIsDone && previous.baseCompletionVersion === base && previous.dataEpoch === epoch
      ? previous
      : { commandId: challengesApi.generateCommandId(), isDone: chosenIsDone, baseCompletionVersion: base, dataEpoch: epoch }
    record.pendingResolution = pending

    let result: CompletionMutationResult
    try {
      result = await challengesApi.markChallengeCompletion(challengeId, localDate, {
        command_id: pending.commandId,
        data_epoch: pending.dataEpoch,
        is_done: pending.isDone,
        base_completion_version: pending.baseCompletionVersion,
      })
    } catch (error) {
      const current = getConflict(challengeId, localDate)
      if (!current || current !== record) return { status: 'discarded' }

      const snapshot = completionConflictSnapshot(error, challengeId, localDate)
      if (snapshot) {
        // The day changed again after the choice: never overwrite it, ask again from the newer state.
        current.status = 'open'
        current.pendingResolution = null
        if (snapshot.is_done === chosenIsDone) {
          remove(challengeId, localDate)
          return { status: 'kept', snapshot }
        }
        current.intendedIsDone = chosenIsDone
        if (snapshot.completion_version >= current.snapshot.completion_version) current.snapshot = { ...snapshot }
        return { status: 'conflict', snapshot: { ...current.snapshot } }
      }

      if (problemCode(error) === 'stale_data_epoch') {
        remove(challengeId, localDate)
        void sync.reconcile(true).catch(() => undefined)
        return { status: 'discarded' }
      }

      // A refused repeat that does not settle the earlier try leaves that try unknown: its command is kept.
      const staysUnknown = previous === pending && isDefiniteRejection(error) && !settlesEarlierTry(error)
      if (isDefiniteRejection(error) && !staysUnknown) current.pendingResolution = null
      if (current.snapshot.is_done === chosenIsDone) {
        // A refetch during the request already showed the chosen state as saved.
        remove(challengeId, localDate)
        return { status: 'kept', snapshot: { ...current.snapshot } }
      }
      current.status = 'failed'
      const reason = apiErrorMessage(error, CHALLENGE_ERROR_TEXTS)
      current.error = staysUnknown ? unknownEarlierTry(CHOICE_UNKNOWN_MESSAGE, reason) : reason
      return { status: 'failed', error: current.error }
    }

    if (result.completion.challenge_id !== challengeId || result.completion.local_date !== localDate) {
      record.status = 'failed'
      record.error = UNKNOWN_OUTCOME_MESSAGE
      return { status: 'failed', error: record.error }
    }

    const current = getConflict(challengeId, localDate)
    if (current === record) remove(challengeId, localDate)
    if (auth.generation !== authGeneration || auth.status !== 'authenticated' ||
      result.data_epoch !== pending.dataEpoch || currentEpoch() !== pending.dataEpoch) return { status: 'discarded' }

    await sync.recordMutationAck(result.account_revision, result.data_epoch, authGeneration)
    return { status: 'applied', result }
  }

  return {
    conflicts,
    getConflict,
    hasConflict,
    recordConflict,
    recordFromError,
    observeSaved,
    observeChallengeList,
    observeWeekDays,
    discard,
    resolve,
    reset,
  }
})

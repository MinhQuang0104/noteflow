import { defineStore } from 'pinia'
import { shallowReactive, watch } from 'vue'

import { generateCommandId, markChallengeCompletion, type CompletionMutationResult } from '../api/challenges'
import { isUnknownOutcome, settlesEarlierTry } from '../api/errorMessage'
import { useAccountStore } from './account'
import { useAuthStore } from './auth'
import { useSyncStore } from './sync'

interface CommandRequest {
  readonly command_id: string
  readonly data_epoch: number
  readonly base_version?: number
}

interface CommandResult {
  readonly account_revision: number
  readonly data_epoch: number
}

/** What the caller asks for; the store adds the command ID and the data epoch. */
type CommandContent<TRequest extends CommandRequest> = Omit<TRequest, 'command_id' | 'data_epoch'>

export interface Command<TRequest extends CommandRequest, TResult extends CommandResult> {
  /** The item and the operation, from commandKeys. */
  readonly key: string
  /** The key of a request without an answer that this one continues, when it is not `key`: the lost create of an open form. */
  readonly continues?: string | null
  /**
   * For an edit: the create key of the content the item had before it. It is kept with the request, because a
   * later read may already show the edited content. An acknowledgement proves the item was there, so it settles that create.
   */
  readonly createKey?: string | null
  readonly content: CommandContent<TRequest>
  readonly submit: (request: Readonly<TRequest>) => Promise<TResult>
  /** The version of the item an acknowledgement returned. Without it any acknowledgement is the answer: a create or a delete. */
  readonly versionOf?: (result: TResult) => number
  /** Runs for each acknowledgement that still belongs to this session and data epoch, before anything newer is sent. */
  readonly onAcknowledged?: (result: TResult) => void | Promise<void>
}

export interface SentCommand<TRequest extends CommandRequest, TResult extends CommandResult> {
  readonly request: Readonly<TRequest>
  readonly result: TResult
  /** False when a restore or another session replaced the data meanwhile: the answer no longer applies. */
  readonly accepted: boolean
}

interface KeptCommand {
  readonly ownerId: number | null
  readonly request: Readonly<CommandRequest>
  readonly submit: (request: never) => Promise<unknown>
  readonly createKey: string | null
  /** False only while the first try runs: a refusal of that try ends the command. */
  outcomeUnknown: boolean
}

export interface EventContent {
  readonly name: string
  readonly start_local: string
  readonly end_local: string
  readonly description?: string | null
}

export interface ChallengeContent {
  readonly name: string
  readonly description?: string | null
  readonly target_days: number
}

/** Done or undo of one day, with the version of that day it is based on. */
export interface DayRequest extends CommandRequest {
  readonly base_version: number
  readonly is_done: boolean
}

/** Sends the Done or undo of one day, the same way from every screen. */
export function submitDay(challengeId: string, localDate: string) {
  return ({ base_version, ...request }: Readonly<DayRequest>): Promise<CompletionMutationResult> =>
    markChallengeCompletion(challengeId, localDate, { ...request, base_completion_version: base_version })
}

/** One key per item and operation. A create has no item yet, so its content stands for it. */
export const commandKeys = {
  challengeCreate: (challenge: ChallengeContent) =>
    `challenge:create:${JSON.stringify([challenge.name, challenge.description ?? null, challenge.target_days])}`,
  challengeUpdate: (id: string) => `challenge:${id}:update`,
  /** Setting and cancelling the pending target are one operation: the later one replaces the earlier one. */
  challengeTarget: (id: string) => `challenge:${id}:target`,
  challengeArchive: (id: string) => `challenge:${id}:archive`,
  challengeDay: (id: string, localDate: string) => `challenge:${id}:day:${localDate}`,
  eventCreate: (event: EventContent) =>
    `event:create:${JSON.stringify([event.name, event.start_local, event.end_local, event.description ?? null])}`,
  eventUpdate: (id: string) => `event:${id}:update`,
  eventDelete: (id: string) => `event:${id}:delete`,
  notebookCreate: (name: string) => `notebook:create:${name}`,
  notebookRename: (id: string) => `notebook:${id}:rename`,
  notebookDelete: (id: string) => `notebook:${id}:delete`,
}

/**
 * Keeps, in memory only, each write whose outcome is unknown, so that it
 * outlives the dialog or the screen that sent it. Every caller follows one
 * rule: a kept request is repeated unchanged before anything new is sent for
 * its key. A request belongs to one owner and one data epoch and is never sent
 * for another one; it outlives an expired session, but not a logout.
 */
export const useUnknownCommandsStore = defineStore('unknownCommands', () => {
  const auth = useAuthStore()
  const account = useAccountStore()
  const sync = useSyncStore()
  /** Requests on their way or without an answer; reactive, so a screen sees one settled by another screen. */
  const commands = shallowReactive(new Map<string, KeptCommand>())

  const ownerId = () => auth.owner?.id ?? null
  const dataEpoch = () => account.context?.data_epoch ?? 1

  function find(key: string): KeptCommand | undefined {
    const kept = commands.get(key)
    return kept && kept.ownerId === ownerId() && kept.request.data_epoch === dataEpoch() ? kept : undefined
  }

  /** True while a request of this key has no known outcome in the current data. */
  function isUnknown(key: string): boolean {
    return find(key) !== undefined
  }

  /** The kept request, to show what it asked for; sending it again is up to `send`. */
  function requestOf<TRequest extends CommandRequest>(key: string): Readonly<TRequest> | null {
    return (find(key)?.request as Readonly<TRequest> | undefined) ?? null
  }

  /**
   * The outcome of a request became known in another way, for example because the
   * owner changed the item it created. Known limit: a lost create is matched by
   * its content alone, so an older item with identical content also settles it,
   * and the same content sent again is then a new create.
   */
  function settle(key: string): void {
    commands.delete(key)
  }

  /**
   * The item was there, so the lost create that made it was applied. A kept edit of the item knows
   * the content before it; without one the content shown now, `createKey`, stands for the create.
   */
  function settleCreateOf(updateKey: string, createKey: string): void {
    const edit = find(updateKey)
    const key = edit ? edit.createKey : createKey
    if (key !== null) settle(key)
  }

  /** True when a read shows the day as its kept request asked for, on a version after its base: that outcome is known. */
  function isDayApplied(
    challengeId: string,
    day: { readonly local_date: string; readonly is_done: boolean; readonly completion_version: number },
  ): boolean {
    const request = requestOf<DayRequest>(commandKeys.challengeDay(challengeId, day.local_date))
    return request !== null && request.is_done === day.is_done && day.completion_version > request.base_version
  }

  async function transmit<TRequest extends CommandRequest, TResult extends CommandResult>(
    key: string,
    kept: KeptCommand,
    onAcknowledged: Command<TRequest, TResult>['onAcknowledged'],
  ): Promise<SentCommand<TRequest, TResult>> {
    const generation = auth.generation
    const request = kept.request as Readonly<TRequest>
    commands.set(key, kept)
    // A logout, a restore or the answer to another try may have removed the request meanwhile: it is never put back.
    const release = () => {
      if (commands.get(key) === kept) commands.delete(key)
    }

    let result: TResult
    try {
      result = await (kept.submit as (request: Readonly<TRequest>) => Promise<TResult>)(request)
    } catch (error) {
      if (isUnknownOutcome(error)) kept.outcomeUnknown = true
      else if (!kept.outcomeUnknown || settlesEarlierTry(error)) release()
      throw error
    }

    release()
    const recorded = await sync.recordMutationAck(result.account_revision, result.data_epoch, generation)
    const accepted = recorded && isCurrent(generation, request.data_epoch)
    if (accepted) {
      if (kept.createKey !== null) settle(kept.createKey)
      await onAcknowledged?.(result)
    }
    return { request, result, accepted }
  }

  function isCurrent(generation: number, epoch: number): boolean {
    return auth.generation === generation && dataEpoch() === epoch
  }

  /**
   * Sends a write after the write check of the caller. A kept request goes
   * first, unchanged; while its outcome stays unknown nothing else is sent and
   * its error is thrown. Once it is settled the new request follows, unless the
   * kept one already was the same. The base version only ever rises to the one
   * an acknowledgement returned, so a change made elsewhere stays a conflict
   * and an earlier change of the owner is none.
   */
  async function send<TRequest extends CommandRequest, TResult extends CommandResult>(
    command: Command<TRequest, TResult>,
  ): Promise<SentCommand<TRequest, TResult>> {
    const { key, content, submit, versionOf, onAcknowledged, createKey = null } = command
    const earlierKey = command.continues && isUnknown(command.continues) ? command.continues : key
    const earlier = find(earlierKey)
    if (!earlier) {
      const request = Object.freeze({ ...content, command_id: generateCommandId(), data_epoch: dataEpoch() })
      return transmit(key, { ownerId: ownerId(), request, submit, createKey, outcomeUnknown: false }, onAcknowledged)
    }

    const generation = auth.generation
    const { base_version: base = 0, ...values } = content as { base_version?: number }
    const earlierValues = earlier.request as unknown as Record<string, unknown>
    const sameValues = Object.entries(values).every(([field, value]) => earlierValues[field] === value)
    // Its first try may still be running for a screen that was left.
    earlier.outcomeUnknown = true

    let repeated: SentCommand<TRequest, TResult>
    try {
      repeated = await transmit<TRequest, TResult>(earlierKey, earlier, onAcknowledged)
    } catch (error) {
      const sameRequest = sameValues && base === (earlier.request.base_version ?? 0)
      if (!settlesEarlierTry(error) || sameRequest || !isCurrent(generation, earlier.request.data_epoch)) throw error
      return send({ ...command, continues: null })
    }

    if (!repeated.accepted || !versionOf) return repeated
    const version = versionOf(repeated.result)
    // A caller that already saw a newer version asks for a change of that one.
    if (sameValues && base <= version) return repeated
    // The repeat settled the create of this item; one with the content it saved belongs to another item.
    return send({ ...command, continues: null, createKey: null, content: { ...content, base_version: Math.max(base, version) } })
  }

  // The data of a new epoch is loaded: what was sent into the replaced data can never be sent again.
  watch([() => account.context?.data_epoch, () => sync.epochResetPending], ([epoch, pending]) => {
    if (epoch === undefined || pending) return
    for (const [key, kept] of commands) {
      if (kept.request.data_epoch !== epoch) commands.delete(key)
    }
  })

  watch(() => auth.owner?.id, (id) => {
    if (id === undefined) return
    for (const [key, kept] of commands) {
      if (kept.ownerId !== id) commands.delete(key)
    }
  }, { flush: 'sync' })

  auth.registerPrivateStateReset((reason) => {
    if (reason === 'logout') commands.clear()
  })

  return { isUnknown, requestOf, isDayApplied, settle, settleCreateOf, send }
})

import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

import * as challengesApi from '../api/challenges'
import type { JournalMutationResult, JournalSnapshot, SaveJournalRequest } from '../api/challenges'
import { apiErrorMessage, CHALLENGE_ERROR_TEXTS, fieldErrorMessage, unknownEarlierTry } from '../api/errorMessage'
import { useAccountStore } from './account'
import { useAuthStore, type PrivateStateResetReason } from './auth'
import { useSyncStore } from './sync'

export type JournalDraftStatus = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict' | 'blocked' | 'quarantined'
export type JournalConflictChoice = 'local' | 'server'

export type JournalDraftErrorKind =
  | 'preflight'
  | 'network'
  /** Refused for now (an expired CSRF token, too many requests): the same text can be sent again at once. */
  | 'temporary'
  | 'validation'
  | 'conflict'
  | 'blocked'
  | 'unauthorized'
  | 'unexpected'
  | 'stale_context'

export interface PendingJournalCommand {
  readonly revision: number
  readonly ownerId: number
  readonly authGeneration: number
  readonly dataEpoch: number
  readonly request: Readonly<SaveJournalRequest>
  readonly resolution?: Readonly<PendingJournalResolution>
  /** A try of this command ended without an answer, so the server may have applied it. */
  readonly outcomeUnknown?: boolean
}

export interface PendingJournalResolution {
  readonly choice: JournalConflictChoice
  readonly expectedServerVersion: number
  readonly expectedClientRevision: number
}

export interface JournalDraftRecord {
  ownerId: number
  challengeId: string
  localDate: string
  authGeneration: number
  dataEpoch: number
  text: string
  clientRevision: number
  acknowledgedClientRevision: number
  acknowledgedText: string
  acknowledgedSnapshot: JournalSnapshot
  journalVersion: number
  pendingCommand: PendingJournalCommand | null
  conflictSnapshot: JournalSnapshot | null
  error: { kind: JournalDraftErrorKind; message: string } | null
  status: JournalDraftStatus
  requiresReconciliation: boolean
}

/** A read-only copy of old work; one day can have several, one per restore. */
export interface QuarantinedJournal extends JournalDraftRecord {
  quarantineId: string
}

function resourceKey(ownerId: number, challengeId: string, localDate: string): string {
  return JSON.stringify([ownerId, challengeId, localDate])
}

function isDirtyRecord(record: JournalDraftRecord): boolean {
  return record.clientRevision !== record.acknowledgedClientRevision
}

function needsAttention(record: JournalDraftRecord): boolean {
  return isDirtyRecord(record) ||
    record.pendingCommand !== null ||
    record.status === 'saving' ||
    record.status === 'error' ||
    record.status === 'conflict' ||
    record.status === 'blocked' ||
    record.status === 'quarantined'
}

function errorStatus(error: unknown): number | null {
  return typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number'
    ? error.status
    : null
}

function isValidConflictSnapshot(
  value: unknown,
  challengeId: string,
  localDate: string,
  expectedVersion?: number,
): value is JournalSnapshot {
  return challengesApi.isJournalSnapshot(value) &&
    value.challenge_id === challengeId &&
    value.local_date === localDate &&
    (expectedVersion === undefined || value.journal_version === expectedVersion) &&
    value.journal !== null
}

function sameResolution(left: PendingJournalResolution | undefined, right: PendingJournalResolution): boolean {
  return left?.choice === right.choice &&
    left.expectedServerVersion === right.expectedServerVersion &&
    left.expectedClientRevision === right.expectedClientRevision
}

function sameFrozenResolution(left: PendingJournalResolution | undefined, right: PendingJournalResolution): boolean {
  return left?.choice === right.choice && left.expectedServerVersion === right.expectedServerVersion
}

export const useJournalDraftsStore = defineStore('journalDrafts', () => {
  const auth = useAuthStore()
  const account = useAccountStore()
  const sync = useSyncStore()
  const drafts = ref<Record<string, JournalDraftRecord>>({})
  const inFlight = new Map<string, Promise<void>>()
  /**
   * Journal drafts of an earlier data epoch that still held unsaved work when
   * the epoch changed (a restore), by quarantine ID. Session-only and
   * read-only: they can be read, copied and discarded, never sent again.
   */
  const quarantinedDrafts = ref<Record<string, QuarantinedJournal>>({})
  let quarantineSequence = 0
  /** Drafts held by the write fence, by resource key; each is saved once the fence is released in its epoch. */
  const heldByFence = new Set<string>()

  /** Why nothing is saved now; an earlier try of the command without an answer may have been saved all the same. */
  function notSavedReason(record: JournalDraftRecord, reason: string): string {
    return record.pendingCommand?.outcomeUnknown
      ? unknownEarlierTry('Chưa xác định được kết quả của lần lưu trước.', reason)
      : reason
  }

  function holdForFence(key: string, record: JournalDraftRecord, reason: string): void {
    heldByFence.add(key)
    record.error = { kind: 'preflight', message: notSavedReason(record, reason) }
    record.status = record.pendingCommand === null ? 'dirty' : 'blocked'
  }

  function getCurrentKey(challengeId: string, localDate: string): string | null {
    if (auth.status !== 'authenticated' || !auth.owner) return null
    return resourceKey(auth.owner.id, challengeId, localDate)
  }

  function getDraft(challengeId: string, localDate: string): JournalDraftRecord | undefined {
    const key = getCurrentKey(challengeId, localDate)
    const record = key ? drafts.value[key] : undefined
    if (!record || record.requiresReconciliation || record.authGeneration !== auth.generation) return undefined
    return record
  }

  function acknowledgeSnapshot(
    record: JournalDraftRecord,
    snapshot: JournalSnapshot,
    dataEpoch: number,
  ): void {
    const text = snapshot.journal ?? ''
    record.text = text
    record.acknowledgedText = text
    record.acknowledgedSnapshot = snapshot
    record.acknowledgedClientRevision = record.clientRevision
    record.journalVersion = snapshot.journal_version
    record.dataEpoch = dataEpoch
    record.authGeneration = auth.generation
    record.pendingCommand = null
    record.conflictSnapshot = null
    record.error = null
    record.status = 'saved'
    record.requiresReconciliation = false
  }

  /** Brings a draft of an earlier session of the same data epoch into this one. */
  function reconcileExisting(
    record: JournalDraftRecord,
    loaded: JournalSnapshot,
    ownerId: number,
    dataEpoch: number,
  ): void {
    // Within one epoch the version only grows: a lower one is a late answer.
    const snapshot = loaded.journal_version < record.journalVersion ? record.acknowledgedSnapshot : loaded
    record.requiresReconciliation = false
    record.authGeneration = auth.generation

    if (record.ownerId !== ownerId) {
      record.requiresReconciliation = true
      quarantine(record, 'Bản nháp này thuộc chủ tài khoản khác và tiếp tục bị ẩn.')
      return
    }

    const pending = record.pendingCommand
    if (pending) {
      if (pending.ownerId !== ownerId || pending.dataEpoch !== dataEpoch) {
        quarantine(record, 'Yêu cầu chưa rõ kết quả thuộc chủ tài khoản hoặc chu kỳ dữ liệu khác; không thể gửi lại.')
        return
      }

      // Keep the request byte-for-byte stable; only the authenticated callback fence is refreshed.
      record.pendingCommand = Object.freeze({ ...pending, authGeneration: auth.generation, outcomeUnknown: true })
      record.error = {
        kind: 'network',
        message: 'Chưa xác định được kết quả lưu. Sau khi đối chiếu, lần thử lại sẽ gửi đúng yêu cầu cũ.',
      }
      record.status = 'error'
      return
    }

    if (isDirtyRecord(record) && record.text !== record.acknowledgedText) {
      if (snapshot.journal_version !== record.journalVersion) {
        record.conflictSnapshot = snapshot
        record.error = {
          kind: 'conflict',
          message: 'Nhật ký đã thay đổi trên máy chủ. Bản nháp hiện tại được giữ lại để xử lý.',
        }
        record.status = 'conflict'
        return
      }

      record.acknowledgedSnapshot = snapshot
      record.acknowledgedText = snapshot.journal ?? ''
      record.journalVersion = snapshot.journal_version
      record.error = null
      record.conflictSnapshot = null
      record.status = 'dirty'
      return
    }

    acknowledgeSnapshot(record, snapshot, dataEpoch)
  }

  function hydrate(snapshot: JournalSnapshot): JournalDraftRecord | null {
    if (auth.status !== 'authenticated' || !auth.owner || account.status !== 'ready' || !account.context) {
      return null
    }

    const ownerId = auth.owner.id
    const key = resourceKey(ownerId, snapshot.challenge_id, snapshot.local_date)
    const stored = drafts.value[key]
    // Old work never moves into the restored data: it is kept as a copy and the restored journal starts a new draft.
    if (stored && stored.dataEpoch !== account.context.data_epoch) retire(key, stored)
    const existing = drafts.value[key]
    if (existing) {
      if (existing.requiresReconciliation || existing.authGeneration !== auth.generation) {
        reconcileExisting(existing, snapshot, ownerId, account.context.data_epoch)
        return existing
      }

      if (isDirtyRecord(existing) || existing.pendingCommand || existing.status === 'conflict' || existing.status === 'quarantined') {
        return existing
      }

      // Within one epoch the version only grows: a lower one is a late answer.
      if (snapshot.journal_version < existing.journalVersion) return existing

      existing.text = snapshot.journal ?? ''
      existing.acknowledgedText = snapshot.journal ?? ''
      existing.acknowledgedSnapshot = snapshot
      existing.acknowledgedClientRevision = existing.clientRevision
      existing.journalVersion = snapshot.journal_version
      existing.dataEpoch = account.context.data_epoch
      existing.authGeneration = auth.generation
      existing.error = null
      existing.conflictSnapshot = null
      existing.status = 'saved'
      return existing
    }

    const text = snapshot.journal ?? ''
    const record: JournalDraftRecord = {
      ownerId,
      challengeId: snapshot.challenge_id,
      localDate: snapshot.local_date,
      authGeneration: auth.generation,
      dataEpoch: account.context.data_epoch,
      text,
      clientRevision: 0,
      acknowledgedClientRevision: 0,
      acknowledgedText: text,
      acknowledgedSnapshot: snapshot,
      journalVersion: snapshot.journal_version,
      pendingCommand: null,
      conflictSnapshot: null,
      error: null,
      status: 'saved',
      requiresReconciliation: false,
    }
    drafts.value[key] = record
    return record
  }

  function setDraftText(challengeId: string, localDate: string, text: string): void {
    const key = getCurrentKey(challengeId, localDate)
    const record = key ? drafts.value[key] : undefined
    if (
      !record ||
      record.requiresReconciliation ||
      record.authGeneration !== auth.generation ||
      record.text === text
    ) return

    record.text = text
    record.clientRevision += 1

    if (record.status === 'saving' || record.pendingCommand || record.status === 'conflict' || record.status === 'quarantined') {
      return
    }

    record.error = null
    record.status = isDirtyRecord(record) ? 'dirty' : 'saved'
    settleUnchanged(record)
  }

  function isDirty(challengeId: string, localDate: string): boolean {
    const record = getDraft(challengeId, localDate)
    return record ? isDirtyRecord(record) : false
  }

  function useServerSnapshot(challengeId: string, localDate: string): void {
    const record = getDraft(challengeId, localDate)
    const snapshot = record?.conflictSnapshot
    if (
      !record ||
      !snapshot ||
      snapshot.challenge_id !== challengeId ||
      snapshot.local_date !== localDate ||
      auth.status !== 'authenticated' ||
      record.authGeneration !== auth.generation ||
      account.status !== 'ready' ||
      !account.context ||
      record.dataEpoch !== account.context.data_epoch ||
      !isValidConflictSnapshot(snapshot, challengeId, localDate)
    ) return

    const text = snapshot.journal ?? ''
    record.text = text
    record.acknowledgedText = text
    record.acknowledgedSnapshot = snapshot
    record.acknowledgedClientRevision = record.clientRevision
    record.journalVersion = snapshot.journal_version
    record.dataEpoch = account.context?.data_epoch ?? record.dataEpoch
    record.authGeneration = auth.generation
    record.pendingCommand = null
    record.conflictSnapshot = null
    record.error = null
    record.status = 'saved'
    record.requiresReconciliation = false
  }

  function quarantine(record: JournalDraftRecord, message: string): void {
    record.status = 'quarantined'
    record.error = { kind: 'stale_context', message }
  }

  /**
   * Takes a draft of another data epoch out of the live drafts. One with
   * unsaved work is kept as a read-only copy under its own ID, so a second
   * restore never replaces the copy of an earlier one; a clean one is dropped.
   */
  function retire(key: string, record: JournalDraftRecord): void {
    heldByFence.delete(key)
    inFlight.delete(key)
    delete drafts.value[key]
    if (!needsAttention(record)) return

    const quarantineId = String(++quarantineSequence)
    const copy: QuarantinedJournal = {
      ...record,
      quarantineId,
      pendingCommand: null,
      conflictSnapshot: null,
      requiresReconciliation: false,
    }
    quarantine(copy, 'Dữ liệu tài khoản đã được thay thế bằng bản khôi phục. Nhật ký cũ được giữ lại để đọc và sao chép; nó không bao giờ được gửi lại.')
    quarantinedDrafts.value[quarantineId] = copy
  }

  /** A draft whose text is the saved text again has nothing to save, unless a command or a conflict is still open. */
  function settleUnchanged(record: JournalDraftRecord): void {
    if (
      record.pendingCommand || record.conflictSnapshot || record.requiresReconciliation ||
      record.status === 'saving' || record.status === 'conflict' || record.status === 'quarantined' ||
      record.text !== record.acknowledgedText
    ) return
    record.acknowledgedClientRevision = record.clientRevision
    record.error = null
    record.status = 'saved'
  }

  function cancelResolution(record: JournalDraftRecord, message: string): void {
    record.pendingCommand = null
    record.error = { kind: 'conflict', message }
    record.status = 'conflict'
  }

  function resolutionContextMatches(
    record: JournalDraftRecord,
    challengeId: string,
    localDate: string,
    expectedServerVersion: number,
    expectedClientRevision: number,
  ): boolean {
    return auth.status === 'authenticated' &&
      auth.owner?.id === record.ownerId &&
      record.authGeneration === auth.generation &&
      record.challengeId === challengeId &&
      record.localDate === localDate &&
      record.clientRevision === expectedClientRevision &&
      account.status === 'ready' &&
      account.context !== null &&
      record.dataEpoch === account.context.data_epoch &&
      isValidConflictSnapshot(record.conflictSnapshot, challengeId, localDate, expectedServerVersion)
  }

  function handleSaveError(record: JournalDraftRecord, error: unknown): void {
    const status = errorStatus(error)
    const apiError = error instanceof challengesApi.ChallengeApiError ? error : null
    const code = apiError?.problem?.code

    if (status === 409 && code === 'version_conflict') {
      const currentVersion = apiError?.problem?.current_version
      const currentSnapshot = apiError?.problem?.current_snapshot
      if (!isValidConflictSnapshot(currentSnapshot, record.challengeId, record.localDate, currentVersion)) {
        record.pendingCommand = null
        record.error = { kind: 'validation', message: 'Phản hồi xung đột nhật ký không hợp lệ; bản nháp được giữ lại để đối chiếu.' }
        record.status = 'error'
        return
      }

      record.pendingCommand = null
      record.conflictSnapshot = currentSnapshot
      record.error = {
        kind: 'conflict',
        message: 'Nhật ký đã thay đổi trên máy chủ. Bản nháp hiện tại được giữ lại để xử lý.',
      }
      record.status = 'conflict'
      return
    }

    if (status === 409 && code === 'stale_data_epoch') {
      record.pendingCommand = null
      quarantine(record, 'Chu kỳ dữ liệu tài khoản đã thay đổi. Bản nháp được giữ lại và chưa thể gửi lại.')
      return
    }

    if (status === 422) {
      record.pendingCommand = null
      const message = fieldErrorMessage(apiError?.validation?.errors?.journal, 'Dữ liệu nhật ký không hợp lệ.')
      record.error = { kind: 'validation', message }
      record.status = 'error'
      return
    }

    if (status === 423) {
      const message = apiErrorMessage(error)
      const pending = record.pendingCommand
      if (pending?.resolution && !pending.outcomeUnknown) {
        // Refused and never applied: either side can be chosen again, with a new command.
        cancelResolution(record, message)
        return
      }
      // An earlier try of this command may have been applied; this refusal says nothing about it.
      record.error = { kind: 'blocked', message: notSavedReason(record, message) }
      record.status = 'blocked'
      return
    }

    if (status === 401 || status === 403) {
      record.error = {
        kind: 'unauthorized',
        message: notSavedReason(record, 'Phiên làm việc không còn hợp lệ. Hãy đăng nhập lại.'),
      }
      record.status = 'blocked'
      return
    }

    if (status === 419 || status === 429) {
      const message = status === 419
        ? 'Phiên bảo mật đã hết hạn nên nhật ký chưa được lưu. Bản nháp được giữ lại; hãy thử lại.'
        : 'Quá nhiều yêu cầu nên nhật ký chưa được lưu. Bản nháp được giữ lại; hãy chờ một lát rồi thử lại.'
      const pending = record.pendingCommand
      // Refused before it was applied, so the next save is a new command. Only a command that an
      // earlier try may have applied is kept: this refusal says nothing about that try.
      if (pending && !pending.outcomeUnknown) {
        if (pending.resolution) {
          cancelResolution(record, message)
          return
        }
        record.pendingCommand = null
      }
      record.error = {
        kind: 'temporary',
        message: record.pendingCommand ? `Chưa xác định được kết quả của lần lưu trước. ${apiErrorMessage(error)}` : message,
      }
      record.status = 'error'
      return
    }

    // A 408 leaves the outcome unknown, like a lost answer.
    if (status !== null && status >= 400 && status < 500 && status !== 408) {
      record.pendingCommand = null
      record.error = { kind: 'unexpected', message: apiErrorMessage(error, CHALLENGE_ERROR_TEXTS) }
      record.status = 'error'
      return
    }

    // A transport/server failure can happen after the server committed. Preserve the exact command.
    if (record.pendingCommand) record.pendingCommand = Object.freeze({ ...record.pendingCommand, outcomeUnknown: true })
    record.error = { kind: 'network', message: 'Chưa xác định được kết quả lưu. Lần thử lại sẽ gửi lại đúng yêu cầu cũ.' }
    record.status = 'error'
  }

  async function performSave(
    key: string,
    record: JournalDraftRecord,
    ownerIdAtStart: number,
    authGenerationAtStart: number,
    revisionAtStart: number,
    textAtStart: string,
    journalVersionAtStart: number,
    resolutionAtStart?: PendingJournalResolution,
  ): Promise<void> {
    let preflight: { allowed: boolean; reason?: string; fenced?: boolean }
    try {
      preflight = await sync.reconcileBeforeWrite()
    } catch {
      preflight = { allowed: false, reason: 'Không thể đồng bộ trạng thái mới nhất trước khi ghi.' }
    }

    if (drafts.value[key] !== record || record.requiresReconciliation || record.status === 'quarantined') return
    if (!preflight.allowed && preflight.fenced && !resolutionAtStart) {
      holdForFence(key, record, preflight.reason ?? 'Tài khoản đang tạm khóa ghi. Nhật ký được giữ lại và chưa được lưu.')
      return
    }
    if (!preflight.allowed) {
      record.error = {
        kind: 'preflight',
        message: notSavedReason(record, preflight.reason ?? 'Chưa thể lưu nhật ký. Hãy thử lại sau.'),
      }
      record.status = 'blocked'
      return
    }

    if (
      auth.status !== 'authenticated' ||
      auth.generation !== authGenerationAtStart ||
      auth.owner?.id !== ownerIdAtStart
    ) {
      record.requiresReconciliation = true
      quarantine(record, 'Phiên hoặc chủ tài khoản đã thay đổi. Bản nháp chưa được gửi trong phiên mới.')
      return
    }

    if (
      !resolutionAtStart && account.status === 'ready' && account.context &&
      (account.context.write_state !== 'open' || sync.writeFenceHeld)
    ) {
      holdForFence(key, record, sync.writeFenceReason ?? 'Tài khoản đang tạm khóa ghi. Nhật ký được giữ lại và chưa được lưu.')
      return
    }
    if (account.status !== 'ready' || !account.context || account.context.write_state !== 'open') {
      record.error = { kind: 'preflight', message: notSavedReason(record, 'Ngữ cảnh tài khoản chưa sẵn sàng để ghi.') }
      record.status = 'blocked'
      return
    }

    const currentEpoch = account.context.data_epoch
    if (record.dataEpoch !== currentEpoch) {
      quarantine(record, 'Chu kỳ dữ liệu tài khoản đã đổi. Bản nháp được giữ lại, không tự chuyển sang chu kỳ mới.')
      return
    }
    heldByFence.delete(key)

    if (resolutionAtStart && !resolutionContextMatches(
      record,
      record.challengeId,
      record.localDate,
      resolutionAtStart.expectedServerVersion,
      resolutionAtStart.expectedClientRevision,
    )) {
      cancelResolution(record, 'Bản xung đột đã thay đổi trong lúc chuẩn bị gửi. Hãy đối chiếu lại lựa chọn.')
      return
    }

    let pending = record.pendingCommand
    if (pending) {
      if (resolutionAtStart && !sameResolution(pending.resolution, resolutionAtStart)) {
        cancelResolution(record, 'Yêu cầu xử lý xung đột không còn khớp với lựa chọn hiện tại.')
        return
      }
      if (
        pending.ownerId !== ownerIdAtStart ||
        pending.authGeneration !== authGenerationAtStart ||
        pending.dataEpoch !== currentEpoch
      ) {
        quarantine(record, 'Yêu cầu đang chờ thuộc phiên hoặc chu kỳ dữ liệu cũ; không gửi lại tự động.')
        return
      }
    } else {
      const request: Readonly<SaveJournalRequest> = Object.freeze({
        command_id: challengesApi.generateCommandId(),
        data_epoch: currentEpoch,
        base_version: resolutionAtStart?.expectedServerVersion ?? journalVersionAtStart,
        journal: textAtStart,
      })
      pending = Object.freeze({
        revision: revisionAtStart,
        ownerId: ownerIdAtStart,
        authGeneration: authGenerationAtStart,
        dataEpoch: currentEpoch,
        request,
        ...(resolutionAtStart ? { resolution: Object.freeze({ ...resolutionAtStart }) } : {}),
      })
      record.pendingCommand = pending
    }

    let result: JournalMutationResult
    try {
      result = await challengesApi.saveChallengeJournal(record.challengeId, record.localDate, pending.request)
    } catch (error) {
      if (drafts.value[key] !== record || record.requiresReconciliation || record.pendingCommand !== pending) return
      if (errorStatus(error) === 401) {
        try {
          await auth.refreshSession()
        } catch {
          // A failed session refresh is still a blocked write; never retry the mutation here.
        }
        if (record.requiresReconciliation || auth.status !== 'authenticated') return
      }
      if (
        auth.status !== 'authenticated' ||
        auth.generation !== pending.authGeneration ||
        auth.owner?.id !== pending.ownerId
      ) {
        record.requiresReconciliation = true
        quarantine(record, 'Phản hồi lỗi thuộc phiên cũ; yêu cầu chưa được gửi lại trong phiên mới.')
        return
      }
      if (!account.context || account.context.data_epoch !== pending.dataEpoch) {
        quarantine(record, 'Phản hồi lỗi thuộc chu kỳ dữ liệu cũ; bản nháp chưa được gửi lại.')
        return
      }
      handleSaveError(record, error)
      return
    }

    if (drafts.value[key] !== record || record.requiresReconciliation || record.pendingCommand !== pending) return
    if (
      auth.status !== 'authenticated' ||
      auth.generation !== pending.authGeneration ||
      auth.owner?.id !== pending.ownerId
    ) {
      record.requiresReconciliation = true
      quarantine(record, 'Phản hồi lưu thuộc phiên cũ; bản nháp chưa được đánh dấu là đã lưu.')
      return
    }

    if (
      result.data_epoch !== pending.dataEpoch ||
      !account.context ||
      account.context.data_epoch !== pending.dataEpoch
    ) {
      quarantine(record, 'Phản hồi lưu thuộc chu kỳ dữ liệu cũ; bản nháp chưa được đánh dấu là đã lưu.')
      return
    }

    if (result.journal.challenge_id !== record.challengeId || result.journal.local_date !== record.localDate) {
      quarantine(record, 'Phản hồi lưu không khớp với nhật ký đang gửi; bản nháp được giữ lại.')
      return
    }

    const ackAccepted = await sync.recordMutationAck(result.account_revision, result.data_epoch, pending.authGeneration)
    if (drafts.value[key] !== record || record.requiresReconciliation || record.pendingCommand !== pending) return
    if (
      !ackAccepted ||
      auth.status !== 'authenticated' ||
      auth.generation !== pending.authGeneration ||
      auth.owner?.id !== pending.ownerId ||
      !account.context ||
      account.context.data_epoch !== pending.dataEpoch
    ) {
      if (drafts.value[key] === record) {
        if (
          auth.status !== 'authenticated' ||
          auth.generation !== pending.authGeneration ||
          auth.owner?.id !== pending.ownerId
        ) record.requiresReconciliation = true
        quarantine(record, 'Phản hồi lưu thuộc phiên hoặc chu kỳ dữ liệu đã đổi; bản nháp được giữ lại.')
      }
      return
    }

    const acknowledgedText = result.journal.journal ?? ''
    record.acknowledgedClientRevision = pending.revision
    record.acknowledgedText = acknowledgedText
    record.acknowledgedSnapshot = result.journal
    record.journalVersion = result.journal.journal_version
    record.pendingCommand = null
    record.conflictSnapshot = null
    record.error = null

    if (record.clientRevision === pending.revision) {
      record.text = acknowledgedText
      record.status = 'saved'
    } else {
      record.status = 'dirty'
      settleUnchanged(record)
    }
  }

  function save(challengeId: string, localDate: string): Promise<void> {
    const key = getCurrentKey(challengeId, localDate)
    const record = key ? drafts.value[key] : undefined
    if (!key || !record || (!isDirtyRecord(record) && !record.pendingCommand)) return Promise.resolve()
    if (record.requiresReconciliation || record.status === 'conflict' || record.status === 'quarantined') return Promise.resolve()
    if (
      record.status === 'error' && !record.pendingCommand &&
      record.error?.kind !== 'network' && record.error?.kind !== 'temporary'
    ) return Promise.resolve()
    if (record.authGeneration !== auth.generation) {
      record.requiresReconciliation = true
      quarantine(record, 'Bản nháp thuộc phiên xác thực cũ. Hãy tải lại và đối chiếu dữ liệu trước khi tiếp tục.')
      return Promise.resolve()
    }

    const existing = inFlight.get(key)
    if (existing) return existing

    // A known closed fence holds the draft without a preflight; it is saved when the fence is released.
    if (sync.writeFenceHeld) {
      holdForFence(key, record, sync.writeFenceReason ?? 'Tài khoản đang tạm khóa ghi. Nhật ký được giữ lại và chưa được lưu.')
      return Promise.resolve()
    }

    const ownerIdAtStart = record.ownerId
    const authGenerationAtStart = auth.generation
    const revisionAtStart = record.clientRevision
    const textAtStart = record.text
    const journalVersionAtStart = record.journalVersion
    record.status = 'saving'
    record.error = null

    const operation = performSave(
      key,
      record,
      ownerIdAtStart,
      authGenerationAtStart,
      revisionAtStart,
      textAtStart,
      journalVersionAtStart,
    ).finally(() => {
      if (inFlight.get(key) === operation) inFlight.delete(key)
      if (drafts.value[key] !== record) return
      if (record.status === 'saving') record.status = isDirtyRecord(record) ? 'dirty' : 'saved'
      // The owner may have typed the saved text back while this save was refused or held.
      settleUnchanged(record)
    })
    inFlight.set(key, operation)
    return operation
  }

  function resolveConflict(
    challengeId: string,
    localDate: string,
    choice: JournalConflictChoice,
    expectedServerVersion: number,
    expectedClientRevision: number,
  ): Promise<void> {
    const key = getCurrentKey(challengeId, localDate)
    const record = key ? drafts.value[key] : undefined
    if (!key || !record || (choice !== 'local' && choice !== 'server') ||
      !Number.isInteger(expectedServerVersion) || expectedServerVersion < 0 ||
      !Number.isInteger(expectedClientRevision) || expectedClientRevision < 0) return Promise.resolve()

    const existing = inFlight.get(key)
    if (existing) return existing

    const pendingResolution = record.pendingCommand?.resolution
    const requestedResolution: PendingJournalResolution = {
      choice,
      expectedServerVersion,
      expectedClientRevision,
    }
    if (pendingResolution) {
      // Replay the frozen command even when the user has typed a newer local revision.
      return sameFrozenResolution(pendingResolution, requestedResolution) ? save(challengeId, localDate) : Promise.resolve()
    }

    if (!resolutionContextMatches(record, challengeId, localDate, expectedServerVersion, expectedClientRevision)) {
      cancelResolution(record, 'Bản xung đột không còn khớp với phiên bản hoặc bản nháp đang hiển thị.')
      return Promise.resolve()
    }

    const snapshot = record.conflictSnapshot!
    const selectedText = choice === 'local' ? record.text : snapshot.journal
    if (selectedText === null || selectedText.length === 0) {
      record.error = { kind: 'validation', message: 'Không thể gửi lựa chọn nhật ký rỗng hoặc thiếu nội dung.' }
      record.status = 'error'
      return Promise.resolve()
    }

    const ownerIdAtStart = record.ownerId
    const authGenerationAtStart = auth.generation
    const revisionAtStart = record.clientRevision
    const journalVersionAtStart = record.journalVersion
    record.status = 'saving'
    record.error = null

    const operation = performSave(
      key,
      record,
      ownerIdAtStart,
      authGenerationAtStart,
      revisionAtStart,
      selectedText,
      journalVersionAtStart,
      requestedResolution,
    ).finally(() => {
      if (inFlight.get(key) === operation) inFlight.delete(key)
      if (drafts.value[key] === record && record.status === 'saving') {
        record.status = isDirtyRecord(record) ? 'dirty' : 'saved'
      }
    })
    inFlight.set(key, operation)
    return operation
  }

  /**
   * A new data epoch (a restore): every journal draft of an earlier epoch that
   * still holds unsaved text, a pending command, a retry or a conflict leaves
   * the live drafts for the quarantine with its text kept and its command
   * cancelled, so an in-flight save, retry or ACK finds it gone. A clean draft
   * of an earlier epoch is dropped; the refetched journal seeds a fresh one.
   */
  function quarantineEpoch(_previousEpoch: number, nextEpoch: number): void {
    for (const [key, record] of Object.entries(drafts.value)) {
      if (record.dataEpoch !== nextEpoch) retire(key, record)
    }
  }

  /** The current owner's epoch-quarantined drafts of a challenge day, oldest first and read-only. */
  function getQuarantined(challengeId: string, localDate: string): QuarantinedJournal[] {
    return quarantinedJournals().filter((record) => record.challengeId === challengeId && record.localDate === localDate)
  }

  /** The current owner's epoch-quarantined journal drafts, oldest first. */
  function quarantinedJournals(): QuarantinedJournal[] {
    if (auth.status !== 'authenticated' || !auth.owner) return []
    const ownerId = auth.owner.id
    return Object.values(quarantinedDrafts.value).filter((record) => record.ownerId === ownerId)
  }

  /** Discards one epoch-quarantined journal draft after the owner read or copied it. Nothing is sent. */
  function discardQuarantined(quarantineId: string): boolean {
    if (!quarantinedJournals().some((record) => record.quarantineId === quarantineId)) return false
    delete quarantinedDrafts.value[quarantineId]
    return true
  }

  /** The current owner's journal drafts that hold anything the server has not confirmed, also ones waiting for reconciliation. */
  function unsavedJournals(): JournalDraftRecord[] {
    if (auth.status !== 'authenticated' || !auth.owner) return []
    const ownerId = auth.owner.id
    return Object.values(drafts.value).filter((record) => record.ownerId === ownerId && needsAttention(record))
  }

  /** The unsaved draft of a challenge day, also when the day no longer accepts writes; for reading and copying. */
  function getUnsaved(challengeId: string, localDate: string): JournalDraftRecord | undefined {
    return unsavedJournals().find((record) => record.challengeId === challengeId && record.localDate === localDate)
  }

  /**
   * Drops the unsaved changes of a challenge day and returns to the newest
   * saved text known here. Nothing is sent. False when there is no draft, or
   * while a save of it is running.
   */
  function discardChanges(challengeId: string, localDate: string): boolean {
    const key = getCurrentKey(challengeId, localDate)
    const record = key ? drafts.value[key] : undefined
    if (!key || !record || inFlight.has(key) || record.status === 'saving') return false

    heldByFence.delete(key)
    if (
      record.requiresReconciliation ||
      record.authGeneration !== auth.generation ||
      record.dataEpoch !== account.context?.data_epoch
    ) {
      // Its saved text may be outdated as well: the next loaded journal starts a fresh draft.
      delete drafts.value[key]
      return true
    }
    acknowledgeSnapshot(record, record.conflictSnapshot ?? record.acknowledgedSnapshot, record.dataEpoch)
    return true
  }

  /** Saves each journal draft the fence held, once, when the fence is released in its data epoch. */
  function resumeHeldDrafts(dataEpoch: number): void {
    const held = [...heldByFence]
    heldByFence.clear()
    for (const key of held) {
      const record = drafts.value[key]
      if (!record || record.dataEpoch !== dataEpoch || record.status === 'quarantined' || record.requiresReconciliation) continue
      if (auth.status !== 'authenticated' || auth.owner?.id !== record.ownerId) continue
      record.error = null
      void save(record.challengeId, record.localDate)
    }
  }

  sync.onDataEpochChange(quarantineEpoch)
  sync.onWritesResumed(resumeHeldDrafts)

  // After a new login the restore is already part of the first account context, so no epoch change is
  // reported: the drafts of the ended session are compared here, also when their day is never opened.
  watch(
    [() => auth.status, () => auth.owner?.id, () => account.status, () => account.context?.data_epoch],
    () => {
      const epoch = account.context?.data_epoch
      if (auth.status !== 'authenticated' || !auth.owner || account.status !== 'ready' || epoch === undefined) return
      const ownerId = auth.owner.id
      for (const [key, record] of Object.entries(drafts.value)) {
        if (record.ownerId === ownerId && record.requiresReconciliation && record.dataEpoch !== epoch) retire(key, record)
      }
    },
  )

  /** The owner whose session expired last; only that owner's drafts count as retained. */
  const expiredOwnerId = ref<number | null>(null)

  function reset(reason: PrivateStateResetReason = 'logout'): void {
    heldByFence.clear()
    if (reason === 'session_expired') {
      expiredOwnerId.value = auth.owner?.id ?? expiredOwnerId.value
      for (const record of Object.values(drafts.value)) {
        record.requiresReconciliation = true
        if (needsAttention(record)) {
          quarantine(record, 'Phiên đã hết hạn. Bản nháp được giữ trong bộ nhớ và chỉ mở lại sau khi đối chiếu tài khoản.')
        }
      }
      inFlight.clear()
      return
    }

    drafts.value = {}
    quarantinedDrafts.value = {}
    inFlight.clear()
  }

  function hasUnsavedDrafts(): boolean {
    return auth.owner ? ownerNeedsAttention(auth.owner.id) : false
  }

  /** After the session expired and until the next login: whether it left drafts that would be lost with this page. */
  function hasRetainedDrafts(): boolean {
    return !auth.owner && expiredOwnerId.value !== null && ownerNeedsAttention(expiredOwnerId.value)
  }

  function ownerNeedsAttention(ownerId: number): boolean {
    return Object.values(drafts.value).some(record => record.ownerId === ownerId && needsAttention(record)) ||
      Object.values(quarantinedDrafts.value).some(record => record.ownerId === ownerId)
  }

  auth.registerPrivateStateReset(reset)

  return {
    drafts,
    quarantinedDrafts,
    quarantinedJournals,
    getQuarantined,
    discardQuarantined,
    unsavedJournals,
    getUnsaved,
    discardChanges,
    getDraft,
    hydrate,
    setDraftText,
    isDirty,
    useServerSnapshot,
    save,
    resolveConflict,
    reset,
    hasUnsavedDrafts,
    hasRetainedDrafts,
  }
})

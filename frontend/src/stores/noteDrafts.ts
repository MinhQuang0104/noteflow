import type { QueryClient } from '@tanstack/vue-query'
import { defineStore } from 'pinia'
import { ref } from 'vue'

import * as challengesApi from '../api/challenges'
import type { NotebookListResult } from '../api/notebooks'
import * as notesApi from '../api/notes'
import type {
  CreateNoteRequest,
  Note,
  NoteDeletionResult,
  NoteListResult,
  NoteMutationResult,
  UpdateNoteRequest,
} from '../api/notes'
import { queryClient as defaultQueryClient } from '../queryClient'
import { useAccountStore } from './account'
import { useAuthStore, type PrivateStateResetReason } from './auth'
import { useSyncStore } from './sync'

/** Autosave runs this long after the last edit of a note (Epic AC, AD-7). */
export const NOTE_SAVE_DELAY_MS = 800

export type NoteDraftStatus = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict' | 'blocked' | 'quarantined'

export type NoteDraftErrorKind =
  | 'preflight'
  | 'network'
  | 'validation'
  | 'conflict'
  | 'blocked'
  | 'unauthorized'
  | 'unexpected'
  | 'stale_context'

export type PendingNoteCommand =
  | {
    readonly kind: 'create'
    readonly revision: number
    readonly ownerId: number
    readonly authGeneration: number
    readonly dataEpoch: number
    readonly request: Readonly<CreateNoteRequest>
  }
  | {
    readonly kind: 'update'
    readonly noteId: string
    readonly revision: number
    readonly ownerId: number
    readonly authGeneration: number
    readonly dataEpoch: number
    readonly request: Readonly<UpdateNoteRequest>
  }

export interface NoteDraftRecord {
  /** Stable in-memory identity; never changes, even when a new note gets its server ID. */
  localId: string
  ownerId: number
  /** Client ID of a brand-new note; kept after the create is acknowledged so callers can resolve it. */
  clientId: string | null
  /** Server ID; null until the create of a brand-new note is acknowledged. */
  noteId: string | null
  notebookId: string
  authGeneration: number
  dataEpoch: number
  title: string
  body: string
  clientRevision: number
  acknowledgedClientRevision: number
  /** Acknowledged server row_version; null for a note the server has not created yet. */
  acknowledgedVersion: number | null
  acknowledgedNote: Note | null
  pendingCommand: PendingNoteCommand | null
  conflictSnapshot: Note | null
  error: { kind: NoteDraftErrorKind; message: string } | null
  status: NoteDraftStatus
  requiresReconciliation: boolean
}

export interface NoteDraftEdit {
  title?: string
  body?: string
}

/**
 * Why a move or delete did not happen. Every failure keeps the note in its
 * notebook and keeps its draft; none of them is ever reported as success.
 * - conflict: the note changed elsewhere; snapshot is the current note.
 * - not_found: the note or the target notebook does not exist for the owner.
 * - blocked: the account refused writes for now (preflight, write fence, session).
 * - unknown: the outcome is not known (network, server or contract failure).
 * - stale_context: the session or data epoch changed while the command ran.
 * - invalid: the server rejected the request as invalid.
 * - unavailable: the note cannot take this command now (not created yet,
 *   another move or delete running, conflicting or quarantined draft).
 */
export type NoteCommandFailureReason =
  | 'conflict'
  | 'not_found'
  | 'blocked'
  | 'unknown'
  | 'stale_context'
  | 'invalid'
  | 'unavailable'

export interface NoteCommandFailure {
  readonly ok: false
  readonly reason: NoteCommandFailureReason
  readonly message: string
  readonly snapshot?: Note
}

export type NoteMoveOutcome = { readonly ok: true; readonly note: Note } | NoteCommandFailure

export type NoteDeleteOutcome =
  | { readonly ok: true; readonly deletedNoteId: string; readonly notebookId: string }
  | NoteCommandFailure

const CLIENT_ID_PREFIX = 'client:'

function resourceKey(ownerId: number, draftId: string): string {
  return JSON.stringify([ownerId, draftId])
}

function keyOf(record: NoteDraftRecord): string {
  return resourceKey(record.ownerId, record.noteId ?? record.clientId ?? record.localId)
}

function isDirtyRecord(record: NoteDraftRecord): boolean {
  return record.clientRevision !== record.acknowledgedClientRevision
}

function isBlankUncreated(record: NoteDraftRecord): boolean {
  return record.noteId === null &&
    record.pendingCommand === null &&
    record.title.trim() === '' &&
    record.body.trim() === ''
}

function needsAttention(record: NoteDraftRecord): boolean {
  if (isBlankUncreated(record) && record.status !== 'quarantined') return false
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

let localSequence = 0

function nextLocalId(): string {
  localSequence += 1
  return `local-${localSequence}`
}

export const useNoteDraftsStore = defineStore('noteDrafts', () => {
  const auth = useAuthStore()
  const account = useAccountStore()
  const sync = useSyncStore()
  const drafts = ref<Record<string, NoteDraftRecord>>({})
  /** Client-ID key of a created note → its server-ID key. */
  const aliases = new Map<string, string>()
  /**
   * Until a create is acknowledged: the server-ID key of a listed note → the
   * client-ID key of the brand-new draft whose create committed it. A link is
   * followed only while that draft still belongs to the current session.
   */
  const createLinks = new Map<string, string>()
  const inFlight = new Map<string, Promise<void>>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  /** Move and delete commands in flight, by draft localId; at most one of either per note. */
  const moves = new Map<string, Promise<NoteMoveOutcome>>()
  const deletes = new Map<string, Promise<NoteDeleteOutcome>>()
  let currentQueryClient: QueryClient = defaultQueryClient

  /** Injects the query client whose note list and notebook caches a move or delete updates. */
  function setQueryClient(qc: QueryClient): void {
    currentQueryClient = qc
  }

  function isLive(record: NoteDraftRecord): boolean {
    return drafts.value[keyOf(record)] === record
  }

  /**
   * The owner whose drafts are open. A session refresh keeps the owner and the
   * generation while auth.status is loading, so drafts stay usable then; the
   * fence is the owner ID and the generation, never the status alone.
   */
  function sessionOwnerId(): number | null {
    if (!auth.owner || (auth.status !== 'authenticated' && auth.status !== 'loading')) return null
    return auth.owner.id
  }

  /**
   * A brand-new draft whose unacknowledged create may stand for a listed note:
   * it belongs to the current owner and generation, is not awaiting
   * reconciliation and is not quarantined. A stale or quarantined draft never
   * claims a listed note, so the note gets a clean draft instead.
   */
  function isLinkableCreate(record: NoteDraftRecord, ownerId: number): boolean {
    const pending = record.pendingCommand
    return record.ownerId === ownerId && record.noteId === null &&
      pending?.kind === 'create' &&
      pending.ownerId === ownerId &&
      pending.authGeneration === auth.generation &&
      record.authGeneration === auth.generation &&
      !record.requiresReconciliation &&
      record.status !== 'quarantined'
  }

  /** The brand-new draft a listed note's key is linked to, while that link is still valid. */
  function linkedCreate(key: string, ownerId: number): NoteDraftRecord | undefined {
    const linked = drafts.value[createLinks.get(key) ?? '']
    return linked && isLinkableCreate(linked, ownerId) ? linked : undefined
  }

  function lookup(draftId: string): NoteDraftRecord | undefined {
    const ownerId = sessionOwnerId()
    if (ownerId === null) return undefined
    const key = resourceKey(ownerId, draftId)
    return drafts.value[key] ?? drafts.value[aliases.get(key) ?? ''] ?? linkedCreate(key, ownerId)
  }

  /**
   * The brand-new draft whose unacknowledged create committed a listed note:
   * its pending create carries exactly the note's notebook, title and body.
   * Ambiguous matches resolve to nothing.
   */
  function pendingCreateFor(ownerId: number, note: Note): NoteDraftRecord | 'ambiguous' | null {
    const claimed = new Set(createLinks.values())
    const matches = Object.entries(drafts.value).filter(([key, record]) => {
      const pending = record.pendingCommand
      return isLinkableCreate(record, ownerId) && !claimed.has(key) &&
        pending?.kind === 'create' &&
        pending.request.notebook_id === note.notebook_id &&
        pending.request.title === note.title &&
        pending.request.body === note.body
    })
    if (matches.length === 0) return null
    return matches.length === 1 ? matches[0]![1] : 'ambiguous'
  }

  /** The current owner's draft for a note ID or a brand-new note's client ID. */
  function getDraft(draftId: string): NoteDraftRecord | undefined {
    const record = lookup(draftId)
    if (!record || record.requiresReconciliation || record.authGeneration !== auth.generation) return undefined
    return record
  }

  function clearTimer(record: NoteDraftRecord): void {
    const timer = timers.get(record.localId)
    if (timer !== undefined) clearTimeout(timer)
    timers.delete(record.localId)
  }

  function quarantine(record: NoteDraftRecord, message: string): void {
    clearTimer(record)
    record.status = 'quarantined'
    record.error = { kind: 'stale_context', message }
  }

  function settledStatus(record: NoteDraftRecord): NoteDraftStatus {
    return isDirtyRecord(record) ? 'dirty' : 'saved'
  }

  function acceptServerNote(record: NoteDraftRecord, note: Note, dataEpoch: number): void {
    record.title = note.title
    record.body = note.body
    record.notebookId = note.notebook_id
    record.acknowledgedClientRevision = record.clientRevision
    record.acknowledgedVersion = note.row_version
    record.acknowledgedNote = note
    record.dataEpoch = dataEpoch
    record.authGeneration = auth.generation
    record.pendingCommand = null
    record.conflictSnapshot = null
    record.error = null
    record.status = 'saved'
    record.requiresReconciliation = false
  }

  /**
   * Seeds or refreshes the draft of a listed note. A refetch never replaces a
   * dirty, saving, failed, conflicting or quarantined draft, and never moves a
   * saved draft back to an older row_version. A listed note that an
   * unacknowledged create committed resolves to that brand-new draft, which is
   * left alone, so a note never gets a second draft.
   */
  function hydrate(note: Note): NoteDraftRecord | null {
    const ownerId = sessionOwnerId()
    if (ownerId === null || account.status !== 'ready' || !account.context || !notesApi.isNote(note)) return null

    const dataEpoch = account.context.data_epoch
    const key = resourceKey(ownerId, note.id)
    const existing = drafts.value[key]
    if (!existing) {
      const linked = linkedCreate(key, ownerId)
      if (linked) return linked
      // A link to a draft of an earlier session, a quarantined draft or a vanished one is dropped.
      createLinks.delete(key)
      const creator = pendingCreateFor(ownerId, note)
      if (creator === 'ambiguous') return null
      if (creator) {
        createLinks.set(key, keyOf(creator))
        return creator
      }
    }
    if (existing) {
      if (existing.requiresReconciliation || existing.authGeneration !== auth.generation) {
        if (needsAttention(existing)) {
          existing.requiresReconciliation = false
          existing.authGeneration = auth.generation
          existing.pendingCommand = null
          quarantine(existing, 'Bản nháp thuộc phiên trước. Bản nháp được giữ lại và không tự gửi lại trong phiên mới.')
          return existing
        }
        acceptServerNote(existing, note, dataEpoch)
        return existing
      }

      if (needsAttention(existing) || timers.has(existing.localId) || inFlight.has(existing.localId)) return existing
      if (existing.dataEpoch !== dataEpoch) {
        acceptServerNote(existing, note, dataEpoch)
        return existing
      }
      if (existing.acknowledgedVersion !== null && note.row_version < existing.acknowledgedVersion) return existing

      acceptServerNote(existing, note, dataEpoch)
      return existing
    }

    const record: NoteDraftRecord = {
      localId: nextLocalId(),
      ownerId,
      clientId: null,
      noteId: note.id,
      notebookId: note.notebook_id,
      authGeneration: auth.generation,
      dataEpoch,
      title: note.title,
      body: note.body,
      clientRevision: 0,
      acknowledgedClientRevision: 0,
      acknowledgedVersion: note.row_version,
      acknowledgedNote: note,
      pendingCommand: null,
      conflictSnapshot: null,
      error: null,
      status: 'saved',
      requiresReconciliation: false,
    }
    drafts.value[key] = record
    return drafts.value[key]!
  }

  function hydrateList(notes: readonly Note[]): void {
    for (const note of notes) hydrate(note)
  }

  /** Opens a brand-new note draft in a notebook and returns its client ID, or null without a ready session. */
  function createDraft(notebookId: string): string | null {
    const ownerId = sessionOwnerId()
    if (
      ownerId === null || account.status !== 'ready' || !account.context ||
      typeof notebookId !== 'string' || notebookId.length === 0
    ) return null

    const clientId = `${CLIENT_ID_PREFIX}${challengesApi.generateCommandId()}`
    const record: NoteDraftRecord = {
      localId: nextLocalId(),
      ownerId,
      clientId,
      noteId: null,
      notebookId,
      authGeneration: auth.generation,
      dataEpoch: account.context.data_epoch,
      title: '',
      body: '',
      clientRevision: 0,
      acknowledgedClientRevision: 0,
      acknowledgedVersion: null,
      acknowledgedNote: null,
      pendingCommand: null,
      conflictSnapshot: null,
      error: null,
      status: 'saved',
      requiresReconciliation: false,
    }
    drafts.value[resourceKey(record.ownerId, clientId)] = record
    return clientId
  }

  function schedule(record: NoteDraftRecord): void {
    clearTimer(record)
    const timer = setTimeout(() => {
      if (timers.get(record.localId) === timer) timers.delete(record.localId)
      void save(record.noteId ?? record.clientId!)
    }, NOTE_SAVE_DELAY_MS)
    timers.set(record.localId, timer)
  }

  /** Applies an edit: bumps the client revision, marks the note unsaved at once and restarts the 800 ms wait. */
  function editDraft(draftId: string, edit: NoteDraftEdit): void {
    const record = getDraft(draftId)
    if (!record) return
    const title = edit.title ?? record.title
    const body = edit.body ?? record.body
    if (title === record.title && body === record.body) return

    record.title = title
    record.body = body
    record.clientRevision += 1

    if (record.status === 'conflict' || record.status === 'quarantined') return

    if (isBlankUncreated(record)) {
      // Nothing exists on the server and nothing would be created: there is nothing to save.
      clearTimer(record)
      record.acknowledgedClientRevision = record.clientRevision
      record.error = null
      record.status = 'saved'
      return
    }

    if (record.status !== 'saving' && record.pendingCommand === null) {
      record.error = null
      record.status = 'dirty'
    }
    schedule(record)
  }

  function isDirty(draftId: string): boolean {
    const record = getDraft(draftId)
    return record ? isDirtyRecord(record) : false
  }

  function canSave(record: NoteDraftRecord): boolean {
    // A confirmed delete owns the note until it settles: no new content save starts.
    if (deletes.has(record.localId)) return false
    if (!isDirtyRecord(record) && record.pendingCommand === null) return false
    if (record.requiresReconciliation || record.status === 'conflict' || record.status === 'quarantined') return false
    if (record.status === 'error' && record.pendingCommand === null && record.error?.kind !== 'network') return false
    return !isBlankUncreated(record)
  }

  function handleSaveError(record: NoteDraftRecord, pending: PendingNoteCommand, error: unknown): void {
    const status = errorStatus(error)
    const apiError = error instanceof notesApi.NoteApiError ? error : null
    const problem = apiError?.problem
    const code = problem?.code

    if (status === 409 && code === 'version_conflict' && problem && 'current_snapshot' in problem) {
      const snapshot = problem.current_snapshot
      record.pendingCommand = null
      if (pending.kind !== 'update' || !notesApi.isNote(snapshot) || snapshot.id !== pending.noteId) {
        record.error = { kind: 'validation', message: 'Phản hồi xung đột ghi chú không hợp lệ; bản nháp được giữ lại để đối chiếu.' }
        record.status = 'error'
        return
      }
      record.conflictSnapshot = snapshot
      record.error = {
        kind: 'conflict',
        message: 'Ghi chú đã thay đổi ở nơi khác. Bản nháp hiện tại được giữ lại.',
      }
      record.status = 'conflict'
      return
    }

    if (status === 409 && code === 'stale_data_epoch') {
      record.pendingCommand = null
      quarantine(record, 'Chu kỳ dữ liệu tài khoản đã thay đổi. Bản nháp được giữ lại và chưa thể gửi lại.')
      return
    }

    if (status === 423 || (status === 409 && code === 'write_fence_active')) {
      // The server refused before writing; the identical command stays pending for a later retry.
      record.error = { kind: 'blocked', message: apiError?.message ?? 'Tài khoản đang tạm khóa ghi. Hãy đồng bộ rồi thử lại.' }
      record.status = 'blocked'
      return
    }

    if (status === 422) {
      record.pendingCommand = null
      const message = code === 'note_empty'
        ? (apiError?.message ?? 'Ghi chú trống không được lưu.')
        : (apiError?.validation?.errors?.title?.[0] ?? apiError?.validation?.errors?.body?.[0] ?? apiError?.message ?? 'Dữ liệu ghi chú không hợp lệ.')
      record.error = { kind: 'validation', message }
      record.status = 'error'
      return
    }

    if (status === 401 || status === 403) {
      record.error = { kind: 'unauthorized', message: 'Phiên làm việc không còn hợp lệ. Hãy đăng nhập lại.' }
      record.status = 'blocked'
      return
    }

    if (status !== null && status >= 400 && status < 500) {
      record.pendingCommand = null
      record.error = { kind: 'unexpected', message: apiError?.message ?? 'Không thể lưu ghi chú. Hãy thử lại.' }
      record.status = 'error'
      return
    }

    // Transport, server or contract failure: the write may have committed. Keep the exact command.
    record.error = { kind: 'network', message: 'Chưa xác định được kết quả lưu. Lần thử lại sẽ gửi lại đúng yêu cầu cũ.' }
    record.status = 'error'
  }

  function sessionMatches(pending: PendingNoteCommand): boolean {
    return sessionOwnerId() === pending.ownerId && auth.generation === pending.authGeneration
  }

  function applyAcknowledgement(record: NoteDraftRecord, pending: PendingNoteCommand, note: Note): void {
    if (pending.kind === 'create') {
      const clientKey = keyOf(record)
      const noteKey = resourceKey(record.ownerId, note.id)
      const occupant = drafts.value[noteKey]
      if (occupant && occupant !== record) {
        if (needsAttention(occupant) || timers.has(occupant.localId) || inFlight.has(occupant.localId)) {
          // Another draft of this note holds edits or a save: never overwrite, drop or orphan it.
          record.pendingCommand = null
          quarantine(record, 'Ghi chú vừa tạo đã có một bản nháp khác đang sửa. Bản nháp này được giữ lại và không tự gửi.')
          return
        }
        // A clean listed copy merges into the draft that created the note.
        clearTimer(occupant)
      }
      record.noteId = note.id
      delete drafts.value[clientKey]
      drafts.value[noteKey] = record
      for (const [linkKey, linkedKey] of createLinks) {
        if (linkKey === noteKey || linkedKey === clientKey) createLinks.delete(linkKey)
      }
      aliases.set(clientKey, noteKey)
    }

    record.pendingCommand = null
    // The server applied this revision's text, even when a newer state of the
    // note, such as a move acknowledged first, was already applied.
    record.acknowledgedClientRevision = Math.max(record.acknowledgedClientRevision, pending.revision)
    if (record.acknowledgedVersion !== null && note.row_version <= record.acknowledgedVersion) {
      // An older snapshot than the one already applied changes nothing else.
      record.status = settledStatus(record)
      return
    }

    record.acknowledgedVersion = note.row_version
    record.acknowledgedNote = note
    record.notebookId = note.notebook_id
    record.conflictSnapshot = null
    record.error = null
    // The open editor's text is never replaced by an acknowledgement.
    record.status = record.clientRevision === pending.revision ? 'saved' : 'dirty'
  }

  async function performSave(record: NoteDraftRecord, ownerIdAtStart: number, authGenerationAtStart: number): Promise<void> {
    let preflight: { allowed: boolean; reason?: string }
    try {
      preflight = await sync.reconcileBeforeWrite()
    } catch {
      preflight = { allowed: false, reason: 'Không thể đồng bộ trạng thái mới nhất trước khi ghi.' }
    }

    if (!isLive(record) || record.requiresReconciliation) return
    if (!preflight.allowed) {
      record.error = { kind: 'preflight', message: preflight.reason ?? 'Chưa thể lưu ghi chú. Hãy thử lại sau.' }
      record.status = 'blocked'
      return
    }

    if (sessionOwnerId() !== ownerIdAtStart || auth.generation !== authGenerationAtStart) {
      record.requiresReconciliation = true
      quarantine(record, 'Phiên hoặc chủ tài khoản đã thay đổi. Bản nháp chưa được gửi trong phiên mới.')
      return
    }

    if (account.status !== 'ready' || !account.context || account.context.write_state !== 'open') {
      record.error = { kind: 'preflight', message: 'Tài khoản chưa sẵn sàng để ghi. Bản nháp được giữ lại.' }
      record.status = 'blocked'
      return
    }

    const currentEpoch = account.context.data_epoch
    if (record.dataEpoch !== currentEpoch) {
      quarantine(record, 'Chu kỳ dữ liệu tài khoản đã đổi. Bản nháp được giữ lại, không tự chuyển sang chu kỳ mới.')
      return
    }

    let pending = record.pendingCommand
    if (pending) {
      if (pending.ownerId !== ownerIdAtStart || pending.authGeneration !== authGenerationAtStart || pending.dataEpoch !== currentEpoch) {
        quarantine(record, 'Yêu cầu đang chờ thuộc phiên hoặc chu kỳ dữ liệu cũ; không gửi lại tự động.')
        return
      }
    } else if (!canSave(record)) {
      record.status = settledStatus(record)
      return
    } else if (record.noteId === null) {
      pending = Object.freeze({
        kind: 'create' as const,
        revision: record.clientRevision,
        ownerId: ownerIdAtStart,
        authGeneration: authGenerationAtStart,
        dataEpoch: currentEpoch,
        request: Object.freeze({
          command_id: challengesApi.generateCommandId(),
          data_epoch: currentEpoch,
          notebook_id: record.notebookId,
          title: record.title,
          body: record.body,
        }),
      })
      record.pendingCommand = pending
    } else {
      pending = Object.freeze({
        kind: 'update' as const,
        noteId: record.noteId,
        revision: record.clientRevision,
        ownerId: ownerIdAtStart,
        authGeneration: authGenerationAtStart,
        dataEpoch: currentEpoch,
        request: Object.freeze({
          command_id: challengesApi.generateCommandId(),
          data_epoch: currentEpoch,
          // base_version is the content_version: a move of the note never makes this save stale.
          base_version: record.acknowledgedNote?.content_version ?? 0,
          title: record.title,
          body: record.body,
        }),
      })
      record.pendingCommand = pending
    }

    record.status = 'saving'
    record.error = null

    let result: NoteMutationResult
    try {
      result = pending.kind === 'create'
        ? await notesApi.createNote(pending.request)
        : await notesApi.updateNote(pending.noteId, pending.request)
    } catch (error) {
      if (!isLive(record) || record.requiresReconciliation || record.pendingCommand !== pending) return
      if (errorStatus(error) === 401) {
        try {
          await auth.refreshSession()
        } catch {
          // A failed refresh is still a blocked write; the mutation is never retried here.
        }
        if (!isLive(record) || record.requiresReconciliation || sessionOwnerId() === null) return
      }
      if (!sessionMatches(pending)) {
        record.requiresReconciliation = true
        quarantine(record, 'Phản hồi lỗi thuộc phiên cũ; yêu cầu chưa được gửi lại trong phiên mới.')
        return
      }
      if (!account.context || account.context.data_epoch !== pending.dataEpoch) {
        quarantine(record, 'Phản hồi lỗi thuộc chu kỳ dữ liệu cũ; bản nháp chưa được gửi lại.')
        return
      }
      handleSaveError(record, pending, error)
      return
    }

    if (!isLive(record) || record.requiresReconciliation || record.pendingCommand !== pending) return
    if (!sessionMatches(pending)) {
      record.requiresReconciliation = true
      quarantine(record, 'Phản hồi lưu thuộc phiên cũ; bản nháp chưa được đánh dấu là đã lưu.')
      return
    }
    if (result.data_epoch !== pending.dataEpoch || !account.context || account.context.data_epoch !== pending.dataEpoch) {
      quarantine(record, 'Phản hồi lưu thuộc chu kỳ dữ liệu cũ; bản nháp chưa được đánh dấu là đã lưu.')
      return
    }
    const noteMatches = pending.kind === 'create'
      ? result.note.notebook_id === pending.request.notebook_id
      : result.note.id === pending.noteId
    if (!noteMatches) {
      quarantine(record, 'Phản hồi lưu không khớp với ghi chú đang gửi; bản nháp được giữ lại.')
      return
    }

    const ackAccepted = await sync.recordMutationAck(result.account_revision, result.data_epoch, pending.authGeneration)
    if (!isLive(record) || record.requiresReconciliation || record.pendingCommand !== pending) return
    if (!ackAccepted || !sessionMatches(pending) || !account.context || account.context.data_epoch !== pending.dataEpoch) {
      if (!sessionMatches(pending)) record.requiresReconciliation = true
      quarantine(record, 'Phản hồi lưu thuộc phiên hoặc chu kỳ dữ liệu đã đổi; bản nháp được giữ lại.')
      return
    }

    applyAcknowledgement(record, pending, result.note)
  }

  /** Saves a note now; resolves when that save settles. At most one save per note is in flight. */
  function save(draftId: string): Promise<void> {
    const record = lookup(draftId)
    if (!record) return Promise.resolve()

    const existing = inFlight.get(record.localId)
    if (existing) return existing

    if (record.authGeneration !== auth.generation && needsAttention(record)) {
      record.requiresReconciliation = true
      quarantine(record, 'Bản nháp thuộc phiên xác thực cũ. Hãy tải lại và đối chiếu dữ liệu trước khi tiếp tục.')
      return Promise.resolve()
    }
    if (!canSave(record)) return Promise.resolve()

    clearTimer(record)
    const ownerIdAtStart = record.ownerId
    const authGenerationAtStart = auth.generation
    record.status = 'saving'
    record.error = null

    const operation = performSave(record, ownerIdAtStart, authGenerationAtStart).finally(() => {
      if (inFlight.get(record.localId) === operation) inFlight.delete(record.localId)
      if (!isLive(record)) return
      if (record.status === 'saving') record.status = settledStatus(record)
      // Edits made while this save was in flight are coalesced into exactly one follow-up save.
      if (record.status === 'dirty' && !timers.has(record.localId)) void save(record.noteId ?? record.clientId!)
    })
    inFlight.set(record.localId, operation)
    return operation
  }

  /** Starts a pending save at once without waiting for the timer; never blocks the caller. */
  function flush(draftId: string): void {
    const record = lookup(draftId)
    if (!record) return
    clearTimer(record)
    void save(draftId)
  }

  /** Flushes every unsaved draft of the current owner without waiting. */
  function flushAll(): void {
    if (!auth.owner) return
    const ownerId = auth.owner.id
    for (const record of Object.values(drafts.value)) {
      if (record.ownerId === ownerId) flush(record.noteId ?? record.clientId!)
    }
  }

  /** Drops a brand-new draft that holds nothing to save. */
  function discardDraft(draftId: string): boolean {
    const record = getDraft(draftId)
    if (!record || !isBlankUncreated(record) || inFlight.has(record.localId)) return false
    clearTimer(record)
    delete drafts.value[keyOf(record)]
    return true
  }

  function failure(reason: NoteCommandFailureReason, message: string, snapshot?: Note): NoteCommandFailure {
    return snapshot ? { ok: false, reason, message, snapshot } : { ok: false, reason, message }
  }

  /**
   * Maps a refused or failed move or delete to its failure. The draft is never
   * touched here: the note stays in its notebook with its text.
   */
  function commandFailure(error: unknown, noteId: string, notFoundMessage: string): NoteCommandFailure {
    const status = errorStatus(error)
    const apiError = error instanceof notesApi.NoteApiError ? error : null
    const problem = apiError?.problem
    const code = problem?.code

    if (status === 409 && code === 'version_conflict' && problem && 'current_snapshot' in problem) {
      const snapshot = problem.current_snapshot
      return notesApi.isNote(snapshot) && snapshot.id === noteId
        ? failure('conflict', 'Ghi chú đã thay đổi ở nơi khác. Ghi chú và bản nháp được giữ nguyên.', snapshot)
        : failure('unknown', 'Phản hồi xung đột ghi chú không hợp lệ. Ghi chú và bản nháp được giữ nguyên.')
    }
    if (status === 409 && code === 'stale_data_epoch') {
      return failure('stale_context', 'Chu kỳ dữ liệu tài khoản đã thay đổi. Ghi chú được giữ nguyên.')
    }
    if (status === 423 || (status === 409 && code === 'write_fence_active')) {
      return failure('blocked', apiError?.message ?? 'Tài khoản đang tạm khóa ghi. Ghi chú được giữ nguyên.')
    }
    if (status === 401 || status === 403) {
      return failure('blocked', 'Phiên làm việc không còn hợp lệ. Hãy đăng nhập lại.')
    }
    if (status === 404) return failure('not_found', notFoundMessage)
    if (status === 422) return failure('invalid', apiError?.message ?? 'Yêu cầu không hợp lệ. Ghi chú được giữ nguyên.')
    if (status !== null && status >= 400 && status < 500) {
      return failure('invalid', apiError?.message ?? 'Yêu cầu không thành công. Ghi chú được giữ nguyên.')
    }
    // Transport, server or contract failure: the outcome is unknown, so nothing is reported as done.
    return failure('unknown', 'Chưa xác định được kết quả. Ghi chú được giữ nguyên ở chỗ cũ.')
  }

  /**
   * Checks that the session, account and data epoch still allow a command for
   * this draft. Returns a failure, or null when the command may run.
   */
  async function commandPreflight(record: NoteDraftRecord, ownerIdAtStart: number, authGenerationAtStart: number): Promise<NoteCommandFailure | null> {
    let preflight: { allowed: boolean; reason?: string }
    try {
      preflight = await sync.reconcileBeforeWrite()
    } catch {
      preflight = { allowed: false, reason: 'Không thể đồng bộ trạng thái mới nhất trước khi ghi.' }
    }
    if (!isLive(record) || record.requiresReconciliation ||
      sessionOwnerId() !== ownerIdAtStart || auth.generation !== authGenerationAtStart) {
      return failure('stale_context', 'Phiên hoặc chủ tài khoản đã thay đổi. Ghi chú được giữ nguyên.')
    }
    if (!preflight.allowed) {
      return failure('blocked', preflight.reason ?? 'Chưa thể ghi lúc này. Ghi chú được giữ nguyên.')
    }
    if (account.status !== 'ready' || !account.context || account.context.write_state !== 'open') {
      return failure('blocked', 'Tài khoản chưa sẵn sàng để ghi. Ghi chú được giữ nguyên.')
    }
    if (record.dataEpoch !== account.context.data_epoch) {
      return failure('stale_context', 'Chu kỳ dữ liệu tài khoản đã đổi. Ghi chú được giữ nguyên.')
    }
    return null
  }

  /** True while the acknowledgement still belongs to this draft, session and data epoch. */
  function ackStillValid(record: NoteDraftRecord, ownerId: number, authGeneration: number, dataEpoch: number): boolean {
    return isLive(record) && !record.requiresReconciliation &&
      sessionOwnerId() === ownerId && auth.generation === authGeneration &&
      account.context?.data_epoch === dataEpoch
  }

  function adjustNoteCount(notebookId: string, delta: number): void {
    currentQueryClient.setQueryData<NotebookListResult>(['notebooks'], (old) => {
      if (!old) return old
      return {
        notebooks: old.notebooks.map((nb) =>
          nb.id === notebookId ? { ...nb, note_count: Math.max(0, nb.note_count + delta) } : nb,
        ),
      }
    })
  }

  function removeFromNoteList(notebookId: string, noteId: string): void {
    const key = ['notes', notebookId]
    const cached = currentQueryClient.getQueryData<NoteListResult>(key)
    if (cached?.notes.some((n) => n.id === noteId)) {
      currentQueryClient.setQueryData<NoteListResult>(key, { notes: cached.notes.filter((n) => n.id !== noteId) })
    }
  }

  /**
   * Applies a confirmed move: the draft follows the note to its notebook and
   * keeps its text, revision and status; any content save keeps running on
   * its own content_version. The note leaves the source list cache, enters the
   * target list cache when that list is loaded, and the note counts follow.
   */
  function applyMoveAcknowledgement(record: NoteDraftRecord, sourceNotebookId: string, note: Note, realMove: boolean): void {
    if (record.acknowledgedVersion === null || note.row_version > record.acknowledgedVersion) {
      record.acknowledgedVersion = note.row_version
      record.acknowledgedNote = note
      record.notebookId = note.notebook_id
    }

    if (sourceNotebookId !== note.notebook_id) removeFromNoteList(sourceNotebookId, note.id)
    const targetKey = ['notes', note.notebook_id]
    const target = currentQueryClient.getQueryData<NoteListResult>(targetKey)
    const listed = target?.notes.find((n) => n.id === note.id)
    if (target && (!listed || listed.row_version < note.row_version)) {
      currentQueryClient.setQueryData<NoteListResult>(targetKey, {
        notes: [note, ...target.notes.filter((n) => n.id !== note.id)],
      })
    }

    if (realMove && sourceNotebookId !== note.notebook_id) {
      adjustNoteCount(sourceNotebookId, -1)
      adjustNoteCount(note.notebook_id, 1)
    }
  }

  async function performMove(
    record: NoteDraftRecord,
    noteId: string,
    targetNotebookId: string,
    ownerIdAtStart: number,
    authGenerationAtStart: number,
  ): Promise<NoteMoveOutcome> {
    const blocked = await commandPreflight(record, ownerIdAtStart, authGenerationAtStart)
    if (blocked) return blocked
    const acknowledged = record.acknowledgedNote
    if (!acknowledged || acknowledged.id !== noteId || deletes.has(record.localId)) {
      return failure('unavailable', 'Ghi chú này chưa thể chuyển lúc này.')
    }

    const sourceNotebookId = acknowledged.notebook_id
    const dataEpoch = account.context!.data_epoch
    const request = Object.freeze({
      command_id: challengesApi.generateCommandId(),
      data_epoch: dataEpoch,
      base_membership_version: acknowledged.membership_version,
      notebook_id: targetNotebookId,
    })

    let result: NoteMutationResult
    try {
      result = await notesApi.moveNote(noteId, request)
    } catch (error) {
      if (!ackStillValid(record, ownerIdAtStart, authGenerationAtStart, dataEpoch)) {
        return failure('stale_context', 'Phiên hoặc chu kỳ dữ liệu đã đổi. Ghi chú được giữ nguyên.')
      }
      return commandFailure(error, noteId, 'Không tìm thấy ghi chú hoặc vở đích. Ghi chú được giữ nguyên.')
    }

    if (!ackStillValid(record, ownerIdAtStart, authGenerationAtStart, dataEpoch) || result.data_epoch !== dataEpoch) {
      return failure('stale_context', 'Phản hồi chuyển thuộc phiên hoặc chu kỳ dữ liệu đã đổi. Ghi chú được giữ nguyên.')
    }
    if (result.note.id !== noteId || result.note.notebook_id !== targetNotebookId) {
      return failure('unknown', 'Phản hồi chuyển không khớp với ghi chú. Ghi chú được giữ nguyên.')
    }

    const ackAccepted = await sync.recordMutationAck(result.account_revision, result.data_epoch, authGenerationAtStart)
    if (!ackAccepted || !ackStillValid(record, ownerIdAtStart, authGenerationAtStart, dataEpoch)) {
      return failure('stale_context', 'Phản hồi chuyển thuộc phiên hoặc chu kỳ dữ liệu đã đổi. Ghi chú được giữ nguyên.')
    }

    applyMoveAcknowledgement(record, sourceNotebookId, result.note, result.note.membership_version > request.base_membership_version)
    return { ok: true, note: result.note }
  }

  /**
   * Moves a saved note to another notebook of the owner as its own command,
   * beside any content save of the same note. The draft keeps its note ID and
   * text. Resolves with success only after the server acknowledged the move;
   * every failure keeps the note in its notebook and keeps the draft.
   */
  function moveNote(draftId: string, targetNotebookId: string): Promise<NoteMoveOutcome> {
    const record = getDraft(draftId)
    if (!record || record.noteId === null || !record.acknowledgedNote ||
      record.status === 'quarantined' || typeof targetNotebookId !== 'string' || targetNotebookId.length === 0) {
      return Promise.resolve(failure('unavailable', 'Ghi chú này chưa thể chuyển lúc này.'))
    }
    if (moves.has(record.localId) || deletes.has(record.localId)) {
      return Promise.resolve(failure('unavailable', 'Ghi chú đang được chuyển hoặc xóa.'))
    }

    const operation = performMove(record, record.noteId, targetNotebookId, record.ownerId, auth.generation)
      .finally(() => {
        if (moves.get(record.localId) === operation) moves.delete(record.localId)
      })
    moves.set(record.localId, operation)
    return operation
  }

  /** Removes a deleted note's draft, its aliases and links, and its list rows. */
  function dropDeletedNote(record: NoteDraftRecord, deletion: NoteDeletionResult): void {
    clearTimer(record)
    const key = keyOf(record)
    delete drafts.value[key]
    for (const [alias, target] of aliases) {
      if (target === key) aliases.delete(alias)
    }
    for (const [linkKey, linkedKey] of createLinks) {
      if (linkKey === key || linkedKey === key) createLinks.delete(linkKey)
    }

    removeFromNoteList(deletion.notebook_id, deletion.deleted_note_id)
    if (record.notebookId !== deletion.notebook_id) removeFromNoteList(record.notebookId, deletion.deleted_note_id)
    adjustNoteCount(deletion.notebook_id, -1)
  }

  async function performDelete(record: NoteDraftRecord, noteId: string, ownerIdAtStart: number, authGenerationAtStart: number): Promise<NoteDeleteOutcome> {
    // The pending autosave is cancelled; a save or move already on the wire settles first,
    // so the delete carries the versions the server acknowledged last.
    clearTimer(record)
    await Promise.allSettled([inFlight.get(record.localId), moves.get(record.localId)])

    const blocked = await commandPreflight(record, ownerIdAtStart, authGenerationAtStart)
    if (blocked) return blocked
    const acknowledged = record.acknowledgedNote
    if (!acknowledged || acknowledged.id !== noteId) {
      return failure('unavailable', 'Ghi chú này chưa thể xóa lúc này.')
    }

    const dataEpoch = account.context!.data_epoch
    const request = Object.freeze({
      command_id: challengesApi.generateCommandId(),
      data_epoch: dataEpoch,
      base_content_version: acknowledged.content_version,
      base_membership_version: acknowledged.membership_version,
    })

    let result: NoteDeletionResult
    try {
      result = await notesApi.deleteNote(noteId, request)
    } catch (error) {
      if (!ackStillValid(record, ownerIdAtStart, authGenerationAtStart, dataEpoch)) {
        return failure('stale_context', 'Phiên hoặc chu kỳ dữ liệu đã đổi. Ghi chú được giữ nguyên.')
      }
      return commandFailure(error, noteId, 'Không tìm thấy ghi chú. Bản nháp được giữ nguyên.')
    }

    if (!ackStillValid(record, ownerIdAtStart, authGenerationAtStart, dataEpoch) || result.data_epoch !== dataEpoch) {
      return failure('stale_context', 'Phản hồi xóa thuộc phiên hoặc chu kỳ dữ liệu đã đổi. Bản nháp được giữ nguyên.')
    }
    if (result.deleted_note_id !== noteId) {
      return failure('unknown', 'Phản hồi xóa không khớp với ghi chú. Bản nháp được giữ nguyên.')
    }

    const ackAccepted = await sync.recordMutationAck(result.account_revision, result.data_epoch, authGenerationAtStart)
    if (!ackAccepted || !ackStillValid(record, ownerIdAtStart, authGenerationAtStart, dataEpoch)) {
      return failure('stale_context', 'Phản hồi xóa thuộc phiên hoặc chu kỳ dữ liệu đã đổi. Bản nháp được giữ nguyên.')
    }

    dropDeletedNote(record, result)
    return { ok: true, deletedNoteId: result.deleted_note_id, notebookId: result.notebook_id }
  }

  /**
   * Permanently deletes a saved note after the owner confirmed it. The note's
   * pending autosave is cancelled and an in-flight save or move settles first,
   * then the acknowledged content_version and membership_version are sent. The
   * draft and the cached rows are dropped only after the server acknowledged
   * the delete; on any failure the note and its draft stay, and its autosave
   * resumes.
   */
  function deleteNote(draftId: string): Promise<NoteDeleteOutcome> {
    const record = getDraft(draftId)
    if (!record || record.noteId === null || !record.acknowledgedNote || record.status === 'quarantined') {
      return Promise.resolve(failure('unavailable', 'Ghi chú này chưa thể xóa lúc này.'))
    }
    const running = deletes.get(record.localId)
    if (running) return running

    const operation = performDelete(record, record.noteId, record.ownerId, auth.generation)
      .finally(() => {
        if (deletes.get(record.localId) === operation) deletes.delete(record.localId)
        if (!isLive(record)) return
        // The note was kept: a draft that still holds unsaved text resumes its autosave.
        if (record.status === 'dirty' && canSave(record) && !timers.has(record.localId) && !inFlight.has(record.localId)) {
          schedule(record)
        }
      })
    deletes.set(record.localId, operation)
    return operation
  }

  function reset(reason: PrivateStateResetReason = 'logout'): void {
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    inFlight.clear()
    moves.clear()
    deletes.clear()

    if (reason === 'session_expired') {
      // No brand-new draft of the expired session may claim a listed note in the next one.
      createLinks.clear()
      for (const record of Object.values(drafts.value)) {
        record.requiresReconciliation = true
        if (needsAttention(record)) {
          quarantine(record, 'Phiên đã hết hạn. Bản nháp được giữ trong bộ nhớ và chỉ mở lại sau khi đối chiếu tài khoản.')
        }
      }
      return
    }

    drafts.value = {}
    aliases.clear()
    createLinks.clear()
  }

  /** True when the current owner has a dirty, saving, failed, conflicting, blocked or quarantined note draft. */
  function hasUnsavedNotes(): boolean {
    if (!auth.owner) return false
    const ownerId = auth.owner.id
    return Object.values(drafts.value).some(record => record.ownerId === ownerId && needsAttention(record))
  }

  auth.registerPrivateStateReset(reset)

  return {
    drafts,
    getDraft,
    hydrate,
    hydrateList,
    createDraft,
    editDraft,
    isDirty,
    save,
    flush,
    flushAll,
    discardDraft,
    moveNote,
    deleteNote,
    setQueryClient,
    reset,
    hasUnsavedNotes,
  }
})

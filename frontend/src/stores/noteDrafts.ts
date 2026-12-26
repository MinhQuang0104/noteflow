import type { QueryClient } from '@tanstack/vue-query'
import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

import * as challengesApi from '../api/challenges'
import {
  apiErrorMessage,
  fieldErrorMessage,
  isUnknownOutcome,
  settlesEarlierTry,
  unknownEarlierTry,
} from '../api/errorMessage'
import type { NotebookListResult } from '../api/notebooks'
import * as notesApi from '../api/notes'
import type {
  CreateNoteRequest,
  DeleteNoteRequest,
  MoveNoteRequest,
  Note,
  NoteDeletionResult,
  NoteListResult,
  NoteMutationResult,
  UpdateNoteRequest,
} from '../api/notes'
import { queryClient as defaultQueryClient } from '../queryClient'
import { useAccountStore } from './account'
import { useAuthStore, type PrivateStateResetReason } from './auth'
import { editCachedList, restartQueries, useSyncStore } from './sync'

/** Autosave runs this long after the last edit of a note (Epic AC, AD-7). */
export const NOTE_SAVE_DELAY_MS = 800

/**
 * remote_deleted: the note was deleted elsewhere while this draft still held
 * unsaved text. The title and body stay in memory for the session, read-only;
 * no create, update or retry is ever sent for the draft again.
 */
export type NoteDraftStatus =
  | 'saved'
  | 'dirty'
  | 'saving'
  | 'error'
  | 'conflict'
  | 'blocked'
  | 'quarantined'
  | 'remote_deleted'

export type NoteDraftErrorKind =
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
  | 'not_found'
  /** The notebook of a brand-new note was deleted: only the owner's choice of another notebook sends it again. */
  | 'notebook_gone'

/** Why a draft became a read-only copy: a restore replaced the data, or its session ended before it was saved. */
export type NoteQuarantineReason = 'restore' | 'session'

/** Which side of a whole-note conflict the owner keeps; title and body are never merged. */
export type NoteConflictChoice = 'local' | 'saved'

/**
 * The owner's conflict choice, bound to the saved snapshot's content_version
 * and the draft's client revision that the choice was made on.
 */
export interface NoteConflictResolution {
  readonly choice: NoteConflictChoice
  readonly expectedContentVersion: number
  readonly expectedClientRevision: number
}

export type NoteConflictResolutionOutcome =
  /** The chosen snapshot is saved and acknowledged. */
  | 'resolved'
  /** The server changed again after the choice: a new conflict with the newer snapshot is shown. */
  | 'conflict'
  /** The local choice is unacknowledged (unknown outcome or blocked); the identical binding replays the same frozen command. */
  | 'pending'
  /** The local choice was refused (for example invalid, or the note was deleted); the draft keeps its text. */
  | 'failed'
  /** The binding no longer matches the conflict or the draft; nothing was sent and the conflict stays. */
  | 'cancelled'
  /** The draft has no conflict this binding could resolve; nothing was sent. */
  | 'unavailable'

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
    /** Set when this update carries the owner's local conflict choice. */
    readonly resolution?: NoteConflictResolution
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
  /** Set once the draft is one of the read-only copies. */
  quarantineReason?: NoteQuarantineReason
}

export interface NoteDraftEdit {
  title?: string
  body?: string
}

/**
 * Why a move or delete is not confirmed. Every failure keeps the note shown in
 * its notebook and keeps its draft; none of them is ever reported as success.
 * With outcomeUnknown the command itself may have been applied, so it is not
 * reported as not done either; its message says so.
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
  readonly outcomeUnknown?: true
  /** This move was not confirmed, but the earlier one without an answer was: the note is in that notebook now. */
  readonly earlierMoveApplied?: true
}

export type NoteMoveOutcome = { readonly ok: true; readonly note: Note } | NoteCommandFailure

export type NoteDeleteOutcome =
  | { readonly ok: true; readonly deletedNoteId: string; readonly notebookId: string }
  | NoteCommandFailure

const MOVE_UNKNOWN_MESSAGE = 'Chưa xác định được ghi chú đã được chuyển hay chưa.'
const DELETE_UNKNOWN_MESSAGE = 'Chưa xác định được ghi chú đã bị xóa hay chưa.'
const EARLIER_MOVE_MESSAGE = 'Lần chuyển trước đã được ghi nhận nên ghi chú đang ở cuốn vở đã chọn khi đó.'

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

/**
 * The characters the server's NoteLabel counts as blank. String.trim and \s differ
 * from it: they take U+FEFF as blank, and U+0085 and U+180E as text.
 */
const BLANK_CHARACTERS = '\\t\\n\\v\\f\\r\\u0085\\u180E\\p{Z}'
const TEXT_CHARACTER = new RegExp(`[^${BLANK_CHARACTERS}]`, 'u')
const OUTER_BLANKS = new RegExp(`^[${BLANK_CHARACTERS}]+|[${BLANK_CHARACTERS}]+$`, 'gu')

/** Whether the server takes this title or body as text; a note without any is blank and is never created. */
export function hasNoteText(text: string): boolean {
  return TEXT_CHARACTER.test(text)
}

/** The label the server gives this text: the title, else the first body line with text; null for a blank note. */
export function noteTextLabel(title: string, body: string): string | null {
  const source = hasNoteText(title) ? title : body.split(/\r\n|\r|\n/).find(hasNoteText)
  return source?.replace(OUTER_BLANKS, '') ?? null
}

function holdsText(record: NoteDraftRecord): boolean {
  return hasNoteText(record.title) || hasNoteText(record.body)
}

function isBlankUncreated(record: NoteDraftRecord): boolean {
  return record.noteId === null && record.pendingCommand === null && !holdsText(record)
}

function needsAttention(record: NoteDraftRecord): boolean {
  if (isBlankUncreated(record) && record.status !== 'quarantined') return false
  return isDirtyRecord(record) ||
    record.pendingCommand !== null ||
    record.status === 'saving' ||
    record.status === 'error' ||
    record.status === 'conflict' ||
    record.status === 'blocked' ||
    record.status === 'quarantined' ||
    record.status === 'remote_deleted'
}

/** True while the draft holds anything a deleted note would lose: unsaved text, a pending command or an unresolved state. */
function holdsUnsavedWork(record: NoteDraftRecord): boolean {
  return isDirtyRecord(record) ||
    record.pendingCommand !== null ||
    (record.status !== 'saved' && record.status !== 'dirty')
}

/** The note in the notebook and at the row_version of `state`, holding the text and content_version of `content`. */
function withContentOf(state: Note, content: Note): Note {
  return {
    ...state,
    title: content.title,
    body: content.body,
    label: content.label,
    content_version: content.content_version,
  }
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
  /** Deletes whose outcome is unknown, by draft localId: the next delete of the unchanged note sends exactly this request again. */
  const unknownDeletes = new Map<string, Readonly<DeleteNoteRequest>>()
  /** Moves whose outcome is unknown, by draft localId: the next move or delete of the note first sends exactly this request again. */
  const unknownMoves = new Map<string, Readonly<MoveNoteRequest>>()
  /**
   * Membership fence for list refetches: rises each time a create or a move is
   * acknowledged, a draft follows its note to another notebook or a note is
   * found deleted, and each such draft keeps the value it got. A list whose
   * fetch started before that value may be older than that knowledge, so it
   * neither drops that draft nor proves that its note exists again.
   */
  let membershipSequence = 0
  const membershipStamps = new Map<string, number>()
  let currentQueryClient: QueryClient = defaultQueryClient
  /** The note open last in each notebook, by notebook ID, for this session: a note ID, or the client ID of a new note. */
  const lastOpenNotes = new Map<string, string>()
  /**
   * Read-only copies, by localId: drafts of an earlier data epoch that still
   * held unsaved work when the epoch changed (a restore), and drafts of an
   * expired session that must not be sent again (a note the server may not
   * have, or one it deleted). Memory-only: their text can be read and copied,
   * then discarded; nothing of them is ever sent again.
   */
  const quarantinedDrafts = ref<Record<string, NoteDraftRecord>>({})
  /**
   * Drafts held by the write fence, by localId, with the sync request order at
   * that moment; each is saved once the fence is released in its epoch.
   */
  const heldByFence = new Map<string, number>()
  /** Command IDs that a successful sync already sent again; a server that keeps refusing one is not asked on every poll. */
  const resentAfterFence = new Set<string>()
  /** Command IDs of which a try ended without an answer, so the server may have applied them. */
  const unknownOutcomes = new Set<string>()
  /** Drafts taken over from an earlier session, by localId, until the server or a listed note settles them. */
  const reconciledDrafts = new Set<string>()
  /** The auth generation the account context was last loaded in; a context of an earlier session proves nothing. */
  const contextGeneration = ref<number | null>(account.context ? auth.generation : null)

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

  function stampMembership(record: NoteDraftRecord): void {
    membershipSequence += 1
    membershipStamps.set(record.localId, membershipSequence)
  }

  /** The fence to capture right before a note list fetch starts; pass it to hydrateList with that list. */
  function listFence(): number {
    return membershipSequence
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
    reconciledDrafts.delete(record.localId)
  }

  function isOfEarlierSession(record: NoteDraftRecord): boolean {
    return record.requiresReconciliation || record.authGeneration !== auth.generation
  }

  /** Takes a draft out of the live drafts and keeps it as a read-only copy; a request in flight finds it gone. */
  function keepAsCopy(record: NoteDraftRecord, reason: NoteQuarantineReason, message: string): void {
    forgetRecord(record)
    quarantine(record, message)
    record.quarantineReason = reason
    quarantinedDrafts.value[record.localId] = record
  }

  /**
   * A draft the next session must not send: the server may or may not have
   * created its note, or it deleted the note. Its text becomes a read-only
   * copy with its last command; a new note without text is dropped.
   */
  function keepSessionCopy(record: NoteDraftRecord): void {
    if (record.noteId === null && !holdsText(record)) {
      forgetRecord(record)
      return
    }
    keepAsCopy(record, 'session', 'Phiên đã kết thúc trước khi ghi chú được lưu. Bản nháp được giữ lại để đọc và sao chép; nó không tự gửi lại.')
  }

  /**
   * Takes one draft of an earlier session over into the current one, once its
   * owner is back and the account context of this session is loaded. A clean
   * draft is dropped and a draft of another data epoch becomes a read-only
   * copy. A command with an unknown outcome keeps its request byte for byte;
   * any other unsaved draft keeps the base it was edited from. Both are sent
   * once, so the server's version check decides between saved and conflict.
   */
  function reconcileSessionDraft(record: NoteDraftRecord, dataEpoch: number): void {
    if (record.noteId === null || record.status === 'remote_deleted') {
      keepSessionCopy(record)
      return
    }
    const pending = record.pendingCommand
    if (!isDirtyRecord(record) && pending === null) {
      forgetRecord(record)
      return
    }
    if (record.dataEpoch !== dataEpoch || (pending !== null && pending.dataEpoch !== dataEpoch)) {
      record.pendingCommand = null
      record.conflictSnapshot = null
      keepAsCopy(record, 'restore', 'Chu kỳ dữ liệu tài khoản đã đổi. Bản nháp cũ được giữ lại để đọc và sao chép; nó không bao giờ được gửi lại.')
      return
    }

    clearTimer(record)
    record.requiresReconciliation = false
    record.authGeneration = auth.generation
    if (pending) {
      // Only the session fence of the callback is renewed; the request itself stays the same object.
      record.pendingCommand = Object.freeze({ ...pending, authGeneration: auth.generation })
      unknownOutcomes.add(pending.request.command_id)
      record.error = { kind: 'network', message: 'Chưa xác định được kết quả lưu. Lần thử lại sẽ gửi lại đúng yêu cầu cũ.' }
      record.status = 'error'
    } else {
      record.conflictSnapshot = null
      record.error = null
      record.status = 'dirty'
    }
    reconciledDrafts.add(record.localId)
    void save(record.noteId)
  }

  /** The data epoch of the current session's own account context; null until that context is loaded. */
  function sessionEpoch(): number | null {
    return auth.status === 'authenticated' && auth.owner && account.status === 'ready' && account.context &&
      contextGeneration.value === auth.generation
      ? account.context.data_epoch
      : null
  }

  /** Reconciles the owner's drafts of earlier sessions; another owner's drafts stay hidden and untouched. */
  function reconcileSessionDrafts(): void {
    const dataEpoch = sessionEpoch()
    if (dataEpoch === null) return
    for (const record of Object.values(drafts.value)) {
      if (record.ownerId === auth.owner?.id && isOfEarlierSession(record)) reconcileSessionDraft(record, dataEpoch)
    }
  }

  /**
   * A listed note is newer than the text a reconciled draft was edited from:
   * the owner chooses between both, without a request that the server would
   * refuse. A note that already holds the draft's text settles it.
   */
  function meetListedNote(record: NoteDraftRecord, note: Note, dataEpoch: number): void {
    const base = record.acknowledgedNote
    if (
      !reconciledDrafts.has(record.localId) || record.pendingCommand !== null || !isDirtyRecord(record) ||
      record.status === 'conflict' || base === null || note.content_version <= base.content_version
    ) return
    clearTimer(record)
    heldByFence.delete(record.localId)
    if (note.title === record.title && note.body === record.body) {
      acceptServerNote(record, note, dataEpoch)
      return
    }
    record.conflictSnapshot = note
    record.error = { kind: 'conflict', message: 'Ghi chú đã thay đổi ở nơi khác. Bản nháp hiện tại được giữ lại.' }
    record.status = 'conflict'
  }

  /**
   * Another device moved the note of a draft that still holds unsaved work: the
   * draft follows it to its notebook, with its membership_version and
   * row_version. The text, the state and the content_version the draft was
   * edited from stay, so its next save is still checked against the text the
   * owner saw. An open conflict shows the newer note, so either choice still
   * applies. A state that is not newer never moves the draft.
   */
  function followNote(record: NoteDraftRecord, note: Note): void {
    const base = record.acknowledgedNote
    if (
      base === null || record.acknowledgedVersion === null ||
      note.notebook_id === record.notebookId || note.row_version <= record.acknowledgedVersion
    ) return
    // An open conflict can already know a newer state than the acknowledged one.
    if (record.conflictSnapshot && note.row_version < record.conflictSnapshot.row_version) return
    const source = record.notebookId
    record.notebookId = note.notebook_id
    record.acknowledgedVersion = note.row_version
    record.acknowledgedNote = withContentOf(note, base)
    if (record.conflictSnapshot && note.row_version > record.conflictSnapshot.row_version) record.conflictSnapshot = note
    leaveNotebook(record, source, note)
  }

  /** The note is known to be in another notebook now: its list row goes there and the note counts are loaded again. */
  function leaveNotebook(record: NoteDraftRecord, source: string, note: Note): void {
    stampMembership(record)
    removeFromNoteList(source, note.id)
    placeInNoteList(note)
    void restartQueries(currentQueryClient, { queryKey: ['notebooks'], exact: true })
  }

  /**
   * A list requested after the note was found deleted holds it: the note
   * exists, so the kept text becomes a conflict with the listed note and the
   * owner chooses. Nothing is sent.
   */
  function reviveAsConflict(record: NoteDraftRecord, note: Note): void {
    const base = record.acknowledgedNote
    if (base === null || (record.acknowledgedVersion !== null && note.row_version < record.acknowledgedVersion)) return
    followNote(record, note)
    record.conflictSnapshot = note
    record.error = { kind: 'conflict', message: 'Ghi chú vẫn còn ở nơi khác. Bản nháp hiện tại được giữ lại.' }
    record.status = 'conflict'
  }

  /**
   * Seeds or refreshes the draft of a listed note. A refetch never replaces
   * the text of a dirty, saving, failed, conflicting or quarantined draft, and
   * never moves a saved draft back to an older row_version; a draft with
   * unsaved work only follows its note to another notebook. A listed note that
   * an unacknowledged create committed resolves to that brand-new draft, which
   * is left alone, so a note never gets a second draft. listedFence is the
   * listFence() of the list response that holds the note; a cached row has none.
   */
  function hydrate(note: Note, listedFence?: number): NoteDraftRecord | null {
    const ownerId = sessionOwnerId()
    if (ownerId === null || account.status !== 'ready' || !account.context || !notesApi.isNote(note)) return null

    const dataEpoch = account.context.data_epoch
    const key = resourceKey(ownerId, note.id)
    const earlier = drafts.value[key]
    const newSessionEpoch = sessionEpoch()
    if (earlier && newSessionEpoch !== null && isOfEarlierSession(earlier)) reconcileSessionDraft(earlier, newSessionEpoch)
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
      if (isOfEarlierSession(existing)) {
        // Unsaved work waits, hidden, for the account context of the new session.
        if (needsAttention(existing)) return null
        acceptServerNote(existing, note, dataEpoch)
        return existing
      }

      if (needsAttention(existing) || timers.has(existing.localId) || inFlight.has(existing.localId)) {
        // A draft of another data epoch and a quarantined draft stay exactly as they are.
        if (existing.dataEpoch !== dataEpoch || existing.status === 'quarantined') return existing
        if (existing.status !== 'remote_deleted') {
          followNote(existing, note)
          meetListedNote(existing, note, dataEpoch)
        } else if (listedFence !== undefined && listedFence >= (membershipStamps.get(existing.localId) ?? 0)) reviveAsConflict(existing, note)
        return existing
      }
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

  /**
   * Seeds or refreshes the drafts of a listed notebook. With a complete list
   * of one notebook (its notebookId and the listFence() captured before the
   * fetch), a saved note of that notebook that the list no longer holds was
   * moved or deleted elsewhere. A clean draft of it is dropped silently. For a
   * draft that still holds unsaved work the list proves nothing: its save is
   * sent now and the server decides, so only a 404 marks it remote-deleted. A
   * running timer or save is left alone, and a conflict waits for the owner.
   * A quarantined draft, a draft of another session or data epoch, a draft
   * with a move or delete running, and a draft whose create or move was
   * acknowledged after the fetch started are never touched.
   */
  function hydrateList(notes: readonly Note[], listing?: { readonly notebookId: string; readonly fence: number }): void {
    for (const note of notes) hydrate(note, listing?.notebookId === note.notebook_id ? listing.fence : undefined)
    if (listing) reconcileMissingNotes(notes, listing.notebookId, listing.fence)
  }

  function reconcileMissingNotes(notes: readonly Note[], notebookId: string, fence: number): void {
    const ownerId = sessionOwnerId()
    if (ownerId === null || account.status !== 'ready' || !account.context) return
    if (typeof notebookId !== 'string' || notebookId.length === 0 || !Number.isInteger(fence) || fence < 0) return
    // Only a well-formed list of exactly this notebook can prove that a note is gone.
    if (!notes.every((note) => notesApi.isNote(note) && note.notebook_id === notebookId)) return

    const listed = new Set(notes.map((note) => note.id))
    const dataEpoch = account.context.data_epoch
    for (const record of Object.values(drafts.value)) {
      if (record.ownerId !== ownerId || record.noteId === null || record.notebookId !== notebookId) continue
      if (listed.has(record.noteId)) continue
      if (record.requiresReconciliation || record.authGeneration !== auth.generation || record.dataEpoch !== dataEpoch) continue
      if (record.status === 'quarantined' || record.status === 'remote_deleted') continue
      if (moves.has(record.localId) || deletes.has(record.localId)) continue
      if ((membershipStamps.get(record.localId) ?? 0) > fence) continue

      // A running timer or save already asks the server.
      if (timers.has(record.localId) || inFlight.has(record.localId)) continue
      if (holdsUnsavedWork(record)) void save(record.noteId)
      else forgetRecord(record)
    }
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
    // A remote-deleted draft is read-only: its text is kept exactly as it was when the note vanished.
    if (!record || record.status === 'remote_deleted') return
    const title = edit.title ?? record.title
    const body = edit.body ?? record.body
    if (title === record.title && body === record.body) return

    record.title = title
    record.body = body
    record.clientRevision += 1

    if (record.status === 'conflict' || record.status === 'quarantined') return
    // The notebook is still gone: the text is kept, and the owner chooses where to save it.
    if (record.error?.kind === 'notebook_gone') return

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
    if (
      record.requiresReconciliation ||
      record.status === 'conflict' ||
      record.status === 'quarantined' ||
      record.status === 'remote_deleted'
    ) return false
    if (
      record.status === 'error' && record.pendingCommand === null &&
      record.error?.kind !== 'network' && record.error?.kind !== 'temporary'
    ) return false
    return !isBlankUncreated(record)
  }

  /**
   * Marks a draft whose note was deleted elsewhere. The title and body stay as
   * they are, the pending command and any conflict are dropped, and the draft
   * never sends a create, an update or a retry again. A quarantined draft is
   * never marked: it stays quarantined.
   */
  function markRemoteDeleted(record: NoteDraftRecord): void {
    if (record.status === 'quarantined') return
    clearTimer(record)
    stampMembership(record)
    record.pendingCommand = null
    record.conflictSnapshot = null
    record.error = {
      kind: 'not_found',
      message: 'Ghi chú đã bị xóa ở nơi khác. Nội dung bản nháp được giữ trong phiên này nhưng không thể lưu lại.',
    }
    record.status = 'remote_deleted'
  }

  /**
   * Takes a note whose text this draft now builds on as its acknowledged base.
   * When a move acknowledged first already set a newer row_version, only the
   * text and content_version advance; the notebook and the other versions stay
   * as the move set them. A note that another device moved takes its draft and
   * its list row along.
   */
  function advanceBase(record: NoteDraftRecord, note: Note): void {
    const base = record.acknowledgedNote
    if (record.acknowledgedVersion === null || base === null || note.row_version > record.acknowledgedVersion) {
      const source = record.notebookId
      record.acknowledgedVersion = note.row_version
      record.acknowledgedNote = note
      record.notebookId = note.notebook_id
      if (source !== note.notebook_id) leaveNotebook(record, source, note)
    } else if (note.content_version > base.content_version) {
      record.acknowledgedNote = withContentOf(base, note)
    }
  }

  /**
   * A conflict whose saved snapshot already holds the draft's text, or the
   * text this command sent, is no conflict: the draft converges to that
   * snapshot without asking. Newer edits stay dirty and save from it.
   */
  function convergeOnSnapshot(record: NoteDraftRecord, pending: PendingNoteCommand, snapshot: Note): boolean {
    const matchesDraft = snapshot.title === record.title && snapshot.body === record.body
    const matchesSent = snapshot.title === pending.request.title && snapshot.body === pending.request.body
    if (!matchesDraft && !matchesSent) return false

    record.pendingCommand = null
    record.acknowledgedClientRevision = Math.max(
      record.acknowledgedClientRevision,
      matchesDraft ? record.clientRevision : pending.revision,
    )
    advanceBase(record, snapshot)
    record.conflictSnapshot = null
    record.error = null
    record.status = settledStatus(record)
    return true
  }

  function handleSaveError(record: NoteDraftRecord, pending: PendingNoteCommand, error: unknown): void {
    applySaveError(record, pending, error)
    // A refused conflict choice leaves the conflict open, so the owner can choose again.
    if (
      pending.kind === 'update' && pending.resolution && record.conflictSnapshot !== null &&
      record.pendingCommand === null && record.status === 'error'
    ) {
      record.status = 'conflict'
    }
  }

  function applySaveError(record: NoteDraftRecord, pending: PendingNoteCommand, error: unknown): void {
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
      if (convergeOnSnapshot(record, pending, snapshot)) return
      // The draft and the saved snapshot are kept side by side; nothing is merged or retried.
      clearTimer(record)
      // A refusal older than a move acknowledged first shows its text in the
      // note's current notebook and row_version, so either choice still applies.
      const acknowledged = record.acknowledgedNote
      record.conflictSnapshot = acknowledged && snapshot.row_version < acknowledged.row_version
        ? withContentOf(acknowledged, snapshot)
        : snapshot
      followNote(record, snapshot)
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
      // The server refused before writing: the identical command stays pending and is held until writes are open.
      holdForFence(record, apiErrorMessage(error))
      return
    }

    if (status === 422) {
      record.pendingCommand = null
      const fields = apiError?.validation?.errors
      const message = fields?.title
        ? fieldErrorMessage(fields.title, 'Tiêu đề không hợp lệ.')
        : fields?.body
          ? fieldErrorMessage(fields.body, 'Nội dung không hợp lệ.')
          : apiErrorMessage(error, { invalid: 'Dữ liệu ghi chú không hợp lệ.' })
      record.error = { kind: 'validation', message }
      record.status = 'error'
      return
    }

    if (status === 401 || status === 403) {
      record.error = { kind: 'unauthorized', message: 'Phiên làm việc không còn hợp lệ. Hãy đăng nhập lại.' }
      record.status = 'blocked'
      return
    }

    if (pending.kind === 'update' && notesApi.isNoteNotFoundError(error)) {
      // The note was deleted elsewhere: never recreate it and never retry this save.
      markRemoteDeleted(record)
      return
    }

    if (pending.kind === 'create' && notesApi.isNoteNotFoundError(error)) {
      // The notebook was deleted: a final refusal. The notebook list is loaded again, so the draft shows in the default one.
      clearTimer(record)
      record.pendingCommand = null
      record.error = { kind: 'notebook_gone', message: 'Cuốn vở của ghi chú này đã bị xóa.' }
      record.status = 'error'
      void restartQueries(currentQueryClient, { queryKey: ['notebooks'], exact: true })
      return
    }

    if (status === 419 || status === 429) {
      // Refused before it was applied, so the next save is a new command. Only a command that an
      // earlier try may have applied is kept: this refusal says nothing about that try.
      if (!unknownOutcomes.has(pending.request.command_id)) record.pendingCommand = null
      record.error = {
        kind: 'temporary',
        message: record.pendingCommand !== null
          ? `Chưa xác định được kết quả của lần lưu trước. ${apiErrorMessage(error)}`
          : status === 419
            ? 'Phiên bảo mật đã hết hạn nên ghi chú chưa được lưu. Bản nháp được giữ lại; hãy thử lại.'
            : 'Quá nhiều yêu cầu nên ghi chú chưa được lưu. Bản nháp được giữ lại; hãy chờ một lát rồi thử lại.',
      }
      record.status = 'error'
      return
    }

    // A 408 leaves the outcome unknown, like a lost answer.
    if (status !== null && status >= 400 && status < 500 && status !== 408) {
      record.pendingCommand = null
      record.error = { kind: 'unexpected', message: apiErrorMessage(error) }
      record.status = 'error'
      return
    }

    // Transport, server or contract failure: the write may have committed. Keep the exact command.
    unknownOutcomes.add(pending.request.command_id)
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
      stampMembership(record)
    }

    record.pendingCommand = null
    unknownOutcomes.delete(pending.request.command_id)
    reconciledDrafts.delete(record.localId)
    // The server applied this revision's text, even when a newer state of the
    // note, such as a move acknowledged first, was already applied.
    record.acknowledgedClientRevision = Math.max(record.acknowledgedClientRevision, pending.revision)
    // The open editor's text is never replaced by an acknowledgement.
    advanceBase(record, note)
    record.conflictSnapshot = null
    record.error = null
    record.status = settledStatus(record)
    if (pending.kind === 'create') listCreatedNote(note)
  }

  /** The lists show a created note, whichever view is on screen; the count is then read from the server again. */
  function listCreatedNote(note: Note): void {
    const listed = currentQueryClient.getQueryData<NoteListResult>(['notes', note.notebook_id])
    // A list that already holds the note was read after the create, as were the counts.
    const counted = listed?.notes.some((n) => n.id === note.id) ?? false
    placeInNoteList(note)
    if (!counted) adjustNoteCounts({ [note.notebook_id]: 1 })
    void restartQueries(currentQueryClient, { queryKey: ['notebooks'], exact: true })
  }

  /**
   * Holds a draft while the write fence is closed: nothing is sent and the
   * draft is never reported as saved. A draft with no command stays dirty; a
   * retry keeps its exact command. It is saved once the fence is released in
   * the same data epoch.
   */
  function holdForFence(record: NoteDraftRecord, reason: string): void {
    clearTimer(record)
    heldByFence.set(record.localId, sync.reconcileSequence())
    record.error = { kind: 'preflight', message: reason }
    record.status = record.pendingCommand === null ? 'dirty' : 'blocked'
  }

  async function performSave(record: NoteDraftRecord, ownerIdAtStart: number, authGenerationAtStart: number): Promise<void> {
    let preflight: { allowed: boolean; reason?: string; fenced?: boolean }
    try {
      preflight = await sync.reconcileBeforeWrite()
    } catch {
      preflight = { allowed: false, reason: 'Không thể đồng bộ trạng thái mới nhất trước khi ghi.' }
    }

    if (!isLive(record) || record.requiresReconciliation || record.status === 'quarantined') return
    // The draft was already taken over by a newer session, whose own save settles it.
    if (auth.generation !== authGenerationAtStart && record.authGeneration === auth.generation) return
    // A list that arrived during the preflight opened a conflict: the owner chooses first.
    if (record.status === 'conflict') return
    // Or it already held the draft's text and settled it: a refused preflight has nothing left to hold back.
    if (!isDirtyRecord(record) && record.pendingCommand === null) {
      record.status = settledStatus(record)
      return
    }
    if (!preflight.allowed && preflight.fenced) {
      holdForFence(record, preflight.reason ?? 'Tài khoản đang tạm khóa ghi. Bản nháp được giữ lại và chưa được lưu.')
      return
    }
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

    if (account.status === 'ready' && account.context && (account.context.write_state !== 'open' || sync.writeFenceHeld)) {
      holdForFence(record, sync.writeFenceReason ?? 'Tài khoản đang tạm khóa ghi. Bản nháp được giữ lại và chưa được lưu.')
      return
    }
    if (account.status !== 'ready' || !account.context) {
      record.error = { kind: 'preflight', message: 'Tài khoản chưa sẵn sàng để ghi. Bản nháp được giữ lại.' }
      record.status = 'blocked'
      return
    }

    const currentEpoch = account.context.data_epoch
    if (record.dataEpoch !== currentEpoch) {
      quarantine(record, 'Chu kỳ dữ liệu tài khoản đã đổi. Bản nháp được giữ lại, không tự chuyển sang chu kỳ mới.')
      return
    }
    heldByFence.delete(record.localId)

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
        if (!isLive(record) || record.requiresReconciliation || record.pendingCommand !== pending || sessionOwnerId() === null) return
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

    // A known closed fence holds the draft without a preflight; it is saved when the fence is released.
    if (sync.writeFenceHeld) {
      holdForFence(record, sync.writeFenceReason ?? 'Tài khoản đang tạm khóa ghi. Bản nháp được giữ lại và chưa được lưu.')
      return Promise.resolve()
    }

    return startSave(record)
  }

  /** Puts a save on its way: the pending command unchanged, or a new one with the latest text. */
  function startSave(record: NoteDraftRecord): Promise<void> {
    clearTimer(record)
    const ownerIdAtStart = record.ownerId
    const authGenerationAtStart = auth.generation
    record.status = 'saving'
    record.error = null

    const operation = performSave(record, ownerIdAtStart, authGenerationAtStart).finally(() => {
      // A save of an ended session no longer owns the draft: a newer save may be running for it.
      if (inFlight.get(record.localId) !== operation) return
      inFlight.delete(record.localId)
      if (!isLive(record)) return
      if (record.status === 'saving') record.status = settledStatus(record)
      // Edits made while this save was in flight are coalesced into exactly one follow-up save;
      // a draft held by the write fence waits for the fence instead.
      if (record.status === 'dirty' && !timers.has(record.localId) && !heldByFence.has(record.localId)) {
        void save(record.noteId ?? record.clientId!)
      }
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

  /**
   * The owner's choice for a new note whose notebook was deleted: the draft
   * goes to this notebook and is saved at once with its latest text and a new
   * command. Any other draft is left alone, so a note never changes its
   * notebook by itself.
   */
  function saveToNotebook(draftId: string, notebookId: string): void {
    const record = getDraft(draftId)
    if (!record || record.noteId !== null || record.pendingCommand !== null || record.error?.kind !== 'notebook_gone' ||
      typeof notebookId !== 'string' || notebookId.length === 0) return
    record.notebookId = notebookId
    record.error = null
    if (isBlankUncreated(record)) {
      record.acknowledgedClientRevision = record.clientRevision
      record.status = 'saved'
      return
    }
    record.status = 'dirty'
    flush(draftId)
  }

  /** True while this device holds a new note of the notebook that the server has not created yet; a blank one does not count. */
  function hasUnsavedNewNotes(notebookId: string): boolean {
    const ownerId = sessionOwnerId()
    return Object.values(drafts.value).some((record) =>
      record.ownerId === ownerId && record.noteId === null && record.notebookId === notebookId &&
      !record.requiresReconciliation && record.status !== 'quarantined' && !isBlankUncreated(record),
    )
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

  /** A failure after which the move or delete may still have been applied. */
  function unknownFailure(reason: NoteCommandFailureReason, message: string): NoteCommandFailure {
    return { ok: false, reason, message, outcomeUnknown: true }
  }

  /**
   * Maps a refused or failed move or delete to its failure. The draft is never
   * touched here: the note stays in its notebook with its text.
   */
  function commandFailure(error: unknown, noteId: string, notFoundMessage: string, unknownMessage: string): NoteCommandFailure {
    // Transport, server or contract failure: nothing is reported as done or as not done.
    if (isUnknownOutcome(error)) return unknownFailure('unknown', unknownMessage)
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
      return failure('stale_context', 'Chu kỳ dữ liệu tài khoản đã thay đổi. Hãy tải lại trước khi tiếp tục. Ghi chú được giữ nguyên.')
    }
    if (status === 423 || (status === 409 && code === 'write_fence_active')) {
      return failure('blocked', apiErrorMessage(error))
    }
    if (status === 401 || status === 403) return failure('blocked', apiErrorMessage(error))
    if (status === 404) return failure('not_found', notFoundMessage)
    return failure('invalid', apiErrorMessage(error))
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

  /** Changes the cached note count of each named notebook by its delta. */
  function adjustNoteCounts(deltas: Record<string, number>): void {
    editCachedList<NotebookListResult>(currentQueryClient, ['notebooks'], (old) => ({
      notebooks: old.notebooks.map((nb) => {
        const delta = deltas[nb.id]
        return delta ? { ...nb, note_count: Math.max(0, nb.note_count + delta) } : nb
      }),
    }))
  }

  function removeFromNoteList(notebookId: string, noteId: string): void {
    editCachedList<NoteListResult>(currentQueryClient, ['notes', notebookId], (old) =>
      old.notes.some((n) => n.id === noteId) ? { notes: old.notes.filter((n) => n.id !== noteId) } : old,
    )
  }

  /** Puts a note at the top of its notebook's list when that list is loaded and holds no row as new. */
  function placeInNoteList(note: Note): void {
    editCachedList<NoteListResult>(currentQueryClient, ['notes', note.notebook_id], (old) => {
      const listed = old.notes.find((n) => n.id === note.id)
      if (listed && listed.row_version >= note.row_version) return old
      return { notes: [note, ...old.notes.filter((n) => n.id !== note.id)] }
    })
  }

  /**
   * Applies a confirmed move: the draft follows the note to its notebook. The
   * answer may carry a newer content_version that another device, or a save of
   * this draft still in flight, wrote. A draft with unsaved work keeps its
   * text and the content base it was edited from, so its next save is checked
   * against the text the owner saw; a clean draft shows the answer's text. The
   * note leaves the source list cache, enters the target list cache when that
   * list is loaded, and the note counts follow.
   */
  function applyMoveAcknowledgement(record: NoteDraftRecord, sourceNotebookId: string, note: Note, realMove: boolean): void {
    if (record.acknowledgedVersion === null || note.row_version > record.acknowledgedVersion) {
      const base = record.acknowledgedNote
      const contentChanged = base !== null && base.content_version !== note.content_version
      const holdsBase = needsAttention(record) || timers.has(record.localId) || inFlight.has(record.localId)
      record.acknowledgedVersion = note.row_version
      record.acknowledgedNote = contentChanged && holdsBase ? withContentOf(note, base) : note
      record.notebookId = note.notebook_id
      if (contentChanged && !holdsBase) {
        record.title = note.title
        record.body = note.body
      }
    }
    // A move never changes content, but it raises row_version; an open
    // conflict takes the moved note as its snapshot so it stays resolvable
    // and a 'saved' choice lands in the note's new notebook.
    const snapshot = record.conflictSnapshot
    if (snapshot && snapshot.id === note.id && note.row_version > snapshot.row_version) {
      record.conflictSnapshot = note
    }
    stampMembership(record)

    if (sourceNotebookId !== note.notebook_id) removeFromNoteList(sourceNotebookId, note.id)
    placeInNoteList(note)

    if (realMove && sourceNotebookId !== note.notebook_id) {
      adjustNoteCounts({ [sourceNotebookId]: -1, [note.notebook_id]: 1 })
    }
  }

  /**
   * The move of this draft whose outcome is unknown, while it can still apply:
   * a newer acknowledged membership_version, or a draft that was accepted from
   * another data epoch, ends it.
   */
  function openUnknownMove(record: NoteDraftRecord): Readonly<MoveNoteRequest> | undefined {
    const earlier = unknownMoves.get(record.localId)
    if (!earlier) return undefined
    if (earlier.data_epoch === record.dataEpoch &&
      earlier.base_membership_version === record.acknowledgedNote?.membership_version) return earlier
    unknownMoves.delete(record.localId)
    return undefined
  }

  /** A refusal whose text first says that the outcome of an earlier try is unknown; the note is not called unchanged. */
  function stillUnknown(unknownMessage: string, refused: NoteCommandFailure): NoteCommandFailure {
    const reason = refused.message.replace(/ (Ghi chú|Bản nháp) được giữ nguyên\.$/, '')
    return unknownFailure(refused.reason, unknownEarlierTry(unknownMessage, reason))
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
    if (record.acknowledgedNote?.id !== noteId || deletes.has(record.localId)) {
      return failure('unavailable', 'Ghi chú này chưa thể chuyển lúc này.')
    }

    const earlier = openUnknownMove(record)
    if (!earlier) return sendNewMove(record, noteId, targetNotebookId, ownerIdAtStart, authGenerationAtStart)

    // First the unchanged move without an answer; another notebook chosen since then follows as its own move.
    const repeated = await sendMove(record, noteId, earlier, ownerIdAtStart, authGenerationAtStart)
    if (earlier.notebook_id === targetNotebookId) return repeated
    if (!repeated.ok) {
      // The first target is gone or was refused, so that move never happened: only the new choice counts.
      const settled = !repeated.outcomeUnknown && (repeated.reason === 'not_found' || repeated.reason === 'invalid')
      return settled && !unknownMoves.has(record.localId)
        ? sendNewMove(record, noteId, targetNotebookId, ownerIdAtStart, authGenerationAtStart)
        : repeated
    }
    // Another device may have moved the note there already.
    if (record.acknowledgedNote.notebook_id === targetNotebookId) return { ok: true, note: record.acknowledgedNote }

    const next = await commandPreflight(record, ownerIdAtStart, authGenerationAtStart) ??
      await sendNewMove(record, noteId, targetNotebookId, ownerIdAtStart, authGenerationAtStart)
    return next.ok ? next : { ...next, message: `${EARLIER_MOVE_MESSAGE} ${next.message}`, earlierMoveApplied: true }
  }

  /** Sends a move with the versions acknowledged last. */
  function sendNewMove(
    record: NoteDraftRecord,
    noteId: string,
    targetNotebookId: string,
    ownerIdAtStart: number,
    authGenerationAtStart: number,
  ): Promise<NoteMoveOutcome> {
    const request = Object.freeze({
      command_id: challengesApi.generateCommandId(),
      data_epoch: account.context!.data_epoch,
      base_membership_version: record.acknowledgedNote!.membership_version,
      notebook_id: targetNotebookId,
    })
    return sendMove(record, noteId, request, ownerIdAtStart, authGenerationAtStart)
  }

  /** Sends one move request; it is kept while its outcome is unknown. */
  async function sendMove(
    record: NoteDraftRecord,
    noteId: string,
    request: Readonly<MoveNoteRequest>,
    ownerIdAtStart: number,
    authGenerationAtStart: number,
  ): Promise<NoteMoveOutcome> {
    const sourceNotebookId = record.acknowledgedNote!.notebook_id
    const targetNotebookId = request.notebook_id
    const dataEpoch = request.data_epoch

    let result: NoteMutationResult
    try {
      result = await notesApi.moveNote(noteId, request)
    } catch (error) {
      if (!ackStillValid(record, ownerIdAtStart, authGenerationAtStart, dataEpoch)) {
        return isUnknownOutcome(error)
          ? unknownFailure('stale_context', `${MOVE_UNKNOWN_MESSAGE} Phiên hoặc chu kỳ dữ liệu đã đổi trong lúc chờ kết quả.`)
          : failure('stale_context', 'Phiên hoặc chu kỳ dữ liệu đã đổi. Ghi chú được giữ nguyên.')
      }
      if (isUnknownOutcome(error)) unknownMoves.set(record.localId, request)
      else if (settlesEarlierTry(error)) unknownMoves.delete(record.localId)
      return commandFailure(
        error,
        noteId,
        'Ghi chú hoặc cuốn vở đích không còn tồn tại.',
        `${MOVE_UNKNOWN_MESSAGE} Hãy kiểm tra kết nối, xem lại ghi chú rồi thử lại.`,
      )
    }

    if (!ackStillValid(record, ownerIdAtStart, authGenerationAtStart, dataEpoch) || result.data_epoch !== dataEpoch) {
      return unknownFailure('stale_context', `${MOVE_UNKNOWN_MESSAGE} Phiên hoặc chu kỳ dữ liệu đã đổi trong lúc chờ kết quả.`)
    }
    if (result.note.id !== noteId || result.note.notebook_id !== targetNotebookId) {
      unknownMoves.set(record.localId, request)
      return unknownFailure('unknown', `${MOVE_UNKNOWN_MESSAGE} Phản hồi không khớp với ghi chú.`)
    }

    const ackAccepted = await sync.recordMutationAck(result.account_revision, result.data_epoch, authGenerationAtStart)
    if (!ackAccepted || !ackStillValid(record, ownerIdAtStart, authGenerationAtStart, dataEpoch)) {
      return unknownFailure('stale_context', `${MOVE_UNKNOWN_MESSAGE} Phiên hoặc chu kỳ dữ liệu đã đổi trong lúc chờ kết quả.`)
    }

    unknownMoves.delete(record.localId)
    applyMoveAcknowledgement(record, sourceNotebookId, result.note, result.note.membership_version > request.base_membership_version)
    return { ok: true, note: result.note }
  }

  /**
   * Moves a saved note to another notebook of the owner as its own command,
   * beside any content save of the same note. The draft keeps its note ID and
   * text. Resolves with success only after the server acknowledged the move;
   * every failure keeps the note in its notebook and keeps the draft. A move
   * without an answer keeps its exact request: the next move of the note
   * repeats it first, and a refusal that does not settle it leaves it unknown.
   */
  function moveNote(draftId: string, targetNotebookId: string): Promise<NoteMoveOutcome> {
    const record = getDraft(draftId)
    if (!record || record.noteId === null || !record.acknowledgedNote ||
      record.status === 'quarantined' || record.status === 'remote_deleted' ||
      typeof targetNotebookId !== 'string' || targetNotebookId.length === 0) {
      return Promise.resolve(failure('unavailable', 'Ghi chú này chưa thể chuyển lúc này.'))
    }
    if (moves.has(record.localId) || deletes.has(record.localId)) {
      return Promise.resolve(failure('unavailable', 'Ghi chú đang được chuyển hoặc xóa.'))
    }

    const wasUnknown = openUnknownMove(record) !== undefined
    const operation = performMove(record, record.noteId, targetNotebookId, record.ownerId, auth.generation)
      .then((outcome) => {
        if (outcome.ok || outcome.outcomeUnknown || outcome.earlierMoveApplied) return outcome
        // A restore during the retry drops the draft with its record, but settles nothing.
        const open = unknownMoves.has(record.localId) || (wasUnknown && !isLive(record))
        return open ? stillUnknown(MOVE_UNKNOWN_MESSAGE, outcome) : outcome
      })
      .finally(() => {
        if (moves.get(record.localId) === operation) moves.delete(record.localId)
      })
    moves.set(record.localId, operation)
    return operation
  }

  /** Removes a draft with its timer, aliases, links and fence stamp; the list caches are left alone. */
  function forgetRecord(record: NoteDraftRecord): void {
    clearTimer(record)
    const key = keyOf(record)
    if (drafts.value[key] === record) delete drafts.value[key]
    for (const [alias, target] of aliases) {
      if (target === key) aliases.delete(alias)
    }
    for (const [linkKey, linkedKey] of createLinks) {
      if (linkKey === key || linkedKey === key) createLinks.delete(linkKey)
    }
    membershipStamps.delete(record.localId)
    heldByFence.delete(record.localId)
    reconciledDrafts.delete(record.localId)
    unknownDeletes.delete(record.localId)
    unknownMoves.delete(record.localId)
  }

  /** The server no longer has a note this device asked to delete: it leaves the view like an acknowledged delete. */
  function dropVanishedNote(record: NoteDraftRecord, noteId: string): NoteDeleteOutcome {
    const { notebookId } = record
    forgetRecord(record)
    removeFromNoteList(notebookId, noteId)
    // Which count already lacks the note is not known, so the counts are read again.
    void restartQueries(currentQueryClient, { queryKey: ['notebooks'], exact: true })
    return { ok: true, deletedNoteId: noteId, notebookId }
  }

  /** Removes a deleted note's draft, its aliases and links, and its list rows. */
  function dropDeletedNote(record: NoteDraftRecord, deletion: NoteDeletionResult): void {
    forgetRecord(record)

    removeFromNoteList(deletion.notebook_id, deletion.deleted_note_id)
    if (record.notebookId !== deletion.notebook_id) removeFromNoteList(record.notebookId, deletion.deleted_note_id)
    adjustNoteCounts({ [deletion.notebook_id]: -1 })
  }

  /**
   * A save without an answer may have raised the note's version: the identical
   * command is sent once more, so the delete carries the version it returns.
   * Returns why the delete must not be sent, or null when it may.
   */
  async function settlePendingSave(record: NoteDraftRecord, authGenerationAtStart: number): Promise<NoteCommandFailure | null> {
    if (record.pendingCommand === null) return null
    const stale = () => !isLive(record) || record.requiresReconciliation || record.status === 'quarantined' ||
      auth.generation !== authGenerationAtStart
    const staleFailure = () => failure('stale_context', 'Phiên hoặc chu kỳ dữ liệu đã đổi. Ghi chú được giữ nguyên.')
    if (stale()) return staleFailure()
    if (sync.writeFenceHeld) {
      return failure('blocked', sync.writeFenceReason ?? 'Tài khoản đang tạm khóa ghi. Ghi chú được giữ nguyên.')
    }

    await startSave(record)

    if (stale()) return staleFailure()
    if (record.pendingCommand !== null) {
      return record.status === 'blocked'
        ? failure('blocked', record.error?.message ?? 'Chưa thể ghi lúc này. Ghi chú được giữ nguyên.')
        : failure('unknown', 'Chưa xác định được kết quả của lần lưu trước. Hãy thử lại sau khi ghi chú được lưu.')
    }
    if (record.status === 'conflict') {
      return failure('conflict', 'Ghi chú đã thay đổi ở nơi khác. Ghi chú và bản nháp được giữ nguyên.', record.conflictSnapshot ?? undefined)
    }
    if (record.status === 'remote_deleted') return failure('not_found', 'Không tìm thấy ghi chú. Bản nháp được giữ nguyên.')
    return null
  }

  async function performDelete(record: NoteDraftRecord, noteId: string, ownerIdAtStart: number, authGenerationAtStart: number): Promise<NoteDeleteOutcome> {
    // The pending autosave is cancelled; a save or move already on the wire settles first,
    // so the delete carries the versions the server acknowledged last.
    clearTimer(record)
    await Promise.allSettled([inFlight.get(record.localId), moves.get(record.localId)])
    const unsettled = await settlePendingSave(record, authGenerationAtStart)
    // The save found the note gone: that is what the earlier delete without an answer asked for.
    if (unknownDeletes.has(record.localId) && isLive(record) && record.status === 'remote_deleted') {
      return dropVanishedNote(record, noteId)
    }
    if (unsettled) return unsettled

    const blocked = await commandPreflight(record, ownerIdAtStart, authGenerationAtStart)
    if (blocked) return blocked

    // A move without an answer may have raised the membership_version: it is repeated first, unchanged.
    const lostMove = openUnknownMove(record)
    if (lostMove) {
      const repeated = await sendMove(record, noteId, lostMove, ownerIdAtStart, authGenerationAtStart)
      if (!repeated.ok && (repeated.outcomeUnknown || unknownMoves.has(record.localId))) {
        // Only the move is unknown: the delete itself was not sent.
        return failure(repeated.reason, repeated.outcomeUnknown ? repeated.message : stillUnknown(MOVE_UNKNOWN_MESSAGE, repeated).message)
      }
      const heldNow = await commandPreflight(record, ownerIdAtStart, authGenerationAtStart)
      if (heldNow) return heldNow
    }

    const acknowledged = record.acknowledgedNote
    if (!acknowledged || acknowledged.id !== noteId) {
      return failure('unavailable', 'Ghi chú này chưa thể xóa lúc này.')
    }

    const dataEpoch = account.context!.data_epoch
    const earlier = unknownDeletes.get(record.localId)
    // A newer version acknowledged since then proves that the note outlived the earlier delete, which can no longer apply.
    const repeats = earlier !== undefined && earlier.data_epoch === dataEpoch &&
      earlier.base_content_version === acknowledged.content_version &&
      earlier.base_membership_version === acknowledged.membership_version
    if (!repeats) unknownDeletes.delete(record.localId)
    const request = repeats ? earlier : Object.freeze({
      command_id: challengesApi.generateCommandId(),
      data_epoch: dataEpoch,
      base_content_version: acknowledged.content_version,
      base_membership_version: acknowledged.membership_version,
    })
    const staleAnswer = () =>
      unknownFailure('stale_context', `${DELETE_UNKNOWN_MESSAGE} Phiên hoặc chu kỳ dữ liệu đã đổi trong lúc chờ kết quả.`)

    let result: NoteDeletionResult
    try {
      result = await notesApi.deleteNote(noteId, request)
    } catch (error) {
      if (!ackStillValid(record, ownerIdAtStart, authGenerationAtStart, dataEpoch)) {
        return isUnknownOutcome(error)
          ? staleAnswer()
          : failure('stale_context', 'Phiên hoặc chu kỳ dữ liệu đã đổi. Ghi chú được giữ nguyên.')
      }
      if (repeats && errorStatus(error) === 404) return dropVanishedNote(record, noteId)
      if (isUnknownOutcome(error)) unknownDeletes.set(record.localId, request)
      else if (settlesEarlierTry(error)) unknownDeletes.delete(record.localId)
      return commandFailure(
        error,
        noteId,
        'Ghi chú không còn tồn tại. Bản nháp được giữ lại.',
        `${DELETE_UNKNOWN_MESSAGE} Hãy kiểm tra kết nối rồi thử lại; lần thử lại gửi đúng yêu cầu xóa này.`,
      )
    }

    if (!ackStillValid(record, ownerIdAtStart, authGenerationAtStart, dataEpoch) || result.data_epoch !== dataEpoch) {
      return staleAnswer()
    }
    if (result.deleted_note_id !== noteId) {
      unknownDeletes.set(record.localId, request)
      return unknownFailure('unknown', `${DELETE_UNKNOWN_MESSAGE} Phản hồi không khớp với ghi chú.`)
    }

    const ackAccepted = await sync.recordMutationAck(result.account_revision, result.data_epoch, authGenerationAtStart)
    if (!ackAccepted || !ackStillValid(record, ownerIdAtStart, authGenerationAtStart, dataEpoch)) return staleAnswer()

    dropDeletedNote(record, result)
    return { ok: true, deletedNoteId: result.deleted_note_id, notebookId: result.notebook_id }
  }

  /** A refusal of the repeat says nothing about an earlier delete without an answer, unless it shows the note still there. */
  function afterUnknownDelete(record: NoteDraftRecord, outcome: NoteDeleteOutcome, wasUnknown: boolean): NoteDeleteOutcome {
    if (outcome.ok || outcome.outcomeUnknown) return outcome
    // A restore during the retry drops the draft with its record, but settles nothing.
    if (!unknownDeletes.has(record.localId) && !(wasUnknown && !isLive(record))) return outcome
    if (outcome.reason === 'conflict') {
      unknownDeletes.delete(record.localId)
      return outcome
    }
    return stillUnknown(DELETE_UNKNOWN_MESSAGE, outcome)
  }

  /**
   * Permanently deletes a saved note after the owner confirmed it. The note's
   * pending autosave is cancelled, an in-flight save or move settles first and
   * a save without an answer is repeated once, then the acknowledged
   * content_version and membership_version are sent. The draft and the cached
   * rows are dropped only after the server acknowledged the delete; on any
   * failure the note and its draft stay, and its autosave resumes. A delete
   * without an answer keeps its exact request: confirming again repeats it, and
   * the note leaves with its acknowledgement or when the server no longer has it.
   */
  function deleteNote(draftId: string): Promise<NoteDeleteOutcome> {
    const record = getDraft(draftId)
    if (!record || record.noteId === null || !record.acknowledgedNote || record.status === 'quarantined' ||
      (record.status === 'remote_deleted' && !unknownDeletes.has(record.localId))) {
      return Promise.resolve(failure('unavailable', 'Ghi chú này chưa thể xóa lúc này.'))
    }
    const running = deletes.get(record.localId)
    if (running) return running

    const wasUnknown = unknownDeletes.has(record.localId)
    const operation = performDelete(record, record.noteId, record.ownerId, auth.generation)
      .then((outcome) => afterUnknownDelete(record, outcome, wasUnknown))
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

  function isVersion(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0
  }

  function sameResolution(left: NoteConflictResolution, right: NoteConflictResolution): boolean {
    return left.choice === right.choice &&
      left.expectedContentVersion === right.expectedContentVersion &&
      left.expectedClientRevision === right.expectedClientRevision
  }

  /** What a local conflict choice led to once its save settled. */
  function resolutionOutcome(record: NoteDraftRecord, pending: PendingNoteCommand): NoteConflictResolutionOutcome {
    if (!isLive(record)) return 'failed'
    if (record.pendingCommand === pending) return 'pending'
    if (record.status === 'conflict' && record.error?.kind === 'conflict') return 'conflict'
    if ((record.status === 'saved' || record.status === 'dirty') && record.conflictSnapshot === null &&
      record.acknowledgedClientRevision >= pending.revision) return 'resolved'
    return 'failed'
  }

  /**
   * Resolves a whole-note conflict with the owner's choice, bound to the saved
   * snapshot's content_version and the draft's client revision shown to the
   * owner. Choosing the saved version replaces the draft with the snapshot and
   * marks it saved without a request. Choosing the local version sends one
   * content save of the whole draft at that content_version; if the server
   * changed again, a new conflict with the newer snapshot follows instead of
   * an overwrite. A binding that no longer matches the conflict or the draft
   * sends nothing and cancels. While a local choice is unacknowledged, only
   * the identical binding acts, and it replays the identical frozen command.
   * A quarantined or remote-deleted draft is never touched.
   */
  function resolveConflict(
    draftId: string,
    choice: NoteConflictChoice,
    expectedContentVersion: number,
    expectedClientRevision: number,
  ): Promise<NoteConflictResolutionOutcome> {
    const record = getDraft(draftId)
    if (!record || (choice !== 'local' && choice !== 'saved') ||
      !isVersion(expectedContentVersion) || !isVersion(expectedClientRevision) ||
      record.status === 'quarantined' || record.status === 'remote_deleted') {
      return Promise.resolve('unavailable')
    }
    const requested: NoteConflictResolution = Object.freeze({ choice, expectedContentVersion, expectedClientRevision })

    const pending = record.pendingCommand
    if (pending) {
      // Only the frozen local choice itself may be resent; anything else waits for it to settle.
      if (pending.kind !== 'update' || !pending.resolution || !sameResolution(pending.resolution, requested)) {
        return Promise.resolve('unavailable')
      }
      return save(draftId).then(() => resolutionOutcome(record, pending))
    }

    const snapshot = record.conflictSnapshot
    if (record.status !== 'conflict' || !snapshot || record.noteId === null ||
      inFlight.has(record.localId) || moves.has(record.localId) || deletes.has(record.localId)) {
      return Promise.resolve('unavailable')
    }

    const bound = snapshot.id === record.noteId &&
      snapshot.content_version === expectedContentVersion &&
      record.clientRevision === expectedClientRevision &&
      sessionOwnerId() === record.ownerId &&
      record.authGeneration === auth.generation &&
      account.status === 'ready' && account.context !== null &&
      record.dataEpoch === account.context.data_epoch &&
      // A snapshot older than a state applied since then (such as a move) is stale too.
      (record.acknowledgedVersion === null || snapshot.row_version >= record.acknowledgedVersion)
    if (!bound) {
      record.error = {
        kind: 'conflict',
        message: 'Bản xung đột không còn khớp với bản đã lưu hoặc bản nháp đang hiển thị. Chưa có gì được lưu; hãy chọn lại.',
      }
      return Promise.resolve('cancelled')
    }

    clearTimer(record)
    if (choice === 'saved') {
      acceptServerNote(record, snapshot, record.dataEpoch)
      return Promise.resolve('resolved')
    }

    const dataEpoch = account.context!.data_epoch
    const command: PendingNoteCommand = Object.freeze({
      kind: 'update' as const,
      noteId: record.noteId,
      revision: record.clientRevision,
      ownerId: record.ownerId,
      authGeneration: auth.generation,
      dataEpoch,
      request: Object.freeze({
        command_id: challengesApi.generateCommandId(),
        data_epoch: dataEpoch,
        // The whole draft is saved on top of the snapshot the owner saw.
        base_version: snapshot.content_version,
        title: record.title,
        body: record.body,
      }),
      resolution: requested,
    })
    record.pendingCommand = command
    record.error = null
    record.status = 'saving'
    return save(draftId).then(() => resolutionOutcome(record, command))
  }

  /**
   * Discards a remote-deleted draft after the owner confirmed it: the draft,
   * its aliases and its stale list row are removed. Nothing is sent.
   */
  function discardRemoteDeleted(draftId: string): boolean {
    const record = getDraft(draftId)
    if (!record || record.status !== 'remote_deleted' || record.noteId === null) return false
    forgetRecord(record)
    removeFromNoteList(record.notebookId, record.noteId)
    return true
  }

  /**
   * A new data epoch (a restore): every draft of an earlier epoch that still
   * holds unsaved work, a pending command, a retry, a conflict or a
   * remote-deleted text leaves the live drafts for the quarantine with its
   * title and body kept. Its timer and pending command are cancelled, so an
   * in-flight save, retry or ACK finds the draft gone and changes nothing.
   * A clean draft of an earlier epoch is dropped; the refetched notes seed
   * fresh drafts, so the restored content is what the editor shows.
   */
  function quarantineEpoch(_previousEpoch: number, nextEpoch: number): void {
    for (const record of Object.values(drafts.value)) {
      if (record.dataEpoch === nextEpoch) continue
      const holdsWork = needsAttention(record) || timers.has(record.localId) || inFlight.has(record.localId) ||
        moves.has(record.localId) || deletes.has(record.localId)
      if (!holdsWork) {
        forgetRecord(record)
        continue
      }

      record.pendingCommand = null
      record.conflictSnapshot = null
      record.requiresReconciliation = false
      keepAsCopy(record, 'restore', 'Dữ liệu tài khoản đã được thay thế bằng bản khôi phục. Bản nháp cũ được giữ lại để đọc và sao chép; nó không bao giờ được gửi lại.')
    }
  }

  /** The current owner's read-only copies, oldest first; none until the account context of this session was loaded. */
  function quarantinedNotes(): NoteDraftRecord[] {
    const ownerId = sessionOwnerId()
    if (ownerId === null || contextGeneration.value !== auth.generation) return []
    return Object.values(quarantinedDrafts.value).filter((record) => record.ownerId === ownerId)
  }

  /** The current owner's read-only copy for a note ID or a brand-new note's client ID. */
  function getQuarantined(draftId: string): NoteDraftRecord | undefined {
    return quarantinedNotes().find((record) => record.noteId === draftId || record.clientId === draftId || record.localId === draftId)
  }

  /** Discards a read-only copy after the owner read or copied it. Nothing is sent. */
  function discardQuarantined(draftId: string): boolean {
    const record = getQuarantined(draftId)
    if (!record) return false
    delete quarantinedDrafts.value[record.localId]
    return true
  }

  /** Saves a draft the fence held, once, when it still belongs to this session and to the epoch it was typed in. */
  function resumeHeldDraft(record: NoteDraftRecord, dataEpoch: number): void {
    heldByFence.delete(record.localId)
    const ownerId = sessionOwnerId()
    if (ownerId === null || record.ownerId !== ownerId || record.dataEpoch !== dataEpoch) return
    if (record.status === 'quarantined' || record.requiresReconciliation) return
    record.error = null
    void save(record.noteId ?? record.clientId!)
  }

  /** The fence was seen closed and is released: every held draft is saved. */
  function resumeHeldDrafts(dataEpoch: number): void {
    for (const record of Object.values(drafts.value)) {
      if (heldByFence.has(record.localId)) resumeHeldDraft(record, dataEpoch)
    }
    heldByFence.clear()
  }

  /**
   * A sync found writes open. A save the fence refused is sent again, also when
   * this client never saw the lock, but only if the account was asked after the
   * refusal, and only once per command.
   */
  function resumeAfterReconcile(dataEpoch: number, sequence: number): void {
    for (const record of Object.values(drafts.value)) {
      const heldAt = heldByFence.get(record.localId)
      if (heldAt === undefined || sequence <= heldAt) continue
      const commandId = record.pendingCommand?.request.command_id
      if (commandId !== undefined) {
        if (resentAfterFence.has(commandId)) continue
        resentAfterFence.add(commandId)
      }
      resumeHeldDraft(record, dataEpoch)
    }
  }

  sync.onDataEpochChange(quarantineEpoch)
  sync.onWritesResumed(resumeHeldDrafts)
  sync.onReconciledOpen(resumeAfterReconcile)

  watch(() => account.context, (context) => {
    if (context) contextGeneration.value = auth.generation
  }, { flush: 'sync' })
  watch(
    [() => auth.status, () => auth.generation, () => account.status, () => account.context],
    reconcileSessionDrafts,
  )

  /** The owner whose session expired last; only that owner's drafts count as retained. */
  const expiredOwnerId = ref<number | null>(null)

  function reset(reason: PrivateStateResetReason = 'logout'): void {
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    inFlight.clear()
    moves.clear()
    deletes.clear()
    heldByFence.clear()
    resentAfterFence.clear()
    reconciledDrafts.clear()
    lastOpenNotes.clear()

    if (reason === 'session_expired') {
      expiredOwnerId.value = auth.owner?.id ?? expiredOwnerId.value
      // No brand-new draft of the expired session may claim a listed note in the next one.
      createLinks.clear()
      for (const record of Object.values(drafts.value)) {
        record.requiresReconciliation = true
        if (record.noteId === null || record.status === 'remote_deleted') {
          keepSessionCopy(record)
        } else if (needsAttention(record)) {
          quarantine(record, 'Phiên đã hết hạn. Bản nháp được giữ trong bộ nhớ và chỉ mở lại sau khi đối chiếu tài khoản.')
        }
      }
      return
    }

    // Logout drops every draft, including remote-deleted text, open conflicts and read-only copies.
    drafts.value = {}
    quarantinedDrafts.value = {}
    aliases.clear()
    createLinks.clear()
    membershipStamps.clear()
    unknownOutcomes.clear()
    unknownDeletes.clear()
    unknownMoves.clear()
  }

  /** True when the current owner has a dirty, saving, failed, conflicting, blocked, quarantined or remote-deleted note draft. */
  function hasUnsavedNotes(): boolean {
    return auth.owner ? ownerNeedsAttention(auth.owner.id) : false
  }

  /** After the session expired and until the next login: whether it left drafts that would be lost with this page. */
  function hasRetainedNotes(): boolean {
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
    quarantinedNotes,
    getQuarantined,
    discardQuarantined,
    getDraft,
    hydrate,
    hydrateList,
    listFence,
    createDraft,
    editDraft,
    isDirty,
    save,
    flush,
    flushAll,
    saveToNotebook,
    hasUnsavedNewNotes,
    discardDraft,
    resolveConflict,
    discardRemoteDeleted,
    moveNote,
    deleteNote,
    setQueryClient,
    lastOpenNotes,
    reset,
    hasUnsavedNotes,
    hasRetainedNotes,
  }
})

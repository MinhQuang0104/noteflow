<script setup lang="ts">
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { routeLocationKey, routerKey } from 'vue-router'

import { apiErrorMessage, fieldErrorMessage, isUnknownOutcome, unknownEarlierTry } from '../api/errorMessage'
import {
  createNotebook,
  deleteNotebook,
  getNotebooks,
  NotebookApiError,
  renameNotebook,
  type CreateNotebookRequest,
  type DeleteNotebookRequest,
  type Notebook,
  type NotebookDeletionResult,
  type NotebookListResult,
  type NotebookMutationResult,
  type RenameNotebookRequest,
} from '../api/notebooks'
import { getNotebookNotes, type Note, type NoteListResult } from '../api/notes'
import NoteConflictDialog from '../components/NoteConflictDialog.vue'
import NoteDeleteDialog from '../components/NoteDeleteDialog.vue'
import NoteEditor from '../components/NoteEditor.vue'
import NoteMoveDialog from '../components/NoteMoveDialog.vue'
import QuarantinedDraftNotice from '../components/QuarantinedDraftNotice.vue'
import { SEARCH_OPEN_REQUEST, type SearchOpenRequest } from '../components/NoteSearchOverlay.vue'
import { useAccountStore } from '../stores/account'
import { useAuthStore } from '../stores/auth'
import { hasNoteText, noteTextLabel, useNoteDraftsStore, type NoteDraftRecord } from '../stores/noteDrafts'
import {
  editCachedList,
  EPOCH_CHANGED_MESSAGE,
  EPOCH_FORM_HINT,
  EPOCH_RESULT_DROPPED_MESSAGE,
  restartQueries,
  useSyncStore,
  WRITE_FENCE_MESSAGE,
} from '../stores/sync'
import { commandKeys, useUnknownCommandsStore } from '../stores/unknownCommands'

type Pane = 'notebooks' | 'list' | 'editor'

const NOTES_PATH = '/notes'
/** Below the breakpoint where the three columns stand side by side, one pane shows at a time. */
const NARROW_MEDIA = '(max-width: 1023px)'

defineProps<{ title?: string }>()

const account = useAccountStore()
const auth = useAuthStore()
const sync = useSyncStore()
const drafts = useNoteDraftsStore()
const unknownCommands = useUnknownCommandsStore()
const queryClient = useQueryClient()

const route = inject(routeLocationKey, null)
const router = inject(routerKey, null)

const {
  data: notebooksData,
  isLoading,
  // A failed refresh keeps the list already shown and says so above it.
  isError,
  isPaused,
  refetch,
} = useQuery({
  queryKey: ['notebooks'],
  queryFn: getNotebooks,
})

const orderedNotebooks = computed<Notebook[]>(() => {
  const list = notebooksData.value?.notebooks ?? []
  if (list.length <= 1) return list
  return [...list].sort((a, b) => {
    if (a.is_default && !b.is_default) return -1
    if (!a.is_default && b.is_default) return 1
    return 0
  })
})

const selectedId = ref<string | null>(null)
/** Server ID of the open note, or the client ID of a brand-new one. */
const noteKey = ref<string | null>(null)
/** Pane a narrow viewport shows; followed on a wide one too, so that a resize keeps the place. */
const pane = ref<Pane>('notebooks')
/** Bumped when the location asks for a note, so the selection is checked again. */
const locationTick = ref(0)
let newEntryHandled = false

const editorSectionRef = ref<HTMLElement | null>(null)
const listSectionRef = ref<HTMLElement | null>(null)
/** Move and delete of the open note, from the editor's note menu. */
const noteDialog = ref<'move' | 'delete' | null>(null)
/** The note the open dialog is about; the dialog is modal, so it stays the open note. */
const noteDialogKey = ref<string | null>(null)
const noteDialogBusy = ref(false)
/** True while this device deletes a notebook. */
const isDeleting = ref(false)
/** Set from a data epoch change until the restored lists are shown. */
let selectionBeforeRestore: { notebookId: string | null; noteKey: string | null } | null = null

/** The last key whose saved note was open here. */
let openedKey: string | null = null
/** The notebook in which no note opens by itself: the open one disappeared, or there was none to open. */
const closedIn = ref<string | null>(null)
/** Says why the open note closed, or that the note in the location is not there. */
const goneNotice = ref<string | null>(null)
/** The notebook where Back returned from a note to the location without one: the newest note opens there, not the last one. */
let newestIn: string | null = null

watch(noteKey, (key) => {
  if (key === null) return
  closedIn.value = null
  goneNotice.value = null
})

/**
 * The open note or its notebook disappeared on another device, or the location
 * names a note that is not there. No other note takes its place: the owner may still be typing, and that text must not reach
 * a note they did not open. The list section takes the focus from the editor,
 * not a row, because Space or Enter on a row would open it.
 */
function closeGoneNote(notebookId: string, notice: string): void {
  const active = document.activeElement
  const leavesEditor = noteDialog.value !== null || (active !== null && editorSectionRef.value?.contains(active) === true)
  openedKey = null
  selectedId.value = notebookId
  noteKey.value = null
  closedIn.value = notebookId
  if (!isNarrow.value || pane.value !== 'notebooks') goneNotice.value = notice
  if (isNarrow.value && pane.value === 'editor') pane.value = 'list'
  writeLocation('replace')
  if (leavesEditor) void nextTick(() => listSectionRef.value?.focus())
}

const media = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia(NARROW_MEDIA)
  : null
const isNarrow = ref(media?.matches ?? false)

function queryText(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function queryPane(value: unknown): Pane | null {
  return value === 'notebooks' || value === 'list' || value === 'editor' ? value : null
}

function writeLocation(method: 'push' | 'replace'): void {
  if (!router || !route || route.path !== NOTES_PATH) return
  const query: Record<string, string> = {}
  if (selectedId.value) query.notebook = selectedId.value
  if (noteKey.value) query.note = noteKey.value
  if (isNarrow.value) query.pane = pane.value
  void router[method]({ path: NOTES_PATH, query }).catch(() => {})
}

const searchOpenRequest = inject(SEARCH_OPEN_REQUEST, null)
/** Reloads running for an opened search result or a followed note; a note missing from a cached list is not judged until they end. */
const listReloads = ref(0)

/** Query observers are told on a timer; wait for it so the reloaded list is the one judged. */
const observersTold = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function isListedNotebook(id: string | null): id is string {
  return orderedNotebooks.value.some((nb) => nb.id === id)
}

/** A notebook just created here is in the cache a moment before the shown list holds it. */
function isCachedNotebook(id: string): boolean {
  return queryClient.getQueryData<NotebookListResult>(['notebooks'])?.notebooks.some((nb) => nb.id === id) ?? false
}

/** The notebook that shows a draft: its own, or the default one when its own is gone. */
function homeOf(record: NoteDraftRecord): string {
  const list = orderedNotebooks.value
  if (list.length === 0 || isListedNotebook(record.notebookId)) return record.notebookId
  return (list.find((nb) => nb.is_default) ?? list[0]!).id
}

/** The draft of the open note, whichever notebook is selected. */
const openRecord = computed<NoteDraftRecord | null>(() =>
  noteKey.value ? drafts.getDraft(noteKey.value) ?? null : null,
)
/** localId of the open draft while the notebook its note moved to is not listed yet; its editor stays open meanwhile. */
const followingId = ref<string | null>(null)

/** Selects the notebook the open note is in now; the editor stays, and the location is replaced. */
function selectFollowed(notebookId: string): void {
  followingId.value = null
  selectedId.value = notebookId
  writeLocation('replace')
  void reloadFollowedList(notebookId)
}

/** A cached list of the target notebook may be older than the move, so it is loaded again before it is judged. */
async function reloadFollowedList(notebookId: string): Promise<void> {
  listReloads.value += 1
  try {
    await nextTick()
    if (queryClient.getQueryData(['notes', notebookId]) !== undefined) {
      await queryClient.refetchQueries({ queryKey: ['notes', notebookId], exact: true })
    }
  } finally {
    await observersTold()
    listReloads.value -= 1
  }
}

/** Ends a pending follow once the notebook of the open note is listed. */
function finishFollow(): boolean {
  const record = openRecord.value
  if (!record || followingId.value !== record.localId || !isListedNotebook(record.notebookId)) return false
  selectFollowed(record.notebookId)
  return true
}

async function loadFollowedNotebook(record: NoteDraftRecord): Promise<void> {
  followingId.value = record.localId
  await queryClient.refetchQueries({ queryKey: ['notebooks'], exact: true })
  await observersTold()
  if (followingId.value !== record.localId || finishFollow()) return
  // A failed load proves nothing: the editor stays, and the next loaded list ends the follow.
  if (queryClient.getQueryState(['notebooks'])?.status !== 'success') return
  selectFollowed(homeOf(record))
}
// A load that ends after this view is gone must not touch the location of the next one.
onBeforeUnmount(() => { followingId.value = null })

// An acknowledgement, a list or a conflict snapshot can name another notebook for the open note. The
// selection follows before the next render, so the editor keeps its element, focus and caret.
watch(
  [openRecord, () => openRecord.value?.notebookId],
  ([record, notebookId], [previousRecord, previousNotebookId]) => {
    if (record?.localId !== followingId.value) followingId.value = null
    if (!record || record !== previousRecord || !notebookId || notebookId === previousNotebookId) return
    if (selectedId.value === notebookId) return
    if (selectedId.value !== previousNotebookId && followingId.value === null) return
    if (isListedNotebook(notebookId)) selectFollowed(notebookId)
    else void loadFollowedNotebook(record)
  },
)

/**
 * A search result can name a note or a notebook that the cached lists do not
 * hold yet, or hold in an older version, so those lists are loaded again.
 */
async function reloadForSearchResult({ notebookId, noteId }: SearchOpenRequest): Promise<void> {
  listReloads.value += 1
  try {
    const listed = queryClient.getQueryData<NotebookListResult>(['notebooks'])
    const unknownNotebook = listed !== undefined && !listed.notebooks.some((nb) => nb.id === notebookId)
    if (unknownNotebook) await queryClient.refetchQueries({ queryKey: ['notebooks'], exact: true })
    if (queryClient.getQueryData(['notes', notebookId]) !== undefined) {
      await queryClient.refetchQueries({ queryKey: ['notes', notebookId], exact: true })
    }
    // The first pass over the location could not select a notebook it did not know.
    if (unknownNotebook && route?.query.note === noteId) applyLocation(true)
  } finally {
    await observersTold()
    listReloads.value -= 1
  }
}

watch(
  () => searchOpenRequest?.value,
  (request) => {
    if (!searchOpenRequest || !request) return
    searchOpenRequest.value = null
    void reloadForSearchResult(request)
  },
  { immediate: true },
)

/** Saves the note being left without waiting; a brand-new note with nothing in it is dropped. */
function flushOpen(): void {
  const key = noteKey.value
  if (key && !drafts.discardDraft(key)) drafts.flush(key)
}

/** `leftNoteIn` is the notebook of the location before this one, when that location named a note. */
function applyLocation(navigated: boolean, leftNoteIn: string | null = null): void {
  // Leaving the workspace changes the query before this view unmounts.
  if (route && route.path !== NOTES_PATH) return

  const list = orderedNotebooks.value
  const queryNote = queryText(route?.query.note)
  const queryNotebook = queryText(route?.query.notebook)
  const queryNew = route?.query.new
  const wantsNew = queryNew === '1' || queryNew === 'true'
  if (!wantsNew) newEntryHandled = false

  if (wantsNew) {
    const target = list.find((nb) => nb.is_default) ?? list[0]
    if (newEntryHandled || !target) return
    flushOpen()
    const clientId = drafts.createDraft(target.id)
    if (!clientId) return
    newEntryHandled = true
    selectedId.value = target.id
    noteKey.value = clientId
    pane.value = 'editor'
    writeLocation('replace')
    return
  }

  if (navigated) {
    // The location written when the note closed keeps it closed; any other one is the owner's choice.
    if (queryNote !== null || queryNotebook !== closedIn.value) closedIn.value = null
    pane.value = queryPane(route?.query.pane) ?? (queryNote ? 'editor' : queryNotebook ? 'list' : 'notebooks')
  }
  if (list.length === 0) {
    selectedId.value = null
    return
  }

  const known = isListedNotebook
  if (!navigated) {
    if (finishFollow()) return
    // The open notebook is gone, but the open draft still holds text: it stays open where it is shown now.
    const open = openRecord.value
    if (open && open.status !== 'saved' && !known(selectedId.value)) {
      selectFollowed(homeOf(open))
      return
    }
    const selected = selectedId.value
    if (selected !== null && !known(selected) && !isCachedNotebook(selected) && !isDeleting.value && !selectionBeforeRestore) {
      flushOpen()
      closeGoneNote(
        known(queryNotebook) ? queryNotebook : list[0]!.id,
        // Without an answer to a delete of this device nobody knows which device deleted it.
        unknownCommands.isUnknown(commandKeys.notebookDelete(selected))
          ? 'Cuốn vở bạn đang mở đã bị xóa.'
          : 'Cuốn vở bạn đang mở không còn: nó đã bị xóa trên thiết bị khác.',
      )
      return
    }
  }
  const firstSelection = selectedId.value === null
  // The epoch reset empties the lists and with them the selection: what was open before comes back when the restored lists hold it.
  const before = navigated ? null : selectionBeforeRestore
  const current = known(selectedId.value) ? selectedId.value : null
  const requested = known(queryNotebook) ? queryNotebook : null
  // The location may name a just-created notebook before the list holds it: that is our own selection.
  const ownSelection = queryNotebook !== null && queryNotebook === selectedId.value
  const notebookId = navigated
    ? (ownSelection ? queryNotebook : requested ?? (isNarrow.value ? current : null) ?? list[0]!.id)
    : current ?? (known(before?.notebookId ?? null) ? before!.notebookId! : null) ?? requested ?? list[0]!.id

  if (notebookId !== selectedId.value) {
    flushOpen()
    selectedId.value = notebookId
    noteKey.value = null
  }
  if (navigated) newestIn = queryNote === null && leftNoteIn === notebookId ? notebookId : null
  if (navigated || firstSelection) {
    // A narrow viewport keeps the note behind the list; a wide one returns to the newest note.
    const next = queryNote ??
      (before?.notebookId === notebookId ? before.noteKey : null) ??
      (isNarrow.value && !firstSelection ? noteKey.value : null)
    if (next !== noteKey.value) {
      flushOpen()
      noteKey.value = next
    }
    locationTick.value += 1
  }
}

watch(
  () => [route?.path, route?.query.notebook, route?.query.note, route?.query.pane],
  (_now, before) => applyLocation(true, queryText(before?.[2]) === null ? null : queryText(before?.[1])),
  { immediate: true },
)

watch(
  [orderedNotebooks, () => route?.query.new, () => account.status],
  () => applyLocation(false),
  { immediate: true },
)

const selectedNotebook = computed<Notebook | null>(() => {
  if (!selectedId.value) return null
  return orderedNotebooks.value.find((nb) => nb.id === selectedId.value) ?? null
})

// Declared before the query: with a cached notebook list its first request starts right here in setup.
/** Set when a list response arrives and consumed once, so cached data never proves a deletion. */
let pendingListing: { notebookId: string; fence: number } | null = null
/** Number of list requests per notebook; the last one is the one whose answer counts. */
const listingRequests = new Map<string, number>()

// Query notes for selected notebook
const {
  data: notesData,
  isError: isNotesError,
  isPaused: isNotesPaused,
  isFetching: isNotesFetching,
  refetch: refetchNotes,
} = useQuery({
  queryKey: computed(() => ['notes', selectedId.value]),
  // The key, not the current selection: a cached list can be reloaded after another one is selected.
  queryFn: async ({ queryKey }) => {
    const listedNotebookId = queryKey[1] as string
    // The fence is taken before the request starts; the pair is kept for this response only.
    const fence = drafts.listFence()
    const request = (listingRequests.get(listedNotebookId) ?? 0) + 1
    listingRequests.set(listedNotebookId, request)
    const result = await getNotebookNotes(listedNotebookId)
    // The answer of a request that was dropped or replaced is not shown, so it proves nothing.
    const shown = listingRequests.get(listedNotebookId) === request &&
      queryClient.getQueryState(queryKey)?.fetchStatus === 'fetching'
    if (shown) pendingListing = { notebookId: listedNotebookId, fence }
    return result
  },
  enabled: computed(() => Boolean(selectedId.value)),
})

const notes = computed<Note[]>(() => notesData.value?.notes ?? [])

/** The note that was open last in this notebook, while the list or an unsaved draft still holds it. */
function lastOpenIn(notebookId: string, listed: readonly Note[]): string | null {
  const last = drafts.lastOpenNotes.get(notebookId)
  if (last === undefined) return null
  const record = drafts.getDraft(last)
  const key = record?.noteId ?? last
  if (listed.some((note) => note.id === key)) return key
  const unsaved = record && record.status !== 'saved' && record.status !== 'quarantined' && homeOf(record) === notebookId
  return unsaved ? key : null
}

/** Keeps the open note valid for the loaded list and seeds the drafts of the listed notes. */
function reconcileSelection(): void {
  const data = notesData.value
  const notebookId = selectedId.value
  if (!notebookId || !data) return
  if (data.notes.some((n) => n.notebook_id !== notebookId)) return
  const listing = pendingListing
  pendingListing = null
  const key = noteKey.value
  // Asked before the list is applied, which drops a clean draft that the list no longer holds.
  if (key && drafts.getDraft(key)?.noteId) openedKey = key
  drafts.hydrateList(data.notes, listing && listing.notebookId === notebookId ? listing : undefined)

  if (key) {
    const record = drafts.getDraft(key)
    if (record && followingId.value === record.localId) return
    const home = record ? homeOf(record) : notebookId
    // A new or unsaved draft stays open even while the list does not show it.
    const held = record && home === notebookId && (record.clientId !== null || record.status !== 'saved')
    if (held || (home === notebookId && data.notes.some((n) => n.id === key))) return
    if (isNotesFetching.value || listReloads.value > 0) return
    if (home !== notebookId) {
      // The location or an older list names a notebook the note has left.
      selectFollowed(home)
      return
    }
    // This device is moving or deleting the note: its answer decides what opens next.
    if (noteDialogBusy.value && noteDialogKey.value === key) return
    if (openedKey === key && (!isNarrow.value || pane.value === 'editor') && !selectionBeforeRestore) {
      closeGoneNote(notebookId, 'Ghi chú bạn đang mở đã bị xóa hoặc chuyển sang cuốn vở khác trên thiết bị khác.')
      return
    }
    if (openedKey !== key && !record && queryText(route?.query.note) === key && !selectionBeforeRestore) {
      closeGoneNote(notebookId, 'Không tìm thấy ghi chú này trong cuốn vở. Ghi chú có thể đã bị xóa hoặc chuyển sang cuốn vở khác.')
      return
    }
    // Unknown or foreign note: fall back to the list.
    noteKey.value = null
    if (isNarrow.value && pane.value === 'editor') pane.value = 'list'
    writeLocation('replace')
  }

  if (closedIn.value === notebookId) return
  noteKey.value = (newestIn === notebookId ? null : lastOpenIn(notebookId, data.notes)) ?? data.notes[0]?.id ?? null
  newestIn = null
  // A note that another device adds here later does not open by itself and take the focus.
  if (!noteKey.value && !isNotesFetching.value) closedIn.value = notebookId
  if (!noteKey.value && isNarrow.value && pane.value === 'editor') pane.value = 'list'
}

watch(
  [selectedId, locationTick, notesData, isNotesFetching, listReloads, noteDialogBusy, () => account.status],
  reconcileSelection,
  { immediate: true },
)

const openDraft = computed<NoteDraftRecord | null>(() => {
  const record = openRecord.value
  if (!record || !selectedId.value) return null
  return homeOf(record) === selectedId.value || followingId.value === record.localId ? record : null
})

// A new note counts once it holds text: a blank one is dropped when it is left.
watch(
  [selectedId, () => {
    const record = openDraft.value
    if (!record || followingId.value === record.localId) return null
    return record.noteId ?? (hasNoteText(record.title) || hasNoteText(record.body) ? record.clientId : null)
  }],
  ([notebookId, key]) => {
    if (notebookId && key) drafts.lastOpenNotes.set(notebookId, key)
  },
  { immediate: true },
)

// A new note gets its server ID: keep the same draft open and put the ID in the location. A location
// written before that can come back later (Back, a remount), so the open key is checked as well.
watch(
  [() => openDraft.value?.noteId, noteKey],
  ([noteId, key]) => {
    if (!noteId || !key || key === noteId) return
    noteKey.value = noteId
    writeLocation('replace')
  },
  { immediate: true },
)

const ownDrafts = computed<NoteDraftRecord[]>(() =>
  Object.values(drafts.drafts).filter((record) => record.ownerId === auth.owner?.id && !record.requiresReconciliation),
)

// An acknowledgement changes only its own note's list row and cache, never the open editor.
// The draft store itself adds a created note and changes the counts.
watch(
  () => ownDrafts.value.flatMap((record) => (record.acknowledgedNote ? [record.acknowledgedNote] : [])),
  (acknowledged) => {
    for (const note of acknowledged) {
      const key = ['notes', note.notebook_id]
      const row = queryClient.getQueryData<NoteListResult>(key)?.notes.find((n) => n.id === note.id)
      // A draft that followed its note keeps an older text at the same row_version until it is saved.
      const outdated = row && (row.row_version < note.row_version ||
        (row.row_version === note.row_version && row.content_version < note.content_version))
      if (!outdated) continue
      editCachedList<NoteListResult>(queryClient, key, (old) => ({
        notes: [note, ...old.notes.filter((n) => n.id !== note.id)],
      }))
    }
  },
  { immediate: true },
)

/** New notes of this notebook that the server has not created yet and that are not open. */
const pendingDrafts = computed(() =>
  ownDrafts.value.filter((record) =>
    record.noteId === null && record.clientId !== null && homeOf(record) === selectedId.value &&
    record !== openDraft.value && (hasNoteText(record.title) || hasNoteText(record.body)),
  ),
)

/**
 * The rows of the loaded list, after the notes it lacks whose draft still needs
 * attention: moved or deleted elsewhere, they stay reachable. A quarantined
 * draft is not opened this way.
 */
const listRows = computed<Note[]>(() => {
  if (!notesData.value) return []
  const listed = new Set(notes.value.map((n) => n.id))
  const missing = ownDrafts.value.flatMap((record) => {
    const base = record.acknowledgedNote
    if (
      record.noteId === null || base === null || listed.has(record.noteId) || homeOf(record) !== selectedId.value ||
      record.status === 'saved' || record.status === 'quarantined'
    ) return []
    return [{ ...base, title: record.title, body: record.body, label: draftLabel(record) }]
  })
  return missing.length === 0 ? notes.value : [...missing, ...notes.value]
})

function draftMark(record: NoteDraftRecord | undefined): string | null {
  if (!record || record.status === 'saved') return null
  if (record.status === 'conflict') return 'Xung đột'
  if (record.status === 'remote_deleted') return 'Đã bị xóa'
  if (record.status === 'error' || record.status === 'blocked') return 'Lỗi lưu'
  return 'Chưa lưu'
}

function draftLabel(record: NoteDraftRecord): string {
  return noteTextLabel(record.title, record.body) ?? record.acknowledgedNote?.label ?? 'Ghi chú mới'
}

const effectivePane = computed<Pane>(() => (selectedNotebook.value ? pane.value : 'notebooks'))
const showNotebooks = computed(() => !isNarrow.value || effectivePane.value === 'notebooks')
const showList = computed(() => !isNarrow.value || effectivePane.value === 'list')
const showEditor = computed(() => !isNarrow.value || effectivePane.value === 'editor')

/** Failed saves of notes whose editor is not on screen. */
const failedElsewhere = computed(() =>
  ownDrafts.value.filter((record) =>
    ['error', 'blocked', 'conflict', 'quarantined', 'remote_deleted'].includes(record.status) &&
    (record !== openDraft.value || !showEditor.value),
  ),
)

function getExcerpt(body: string, maxLength = 80): string {
  if (!body) return ''
  const lines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const text = lines.join(' ')
  if (text.length <= maxLength) return text
  return text.slice(0, maxLength) + '…'
}

function handleCreateNote() {
  const notebookId = selectedId.value
  if (!notebookId) return
  flushOpen()
  const clientId = drafts.createDraft(notebookId)
  if (!clientId) return
  noteKey.value = clientId
  pane.value = 'editor'
  writeLocation('push')
}

function openNote(key: string) {
  if (noteKey.value !== key) flushOpen()
  noteKey.value = key
  // The note may have left the notebook whose list or announcement names it.
  const record = drafts.getDraft(key)
  if (record) selectedId.value = homeOf(record)
  pane.value = 'editor'
  writeLocation('push')
}

function handleSelectNote(note: Note) {
  if (notes.value.includes(note)) drafts.hydrate(note)
  openNote(note.id)
}

async function focusNoteBody(): Promise<void> {
  await nextTick()
  editorSectionRef.value?.querySelector<HTMLElement>('#note-body')?.focus()
}

/** From the announcement, whose button disappears: the focus goes to the text of the opened draft. */
async function openFailedDraft(record: NoteDraftRecord) {
  openNote(record.noteId ?? record.clientId!)
  await focusNoteBody()
}

function showPane(target: 'notebooks' | 'list') {
  flushOpen()
  pane.value = target
  locationTick.value += 1
  // The reconcile after this tick replaces a discarded new note; do not put it in the location.
  if (noteKey.value && !drafts.getDraft(noteKey.value)) noteKey.value = null
  writeLocation('push')
}

const noteDialogError = ref<string | null>(null)
const noteListRef = ref<HTMLElement | null>(null)
const noteItemRefs = new Map<string, HTMLElement>()
const emptyCreateRef = ref<HTMLButtonElement | null>(null)
const createNoteButtonRef = ref<HTMLButtonElement | null>(null)

function setNoteItemRef(id: string, el: unknown) {
  if (el instanceof HTMLElement) noteItemRefs.set(id, el)
  else noteItemRefs.delete(id)
}

/** The rows from top to bottom: new notes by localId, listed ones by note ID. */
const rowKeys = computed(() => [...pendingDrafts.value.map((record) => record.localId), ...listRows.value.map((note) => note.id)])
/** The row the focus was on last; Tab enters the list there, else at the open note, else at the first row. */
const focusedRow = ref<string | null>(null)
const tabRow = computed(() =>
  [focusedRow.value, noteKey.value].find((key) => key !== null && rowKeys.value.includes(key)) ?? rowKeys.value[0] ?? null,
)

// The open note is where the next Tab into the list belongs, not the row visited before it.
watch(noteKey, (key) => { focusedRow.value = key })

/** The arrow keys move the focus only; Enter opens the row and goes on to its text (UX spec 13.2), Space only opens it. */
function onRowKeydown(event: KeyboardEvent, key: string, open: () => void): void {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (event.key === 'Enter') {
    event.preventDefault()
    // A held key repeats: the first press already opened the note.
    if (event.repeat) return
    open()
    void focusNoteBody()
    return
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const next = rowKeys.value[rowKeys.value.indexOf(key) + (event.key === 'ArrowDown' ? 1 : -1)]
  if (next !== undefined) noteItemRefs.get(next)?.focus()
}

// Runs before the rows are patched. The browser drops the focus of a row that is moved or replaced.
watch(rowKeys, () => {
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || !noteListRef.value?.contains(active)) return
  const key = [...noteItemRefs].find(([, row]) => row === active)?.[0]
  // The new note whose row had the focus: the server may just have given it an ID.
  const record = ownDrafts.value.find(({ localId }) => localId === key)
  void nextTick(() => {
    if (document.activeElement !== active && document.activeElement !== document.body) return
    if (active.isConnected) {
      if (document.activeElement !== active) active.focus()
      return
    }
    // Not another row: Enter or Space there would open a note the owner did not choose.
    const target = record?.noteId ? noteItemRefs.get(record.noteId) : undefined
    ;(target ?? listSectionRef.value)?.focus()
  })
})

const managedDraft = computed<NoteDraftRecord | null>(() =>
  noteDialogKey.value ? drafts.getDraft(noteDialogKey.value) ?? null : null,
)
const managedLabel = computed(() => {
  const record = managedDraft.value
  return record ? record.acknowledgedNote?.label ?? draftLabel(record) : ''
})
const managedNotebookName = computed(() => {
  const record = managedDraft.value
  return orderedNotebooks.value.find((nb) => nb.id === record?.notebookId)?.name ?? ''
})
/** Text that the server has not saved yet is lost with the note. */
const managedHasDraft = computed(() => managedDraft.value !== null && managedDraft.value.status !== 'saved')

function openNoteDialog(kind: 'move' | 'delete') {
  if (!noteKey.value) return
  noteDialogKey.value = noteKey.value
  noteDialogError.value = null
  noteDialogBusy.value = false
  noteDialog.value = kind
}

function closeNoteDialog() {
  noteDialog.value = null
  noteDialogKey.value = null
  noteDialogError.value = null
}

/** The dialog stays with its request until the result is known. */
function cancelNoteDialog() {
  if (!noteDialogBusy.value) closeNoteDialog()
}

// A dialog never outlives the note it is about.
watch(noteKey, (key) => {
  if (noteDialog.value && !noteDialogBusy.value && key !== noteDialogKey.value) closeNoteDialog()
})

async function handleMoveNote(targetNotebookId: string) {
  const key = noteDialogKey.value
  if (!key || noteDialogBusy.value) return
  noteDialogBusy.value = true
  noteDialogError.value = null
  try {
    const outcome = await drafts.moveNote(key, targetNotebookId)
    if (!outcome.ok) {
      // An unknown move, or one applied before a refused second move, explains itself.
      if (outcome.outcomeUnknown || outcome.earlierMoveApplied) noteDialogError.value = outcome.message
      else noteDialogError.value = outcome.reason === 'conflict'
        ? 'Ghi chú đã thay đổi ở nơi khác nên chưa được chuyển. Ghi chú và bản nháp vẫn ở cuốn vở cũ.'
        : `Ghi chú chưa được chuyển. ${outcome.message}`
      return
    }
    closeNoteDialog()
    // The editor stays open on the same note; the list context follows it to the target notebook.
    // The acknowledgement already moved the draft, so the selection may have fallen back meanwhile.
    selectedId.value = outcome.note.notebook_id
    noteKey.value = outcome.note.id
    writeLocation('replace')
  } finally {
    noteDialogBusy.value = false
  }
}

async function handleDeleteNote() {
  const key = noteDialogKey.value
  if (!key || noteDialogBusy.value) return
  const listed = notes.value
  const index = listed.findIndex((n) => n.id === key)
  const adjacent = index === -1 ? null : listed[index + 1] ?? listed[index - 1] ?? null

  noteDialogBusy.value = true
  noteDialogError.value = null
  try {
    const outcome = await drafts.deleteNote(key)
    if (!outcome.ok) {
      noteDialogError.value = outcome.reason === 'conflict'
        ? 'Ghi chú đã thay đổi ở nơi khác nên chưa bị xóa. Ghi chú và bản nháp vẫn còn.'
        : outcome.outcomeUnknown ? outcome.message : `Ghi chú chưa bị xóa. ${outcome.message}`
      return
    }
    closeNoteDialog()
    // Back to the deleted note must not blame another device.
    openedKey = null

    // The adjacent note, or the empty notebook state, takes over the selection and the focus,
    // whatever the list fallback selected while the note was being dropped.
    if (adjacent) drafts.hydrate(adjacent)
    noteKey.value = adjacent ? adjacent.id : null
    if (!adjacent) closedIn.value = selectedId.value
    if (isNarrow.value) pane.value = 'list'
    writeLocation('replace')
    await nextTick()
    const target = adjacent ? noteItemRefs.get(adjacent.id) : emptyCreateRef.value ?? createNoteButtonRef.value
    target?.focus()
  } finally {
    noteDialogBusy.value = false
  }
}

// Whole-note conflict dialog: it belongs to the open note only and never covers another note.
const conflictKey = ref<string | null>(null)
const conflictBusy = ref(false)
const conflictError = ref<string | null>(null)
/** Bumped whenever the dialog opens or closes: a late result only reaches the opening it was chosen in. */
let conflictOpening = 0

const conflictDraft = computed<NoteDraftRecord | null>(() =>
  conflictKey.value ? drafts.getDraft(conflictKey.value) ?? null : null,
)
const conflictSnapshot = computed(() => conflictDraft.value?.conflictSnapshot ?? null)
/** The choice that was sent and still has no answer: only this one can be confirmed again. */
const conflictLockedChoice = computed(() => {
  const pending = conflictDraft.value?.pendingCommand
  return !conflictBusy.value && pending?.kind === 'update' ? pending.resolution?.choice ?? null : null
})
const conflictOpen = computed(() =>
  conflictKey.value !== null && conflictKey.value === noteKey.value && conflictSnapshot.value !== null,
)

function hasConflict(record: NoteDraftRecord | undefined): boolean {
  return record?.status === 'conflict' && record.conflictSnapshot !== null
}

function openConflictDialog() {
  const key = noteKey.value
  if (!key || !hasConflict(drafts.getDraft(key))) return
  conflictOpening += 1
  conflictKey.value = key
  conflictError.value = null
  conflictBusy.value = false
}

function closeConflictDialog() {
  conflictOpening += 1
  conflictKey.value = null
  conflictError.value = null
  conflictBusy.value = false
}

/** From the list marker: the note opens in the editor first, then its own dialog. */
function openConflictFromList(note: Note) {
  handleSelectNote(note)
  openConflictDialog()
}

// The dialog never outlives the note it is about, nor the conflict itself.
watch(noteKey, (key) => {
  if (conflictKey.value !== null && key !== conflictKey.value) closeConflictDialog()
})
watch(conflictSnapshot, (snapshot) => {
  if (conflictKey.value !== null && snapshot === null && !conflictBusy.value) closeConflictDialog()
})

async function handleConflictConfirm(payload: {
  choice: 'local' | 'saved'
  expectedContentVersion: number
  expectedClientRevision: number
}) {
  const key = conflictKey.value
  if (!key || conflictBusy.value) return
  const opening = conflictOpening
  conflictBusy.value = true
  conflictError.value = null
  try {
    const outcome = await drafts.resolveConflict(
      key,
      payload.choice,
      payload.expectedContentVersion,
      payload.expectedClientRevision,
    )
    if (opening !== conflictOpening) return
    const reason = drafts.getDraft(key)?.error
    if (outcome === 'resolved') {
      closeConflictDialog()
    } else if (outcome === 'conflict') {
      conflictError.value = 'Ghi chú lại thay đổi ở nơi khác. Hãy xem bản đã lưu mới và chọn lại.'
    } else if (outcome === 'pending') {
      // Held before or refused for now: the reason says so, and nothing is claimed about an earlier try.
      conflictError.value = reason && reason.kind !== 'network'
        ? `${reason.message} Xác nhận lại sẽ gửi lại đúng lựa chọn này.`
        : 'Chưa xác định được kết quả lưu. Xác nhận lại sẽ gửi lại đúng yêu cầu cũ.'
    } else if (outcome === 'failed') {
      conflictError.value = `Chưa lưu được lựa chọn. ${reason && reason.kind !== 'conflict' ? `${reason.message} ` : ''}Bản nháp và bản đã lưu vẫn được giữ.`
    } else {
      conflictError.value = 'Bản xung đột không còn khớp. Chưa có gì được lưu; hãy chọn lại.'
    }
  } finally {
    if (opening === conflictOpening) {
      conflictBusy.value = false
      // A resolved or vanished conflict leaves nothing to show; a choice without an answer keeps both versions open.
      const record = drafts.getDraft(key)
      if (!record?.conflictSnapshot || record.status === 'quarantined') closeConflictDialog()
    }
  }
}

/** The owner confirmed closing a remote-deleted draft: it is dropped and the view moves on. */
async function handleDiscardRemoteDeleted() {
  const key = noteKey.value
  if (!key || !drafts.discardRemoteDeleted(key)) return
  openedKey = null
  const remaining = notes.value.filter((n) => n.id !== key)
  const next = remaining[0] ?? null
  if (next) drafts.hydrate(next)
  noteKey.value = next ? next.id : null
  if (!next) closedIn.value = selectedId.value
  if (isNarrow.value) pane.value = 'list'
  writeLocation('replace')
  await nextTick()
  const target = next ? noteItemRefs.get(next.id) : emptyCreateRef.value ?? createNoteButtonRef.value
  target?.focus()
}

/** The owner chose the default notebook for a new note whose own notebook was deleted. */
function handleSaveToDefault() {
  const target = orderedNotebooks.value.find((nb) => nb.is_default)
  if (noteKey.value && target) drafts.saveToNotebook(noteKey.value, target.id)
}

// Leaving the route or the workspace never waits for a save.
onBeforeUnmount(flushOpen)

// Read-only copies left by a restore or an ended session: copied or discarded, never sent.
const quarantinedNotes = computed<NoteDraftRecord[]>(() => drafts.quarantinedNotes())

function quarantinedLabel(record: NoteDraftRecord): string {
  return noteTextLabel(record.title, record.body) ?? 'Ghi chú chưa đặt tên'
}

// After a restore the open notebook or note may be gone: the view returns to what still exists, with a notice.
const restoreNotice = ref<string | null>(null)

const stopEpochListener = sync.onDataEpochChange(() => {
  selectionBeforeRestore ??= { notebookId: selectedId.value, noteKey: noteKey.value }
})
onBeforeUnmount(stopEpochListener)

watch(
  [() => sync.epochResetPending, isLoading, isNotesFetching, orderedNotebooks, notesData],
  () => {
    const before = selectionBeforeRestore
    if (!before || sync.epochResetPending || isLoading.value || isNotesFetching.value) return
    selectionBeforeRestore = null
    if (before.notebookId !== null && selectedId.value !== before.notebookId) {
      restoreNotice.value = 'Cuốn vở bạn đang mở không còn trong dữ liệu đã khôi phục. Màn hình đã quay lại danh sách cuốn vở.'
      noteKey.value = null
      pane.value = 'notebooks'
      writeLocation('replace')
    } else if (before.noteKey !== null && noteKey.value !== before.noteKey) {
      restoreNotice.value = 'Ghi chú bạn đang mở không còn trong dữ liệu đã khôi phục. Màn hình đã quay lại danh sách ghi chú.'
      if (isNarrow.value) pane.value = 'list'
      writeLocation('replace')
    }
  },
  { flush: 'post' },
)

// Scroll of the note list, kept while a narrow viewport shows the editor.
let listScroll: { notebookId: string | null; list: number; page: number } | null = null

watch(effectivePane, (next, previous) => {
  if (!isNarrow.value) return
  // Runs before the panes are patched, so the list still reports its position.
  if (previous === 'list') {
    listScroll = { notebookId: selectedId.value, list: noteListRef.value?.scrollTop ?? 0, page: window.scrollY }
  }
  const saved = next === 'list' && listScroll?.notebookId === selectedId.value ? listScroll : null
  if (next !== 'editor' && !saved) return
  void nextTick(() => {
    if (saved && noteListRef.value) noteListRef.value.scrollTop = saved.list
    window.scrollTo(0, saved?.page ?? 0)
  })
})

function onViewportChange(event: MediaQueryListEvent) {
  isNarrow.value = event.matches
  writeLocation('replace')
}

media?.addEventListener('change', onViewportChange)
onBeforeUnmount(() => media?.removeEventListener('change', onViewportChange))

const notebookRefs = new Map<string, HTMLElement>()
function setNotebookRef(id: string, el: unknown) {
  if (el instanceof HTMLElement) {
    notebookRefs.set(id, el)
  } else {
    notebookRefs.delete(id)
  }
}

function selectNotebook(notebook: Notebook) {
  if (selectedId.value !== notebook.id) {
    flushOpen()
    selectedId.value = notebook.id
    noteKey.value = null
  } else if (!isNarrow.value) {
    return
  }
  closedIn.value = null
  goneNotice.value = null
  pane.value = 'list'
  writeLocation('push')
}

// Create notebook state
const showCreateForm = ref(false)
const createName = ref('')
const createError = ref<string | null>(null)
/** The error is about the typed name, not about the connection or the account. */
const createNameInvalid = ref(false)
const isCreateSubmitting = ref(false)
const createInputRef = ref<HTMLInputElement | null>(null)
let createEpoch: number | undefined
/** The key of the create without an answer that the open form sent: an edited name renames its notebook instead of creating another. */
let lostCreateKey: string | null = null

const CREATE_UNKNOWN_MESSAGE = 'Chưa xác định được cuốn vở đã được tạo hay chưa.'
const RENAME_UNKNOWN_MESSAGE = 'Chưa xác định được cuốn vở đã được đổi tên hay chưa.'
const DELETE_UNKNOWN_MESSAGE = 'Chưa xác định được cuốn vở đã bị xóa hay chưa.'
const EARLIER_RENAME_MESSAGE = 'Lần đổi tên trước đã được ghi nhận, nhưng tên vừa nhập chưa được lưu.'
const RETRY_REPEATS_HINT = 'Hãy kiểm tra kết nối rồi thử lại; lần thử lại gửi đúng yêu cầu cũ trước.'

const NOTEBOOK_ERROR_TEXTS = {
  notFound: 'Cuốn vở không còn tồn tại. Hãy tải lại danh sách.',
  conflict: 'Cuốn vở đã thay đổi ở nơi khác. Hãy xem lại cuốn vở rồi thử lại.',
}

function refusesName(error: unknown): boolean {
  return error instanceof NotebookApiError && error.validation?.errors?.name !== undefined
}

/** The Vietnamese reason of a failed notebook change. */
function notebookErrorMessage(error: unknown): string {
  const nameErrors = error instanceof NotebookApiError ? error.validation?.errors?.name : undefined
  return nameErrors
    ? fieldErrorMessage(nameErrors, 'Tên cuốn vở không hợp lệ: tên phải có từ 1 đến 255 ký tự.')
    : apiErrorMessage(error, NOTEBOOK_ERROR_TEXTS)
}

/** Why a trimmed name cannot be sent; the server counts characters, not UTF-16 units. */
function notebookNameProblem(trimmed: string): string | null {
  if (!trimmed) return 'Tên cuốn vở không được để trống.'
  return [...trimmed].length > 255 ? 'Tên cuốn vở không được vượt quá 255 ký tự.' : null
}

function openCreateForm() {
  lostCreateKey = null
  createEpoch =account.context?.data_epoch
  showCreateForm.value = true
  createName.value = ''
  createError.value = null
  createNameInvalid.value = false
  void nextTick(() => {
    createInputRef.value?.focus()
  })
}

function closeCreateForm() {
  showCreateForm.value = false
  createName.value = ''
  createError.value = null
}

/**
 * The write check before a notebook change. The account write fence (a restore in
 * progress, an unknown restore outcome or a new data epoch still loading) holds the
 * change: it returns the reason and nothing is sent. Null when the change may go.
 */
async function notebookWriteHeld(): Promise<string | null> {
  if (sync.writeFenceHeld) return sync.writeFenceReason ?? WRITE_FENCE_MESSAGE
  const check = await sync.reconcileBeforeWrite()
  return check.allowed ? null : (check.reason ?? WRITE_FENCE_MESSAGE)
}

/**
 * The write check of a form, which belongs to the data it was opened on: after a
 * restore it is never sent, and what was typed stays to be read and copied.
 */
async function notebookFormHeld(openedEpoch: number | undefined): Promise<string | null> {
  return await notebookWriteHeld() ??
    (account.context?.data_epoch === openedEpoch ? null : `${EPOCH_CHANGED_MESSAGE} ${EPOCH_FORM_HINT}`)
}

/** Shown above the list, because the restored data may no longer have the notebook the change was about. */
const droppedResultNotice = ref<string | null>(null)

/** The message for an acknowledgement the coordinator refused; null when it belongs to another session. */
function droppedResultMessage(authGeneration: number): string | null {
  return auth.sessionOpen && auth.generation === authGeneration ? EPOCH_RESULT_DROPPED_MESSAGE : null
}

async function handleCreateSubmit() {
  if (isCreateSubmitting.value) return
  const trimmed = createName.value.trim()
  createError.value = notebookNameProblem(trimmed)
  createNameInvalid.value = createError.value !== null
  if (createError.value) {
    createInputRef.value?.focus()
    return
  }
  isCreateSubmitting.value = true

  const key = commandKeys.notebookCreate(trimmed)
  try {
    // Asked before the write check, which can bring a new data epoch.
    const outcomeUnknown = lostCreateKey !== null || unknownCommands.isUnknown(key)
    const held = await notebookFormHeld(createEpoch)
    if (held) {
      // Nothing is sent now, but an earlier try without an answer may have created the notebook.
      createError.value = outcomeUnknown ? unknownEarlierTry(CREATE_UNKNOWN_MESSAGE, held) : held
      return
    }
    const authGeneration = auth.generation
    const { request, result, accepted } = await unknownCommands.send<CreateNotebookRequest, NotebookMutationResult>({
      key,
      continues: lostCreateKey,
      content: { name: trimmed },
      submit: createNotebook,
    })
    lostCreateKey = null
    if (!accepted) {
      createError.value = droppedResultMessage(authGeneration)
      return
    }

    let notebook = result.notebook
    let renameProblem: string | null = null
    let renameRefusesName = false
    if (request.name !== trimmed) {
      // The name was edited after the create without an answer: that one notebook takes the new name.
      try {
        const renamed = await sendRename(notebook.id, trimmed, notebook.row_version)
        if (!renamed.accepted) {
          createError.value = droppedResultMessage(authGeneration)
          return
        }
        notebook = renamed.result.notebook
      } catch (error) {
        renameProblem = isUnknownOutcome(error) ? `${RENAME_UNKNOWN_MESSAGE} ${RETRY_REPEATS_HINT}` : notebookErrorMessage(error)
        renameRefusesName = refusesName(error)
      }
    }

    if (queryClient.getQueryData(['notebooks']) === undefined) {
      // No list to add it to: the list is loaded with the new notebook in it.
      await restartQueries(queryClient, { queryKey: ['notebooks'], exact: true })
    } else {
      editCachedList<NotebookListResult>(queryClient, ['notebooks'], (old) => ({
        notebooks: old.notebooks.some((nb) => nb.id === notebook.id)
          ? withAcknowledged(old.notebooks, notebook)
          : [...old.notebooks, notebook],
      }))
      if (outcomeUnknown) void restartQueries(queryClient, { queryKey: ['notebooks'], exact: true })
    }

    createName.value = ''
    showCreateForm.value = false
    if (renameProblem === null) {
      selectNotebook(notebook)
      return
    }
    // The notebook exists under its first name: the typed one waits, with the reason, in its rename form.
    startRename(notebook)
    renameName.value = trimmed
    renameError.value = renameProblem
    renameNameInvalid.value = renameRefusesName
  } catch (error) {
    createNameInvalid.value = refusesName(error)
    // The first lost create of this form stays the one to repeat, whatever name was typed since then.
    lostCreateKey = [lostCreateKey, key].find((candidate) => candidate !== null && unknownCommands.isUnknown(candidate)) ??
      (isUnknownOutcome(error) ? key : null)
    if (isUnknownOutcome(error)) {
      createError.value = `${CREATE_UNKNOWN_MESSAGE} Hãy kiểm tra kết nối rồi thử lại; lần thử lại không tạo thêm cuốn vở.`
      void queryClient.invalidateQueries({ queryKey: ['notebooks'] })
    } else {
      const reason = notebookErrorMessage(error)
      createError.value = lostCreateKey === null ? reason : unknownEarlierTry(CREATE_UNKNOWN_MESSAGE, reason)
    }
  } finally {
    isCreateSubmitting.value = false
    // The field was disabled during the request and takes the focus only once it is enabled again.
    if (createNameInvalid.value) void nextTick(() => createInputRef.value?.focus())
  }
}

/**
 * The list with an acknowledged notebook. The answer to a repeated request is the
 * one of its first try, so a newer row stays, and so does the note count, which
 * changes without a new row_version. After a repeat the list is also read again.
 */
function withAcknowledged(notebooks: Notebook[], acknowledged: Notebook): Notebook[] {
  return notebooks.map((nb) => (nb.id === acknowledged.id && nb.row_version <= acknowledged.row_version
    ? { ...acknowledged, note_count: nb.note_count }
    : nb))
}

/** Renames a notebook, after a lost rename of it was repeated; each acknowledged name is shown at once. */
function sendRename(id: string, name: string, baseVersion: number, onAcknowledged?: (notebook: Notebook) => void) {
  const key = commandKeys.notebookRename(id)
  const repeats = unknownCommands.isUnknown(key)
  return unknownCommands.send<RenameNotebookRequest, NotebookMutationResult>({
    key,
    content: { name, base_version: baseVersion },
    submit: (request) => renameNotebook(id, request),
    versionOf: (result) => result.notebook.row_version,
    onAcknowledged: ({ notebook }) => {
      editCachedList<NotebookListResult>(queryClient, ['notebooks'], (old) => ({
        notebooks: withAcknowledged(old.notebooks, notebook),
      }))
      if (repeats) void restartQueries(queryClient, { queryKey: ['notebooks'], exact: true })
      onAcknowledged?.(notebook)
    },
  })
}

// Rename notebook state
const renamingId = ref<string | null>(null)
/** The row_version the form was opened with: a rename made elsewhere since then is a conflict, not an overwrite. */
const renameBaseVersion = ref(0)
const renameName = ref('')
const renameError = ref<string | null>(null)
const renameNameInvalid = ref(false)
const isRenameSubmitting = ref(false)
const renameInputEl = ref<HTMLInputElement | null>(null)

function setRenameInputRef(el: unknown) {
  if (el instanceof HTMLInputElement) {
    renameInputEl.value = el
  } else {
    renameInputEl.value = null
  }
}

const renameEpoch = ref<number>()

/** A rename form whose notebook the restored data no longer has: its row is gone, so its name and refusal are shown above the list. */
const lostRename = computed(() => {
  const id = renamingId.value
  // Without a loaded list nothing is known about the notebook yet.
  if (id === null || !notebooksData.value) return null
  if (!account.context || account.context.data_epoch === renameEpoch.value) return null
  if (orderedNotebooks.value.some((nb) => nb.id === id)) return null
  // There is no form to open again.
  return { name: renameName.value, refusal: renameError.value?.replace(EPOCH_FORM_HINT, '').trim() }
})

/** A rename of the open form, or of one closed before, has no known outcome. */
let renameUnknown = false

function startRename(notebook: Notebook) {
  // A lost rename is shown with the version it was based on, so that saving the form as it opens is exactly its retry.
  const lost = unknownCommands.requestOf<RenameNotebookRequest>(commandKeys.notebookRename(notebook.id))
  renameUnknown = lost !== null
  renameEpoch.value = account.context?.data_epoch
  renamingId.value = notebook.id
  renameBaseVersion.value = lost?.base_version ?? notebook.row_version
  renameName.value = lost?.name ?? notebook.name
  renameError.value = lost
    ? `${RENAME_UNKNOWN_MESSAGE} Tên của lần đó được điền sẵn và sẽ được gửi lại đúng như cũ trước.`
    : null
  renameNameInvalid.value = false
  void nextTick(() => {
    renameInputEl.value?.focus()
  })
}

function cancelRename() {
  renamingId.value = null
  renameName.value = ''
  renameError.value = null
}

async function handleRenameSubmit(notebook: Notebook) {
  if (isRenameSubmitting.value) return
  const trimmed = renameName.value.trim()
  renameError.value = notebookNameProblem(trimmed)
  renameNameInvalid.value = renameError.value !== null
  if (renameError.value) {
    renameInputEl.value?.focus()
    return
  }
  droppedResultNotice.value = null
  isRenameSubmitting.value = true

  let earlierSaved = false
  try {
    const held = await notebookFormHeld(renameEpoch.value)
    if (held) {
      renameError.value = renameUnknown ? unknownEarlierTry(RENAME_UNKNOWN_MESSAGE, held) : held
      return
    }
    const authGeneration = auth.generation
    const { accepted } = await sendRename(notebook.id, trimmed, renameBaseVersion.value, (acknowledged) => {
      earlierSaved = true
      renameBaseVersion.value = acknowledged.row_version
      // The notebook was there, so a lost create with its name was applied: that name is a new notebook from now on.
      unknownCommands.settle(commandKeys.notebookCreate(notebook.name))
    })
    renameUnknown = false
    if (!accepted) {
      droppedResultNotice.value = droppedResultMessage(authGeneration)
      return
    }

    renamingId.value = null
    renameName.value = ''
  } catch (error) {
    renameUnknown = isUnknownOutcome(error) || unknownCommands.isUnknown(commandKeys.notebookRename(notebook.id))
    renameNameInvalid.value = refusesName(error)
    if (isUnknownOutcome(error)) {
      renameError.value = `${RENAME_UNKNOWN_MESSAGE} ${RETRY_REPEATS_HINT}`
      void queryClient.invalidateQueries({ queryKey: ['notebooks'] })
    } else {
      // The form opened again is based on the listed version, so a conflict needs the current one.
      if (error instanceof NotebookApiError && error.status === 409) {
        void restartQueries(queryClient, { queryKey: ['notebooks'], exact: true })
      }
      const reason = notebookErrorMessage(error)
      renameError.value = renameUnknown
        ? unknownEarlierTry(RENAME_UNKNOWN_MESSAGE, reason)
        : earlierSaved ? `${EARLIER_RENAME_MESSAGE} ${reason}` : reason
    }
  } finally {
    isRenameSubmitting.value = false
    if (renameNameInvalid.value) void nextTick(() => renameInputEl.value?.focus())
  }
}

// Delete notebook & confirmation dialog state
const actionErrors = ref<Record<string, string>>({})
const isConfirmDialogOpen = ref(false)
const notebookToDelete = ref<Notebook | null>(null)
const cancelButtonRef = ref<HTMLButtonElement | null>(null)
const confirmDialogRef = ref<HTMLDialogElement | null>(null)

function syncDialog(open: boolean): void {
  const dialog = confirmDialogRef.value
  if (!dialog) return
  if (open) {
    if (dialog.open) return
    if (typeof dialog.showModal === 'function') {
      try {
        dialog.showModal()
      } catch {
        dialog.setAttribute('open', '')
      }
    } else {
      dialog.setAttribute('open', '')
    }
    void nextTick(() => {
      cancelButtonRef.value?.focus()
    })
  } else {
    if (dialog.open || dialog.hasAttribute('open')) {
      if (typeof dialog.close === 'function') {
        try {
          dialog.close()
        } catch {
          dialog.removeAttribute('open')
        }
      } else {
        dialog.removeAttribute('open')
      }
    }
  }
}

watch(isConfirmDialogOpen, syncDialog, { flush: 'post' })

onMounted(() => {
  if (isConfirmDialogOpen.value) syncDialog(true)
})

onBeforeUnmount(() => {
  const dialog = confirmDialogRef.value
  if (dialog?.open) {
    if (typeof dialog.close === 'function') dialog.close()
    else dialog.removeAttribute('open')
  }
})

const UNSAVED_NEW_NOTES_MESSAGE = 'Cuốn vở này có ghi chú mới chưa lưu trên thiết bị này nên chưa thể xóa. Hãy lưu ghi chú đó rồi thử lại.'

let deleteEpoch: number | undefined
/** An earlier delete of the notebook in the dialog has no known outcome; confirming sends exactly that request again. */
const deleteUnknown = ref(false)

function handleDeleteClick(notebook: Notebook) {
  delete actionErrors.value[notebook.id]

  if (notebook.is_default) {
    actionErrors.value[notebook.id] = 'Không thể xóa cuốn vở mặc định.'
    return
  }
  if (notebook.note_count > 0) {
    actionErrors.value[notebook.id] = 'Không thể xóa cuốn vở còn chứa ghi chú.'
    return
  }
  if (drafts.hasUnsavedNewNotes(notebook.id)) {
    actionErrors.value[notebook.id] = UNSAVED_NEW_NOTES_MESSAGE
    return
  }

  deleteEpoch = account.context?.data_epoch
  deleteUnknown.value = unknownCommands.isUnknown(commandKeys.notebookDelete(notebook.id))
  notebookToDelete.value = notebook
  isConfirmDialogOpen.value = true
  void nextTick(() => {
    cancelButtonRef.value?.focus()
  })
}

/** The dialog stays with its request until the result is known. */
function handleCancelDelete() {
  if (isDeleting.value) return
  isConfirmDialogOpen.value = false
  notebookToDelete.value = null
}

/** The browser can close the dialog without a cancel event, for example on a repeated system Back. */
function handleNativeDialogClose() {
  if (!isConfirmDialogOpen.value || confirmDialogRef.value?.open) return
  if (isDeleting.value) syncDialog(true)
  else handleCancelDelete()
}

async function handleConfirmDelete() {
  if (!notebookToDelete.value || isDeleting.value) return
  const target = notebookToDelete.value
  const currentList = orderedNotebooks.value
  const targetIndex = currentList.findIndex((nb) => nb.id === target.id)
  const notebookAbove = targetIndex > 0 ? currentList[targetIndex - 1] : null

  try {
    isDeleting.value = true
    droppedResultNotice.value = null
    const held = await notebookWriteHeld() ??
      (drafts.hasUnsavedNewNotes(target.id) ? UNSAVED_NEW_NOTES_MESSAGE : null)
    // First, also when the check held the write: the restored list may not have this notebook, so the reason is shown above the list.
    if (account.context?.data_epoch !== deleteEpoch) {
      droppedResultNotice.value = EPOCH_CHANGED_MESSAGE
      isConfirmDialogOpen.value = false
      notebookToDelete.value = null
      return
    }
    if (held) {
      actionErrors.value[target.id] = deleteUnknown.value ? unknownEarlierTry(DELETE_UNKNOWN_MESSAGE, held) : held
      isConfirmDialogOpen.value = false
      notebookToDelete.value = null
      return
    }
    const authGeneration = auth.generation
    const { accepted } = await unknownCommands.send<DeleteNotebookRequest, NotebookDeletionResult>({
      key: commandKeys.notebookDelete(target.id),
      content: { base_version: target.row_version },
      submit: (request) => deleteNotebook(target.id, request),
    })
    unknownCommands.settle(commandKeys.notebookCreate(target.name))
    if (!accepted) {
      droppedResultNotice.value = droppedResultMessage(authGeneration)
      isConfirmDialogOpen.value = false
      notebookToDelete.value = null
      return
    }

    flushOpen()
    editCachedList<NotebookListResult>(queryClient, ['notebooks'], (old) => ({
      notebooks: old.notebooks.filter((nb) => nb.id !== target.id),
    }))

    if (notebookAbove) {
      selectedId.value = notebookAbove.id
    } else if (orderedNotebooks.value.length > 0) {
      selectedId.value = orderedNotebooks.value[0]?.id ?? null
    }
    noteKey.value = null
    pane.value = 'notebooks'
    locationTick.value += 1
    // Replaced, not pushed: there is no way back to a deleted notebook.
    writeLocation('replace')

    isConfirmDialogOpen.value = false
    notebookToDelete.value = null

    if (notebookAbove) {
      await nextTick()
      const el = notebookRefs.get(notebookAbove.id)
      el?.focus()
    }
  } catch (error) {
    if (isUnknownOutcome(error)) {
      actionErrors.value[target.id] = `${DELETE_UNKNOWN_MESSAGE} ${RETRY_REPEATS_HINT}`
      void queryClient.invalidateQueries({ queryKey: ['notebooks'] })
    } else {
      const reason = notebookErrorMessage(error)
      actionErrors.value[target.id] = unknownCommands.isUnknown(commandKeys.notebookDelete(target.id))
        ? unknownEarlierTry(DELETE_UNKNOWN_MESSAGE, reason)
        : reason
    }
    isConfirmDialogOpen.value = false
    notebookToDelete.value = null
  } finally {
    isDeleting.value = false
  }
}

async function retryLoad() {
  await refetch()
}
</script>

<template>
  <div class="space-y-6">
    <header class="flex items-center justify-between">
      <h2 class="text-2xl font-semibold text-slate-900">{{ title ?? 'Ghi chú' }}</h2>
    </header>

    <!-- Always present, so that a later failure is announced even while another pane shows. -->
    <div role="status" aria-live="polite" data-testid="note-save-announcement" class="text-sm text-rose-800">
      <p v-for="record in failedElsewhere" :key="record.localId">
        <template v-if="record.status === 'quarantined'">
          Chưa lưu được ghi chú “{{ draftLabel(record) }}”. Mở lại ghi chú đó để xử lý.
        </template>
        <button
          v-else
          type="button"
          :data-testid="'note-save-open-' + (record.noteId ?? record.clientId)"
          class="rounded text-left underline hover:text-rose-950 focus-visible:outline-2 focus-visible:outline-rose-700"
          @click="openFailedDraft(record)"
        >
          Chưa lưu được ghi chú “{{ draftLabel(record) }}”. Mở lại ghi chú đó để xử lý.
        </button>
      </p>
    </div>

    <!-- Always present, so that the notice is announced when it appears. -->
    <div role="status" aria-live="polite">
      <div
        v-if="goneNotice"
        data-testid="note-gone-notice"
        class="flex items-center justify-between gap-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900"
      >
        <p>{{ goneNotice }}</p>
        <button
          type="button"
          data-testid="note-gone-notice-dismiss"
          class="shrink-0 rounded-md border border-amber-400 bg-white px-2.5 py-1 text-xs font-semibold hover:bg-amber-100"
          @click="goneNotice = null"
        >
          Đóng
        </button>
      </div>
    </div>

    <div
      v-if="restoreNotice"
      role="status"
      data-testid="restore-navigation-notice"
      class="flex items-center justify-between gap-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900"
    >
      <p>{{ restoreNotice }}</p>
      <button
        type="button"
        data-testid="restore-navigation-notice-dismiss"
        class="shrink-0 rounded-md border border-amber-400 bg-white px-2.5 py-1 text-xs font-semibold hover:bg-amber-100"
        @click="restoreNotice = null"
      >
        Đóng
      </button>
    </div>

    <div
      v-if="droppedResultNotice"
      role="alert"
      data-testid="dropped-result-notice"
      class="flex items-center justify-between gap-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900"
    >
      <p>{{ droppedResultNotice }}</p>
      <button
        type="button"
        data-testid="dropped-result-notice-dismiss"
        class="shrink-0 rounded-md border border-amber-400 bg-white px-2.5 py-1 text-xs font-semibold hover:bg-amber-100"
        @click="droppedResultNotice = null"
      >
        Đóng
      </button>
    </div>

    <div
      v-if="lostRename"
      role="alert"
      data-testid="lost-rename-notice"
      class="flex items-center justify-between gap-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900"
    >
      <div class="min-w-0 space-y-1">
        <p v-if="lostRename.refusal">{{ lostRename.refusal }}</p>
        <p>
          Cuốn vở bạn đang đổi tên không còn trong dữ liệu đã khôi phục. Tên đã nhập chỉ còn để đọc và sao chép:
          <strong data-testid="lost-rename-name" class="select-all break-words">{{ lostRename.name }}</strong>
        </p>
      </div>
      <button
        type="button"
        :disabled="isRenameSubmitting"
        data-testid="lost-rename-dismiss"
        class="shrink-0 rounded-md border border-amber-400 bg-white px-2.5 py-1 text-xs font-semibold hover:bg-amber-100"
        @click="cancelRename"
      >
        Đóng
      </button>
    </div>

    <QuarantinedDraftNotice
      v-for="record in quarantinedNotes"
      :key="record.localId"
      kind="note"
      :label="quarantinedLabel(record)"
      :title="record.title"
      :text="record.body"
      :reason="record.quarantineReason"
      @discard="drafts.discardQuarantined(record.localId)"
    />

    <div class="flex flex-col gap-6 lg:flex-row">
      <!-- Notebook column of the Notes workspace -->
      <aside
        v-show="showNotebooks"
        class="w-full shrink-0 lg:w-72"
        aria-label="Danh sách cuốn vở"
        @focusin="pane = 'notebooks'"
      >
        <div class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div class="flex items-center justify-between pb-3 border-b border-slate-100">
            <h3 class="text-base font-semibold text-slate-800">Cuốn vở</h3>
            <button
              v-if="!showCreateForm"
              type="button"
              :disabled="sync.writeFenceHeld"
              data-testid="create-notebook-button"
              class="inline-flex items-center rounded-lg bg-indigo-50 px-2.5 py-1 max-lg:min-h-11 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 focus-visible:outline-2 focus-visible:outline-indigo-600"
              @click="openCreateForm"
            >
              + Vở mới
            </button>
          </div>

          <!-- Create Notebook Form -->
          <form
            v-if="showCreateForm"
            data-testid="create-notebook-form"
            class="my-3 rounded-lg border border-indigo-100 bg-indigo-50/40 p-3 space-y-2"
            @submit.prevent="handleCreateSubmit"
          >
            <label for="create-notebook-name" class="block text-xs font-medium text-slate-700">Tên cuốn vở mới</label>
            <input
              id="create-notebook-name"
              ref="createInputRef"
              v-model="createName"
              type="text"
              placeholder="Nhập tên cuốn vở"
              :disabled="isCreateSubmitting"
              :aria-invalid="createNameInvalid ? 'true' : 'false'"
              :aria-describedby="createError ? 'create-notebook-error' : undefined"
              data-testid="create-notebook-name-input"
              class="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 disabled:opacity-60"
            />
            <p
              v-if="createError"
              id="create-notebook-error"
              role="alert"
              data-testid="create-notebook-error"
              class="text-xs text-rose-700"
            >
              {{ createError }}
            </p>
            <div class="flex justify-end gap-2 pt-1">
              <button
                type="button"
                :disabled="isCreateSubmitting"
                data-testid="create-notebook-cancel"
                class="rounded-md border border-slate-300 bg-white px-2.5 py-1 max-lg:min-h-11 max-lg:min-w-11 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-slate-500"
                @click="closeCreateForm"
              >
                Hủy
              </button>
              <button
                type="submit"
                :disabled="isCreateSubmitting"
                data-testid="create-notebook-submit"
                class="rounded-md bg-indigo-600 px-3 py-1 max-lg:min-h-11 max-lg:min-w-11 text-xs font-semibold text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-60"
              >
                {{ isCreateSubmitting ? 'Đang lưu…' : 'Lưu' }}
              </button>
            </div>
          </form>

          <!-- Notebook List States -->
          <div class="mt-3">
            <div
              v-if="isError"
              role="alert"
              data-testid="notebooks-load-error"
              class="py-4 text-center text-sm text-rose-800"
            >
              <p>{{ notebooksData ? 'Không thể tải lại danh sách cuốn vở. Danh sách bên dưới có thể chưa cập nhật.' : 'Không thể tải danh sách cuốn vở.' }}</p>
              <button
                type="button"
                data-testid="retry-load-button"
                class="mt-2 font-semibold text-indigo-700 underline hover:text-indigo-900"
                @click="retryLoad"
              >
                Thử lại
              </button>
            </div>

            <p v-else-if="!notebooksData && isPaused" role="status" data-testid="notebooks-offline" class="py-4 text-center text-sm text-slate-500">
              Đang mất mạng. Danh sách cuốn vở sẽ được tải khi có mạng lại.
            </p>
            <p v-else-if="!notebooksData" role="status" class="py-4 text-center text-sm text-slate-500">
              Đang tải danh sách vở…
            </p>

            <p
              v-if="notebooksData && orderedNotebooks.length === 0"
              data-testid="notebooks-empty"
              class="py-4 text-center text-sm text-slate-500"
            >
              Chưa có cuốn vở nào.
            </p>

            <!-- One-level notebook list -->
            <ul
              v-else-if="notebooksData"
              role="list"
              data-testid="notebook-list"
              class="space-y-1"
            >
              <li
                v-for="notebook in orderedNotebooks"
                :key="notebook.id"
                :data-testid="'notebook-row-' + notebook.id"
                class="rounded-lg p-2 transition"
                :class="selectedId === notebook.id ? 'bg-indigo-50/70 border border-indigo-200/60' : 'hover:bg-slate-50'"
              >
                <div class="flex items-center justify-between gap-2">
                  <button
                    :ref="(el) => setNotebookRef(notebook.id, el)"
                    type="button"
                    tabindex="0"
                    :aria-current="selectedId === notebook.id ? 'true' : undefined"
                    :data-notebook-id="notebook.id"
                    :data-testid="'notebook-item-' + notebook.id"
                    class="flex flex-1 items-center gap-2 max-lg:min-h-11 truncate text-left text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded px-1"
                    :class="selectedId === notebook.id ? 'font-semibold text-indigo-950' : 'font-medium text-slate-700'"
                    @click="selectNotebook(notebook)"
                  >
                    <span class="truncate" :data-testid="'notebook-name-' + notebook.id">{{ notebook.name }}</span>
                    <span
                      v-if="notebook.is_default"
                      data-testid="default-badge"
                      class="shrink-0 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700"
                    >
                      Mặc định
                    </span>
                  </button>

                  <div class="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      :data-testid="'rename-notebook-button-' + notebook.id"
                      :disabled="sync.writeFenceHeld"
                      class="rounded px-1.5 py-0.5 max-lg:min-h-11 max-lg:min-w-11 text-xs text-slate-600 hover:bg-slate-200 hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-indigo-500"
                      @click="startRename(notebook)"
                    >
                      Đổi tên
                    </button>
                    <button
                      type="button"
                      :data-testid="'delete-notebook-button-' + notebook.id"
                      :disabled="sync.writeFenceHeld"
                      class="rounded px-1.5 py-0.5 max-lg:min-h-11 max-lg:min-w-11 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800 focus-visible:outline-2 focus-visible:outline-rose-500"
                      @click="handleDeleteClick(notebook)"
                    >
                      Xóa
                    </button>
                  </div>
                </div>

                <!-- Inline Rename Form -->
                <form
                  v-if="renamingId === notebook.id"
                  :data-testid="'rename-notebook-form-' + notebook.id"
                  class="mt-2 rounded-md border border-slate-200 bg-white p-2.5 space-y-2 shadow-xs"
                  @submit.prevent="handleRenameSubmit(notebook)"
                >
                  <label :for="'rename-input-' + notebook.id" class="block text-xs font-medium text-slate-700">Đổi tên cuốn vở</label>
                  <input
                    :id="'rename-input-' + notebook.id"
                    :ref="setRenameInputRef"
                    v-model="renameName"
                    type="text"
                    :disabled="isRenameSubmitting"
                    :aria-invalid="renameNameInvalid ? 'true' : 'false'"
                    :aria-describedby="renameError ? 'rename-error-' + notebook.id : undefined"
                    :data-testid="'rename-notebook-name-input-' + notebook.id"
                    class="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 disabled:opacity-60"
                  />
                  <p
                    v-if="renameError"
                    :id="'rename-error-' + notebook.id"
                    role="alert"
                    :data-testid="'rename-notebook-error-' + notebook.id"
                    class="text-xs text-rose-700"
                  >
                    {{ renameError }}
                  </p>
                  <div class="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      :disabled="isRenameSubmitting"
                      :data-testid="'rename-notebook-cancel-' + notebook.id"
                      class="rounded-md border border-slate-300 bg-white px-2 py-0.5 max-lg:min-h-11 max-lg:min-w-11 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-slate-500"
                      @click="cancelRename"
                    >
                      Hủy
                    </button>
                    <button
                      type="submit"
                      :disabled="isRenameSubmitting"
                      :data-testid="'rename-notebook-submit-' + notebook.id"
                      class="rounded-md bg-indigo-600 px-2.5 py-0.5 max-lg:min-h-11 max-lg:min-w-11 text-xs font-semibold text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-60"
                    >
                      {{ isRenameSubmitting ? 'Đang lưu…' : 'Lưu' }}
                    </button>
                  </div>
                </form>

                <!-- Action Error / Delete Explanation -->
                <p
                  v-if="actionErrors[notebook.id]"
                  role="alert"
                  :data-testid="'delete-error-' + notebook.id"
                  class="mt-1 text-xs text-rose-700"
                >
                  {{ actionErrors[notebook.id] }}
                </p>
              </li>
            </ul>
          </div>
        </div>
      </aside>

      <!-- Note list column for the selected notebook -->
      <section
        v-if="selectedNotebook"
        v-show="showList"
        ref="listSectionRef"
        tabindex="-1"
        class="w-full shrink-0 rounded-xl focus:outline-none focus-visible:outline-2 focus-visible:outline-indigo-600 lg:w-80"
        aria-label="Danh sách ghi chú"
        @focusin="pane = 'list'"
      >
        <div class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm h-full flex flex-col">
          <button
            v-if="isNarrow"
            type="button"
            data-testid="list-back-button"
            class="mb-3 self-start rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
            @click="showPane('notebooks')"
          >
            ← Cuốn vở
          </button>
          <div class="flex items-center justify-between pb-3 border-b border-slate-100">
            <div class="min-w-0 flex-1 pr-2">
              <h3 class="text-base font-semibold text-slate-800 truncate" data-testid="selected-notebook-title">
                {{ selectedNotebook.name }}
              </h3>
              <span
                v-if="selectedNotebook.is_default"
                data-testid="selected-notebook-default-badge"
                class="text-[10px] font-semibold text-slate-500"
              >
                Vở mặc định
              </span>
            </div>
            <button
              ref="createNoteButtonRef"
              type="button"
              data-testid="create-note-button"
              :disabled="sync.writeFenceHeld"
              class="inline-flex disabled:opacity-50 items-center rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 focus-visible:outline-2 focus-visible:outline-indigo-600 shrink-0"
              @click="handleCreateNote"
            >
              + Ghi chú mới
            </button>
          </div>

          <!-- Note list states -->
          <div class="mt-3 flex-1 flex flex-col">
            <div
              v-if="isNotesError"
              role="alert"
              data-testid="notes-load-error"
              class="py-4 text-center text-sm text-rose-800"
            >
              <p>{{ notesData ? 'Không thể tải lại danh sách ghi chú. Danh sách bên dưới có thể chưa cập nhật.' : 'Không thể tải danh sách ghi chú.' }}</p>
              <button
                type="button"
                data-testid="retry-load-notes-button"
                class="mt-2 font-semibold text-indigo-700 underline hover:text-indigo-900"
                @click="() => refetchNotes()"
              >
                Thử lại
              </button>
            </div>

            <p v-else-if="!notesData && isNotesPaused" role="status" data-testid="notes-offline" class="py-4 text-center text-sm text-slate-500">
              Đang mất mạng. Danh sách ghi chú sẽ được tải khi có mạng lại.
            </p>
            <p v-else-if="!notesData" role="status" class="py-4 text-center text-sm text-slate-500">
              Đang tải danh sách ghi chú…
            </p>

            <!-- New notes not saved yet stay reachable while the list itself is not there. -->
            <ul
              v-if="listRows.length > 0 || pendingDrafts.length > 0"
              ref="noteListRef"
              role="list"
              data-testid="note-list"
              class="space-y-1 divide-y divide-slate-100 overflow-y-auto"
            >
              <li
                v-for="record in pendingDrafts"
                :key="record.localId"
                data-testid="pending-note-row"
                class="rounded-lg p-2.5 transition hover:bg-slate-50"
              >
                <button
                  type="button"
                  data-testid="pending-note-item"
                  :ref="(el) => setNoteItemRef(record.localId, el)"
                  :tabindex="tabRow === record.localId ? 0 : -1"
                  class="flex w-full items-center justify-between gap-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                  @click="openNote(record.clientId!)"
                  @focus="focusedRow = record.localId"
                  @keydown="onRowKeydown($event, record.localId, () => openNote(record.clientId!))"
                >
                  <span class="truncate text-sm font-medium text-slate-900">{{ draftLabel(record) }}</span>
                  <span class="shrink-0 text-[10px] font-semibold text-amber-700">{{ draftMark(record) }}</span>
                </button>
              </li>
              <li
                v-for="note in listRows"
                :key="note.id"
                :data-testid="'note-row-' + note.id"
                class="rounded-lg p-2.5 transition"
                :class="noteKey === note.id ? 'bg-indigo-50/70 border border-indigo-200/60' : 'hover:bg-slate-50'"
              >
                <div class="flex items-start gap-2">
                <button
                  :ref="(el) => setNoteItemRef(note.id, el)"
                  type="button"
                  :data-testid="'note-item-' + note.id"
                  :tabindex="tabRow === note.id ? 0 : -1"
                  :aria-current="noteKey === note.id ? 'true' : undefined"
                  class="min-w-0 flex-1 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                  @click="handleSelectNote(note)"
                  @focus="focusedRow = note.id"
                  @keydown="onRowKeydown($event, note.id, () => handleSelectNote(note))"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span
                      :data-testid="'note-label-' + note.id"
                      class="text-sm truncate"
                      :class="noteKey === note.id ? 'font-semibold text-indigo-950' : 'font-medium text-slate-900'"
                    >
                      {{ note.label }}
                    </span>
                    <span
                      v-if="draftMark(drafts.getDraft(note.id)) && !hasConflict(drafts.getDraft(note.id))"
                      :data-testid="'note-mark-' + note.id"
                      class="shrink-0 text-[10px] font-semibold text-amber-700"
                    >
                      {{ draftMark(drafts.getDraft(note.id)) }}
                    </span>
                  </div>
                  <p
                    v-if="note.body"
                    :data-testid="'note-excerpt-' + note.id"
                    class="mt-1 text-xs text-slate-600 line-clamp-2"
                  >
                    {{ getExcerpt(note.body) }}
                  </p>
                </button>
                <!-- A conflict marker opens that note's own conflict dialog. -->
                <button
                  v-if="hasConflict(drafts.getDraft(note.id))"
                  type="button"
                  :data-testid="'note-conflict-marker-' + note.id"
                  :tabindex="tabRow === note.id ? 0 : -1"
                  :aria-label="'Giải quyết xung đột ghi chú ' + note.label"
                  class="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-amber-700"
                  @click="openConflictFromList(note)"
                >
                  Xung đột
                </button>
                </div>
              </li>
            </ul>
            <div v-else-if="notesData" data-testid="notebook-notes-empty" class="py-12 text-center text-sm text-slate-500">
              <p>{{ selectedNotebook.is_default ? 'Ghi lại ý tưởng đầu tiên của bạn.' : 'Cuốn vở này chưa có ghi chú.' }}</p>
            </div>
          </div>
        </div>
      </section>

      <!-- Editor column of the Notes workspace -->
      <section
        v-show="showEditor"
        ref="editorSectionRef"
        class="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
        aria-label="Nội dung ghi chú"
        @focusin="pane = 'editor'"
      >
        <div v-if="selectedNotebook">
          <NoteEditor
            v-if="openDraft && noteKey"
            :draft-id="noteKey"
            :notebook-name="selectedNotebook.name"
            :visible="showEditor"
            :show-back="isNarrow"
            @back="showPane('list')"
            @move-request="openNoteDialog('move')"
            @delete-request="openNoteDialog('delete')"
            @conflict-request="openConflictDialog"
            @discard-request="handleDiscardRemoteDeleted"
            @save-to-default-request="handleSaveToDefault"
          />
          <template v-else>
            <!-- The editor brings its own way back; without a note the pane still needs one. -->
            <button
              v-if="isNarrow"
              type="button"
              data-testid="editor-back-button"
              class="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-indigo-600"
              @click="showPane('list')"
            >
              ← Danh sách
            </button>
            <div v-if="!notesData && isNotesError" role="alert" class="py-16 text-center text-sm text-rose-800">
              <p>Không thể tải danh sách ghi chú.</p>
              <button
                type="button"
                data-testid="editor-retry-load-notes-button"
                class="mt-2 font-semibold text-indigo-700 underline hover:text-indigo-900"
                @click="() => refetchNotes()"
              >
                Thử lại
              </button>
            </div>
            <p v-else-if="!notesData" role="status" class="py-16 text-center text-sm text-slate-500">
              {{ isNotesPaused ? 'Đang mất mạng. Ghi chú sẽ được tải khi có mạng lại.' : 'Đang tải ghi chú…' }}
            </p>
            <div v-else-if="notes.length === 0" class="py-16 text-center text-slate-500">
              <p>{{ selectedNotebook.is_default ? 'Ghi lại ý tưởng đầu tiên của bạn.' : 'Cuốn vở này chưa có ghi chú.' }}</p>
              <button
                ref="emptyCreateRef"
                type="button"
                data-testid="empty-create-note-button"
                :disabled="sync.writeFenceHeld"
                class="mt-3 disabled:opacity-50 inline-flex items-center rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600"
                @click="handleCreateNote"
              >
                + Ghi chú mới
              </button>
            </div>
            <div v-else class="py-16 text-center text-slate-600">
              <p>Chọn một ghi chú để xem và chỉnh sửa.</p>
            </div>
          </template>
        </div>
        <div v-else-if="notebooksData" class="py-16 text-center text-slate-600">
          <p>Chọn hoặc tạo một cuốn vở để bắt đầu.</p>
        </div>
      </section>
    </div>

    <NoteConflictDialog
      v-if="conflictOpen && conflictDraft && conflictSnapshot"
      :local-title="conflictDraft.title"
      :local-body="conflictDraft.body"
      :saved-title="conflictSnapshot.title"
      :saved-body="conflictSnapshot.body"
      :saved-content-version="conflictSnapshot.content_version"
      :client-revision="conflictDraft.clientRevision"
      :busy="conflictBusy"
      :error="conflictError"
      :locked-choice="conflictLockedChoice"
      @confirm="handleConflictConfirm"
      @close="closeConflictDialog"
    />
    <NoteMoveDialog
      v-if="noteDialog === 'move' && managedDraft"
      :notebooks="orderedNotebooks"
      :current-notebook-id="managedDraft.notebookId"
      :note-label="managedLabel"
      :busy="noteDialogBusy"
      :error="noteDialogError"
      @confirm="handleMoveNote"
      @cancel="closeNoteDialog"
    />
    <NoteDeleteDialog
      v-if="noteDialog === 'delete' && managedDraft"
      :note-label="managedLabel"
      :notebook-name="managedNotebookName"
      :has-draft="managedHasDraft"
      :busy="noteDialogBusy"
      :error="noteDialogError"
      @confirm="handleDeleteNote"
      @cancel="cancelNoteDialog"
    />

    <!-- Confirm Delete Dialog -->
    <dialog
      ref="confirmDialogRef"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-delete-title"
      class="w-[min(28rem,calc(100vw-2rem))] max-w-md rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl backdrop:bg-black/40"
      @cancel.prevent="handleCancelDelete"
      @close="handleNativeDialogClose"
    >
      <h3 id="confirm-delete-title" class="text-lg font-semibold text-slate-900">
        Xác nhận xóa cuốn vở
      </h3>
      <p class="mt-2 text-sm text-slate-600">
        Bạn có chắc chắn muốn xóa cuốn vở <strong class="font-semibold text-slate-900">{{ notebookToDelete?.name }}</strong> không? Thao tác này không thể hoàn tác.
      </p>
      <p
        v-if="deleteUnknown"
        role="alert"
        data-testid="confirm-delete-unknown"
        class="mt-2 rounded-md bg-rose-50 p-2 text-xs text-rose-700"
      >
        {{ DELETE_UNKNOWN_MESSAGE }} Lần xóa trước không nhận được phản hồi; xóa lại sẽ gửi đúng yêu cầu đó.
      </p>
      <div class="mt-6 flex justify-end gap-3">
        <button
          ref="cancelButtonRef"
          type="button"
          data-testid="confirm-dialog-cancel"
          autofocus
          class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          @click="handleCancelDelete"
        >
          Hủy
        </button>
        <button
          type="button"
          data-testid="confirm-dialog-confirm"
          :disabled="isDeleting"
          class="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-500 disabled:opacity-50"
          @click="handleConfirmDelete"
        >
          {{ isDeleting ? 'Đang xóa…' : 'Xóa' }}
        </button>
      </div>
    </dialog>
  </div>
</template>

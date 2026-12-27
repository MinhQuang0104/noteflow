import { QueryClient, QueryObserver } from '@tanstack/vue-query'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as accountApi from '../../api/account'
import * as authApi from '../../api/auth'
import * as challengesApi from '../../api/challenges'
import type { Notebook, NotebookListResult } from '../../api/notebooks'
import * as notesApi from '../../api/notes'
import type { Note, NoteDeletionResult, NoteListResult, NoteMutationResult } from '../../api/notes'
import { useAccountStore } from '../account'
import { useAuthStore } from '../auth'
import { hasNoteText, NOTE_SAVE_DELAY_MS, noteTextLabel, useNoteDraftsStore } from '../noteDrafts'
import { useSyncStore } from '../sync'

const NOTEBOOK = 'notebook-1'

function note(
  id: string,
  title: string,
  body: string,
  rowVersion: number,
  notebookId = NOTEBOOK,
  contentVersion = rowVersion,
  membershipVersion = 1,
): Note {
  return {
    id,
    notebook_id: notebookId,
    title,
    body,
    label: title || body || 'Ghi chú không tiêu đề',
    row_version: rowVersion,
    content_version: contentVersion,
    membership_version: membershipVersion,
    created_at: '2026-11-28T08:00:00Z',
    updated_at: '2026-11-28T08:00:00Z',
  }
}

function mutation(saved: Note, dataEpoch = 4): NoteMutationResult {
  return { note: saved, account_revision: 12, data_epoch: dataEpoch }
}

function versionConflict(current: Note): notesApi.NoteApiError {
  return new notesApi.NoteApiError('Version conflict', 409, {
    message: 'Version conflict',
    code: 'version_conflict',
    resource_id: current.id,
    current_version: current.content_version,
    current_snapshot: current,
  })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

/** Drains the promise chain of a save without moving fake time. */
async function settle(): Promise<void> {
  for (let i = 0; i < 30; i += 1) await Promise.resolve()
}

/** The same table is in backend/tests/Unit/NoteLabelTest.php: the client and the server agree on a blank note. */
const CHARACTERS: Array<[name: string, character: string, blank: boolean]> = [
  ['U+0009 tab', '\u0009', true],
  ['U+000A line feed', '\u000A', true],
  ['U+000B vertical tab', '\u000B', true],
  ['U+000C form feed', '\u000C', true],
  ['U+000D carriage return', '\u000D', true],
  ['U+0020 space', '\u0020', true],
  ['U+0085 next line', '\u0085', true],
  ['U+00A0 no-break space', '\u00A0', true],
  ['U+1680 ogham space', '\u1680', true],
  ['U+180E mongolian vowel separator', '\u180E', true],
  ['U+2003 em space', '\u2003', true],
  ['U+2028 line separator', '\u2028', true],
  ['U+2029 paragraph separator', '\u2029', true],
  ['U+202F narrow no-break space', '\u202F', true],
  ['U+3000 ideographic space', '\u3000', true],
  ['U+200B zero width space', '\u200B', false],
  ['U+FEFF byte order mark', '\uFEFF', false],
  ['a letter', 'a', false],
]

describe('Story 7.17 AC-4: blank text as the server sees it', () => {
  it.each(CHARACTERS)('%s', (_name, character, blank) => {
    expect(hasNoteText(character)).toBe(!blank)
    expect(hasNoteText(` ${character}\n`)).toBe(!blank)
  })

  it('labels a draft by its trimmed title, else by its first body line with text', () => {
    expect(noteTextLabel('\u0085 Tiêu đề \u00A0', 'Nội dung')).toBe('Tiêu đề')
    expect(noteTextLabel('\u0085', '\u0085\r\n \r  Dòng thật  \nSau')).toBe('Dòng thật')
    expect(noteTextLabel(' ', '\n\u0085')).toBeNull()
  })
})

describe('useNoteDraftsStore', () => {
  let drafts: ReturnType<typeof useNoteDraftsStore>
  let auth: ReturnType<typeof useAuthStore>
  let account: ReturnType<typeof useAccountStore>
  let sync: ReturnType<typeof useSyncStore>
  let commandSequence: number

  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    auth = useAuthStore()
    account = useAccountStore()
    sync = useSyncStore()
    drafts = useNoteDraftsStore()

    auth.owner = { id: 42, name: 'Owner', email: 'owner@example.test' }
    auth.status = 'authenticated'
    auth.generation = 3
    account.status = 'ready'
    account.context = {
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-11-28',
      week: { start_date: '2026-11-23', end_date: '2026-11-29' },
      account_revision: 11,
      data_epoch: 4,
      write_state: 'open',
    }
    vi.spyOn(sync, 'reconcileBeforeWrite').mockResolvedValue({ allowed: true })
    vi.spyOn(sync, 'recordMutationAck').mockResolvedValue(true)
    commandSequence = 0
    vi.spyOn(challengesApi, 'generateCommandId').mockImplementation(() => {
      commandSequence += 1
      return `command-${commandSequence}`
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('autosave timing and request', () => {
    it('marks an edit unsaved at once and saves 800 ms after the last edit with id, base version, epoch and a fresh command', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockResolvedValueOnce(mutation(note('note-a', 'Title', 'one two', 6)))
        .mockResolvedValueOnce(mutation(note('note-a', 'Title', 'one two three', 7)))
      drafts.hydrate(note('note-a', 'Title', 'original', 5))

      drafts.editDraft('note-a', { body: 'one' })
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'dirty', clientRevision: 1, acknowledgedClientRevision: 0 })
      expect(drafts.hasUnsavedNotes()).toBe(true)

      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS - 1)
      expect(update).not.toHaveBeenCalled()

      // Continued typing restarts the wait.
      drafts.editDraft('note-a', { body: 'one two' })
      expect(drafts.getDraft('note-a')?.clientRevision).toBe(2)
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS - 1)
      expect(update).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1)
      await settle()
      expect(update).toHaveBeenCalledOnce()
      expect(update).toHaveBeenLastCalledWith('note-a', {
        command_id: 'command-1',
        data_epoch: 4,
        base_version: 5,
        title: 'Title',
        body: 'one two',
      })
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'saved',
        clientRevision: 2,
        acknowledgedClientRevision: 2,
        acknowledgedVersion: 6,
      })
      expect(drafts.hasUnsavedNotes()).toBe(false)

      drafts.editDraft('note-a', { body: 'one two three' })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      expect(update).toHaveBeenCalledTimes(2)
      expect(update).toHaveBeenLastCalledWith('note-a', {
        command_id: 'command-2',
        data_epoch: 4,
        base_version: 6,
        title: 'Title',
        body: 'one two three',
      })
    })
  })

  describe('coalescing and acknowledgement order', () => {
    it('keeps an edit made during a save unsaved and sends exactly one follow-up from the acknowledged version', async () => {
      const first = deferred<NoteMutationResult>()
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce(mutation(note('note-a', '', 'rev 3', 7)))
      drafts.hydrate(note('note-a', '', 'original', 5))

      drafts.editDraft('note-a', { body: 'rev 1' })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      expect(update).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-a')?.status).toBe('saving')

      drafts.editDraft('note-a', { body: 'rev 2' })
      drafts.editDraft('note-a', { body: 'rev 3' })
      // The timer elapses while the first save is still in flight: no second request.
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      expect(update).toHaveBeenCalledOnce()

      first.resolve(mutation(note('note-a', '', 'rev 1', 6)))
      await settle()
      // The acknowledgement for revision 1 does not mark revision 3 saved.
      expect(update).toHaveBeenCalledTimes(2)
      expect(update).toHaveBeenLastCalledWith('note-a', {
        command_id: 'command-2',
        data_epoch: 4,
        base_version: 6,
        title: '',
        body: 'rev 3',
      })

      await settle()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 3)
      await settle()
      expect(update).toHaveBeenCalledTimes(2)
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'saved',
        body: 'rev 3',
        clientRevision: 3,
        acknowledgedClientRevision: 3,
        acknowledgedVersion: 7,
      })
    })

    it('keeps the note unsaved after an acknowledgement of an older revision and schedules one follow-up when the timer has not fired', async () => {
      const first = deferred<NoteMutationResult>()
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce(mutation(note('note-a', '', 'rev 2', 7)))
      drafts.hydrate(note('note-a', '', 'original', 5))

      drafts.editDraft('note-a', { body: 'rev 1' })
      drafts.flush('note-a')
      await settle()
      drafts.editDraft('note-a', { body: 'rev 2' })

      first.resolve(mutation(note('note-a', '', 'rev 1', 6)))
      await settle()
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'dirty',
        body: 'rev 2',
        clientRevision: 2,
        acknowledgedClientRevision: 1,
        acknowledgedVersion: 6,
      })
      expect(update).toHaveBeenCalledOnce()

      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      expect(update).toHaveBeenCalledTimes(2)
      expect(update.mock.calls[1]![1]).toMatchObject({ base_version: 6, body: 'rev 2' })
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', acknowledgedClientRevision: 2 })
    })

    it('marks saved only for the latest revision and lets an older acknowledgement arriving later change nothing', async () => {
      vi.spyOn(notesApi, 'updateNote').mockResolvedValueOnce(mutation(note('note-a', 'T', 'newest', 9)))
      drafts.hydrate(note('note-a', 'T', 'original', 5))
      drafts.editDraft('note-a', { body: 'newest' })
      drafts.flush('note-a')
      await settle()
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', acknowledgedVersion: 9, body: 'newest' })

      // A late refetch carrying an older acknowledged version changes nothing.
      drafts.hydrate(note('note-a', 'T', 'older server text', 7))
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', acknowledgedVersion: 9, body: 'newest' })

      // A late acknowledgement of a save from a cleared session never touches the new draft.
      const stale = deferred<NoteMutationResult>()
      vi.spyOn(notesApi, 'updateNote').mockReturnValueOnce(stale.promise)
      drafts.editDraft('note-a', { body: 'before logout' })
      drafts.flush('note-a')
      await settle()
      drafts.reset('logout')
      drafts.hydrate(note('note-a', 'T', 'fresh', 12))
      stale.resolve(mutation(note('note-a', 'T', 'before logout', 10)))
      await settle()
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'saved',
        body: 'fresh',
        acknowledgedVersion: 12,
        clientRevision: 0,
      })
    })
  })

  describe('flush and brand-new notes', () => {
    it('sends a pending change at once on flush and returns without waiting for the save', async () => {
      const response = deferred<NoteMutationResult>()
      const update = vi.spyOn(notesApi, 'updateNote').mockReturnValue(response.promise)
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.hydrate(note('note-b', 'B', 'other', 2))
      drafts.editDraft('note-a', { body: 'changed' })

      const returned = drafts.flush('note-a')
      expect(returned).toBeUndefined()
      // The caller continues at once: opening and editing B does not wait for A's save.
      drafts.editDraft('note-b', { title: 'B edited' })
      expect(drafts.getDraft('note-b')?.status).toBe('dirty')
      await settle()
      expect(update).toHaveBeenCalledExactlyOnceWith('note-a', expect.objectContaining({ body: 'changed', base_version: 5 }))
      expect(drafts.getDraft('note-a')?.status).toBe('saving')

      // The flushed note's timer was cancelled: no duplicate save when 800 ms pass.
      response.resolve(mutation(note('note-a', 'A', 'changed', 6)))
      await settle()
      expect(drafts.getDraft('note-a')?.status).toBe('saved')
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      expect(update.mock.calls.filter(([id]) => id === 'note-a')).toHaveLength(1)
    })

    it('sends one create for a brand-new note flushed, switched away from and edited again before the create returns', async () => {
      const created = deferred<NoteMutationResult>()
      const create = vi.spyOn(notesApi, 'createNote').mockReturnValue(created.promise)
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockResolvedValueOnce(mutation(note('note-new', 'Plan', 'first line and more', 2)))

      const clientId = drafts.createDraft(NOTEBOOK)!
      expect(clientId).toMatch(/^client:/)
      expect(drafts.getDraft(clientId)).toMatchObject({ noteId: null, status: 'saved' })
      expect(drafts.hasUnsavedNotes()).toBe(false)

      drafts.editDraft(clientId, { title: 'Plan', body: 'first line' })
      drafts.flush(clientId)
      await settle()
      expect(create).toHaveBeenCalledOnce()

      // Switching away flushes again, and the user comes back and keeps typing.
      drafts.flush(clientId)
      drafts.flushAll()
      drafts.editDraft(clientId, { body: 'first line and more' })
      drafts.flush(clientId)
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      expect(create).toHaveBeenCalledOnce()
      expect(update).not.toHaveBeenCalled()

      created.resolve(mutation(note('note-new', 'Plan', 'first line', 1)))
      await settle()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()

      expect(create).toHaveBeenCalledOnce()
      expect(create).toHaveBeenCalledWith({
        command_id: expect.any(String),
        data_epoch: 4,
        notebook_id: NOTEBOOK,
        title: 'Plan',
        body: 'first line',
      })
      expect(update).toHaveBeenCalledExactlyOnceWith('note-new', expect.objectContaining({
        base_version: 1,
        data_epoch: 4,
        title: 'Plan',
        body: 'first line and more',
      }))
      const byClient = drafts.getDraft(clientId)
      expect(byClient).toBe(drafts.getDraft('note-new'))
      expect(byClient).toMatchObject({ noteId: 'note-new', clientId, status: 'saved', acknowledgedVersion: 2 })
    })

    it('never creates a blank brand-new note and lets it be discarded', async () => {
      const create = vi.spyOn(notesApi, 'createNote')
      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { body: '   ' })
      drafts.flush(clientId)
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      expect(create).not.toHaveBeenCalled()
      expect(drafts.hasUnsavedNotes()).toBe(false)
      expect(drafts.discardDraft(clientId)).toBe(true)
      expect(drafts.getDraft(clientId)).toBeUndefined()
    })
  })

  describe('defect D-1: a refetch while a brand-new note is unacknowledged', () => {
    it('resolves the listed note to the in-flight brand-new draft and never creates a second draft for it', async () => {
      const created = deferred<NoteMutationResult>()
      const create = vi.spyOn(notesApi, 'createNote').mockReturnValue(created.promise)
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockResolvedValueOnce(mutation(note('note-new', 'Plan', 'first line, then more', 2)))

      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { title: 'Plan', body: 'first line' })
      drafts.flush(clientId)
      await settle()
      expect(create).toHaveBeenCalledOnce()
      const record = drafts.getDraft(clientId)!

      // The server committed the create; a list refetch shows it before the acknowledgement arrives.
      drafts.hydrateList([note('note-new', 'Plan', 'first line', 1)])
      expect(Object.keys(drafts.drafts)).toHaveLength(1)
      expect(drafts.getDraft('note-new')).toBe(record)
      expect(record).toMatchObject({ noteId: null, status: 'saving', body: 'first line' })

      // The user keeps typing through the list row's note ID.
      drafts.editDraft('note-new', { body: 'first line, then more' })
      drafts.hydrate(note('note-new', 'Plan', 'first line', 1))
      expect(Object.keys(drafts.drafts)).toHaveLength(1)
      expect(record.body).toBe('first line, then more')

      created.resolve(mutation(note('note-new', 'Plan', 'first line', 1)))
      await settle()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()

      expect(create).toHaveBeenCalledOnce()
      expect(update).toHaveBeenCalledExactlyOnceWith('note-new', expect.objectContaining({
        base_version: 1,
        body: 'first line, then more',
      }))
      expect(Object.values(drafts.drafts)).toEqual([record])
      expect(drafts.getDraft('note-new')).toBe(record)
      expect(drafts.getDraft(clientId)).toBe(record)
      expect(record).toMatchObject({ noteId: 'note-new', clientId, status: 'saved', acknowledgedVersion: 2 })
    })

    it('resolves the listed note to a brand-new draft whose create failed with an unknown outcome and retries that create', async () => {
      const create = vi.spyOn(notesApi, 'createNote')
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(mutation(note('note-new', 'Plan', 'first line', 1)))
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockResolvedValueOnce(mutation(note('note-new', 'Plan', 'first line edited', 2)))

      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { title: 'Plan', body: 'first line' })
      drafts.flush(clientId)
      await settle()
      const record = drafts.getDraft(clientId)!
      expect(record).toMatchObject({ status: 'error', error: { kind: 'network' }, pendingCommand: { kind: 'create' } })

      drafts.hydrateList([note('note-new', 'Plan', 'first line', 1), note('note-other', 'Other', 'other', 3)])
      expect(Object.keys(drafts.drafts)).toHaveLength(2)
      expect(drafts.getDraft('note-new')).toBe(record)
      expect(drafts.getDraft('note-other')).not.toBe(record)

      drafts.editDraft('note-new', { body: 'first line edited' })
      drafts.flush('note-new')
      await settle()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()

      expect(create).toHaveBeenCalledTimes(2)
      expect(create.mock.calls[1]).toEqual(create.mock.calls[0])
      expect(update).toHaveBeenCalledExactlyOnceWith('note-new', expect.objectContaining({ base_version: 1, body: 'first line edited' }))
      expect(Object.keys(drafts.drafts)).toHaveLength(2)
      expect(drafts.getDraft('note-new')).toBe(record)
      expect(record).toMatchObject({ noteId: 'note-new', status: 'saved', body: 'first line edited', acknowledgedVersion: 2 })
    })

    it('merges the create acknowledgement with a clean draft already under the note key', async () => {
      const created = deferred<NoteMutationResult>()
      vi.spyOn(notesApi, 'createNote').mockReturnValue(created.promise)

      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { body: 'first line' })
      drafts.flush(clientId)
      await settle()
      const record = drafts.getDraft(clientId)!

      // A listed copy that does not match the create request (changed elsewhere) gets its own clean draft.
      drafts.hydrate(note('note-new', '', 'changed elsewhere', 2))
      expect(Object.keys(drafts.drafts)).toHaveLength(2)

      created.resolve(mutation(note('note-new', '', 'first line', 1)))
      await settle()

      expect(Object.values(drafts.drafts)).toEqual([record])
      expect(drafts.getDraft('note-new')).toBe(record)
      expect(record).toMatchObject({ noteId: 'note-new', status: 'saved', body: 'first line' })
    })

    it('never overwrites, drops or orphans the edits, timer or in-flight save of a draft already under the note key', async () => {
      const created = deferred<NoteMutationResult>()
      vi.spyOn(notesApi, 'createNote').mockReturnValue(created.promise)
      const updated = deferred<NoteMutationResult>()
      const update = vi.spyOn(notesApi, 'updateNote').mockReturnValue(updated.promise)

      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { body: 'first line' })
      drafts.flush(clientId)
      await settle()
      const brandNew = drafts.getDraft(clientId)!

      drafts.hydrate(note('note-new', '', 'changed elsewhere', 2))
      const occupant = drafts.getDraft('note-new')!
      expect(occupant).not.toBe(brandNew)
      drafts.editDraft('note-new', { body: 'changed elsewhere, edited here' })
      expect(occupant.status).toBe('dirty')

      // The acknowledgement arrives while the occupant's timer runs.
      created.resolve(mutation(note('note-new', '', 'first line', 1)))
      await settle()
      expect(drafts.getDraft('note-new')).toBe(occupant)
      expect(occupant).toMatchObject({ status: 'dirty', body: 'changed elsewhere, edited here' })
      expect(drafts.getDraft(clientId)).toBe(brandNew)
      expect(brandNew).toMatchObject({ status: 'quarantined', body: 'first line', pendingCommand: null })
      expect(drafts.hasUnsavedNotes()).toBe(true)

      // The occupant's timer still fires and its save is acknowledged on the occupant.
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      expect(update).toHaveBeenCalledExactlyOnceWith('note-new', expect.objectContaining({
        base_version: 2,
        body: 'changed elsewhere, edited here',
      }))
      expect(occupant.status).toBe('saving')
      updated.resolve(mutation(note('note-new', '', 'changed elsewhere, edited here', 3)))
      await settle()
      expect(drafts.getDraft('note-new')).toBe(occupant)
      expect(occupant).toMatchObject({ status: 'saved', acknowledgedVersion: 3 })
      expect(brandNew).toMatchObject({ status: 'quarantined', body: 'first line' })
      expect(notesApi.createNote).toHaveBeenCalledOnce()
    })

    it('refuses the create acknowledgement when the draft under the note key has a save in flight', async () => {
      const created = deferred<NoteMutationResult>()
      vi.spyOn(notesApi, 'createNote').mockReturnValue(created.promise)
      const updated = deferred<NoteMutationResult>()
      vi.spyOn(notesApi, 'updateNote').mockReturnValue(updated.promise)

      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { body: 'first line' })
      drafts.flush(clientId)
      await settle()

      drafts.hydrate(note('note-new', '', 'changed elsewhere', 2))
      const occupant = drafts.getDraft('note-new')!
      drafts.editDraft('note-new', { body: 'in flight' })
      drafts.flush('note-new')
      await settle()
      expect(occupant.status).toBe('saving')

      created.resolve(mutation(note('note-new', '', 'first line', 1)))
      await settle()
      expect(drafts.getDraft('note-new')).toBe(occupant)
      expect(drafts.getDraft(clientId)?.status).toBe('quarantined')

      updated.resolve(mutation(note('note-new', '', 'in flight', 3)))
      await settle()
      expect(occupant).toMatchObject({ status: 'saved', body: 'in flight', acknowledgedVersion: 3 })
    })

    it('gives a listed note a clean draft after a session expiry and re-login instead of the linked stale brand-new draft', async () => {
      const created = deferred<NoteMutationResult>()
      const create = vi.spyOn(notesApi, 'createNote').mockReturnValue(created.promise)
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockResolvedValueOnce(mutation(note('note-new', 'Plan', 'first line, edited after login', 2)))

      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { title: 'Plan', body: 'first line' })
      drafts.flush(clientId)
      await settle()
      const stale = drafts.getDraft(clientId)!

      // The refetch links the listed note to the brand-new draft while the create is in flight.
      drafts.hydrateList([note('note-new', 'Plan', 'first line', 1)])
      expect(drafts.getDraft('note-new')).toBe(stale)

      // The session expires, then the same owner logs in again with a new generation.
      drafts.reset('session_expired')
      auth.generation = 4
      expect(stale).toMatchObject({ status: 'quarantined', requiresReconciliation: true })

      drafts.hydrateList([note('note-new', 'Plan', 'first line', 1)])
      const fresh = drafts.getDraft('note-new')
      expect(fresh).toBeDefined()
      expect(fresh).not.toBe(stale)
      expect(fresh).toMatchObject({ noteId: 'note-new', status: 'saved', body: 'first line', acknowledgedVersion: 1 })
      expect(drafts.getDraft(clientId)).toBeUndefined()
      expect(drafts.hasUnsavedNotes()).toBe(true)

      // The old create's late acknowledgement changes neither draft.
      created.resolve(mutation(note('note-new', 'Plan', 'first line', 1)))
      await settle()
      expect(drafts.getDraft('note-new')).toBe(fresh)
      expect(stale).toMatchObject({ status: 'quarantined', noteId: null, requiresReconciliation: true })

      // The clean draft edits and saves as an update of the listed note.
      drafts.editDraft('note-new', { body: 'first line, edited after login' })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      expect(create).toHaveBeenCalledOnce()
      expect(update).toHaveBeenCalledExactlyOnceWith('note-new', expect.objectContaining({ base_version: 1 }))
      expect(fresh).toMatchObject({ status: 'saved', acknowledgedVersion: 2, body: 'first line, edited after login' })
      expect(drafts.hydrate(note('note-new', 'Plan', 'first line, edited after login', 2))).toBe(fresh)
    })

    it('never resolves a listed note to a brand-new draft of an earlier generation whose create failed', async () => {
      const create = vi.spyOn(notesApi, 'createNote').mockRejectedValueOnce(new TypeError('Failed to fetch'))

      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { title: 'Plan', body: 'first line' })
      drafts.flush(clientId)
      await settle()
      const stale = drafts.getDraft(clientId)!
      expect(stale).toMatchObject({ status: 'error', pendingCommand: { kind: 'create' } })

      drafts.reset('session_expired')
      auth.generation = 4

      drafts.hydrateList([note('note-new', 'Plan', 'first line', 1)])
      const fresh = drafts.getDraft('note-new')
      expect(fresh).toBeDefined()
      expect(fresh).not.toBe(stale)
      expect(fresh).toMatchObject({ noteId: 'note-new', status: 'saved', acknowledgedVersion: 1 })
      expect(stale).toMatchObject({ status: 'quarantined', pendingCommand: { kind: 'create' } })

      drafts.flushAll()
      await settle()
      expect(create).toHaveBeenCalledOnce()
    })

    it('never resolves a listed note to a brand-new draft quarantined with its pending create', async () => {
      const created = deferred<NoteMutationResult>()
      vi.spyOn(notesApi, 'createNote').mockReturnValue(created.promise)

      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { title: 'Plan', body: 'first line' })
      drafts.flush(clientId)
      await settle()
      const stale = drafts.getDraft(clientId)!

      // The create's response arrives for another data epoch: the draft is quarantined and keeps its pending create.
      created.resolve(mutation(note('note-new', 'Plan', 'first line', 1), 5))
      await settle()
      expect(stale).toMatchObject({ status: 'quarantined', noteId: null, pendingCommand: { kind: 'create' } })

      drafts.hydrateList([note('note-new', 'Plan', 'first line', 1)])
      const fresh = drafts.getDraft('note-new')
      expect(fresh).toBeDefined()
      expect(fresh).not.toBe(stale)
      expect(fresh).toMatchObject({ noteId: 'note-new', status: 'saved' })
      expect(drafts.getDraft(clientId)).toBe(stale)
    })

    it('drops the link of a listed note when its brand-new draft is quarantined by a response from another generation', async () => {
      const created = deferred<NoteMutationResult>()
      vi.spyOn(notesApi, 'createNote').mockReturnValue(created.promise)

      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { title: 'Plan', body: 'first line' })
      drafts.flush(clientId)
      await settle()
      const stale = drafts.getDraft(clientId)!
      drafts.hydrateList([note('note-new', 'Plan', 'first line', 1)])
      expect(drafts.getDraft('note-new')).toBe(stale)

      auth.generation = 4
      created.resolve(mutation(note('note-new', 'Plan', 'first line', 1)))
      await settle()
      expect(stale).toMatchObject({ status: 'quarantined', requiresReconciliation: true, noteId: null })

      drafts.hydrateList([note('note-new', 'Plan', 'first line', 1)])
      const fresh = drafts.getDraft('note-new')
      expect(fresh).toBeDefined()
      expect(fresh).not.toBe(stale)
      expect(fresh).toMatchObject({ noteId: 'note-new', status: 'saved', authGeneration: 4 })
      expect(drafts.hydrate(note('note-new', 'Plan', 'first line', 1))).toBe(fresh)
    })
  })

  describe('defect D-2: a session refresh with the same owner and generation', () => {
    function refreshWithPendingSession() {
      const session = deferred<Awaited<ReturnType<typeof authApi.getSession>>>()
      vi.spyOn(authApi, 'getSession').mockReturnValue(session.promise)
      const refreshed = auth.refreshSession()
      expect(auth.status).toBe('loading')
      return { session, refreshed }
    }

    it('keeps edits made while the session refreshes and marks a same-generation acknowledgement saved', async () => {
      const response = deferred<NoteMutationResult>()
      const update = vi.spyOn(notesApi, 'updateNote').mockReturnValue(response.promise)
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      const { session, refreshed } = refreshWithPendingSession()

      expect(drafts.getDraft('note-a')).toBeDefined()
      drafts.editDraft('note-a', { body: 'typed while refreshing' })
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'dirty', body: 'typed while refreshing', clientRevision: 1 })
      expect(drafts.isDirty('note-a')).toBe(true)

      drafts.flush('note-a')
      await settle()
      expect(update).toHaveBeenCalledOnce()
      response.resolve(mutation(note('note-a', 'A', 'typed while refreshing', 6)))
      await settle()

      expect(auth.status).toBe('loading')
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'saved',
        acknowledgedVersion: 6,
        acknowledgedClientRevision: 1,
        requiresReconciliation: false,
        error: null,
      })

      session.resolve({ owner: { id: 42, name: 'Owner', email: 'owner@example.test' } } as never)
      await refreshed
      expect(auth.status).toBe('authenticated')
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', requiresReconciliation: false })
      expect(drafts.hasUnsavedNotes()).toBe(false)
    })

    it('still discards and quarantines a response when the refresh returns another owner', async () => {
      const response = deferred<NoteMutationResult>()
      vi.spyOn(notesApi, 'updateNote').mockReturnValue(response.promise)
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      const { session, refreshed } = refreshWithPendingSession()

      drafts.editDraft('note-a', { body: 'typed while refreshing' })
      drafts.flush('note-a')
      await settle()

      session.resolve({ owner: { id: 7, name: 'Other', email: 'other@example.test' } } as never)
      await refreshed
      response.resolve(mutation(note('note-a', 'A', 'typed while refreshing', 6)))
      await settle()

      const record = Object.values(drafts.drafts)[0]!
      expect(record).toMatchObject({ status: 'quarantined', requiresReconciliation: true, acknowledgedVersion: 5 })
      expect(record.acknowledgedClientRevision).toBe(0)
      expect(sync.recordMutationAck).not.toHaveBeenCalled()
    })

    it('still discards and quarantines a response from another generation while the status is loading', async () => {
      const response = deferred<NoteMutationResult>()
      vi.spyOn(notesApi, 'updateNote').mockReturnValue(response.promise)
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      refreshWithPendingSession()

      drafts.editDraft('note-a', { body: 'typed while refreshing' })
      drafts.flush('note-a')
      await settle()

      auth.generation = 4
      response.resolve(mutation(note('note-a', 'A', 'typed while refreshing', 6)))
      await settle()

      const record = Object.values(drafts.drafts)[0]!
      expect(record).toMatchObject({ status: 'quarantined', requiresReconciliation: true, acknowledgedClientRevision: 0 })
      expect(drafts.getDraft('note-a')).toBeUndefined()
      expect(sync.recordMutationAck).not.toHaveBeenCalled()
    })

    it('accepts no edit while the status is loading without an owner', () => {
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      auth.status = 'loading'
      auth.owner = null
      expect(drafts.getDraft('note-a')).toBeUndefined()
      drafts.editDraft('note-a', { body: 'lost' })
      auth.owner = { id: 42, name: 'Owner', email: 'owner@example.test' }
      auth.status = 'authenticated'
      expect(drafts.getDraft('note-a')).toMatchObject({ body: 'original', clientRevision: 0 })
    })
  })

  describe('isolation, retry and conflict', () => {
    it('saves two notes concurrently and applies each acknowledgement, error or conflict only to its own draft', async () => {
      const responseA = deferred<NoteMutationResult>()
      const responseB = deferred<NoteMutationResult>()
      const responseC = deferred<NoteMutationResult>()
      vi.spyOn(notesApi, 'updateNote').mockImplementation((id) => {
        if (id === 'note-a') return responseA.promise
        if (id === 'note-b') return responseB.promise
        return responseC.promise
      })
      drafts.hydrate(note('note-a', 'A', 'a0', 1))
      drafts.hydrate(note('note-b', 'B', 'b0', 1))
      drafts.hydrate(note('note-c', 'C', 'c0', 1))
      drafts.editDraft('note-a', { body: 'a1' })
      drafts.editDraft('note-b', { body: 'b1' })
      drafts.editDraft('note-c', { body: 'c1' })
      drafts.flushAll()
      await settle()
      expect(notesApi.updateNote).toHaveBeenCalledTimes(3)
      expect(['note-a', 'note-b', 'note-c'].map(id => drafts.getDraft(id)?.status)).toEqual(['saving', 'saving', 'saving'])

      // The user keeps typing in B while acknowledgements arrive out of order.
      drafts.editDraft('note-b', { body: 'b1 typing' })
      responseC.reject(versionConflict(note('note-c', 'C', 'changed elsewhere', 4)))
      await settle()
      responseA.resolve(mutation(note('note-a', 'A', 'a1', 2)))
      await settle()

      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', body: 'a1', acknowledgedVersion: 2 })
      expect(drafts.getDraft('note-b')).toMatchObject({ status: 'saving', body: 'b1 typing', acknowledgedVersion: 1, error: null })
      expect(drafts.getDraft('note-c')).toMatchObject({ status: 'conflict', body: 'c1', acknowledgedVersion: 1 })

      responseB.reject(new notesApi.NoteApiError('Server error', 503))
      await settle()
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', error: null })
      expect(drafts.getDraft('note-b')).toMatchObject({ status: 'error', body: 'b1 typing', error: { kind: 'network' } })
      expect(drafts.getDraft('note-c')?.status).toBe('conflict')
    })

    it('keeps the draft on a network failure and retries the identical command and payload before any newer save', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'first', 6)))
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'first and newer', 7)))
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { body: 'first' })
      drafts.flush('note-a')
      await settle()

      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'error',
        body: 'first',
        error: { kind: 'network' },
        pendingCommand: { revision: 1 },
      })
      expect(drafts.hasUnsavedNotes()).toBe(true)

      drafts.editDraft('note-a', { body: 'first and newer' })
      expect(drafts.getDraft('note-a')?.status).toBe('error')
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()

      expect(update).toHaveBeenCalledTimes(3)
      const [firstCall, retryCall, newerCall] = update.mock.calls
      expect(retryCall).toEqual(firstCall)
      expect(retryCall![1]).toEqual({ command_id: 'command-1', data_epoch: 4, base_version: 5, title: 'A', body: 'first' })
      expect(newerCall![1]).toEqual({ command_id: 'command-2', data_epoch: 4, base_version: 6, title: 'A', body: 'first and newer' })
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', acknowledgedVersion: 7, acknowledgedClientRevision: 2 })
    })

    it('treats a 409 version_conflict as a conflict that keeps the draft with the current snapshot and is never saved or retried', async () => {
      const current = note('note-a', 'Server title', 'changed on another device', 8)
      const update = vi.spyOn(notesApi, 'updateNote').mockRejectedValue(versionConflict(current))
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { body: 'my draft' })
      drafts.flush('note-a')
      await settle()

      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'conflict',
        title: 'A',
        body: 'my draft',
        acknowledgedVersion: 5,
        conflictSnapshot: current,
        pendingCommand: null,
        error: { kind: 'conflict' },
      })

      drafts.editDraft('note-a', { body: 'my draft, still typing' })
      drafts.flush('note-a')
      await drafts.save('note-a')
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 2)
      await settle()
      expect(update).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'conflict', body: 'my draft, still typing' })
      expect(drafts.hasUnsavedNotes()).toBe(true)
    })

    it('never lets a list refetch or hydrate replace a dirty or saving draft', async () => {
      const response = deferred<NoteMutationResult>()
      vi.spyOn(notesApi, 'updateNote').mockReturnValue(response.promise)
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.hydrate(note('note-b', 'B', 'original b', 3))
      drafts.editDraft('note-a', { body: 'local edit' })

      drafts.hydrateList([note('note-a', 'Remote', 'remote text', 6), note('note-b', 'B', 'refetched b', 4)])
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'dirty', title: 'A', body: 'local edit', acknowledgedVersion: 5 })
      // A saved draft follows the refetch.
      expect(drafts.getDraft('note-b')).toMatchObject({ status: 'saved', body: 'refetched b', acknowledgedVersion: 4 })

      drafts.flush('note-a')
      await settle()
      drafts.hydrate(note('note-a', 'Remote', 'remote text again', 7))
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saving', title: 'A', body: 'local edit' })
    })
  })

  describe('session, epoch and write-state fencing', () => {
    it('discards a response from another auth generation and quarantines the draft without replaying it', async () => {
      const response = deferred<NoteMutationResult>()
      const update = vi.spyOn(notesApi, 'updateNote').mockReturnValue(response.promise)
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { body: 'draft' })
      drafts.flush('note-a')
      await settle()

      auth.generation = 4
      response.resolve(mutation(note('note-a', 'A', 'draft', 6)))
      await settle()

      const record = Object.values(drafts.drafts)[0]!
      expect(record).toMatchObject({ status: 'quarantined', requiresReconciliation: true, body: 'draft', acknowledgedVersion: 5 })
      expect(record.acknowledgedClientRevision).toBe(0)
      expect(drafts.getDraft('note-a')).toBeUndefined()
      expect(sync.recordMutationAck).not.toHaveBeenCalled()

      drafts.flush('note-a')
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      expect(update).toHaveBeenCalledOnce()
    })

    it('discards a response from another data epoch and quarantines the draft without replaying it into the new epoch', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'draft', 6), 5))
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.hydrate(note('note-b', 'B', 'original b', 2))
      drafts.editDraft('note-a', { body: 'draft' })
      drafts.flush('note-a')
      await settle()

      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'quarantined', body: 'draft', acknowledgedClientRevision: 0 })
      expect(drafts.getDraft('note-a')?.error?.kind).toBe('stale_context')

      // The account moved to a new epoch: a draft captured in epoch 4 is never sent into epoch 5.
      account.context!.data_epoch = 5
      drafts.editDraft('note-b', { body: 'b in old epoch' })
      drafts.flush('note-b')
      drafts.flush('note-a')
      await settle()
      expect(update).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-b')).toMatchObject({ status: 'quarantined', body: 'b in old epoch' })
      expect(drafts.hasUnsavedNotes()).toBe(true)
    })

    it('blocks the save and keeps the draft when the write state is closed or the preflight fails', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      account.context!.write_state = 'locked_for_import'
      drafts.editDraft('note-a', { body: 'kept' })
      drafts.flush('note-a')
      await settle()
      expect(update).not.toHaveBeenCalled()
      // Story 6.4: a draft held by the write fence stays dirty, never saved, with the fence reason.
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'dirty', body: 'kept', error: { kind: 'preflight' } })

      vi.mocked(sync.reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason: 'Không thể kết nối mạng.' })
      account.context!.write_state = 'open'
      await settle()
      vi.mocked(sync.reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason: 'Không thể kết nối mạng.' })
      drafts.editDraft('note-a', { body: 'kept more' })
      drafts.flush('note-a')
      await settle()
      expect(update).not.toHaveBeenCalled()
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'blocked',
        body: 'kept more',
        error: { kind: 'preflight', message: 'Không thể kết nối mạng.' },
      })
      expect(drafts.hasUnsavedNotes()).toBe(true)
    })

    it('clears drafts on logout and reports dirty, saving, error and conflict drafts of the current owner only', async () => {
      const saving = deferred<NoteMutationResult>()
      vi.spyOn(notesApi, 'updateNote').mockImplementation((id) => {
        if (id === 'note-saving') return saving.promise
        if (id === 'note-error') return Promise.reject(new TypeError('Failed to fetch'))
        return Promise.reject(versionConflict(note('note-conflict', 'X', 'remote', 9)))
      })
      for (const id of ['note-saved', 'note-dirty', 'note-saving', 'note-error', 'note-conflict']) {
        drafts.hydrate(note(id, id, 'original', 1))
      }
      expect(drafts.hasUnsavedNotes()).toBe(false)

      drafts.editDraft('note-dirty', { body: 'dirty' })
      expect(drafts.hasUnsavedNotes()).toBe(true)
      drafts.reset('logout')
      expect(drafts.hasUnsavedNotes()).toBe(false)

      for (const id of ['note-saving', 'note-error', 'note-conflict']) {
        drafts.hydrate(note(id, id, 'original', 1))
        drafts.editDraft(id, { body: 'changed' })
        drafts.flush(id)
      }
      await settle()
      expect(['note-saving', 'note-error', 'note-conflict'].map(id => drafts.getDraft(id)?.status))
        .toEqual(['saving', 'error', 'conflict'])

      for (const id of ['note-saving', 'note-error', 'note-conflict']) {
        drafts.reset('logout')
        drafts.hydrate(note(id, id, 'original', 1))
        expect(drafts.hasUnsavedNotes()).toBe(false)
      }

      drafts.reset('logout')
      drafts.hydrate(note('note-saving', 'S', 'original', 1))
      drafts.editDraft('note-saving', { body: 'in flight' })
      drafts.flush('note-saving')
      await settle()
      expect(drafts.getDraft('note-saving')?.status).toBe('saving')
      expect(drafts.hasUnsavedNotes()).toBe(true)

      drafts.reset('logout')
      drafts.hydrate(note('note-error', 'E', 'original', 1))
      drafts.editDraft('note-error', { body: 'failed' })
      drafts.flush('note-error')
      await settle()
      expect(drafts.getDraft('note-error')?.status).toBe('error')
      expect(drafts.hasUnsavedNotes()).toBe(true)

      drafts.reset('logout')
      drafts.hydrate(note('note-conflict', 'C', 'original', 1))
      drafts.editDraft('note-conflict', { body: 'conflicted' })
      drafts.flush('note-conflict')
      await settle()
      expect(drafts.getDraft('note-conflict')?.status).toBe('conflict')
      expect(drafts.hasUnsavedNotes()).toBe(true)

      // Another owner never sees this owner's unsaved drafts.
      auth.owner = { id: 7, name: 'Other', email: 'other@example.test' }
      expect(drafts.hasUnsavedNotes()).toBe(false)
      expect(drafts.getDraft('note-conflict')).toBeUndefined()

      auth.owner = { id: 42, name: 'Owner', email: 'owner@example.test' }
      drafts.reset('logout')
      expect(Object.keys(drafts.drafts)).toHaveLength(0)
      expect(drafts.hasUnsavedNotes()).toBe(false)
    })

    it('registers its reset with the auth store so a private-state reset clears drafts', () => {
      const resets: Array<(reason: 'logout' | 'session_expired') => void> = []
      setActivePinia(createPinia())
      const freshAuth = useAuthStore()
      vi.spyOn(freshAuth, 'registerPrivateStateReset').mockImplementation((reset) => {
        resets.push(reset)
        return () => true
      })
      freshAuth.owner = { id: 42, name: 'Owner', email: 'owner@example.test' }
      freshAuth.status = 'authenticated'
      const freshAccount = useAccountStore()
      freshAccount.status = 'ready'
      freshAccount.context = { ...account.context! }
      const store = useNoteDraftsStore()
      store.hydrate(note('note-a', 'A', 'original', 1))
      store.editDraft('note-a', { body: 'dirty' })
      expect(resets.length).toBeGreaterThan(0)
      expect(store.hasUnsavedNotes()).toBe(true)

      for (const reset of resets) reset('logout')
      expect(store.hasUnsavedNotes()).toBe(false)
      expect(Object.keys(store.drafts)).toHaveLength(0)
    })
  })

  describe('component versions, move and delete', () => {
    const TARGET = 'notebook-2'
    let queryClient: QueryClient

    function notebook(id: string, noteCount: number): Notebook {
      return {
        id,
        name: id,
        is_default: id === NOTEBOOK,
        row_version: 1,
        note_count: noteCount,
        created_at: '2026-11-28T08:00:00Z',
        updated_at: '2026-11-28T08:00:00Z',
      }
    }

    function deletion(noteId: string, notebookId = NOTEBOOK): NoteDeletionResult {
      return { deleted_note_id: noteId, notebook_id: notebookId, account_revision: 13, data_epoch: 4 }
    }

    function listIds(notebookId: string): string[] | undefined {
      return queryClient.getQueryData<NoteListResult>(['notes', notebookId])?.notes.map((n) => n.id)
    }

    function counts(): Record<string, number> {
      const list = queryClient.getQueryData<NotebookListResult>(['notebooks'])?.notebooks ?? []
      return Object.fromEntries(list.map((nb) => [nb.id, nb.note_count]))
    }

    /** note-a (row 5) and note-b in the source list, note-c in the target list, all lists cached. */
    function seed(): Note {
      const noteA = note('note-a', 'A', 'original', 5)
      drafts.hydrate(noteA)
      queryClient.setQueryData<NoteListResult>(['notes', NOTEBOOK], { notes: [noteA, note('note-b', 'B', '', 1)] })
      queryClient.setQueryData<NoteListResult>(['notes', TARGET], { notes: [note('note-c', 'C', '', 1, TARGET)] })
      queryClient.setQueryData<NotebookListResult>(['notebooks'], { notebooks: [notebook(NOTEBOOK, 2), notebook(TARGET, 1)] })
      return noteA
    }

    function moved(rowVersion: number, contentVersion: number, body = 'original'): Note {
      return note('note-a', 'A', body, rowVersion, TARGET, contentVersion, 2)
    }

    beforeEach(() => {
      queryClient = new QueryClient()
      drafts.setQueryClient(queryClient)
    })

    it('sends the content_version, not the row_version, as base_version of a content save', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'edited', 10, TARGET, 5, 3)))
      drafts.hydrate(note('note-a', 'A', 'original', 9, TARGET, 4, 3))

      drafts.editDraft('note-a', { body: 'edited' })
      drafts.flush('note-a')
      await settle()

      expect(update).toHaveBeenCalledWith('note-a', {
        command_id: 'command-1', data_epoch: 4, base_version: 4, title: 'A', body: 'edited',
      })
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', acknowledgedVersion: 10 })
    })

    it('runs a move beside an in-flight content save, keeps the draft on the same note ID and moves the list caches and counts', async () => {
      seed()
      const save = deferred<NoteMutationResult>()
      const update = vi.spyOn(notesApi, 'updateNote').mockReturnValueOnce(save.promise)
      const move = vi.spyOn(notesApi, 'moveNote').mockResolvedValueOnce(mutation(moved(6, 5)))
      const record = drafts.getDraft('note-a')

      drafts.editDraft('note-a', { body: 'typed before the move' })
      drafts.flush('note-a')
      await settle()
      expect(update).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-a')?.status).toBe('saving')

      const outcome = await drafts.moveNote('note-a', TARGET)

      expect(outcome).toEqual({ ok: true, note: moved(6, 5) })
      expect(move).toHaveBeenCalledWith('note-a', {
        command_id: 'command-2', data_epoch: 4, base_membership_version: 1, notebook_id: TARGET,
      })
      expect(drafts.getDraft('note-a')).toBe(record)
      expect(drafts.getDraft('note-a')).toMatchObject({
        noteId: 'note-a', notebookId: TARGET, body: 'typed before the move', status: 'saving', clientRevision: 1,
      })
      expect(listIds(NOTEBOOK)).toEqual(['note-b'])
      expect(listIds(TARGET)).toEqual(['note-a', 'note-c'])
      expect(counts()).toEqual({ [NOTEBOOK]: 1, [TARGET]: 2 })

      // The content save was sent with the content_version and still succeeds after the move.
      expect(update.mock.calls[0]![1]).toMatchObject({ base_version: 5, body: 'typed before the move' })
      save.resolve(mutation(moved(7, 6, 'typed before the move')))
      await settle()
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'saved', notebookId: TARGET, acknowledgedClientRevision: 1, acknowledgedVersion: 7,
      })
      expect(update).toHaveBeenCalledOnce()
    })

    it('marks the save saved when the server ran it before the move but its acknowledgement arrives after the move', async () => {
      seed()
      const save = deferred<NoteMutationResult>()
      const update = vi.spyOn(notesApi, 'updateNote').mockReturnValueOnce(save.promise)
      vi.spyOn(notesApi, 'moveNote').mockResolvedValueOnce(mutation(moved(7, 6, 'saved first')))

      drafts.editDraft('note-a', { body: 'saved first' })
      drafts.flush('note-a')
      await settle()
      expect((await drafts.moveNote('note-a', TARGET)).ok).toBe(true)

      save.resolve(mutation(note('note-a', 'A', 'saved first', 6, NOTEBOOK, 6, 1)))
      await settle()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 2)
      await settle()

      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'saved', notebookId: TARGET, acknowledgedVersion: 7, acknowledgedClientRevision: 1, body: 'saved first',
      })
      expect(update).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-a')?.acknowledgedNote).toMatchObject({
        body: 'saved first', content_version: 6, notebook_id: TARGET, membership_version: 2, row_version: 7,
      })

      // The next edit builds on the content_version of that save, so it is no conflict with itself.
      update.mockResolvedValueOnce(mutation(moved(8, 7, 'saved first, then more')))
      drafts.editDraft('note-a', { body: 'saved first, then more' })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      expect(update).toHaveBeenCalledTimes(2)
      expect(update.mock.calls[1]![1]).toMatchObject({ base_version: 6, body: 'saved first, then more' })
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'saved', notebookId: TARGET, acknowledgedVersion: 8, conflictSnapshot: null,
      })
    })

    describe('Story 7.8: a list requested before a delete, move or create', () => {
      const stops: Array<() => void> = []
      afterEach(() => stops.splice(0).forEach((stop) => stop()))

      /** Shows a list whose running request is answered with `older`; every later request gets `server`. */
      function showList<T>(queryKey: readonly string[], older: T, server: T) {
        const running = deferred<T>()
        const load = vi.fn<() => Promise<T>>().mockImplementation(async () => server).mockReturnValueOnce(running.promise)
        stops.push(new QueryObserver<T>(queryClient, { queryKey, queryFn: load, retry: false }).subscribe(() => {}))
        expect(load).toHaveBeenCalledTimes(1)
        return { load, answer: () => running.resolve(older) }
      }

      function dropCaches(cached: boolean): Note {
        const noteA = seed()
        if (!cached) queryClient.clear()
        return noteA
      }

      const noteB = note('note-b', 'B', '', 1)
      const noteC = note('note-c', 'C', '', 1, TARGET)

      describe.each([['refresh', true], ['first load', false]] as const)('during a %s', (_label, cached) => {
        it('does not bring a deleted note back', async () => {
          const noteA = dropCaches(cached)
          const list = showList<NoteListResult>(['notes', NOTEBOOK], { notes: [noteA, noteB] }, { notes: [noteB] })
          const books = showList<NotebookListResult>(['notebooks'],
            { notebooks: [notebook(NOTEBOOK, 2), notebook(TARGET, 1)] }, { notebooks: [notebook(NOTEBOOK, 1), notebook(TARGET, 1)] })
          vi.spyOn(notesApi, 'deleteNote').mockResolvedValue(deletion('note-a'))

          expect((await drafts.deleteNote('note-a')).ok).toBe(true)
          list.answer()
          books.answer()
          await settle()

          expect(list.load).toHaveBeenCalledTimes(2)
          expect(listIds(NOTEBOOK)).toEqual(['note-b'])
          expect(counts()).toEqual({ [NOTEBOOK]: 1, [TARGET]: 1 })
        })

        it('keeps a moved note in the target list and out of the source list', async () => {
          const noteA = dropCaches(cached)
          const source = showList<NoteListResult>(['notes', NOTEBOOK], { notes: [noteA, noteB] }, { notes: [noteB] })
          const target = showList<NoteListResult>(['notes', TARGET], { notes: [noteC] }, { notes: [moved(6, 5), noteC] })
          const books = showList<NotebookListResult>(['notebooks'],
            { notebooks: [notebook(NOTEBOOK, 2), notebook(TARGET, 1)] }, { notebooks: [notebook(NOTEBOOK, 1), notebook(TARGET, 2)] })
          vi.spyOn(notesApi, 'moveNote').mockResolvedValue(mutation(moved(6, 5)))

          expect((await drafts.moveNote('note-a', TARGET)).ok).toBe(true)
          for (const request of [source, target, books]) request.answer()
          await settle()

          expect(listIds(NOTEBOOK)).toEqual(['note-b'])
          expect(listIds(TARGET)).toEqual(['note-a', 'note-c'])
          expect(counts()).toEqual({ [NOTEBOOK]: 1, [TARGET]: 2 })
        })

        it('keeps a created note', async () => {
          const noteA = dropCaches(cached)
          const created = note('note-new', 'Mới', '', 1)
          const list = showList<NoteListResult>(['notes', NOTEBOOK], { notes: [noteA, noteB] }, { notes: [created, noteA, noteB] })
          vi.spyOn(notesApi, 'createNote').mockResolvedValue(mutation(created))
          const clientId = drafts.createDraft(NOTEBOOK)!
          drafts.editDraft(clientId, { title: 'Mới' })
          drafts.flush(clientId)
          await settle()
          list.answer()
          await settle()

          expect(listIds(NOTEBOOK)).toEqual(['note-new', 'note-a', 'note-b'])
        })
      })

      it('sends no list request again when none was running and the lists were fresh', async () => {
        seed()
        const load = vi.fn<() => Promise<NoteListResult>>()
        stops.push(new QueryObserver(queryClient, { queryKey: ['notes', NOTEBOOK], queryFn: load, staleTime: Infinity }).subscribe(() => {}))
        vi.spyOn(notesApi, 'deleteNote').mockResolvedValue(deletion('note-a'))
        expect((await drafts.deleteNote('note-a')).ok).toBe(true)
        await settle()
        expect(load).not.toHaveBeenCalled()
        expect(listIds(NOTEBOOK)).toEqual(['note-b'])
      })

      it('keeps a list that is still owed a refresh stale after the edit', async () => {
        seed()
        await queryClient.invalidateQueries({ queryKey: ['notes'], refetchType: 'none' })
        vi.spyOn(notesApi, 'deleteNote').mockResolvedValue(deletion('note-a'))
        expect((await drafts.deleteNote('note-a')).ok).toBe(true)
        expect(listIds(NOTEBOOK)).toEqual(['note-b'])
        expect(queryClient.getQueryState(['notes', NOTEBOOK])?.isInvalidated).toBe(true)
      })

      it('adds a note created while no view is mounted to its list and to the note count, and marks the notebooks stale', async () => {
        seed()
        vi.spyOn(notesApi, 'createNote').mockResolvedValue(mutation(note('note-new', 'Mới', '', 1)))
        const clientId = drafts.createDraft(NOTEBOOK)!
        drafts.editDraft(clientId, { title: 'Mới' })
        drafts.flush(clientId)
        await settle()

        expect(listIds(NOTEBOOK)).toEqual(['note-new', 'note-a', 'note-b'])
        expect(counts()).toEqual({ [NOTEBOOK]: 3, [TARGET]: 1 })
        expect(queryClient.getQueryState(['notebooks'])?.isInvalidated).toBe(true)
      })
    })

    describe('Story 7.3: a move answer that carries a newer content_version', () => {
      /** Another device saved content_version 6 (row 6); the move of this device then made row 7. */
      const theirs = () => moved(7, 6, 'theirs')

      it('keeps the old base of a blocked draft, ends in a conflict and shows the remote text in the target notebook on the saved choice', async () => {
        seed()
        vi.mocked(sync.reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason: 'refused' })
        const update = vi.spyOn(notesApi, 'updateNote').mockRejectedValueOnce(versionConflict(theirs()))
        vi.spyOn(notesApi, 'moveNote').mockResolvedValueOnce(mutation(theirs()))
        drafts.editDraft('note-a', { body: 'mine' })
        drafts.flush('note-a')
        await settle()
        expect(drafts.getDraft('note-a')?.status).toBe('blocked')

        expect((await drafts.moveNote('note-a', TARGET)).ok).toBe(true)
        expect(drafts.getDraft('note-a')).toMatchObject({
          status: 'blocked', title: 'A', body: 'mine', notebookId: TARGET, acknowledgedVersion: 7,
          acknowledgedNote: {
            title: 'A', body: 'original', label: 'A', content_version: 5,
            notebook_id: TARGET, membership_version: 2, row_version: 7,
          },
        })

        drafts.flush('note-a')
        await settle()
        expect(update).toHaveBeenCalledOnce()
        expect(update.mock.calls[0]![1]).toMatchObject({ base_version: 5, body: 'mine' })
        expect(drafts.getDraft('note-a')).toMatchObject({ status: 'conflict', body: 'mine', conflictSnapshot: theirs() })

        expect(await drafts.resolveConflict('note-a', 'saved', 6, 1)).toBe('resolved')
        expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', body: 'theirs', notebookId: TARGET })
        expect(update).toHaveBeenCalledOnce()
      })

      it('keeps the old base of a draft with a running autosave timer', async () => {
        seed()
        const update = vi.spyOn(notesApi, 'updateNote').mockRejectedValueOnce(versionConflict(theirs()))
        vi.spyOn(notesApi, 'moveNote').mockResolvedValueOnce(mutation(theirs()))
        drafts.editDraft('note-a', { body: 'mine' })

        expect((await drafts.moveNote('note-a', TARGET)).ok).toBe(true)
        expect(update).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
        await settle()

        expect(update.mock.calls[0]![1]).toMatchObject({ base_version: 5, body: 'mine' })
        expect(drafts.getDraft('note-a')).toMatchObject({ status: 'conflict', body: 'mine', notebookId: TARGET })
      })

      it('keeps the old base of a draft whose save is in flight and is then refused before it was written', async () => {
        seed()
        const save = deferred<NoteMutationResult>()
        const update = vi.spyOn(notesApi, 'updateNote')
          .mockReturnValueOnce(save.promise)
          .mockRejectedValueOnce(versionConflict(theirs()))
        vi.spyOn(notesApi, 'moveNote').mockResolvedValueOnce(mutation(theirs()))
        drafts.editDraft('note-a', { title: 'Mine', body: 'mine' })
        drafts.flush('note-a')
        await settle()

        expect((await drafts.moveNote('note-a', TARGET)).ok).toBe(true)
        expect(drafts.getDraft('note-a')?.acknowledgedNote).toMatchObject({ body: 'original', content_version: 5, notebook_id: TARGET })

        // The refused command is dropped; the next edit starts a fresh save from the kept base.
        save.reject(new notesApi.NoteApiError('Invalid', 422))
        await settle()
        drafts.editDraft('note-a', { body: 'mine, fixed' })
        await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
        await settle()

        expect(update).toHaveBeenCalledTimes(2)
        expect(update.mock.calls[1]![1]).toMatchObject({ base_version: 5, body: 'mine, fixed' })
        expect(drafts.getDraft('note-a')).toMatchObject({ status: 'conflict', body: 'mine, fixed', conflictSnapshot: theirs() })
      })

      it('shows the title and body of the answer in a clean draft and sends its content_version with the next edit', async () => {
        seed()
        const answer = note('note-a', 'Their title', 'theirs', 7, TARGET, 6, 2)
        const update = vi.spyOn(notesApi, 'updateNote')
          .mockResolvedValueOnce(mutation(note('note-a', 'Their title', 'theirs and mine', 8, TARGET, 7, 2)))
        vi.spyOn(notesApi, 'moveNote').mockResolvedValueOnce(mutation(answer))

        expect((await drafts.moveNote('note-a', TARGET)).ok).toBe(true)
        expect(drafts.getDraft('note-a')).toMatchObject({
          status: 'saved', title: 'Their title', body: 'theirs', notebookId: TARGET, acknowledgedNote: answer,
        })
        expect(drafts.hasUnsavedNotes()).toBe(false)

        drafts.editDraft('note-a', { body: 'theirs and mine' })
        await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
        await settle()
        expect(update).toHaveBeenCalledOnce()
        expect(update.mock.calls[0]![1]).toMatchObject({ base_version: 6, title: 'Their title', body: 'theirs and mine' })
        expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', acknowledgedVersion: 8 })
      })

      it('takes the content_version of a refused save whose snapshot already holds the draft text', async () => {
        seed()
        const same = moved(7, 6, 'same text')
        const update = vi.spyOn(notesApi, 'updateNote')
          .mockRejectedValueOnce(versionConflict(same))
          .mockResolvedValueOnce(mutation(moved(8, 7, 'same text, more')))
        vi.spyOn(notesApi, 'moveNote').mockResolvedValueOnce(mutation(same))
        drafts.editDraft('note-a', { body: 'same text' })
        expect((await drafts.moveNote('note-a', TARGET)).ok).toBe(true)
        await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
        await settle()
        expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', conflictSnapshot: null, notebookId: TARGET })

        drafts.editDraft('note-a', { body: 'same text, more' })
        await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
        await settle()
        expect(update.mock.calls[1]![1]).toMatchObject({ base_version: 6, body: 'same text, more' })
        expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', acknowledgedVersion: 8 })
      })
    })

    describe('Story 7.3: a 409 that arrives after the move answer', () => {
      /** The save was refused at row 6, before the move made row 7. */
      async function refusedAfterMove() {
        seed()
        const save = deferred<NoteMutationResult>()
        const update = vi.spyOn(notesApi, 'updateNote').mockReturnValueOnce(save.promise)
        vi.spyOn(notesApi, 'moveNote').mockResolvedValueOnce(mutation(moved(7, 6, 'theirs')))
        drafts.editDraft('note-a', { body: 'mine' })
        drafts.flush('note-a')
        await settle()
        expect((await drafts.moveNote('note-a', TARGET)).ok).toBe(true)

        save.reject(versionConflict(note('note-a', 'A', 'theirs', 6, NOTEBOOK, 6, 1)))
        await settle()
        expect(drafts.getDraft('note-a')).toMatchObject({
          status: 'conflict', body: 'mine', notebookId: TARGET, acknowledgedVersion: 7,
          conflictSnapshot: {
            body: 'theirs', content_version: 6, notebook_id: TARGET, membership_version: 2, row_version: 7,
          },
        })
        return update
      }

      it('sends exactly one content save at the snapshot content_version for the local choice', async () => {
        const update = await refusedAfterMove()
        update.mockResolvedValueOnce(mutation(moved(8, 7, 'mine')))

        expect(await drafts.resolveConflict('note-a', 'local', 6, 1)).toBe('resolved')
        await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 2)
        await settle()

        expect(update).toHaveBeenCalledTimes(2)
        expect(update.mock.calls[1]![1]).toMatchObject({ base_version: 6, body: 'mine' })
        expect(drafts.getDraft('note-a')).toMatchObject({
          status: 'saved', body: 'mine', notebookId: TARGET, conflictSnapshot: null, acknowledgedVersion: 8,
        })
      })

      it('sends no content save for the saved choice and stays in the target notebook', async () => {
        const update = await refusedAfterMove()

        expect(await drafts.resolveConflict('note-a', 'saved', 6, 1)).toBe('resolved')
        await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 2)
        await settle()

        expect(update).toHaveBeenCalledOnce()
        expect(drafts.getDraft('note-a')).toMatchObject({
          status: 'saved', body: 'theirs', notebookId: TARGET, conflictSnapshot: null, acknowledgedVersion: 7,
          acknowledgedNote: { content_version: 6, membership_version: 2, notebook_id: TARGET },
        })
      })

      it('opens a new conflict when the note changed again on the server after the snapshot', async () => {
        const update = await refusedAfterMove()
        const newer = moved(8, 7, 'theirs again')
        update.mockRejectedValueOnce(versionConflict(newer))

        expect(await drafts.resolveConflict('note-a', 'local', 6, 1)).toBe('conflict')

        expect(update).toHaveBeenCalledTimes(2)
        expect(drafts.getDraft('note-a')).toMatchObject({
          status: 'conflict', body: 'mine', notebookId: TARGET, conflictSnapshot: newer,
        })
        expect(await drafts.resolveConflict('note-a', 'saved', 7, 1)).toBe('resolved')
        expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', body: 'theirs again', notebookId: TARGET })
      })
    })

    it.each([
      ['a stale membership version', () => versionConflictOn(note('note-a', 'A', 'original', 6, 'notebook-3', 5, 2), 'membership'), 'conflict'],
      ['an unknown or foreign target notebook', () => new notesApi.NoteApiError('Notebook not found', 404), 'not_found'],
      ['a closed write fence', () => new notesApi.NoteApiError('Locked', 423, { message: 'Locked', code: 'write_fence_active' }), 'blocked'],
      ['a stale data epoch', () => new notesApi.NoteApiError('Epoch', 409, { message: 'Epoch', code: 'stale_data_epoch' }), 'stale_context'],
      ['an unknown outcome', () => new TypeError('Failed to fetch'), 'unknown'],
      ['a server failure', () => new notesApi.NoteApiError('Server Error', 500), 'unknown'],
    ] as const)('keeps the note, its notebook and its draft and never reports success after %s', async (_label, error, reason) => {
      seed()
      vi.spyOn(notesApi, 'moveNote').mockRejectedValueOnce(error())
      drafts.editDraft('note-a', { body: 'unsaved' })

      const outcome = await drafts.moveNote('note-a', TARGET)

      expect(outcome.ok).toBe(false)
      expect(outcome).toMatchObject({ reason })
      expect(drafts.getDraft('note-a')).toMatchObject({
        notebookId: NOTEBOOK, body: 'unsaved', acknowledgedVersion: 5, status: 'dirty',
      })
      expect(drafts.getDraft('note-a')?.acknowledgedNote?.notebook_id).toBe(NOTEBOOK)
      expect(listIds(NOTEBOOK)).toEqual(['note-a', 'note-b'])
      expect(listIds(TARGET)).toEqual(['note-c'])
      expect(counts()).toEqual({ [NOTEBOOK]: 2, [TARGET]: 1 })
    })

    it('never reports a move whose acknowledgement names another notebook or note as success', async () => {
      seed()
      vi.spyOn(notesApi, 'moveNote').mockResolvedValueOnce(mutation(note('note-a', 'A', 'original', 6, 'notebook-3', 5, 2)))

      const outcome = await drafts.moveNote('note-a', TARGET)

      expect(outcome).toMatchObject({ ok: false, reason: 'unknown' })
      expect(drafts.getDraft('note-a')?.notebookId).toBe(NOTEBOOK)
      expect(listIds(NOTEBOOK)).toEqual(['note-a', 'note-b'])
    })

    it('refuses a move of a brand-new note that the server has not created', async () => {
      const move = vi.spyOn(notesApi, 'moveNote')
      const clientId = drafts.createDraft(NOTEBOOK)!

      expect(await drafts.moveNote(clientId, TARGET)).toMatchObject({ ok: false, reason: 'unavailable' })
      expect(move).not.toHaveBeenCalled()
    })

    it('cancels the pending save, sends the acknowledged versions and drops the draft and caches only after the delete is acknowledged', async () => {
      seed()
      const update = vi.spyOn(notesApi, 'updateNote')
      const response = deferred<NoteDeletionResult>()
      const remove = vi.spyOn(notesApi, 'deleteNote').mockReturnValueOnce(response.promise)

      drafts.editDraft('note-a', { body: 'draft that will be lost' })
      const outcome = drafts.deleteNote('note-a')
      await settle()

      expect(remove).toHaveBeenCalledWith('note-a', {
        command_id: 'command-1', data_epoch: 4, base_content_version: 5, base_membership_version: 1,
      })
      // Not acknowledged yet: the note, its draft and the caches are all still there.
      expect(drafts.getDraft('note-a')).toMatchObject({ body: 'draft that will be lost' })
      expect(listIds(NOTEBOOK)).toEqual(['note-a', 'note-b'])
      expect(counts()).toEqual({ [NOTEBOOK]: 2, [TARGET]: 1 })

      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 2)
      await settle()
      expect(update).not.toHaveBeenCalled()

      response.resolve(deletion('note-a'))
      expect(await outcome).toEqual({ ok: true, deletedNoteId: 'note-a', notebookId: NOTEBOOK })
      expect(drafts.getDraft('note-a')).toBeUndefined()
      expect(Object.values(drafts.drafts).some((record) => record.noteId === 'note-a')).toBe(false)
      expect(listIds(NOTEBOOK)).toEqual(['note-b'])
      expect(counts()).toEqual({ [NOTEBOOK]: 1, [TARGET]: 1 })
      expect(drafts.hasUnsavedNotes()).toBe(false)

      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 2)
      await settle()
      expect(update).not.toHaveBeenCalled()
    })

    it('waits for an in-flight save to settle and then sends the versions it acknowledged', async () => {
      seed()
      const save = deferred<NoteMutationResult>()
      const update = vi.spyOn(notesApi, 'updateNote').mockReturnValueOnce(save.promise)
      const remove = vi.spyOn(notesApi, 'deleteNote').mockResolvedValueOnce(deletion('note-a'))

      drafts.editDraft('note-a', { body: 'in flight' })
      drafts.flush('note-a')
      await settle()
      expect(update).toHaveBeenCalledOnce()

      const outcome = drafts.deleteNote('note-a')
      await settle()
      expect(remove).not.toHaveBeenCalled()

      save.resolve(mutation(note('note-a', 'A', 'in flight', 6)))
      expect(await outcome).toMatchObject({ ok: true })
      expect(remove).toHaveBeenCalledWith('note-a', expect.objectContaining({ base_content_version: 6, base_membership_version: 1 }))
      expect(drafts.getDraft('note-a')).toBeUndefined()
      expect(update).toHaveBeenCalledOnce()
    })

    it('waits for an in-flight move and sends its membership_version', async () => {
      seed()
      const move = deferred<NoteMutationResult>()
      vi.spyOn(notesApi, 'moveNote').mockReturnValueOnce(move.promise)
      const remove = vi.spyOn(notesApi, 'deleteNote').mockResolvedValueOnce(deletion('note-a', TARGET))

      const moving = drafts.moveNote('note-a', TARGET)
      await settle()
      const deleting = drafts.deleteNote('note-a')
      await settle()
      expect(remove).not.toHaveBeenCalled()

      move.resolve(mutation(moved(6, 5)))
      expect((await moving).ok).toBe(true)
      expect(await deleting).toEqual({ ok: true, deletedNoteId: 'note-a', notebookId: TARGET })
      expect(remove).toHaveBeenCalledWith('note-a', expect.objectContaining({ base_content_version: 5, base_membership_version: 2 }))
      expect(listIds(TARGET)).toEqual(['note-c'])
      expect(counts()).toEqual({ [NOTEBOOK]: 1, [TARGET]: 1 })
    })

    it.each([
      ['a stale version', () => versionConflictOn(note('note-a', 'A', 'changed elsewhere', 6, NOTEBOOK, 6, 1), 'row'), 'conflict'],
      ['a note deleted elsewhere', () => new notesApi.NoteApiError('Note not found', 404), 'not_found'],
      ['a closed write fence', () => new notesApi.NoteApiError('Locked', 423, { message: 'Locked', code: 'write_fence_active' }), 'blocked'],
      ['an unknown outcome', () => new TypeError('Failed to fetch'), 'unknown'],
    ] as const)('keeps the note, its draft and the caches after %s and resumes the autosave', async (_label, error, reason) => {
      seed()
      vi.spyOn(notesApi, 'deleteNote').mockRejectedValueOnce(error())
      const update = vi.spyOn(notesApi, 'updateNote').mockResolvedValueOnce(mutation(note('note-a', 'A', 'kept draft', 6)))
      drafts.editDraft('note-a', { body: 'kept draft' })

      const outcome = await drafts.deleteNote('note-a')

      expect(outcome).toMatchObject({ ok: false, reason })
      expect(drafts.getDraft('note-a')).toMatchObject({ noteId: 'note-a', notebookId: NOTEBOOK, body: 'kept draft', status: 'dirty' })
      expect(listIds(NOTEBOOK)).toEqual(['note-a', 'note-b'])
      expect(counts()).toEqual({ [NOTEBOOK]: 2, [TARGET]: 1 })

      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      expect(update).toHaveBeenCalledOnce()
    })

    it('never reports a delete as done when its acknowledgement belongs to another session', async () => {
      seed()
      const response = deferred<NoteDeletionResult>()
      vi.spyOn(notesApi, 'deleteNote').mockReturnValueOnce(response.promise)

      const outcome = drafts.deleteNote('note-a')
      await settle()
      auth.generation = 4
      response.resolve(deletion('note-a'))

      expect(await outcome).toMatchObject({ ok: false, reason: 'stale_context' })
      expect(listIds(NOTEBOOK)).toEqual(['note-a', 'note-b'])
      expect(counts()).toEqual({ [NOTEBOOK]: 2, [TARGET]: 1 })
    })
  })

  describe('Story 4.5: whole-note conflict and resolution', () => {
    /** Server version of note-a after another device saved it: content_version 7, row_version 8. */
    const theirs = note('note-a', 'Their title', 'their body', 8, NOTEBOOK, 7)

    async function openConflict(update = vi.spyOn(notesApi, 'updateNote')) {
      update.mockRejectedValueOnce(versionConflict(theirs))
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { body: 'mine' })
      drafts.flush('note-a')
      await settle()
      return update
    }

    it('keeps the local draft and the saved snapshot with its content_version, stops retry and never marks the note saved', async () => {
      const update = await openConflict()

      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'conflict',
        title: 'A',
        body: 'mine',
        clientRevision: 1,
        acknowledgedClientRevision: 0,
        acknowledgedVersion: 5,
        conflictSnapshot: theirs,
        pendingCommand: null,
        error: { kind: 'conflict' },
      })
      expect(drafts.getDraft('note-a')?.conflictSnapshot?.content_version).toBe(7)
      expect(drafts.getDraft('note-a')?.acknowledgedNote?.body).toBe('original')
      expect(drafts.hasUnsavedNotes()).toBe(true)

      // An edit during the conflict stays in the draft and never resolves it.
      drafts.editDraft('note-a', { title: 'A2', body: 'mine, still typing' })
      drafts.flushAll()
      await drafts.save('note-a')
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 3)
      await settle()
      expect(update).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'conflict',
        title: 'A2',
        body: 'mine, still typing',
        clientRevision: 2,
        acknowledgedClientRevision: 0,
        conflictSnapshot: theirs,
      })
      expect(sync.recordMutationAck).not.toHaveBeenCalled()
    })

    it('converges to saved without a conflict when the saved snapshot equals the draft', async () => {
      const same = note('note-a', 'Same', 'same body', 9, NOTEBOOK, 8)
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockRejectedValueOnce(versionConflict(same))
        .mockResolvedValueOnce(mutation(note('note-a', 'Same', 'same body, more', 10, NOTEBOOK, 9)))
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { title: 'Same', body: 'same body' })
      drafts.flush('note-a')
      await settle()

      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'saved',
        title: 'Same',
        body: 'same body',
        conflictSnapshot: null,
        error: null,
        acknowledgedVersion: 9,
        acknowledgedClientRevision: 1,
      })
      expect(drafts.hasUnsavedNotes()).toBe(false)

      drafts.editDraft('note-a', { body: 'same body, more' })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      expect(update).toHaveBeenCalledTimes(2)
      expect(update.mock.calls[1]![1]).toMatchObject({ base_version: 8, body: 'same body, more' })
    })

    it('converges the sent revision and saves newer edits from the snapshot when the snapshot equals what was sent', async () => {
      const first = deferred<NoteMutationResult>()
      const sent = note('note-a', 'A', 'sent', 9, NOTEBOOK, 8)
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'sent and more', 10, NOTEBOOK, 9)))
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { body: 'sent' })
      drafts.flush('note-a')
      await settle()
      drafts.editDraft('note-a', { body: 'sent and more' })

      first.reject(versionConflict(sent))
      await settle()
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'dirty', conflictSnapshot: null, acknowledgedVersion: 9, acknowledgedClientRevision: 1,
      })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()

      expect(update).toHaveBeenCalledTimes(2)
      expect(update.mock.calls[1]![1]).toEqual({
        command_id: 'command-2', data_epoch: 4, base_version: 8, title: 'A', body: 'sent and more',
      })
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', conflictSnapshot: null, acknowledgedClientRevision: 2 })
    })

    it('choosing the saved version replaces the draft with the snapshot and marks it saved with no request', async () => {
      const update = await openConflict()

      expect(await drafts.resolveConflict('note-a', 'saved', 7, 1)).toBe('resolved')

      expect(update).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'saved',
        title: 'Their title',
        body: 'their body',
        conflictSnapshot: null,
        pendingCommand: null,
        error: null,
        acknowledgedVersion: 8,
        acknowledgedNote: theirs,
        acknowledgedClientRevision: 1,
      })
      expect(drafts.hasUnsavedNotes()).toBe(false)
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 2)
      await settle()
      expect(update).toHaveBeenCalledOnce()
    })

    it('choosing the local version sends exactly one content save of the whole draft at the snapshot content_version', async () => {
      const update = await openConflict()
      update.mockResolvedValueOnce(mutation(note('note-a', 'A', 'mine', 9, NOTEBOOK, 8)))

      expect(await drafts.resolveConflict('note-a', 'local', 7, 1)).toBe('resolved')

      expect(update).toHaveBeenCalledTimes(2)
      expect(update.mock.calls[1]).toEqual(['note-a', {
        command_id: 'command-2', data_epoch: 4, base_version: 7, title: 'A', body: 'mine',
      }])
      expect(sync.recordMutationAck).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'saved',
        title: 'A',
        body: 'mine',
        conflictSnapshot: null,
        pendingCommand: null,
        acknowledgedVersion: 9,
        acknowledgedClientRevision: 1,
      })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 2)
      await settle()
      expect(update).toHaveBeenCalledTimes(2)
    })

    it('shows a new conflict with the newer snapshot when the server changed again after the local choice', async () => {
      const newer = note('note-a', 'Third', 'third device', 10, NOTEBOOK, 9)
      const update = await openConflict()
      update.mockRejectedValueOnce(versionConflict(newer))
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'mine', 11, NOTEBOOK, 10)))

      expect(await drafts.resolveConflict('note-a', 'local', 7, 1)).toBe('conflict')
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'conflict',
        title: 'A',
        body: 'mine',
        conflictSnapshot: newer,
        pendingCommand: null,
        acknowledgedVersion: 5,
        acknowledgedClientRevision: 0,
      })

      // The binding to the old snapshot is stale now and sends nothing.
      expect(await drafts.resolveConflict('note-a', 'local', 7, 1)).toBe('cancelled')
      expect(update).toHaveBeenCalledTimes(2)

      expect(await drafts.resolveConflict('note-a', 'local', 9, 1)).toBe('resolved')
      expect(update).toHaveBeenCalledTimes(3)
      expect(update.mock.calls[2]![1]).toMatchObject({ base_version: 9, title: 'A', body: 'mine' })
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', acknowledgedVersion: 11 })
    })

    it('cancels a resolution with a stale content_version or client revision and sends nothing', async () => {
      const update = await openConflict()

      expect(await drafts.resolveConflict('note-a', 'local', 6, 1)).toBe('cancelled')
      expect(await drafts.resolveConflict('note-a', 'saved', 8, 1)).toBe('cancelled')
      expect(await drafts.resolveConflict('note-a', 'local', 7, 0)).toBe('cancelled')

      // An edit after the dialog opened changes the draft the choice was made on.
      drafts.editDraft('note-a', { body: 'mine, edited' })
      expect(await drafts.resolveConflict('note-a', 'local', 7, 1)).toBe('cancelled')
      expect(await drafts.resolveConflict('note-a', 'saved', 7, 1)).toBe('cancelled')

      expect(update).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'conflict',
        body: 'mine, edited',
        clientRevision: 2,
        conflictSnapshot: theirs,
        pendingCommand: null,
        error: { kind: 'conflict' },
      })

      // Invalid input never acts.
      expect(await drafts.resolveConflict('note-a', 'merge' as never, 7, 2)).toBe('unavailable')
      expect(await drafts.resolveConflict('note-a', 'local', -1, 2)).toBe('unavailable')
      expect(await drafts.resolveConflict('note-missing', 'local', 7, 2)).toBe('unavailable')
      expect(update).toHaveBeenCalledOnce()

      // The binding of the current draft revision still resolves.
      update.mockResolvedValueOnce(mutation(note('note-a', 'A', 'mine, edited', 9, NOTEBOOK, 8)))
      expect(await drafts.resolveConflict('note-a', 'local', 7, 2)).toBe('resolved')
      expect(update.mock.calls[1]![1]).toMatchObject({ base_version: 7, body: 'mine, edited' })
    })

    it('replays the identical frozen command after an unknown outcome before any newer save', async () => {
      const update = await openConflict()
      update
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'mine', 9, NOTEBOOK, 8)))
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'mine, newer', 10, NOTEBOOK, 9)))

      expect(await drafts.resolveConflict('note-a', 'local', 7, 1)).toBe('pending')
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'error',
        error: { kind: 'network' },
        pendingCommand: { kind: 'update', revision: 1, resolution: { choice: 'local', expectedContentVersion: 7, expectedClientRevision: 1 } },
      })

      // Only the identical binding may act while the choice is unacknowledged.
      expect(await drafts.resolveConflict('note-a', 'saved', 7, 1)).toBe('unavailable')
      expect(drafts.getDraft('note-a')?.body).toBe('mine')

      drafts.editDraft('note-a', { body: 'mine, newer' })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()

      expect(update).toHaveBeenCalledTimes(4)
      const [, choiceCall, replayCall, newerCall] = update.mock.calls
      expect(replayCall).toEqual(choiceCall)
      expect(replayCall![1]).toEqual({ command_id: 'command-2', data_epoch: 4, base_version: 7, title: 'A', body: 'mine' })
      expect(newerCall![1]).toEqual({ command_id: 'command-3', data_epoch: 4, base_version: 8, title: 'A', body: 'mine, newer' })
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', conflictSnapshot: null, acknowledgedVersion: 10 })
      expect(await drafts.resolveConflict('note-a', 'local', 7, 1)).toBe('unavailable')
    })

    it('replays the identical frozen command when the same binding is chosen again after an unknown outcome', async () => {
      const update = await openConflict()
      update
        .mockRejectedValueOnce(new notesApi.NoteApiError('Server error', 503))
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'mine', 9, NOTEBOOK, 8)))

      expect(await drafts.resolveConflict('note-a', 'local', 7, 1)).toBe('pending')
      expect(await drafts.resolveConflict('note-a', 'local', 7, 1)).toBe('resolved')

      expect(update).toHaveBeenCalledTimes(3)
      expect(update.mock.calls[2]).toEqual(update.mock.calls[1])
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', conflictSnapshot: null })
    })

    it('keeps the conflict open when the local choice is refused as invalid', async () => {
      const update = await openConflict()
      update.mockRejectedValueOnce(new notesApi.NoteApiError('Dữ liệu không hợp lệ.', 422, undefined, {
        message: 'Dữ liệu không hợp lệ.', errors: { title: ['Tiêu đề quá dài.'] },
      }))

      expect(await drafts.resolveConflict('note-a', 'local', 7, 1)).toBe('failed')
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'conflict', body: 'mine', conflictSnapshot: theirs, pendingCommand: null, error: { kind: 'validation' },
      })

      expect(await drafts.resolveConflict('note-a', 'saved', 7, 1)).toBe('resolved')
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', body: 'their body' })
    })

    describe('a move acknowledged during the conflict (R1-F-1)', () => {
      const TARGET = 'notebook-2'
      /** The moved note: same content as the snapshot (content_version 7), higher row_version, new membership. */
      const theirsMoved = note('note-a', 'Their title', 'their body', 9, TARGET, 7, 2)

      async function openConflictThenMove() {
        drafts.setQueryClient(new QueryClient())
        const update = await openConflict()
        const move = vi.spyOn(notesApi, 'moveNote').mockResolvedValueOnce(mutation(theirsMoved))
        expect(await drafts.moveNote('note-a', TARGET)).toEqual({ ok: true, note: theirsMoved })
        expect(move).toHaveBeenCalledOnce()
        expect(drafts.getDraft('note-a')).toMatchObject({
          status: 'conflict',
          body: 'mine',
          notebookId: TARGET,
          acknowledgedVersion: 9,
          conflictSnapshot: theirsMoved,
        })
        return update
      }

      it('choosing the saved version still resolves and lands in the new notebook with no request', async () => {
        const update = await openConflictThenMove()

        expect(await drafts.resolveConflict('note-a', 'saved', 7, 1)).toBe('resolved')

        expect(update).toHaveBeenCalledOnce()
        expect(drafts.getDraft('note-a')).toMatchObject({
          status: 'saved',
          title: 'Their title',
          body: 'their body',
          notebookId: TARGET,
          conflictSnapshot: null,
          pendingCommand: null,
          acknowledgedVersion: 9,
          acknowledgedNote: theirsMoved,
        })
      })

      it('choosing the local version still sends exactly one content save at the snapshot content_version', async () => {
        const update = await openConflictThenMove()
        update.mockResolvedValueOnce(mutation(note('note-a', 'A', 'mine', 10, TARGET, 8, 2)))

        expect(await drafts.resolveConflict('note-a', 'local', 7, 1)).toBe('resolved')

        expect(update).toHaveBeenCalledTimes(2)
        expect(update.mock.calls[1]).toEqual(['note-a', {
          command_id: 'command-3', data_epoch: 4, base_version: 7, title: 'A', body: 'mine',
        }])
        expect(drafts.getDraft('note-a')).toMatchObject({
          status: 'saved', body: 'mine', notebookId: TARGET, conflictSnapshot: null, acknowledgedVersion: 10,
        })
      })

      it('keeps a snapshot newer than the move and still cancels a stale binding', async () => {
        drafts.setQueryClient(new QueryClient())
        const update = await openConflict()
        // The move acknowledgement is older than the conflict snapshot: the snapshot stays.
        vi.spyOn(notesApi, 'moveNote').mockResolvedValueOnce(mutation(note('note-a', 'A', 'original', 6, TARGET, 5, 2)))
        expect((await drafts.moveNote('note-a', TARGET)).ok).toBe(true)
        expect(drafts.getDraft('note-a')).toMatchObject({ status: 'conflict', conflictSnapshot: theirs })

        expect(await drafts.resolveConflict('note-a', 'local', 6, 1)).toBe('cancelled')
        expect(update).toHaveBeenCalledOnce()
        expect(await drafts.resolveConflict('note-a', 'saved', 7, 1)).toBe('resolved')
        expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', body: 'their body', acknowledgedVersion: 8 })
      })
    })
  })

  describe('Story 4.5: remote delete', () => {
    const notFound = () => new notesApi.NoteApiError('Note not found', 404)

    it('marks a draft remote-deleted on a 404 content save, keeps its text and never sends a create, update or retry again', async () => {
      const create = vi.spyOn(notesApi, 'createNote')
      const update = vi.spyOn(notesApi, 'updateNote').mockImplementation((id) =>
        id === 'note-a' ? Promise.reject(notFound()) : Promise.resolve(mutation(note('note-b', 'B', 'b1', 2))))
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.hydrate(note('note-b', 'B', 'b0', 1))
      drafts.editDraft('note-a', { title: 'A typed', body: 'typed after delete' })
      drafts.editDraft('note-b', { body: 'b1' })
      drafts.flushAll()
      await settle()

      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'remote_deleted',
        title: 'A typed',
        body: 'typed after delete',
        pendingCommand: null,
        conflictSnapshot: null,
        error: { kind: 'not_found' },
      })
      // Another note's save is unaffected.
      expect(drafts.getDraft('note-b')).toMatchObject({ status: 'saved', body: 'b1', acknowledgedVersion: 2 })
      expect(drafts.hasUnsavedNotes()).toBe(true)

      // The draft is read-only and every write path stays closed.
      drafts.editDraft('note-a', { body: 'more' })
      expect(drafts.getDraft('note-a')).toMatchObject({ body: 'typed after delete', clientRevision: 1 })
      drafts.flush('note-a')
      drafts.flushAll()
      await drafts.save('note-a')
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 3)
      await settle()
      expect(await drafts.resolveConflict('note-a', 'local', 5, 1)).toBe('unavailable')
      expect(await drafts.moveNote('note-a', 'notebook-2')).toMatchObject({ ok: false, reason: 'unavailable' })
      expect(await drafts.deleteNote('note-a')).toMatchObject({ ok: false, reason: 'unavailable' })
      // A refetch that still lists the note (a stale cache) never revives the draft.
      drafts.hydrateList([note('note-a', 'A', 'original', 5)])
      drafts.flushAll()
      await settle()

      expect(update.mock.calls.filter(([id]) => id === 'note-a')).toHaveLength(1)
      expect(create).not.toHaveBeenCalled()
      expect(drafts.getDraft('note-a')?.status).toBe('remote_deleted')
    })

    it('lets the save decide about an unsaved draft and drops a clean one when a list refetch no longer holds the note', async () => {
      const response = deferred<NoteMutationResult>()
      const update = vi.spyOn(notesApi, 'updateNote').mockImplementation((id) => {
        if (id === 'note-saving') return response.promise
        if (id === 'note-dirty') return Promise.reject(notFound())
        return Promise.reject(versionConflict(note('note-conflict', 'X', 'remote', 9)))
      })
      for (const id of ['note-clean', 'note-dirty', 'note-saving', 'note-conflict', 'note-kept']) {
        drafts.hydrate(note(id, id, 'original', 1))
      }
      drafts.hydrate(note('note-other', 'O', 'other notebook', 1, 'notebook-2'))
      drafts.editDraft('note-conflict', { body: 'conflicted' })
      drafts.flush('note-conflict')
      drafts.editDraft('note-saving', { body: 'in flight' })
      drafts.flush('note-saving')
      await settle()
      drafts.editDraft('note-dirty', { body: 'typing' })
      drafts.editDraft('note-other', { body: 'other typing' })
      expect(drafts.getDraft('note-conflict')?.status).toBe('conflict')

      drafts.hydrateList([note('note-kept', 'note-kept', 'original', 1)], { notebookId: NOTEBOOK, fence: drafts.listFence() })

      expect(drafts.getDraft('note-clean')).toBeUndefined()
      // Absence from the list concludes nothing: each draft keeps its state, its text and its running save or timer.
      expect(drafts.getDraft('note-dirty')).toMatchObject({ status: 'dirty', body: 'typing' })
      expect(drafts.getDraft('note-saving')).toMatchObject({ status: 'saving', body: 'in flight' })
      expect(drafts.getDraft('note-conflict')).toMatchObject({ status: 'conflict', body: 'conflicted', conflictSnapshot: { body: 'remote' } })
      expect(drafts.getDraft('note-kept')).toMatchObject({ status: 'saved' })
      // A draft of another notebook is not judged by this list.
      expect(drafts.getDraft('note-other')).toMatchObject({ status: 'dirty', body: 'other typing' })

      // The server decides: a 200 saves the draft and a 404 marks it remote-deleted. Each save is sent once.
      response.resolve(mutation(note('note-saving', 'note-saving', 'in flight', 2)))
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 3)
      await settle()
      expect(drafts.getDraft('note-saving')?.status).toBe('saved')
      expect(drafts.getDraft('note-dirty')).toMatchObject({ status: 'remote_deleted', body: 'typing' })
      expect(update.mock.calls.map(([id]) => id).sort()).toEqual(['note-conflict', 'note-dirty', 'note-other', 'note-saving'])
    })

    it('leaves every draft alone for a list without the notebook binding or for another notebook', () => {
      drafts.hydrate(note('note-a', 'A', 'original', 1))
      drafts.editDraft('note-a', { body: 'typing' })
      drafts.hydrate(note('note-b', 'B', 'original', 1))

      drafts.hydrateList([])
      drafts.hydrateList([note('note-x', 'X', '', 1, 'notebook-2')], { notebookId: NOTEBOOK, fence: drafts.listFence() })
      drafts.hydrateList([], { notebookId: '', fence: drafts.listFence() })
      drafts.hydrateList([], { notebookId: NOTEBOOK, fence: -1 })

      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'dirty', body: 'typing' })
      expect(drafts.getDraft('note-b')).toMatchObject({ status: 'saved' })
    })

    it('never judges a note whose create was acknowledged after the list fetch started', async () => {
      vi.spyOn(notesApi, 'createNote').mockResolvedValueOnce(mutation(note('note-new', 'New', '', 1)))
      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { title: 'New' })
      const fenceBeforeCreate = drafts.listFence()
      drafts.flush(clientId)
      await settle()
      expect(drafts.getDraft('note-new')).toMatchObject({ status: 'saved', noteId: 'note-new' })

      // A list fetched before the create cannot hold the note yet.
      drafts.hydrateList([], { notebookId: NOTEBOOK, fence: fenceBeforeCreate })
      expect(drafts.getDraft('note-new')).toMatchObject({ status: 'saved' })

      // A list fetched after the create that lacks it means the note is gone; the clean draft is dropped.
      drafts.hydrateList([], { notebookId: NOTEBOOK, fence: drafts.listFence() })
      expect(drafts.getDraft('note-new')).toBeUndefined()
      expect(drafts.getDraft(clientId)).toBeUndefined()
    })

    it('discards a remote-deleted draft only on request and removes its stale list row', async () => {
      const queryClient = new QueryClient()
      drafts.setQueryClient(queryClient)
      vi.spyOn(notesApi, 'updateNote').mockRejectedValueOnce(notFound())
      const noteA = note('note-a', 'A', 'original', 5)
      queryClient.setQueryData<NoteListResult>(['notes', NOTEBOOK], { notes: [noteA, note('note-b', 'B', '', 1)] })
      drafts.hydrate(noteA)
      drafts.hydrate(note('note-b', 'B', '', 1))

      expect(drafts.discardRemoteDeleted('note-b')).toBe(false)
      drafts.editDraft('note-a', { body: 'typed' })
      drafts.flush('note-a')
      await settle()
      expect(drafts.getDraft('note-a')?.status).toBe('remote_deleted')

      expect(drafts.discardRemoteDeleted('note-a')).toBe(true)
      expect(drafts.getDraft('note-a')).toBeUndefined()
      expect(queryClient.getQueryData<NoteListResult>(['notes', NOTEBOOK])?.notes.map((n) => n.id)).toEqual(['note-b'])
      expect(drafts.getDraft('note-b')).toMatchObject({ status: 'saved' })
      expect(drafts.hasUnsavedNotes()).toBe(false)
    })

    it('clears remote-deleted drafts on logout', async () => {
      vi.spyOn(notesApi, 'updateNote').mockRejectedValueOnce(notFound())
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { body: 'typed' })
      drafts.flush('note-a')
      await settle()
      expect(drafts.getDraft('note-a')?.status).toBe('remote_deleted')
      expect(drafts.hasUnsavedNotes()).toBe(true)

      drafts.reset('logout')

      expect(Object.keys(drafts.drafts)).toHaveLength(0)
      expect(drafts.hasUnsavedNotes()).toBe(false)
    })
  })

  describe('Story 7.4: a note moved or deleted elsewhere keeps its unsaved draft', () => {
    const TARGET = 'notebook-2'
    const notFound = () => new notesApi.NoteApiError('Note not found', 404)
    const base = note('note-a', 'A', 'original', 5)
    /** Another device moved the note; its text did not change. */
    const moved = note('note-a', 'A', 'original', 6, TARGET, 5, 2)
    /** Another device changed the text and moved the note. */
    const movedAndEdited = note('note-a', 'Their title', 'their body', 8, TARGET, 6, 2)

    let queryClient: QueryClient

    beforeEach(() => {
      queryClient = new QueryClient()
      drafts.setQueryClient(queryClient)
    })

    const listOf = (notebookId: string, notes: Note[]) =>
      drafts.hydrateList(notes, { notebookId, fence: drafts.listFence() })

    async function blockedDraft() {
      vi.mocked(sync.reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason: 'offline' })
      drafts.hydrate(base)
      drafts.editDraft('note-a', { body: 'mine' })
      drafts.flush('note-a')
      await settle()
      expect(drafts.getDraft('note-a')?.status).toBe('blocked')
    }

    async function conflictDraft(snapshot: Note) {
      const update = vi.spyOn(notesApi, 'updateNote').mockRejectedValueOnce(versionConflict(snapshot))
      drafts.hydrate(base)
      drafts.editDraft('note-a', { body: 'mine' })
      drafts.flush('note-a')
      await settle()
      expect(drafts.getDraft('note-a')?.status).toBe('conflict')
      return update
    }

    it('sends one save for a blocked draft missing from a fresh list; a 404 marks it remote-deleted and nothing is sent afterwards', async () => {
      const create = vi.spyOn(notesApi, 'createNote')
      const update = vi.spyOn(notesApi, 'updateNote').mockRejectedValue(notFound())
      await blockedDraft()
      expect(update).not.toHaveBeenCalled()

      listOf(NOTEBOOK, [])
      expect(drafts.getDraft('note-a')?.status).not.toBe('remote_deleted')
      await settle()

      expect(update).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'remote_deleted', title: 'A', body: 'mine', pendingCommand: null, error: { kind: 'not_found' },
      })

      listOf(NOTEBOOK, [])
      drafts.flushAll()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 3)
      await settle()
      expect(update).toHaveBeenCalledOnce()
      expect(create).not.toHaveBeenCalled()
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'remote_deleted', body: 'mine' })
    })

    it('saves a blocked draft missing from the list in the notebook the answer names and moves its list row there', async () => {
      const saved = note('note-a', 'A', 'mine', 7, TARGET, 6, 2)
      const update = vi.spyOn(notesApi, 'updateNote').mockResolvedValueOnce(mutation(saved))
      queryClient.setQueryData<NoteListResult>(['notes', NOTEBOOK], { notes: [base] })
      queryClient.setQueryData<NoteListResult>(['notes', TARGET], { notes: [] })
      await blockedDraft()
      const fenceBeforeSave = drafts.listFence()

      listOf(NOTEBOOK, [])
      await settle()

      expect(update).toHaveBeenCalledOnce()
      expect(update).toHaveBeenLastCalledWith('note-a', expect.objectContaining({ base_version: 5, body: 'mine' }))
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'saved', body: 'mine', notebookId: TARGET, acknowledgedVersion: 7, acknowledgedNote: saved,
      })
      expect(queryClient.getQueryData<NoteListResult>(['notes', NOTEBOOK])?.notes).toEqual([])
      expect(queryClient.getQueryData<NoteListResult>(['notes', TARGET])?.notes).toEqual([saved])

      // A list of the target notebook requested before the answer proves nothing about the note.
      drafts.hydrateList([], { notebookId: TARGET, fence: fenceBeforeSave })
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', notebookId: TARGET })
    })

    it.each(['local', 'saved'] as const)('keeps a conflict whose snapshot names another notebook there and settles it by the %s choice', async (choice) => {
      const update = await conflictDraft(movedAndEdited)
      const expected = {
        status: 'conflict', body: 'mine', notebookId: TARGET, conflictSnapshot: movedAndEdited,
        acknowledgedNote: { content_version: 5, membership_version: 2, row_version: 8, body: 'original' },
      }
      expect(drafts.getDraft('note-a')).toMatchObject(expected)

      listOf(NOTEBOOK, [])
      listOf(TARGET, [])
      await settle()
      expect(drafts.getDraft('note-a')).toMatchObject(expected)
      expect(update).toHaveBeenCalledOnce()

      update.mockResolvedValueOnce(mutation(note('note-a', 'A', 'mine', 9, TARGET, 7, 2)))
      expect(await drafts.resolveConflict('note-a', choice, 6, 1)).toBe('resolved')
      // Only the local choice sends a save, on top of the snapshot the owner saw.
      expect(update.mock.calls.slice(1).map(([, request]) => [request.base_version, request.body]))
        .toEqual(choice === 'local' ? [[6, 'mine']] : [])
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'saved', notebookId: TARGET, conflictSnapshot: null, body: choice === 'local' ? 'mine' : 'their body',
      })
    })

    it('does not move a conflict to a notebook its snapshot already left', async () => {
      const back = note('note-a', 'Their title', 'their body', 9, NOTEBOOK, 6, 3)
      await conflictDraft(back)
      listOf(TARGET, [movedAndEdited])
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'conflict', notebookId: NOTEBOOK, conflictSnapshot: back })
    })

    it('ends remote-deleted without a new note when the local choice is made for a note deleted meanwhile', async () => {
      const create = vi.spyOn(notesApi, 'createNote')
      const update = await conflictDraft(movedAndEdited)
      update.mockRejectedValue(notFound())
      listOf(TARGET, [])
      expect(drafts.getDraft('note-a')?.status).toBe('conflict')

      expect(await drafts.resolveConflict('note-a', 'local', 6, 1)).toBe('failed')
      drafts.flushAll()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 3)
      await settle()

      expect(update).toHaveBeenCalledTimes(2)
      expect(create).not.toHaveBeenCalled()
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'remote_deleted', body: 'mine', conflictSnapshot: null })
    })

    /** The target notebook lists the note, then two older lists of the old notebook arrive. */
    function expectMovedOnce(status: 'blocked' | 'dirty' | 'conflict') {
      listOf(TARGET, [movedAndEdited])
      const expected = {
        status, title: 'A', body: 'mine', clientRevision: 1, notebookId: TARGET, acknowledgedVersion: 8,
        acknowledgedNote: { content_version: 5, membership_version: 2, row_version: 8, notebook_id: TARGET, body: 'original' },
      }
      expect(drafts.getDraft('note-a')).toMatchObject(expected)

      // An older list of the old notebook, with or without the note, changes nothing.
      listOf(NOTEBOOK, [base])
      listOf(NOTEBOOK, [])
      expect(drafts.getDraft('note-a')).toMatchObject(expected)
    }

    it('moves a conflicting draft to the notebook that lists its note, keeps its base and ignores an older list', async () => {
      await conflictDraft(note('note-a', 'Their title', 'their body', 6, NOTEBOOK, 6))
      expectMovedOnce('conflict')

      // The conflict shows the listed note, so either choice still applies.
      expect(await drafts.resolveConflict('note-a', 'saved', 6, 1)).toBe('resolved')
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', body: 'their body', notebookId: TARGET })
    })

    it.each(['blocked', 'dirty'] as const)('moves a %s draft to the notebook that lists its note, keeps its base and ignores an older list', async (status) => {
      const update = vi.spyOn(notesApi, 'updateNote')
      if (status === 'blocked') {
        await blockedDraft()
      } else {
        drafts.hydrate(base)
        drafts.editDraft('note-a', { body: 'mine' })
      }
      expectMovedOnce(status)

      // The next save still names the version the text was edited from, so the other edit is not overwritten.
      update.mockRejectedValueOnce(versionConflict(movedAndEdited))
      drafts.flush('note-a')
      await settle()
      expect(update).toHaveBeenLastCalledWith('note-a', expect.objectContaining({ base_version: 5, body: 'mine' }))
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'conflict', body: 'mine', conflictSnapshot: movedAndEdited })
    })

    it('turns a remote-deleted draft into a conflict when a list requested later holds the note again', async () => {
      const update = vi.spyOn(notesApi, 'updateNote').mockRejectedValueOnce(notFound())
      drafts.hydrate(base)
      drafts.editDraft('note-a', { body: 'mine' })
      const fenceBeforeDelete = drafts.listFence()
      drafts.flush('note-a')
      await settle()
      expect(drafts.getDraft('note-a')?.status).toBe('remote_deleted')

      // Neither a cached row nor a list requested before the 404 proves that the note exists.
      drafts.hydrate(moved)
      drafts.hydrateList([moved], { notebookId: TARGET, fence: fenceBeforeDelete })
      expect(drafts.getDraft('note-a')?.status).toBe('remote_deleted')

      listOf(TARGET, [moved])
      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'conflict', title: 'A', body: 'mine', notebookId: TARGET, conflictSnapshot: moved, error: { kind: 'conflict' },
      })
      expect(update).toHaveBeenCalledOnce()

      update.mockResolvedValueOnce(mutation(note('note-a', 'A', 'mine', 7, TARGET, 6, 2)))
      expect(await drafts.resolveConflict('note-a', 'local', 5, 1)).toBe('resolved')
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', body: 'mine', notebookId: TARGET })
    })

    it('never moves, revives or sends a quarantined draft or a draft of another data epoch', async () => {
      const update = vi.spyOn(notesApi, 'updateNote').mockRejectedValueOnce(notFound())
      drafts.hydrate(base)
      drafts.hydrate(note('note-gone', 'G', 'original', 5))
      drafts.editDraft('note-gone', { body: 'gone text' })
      drafts.flush('note-gone')
      await settle()
      drafts.editDraft('note-a', { body: 'mine' })
      account.context!.data_epoch = 5
      drafts.flush('note-a')
      await settle()
      expect(drafts.getDraft('note-a')?.status).toBe('quarantined')

      listOf(TARGET, [movedAndEdited, note('note-gone', 'G', 'original', 6, TARGET, 5, 2)])
      listOf(NOTEBOOK, [])
      drafts.flushAll()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 2)
      await settle()

      expect(drafts.getDraft('note-a')).toMatchObject({
        status: 'quarantined', body: 'mine', notebookId: NOTEBOOK, dataEpoch: 4, acknowledgedVersion: 5,
      })
      expect(drafts.getDraft('note-gone')).toMatchObject({ status: 'remote_deleted', body: 'gone text', notebookId: NOTEBOOK })
      expect(update).toHaveBeenCalledOnce()
    })
  })

  describe('Story 4.5: quarantined drafts stay quarantined', () => {
    it('never resolves, marks or sends a draft of another auth generation until the account of a new session is loaded', async () => {
      const response = deferred<NoteMutationResult>()
      const update = vi.spyOn(notesApi, 'updateNote').mockReturnValue(response.promise)
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { body: 'draft' })
      drafts.flush('note-a')
      await settle()
      auth.generation = 4
      response.resolve(mutation(note('note-a', 'A', 'draft', 6)))
      await settle()
      const record = Object.values(drafts.drafts)[0]!
      expect(record).toMatchObject({ status: 'quarantined', requiresReconciliation: true })

      expect(await drafts.resolveConflict('note-a', 'local', 5, 1)).toBe('unavailable')
      expect(await drafts.resolveConflict('note-a', 'saved', 5, 1)).toBe('unavailable')
      drafts.hydrateList([], { notebookId: NOTEBOOK, fence: drafts.listFence() })
      expect(drafts.discardRemoteDeleted('note-a')).toBe(false)
      drafts.flushAll()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 2)
      await settle()

      expect(Object.values(drafts.drafts)[0]).toBe(record)
      expect(record).toMatchObject({ status: 'quarantined', title: 'A', body: 'draft', error: { kind: 'stale_context' } })
      expect(update).toHaveBeenCalledOnce()

      // Story 7.5: once the account of the new session is loaded, the same command is sent once more and settles.
      update.mockResolvedValueOnce(mutation(note('note-a', 'A', 'draft', 6)))
      account.context = { ...account.context! }
      await settle()
      expect(update).toHaveBeenCalledTimes(2)
      expect(update.mock.calls[1]).toEqual(update.mock.calls[0])
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', body: 'draft', acknowledgedVersion: 6 })
    })

    it('never resolves, marks or sends a draft quarantined for another data epoch', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { body: 'mine' })
      account.context!.data_epoch = 5
      drafts.flush('note-a')
      await settle()
      const record = drafts.getDraft('note-a')!
      expect(record).toMatchObject({ status: 'quarantined', body: 'mine', dataEpoch: 4, error: { kind: 'stale_context' } })

      expect(await drafts.resolveConflict('note-a', 'local', 5, 1)).toBe('unavailable')
      expect(await drafts.resolveConflict('note-a', 'saved', 5, 1)).toBe('unavailable')
      drafts.hydrateList([], { notebookId: NOTEBOOK, fence: drafts.listFence() })
      drafts.hydrateList([note('note-a', 'Their', 'theirs', 8, NOTEBOOK, 7)], { notebookId: NOTEBOOK, fence: drafts.listFence() })
      expect(drafts.discardRemoteDeleted('note-a')).toBe(false)
      drafts.flushAll()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 2)
      await settle()

      expect(drafts.getDraft('note-a')).toBe(record)
      expect(record).toMatchObject({ status: 'quarantined', title: 'A', body: 'mine', dataEpoch: 4 })
      expect(update).not.toHaveBeenCalled()
    })

    it('never sends a conflict choice for a draft of an older data epoch', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockRejectedValueOnce(versionConflict(note('note-a', 'Their', 'theirs', 8, NOTEBOOK, 7)))
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { body: 'mine' })
      drafts.flush('note-a')
      await settle()
      expect(drafts.getDraft('note-a')?.status).toBe('conflict')

      account.context!.data_epoch = 5
      expect(await drafts.resolveConflict('note-a', 'local', 7, 1)).toBe('cancelled')
      expect(await drafts.resolveConflict('note-a', 'saved', 7, 1)).toBe('cancelled')
      // A list of the new epoch never marks a draft of the old one.
      drafts.hydrateList([], { notebookId: NOTEBOOK, fence: drafts.listFence() })
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'conflict', title: 'A', body: 'mine', dataEpoch: 4 })
      expect(update).toHaveBeenCalledOnce()
    })

    it('quarantines instead of marking remote-deleted when a 404 answers a save of an old data epoch', async () => {
      const response = deferred<NoteMutationResult>()
      const update = vi.spyOn(notesApi, 'updateNote').mockReturnValue(response.promise)
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { body: 'draft' })
      drafts.flush('note-a')
      await settle()

      account.context!.data_epoch = 5
      response.reject(new notesApi.NoteApiError('Note not found', 404))
      await settle()

      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'quarantined', body: 'draft', error: { kind: 'stale_context' } })
      expect(await drafts.resolveConflict('note-a', 'saved', 5, 1)).toBe('unavailable')
      drafts.hydrateList([], { notebookId: NOTEBOOK, fence: drafts.listFence() })
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'quarantined', body: 'draft' })
      drafts.flushAll()
      await settle()
      expect(update).toHaveBeenCalledOnce()
    })
  })

  describe('Story 6.4: restore epoch quarantine and the write fence', () => {
    /** Drives the real sync coordinator to a new data epoch, as a poll after a restore does. */
    async function changeEpoch(nextEpoch: number, writeState: 'open' | 'locked_for_import' = 'open'): Promise<void> {
      sync.setQueryClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }))
      sync.lastEpoch = account.context!.data_epoch
      sync.lastRevision = account.context!.account_revision
      vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({
        ...account.context!,
        account_revision: 1,
        data_epoch: nextEpoch,
        write_state: writeState,
      })
      await sync.reconcile(true)
      sync.stop()
      await settle()
    }

    it('quarantines dirty, saving and retrying drafts of the old epoch with their text, cancels their commands and never sends them', async () => {
      const saving = deferred<NoteMutationResult>()
      const update = vi.spyOn(notesApi, 'updateNote').mockImplementation((id) => {
        if (id === 'note-saving') return saving.promise
        return Promise.reject(new TypeError('Failed to fetch'))
      })
      for (const id of ['note-dirty', 'note-saving', 'note-retry', 'note-clean']) drafts.hydrate(note(id, 'T', 'saved', 5))
      drafts.editDraft('note-saving', { body: 'saving text' })
      drafts.flush('note-saving')
      drafts.editDraft('note-retry', { body: 'retry text' })
      drafts.flush('note-retry')
      await settle()
      expect(drafts.getDraft('note-retry')).toMatchObject({ status: 'error', error: { kind: 'network' }, pendingCommand: { kind: 'update' } })
      drafts.editDraft('note-dirty', { body: 'dirty text' })
      expect(update).toHaveBeenCalledTimes(2)

      await changeEpoch(5)

      // The old-epoch drafts left the live set: the editor gets fresh drafts of the restored notes.
      for (const id of ['note-dirty', 'note-saving', 'note-retry', 'note-clean']) expect(drafts.getDraft(id)).toBeUndefined()
      expect(drafts.getQuarantined('note-clean')).toBeUndefined()
      expect(drafts.getQuarantined('note-dirty')).toMatchObject({ status: 'quarantined', body: 'dirty text', pendingCommand: null, error: { kind: 'stale_context' } })
      expect(drafts.getQuarantined('note-saving')).toMatchObject({ status: 'quarantined', body: 'saving text', pendingCommand: null })
      expect(drafts.getQuarantined('note-retry')).toMatchObject({ status: 'quarantined', body: 'retry text', pendingCommand: null })
      expect(drafts.quarantinedNotes()).toHaveLength(3)

      // The late ACK of the old epoch reaches neither the draft nor the sync coordinator.
      saving.resolve(mutation(note('note-saving', 'T', 'saving text', 6), 4))
      await settle()
      expect(sync.recordMutationAck).not.toHaveBeenCalled()
      expect(drafts.getQuarantined('note-saving')).toMatchObject({ status: 'quarantined', body: 'saving text' })

      // No timer, retry or flush ever sends an old-epoch draft again.
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 10)
      for (const id of ['note-dirty', 'note-saving', 'note-retry']) await drafts.save(id)
      drafts.flushAll()
      await settle()
      expect(update).toHaveBeenCalledTimes(2)

      // The restored note seeds a fresh saved draft next to the quarantined one.
      drafts.hydrate(note('note-dirty', 'Restored', 'restored body', 1))
      expect(drafts.getDraft('note-dirty')).toMatchObject({ status: 'saved', body: 'restored body', dataEpoch: 5 })
      expect(drafts.getQuarantined('note-dirty')).toMatchObject({ body: 'dirty text' })
      expect(drafts.hasUnsavedNotes()).toBe(true)

      expect(drafts.discardQuarantined('note-dirty')).toBe(true)
      expect(drafts.discardQuarantined('note-dirty')).toBe(false)
      expect(drafts.discardQuarantined('note-saving')).toBe(true)
      expect(drafts.discardQuarantined('note-retry')).toBe(true)
      expect(drafts.quarantinedNotes()).toHaveLength(0)
      expect(drafts.getDraft('note-dirty')).toMatchObject({ status: 'saved', body: 'restored body' })
      expect(drafts.hasUnsavedNotes()).toBe(false)
      expect(update).toHaveBeenCalledTimes(2)
    })

    it('quarantines a brand-new draft with a pending create of the old epoch and never resends the create', async () => {
      const create = vi.spyOn(notesApi, 'createNote').mockRejectedValue(new TypeError('Failed to fetch'))
      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { title: 'new', body: 'brand new' })
      drafts.flush(clientId)
      await settle()
      expect(create).toHaveBeenCalledOnce()

      await changeEpoch(5)

      expect(drafts.getDraft(clientId)).toBeUndefined()
      expect(drafts.getQuarantined(clientId)).toMatchObject({ status: 'quarantined', body: 'brand new', pendingCommand: null })
      await drafts.save(clientId)
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 10)
      expect(create).toHaveBeenCalledOnce()
    })

    it('keeps a draft typed while importing dirty and sends it once only after the fence opens in the same epoch', async () => {
      const update = vi.spyOn(notesApi, 'updateNote').mockImplementation(async (_id, request) =>
        mutation(note('note-a', 'T', request.body, 6), 4))
      drafts.hydrate(note('note-a', 'T', 'saved', 5))
      account.context = { ...account.context!, write_state: 'locked_for_import' }

      drafts.editDraft('note-a', { body: 'typed while importing' })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 5)
      drafts.flush('note-a')
      await settle()
      expect(update).not.toHaveBeenCalled()
      expect(sync.reconcileBeforeWrite).not.toHaveBeenCalled()
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'dirty', body: 'typed while importing', error: { kind: 'preflight' } })
      expect(drafts.isDirty('note-a')).toBe(true)

      account.context = { ...account.context!, write_state: 'open' }
      await settle()

      expect(update).toHaveBeenCalledOnce()
      expect(update.mock.calls[0]?.[1]).toMatchObject({ body: 'typed while importing', data_epoch: 4 })
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', body: 'typed while importing' })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 5)
      expect(update).toHaveBeenCalledOnce()
    })

    it('holds a draft whose preflight reports the fence and never marks it saved', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
      vi.mocked(sync.reconcileBeforeWrite).mockResolvedValue({ allowed: false, reason: 'Đang khôi phục', fenced: true })
      drafts.hydrate(note('note-a', 'T', 'saved', 5))
      drafts.editDraft('note-a', { body: 'held' })
      drafts.flush('note-a')
      await settle()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 5)

      expect(update).not.toHaveBeenCalled()
      // Held once: the follow-up save does not loop on the fence.
      expect(sync.reconcileBeforeWrite).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'dirty', body: 'held', error: { kind: 'preflight', message: 'Đang khôi phục' } })
    })

    it('quarantines a draft typed while importing when the fence opens in a new epoch, and never sends it', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
      drafts.hydrate(note('note-a', 'T', 'saved', 5))
      account.context = { ...account.context!, write_state: 'locked_for_import' }
      drafts.editDraft('note-a', { body: 'typed while importing' })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 2)

      await changeEpoch(5)
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 5)

      expect(update).not.toHaveBeenCalled()
      expect(drafts.getDraft('note-a')).toBeUndefined()
      expect(drafts.getQuarantined('note-a')).toMatchObject({ status: 'quarantined', body: 'typed while importing' })
    })

    it('drops epoch-quarantined drafts on logout', async () => {
      vi.spyOn(authApi, 'logout').mockResolvedValue(undefined)
      drafts.hydrate(note('note-a', 'T', 'saved', 5))
      drafts.editDraft('note-a', { body: 'private' })
      await changeEpoch(5)
      expect(drafts.quarantinedNotes()).toHaveLength(1)

      await auth.logOut()

      expect(drafts.quarantinedDrafts).toEqual({})
    })
  })

  describe('Story 7.5: drafts of an expired session after a new login', () => {
    const base = note('note-a', 'A', 'original', 5)
    const theirs = note('note-a', 'Their', 'theirs', 8, NOTEBOOK, 7)

    beforeEach(() => {
      sync.setQueryClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }))
    })

    afterEach(() => sync.stop())

    async function expire(): Promise<void> {
      vi.spyOn(authApi, 'getSession').mockResolvedValue(null)
      await auth.refreshSession()
      await settle()
      expect(auth.status).toBe('guest')
      expect(account.context).toBeNull()
    }

    /** Signs in while the account request of the new session is still running; the returned function answers it. */
    async function logIn(ownerId = 42, dataEpoch = 4): Promise<() => Promise<void>> {
      const context = deferred<accountApi.AccountContext>()
      vi.spyOn(accountApi, 'getAccountContext').mockReturnValue(context.promise)
      vi.spyOn(authApi, 'login').mockResolvedValue({
        owner: { id: ownerId, name: 'Owner', email: 'owner@example.test' },
        redirect_to: '/notes',
      } as authApi.LoginResult)
      await auth.logIn({ email: 'owner@example.test', password: 'secret' })
      const refreshed = account.refresh()
      await settle()
      return async () => {
        context.resolve({
          timezone: 'Asia/Ho_Chi_Minh',
          account_date: '2026-11-28',
          week: { start_date: '2026-11-23', end_date: '2026-11-29' },
          account_revision: 11,
          data_epoch: dataEpoch,
          write_state: 'open',
        })
        await refreshed
        await settle()
      }
    }

    async function logInAgain(ownerId = 42, dataEpoch = 4): Promise<void> {
      await (await logIn(ownerId, dataEpoch))()
    }

    const quietly = async () => {
      drafts.flushAll()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 3)
      await settle()
    }

    it('shows a new note that was never sent as a read-only copy, sends nothing, and drops a blank one', async () => {
      const create = vi.spyOn(notesApi, 'createNote')
      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { title: 'Plan', body: 'first line' })
      const blankId = drafts.createDraft(NOTEBOOK)!

      await expire()
      expect(drafts.quarantinedNotes()).toEqual([])
      const ready = await logIn()
      expect(drafts.quarantinedNotes()).toEqual([])
      await ready()

      expect(drafts.quarantinedNotes()).toHaveLength(1)
      expect(drafts.getQuarantined(clientId)).toMatchObject({
        status: 'quarantined', title: 'Plan', body: 'first line', quarantineReason: 'session',
      })
      expect(drafts.getQuarantined(blankId)).toBeUndefined()
      expect(Object.keys(drafts.drafts)).toHaveLength(0)
      await quietly()
      await drafts.save(clientId)
      expect(create).not.toHaveBeenCalled()

      expect(drafts.hasUnsavedNotes()).toBe(true)
      expect(drafts.discardQuarantined(clientId)).toBe(true)
      expect(drafts.hasUnsavedNotes()).toBe(false)
    })

    it('never repeats a create that was in flight or unanswered, and keeps its command on the copy', async () => {
      const inFlight = deferred<NoteMutationResult>()
      const create = vi.spyOn(notesApi, 'createNote')
        .mockReturnValueOnce(inFlight.promise)
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      const ids = ['in flight', 'unanswered'].map((body) => {
        const id = drafts.createDraft(NOTEBOOK)!
        drafts.editDraft(id, { body })
        drafts.flush(id)
        return id
      })
      await settle()
      expect(create).toHaveBeenCalledTimes(2)

      await expire()
      await logInAgain()
      inFlight.resolve(mutation(note('note-new', '', 'in flight', 1)))
      await quietly()

      expect(create).toHaveBeenCalledTimes(2)
      for (const id of ids) expect(drafts.getQuarantined(id)).toMatchObject({ noteId: null, pendingCommand: { kind: 'create' } })
    })

    it('shows a remote-deleted text as a read-only copy', async () => {
      const update = vi.spyOn(notesApi, 'updateNote').mockRejectedValue(new notesApi.NoteApiError('Note not found', 404))
      drafts.hydrate(base)
      drafts.editDraft('note-a', { body: 'mine' })
      drafts.flush('note-a')
      await settle()
      expect(drafts.getDraft('note-a')?.status).toBe('remote_deleted')

      await expire()
      await logInAgain()
      await quietly()
      expect(drafts.getQuarantined('note-a')).toMatchObject({ body: 'mine', quarantineReason: 'session' })
      expect(update).toHaveBeenCalledOnce()
    })

    it('sends an unsaved edit of an existing note exactly once with its old content_version and drops a clean draft', async () => {
      const update = vi.spyOn(notesApi, 'updateNote').mockResolvedValue(mutation(note('note-a', 'A', 'mine', 6)))
      drafts.hydrate(base)
      drafts.hydrate(note('note-clean', 'C', 'clean', 2))
      drafts.editDraft('note-a', { body: 'mine' })

      await expire()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 2)
      expect(update).not.toHaveBeenCalled()
      await logInAgain()
      await quietly()

      expect(update).toHaveBeenCalledExactlyOnceWith('note-a', expect.objectContaining({ base_version: 5, data_epoch: 4, title: 'A', body: 'mine' }))
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', body: 'mine', acknowledgedVersion: 6 })
      expect(drafts.getDraft('note-clean')).toBeUndefined()
      expect(drafts.quarantinedNotes()).toEqual([])
      expect(drafts.hasUnsavedNotes()).toBe(false)
    })

    it('opens a conflict with both versions when the server refuses the old content_version', async () => {
      const update = vi.spyOn(notesApi, 'updateNote').mockRejectedValue(versionConflict(theirs))
      drafts.hydrate(base)
      drafts.editDraft('note-a', { body: 'mine' })

      await expire()
      await logInAgain()
      await quietly()

      expect(update).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'conflict', body: 'mine', conflictSnapshot: theirs })
    })

    it('turns a conflict that was open at the expiry into a conflict again, which the owner can resolve', async () => {
      const update = vi.spyOn(notesApi, 'updateNote').mockRejectedValue(versionConflict(theirs))
      drafts.hydrate(base)
      drafts.editDraft('note-a', { body: 'mine' })
      drafts.flush('note-a')
      await settle()
      expect(drafts.getDraft('note-a')?.status).toBe('conflict')

      await expire()
      await logInAgain()
      await quietly()

      expect(update).toHaveBeenCalledTimes(2)
      expect(update).toHaveBeenLastCalledWith('note-a', expect.objectContaining({ base_version: 5 }))
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'conflict', body: 'mine', conflictSnapshot: theirs })
      expect(await drafts.resolveConflict('note-a', 'saved', 7, 1)).toBe('resolved')
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', body: 'theirs' })
    })

    it('opens the conflict without a request when a newer note is listed before the save is sent', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
      const preflight = deferred<{ allowed: boolean }>()
      drafts.hydrate(base)
      drafts.editDraft('note-a', { body: 'mine' })

      await expire()
      vi.mocked(sync.reconcileBeforeWrite).mockReturnValue(preflight.promise)
      await logInAgain()
      drafts.hydrateList([theirs], { notebookId: NOTEBOOK, fence: drafts.listFence() })
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'conflict', body: 'mine', conflictSnapshot: theirs, error: { kind: 'conflict' } })

      preflight.resolve({ allowed: true })
      await quietly()
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'conflict', body: 'mine', conflictSnapshot: theirs })
      expect(update).not.toHaveBeenCalled()
    })

    it.each([
      ['allowed', { allowed: true }],
      ['refused', { allowed: false, reason: 'offline' }],
      ['fenced', { allowed: false, reason: 'Đang khôi phục', fenced: true }],
    ])('settles without a request when the newer listed note already holds the draft text (preflight %s)', async (_case, answer) => {
      const update = vi.spyOn(notesApi, 'updateNote')
      const preflight = deferred<{ allowed: boolean; reason?: string; fenced?: boolean }>()
      drafts.hydrate(base)
      drafts.editDraft('note-a', { body: 'mine' })

      await expire()
      vi.mocked(sync.reconcileBeforeWrite).mockReturnValue(preflight.promise)
      await logInAgain()
      drafts.hydrateList([note('note-a', 'A', 'mine', 6)])
      preflight.resolve(answer)
      await quietly()

      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', body: 'mine', acknowledgedVersion: 6, error: null })
      expect(drafts.hasUnsavedNotes()).toBe(false)
      expect(update).not.toHaveBeenCalled()
    })

    it('repeats a save with an unknown outcome with the identical command before the newer text is saved', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'first', 6)))
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'second', 7)))
      drafts.hydrate(base)
      drafts.editDraft('note-a', { body: 'first' })
      drafts.flush('note-a')
      await settle()
      drafts.editDraft('note-a', { body: 'second' })

      await expire()
      await logInAgain()
      await quietly()

      expect(update).toHaveBeenCalledTimes(3)
      expect(update.mock.calls[1]).toEqual(update.mock.calls[0])
      expect(update.mock.calls[2]?.[1]).toMatchObject({ base_version: 6, body: 'second' })
      expect(update.mock.calls[2]?.[1].command_id).not.toBe(update.mock.calls[0]?.[1].command_id)
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', body: 'second' })
    })

    it.each([
      ['200', (first: ReturnType<typeof deferred<NoteMutationResult>>) => first.resolve(mutation(note('note-a', 'A', 'mine', 6)))],
      ['409', (first: ReturnType<typeof deferred<NoteMutationResult>>) => first.reject(versionConflict(theirs))],
      ['404', (first: ReturnType<typeof deferred<NoteMutationResult>>) => first.reject(new notesApi.NoteApiError('Note not found', 404))],
    ])('repeats a save in flight at the expiry; its late %s changes nothing and the next edit is saved', async (_status, answer) => {
      const first = deferred<NoteMutationResult>()
      const replay = deferred<NoteMutationResult>()
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(replay.promise)
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'more', 7)))
      drafts.hydrate(base)
      drafts.editDraft('note-a', { body: 'mine' })
      drafts.flush('note-a')
      await settle()

      await expire()
      await logInAgain()
      expect(update).toHaveBeenCalledTimes(2)
      expect(update.mock.calls[1]).toEqual(update.mock.calls[0])

      const before = { ...drafts.getDraft('note-a')! }
      answer(first)
      await settle()
      expect(drafts.getDraft('note-a')).toEqual(before)
      expect(before).toMatchObject({ status: 'saving', body: 'mine' })
      expect(sync.recordMutationAck).not.toHaveBeenCalled()

      replay.resolve(mutation(note('note-a', 'A', 'mine', 6)))
      await settle()
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', acknowledgedVersion: 6 })

      drafts.editDraft('note-a', { body: 'more' })
      await quietly()
      expect(update).toHaveBeenCalledTimes(3)
      expect(update.mock.calls[2]?.[1]).toMatchObject({ base_version: 6, body: 'more' })
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', body: 'more' })
    })

    it('lets a save whose preflight outlived the session neither send nor quarantine the reconciled draft', async () => {
      const oldPreflight = deferred<{ allowed: boolean }>()
      vi.mocked(sync.reconcileBeforeWrite).mockReturnValueOnce(oldPreflight.promise)
      const response = deferred<NoteMutationResult>()
      const update = vi.spyOn(notesApi, 'updateNote').mockReturnValue(response.promise)
      drafts.hydrate(base)
      drafts.editDraft('note-a', { body: 'mine' })
      drafts.flush('note-a')
      await settle()

      await expire()
      await logInAgain()
      oldPreflight.resolve({ allowed: false })
      await settle()
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saving', error: null })

      response.resolve(mutation(note('note-a', 'A', 'mine', 6)))
      await quietly()
      expect(update).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-a')?.status).toBe('saved')
    })

    it('shows and sends nothing to another owner', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
      const create = vi.spyOn(notesApi, 'createNote')
      drafts.hydrate(base)
      drafts.editDraft('note-a', { body: 'private' })
      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { body: 'private new' })

      await expire()
      const ready = await logIn(43)
      await quietly()
      await ready()
      await quietly()

      expect(drafts.getDraft('note-a')).toBeUndefined()
      expect(drafts.getQuarantined(clientId)).toBeUndefined()
      expect(drafts.quarantinedNotes()).toEqual([])
      expect(drafts.hasUnsavedNotes()).toBe(false)
      expect(update).not.toHaveBeenCalled()
      expect(create).not.toHaveBeenCalled()
    })

    it('waits for the account context and then gives a read-only copy when the data epoch changed', async () => {
      const update = vi.spyOn(notesApi, 'updateNote').mockRejectedValueOnce(new TypeError('Failed to fetch'))
      drafts.hydrate(base)
      drafts.hydrate(note('note-b', 'B', 'original b', 2))
      drafts.editDraft('note-a', { body: 'unanswered' })
      drafts.flush('note-a')
      await settle()
      drafts.editDraft('note-b', { body: 'dirty' })

      await expire()
      const ready = await logIn(42, 5)
      await quietly()
      expect(drafts.getDraft('note-a')).toBeUndefined()
      expect(drafts.quarantinedNotes()).toEqual([])
      expect(update).toHaveBeenCalledOnce()

      await ready()
      await quietly()
      expect(drafts.getQuarantined('note-a')).toMatchObject({ status: 'quarantined', body: 'unanswered', dataEpoch: 4, quarantineReason: 'restore' })
      expect(drafts.getQuarantined('note-b')).toMatchObject({ status: 'quarantined', body: 'dirty', dataEpoch: 4 })
      expect(drafts.hydrate(note('note-a', 'A', 'restored', 1))).toMatchObject({ status: 'saved', body: 'restored', dataEpoch: 5 })
      expect(update).toHaveBeenCalledOnce()
    })
  })

  describe('Story 7.13: a save refused for now', () => {
    const refusal = (status: number) => new notesApi.NoteApiError('Refused', status)
    const flush = async (id: string) => {
      drafts.flush(id)
      await settle()
    }

    it.each([419, 429])('sends again after %i without an edit and with a new command', async (status) => {
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockRejectedValueOnce(refusal(status))
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'mine', 6)))
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { body: 'mine' })

      await flush('note-a')
      expect(drafts.getDraft('note-a')).toMatchObject({
        body: 'mine', status: 'error', error: { kind: 'temporary' }, pendingCommand: null,
      })
      // Nothing is sent again on its own.
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 3)
      expect(update).toHaveBeenCalledOnce()

      await flush('note-a')
      expect(update.mock.calls.map((call) => call[1].command_id)).toEqual(['command-1', 'command-2'])
      expect(update.mock.calls[1]?.[1]).toMatchObject({ base_version: 5, body: 'mine' })
      expect(drafts.getDraft('note-a')).toMatchObject({ body: 'mine', status: 'saved' })
    })

    it('sends the same command again after 408', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockRejectedValueOnce(refusal(408))
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'mine', 6)))
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { body: 'mine' })

      await flush('note-a')
      expect(drafts.getDraft('note-a')).toMatchObject({ body: 'mine', status: 'error', error: { kind: 'network' } })
      await flush('note-a')

      expect(update).toHaveBeenCalledTimes(2)
      expect(update.mock.calls[1]).toEqual(update.mock.calls[0])
      expect(drafts.getDraft('note-a')?.status).toBe('saved')
    })

    it.each([419, 429])('a %i after a create with a lost answer keeps the command, so the note is never created twice', async (status) => {
      const create = vi.spyOn(notesApi, 'createNote')
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockRejectedValueOnce(refusal(status))
        .mockResolvedValueOnce(mutation(note('note-new', 'Plan', 'text', 1)))
      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { title: 'Plan', body: 'text' })

      for (let i = 0; i < 3; i += 1) await flush(clientId)

      expect(create.mock.calls.map((call) => call[0].command_id)).toEqual(['command-2', 'command-2', 'command-2'])
      expect(drafts.getDraft('note-new')?.status).toBe('saved')
    })

    it.each([419, 429])('a conflict choice refused with %i stays open and is made again with a new command', async (status) => {
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockRejectedValueOnce(versionConflict(note('note-a', 'A', 'theirs', 8, NOTEBOOK, 7)))
        .mockRejectedValueOnce(refusal(status))
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'mine', 9, NOTEBOOK, 8)))
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { body: 'mine' })
      await flush('note-a')

      await expect(drafts.resolveConflict('note-a', 'local', 7, 1)).resolves.toBe('failed')
      expect(drafts.getDraft('note-a')).toMatchObject({ body: 'mine', status: 'conflict', pendingCommand: null })

      await expect(drafts.resolveConflict('note-a', 'local', 7, 1)).resolves.toBe('resolved')
      expect(update.mock.calls.map((call) => call[1].command_id)).toEqual(['command-1', 'command-2', 'command-3'])
    })
  })

  it.each(['listed', 'new'])('Story 7.13: tells only an expired session about its own retained %s draft', async (kind) => {
    if (kind === 'listed') drafts.hydrate(note('note-a', 'A', 'original', 5))
    const id = kind === 'listed' ? 'note-a' : drafts.createDraft(NOTEBOOK)!
    drafts.editDraft(id, { body: 'private draft' })
    expect(drafts.hasRetainedNotes()).toBe(false)

    vi.spyOn(authApi, 'getSession').mockResolvedValue(null)
    await auth.refreshSession()
    expect(drafts.hasRetainedNotes()).toBe(true)

    // Another owner signs in and that session ends as well, without a draft of its own.
    auth.owner = { id: 43, name: 'Other owner', email: 'other@example.test' }
    auth.status = 'authenticated'
    expect(drafts.hasRetainedNotes()).toBe(false)
    await auth.refreshSession()
    expect(drafts.hasRetainedNotes()).toBe(false)
  })

  describe('Story 7.6: a create for a deleted notebook', () => {
    const DEFAULT = 'notebook-default'
    const gone = () => new notesApi.NoteApiError('Notebook not found', 404)

    async function refusedCreate() {
      const create = vi.spyOn(notesApi, 'createNote').mockRejectedValueOnce(gone())
      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { title: 'Plan', body: 'first' })
      drafts.flush(clientId)
      await settle()
      expect(create).toHaveBeenCalledOnce()
      return { create, clientId }
    }

    it('names the reason, drops the command and sends nothing on later edits, flushes or flushAll', async () => {
      const { create, clientId } = await refusedCreate()
      expect(drafts.getDraft(clientId)).toMatchObject({
        status: 'error',
        pendingCommand: null,
        error: { kind: 'notebook_gone', message: 'Cuốn vở của ghi chú này đã bị xóa.' },
      })

      drafts.editDraft(clientId, { body: 'first and more' })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 3)
      drafts.flush(clientId)
      drafts.flushAll()
      // Emptying the note and typing again does not start a create either.
      drafts.editDraft(clientId, { title: '', body: '' })
      drafts.editDraft(clientId, { title: 'Plan', body: 'latest' })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 3)
      await settle()

      expect(create).toHaveBeenCalledOnce()
      expect(drafts.getDraft(clientId)).toMatchObject({ status: 'error', body: 'latest', error: { kind: 'notebook_gone' } })
      expect(drafts.hasUnsavedNotes()).toBe(true)
    })

    it('sends no create for text typed while the refused create was on the wire', async () => {
      const response = deferred<NoteMutationResult>()
      const create = vi.spyOn(notesApi, 'createNote').mockReturnValueOnce(response.promise)
      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { body: 'first' })
      drafts.flush(clientId)
      await settle()
      drafts.editDraft(clientId, { body: 'first and more' })
      response.reject(gone())
      await settle()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 3)

      expect(create).toHaveBeenCalledOnce()
      expect(drafts.getDraft(clientId)).toMatchObject({ body: 'first and more', error: { kind: 'notebook_gone' } })
    })

    it('saves the latest text once in the chosen notebook with a new command ID', async () => {
      const { create, clientId } = await refusedCreate()
      drafts.editDraft(clientId, { body: 'latest' })
      create.mockResolvedValueOnce(mutation(note('note-new', 'Plan', 'latest', 1, DEFAULT)))

      drafts.saveToNotebook(clientId, DEFAULT)
      drafts.saveToNotebook(clientId, DEFAULT)
      await settle()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 3)

      expect(create).toHaveBeenCalledTimes(2)
      const [refused, saved] = create.mock.calls.map(([request]) => request)
      expect(saved).toMatchObject({ notebook_id: DEFAULT, title: 'Plan', body: 'latest' })
      expect(saved!.command_id).not.toBe(refused!.command_id)
      expect(drafts.getDraft(clientId)).toMatchObject({ noteId: 'note-new', notebookId: DEFAULT, status: 'saved' })
    })

    it('never sends a draft to another notebook unless its create was refused for a missing notebook', async () => {
      const create = vi.spyOn(notesApi, 'createNote').mockRejectedValue(new TypeError('Failed to fetch'))
      const clientId = drafts.createDraft(NOTEBOOK)!
      drafts.editDraft(clientId, { body: 'text' })
      drafts.saveToNotebook(clientId, DEFAULT)
      await settle()
      expect(create).not.toHaveBeenCalled()

      drafts.flush(clientId)
      await settle()
      drafts.saveToNotebook(clientId, DEFAULT)
      await settle()
      expect(create).toHaveBeenCalledOnce()
      expect(drafts.getDraft(clientId)).toMatchObject({ notebookId: NOTEBOOK, pendingCommand: { kind: 'create' } })
    })

    it('knows which notebook holds a new note that is not saved yet', async () => {
      const response = deferred<NoteMutationResult>()
      vi.spyOn(notesApi, 'createNote').mockReturnValueOnce(response.promise)
      const clientId = drafts.createDraft(NOTEBOOK)!
      expect(drafts.hasUnsavedNewNotes(NOTEBOOK)).toBe(false)
      drafts.editDraft(clientId, { body: 'text' })
      expect(drafts.hasUnsavedNewNotes(NOTEBOOK)).toBe(true)
      expect(drafts.hasUnsavedNewNotes(DEFAULT)).toBe(false)
      drafts.flush(clientId)
      await settle()
      // The create is on the wire: emptying the field does not take the note out of the notebook.
      drafts.editDraft(clientId, { body: '' })
      expect(drafts.hasUnsavedNewNotes(NOTEBOOK)).toBe(true)
      drafts.editDraft(clientId, { body: 'text' })
      response.resolve(mutation(note('note-new', '', 'text', 1)))
      await settle()
      expect(drafts.hasUnsavedNewNotes(NOTEBOOK)).toBe(false)
    })
  })

  describe('Story 7.6: a save refused by the write fence', () => {
    const fence = () => new notesApi.NoteApiError('Locked', 423, { message: 'Locked', code: 'write_fence_active' })

    beforeEach(() => {
      sync.setQueryClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }))
      sync.lastEpoch = 4
      sync.lastRevision = 11
    })

    afterEach(() => sync.stop())

    function accountReports(context: Partial<accountApi.AccountContext> = {}) {
      return vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue({ ...account.context!, ...context })
    }

    async function refusedSave(update: ReturnType<typeof vi.spyOn>) {
      drafts.hydrate(note('note-a', 'T', 'saved', 5))
      drafts.editDraft('note-a', { body: 'typed' })
      drafts.flush('note-a')
      await settle()
      expect(update).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'blocked', body: 'typed', pendingCommand: { revision: 1 } })
    }

    it('is sent again exactly once with the same command when this client never saw the lock', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockRejectedValueOnce(fence())
        .mockResolvedValue(mutation(note('note-a', 'T', 'typed', 6)))
      await refusedSave(update)
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 5)
      expect(update).toHaveBeenCalledOnce()

      accountReports()
      await sync.reconcile()
      await settle()
      expect(update).toHaveBeenCalledTimes(2)
      expect(update.mock.calls[1]).toEqual(update.mock.calls[0])
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', acknowledgedVersion: 6 })

      await sync.reconcile()
      await settle()
      expect(update).toHaveBeenCalledTimes(2)
    })

    it('is not repeated on every poll when the server refuses it again', async () => {
      const update = vi.spyOn(notesApi, 'updateNote').mockRejectedValue(fence())
      await refusedSave(update)
      accountReports()
      for (let poll = 0; poll < 4; poll += 1) {
        await sync.reconcile()
        await settle()
      }
      expect(update).toHaveBeenCalledTimes(2)
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'blocked', body: 'typed' })
    })

    it('waits while the account is locked and is then sent once', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockRejectedValueOnce(fence())
        .mockResolvedValue(mutation(note('note-a', 'T', 'typed', 6)))
      await refusedSave(update)
      accountReports({ write_state: 'locked_for_import' })
      await sync.reconcile()
      await settle()
      expect(update).toHaveBeenCalledOnce()

      accountReports({ write_state: 'open' })
      await sync.reconcile()
      await settle()
      expect(update).toHaveBeenCalledTimes(2)
      expect(update.mock.calls[1]).toEqual(update.mock.calls[0])
    })

    it('does not trust an account answer that was requested before the refusal', async () => {
      const early = deferred<accountApi.AccountContext>()
      const accountRead = vi.spyOn(accountApi, 'getAccountContext').mockReturnValueOnce(early.promise)
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockRejectedValueOnce(fence())
        .mockResolvedValue(mutation(note('note-a', 'T', 'typed', 6)))
      const poll = sync.reconcile()
      await refusedSave(update)

      early.resolve({ ...account.context! })
      await poll
      await settle()
      expect(update).toHaveBeenCalledOnce()

      accountRead.mockResolvedValue({ ...account.context! })
      await sync.reconcile()
      await settle()
      expect(update).toHaveBeenCalledTimes(2)
    })

    it('is never sent after the data epoch changed', async () => {
      const update = vi.spyOn(notesApi, 'updateNote').mockRejectedValue(fence())
      await refusedSave(update)
      accountReports({ data_epoch: 5, account_revision: 1 })
      await sync.reconcile()
      await settle()
      await sync.reconcile()
      drafts.flushAll()
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 5)

      expect(update).toHaveBeenCalledOnce()
      expect(drafts.getQuarantined('note-a')).toMatchObject({ status: 'quarantined', body: 'typed', pendingCommand: null })
    })
  })

  describe('Story 7.16: a delete with a lost answer', () => {
    const lost = () => new TypeError('Failed to fetch')
    const deletion: NoteDeletionResult = { deleted_note_id: 'note-a', notebook_id: NOTEBOOK, account_revision: 13, data_epoch: 4 }
    let queryClient: QueryClient

    beforeEach(() => {
      queryClient = new QueryClient()
      drafts.setQueryClient(queryClient)
      queryClient.setQueryData<NoteListResult>(['notes', NOTEBOOK], { notes: [note('note-a', 'A', 'original', 5)] })
      drafts.hydrate(note('note-a', 'A', 'original', 5))
    })

    const listed = () => queryClient.getQueryData<NoteListResult>(['notes', NOTEBOOK])!.notes.map((n) => n.id)

    it.each([
      ['a lost answer', lost],
      ['a server error', () => new notesApi.NoteApiError('Server Error', 500)],
      ['a timeout', () => new notesApi.NoteApiError('Request Timeout', 408)],
    ])('reports %s as unknown, repeats the identical command and removes the note on its acknowledgement', async (_label, error) => {
      const remove = vi.spyOn(notesApi, 'deleteNote').mockRejectedValueOnce(error()).mockResolvedValueOnce(deletion)

      const first = await drafts.deleteNote('note-a')
      expect(first).toMatchObject({ ok: false, reason: 'unknown', outcomeUnknown: true })
      expect(first.ok ? '' : first.message).toContain('Chưa xác định được ghi chú đã bị xóa hay chưa')
      expect(first.ok ? '' : first.message).not.toContain('giữ nguyên')
      expect(listed()).toEqual(['note-a'])

      expect(await drafts.deleteNote('note-a')).toEqual({ ok: true, deletedNoteId: 'note-a', notebookId: NOTEBOOK })
      expect(remove).toHaveBeenCalledTimes(2)
      expect(remove.mock.calls[1]).toEqual(remove.mock.calls[0])
      expect(drafts.getDraft('note-a')).toBeUndefined()
      expect(listed()).toEqual([])
    })

    it('takes a 404 of the repeated command as deleted', async () => {
      const remove = vi.spyOn(notesApi, 'deleteNote')
        .mockRejectedValueOnce(lost())
        .mockRejectedValueOnce(new notesApi.NoteApiError('Note not found', 404))
      await drafts.deleteNote('note-a')

      expect(await drafts.deleteNote('note-a')).toMatchObject({ ok: true, deletedNoteId: 'note-a' })
      expect(remove.mock.calls[1]).toEqual(remove.mock.calls[0])
      expect(drafts.getDraft('note-a')).toBeUndefined()
      expect(listed()).toEqual([])
    })

    it('stays unknown and keeps the command when the repeat is refused for now', async () => {
      const remove = vi.spyOn(notesApi, 'deleteNote')
        .mockRejectedValueOnce(lost())
        .mockRejectedValueOnce(new notesApi.NoteApiError('Too Many Attempts.', 429))
        .mockResolvedValueOnce(deletion)
      await drafts.deleteNote('note-a')

      const refused = await drafts.deleteNote('note-a')
      expect(refused).toMatchObject({ ok: false, outcomeUnknown: true, message: expect.stringContaining('Quá nhiều yêu cầu') })
      vi.mocked(sync.reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason: 'Không có mạng.' })
      expect(await drafts.deleteNote('note-a')).toMatchObject({ ok: false, outcomeUnknown: true, message: expect.stringContaining('Không có mạng.') })

      expect((await drafts.deleteNote('note-a')).ok).toBe(true)
      expect(remove).toHaveBeenCalledTimes(3)
      expect(remove.mock.calls[2]).toEqual(remove.mock.calls[0])
    })

    it('ends the command when the repeat is refused as a conflict', async () => {
      const remove = vi.spyOn(notesApi, 'deleteNote')
        .mockRejectedValueOnce(lost())
        .mockRejectedValueOnce(versionConflict(note('note-a', 'A', 'theirs', 7)))
        .mockRejectedValueOnce(lost())
      await drafts.deleteNote('note-a')

      const refused = await drafts.deleteNote('note-a')
      expect(refused).toMatchObject({ ok: false, reason: 'conflict' })
      expect(refused).not.toHaveProperty('outcomeUnknown')
      await drafts.deleteNote('note-a')
      expect(remove.mock.calls[2]![1].command_id).not.toBe(remove.mock.calls[0]![1].command_id)
    })

    it('sends a new command once a later save proved that the note still exists', async () => {
      vi.spyOn(notesApi, 'updateNote').mockResolvedValue(mutation(note('note-a', 'A', 'typed', 6)))
      const remove = vi.spyOn(notesApi, 'deleteNote').mockRejectedValueOnce(lost()).mockResolvedValueOnce(deletion)
      drafts.editDraft('note-a', { body: 'typed' })
      await drafts.deleteNote('note-a')
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()

      expect((await drafts.deleteNote('note-a')).ok).toBe(true)
      expect(remove.mock.calls[1]![1]).toMatchObject({ base_content_version: 6 })
      expect(remove.mock.calls[1]![1].command_id).not.toBe(remove.mock.calls[0]![1].command_id)
    })

    it('removes the note when a save in between found it deleted', async () => {
      vi.spyOn(notesApi, 'updateNote').mockRejectedValue(new notesApi.NoteApiError('Note not found', 404))
      const remove = vi.spyOn(notesApi, 'deleteNote').mockRejectedValueOnce(lost())
      drafts.editDraft('note-a', { body: 'typed' })
      await drafts.deleteNote('note-a')
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      await settle()
      expect(drafts.getDraft('note-a')?.status).toBe('remote_deleted')

      expect(await drafts.deleteNote('note-a')).toMatchObject({ ok: true, deletedNoteId: 'note-a' })
      expect(remove).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-a')).toBeUndefined()
    })

    const staleEpoch = () => new notesApi.NoteApiError('Epoch', 409, { message: 'Epoch', code: 'stale_data_epoch' })

    it('stays unknown when the repeat is refused with stale_data_epoch, and sends nothing into the new epoch', async () => {
      const remove = vi.spyOn(notesApi, 'deleteNote').mockRejectedValueOnce(lost()).mockRejectedValueOnce(staleEpoch())
      await drafts.deleteNote('note-a')

      const refused = await drafts.deleteNote('note-a')
      expect(refused).toMatchObject({ ok: false, reason: 'stale_context', outcomeUnknown: true })
      const message = refused.ok ? '' : refused.message
      expect(message).toContain('Chưa xác định được ghi chú đã bị xóa hay chưa')
      expect(message).toContain('Hãy tải lại')
      expect(message).not.toContain('giữ nguyên')
      expect(remove.mock.calls[1]).toEqual(remove.mock.calls[0])

      account.context = { ...account.context!, data_epoch: 5 }
      const held = await drafts.deleteNote('note-a')
      expect(held).toMatchObject({ ok: false, outcomeUnknown: true })
      expect(remove).toHaveBeenCalledTimes(2)
    })

    it('stays unknown when the data epoch changes while the repeat waits for its refusal', async () => {
      vi.spyOn(notesApi, 'deleteNote')
        .mockRejectedValueOnce(lost())
        .mockImplementationOnce(async () => {
          account.context = { ...account.context!, data_epoch: 5 }
          throw staleEpoch()
        })
      await drafts.deleteNote('note-a')

      const refused = await drafts.deleteNote('note-a')
      expect(refused).toMatchObject({ ok: false, reason: 'stale_context', outcomeUnknown: true })
      expect(refused.ok ? '' : refused.message).not.toContain('giữ nguyên')
    })

    it('stays unknown when the preflight of the repeat finds a new data epoch', async () => {
      const remove = vi.spyOn(notesApi, 'deleteNote').mockRejectedValueOnce(lost())
      await drafts.deleteNote('note-a')
      vi.mocked(sync.reconcileBeforeWrite).mockImplementationOnce(async () => {
        account.context = { ...account.context!, data_epoch: 5 }
        await settle()
        return { allowed: true }
      })

      const refused = await drafts.deleteNote('note-a')
      expect(refused).toMatchObject({ ok: false, reason: 'stale_context', outcomeUnknown: true })
      expect(refused.ok ? '' : refused.message).not.toContain('giữ nguyên')
      expect(remove).toHaveBeenCalledOnce()
    })

    it('never sends the command into another data epoch', async () => {
      const remove = vi.spyOn(notesApi, 'deleteNote').mockRejectedValue(lost())
      await drafts.deleteNote('note-a')
      account.context = { ...account.context!, data_epoch: 5 }

      expect(await drafts.deleteNote('note-a')).toMatchObject({ ok: false, reason: 'stale_context' })
      expect(remove).toHaveBeenCalledOnce()
    })
  })

  describe('Story 7.16: a move with a lost answer', () => {
    const TARGET = 'notebook-2'
    const OTHER = 'notebook-3'
    const UNKNOWN = 'Chưa xác định được ghi chú đã được chuyển hay chưa.'
    const lost = () => new TypeError('Failed to fetch')
    const refusal = (status: number, code?: string) =>
      new notesApi.NoteApiError('Refused by server', status, code ? { message: 'Refused', code } as never : undefined)
    const at = (notebookId: string, rowVersion: number, membershipVersion: number) =>
      note('note-a', 'A', 'original', rowVersion, notebookId, 5, membershipVersion)

    beforeEach(() => {
      drafts.setQueryClient(new QueryClient())
      drafts.hydrate(note('note-a', 'A', 'original', 5))
    })

    it('stays unknown through every refusal that does not settle it, then repeats the identical command', async () => {
      const move = vi.spyOn(notesApi, 'moveNote').mockRejectedValueOnce(lost())
      expect(await drafts.moveNote('note-a', TARGET)).toMatchObject({ ok: false, outcomeUnknown: true })

      vi.mocked(sync.reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason: 'Không có mạng.' })
      expect(await drafts.moveNote('note-a', TARGET)).toEqual({
        ok: false, reason: 'blocked', outcomeUnknown: true, message: `${UNKNOWN} Không có mạng.`,
      })
      for (const [error, reason] of [
        [refusal(429), 'Quá nhiều yêu cầu'],
        [refusal(401), 'Hãy đăng nhập lại'],
        [refusal(419), 'Phiên bảo mật'],
        [refusal(423), 'tạm khóa ghi'],
        [refusal(409, 'stale_data_epoch'), 'Hãy tải lại'],
      ] as const) {
        move.mockRejectedValueOnce(error)
        const refused = await drafts.moveNote('note-a', TARGET)
        expect(refused).toMatchObject({ ok: false, outcomeUnknown: true })
        const message = refused.ok ? '' : refused.message
        expect(message.startsWith(UNKNOWN)).toBe(true)
        expect(message).toContain(reason)
        expect(message).not.toContain('giữ nguyên')
      }

      move.mockResolvedValueOnce(mutation(at(TARGET, 6, 2)))
      expect((await drafts.moveNote('note-a', TARGET)).ok).toBe(true)
      expect(new Set(move.mock.calls.map((call) => JSON.stringify(call))).size).toBe(1)
      expect(drafts.getDraft('note-a')?.notebookId).toBe(TARGET)
    })

    it('repeats the lost move first when the owner picks another notebook, then moves the note on', async () => {
      const move = vi.spyOn(notesApi, 'moveNote')
        .mockRejectedValueOnce(lost())
        .mockResolvedValueOnce(mutation(at(TARGET, 6, 2)))
        .mockResolvedValueOnce(mutation(at(OTHER, 7, 3)))
      await drafts.moveNote('note-a', TARGET)

      expect(await drafts.moveNote('note-a', OTHER)).toMatchObject({ ok: true, note: { notebook_id: OTHER } })
      expect(move.mock.calls[1]).toEqual(move.mock.calls[0])
      expect(move.mock.calls[2]![1]).toMatchObject({ notebook_id: OTHER, base_membership_version: 2 })
      expect(move.mock.calls[2]![1].command_id).not.toBe(move.mock.calls[0]![1].command_id)
      expect(drafts.getDraft('note-a')?.notebookId).toBe(OTHER)
    })

    it('says that the first move was applied when the move to another notebook is then refused', async () => {
      vi.spyOn(notesApi, 'moveNote')
        .mockRejectedValueOnce(lost())
        .mockResolvedValueOnce(mutation(at(TARGET, 6, 2)))
        .mockRejectedValueOnce(refusal(429))
      await drafts.moveNote('note-a', TARGET)

      const refused = await drafts.moveNote('note-a', OTHER)
      expect(refused).toMatchObject({ ok: false, earlierMoveApplied: true })
      expect(refused).not.toHaveProperty('outcomeUnknown')
      expect(refused.ok ? '' : refused.message).toContain('Quá nhiều yêu cầu')
      expect(drafts.getDraft('note-a')?.notebookId).toBe(TARGET)
    })

    it('goes on to the chosen notebook when the first target is gone', async () => {
      const move = vi.spyOn(notesApi, 'moveNote')
        .mockRejectedValueOnce(lost())
        .mockRejectedValueOnce(refusal(404))
        .mockResolvedValueOnce(mutation(at(OTHER, 6, 2)))
      await drafts.moveNote('note-a', TARGET)

      expect((await drafts.moveNote('note-a', OTHER)).ok).toBe(true)
      expect(move.mock.calls[2]![1]).toMatchObject({ notebook_id: OTHER, base_membership_version: 1 })
    })

    it('ends the command when the repeat is refused as a conflict', async () => {
      const move = vi.spyOn(notesApi, 'moveNote')
        .mockRejectedValueOnce(lost())
        .mockRejectedValueOnce(versionConflict(at(OTHER, 6, 2)))
        .mockRejectedValueOnce(refusal(429))
      await drafts.moveNote('note-a', TARGET)

      const conflict = await drafts.moveNote('note-a', TARGET)
      expect(conflict).toMatchObject({ ok: false, reason: 'conflict' })
      expect(conflict).not.toHaveProperty('outcomeUnknown')
      expect(await drafts.moveNote('note-a', TARGET)).not.toHaveProperty('outcomeUnknown')
      expect(move.mock.calls[2]![1].command_id).not.toBe(move.mock.calls[0]![1].command_id)
    })

    it('drops the command once a newer membership of the note is known', async () => {
      const move = vi.spyOn(notesApi, 'moveNote').mockRejectedValueOnce(lost()).mockResolvedValueOnce(mutation(at(OTHER, 7, 3)))
      await drafts.moveNote('note-a', TARGET)
      drafts.hydrate(at(TARGET, 6, 2))

      vi.mocked(sync.reconcileBeforeWrite).mockResolvedValueOnce({ allowed: false, reason: 'Không có mạng.' })
      expect(await drafts.moveNote('note-a', OTHER)).not.toHaveProperty('outcomeUnknown')
      expect((await drafts.moveNote('note-a', OTHER)).ok).toBe(true)
      expect(move).toHaveBeenCalledTimes(2)
      expect(move.mock.calls[1]![1]).toMatchObject({ notebook_id: OTHER, base_membership_version: 2 })
    })

    it('never sends the command into another data epoch and still calls it unknown', async () => {
      const move = vi.spyOn(notesApi, 'moveNote').mockRejectedValueOnce(lost())
      await drafts.moveNote('note-a', TARGET)
      vi.mocked(sync.reconcileBeforeWrite).mockImplementationOnce(async () => {
        account.context = { ...account.context!, data_epoch: 5 }
        return { allowed: true }
      })
      expect(await drafts.moveNote('note-a', TARGET)).toMatchObject({ ok: false, reason: 'stale_context', outcomeUnknown: true })
      expect(move).toHaveBeenCalledOnce()
    })

    it.each(['move', 'delete'] as const)('a lost %s stays unknown when the restore drops the draft during the retry', async (kind) => {
      vi.spyOn(notesApi, 'moveNote').mockRejectedValue(lost())
      vi.spyOn(notesApi, 'deleteNote').mockRejectedValue(lost())
      const run = () => kind === 'move' ? drafts.moveNote('note-a', TARGET) : drafts.deleteNote('note-a')
      await run()
      const release = deferred<{ allowed: boolean }>()
      vi.mocked(sync.reconcileBeforeWrite).mockReturnValueOnce(release.promise)
      const retry = run()
      await settle()
      drafts.reset('logout')
      release.resolve({ allowed: true })

      expect(await retry).toMatchObject({ ok: false, reason: 'stale_context', outcomeUnknown: true })
    })

    it('a delete settles the lost move first and carries the version it returned', async () => {
      const move = vi.spyOn(notesApi, 'moveNote').mockRejectedValueOnce(lost()).mockResolvedValueOnce(mutation(at(TARGET, 6, 2)))
      const remove = vi.spyOn(notesApi, 'deleteNote')
        .mockResolvedValueOnce({ deleted_note_id: 'note-a', notebook_id: TARGET, account_revision: 13, data_epoch: 4 })
      await drafts.moveNote('note-a', TARGET)

      expect((await drafts.deleteNote('note-a')).ok).toBe(true)
      expect(move.mock.calls[1]).toEqual(move.mock.calls[0])
      expect(remove.mock.calls[0]![1]).toMatchObject({ base_membership_version: 2 })
    })

    it('a delete is not sent while the move stays unknown', async () => {
      vi.spyOn(notesApi, 'moveNote').mockRejectedValue(lost())
      const remove = vi.spyOn(notesApi, 'deleteNote')
      await drafts.moveNote('note-a', TARGET)

      const refused = await drafts.deleteNote('note-a')
      expect(refused).toMatchObject({ ok: false, reason: 'unknown', message: expect.stringContaining(UNKNOWN) })
      expect(refused).not.toHaveProperty('outcomeUnknown')
      expect(remove).not.toHaveBeenCalled()
      expect(drafts.getDraft('note-a')).toBeDefined()
    })
  })

  describe('Story 7.16: texts of a refused save, move or delete', () => {
    it.each([
      [404, 'không còn tồn tại'],
      [400, 'không được chấp nhận'],
      [423, 'tạm khóa ghi'],
      [429, 'Quá nhiều yêu cầu'],
    ])('a move refused with %i shows no server text', async (status, reason) => {
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      vi.spyOn(notesApi, 'moveNote').mockRejectedValue(new notesApi.NoteApiError('Refused by server', status))
      const outcome = await drafts.moveNote('note-a', 'notebook-2')
      const message = outcome.ok ? '' : outcome.message
      expect(message).toContain(reason)
      expect(message).not.toContain('Refused')
    })

    it.each([
      [400, undefined, 'không được chấp nhận'],
      [423, undefined, 'tạm khóa ghi'],
      [422, { title: ['The title field must be a string.'] }, 'Tiêu đề không hợp lệ.'],
      [422, { title: ['Tiêu đề tối đa 255 ký tự.'] }, 'Tiêu đề tối đa 255 ký tự.'],
      [422, { command_id: ['The command_id field is required.'] }, 'không hợp lệ'],
    ])('a save refused with %i shows a Vietnamese reason', async (status, errors, reason) => {
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      vi.spyOn(notesApi, 'updateNote').mockRejectedValue(new notesApi.NoteApiError(
        'Refused by server', status, undefined, errors ? { message: 'Validation failed', errors } : undefined,
      ))
      drafts.editDraft('note-a', { body: 'typed' })
      await drafts.save('note-a')
      const message = drafts.getDraft('note-a')?.error?.message
      expect(message).toContain(reason)
      expect(message).not.toMatch(/Refused|Validation|The /)
    })
  })

  describe('Story 7.6: a delete after a save with a lost answer', () => {
    const lost = () => new TypeError('Failed to fetch')
    const deletion: NoteDeletionResult = { deleted_note_id: 'note-a', notebook_id: NOTEBOOK, account_revision: 13, data_epoch: 4 }

    async function lostSave(update: ReturnType<typeof vi.spyOn>) {
      drafts.setQueryClient(new QueryClient())
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { body: 'typed' })
      drafts.flush('note-a')
      await settle()
      expect(update).toHaveBeenCalledOnce()
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'error', error: { kind: 'network' } })
    }

    it('repeats the save once and sends one delete with the version it returned', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockRejectedValueOnce(lost())
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'typed', 6)))
      const remove = vi.spyOn(notesApi, 'deleteNote').mockResolvedValue(deletion)
      await lostSave(update)
      // Newer text goes with the note: only the unanswered command is repeated.
      drafts.editDraft('note-a', { body: 'typed and newer' })

      expect(await drafts.deleteNote('note-a')).toMatchObject({ ok: true })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 3)

      expect(update).toHaveBeenCalledTimes(2)
      expect(update.mock.calls[1]).toEqual(update.mock.calls[0])
      expect(remove).toHaveBeenCalledExactlyOnceWith('note-a', expect.objectContaining({ base_content_version: 6 }))
      expect(drafts.getDraft('note-a')).toBeUndefined()
    })

    it('sends no delete when the answer is lost again, and keeps the command', async () => {
      const update = vi.spyOn(notesApi, 'updateNote').mockRejectedValue(lost())
      const remove = vi.spyOn(notesApi, 'deleteNote')
      await lostSave(update)

      const outcome = await drafts.deleteNote('note-a')
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS * 3)

      expect(outcome).toMatchObject({ ok: false, reason: 'unknown', message: expect.stringContaining('lần lưu trước') })
      expect(remove).not.toHaveBeenCalled()
      expect(update).toHaveBeenCalledTimes(2)
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'error', body: 'typed', pendingCommand: { revision: 1 } })
    })

    it('still refuses the delete when another device changed the note', async () => {
      const theirs = note('note-a', 'A', 'theirs', 7)
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockRejectedValueOnce(lost())
        .mockRejectedValueOnce(versionConflict(theirs))
      const remove = vi.spyOn(notesApi, 'deleteNote')
      await lostSave(update)

      expect(await drafts.deleteNote('note-a')).toMatchObject({ ok: false, reason: 'conflict', snapshot: theirs })
      expect(remove).not.toHaveBeenCalled()
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'conflict', body: 'typed', conflictSnapshot: theirs })
    })

    it('still refuses the delete when another device changed the note after the repeated save', async () => {
      const theirs = note('note-a', 'A', 'theirs', 7)
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockRejectedValueOnce(lost())
        .mockResolvedValueOnce(mutation(note('note-a', 'A', 'typed', 6)))
      const remove = vi.spyOn(notesApi, 'deleteNote').mockRejectedValue(versionConflictOn(theirs, 'row'))
      await lostSave(update)

      expect(await drafts.deleteNote('note-a')).toMatchObject({ ok: false, reason: 'conflict' })
      expect(remove).toHaveBeenCalledExactlyOnceWith('note-a', expect.objectContaining({ base_content_version: 6 }))
      expect(drafts.getDraft('note-a')).toBeDefined()
    })

    it('reports a note deleted elsewhere as not found and sends no delete', async () => {
      const update = vi.spyOn(notesApi, 'updateNote')
        .mockRejectedValueOnce(lost())
        .mockRejectedValueOnce(new notesApi.NoteApiError('Note not found', 404))
      const remove = vi.spyOn(notesApi, 'deleteNote')
      await lostSave(update)

      expect(await drafts.deleteNote('note-a')).toMatchObject({ ok: false, reason: 'not_found' })
      expect(remove).not.toHaveBeenCalled()
      expect(drafts.getDraft('note-a')?.status).toBe('remote_deleted')
    })
  })

  describe('Story 7.6: an answer that arrives while the session is checked, with the real sync store and a fake fetch', () => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
    const owner = { id: 42, name: 'Owner', email: 'owner@example.test' }

    afterEach(() => {
      sync.stop()
      vi.unstubAllGlobals()
    })

    /** A save on the wire and a session check that has not been answered. */
    async function saveDuringSessionCheck() {
      vi.mocked(sync.reconcileBeforeWrite).mockRestore()
      vi.mocked(sync.recordMutationAck).mockRestore()
      sync.setQueryClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }))
      const firstSave = deferred<Response>()
      const session = deferred<Response>()
      const saves: Array<Record<string, unknown>> = []
      const context = { ...account.context! }
      vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
        if (input === '/api/v1/account') return json(context)
        if (input === '/api/v1/session') return session.promise
        const request = JSON.parse(String(init?.body)) as Record<string, unknown>
        saves.push(request)
        return saves.length === 1
          ? firstSave.promise
          : json(mutation(note('note-a', 'A', String(request.body), 5 + saves.length)))
      }))
      drafts.hydrate(note('note-a', 'A', 'original', 5))
      drafts.editDraft('note-a', { body: 'one' })
      drafts.flush('note-a')
      await vi.advanceTimersByTimeAsync(0)
      expect(saves).toHaveLength(1)
      const refreshed = auth.refreshSession()
      expect(auth.status).toBe('loading')
      return {
        saves,
        async answerSave() {
          firstSave.resolve(json(mutation(note('note-a', 'A', 'one', 6))))
          await vi.advanceTimersByTimeAsync(0)
        },
        async answerSession() {
          session.resolve(json({ owner }))
          await refreshed
        },
      }
    }

    it('is accepted for the same owner and generation, and the next edit is saved', async () => {
      const view = await saveDuringSessionCheck()
      await view.answerSave()

      expect(auth.status).toBe('loading')
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', acknowledgedVersion: 6, error: null })
      expect(sync.lastRevision).toBe(12)

      await view.answerSession()
      drafts.editDraft('note-a', { body: 'two' })
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      expect(view.saves).toHaveLength(2)
      expect(view.saves[1]).toMatchObject({ base_version: 6, body: 'two' })
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'saved', body: 'two' })
    })

    it('is refused for another generation', async () => {
      const view = await saveDuringSessionCheck()
      auth.generation = 4
      await view.answerSave()

      expect(Object.values(drafts.drafts)[0]).toMatchObject({ status: 'quarantined', acknowledgedVersion: 5 })
      expect(sync.lastRevision).toBe(11)
      expect(view.saves).toHaveLength(1)
    })
  })
})

function versionConflictOn(current: Note, compared: 'membership' | 'row'): notesApi.NoteApiError {
  return new notesApi.NoteApiError('Version conflict', 409, {
    message: 'Version conflict',
    code: 'version_conflict',
    resource_id: current.id,
    current_version: compared === 'membership' ? current.membership_version : current.row_version,
    current_snapshot: current,
  })
}

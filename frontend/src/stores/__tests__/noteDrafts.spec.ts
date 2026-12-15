import { QueryClient } from '@tanstack/vue-query'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as authApi from '../../api/auth'
import * as challengesApi from '../../api/challenges'
import type { Notebook, NotebookListResult } from '../../api/notebooks'
import * as notesApi from '../../api/notes'
import type { Note, NoteDeletionResult, NoteListResult, NoteMutationResult } from '../../api/notes'
import { useAccountStore } from '../account'
import { useAuthStore } from '../auth'
import { NOTE_SAVE_DELAY_MS, useNoteDraftsStore } from '../noteDrafts'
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
      expect(drafts.getDraft('note-a')).toMatchObject({ status: 'blocked', body: 'kept', error: { kind: 'preflight' } })

      account.context!.write_state = 'open'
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

import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import * as accountApi from '../../api/account'
import * as authApi from '../../api/auth'
import * as backupApi from '../../api/backup'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import { useBackupImportStore } from '../../stores/backupImport'
import { useJournalDraftsStore } from '../../stores/journalDrafts'
import { useNoteDraftsStore } from '../../stores/noteDrafts'
import { useSyncStore, type SyncStatus } from '../../stores/sync'
import AppShell from '../AppShell.vue'

const page = { template: '<div />' }

describe('AppShell unsaved drafts', () => {
  let account: ReturnType<typeof useAccountStore>
  let sync: ReturnType<typeof useSyncStore>
  let noteDrafts: ReturnType<typeof useNoteDraftsStore>
  let journalDrafts: ReturnType<typeof useJournalDraftsStore>
  let logOut: { mock: { calls: unknown[][] } }
  let wrapper: ReturnType<typeof mount> | null = null

  beforeEach(() => {
    vi.restoreAllMocks()
    setActivePinia(createPinia())
    const auth = useAuthStore()
    auth.owner = { id: 1, name: 'Owner', email: 'owner@example.test' }
    auth.status = 'authenticated'
    auth.generation = 1
    logOut = vi.spyOn(auth, 'logOut').mockResolvedValue(undefined)

    account = useAccountStore()
    account.status = 'ready'
    account.context = {
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-11-28',
      week: { start_date: '2026-11-23', end_date: '2026-11-29' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    }

    sync = useSyncStore()
    vi.spyOn(sync, 'start').mockResolvedValue(true)
    noteDrafts = useNoteDraftsStore()
    journalDrafts = useJournalDraftsStore()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  async function mountShell(start = '/notes') {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/notes', component: page },
        { path: '/today', component: page },
        { path: '/challenges', component: page },
        { path: '/challenges/:id', component: page },
        { path: '/settings', component: page },
        { path: '/sign-in', component: page, meta: { public: true } },
      ],
    })
    await router.push(start)
    wrapper = mount(AppShell, { attachTo: document.body, global: { plugins: [router] } })
    await flushPromises()
    return wrapper
  }

  function unsavedNote(body = 'Chưa lưu'): string {
    const id = noteDrafts.createDraft('notebook-1')!
    noteDrafts.editDraft(id, { body })
    return id
  }

  function fireBeforeUnload(): boolean {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }

  async function clickLogOut() {
    await wrapper!.findAll('button').find((button) => button.text() === 'Đăng xuất')!.trigger('click')
    await flushPromises()
  }

  const overlay = () => wrapper!.find('[data-testid="note-search-overlay"]')

  function pressShortcut(modifier: 'ctrlKey' | 'metaKey' = 'ctrlKey'): boolean {
    const event = new KeyboardEvent('keydown', { key: 'k', [modifier]: true, bubbles: true, cancelable: true })
    ;(document.activeElement ?? document.body).dispatchEvent(event)
    return event.defaultPrevented
  }

  it.each(['/notes', '/today'])('opens the search overlay from the header button on %s', async (path) => {
    await mountShell(path)
    expect(overlay().exists()).toBe(false)

    await wrapper!.get('[data-testid="search-button"]').trigger('click')

    expect(overlay().exists()).toBe(true)
  })

  it.each(['ctrlKey', 'metaKey'] as const)('opens the search overlay with %s+K and ignores it while open', async (modifier) => {
    await mountShell('/today')

    expect(pressShortcut(modifier)).toBe(true)
    await flushPromises()
    await wrapper!.get('[data-testid="note-search-input"]').setValue(' ')
    const field = wrapper!.get('[data-testid="note-search-input"]').element

    pressShortcut(modifier)
    await flushPromises()

    expect(wrapper!.findAll('[data-testid="note-search-overlay"]')).toHaveLength(1)
    expect(wrapper!.get('[data-testid="note-search-input"]').element).toBe(field)
  })

  it('Story 7.9: ignores the search shortcut over an alertdialog', async () => {
    await mountShell('/notes')
    const alertDialog = document.createElement('div')
    alertDialog.setAttribute('role', 'alertdialog')
    document.body.append(alertDialog)
    try {
      pressShortcut()
      await flushPromises()
      expect(overlay().exists()).toBe(false)
    } finally {
      alertDialog.remove()
    }

    pressShortcut()
    await flushPromises()
    expect(overlay().exists()).toBe(true)
  })

  it('has no search on a public page', async () => {
    useAuthStore().status = 'guest'
    await mountShell('/sign-in')

    expect(pressShortcut()).toBe(false)
    await flushPromises()

    expect(wrapper!.find('[data-testid="search-button"]').exists()).toBe(false)
    expect(overlay().exists()).toBe(false)
  })

  it('opens a result on the /notes deep link of its notebook and note', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      results: [{ id: 'note-9', notebook_id: 'nb-7', notebook_name: 'Vở', label: 'Nhãn', snippet: '', row_version: 3 }],
    }))))
    await mountShell('/today')
    await wrapper!.get('[data-testid="search-button"]').trigger('click')
    await wrapper!.get('[data-testid="note-search-input"]').setValue('nhãn')
    await flushPromises()

    await wrapper!.get('[data-testid="note-search-result"]').trigger('click')
    await flushPromises()

    const route = wrapper!.vm.$router.currentRoute.value
    expect(route.path).toBe('/notes')
    expect(route.query).toEqual({ notebook: 'nb-7', note: 'note-9' })
    expect(overlay().exists()).toBe(false)
    vi.unstubAllGlobals()
  })

  it.each(['note', 'journal'])('warns before unload and asks before logout with an unsaved %s draft', async (kind) => {
    await mountShell()
    if (kind === 'note') unsavedNote()
    else vi.spyOn(journalDrafts, 'hasUnsavedDrafts').mockReturnValue(true)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)

    expect(fireBeforeUnload()).toBe(true)
    await clickLogOut()
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(logOut).not.toHaveBeenCalled()
    noteDrafts.reset()
  })

  it.each(['/notes', '/today'])('shows the app-wide restore lock on %s while the account is locked, and removes it once open and settled', async (path) => {
    await mountShell(path)
    expect(wrapper!.find('[data-testid="restore-status-banner"]').exists()).toBe(false)
    expect(wrapper!.get('#main-content').attributes('data-write-locked')).toBe('false')

    account.context = { ...account.context!, write_state: 'locked_for_import' }
    await flushPromises()

    const lock = wrapper!.get('[data-testid="restore-status-banner"]')
    expect(lock.attributes('role')).toBe('status')
    expect(lock.attributes('aria-live')).toBe('assertive')
    expect(wrapper!.get('#main-content').attributes('data-write-locked')).toBe('true')
    expect(sync.writeFenceHeld).toBe(true)

    account.context = { ...account.context!, write_state: 'open' }
    await flushPromises()
    expect(wrapper!.find('[data-testid="restore-status-banner"]').exists()).toBe(false)
    expect(wrapper!.get('#main-content').attributes('data-write-locked')).toBe('false')
  })

  it('keeps the lock while the account is open but the restore outcome is unknown', async () => {
    await mountShell('/today')
    const restore = useBackupImportStore()
    vi.spyOn(backupApi, 'importBackup').mockRejectedValue(new backupApi.BackupImportError('mất kết nối', 'unknown_outcome', null, 'op'))

    await restore.confirm({ file: new Blob(['{}']), fingerprint: 'a'.repeat(64) })
    await flushPromises()

    expect(wrapper!.get('[data-testid="restore-status-banner"]').attributes('data-kind')).toBe('unknown')
    expect(wrapper!.get('#main-content').attributes('data-write-locked')).toBe('true')
    expect(wrapper!.get('[data-testid="restore-status-check"]').text()).toBe('Kiểm tra kết quả')
  })

  it('neither warns nor asks when all drafts are saved', async () => {
    await mountShell()
    const confirm = vi.spyOn(window, 'confirm')

    expect(fireBeforeUnload()).toBe(false)
    await clickLogOut()
    expect(confirm).not.toHaveBeenCalled()
    expect(logOut).toHaveBeenCalledTimes(1)
  })

  async function expireSession() {
    vi.spyOn(authApi, 'getSession').mockResolvedValue(null)
    await useAuthStore().refreshSession()
    await flushPromises()
  }

  function unsavedJournal(text: string) {
    journalDrafts.hydrate({ challenge_id: 'challenge-a', local_date: '2026-11-28', journal: 'cũ', journal_version: 1 })
    journalDrafts.setDraftText('challenge-a', '2026-11-28', text)
  }

  const unsavedLine = () => wrapper!.find('[data-testid="session-expired-unsaved"]')

  it('Story 7.13: the expired gate links to the sign-in page with the current path and its query', async () => {
    await mountShell('/notes?notebook=nb-1&note=note-9&pane=editor')

    await expireSession()

    await wrapper!.get('#session-expired-gate a').trigger('click')
    await flushPromises()
    const route = wrapper!.vm.$router.currentRoute.value
    expect(route.path).toBe('/sign-in')
    expect(route.query).toEqual({ redirect: '/notes?notebook=nb-1&note=note-9&pane=editor' })
  })

  it.each(['note', 'journal'])('Story 7.13: the expired gate says that a %s draft is unsaved without its content, and unload asks', async (kind) => {
    await mountShell()
    if (kind === 'note') unsavedNote('nội dung bí mật')
    else unsavedJournal('nội dung bí mật')

    await expireSession()

    expect(unsavedLine().text()).toBe('Còn thay đổi chưa lưu trong tab này. Hãy đăng nhập lại ở đây, đừng tải lại hoặc đóng trang.')
    expect(wrapper!.html()).not.toContain('bí mật')
    expect(wrapper!.html()).not.toContain('owner@example.test')
    expect(fireBeforeUnload()).toBe(true)

    // The draft is still only in this tab while the owner signs in.
    await wrapper!.vm.$router.push('/sign-in')
    expect(fireBeforeUnload()).toBe(true)
  })

  it('Story 7.13: the expired gate neither speaks of unsaved changes nor asks before unload without a draft to keep', async () => {
    await mountShell()
    journalDrafts.hydrate({ challenge_id: 'challenge-a', local_date: '2026-11-28', journal: 'đã lưu', journal_version: 1 })
    noteDrafts.createDraft('notebook-1')

    await expireSession()

    expect(wrapper!.find('#session-expired-gate').exists()).toBe(true)
    expect(unsavedLine().exists()).toBe(false)
    expect(fireBeforeUnload()).toBe(false)
  })

  /** Real store saves, stopped at the preflight so that each attempted save is counted once. */
  function watchSaves() {
    return vi.spyOn(sync, 'reconcileBeforeWrite').mockReturnValue(new Promise(() => {}))
  }

  it('flushes every unsaved note once when the browser comes back online', async () => {
    const preflight = watchSaves()
    await mountShell()
    sync.isOnline = false
    await flushPromises()
    unsavedNote('một')
    unsavedNote('hai')
    const conflicted = unsavedNote('xung đột')
    noteDrafts.getDraft(conflicted)!.status = 'conflict'
    const quarantined = unsavedNote('cách ly')
    noteDrafts.getDraft(quarantined)!.status = 'quarantined'
    expect(preflight).not.toHaveBeenCalled()

    sync.isOnline = true
    await flushPromises()

    expect(preflight).toHaveBeenCalledTimes(2)
    noteDrafts.reset()
  })

  it.each(['paused', 'error'] as const)('Story 7.6: flushes once when the sync works again after %s, and not on the next normal poll', async (interruption) => {
    const flushAll = vi.spyOn(noteDrafts, 'flushAll').mockImplementation(() => {})
    await mountShell()
    const pass = async (...statuses: Array<typeof sync.syncStatus>) => {
      for (const status of statuses) {
        sync.syncStatus = status
        await flushPromises()
      }
    }
    await pass('syncing', 'synced')
    expect(flushAll).not.toHaveBeenCalled()

    await pass(interruption, 'syncing')
    expect(flushAll).not.toHaveBeenCalled()
    await pass('synced')
    expect(flushAll).toHaveBeenCalledTimes(1)

    await pass('syncing', 'synced')
    expect(flushAll).toHaveBeenCalledTimes(1)
  })

  it('keeps the open view while the session is checked again, and hides it only once it ended', async () => {
    const auth = useAuthStore()
    await mountShell()
    const view = wrapper!.get('main').element.firstElementChild!
    auth.status = 'loading'
    await flushPromises()

    expect(wrapper!.get('main').element.firstElementChild).toBe(view)
    expect(wrapper!.find('#session-expired-gate').exists()).toBe(false)
    expect(wrapper!.find('#primary-navigation').exists()).toBe(true)
    expect(wrapper!.find('[data-testid="search-button"]').exists()).toBe(true)

    auth.owner = null
    auth.status = 'guest'
    await flushPromises()
    expect(view.isConnected).toBe(false)
    expect(wrapper!.find('#session-expired-gate').exists()).toBe(true)
    expect(wrapper!.find('#primary-navigation').exists()).toBe(false)
  })

  it.each(['unknown', 'loading'] as const)('does not call the session expired before its first check answered (%s)', async (status) => {
    const auth = useAuthStore()
    auth.owner = null
    auth.status = status
    await mountShell()

    expect(wrapper!.find('#session-expired-gate').exists()).toBe(false)
    expect(wrapper!.find('#primary-navigation').exists()).toBe(false)
    expect(wrapper!.get('main').text()).toBe('Đang kiểm tra phiên đăng nhập…')
  })

  it('Story 7.6: keeps the interruption until the session is confirmed', async () => {
    const flushAll = vi.spyOn(noteDrafts, 'flushAll').mockImplementation(() => {})
    const auth = useAuthStore()
    await mountShell()
    sync.syncStatus = 'paused'
    auth.status = 'loading'
    sync.syncStatus = 'synced'
    await flushPromises()
    expect(flushAll).not.toHaveBeenCalled()

    auth.status = 'authenticated'
    sync.syncStatus = 'syncing'
    sync.syncStatus = 'synced'
    await flushPromises()
    expect(flushAll).toHaveBeenCalledTimes(1)
  })

  it('Story 7.17 AC-5: announces only the changes to and from offline and error, never a normal poll', async () => {
    sync.syncStatus = 'synced'
    await mountShell()
    const live = () => wrapper!.get('[data-testid="sync-announcement"]')
    const shown = () => wrapper!.get('[data-testid="sync-status"]')
    expect([live().attributes('role'), live().attributes('aria-live')]).toEqual(['status', 'polite'])
    expect([shown().attributes('role'), shown().attributes('aria-live')]).toEqual([undefined, undefined])

    const heard: string[] = []
    const observer = new MutationObserver(() => heard.push(live().text()))
    observer.observe(live().element, { childList: true, characterData: true, subtree: true })
    const pass = async (...statuses: SyncStatus[]) => {
      for (const status of statuses) {
        sync.syncStatus = status
        await flushPromises()
      }
    }

    await pass('syncing', 'synced', 'syncing')
    expect(shown().text()).toContain('Đang đồng bộ')
    await pass('synced')
    expect(shown().text()).toContain('Đã đồng bộ')
    expect(live().text()).toBe('')
    expect(heard).toEqual([])

    // An error that repeats on every poll is announced once.
    await pass('syncing', 'error', 'syncing', 'error')
    expect(shown().text()).toContain('Lỗi đồng bộ')
    expect(heard).toEqual(['Đồng bộ bị lỗi.'])
    await pass('syncing', 'synced', 'syncing', 'synced')
    expect(heard).toEqual(['Đồng bộ bị lỗi.', 'Đã đồng bộ lại.'])

    sync.isOnline = false
    await pass('paused')
    expect(shown().text()).toContain('Ngoại tuyến')
    sync.isOnline = true
    await pass('syncing', 'synced', 'syncing', 'synced')
    expect(heard).toEqual(['Đồng bộ bị lỗi.', 'Đã đồng bộ lại.', 'Đang ngoại tuyến.', 'Đã đồng bộ lại.'])
    observer.disconnect()
  })

  it.each([
    ['/today', '/today'],
    ['/notes?notebook=nb-1&note=note-9', '/notes'],
    ['/challenges', '/challenges'],
    ['/challenges/challenge-a', '/challenges'],
    ['/settings', '/settings'],
  ])('Story 7.17 AC-5: on %s only the section %s is marked as open', async (path, section) => {
    await mountShell(path)
    const current = wrapper!.findAll('#primary-navigation [aria-current="page"]')
    expect(current.map((link) => link.attributes('href'))).toEqual([section])
  })

  it('Story 7.17 AC-6: the pulse of the sync sign stops when the owner prefers less motion', async () => {
    await mountShell()
    sync.syncStatus = 'syncing'
    await flushPromises()
    expect(wrapper!.get('[data-testid="sync-status"] .animate-pulse').classes()).toContain('motion-reduce:animate-none')
  })

  it('flushes when the write state reopens, and sends nothing while it is closed or offline', async () => {
    const preflight = watchSaves()
    await mountShell()
    account.context = { ...account.context!, write_state: 'locked_for_import' }
    await flushPromises()
    unsavedNote()

    sync.isOnline = false
    await flushPromises()
    sync.isOnline = true
    await flushPromises()
    expect(preflight).not.toHaveBeenCalled()

    sync.isOnline = false
    account.context = { ...account.context!, write_state: 'open' }
    await flushPromises()
    expect(preflight).not.toHaveBeenCalled()

    sync.isOnline = true
    await flushPromises()
    expect(preflight).toHaveBeenCalledTimes(1)
    noteDrafts.reset()
  })
})

describe('Story 7.7: a logout that fails, with the real auth and sync stores', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.useFakeTimers()
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('AC-5: polls again after a 401 during the logout stopped the coordinator, and finds the ended session', async () => {
    const context: accountApi.AccountContext = {
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-11-28',
      week: { start_date: '2026-11-23', end_date: '2026-11-29' },
      account_revision: 1,
      data_epoch: 1,
      write_state: 'open',
    }
    const auth = useAuthStore()
    auth.owner = { id: 1, name: 'Owner', email: 'owner@example.test' }
    auth.status = 'authenticated'
    auth.generation = 1
    const account = useAccountStore()
    account.context = context
    account.status = 'ready'
    const sync = useSyncStore()

    const read = vi.spyOn(accountApi, 'getAccountContext').mockResolvedValueOnce(context)
      .mockRejectedValue(new accountApi.AccountContextError('unauthenticated', 401))
    const getSession = vi.spyOn(authApi, 'getSession').mockResolvedValue(null)
    let loseAnswer!: (error: Error) => void
    vi.spyOn(authApi, 'logout').mockReturnValue(new Promise((_resolve, reject) => { loseAnswer = reject }))

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/today', component: page },
        { path: '/sign-in', component: page, meta: { public: true } },
      ],
    })
    await router.push('/today')
    const wrapper = mount(AppShell, { global: { plugins: [router] } })
    try {
      await vi.advanceTimersByTimeAsync(0)
      expect(sync.syncStatus).toBe('synced')

      await wrapper.findAll('button').find((button) => button.text() === 'Đăng xuất')!.trigger('click')
      await vi.advanceTimersByTimeAsync(5000)
      // The logout is still pending, so the 401 stops the coordinator without a session check.
      expect(read).toHaveBeenCalledTimes(2)
      expect(getSession).not.toHaveBeenCalled()
      expect(sync.syncStatus).toBe('idle')
      expect(auth.status).toBe('authenticated')

      loseAnswer(new Error('response lost'))
      await vi.advanceTimersByTimeAsync(5000)

      expect(read).toHaveBeenCalledTimes(3)
      expect(getSession).toHaveBeenCalledTimes(1)
      expect(auth.status).toBe('guest')
      expect(account.context).toBeNull()
      expect(wrapper.find('#session-expired-gate').exists()).toBe(true)
    } finally {
      wrapper.unmount()
      sync.stop()
    }
  })
})

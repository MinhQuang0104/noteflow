import { QueryClient } from '@tanstack/vue-query'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as accountApi from '../../api/account'
import type { AccountContext } from '../../api/account'
import type { NoteSearchResult } from '../../api/notes'
import { useAuthStore } from '../../stores/auth'
import { useSyncStore } from '../../stores/sync'
import NoteSearchOverlay from '../NoteSearchOverlay.vue'

const result = (id: string, label: string, extra: Partial<NoteSearchResult> = {}): NoteSearchResult => ({
  id,
  notebook_id: 'nb-1',
  notebook_name: 'Vở học tập',
  label,
  snippet: `Đoạn trích của ${label}`,
  row_version: 1,
  ...extra,
})

interface PendingSearch {
  url: string
  signal: AbortSignal | undefined
  respond(results: NoteSearchResult[], status?: number): Promise<void>
}

describe('NoteSearchOverlay', () => {
  let searches: PendingSearch[]
  let wrapper: VueWrapper | null
  let opener: HTMLButtonElement

  beforeEach(() => {
    setActivePinia(createPinia())
    searches = []
    wrapper = null
    // A response arrives only when the test sends it, and an aborted request still gets one.
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => new Promise<Response>((resolve) => {
      searches.push({
        url,
        signal: init?.signal ?? undefined,
        async respond(results, status = 200) {
          resolve(new Response(JSON.stringify(status === 200 ? { results } : { message: 'Lỗi' }), { status }))
          await flushPromises()
        },
      })
    })))
    opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function open() {
    wrapper = mount(NoteSearchOverlay, { attachTo: document.body })
    return wrapper
  }

  const input = () => wrapper!.get<HTMLInputElement>('[data-testid="note-search-input"]')
  const options = () => wrapper!.findAll('[data-testid="note-search-result"]')
  const labels = () => options().map((option) => option.get('[data-testid="note-search-label"]').text())

  it('focuses the query field labelled as searching every saved note and prompts without a request', async () => {
    open()
    await flushPromises()

    expect(document.activeElement).toBe(input().element)
    expect(wrapper!.get(`label[for="${input().element.id}"]`).text()).toBe('Tìm trong tất cả ghi chú đã lưu')
    expect(input().attributes('maxlength')).toBe('200')
    expect(wrapper!.get('[data-testid="note-search-prompt"]').text()).toContain('Nhập từ khóa để tìm')

    await input().setValue('   ')
    expect(searches).toHaveLength(0)
    expect(wrapper!.find('[data-testid="note-search-prompt"]').exists()).toBe(true)
  })

  it('shows label, notebook and snippet as plain text', async () => {
    open()
    await input().setValue('  tiếng anh ')
    expect(new URL(searches[0]!.url, 'http://x').searchParams.get('q')).toBe('tiếng anh')

    await searches[0]!.respond([result('n1', '<b>Nhãn</b>', { snippet: '<img src=x onerror=alert(1)>' })])

    const option = options()[0]!
    expect(option.get('[data-testid="note-search-label"]').text()).toBe('<b>Nhãn</b>')
    expect(option.get('[data-testid="note-search-notebook"]').text()).toBe('Vở học tập')
    expect(option.get('[data-testid="note-search-snippet"]').text()).toBe('<img src=x onerror=alert(1)>')
    expect(option.find('img').exists()).toBe(false)
    expect(option.find('b').exists()).toBe(false)
  })

  it('shows an empty state that offers no note creation', async () => {
    open()
    await input().setValue('không có')
    await searches[0]!.respond([])

    expect(wrapper!.get('[data-testid="note-search-empty"]').text()).toBe('Không tìm thấy ghi chú phù hợp.')
    expect(wrapper!.text()).not.toContain('Ghi chú mới')
    expect(wrapper!.findAll('button').map((button) => button.text())).toEqual(['Đóng'])
  })

  it('discards a slower earlier response that arrives after a later one', async () => {
    open()
    await input().setValue('học')
    await input().setValue('học tiếng')
    expect(searches[0]!.signal?.aborted).toBe(true)

    await searches[1]!.respond([result('n2', 'Mới nhất')])
    await searches[0]!.respond([result('n1', 'Cũ')])

    expect(labels()).toEqual(['Mới nhất'])
  })

  it('drops the results of a previous query at once and after the query is cleared', async () => {
    open()
    await input().setValue('học')
    await searches[0]!.respond([result('n1', 'Cũ')])

    await input().setValue('học tiếng')
    expect(options()).toHaveLength(0)
    await input().setValue('')
    await searches[1]!.respond([result('n2', 'Muộn')])

    expect(options()).toHaveLength(0)
    expect(wrapper!.find('[data-testid="note-search-prompt"]').exists()).toBe(true)
  })

  it('reports a failed search without calling it empty and retries the same query', async () => {
    open()
    await input().setValue('học')
    await searches[0]!.respond([], 500)

    expect(wrapper!.get('[data-testid="note-search-error"]').text()).toContain('Không tìm được lúc này.')
    expect(wrapper!.find('[data-testid="note-search-empty"]').exists()).toBe(false)
    expect(input().element.value).toBe('học')

    await wrapper!.get('[data-testid="note-search-retry"]').trigger('click')
    await searches[1]!.respond([result('n1', 'Được')])
    expect(labels()).toEqual(['Được'])
  })

  it('moves the active result with Up and Down and opens it with Enter or a click', async () => {
    open()
    await input().setValue('ghi')
    await searches[0]!.respond([result('n1', 'Một'), result('n2', 'Hai'), result('n3', 'Ba')])

    const active = () => input().attributes('aria-activedescendant')
    expect(active()).toBe(options()[0]!.attributes('id'))

    await input().trigger('keydown', { key: 'ArrowUp' })
    expect(active()).toBe(options()[0]!.attributes('id'))
    await input().trigger('keydown', { key: 'ArrowDown' })
    await input().trigger('keydown', { key: 'ArrowDown' })
    await input().trigger('keydown', { key: 'ArrowDown' })
    expect(active()).toBe(options()[2]!.attributes('id'))
    await input().trigger('keydown', { key: 'ArrowUp' })
    expect(active()).toBe(options()[1]!.attributes('id'))
    expect(options().map((option) => option.attributes('aria-selected'))).toEqual(['false', 'true', 'false'])

    await input().trigger('keydown', { key: 'Enter' })
    await options()[2]!.trigger('click')

    expect(wrapper!.emitted('open-result')!.map((args) => (args[0] as NoteSearchResult).id)).toEqual(['n2', 'n3'])
  })

  describe('on a new data epoch', () => {
    const context = (dataEpoch: number): AccountContext => ({
      timezone: 'Asia/Ho_Chi_Minh',
      account_date: '2026-09-19',
      week: { start_date: '2026-09-14', end_date: '2026-09-20' },
      account_revision: 1,
      data_epoch: dataEpoch,
      write_state: 'open',
    })

    /** Signs the owner in at epoch 1 with the sync coordinator already synced, like the running app. */
    async function syncedAtEpochOne() {
      const auth = useAuthStore()
      auth.owner = { id: 1, name: 'NoteFlow Owner', email: 'owner@example.test' }
      auth.status = 'authenticated'
      auth.generation = 1
      const sync = useSyncStore()
      sync.setQueryClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }))
      const accountRead = vi.spyOn(accountApi, 'getAccountContext').mockResolvedValue(context(1))
      expect(await sync.reconcile(true)).toBe(true)
      expect(sync.lastEpoch).toBe(1)
      return { sync, accountRead }
    }

    it('aborts the running old-epoch search, ignores its late response and searches the new data again', async () => {
      const { sync, accountRead } = await syncedAtEpochOne()
      open()
      await input().setValue('học')
      expect(searches).toHaveLength(1)

      accountRead.mockResolvedValue(context(2))
      await sync.reconcile(true)
      await flushPromises()

      expect(searches[0]!.signal?.aborted).toBe(true)
      expect(searches).toHaveLength(2)
      expect(new URL(searches[1]!.url, 'http://x').searchParams.get('q')).toBe('học')

      await searches[0]!.respond([result('old', 'Trước khôi phục')])
      expect(options()).toHaveLength(0)
      await searches[1]!.respond([result('new', 'Sau khôi phục')])
      expect(labels()).toEqual(['Sau khôi phục'])
      sync.stop()
    })

    it('drops results shown from the old epoch at once and shows only the new search', async () => {
      const { sync, accountRead } = await syncedAtEpochOne()
      open()
      await input().setValue('học')
      await searches[0]!.respond([result('old', 'Trước khôi phục')])
      expect(labels()).toEqual(['Trước khôi phục'])

      accountRead.mockResolvedValue(context(2))
      const reconciling = sync.reconcile(true)
      await flushPromises()

      expect(options()).toHaveLength(0)
      expect(searches).toHaveLength(2)
      await searches[1]!.respond([result('new', 'Sau khôi phục')])
      expect(labels()).toEqual(['Sau khôi phục'])
      expect(await reconciling).toBe(true)
      sync.stop()
    })

    it('stays idle with an empty query and stops listening once closed', async () => {
      const { sync, accountRead } = await syncedAtEpochOne()
      open()
      await flushPromises()

      accountRead.mockResolvedValue(context(2))
      await sync.reconcile(true)
      await flushPromises()
      expect(searches).toHaveLength(0)
      expect(wrapper!.find('[data-testid="note-search-prompt"]').exists()).toBe(true)

      await input().setValue('học')
      expect(searches).toHaveLength(1)
      wrapper!.unmount()
      wrapper = null
      accountRead.mockResolvedValue(context(3))
      await sync.reconcile(true)
      await flushPromises()
      expect(searches).toHaveLength(1)
      sync.stop()
    })
  })

  it('closes on Escape and returns focus to the control that opened it', async () => {
    open()
    await flushPromises()

    await input().trigger('keydown', { key: 'Escape' })

    expect(wrapper!.emitted('close')).toHaveLength(1)
    expect(document.activeElement).toBe(opener)
  })
})

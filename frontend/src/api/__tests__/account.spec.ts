import { afterEach, expect, test, vi } from 'vitest'

import { type AccountContext, getAccountContext } from '../account'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('account context uses the private same-origin API and preserves canonical date strings', async () => {
  const payload = {
    timezone: 'Asia/Ho_Chi_Minh' as const,
    account_date: '2026-09-21',
    week: { start_date: '2026-09-21', end_date: '2026-09-27' },
    account_revision: 0,
    data_epoch: 1,
    write_state: 'open' as const,
  }
  const fetchSpy = vi
    .fn<typeof fetch>()
    .mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }))
  vi.stubGlobal('fetch', fetchSpy)

  await expect(getAccountContext()).resolves.toEqual(payload)
  expect(fetchSpy).toHaveBeenCalledWith('/api/v1/account', {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    signal: expect.any(AbortSignal),
  })
})

test.each(['headers', 'body'] as const)('an account read whose %s never arrive is aborted after 15 seconds', async (part) => {
  vi.useFakeTimers()
  let signal: AbortSignal | null | undefined
  const untilAborted = () => new Promise<never>((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(signal!.reason))
  })
  vi.stubGlobal('fetch', vi.fn<typeof fetch>((_input, init) => {
    signal = init?.signal
    if (part === 'headers') return untilAborted()
    const response = new Response(null, { status: 200 })
    vi.spyOn(response, 'json').mockImplementation(untilAborted)
    return Promise.resolve(response)
  }))
  const failed = vi.fn<(error: unknown) => void>()

  void getAccountContext().catch(failed)
  await vi.advanceTimersByTimeAsync(14_999)
  expect(failed).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)

  expect(failed).toHaveBeenCalledTimes(1)
  expect(signal?.aborted).toBe(true)
})

test.each([200, 503])('an account read answered with %s leaves no time limit behind', async (status) => {
  vi.useFakeTimers()
  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status }))
  vi.stubGlobal('fetch', fetchSpy)

  await getAccountContext().catch(() => {})

  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(fetchSpy.mock.calls[0]![1]?.signal?.aborted).toBe(false)
})

test('an account context without active_import_operation_id still parses', async () => {
  // A server from before Story 6.3 sends no such field; the schema does not require it.
  const payload = {
    timezone: 'Asia/Ho_Chi_Minh' as const,
    account_date: '2026-12-21',
    week: { start_date: '2026-12-21', end_date: '2026-12-27' },
    account_revision: 3,
    data_epoch: 2,
    write_state: 'open' as const,
  }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 })))

  const context = await getAccountContext()

  expect(context).toEqual(payload)
  expect(context.active_import_operation_id ?? null).toBeNull()
})

test('an account context names the import operation holding the write fence', async () => {
  const payload: AccountContext = {
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: '2026-12-21',
    week: { start_date: '2026-12-21', end_date: '2026-12-27' },
    account_revision: 3,
    data_epoch: 2,
    write_state: 'locked_for_import',
    active_import_operation_id: '6f1d2c3b-4a59-4687-9876-0123456789ab',
  }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 })))

  await expect(getAccountContext()).resolves.toEqual(payload)

  const open: AccountContext = { ...payload, write_state: 'open', active_import_operation_id: null }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(open), { status: 200 })))

  await expect(getAccountContext()).resolves.toMatchObject({ write_state: 'open', active_import_operation_id: null })
})

test('account context never falls back to a device date after an API failure', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 503 })))

  await expect(getAccountContext()).rejects.toThrow('Account context request failed with 503')
})

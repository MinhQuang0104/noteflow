import { afterEach, expect, test, vi } from 'vitest'

import { type AccountContext, getAccountContext } from '../account'

afterEach(() => {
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
  })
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

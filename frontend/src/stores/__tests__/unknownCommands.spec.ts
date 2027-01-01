import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { computed } from 'vue'

import type { AccountContext } from '../../api/account'
import * as authApi from '../../api/auth'
import * as challengesApi from '../../api/challenges'
import type { CompletionMutationResult } from '../../api/challenges'
import { EventApiError } from '../../api/events'
import { useAccountStore } from '../account'
import { useAuthStore } from '../auth'
import { useSyncStore } from '../sync'
import { commandKeys, submitDay, useUnknownCommandsStore, type DayRequest } from '../unknownCommands'

interface Request {
  command_id: string
  data_epoch: number
  base_version?: number
  name: string
}

interface Result {
  version: number
  account_revision: number
  data_epoch: number
}

const KEY = commandKeys.eventUpdate('e1')
const OTHER_KEY = commandKeys.eventUpdate('e2')
const owner = { id: 1, name: 'NoteFlow Owner', email: 'owner@example.test' }
const context: AccountContext = {
  timezone: 'Asia/Ho_Chi_Minh',
  account_date: '2026-12-27',
  week: { start_date: '2026-12-21', end_date: '2026-12-27' },
  account_revision: 4,
  data_epoch: 2,
  write_state: 'open',
}

const submit = vi.fn<(request: Readonly<Request>) => Promise<Result>>()
const lost = () => new TypeError('Failed to fetch')
const refused = (status: number, code?: 'stale_data_epoch' | 'write_fence_active' | 'idempotency_key_reused') =>
  new EventApiError('Refused', status, code && { code, message: 'Refused' })
const answer = (version: number): Result => ({ version, account_revision: 5, data_epoch: 2 })

const update = (name: string, base: number, key = KEY) =>
  useUnknownCommandsStore().send<Request, Result>({
    key,
    content: { name, base_version: base },
    submit,
    versionOf: (result) => result.version,
  })
const create = (name: string, continues?: string) =>
  useUnknownCommandsStore().send<Request, Result>({ key: `create:${name}`, continues, content: { name }, submit })

const sent = () => submit.mock.calls.map(([request]) => request)
const outline = () => sent().map((request) => [request.name, request.base_version])

beforeEach(() => {
  setActivePinia(createPinia())
  vi.restoreAllMocks()
  submit.mockReset()
  useAuthStore().$patch({ owner, status: 'authenticated', generation: 1 })
  useAccountStore().$patch({ context: { ...context }, status: 'ready' })
  vi.spyOn(useSyncStore(), 'recordMutationAck').mockResolvedValue(true)
})

async function lose(name = 'Một', base = 3, key = KEY): Promise<void> {
  submit.mockRejectedValueOnce(lost())
  await expect(update(name, base, key)).rejects.toThrow('Failed to fetch')
}

describe('Done and undo of one day', () => {
  const DAY = '2026-12-27'
  const day = (is_done: boolean, completion_version: number, local_date = DAY) => ({ local_date, is_done, completion_version })

  test('a day is sent with its version as base_completion_version', async () => {
    const mark = vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValue(lost())
    await expect(submitDay('c1', DAY)({ command_id: 'k', data_epoch: 2, base_version: 4, is_done: true })).rejects.toThrow('Failed to fetch')
    expect(mark).toHaveBeenCalledWith('c1', DAY, { command_id: 'k', data_epoch: 2, base_completion_version: 4, is_done: true })
  })

  test('only a read of that day with the asked state on a newer version shows a lost request as applied', async () => {
    const store = useUnknownCommandsStore()
    expect(store.isDayApplied('c1', day(true, 9))).toBe(false)
    vi.spyOn(challengesApi, 'markChallengeCompletion').mockRejectedValue(lost())
    await expect(store.send<DayRequest, CompletionMutationResult>({
      key: commandKeys.challengeDay('c1', DAY),
      content: { base_version: 4, is_done: true },
      submit: submitDay('c1', DAY),
    })).rejects.toThrow('Failed to fetch')

    expect(store.isDayApplied('c1', day(true, 5))).toBe(true)
    expect(store.isDayApplied('c1', day(true, 4))).toBe(false)
    expect(store.isDayApplied('c1', day(false, 5))).toBe(false)
    expect(store.isDayApplied('c1', day(true, 5, '2026-12-26'))).toBe(false)
    expect(store.isDayApplied('c2', day(true, 5))).toBe(false)
  })

  test('a screen that shows a lost request sees it settled elsewhere', async () => {
    const store = useUnknownCommandsStore()
    const shown = computed(() => store.isUnknown(KEY))
    expect(shown.value).toBe(false)
    await lose()
    expect(shown.value).toBe(true)
    store.settle(KEY)
    expect(shown.value).toBe(false)
  })
})

describe('which answers settle a request', () => {
  test.each([
    ['a lost answer', lost()],
    ['a timeout', refused(408)],
    ['a server error', refused(503)],
    ['an unreadable acknowledgement', refused(200)],
  ])('%s keeps it frozen under its key only', async (_label, error) => {
    submit.mockRejectedValueOnce(error)
    await expect(update('Một', 3)).rejects.toBe(error)
    const store = useUnknownCommandsStore()
    expect(store.isUnknown(KEY)).toBe(true)
    expect(store.isUnknown(OTHER_KEY)).toBe(false)
    expect(store.requestOf<Request>(KEY)).toBe(sent()[0])
    expect(Object.isFrozen(sent()[0])).toBe(true)
  })

  test.each([401, 404, 409, 419, 422, 423, 429])('a %i to the first try ends the command', async (status) => {
    submit.mockRejectedValueOnce(refused(status))
    await expect(update('Một', 3)).rejects.toThrow('Refused')
    expect(useUnknownCommandsStore().isUnknown(KEY)).toBe(false)
  })

  test.each([
    ['401', refused(401)],
    ['419', refused(419)],
    ['423', refused(423)],
    ['429', refused(429)],
    ['stale_data_epoch', refused(409, 'stale_data_epoch')],
    ['write_fence_active', refused(409, 'write_fence_active')],
    ['a lost answer', lost()],
  ])('%s to the repeat keeps it, sends nothing new and the next try repeats it again', async (_label, error) => {
    await lose()
    submit.mockRejectedValueOnce(error)
    await expect(update('Hai', 3)).rejects.toBe(error)
    expect(useUnknownCommandsStore().isUnknown(KEY)).toBe(true)

    submit.mockResolvedValueOnce(answer(4))
    await update('Một', 3)
    expect(submit).toHaveBeenCalledTimes(3)
    expect(new Set(sent()).size).toBe(1)
    expect(useUnknownCommandsStore().isUnknown(KEY)).toBe(false)
  })

  test.each([404, 409, 422])('a %i to the repeat of the same request settles it and is thrown', async (status) => {
    await lose()
    submit.mockRejectedValueOnce(refused(status))
    await expect(update('Một', 3)).rejects.toThrow('Refused')
    expect(submit).toHaveBeenCalledTimes(2)
    expect(useUnknownCommandsStore().isUnknown(KEY)).toBe(false)
  })
})

describe('what follows a settled request', () => {
  test('the same content is done with the acknowledgement of the repeat', async () => {
    await lose()
    submit.mockResolvedValueOnce(answer(4))
    const { request, accepted } = await update('Một', 3)
    expect(sent()).toEqual([request, request])
    expect(accepted).toBe(true)
  })

  test('other content follows as a new request on the returned version', async () => {
    await lose()
    submit.mockResolvedValueOnce(answer(4)).mockResolvedValueOnce(answer(5))
    await update('Hai', 3)
    expect(outline()).toEqual([['Một', 3], ['Một', 3], ['Hai', 4]])
    expect(sent()[2]!.command_id).not.toBe(sent()[0]!.command_id)
  })

  test('the base version of the caller is never lowered, also for the same content', async () => {
    await lose()
    submit.mockResolvedValueOnce(answer(4)).mockResolvedValueOnce(answer(8))
    await update('Hai', 7)
    await lose('Một', 8)
    submit.mockResolvedValueOnce(answer(9)).mockResolvedValueOnce(answer(12))
    await update('Một', 11)
    expect(outline()).toEqual([['Một', 3], ['Một', 3], ['Hai', 7], ['Một', 8], ['Một', 8], ['Một', 11]])
  })

  test('a request that was never applied makes way for a different one', async () => {
    await lose()
    submit.mockRejectedValueOnce(refused(409)).mockResolvedValueOnce(answer(6))
    await update('Một', 5)
    expect(outline()).toEqual([['Một', 3], ['Một', 3], ['Một', 5]])
  })

  test('the acknowledgement of the repeat is reported before the new request is sent', async () => {
    await lose()
    submit.mockResolvedValueOnce(answer(4)).mockRejectedValueOnce(refused(429))
    const onAcknowledged = vi.fn<(result: Result) => void>(() => { expect(submit).toHaveBeenCalledTimes(2) })
    await expect(useUnknownCommandsStore().send<Request, Result>({
      key: KEY, content: { name: 'Hai', base_version: 3 }, submit, versionOf: (result) => result.version, onAcknowledged,
    })).rejects.toThrow('Refused')
    expect(onAcknowledged).toHaveBeenCalledExactlyOnceWith(answer(4))
    expect(useUnknownCommandsStore().isUnknown(KEY)).toBe(false)
  })

  test('a create continues the lost one of its form, and otherwise only the one with its content', async () => {
    submit.mockRejectedValueOnce(lost())
    await expect(create('Một')).rejects.toThrow('Failed to fetch')
    submit.mockResolvedValueOnce(answer(1))
    await create('Hai')
    submit.mockResolvedValueOnce(answer(1))
    const { request } = await create('Ba', 'create:Một')
    expect(sent().map(({ name }) => name)).toEqual(['Một', 'Hai', 'Một'])
    expect(request).toBe(sent()[0])
  })

  test('a create whose continued request is already settled still repeats the lost one with its own content', async () => {
    submit.mockRejectedValueOnce(lost())
    await expect(create('Một')).rejects.toThrow('Failed to fetch')
    submit.mockResolvedValueOnce(answer(1))
    await create('Một', 'create:Hai')
    expect(sent()[1]).toBe(sent()[0])
  })

  test('a second caller repeats a request that is still running instead of sending a new one', async () => {
    const settle: Array<{ resolve: (result: Result) => void; reject: (error: unknown) => void }> = []
    submit.mockImplementation(() => new Promise((resolve, reject) => { settle.push({ resolve, reject }) }))
    const first = update('Một', 3)
    const second = update('Một', 3)
    settle[0]!.reject(refused(429))
    await expect(first).rejects.toThrow('Refused')
    expect(useUnknownCommandsStore().isUnknown(KEY)).toBe(true)
    settle[1]!.resolve(answer(4))
    await second
    expect(sent()[1]).toBe(sent()[0])
    expect(useUnknownCommandsStore().isUnknown(KEY)).toBe(false)
  })
})

describe('a new data epoch', () => {
  test('a kept request is never sent there and is dropped once its data is loaded', async () => {
    await lose()
    const store = useUnknownCommandsStore()
    const sync = useSyncStore()
    const account = useAccountStore()
    sync.epochResetPending = true
    account.context = { ...context, data_epoch: 3 }
    await flushPromises()
    expect(store.isUnknown(KEY)).toBe(false)
    expect(store.requestOf(KEY)).toBeNull()

    // Still held in memory while the new data loads, and gone afterwards.
    account.context = { ...context }
    expect(store.isUnknown(KEY)).toBe(true)
    account.context = { ...context, data_epoch: 3 }
    sync.epochResetPending = false
    await flushPromises()
    account.context = { ...context }
    expect(store.isUnknown(KEY)).toBe(false)
  })

  test('a new request goes into the new epoch with its own command', async () => {
    await lose()
    useAccountStore().context = { ...context, data_epoch: 3 }
    submit.mockResolvedValueOnce({ ...answer(4), data_epoch: 3 })
    await update('Một', 3)
    expect(sent().map((request) => request.data_epoch)).toEqual([2, 3])
    expect(sent()[1]!.command_id).not.toBe(sent()[0]!.command_id)
  })

  test('nothing follows a repeat whose answer arrives after a restore', async () => {
    await lose()
    const onAcknowledged = vi.fn<(result: Result) => void>()
    submit.mockImplementationOnce(async () => {
      useAccountStore().context = { ...context, data_epoch: 3 }
      return answer(4)
    })
    const { accepted } = await useUnknownCommandsStore().send<Request, Result>({
      key: KEY, content: { name: 'Hai', base_version: 3 }, submit, versionOf: (result) => result.version, onAcknowledged,
    })
    expect(accepted).toBe(false)
    expect(onAcknowledged).not.toHaveBeenCalled()
    expect(submit).toHaveBeenCalledTimes(2)

    useAccountStore().context = { ...context }
    await lose()
    submit.mockImplementationOnce(async () => {
      useAccountStore().context = { ...context, data_epoch: 3 }
      throw refused(409)
    })
    await expect(update('Hai', 3)).rejects.toThrow('Refused')
    expect(submit).toHaveBeenCalledTimes(4)
  })
})

describe('the end of a session', () => {
  async function expire(): Promise<void> {
    vi.spyOn(authApi, 'getSession').mockResolvedValue(null)
    await useAuthStore().refreshSession()
    useAccountStore().$patch({ context: null, status: 'unknown' })
  }

  test('an expired session keeps the request for the same owner', async () => {
    await lose()
    const store = useUnknownCommandsStore()
    await expire()
    expect(store.isUnknown(KEY)).toBe(false)

    useAuthStore().$patch({ owner, status: 'authenticated', generation: 3 })
    useAccountStore().$patch({ context: { ...context }, status: 'ready' })
    await flushPromises()
    submit.mockResolvedValueOnce(answer(4))
    await update('Một', 3)
    expect(sent()[1]).toBe(sent()[0])
  })

  test('another owner clears it', async () => {
    await lose()
    const store = useUnknownCommandsStore()
    await expire()
    useAuthStore().$patch({ owner: { ...owner, id: 2 }, status: 'authenticated', generation: 3 })
    useAuthStore().$patch({ owner, generation: 4 })
    useAccountStore().$patch({ context: { ...context }, status: 'ready' })
    expect(store.isUnknown(KEY)).toBe(false)
    expect(store.requestOf(KEY)).toBeNull()
  })

  test('a logout clears it, also when its answer is lost only afterwards', async () => {
    vi.spyOn(authApi, 'logout').mockResolvedValue(undefined)
    await lose()
    let fail!: (error: unknown) => void
    submit.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject }))
    const running = update('Khác', 1, OTHER_KEY)
    await useAuthStore().logOut()
    fail(lost())
    await expect(running).rejects.toThrow('Failed to fetch')

    useAuthStore().$patch({ owner, status: 'authenticated', generation: 3 })
    const store = useUnknownCommandsStore()
    expect(store.requestOf(KEY)).toBeNull()
    expect(store.requestOf(OTHER_KEY)).toBeNull()
  })
})

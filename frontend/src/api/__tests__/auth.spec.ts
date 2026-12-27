import { afterEach, expect, test, vi } from 'vitest'

import { getSession, login, logout } from '../auth'

afterEach(() => {
  vi.unstubAllGlobals()
  Object.defineProperty(document, 'cookie', { value: '', writable: true })
})

test('login initializes Sanctum csrf and sends the decoded token with same-origin credentials', async () => {
  Object.defineProperty(document, 'cookie', {
    value: 'XSRF-TOKEN=csrf%20token',
    writable: true,
  })
  const fetchSpy = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          owner: { id: 1, name: 'Owner', email: 'owner@example.test' },
          redirect_to: '/today',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
  vi.stubGlobal('fetch', fetchSpy)

  await login({ email: 'owner@example.test', password: 'secret', redirectTo: '/today' })

  expect(fetchSpy).toHaveBeenNthCalledWith(1, '/sanctum/csrf-cookie', {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  })
  expect(fetchSpy).toHaveBeenNthCalledWith(
    2,
    '/login',
    expect.objectContaining({
      credentials: 'same-origin',
      method: 'POST',
      headers: expect.objectContaining({ 'X-XSRF-TOKEN': 'csrf token' }),
    }),
  )
})

const SERVER_ERROR = 'Máy chủ đang gặp lỗi nên chưa đăng nhập được. Vui lòng thử lại sau.'
const WAIT = 'Bạn đã thử đăng nhập quá nhiều lần. Vui lòng chờ một lát rồi thử lại.'
const credentials = { email: 'owner@example.test', password: 'secret' }

test.each([
  ['419', 419, {}, 'Phiên bảo mật đã hết hạn. Vui lòng thử lại.'],
  ['422', 422, {}, 'Email hoặc mật khẩu không hợp lệ.'],
  ['429 with Retry-After', 429, { 'Retry-After': '42' }, 'Bạn đã thử đăng nhập quá nhiều lần. Vui lòng chờ 42 giây rồi thử lại.'],
  ['429 without Retry-After', 429, {}, WAIT],
  ['429 with an unusable Retry-After', 429, { 'Retry-After': 'soon' }, WAIT],
  ['403', 403, {}, SERVER_ERROR],
  ['500', 500, {}, SERVER_ERROR],
  ['503', 503, {}, SERVER_ERROR],
] as const)('Story 7.13: a login refused with %s says why', async (_name, status, headers, message) => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response('{}', { status, headers })))

  await expect(login(credentials)).rejects.toMatchObject({ status, message })
})

test.each([
  [429, { 'Retry-After': '7' }, 'Bạn đã thử đăng nhập quá nhiều lần. Vui lòng chờ 7 giây rồi thử lại.'],
  [500, {}, SERVER_ERROR],
] as const)('Story 7.13: a csrf request refused with %s never blames the credentials', async (status, headers, message) => {
  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status, headers }))
  vi.stubGlobal('fetch', fetchSpy)

  await expect(login(credentials)).rejects.toMatchObject({ status, message })
  expect(fetchSpy).toHaveBeenCalledOnce()
})

test.each(['csrf', 'login'])('Story 7.13: a network failure of the %s request says there is no connection', async (step) => {
  const fetchSpy = vi.fn<typeof fetch>()
  if (step === 'login') fetchSpy.mockResolvedValueOnce(new Response(null, { status: 204 }))
  fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'))
  vi.stubGlobal('fetch', fetchSpy)

  await expect(login(credentials)).rejects.toMatchObject({
    status: null,
    message: 'Không kết nối được máy chủ. Vui lòng kiểm tra mạng rồi thử lại.',
  })
})

test('Story 7.13: a login answer that is not JSON is a server error', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response('<!doctype html>', { status: 200 })))

  await expect(login(credentials)).rejects.toMatchObject({ status: 200, message: SERVER_ERROR })
})

test('session expiry is represented as an unauthenticated session without leaking a response body', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 401 })))

  await expect(getSession()).resolves.toBeNull()
})

test('logout is csrf protected', async () => {
  Object.defineProperty(document, 'cookie', { value: 'XSRF-TOKEN=token', writable: true })
  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetchSpy)

  await logout()

  expect(fetchSpy).toHaveBeenCalledWith(
    '/logout',
    expect.objectContaining({
      credentials: 'same-origin',
      method: 'POST',
      headers: expect.objectContaining({ 'X-XSRF-TOKEN': 'token' }),
    }),
  )
})

test('a csrf expiry is surfaced as a typed authentication error', async () => {
  Object.defineProperty(document, 'cookie', { value: 'XSRF-TOKEN=stale', writable: true })
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'expired', code: 'csrf_expired' }), {
          status: 419,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
  )

  await expect(login({ email: 'owner@example.test', password: 'secret' })).rejects.toMatchObject({
    status: 419,
    message: 'Phiên bảo mật đã hết hạn. Vui lòng thử lại.',
  })
})

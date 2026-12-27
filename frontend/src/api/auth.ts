import type { components } from './schema.generated'

export type Owner = components['schemas']['Owner']
export type OwnerSession = components['schemas']['OwnerSession']
export type LoginResult = components['schemas']['LoginResult']

export interface LoginInput {
  email: string
  password: string
  redirectTo?: string
}

export class AuthenticationError extends Error {
  /** The status is null when no answer arrived. */
  constructor(message: string, readonly status: number | null) {
    super(message)
  }
}

const SERVER_ERROR_MESSAGE = 'Máy chủ đang gặp lỗi nên chưa đăng nhập được. Vui lòng thử lại sau.'

/** Why the server refused a step of the login; only a 422 says anything about the credentials. */
function loginRefusal(response: Response): AuthenticationError {
  const { status } = response
  if (status === 419) return new AuthenticationError('Phiên bảo mật đã hết hạn. Vui lòng thử lại.', status)
  if (status === 422) return new AuthenticationError('Email hoặc mật khẩu không hợp lệ.', status)
  if (status === 429) {
    const retryAfter = response.headers.get('Retry-After') ?? ''
    const wait = /^\d+$/.test(retryAfter) ? `${retryAfter} giây` : 'một lát'
    return new AuthenticationError(`Bạn đã thử đăng nhập quá nhiều lần. Vui lòng chờ ${wait} rồi thử lại.`, status)
  }
  return new AuthenticationError(SERVER_ERROR_MESSAGE, status)
}

async function answered(request: Promise<Response>): Promise<Response> {
  try {
    return await request
  } catch {
    throw new AuthenticationError('Không kết nối được máy chủ. Vui lòng kiểm tra mạng rồi thử lại.', null)
  }
}

function xsrfToken(): string | null {
  const encodedToken = document.cookie
    .split('; ')
    .find((cookie) => cookie.startsWith('XSRF-TOKEN='))
    ?.slice('XSRF-TOKEN='.length)

  return encodedToken ? decodeURIComponent(encodedToken) : null
}

async function unsafeRequest(path: string, body?: object): Promise<Response> {
  const token = xsrfToken()
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  }

  if (token) headers['X-XSRF-TOKEN'] = token

  return fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
}

export async function getSession(): Promise<OwnerSession | null> {
  const response = await fetch('/api/v1/session', {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  })

  if (response.status === 401 || response.status === 403) return null
  if (!response.ok) throw new AuthenticationError('Không thể kiểm tra phiên đăng nhập.', response.status)

  return (await response.json()) as OwnerSession
}

export async function login(input: LoginInput): Promise<LoginResult> {
  const csrfResponse = await answered(fetch('/sanctum/csrf-cookie', {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  }))
  if (!csrfResponse.ok) throw loginRefusal(csrfResponse)

  const response = await answered(unsafeRequest('/login', {
    email: input.email,
    password: input.password,
    redirect_to: input.redirectTo,
  }))
  if (!response.ok) throw loginRefusal(response)

  try {
    return (await response.json()) as LoginResult
  } catch {
    throw new AuthenticationError(SERVER_ERROR_MESSAGE, response.status)
  }
}

export async function logout(): Promise<void> {
  const response = await unsafeRequest('/logout')

  if (!response.ok && response.status !== 401) {
    if (response.status === 419) {
      throw new AuthenticationError('Phiên bảo mật đã hết hạn. Vui lòng thử lại.', response.status)
    }
    throw new AuthenticationError('Không thể đăng xuất an toàn.', response.status)
  }
}

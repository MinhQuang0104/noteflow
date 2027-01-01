import type { components } from './schema.generated'

export type AccountContext = components['schemas']['AccountContext']

export class AccountContextError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

/** Every reconcile and every waiting write depends on this read, so one that hangs is ended. */
const ACCOUNT_READ_TIMEOUT_MS = 15000

export async function getAccountContext(): Promise<AccountContext> {
  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(new Error('Account context request timed out')),
    ACCOUNT_READ_TIMEOUT_MS,
  )

  try {
    const response = await fetch('/api/v1/account', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })

    if (!response.ok) {
      throw new AccountContextError(`Account context request failed with ${response.status}`, response.status)
    }

    // Awaited here: the time limit covers the body as well.
    return (await response.json()) as AccountContext
  } finally {
    clearTimeout(timer)
  }
}

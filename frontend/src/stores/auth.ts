import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { Router } from 'vue-router'

import * as authApi from '../api/auth'
import type { LoginInput, Owner } from '../api/auth'
import { queryClient } from '../queryClient'

export type AuthStatus = 'unknown' | 'loading' | 'authenticated' | 'guest'
export type PrivateStateResetReason = 'session_expired' | 'logout'

/**
 * The screen a login may open for a redirect value, or null when the value is
 * anything but a path of this application whose route needs a session. The
 * value comes from the address bar, so it is never trusted: one leading slash,
 * no backslash or control character, also not encoded in the path, and a
 * known private route after the browser's own normalisation.
 */
export function privateDestination(router: Router, value: unknown): string | null {
  if (typeof value !== 'string' || !/^\/(?!\/)/.test(value) || /[\\\p{Cc}]/u.test(value)) return null

  const url = new URL(value, window.location.origin)
  if (url.origin !== window.location.origin || url.pathname.startsWith('//')) return null
  if (/%(?:2f|5c|[01][0-9a-f]|7f)/i.test(url.pathname)) return null

  const target = router.resolve(url.pathname + url.search + url.hash)
  return target.matched.length > 0 && target.meta.public !== true ? target.fullPath : null
}

export const useAuthStore = defineStore('auth', () => {
  const owner = ref<Owner | null>(null)
  const status = ref<AuthStatus>('unknown')
  const generation = ref(0)
  /**
   * Whether the owner's session is open. A session check keeps the owner and the generation while the
   * status is loading, so the open view and its drafts stay; only an answer that ended it closes them.
   */
  const sessionOpen = computed(() =>
    status.value === 'authenticated' || (status.value === 'loading' && owner.value !== null),
  )
  const privateStateResets = new Set<(reason: PrivateStateResetReason) => void>()
  let explicitLogoutPending = false

  function clearPrivateState(reason: PrivateStateResetReason): void {
    for (const reset of privateStateResets) reset(reason)
    queryClient.clear()
    owner.value = null
  }

  async function refreshSession(): Promise<boolean> {
    if (explicitLogoutPending) return false

    const requestGeneration = generation.value
    const previousStatus: AuthStatus = owner.value ? 'authenticated' : 'guest'
    status.value = 'loading'
    let session: Awaited<ReturnType<typeof authApi.getSession>>
    try {
      session = await authApi.getSession()
    } catch (error) {
      // A transport/5xx failure is not proof of expiry. Restore a usable state so
      // the coordinator can keep its retained private state and retry later.
      if (!explicitLogoutPending && requestGeneration === generation.value) {
        status.value = previousStatus
      }
      throw error
    }

    if (explicitLogoutPending) return false
    if (requestGeneration !== generation.value) return false

    if (!session) {
      generation.value += 1
      clearPrivateState('session_expired')
      status.value = 'guest'
      return false
    }

    owner.value = session.owner
    status.value = 'authenticated'
    return true
  }

  async function logIn(input: LoginInput): Promise<string> {
    status.value = 'loading'
    try {
      const result = await authApi.login(input)
      generation.value += 1
      owner.value = result.owner
      status.value = 'authenticated'

      return result.redirect_to
    } catch (error) {
      status.value = 'guest'
      throw error
    }
  }

  async function logOut(): Promise<void> {
    if (explicitLogoutPending) return

    const requestGeneration = generation.value
    const previousStatus = status.value === 'loading'
      ? owner.value ? 'authenticated' : 'guest'
      : status.value
    explicitLogoutPending = true

    try {
      await authApi.logout()
    } catch (error) {
      explicitLogoutPending = false
      if (generation.value === requestGeneration && status.value === 'loading') {
        status.value = previousStatus
      }
      throw error
    }

    if (generation.value === requestGeneration) {
      generation.value += 1
      clearPrivateState('logout')
      status.value = 'guest'
    }
    explicitLogoutPending = false
  }

  function registerPrivateStateReset(reset: (reason: PrivateStateResetReason) => void): () => void {
    privateStateResets.add(reset)
    return () => privateStateResets.delete(reset)
  }

  return { owner, status, generation, sessionOpen, refreshSession, logIn, logOut, registerPrivateStateReset }
})

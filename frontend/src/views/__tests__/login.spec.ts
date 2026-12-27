import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'

import * as authApi from '../../api/auth'
import LoginView from '../LoginView.vue'

const page = { template: '<div />' }
let wrapper: ReturnType<typeof mount> | null = null

beforeEach(() => {
  vi.restoreAllMocks()
  setActivePinia(createPinia())
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

async function mountLogin(redirect?: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/sign-in', component: LoginView, meta: { public: true } },
      ...['/today', '/notes', '/calendar', '/challenges', '/challenges/:id', '/settings'].map((path) => ({ path, component: page })),
    ],
  })
  await router.push({ path: '/sign-in', query: redirect === undefined ? {} : { redirect } })
  wrapper = mount(LoginView, { global: { plugins: [router] } })
  return router
}

async function submit() {
  await wrapper!.get('input[name="email"]').setValue('owner@example.test')
  await wrapper!.get('input[name="password"]').setValue('secret')
  await wrapper!.get('form').trigger('submit')
  await flushPromises()
}

function answerLogin(redirectTo = '/today') {
  return vi.spyOn(authApi, 'login').mockResolvedValue({
    owner: { id: 1, name: 'Owner', email: 'owner@example.test' },
    redirect_to: redirectTo,
  } as authApi.LoginResult)
}

test.each([
  ['a note on a wide screen', '/notes?notebook=nb-1&note=note-9'],
  ['a note on a narrow screen', '/notes?notebook=nb-1&note=note-9&pane=editor'],
  ['a calendar day', '/calendar?date=2026-12-24'],
  ['a challenge', '/challenges/c1111111-2026-4444-9999-000000000001'],
])('Story 7.13: the login opens %s that was asked for', async (_name, target) => {
  answerLogin()
  const router = await mountLogin(target)

  await submit()

  expect(router.currentRoute.value.fullPath).toBe(target)
})

test.each([
  ['an absolute address', 'https://attacker.example/steal'],
  ['a script address', 'javascript:alert(1)'],
  ['a double slash', '//attacker.example/notes'],
  ['a slash with a backslash', '/\\attacker.example'],
  ['a backslash further on', '/notes\\..\\x'],
  ['a tab', '/\t/attacker.example'],
  ['a line break', '/notes\n'],
  ['an encoded double slash', '/%2Fattacker.example'],
  ['a fully encoded address', '%2F%2Fattacker.example'],
  ['an encoded backslash in a known route', '/challenges/%5Cattacker.example'],
  ['an encoded slash in a known route', '/challenges/%2F%2Fattacker.example'],
  ['dot segments that leave a double slash', '/notes/..//attacker.example'],
  ['an unknown path', '/not-a-screen'],
  ['the sign-in page itself', '/sign-in?redirect=/notes'],
  ['an empty value', ''],
])('Story 7.13: %s is ignored and leads to Hôm nay', async (_name, target) => {
  answerLogin()
  const router = await mountLogin(target)

  await submit()

  expect(router.currentRoute.value.fullPath).toBe('/today')
})

test('Story 7.13: without a wanted screen the login follows the server, but never outside the application', async () => {
  answerLogin('/settings')
  let router = await mountLogin()
  await submit()
  expect(router.currentRoute.value.fullPath).toBe('/settings')
  wrapper!.unmount()

  answerLogin('https://attacker.example/steal')
  router = await mountLogin()
  await submit()
  expect(router.currentRoute.value.fullPath).toBe('/today')
})

test('Story 7.13: a refused login shows its reason, clears the password and keeps the wanted screen', async () => {
  const login = vi.spyOn(authApi, 'login')
    .mockRejectedValueOnce(new authApi.AuthenticationError('Vui lòng chờ 42 giây rồi thử lại.', 429))
  const router = await mountLogin('/notes?note=note-9')

  await submit()

  expect(wrapper!.get('[role="alert"]').text()).toBe('Vui lòng chờ 42 giây rồi thử lại.')
  expect((wrapper!.get('input[name="password"]').element as HTMLInputElement).value).toBe('')
  expect(router.currentRoute.value.path).toBe('/sign-in')

  login.mockResolvedValueOnce({
    owner: { id: 1, name: 'Owner', email: 'owner@example.test' },
    redirect_to: '/today',
  } as authApi.LoginResult)
  await submit()
  expect(router.currentRoute.value.fullPath).toBe('/notes?note=note-9')
})

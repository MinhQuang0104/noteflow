import { beforeEach, expect, test, vi } from 'vitest'

import * as authApi from '../../api/auth'
import * as accountApi from '../../api/account'
import { pinia } from '../../pinia'
import { useAccountStore } from '../../stores/account'
import { useAuthStore } from '../../stores/auth'
import { useJournalDraftsStore } from '../../stores/journalDrafts'
import CalendarView from '../../views/CalendarView.vue'
import router from '..'

beforeEach(async () => {
  vi.restoreAllMocks()
  const auth = useAuthStore(pinia)
  const account = useAccountStore(pinia)
  const drafts = useJournalDraftsStore(pinia)
  auth.owner = null
  auth.status = 'guest'
  account.reset()
  drafts.reset()
  await router.push('/sign-in')
})

test('an unauthenticated deep link is preserved for login', async () => {
  const auth = useAuthStore(pinia)
  auth.status = 'unknown'
  vi.spyOn(authApi, 'getSession').mockResolvedValue(null)

  await router.push('/notes')

  expect(router.currentRoute.value.name).toBe('login')
  expect(router.currentRoute.value.query.redirect).toBe('/notes')
})

test('an authenticated owner cannot return to the login view', async () => {
  const auth = useAuthStore(pinia)
  auth.owner = { id: 1, name: 'Owner', email: 'owner@example.test' }
  auth.status = 'authenticated'
  const account = useAccountStore(pinia)
  account.status = 'ready'
  account.context = {
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: '2026-09-21',
    week: { start_date: '2026-09-21', end_date: '2026-09-27' },
    account_revision: 1,
    data_epoch: 1,
    write_state: 'open',
  }

  await router.push('/notes')
  await router.push('/sign-in')

  expect(router.currentRoute.value.name).toBe('today')
})

function signIn() {
  const auth = useAuthStore(pinia)
  auth.owner = { id: 1, name: 'Owner', email: 'owner@example.test' }
  auth.status = 'authenticated'
  const account = useAccountStore(pinia)
  account.status = 'ready'
  account.context = {
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: '2026-09-21',
    week: { start_date: '2026-09-21', end_date: '2026-09-27' },
    account_revision: 1,
    data_epoch: 1,
    write_state: 'open',
  }
}

test.each([
  ['wide', '/notes?notebook=nb-1&note=note-9'],
  ['narrow', '/notes?notebook=nb-1&note=note-9&pane=editor'],
])('Story 7.13: a deep link of a %s screen survives the login redirect with its query', async (_screen, target) => {
  await router.push(target)
  expect(router.currentRoute.value.name).toBe('login')
  expect(router.currentRoute.value.query.redirect).toBe(target)

  // The owner signed in elsewhere in the meantime and opens the same sign-in address.
  const signInAddress = router.currentRoute.value.fullPath
  signIn()
  await router.push('/today')
  await router.push(signInAddress)

  expect(router.currentRoute.value.fullPath).toBe(target)
})

test.each([
  'https://attacker.example/steal',
  '//attacker.example/notes',
  '/\\attacker.example',
  '/\t/attacker.example',
  '/%2Fattacker.example',
  '%2F%2Fattacker.example',
  '/challenges/%5Cattacker.example',
  '/not-a-screen',
  '/sign-in',
  '/sign-in?redirect=/sign-in',
])('Story 7.13: the sign-in address of a signed-in owner ignores the redirect %j', async (redirect) => {
  signIn()
  await router.push('/notes')

  await router.push({ path: '/sign-in', query: { redirect } })

  expect(router.currentRoute.value.fullPath).toBe('/today')
})

test('an expired account-context request sends the owner back to login', async () => {
  const auth = useAuthStore(pinia)
  const account = useAccountStore(pinia)
  const drafts = useJournalDraftsStore(pinia)
  auth.owner = { id: 1, name: 'Owner', email: 'owner@example.test' }
  auth.status = 'authenticated'
  account.context = {
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: '2026-09-21',
    week: { start_date: '2026-09-21', end_date: '2026-09-27' },
    account_revision: 1,
    data_epoch: 1,
    write_state: 'open',
  }
  account.status = 'ready'
  drafts.hydrate({ challenge_id: 'challenge-a', local_date: '2026-09-21', journal: 'saved', journal_version: 1 })
  drafts.setDraftText('challenge-a', '2026-09-21', 'private draft')
  account.context = null
  account.status = 'unknown'
  vi.spyOn(accountApi, 'getAccountContext').mockRejectedValue(
    Object.assign(new Error('expired'), { status: 401 }),
  )
  vi.spyOn(authApi, 'getSession').mockResolvedValue(null)

  await router.push('/today')

  expect(router.currentRoute.value.name).toBe('login')
  expect(router.currentRoute.value.query.redirect).toBe('/today')
  expect(drafts.getDraft('challenge-a', '2026-09-21')).toBeUndefined()
  expect(Object.values(drafts.drafts)).toMatchObject([{ text: 'private draft', status: 'quarantined' }])
})

test('Story 7.17 AC-5: the page title names the open section', async () => {
  expect(document.title).toBe('Đăng nhập · NoteFlow')
  signIn()
  for (const [path, title] of [
    ['/notes', 'Ghi chú'],
    ['/challenges/challenge-a', 'Chi tiết Challenge'],
    ['/today', 'Hôm nay'],
  ]) {
    await router.push(path!)
    expect(document.title).toBe(`${title} · NoteFlow`)
  }
})

test('/calendar still requires authentication', async () => {
  const auth = useAuthStore(pinia)
  auth.status = 'unknown'
  vi.spyOn(authApi, 'getSession').mockResolvedValue(null)

  await router.push('/calendar')

  expect(router.currentRoute.value.name).toBe('login')
  expect(router.currentRoute.value.query.redirect).toBe('/calendar')
})

test('/calendar resolves to the Calendar view for an authenticated owner', async () => {
  const auth = useAuthStore(pinia)
  auth.owner = { id: 1, name: 'Owner', email: 'owner@example.test' }
  auth.status = 'authenticated'
  const account = useAccountStore(pinia)
  account.status = 'ready'
  account.context = {
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: '2026-09-21',
    week: { start_date: '2026-09-21', end_date: '2026-09-27' },
    account_revision: 1,
    data_epoch: 1,
    write_state: 'open',
  }

  await router.push('/calendar')

  expect(router.currentRoute.value.name).toBe('calendar')
  expect(router.currentRoute.value.matched[0]?.components?.default).toBe(CalendarView)
})

test('an authenticated owner navigates to notes view', async () => {
  const auth = useAuthStore(pinia)
  auth.owner = { id: 1, name: 'Owner', email: 'owner@example.test' }
  auth.status = 'authenticated'
  const account = useAccountStore(pinia)
  account.status = 'ready'
  account.context = {
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: '2026-09-21',
    week: { start_date: '2026-09-21', end_date: '2026-09-27' },
    account_revision: 1,
    data_epoch: 1,
    write_state: 'open',
  }

  await router.push('/notes')

  expect(router.currentRoute.value.name).toBe('notes')
  expect(router.currentRoute.value.matched[0]?.components?.default).toBeDefined()
})

test('a navigation while the session is checked again does not go to the login view', async () => {
  signIn()
  await router.push('/notes')
  const auth = useAuthStore(pinia)
  auth.status = 'loading'

  await router.push('/calendar')

  expect(router.currentRoute.value.name).toBe('calendar')
})

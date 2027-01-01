import { expect, test, type Page } from '@playwright/test'

import { resetTestDatabase } from './helpers/db-state'
import { getRuntimeMode, runTestPhp } from './helpers/php-runtime'

const composeMode = getRuntimeMode() === 'compose'

const testEnv = {
  ...process.env,
  APP_ENV: 'testing',
  DB_CONNECTION: 'pgsql',
  DB_HOST: composeMode ? 'postgres-test' : (process.env.DB_HOST || '127.0.0.1'),
  DB_PORT: composeMode ? '5432' : (process.env.DB_PORT || '55414'),
  DB_DATABASE: 'noteflow_test',
  DB_USERNAME: process.env.DB_USERNAME || 'noteflow',
  DB_PASSWORD: process.env.DB_PASSWORD || 'noteflow',
  DB_URL: composeMode ? '' : (process.env.DB_URL || ''),
}

interface SeededNote {
  id: string
  notebook_id: string
}

function seedNote(title: string, body: string, minutesAgo: number): SeededNote {
  return JSON.parse(runTestPhp(['db-helper.php', 'seed-note', title, body, String(minutesAgo)], 'helpers', testEnv)) as SeededNote
}

async function loginAsOwner(page: Page) {
  await page.goto('/sign-in')
  await page.locator('input[name="email"]').fill('owner@example.test')
  await page.locator('input[name="password"]').fill('secret123')
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/today$/)
}

/** Holds every note update until release() so that the screen can be checked before the save returns. */
async function holdNoteSaves(page: Page) {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const sent: string[] = []
  await page.route('**/api/v1/notes/*', async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    sent.push(route.request().url())
    await gate
    await route.continue()
  })
  return { sent, release }
}

test.describe('Story 4.3 — Tự lưu và chuyển note không gián đoạn', () => {
  test.describe.configure({ mode: 'serial' })

  let noteA: SeededNote
  let noteB: SeededNote

  test.beforeEach(() => {
    resetTestDatabase()
    noteA = seedNote('Ghi chú A', 'Nội dung A', 1)
    noteB = seedNote('Ghi chú B', 'Nội dung B', 2)
  })

  test('AC-2, AC-3: B opens before A is saved, and the save of A leaves B alone', async ({ page, isMobile }) => {
    test.skip(isMobile, 'The three-column layout is checked on laptop')
    await loginAsOwner(page)
    await page.goto('/notes')

    const title = page.getByTestId('note-title-input')
    const body = page.getByTestId('note-body-input')
    await expect(title).toHaveValue('Ghi chú A')

    const saves = await holdNoteSaves(page)
    await body.fill('Nội dung A đã sửa')
    await page.getByTestId(`note-item-${noteB.id}`).click()

    await expect(title).toHaveValue('Ghi chú B')
    await expect.poll(() => saves.sent.length).toBe(1)
    expect(saves.sent[0]).toContain(noteA.id)
    await expect(page.getByTestId(`note-mark-${noteA.id}`)).toHaveText('Chưa lưu')

    await body.focus()
    await body.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(2, 5))
    saves.release()

    await expect(page.getByTestId(`note-mark-${noteA.id}`)).toHaveCount(0)
    await expect(title).toHaveValue('Ghi chú B')
    await expect(body).toHaveValue('Nội dung B')
    await expect(body).toBeFocused()
    expect(await body.evaluate((field: HTMLTextAreaElement) => [field.selectionStart, field.selectionEnd])).toEqual([2, 5])

    await page.reload()
    await page.getByTestId(`note-item-${noteA.id}`).click()
    await expect(body).toHaveValue('Nội dung A đã sửa')
  })

  test('Story 7.2: a word composed with an IME and never committed is saved in full before "Đã lưu"', async ({ page, isMobile }) => {
    test.skip(isMobile, 'The three-column layout is checked on laptop')
    await loginAsOwner(page)
    await page.goto('/notes')

    const body = page.getByTestId('note-body-input')
    const status = page.getByTestId('note-save-status')
    await expect(body).toHaveValue('Nội dung A')
    await expect(status).toHaveText('Đã lưu')

    const saves = await holdNoteSaves(page)
    await body.focus()
    await body.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(field.value.length, field.value.length))
    const devtools = await page.context().newCDPSession(page)
    const word = ' tiếng'
    await devtools.send('Input.imeSetComposition', { text: word, selectionStart: word.length, selectionEnd: word.length })
    await expect(body).toHaveValue(`Nội dung A${word}`)

    // The save is on the wire and held: nothing is reported saved.
    await expect.poll(() => saves.sent.length).toBe(1)
    await expect(status).toHaveText('Đang lưu…')

    saves.release()
    await expect(status).toHaveText('Đã lưu')
    const stored = JSON.parse(runTestPhp(['db-helper.php', 'get-note', noteA.id], 'helpers', testEnv)) as { body: string }
    expect(stored.body).toBe(`Nội dung A${word}`)
  })

  test('Story 7.5: after the session ended on the server, the same owner gets the unsaved text back', async ({ page, isMobile }) => {
    test.skip(isMobile, 'The three-column layout is checked on laptop')
    const storedBody = () =>
      (JSON.parse(runTestPhp(['db-helper.php', 'get-note', noteA.id], 'helpers', testEnv)) as { body: string }).body
    const storedTitles = () =>
      (JSON.parse(runTestPhp(['db-helper.php', 'list-note-titles'], 'helpers', testEnv)) as { titles: string[] }).titles
    const writes: string[] = []
    page.on('request', (request) => {
      if (/\/api\/v1\/notes(\/|$)/.test(new URL(request.url()).pathname) && request.method() !== 'GET') writes.push(request.method())
    })

    await loginAsOwner(page)
    await page.goto('/notes')
    const title = page.getByTestId('note-title-input')
    const body = page.getByTestId('note-body-input')
    await expect(body).toHaveValue('Nội dung A')
    await page.evaluate(() => { document.documentElement.dataset.sameDocument = 'yes' })

    // Offline, both texts stay unsaved until the session is gone on the server.
    await page.context().setOffline(true)
    await body.fill('Nội dung A chưa lưu')
    await page.getByTestId('create-note-button').click()
    await expect(body).toHaveValue('')
    await title.fill('Ghi chú mới chưa lưu')
    await body.fill('Nội dung mới chưa lưu')

    const token = (await page.context().cookies()).find((cookie) => cookie.name === 'XSRF-TOKEN')?.value ?? ''
    const ended = await page.request.post('/logout', {
      headers: { Accept: 'application/json', 'X-XSRF-TOKEN': decodeURIComponent(token) },
    })
    expect(ended.ok()).toBe(true)

    await page.context().setOffline(false)
    await expect(page.getByTestId('sync-status')).toHaveCount(0)
    expect(storedBody()).toBe('Nội dung A')

    // The same owner signs in again without a reload.
    await page.getByRole('link', { name: 'NoteFlow' }).click()
    await page.locator('input[name="email"]').fill('owner@example.test')
    await page.locator('input[name="password"]').fill('secret123')
    await page.locator('button[type="submit"]').click()
    await expect(page.getByTestId('sync-status')).toBeVisible()
    await page.getByRole('link', { name: 'Ghi chú', exact: true }).click()

    await expect(page.getByTestId('quarantined-draft')).toHaveCount(1)
    await expect(page.getByTestId('quarantined-draft-message')).toContainText('Phiên đăng nhập đã kết thúc')
    await expect(page.getByTestId('quarantined-draft-title')).toHaveText('Ghi chú mới chưa lưu')
    await expect(page.getByTestId('quarantined-draft-text')).toHaveText('Nội dung mới chưa lưu')
    await expect.poll(storedBody).toBe('Nội dung A chưa lưu')
    await page.getByTestId(`note-item-${noteA.id}`).click()
    await expect(body).toHaveValue('Nội dung A chưa lưu')
    await expect(page.getByTestId('note-save-status')).toHaveText('Đã lưu')

    await page.getByTestId('quarantined-draft-discard').click()
    await expect(page.getByTestId('quarantined-draft')).toHaveCount(0)
    expect(storedTitles()).toEqual(['Ghi chú A', 'Ghi chú B'])
    expect(writes).toEqual(['PATCH'])
    expect(await page.evaluate(() => document.documentElement.dataset.sameDocument)).toBe('yes')
  })

  test('Story 7.13: after the session of two tabs ended, a login in the first and then in the second keeps and saves the draft of the second', async ({ page, isMobile }) => {
    test.skip(isMobile, 'The three-column layout is checked on laptop')
    const storedBody = () =>
      (JSON.parse(runTestPhp(['db-helper.php', 'get-note', noteA.id], 'helpers', testEnv)) as { body: string }).body
    const signInFromGate = async (tab: Page) => {
      await tab.locator('#session-expired-gate').getByRole('link', { name: 'Đăng nhập lại' }).click()
      await tab.locator('input[name="email"]').fill('owner@example.test')
      await tab.locator('input[name="password"]').fill('secret123')
      await tab.locator('button[type="submit"]').click()
    }

    await loginAsOwner(page)
    const second = await page.context().newPage()
    await second.goto(`/notes?notebook=${noteA.notebook_id}&note=${noteA.id}`)
    const body = second.getByTestId('note-body-input')
    await expect(body).toHaveValue('Nội dung A')
    await second.evaluate(() => { document.documentElement.dataset.sameDocument = 'yes' })

    // Offline, the text stays unsaved until the session is gone on the server.
    await page.context().setOffline(true)
    await body.fill('Nội dung A của tab hai')
    const token = (await page.context().cookies()).find((cookie) => cookie.name === 'XSRF-TOKEN')?.value ?? ''
    const ended = await page.request.post('/logout', {
      headers: { Accept: 'application/json', 'X-XSRF-TOKEN': decodeURIComponent(token) },
    })
    expect(ended.ok()).toBe(true)
    await page.context().setOffline(false)

    await expect(page.locator('#session-expired-gate')).toBeVisible()
    await expect(page.getByTestId('session-expired-unsaved')).toHaveCount(0)
    await expect(second.locator('#session-expired-gate')).toBeVisible()
    await expect(second.getByTestId('session-expired-unsaved')).toBeVisible()
    await expect(second.locator('body')).not.toContainText('tab hai')

    await signInFromGate(page)
    await expect(page).toHaveURL(/\/today$/)
    await expect(page.getByTestId('sync-status')).toBeVisible()

    await signInFromGate(second)
    await expect(second).toHaveURL(new RegExp(`/notes\\?.*note=${noteA.id}`))
    await expect(body).toHaveValue('Nội dung A của tab hai')
    await expect(second.getByTestId('note-save-status')).toHaveText('Đã lưu')
    expect(storedBody()).toBe('Nội dung A của tab hai')
    expect(await second.evaluate(() => document.documentElement.dataset.sameDocument)).toBe('yes')

    // The first tab goes on with the shared session.
    await page.reload()
    await expect(page).toHaveURL(/\/today$/)
    await expect(page.getByTestId('sync-status')).toBeVisible()
  })

  test('Story 7.6: a page hidden before the autosave stores the text with one save when it is shown again', async ({ page, isMobile }) => {
    test.skip(isMobile, 'The three-column layout is checked on laptop')
    const storedBody = () =>
      (JSON.parse(runTestPhp(['db-helper.php', 'get-note', noteA.id], 'helpers', testEnv)) as { body: string }).body
    const setVisibility = (state: 'hidden' | 'visible') => page.evaluate((value) => {
      Object.defineProperty(document, 'visibilityState', { value, configurable: true })
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
    }, state)
    const saves: string[] = []
    page.on('request', (request) => {
      if (/\/api\/v1\/notes\//.test(request.url()) && request.method() === 'PATCH') saves.push(request.url())
    })

    await loginAsOwner(page)
    await page.goto('/notes')
    const body = page.getByTestId('note-body-input')
    await expect(body).toHaveValue('Nội dung A')
    await expect(page.getByTestId('sync-status')).toContainText('Đã đồng bộ')

    await body.fill('Nội dung A trước khi ẩn')
    await setVisibility('hidden')
    // The autosave ran while the page was hidden and was held back.
    await expect(page.getByTestId('note-save-error')).toBeVisible()
    await expect(page.getByTestId('note-save-retry')).toBeVisible()
    expect(saves).toHaveLength(0)
    expect(storedBody()).toBe('Nội dung A')

    await setVisibility('visible')
    await expect(page.getByTestId('note-save-status')).toHaveText('Đã lưu')
    expect(storedBody()).toBe('Nội dung A trước khi ẩn')

    // The next normal poll sends nothing more.
    await page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/account')
    await expect(page.getByTestId('sync-status')).toContainText('Đã đồng bộ')
    expect(saves).toHaveLength(1)
  })

  test('AC-4: narrow-viewport drill-down with back and forward keeps the draft', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'The one-pane layout is checked on the phone viewport')
    await loginAsOwner(page)
    await page.goto('/notes')

    const notebooks = page.getByTestId('notebook-list')
    const list = page.getByTestId('note-list')
    const body = page.getByTestId('note-body-input')
    await expect(notebooks).toBeVisible()
    await expect(list).toBeHidden()

    await page.getByTestId(`notebook-item-${noteA.notebook_id}`).click()
    await expect(list).toBeVisible()
    await expect(notebooks).toBeHidden()

    await page.getByTestId(`note-item-${noteA.id}`).click()
    await expect(body).toBeVisible()
    await expect(list).toBeHidden()

    const saves = await holdNoteSaves(page)
    await body.fill('Bản nháp trên điện thoại')

    await page.goBack()
    await expect(list).toBeVisible()
    await expect(body).toBeHidden()
    await page.goBack()
    await expect(notebooks).toBeVisible()
    await page.goForward()
    await expect(list).toBeVisible()
    await page.goForward()
    await expect(body).toBeVisible()
    await expect(body).toHaveValue('Bản nháp trên điện thoại')

    saves.release()
    await expect(page.getByTestId('note-save-status')).toHaveText('Đã lưu')
    await page.getByTestId('editor-back-button').click()
    await expect(list).toBeVisible()
  })
})

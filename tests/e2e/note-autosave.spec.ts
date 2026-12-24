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

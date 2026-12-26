import os from 'node:os'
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

function seed<T>(...args: string[]): T {
  return JSON.parse(runTestPhp(['db-helper.php', ...args], 'helpers', testEnv)) as T
}

function seedNote(title: string, body: string, minutesAgo: number, notebook = ''): SeededNote {
  return seed<SeededNote>('seed-note', title, body, String(minutesAgo), notebook)
}

async function loginAsOwner(page: Page) {
  await page.goto('/sign-in')
  await page.locator('input[name="email"]').fill('owner@example.test')
  await page.locator('input[name="password"]').fill('secret123')
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/today$/)
}

const searchInput = (page: Page) => page.getByTestId('note-search-input')
const searchResults = (page: Page) => page.getByTestId('note-search-result')
const searchOverlay = (page: Page) => page.getByTestId('note-search-overlay')
/** By the exact label: a snippet can hold the same words in another case. */
const resultLabelled = (page: Page, label: string) =>
  searchResults(page).filter({ has: page.getByText(label, { exact: true }) })

test.describe('Story 4.6 — Tìm và mở note đã lưu', () => {
  test.describe.configure({ mode: 'serial' })

  let titleMatch: SeededNote
  let bodyMatch: SeededNote

  test.beforeEach(() => {
    resetTestDatabase()
    titleMatch = seedNote('Học tiếng Anh', 'Kế hoạch tuần này', 1)
    bodyMatch = seedNote('Từ vựng', 'Ôn lại: học TIẾNG anh mỗi ngày', 2, 'Sổ học tập')
    seedNote('Học tiếng Nhật', 'Bảng chữ cái', 3)
    seed('seed-journal', 'Nhật ký hôm nay: học tiếng Anh ba mươi phút')
  })

  test('AC-1: accent and case-insensitive whole-token search over saved titles and bodies, never journals', async ({ page }) => {
    await loginAsOwner(page)
    await page.getByTestId('search-button').click()
    await expect(searchInput(page)).toBeFocused()
    await expect(page.getByLabel('Tìm trong tất cả ghi chú đã lưu')).toBeFocused()
    await expect(page.getByTestId('note-search-prompt')).toBeVisible()

    await searchInput(page).fill('HOC TIENG ANH')
    await expect(searchResults(page)).toHaveCount(2)
    // Both notes rank alike, so their order is not asserted.
    await expect(resultLabelled(page, 'Học tiếng Anh').getByTestId('note-search-notebook')).toHaveText('Ghi chú nhanh')
    await expect(resultLabelled(page, 'Từ vựng').getByTestId('note-search-notebook')).toHaveText('Sổ học tập')
    await expect(searchOverlay(page)).not.toContainText('Nhật ký hôm nay')

    // A part of a word is not a token.
    await searchInput(page).fill('hoc tien')
    await expect(page.getByTestId('note-search-empty')).toBeVisible()
    await expect(searchResults(page)).toHaveCount(0)
  })

  test('Story 7.14: a word after a slash is found and punctuation only finds nothing', async ({ page }) => {
    seedNote('Hiệp ước Anh/Pháp', 'Gửi lan.nguyen@example.com', 4)
    await loginAsOwner(page)
    await page.getByTestId('search-button').click()

    await searchInput(page).fill('pháp')
    await expect(page.getByTestId('note-search-label')).toHaveText(['Hiệp ước Anh/Pháp'])

    await searchInput(page).fill('/.')
    await expect(page.getByTestId('note-search-empty')).toBeVisible()
    await expect(searchResults(page)).toHaveCount(0)

    await searchInput(page).fill('nguyen')
    await expect(page.getByTestId('note-search-label')).toHaveText(['Hiệp ước Anh/Pháp'])
  })

  test('AC-2: a slower earlier response does not replace the latest results', async ({ page }) => {
    await loginAsOwner(page)

    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let firstSettled = false
    await page.route('**/api/v1/notes/search**', async (route) => {
      if (new URL(route.request().url()).searchParams.get('q') !== 'nhat') return route.fallback()
      await firstGate
      // The page has aborted this request by now, so there may be nothing left to answer.
      await route.continue().catch(() => {})
      firstSettled = true
    })

    await page.getByTestId('search-button').click()
    const firstSent = page.waitForRequest((request) => request.url().includes('q=nhat'))
    await searchInput(page).fill('nhat')
    await firstSent
    await searchInput(page).fill('tu vung')
    await expect(page.getByTestId('note-search-label')).toHaveText(['Từ vựng'])

    releaseFirst()
    await expect.poll(() => firstSettled).toBe(true)
    await page.waitForTimeout(300)
    await expect(page.getByTestId('note-search-label')).toHaveText(['Từ vựng'])
  })

  test('AC-3: the keyboard flow opens the right note in the right notebook and Escape returns focus', async ({ page }) => {
    await loginAsOwner(page)

    await page.getByTestId('search-button').click()
    await page.keyboard.press('Escape')
    await expect(searchOverlay(page)).toHaveCount(0)
    await expect(page.getByTestId('search-button')).toBeFocused()

    await page.keyboard.press('Control+k')
    await expect(searchInput(page)).toBeFocused()
    await searchInput(page).fill('hoc tieng anh')
    await expect(searchResults(page)).toHaveCount(2)
    await expect(searchResults(page).nth(0)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowDown')
    await expect(searchResults(page).nth(1)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowDown')

    const label = await searchResults(page).nth(1).getByTestId('note-search-label').innerText()
    const expected = label === 'Từ vựng'
      ? { note: bodyMatch, notebook: 'Sổ học tập', body: 'Ôn lại: học TIẾNG anh mỗi ngày' }
      : { note: titleMatch, notebook: 'Ghi chú nhanh', body: 'Kế hoạch tuần này' }
    await page.keyboard.press('Enter')

    await expect(searchOverlay(page)).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`/notes\\?.*notebook=${expected.note.notebook_id}.*note=${expected.note.id}`))
    await expect(page.getByTestId('selected-notebook-title')).toHaveText(expected.notebook)
    await expect(page.getByTestId('note-title-input')).toHaveValue(label)
    await expect(page.getByTestId('note-body-input')).toHaveValue(expected.body)

    // From inside the workspace, the other result opens by click.
    await page.keyboard.press('Control+k')
    await searchInput(page).fill('hoc tieng anh')
    const other = label === 'Từ vựng' ? titleMatch : bodyMatch
    await resultLabelled(page, label === 'Từ vựng' ? 'Học tiếng Anh' : 'Từ vựng').click()
    await expect(page).toHaveURL(new RegExp(`note=${other.id}`))
    await expect(page.getByTestId('note-title-input')).toHaveValue(label === 'Từ vựng' ? 'Học tiếng Anh' : 'Từ vựng')
  })

  test('AC-4: results over 1,000 short notes are timed against the one-second target', async ({ page, browser, browserName }, testInfo) => {
    resetTestDatabase()
    expect(seed<{ count: number }>('seed-short-notes', '1000').count).toBe(1000)
    await loginAsOwner(page)
    await page.getByTestId('search-button').click()

    // "ghi ch" holds no whole token "ch", so results can only appear for the finished query.
    await searchInput(page).fill('ghi ch')
    await expect(page.getByTestId('note-search-empty')).toBeVisible()

    const measured = page.evaluate(() => new Promise<number>((resolve) => {
      let typedAt = 0
      window.addEventListener('keydown', () => {
        typedAt = performance.now()
      }, { capture: true, once: true })
      const observer = new MutationObserver(() => {
        if (!typedAt || !document.querySelector('[data-testid="note-search-result"]')) return
        observer.disconnect()
        // The next frame is the one that shows them.
        requestAnimationFrame(() => resolve(performance.now() - typedAt))
      })
      observer.observe(document.body, { childList: true, subtree: true })
    }))
    // The listener is in place once the page answers a later call.
    await page.evaluate(() => null)
    await searchInput(page).press('u')
    const milliseconds = Math.round(await measured)
    await expect(searchResults(page)).toHaveCount(50)

    const record = {
      measurement: 'note-search last keystroke to visible results',
      notes: 1000,
      milliseconds,
      targetMilliseconds: 1000,
      target: milliseconds <= 1000 ? 'met' : 'not met',
      browser: `${browserName} ${browser.version()}`,
      device: `${testInfo.project.name} ${JSON.stringify(page.viewportSize())} on ${os.type()} ${os.release()}, ${os.cpus().length} CPUs (${os.cpus()[0]?.model ?? 'unknown'})`,
    }
    // A miss is reported, not failed.
    testInfo.annotations.push({ type: 'search-timing', description: JSON.stringify(record) })
    console.log(`SEARCH_TIMING ${JSON.stringify(record)}`)
    await testInfo.attach('search-timing.json', { body: JSON.stringify(record, null, 2), contentType: 'application/json' })
    // Written to the test output folder, where it stays after a pass as UI evidence.
    const screenshot = testInfo.outputPath('search-results.png')
    await page.screenshot({ path: screenshot })
    await testInfo.attach('search-results.png', { path: screenshot, contentType: 'image/png' })
  })
})

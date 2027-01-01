import { expect, test, type Page } from '@playwright/test'

import { resetTestDatabase } from './helpers/db-state'
import { getRuntimeMode, runTestPhp } from './helpers/php-runtime'

const composeMode = getRuntimeMode() === 'compose'

const testEnv = {
  ...process.env,
  APP_ENV: 'testing',
  CACHE_STORE: 'array',
  CACHE_DRIVER: 'array',
  DB_CONNECTION: 'pgsql',
  DB_HOST: composeMode ? 'postgres-test' : (process.env.DB_HOST || '127.0.0.1'),
  DB_PORT: composeMode ? '5432' : (process.env.DB_PORT || '55414'),
  DB_DATABASE: 'noteflow_test',
  DB_USERNAME: process.env.DB_USERNAME || 'noteflow',
  DB_PASSWORD: process.env.DB_PASSWORD || 'noteflow',
  DB_URL: composeMode ? '' : (process.env.DB_URL || ''),
}

function runDbHelper(args: string[]): void {
  runTestPhp(['db-helper.php', ...args], 'helpers', testEnv)
}

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

async function login(page: Page): Promise<{ today: string; weekStart: string }> {
  const accountResponse = page.waitForResponse(
    (res) => res.url().includes('/api/v1/account') && res.request().method() === 'GET' && res.status() === 200,
  )
  await page.goto('/sign-in')
  await page.locator('input[name="email"]').fill('owner@example.test')
  await page.locator('input[name="password"]').fill('secret123')
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/today$/)
  const account = (await (await accountResponse).json()) as { account_date: string; week: { start_date: string } }
  return { today: account.account_date, weekStart: account.week.start_date }
}

/** Creates a challenge through the app and returns its id; the page stays on its detail. */
async function createChallenge(page: Page, name: string, targetDays = 3): Promise<string> {
  await page.goto('/challenges')
  await page.locator('#create-challenge-btn').click()
  await page.locator('#create-name').fill(name)
  await page.locator('#create-target').fill(String(targetDays))
  await page.locator('#create-submit-btn').click()
  await expect(page.locator('#challenge-detail-name')).toHaveText(name)
  return page.url().split('/').pop()!
}

/** Walks the week history back from the current week to the week holding the date. */
async function showWeekOf(page: Page, date: string, currentWeekStart: string): Promise<void> {
  for (let weekStart = currentWeekStart; weekStart > date;) {
    weekStart = shiftDate(weekStart, -7)
    await page.locator('#week-history-previous').click()
    await expect(page.getByTestId(`history-day-${weekStart}`)).toBeVisible()
  }
}

async function markDone(page: Page, date: string): Promise<void> {
  await page.getByTestId(`history-day-${date}`).click()
  await page.locator('#history-action-btn').click()
  await expect(page.locator('#history-save-status')).toHaveText('Đã lưu Done cho ngày này.')
}

async function undoDone(page: Page, date: string): Promise<void> {
  await page.getByTestId(`history-day-${date}`).click()
  await page.locator('#history-action-btn').click()
  await page.locator('#history-undo-confirm').click()
  await expect(page.locator('#history-save-status')).toContainText('Đã bỏ Done.')
}

const day = (page: Page, date: string) => page.getByTestId(`calendar-day-${date}`)
const badges = (page: Page, date: string) => day(page, date).getByTestId('challenge-done-badge')

async function openCalendar(page: Page, date: string): Promise<void> {
  await page.goto(`/calendar?date=${date}`)
  await expect(page.getByTestId('calendar-selected-date')).toHaveText(date)
}

test.describe('Story 5.3 — Challenge Done trên lịch', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(120_000)
  test.beforeEach(() => resetTestDatabase())

  test('AC-1: Done today shows a badge whose name appears on hover, in the accessible name and on focus', async ({ page }) => {
    const { today } = await login(page)
    const id = await createChallenge(page, 'Chạy bộ buổi sáng')

    await page.goto('/today')
    const row = page.getByTestId(`today-challenge-${id}`)
    await row.getByTestId('challenge-done-button').click()
    await expect(row.getByTestId('challenge-saved-status')).toBeVisible()

    await openCalendar(page, today)
    await expect(badges(page, today)).toHaveCount(1)
    await expect(badges(page, today)).toHaveText('C')
    // Hover shows the challenge name (the native title tooltip).
    await badges(page, today).hover()
    await expect(badges(page, today)).toHaveAttribute('title', 'Chạy bộ buổi sáng')
    await expect(day(page, today)).toHaveAttribute('aria-label', /1 challenge đã Done: Chạy bộ buổi sáng/)

    // The focused cell spells out the names; the cell stays the only focusable element.
    await day(page, today).focus()
    await expect(day(page, today).getByTestId('calendar-day-done-names')).toHaveText('Chạy bộ buổi sáng')
    await expect(page.locator('[data-testid="calendar-month-grid"] [data-date][tabindex="0"]')).toHaveCount(1)
    await expect(page.locator('[data-testid="calendar-month-grid"] [data-testid="challenge-done-badge"][tabindex]')).toHaveCount(0)

    // The day panel lists it with its badge and full name.
    await expect(page.getByTestId('calendar-done-name')).toHaveText('Chạy bộ buổi sáng')
    await expect(page.getByTestId('calendar-done-item').getByTestId('challenge-done-badge')).toHaveText('C')
  })

  test('AC-1, AC-3: a backfilled day shows a badge and undo removes it', async ({ page }) => {
    const { today, weekStart } = await login(page)
    const id = await createChallenge(page, 'Đọc sách')
    expect(today).not.toBe('')
    const backfillDay = shiftDate(weekStart, -7)
    runDbHelper(['set-challenge-start-date', id, shiftDate(weekStart, -14)])
    await page.reload()
    await expect(page.locator('#challenge-detail-name')).toHaveText('Đọc sách')

    await showWeekOf(page, backfillDay, weekStart)
    await markDone(page, backfillDay)

    await openCalendar(page, backfillDay)
    await expect(badges(page, backfillDay)).toHaveText('Đ')
    await expect(page.getByTestId('calendar-done-name')).toHaveText('Đọc sách')
    await expect(badges(page, today)).toHaveCount(0)

    await page.goto(`/challenges/${id}`)
    await expect(page.locator('#challenge-detail-name')).toHaveText('Đọc sách')
    await showWeekOf(page, backfillDay, weekStart)
    await undoDone(page, backfillDay)

    await openCalendar(page, backfillDay)
    await expect(badges(page, backfillDay)).toHaveCount(0)
    await expect(page.getByTestId('calendar-done-empty')).toBeVisible()
  })

  test('AC-2: four Done challenges show 2 badges and +2 on a narrow viewport and the full list in the day panel', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const { today } = await login(page)
    const names = ['Chạy bộ', 'Đọc sách', 'Thiền', 'Viết nhật ký']
    for (const name of names) {
      const id = await createChallenge(page, name)
      runDbHelper(['seed-daily-record', id, today, 'true', '1'])
    }

    await page.goto('/calendar')
    await expect(page.getByTestId('calendar-selected-date')).toHaveText(today)
    await expect(badges(page, today)).toHaveCount(2)
    await expect(day(page, today).getByTestId('calendar-day-done-more')).toHaveText('+2')
    // The accessible name still states all four.
    for (const name of names) await expect(day(page, today)).toHaveAttribute('aria-label', new RegExp(name))
    await expect(page.getByTestId('calendar-done-name')).toHaveCount(4)

    // A neighbouring day without Done records shows nothing.
    await expect(badges(page, shiftDate(today, -1))).toHaveCount(0)
    await expect(day(page, shiftDate(today, -1)).getByTestId('calendar-day-done-more')).toHaveCount(0)
  })

  test.describe('laptop viewport', () => {
    test.use({ viewport: { width: 1440, height: 900 } })

    test('AC-2: four Done challenges show 3 badges and +1 with the full list in the day panel', async ({ page }) => {
      const { today } = await login(page)
      const names = ['Chạy bộ', 'Đọc sách', 'Thiền', 'Viết nhật ký']
      for (const name of names) {
        const id = await createChallenge(page, name)
        runDbHelper(['seed-daily-record', id, today, 'true', '1'])
      }

      await page.goto('/calendar')
      await expect(badges(page, today)).toHaveCount(3)
      await expect(day(page, today).getByTestId('calendar-day-done-more')).toHaveText('+1')

      // Picking another day and coming back, the cell opens the whole list.
      await day(page, shiftDate(today, -1)).click()
      await expect(page.getByTestId('calendar-done-empty')).toBeVisible()
      await day(page, today).click()
      await expect(page.getByTestId('calendar-done-name')).toHaveText(names)
    })
  })

  test('Story 7.1 AC-4: the Done list of a day is still right after another device changed data while the next day was shown', async ({
    page,
    browser,
    baseURL,
  }) => {
    const { today } = await login(page)
    const first = await createChallenge(page, 'Chạy bộ')
    const second = await createChallenge(page, 'Đọc sách')
    runDbHelper(['seed-daily-record', first, today, 'true', '1'])
    await openCalendar(page, today)
    await expect(page.getByTestId('calendar-done-name')).toHaveText(['Chạy bộ'])
    await page.getByTestId('calendar-next-day').click()
    await expect(page.getByTestId('calendar-selected-date')).toHaveText(shiftDate(today, 1))
    await expect(page.getByTestId('calendar-done-empty')).toBeVisible()

    // While tomorrow is shown, today's cached list is only marked stale: it is read again when today is opened.
    let hiddenDayRequests = 0
    page.on('request', (req) => {
      if (req.url().includes(`/challenge-completions?from=${today}&to=${shiftDate(today, 1)}`)) hiddenDayRequests += 1
    })
    const otherContext = await browser.newContext({ baseURL })
    try {
      const other = await otherContext.newPage()
      await login(other)
      const row = other.getByTestId(`today-challenge-${second}`)
      await row.getByTestId('challenge-done-button').click()
      await expect(row.getByTestId('challenge-saved-status')).toBeVisible()
    } finally {
      await otherContext.close()
    }

    // The month grid shows that the poll brought the change.
    await expect(badges(page, today)).toHaveCount(2, { timeout: 15_000 })
    expect(hiddenDayRequests).toBe(0)
    await page.getByTestId('calendar-prev-day').click()
    await expect(page.getByTestId('calendar-selected-date')).toHaveText(today)
    await expect(page.getByTestId('calendar-done-name')).toHaveText(['Chạy bộ', 'Đọc sách'])
  })

  test('AC-4: an ended event and an undone challenge show no badge', async ({ page }) => {
    const { today } = await login(page)
    const id = await createChallenge(page, 'Thiền')
    // A stored but undone record is not Done.
    runDbHelper(['seed-daily-record', id, today, 'false', '2'])

    await page.goto('/calendar')
    await expect(page.getByTestId('calendar-selected-date')).toHaveText(today)
    await page.getByTestId('calendar-create-event').click()
    await page.getByTestId('event-form-name').fill('Họp đã xong')
    await page.getByTestId('event-form-start-time').fill('00:00')
    await page.getByTestId('event-form-end-date').fill(today)
    await page.getByTestId('event-form-end-time').fill('00:01')
    await page.getByTestId('event-form-save').click()
    await expect(page.getByTestId('event-form')).toHaveCount(0)

    await expect(day(page, today).getByTestId('calendar-day-count')).toHaveText('1 sự kiện')
    await expect(badges(page, today)).toHaveCount(0)
    await expect(page.getByTestId('calendar-done-empty')).toBeVisible()
    await expect(day(page, today)).not.toHaveAttribute('aria-label', /Done/)
  })

  test('AC-1, AC-4: an archived challenge keeps its Done days on the calendar', async ({ page }) => {
    const { today } = await login(page)
    const id = await createChallenge(page, 'Viết nhật ký')
    const earlier = shiftDate(today, -3)
    runDbHelper(['set-challenge-start-date', id, shiftDate(today, -7)])
    runDbHelper(['seed-daily-record', id, earlier, 'true', '1'])
    runDbHelper(['seed-daily-record', id, today, 'true', '1'])
    await page.reload()
    await expect(page.locator('#challenge-detail-name')).toHaveText('Viết nhật ký')

    await page.locator('#archive-challenge-btn').click()
    await page.locator('#archive-dialog-confirm').click()
    await expect(page.locator('#challenge-detail-archived-label')).toContainText(today)

    await openCalendar(page, earlier)
    await expect(badges(page, earlier)).toHaveText('V')
    await expect(badges(page, today)).toHaveText('V')
    await expect(page.getByTestId('calendar-done-name')).toHaveText('Viết nhật ký')
  })
})

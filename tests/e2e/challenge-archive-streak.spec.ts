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
async function createChallenge(page: Page, name: string, targetDays: number): Promise<string> {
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

async function expectFinalStreak(page: Page, current: number, longest: number, unit: 'tuần' | 'ngày'): Promise<void> {
  await expect(page.locator('#challenge-current-streak')).toHaveText(`Chuỗi khi kết thúc theo dõi: ${current} ${unit}`)
  await expect(page.locator('#challenge-longest-streak')).toHaveText(`Kỷ lục: ${longest} ${unit}`)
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

// Story 3.6 — the streak of an archived challenge, derived by the real backend from seeded facts.
test.describe('Story 3.6 — Chuỗi khi kết thúc theo dõi (real backend)', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(90_000)
  test.beforeEach(() => resetTestDatabase())

  for (const met of [false, true]) {
    test(`1–6/7 archived mid-week with the archive week ${met ? 'met' : 'not met'} (AC-1, AC-2, AC-4)`, async ({ page }, testInfo) => {
      const { weekStart } = await login(page)
      const id = await createChallenge(page, 'Đọc sách đã lưu trữ', 2)

      // Two met weeks, then the archive week, archived on its Wednesday, two weeks ago.
      const startDate = shiftDate(weekStart, -28)
      const archiveMonday = shiftDate(weekStart, -14)
      const archiveWednesday = shiftDate(archiveMonday, 2)
      const doneDates = [0, 1, 7, 8].map((offset) => shiftDate(startDate, offset))
      doneDates.push(archiveMonday, ...(met ? [archiveWednesday] : []))
      runDbHelper(['set-challenge-start-date', id, startDate])
      runDbHelper(['seed-target-period', id, startDate, '2'])
      for (const date of doneDates) runDbHelper(['seed-daily-record', id, date, 'true', '1'])
      runDbHelper(['set-challenge-archived-on', id, archiveWednesday])
      await page.reload()

      const status = page.locator('#week-history-status')
      const expectArchiveWeek = async (isMet: boolean) => {
        await expectFinalStreak(page, isMet ? 3 : 2, isMet ? 3 : 2, 'tuần')
        await expect(page.locator('#week-history-progress')).toHaveText(isMet ? '2/2 ngày' : '1/2 ngày')
        await expect(status).toHaveText(isMet ? 'Đạt mục tiêu' : 'Kết thúc theo dõi')
      }
      await expect(page.locator('#challenge-detail-archived-label')).toContainText(archiveWednesday)
      await showWeekOf(page, archiveMonday, weekStart)
      await expectArchiveWeek(met)
      await page.screenshot({ path: testInfo.outputPath('archived-weekly-streak.png'), fullPage: true })

      // Editing the history inside the range recalculates the final streak and record.
      if (met) await undoDone(page, archiveWednesday)
      else await markDone(page, archiveWednesday)
      await expectArchiveWeek(!met)
      await page.screenshot({ path: testInfo.outputPath('archived-weekly-streak-edited.png'), fullPage: true })

      // A year later the result is the same.
      runDbHelper(['age-challenge', id, '364'])
      await page.reload()
      await expectFinalStreak(page, met ? 2 : 3, met ? 2 : 3, 'tuần')
    })
  }

  for (const archiveDayDone of [false, true]) {
    test(`7/7 archived with the archive day ${archiveDayDone ? 'Done' : 'not Done'} (AC-1, AC-3, AC-4)`, async ({ page }, testInfo) => {
      const { today, weekStart } = await login(page)
      const id = await createChallenge(page, 'Thiền đã lưu trữ', 7)

      // Three Done days, one missed day, then five Done days up to the day before the archive day.
      const startDate = shiftDate(weekStart, -14)
      const missedDay = shiftDate(today, -6)
      runDbHelper(['set-challenge-start-date', id, startDate])
      runDbHelper(['seed-target-period', id, startDate, '7'])
      for (const daysAgo of [9, 8, 7, 5, 4, 3, 2, 1]) {
        runDbHelper(['seed-daily-record', id, shiftDate(today, -daysAgo), 'true', '1'])
      }
      if (archiveDayDone) runDbHelper(['seed-daily-record', id, today, 'true', '1'])
      await page.reload()
      await expect(page.locator('#challenge-current-streak')).toContainText('Chuỗi hiện tại:')

      await page.locator('#archive-challenge-btn').click()
      await page.locator('#archive-dialog-confirm').click()
      await expect(page.locator('#challenge-detail-archived-label')).toContainText(today)
      const final = archiveDayDone ? 6 : 5
      await expectFinalStreak(page, final, final, 'ngày')
      await page.screenshot({ path: testInfo.outputPath('archived-daily-streak.png'), fullPage: true })

      // Backfilling the missed day joins both runs.
      await showWeekOf(page, missedDay, weekStart)
      await markDone(page, missedDay)
      await expectFinalStreak(page, final + 4, final + 4, 'ngày')

      // Undoing it brings the break back.
      await undoDone(page, missedDay)
      await expectFinalStreak(page, final, final, 'ngày')
      await page.screenshot({ path: testInfo.outputPath('archived-daily-streak-edited.png'), fullPage: true })

      // A year later the result is the same.
      runDbHelper(['age-challenge', id, '364'])
      await page.reload()
      await expectFinalStreak(page, final, final, 'ngày')
    })
  }
})

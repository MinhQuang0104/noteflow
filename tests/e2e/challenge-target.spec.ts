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

/** Signs in and returns the Monday of the server account week. */
async function login(page: Page): Promise<string> {
  const accountResponsePromise = page.waitForResponse(
    (res) => res.url().includes('/api/v1/account') && res.request().method() === 'GET' && res.status() === 200,
  )
  await page.goto('/sign-in')
  await page.locator('input[name="email"]').fill('owner@example.test')
  await page.locator('input[name="password"]').fill('secret123')
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/today$/)
  const account = (await (await accountResponsePromise).json()) as { week: { start_date: string } }
  return account.week.start_date
}

async function createChallenge(page: Page, name: string, target: string): Promise<string> {
  await page.goto('/challenges')
  await page.locator('#create-challenge-btn').click()
  await page.locator('#create-name').fill(name)
  await page.locator('#create-target').fill(target)
  await page.locator('#create-submit-btn').click()
  await expect(page.locator('#challenge-detail-name')).toHaveText(name)
  return page.url().split('/').pop()!
}

test.describe('Story 3.5 — Lên lịch thay đổi target (real backend)', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(90_000)
  test.beforeEach(() => resetTestDatabase())

  test('sets, changes and cancels a pending target and archive drops it (AC-1, AC-2)', async ({ page }, testInfo) => {
    const nextMonday = shiftDate(await login(page), 7)
    await createChallenge(page, 'Đọc sách đổi mục tiêu', '3')

    const current = page.locator('#challenge-target-current')
    const pending = page.locator('#challenge-target-pending')
    const input = page.locator('#challenge-target-input')
    const submit = page.locator('#challenge-target-submit')
    await expect(current).toHaveText('Mục tiêu hiện tại: 3 ngày/tuần')
    await expect(pending).toHaveCount(0)

    await input.fill('8')
    await submit.click()
    await expect(page.locator('#challenge-target-input-error')).toContainText('từ 1 đến 7')
    await expect(pending).toHaveCount(0)

    await input.fill('5')
    await submit.click()
    await expect(pending).toHaveText(`Mục tiêu chờ: 5 ngày/tuần, áp dụng từ thứ Hai ngày ${nextMonday}.`)
    await expect(current).toHaveText('Mục tiêu hiện tại: 3 ngày/tuần')
    await page.screenshot({ path: testInfo.outputPath('target-pending.png'), fullPage: true })

    await input.fill('4')
    await submit.click()
    await expect(pending).toContainText('4 ngày/tuần')
    await page.reload()
    await expect(pending).toContainText('4 ngày/tuần')

    await page.locator('#challenge-target-cancel').click()
    await expect(pending).toHaveCount(0)
    await page.reload()
    await expect(current).toHaveText('Mục tiêu hiện tại: 3 ngày/tuần')
    await expect(pending).toHaveCount(0)

    await input.fill('2')
    await submit.click()
    await expect(pending).toContainText('2 ngày/tuần')
    await page.locator('#archive-challenge-btn').click()
    await page.locator('#archive-dialog-confirm').click()
    await expect(page.locator('[data-testid="challenge-archived-label"]')).toBeVisible()
    await expect(page.locator('#challenge-target-editor')).toHaveCount(0)
    await page.waitForLoadState('networkidle')

    const progressPromise = page.waitForResponse(
      (res) => res.url().endsWith('/progress') && res.request().method() === 'GET' && res.status() === 200,
    )
    await page.reload()
    const progress = (await (await progressPromise).json()) as { current_target: number, pending_target: unknown }
    expect(progress.pending_target).toBeNull()
    expect(progress.current_target).toBe(3)
    await expect(page.locator('[data-testid="challenge-archived-label"]')).toBeVisible()
    await expect(page.locator('#challenge-target-editor')).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('target-archived.png'), fullPage: true })
  })

  test('a unit switch starts the current streak at 0 and keeps both records (AC-5)', async ({ page }, testInfo) => {
    const currentWeekStart = await login(page)
    const challengeId = await createChallenge(page, 'Thiền đổi đơn vị', '7')
    const startDate = shiftDate(currentWeekStart, -14)

    // Two met weeks at 3 days, then 7/7 from this Monday. Friday to Sunday of last week are Done,
    // so a run joined across the switch would be visible.
    runDbHelper(['set-challenge-start-date', challengeId, startDate])
    runDbHelper(['clear-target-periods', challengeId])
    runDbHelper(['seed-target-period', challengeId, startDate, '3'])
    runDbHelper(['seed-target-period', challengeId, currentWeekStart, '7'])
    for (const offset of [-14, -13, -12, -3, -2, -1]) {
      runDbHelper(['seed-daily-record', challengeId, shiftDate(currentWeekStart, offset), 'true', '1'])
    }
    await page.reload()

    await expect(page.locator('#challenge-target-current')).toHaveText('Mục tiêu hiện tại: 7 ngày/tuần')
    await expect(page.getByRole('list', { name: 'Chuỗi theo ngày' })).toBeVisible()
    await expect(page.locator('#challenge-current-streak')).toHaveText('Chuỗi hiện tại: 0 ngày')
    await expect(page.locator('#challenge-longest-streak')).toHaveText('Kỷ lục: 0 ngày')
    await expect(page.locator('#challenge-other-unit-record')).toHaveText('Kỷ lục: 2 tuần')
    await page.screenshot({ path: testInfo.outputPath('target-unit-switch.png'), fullPage: true })
  })
})

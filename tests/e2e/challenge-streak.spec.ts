import { expect, test, type Page, type Route } from '@playwright/test'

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

async function login(page: Page): Promise<void> {
  await page.goto('/sign-in')
  await page.locator('input[name="email"]').fill('owner@example.test')
  await page.locator('input[name="password"]').fill('secret123')
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/today$/)
}

// Story 3.2 — Áp dụng tuần khởi động (warm-up week)
// Verifies mid-week start shows warm-up notice with next Monday and "Tuần khởi động" in history,
// while Monday start shows no warm-up.

const weekDates = ['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20']

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    contentType: status >= 400 ? 'application/problem+json' : 'application/json',
    headers: { 'Cache-Control': 'private, no-store' },
    body: JSON.stringify(body),
  })
}

async function installWarmUpFakeServer(
  page: Page,
  options: {
    challengeId: string
    challengeName: string
    startDate: string
    accountDate: string
    countingFrom: string
    warmUpActive: boolean
    doneDates?: string[]
  },
): Promise<void> {
  const doneSet = new Set(options.doneDates ?? [])

  await page.route('**/api/v1/session', route => json(route, 200, {
    owner: { id: 1, name: 'Owner', email: 'owner@example.test' },
  }))
  await page.route('**/api/v1/account', route => json(route, 200, {
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: options.accountDate,
    week: { start_date: weekDates[0], end_date: weekDates[6] },
    account_revision: 1,
    data_epoch: 1,
    write_state: 'open',
  }))

  await page.route(/\/api\/v1\/challenges(\/.*)?(\?.*)?$/, async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '')
    const challenge = {
      id: options.challengeId,
      name: options.challengeName,
      description: null,
      start_date: options.startDate,
      target_days: 3,
      row_version: 1,
      created_at: `${options.startDate}T01:00:00Z`,
      updated_at: `${options.startDate}T01:00:00Z`,
    }

    if (path === '/challenges' && request.method() === 'GET') {
      const doneDays = weekDates.filter(d => doneSet.has(d)).length
      return json(route, 200, {
        challenges: [{
          ...challenge,
          week_progress: { start_date: weekDates[0], end_date: weekDates[6], done_days: doneDays, target_days: 3 },
          today: { local_date: options.accountDate, is_done: doneSet.has(options.accountDate), completion_version: doneSet.has(options.accountDate) ? 1 : 0 },
        }],
      })
    }

    if (path === `/challenges/${options.challengeId}` && request.method() === 'GET') {
      return json(route, 200, { challenge })
    }

    if (path === `/challenges/${options.challengeId}/progress` && request.method() === 'GET') {
      return json(route, 200, {
        counting_from: options.countingFrom,
        warm_up_active: options.warmUpActive,
        streak_unit: 'week',
        current_streak: 0,
        longest_streak: 0,
        current_target: 3,
        pending_target: null,
        longest_streak_by_unit: { week: 0, day: null },
        final: false,
        final_week_status: null,
      })
    }

    const weekMatch = path.match(/^\/challenges\/([^/]+)\/weeks\/(\d{4}-\d{2}-\d{2})\/days$/)
    if (weekMatch && request.method() === 'GET') {
      const doneDays = weekDates.filter(d => doneSet.has(d)).length
      return json(route, 200, {
        week: { start_date: weekDates[0], end_date: weekDates[6], has_previous: false, has_next: false },
        days: weekDates.map(date => ({
          local_date: date,
          is_done: doneSet.has(date),
          completion_version: doneSet.has(date) ? 1 : 0,
          has_journal: false,
          editable: date >= options.startDate && date <= options.accountDate,
          not_editable_reason: date < options.startDate ? 'before_start' : date > options.accountDate ? 'future' : null,
        })),
        evaluation: {
          done_days: doneDays,
          target_days: 3,
          status: doneDays >= 3 ? 'met' : 'in_progress',
          warm_up: options.warmUpActive,
        },
      })
    }

    const journalMatch = path.match(/^\/challenges\/([^/]+)\/journals\/(\d{4}-\d{2}-\d{2})$/)
    if (journalMatch && request.method() === 'GET') {
      return json(route, 200, {
        journal: {
          challenge_id: options.challengeId,
          local_date: journalMatch[2],
          journal: null,
          journal_version: 0,
        },
      })
    }

    return json(route, 404, { message: `Unexpected ${request.method()} ${path}` })
  })
}

test.describe('Story 3.2 — Tuần khởi động (warm-up UI)', () => {
  test('mid-week start shows warm-up notice with next Monday and "Tuần khởi động" in history (AC-1)', async ({ page }) => {
    const challengeId = 'c3200000-0000-4000-8000-000000000001'
    await installWarmUpFakeServer(page, {
      challengeId,
      challengeName: 'Đọc sách buổi tối',
      startDate: '2026-09-16',
      accountDate: '2026-09-18',
      countingFrom: '2026-09-21',
      warmUpActive: true,
      doneDates: ['2026-09-16', '2026-09-17'],
    })

    await page.goto(`/challenges/${challengeId}`)
    await expect(page.locator('#challenge-progress-summary')).toBeVisible()
    await expect(page.locator('#challenge-warm-up-badge')).toHaveText('Tuần khởi động')
    await expect(page.locator('#challenge-warm-up-notice')).toContainText('Done vẫn được lưu lại')
    await expect(page.locator('#challenge-counting-from')).toHaveText('2026-09-21')

    await expect(page.locator('#challenge-week-history')).toBeVisible()
    await expect(page.locator('#week-history-warm-up')).toHaveText('Tuần khởi động')
    await expect(page.locator('#week-history-progress')).toHaveText('2/3 ngày')
    await expect(page.getByTestId('history-day-2026-09-16')).toContainText('✓')
  })

  test('Monday start shows no warm-up notice in summary or history (AC-2)', async ({ page }) => {
    const challengeId = 'c3200000-0000-4000-8000-000000000002'
    await installWarmUpFakeServer(page, {
      challengeId,
      challengeName: 'Chạy bộ sáng thứ Hai',
      startDate: '2026-09-14',
      accountDate: '2026-09-18',
      countingFrom: '2026-09-14',
      warmUpActive: false,
      doneDates: ['2026-09-14'],
    })

    await page.goto(`/challenges/${challengeId}`)
    await expect(page.locator('#challenge-progress-summary')).toBeVisible()
    await expect(page.locator('#challenge-warm-up-badge')).toHaveCount(0)
    await expect(page.locator('#challenge-warm-up-notice')).toHaveCount(0)
    await expect(page.locator('#challenge-counting-from')).toHaveText('2026-09-14')

    await expect(page.locator('#challenge-week-history')).toBeVisible()
    await expect(page.locator('#week-history-warm-up')).toHaveCount(0)
  })
})

test.describe('Story 3.2 — Tuần khởi động (real backend)', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(90_000)
  test.beforeEach(() => resetTestDatabase())

  test('real backend returns warm-up state for mid-week start and no warm-up for Monday start', async ({ page }) => {
    const accountResponsePromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/account') && res.request().method() === 'GET' && res.status() === 200,
    )
    await login(page)

    const accountRes = await accountResponsePromise
    const accountData = (await accountRes.json()) as {
      account_date: string
      week: { start_date: string; end_date: string }
    }
    const currentWeekStart = accountData.week.start_date
    const nextMonday = shiftDate(currentWeekStart, 7)

    // Create challenge through the app
    await page.goto('/challenges')
    await page.locator('#create-challenge-btn').click()
    await page.locator('#create-name').fill('Thiền 10 phút')
    await page.locator('#create-target').fill('3')
    await page.locator('#create-submit-btn').click()

    await expect(page.locator('#challenge-detail-name')).toHaveText('Thiền 10 phút')
    const createdChallengeId = page.url().split('/').pop()!

    // 1. Mid-week start: if today is mid-week, use current week; if today is Monday, use last Wednesday
    const isMondayToday = accountData.account_date === currentWeekStart
    const midWeekStart = isMondayToday ? shiftDate(currentWeekStart, -5) : shiftDate(currentWeekStart, 1)

    runDbHelper(['set-challenge-start-date', createdChallengeId, midWeekStart])
    runDbHelper(['seed-target-period', createdChallengeId, midWeekStart, '3'])
    runDbHelper(['seed-daily-record', createdChallengeId, midWeekStart, 'true', '1'])

    await page.reload()
    await expect(page.locator('#challenge-progress-summary')).toBeVisible()

    if (isMondayToday) {
      await expect(page.locator('#challenge-warm-up-notice')).toHaveCount(0)
      await expect(page.locator('#challenge-counting-from')).toHaveText(currentWeekStart)
      await page.locator('#week-history-previous').click()
      await expect(page.locator('#week-history-warm-up')).toHaveText('Tuần khởi động')
      await expect(page.locator('#week-history-progress')).toHaveText('1/3 ngày')
    } else {
      await expect(page.locator('#challenge-warm-up-badge')).toHaveText('Tuần khởi động')
      await expect(page.locator('#challenge-warm-up-notice')).toContainText('Done vẫn được lưu lại')
      await expect(page.locator('#challenge-counting-from')).toHaveText(nextMonday)
      await expect(page.locator('#week-history-warm-up')).toHaveText('Tuần khởi động')
      await expect(page.locator('#week-history-progress')).toHaveText('1/3 ngày')
    }

    // 2. Monday start: move start_date to currentWeekStart -> no warm-up
    runDbHelper(['set-challenge-start-date', createdChallengeId, currentWeekStart])
    runDbHelper(['seed-target-period', createdChallengeId, currentWeekStart, '3'])

    await page.reload()
    await expect(page.locator('#challenge-progress-summary')).toBeVisible()
    await expect(page.locator('#challenge-warm-up-badge')).toHaveCount(0)
    await expect(page.locator('#challenge-warm-up-notice')).toHaveCount(0)
    await expect(page.locator('#challenge-counting-from')).toHaveText(currentWeekStart)
    await expect(page.locator('#week-history-warm-up')).toHaveCount(0)
  })
})

// Story 3.4 — daily streak of a 7/7 challenge derived by the real backend from seeded Done days.
test.describe('Story 3.4 — Chuỗi ngày (real backend)', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(90_000)
  test.beforeEach(() => resetTestDatabase())

  test('counts days across a week boundary, keeps the run while today is open and breaks it on a missed day (AC-1, AC-2, AC-3)', async ({ page }, testInfo) => {
    const accountResponsePromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/account') && res.request().method() === 'GET' && res.status() === 200,
    )
    await login(page)
    const account = (await (await accountResponsePromise).json()) as {
      account_date: string
      week: { start_date: string }
    }
    const today = account.account_date
    const currentWeekStart = account.week.start_date
    // Ended days of the current week: 0 on a Monday, 6 on a Sunday.
    const endedThisWeek = (Date.parse(today) - Date.parse(currentWeekStart)) / 86_400_000

    await page.goto('/challenges')
    await page.locator('#create-challenge-btn').click()
    await page.locator('#create-name').fill('Thiền mỗi ngày')
    await page.locator('#create-target').fill('7')
    await page.locator('#create-submit-btn').click()
    await expect(page.locator('#challenge-detail-name')).toHaveText('Thiền mỗi ngày')
    const challengeId = page.url().split('/').pop()!

    // Nine Done days up to yesterday always cross at least one Monday.
    const startDate = shiftDate(currentWeekStart, -14)
    runDbHelper(['set-challenge-start-date', challengeId, startDate])
    runDbHelper(['seed-target-period', challengeId, startDate, '7'])
    for (let daysAgo = 9; daysAgo >= 1; daysAgo--) {
      runDbHelper(['seed-daily-record', challengeId, shiftDate(today, -daysAgo), 'true', '1'])
    }
    await page.reload()

    const current = page.locator('#challenge-current-streak')
    const record = page.locator('#challenge-longest-streak')
    const weekProgress = page.getByTestId('challenge-list-progress')
    await expect(page.getByRole('list', { name: 'Chuỗi theo ngày' })).toBeVisible()
    await expect(current).toHaveText('Chuỗi hiện tại: 9 ngày')
    await expect(record).toHaveText('Kỷ lục: 9 ngày')
    await expect(weekProgress).toHaveText(`${endedThisWeek}/7 ngày tuần này`)
    await page.screenshot({ path: testInfo.outputPath('daily-streak-today-open.png'), fullPage: true })

    // Yesterday was missed for the whole day: the run breaks, the record and the week progress remain.
    runDbHelper(['seed-daily-record', challengeId, shiftDate(today, -1), 'false', '2'])
    await page.reload()
    const doneThisWeek = Math.max(endedThisWeek - 1, 0)
    await expect(current).toHaveText('Chuỗi hiện tại: 0 ngày')
    await expect(record).toHaveText('Kỷ lục: 8 ngày')
    await expect(weekProgress).toHaveText(`${doneThisWeek}/7 ngày tuần này`)
    await page.screenshot({ path: testInfo.outputPath('daily-streak-missed-day.png'), fullPage: true })

    await page.getByTestId(`history-day-${today}`).click()
    await page.locator('#history-action-btn').click()
    await expect(current).toHaveText('Chuỗi hiện tại: 1 ngày')
    await expect(record).toHaveText('Kỷ lục: 8 ngày')
    await expect(weekProgress).toHaveText(`${doneThisWeek + 1}/7 ngày tuần này`)
  })
})

// Story 3.3 — weekly streak derived by the real backend from seeded Done days.
test.describe('Story 3.3 — Chuỗi tuần (real backend)', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(90_000)
  test.beforeEach(() => resetTestDatabase())

  test('shows the streak and record, restores it by backfill and keeps it while the current week is below target (AC-1, AC-2, AC-3)', async ({ page }, testInfo) => {
    const accountResponsePromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/account') && res.request().method() === 'GET' && res.status() === 200,
    )
    await login(page)
    const account = (await (await accountResponsePromise).json()) as {
      account_date: string
      week: { start_date: string }
    }
    const today = account.account_date
    const currentWeekStart = account.week.start_date
    const weekStartAgo = (weeks: number) => shiftDate(currentWeekStart, -7 * weeks)

    await page.goto('/challenges')
    await page.locator('#create-challenge-btn').click()
    await page.locator('#create-name').fill('Đọc sách hằng tuần')
    await page.locator('#create-target').fill('2')
    await page.locator('#create-submit-btn').click()
    await expect(page.locator('#challenge-detail-name')).toHaveText('Đọc sách hằng tuần')
    const challengeId = page.url().split('/').pop()!

    // Four ended weeks from a Monday start: three met (one with an extra day), the second one short by a day.
    runDbHelper(['set-challenge-start-date', challengeId, weekStartAgo(4)])
    runDbHelper(['seed-target-period', challengeId, weekStartAgo(4), '2'])
    const doneDays: Array<[weeksAgo: number, dayOffset: number]> = [[4, 0], [4, 1], [4, 2], [3, 0], [2, 0], [2, 1], [1, 0], [1, 1]]
    for (const [weeksAgo, dayOffset] of doneDays) {
      runDbHelper(['seed-daily-record', challengeId, shiftDate(weekStartAgo(weeksAgo), dayOffset), 'true', '1'])
    }
    await page.reload()

    const current = page.locator('#challenge-current-streak')
    const record = page.locator('#challenge-longest-streak')
    const weekProgress = page.getByTestId('challenge-list-progress')
    await expect(page.getByRole('list', { name: 'Chuỗi theo tuần' })).toBeVisible()
    await expect(current).toHaveText('Chuỗi hiện tại: 2 tuần')
    await expect(record).toHaveText('Kỷ lục: 2 tuần')
    await expect(weekProgress).toHaveText('0/2 ngày tuần này')

    // Backfill the missing day three weeks back: the ended week becomes met.
    for (const weeksAgo of [1, 2, 3]) {
      await page.locator('#week-history-previous').click()
      await expect(page.getByTestId(`history-day-${weekStartAgo(weeksAgo)}`)).toBeVisible()
    }
    const missingDay = shiftDate(weekStartAgo(3), 1)
    await page.getByTestId(`history-day-${missingDay}`).click()
    await page.locator('#history-action-btn').click()
    await expect(current).toHaveText('Chuỗi hiện tại: 4 tuần')
    await expect(record).toHaveText('Kỷ lục: 4 tuần')
    await page.screenshot({ path: testInfo.outputPath('weekly-streak-restored.png'), fullPage: true })

    // Done today leaves the current week below its target of 2: the streak is kept.
    await page.reload()
    await page.getByTestId(`history-day-${today}`).click()
    await page.locator('#history-action-btn').click()
    await expect(weekProgress).toHaveText('1/2 ngày tuần này')
    await expect(current).toHaveText('Chuỗi hiện tại: 4 tuần')
    await expect(record).toHaveText('Kỷ lục: 4 tuần')
    await page.screenshot({ path: testInfo.outputPath('weekly-streak-current-week-below-target.png'), fullPage: true })

    // Undo the backfilled day: the ended week is short again and the streak follows.
    for (const weeksAgo of [1, 2, 3]) {
      await page.locator('#week-history-previous').click()
      await expect(page.getByTestId(`history-day-${weekStartAgo(weeksAgo)}`)).toBeVisible()
    }
    await page.getByTestId(`history-day-${missingDay}`).click()
    await page.locator('#history-action-btn').click()
    await page.locator('#history-undo-confirm').click()
    await expect(current).toHaveText('Chuỗi hiện tại: 2 tuần')
    await expect(record).toHaveText('Kỷ lục: 2 tuần')
  })
})

import { expect, test, type Page, type Route } from '@playwright/test'

// Story 3.1 — Xem tiến độ tuần và lịch sử theo target
// Verifies weekly progress and evaluation in Today and History, target timeline for older weeks,
// and distinct error with retry and no-data states.

const challengeId = 'c3100000-0000-4000-8000-000000000031'
const challengeName = 'Chạy bộ buổi sáng'
const startDate = '2026-09-07'
const accountDate = '2026-09-19'
const currentWeekDates = ['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20']
const olderWeekDates = ['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-11', '2026-09-12', '2026-09-13']

interface DayRecord {
  is_done: boolean
  completion_version: number
  journal: string | null
  journal_version: number
}

interface FakeServer {
  revision: number
  targetDays: number
  olderTargetDays: number
  records: Map<string, DayRecord>
  completionWrites: Array<{ date: string; body: Record<string, unknown> }>
  failNextHistoryLoad: boolean
}

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    contentType: status >= 400 ? 'application/problem+json' : 'application/json',
    headers: { 'Cache-Control': 'private, no-store' },
    body: JSON.stringify(body),
  })
}

function recordOf(server: FakeServer, date: string): DayRecord {
  return server.records.get(date) ?? { is_done: false, completion_version: 0, journal: null, journal_version: 0 }
}

function currentWeekProgress(server: FakeServer) {
  const done = currentWeekDates.filter(date => recordOf(server, date).is_done).length
  return { start_date: currentWeekDates[0]!, end_date: currentWeekDates[6]!, done_days: done, target_days: server.targetDays }
}

function notEditableReason(date: string): 'before_start' | 'future' | null {
  if (date < startDate) return 'before_start'
  if (date > accountDate) return 'future'
  return null
}

function weekEvaluation(server: FakeServer, weekStart: string) {
  if (weekStart === olderWeekDates[0]) {
    const done = olderWeekDates.filter(date => recordOf(server, date).is_done).length
    const target = server.olderTargetDays
    return {
      done_days: done,
      target_days: target,
      status: (done >= target ? 'met' : 'not_met') as 'met' | 'not_met' | 'in_progress',
    }
  }
  const done = currentWeekDates.filter(date => recordOf(server, date).is_done).length
  const target = server.targetDays
  return {
    done_days: done,
    target_days: target,
    status: (done >= target ? 'met' : 'in_progress') as 'met' | 'not_met' | 'in_progress',
  }
}

async function installFakeServer(page: Page, initialRecords?: [string, DayRecord][]): Promise<FakeServer> {
  const server: FakeServer = {
    revision: 1,
    targetDays: 3,
    olderTargetDays: 2,
    records: new Map(initialRecords ?? []),
    completionWrites: [],
    failNextHistoryLoad: false,
  }

  await page.route('**/api/v1/session', route => json(route, 200, {
    owner: { id: 1, name: 'Owner', email: 'owner@example.test' },
  }))

  await page.route('**/api/v1/account', route => json(route, 200, {
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: accountDate,
    week: { start_date: currentWeekDates[0], end_date: currentWeekDates[6] },
    account_revision: server.revision,
    data_epoch: 1,
    write_state: 'open',
  }))

  await page.route(/\/api\/v1\/challenges(\/.*)?(\?.*)?$/, async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '')
    const challenge = {
      id: challengeId,
      name: challengeName,
      description: null,
      start_date: startDate,
      target_days: server.targetDays,
      row_version: 1,
      created_at: '2026-09-07T01:00:00Z',
      updated_at: '2026-09-07T01:00:00Z',
    }

    if (path === '/challenges' && request.method() === 'GET') {
      const today = recordOf(server, accountDate)
      return json(route, 200, {
        challenges: [{
          ...challenge,
          week_progress: currentWeekProgress(server),
          today: { local_date: accountDate, is_done: today.is_done, completion_version: today.completion_version },
        }],
      })
    }

    if (path === `/challenges/${challengeId}` && request.method() === 'GET') {
      return json(route, 200, { challenge })
    }

    const weekMatch = path.match(/^\/challenges\/([^/]+)\/weeks\/(\d{4}-\d{2}-\d{2})\/days$/)
    if (weekMatch && request.method() === 'GET') {
      if (server.failNextHistoryLoad) {
        server.failNextHistoryLoad = false
        return route.abort('failed')
      }
      const requestedWeekStart = weekMatch[2]!
      const requestedWeek = requestedWeekStart === olderWeekDates[0] ? olderWeekDates : currentWeekDates
      return json(route, 200, {
        week: {
          start_date: requestedWeek[0]!,
          end_date: requestedWeek[6]!,
          has_previous: requestedWeekStart === currentWeekDates[0],
          has_next: requestedWeekStart === olderWeekDates[0],
        },
        days: requestedWeek.map((date) => {
          const record = recordOf(server, date)
          const reason = notEditableReason(date)
          return {
            local_date: date,
            is_done: record.is_done,
            completion_version: record.completion_version,
            has_journal: record.journal !== null,
            editable: reason === null,
            not_editable_reason: reason,
          }
        }),
        evaluation: weekEvaluation(server, requestedWeekStart),
      })
    }

    const completionMatch = path.match(/^\/challenges\/([^/]+)\/completions\/(\d{4}-\d{2}-\d{2})$/)
    if (completionMatch && request.method() === 'PUT') {
      const date = completionMatch[2]!
      const body = JSON.parse(request.postData() || '{}') as { is_done: boolean; base_completion_version: number }
      server.completionWrites.push({ date, body })
      const record = recordOf(server, date)
      server.records.set(date, { ...record, is_done: body.is_done, completion_version: record.completion_version + 1 })
      server.revision += 1
      const saved = recordOf(server, date)
      return json(route, 200, {
        completion: { challenge_id: challengeId, local_date: date, is_done: saved.is_done, completion_version: saved.completion_version },
        week_progress: currentWeekProgress(server),
        account_revision: server.revision,
        data_epoch: 1,
      })
    }

    const journalMatch = path.match(/^\/challenges\/([^/]+)\/journals\/(\d{4}-\d{2}-\d{2})$/)
    if (journalMatch && request.method() === 'GET') {
      const date = journalMatch[2]!
      const record = recordOf(server, date)
      return json(route, 200, {
        journal: {
          challenge_id: challengeId,
          local_date: date,
          journal: record.journal,
          journal_version: record.journal_version,
        },
      })
    }

    return json(route, 404, { message: `Unexpected ${request.method()} ${path}` })
  })

  return server
}

test.describe('Story 3.1 — Xem tiến độ tuần và lịch sử theo target', () => {
  test('a 3/7 challenge shows 2/3 then 4/3 after more Done days in Today and the history alike (AC-1)', async ({ page }) => {
    // 1. Initial state: 2 Done days in current week (2026-09-16 and 2026-09-17)
    await installFakeServer(page, [
      ['2026-09-16', { is_done: true, completion_version: 1, journal: null, journal_version: 0 }],
      ['2026-09-17', { is_done: true, completion_version: 1, journal: null, journal_version: 0 }],
    ])

    // Open challenge detail history
    await page.goto(`/challenges/${challengeId}`)
    await expect(page.locator('#challenge-week-history')).toBeVisible()

    // History shows "2/3 ngày" and "Đang diễn ra"
    await expect(page.locator('#week-history-progress')).toHaveText('2/3 ngày')
    await expect(page.locator('#week-history-status')).toHaveText('Đang diễn ra')

    // Today shows "2/3 ngày tuần này"
    await page.goto('/today')
    const todayRow = page.getByTestId(`today-challenge-${challengeId}`)
    await expect(todayRow).toBeVisible()
    await expect(todayRow.getByTestId('challenge-progress')).toContainText('2/3 ngày tuần này')

    // Return to history to mark 2 more days Done (2026-09-18 and 2026-09-19)
    await page.goto(`/challenges/${challengeId}`)
    const day18 = page.getByTestId('history-day-2026-09-18')
    await day18.click()
    await page.locator('#history-action-btn').click()
    await expect(page.locator('#history-save-status')).toHaveText('Đã lưu Done cho ngày này.')

    const day19 = page.getByTestId('history-day-2026-09-19')
    await day19.click()
    await page.locator('#history-action-btn').click()
    await expect(page.locator('#history-save-status')).toHaveText('Đã lưu Done cho ngày này.')

    // History now shows 4 Done days: "4/3 ngày" and "Đạt mục tiêu"
    await expect(page.locator('#week-history-progress')).toHaveText('4/3 ngày')
    await expect(page.locator('#week-history-status')).toHaveText('Đạt mục tiêu')

    // Today also reflects "4/3 ngày tuần này"
    await page.goto('/today')
    await expect(todayRow.getByTestId('challenge-progress')).toContainText('4/3 ngày tuần này')
  })

  test('an older week seeded with another target shows that target (AC-2)', async ({ page }) => {
    // Current week has target 3 (0 Done), older week has target 2 (2 Done)
    await installFakeServer(page, [
      ['2026-09-08', { is_done: true, completion_version: 1, journal: null, journal_version: 0 }],
      ['2026-09-09', { is_done: true, completion_version: 1, journal: null, journal_version: 0 }],
    ])

    await page.goto(`/challenges/${challengeId}`)
    await expect(page.locator('#challenge-week-history')).toBeVisible()

    // Current week shows target 3 (0/3 ngày)
    await expect(page.locator('#week-history-range')).toHaveText('2026-09-14 – 2026-09-20')
    await expect(page.locator('#week-history-progress')).toHaveText('0/3 ngày')
    await expect(page.locator('#week-history-status')).toHaveText('Đang diễn ra')

    // Navigate to older week with "Tuần trước"
    const prevBtn = page.locator('#week-history-previous')
    await expect(prevBtn).toBeEnabled()
    await prevBtn.click()

    // Older week evaluates with its effective target (target 2: "2/2 ngày", "Đạt mục tiêu")
    await expect(page.locator('#week-history-range')).toHaveText('2026-09-07 – 2026-09-13')
    await expect(page.locator('#week-history-progress')).toHaveText('2/2 ngày')
    await expect(page.locator('#week-history-status')).toHaveText('Đạt mục tiêu')

    // Navigate back to current week with "Tuần sau"
    const nextBtn = page.locator('#week-history-next')
    await expect(nextBtn).toBeEnabled()
    await nextBtn.click()

    // Current week retains its own target (target 3: "0/3 ngày")
    await expect(page.locator('#week-history-range')).toHaveText('2026-09-14 – 2026-09-20')
    await expect(page.locator('#week-history-progress')).toHaveText('0/3 ngày')
  })

  test('a failed history load shows retry and never the empty state (AC-3)', async ({ page }) => {
    const server = await installFakeServer(page, [
      ['2026-09-16', { is_done: true, completion_version: 1, journal: null, journal_version: 0 }],
      ['2026-09-17', { is_done: true, completion_version: 1, journal: null, journal_version: 0 }],
    ])

    // Arm the server to fail the initial history load
    server.failNextHistoryLoad = true

    await page.goto(`/challenges/${challengeId}`)

    // Error state appears with retry button
    const errorBlock = page.locator('#week-history-error')
    await expect(errorBlock).toBeVisible()
    await expect(errorBlock).toContainText('Không thể tải lịch sử tuần.')

    const retryBtn = page.locator('#week-history-load-retry')
    await expect(retryBtn).toBeVisible()

    // Crucial AC-3 boundary: an error never renders the empty state
    await expect(page.locator('#week-history-empty')).toHaveCount(0)

    // Click "Thử lại" to recover
    await retryBtn.click()

    // History recovers and displays the week result and days
    await expect(errorBlock).toHaveCount(0)
    await expect(page.locator('#week-history-result')).toBeVisible()
    await expect(page.locator('#week-history-progress')).toHaveText('2/3 ngày')
    await expect(page.locator('#week-history-status')).toHaveText('Đang diễn ra')
  })
})

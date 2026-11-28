import { expect, test, type Page, type Route } from '@playwright/test'

// Story 2.4 — backfill and undo from the challenge detail week history.
// A stateful fake of the challenge API: the server alone decides the day window
// (start date 2026-09-16 to account-today 2026-09-19) and every stored version.

const challengeId = 'c2400000-0000-4000-8000-000000000024'
const challengeName = 'Chạy bộ buổi sáng'
const startDate = '2026-09-16'
const accountDate = '2026-09-19'
const weekDates = ['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20']

interface DayRecord {
  is_done: boolean
  completion_version: number
  journal: string | null
  journal_version: number
}

interface FakeServer {
  revision: number
  records: Map<string, DayRecord>
  completionWrites: Array<{ date: string; body: Record<string, unknown> }>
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

function weekProgress(server: FakeServer) {
  const done = weekDates.filter(date => recordOf(server, date).is_done).length
  return { start_date: weekDates[0], end_date: weekDates[6], done_days: done, target_days: 3 }
}

function notEditableReason(date: string): 'before_start' | 'future' | null {
  if (date < startDate) return 'before_start'
  if (date > accountDate) return 'future'
  return null
}

async function installFakeServer(page: Page): Promise<FakeServer> {
  const server: FakeServer = {
    revision: 3,
    records: new Map([
      ['2026-09-17', { is_done: true, completion_version: 1, journal: 'Chạy 5 km quanh hồ', journal_version: 1 }],
    ]),
    completionWrites: [],
  }

  await page.route('**/api/v1/session', route => json(route, 200, {
    owner: { id: 1, name: 'Owner', email: 'owner@example.test' },
  }))
  await page.route('**/api/v1/account', route => json(route, 200, {
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: accountDate,
    week: { start_date: weekDates[0], end_date: weekDates[6] },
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
      target_days: 3,
      row_version: 1,
      created_at: '2026-09-16T01:00:00Z',
      updated_at: '2026-09-16T01:00:00Z',
    }

    if (path === '/challenges' && request.method() === 'GET') {
      const today = recordOf(server, accountDate)
      return json(route, 200, {
        challenges: [{
          ...challenge,
          week_progress: weekProgress(server),
          today: { local_date: accountDate, is_done: today.is_done, completion_version: today.completion_version },
        }],
      })
    }

    if (path === `/challenges/${challengeId}` && request.method() === 'GET') {
      return json(route, 200, { challenge })
    }

    const week = path.match(/^\/challenges\/([^/]+)\/weeks\/(\d{4}-\d{2}-\d{2})\/days$/)
    if (week && request.method() === 'GET') {
      if (week[2] !== weekDates[0]) return json(route, 422, { message: 'Tuần không hợp lệ.', errors: { week_start: ['invalid'] } })
      return json(route, 200, {
        week: { start_date: weekDates[0], end_date: weekDates[6], has_previous: false, has_next: false },
        days: weekDates.map((date) => {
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
      })
    }

    const completion = path.match(/^\/challenges\/([^/]+)\/completions\/(\d{4}-\d{2}-\d{2})$/)
    if (completion && request.method() === 'PUT') {
      const date = completion[2]!
      const body = JSON.parse(request.postData() || '{}') as { is_done: boolean; base_completion_version: number }
      server.completionWrites.push({ date, body })
      if (notEditableReason(date)) {
        return json(route, 422, { message: 'Ngày không hợp lệ.', errors: { local_date: ['before_start'] } })
      }
      const record = recordOf(server, date)
      if (record.is_done !== body.is_done) {
        if (body.base_completion_version !== record.completion_version) {
          return json(route, 409, {
            message: 'Xung đột phiên bản.',
            code: 'version_conflict',
            resource_id: challengeId,
            current_version: record.completion_version,
            current_snapshot: { challenge_id: challengeId, local_date: date, is_done: record.is_done, completion_version: record.completion_version },
          })
        }
        // Completion writes never touch the journal.
        server.records.set(date, { ...record, is_done: body.is_done, completion_version: record.completion_version + 1 })
        server.revision += 1
      }
      const saved = recordOf(server, date)
      return json(route, 200, {
        completion: { challenge_id: challengeId, local_date: date, is_done: saved.is_done, completion_version: saved.completion_version },
        week_progress: weekProgress(server),
        account_revision: server.revision,
        data_epoch: 1,
      })
    }

    const journal = path.match(/^\/challenges\/([^/]+)\/journals\/(\d{4}-\d{2}-\d{2})$/)
    if (journal && request.method() === 'GET') {
      const record = recordOf(server, journal[2]!)
      return json(route, 200, {
        journal: { challenge_id: challengeId, local_date: journal[2], journal: record.journal, journal_version: record.journal_version },
      })
    }

    return json(route, 404, { message: `Unexpected ${request.method()} ${path}` })
  })

  return server
}

async function openHistory(page: Page) {
  await page.goto(`/challenges/${challengeId}`)
  await expect(page.locator('#challenge-week-history')).toBeVisible()
  await expect(page.locator('[data-testid^="history-day-"]')).toHaveCount(7)
}

test.describe('Story 2.4 — challenge week history', () => {
  test('backfill a past day updates the history, Today and the list week progress', async ({ page }) => {
    const server = await installFakeServer(page)
    await openHistory(page)

    await expect(page.getByTestId('challenge-list-progress')).toHaveText('1/3 ngày tuần này')
    const pastDay = page.getByTestId('history-day-2026-09-18')
    await expect(pastDay).toHaveAttribute('aria-label', 'Thứ Sáu 2026-09-18, chưa Done')
    await pastDay.click()
    await expect(page.locator('#history-action-btn')).toHaveText('Đánh dấu Done')

    await page.locator('#history-action-btn').click()

    await expect(page.locator('#history-save-status')).toHaveText('Đã lưu Done cho ngày này.')
    await expect(page.locator('#history-selected-state')).toHaveText('Đã Done')
    await expect(pastDay).toHaveAttribute('aria-label', 'Thứ Sáu 2026-09-18, đã Done')
    await expect(page.getByTestId('challenge-list-progress')).toHaveText('2/3 ngày tuần này')
    expect(server.completionWrites).toEqual([
      { date: '2026-09-18', body: expect.objectContaining({ is_done: true, base_completion_version: 0, data_epoch: 1 }) },
    ])
    expect(recordOf(server, '2026-09-18')).toMatchObject({ is_done: true, completion_version: 1 })

    await page.goto('/today')
    const row = page.getByTestId(`today-challenge-${challengeId}`)
    await expect(row.getByTestId('challenge-progress')).toContainText('2/3 ngày tuần này')
    // Backfill never marks today as Done.
    await expect(row.getByTestId('challenge-today-state')).toHaveText('Chưa xong')
  })

  test('a day before the start date offers no Done and keeps history unchanged', async ({ page }) => {
    const server = await installFakeServer(page)
    await openHistory(page)

    const beforeStart = page.getByTestId('history-day-2026-09-15')
    await expect(beforeStart).toHaveAttribute('aria-label', /không thể chỉnh sửa: Trước ngày bắt đầu challenge/)
    await beforeStart.click()

    await expect(page.locator('#history-not-editable-reason')).toHaveText('Trước ngày bắt đầu challenge nên không thể ghi Done.')
    await expect(page.locator('#history-action-btn')).toHaveCount(0)
    await expect(page.locator('#challenge-journal')).toHaveCount(0)

    await page.getByTestId('history-day-2026-09-20').click()
    await expect(page.locator('#history-not-editable-reason')).toHaveText('Ngày trong tương lai nên chưa thể ghi Done.')
    await expect(page.locator('#history-action-btn')).toHaveCount(0)

    expect(server.completionWrites).toEqual([])
    await expect(page.getByTestId('challenge-list-progress')).toHaveText('1/3 ngày tuần này')
  })

  test('undo a Done day with a journal after confirmation keeps the journal', async ({ page }) => {
    const server = await installFakeServer(page)
    await openHistory(page)

    const doneDay = page.getByTestId('history-day-2026-09-17')
    await expect(doneDay).toHaveAttribute('aria-label', 'Thứ Năm 2026-09-17, đã Done, có nhật ký')
    await doneDay.click()
    await expect(page.locator('#journal-editor')).toHaveValue('Chạy 5 km quanh hồ')

    const action = page.locator('#history-action-btn')
    await expect(action).toHaveText('Bỏ Done')

    // Cancel sends nothing and returns focus to the trigger.
    await action.click()
    const dialog = page.getByRole('dialog', { name: 'Bỏ Done?' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(`“${challengeName}” ngày 2026-09-17`)
    await expect(dialog).toContainText('Nhật ký của ngày này vẫn được giữ nguyên.')
    await expect(page.locator('#history-undo-cancel')).toBeFocused()
    await page.locator('#history-undo-cancel').click()
    await expect(dialog).toHaveCount(0)
    await expect(action).toBeFocused()
    expect(server.completionWrites).toEqual([])

    // Confirm sends one undo.
    await action.click()
    await page.locator('#history-undo-confirm').click()

    await expect(page.locator('#history-save-status')).toHaveText('Đã bỏ Done. Nhật ký của ngày này vẫn được giữ.')
    await expect(page.locator('#history-selected-state')).toHaveText('Chưa Done')
    await expect(action).toBeFocused()
    await expect(doneDay).toHaveAttribute('aria-label', 'Thứ Năm 2026-09-17, chưa Done, có nhật ký')
    await expect(page.locator('#journal-editor')).toHaveValue('Chạy 5 km quanh hồ')
    await expect(page.getByTestId('challenge-list-progress')).toHaveText('0/3 ngày tuần này')

    expect(server.completionWrites).toEqual([
      { date: '2026-09-17', body: expect.objectContaining({ is_done: false, base_completion_version: 1 }) },
    ])
    expect(recordOf(server, '2026-09-17')).toEqual({
      is_done: false,
      completion_version: 2,
      journal: 'Chạy 5 km quanh hồ',
      journal_version: 1,
    })
  })
})

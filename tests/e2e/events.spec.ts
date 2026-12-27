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

interface StoredEvent {
  id: string
  name: string
  description: string | null
  starts_at: string
  ends_at: string
  row_version: number
}

function storedEvents(): StoredEvent[] {
  const output = runTestPhp(['db-helper.php', 'list-events'], 'helpers', testEnv)
  return (JSON.parse(output) as { events: StoredEvent[] }).events
}

async function loginAsOwner(page: Page) {
  await page.goto('/sign-in')
  await page.locator('input[name="email"]').fill('owner@example.test')
  await page.locator('input[name="password"]').fill('secret123')
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/today$/)
}

async function openCalendar(page: Page): Promise<string> {
  await page.goto('/calendar')
  const selected = page.getByTestId('calendar-selected-date')
  await expect(selected).toHaveText(/^\d{4}-\d{2}-\d{2}$/)
  return (await selected.textContent()) ?? ''
}

function shiftDate(date: string, days: number): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

async function fillEvent(
  page: Page,
  values: { name: string; startTime: string; endTime: string; endDate?: string; description?: string },
) {
  await page.getByTestId('event-form-name').fill(values.name)
  await page.getByTestId('event-form-start-time').fill(values.startTime)
  if (values.endDate) await page.getByTestId('event-form-end-date').fill(values.endDate)
  await page.getByTestId('event-form-end-time').fill(values.endTime)
  if (values.description !== undefined) await page.getByTestId('event-form-description').fill(values.description)
}

test.describe('Story 5.1 — Tạo và quản lý event có giờ', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(() => {
    resetTestDatabase()
  })

  test('AC-1: creates an event, stores UTC from the account timezone and shows the same local times after reload', async ({ page }) => {
    await loginAsOwner(page)
    const today = await openCalendar(page)

    await page.getByTestId('calendar-create-event').click()
    await expect(page.getByTestId('event-form-timezone')).toContainText('Asia/Ho_Chi_Minh')
    await fillEvent(page, { name: 'Họp nhóm', startTime: '09:00', endTime: '10:30', description: 'Phòng A' })
    await page.getByTestId('event-form-save').click()

    await expect(page.getByTestId('event-form')).toHaveCount(0)
    await expect(page.getByTestId('calendar-event-name')).toHaveText('Họp nhóm')
    await expect(page.getByTestId('calendar-event-when')).toHaveText('09:00 – 10:30')

    const [event] = storedEvents()
    expect(event?.name).toBe('Họp nhóm')
    // 09:00 and 10:30 in UTC+07:00 are 02:00 and 03:30 UTC of the same date.
    expect(event?.starts_at).toBe(`${today}T02:00:00Z`)
    expect(event?.ends_at).toBe(`${today}T03:30:00Z`)

    await page.reload()
    await expect(page.getByTestId('calendar-selected-date')).toHaveText(today)
    await expect(page.getByTestId('calendar-event-name')).toHaveText('Họp nhóm')
    await expect(page.getByTestId('calendar-event-when')).toHaveText('09:00 – 10:30')
  })

  test('AC-3: an event crossing midnight is accepted and appears on both days with both dates', async ({ page }) => {
    await loginAsOwner(page)
    const today = await openCalendar(page)
    const tomorrow = shiftDate(today, 1)

    await page.getByTestId('calendar-create-event').click()
    await fillEvent(page, { name: 'Trực đêm', startTime: '22:00', endDate: tomorrow, endTime: '01:00' })
    await page.getByTestId('event-form-save').click()
    await expect(page.getByTestId('event-form')).toHaveCount(0)

    const expected = `${today} 22:00 – ${tomorrow} 01:00`
    await expect(page.getByTestId('calendar-event-when')).toHaveText(expected)

    await page.getByTestId('calendar-next-day').click()
    await expect(page.getByTestId('calendar-selected-date')).toHaveText(tomorrow)
    await expect(page.getByTestId('calendar-event-name')).toHaveText('Trực đêm')
    await expect(page.getByTestId('calendar-event-when')).toHaveText(expected)

    await page.getByTestId('calendar-today').click()
    await expect(page.getByTestId('calendar-selected-date')).toHaveText(today)
    await expect(page.getByTestId('calendar-event-name')).toHaveText('Trực đêm')
  })

  test('AC-2: an end before the start shows the error on the end field and saves nothing', async ({ page }) => {
    await loginAsOwner(page)
    await openCalendar(page)

    await page.getByTestId('calendar-create-event').click()
    await fillEvent(page, { name: 'Sai giờ', startTime: '10:00', endTime: '09:00' })
    await expect(page.getByTestId('event-form-end-error')).toContainText('sau thời gian bắt đầu')

    await page.getByTestId('event-form-save').click()

    await expect(page.getByTestId('event-form-end-error')).toBeVisible()
    await expect(page.getByTestId('event-form-name')).toHaveValue('Sai giờ')
    await expect(page.getByTestId('event-form-end-time')).toHaveValue('09:00')
    expect(storedEvents()).toHaveLength(0)

    await page.getByTestId('event-form-cancel').click()
    await expect(page.getByTestId('calendar-empty')).toBeVisible()
    expect(storedEvents()).toHaveLength(0)
  })

  test('Story 7.15 AC-2: a start in 1899 shows the error at the start field and saves nothing; 1900-01-01 is saved', async ({ page }) => {
    await loginAsOwner(page)
    await openCalendar(page)

    await page.getByTestId('calendar-create-event').click()
    await page.getByTestId('event-form-start-date').fill('1899-12-31')
    await fillEvent(page, { name: 'Quá xa', startTime: '09:00', endDate: '1900-01-01', endTime: '10:00' })
    await page.getByTestId('event-form-save').click()

    await expect(page.getByTestId('event-form-start-error')).toContainText('từ năm 1900')
    await expect(page.getByTestId('event-form-start-date')).toBeFocused()
    await expect(page.getByTestId('event-form-end-error')).toHaveCount(0)
    expect(storedEvents()).toHaveLength(0)

    await page.getByTestId('event-form-start-date').fill('1900-01-01')
    await page.getByTestId('event-form-save').click()
    await expect(page.getByTestId('event-form')).toHaveCount(0)
    expect(storedEvents().map((event) => event.name)).toEqual(['Quá xa'])
  })

  test('AC-1: edits an event and shows the new values after reload', async ({ page }) => {
    await loginAsOwner(page)
    await openCalendar(page)

    await page.getByTestId('calendar-create-event').click()
    await fillEvent(page, { name: 'Họp nhóm', startTime: '09:00', endTime: '10:00' })
    await page.getByTestId('event-form-save').click()
    await expect(page.getByTestId('calendar-event-name')).toHaveText('Họp nhóm')

    await page.getByTestId('calendar-event-edit').click()
    await expect(page.getByTestId('event-form-name')).toHaveValue('Họp nhóm')
    await page.getByTestId('event-form-name').fill('Họp nhóm tuần')
    await page.getByTestId('event-form-end-time').fill('11:00')
    await page.getByTestId('event-form-save').click()
    await expect(page.getByTestId('event-form')).toHaveCount(0)

    await page.reload()
    await expect(page.getByTestId('calendar-event-name')).toHaveText('Họp nhóm tuần')
    await expect(page.getByTestId('calendar-event-when')).toHaveText('09:00 – 11:00')

    const events = storedEvents()
    expect(events).toHaveLength(1)
    expect(events[0]?.name).toBe('Họp nhóm tuần')
    expect(events[0]?.row_version).toBe(2)
  })

  test('Story 7.16 AC-3: a create whose answer was lost and an edited retry leave exactly one event', async ({ page }) => {
    await loginAsOwner(page)
    const today = await openCalendar(page)

    // The server stores the event, but its answer never reaches the page.
    let lost = 0
    await page.route('**/api/v1/events', async (route) => {
      if (route.request().method() !== 'POST' || lost > 0) return route.fallback()
      lost += 1
      await route.fetch()
      await route.abort('connectionreset')
    })

    await page.getByTestId('calendar-create-event').click()
    await fillEvent(page, { name: 'Họp nhóm', startTime: '09:00', endTime: '10:00' })
    await page.getByTestId('event-form-save').click()
    await expect(page.getByTestId('event-form-error')).toContainText('Chưa xác định được sự kiện đã được lưu hay chưa')
    expect(lost).toBe(1)
    expect(storedEvents().map((event) => event.name)).toEqual(['Họp nhóm'])

    await fillEvent(page, { name: 'Họp nhóm tuần', startTime: '13:15', endTime: '14:45', description: 'Phòng B' })
    await page.getByTestId('event-form-save').click()
    await expect(page.getByTestId('event-form')).toHaveCount(0)
    await expect(page.getByTestId('calendar-event-name')).toHaveText('Họp nhóm tuần')
    await expect(page.getByTestId('calendar-event-when')).toHaveText('13:15 – 14:45')

    const events = storedEvents()
    expect(events).toHaveLength(1)
    // 13:15 and 14:45 in UTC+07:00 are 06:15 and 07:45 UTC of the same date.
    expect(events[0]).toMatchObject({
      name: 'Họp nhóm tuần',
      description: 'Phòng B',
      starts_at: `${today}T06:15:00Z`,
      ends_at: `${today}T07:45:00Z`,
      row_version: 2,
    })
  })

  test('Story 7.19 AC-1: a delete whose answer was lost is still unknown after closing and leaving, and its retry is the same request', async ({ page }) => {
    await loginAsOwner(page)
    await openCalendar(page)
    await page.getByTestId('calendar-create-event').click()
    await fillEvent(page, { name: 'Họp nhóm', startTime: '09:00', endTime: '10:00' })
    await page.getByTestId('event-form-save').click()
    await expect(page.getByTestId('calendar-event-name')).toHaveText('Họp nhóm')

    // The connection breaks before the server gets the delete, so the event stays listed.
    const deletes: string[] = []
    await page.route('**/api/v1/events/*', async (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback()
      deletes.push(route.request().postData() ?? '')
      if (deletes.length === 1) return route.abort('connectionreset')
      return route.fallback()
    })

    await page.getByTestId('calendar-event-delete').click()
    await expect(page.getByTestId('event-delete-error')).toHaveCount(0)
    await page.getByTestId('event-delete-confirm').click()
    await expect(page.getByTestId('event-delete-error')).toContainText('Chưa xác định được sự kiện đã bị xóa hay chưa')
    await page.getByTestId('event-delete-cancel').click()
    await expect(page.getByTestId('event-delete-dialog')).toHaveCount(0)

    // Another screen and back, without a reload of the page; on a phone the other links are in a menu.
    await page.locator('a[href="/today"]:visible').first().click()
    await expect(page).toHaveURL(/\/today$/)
    await page.goBack()
    await expect(page).toHaveURL(/\/calendar$/)
    await page.getByTestId('calendar-event-delete').click()
    await expect(page.getByTestId('event-delete-error')).toContainText('Chưa xác định được sự kiện đã bị xóa hay chưa')
    await page.getByTestId('event-delete-confirm').click()
    await expect(page.getByTestId('event-delete-dialog')).toHaveCount(0)
    await expect(page.getByTestId('calendar-empty')).toBeVisible()

    expect(deletes).toHaveLength(2)
    expect(deletes[1]).toBe(deletes[0])
    expect(storedEvents()).toHaveLength(0)
  })

  test('AC-4: cancelling a delete changes nothing and confirming hard-deletes the event', async ({ page }) => {
    await loginAsOwner(page)
    await openCalendar(page)

    await page.getByTestId('calendar-create-event').click()
    await fillEvent(page, { name: 'Họp nhóm', startTime: '09:00', endTime: '10:00' })
    await page.getByTestId('event-form-save').click()
    await expect(page.getByTestId('calendar-event-name')).toHaveText('Họp nhóm')

    await page.getByTestId('calendar-event-delete').click()
    await expect(page.getByTestId('event-delete-name')).toHaveText('Họp nhóm')
    await expect(page.getByTestId('event-delete-no-restore')).toBeVisible()
    await expect(page.getByTestId('event-delete-cancel')).toBeFocused()
    await page.getByTestId('event-delete-cancel').click()
    await expect(page.getByTestId('event-delete-dialog')).toHaveCount(0)
    await expect(page.getByTestId('calendar-event-name')).toHaveText('Họp nhóm')
    expect(storedEvents()).toHaveLength(1)
    await page.reload()
    await expect(page.getByTestId('calendar-event-name')).toHaveText('Họp nhóm')

    await page.getByTestId('calendar-event-delete').click()
    await page.getByTestId('event-delete-confirm').click()
    await expect(page.getByTestId('event-delete-dialog')).toHaveCount(0)
    await expect(page.getByTestId('calendar-empty')).toBeVisible()
    expect(storedEvents()).toHaveLength(0)

    await page.reload()
    await expect(page.getByTestId('calendar-empty')).toBeVisible()
    await expect(page.getByTestId('calendar-event-name')).toHaveCount(0)
  })
})

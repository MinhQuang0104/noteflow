import { expect, test, type Page } from '@playwright/test'

import { resetTestDatabase } from './helpers/db-state'

async function loginAsOwner(page: Page) {
  await page.goto('/sign-in')
  await page.locator('input[name="email"]').fill('owner@example.test')
  await page.locator('input[name="password"]').fill('secret123')
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/today$/)
}

async function openCalendar(page: Page, path = '/calendar'): Promise<string> {
  await page.goto(path)
  const selected = page.getByTestId('calendar-selected-date')
  await expect(selected).toHaveText(/^\d{4}-\d{2}-\d{2}$/)
  return (await selected.textContent()) ?? ''
}

/** Date arithmetic on the account date string only. */
function shiftDate(date: string, days: number): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

async function createEvent(
  page: Page,
  values: { name: string; startTime: string; endDate: string; endTime: string },
) {
  await page.getByTestId('calendar-create-event').click()
  await page.getByTestId('event-form-name').fill(values.name)
  await page.getByTestId('event-form-start-time').fill(values.startTime)
  await page.getByTestId('event-form-end-date').fill(values.endDate)
  await page.getByTestId('event-form-end-time').fill(values.endTime)
  await page.getByTestId('event-form-save').click()
  await expect(page.getByTestId('event-form')).toHaveCount(0)
}

const day = (page: Page, date: string) => page.getByTestId(`calendar-day-${date}`)

test.describe('Story 5.2 — Xem lịch tháng và danh sách ngày', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(() => {
    resetTestDatabase()
  })

  test('AC-1: an event crossing midnight counts on both days and one ending exactly at midnight not on the next day', async ({ page }) => {
    await loginAsOwner(page)
    const today = await openCalendar(page)
    const tomorrow = shiftDate(today, 1)
    const dayAfter = shiftDate(today, 2)

    await createEvent(page, { name: 'Trực đêm', startTime: '22:00', endDate: tomorrow, endTime: '01:00' })
    await createEvent(page, { name: 'Đến nửa đêm', startTime: '21:00', endDate: tomorrow, endTime: '00:00' })

    // Today: both events. Tomorrow: only the one that really runs into it. Day after: none.
    await expect(day(page, today).getByTestId('calendar-day-count')).toHaveText('2 sự kiện')
    await expect(day(page, tomorrow).getByTestId('calendar-day-count')).toHaveText('1 sự kiện')
    await expect(day(page, dayAfter).getByTestId('calendar-day-count')).toHaveCount(0)

    // The day panel agrees with the grid on tomorrow.
    await day(page, tomorrow).click()
    await expect(page.getByTestId('calendar-selected-date')).toHaveText(tomorrow)
    await expect(page.getByTestId('calendar-event-name')).toHaveText('Trực đêm')
  })

  test('AC-2: keyboard selection opens the day list and today and selected carry text labels', async ({ page }) => {
    await loginAsOwner(page)
    const today = await openCalendar(page)
    const tomorrow = shiftDate(today, 1)
    await createEvent(page, { name: 'Trực đêm', startTime: '22:00', endDate: tomorrow, endTime: '01:00' })

    await expect(day(page, today)).toContainText('Hôm nay')
    await expect(day(page, today)).toContainText('Đã chọn')
    await expect(day(page, today)).toHaveAttribute('aria-label', /hôm nay.*đã chọn/)
    await expect(day(page, tomorrow)).not.toContainText('Đã chọn')

    await day(page, today).focus()
    await page.keyboard.press('ArrowRight')
    await expect(day(page, tomorrow)).toBeFocused()
    await page.keyboard.press('Enter')

    await expect(page.getByTestId('calendar-selected-date')).toHaveText(tomorrow)
    await expect(page.getByTestId('calendar-event-name')).toHaveText('Trực đêm')
    await expect(day(page, tomorrow)).toContainText('Đã chọn')
    await expect(day(page, tomorrow)).toHaveAttribute('aria-label', /đã chọn/)
    await expect(day(page, today)).toContainText('Hôm nay')
    await expect(day(page, today)).not.toContainText('Đã chọn')

    // Tab leaves the grid for the day panel: one grid day is tabbable.
    await expect(page.locator('[data-testid="calendar-month-grid"] [data-date][tabindex="0"]')).toHaveCount(1)
  })

  test('AC-3: back and forward return to the selected days and a link opens its day', async ({ page }) => {
    await loginAsOwner(page)
    const today = await openCalendar(page)
    const first = shiftDate(today, 1)
    const second = shiftDate(today, 2)

    await day(page, first).click()
    await expect(page).toHaveURL(new RegExp(`date=${first}`))
    await day(page, second).click()
    await expect(page.getByTestId('calendar-selected-date')).toHaveText(second)

    await page.goBack()
    await expect(page.getByTestId('calendar-selected-date')).toHaveText(first)
    await page.goBack()
    await expect(page.getByTestId('calendar-selected-date')).toHaveText(today)
    await page.goForward()
    await expect(page.getByTestId('calendar-selected-date')).toHaveText(first)

    await openCalendar(page, `/calendar?date=${second}`)
    await expect(page.getByTestId('calendar-selected-date')).toHaveText(second)
    await expect(day(page, second)).toContainText('Đã chọn')
  })

  test.describe('narrow touch viewport', () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

    test('AC-2, AC-3: a tap selects the day and the day panel is stacked below the month', async ({ page }) => {
      await loginAsOwner(page)
      const today = await openCalendar(page)
      const tomorrow = shiftDate(today, 1)
      await createEvent(page, { name: 'Trực đêm', startTime: '22:00', endDate: tomorrow, endTime: '01:00' })

      await day(page, tomorrow).tap()
      await expect(page.getByTestId('calendar-selected-date')).toHaveText(tomorrow)
      await expect(page.getByTestId('calendar-event-name')).toHaveText('Trực đêm')
      await expect(day(page, tomorrow)).toContainText('Đã chọn')

      const month = await page.getByTestId('calendar-month-panel').boundingBox()
      const panel = await page.getByTestId('calendar-day-panel').boundingBox()
      expect(month).not.toBeNull()
      expect(panel).not.toBeNull()
      // Stacked: the day panel starts below the month panel and spans the same column.
      expect(panel!.y).toBeGreaterThanOrEqual(month!.y + month!.height - 1)
      expect(Math.abs(panel!.x - month!.x)).toBeLessThan(2)

      // Every action is still there.
      for (const id of ['calendar-prev-month', 'calendar-next-month', 'calendar-today', 'calendar-prev-day', 'calendar-next-day', 'calendar-create-event']) {
        await expect(page.getByTestId(id)).toBeVisible()
      }
      const dimensions = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }))
      expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth)
    })
  })

  test.describe('wide viewport', () => {
    test.use({ viewport: { width: 1440, height: 900 } })

    test('AC-3: month and day panel sit side by side', async ({ page }) => {
      await loginAsOwner(page)
      await openCalendar(page)

      const month = await page.getByTestId('calendar-month-panel').boundingBox()
      const panel = await page.getByTestId('calendar-day-panel').boundingBox()
      expect(month).not.toBeNull()
      expect(panel).not.toBeNull()
      expect(panel!.x).toBeGreaterThanOrEqual(month!.x + month!.width - 1)
    })
  })
})

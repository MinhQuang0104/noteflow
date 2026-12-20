import { expect, test, type Page } from '@playwright/test'

import { resetTestDatabase } from './helpers/db-state'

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
  values: { name: string; startTime: string; endTime: string; endDate?: string },
) {
  await page.getByTestId('event-form-name').fill(values.name)
  await page.getByTestId('event-form-start-time').fill(values.startTime)
  if (values.endDate) await page.getByTestId('event-form-end-date').fill(values.endDate)
  await page.getByTestId('event-form-end-time').fill(values.endTime)
}

async function accountToday(page: Page): Promise<string> {
  await page.goto('/today')
  const heading = page.locator('h2').filter({ hasText: /^\d{4}-\d{2}-\d{2}$/ })
  await expect(heading).toBeVisible()
  return ((await heading.textContent()) ?? '').trim()
}

test.describe('Story 5.4 — Xem event trong Hôm nay', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(() => {
    resetTestDatabase()
  })

  test('AC-1: an event crossing midnight is shown on Today on both account days with its dates', async ({ page }) => {
    await loginAsOwner(page)
    const today = await openCalendar(page)
    const yesterday = shiftDate(today, -1)
    const tomorrow = shiftDate(today, 1)

    // Starts yesterday evening and ends today.
    await page.getByTestId('calendar-prev-day').click()
    await expect(page.getByTestId('calendar-selected-date')).toHaveText(yesterday)
    await page.getByTestId('calendar-create-event').click()
    await fillEvent(page, { name: 'Từ hôm qua', startTime: '22:00', endDate: today, endTime: '01:00' })
    await page.getByTestId('event-form-save').click()
    await expect(page.getByTestId('event-form')).toHaveCount(0)

    // Starts today evening and ends tomorrow.
    await page.getByTestId('calendar-today').click()
    await expect(page.getByTestId('calendar-selected-date')).toHaveText(today)
    await page.getByTestId('calendar-create-event').click()
    await fillEvent(page, { name: 'Qua đêm', startTime: '22:00', endDate: tomorrow, endTime: '01:00' })
    await page.getByTestId('event-form-save').click()
    await expect(page.getByTestId('event-form')).toHaveCount(0)

    expect(await accountToday(page)).toBe(today)
    const section = page.getByTestId('today-events')
    await expect(section.getByTestId('today-event-name')).toHaveText(['Từ hôm qua', 'Qua đêm'])
    await expect(section.getByTestId('today-event-when')).toHaveText([
      `${yesterday} 22:00 – 01:00`,
      `22:00 – ${tomorrow} 01:00`,
    ])
  })

  test('AC-3: a device timezone different from the account timezone keeps the account-day membership', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, timezoneId: 'Pacific/Kiritimati', viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    try {
      await loginAsOwner(page)
      const today = await openCalendar(page)

      await page.getByTestId('calendar-create-event').click()
      await fillEvent(page, { name: 'Họp nhóm', startTime: '09:00', endTime: '10:30' })
      await page.getByTestId('event-form-save').click()
      await expect(page.getByTestId('event-form')).toHaveCount(0)

      await page.getByTestId('calendar-next-day').click()
      await page.getByTestId('calendar-create-event').click()
      await fillEvent(page, { name: 'Ngày mai', startTime: '09:00', endTime: '10:00' })
      await page.getByTestId('event-form-save').click()
      await expect(page.getByTestId('event-form')).toHaveCount(0)

      expect(await accountToday(page)).toBe(today)
      const section = page.getByTestId('today-events')
      await expect(section.getByTestId('today-event-name')).toHaveText(['Họp nhóm'])
      await expect(section.getByTestId('today-event-when')).toHaveText(['09:00 – 10:30'])
      await expect(section.getByTestId('today-events-calendar-link')).toHaveAttribute('href', `/calendar?date=${today}`)
    } finally {
      await context.close()
    }
  })

  test('AC-2: an event created, edited and deleted in Calendar is reflected on Today without a reload', async ({ page }) => {
    await loginAsOwner(page)
    await expect(page.getByTestId('today-events-empty')).toHaveText('Không có sự kiện hôm nay')

    // Open Calendar through the Today link so the app is never reloaded.
    await page.getByTestId('today-events-calendar-link').click()
    await expect(page).toHaveURL(/\/calendar\?date=\d{4}-\d{2}-\d{2}$/)
    await expect(page.getByTestId('calendar-empty')).toBeVisible()

    await page.getByTestId('calendar-create-event').click()
    await fillEvent(page, { name: 'Họp nhóm', startTime: '09:00', endTime: '10:00' })
    await page.getByTestId('event-form-save').click()
    await expect(page.getByTestId('event-form')).toHaveCount(0)

    await page.goBack()
    const section = page.getByTestId('today-events')
    await expect(section.getByTestId('today-event-name')).toHaveText('Họp nhóm')
    await expect(section.getByTestId('today-event-when')).toHaveText('09:00 – 10:00')

    await page.goForward()
    await page.getByTestId('calendar-event-edit').click()
    await page.getByTestId('event-form-name').fill('Họp nhóm tuần')
    await page.getByTestId('event-form-end-time').fill('11:00')
    await page.getByTestId('event-form-save').click()
    await expect(page.getByTestId('event-form')).toHaveCount(0)

    await page.goBack()
    await expect(section.getByTestId('today-event-name')).toHaveText('Họp nhóm tuần')
    await expect(section.getByTestId('today-event-when')).toHaveText('09:00 – 11:00')

    await page.goForward()
    await page.getByTestId('calendar-event-delete').click()
    await page.getByTestId('event-delete-confirm').click()
    await expect(page.getByTestId('calendar-empty')).toBeVisible()

    await page.goBack()
    await expect(section.getByTestId('today-events-empty')).toHaveText('Không có sự kiện hôm nay')
  })
})

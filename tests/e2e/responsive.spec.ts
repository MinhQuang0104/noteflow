import { expect, test } from '@playwright/test'

test('the authenticated shell is responsive without horizontal overflow', async ({ page }) => {
  await page.route('**/api/v1/session', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ owner: { id: 1, name: 'Owner', email: 'owner@example.test' } }),
    }),
  )
  await page.route('**/api/v1/account', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        timezone: 'Asia/Ho_Chi_Minh',
        account_date: '2026-09-21',
        week: { start_date: '2026-09-21', end_date: '2026-09-27' },
        account_revision: 1,
        data_epoch: 1,
        write_state: 'open',
        active_import_operation_id: null,
      }),
    }),
  )
  await page.route('**/api/v1/challenges', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ challenges: [] }) }),
  )
  await page.route('**/api/v1/events?*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ timezone: 'Asia/Ho_Chi_Minh', from: '2026-09-21', to: '2026-09-21', events: [] }),
    }),
  )
  await page.goto('/today')

  // Measured only once the content is there: an empty page never overflows.
  await expect(page.getByRole('heading', { level: 2, name: '2026-09-21' })).toBeVisible()
  await expect(page.getByText('Chưa có challenge đang theo dõi.')).toBeVisible()
  await expect(page.getByTestId('today-events-empty')).toBeVisible()

  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }))

  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth)

  const mobileNavigationButton = page.getByRole('button', { name: 'Mở điều hướng' })
  if ((page.viewportSize()?.width ?? 0) < 768) {
    await expect(mobileNavigationButton).toBeVisible()
  } else {
    await expect(mobileNavigationButton).toBeHidden()
  }
})

import { expect, test, type Page } from '@playwright/test'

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

test.describe('Story 7.12 — phone screens', () => {
  const stamps = { row_version: 1, created_at: '2026-09-19T08:00:00Z', updated_at: '2026-09-19T08:00:00Z' }
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

  const challenges = Array.from({ length: 30 }, (_, index) => ({
    id: `c1000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    name: `Challenge số ${index + 1}`,
    description: null,
    start_date: '2026-09-19',
    target_days: 3,
    ...stamps,
  }))
  const notebooks = Array.from({ length: 21 }, (_, index) => ({
    id: `nb-${index}`,
    name: index === 0 ? 'Ghi chú nhanh' : `Cuốn vở ${index}`,
    is_default: index === 0,
    note_count: index === 0 ? 1 : 0,
    ...stamps,
  }))
  const note = {
    id: 'note-1',
    notebook_id: 'nb-0',
    title: 'Ghi chú A',
    body: 'Nội dung A',
    label: 'Ghi chú A',
    content_version: 1,
    membership_version: 1,
    ...stamps,
  }

  async function mockApi(page: Page, listed: typeof challenges): Promise<void> {
    // The last matching route wins: anything not listed below is answered here, never by a real backend.
    await page.route('**/api/v1/**', (route) => route.fulfill(json({ message: 'Not found' }, 404)))
    await page.route('**/api/v1/session', (route) =>
      route.fulfill(json({ owner: { id: 1, name: 'Owner', email: 'owner@example.test' } })))
    await page.route('**/api/v1/account', (route) =>
      route.fulfill(json({
        timezone: 'Asia/Ho_Chi_Minh',
        account_date: '2026-09-21',
        week: { start_date: '2026-09-21', end_date: '2026-09-27' },
        account_revision: 1,
        data_epoch: 1,
        write_state: 'open',
        active_import_operation_id: null,
      })))
    await page.route(/\/api\/v1\/challenges(\?.*)?$/, (route) =>
      route.fulfill(json({ challenges: route.request().url().includes('status=archived') ? [] : listed })))
    await page.route('**/api/v1/notebooks', (route) => route.fulfill(json({ notebooks })))
    await page.route('**/api/v1/notebooks/*/notes', (route) =>
      route.fulfill(json({ notes: route.request().url().includes('/nb-0/') ? [note] : [] })))
  }

  test.beforeEach(({ isMobile }) => {
    test.skip(!isMobile, 'The small screen is checked on the phone viewport')
  })

  test('AC-4: the move dialog with 20 notebooks keeps its buttons in view and its list scrolls to the last one', async ({ page }) => {
    await mockApi(page, [])
    await page.goto('/notes?notebook=nb-0&note=note-1&pane=editor')
    await expect(page.getByTestId('note-title-input')).toHaveValue('Ghi chú A')
    await page.getByTestId('note-menu-button').click()
    await page.getByTestId('note-menu-move').click()

    const confirm = page.getByTestId('note-move-confirm')
    await expect(page.locator('[name="note-move-target"]')).toHaveCount(20)
    await expect(page.locator('#note-move-title')).toBeInViewport({ ratio: 1 })
    await expect(confirm).toBeInViewport({ ratio: 1 })

    await page.getByTestId('note-move-option-nb-20').click()
    await expect(page.getByTestId('note-move-option-nb-20')).toBeInViewport({ ratio: 1 })
    await expect(confirm).toBeInViewport({ ratio: 1 })
    await expect(confirm).toBeEnabled()

    // On a low screen the dialog scrolls as well, from its title to its buttons.
    await page.setViewportSize({ width: 740, height: 360 })
    for (const part of [page.locator('#note-move-title'), confirm]) {
      await part.scrollIntoViewIfNeeded()
      await expect(part).toBeInViewport({ ratio: 1 })
    }
  })

  test('AC-4: the event form at 740 by 360 scrolls from its title to its submit button', async ({ page }) => {
    await mockApi(page, [])
    await page.setViewportSize({ width: 740, height: 360 })
    await page.goto('/calendar')
    await page.getByTestId('calendar-create-event').click()

    for (const part of [page.getByTestId('event-form-save'), page.locator('#event-form-title')]) {
      await part.scrollIntoViewIfNeeded()
      await expect(part).toBeInViewport({ ratio: 1 })
    }
  })

  test('AC-5: a challenge chosen from a long list, or a create, shows its heading with the focus', async ({ page }) => {
    await mockApi(page, challenges)
    await page.goto('/challenges')
    const last = page.getByRole('link', { name: 'Mở challenge Challenge số 30', exact: true })
    await expect(last).toBeVisible()
    await expect(page.locator('h3:focus')).toHaveCount(0)

    await last.click()
    const heading = page.locator('#challenge-detail-name')
    await expect(heading).toHaveText('Challenge số 30')
    await expect(heading).toBeFocused()
    await expect(heading).toBeInViewport({ ratio: 1 })

    await page.locator('#create-challenge-btn').click()
    const createHeading = page.getByRole('heading', { level: 3, name: 'Tạo challenge mới' })
    await expect(createHeading).toBeFocused()
    await expect(createHeading).toBeInViewport({ ratio: 1 })
  })

  test('AC-6: the empty challenge list of Today opens the create form', async ({ page }) => {
    await mockApi(page, [])
    await page.goto('/today')
    await page.getByTestId('today-create-challenge-button').click()
    await expect(page).toHaveURL(/\/challenges$/)
    await expect(page.locator('#create-name')).toBeVisible()
    await expect(page.getByRole('heading', { level: 3, name: 'Tạo challenge mới' })).toBeInViewport({ ratio: 1 })
  })
})

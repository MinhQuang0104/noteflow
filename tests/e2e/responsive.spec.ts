import { expect, test, type Locator, type Page } from '@playwright/test'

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

  /** The contrast of an element's own text (or placeholder) with what is painted behind it, as the browser computes the colours. */
  async function contrastOf(locator: Locator, pseudo?: string): Promise<number> {
    await expect(locator).toBeVisible()
    return locator.evaluate((element, pseudoElement) => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 1
      const context = canvas.getContext('2d', { willReadFrequently: true })!
      const paint = (color: string) => {
        context.fillStyle = color
        context.fillRect(0, 0, 1, 1)
      }
      const luminance = () => {
        const [red = 0, green = 0, blue = 0] = [...context.getImageData(0, 0, 1, 1).data].map((channel) => {
          const value = channel / 255
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue
      }
      const layers: string[] = []
      for (let node: Element | null = element; node; node = node.parentElement) layers.unshift(getComputedStyle(node).backgroundColor)
      paint('#fff')
      layers.forEach(paint)
      const behind = luminance()
      paint(getComputedStyle(element, pseudoElement).color)
      const text = luminance()
      return (Math.max(behind, text) + 0.05) / (Math.min(behind, text) + 0.05)
    }, pseudo)
  }

  const minContrast = 4.5
  const weekDates = Array.from({ length: 7 }, (_, index) => `2026-09-${21 + index}`)
  const archived = {
    ...challenges[0]!,
    name: 'Challenge đã lưu trữ',
    archived_on: '2026-09-21',
    week_progress: { start_date: '2026-09-21', end_date: '2026-09-27', done_days: 1, target_days: 3 },
    today: { local_date: '2026-09-21', is_done: true, completion_version: 1 },
  }

  /** One challenge with its week, journal and completions, on top of the lists of mockApi. */
  async function mockChallengeDetail(page: Page, active: Array<Omit<typeof archived, 'archived_on'>>): Promise<void> {
    await mockApi(page, [])
    await page.route(/\/api\/v1\/challenges(\?.*)?$/, (route) =>
      route.fulfill(json({ challenges: route.request().url().includes('status=archived') ? [archived] : active })))
    await page.route('**/api/v1/challenges/*/weeks/*/days', (route) =>
      route.fulfill(json({
        week: { start_date: weekDates[0], end_date: weekDates[6], has_previous: false, has_next: false },
        days: weekDates.map((date, index) => ({
          local_date: date,
          is_done: index === 0,
          completion_version: index === 0 ? 1 : 0,
          has_journal: index === 0,
          editable: index === 0,
          not_editable_reason: index === 0 ? null : 'future',
        })),
        evaluation: { done_days: 1, target_days: 3, status: 'in_progress' },
      })))
    await page.route('**/api/v1/challenges/*/journals/*', (route) =>
      route.fulfill(json({ journal: { challenge_id: archived.id, local_date: weekDates[0], journal: null, journal_version: 0 } })))
    await page.route('**/api/v1/challenge-completions?*', (route) => {
      const url = new URL(route.request().url())
      return route.fulfill(json({
        timezone: 'Asia/Ho_Chi_Minh', from: url.searchParams.get('from'), to: url.searchParams.get('to'), items: [],
      }))
    })
    await page.route('**/api/v1/events?*', (route) => {
      const url = new URL(route.request().url())
      return route.fulfill(json({
        timezone: 'Asia/Ho_Chi_Minh', from: url.searchParams.get('from'), to: url.searchParams.get('to'), events: [],
      }))
    })
  }

  /** Buttons whose text or signs reach past their own box. */
  const overflowing = (buttons: Locator) => buttons.evaluateAll((all) =>
    all.filter((button) => {
      const box = button.getBoundingClientRect()
      return button.scrollWidth > button.clientWidth ||
        [...button.querySelectorAll('span')].some((part) => {
          const inner = part.getBoundingClientRect()
          return inner.width > 0 && (inner.left < box.left - 0.5 || inner.right > box.right + 0.5)
        })
    }).map((button) => button.textContent))

  const pageOverflow = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

  test('Story 7.17 AC-6: the notebook buttons are at least 44 px high at 320 px', async ({ page }) => {
    await mockApi(page, [])
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto('/notes')
    await page.getByTestId('rename-notebook-button-nb-1').click()
    await page.getByTestId('create-notebook-button').scrollIntoViewIfNeeded()

    const ids = [
      'create-notebook-button', 'notebook-item-nb-1', 'rename-notebook-button-nb-1', 'delete-notebook-button-nb-1',
      'rename-notebook-cancel-nb-1', 'rename-notebook-submit-nb-1',
    ]
    for (const id of ids) {
      const box = await page.getByTestId(id).boundingBox()
      expect(box?.height, id).toBeGreaterThanOrEqual(44)
    }
    await page.getByTestId('create-notebook-button').click()
    for (const id of ['create-notebook-cancel', 'create-notebook-submit']) {
      const box = await page.getByTestId(id).boundingBox()
      expect(box?.height, id).toBeGreaterThanOrEqual(44)
    }
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  })

  test('Story 7.17 AC-6: the day buttons of the month and of the week fit at 320 px', async ({ page }) => {
    await mockChallengeDetail(page, [])
    // The fullest day: today, selected, with an event, badges, a "+N" and the names of the focused day.
    await page.route('**/api/v1/challenge-completions?*', (route) => {
      const url = new URL(route.request().url())
      return route.fulfill(json({
        timezone: 'Asia/Ho_Chi_Minh', from: url.searchParams.get('from'), to: url.searchParams.get('to'),
        items: challenges.slice(0, 12).map(({ id, name }) => ({ local_date: '2026-09-21', challenge_id: id, challenge_name: name })),
      }))
    })
    await page.route('**/api/v1/events?*', (route) => {
      const url = new URL(route.request().url())
      return route.fulfill(json({
        timezone: 'Asia/Ho_Chi_Minh', from: url.searchParams.get('from'), to: url.searchParams.get('to'),
        events: [{
          id: 'event-1', name: 'Họp nhóm', description: null,
          starts_at: '2026-09-21T02:00:00Z', ends_at: '2026-09-21T03:00:00Z',
          start_local: '2026-09-21T09:00', end_local: '2026-09-21T10:00',
          row_version: 1, local_dates: ['2026-09-21'],
        }],
      }))
    })
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto('/calendar')
    await expect(page.getByTestId('calendar-day-today-label')).toBeVisible()
    await expect(page.getByTestId('calendar-day-selected-label')).toBeVisible()
    await expect(page.getByTestId('calendar-day-count')).toHaveText('1 sự kiện')
    await expect(page.getByTestId('calendar-day-done-more')).toBeVisible()
    await page.getByTestId('calendar-day-2026-09-21').focus()
    await expect(page.getByTestId('calendar-day-done-names')).toBeVisible()
    await expect(page.locator('[data-date]')).toHaveCount(42)
    expect(await overflowing(page.locator('[data-date]'))).toEqual([])
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)

    await page.goto(`/challenges/${archived.id}`)
    const days = page.locator('[data-testid^="history-day-"]')
    await expect(days).toHaveCount(7)
    expect(await overflowing(days)).toEqual([])
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
  })

  test('Story 7.17 AC-6: the changed texts of the notes have a contrast of at least 4.5:1', async ({ page }) => {
    await mockApi(page, [])
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/notes?notebook=nb-0&note=note-gone')
    await expect(page.getByTestId('note-gone-notice')).toContainText('Không tìm thấy ghi chú')
    expect(await contrastOf(page.getByText('Chọn một ghi chú để xem và chỉnh sửa.'))).toBeGreaterThanOrEqual(minContrast)

    await page.getByTestId('note-item-note-1').click()
    for (const id of ['note-save-status', 'note-excerpt-note-1', 'rename-notebook-button-nb-0', 'delete-notebook-button-nb-0']) {
      expect(await contrastOf(page.getByTestId(id)), id).toBeGreaterThanOrEqual(minContrast)
    }
    for (const id of ['note-title-input', 'note-body-input']) {
      expect(await contrastOf(page.getByTestId(id), '::placeholder'), id).toBeGreaterThanOrEqual(minContrast)
    }
  })

  test('Story 7.17 AC-6: the changed texts of the calendar, the challenges and Today have a contrast of at least 4.5:1', async ({ page }) => {
    const active = {
      ...challenges[1]!,
      week_progress: archived.week_progress,
      today: { local_date: '2026-09-21', is_done: false, completion_version: 0 },
    }
    const listed = [active]
    await mockChallengeDetail(page, listed)
    await page.route('**/api/v1/challenges/*/completions/*', (route) => {
      // The list is read again after the answer, so it has to hold the Done as well.
      listed[0] = { ...active, today: { ...active.today, is_done: true, completion_version: 1 } }
      return route.fulfill(json({
        completion: { challenge_id: active.id, ...listed[0].today },
        week_progress: archived.week_progress,
        account_revision: 1,
        data_epoch: 1,
      }))
    })

    await page.goto('/calendar')
    expect(await contrastOf(page.getByTestId('calendar-day-2026-08-31'))).toBeGreaterThanOrEqual(minContrast)
    await page.goto('/challenges')
    await page.locator('#create-challenge-btn').click()
    expect(await contrastOf(page.locator('label[for="create-description"] span'))).toBeGreaterThanOrEqual(minContrast)
    await page.locator('#archived-challenges-tab').click()
    expect(await contrastOf(page.getByText('Lưu trữ ngày 2026-09-21', { exact: true }))).toBeGreaterThanOrEqual(minContrast)

    await page.goto(`/challenges/${archived.id}`)
    expect(await contrastOf(page.getByTestId('history-day-2026-09-24'))).toBeGreaterThanOrEqual(minContrast)
    expect(await contrastOf(page.locator('label[for="journal-editor"] span'))).toBeGreaterThanOrEqual(minContrast)

    await page.goto('/today')
    const done = page.getByTestId('challenge-done-button')
    expect(await contrastOf(done)).toBeGreaterThanOrEqual(minContrast)
    await done.click()
    expect(await contrastOf(page.getByTestId('challenge-saved-status'))).toBeGreaterThanOrEqual(minContrast)
    expect(await contrastOf(done)).toBeGreaterThanOrEqual(minContrast)
  })
})

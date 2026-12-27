import { expect, test } from '@playwright/test'

import { resetTestDatabase } from './helpers/db-state'

test.describe('Story 7.19 — a lost create on the real server', () => {
  test.beforeEach(() => resetTestDatabase())

  test('AC-1, AC-2 — a retry with another name and target leaves one challenge and changes only the name', async ({ page }) => {
    await page.goto('/sign-in')
    await page.locator('input[name="email"]').fill('owner@example.test')
    await page.locator('input[name="password"]').fill('secret123')
    await page.locator('button[type="submit"]').click()
    await expect(page).toHaveURL(/\/today$/)

    const creates: unknown[] = []
    const laterWrites: { method: string; path: string; name?: string }[] = []
    await page.route(/\/api\/v1\/challenges(\/.*)?$/, async (route) => {
      const request = route.request()
      if (request.method() === 'GET') return route.fallback()
      const path = new URL(request.url()).pathname
      if (!path.endsWith('/challenges')) {
        laterWrites.push({ method: request.method(), path, name: request.postDataJSON()?.name })
        return route.fallback()
      }
      creates.push(request.postDataJSON())
      const response = await route.fetch()
      if (creates.length === 1) {
        expect(response.status()).toBe(201)
        return route.abort('failed')
      }
      return route.fulfill({ response })
    })

    await page.goto('/challenges')
    await page.locator('#create-challenge-btn').click()
    await page.locator('#create-name').fill('Đọc sách')
    await page.locator('#create-target').fill('3')
    await page.locator('#create-submit-btn').click()
    await expect(page.getByRole('alert').filter({ hasText: 'Chưa xác định được' })).toBeVisible()

    await page.locator('#create-name').fill('Đọc sách buổi tối')
    await page.locator('#create-target').fill('5')
    await page.locator('#create-submit-btn').click()

    await expect(page.locator('#challenge-detail-name')).toHaveText('Đọc sách buổi tối')
    await expect(page.locator('#challenge-detail-target')).toContainText('3 ngày / tuần')
    await expect(page.locator('#created-target-notice')).toContainText('được tạo với mục tiêu 3 ngày/tuần')
    expect(creates).toHaveLength(2)
    expect(creates[1]).toEqual(creates[0])
    expect(laterWrites).toEqual([
      { method: 'PATCH', path: expect.stringMatching(/\/challenges\/[^/]+$/), name: 'Đọc sách buổi tối' },
    ])

    // A new page load reads what the server holds.
    const listRead = page.waitForResponse((response) =>
      response.request().method() === 'GET' && /\/api\/v1\/challenges$/.test(response.url()))
    await page.reload()
    const { challenges } = await (await listRead).json()
    expect(challenges).toHaveLength(1)
    expect(challenges[0]).toMatchObject({ name: 'Đọc sách buổi tối', target_days: 3 })
  })
})

test.describe('Challenges User Journey', () => {
  let blockNextAccountRequest: (() => Promise<void>) | null = null
  let signalAccountRequestBlocked: (() => void) | null = null

  test.beforeEach(async ({ page }) => {
    blockNextAccountRequest = null
    signalAccountRequestBlocked = null

    // Mock authenticated owner session
    await page.route('**/api/v1/session', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Cache-Control': 'private, no-store' },
        body: JSON.stringify({ owner: { id: 1, name: 'Owner', email: 'owner@example.test' } }),
      }),
    )

    // Mock account context
    await page.route('**/api/v1/account', async (route) => {
      if (blockNextAccountRequest) {
        const block = blockNextAccountRequest
        blockNextAccountRequest = null
        signalAccountRequestBlocked?.()
        signalAccountRequestBlocked = null
        await block()
      }

      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Cache-Control': 'private, no-store' },
        body: JSON.stringify({
          timezone: 'Asia/Ho_Chi_Minh',
          account_date: '2026-09-19',
          week: { start_date: '2026-09-14', end_date: '2026-09-20' },
          account_revision: 1,
          data_epoch: 1,
          write_state: 'open',
        }),
      })
    })
  })

  test('challenge list can be reached and selected with Tab and Enter', async ({ page }) => {
    const challenge = {
      id: 'c1000000-0000-4000-8000-000000000099',
      name: 'Keyboard Challenge',
      description: null,
      start_date: '2026-09-19',
      target_days: 3,
      row_version: 1,
      created_at: '2026-09-19T08:00:00Z',
      updated_at: '2026-09-19T08:00:00Z',
    }

    await page.route('**/api/v1/challenges', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Cache-Control': 'private, no-store' },
      body: JSON.stringify({ challenges: [challenge] }),
    }))

    await page.goto('/challenges')
    const list = page.getByRole('region', { name: 'Danh sách Challenge' })
    const link = list.getByRole('link', { name: 'Mở challenge Keyboard Challenge' })

    await expect(link).toBeVisible()
    for (let tabCount = 0; tabCount < 20 && !(await link.evaluate((element) => element === document.activeElement)); tabCount += 1) {
      await page.keyboard.press('Tab')
    }
    await expect(link).toBeFocused()
    await page.keyboard.press('Enter')

    await expect(page).toHaveURL(new RegExp(`/challenges/${challenge.id}$`))
    await expect(link).toHaveAttribute('aria-current', 'page')
  })

  test('does not write challenge A after the editor is switched to challenge B during preflight', async ({ page }) => {
    const challengeA = {
      id: 'c1000000-0000-4000-8000-000000000001',
      name: 'Challenge A',
      description: 'Mô tả A',
      start_date: '2026-09-19',
      target_days: 3,
      row_version: 1,
      created_at: '2026-09-19T08:00:00Z',
      updated_at: '2026-09-19T08:00:00Z',
    }
    const challengeB = {
      ...challengeA,
      id: 'c1000000-0000-4000-8000-000000000002',
      name: 'Challenge B',
      description: 'Mô tả B',
    }
    const challenges = [challengeA, challengeB]
    const patchRequests: Array<{ id: string; body: Record<string, unknown> }> = []

    await page.route('**/api/v1/challenges', async (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'Cache-Control': 'private, no-store' },
          body: JSON.stringify({ challenges }),
        })
      }

      return route.fallback()
    })

    await page.route('**/api/v1/challenges/*', async (route) => {
      if (route.request().method() !== 'PATCH') {
        return route.fallback()
      }

      const id = route.request().url().split('/').pop()?.split('?')[0] ?? ''
      const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>
      patchRequests.push({ id, body })
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          challenge: { ...challengeA, name: body.name, description: body.description, row_version: 2 },
          account_revision: 2,
          data_epoch: 1,
        }),
      })
    })

    await page.goto('/challenges')
    const list = page.getByRole('region', { name: 'Danh sách Challenge' })
    await expect(list.getByText('Challenge A', { exact: true })).toBeVisible()
    await expect(list.getByText('Challenge B', { exact: true })).toBeVisible()

    await list.getByText('Challenge A', { exact: true }).click()
    await page.getByRole('button', { name: 'Chỉnh sửa' }).click()
    await page.locator('#edit-name').fill('Challenge A đã sửa')

    let releasePreflight!: () => void
    const preflightStarted = new Promise<void>((resolve) => {
      signalAccountRequestBlocked = resolve
    })
    blockNextAccountRequest = () => new Promise<void>((resolve) => {
      releasePreflight = resolve
    })

    const submit = page.locator('#edit-submit-btn').click()
    await preflightStarted

    await list.getByText('Challenge B', { exact: true }).click()
    releasePreflight()
    await submit

    await page.waitForTimeout(300)
    expect(patchRequests).toEqual([])
  })

  test('Story 7.9 AC-1 — a create cancelled during the preflight is never sent', async ({ page }) => {
    let posts = 0
    await page.route('**/api/v1/challenges', async (route) => {
      if (route.request().method() === 'POST') {
        posts += 1
        return route.abort()
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Cache-Control': 'private, no-store' },
        body: JSON.stringify({ challenges: [] }),
      })
    })

    await page.goto('/challenges')
    await page.locator('#create-challenge-btn').click()
    await page.locator('#create-name').fill('Đã hủy')

    let releasePreflight!: () => void
    const preflightStarted = new Promise<void>((resolve) => {
      signalAccountRequestBlocked = resolve
    })
    blockNextAccountRequest = () => new Promise<void>((resolve) => {
      releasePreflight = resolve
    })
    await page.locator('#create-submit-btn').click()
    await preflightStarted
    await page.locator('#create-cancel-btn').click()
    await expect(page.locator('#create-name')).toHaveCount(0)

    const accountRead = page.waitForResponse('**/api/v1/account')
    releasePreflight()
    await accountRead
    await page.waitForTimeout(300)
    expect(posts).toBe(0)
  })

  test('Story 7.15 AC-3 — a description of 5,001 characters shows the error at the field and is not sent', async ({ page }) => {
    let posts = 0
    await page.route('**/api/v1/challenges', async (route) => {
      if (route.request().method() === 'POST') {
        posts += 1
        return route.abort()
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Cache-Control': 'private, no-store' },
        body: JSON.stringify({ challenges: [] }),
      })
    })

    await page.goto('/challenges')
    await page.locator('#create-challenge-btn').click()
    await page.locator('#create-name').fill('Mô tả dài')
    await page.locator('#create-description').fill('ữ'.repeat(5001))
    await page.locator('#create-submit-btn').click()

    await expect(page.locator('#create-description-error')).toHaveText('Mô tả tối đa 5000 ký tự.')
    await expect(page.locator('#create-description')).toHaveAttribute('aria-invalid', 'true')
    expect(posts).toBe(0)

    // 5,000 characters pass the field check and reach the server.
    await page.locator('#create-description').fill('ữ'.repeat(5000))
    await page.locator('#create-submit-btn').click()
    await expect.poll(() => posts).toBe(1)
    await expect(page.locator('#create-description-error')).toHaveCount(0)
  })

  test('AC1, AC2, AC3 — complete challenge lifecycle on desktop and mobile viewports', async ({ page }) => {
    let mockChallenges = [
      {
        id: 'c1000000-0000-4000-8000-000000000001',
        name: 'Đọc sách 30 phút',
        description: 'Đọc sách mỗi ngày',
        start_date: '2026-09-19',
        target_days: 5,
        row_version: 1,
        created_at: '2026-09-19T08:00:00Z',
        updated_at: '2026-09-19T08:00:00Z',
      },
    ]

    // Route challenges API
    await page.route('**/api/v1/challenges', async (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'Cache-Control': 'private, no-store' },
          body: JSON.stringify({ challenges: mockChallenges }),
        })
      }

      if (route.request().method() === 'POST') {
        const body = JSON.parse(route.request().postData() || '{}')
        if (body.target_days < 1 || body.target_days > 7) {
          return route.fulfill({
            status: 422,
            contentType: 'application/json',
            body: JSON.stringify({
              message: 'Dữ liệu không hợp lệ.',
              errors: { target_days: ['Mục tiêu số ngày phải là số nguyên từ 1 đến 7.'] },
            }),
          })
        }

        const newChallenge = {
          id: 'c2000000-0000-4000-8000-000000000002',
          name: body.name,
          description: body.description ?? null,
          start_date: '2026-09-19',
          target_days: body.target_days,
          row_version: 1,
          created_at: '2026-09-19T10:00:00Z',
          updated_at: '2026-09-19T10:00:00Z',
        }
        mockChallenges.push(newChallenge)

        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          headers: { 'Cache-Control': 'private, no-store' },
          body: JSON.stringify({
            challenge: newChallenge,
            account_revision: 2,
            data_epoch: 1,
          }),
        })
      }
    })

    await page.route('**/api/v1/challenges/*', async (route) => {
      const url = route.request().url()
      const id = url.split('/').pop()?.split('?')[0]
      const challenge = mockChallenges.find((c) => c.id === id)

      if (route.request().method() === 'GET') {
        if (!challenge) {
          return route.fulfill({ status: 404, contentType: 'application/json', body: '{"message":"Not found"}' })
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'Cache-Control': 'private, no-store' },
          body: JSON.stringify({ challenge }),
        })
      }

      if (route.request().method() === 'PATCH') {
        const body = JSON.parse(route.request().postData() || '{}')
        if (challenge) {
          challenge.name = body.name
          challenge.description = body.description ?? null
          challenge.row_version += 1
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'Cache-Control': 'private, no-store' },
          body: JSON.stringify({
            challenge,
            account_revision: 3,
            data_epoch: 1,
          }),
        })
      }
    })

    // Navigate to /today first, then to /challenges
    await page.goto('/today')
    const mobileNavBtn = page.getByRole('button', { name: 'Mở điều hướng' })
    if (await mobileNavBtn.isVisible()) {
      await mobileNavBtn.click()
    }
    await page.getByRole('link', { name: 'Challenge' }).click()

    await expect(page.getByRole('heading', { level: 2, name: 'Quản lý Challenge' })).toBeVisible()

    // 1. Verify list shows existing challenge
    await expect(page.getByText('Đọc sách 30 phút')).toBeVisible()
    await expect(page.getByText('Mục tiêu: 5 ngày/tuần')).toBeVisible()

    // Responsive check: no horizontal overflow
    const dimensions = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }))
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth)

    // 2. AC2: Test invalid creation (target > 7)
    await page.locator('#create-challenge-btn').click()
    await expect(page.getByRole('heading', { level: 3, name: 'Tạo challenge mới' })).toBeVisible()

    // Verify AC1 invariant: no start-date picker input and no weekday picker
    await expect(page.locator('input[type="date"]')).toHaveCount(0)
    await expect(page.locator('select[name="weekday"]')).toHaveCount(0)
    await expect(page.locator('#create-start-date-display')).toContainText('2026-09-19')

    // Input invalid target_days via keyboard
    await page.locator('#create-name').fill('Chạy bộ sáng')
    await page.locator('#create-target').fill('9')
    await page.locator('#create-submit-btn').click()

    // Validation error attached to field
    await expect(page.locator('#create-target-error')).toBeVisible()
    await expect(page.locator('#create-target-error')).toContainText('Mục tiêu số ngày phải là số nguyên từ 1 đến 7.')
    // Input preserved
    await expect(page.locator('#create-name')).toHaveValue('Chạy bộ sáng')

    // 3. AC1: Fix target to valid integer 3 and submit
    await page.locator('#create-target').fill('3')
    await page.locator('#create-description').fill('Chạy quanh công viên 5km')
    await page.locator('#create-submit-btn').click()

    // Verify detail view of newly created challenge
    await expect(page.locator('#challenge-detail-name')).toHaveText('Chạy bộ sáng')
    await expect(page.locator('#challenge-detail-target')).toContainText('3 ngày / tuần')
    await expect(page.locator('#challenge-detail-start-date')).toHaveText('2026-09-19')

    // 4. AC3: Edit challenge metadata
    await page.locator('#edit-challenge-btn').click()
    await expect(page.getByRole('heading', { level: 3, name: 'Chỉnh sửa thông tin challenge' })).toBeVisible()

    // Invariant: start_date and target_days are NOT inputs in edit form
    await expect(page.locator('input[name="start_date"]')).toHaveCount(0)
    await expect(page.locator('input[name="target_days"]')).toHaveCount(0)
    await expect(page.locator('form').getByText('3 ngày/tuần')).toBeVisible()
    await expect(page.locator('form').getByText('2026-09-19')).toBeVisible()

    // Update name and description
    await page.locator('#edit-name').fill('Chạy bộ sáng nâng cao')
    await page.locator('#edit-description').fill('Chạy 7km mỗi buổi')
    await page.locator('#edit-submit-btn').click()

    // Verify detail shows updated metadata
    await expect(page.locator('#challenge-detail-name')).toHaveText('Chạy bộ sáng nâng cao')
    await expect(page.locator('#challenge-detail-description')).toHaveText('Chạy 7km mỗi buổi')
    // Start date and target days remain intact
    await expect(page.locator('#challenge-detail-target')).toContainText('3 ngày / tuần')
    await expect(page.locator('#challenge-detail-start-date')).toHaveText('2026-09-19')
  })
})

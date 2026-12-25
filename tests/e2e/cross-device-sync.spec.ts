import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test'

import {
  bumpTestAccountRevision,
  getTestAccountRevision,
  resetTestDatabase,
  setTestAccountWriteState,
} from './helpers/db-state'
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

function dbHelper<T>(...args: string[]): T {
  return JSON.parse(runTestPhp(['db-helper.php', ...args], 'helpers', testEnv)) as T
}

const seedNote = (title: string, body: string, minutesAgo: number, notebook = '') =>
  dbHelper<{ id: string; notebook_id: string }>('seed-note', title, body, String(minutesAgo), notebook)

async function loginAsOwner(page: Page) {
  await page.goto('/sign-in')
  await page.locator('input[name="email"]').fill('owner@example.test')
  await page.locator('input[name="password"]').fill('secret123')
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/today$/)
}

test.describe('Story 1.4 — Cross-Device Synchronization with PostgreSQL', () => {
  // Serial execution to prevent multi-worker database collisions on real PostgreSQL
  test.describe.configure({ mode: 'serial' })

  // Cross-device browser-context tests run on desktop Chrome
  test.skip(({ isMobile }) => isMobile, 'Cross-device PostgreSQL convergence tests run on laptop')

  test.beforeEach(({ isMobile }) => {
    if (isMobile) return
    resetTestDatabase()
  })

  test('AC1 — two real browser contexts converge on Challenge mutation via 5s polling against PostgreSQL', async ({
    browser,
  }) => {
    // Assert initial baseline revision in isolated test database (S14-F06/F07)
    expect(getTestAccountRevision()).toBe(0)

    // Context A represents Device A
    const contextA = await browser.newContext()
    const pageA = await contextA.newPage()

    // Context B represents Device B
    const contextB = await browser.newContext()
    const pageB = await contextB.newPage()

    try {
      // 1. Both devices log in with the same owner account
      await loginAsOwner(pageA)
      await loginAsOwner(pageB)

      // 2. Both navigate to /challenges
      await pageA.goto('/challenges')
      await pageB.goto('/challenges')

      // Initially, no challenges exist on either device
      await expect(pageA.getByText('Chưa có challenge nào. Hãy tạo challenge đầu tiên!')).toBeVisible()
      await expect(pageB.getByText('Chưa có challenge nào. Hãy tạo challenge đầu tiên!')).toBeVisible()

      // Device B shows "Đã đồng bộ" status in header
      await expect(pageB.locator('#sync-status')).toContainText('Đã đồng bộ')

      // 3. Device A creates a new challenge: "Chạy bộ buổi sáng"
      await pageA.locator('#create-challenge-btn').click()
      await pageA.locator('#create-name').fill('Chạy bộ buổi sáng')
      await pageA.locator('#create-description').fill('Mỗi ngày 30 phút tại công viên')
      await pageA.locator('#create-target').fill('5')
      await pageA.locator('#create-submit-btn').click()

      // Device A immediately reflects the newly created challenge
      await expect(pageA.locator('#challenge-detail-name')).toHaveText('Chạy bộ buổi sáng')
      await expect(pageA.getByText('5 ngày/tuần').first()).toBeVisible()

      // Database revision is exactly 1 after create (S14-F06/F07)
      expect(getTestAccountRevision()).toBe(1)

      // 4. Device B automatically detects new revision via 5s polling and converges!
      await expect(pageB.getByText('Chạy bộ buổi sáng')).toBeVisible({
        timeout: 10_000,
      })

      // Device B selects and views the detail
      await pageB.getByText('Chạy bộ buổi sáng').click()
      await expect(pageB.locator('#challenge-detail-name')).toHaveText('Chạy bộ buổi sáng')
      await expect(pageB.locator('#challenge-detail-target')).toContainText('5 ngày / tuần')

      // 5. Device A updates the challenge metadata
      await pageA.locator('#edit-challenge-btn').click()
      await pageA.locator('#edit-name').fill('Chạy bộ 10km mỗi sáng')
      await pageA.locator('#edit-submit-btn').click()

      await expect(pageA.locator('#challenge-detail-name')).toHaveText('Chạy bộ 10km mỗi sáng')

      // Database revision is exactly 2 after update (S14-F06/F07)
      expect(getTestAccountRevision()).toBe(2)

      // 6. Device B automatically detects update and converges to the new name!
      await expect(pageB.locator('#challenge-detail-name')).toHaveText('Chạy bộ 10km mỗi sáng', {
        timeout: 10_000,
      })
    } finally {
      await contextA.close()
      await contextB.close()
    }
  })

  test('AC2 — polling pauses when hidden or offline, stops on logout, does not falsely claim synced', async ({
    browser,
  }) => {
    const context = await browser.newContext()
    const page = await context.newPage()

    try {
      await loginAsOwner(page)
      await page.goto('/challenges')
      await expect(page.locator('#sync-status')).toContainText('Đã đồng bộ')

      // Track poll requests while hidden
      let hiddenPollCount = 0
      const hiddenHandler = (req: { url: () => string; method: () => string }) => {
        if (req.url().includes('/api/v1/account') && req.method() === 'GET') {
          hiddenPollCount++
        }
      }

      // Simulate tab hidden via visibilitychange
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', writable: true })
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
        window.dispatchEvent(new Event('visibilitychange'))
      })

      // Attach listener after hidden transition is processed
      page.on('request', hiddenHandler)

      // Wait 7 seconds (more than one 5s poll period): EXACTLY 0 polls occur while hidden (S14-F06/F07)
      await page.waitForTimeout(7000)
      page.off('request', hiddenHandler)
      expect(hiddenPollCount).toBe(0)

      // Restore visibility: immediate reconcile triggered
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'visible', writable: true })
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
        window.dispatchEvent(new Event('visibilitychange'))
      })
      await expect(page.locator('#sync-status')).toContainText('Đã đồng bộ')

      // Simulate offline network condition
      await context.setOffline(true)
      await page.evaluate(() => {
        window.dispatchEvent(new Event('offline'))
      })

      // UI must show "Ngoại tuyến" and MUST NOT claim "Đã đồng bộ" (AC2)
      await expect(page.locator('#sync-status')).toContainText('Ngoại tuyến')
      await expect(page.locator('#sync-status')).not.toContainText('Đã đồng bộ')

      // Restore online network condition
      await context.setOffline(false)
      await page.evaluate(() => {
        window.dispatchEvent(new Event('online'))
      })
      await expect(page.locator('#sync-status')).toContainText('Đã đồng bộ')

      // Track poll requests after logout
      let logoutPollCount = 0
      const logoutHandler = (req: { url: () => string; method: () => string }) => {
        if (req.url().includes('/api/v1/account') && req.method() === 'GET') {
          logoutPollCount++
        }
      }
      page.on('request', logoutHandler)

      // Logout: stops polling completely and returns to sign-in (S14-F06/F07)
      await page.getByRole('button', { name: 'Đăng xuất' }).click()
      await expect(page).toHaveURL(/\/sign-in$/)

      // Wait 6 seconds: 0 polls must occur after logout
      await page.waitForTimeout(6000)
      page.off('request', logoutHandler)
      expect(logoutPollCount).toBe(0)
    } finally {
      await context.close()
    }
  })

  test('AC3 & AD-8 — reconcile before write respects write_state', async ({ browser }) => {
    const context = await browser.newContext()
    const page = await context.newPage()

    try {
      await loginAsOwner(page)
      await page.goto('/challenges')

      // Lock write state in PostgreSQL via isolated test fixture helper (S14-F06/F07)
      setTestAccountWriteState('locked_for_import')

      // Click create
      await page.locator('#create-challenge-btn').click()
      await page.locator('#create-name').fill('Thử nghiệm ghi khi khóa')
      await page.locator('#create-target').fill('3')

      // Trigger submit or verify reactive disabled state from write_state
      const submitBtn = page.locator('#create-submit-btn')
      if (await submitBtn.isDisabled()) {
        await expect(submitBtn).toBeDisabled()
      } else {
        await submitBtn.click()
      }

      // Error message indicates write is locked
      await expect(
        page.locator('[role="alert"]').filter({ hasText: 'locked_for_import' }).first(),
      ).toBeVisible()
    } finally {
      setTestAccountWriteState('open')
      await context.close()
    }
  })

  test('AC4 — sync error does not destroy existing challenge list (non-destructive)', async ({ browser }) => {
    const context = await browser.newContext()
    const page = await context.newPage()

    try {
      await loginAsOwner(page)
      await page.goto('/challenges')

      // Create a challenge first
      await page.locator('#create-challenge-btn').click()
      await page.locator('#create-name').fill('Luyện viết lách')
      await page.locator('#create-target').fill('4')
      await page.locator('#create-submit-btn').click()
      await expect(page.locator('#challenge-detail-name')).toHaveText('Luyện viết lách')

      // Now mock a failure on /api/v1/challenges refetch
      await page.route('**/api/v1/challenges', (route) => {
        if (route.request().method() === 'GET') {
          return route.fulfill({ status: 500, body: 'Internal Server Error' })
        }
        return route.continue()
      })

      // Trigger observable refetch by bumping revision in test database (S14-F06/F07, no window.__queryClient)
      bumpTestAccountRevision()

      // Trigger visibility event so coordinator immediately reconciles and attempts refetch
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'visible', writable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })

      // The existing challenge MUST REMAIN VISIBLE on screen (AC4)!
      await expect(
        page.getByRole('region', { name: 'Danh sách Challenge' }).getByText('Luyện viết lách'),
      ).toBeVisible()

      // An actionable error banner with retry button must be shown
      await expect(page.getByText('Không thể đồng bộ danh sách mới nhất')).toBeVisible({
        timeout: 10_000,
      })
      await expect(page.getByRole('button', { name: 'Thử lại' }).first()).toBeVisible()

      // Unroute and click retry: restores clean state
      await page.unroute('**/api/v1/challenges')
      await page.getByRole('button', { name: 'Thử lại' }).first().click()
      await expect(
        page.getByRole('region', { name: 'Danh sách Challenge' }).getByText('Luyện viết lách'),
      ).toBeVisible()
      await expect(page.getByText('Không thể đồng bộ danh sách mới nhất')).not.toBeVisible()
    } finally {
      await context.close()
    }
  })

  test('dirty draft is preserved on Device B while Device A mutates data', async ({ browser }) => {
    const contextA = await browser.newContext()
    const pageA = await contextA.newPage()

    const contextB = await browser.newContext()
    const pageB = await contextB.newPage()

    try {
      await loginAsOwner(pageA)
      await loginAsOwner(pageB)

      await pageA.goto('/challenges')
      await pageB.goto('/challenges')

      // Device A creates initial challenge
      await pageA.locator('#create-challenge-btn').click()
      await pageA.locator('#create-name').fill('Học ngoại ngữ')
      await pageA.locator('#create-target').fill('3')
      await pageA.locator('#create-submit-btn').click()
      await expect(pageA.locator('#challenge-detail-name')).toHaveText('Học ngoại ngữ')

      // Device B receives it
      await expect(
        pageB.getByRole('region', { name: 'Danh sách Challenge' }).getByText('Học ngoại ngữ'),
      ).toBeVisible({
        timeout: 10_000,
      })

      // Device B selects challenge and starts editing: types dirty draft in form
      await pageB.getByRole('region', { name: 'Danh sách Challenge' }).getByText('Học ngoại ngữ').click()
      await pageB.locator('#edit-challenge-btn').click()
      await pageB.locator('#edit-name').fill('Học tiếng Tây Ban Nha chuyên sâu')
      await pageB.locator('#edit-description').fill('Bản nháp đang viết dở dang trên thiết bị B...')

      // Meanwhile, Device A creates a second challenge
      await pageA.locator('#create-challenge-btn').click()
      await pageA.locator('#create-name').fill('Thực hành thiền định')
      await pageA.locator('#create-target').fill('7')
      await pageA.locator('#create-submit-btn').click()
      await expect(pageA.locator('#challenge-detail-name')).toHaveText('Thực hành thiền định')

      // Device B's background poll detects revision 2 and second challenge appears in list
      await expect(
        pageB.getByRole('region', { name: 'Danh sách Challenge' }).getByText('Thực hành thiền định'),
      ).toBeVisible({
        timeout: 10_000,
      })

      // Device B's DIRTY DRAFT MUST STILL BE INTACT!
      await expect(pageB.locator('#edit-name')).toHaveValue('Học tiếng Tây Ban Nha chuyên sâu')
      await expect(pageB.locator('#edit-description')).toHaveValue(
        'Bản nháp đang viết dở dang trên thiết bị B...',
      )
    } finally {
      await contextA.close()
      await contextB.close()
    }
  })
})

test.describe('Story 7.8 — a change of one device reaches the other without a reload', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(90_000)

  /** One poll period plus the refetch. */
  const converged = { timeout: 15_000 }
  let contexts: BrowserContext[] = []

  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, 'The two-device flow is checked on laptop')
    resetTestDatabase()
  })

  test.afterEach(async () => {
    await Promise.all(contexts.map((context) => context.close()))
    contexts = []
  })

  /** Two signed-in devices on the same page; neither is reloaded afterwards. */
  async function twoDevices(browser: Browser, path: string): Promise<[Page, Page]> {
    const open = async () => {
      const context = await browser.newContext()
      contexts.push(context)
      const page = await context.newPage()
      await loginAsOwner(page)
      await page.goto(path)
      return page
    }
    const pageA = await open()
    return [pageA, await open()]
  }

  test('AC-1: an edited note shows its new text', async ({ browser }) => {
    const note = seedNote('Ghi chú A', 'Nội dung A', 1)
    const [pageA, pageB] = await twoDevices(browser, '/notes')
    await expect(pageB.getByTestId('note-body-input')).toHaveValue('Nội dung A')

    await pageA.getByTestId('note-body-input').fill('Sửa từ thiết bị A')
    await expect(pageA.getByTestId('note-save-status')).toHaveText('Đã lưu')

    await expect(pageB.getByTestId('note-body-input')).toHaveValue('Sửa từ thiết bị A', converged)
    await expect(pageB.getByTestId(`note-excerpt-${note.id}`)).toHaveText('Sửa từ thiết bị A')
  })

  test('AC-5: a deleted note closes with a notice, and the text typed on reaches no other note', async ({ browser }) => {
    const noteA = seedNote('Ghi chú A', 'Nội dung A', 1)
    const noteB = seedNote('Ghi chú B', 'Nội dung B', 2)
    const [pageA, pageB] = await twoDevices(browser, '/notes')
    await expect(pageB.getByTestId('note-title-input')).toHaveValue('Ghi chú A')
    await pageB.getByTestId('note-body-input').click()
    await expect(pageB.getByTestId('note-body-input')).toBeFocused()

    await pageA.getByTestId('note-menu-button').click()
    await pageA.getByTestId('note-menu-delete').click()
    await pageA.getByTestId('note-delete-confirm').click()
    // The device that deletes keeps opening the neighbour.
    await expect(pageA.getByTestId('note-title-input')).toHaveValue('Ghi chú B')

    await expect(pageB.getByTestId('note-gone-notice')).toBeVisible(converged)
    await expect(pageB.getByTestId(`note-row-${noteA.id}`)).toHaveCount(0)
    await expect(pageB.getByTestId('note-title-input')).toHaveCount(0)
    await expect(pageB.getByRole('region', { name: 'Danh sách ghi chú' })).toBeFocused()

    const writes: string[] = []
    pageB.on('request', (request) => {
      if (request.url().includes('/api/v1/notes') && request.method() !== 'GET') writes.push(request.method())
    })
    await pageB.keyboard.type('gõ tiếp ')
    await pageB.keyboard.press('Enter')
    // Longer than the save delay and one more poll.
    await pageB.waitForTimeout(6_000)
    await expect(pageB.getByTestId('note-title-input')).toHaveCount(0)
    expect(writes).toEqual([])
    expect(dbHelper('get-note', noteB.id)).toMatchObject({ exists: true, title: 'Ghi chú B', body: 'Nội dung B' })
    expect(dbHelper<{ count: number }>('get-notes-count').count).toBe(1)
  })

  test('AC-1: a renamed notebook shows its new name', async ({ browser }) => {
    const { notebook_id: id } = seedNote('Ghi chú A', 'Nội dung A', 1, 'Sổ học tập')
    const [pageA, pageB] = await twoDevices(browser, '/notes')
    await expect(pageB.getByTestId(`notebook-name-${id}`)).toHaveText('Sổ học tập')

    await pageA.getByTestId(`rename-notebook-button-${id}`).click()
    await pageA.getByTestId(`rename-notebook-name-input-${id}`).fill('Sổ công việc')
    await pageA.getByTestId(`rename-notebook-submit-${id}`).click()

    await expect(pageB.getByTestId(`notebook-name-${id}`)).toHaveText('Sổ công việc', converged)
  })

  test('AC-1: a new event appears on the calendar', async ({ browser }) => {
    const [pageA, pageB] = await twoDevices(browser, '/calendar')
    await expect(pageB.getByTestId('calendar-empty')).toBeVisible()

    await pageA.getByTestId('calendar-create-event').click()
    await pageA.getByTestId('event-form-name').fill('Họp nhóm')
    await pageA.getByTestId('event-form-start-time').fill('09:00')
    await pageA.getByTestId('event-form-end-time').fill('10:00')
    await pageA.getByTestId('event-form-save').click()
    await expect(pageA.getByTestId('calendar-event-name')).toHaveText('Họp nhóm')

    await expect(pageB.getByTestId('calendar-event-name')).toHaveText('Họp nhóm', converged)
  })

  test('AC-1: an archived challenge appears in the archived list', async ({ browser }) => {
    const [pageA, pageB] = await twoDevices(browser, '/challenges')
    await pageB.locator('#archived-challenges-tab').click()
    await expect(pageB.locator('#archived-empty-message')).toBeVisible()

    await pageA.locator('#create-challenge-btn').click()
    await pageA.locator('#create-name').fill('Đọc sách')
    await pageA.locator('#create-target').fill('3')
    await pageA.locator('#create-submit-btn').click()
    await expect(pageA.locator('#challenge-detail-name')).toHaveText('Đọc sách')
    await pageA.locator('#archive-challenge-btn').click()
    await pageA.locator('#archive-dialog-confirm').click()

    await expect(pageB.getByTestId('archived-challenge-list').getByText('Đọc sách')).toBeVisible(converged)
  })
})

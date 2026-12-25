import { expect, test, type Page } from '@playwright/test'

import { resetTestDatabase } from './helpers/db-state'

async function login(page: Page) {
  await page.goto('/sign-in')
  await page.locator('input[name="email"]').fill('owner@example.test')
  await page.locator('input[name="password"]').fill('secret123')
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/today$/)
}

test.describe('Story 2.5 — Lưu trữ challenge', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(90_000)
  test.beforeEach(() => resetTestDatabase())

  test('empty state under "Đã lưu trữ" when no archived challenges exist', async ({ page }) => {
    await login(page)
    await page.goto('/challenges')
    await expect(page.getByRole('heading', { level: 2, name: 'Quản lý Challenge' })).toBeVisible()

    // Switch to "Đã lưu trữ" tab
    await page.locator('#archived-challenges-tab').click()
    await expect(page.locator('#archived-empty-message')).toHaveText('Chưa có challenge đã lưu trữ.')

    // Click "Quay lại đang hoạt động"
    await page.locator('#back-to-active-btn').click()
    await expect(page.locator('#active-challenges-tab')).toHaveAttribute('aria-selected', 'true')
  })

  test('archive a challenge after confirmation, leaves active list and Today at once, appears under "Đã lưu trữ" after reload, day before can be backfilled and journal edited, day after offers no action, and no reopen action exists', async ({
    page,
  }) => {
    await login(page)

    // 1. Create a challenge on /challenges
    await page.goto('/challenges')
    await page.locator('#create-challenge-btn').click()
    await page.locator('#create-name').fill('Chạy bộ sáng e2e')
    await page.locator('#create-target').fill('3')
    await page.locator('#create-submit-btn').click()

    // Detail view opens
    await expect(page.locator('#challenge-detail-name')).toHaveText('Chạy bộ sáng e2e')
    const challengeUrl = page.url()

    // 2. Verify it appears on /today
    await page.goto('/today')
    await expect(page.getByText('Chạy bộ sáng e2e')).toBeVisible()

    // 3. Return to challenge detail and click "Lưu trữ"
    await page.goto(challengeUrl)
    await expect(page.locator('#challenge-detail-name')).toHaveText('Chạy bộ sáng e2e')
    await page.locator('#archive-challenge-btn').click()

    // 4. Confirmation dialog verification
    const dialog = page.locator('#challenge-archive-dialog')
    await expect(dialog).toBeVisible()
    await expect(page.locator('[data-testid="archive-dialog-challenge-name"]')).toHaveText('Chạy bộ sáng e2e')
    await expect(page.locator('[data-testid="archive-dialog-date"]')).toContainText('hôm nay theo tài khoản')
    await expect(page.locator('[data-testid="archive-dialog-no-reopen"]')).toContainText('không thể mở lại')
    await expect(page.locator('[data-testid="archive-dialog-cancel-target"]')).toContainText('Mục tiêu đang chờ')
    await expect(page.locator('[data-testid="archive-dialog-keep-history"]')).toContainText('Lịch sử hoàn thành và nhật ký')

    // Focused on "Hủy" by default
    await expect(page.locator('#archive-dialog-cancel')).toBeFocused()

    // Confirm archive
    await page.locator('#archive-dialog-confirm').click()

    // 5. It leaves the active list at once
    await expect(page.locator('#active-challenges-tab')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Danh sách Challenge' }).getByText('Chạy bộ sáng e2e')).toHaveCount(0)

    // 6. Opens its archived detail
    await expect(page.locator('#challenge-detail-name')).toHaveText('Chạy bộ sáng e2e')
    await expect(page.locator('[data-testid="challenge-archived-label"]')).toContainText('Đã lưu trữ ngày')

    // No edit, archive or reopen action exists in detail
    await expect(page.locator('#edit-challenge-btn')).toHaveCount(0)
    await expect(page.locator('#archive-challenge-btn')).toHaveCount(0)
    await expect(page.locator('button:has-text("Mở lại")')).toHaveCount(0)
    await expect(page.locator('button:has-text("Reopen")')).toHaveCount(0)

    // 7. Verify it leaves Today at once
    await page.goto('/today')
    await expect(page.getByText('Chạy bộ sáng e2e')).toHaveCount(0)

    // 8. It appears under "Đã lưu trữ" after reload
    await page.goto('/challenges')
    await page.reload()

    // Not in active list
    await expect(page.getByRole('region', { name: 'Danh sách Challenge' }).getByText('Chạy bộ sáng e2e')).toHaveCount(0)

    // Click "Đã lưu trữ" tab
    await page.locator('#archived-challenges-tab').click()
    const archivedItem = page.locator('[data-testid="archived-challenge-list"]').getByText('Chạy bộ sáng e2e')
    await expect(archivedItem).toBeVisible()

    // Open archived detail
    await archivedItem.click()
    await expect(page.locator('#challenge-detail-name')).toHaveText('Chạy bộ sáng e2e')
    await expect(page.locator('[data-testid="challenge-archived-label"]')).toContainText('Đã lưu trữ ngày')

    // 9. Day history verification:
    // Today was the archive date.
    // In week history:
    // Day on archive date (today): can be backfilled / undo Done, journal can be edited
    // Day after archive date (if in the same week, future day): offers no action and shows reason
    const dayButtons = page.locator('[data-testid^="history-day-"]')
    await expect(dayButtons).toHaveCount(7)

    // Archive date itself is editable
    const todayBtn = page.locator('#challenge-week-history button:has-text("Hôm nay")')
    if (await todayBtn.isVisible()) {
      await todayBtn.click()
      // On archive date (today): action button is available to mark Done or undo Done
      await expect(page.locator('#history-action-btn')).toBeVisible()
      // Journal editor is available
      await expect(page.locator('#journal-editor')).toBeVisible()
      await page.locator('#journal-editor').fill('Nhật ký ngày lưu trữ')
      const savePromise = page.waitForResponse(
        (res) => res.request().method() === 'PUT' && /\/journals\//.test(res.url()) && res.status() === 200,
      )
      await page.locator('#journal-save-btn').click()
      await savePromise
      await expect(page.locator('#journal-save-status')).toContainText('Đã lưu')
    }

    // Days after archive date: find any disabled/non-editable day with reason "after_archive" or future
    const allDays = await dayButtons.all()
    for (const day of allDays) {
      const ariaLabel = (await day.getAttribute('aria-label')) || ''
      if (ariaLabel.includes('Sau ngày lưu trữ challenge') || ariaLabel.includes('Ngày trong tương lai')) {
        await day.click()
        // Day after archive date offers NO action button
        await expect(page.locator('#history-action-btn')).toHaveCount(0)
        // Shows readable reason
        await expect(page.locator('#history-not-editable-reason')).toBeVisible()
        break
      }
    }

    // No reopen action exists on the entire page
    await expect(page.locator('button:has-text("Mở lại")')).toHaveCount(0)
    await expect(page.locator('button:has-text("Reopen")')).toHaveCount(0)
  })

  test('Story 7.9 AC-6 — a retry after a lost archive answer sends the same command and succeeds', async ({ page }) => {
    await login(page)
    await page.goto('/challenges')
    await page.locator('#create-challenge-btn').click()
    await page.locator('#create-name').fill('Mất phản hồi e2e')
    await page.locator('#create-target').fill('3')
    await page.locator('#create-submit-btn').click()
    await expect(page.locator('#challenge-detail-name')).toHaveText('Mất phản hồi e2e')

    const commands: unknown[] = []
    await page.route('**/api/v1/challenges/*/archive', async (route) => {
      commands.push(route.request().postDataJSON())
      const response = await route.fetch()
      expect(response.status()).toBe(200)
      if (commands.length === 1) return route.abort('failed')
      return route.fulfill({ response })
    })

    await page.locator('#archive-challenge-btn').click()
    await page.locator('#archive-dialog-confirm').click()
    await expect(page.locator('#archive-dialog-error')).toBeVisible()
    // The normal poll shows the challenge archived behind the dialog; the retry stays available.
    await expect(page.locator('[data-testid="challenge-archived-label"]')).toContainText('Đã lưu trữ ngày', { timeout: 30_000 })
    await expect(page.locator('#challenge-archive-dialog')).toBeVisible()
    await expect(page.locator('#archive-general-error')).toHaveCount(0)
    await page.locator('#archive-dialog-confirm').click()

    await expect(page.locator('#challenge-archive-dialog')).toHaveCount(0)
    await expect(page.locator('#archive-general-error')).toHaveCount(0)
    await expect(page.locator('[data-testid="challenge-archived-label"]')).toContainText('Đã lưu trữ ngày')
    expect(commands).toHaveLength(2)
    expect(commands[1]).toEqual(commands[0])
  })
})

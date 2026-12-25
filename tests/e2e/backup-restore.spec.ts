import { readFile } from 'node:fs/promises'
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

function seed<T>(...args: string[]): T {
  return JSON.parse(runTestPhp(['db-helper.php', ...args], 'helpers', testEnv)) as T
}

const noteTitles = (): string[] => seed<{ titles: string[] }>('list-note-titles').titles
const ORIGINAL = 'Ghi chú gốc'
const EXTRA = 'Ghi chú thêm'
const IMPORT_POST = /\/api\/v1\/backup\/imports\?/

async function loginAsOwner(page: Page) {
  await page.goto('/sign-in')
  await page.locator('input[name="email"]').fill('owner@example.test')
  await page.locator('input[name="password"]').fill('secret123')
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/today$/)
}

async function openSettings(page: Page) {
  await page.goto('/settings')
  await expect(page.getByRole('heading', { name: 'Nhập bản sao lưu' })).toBeVisible()
}

/** Exports a real backup through the UI and returns its exact text. */
async function exportBackupText(page: Page): Promise<string> {
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Xuất bản sao lưu' }).click()
  const download = await downloadPromise
  return readFile(await download.path(), 'utf8')
}

/** Chooses the backup and opens its inspect dialog. */
async function chooseBackup(page: Page, text: string) {
  await page.getByLabel('Tệp bản sao lưu (.json)').setInputFiles({
    name: 'noteflow-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(text, 'utf8'),
  })
  await expect(page.getByRole('alertdialog', { name: 'Kiểm tra bản sao lưu' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Hủy' })).toBeFocused()
  // The dialog's name follows its phase, so it is found by role alone from here on.
  return page.getByRole('alertdialog')
}

/** The sync coordinator reads the account again at once on a focus event. */
async function syncNow(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
}

test.describe('Story 6.4 — Khóa ghi và phục hồi sau kết quả import', () => {
  test.beforeEach(() => {
    resetTestDatabase()
  })

  test('two devices: B sees the lock and its draft is never saved, A restores, both show the backup and B\'s old draft is quarantined, copied and discarded', async ({ browser, isMobile }) => {
    test.skip(isMobile, 'The two-device flow reads the three-column notes layout; the one-pane phone layout is covered by note-autosave.spec.ts')
    test.setTimeout(90_000)
    const original = seed<{ id: string }>('seed-note', ORIGINAL, 'Nội dung gốc', '5')
    const contextA = await browser.newContext()
    const contextB = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] })
    const pageA = await contextA.newPage()
    const pageB = await contextB.newPage()

    try {
      await loginAsOwner(pageA)
      await openSettings(pageA)
      const backup = await exportBackupText(pageA)

      // The data moves on after the backup: this note must disappear with the restore.
      seed('seed-note', EXTRA, 'Nội dung thêm', '1')
      expect(noteTitles()).toEqual([ORIGINAL, EXTRA])

      await loginAsOwner(pageB)
      await pageB.goto('/notes')
      await expect(pageB.getByTestId('note-title-input')).toHaveValue(EXTRA)
      await pageB.getByTestId(/^note-item-/).filter({ hasText: ORIGINAL }).click()
      await expect(pageB.getByTestId('note-title-input')).toHaveValue(ORIGINAL)

      // The write lock appears on B, on every route, and B's typing stays unsaved.
      seed('set-write-state', 'locked_for_import')
      await syncNow(pageB)
      const banner = pageB.getByTestId('restore-status-banner')
      await expect(banner).toBeVisible()
      await expect(banner).toHaveAttribute('aria-live', 'assertive')
      await pageB.getByTestId('note-body-input').fill('Nháp của B chưa lưu')
      await pageB.waitForTimeout(1800)
      expect(seed<{ body: string }>('get-note', original.id).body).toBe('Nội dung gốc')
      await expect(pageB.getByTestId('note-save-status')).toHaveText('Chưa lưu')
      await expect(pageB.getByTestId('create-note-button')).toBeDisabled()

      // B stays offline while the fence is lifted and A restores, so nothing of its draft can be sent meanwhile.
      await contextB.setOffline(true)
      seed('set-write-state', 'open')
      // A may have seen the lock too; it starts the restore only once its own account read is open.
      await syncNow(pageA)
      await expect(pageA.getByTestId('restore-status-banner')).toHaveCount(0)

      const dialog = await chooseBackup(pageA, backup)
      await dialog.getByRole('button', { name: 'Thay thế toàn bộ dữ liệu' }).click()
      await expect(dialog).toContainText('Đã khôi phục dữ liệu')
      await expect.poll(noteTitles).toEqual([ORIGINAL])
      await dialog.getByRole('button', { name: 'Đóng' }).click()
      await expect(pageA.getByTestId('restore-status-banner')).toHaveCount(0)

      // B comes back, learns the new epoch, refetches and only then writes again.
      await contextB.setOffline(false)
      await syncNow(pageB)
      await expect(pageB.getByTestId('quarantined-draft')).toBeVisible()
      await expect(pageB.getByTestId('restore-status-banner')).toHaveCount(0)
      await expect(pageB.getByTestId(/^note-item-/)).toHaveCount(1)
      await expect(pageB.getByTestId('note-title-input')).toHaveValue(ORIGINAL)
      await expect(pageB.getByTestId('note-body-input')).toHaveValue('Nội dung gốc')
      await expect(pageB.getByTestId('quarantined-draft-text')).toHaveText('Nháp của B chưa lưu')
      await expect(pageB.getByTestId('quarantined-draft-message')).toContainText('Dữ liệu đã được thay bằng bản khôi phục.')
      expect(seed<{ body: string }>('get-note', original.id).body).toBe('Nội dung gốc')

      await pageB.getByTestId('quarantined-draft-copy').click()
      await expect(pageB.getByTestId('quarantined-draft-copy-status')).toContainText('Đã sao chép')
      expect(await pageB.evaluate(() => navigator.clipboard.readText())).toContain('Nháp của B chưa lưu')

      await pageB.getByTestId('quarantined-draft-discard').click()
      await expect(pageB.getByTestId('quarantined-draft')).toHaveCount(0)
      await pageB.waitForTimeout(1200)
      expect(noteTitles()).toEqual([ORIGINAL])
      expect(seed<{ body: string }>('get-note', original.id).body).toBe('Nội dung gốc')
    } finally {
      // A context that is already gone must not hide the test's own result.
      await Promise.allSettled([contextA.close(), contextB.close()])
    }
  })

  test('Story 7.11: B\'s unsaved journal of a challenge the backup does not have is listed, copied and discarded, and B can write again', async ({ browser }) => {
    test.setTimeout(90_000)
    const contextA = await browser.newContext()
    const contextB = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] })
    const pageA = await contextA.newPage()
    const pageB = await contextB.newPage()

    try {
      await loginAsOwner(pageA)
      await openSettings(pageA)
      const backup = await exportBackupText(pageA)

      // Created after the backup, so the restore removes it.
      const startDate = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)
      const challenge = seed<{ id: string }>('seed-challenge', 'Challenge sau bản sao lưu', startDate, '3')

      await loginAsOwner(pageB)
      await pageB.goto(`/challenges/${challenge.id}`)
      const journalWrites: string[] = []
      pageB.on('request', (request) => {
        if (request.method() === 'PUT' && request.url().includes('/journal')) journalWrites.push(request.url())
      })
      await pageB.locator('#journal-editor').fill('Nhật ký của B chưa lưu')
      await expect(pageB.locator('#journal-save-status')).toHaveText('Chưa lưu thay đổi.')

      const dialog = await chooseBackup(pageA, backup)
      await dialog.getByRole('button', { name: 'Thay thế toàn bộ dữ liệu' }).click()
      await expect(dialog).toContainText('Đã khôi phục dữ liệu')

      // The open challenge answers 404 now; that ends the reset instead of keeping the write lock.
      await syncNow(pageB)
      await expect(pageB.getByTestId('quarantined-draft-text')).toHaveText('Nhật ký của B chưa lưu')
      await expect(pageB.getByTestId('restore-status-banner')).toHaveCount(0)
      await expect(pageB.locator('#challenge-detail-name')).toHaveCount(0)
      await expect(pageB.locator('#account-status-alert')).toHaveCount(0)

      await pageB.getByTestId('quarantined-draft-copy').click()
      await expect(pageB.getByTestId('quarantined-draft-copy-status')).toContainText('Đã sao chép')
      expect(await pageB.evaluate(() => navigator.clipboard.readText())).toContain('Nhật ký của B chưa lưu')

      await pageB.getByTestId('quarantined-draft-discard').click()
      await expect(pageB.getByTestId('quarantined-draft')).toHaveCount(0)
      expect(journalWrites).toEqual([])
    } finally {
      await Promise.allSettled([contextA.close(), contextB.close()])
    }
  })

  test('a lost import response shows the unknown state, blocks a new import and resolves to the real result', async ({ page }) => {
    seed('seed-note', ORIGINAL, 'Nội dung gốc', '5')
    await loginAsOwner(page)
    await openSettings(page)
    const backup = await exportBackupText(page)
    seed('seed-note', EXTRA, 'Nội dung thêm', '1')

    const posts: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && IMPORT_POST.test(request.url())) posts.push(request.url())
    })
    // The server handles the import, then the answer never reaches the browser.
    await page.route(IMPORT_POST, async (route) => {
      await route.fetch()
      await route.abort('failed')
    })

    const dialog = await chooseBackup(page, backup)
    await dialog.getByRole('button', { name: 'Thay thế toàn bộ dữ liệu' }).click()

    await expect(dialog.getByRole('heading', { name: 'Chưa xác định được kết quả nhập' })).toBeVisible()
    await expect(page.getByTestId('restore-status-banner')).toContainText('Chưa xác định được kết quả nhập')
    await expect(dialog.getByRole('button', { name: 'Hủy' })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Thay thế toàn bộ dữ liệu' })).toHaveCount(0)

    await dialog.getByRole('button', { name: 'Kiểm tra kết quả' }).click()
    await expect(dialog).toContainText('Đã khôi phục dữ liệu')
    await expect.poll(noteTitles).toEqual([ORIGINAL])
    // The import was sent exactly once: unknown never resends it.
    expect(posts).toHaveLength(1)
    await dialog.getByRole('button', { name: 'Đóng' }).click()
    await expect(page.getByTestId('restore-status-banner')).toHaveCount(0)
  })

  test('Back after a finished restore, then a second file: its own summary and warning show before anything is sent', async ({ page, isMobile }) => {
    seed('seed-note', ORIGINAL, 'Nội dung gốc', '5')
    await loginAsOwner(page)
    await openSettings(page)
    const firstBackup = await exportBackupText(page)
    seed('seed-note', EXTRA, 'Nội dung thêm', '1')
    // The first export is over once the button is free again, so this is a second download.
    const secondBackup = await exportBackupText(page)

    // Settings is entered inside the app, so Back leaves the screen without a page load.
    await page.goto('/today')
    // The links show before the first navigation ends; a click that early replaces the /today entry.
    await expect(page.getByRole('heading', { name: 'Challenge hôm nay' })).toBeVisible()
    if (isMobile) await page.getByRole('button', { name: 'Mở điều hướng' }).click()
    await page.getByRole('navigation', { name: 'Điều hướng chính' }).getByRole('link', { name: 'Cài đặt' }).click()
    await expect(page).toHaveURL(/\/settings$/)

    const posts: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && IMPORT_POST.test(request.url())) posts.push(request.url())
    })
    const dialog = await chooseBackup(page, firstBackup)
    await expect(dialog.getByTestId('backup-import-count-notes')).toHaveText('1')
    await dialog.getByRole('button', { name: 'Thay thế toàn bộ dữ liệu' }).click()
    await expect(dialog).toContainText('Đã khôi phục dữ liệu')
    await expect(page.getByTestId('restore-status-banner')).toHaveCount(0)

    await page.goBack()
    await expect(page).toHaveURL(/\/today$/)
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await page.goForward()
    await expect(page.getByRole('heading', { name: 'Nhập bản sao lưu' })).toBeVisible()

    const second = await chooseBackup(page, secondBackup)
    await expect(second.getByTestId('backup-import-count-notes')).toHaveText('2')
    await expect(second.getByTestId('backup-import-warning')).toContainText('thay toàn bộ dữ liệu hiện tại')
    await expect(second.getByTestId('backup-import-success')).toHaveCount(0)
    expect(posts).toHaveLength(1)
    expect(noteTitles()).toEqual([ORIGINAL])

    await second.getByRole('button', { name: 'Thay thế toàn bộ dữ liệu' }).click()
    await expect(second).toContainText('Đã khôi phục dữ liệu')
    await expect.poll(() => noteTitles().length).toBe(2)
    expect(posts).toHaveLength(2)
  })

  test('a failed restore keeps the data, then "Thử lại" restores once the cause is gone', async ({ page }) => {
    seed('seed-note', ORIGINAL, 'Nội dung gốc', '5')
    await loginAsOwner(page)
    await openSettings(page)
    const backup = await exportBackupText(page)
    seed('seed-note', EXTRA, 'Nội dung thêm', '1')
    seed('arm-restore-failure')

    try {
      const dialog = await chooseBackup(page, backup)
      await dialog.getByRole('button', { name: 'Thay thế toàn bộ dữ liệu' }).click()

      await expect(dialog.getByRole('heading', { name: 'Khôi phục không thành công' })).toBeVisible()
      await expect(dialog.getByTestId('backup-import-failure')).toContainText('Dữ liệu trước đó được giữ nguyên')
      expect(noteTitles()).toEqual([ORIGINAL, EXTRA])

      // Writes reopen only once the account reports open; the owner can retry.
      await expect(page.getByTestId('restore-status-banner')).toHaveCount(0)
      seed('disarm-restore-failure')
      await dialog.getByRole('button', { name: 'Thử lại' }).click()

      await expect(dialog).toContainText('Đã khôi phục dữ liệu')
      await expect.poll(noteTitles).toEqual([ORIGINAL])
    } finally {
      seed('disarm-restore-failure')
    }
  })
})

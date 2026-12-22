import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '@playwright/test'

import { getTestAccountEpoch, getTestAccountRevision, resetTestDatabase } from './helpers/db-state'
import { getRuntimeMode, runTestPhp } from './helpers/php-runtime'

const composeMode = getRuntimeMode() === 'compose'
const invalidFixture = fileURLToPath(new URL('./fixtures/backup-invalid.json', import.meta.url))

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

function notesCount(): number {
  return seed<{ count: number }>('get-notes-count').count
}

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

function dataState() {
  return { notes: notesCount(), revision: getTestAccountRevision(), epoch: getTestAccountEpoch() }
}

test.describe('Story 6.2 — Kiểm tra backup trước khi nhập', () => {
  test.beforeEach(() => {
    resetTestDatabase()
  })

  test('a valid export shows its summary and the replace-all warning; Hủy leaves data and revision unchanged', async ({ page }) => {
    seed('seed-note', 'Ghi chú một', 'Nội dung một', '2')
    seed('seed-note', 'Ghi chú hai', 'Nội dung hai', '3', 'Sổ học tập')
    const challenge = seed<{ id: string }>('seed-challenge', 'Chạy bộ', '2026-01-05', '3')
    seed('seed-daily-record', challenge.id, '2026-01-06', 'true', '1', 'Nhật ký chạy bộ')
    seed('seed-event', 'Họp nhóm', '2026-03-01T02:00:00Z', '2026-03-01T03:00:00Z')

    await loginAsOwner(page)
    await openSettings(page)
    const text = await exportBackupText(page)
    const before = dataState()

    const requests: string[] = []
    page.on('request', (request) => {
      if (request.method() !== 'GET') requests.push(`${request.method()} ${new URL(request.url()).pathname}`)
    })

    await page.getByLabel('Tệp bản sao lưu (.json)').setInputFiles({
      name: 'noteflow-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(text, 'utf8'),
    })

    const dialog = page.getByRole('alertdialog', { name: 'Kiểm tra bản sao lưu' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByTestId('backup-import-timezone')).toHaveText('Asia/Ho_Chi_Minh')
    await expect(dialog.getByTestId('backup-import-exported-at')).not.toBeEmpty()
    await expect(dialog.getByTestId('backup-import-count-notebooks')).toHaveText('2')
    await expect(dialog.getByTestId('backup-import-count-notes')).toHaveText('2')
    await expect(dialog.getByTestId('backup-import-count-challenges')).toHaveText('1')
    await expect(dialog.getByTestId('backup-import-count-done-days')).toHaveText('1')
    await expect(dialog.getByTestId('backup-import-count-journals')).toHaveText('1')
    await expect(dialog.getByTestId('backup-import-count-events')).toHaveText('1')
    await expect(dialog.getByTestId('backup-import-warning')).toContainText('thay toàn bộ dữ liệu hiện tại')
    await expect(dialog.getByTestId('backup-import-warning')).toContainText('không gộp')
    await expect(dialog.getByRole('button')).toHaveCount(2)
    await expect(dialog.getByRole('button', { name: 'Thay thế toàn bộ dữ liệu' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Hủy' })).toBeFocused()

    expect(dataState()).toEqual(before)

    await dialog.getByRole('button', { name: 'Hủy' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByLabel('Tệp bản sao lưu (.json)')).toBeFocused()

    expect(dataState()).toEqual(before)
    // The only write-method request is the preflight itself.
    expect(requests).toEqual(['POST /api/v1/backup/imports/preflight'])
  })

  test('the fixture that is not a backup shows its reason with no way to continue', async ({ page }) => {
    seed('seed-note', 'Ghi chú một', 'Nội dung một', '2')
    await loginAsOwner(page)
    await openSettings(page)
    const before = dataState()

    await page.getByLabel('Tệp bản sao lưu (.json)').setInputFiles(invalidFixture)

    const error = page.getByTestId('backup-import-error')
    await expect(error).toBeVisible()
    await expect(error).toContainText('backup-invalid.json')
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Xác nhận|Nhập|Tiếp tục|Khôi phục/ })).toHaveCount(0)
    expect(dataState()).toEqual(before)
  })

  test('an edited export is rejected, then choosing a good file replaces the rejection', async ({ page }) => {
    seed('seed-note', 'Ghi chú một', 'Nội dung một', '2')
    await loginAsOwner(page)
    await openSettings(page)
    const text = await exportBackupText(page)
    const before = dataState()

    const edited = text.replace('Ghi chú một', 'Ghi chú đã sửa')
    expect(edited).not.toBe(text)
    const chooser = page.getByLabel('Tệp bản sao lưu (.json)')
    await chooser.setInputFiles({ name: 'edited.json', mimeType: 'application/json', buffer: Buffer.from(edited, 'utf8') })

    const error = page.getByTestId('backup-import-error')
    await expect(error).toContainText('edited.json')
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect(dataState()).toEqual(before)

    await chooser.setInputFiles({ name: 'good.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') })
    await expect(page.getByRole('alertdialog', { name: 'Kiểm tra bản sao lưu' })).toBeVisible()
    await expect(error).toHaveCount(0)
    expect(dataState()).toEqual(before)
  })

  test('keyboard only: choose, inspect, trap focus, Escape and return to the chooser', async ({ page }) => {
    seed('seed-note', 'Ghi chú một', 'Nội dung một', '2')
    await loginAsOwner(page)
    await openSettings(page)
    const text = await exportBackupText(page)
    const before = dataState()

    const chooser = page.getByLabel('Tệp bản sao lưu (.json)')
    await chooser.focus()
    await chooser.setInputFiles({ name: 'noteflow-backup.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') })

    const dialog = page.getByRole('alertdialog', { name: 'Kiểm tra bản sao lưu' })
    await expect(dialog).toBeVisible()
    const cancel = dialog.getByRole('button', { name: 'Hủy' })
    await expect(cancel).toBeFocused()

    // Focus cycles between the two buttons and never leaves the dialog.
    const replace = dialog.getByRole('button', { name: 'Thay thế toàn bộ dữ liệu' })
    await page.keyboard.press('Tab')
    await expect(replace).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(cancel).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(replace).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(cancel).toBeFocused()

    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(chooser).toBeFocused()
    expect(dataState()).toEqual(before)
  })

  test('the dialog fits a narrow phone viewport and its body scrolls', async ({ page }) => {
    seed('seed-note', 'Ghi chú một', 'Nội dung một', '2')
    await loginAsOwner(page)
    await openSettings(page)
    const text = await exportBackupText(page)

    await page.setViewportSize({ width: 360, height: 360 })
    await page.getByLabel('Tệp bản sao lưu (.json)').setInputFiles({
      name: 'noteflow-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(text, 'utf8'),
    })

    const dialog = page.getByRole('alertdialog', { name: 'Kiểm tra bản sao lưu' })
    await expect(dialog).toBeVisible()
    const box = await dialog.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(360)
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.y + box!.height).toBeLessThanOrEqual(360)

    // The body scrolls instead of the Hủy button leaving the screen.
    const scrolls = await dialog.getByTestId('backup-import-body').evaluate((element) => element.scrollHeight > element.clientHeight)
    expect(scrolls).toBe(true)
    await expect(dialog.getByRole('button', { name: 'Hủy' })).toBeInViewport()
  })
})

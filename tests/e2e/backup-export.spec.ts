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

async function loginAsOwner(page: Page) {
  await page.goto('/sign-in')
  await page.locator('input[name="email"]').fill('owner@example.test')
  await page.locator('input[name="password"]').fill('secret123')
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/today$/)
}

async function openSettings(page: Page) {
  await page.goto('/settings')
  await expect(page.getByRole('heading', { name: 'Sao lưu dữ liệu' })).toBeVisible()
}

interface BackupFile {
  format: string
  schema_version: number
  timezone: string
  counts: Record<string, number>
  data: {
    notebooks: Array<{ name: string }>
    notes: Array<{ title: string }>
    challenges: Array<{ name: string; archived_on: string | null }>
    challenge_target_periods: unknown[]
    challenge_daily_records: Array<{ is_done: boolean; journal: string | null }>
    events: Array<{ name: string }>
  }
}

test.describe('Story 6.1 — Xuất bản sao lưu', () => {
  test.beforeEach(() => {
    resetTestDatabase()
  })

  test('exports a valid schema v1 file with the seeded facts and no credentials or operational state', async ({ page }) => {
    seed('seed-note', 'Ghi chú một', 'Nội dung một', '2')
    seed('seed-note', 'Ghi chú hai', 'Nội dung hai', '3', 'Sổ học tập')
    const active = seed<{ id: string }>('seed-challenge', 'Chạy bộ', '2026-01-05', '3')
    const archived = seed<{ id: string }>('seed-challenge', 'Đọc sách', '2026-01-05', '2', '2026-02-01')
    seed('seed-daily-record', active.id, '2026-01-06', 'true', '1', 'Nhật ký chạy bộ')
    seed('seed-daily-record', archived.id, '2026-01-07', 'true', '1')
    seed('seed-event', 'Họp nhóm', '2026-03-01T02:00:00Z', '2026-03-01T03:00:00Z')
    seed('seed-event', 'Khám sức khỏe', '2026-03-02T02:00:00Z', '2026-03-02T04:00:00Z')

    await loginAsOwner(page)
    await openSettings(page)

    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Xuất bản sao lưu' }).click()
    const download = await downloadPromise

    expect(download.suggestedFilename()).toMatch(/^noteflow-backup-\d{4}-\d{2}-\d{2}\.json$/)
    await expect(page.getByTestId('backup-status')).toContainText(download.suggestedFilename())
    await expect(page.getByTestId('backup-status')).toContainText('Đã lưu tệp')

    const path = await download.path()
    const text = await readFile(path, 'utf8')
    const file = JSON.parse(text) as BackupFile

    expect(file.format).toBe('noteflow-backup')
    expect(file.schema_version).toBe(1)
    expect(file.timezone).toBe('Asia/Ho_Chi_Minh')
    expect(file.counts).toEqual({
      notebooks: 2,
      notes: 2,
      challenges: 2,
      challenge_target_periods: 2,
      challenge_daily_records: 2,
      events: 2,
    })
    expect(file.data.notebooks.map((notebook) => notebook.name).sort()).toEqual(['Ghi chú nhanh', 'Sổ học tập'])
    expect(file.data.notes.map((note) => note.title).sort()).toEqual(['Ghi chú hai', 'Ghi chú một'])
    expect(file.data.challenges.map((challenge) => challenge.name).sort()).toEqual(['Chạy bộ', 'Đọc sách'])
    expect(file.data.challenges.find((challenge) => challenge.name === 'Đọc sách')?.archived_on).toBe('2026-02-01')
    expect(file.data.challenge_daily_records.every((record) => record.is_done)).toBe(true)
    expect(file.data.challenge_daily_records.map((record) => record.journal)).toContain('Nhật ký chạy bộ')
    expect(file.data.events.map((event) => event.name).sort()).toEqual(['Họp nhóm', 'Khám sức khỏe'])

    expect(text).not.toMatch(/password|session|token|epoch/i)
  })

  test('a failed export shows the reason and Thử lại, saves no file, and a retry succeeds', async ({ page }) => {
    seed('seed-note', 'Ghi chú một', 'Nội dung một', '2')
    await loginAsOwner(page)
    await openSettings(page)

    let failExport = true
    await page.route('**/api/v1/backup/export', async (route) => {
      if (failExport) {
        failExport = false
        await route.fulfill({
          status: 500,
          contentType: 'application/problem+json',
          body: JSON.stringify({ code: 'backup_export_failed', title: 'Backup export failed', status: 500 }),
        })
        return
      }
      await route.continue()
    })

    let downloads = 0
    page.on('download', () => {
      downloads += 1
    })

    await page.getByRole('button', { name: 'Xuất bản sao lưu' }).click()
    await expect(page.getByTestId('backup-error')).toContainText('Chưa có tệp nào được tạo')
    await expect(page.getByRole('button', { name: 'Thử lại' })).toBeVisible()
    expect(downloads).toBe(0)

    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Thử lại' }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toMatch(/^noteflow-backup-/)
    await expect(page.getByTestId('backup-error')).toHaveCount(0)
  })
})

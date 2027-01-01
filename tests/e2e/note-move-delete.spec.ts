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

const TARGET_NOTEBOOK = 'Sổ học tập'

interface SeededNote {
  id: string
  notebook_id: string
}

interface StoredNote {
  exists: boolean
  notebook_name?: string
  title?: string
  body?: string
}

function seed<T>(...args: string[]): T {
  return JSON.parse(runTestPhp(['db-helper.php', ...args], 'helpers', testEnv)) as T
}

function seedNote(title: string, body: string, minutesAgo: number, notebook = ''): SeededNote {
  return seed<SeededNote>('seed-note', title, body, String(minutesAgo), notebook)
}

function storedNote(id: string): StoredNote {
  return seed<StoredNote>('get-note', id)
}

async function loginAsOwner(page: Page) {
  await page.goto('/sign-in')
  await page.locator('input[name="email"]').fill('owner@example.test')
  await page.locator('input[name="password"]').fill('secret123')
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/today$/)
}

async function openNoteAction(page: Page, action: 'note-menu-move' | 'note-menu-delete') {
  await page.getByTestId('note-menu-button').click()
  await page.getByTestId(action).click()
}

test.describe('Story 4.4 — Chuyển và xóa note an toàn', () => {
  test.describe.configure({ mode: 'serial' })

  let noteA: SeededNote
  let noteB: SeededNote
  let targetNote: SeededNote

  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, 'The three-column layout is checked on laptop')
    resetTestDatabase()
    noteA = seedNote('Ghi chú A', 'Nội dung A', 1)
    noteB = seedNote('Ghi chú B', 'Nội dung B', 2)
    targetNote = seedNote('Ghi chú đích', 'Nội dung đích', 3, TARGET_NOTEBOOK)
  })

  test('AC-1: moves a note with an unsaved edit and finds it in the target notebook with its text after reload', async ({ page }) => {
    await loginAsOwner(page)
    await page.goto('/notes')

    const title = page.getByTestId('note-title-input')
    const body = page.getByTestId('note-body-input')
    await expect(title).toHaveValue('Ghi chú A')

    await body.fill('Nội dung A đã sửa trước khi chuyển')
    await openNoteAction(page, 'note-menu-move')

    const dialog = page.getByTestId('note-move-dialog')
    await expect(dialog).toBeVisible()
    await expect(page.getByTestId(`note-move-option-${noteA.notebook_id}`)).toHaveCount(0)
    await expect(page.getByTestId('note-move-confirm')).toBeDisabled()
    await dialog.getByText(TARGET_NOTEBOOK, { exact: true }).click()
    await page.getByTestId('note-move-confirm').click()

    // The editor stays open on the same note and the list follows it to the target notebook.
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId('selected-notebook-title')).toHaveText(TARGET_NOTEBOOK)
    await expect(page.getByTestId(`note-row-${noteA.id}`)).toBeVisible()
    await expect(page.getByTestId(`note-row-${targetNote.id}`)).toBeVisible()
    await expect(title).toHaveValue('Ghi chú A')
    await expect(body).toHaveValue('Nội dung A đã sửa trước khi chuyển')
    await expect(page.getByTestId('note-menu-button')).toBeFocused()

    // The edit made before the move is saved on the note's own content version.
    await expect(page.getByTestId('note-save-status')).toHaveText('Đã lưu')

    await page.reload()
    await expect(page.getByTestId('selected-notebook-title')).toHaveText(TARGET_NOTEBOOK)
    await expect(page.getByTestId(`note-row-${noteA.id}`)).toBeVisible()
    await expect(body).toHaveValue('Nội dung A đã sửa trước khi chuyển')

    const stored = storedNote(noteA.id)
    expect(stored.notebook_name).toBe(TARGET_NOTEBOOK)
    expect(stored.body).toBe('Nội dung A đã sửa trước khi chuyển')

    await page.getByTestId(`notebook-item-${noteA.notebook_id}`).click()
    await expect(page.getByTestId(`note-row-${noteA.id}`)).toHaveCount(0)
    await expect(page.getByTestId(`note-row-${noteB.id}`)).toBeVisible()
  })

  test('AC-3: cancelling a delete, by button or Escape, changes nothing', async ({ page }) => {
    await loginAsOwner(page)
    await page.goto('/notes')
    await expect(page.getByTestId('note-title-input')).toHaveValue('Ghi chú A')

    await openNoteAction(page, 'note-menu-delete')
    const dialog = page.getByTestId('note-delete-dialog')
    await expect(dialog).toBeVisible()
    await expect(page.getByTestId('note-delete-cancel')).toBeFocused()
    await page.getByTestId('note-delete-cancel').click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId('note-menu-button')).toBeFocused()

    await openNoteAction(page, 'note-menu-delete')
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId('note-menu-button')).toBeFocused()

    await expect(page.getByTestId(`note-row-${noteA.id}`)).toBeVisible()
    await page.reload()
    await expect(page.getByTestId(`note-row-${noteA.id}`)).toBeVisible()
    expect(storedNote(noteA.id).exists).toBe(true)
  })

  test('AC-3, AC-4: deletes a note with a draft after the draft warning and focuses the adjacent note', async ({ page }) => {
    await loginAsOwner(page)
    await page.goto('/notes')

    const title = page.getByTestId('note-title-input')
    const body = page.getByTestId('note-body-input')
    await expect(title).toHaveValue('Ghi chú A')

    // The save of the edit never reaches the server, so the edit stays an unsaved draft.
    await page.route('**/api/v1/notes/*', (route) =>
      route.request().method() === 'PATCH' ? route.abort() : route.fallback(),
    )
    await body.fill('Bản nháp chưa lưu của A')
    await expect(page.getByTestId('note-save-error')).toBeVisible()

    await openNoteAction(page, 'note-menu-delete')
    await expect(page.getByTestId('note-delete-label')).toHaveText('Ghi chú A')
    await expect(page.getByTestId('note-delete-notebook')).toHaveText('Ghi chú nhanh')
    await expect(page.getByTestId('note-delete-no-trash')).toContainText('Không có thùng rác')
    await expect(page.getByTestId('note-delete-draft-warning')).toContainText('Bản nháp chưa lưu sẽ bị mất')
    await expect(page.getByTestId('note-delete-cancel')).toBeFocused()
    expect(storedNote(noteA.id).exists).toBe(true)

    // Story 7.6: while the outcome of the save stays unknown, the note is not deleted.
    await page.getByTestId('note-delete-confirm').click()
    await expect(page.getByTestId('note-delete-dialog')).toContainText('Chưa xác định được kết quả của lần lưu trước')
    await expect(page.getByTestId(`note-row-${noteA.id}`)).toHaveCount(1)
    expect(storedNote(noteA.id).exists).toBe(true)

    // Once the repeated save is answered, the note is deleted at the version it returned.
    await page.unroute('**/api/v1/notes/*')
    await page.getByTestId('note-delete-confirm').click()

    await expect(page.getByTestId('note-delete-dialog')).toHaveCount(0)
    await expect(page.getByTestId(`note-row-${noteA.id}`)).toHaveCount(0)
    await expect(title).toHaveValue('Ghi chú B')
    await expect(page.getByTestId(`note-item-${noteB.id}`)).toBeFocused()

    await page.reload()
    await expect(page.getByTestId(`note-row-${noteB.id}`)).toBeVisible()
    await expect(page.getByTestId(`note-row-${noteA.id}`)).toHaveCount(0)
    expect(storedNote(noteA.id).exists).toBe(false)
    expect(storedNote(noteB.id).exists).toBe(true)
  })
})

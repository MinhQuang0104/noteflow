import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test'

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

interface SeededNote {
  id: string
  notebook_id: string
}

interface StoredNote {
  exists: boolean
  title?: string
  body?: string
  content_version?: number
}

function seed<T>(...args: string[]): T {
  return JSON.parse(runTestPhp(['db-helper.php', ...args], 'helpers', testEnv)) as T
}

const seedNote = (title: string, body: string, minutesAgo: number) =>
  seed<SeededNote>('seed-note', title, body, String(minutesAgo), '')
const storedNote = (id: string) => seed<StoredNote>('get-note', id)
const notesCount = () => seed<{ count: number }>('get-notes-count').count

async function loginAsOwner(page: Page) {
  await page.goto('/sign-in')
  await page.locator('input[name="email"]').fill('owner@example.test')
  await page.locator('input[name="password"]').fill('secret123')
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/today$/)
}

const isNotePatch = (request: { method(): string; url(): string }) =>
  request.method() === 'PATCH' && /\/api\/v1\/notes\//.test(request.url())

/**
 * Holds every note save of a page until `release()`: the edit is typed and its
 * request is on the wire, but the server only sees it when the other device is done.
 * Leave the route in place afterwards, it only passes requests on: page.unroute()
 * drops a request that starts at the same moment, and the page waits for it forever.
 */
async function holdSaves(page: Page) {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/api/v1/notes/*', async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    await gate
    return route.continue()
  })
  return release
}

async function openNotes(page: Page, firstTitle: string) {
  await page.goto('/notes')
  await expect(page.getByTestId('note-title-input')).toHaveValue(firstTitle)
}

test.describe('Story 4.5 — Giải quyết conflict note và remote delete', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(90_000)

  let noteA: SeededNote
  let noteB: SeededNote
  let contextA: BrowserContext | null = null

  test.beforeEach(({ isMobile }) => {
    test.skip(isMobile, 'The two-device flow is checked on laptop')
    resetTestDatabase()
    noteA = seedNote('Ghi chú A', 'Nội dung A', 1)
    noteB = seedNote('Ghi chú B', 'Nội dung B', 2)
  })

  test.afterEach(async () => {
    await contextA?.close()
    contextA = null
  })

  /** Device A is a second browser context; the fixture page is device B. Both show note A. */
  async function twoDevices(browser: Browser, pageB: Page, baseURL: string | undefined) {
    contextA = await browser.newContext({ baseURL, timezoneId: 'America/Los_Angeles', viewport: { width: 1440, height: 900 } })
    const pageA = await contextA.newPage()
    await loginAsOwner(pageA)
    await loginAsOwner(pageB)
    await openNotes(pageA, 'Ghi chú A')
    await openNotes(pageB, 'Ghi chú A')
    return pageA
  }

  /** Both devices edit note A; device A saves first, so device B's save is refused as a conflict. */
  async function makeConflict(pageA: Page, pageB: Page, localText: string, savedText: string) {
    const release = await holdSaves(pageB)
    await pageB.getByTestId('note-body-input').fill(localText)
    // B's request is on the wire and held; A saves its version meanwhile.
    await pageA.getByTestId('note-body-input').fill(savedText)
    await expect(pageA.getByTestId('note-save-status')).toHaveText('Đã lưu')
    expect(storedNote(noteA.id).body).toBe(savedText)
    const savedVersion = storedNote(noteA.id).content_version!

    const refused = pageB.waitForResponse((response) => isNotePatch(response.request()))
    release()
    expect((await refused).status()).toBe(409)

    // Both versions are kept, nothing is merged or saved, and no dialog is forced open.
    await expect(pageB.getByTestId('note-conflict-notice')).toBeVisible()
    await expect(pageB.getByTestId(`note-conflict-marker-${noteA.id}`)).toBeVisible()
    await expect(pageB.getByTestId('note-conflict-dialog')).toHaveCount(0)
    await expect(pageB.getByTestId('note-body-input')).toHaveValue(localText)
    expect(storedNote(noteA.id)).toMatchObject({ body: savedText, content_version: savedVersion })
    return savedVersion
  }

  for (const choice of ['local', 'saved'] as const) {
    test(`AC-1, AC-3: the ${choice} choice is saved once and the other device converges after a refetch`, async ({ browser, page: pageB, baseURL }, testInfo) => {
      const pageA = await twoDevices(browser, pageB, baseURL)
      const localText = 'Bản nháp của thiết bị B'
      const savedText = 'Bản đã lưu từ thiết bị A'
      const savedVersion = await makeConflict(pageA, pageB, localText, savedText)

      await pageB.getByTestId('note-conflict-open').click()
      const dialog = pageB.getByTestId('note-conflict-dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('heading', { name: 'Bản trên thiết bị này' })).toBeVisible()
      await expect(dialog.getByRole('heading', { name: 'Bản đã lưu' })).toBeVisible()
      await expect(pageB.getByTestId('note-conflict-local-title')).toHaveText('Ghi chú A')
      await expect(pageB.getByTestId('note-conflict-local-body')).toHaveText(localText)
      await expect(pageB.getByTestId('note-conflict-saved-body')).toHaveText(savedText)
      await expect(dialog.locator('input:checked')).toHaveCount(0)
      await expect(pageB.getByTestId('note-conflict-confirm')).toBeDisabled()

      // Evidence: side by side on a desktop viewport, stacked on a narrow one.
      const local = (await pageB.getByTestId('note-conflict-local').boundingBox())!
      const saved = (await pageB.getByTestId('note-conflict-saved').boundingBox())!
      expect(saved.x).toBeGreaterThan(local.x + local.width - 2)
      expect(Math.abs(saved.y - local.y)).toBeLessThan(2)
      await pageB.screenshot({ path: testInfo.outputPath(`note-conflict-dialog-desktop-${choice}.png`) })

      await pageB.setViewportSize({ width: 600, height: 900 })
      const narrowLocal = (await pageB.getByTestId('note-conflict-local').boundingBox())!
      const narrowSaved = (await pageB.getByTestId('note-conflict-saved').boundingBox())!
      expect(narrowSaved.y).toBeGreaterThan(narrowLocal.y + narrowLocal.height - 2)
      expect(Math.abs(narrowSaved.x - narrowLocal.x)).toBeLessThan(2)
      await pageB.screenshot({ path: testInfo.outputPath(`note-conflict-dialog-narrow-${choice}.png`) })
      await pageB.setViewportSize({ width: 1440, height: 900 })

      // Escape closes the dialog without a change.
      await pageB.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(pageB.getByTestId('note-conflict-notice')).toBeVisible()
      expect(storedNote(noteA.id)).toMatchObject({ body: savedText, content_version: savedVersion })

      await pageB.getByTestId(`note-conflict-marker-${noteA.id}`).click()
      await expect(dialog).toBeVisible()
      await pageB.getByTestId(`note-conflict-choice-${choice}`).check()
      // Only the local choice sends a save; the saved one is already on the server.
      const resolution = choice === 'local'
        ? pageB.waitForResponse((response) => isNotePatch(response.request()))
        : null
      await pageB.getByTestId('note-conflict-confirm').click()
      const expectedText = choice === 'local' ? localText : savedText

      if (resolution) {
        const response = await resolution
        expect(response.status()).toBe(200)
        expect(response.request().postDataJSON()).toMatchObject({ base_version: savedVersion, body: localText })
      }
      await expect(dialog).toHaveCount(0)
      await expect(pageB.getByTestId('note-conflict-notice')).toHaveCount(0)
      await expect(pageB.getByTestId('note-body-input')).toHaveValue(expectedText)
      await expect(pageB.getByTestId('note-save-status')).toHaveText('Đã lưu')

      // The chosen snapshot is stored once; choosing the saved one writes nothing new.
      expect(storedNote(noteA.id)).toMatchObject({
        body: expectedText,
        content_version: choice === 'local' ? savedVersion + 1 : savedVersion,
      })

      // Device A, without edits of its own, shows the chosen text after its next poll, with no reload.
      await expect(pageA.getByTestId('note-body-input')).toHaveValue(expectedText, { timeout: 15_000 })
      await expect(pageB.getByTestId('note-body-input')).toHaveValue(expectedText)
      expect(notesCount()).toBe(2)
    })
  }

  test('Story 7.3 AC-1: a move keeps the old base of an unsaved edit, so the edit of the other device is not overwritten', async ({ browser, page: pageB, baseURL }) => {
    const target = seed<SeededNote>('seed-note', 'Ghi chú đích', 'Nội dung đích', '3', 'Sổ học tập')
    const pageA = await twoDevices(browser, pageB, baseURL)
    const localText = 'Bản nháp chưa lưu của thiết bị B'
    const savedText = 'Bản đã lưu từ thiết bị A'
    const baseVersion = storedNote(noteA.id).content_version!

    // B's check before the write is refused, so its edit stays unsaved and is not sent.
    await pageB.route('**/api/v1/account', (route) => route.abort())
    await pageB.getByTestId('note-body-input').fill(localText)
    await expect(pageB.getByTestId('note-save-error')).toBeVisible()

    await pageA.getByTestId('note-body-input').fill(savedText)
    await expect(pageA.getByTestId('note-save-status')).toHaveText('Đã lưu')
    const savedVersion = storedNote(noteA.id).content_version!
    expect(savedVersion).toBe(baseVersion + 1)
    await pageB.unroute('**/api/v1/account')

    await pageB.getByTestId('note-menu-button').click()
    await pageB.getByTestId('note-menu-move').click()
    await pageB.getByTestId('note-move-dialog').getByText('Sổ học tập', { exact: true }).click()
    const refused = pageB.waitForResponse((response) => isNotePatch(response.request()))
    await pageB.getByTestId('note-move-confirm').click()
    await expect(pageB.getByTestId('note-move-dialog')).toHaveCount(0)
    await expect(pageB.getByTestId('selected-notebook-title')).toHaveText('Sổ học tập')
    await expect(pageB.getByTestId('note-body-input')).toHaveValue(localText)

    // B types on and saves: the save still names the version B edited from and is refused.
    const finalText = `${localText}, gõ tiếp`
    await pageB.getByTestId('note-body-input').fill(finalText)
    const response = await refused
    expect(response.status()).toBe(409)
    expect(response.request().postDataJSON()).toMatchObject({ base_version: baseVersion })

    await expect(pageB.getByTestId('note-conflict-notice')).toBeVisible()
    await expect(pageB.getByTestId('note-body-input')).toHaveValue(finalText)
    expect(storedNote(noteA.id)).toMatchObject({
      notebook_id: target.notebook_id, body: savedText, content_version: savedVersion,
    })

    await pageB.getByTestId('note-conflict-open').click()
    await expect(pageB.getByTestId('note-conflict-saved-body')).toHaveText(savedText)
    await pageB.getByTestId('note-conflict-choice-local').check()
    await pageB.getByTestId('note-conflict-confirm').click()
    await expect(pageB.getByTestId('note-conflict-notice')).toHaveCount(0)
    await expect(pageB.getByTestId('note-save-status')).toHaveText('Đã lưu')
    expect(storedNote(noteA.id)).toMatchObject({
      notebook_id: target.notebook_id, body: finalText, content_version: savedVersion + 1,
    })
  })

  test('Story 7.4 AC-3: a note moved on another device while this one types stays in the same editor and is stored in the target notebook', async ({ browser, page: pageB, baseURL }) => {
    const target = seed<SeededNote>('seed-note', 'Ghi chú đích', 'Nội dung đích', '3', 'Sổ học tập')
    const pageA = await twoDevices(browser, pageB, baseURL)
    const bodyB = pageB.getByTestId('note-body-input')
    const firstPart = 'Phần gõ trước khi chuyển'
    const secondPart = ', phần gõ sau khi chuyển'

    // B's save is on the wire when A moves the note.
    const release = await holdSaves(pageB)
    await bodyB.fill(firstPart)
    await bodyB.evaluate((field) => { (field as HTMLElement).dataset.sameEditor = 'yes' })
    await pageA.getByTestId('note-menu-button').click()
    await pageA.getByTestId('note-menu-move').click()
    await pageA.getByTestId('note-move-dialog').getByText('Sổ học tập', { exact: true }).click()
    await pageA.getByTestId('note-move-confirm').click()
    await expect(pageA.getByTestId('selected-notebook-title')).toHaveText('Sổ học tập')
    expect(storedNote(noteA.id).notebook_id).toBe(target.notebook_id)

    const saved = pageB.waitForResponse((response) => isNotePatch(response.request()))
    release()
    expect((await saved).status()).toBe(200)

    // The selection follows the note; the editor keeps its element, focus and caret, so B just types on.
    await expect(pageB.getByTestId('selected-notebook-title')).toHaveText('Sổ học tập')
    await expect(bodyB).toBeFocused()
    await expect(bodyB).toHaveAttribute('data-same-editor', 'yes')
    await pageB.keyboard.type(secondPart)
    await expect(bodyB).toHaveValue(firstPart + secondPart)
    await expect(pageB.getByTestId('note-save-status')).toHaveText('Đã lưu')
    await expect(bodyB).toHaveAttribute('data-same-editor', 'yes')
    await expect(pageB.getByTestId(`note-row-${noteA.id}`)).toBeVisible()
    expect(storedNote(noteA.id)).toMatchObject({ notebook_id: target.notebook_id, body: firstPart + secondPart })
    expect(notesCount()).toBe(3)
  })

  test('Story 7.4 AC-1: an edit that was not saved when the note was deleted elsewhere shows the notice only after its save', async ({ browser, page: pageB, baseURL }) => {
    const pageA = await twoDevices(browser, pageB, baseURL)
    const typed = 'Chưa lưu được trên thiết bị B'

    // B's check before the write is refused, so its edit stays unsaved and is not sent.
    await pageB.route('**/api/v1/account', (route) => route.abort())
    await pageB.getByTestId('note-body-input').fill(typed)
    await expect(pageB.getByTestId('note-save-error')).toBeVisible()

    await pageA.getByTestId('note-menu-button').click()
    await pageA.getByTestId('note-menu-delete').click()
    await pageA.getByTestId('note-delete-confirm').click()
    await expect(pageA.getByTestId(`note-row-${noteA.id}`)).toHaveCount(0)
    expect(storedNote(noteA.id).exists).toBe(false)
    await expect(pageB.getByTestId('note-remote-deleted-notice')).toHaveCount(0)
    await pageB.unroute('**/api/v1/account')

    // Leaving the note sends its one save; the server answers that the note is gone.
    const refused = pageB.waitForResponse((response) => isNotePatch(response.request()))
    await pageB.getByTestId(`note-item-${noteB.id}`).click()
    expect((await refused).status()).toBe(404)

    // The announcement opens the draft with its text and the notice.
    await pageB.getByTestId(`note-save-open-${noteA.id}`).click()
    await expect(pageB.getByTestId('note-remote-deleted-notice')).toBeVisible()
    await expect(pageB.getByTestId('note-body-input')).toHaveValue(typed)
    await expect(pageB.getByTestId('note-body-input')).toHaveJSProperty('readOnly', true)
    expect(storedNote(noteA.id).exists).toBe(false)
    expect(notesCount()).toBe(1)
  })

  test('AC-2: a note deleted on another device shows the notice with its text and is never recreated', async ({ browser, page: pageB, baseURL }) => {
    const pageA = await twoDevices(browser, pageB, baseURL)
    const typed = 'Bản nháp đang gõ trên thiết bị B'

    // B is typing and its save is on the wire when A deletes the note.
    const release = await holdSaves(pageB)
    await pageB.getByTestId('note-body-input').fill(typed)

    await pageA.getByTestId('note-menu-button').click()
    await pageA.getByTestId('note-menu-delete').click()
    await pageA.getByTestId('note-delete-confirm').click()
    await expect(pageA.getByTestId(`note-row-${noteA.id}`)).toHaveCount(0)
    expect(storedNote(noteA.id).exists).toBe(false)

    const refused = pageB.waitForResponse((response) => isNotePatch(response.request()))
    release()
    expect((await refused).status()).toBe(404)

    // The notice names the deletion; the draft stays, read-only, and nothing is sent again.
    await expect(pageB.getByTestId('note-remote-deleted-notice')).toContainText('đã bị xóa ở thiết bị khác')
    await expect(pageB.getByTestId('note-title-input')).toHaveValue('Ghi chú A')
    await expect(pageB.getByTestId('note-body-input')).toHaveValue(typed)
    await expect(pageB.getByTestId('note-body-input')).toHaveJSProperty('readOnly', true)
    await expect(pageB.getByTestId('note-title-input')).toHaveJSProperty('readOnly', true)
    await expect(pageB.getByTestId('note-remote-deleted-copy')).toBeVisible()

    // Neither the late save nor a refreshed list recreates the note, on either device.
    expect(storedNote(noteA.id).exists).toBe(false)
    expect(notesCount()).toBe(1)

    // Closing asks before it discards the draft.
    await pageB.getByTestId('note-remote-deleted-close').click()
    await expect(pageB.getByTestId('note-remote-deleted-confirm')).toBeVisible()
    await pageB.getByTestId('note-remote-deleted-keep').click()
    await expect(pageB.getByTestId('note-remote-deleted-confirm')).toHaveCount(0)
    await expect(pageB.getByTestId('note-body-input')).toHaveValue(typed)

    // The next poll keeps the draft; it goes only when the owner discards it.
    await pageB.waitForResponse((response) => response.url().endsWith('/api/v1/account'), { timeout: 15_000 })
    await expect(pageB.getByTestId('note-body-input')).toHaveValue(typed)
    await pageB.getByTestId('note-remote-deleted-close').click()
    await pageB.getByTestId('note-remote-deleted-discard').click()
    for (const page of [pageA, pageB]) {
      await expect(page.getByTestId(`note-row-${noteB.id}`)).toBeVisible()
      await expect(page.getByTestId(`note-row-${noteA.id}`)).toHaveCount(0)
    }
    expect(storedNote(noteA.id).exists).toBe(false)
    expect(notesCount()).toBe(1)
  })
})

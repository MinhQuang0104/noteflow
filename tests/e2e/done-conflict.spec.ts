import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test'

import { getTestJournalState, resetTestDatabase } from './helpers/db-state'

async function login(page: Page) {
  await page.goto('/sign-in')
  await page.locator('input[name="email"]').fill('owner@example.test')
  await page.locator('input[name="password"]').fill('secret123')
  await page.locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/\/today$/)
}

const isJournalWrite = (response: import('@playwright/test').Response) =>
  response.request().method() === 'PUT' && /\/journals\//.test(response.url())

async function createChallengeWithJournal(pageA: Page, pageB: Page, name: string) {
  await pageA.goto('/challenges')
  await pageA.locator('#create-challenge-btn').click()
  await pageA.locator('#create-name').fill(name)
  await pageA.locator('#create-target').fill('5')
  const read = pageA.waitForResponse((res) => res.request().method() === 'GET' && /\/journals\//.test(res.url()))
  await pageA.locator('#create-submit-btn').click()
  const initial = await (await read).json()
  const { challenge_id: id, local_date: date } = initial.journal as { challenge_id: string; local_date: string }

  // Save a journal on this day
  await pageA.locator('#journal-editor').fill('Nhật ký ngày tài khoản')
  const saveRes = pageA.waitForResponse(isJournalWrite)
  await pageA.locator('#journal-save-btn').click()
  expect((await saveRes).status()).toBe(200)

  // Navigate pageB to see the challenge
  await pageB.goto('/challenges')
  await pageB.getByRole('region', { name: 'Danh sách Challenge' }).getByText(name, { exact: true }).click()
  await expect(pageB.locator('#journal-editor')).toHaveValue('Nhật ký ngày tài khoản')

  return { id, date }
}

/**
 * Device B must stay on its old view while device A changes the day. The write preflight reads the
 * account first, so the account read is frozen at its last answer together with the challenge reads;
 * releasing lets both reach the server again.
 */
async function freezeReads(page: Page) {
  let frozen: { status: number; contentType: string; body: string } | null = null
  let latest: { status: number; contentType: string; body: string } | null = null
  let holdChallenges = false

  await page.route(/\/api\/v1\/account(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    if (frozen) {
      return route.fulfill({ status: frozen.status, contentType: frozen.contentType, body: frozen.body })
    }
    const response = await route.fetch()
    latest = {
      status: response.status(),
      contentType: response.headers()['content-type'] ?? 'application/json',
      body: await response.text(),
    }
    return route.fulfill({ response, body: latest.body })
  })
  await page.route('**/api/v1/challenges**', async (route) => {
    if (holdChallenges && route.request().method() === 'GET') return
    await route.continue()
  })

  return {
    freeze() {
      frozen = latest
      holdChallenges = true
    },
    release() {
      frozen = null
      holdChallenges = false
    },
  }
}

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

/** Added to the challenge names of the day before, so that a test can see which list a row comes from. */
const YESTERDAY_MARK = ' (danh sách hôm qua)'

/** Answers the account and challenge list reads as the server would have the day before, until released. */
async function answerAsYesterday(page: Page) {
  let held = true
  await page.route(/\/api\/v1\/account(\?.*)?$/, async (route) => {
    if (!held || route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    const body = await response.json()
    return route.fulfill({ response, json: { ...body, account_date: shiftDate(body.account_date, -1) } })
  })
  await page.route(/\/api\/v1\/challenges$/, async (route) => {
    if (!held || route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    const body = await response.json()
    const challenges = body.challenges.map((item: { name: string; today: { local_date: string } }) => ({
      ...item,
      name: item.name + YESTERDAY_MARK,
      today: { local_date: shiftDate(item.today.local_date, -1), is_done: false, completion_version: 0 },
    }))
    return route.fulfill({ response, json: { ...body, challenges } })
  })
  return { release: () => { held = false } }
}

async function closeContexts(...contexts: BrowserContext[]) {
  await Promise.allSettled(contexts.map((context) => context.close()))
}

test.describe('Story 7.1 — Done goes to the right day with the right command', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(90_000)
  test.beforeEach(() => resetTestDatabase())

  test('AC-1: Today kept open across the day change moves to the new day without a reload and Done is stored for it', async ({
    browser,
    baseURL,
  }) => {
    const contextA = await browser.newContext({ baseURL })
    const contextB = await browser.newContext({ baseURL })
    const pageA = await contextA.newPage()
    const pageB = await contextB.newPage()

    try {
      await login(pageA)
      const { id, date } = await createChallengeWithJournal(pageA, pageA, 'Qua nửa đêm')
      const yesterday = shiftDate(date, -1)

      const clock = await answerAsYesterday(pageB)
      await login(pageB)
      await expect(pageB.getByRole('heading', { name: yesterday })).toBeVisible()
      await expect(pageB.getByTestId('challenge-today-state')).toHaveText('Chưa xong')
      await expect(pageB.getByTestId('challenge-name')).toHaveText('Qua nửa đêm' + YESTERDAY_MARK)
      await pageB.evaluate(() => { (window as Window & { notReloaded?: boolean }).notReloaded = true })

      clock.release()
      await expect(pageB.getByRole('heading', { name: date })).toBeVisible({ timeout: 15_000 })
      // The heading follows the account read; the rows follow their own read a moment later. A Done
      // clicked in between is refused by design (the row is still about yesterday), so wait for them.
      await expect(pageB.getByTestId('challenge-name')).toHaveText('Qua nửa đêm', { timeout: 15_000 })

      const write = pageB.waitForResponse((res) => res.request().method() === 'PUT' && /\/completions\//.test(res.url()))
      await pageB.getByTestId('challenge-done-button').click()
      expect((await write).url()).toContain(`/completions/${date}`)
      await expect(pageB.getByTestId('challenge-saved-status')).toBeVisible()
      expect(await pageB.evaluate(() => (window as Window & { notReloaded?: boolean }).notReloaded)).toBe(true)

      expect(getTestJournalState(id, date)).toMatchObject({ is_done: true, completion_version: 1 })
      expect(getTestJournalState(id, yesterday)?.is_done ?? false).toBe(false)
    } finally {
      await closeContexts(contextA, contextB)
    }
  })

  test('AC-3: Done, undone on the other device, then Done again is saved', async ({ browser, baseURL }) => {
    const contextA = await browser.newContext({ baseURL })
    const contextB = await browser.newContext({ baseURL })
    const pageA = await contextA.newPage()
    const pageB = await contextB.newPage()

    try {
      await login(pageA)
      await login(pageB)
      const { id, date } = await createChallengeWithJournal(pageA, pageA, 'Done lại')

      await pageB.goto('/today')
      await pageB.getByTestId('challenge-done-button').click()
      await expect(pageB.getByTestId('challenge-saved-status')).toBeVisible()

      await pageA.goto(`/challenges/${id}`)
      await expect(pageA.locator('#history-selected-state')).toHaveText('Đã Done')
      await pageA.locator('#history-action-btn').click()
      await pageA.locator('#history-undo-confirm').click()
      await expect(pageA.locator('#history-selected-state')).toHaveText('Chưa Done')

      // The poll of device B shows the undo, without a reload.
      await expect(pageB.getByTestId('challenge-today-state')).toHaveText('Chưa xong', { timeout: 15_000 })
      await pageB.getByTestId('challenge-done-button').click()
      await expect(pageB.getByTestId('challenge-saved-status')).toBeVisible()
      await expect(pageB.getByTestId('challenge-error-status')).toHaveCount(0)
      expect(getTestJournalState(id, date)).toMatchObject({ is_done: true, completion_version: 3 })
    } finally {
      await closeContexts(contextA, contextB)
    }
  })
})

test.describe('Story 2.6 — Done conflict resolution and convergence', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(90_000)
  test.beforeEach(() => resetTestDatabase())

  test('AC-1: two devices mark the same day Done and converge with one count in week progress and no warning', async ({
    browser,
    baseURL,
  }) => {
    const contextA = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } })
    const pageA = await contextA.newPage()
    const contextB = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } })
    const pageB = await contextB.newPage()

    try {
      await login(pageA)
      await login(pageB)

      // Create challenge on account-today
      await pageA.goto('/challenges')
      await pageA.locator('#create-challenge-btn').click()
      await pageA.locator('#create-name').fill('Đồng thời Done')
      await pageA.locator('#create-target').fill('5')
      await pageA.locator('#create-submit-btn').click()
      await expect(pageA.locator('#challenge-detail-name')).toHaveText('Đồng thời Done')

      // Both navigate to /today
      await pageA.goto('/today')
      await pageB.goto('/today')

      await expect(pageA.locator('[data-testid="challenge-name"]')).toHaveText('Đồng thời Done')
      await expect(pageB.locator('[data-testid="challenge-name"]')).toHaveText('Đồng thời Done')

      // Both initially see 0/5
      await expect(pageA.locator('[data-testid="challenge-progress"]')).toContainText('0/5 ngày tuần này')
      await expect(pageB.locator('[data-testid="challenge-progress"]')).toContainText('0/5 ngày tuần này')

      // Both devices mark Done
      await pageA.locator('[data-testid="challenge-done-button"]').click()
      await expect(pageA.locator('[data-testid="challenge-today-state"]')).toHaveText('Đã xong')

      await pageB.locator('[data-testid="challenge-done-button"]').click()
      await expect(pageB.locator('[data-testid="challenge-today-state"]')).toHaveText('Đã xong')

      // Both converge with one count in week progress and no warning
      await expect(pageA.locator('[data-testid="challenge-progress"]')).toContainText('1/5 ngày tuần này')
      await expect(pageB.locator('[data-testid="challenge-progress"]')).toContainText('1/5 ngày tuần này')

      await expect(pageA.locator('[data-testid="challenge-conflict-status"]')).not.toBeVisible()
      await expect(pageB.locator('[data-testid="challenge-conflict-status"]')).not.toBeVisible()
    } finally {
      await contextA.close()
      await contextB.close()
    }
  })

  test('AC-2/AC-3/AC-4: stale Done after undo shows warning and dialog; choosing "Đã hoàn thành" converges both devices and keeps journal', async ({
    browser,
    baseURL,
  }) => {
    const contextA = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } })
    const pageA = await contextA.newPage()
    const contextB = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } })
    const pageB = await contextB.newPage()
    const readsB = await freezeReads(pageB)

    try {
      await login(pageA)
      await login(pageB)

      const { id, date } = await createChallengeWithJournal(pageA, pageB, 'Xung đột chọn Đã xong')

      // Device B goes to /today and sees the challenge (day not Done, completion_version 0)
      await pageB.goto('/today')
      await expect(pageB.locator('[data-testid="challenge-name"]')).toHaveText('Xung đột chọn Đã xong')
      await expect(pageB.locator('[data-testid="challenge-today-state"]')).toHaveText('Chưa xong')

      // Hold Device B's account and challenge reads so it doesn't receive Device A's changes
      readsB.freeze()

      // Device A marks the day Done and then undoes it in the history
      await pageA.goto(`/challenges/${id}`)
      // Day is selected; click Done
      await pageA.locator('#history-action-btn').click()
      await expect(pageA.locator('#history-selected-state')).toHaveText('Đã Done')

      // Device A undoes it: clicks "Bỏ Done" -> confirms
      await pageA.locator('#history-action-btn').click()
      await pageA.locator('#history-undo-confirm').click()
      await expect(pageA.locator('#history-selected-state')).toHaveText('Chưa Done')

      // Server is now at completion_version 2, is_done = false
      const midState = getTestJournalState(id, date)
      expect(midState).toMatchObject({ is_done: false, completion_version: 2, journal: 'Nhật ký ngày tài khoản' })

      // Device B marks it Done from that stale state (version 0)
      const bWrite = pageB.waitForResponse(
        (res) => res.request().method() === 'PUT' && /\/completions\//.test(res.url()),
      )
      await pageB.locator('[data-testid="challenge-done-button"]').click()
      const conflictRes = await bWrite
      expect(conflictRes.status()).toBe(409)

      // Unhold reads so resolution and refetches work
      readsB.release()

      // Device B sees the unapplied warning and "Chọn trạng thái"
      await expect(pageB.locator('[data-testid="challenge-conflict-status"]')).toBeVisible()
      await expect(pageB.locator('[data-testid="challenge-conflict-status"]')).toContainText('chưa được áp dụng')
      await expect(pageB.locator('[data-testid="challenge-conflict-choose-button"]')).toHaveText('Chọn trạng thái')
      await expect(pageB.locator('[data-testid="challenge-today-state"]')).toHaveText('Chưa xong')

      // Device B clicks "Chọn trạng thái" to open the dialog
      await pageB.locator('[data-testid="challenge-conflict-choose-button"]').click()

      const dialog = pageB.locator('#completion-conflict-dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('[data-testid="completion-conflict-challenge-name"]')).toHaveText('Xung đột chọn Đã xong')
      await expect(dialog.locator('[data-testid="completion-conflict-saved-state"]')).toHaveText('Chưa hoàn thành')
      await expect(dialog.locator('[data-testid="completion-conflict-journal-note"]')).toContainText('Nhật ký của ngày này vẫn được giữ nguyên')
      await expect(dialog.locator('input[type="radio"]:checked')).toHaveCount(0)
      await expect(dialog.locator('#completion-conflict-confirm')).toBeDisabled()

      // Device B chooses "Đã hoàn thành"
      await dialog.locator('[data-testid="choice-done"]').click()
      await expect(dialog.locator('#completion-conflict-confirm')).toBeEnabled()
      await dialog.locator('#completion-conflict-confirm').click()

      // Device B updates to Done with 1 count in week progress and no warning
      await expect(pageB.locator('[data-testid="challenge-today-state"]')).toHaveText('Đã xong')
      await expect(pageB.locator('[data-testid="challenge-progress"]')).toContainText('1/5 ngày tuần này')
      await expect(pageB.locator('[data-testid="challenge-conflict-status"]')).not.toBeVisible()

      // Device A navigates to /today and refetches: converges to same final state!
      await pageA.goto('/today')
      await expect(pageA.locator('[data-testid="challenge-today-state"]')).toHaveText('Đã xong')
      await expect(pageA.locator('[data-testid="challenge-progress"]')).toContainText('1/5 ngày tuần này')

      // Database state proves resolution applied at version 3 and journal is kept
      const finalState = getTestJournalState(id, date)
      expect(finalState).toMatchObject({
        is_done: true,
        completion_version: 3,
        journal: 'Nhật ký ngày tài khoản',
      })
    } finally {
      await closeContexts(contextA, contextB)
    }
  })

  test('AC-2/AC-3/AC-4: stale Done after undo shows warning and dialog; choosing "Chưa hoàn thành" keeps saved state and journal', async ({
    browser,
    baseURL,
  }) => {
    const contextA = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } })
    const pageA = await contextA.newPage()
    const contextB = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } })
    const pageB = await contextB.newPage()
    const readsB = await freezeReads(pageB)

    try {
      await login(pageA)
      await login(pageB)

      const { id, date } = await createChallengeWithJournal(pageA, pageB, 'Xung đột chọn Chưa xong')

      // Device B goes to /today
      await pageB.goto('/today')
      await expect(pageB.locator('[data-testid="challenge-name"]')).toHaveText('Xung đột chọn Chưa xong')
      await expect(pageB.locator('[data-testid="challenge-today-state"]')).toHaveText('Chưa xong')

      // Hold Device B's account and challenge reads
      readsB.freeze()

      // Device A marks Done then undoes it
      await pageA.goto(`/challenges/${id}`)
      await pageA.locator('#history-action-btn').click()
      await expect(pageA.locator('#history-selected-state')).toHaveText('Đã Done')

      await pageA.locator('#history-action-btn').click()
      await pageA.locator('#history-undo-confirm').click()
      await expect(pageA.locator('#history-selected-state')).toHaveText('Chưa Done')

      // Device B marks Done from stale state
      const bWrite = pageB.waitForResponse(
        (res) => res.request().method() === 'PUT' && /\/completions\//.test(res.url()),
      )
      await pageB.locator('[data-testid="challenge-done-button"]').click()
      const conflictRes = await bWrite
      expect(conflictRes.status()).toBe(409)

      readsB.release()

      // Device B sees warning and "Chọn trạng thái"
      await expect(pageB.locator('[data-testid="challenge-conflict-status"]')).toBeVisible()
      await expect(pageB.locator('[data-testid="challenge-conflict-choose-button"]')).toHaveText('Chọn trạng thái')

      // Device B opens dialog and chooses "Chưa hoàn thành" (equal to saved state)
      await pageB.locator('[data-testid="challenge-conflict-choose-button"]').click()
      const dialog = pageB.locator('#completion-conflict-dialog')
      await expect(dialog).toBeVisible()

      await dialog.locator('[data-testid="choice-not-done"]').click()
      await dialog.locator('#completion-conflict-confirm').click()

      // Warning disappears, row stays Chưa xong with 0/5
      await expect(pageB.locator('[data-testid="challenge-conflict-status"]')).not.toBeVisible()
      await expect(pageB.locator('[data-testid="challenge-today-state"]')).toHaveText('Chưa xong')
      await expect(pageB.locator('[data-testid="challenge-progress"]')).toContainText('0/5 ngày tuần này')

      // Device A also remains on Chưa xong with 0/5
      await pageA.goto('/today')
      await expect(pageA.locator('[data-testid="challenge-today-state"]')).toHaveText('Chưa xong')
      await expect(pageA.locator('[data-testid="challenge-progress"]')).toContainText('0/5 ngày tuần này')

      // Database state proves no new command was sent; remains at version 2 and journal is kept
      const finalState = getTestJournalState(id, date)
      expect(finalState).toMatchObject({
        is_done: false,
        completion_version: 2,
        journal: 'Nhật ký ngày tài khoản',
      })
    } finally {
      await closeContexts(contextA, contextB)
    }
  })
})

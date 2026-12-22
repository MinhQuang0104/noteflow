import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  archiveChallenge,
  cancelPendingTarget,
  createChallenge,
  getArchivedChallenges,
  getChallenge,
  getChallenges,
  getChallengeJournal,
  getChallengeProgressSummary,
  getChallengeWeekDays,
  getCompletionsInRange,
  completionRangeQueryKey,
  markChallengeCompletion,
  saveChallengeJournal,
  setPendingTarget,
  updateChallengeMetadata,
  ChallengeApiError,
  type JournalSnapshot,
  type JournalProblemDetails,
  type ChallengeProblemDetails,
  type CompletionProblemDetails,
} from '../challenges'

beforeEach(() => {
  vi.restoreAllMocks()
  document.cookie = 'XSRF-TOKEN=test-csrf-token; path=/'
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;'
})

test('getChallenges requests /api/v1/challenges with credentials and returns list', async () => {
  const mockChallenges = [
    {
      id: 'd9b9b5a8-2026-4444-9999-000000000001',
      name: 'Đọc sách mỗi ngày',
      description: 'Đọc ít nhất 30 phút',
      start_date: '2026-09-19',
      target_days: 5,
      row_version: 1,
      created_at: '2026-09-19T10:00:00Z',
      updated_at: '2026-09-19T10:00:00Z',
    },
  ]

  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify({ challenges: mockChallenges }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
  vi.stubGlobal('fetch', fetchSpy)

  const result = await getChallenges()
  expect(result.challenges).toHaveLength(1)
  expect(result.challenges[0]!.name).toBe('Đọc sách mỗi ngày')
  expect(fetchSpy).toHaveBeenCalledWith('/api/v1/challenges', expect.objectContaining({
    credentials: 'same-origin',
    headers: expect.objectContaining({ Accept: 'application/json, application/problem+json' }),
  }))
})

test('getChallenge requests /api/v1/challenges/:id', async () => {
  const challengeId = 'd9b9b5a8-2026-4444-9999-000000000001'
  const mockChallenge = {
    id: challengeId,
    name: 'Tập thể dục',
    description: null,
    start_date: '2026-09-19',
    target_days: 4,
    row_version: 2,
    created_at: '2026-09-19T10:00:00Z',
    updated_at: '2026-09-19T10:00:00Z',
  }

  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify({ challenge: mockChallenge }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
  vi.stubGlobal('fetch', fetchSpy)

  const result = await getChallenge(challengeId)
  expect(result.challenge.id).toBe(challengeId)
  expect(fetchSpy).toHaveBeenCalledWith(
    `/api/v1/challenges/${challengeId}`,
    expect.objectContaining({
      credentials: 'same-origin',
      headers: expect.objectContaining({ Accept: 'application/json, application/problem+json' }),
    }),
  )
})

test('createChallenge sends POST with XSRF token and body', async () => {
  const payload = {
    command_id: 'cmd-create-1',
    data_epoch: 1,
    name: 'Chạy bộ',
    description: 'Chạy 5km',
    target_days: 3,
  }

  const mockResponse = {
    challenge: {
      id: 'new-id',
      name: 'Chạy bộ',
      description: 'Chạy 5km',
      start_date: '2026-09-19',
      target_days: 3,
      row_version: 1,
      created_at: '2026-09-19T10:00:00Z',
      updated_at: '2026-09-19T10:00:00Z',
    },
    account_revision: 5,
    data_epoch: 1,
  }

  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify(mockResponse), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
  vi.stubGlobal('fetch', fetchSpy)

  const result = await createChallenge(payload)
  expect(result.challenge.name).toBe('Chạy bộ')
  expect(result.account_revision).toBe(5)
  expect(fetchSpy).toHaveBeenCalledWith(
    '/api/v1/challenges',
    expect.objectContaining({
      method: 'POST',
      credentials: 'same-origin',
      headers: expect.objectContaining({
        Accept: 'application/json, application/problem+json',
        'Content-Type': 'application/json',
        'X-XSRF-TOKEN': 'test-csrf-token',
      }),
      body: JSON.stringify(payload),
    }),
  )
})

test('updateChallengeMetadata sends PATCH with base_version', async () => {
  const challengeId = 'd9b9b5a8-2026-4444-9999-000000000001'
  const payload = {
    command_id: 'cmd-update-1',
    data_epoch: 1,
    base_version: 1,
    name: 'Chạy bộ buổi sáng',
    description: 'Chạy 6km',
  }

  const mockResponse = {
    challenge: {
      id: challengeId,
      name: 'Chạy bộ buổi sáng',
      description: 'Chạy 6km',
      start_date: '2026-09-19',
      target_days: 3,
      row_version: 2,
      created_at: '2026-09-19T10:00:00Z',
      updated_at: '2026-09-19T10:00:00Z',
    },
    account_revision: 6,
    data_epoch: 1,
  }

  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify(mockResponse), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
  vi.stubGlobal('fetch', fetchSpy)

  const result = await updateChallengeMetadata(challengeId, payload)
  expect(result.challenge.row_version).toBe(2)
  expect(fetchSpy).toHaveBeenCalledWith(
    `/api/v1/challenges/${challengeId}`,
    expect.objectContaining({
      method: 'PATCH',
      credentials: 'same-origin',
      headers: expect.objectContaining({
        Accept: 'application/json, application/problem+json',
        'Content-Type': 'application/json',
        'X-XSRF-TOKEN': 'test-csrf-token',
      }),
      body: JSON.stringify(payload),
    }),
  )
})

test('createChallenge throws ChallengeApiError with validation errors on 422', async () => {
  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(
      JSON.stringify({
        message: 'Dữ liệu không hợp lệ.',
        errors: { target_days: ['Mục tiêu số ngày phải từ 1 đến 7.'] },
      }),
      { status: 422, headers: { 'Content-Type': 'application/json' } },
    ),
  )
  vi.stubGlobal('fetch', fetchSpy)

  await expect(
    createChallenge({
      command_id: 'cmd-1',
      data_epoch: 1,
      name: 'Test',
      target_days: 9,
    }),
  ).rejects.toThrow(ChallengeApiError)
})

test('updateChallengeMetadata throws ChallengeApiError with problem details on 409 conflict', async () => {
  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(
      JSON.stringify({
        message: 'Bản ghi đã được sửa đổi bởi thao tác khác.',
        code: 'version_conflict',
        resource_id: 'res-1',
        current_version: 3,
        current_snapshot: {
          id: 'res-1',
          name: 'Tên mới từ máy khác',
          description: '',
          start_date: '2026-09-19',
          target_days: 5,
          row_version: 3,
        },
      }),
      { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
    ),
  )
  vi.stubGlobal('fetch', fetchSpy)

  await expect(
    updateChallengeMetadata('res-1', {
      command_id: 'cmd-1',
      data_epoch: 1,
      base_version: 1,
      name: 'Tên xung đột',
    }),
  ).rejects.toMatchObject({
    name: 'ChallengeApiError',
    status: 409,
    problem: {
      code: 'version_conflict',
      resource_id: 'res-1',
      current_version: 3,
    },
  })
})

test('updateChallengeMetadata rejects a journal-shaped conflict at the API boundary', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify({
      message: 'Version conflict',
      code: 'version_conflict',
      resource_id: 'challenge-1',
      current_version: 2,
      current_snapshot: {
        challenge_id: 'challenge-1',
        local_date: '2026-09-19',
        journal: 'Saved text',
        journal_version: 2,
      },
    }), { status: 409, headers: { 'Content-Type': 'application/problem+json' } }),
  ))

  const error = await updateChallengeMetadata('challenge-1', {
    command_id: 'command-wrong-family',
    data_epoch: 1,
    base_version: 1,
    name: 'Challenge',
  }).then(() => null, (reason: ChallengeApiError) => reason)

  expect(error).toMatchObject({ status: 409, message: 'Version conflict' })
  expect(error?.problem).toBeUndefined()
})

test('challenge mutations accept a state problem only without resource fields', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify({
      message: 'The account data epoch is stale.',
      code: 'stale_data_epoch',
    }), { status: 423, headers: { 'Content-Type': 'application/problem+json' } }),
  ))

  const error = await updateChallengeMetadata('challenge-1', {
    command_id: 'command-state-problem',
    data_epoch: 1,
    base_version: 1,
    name: 'Challenge',
  }).then(() => null, (reason: ChallengeApiError) => reason)

  expect(error).toMatchObject({
    status: 423,
    problem: { code: 'stale_data_epoch' },
  })
})

test('getChallengeJournal reads an absent journal and version zero for the requested day', async () => {
  const journal = {
    challenge_id: 'challenge-1',
    local_date: '2026-09-19',
    journal: null,
    journal_version: 0,
  }
  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify({ journal }), { status: 200 }),
  )
  vi.stubGlobal('fetch', fetchSpy)

  await expect(getChallengeJournal('challenge-1', '2026-09-19')).resolves.toEqual({ journal })
  expect(fetchSpy).toHaveBeenCalledWith(
    '/api/v1/challenges/challenge-1/journals/2026-09-19',
    expect.objectContaining({
      credentials: 'same-origin',
      headers: expect.objectContaining({ Accept: 'application/json, application/problem+json' }),
    }),
  )
})

test('saveChallengeJournal sends the supplied version, epoch, command and text without completion fields', async () => {
  const payload = {
    command_id: 'command-1',
    data_epoch: 4,
    base_version: 0,
    journal: 'A private note',
  }
  const result = {
    journal: {
      challenge_id: 'challenge-1',
      local_date: '2026-09-19',
      journal: 'A private note',
      journal_version: 1,
    },
    account_revision: 8,
    data_epoch: 4,
  }
  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify(result), { status: 200 }),
  )
  vi.stubGlobal('fetch', fetchSpy)

  await expect(saveChallengeJournal('challenge-1', '2026-09-19', payload)).resolves.toEqual(result)
  expect(fetchSpy).toHaveBeenCalledWith(
    '/api/v1/challenges/challenge-1/journals/2026-09-19',
    expect.objectContaining({
      method: 'PUT',
      credentials: 'same-origin',
      headers: expect.objectContaining({
        'Content-Type': 'application/json',
        'X-XSRF-TOKEN': 'test-csrf-token',
      }),
      body: JSON.stringify(payload),
    }),
  )
})

test('saveChallengeJournal exposes stale journal version and snapshot without echoing submitted text in the error', async () => {
  const snapshot = {
    challenge_id: 'challenge-1',
    local_date: '2026-09-19',
    journal: 'Saved text',
    journal_version: 2,
  }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify({
      message: 'Version conflict',
      code: 'version_conflict',
      resource_id: 'challenge-1',
      current_version: 2,
      current_snapshot: snapshot,
    }), { status: 409, headers: { 'Content-Type': 'application/problem+json' } }),
  ))

  const error = await saveChallengeJournal('challenge-1', '2026-09-19', {
    command_id: 'command-2',
    data_epoch: 4,
    base_version: 1,
    journal: 'Unsubmitted text',
  }).then(() => null, (reason: ChallengeApiError<JournalProblemDetails>) => reason)

  expect(error).toMatchObject({
    name: 'ChallengeApiError',
    status: 409,
    message: 'Version conflict',
    problem: { code: 'version_conflict', current_version: 2, current_snapshot: snapshot },
  })
  expect(error?.message).not.toContain('Unsubmitted text')
  const current = error?.problem?.code === 'version_conflict'
    ? error.problem.current_snapshot
    : undefined
  if (!current || !('journal_version' in current)) throw new Error('Journal conflict snapshot missing')
  const journalSnapshot: JournalSnapshot = current
  expect(journalSnapshot.journal_version).toBe(2)
})

test('saveChallengeJournal rejects a malformed journal conflict snapshot at the API boundary', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify({
      message: 'Version conflict',
      code: 'version_conflict',
      resource_id: 'challenge-1',
      current_version: 2,
      current_snapshot: {
        challenge_id: 'challenge-1',
        local_date: '2026-09-19',
        journal: 'Saved text',
      },
    }), { status: 409, headers: { 'Content-Type': 'application/problem+json' } }),
  ))

  const error = await saveChallengeJournal('challenge-1', '2026-09-19', {
    command_id: 'command-malformed',
    data_epoch: 4,
    base_version: 1,
    journal: 'Unsubmitted text',
  }).then(() => null, (reason: ChallengeApiError<JournalProblemDetails>) => reason)

  expect(error).toMatchObject({ status: 409, message: 'Version conflict' })
  expect(error?.problem).toBeUndefined()
})

test('saveChallengeJournal rejects a journal conflict when current_version disagrees with the snapshot version', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify({
      message: 'Version conflict',
      code: 'version_conflict',
      resource_id: 'challenge-1',
      current_version: 3,
      current_snapshot: {
        challenge_id: 'challenge-1',
        local_date: '2026-09-19',
        journal: 'Saved text',
        journal_version: 2,
      },
    }), { status: 409, headers: { 'Content-Type': 'application/problem+json' } }),
  ))

  const error = await saveChallengeJournal('challenge-1', '2026-09-19', {
    command_id: 'command-mismatch',
    data_epoch: 4,
    base_version: 1,
    journal: 'Unsubmitted text',
  }).then(() => null, (reason: ChallengeApiError<JournalProblemDetails>) => reason)

  expect(error).toMatchObject({ status: 409, message: 'Version conflict' })
  expect(error?.problem).toBeUndefined()
})

const doneResult = {
  completion: { challenge_id: 'challenge-1', local_date: '2026-09-21', is_done: true, completion_version: 1 },
  week_progress: { start_date: '2026-09-21', end_date: '2026-09-27', done_days: 1, target_days: 3 },
  account_revision: 9,
  data_epoch: 4,
}

test('markChallengeCompletion sends one PUT for the day with command, epoch, is_done and base version only', async () => {
  const payload = { command_id: 'command-done', data_epoch: 4, is_done: true, base_completion_version: 0 }
  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(doneResult), { status: 200 }))
  vi.stubGlobal('fetch', fetchSpy)

  await expect(markChallengeCompletion('challenge-1', '2026-09-21', payload)).resolves.toEqual(doneResult)
  expect(fetchSpy).toHaveBeenCalledTimes(1)
  expect(fetchSpy).toHaveBeenCalledWith(
    '/api/v1/challenges/challenge-1/completions/2026-09-21',
    expect.objectContaining({
      method: 'PUT',
      credentials: 'same-origin',
      headers: expect.objectContaining({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 'test-csrf-token' }),
      body: JSON.stringify(payload),
    }),
  )
})

test('markChallengeCompletion accepts an undo acknowledgement, including version 0 for a day never Done', async () => {
  const undone = { ...doneResult, completion: { ...doneResult.completion, is_done: false, completion_version: 2 } }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(undone), { status: 200 })))
  await expect(markChallengeCompletion('challenge-1', '2026-09-21', {
    command_id: 'u', data_epoch: 4, is_done: false, base_completion_version: 1,
  })).resolves.toEqual(undone)

  const neverDone = { ...doneResult, completion: { ...doneResult.completion, is_done: false, completion_version: 0 } }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(neverDone), { status: 200 })))
  await expect(markChallengeCompletion('challenge-1', '2026-09-21', {
    command_id: 'u2', data_epoch: 4, is_done: false, base_completion_version: 0,
  })).resolves.toEqual(neverDone)
})

test('markChallengeCompletion does not trust an acknowledgement that does not match the contract', async () => {
  for (const body of [
    { ...doneResult, week_progress: undefined },
    // Acknowledges the opposite of the requested state.
    { ...doneResult, completion: { ...doneResult.completion, is_done: false } },
    // A Done day always has a stored completion version.
    { ...doneResult, completion: { ...doneResult.completion, completion_version: 0 } },
    { ...doneResult, extra: true },
    { challenges: [] },
  ]) {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 })))
    const error = await markChallengeCompletion('challenge-1', '2026-09-21', {
      command_id: 'c', data_epoch: 4, is_done: true, base_completion_version: 0,
    }).catch(caught => caught)
    expect(error).toBeInstanceOf(ChallengeApiError)
    expect(error.message).toBe('Completion acknowledgement did not match the contract.')
  }
})

test('markChallengeCompletion exposes a version conflict with the current snapshot', async () => {
  const conflict = {
    message: 'The resource has been updated by another session or device.',
    code: 'version_conflict',
    resource_id: 'challenge-1',
    current_version: 2,
    current_snapshot: { challenge_id: 'challenge-1', local_date: '2026-09-21', is_done: false, completion_version: 2 },
  }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(
    JSON.stringify(conflict), { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
  )))
  const error = await markChallengeCompletion('challenge-1', '2026-09-21', {
    command_id: 'c', data_epoch: 4, is_done: true, base_completion_version: 0,
  }).then(() => null, (reason: ChallengeApiError<CompletionProblemDetails>) => reason)
  expect(error?.status).toBe(409)
  expect(error?.problem).toEqual(conflict)

  // A conflict body whose version disagrees with its snapshot is not trusted as a conflict.
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(
    JSON.stringify({ ...conflict, current_version: 3 }), { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
  )))
  const mismatched = await markChallengeCompletion('challenge-1', '2026-09-21', {
    command_id: 'c', data_epoch: 4, is_done: true, base_completion_version: 0,
  }).then(() => null, (reason: ChallengeApiError<CompletionProblemDetails>) => reason)
  expect(mismatched?.status).toBe(409)
  expect(mismatched?.problem).toBeUndefined()
})

test('markChallengeCompletion exposes state problems and validation errors without a saved result', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(
    JSON.stringify({ code: 'write_fence_active', message: 'Writes are paused.' }),
    { status: 423, headers: { 'Content-Type': 'application/problem+json' } },
  )))
  const fenced = await markChallengeCompletion('challenge-1', '2026-09-21', {
    command_id: 'c', data_epoch: 4, is_done: true, base_completion_version: 0,
  }).catch(caught => caught)
  expect(fenced).toBeInstanceOf(ChallengeApiError)
  expect(fenced.status).toBe(423)
  expect(fenced.problem).toEqual({ code: 'write_fence_active', message: 'Writes are paused.' })

  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(
    JSON.stringify({ message: 'Validation failed', errors: { local_date: ['The day must be from the challenge start date to the account-today date.'] } }),
    { status: 422 },
  )))
  const invalid = await markChallengeCompletion('challenge-1', '2026-09-30', {
    command_id: 'c', data_epoch: 4, is_done: true, base_completion_version: 0,
  }).catch(caught => caught)
  expect(invalid.status).toBe(422)
  expect(invalid.validation.errors.local_date).toHaveLength(1)
  expect(invalid.problem).toBeUndefined()
})

const weekDays = (overrides: Record<string, unknown> = {}) => ({
  week: { start_date: '2026-09-14', end_date: '2026-09-20', has_previous: false, has_next: true },
  days: ['14', '15', '16', '17', '18', '19', '20'].map((day, index) => ({
    local_date: `2026-09-${day}`,
    is_done: index === 2,
    completion_version: index === 2 ? 1 : 0,
    has_journal: index === 3,
    editable: index >= 1,
    not_editable_reason: index >= 1 ? null : 'before_start',
  })),
  evaluation: { done_days: 1, target_days: 3, status: 'not_met' },
  ...overrides,
})

test('getChallengeWeekDays returns the week evaluation, including more Done days than the target', async () => {
  for (const evaluation of [
    { done_days: 0, target_days: 3, status: 'in_progress' },
    { done_days: 3, target_days: 3, status: 'met' },
    { done_days: 4, target_days: 3, status: 'met' },
    { done_days: 7, target_days: 7, status: 'met' },
    { done_days: 2, target_days: 3, status: 'not_met' },
    // The unmet archive week of an archived challenge (Story 3.6).
    { done_days: 1, target_days: 3, status: 'tracking_ended' },
  ]) {
    const body = weekDays({ evaluation })
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 })))

    await expect(getChallengeWeekDays('challenge-1', '2026-09-14')).resolves.toEqual(body)
  }
})

test('getChallengeWeekDays does not trust a malformed week evaluation', async () => {
  const valid = weekDays()
  const bodies = [
    { ...valid, evaluation: null },
    { ...valid, evaluation: { ...valid.evaluation, status: 'failed' } },
    { ...valid, evaluation: { ...valid.evaluation, done_days: 8 } },
    { ...valid, evaluation: { ...valid.evaluation, done_days: -1 } },
    { ...valid, evaluation: { ...valid.evaluation, target_days: 0 } },
    { ...valid, evaluation: { ...valid.evaluation, target_days: 2.5 } },
    { ...valid, evaluation: { done_days: 1, target_days: 3 } },
    { ...valid, evaluation: { ...valid.evaluation, streak: 2 } },
  ]
  for (const body of bodies) {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 })))
    const error = await getChallengeWeekDays('challenge-1', '2026-09-14').catch(caught => caught)
    expect(error).toBeInstanceOf(ChallengeApiError)
    expect(error.message).toBe('Week day history did not match the contract.')
  }
})

test('getChallengeWeekDays requests one Monday week and returns the seven days', async () => {
  const body = weekDays()
  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }))
  vi.stubGlobal('fetch', fetchSpy)

  await expect(getChallengeWeekDays('challenge-1', '2026-09-14')).resolves.toEqual(body)
  expect(fetchSpy).toHaveBeenCalledWith(
    '/api/v1/challenges/challenge-1/weeks/2026-09-14/days',
    expect.objectContaining({ credentials: 'same-origin' }),
  )
})

test('getChallengeWeekDays does not trust a week that does not match the contract', async () => {
  const valid = weekDays()
  const bodies = [
    { ...valid, days: valid.days.slice(0, 6) },
    { ...valid, days: [...valid.days.slice(1), valid.days[0]] },
    { ...valid, days: valid.days.map((day, index) => index === 0 ? { ...day, editable: true } : day) },
    { ...valid, days: valid.days.map((day, index) => index === 1 ? { ...day, not_editable_reason: 'future' } : day) },
    { ...valid, days: valid.days.map((day, index) => index === 0 ? { ...day, not_editable_reason: 'closed' } : day) },
    { ...valid, week: { ...valid.week, has_next: undefined } },
    { ...valid, extra: true },
  ]
  for (const body of bodies) {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 })))
    const error = await getChallengeWeekDays('challenge-1', '2026-09-14').catch(caught => caught)
    expect(error).toBeInstanceOf(ChallengeApiError)
    expect(error.message).toBe('Week day history did not match the contract.')
  }
})

const archivedId = 'd9b9b5a8-2026-4444-9999-000000000005'
const archivedChallenge = {
  id: archivedId,
  name: 'Bơi buổi sáng',
  description: null,
  start_date: '2026-09-16',
  archived_on: '2026-09-23',
  target_days: 3,
  row_version: 2,
  created_at: '2026-09-16T01:00:00+00:00',
  updated_at: '2026-09-23T03:00:00+00:00',
}
const problemResponse = (body: unknown, status = 409) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/problem+json' } })

test('getArchivedChallenges requests the archived list and getChallenges stays active-only', async () => {
  const fetchSpy = vi.fn<typeof fetch>().mockImplementation(async () => new Response(
    JSON.stringify({ challenges: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } },
  ))
  vi.stubGlobal('fetch', fetchSpy)

  await getArchivedChallenges()
  await getChallenges()

  expect(fetchSpy.mock.calls.map(([path]) => path)).toEqual(['/api/v1/challenges?status=archived', '/api/v1/challenges'])
  expect(fetchSpy).toHaveBeenCalledWith('/api/v1/challenges?status=archived', expect.objectContaining({ credentials: 'same-origin' }))
})

test('archiveChallenge sends one POST with command, epoch and base version and returns the archived snapshot', async () => {
  const payload = { command_id: 'cmd-archive', data_epoch: 2, base_version: 1 }
  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(new Response(
    JSON.stringify({ challenge: archivedChallenge, account_revision: 7, data_epoch: 2 }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  ))
  vi.stubGlobal('fetch', fetchSpy)

  const result = await archiveChallenge(archivedId, payload)

  expect(result.challenge.archived_on).toBe('2026-09-23')
  expect(result.challenge.row_version).toBe(2)
  expect(fetchSpy).toHaveBeenCalledTimes(1)
  expect(fetchSpy).toHaveBeenCalledWith(`/api/v1/challenges/${archivedId}/archive`, expect.objectContaining({
    method: 'POST',
    credentials: 'same-origin',
    headers: expect.objectContaining({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 'test-csrf-token' }),
    body: JSON.stringify(payload),
  }))
})

test('archiveChallenge does not trust an acknowledgement without an archive date or for another challenge', async () => {
  for (const challenge of [
    { ...archivedChallenge, archived_on: null },
    { ...archivedChallenge, archived_on: '23/09/2026' },
    { ...archivedChallenge, id: 'd9b9b5a8-2026-4444-9999-000000000006' },
  ]) {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(
      JSON.stringify({ challenge, account_revision: 7, data_epoch: 2 }), { status: 200 },
    )))
    const error = await archiveChallenge(archivedId, { command_id: 'c', data_epoch: 2, base_version: 1 }).catch(caught => caught)
    expect(error).toBeInstanceOf(ChallengeApiError)
    expect(error.status).toBe(200)
  }
})

test('archiveChallenge exposes challenge_archived, a version conflict with archived_on and state problems', async () => {
  const archive = () => archiveChallenge(archivedId, { command_id: 'c', data_epoch: 2, base_version: 1 })
    .then(() => null, (reason: ChallengeApiError<ChallengeProblemDetails>) => reason)

  const archived = { code: 'challenge_archived', message: 'The challenge is archived and cannot be changed.', archived_on: '2026-09-23' }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(problemResponse(archived)))
  expect((await archive())?.problem).toEqual(archived)

  const conflict = {
    message: 'The resource has been updated by another session or device.',
    code: 'version_conflict',
    resource_id: archivedId,
    current_version: 3,
    current_snapshot: { id: archivedId, name: 'Bơi', description: null, start_date: '2026-09-16', target_days: 3, row_version: 3, archived_on: null },
  }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(problemResponse(conflict)))
  expect((await archive())?.problem).toEqual(conflict)

  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(problemResponse({ code: 'write_fence_active', message: 'Paused.' }, 423)))
  const fenced = await archive()
  expect(fenced?.status).toBe(423)
  expect(fenced?.problem).toEqual({ code: 'write_fence_active', message: 'Paused.' })

  for (const malformed of [
    { ...archived, archived_on: undefined },
    { ...archived, code: 'after_archive' },
    { ...archived, extra: true },
    { ...conflict, current_snapshot: { ...conflict.current_snapshot, archived_on: 'soon' } },
  ]) {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(problemResponse(malformed)))
    const error = await archive()
    expect(error?.status).toBe(409)
    expect(error?.problem).toBeUndefined()
  }
})

test('updateChallengeMetadata exposes challenge_archived for an archived challenge', async () => {
  const archived = { code: 'challenge_archived', message: 'The challenge is archived and cannot be changed.', archived_on: '2026-09-23' }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(problemResponse(archived)))

  const error = await updateChallengeMetadata(archivedId, { command_id: 'c', data_epoch: 1, base_version: 2, name: 'Đổi tên' })
    .then(() => null, (reason: ChallengeApiError<ChallengeProblemDetails>) => reason)

  expect(error?.status).toBe(409)
  expect(error?.problem).toEqual(archived)
})

test('completion and journal writes after the archive date expose after_archive and nothing else', async () => {
  const afterArchive = { code: 'after_archive', message: 'The day is after the challenge archive date.', archived_on: '2026-09-21' }

  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(problemResponse(afterArchive)))
  const completion = await markChallengeCompletion(archivedId, '2026-09-22', {
    command_id: 'c', data_epoch: 1, is_done: true, base_completion_version: 0,
  }).then(() => null, (reason: ChallengeApiError<CompletionProblemDetails>) => reason)
  expect(completion?.status).toBe(409)
  expect(completion?.problem).toEqual(afterArchive)

  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(problemResponse(afterArchive)))
  const journal = await saveChallengeJournal(archivedId, '2026-09-22', {
    command_id: 'c', data_epoch: 1, base_version: 0, journal: 'Muộn',
  }).then(() => null, (reason: ChallengeApiError<JournalProblemDetails>) => reason)
  expect(journal?.status).toBe(409)
  expect(journal?.problem).toEqual(afterArchive)

  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(problemResponse({ ...afterArchive, code: 'challenge_archived' })))
  const wrongFamily = await markChallengeCompletion(archivedId, '2026-09-22', {
    command_id: 'c', data_epoch: 1, is_done: true, base_completion_version: 0,
  }).then(() => null, (reason: ChallengeApiError<CompletionProblemDetails>) => reason)
  expect(wrongFamily?.problem).toBeUndefined()
})

test('getChallengeWeekDays returns a warm-up week with its Done days and result kept', async () => {
  for (const evaluation of [
    { done_days: 2, target_days: 3, status: 'not_met', warm_up: true },
    { done_days: 3, target_days: 3, status: 'met', warm_up: true },
    { done_days: 1, target_days: 7, status: 'in_progress', warm_up: true },
    { done_days: 1, target_days: 3, status: 'not_met', warm_up: false },
  ]) {
    const body = weekDays({ evaluation })
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 })))

    await expect(getChallengeWeekDays('challenge-1', '2026-09-14')).resolves.toEqual(body)
  }
})

test('getChallengeWeekDays does not trust a non-boolean warm_up', async () => {
  const valid = weekDays()
  for (const warmUp of [null, 'true', 1]) {
    const body = { ...valid, evaluation: { ...valid.evaluation, warm_up: warmUp } }
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 })))
    const error = await getChallengeWeekDays('challenge-1', '2026-09-14').catch(caught => caught)
    expect(error).toBeInstanceOf(ChallengeApiError)
    expect(error.message).toBe('Week day history did not match the contract.')
  }
})

/** A summary of an active challenge with the Story 3.5 targets: nothing pending and only the current unit has a record. */
function progressBody(
  base: { counting_from: string, warm_up_active: boolean, streak_unit: 'week' | 'day' | null, current_streak: number | null, longest_streak: number | null },
  extra: Record<string, unknown> = {},
) {
  return {
    ...base,
    current_target: base.streak_unit === 'day' ? 7 : 3,
    pending_target: null,
    longest_streak_by_unit: {
      week: base.streak_unit === 'week' ? base.longest_streak : null,
      day: base.streak_unit === 'day' ? base.longest_streak : null,
    },
    final: false,
    final_week_status: null,
    ...extra,
  }
}

test('getChallengeProgressSummary requests the challenge progress and returns the anchor, warm-up, streak and targets', async () => {
  for (const body of [
    progressBody({ counting_from: '2026-09-21', warm_up_active: true, streak_unit: 'week', current_streak: 0, longest_streak: 0 }),
    progressBody({ counting_from: '2026-09-14', warm_up_active: false, streak_unit: 'week', current_streak: 2, longest_streak: 5 }),
    progressBody({ counting_from: '2026-09-14', warm_up_active: false, streak_unit: 'day', current_streak: 9, longest_streak: 12 }),
    progressBody({ counting_from: '2026-09-14', warm_up_active: false, streak_unit: 'day', current_streak: 0, longest_streak: 0 }),
    progressBody({ counting_from: '2026-09-14', warm_up_active: false, streak_unit: null, current_streak: null, longest_streak: null }),
    progressBody(
      { counting_from: '2026-09-14', warm_up_active: false, streak_unit: 'day', current_streak: 2, longest_streak: 4 },
      { pending_target: { target_days: 3, effective_from: '2026-09-28' }, longest_streak_by_unit: { week: 6, day: 4 } },
    ),
    // Archived (Story 3.6): the frozen streak with the archive week status in the week unit only.
    progressBody({ counting_from: '2026-09-14', warm_up_active: false, streak_unit: 'week', current_streak: 3, longest_streak: 3 }, { final: true, final_week_status: 'met' }),
    progressBody({ counting_from: '2026-09-14', warm_up_active: false, streak_unit: 'week', current_streak: 2, longest_streak: 4 }, { final: true, final_week_status: 'tracking_ended' }),
    progressBody({ counting_from: '2026-09-14', warm_up_active: false, streak_unit: 'day', current_streak: 6, longest_streak: 6 }, { final: true, final_week_status: null }),
  ]) {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }))
    vi.stubGlobal('fetch', fetchSpy)

    await expect(getChallengeProgressSummary('challenge-1')).resolves.toEqual(body)
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/challenges/challenge-1/progress',
      expect.objectContaining({ credentials: 'same-origin' }),
    )
  }
})

test('getChallengeProgressSummary does not trust a summary that does not match the contract', async () => {
  const valid = progressBody({ counting_from: '2026-09-21', warm_up_active: true, streak_unit: 'week', current_streak: 2, longest_streak: 3 })
  const { streak_unit: _unit, ...withoutUnit } = valid
  const { current_streak: _current, ...withoutCurrent } = valid
  const { longest_streak: _longest, ...withoutLongest } = valid
  const { current_target: _target, ...withoutTarget } = valid
  const { pending_target: _pending, ...withoutPending } = valid
  const { longest_streak_by_unit: _byUnit, ...withoutByUnit } = valid
  const { final: _final, ...withoutFinal } = valid
  const { final_week_status: _finalWeek, ...withoutFinalWeek } = valid
  for (const body of [
    null,
    { warm_up_active: true },
    { counting_from: '2026-09-21' },
    { counting_from: '2026-09-21', warm_up_active: true },
    { ...valid, counting_from: null },
    { ...valid, counting_from: '21/09/2026' },
    { ...valid, warm_up_active: 'true' },
    { ...valid, streak: 0 },
    withoutUnit,
    withoutCurrent,
    withoutLongest,
    { ...valid, streak_unit: 'days' },
    { ...valid, streak_unit: 'ngày' },
    { ...valid, streak_unit: 'tuần' },
    { ...valid, streak_unit: 'day', current_streak: 4, longest_streak: 3 },
    { ...valid, streak_unit: 'day', current_streak: null, longest_streak: null },
    { ...valid, current_streak: -1 },
    { ...valid, current_streak: '2' },
    { ...valid, longest_streak: 1.5 },
    { ...valid, current_streak: 4, longest_streak: 3 },
    { ...valid, streak_unit: null },
    { ...valid, streak_unit: null, current_streak: null },
    { ...valid, current_streak: null, longest_streak: null },
    withoutTarget,
    withoutPending,
    withoutByUnit,
    { ...valid, current_target: 0 },
    { ...valid, current_target: 8 },
    { ...valid, current_target: '3' },
    { ...valid, pending_target: { target_days: 8, effective_from: '2026-09-28' } },
    { ...valid, pending_target: { target_days: 5, effective_from: '2026-09-29' } },
    { ...valid, pending_target: { target_days: 5 } },
    { ...valid, pending_target: { target_days: 5, effective_from: '2026-09-28', unit: 'week' } },
    { ...valid, longest_streak_by_unit: { week: 3 } },
    { ...valid, longest_streak_by_unit: { week: 2, day: null } },
    { ...valid, longest_streak_by_unit: { week: 3, day: -1 } },
    { ...valid, longest_streak_by_unit: { week: 3, day: null, month: 1 } },
    { ...valid, longest_streak_by_unit: 3 },
    withoutFinal,
    withoutFinalWeek,
    { ...valid, final: 'false' },
    { ...valid, final: null },
    // An active challenge has no final week status.
    { ...valid, final_week_status: 'met' },
    { ...valid, final_week_status: 'tracking_ended' },
    // An archived challenge in the week unit always has one: met or tracking_ended.
    { ...valid, final: true },
    { ...valid, final: true, final_week_status: 'not_met' },
    { ...valid, final: true, final_week_status: 'in_progress' },
    // The day unit has none.
    { ...valid, streak_unit: 'day', current_streak: 2, longest_streak: 3, longest_streak_by_unit: { week: null, day: 3 }, final: true, final_week_status: 'met' },
  ]) {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 })))
    const error = await getChallengeProgressSummary('challenge-1').catch(caught => caught)
    expect(error).toBeInstanceOf(ChallengeApiError)
    expect(error.message).toBe('Progress summary did not match the contract.')
  }
})

test('getChallengeProgressSummary exposes not found and unauthenticated as errors', async () => {
  for (const status of [401, 404]) {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ message: 'Challenge not found' }), { status }),
    ))
    const error = await getChallengeProgressSummary('challenge-1').catch(caught => caught)
    expect(error).toBeInstanceOf(ChallengeApiError)
    expect(error.status).toBe(status)
  }
})

const targetChallenge = {
  id: archivedId,
  name: 'Bơi buổi sáng',
  description: null,
  start_date: '2026-09-16',
  archived_on: null,
  target_days: 3,
  row_version: 2,
  created_at: '2026-09-16T01:00:00+00:00',
  updated_at: '2026-09-24T03:00:00+00:00',
}

test('setPendingTarget sends one PUT with command, epoch, base version and target and returns the pending target', async () => {
  const payload = { command_id: 'cmd-target', data_epoch: 2, base_version: 1, target_days: 7 }
  const pending = { target_days: 7, effective_from: '2026-09-28' }
  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(new Response(
    JSON.stringify({ challenge: targetChallenge, pending_target: pending, account_revision: 4, data_epoch: 2 }), { status: 200 },
  ))
  vi.stubGlobal('fetch', fetchSpy)

  const result = await setPendingTarget(archivedId, payload)

  expect(result.pending_target).toEqual(pending)
  expect(result.challenge.target_days).toBe(3)
  expect(fetchSpy).toHaveBeenCalledTimes(1)
  expect(fetchSpy).toHaveBeenCalledWith(`/api/v1/challenges/${archivedId}/pending-target`, expect.objectContaining({
    method: 'PUT',
    credentials: 'same-origin',
    headers: expect.objectContaining({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 'test-csrf-token' }),
    body: JSON.stringify(payload),
  }))
})

test('cancelPendingTarget sends one DELETE with command, epoch and base version and returns no pending target', async () => {
  const payload = { command_id: 'cmd-cancel', data_epoch: 2, base_version: 2 }
  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(new Response(
    JSON.stringify({ challenge: { ...targetChallenge, row_version: 3 }, pending_target: null, account_revision: 5, data_epoch: 2 }), { status: 200 },
  ))
  vi.stubGlobal('fetch', fetchSpy)

  const result = await cancelPendingTarget(archivedId, payload)

  expect(result.pending_target).toBeNull()
  expect(result.challenge.row_version).toBe(3)
  expect(fetchSpy).toHaveBeenCalledWith(`/api/v1/challenges/${archivedId}/pending-target`, expect.objectContaining({
    method: 'DELETE',
    headers: expect.objectContaining({ 'X-XSRF-TOKEN': 'test-csrf-token' }),
    body: JSON.stringify(payload),
  }))
})

test('pending target changes do not trust an acknowledgement that does not match the contract', async () => {
  const pending = { target_days: 5, effective_from: '2026-09-28' }
  const ok = { challenge: targetChallenge, pending_target: pending, account_revision: 4, data_epoch: 2 }
  for (const body of [
    { ...ok, challenge: { ...targetChallenge, id: 'd9b9b5a8-2026-4444-9999-000000000006' } },
    { ...ok, pending_target: null },
    { ...ok, pending_target: { target_days: 9, effective_from: '2026-09-28' } },
    { ...ok, pending_target: { target_days: 5, effective_from: '2026-09-30' } },
    { ...ok, account_revision: -1 },
    { ...ok, extra: true },
  ]) {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 })))
    const error = await setPendingTarget(archivedId, { command_id: 'c', data_epoch: 2, base_version: 1, target_days: 5 }).catch(caught => caught)
    expect(error).toBeInstanceOf(ChallengeApiError)
    expect(error.message).toBe('Pending target acknowledgement did not match the contract.')
  }

  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(ok), { status: 200 })))
  const error = await cancelPendingTarget(archivedId, { command_id: 'c', data_epoch: 2, base_version: 1 }).catch(caught => caught)
  expect(error).toBeInstanceOf(ChallengeApiError)
})

test('pending target changes expose version conflicts, challenge_archived, state problems and field errors', async () => {
  const set = () => setPendingTarget(archivedId, { command_id: 'c', data_epoch: 2, base_version: 1, target_days: 5 })
    .then(() => null, (reason: ChallengeApiError<ChallengeProblemDetails>) => reason)

  const conflict = {
    message: 'The resource has been updated by another session or device.',
    code: 'version_conflict',
    resource_id: archivedId,
    current_version: 3,
    current_snapshot: { id: archivedId, name: 'Bơi buổi sáng', description: null, start_date: '2026-09-16', target_days: 3, row_version: 3, archived_on: null },
  }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(problemResponse(conflict)))
  expect((await set())?.problem).toEqual(conflict)

  const archived = { code: 'challenge_archived', message: 'The challenge is archived and cannot be changed.', archived_on: '2026-09-23' }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(problemResponse(archived)))
  expect((await set())?.problem).toEqual(archived)

  for (const [code, status] of [['stale_data_epoch', 409], ['idempotency_key_reused', 409], ['write_fence_active', 423]] as const) {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(problemResponse({ code, message: code }, status)))
    const error = await set()
    expect(error?.status).toBe(status)
    expect(error?.problem).toEqual({ code, message: code })
  }

  const validation = { message: 'Validation failed', errors: { target_days: ['The target days field must not be greater than 7.'] } }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(validation), { status: 422 })))
  const invalid = await set()
  expect(invalid?.status).toBe(422)
  expect(invalid?.validation).toEqual(validation)
})

const completionRange = {
  timezone: 'Asia/Ho_Chi_Minh',
  from: '2026-11-30',
  to: '2027-01-11',
  items: [
    { local_date: '2026-12-01', challenge_id: 'd9b9b5a8-2026-4444-9999-000000000002', challenge_name: 'Bơi' },
    { local_date: '2026-12-01', challenge_id: 'd9b9b5a8-2026-4444-9999-000000000001', challenge_name: 'Đọc sách' },
    { local_date: '2026-12-05', challenge_id: 'd9b9b5a8-2026-4444-9999-000000000001', challenge_name: 'Đọc sách' },
  ],
}

test('getCompletionsInRange sends from and to and returns the Done items in order', async () => {
  const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(completionRange), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  }))
  vi.stubGlobal('fetch', fetchSpy)

  const result = await getCompletionsInRange('2026-11-30', '2027-01-11')

  expect(result).toEqual(completionRange)
  expect(result.items.map(item => item.challenge_name)).toEqual(['Bơi', 'Đọc sách', 'Đọc sách'])
  expect(fetchSpy).toHaveBeenCalledTimes(1)
  const [url, init] = fetchSpy.mock.calls[0]!
  const requested = new URL(String(url), 'http://localhost')
  expect(requested.pathname).toBe('/api/v1/challenge-completions')
  expect(Object.fromEntries(requested.searchParams)).toEqual({ from: '2026-11-30', to: '2027-01-11' })
  expect(init).toEqual(expect.objectContaining({ credentials: 'same-origin' }))
  expect(init?.method).toBeUndefined()
})

test('getCompletionsInRange returns an empty span as no items', async () => {
  const empty = { ...completionRange, items: [] }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(empty), { status: 200 })))

  expect((await getCompletionsInRange('2026-11-30', '2027-01-11')).items).toEqual([])
})

test('completion range query keys sit under the ["challenges"] prefix that polling and completion acknowledgements refresh', () => {
  const key = completionRangeQueryKey('2026-11-30', '2027-01-11')

  expect(key).toEqual(['challenges', 'completions', '2026-11-30', '2027-01-11'])
  expect(key[0]).toBe('challenges')
  expect(completionRangeQueryKey('2026-12-28', '2027-02-08')).not.toEqual(key)
})

test('getCompletionsInRange surfaces a field problem on from or to', async () => {
  const validation = { message: 'Validation failed', errors: { to: ['Mỗi lần xem tối đa 42 ngày.'] } }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(validation), { status: 422 })))

  const error = await getCompletionsInRange('2026-11-30', '2027-01-12').then(() => null, (reason: ChallengeApiError) => reason)

  expect(error).toBeInstanceOf(ChallengeApiError)
  expect(error?.status).toBe(422)
  expect(error?.validation).toEqual(validation)
})

test('getCompletionsInRange does not trust a span that does not match the contract', async () => {
  const item = completionRange.items[0]!
  for (const payload of [
    { from: completionRange.from, to: completionRange.to, items: [] },
    { ...completionRange, items: [{ ...item, is_done: true }] },
    { ...completionRange, items: [{ ...item, challenge_name: '' }] },
    { ...completionRange, items: [{ ...item, local_date: '2026-12-01T00:00' }] },
    { ...completionRange, items: [{ ...item, local_date: '2027-01-11' }] },
    { ...completionRange, items: [{ ...item, local_date: '2026-11-29' }] },
    { ...completionRange, items: [completionRange.items[2], item] },
    { ...completionRange, from: '2026-12-01' },
    { ...completionRange, items: null },
  ]) {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 })))
    const error = await getCompletionsInRange('2026-11-30', '2027-01-11').then(() => null, (reason: ChallengeApiError) => reason)
    expect(error).toBeInstanceOf(ChallengeApiError)
  }
})

test('getCompletionsInRange exposes an unauthenticated session as an error, never an empty list', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ message: 'Unauthenticated.' }), { status: 401 })))

  const error = await getCompletionsInRange('2026-11-30', '2027-01-11').then(() => null, (reason: ChallengeApiError) => reason)

  expect(error?.status).toBe(401)
  expect(error?.message).toBe('Unauthenticated.')
})

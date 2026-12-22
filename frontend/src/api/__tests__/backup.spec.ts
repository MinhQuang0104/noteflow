import { afterEach, describe, expect, test, vi } from 'vitest'

import {
  BACKUP_IMPORT_MAX_BYTES,
  BackupExportError,
  BackupPreflightError,
  exportBackup,
  preflightBackup,
} from '../backup'

afterEach(() => {
  vi.unstubAllGlobals()
})

function backupFile(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: 'noteflow-backup',
    schema_version: 1,
    exported_at: '2026-12-21T17:30:00Z',
    timezone: 'Asia/Ho_Chi_Minh',
    counts: {
      notebooks: 1,
      notes: 0,
      challenges: 0,
      challenge_target_periods: 0,
      challenge_daily_records: 0,
      events: 0,
    },
    payload_sha256: 'a'.repeat(64),
    data: {
      notebooks: [
        {
          id: '0b7c2f1e-1111-4222-8333-444455556666',
          name: 'Ghi chú nhanh',
          is_default: true,
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
        },
      ],
      notes: [],
      challenges: [],
      challenge_target_periods: [],
      challenge_daily_records: [],
      events: [],
    },
    ...overrides,
  }
}

function stubFetch(response: Response | Promise<Response>) {
  const fetchSpy = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(response))
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

function okResponse(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': 'attachment; filename="noteflow-backup-2026-12-22.json"',
    },
  })
}

async function expectRejection(reason: string): Promise<BackupExportError> {
  const error = await exportBackup().then(
    () => {
      throw new Error('Expected the export to reject without a file.')
    },
    (rejection: unknown) => rejection,
  )
  expect(error).toBeInstanceOf(BackupExportError)
  expect((error as BackupExportError).reason).toBe(reason)
  return error as BackupExportError
}

describe('exportBackup', () => {
  test('returns the exact bytes as a file only for a complete noteflow-backup schema 1 response', async () => {
    const body = JSON.stringify(backupFile())
    const fetchSpy = stubFetch(okResponse(body))

    const exported = await exportBackup()

    expect(fetchSpy).toHaveBeenCalledWith('/api/v1/backup/export', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    })
    expect(exported.fileName).toBe('noteflow-backup-2026-12-22.json')
    expect(exported.exportedAt).toBe('2026-12-21T17:30:00Z')
    expect(exported.counts.notebooks).toBe(1)
    expect(exported.file.type).toBe('application/json')
    expect(await exported.file.text()).toBe(body)
  })

  test('rejects a backup_export_failed problem without a file', async () => {
    stubFetch(
      new Response(JSON.stringify({ code: 'backup_export_failed', message: 'Không tạo được bản sao lưu.' }), {
        status: 500,
        headers: { 'Content-Type': 'application/problem+json' },
      }),
    )

    const error = await expectRejection('backup_export_failed')
    expect(error.status).toBe(500)
    expect(error.message).toContain('thử lại')
  })

  test('rejects a guest session as unauthenticated', async () => {
    stubFetch(new Response(JSON.stringify({ message: 'Unauthenticated.' }), { status: 401 }))

    const error = await expectRejection('unauthenticated')
    expect(error.status).toBe(401)
  })

  test('rejects a truncated body without a file', async () => {
    const body = JSON.stringify(backupFile())
    stubFetch(okResponse(body.slice(0, Math.floor(body.length / 2))))

    const error = await expectRejection('invalid_response')
    expect(error.status).toBe(200)
  })

  test('rejects an unparsable body without a file', async () => {
    stubFetch(okResponse('<html>Bad gateway</html>'))

    const error = await expectRejection('invalid_response')
    expect(error.message).toContain('thử lại')
  })

  test('rejects a body whose stream breaks before it is complete', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"format":"noteflow-backup",'))
        controller.error(new TypeError('network error'))
      },
    })
    stubFetch(new Response(stream, { status: 200 }))

    const error = await expectRejection('network')
    expect(error.status).toBe(200)
  })

  test('rejects a network failure before any response', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch')))

    const error = await expectRejection('network')
    expect(error.status).toBeNull()
  })

  test.each([
    ['a wrong format marker', { format: 'other-backup' }],
    ['a missing format marker', { format: undefined }],
    ['schema_version 2', { schema_version: 2 }],
    ['schema_version as text', { schema_version: '1' }],
    ['a count that does not match its records', { counts: { ...(backupFile().counts as object), notebooks: 2 } }],
    ['a malformed digest', { payload_sha256: 'not-a-digest' }],
    ['missing data', { data: undefined }],
  ])('rejects %s without a file', async (_label, overrides) => {
    stubFetch(okResponse(JSON.stringify(backupFile(overrides))))

    const error = await expectRejection('invalid_response')
    expect(error.message).toContain('không đúng định dạng')
  })

  test('rejects a JSON body that is not an object', async () => {
    stubFetch(okResponse('[]'))

    const error = await expectRejection('invalid_response')
    expect(error.message).toContain('không đúng định dạng')
  })
})

function preflightSummary(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    exported_at: '2026-12-21T17:30:00Z',
    timezone: 'Asia/Ho_Chi_Minh',
    counts: {
      notebooks: 2,
      notes: 5,
      challenges: 1,
      challenge_target_periods: 1,
      challenge_daily_records: 3,
      events: 4,
    },
    done_days: 2,
    journals: 1,
    fingerprint: 'b'.repeat(64),
    ...overrides,
  }
}

function jsonResponse(body: unknown, status: number, contentType = 'application/json'): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': contentType } })
}

async function expectPreflightRejection(file: Blob, reason: string): Promise<BackupPreflightError> {
  const error = await preflightBackup(file).then(
    () => {
      throw new Error('Expected the preflight to reject without a summary.')
    },
    (rejection: unknown) => rejection,
  )
  expect(error).toBeInstanceOf(BackupPreflightError)
  expect((error as BackupPreflightError).reason).toBe(reason)
  return error as BackupPreflightError
}

describe('preflightBackup', () => {
  const fileText = JSON.stringify(backupFile(), null, 2) + '\n'

  test('sends the file bytes unchanged and returns the summary and fingerprint', async () => {
    document.cookie = 'XSRF-TOKEN=token%3Dvalue'
    const file = new File([fileText], 'noteflow-backup-2026-12-22.json', { type: 'application/json' })
    const fetchSpy = stubFetch(jsonResponse(preflightSummary(), 200))

    const summary = await preflightBackup(file)

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0]!
    expect(url).toBe('/api/v1/backup/imports/preflight')
    expect(init?.method).toBe('POST')
    expect(init?.credentials).toBe('same-origin')
    expect(init?.headers).toEqual({
      Accept: 'application/json, application/problem+json',
      'Content-Type': 'application/json',
      'X-XSRF-TOKEN': 'token=value',
    })
    // The body is the chosen file itself, so its bytes (and the fingerprint) are unchanged.
    expect(init?.body).toBe(file)
    expect(init?.body).toBeInstanceOf(Blob)
    expect(await (init!.body as Blob).text()).toBe(fileText)

    expect(summary).toEqual(preflightSummary())
    expect(summary.fingerprint).toBe('b'.repeat(64))
    expect(summary.counts.notes).toBe(5)
    expect(summary.done_days).toBe(2)
    expect(summary.journals).toBe(1)
    document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT'
  })

  test('rejects a file over 5 MB before upload', async () => {
    const fetchSpy = stubFetch(jsonResponse(preflightSummary(), 200))
    const file = new Blob([new Uint8Array(BACKUP_IMPORT_MAX_BYTES + 1)], { type: 'application/json' })

    const error = await expectPreflightRejection(file, 'backup_too_large')

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(error.status).toBeNull()
    expect(error.message).toContain('5 MB')
  })

  test('uploads a file of exactly 5 MB', async () => {
    const fetchSpy = stubFetch(jsonResponse(preflightSummary(), 200))
    const file = new Blob([new Uint8Array(BACKUP_IMPORT_MAX_BYTES)], { type: 'application/json' })

    await preflightBackup(file)

    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  test('surfaces backup_invalid with the server reason, JSON path and message', async () => {
    stubFetch(
      jsonResponse(
        {
          code: 'backup_invalid',
          reason: 'invalid_record',
          path: '$.data.notes[2].notebook_id',
          message: 'Bản sao lưu có dữ liệu không hợp lệ tại $.data.notes[2].notebook_id. Dữ liệu hiện tại không thay đổi.',
        },
        422,
        'application/problem+json',
      ),
    )

    const error = await expectPreflightRejection(new Blob([fileText]), 'backup_invalid')

    expect(error.status).toBe(422)
    expect(error.invalidReason).toBe('invalid_record')
    expect(error.path).toBe('$.data.notes[2].notebook_id')
    expect(error.message).toContain('$.data.notes[2].notebook_id')
  })

  test.each(['unreadable', 'not_a_backup', 'unsupported_version', 'incomplete', 'hash_mismatch', 'count_mismatch'])(
    'surfaces the %s reason of a backup_invalid problem',
    async (reason) => {
      stubFetch(jsonResponse({ code: 'backup_invalid', reason, path: '$', message: `Lý do ${reason}` }, 422, 'application/problem+json'))

      const error = await expectPreflightRejection(new Blob([fileText]), 'backup_invalid')

      expect(error.invalidReason).toBe(reason)
      expect(error.message).toBe(`Lý do ${reason}`)
    },
  )

  test('keeps backup_invalid without a reason when the 422 body is outside the contract', async () => {
    stubFetch(jsonResponse({ code: 'backup_invalid', reason: 'something_new', path: '$', message: 'x' }, 422))

    const error = await expectPreflightRejection(new Blob([fileText]), 'backup_invalid')

    expect(error.invalidReason).toBeNull()
    expect(error.path).toBeNull()
    expect(error.message).toContain('không thay đổi')
  })

  test('surfaces backup_too_large from the server, including an nginx page without JSON', async () => {
    stubFetch(jsonResponse({ code: 'backup_too_large', message: 'Quá lớn', max_bytes: BACKUP_IMPORT_MAX_BYTES }, 413, 'application/problem+json'))
    const fromApi = await expectPreflightRejection(new Blob([fileText]), 'backup_too_large')
    expect(fromApi.status).toBe(413)
    expect(fromApi.message).toContain('5 MB')

    stubFetch(new Response('<html>413 Request Entity Too Large</html>', { status: 413 }))
    const fromProxy = await expectPreflightRejection(new Blob([fileText]), 'backup_too_large')
    expect(fromProxy.status).toBe(413)
  })

  test.each([
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [415, 'unsupported_media_type'],
    [419, 'csrf_expired'],
    [500, 'failed'],
  ])('maps status %i to %s', async (status, reason) => {
    stubFetch(jsonResponse({ message: 'x' }, status))

    const error = await expectPreflightRejection(new Blob([fileText]), reason)

    expect(error.status).toBe(status)
  })

  test('rejects a network failure before any response', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch')))

    const error = await expectPreflightRejection(new Blob([fileText]), 'network')

    expect(error.status).toBeNull()
  })

  test.each([
    ['an unparsable body', '<html>Bad gateway</html>'],
    ['a missing fingerprint', JSON.stringify(preflightSummary({ fingerprint: undefined }))],
    ['a malformed fingerprint', JSON.stringify(preflightSummary({ fingerprint: 'ABC' }))],
    ['schema_version 2', JSON.stringify(preflightSummary({ schema_version: 2 }))],
    ['a negative count', JSON.stringify(preflightSummary({ done_days: -1 }))],
    ['a missing collection count', JSON.stringify(preflightSummary({ counts: { notebooks: 1 } }))],
  ])('rejects %s in a 200 answer as invalid_response', async (_label, body) => {
    stubFetch(new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } }))

    const error = await expectPreflightRejection(new Blob([fileText]), 'invalid_response')

    expect(error.status).toBe(200)
  })
})

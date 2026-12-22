import { afterEach, describe, expect, test, vi } from 'vitest'

import { BackupExportError, exportBackup } from '../backup'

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

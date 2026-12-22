import type { components } from './schema.generated'

export type BackupFile = components['schemas']['BackupFile']
export type BackupExportProblemDetails = components['schemas']['BackupExportProblemDetails']
export type BackupPreflightSummary = components['schemas']['BackupPreflightSummary']
export type BackupInvalidProblemDetails = components['schemas']['BackupInvalidProblemDetails']
export type BackupInvalidReason = BackupInvalidProblemDetails['reason']

export const BACKUP_FORMAT = 'noteflow-backup'
export const BACKUP_SCHEMA_VERSION = 1
/** The largest backup file the import accepts (5 MB, as the API enforces). */
export const BACKUP_IMPORT_MAX_BYTES = 5 * 1024 * 1024

/** Why an export handed over no file. */
export type BackupExportFailure =
  | 'backup_export_failed'
  | 'unauthenticated'
  | 'forbidden'
  | 'invalid_response'
  | 'network'

export class BackupExportError extends Error {
  constructor(
    message: string,
    readonly reason: BackupExportFailure,
    readonly status: number | null,
  ) {
    super(message)
    this.name = 'BackupExportError'
  }
}

/** A complete backup ready to be saved: the exact bytes the server sent. */
export interface ExportedBackup {
  fileName: string
  file: Blob
  exportedAt: string
  counts: BackupFile['counts']
}

const fileNamePattern = /filename="(noteflow-backup-\d{4}-\d{2}-\d{2}\.json)"/
const sha256Pattern = /^[0-9a-f]{64}$/
const collections = [
  'notebooks',
  'notes',
  'challenges',
  'challenge_target_periods',
  'challenge_daily_records',
  'events',
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The checks a client can make without the restore validator: the format
 * marker, schema version 1, a digest and every collection with its count.
 * Anything else means the body is not a backup this client may hand over.
 */
function isBackupFile(value: unknown): value is BackupFile {
  if (!isRecord(value)) return false
  if (value.format !== BACKUP_FORMAT || value.schema_version !== BACKUP_SCHEMA_VERSION) return false
  if (typeof value.exported_at !== 'string' || Number.isNaN(Date.parse(value.exported_at))) return false
  if (typeof value.timezone !== 'string' || value.timezone === '') return false
  if (typeof value.payload_sha256 !== 'string' || !sha256Pattern.test(value.payload_sha256)) return false

  const { counts, data } = value
  if (!isRecord(counts) || !isRecord(data)) return false

  return collections.every((name) => {
    const records = data[name]
    return Array.isArray(records) && counts[name] === records.length
  })
}

function failureFor(status: number): BackupExportError {
  if (status === 401) {
    return new BackupExportError('Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại rồi xuất bản sao lưu.', 'unauthenticated', status)
  }
  if (status === 403) {
    return new BackupExportError('Tài khoản này không được xuất bản sao lưu.', 'forbidden', status)
  }

  return new BackupExportError('Không tạo được bản sao lưu. Chưa có tệp nào được tạo, hãy thử lại.', 'backup_export_failed', status)
}

/**
 * Downloads the backup file. A file is returned only after the whole body
 * arrived, parsed as JSON and carries format "noteflow-backup" and
 * schema_version 1; a problem response, a network failure, a truncated or
 * unparsable body or a wrong marker rejects with a BackupExportError and
 * returns no file.
 */
export async function exportBackup(): Promise<ExportedBackup> {
  let response: Response
  let text: string
  try {
    response = await fetch('/api/v1/backup/export', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    })
  } catch {
    throw new BackupExportError('Mất kết nối khi xuất bản sao lưu. Chưa có tệp nào được tạo, hãy thử lại.', 'network', null)
  }

  if (!response.ok) {
    throw failureFor(response.status)
  }

  try {
    text = await response.text()
  } catch {
    throw new BackupExportError('Bản sao lưu tải về bị gián đoạn. Chưa có tệp nào được tạo, hãy thử lại.', 'network', response.status)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new BackupExportError('Bản sao lưu nhận được không đầy đủ. Chưa có tệp nào được tạo, hãy thử lại.', 'invalid_response', response.status)
  }

  if (!isBackupFile(parsed)) {
    throw new BackupExportError('Bản sao lưu nhận được không đúng định dạng. Chưa có tệp nào được tạo, hãy thử lại.', 'invalid_response', response.status)
  }

  const disposition = response.headers.get('Content-Disposition') ?? ''
  // The server names the file with the account-local date; the UTC date of
  // exported_at could be another day, so the fallback carries no date.
  const fileName = fileNamePattern.exec(disposition)?.[1] ?? 'noteflow-backup.json'

  return {
    fileName,
    file: new Blob([text], { type: 'application/json' }),
    exportedAt: parsed.exported_at,
    counts: parsed.counts,
  }
}

/** Why a preflight returned no summary. Every reason means live data is unchanged. */
export type BackupPreflightFailure =
  | 'backup_invalid'
  | 'backup_too_large'
  | 'unsupported_media_type'
  | 'unauthenticated'
  | 'forbidden'
  | 'csrf_expired'
  | 'invalid_response'
  | 'network'
  | 'failed'

export class BackupPreflightError extends Error {
  constructor(
    message: string,
    readonly reason: BackupPreflightFailure,
    readonly status: number | null,
    /** For backup_invalid: the server's reason code and the JSON path it names. */
    readonly invalidReason: BackupInvalidReason | null = null,
    readonly path: string | null = null,
  ) {
    super(message)
    this.name = 'BackupPreflightError'
  }
}

const invalidReasons: readonly BackupInvalidReason[] = [
  'unreadable',
  'not_a_backup',
  'unsupported_version',
  'incomplete',
  'hash_mismatch',
  'count_mismatch',
  'invalid_record',
]
const unchanged = 'Dữ liệu hiện tại không thay đổi.'
const tooLargeMessage = `Tệp sao lưu lớn hơn 5 MB nên không thể kiểm tra. ${unchanged}`

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isPreflightSummary(value: unknown): value is BackupPreflightSummary {
  if (!isRecord(value)) return false
  if (value.schema_version !== BACKUP_SCHEMA_VERSION) return false
  if (typeof value.exported_at !== 'string' || Number.isNaN(Date.parse(value.exported_at))) return false
  if (typeof value.timezone !== 'string' || value.timezone === '') return false
  if (typeof value.fingerprint !== 'string' || !sha256Pattern.test(value.fingerprint)) return false
  if (!isCount(value.done_days) || !isCount(value.journals)) return false

  const { counts } = value
  return isRecord(counts) && collections.every((name) => isCount(counts[name]))
}

function isInvalidProblem(value: unknown): value is BackupInvalidProblemDetails {
  return (
    isRecord(value) &&
    value.code === 'backup_invalid' &&
    typeof value.message === 'string' &&
    typeof value.reason === 'string' &&
    (invalidReasons as readonly string[]).includes(value.reason) &&
    typeof value.path === 'string'
  )
}

function preflightFailureFor(status: number, body: unknown): BackupPreflightError {
  if (status === 422 && isInvalidProblem(body)) {
    return new BackupPreflightError(body.message, 'backup_invalid', status, body.reason, body.path)
  }
  if (status === 422) {
    return new BackupPreflightError(`Bản sao lưu không hợp lệ. ${unchanged}`, 'backup_invalid', status)
  }
  if (status === 413) {
    return new BackupPreflightError(tooLargeMessage, 'backup_too_large', status)
  }
  if (status === 415) {
    return new BackupPreflightError(`Tệp sao lưu phải được gửi dưới dạng JSON. ${unchanged}`, 'unsupported_media_type', status)
  }
  if (status === 401) {
    return new BackupPreflightError('Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại rồi chọn lại tệp.', 'unauthenticated', status)
  }
  if (status === 403) {
    return new BackupPreflightError('Tài khoản này không được nhập bản sao lưu.', 'forbidden', status)
  }
  if (status === 419) {
    return new BackupPreflightError('Phiên bảo mật đã hết hạn. Hãy tải lại trang rồi chọn lại tệp.', 'csrf_expired', status)
  }

  return new BackupPreflightError(`Không kiểm tra được bản sao lưu, hãy thử lại. ${unchanged}`, 'failed', status)
}

function xsrfToken(): string | null {
  const encodedToken = document.cookie
    .split('; ')
    .find((cookie) => cookie.startsWith('XSRF-TOKEN='))
    ?.slice('XSRF-TOKEN='.length)

  return encodedToken ? decodeURIComponent(encodedToken) : null
}

/**
 * Checks a chosen backup file before an import is confirmed. A file over
 * 5 MB is rejected here without being sent; otherwise the file bytes are sent
 * unchanged and the server's summary and fingerprint are returned. Any
 * problem, network failure or answer outside the contract rejects with a
 * BackupPreflightError; preflight never changes data, so nothing needs undoing.
 */
export async function preflightBackup(file: Blob): Promise<BackupPreflightSummary> {
  if (file.size > BACKUP_IMPORT_MAX_BYTES) {
    throw new BackupPreflightError(tooLargeMessage, 'backup_too_large', null)
  }

  const headers: Record<string, string> = {
    Accept: 'application/json, application/problem+json',
    'Content-Type': 'application/json',
  }
  const token = xsrfToken()
  if (token) headers['X-XSRF-TOKEN'] = token

  let response: Response
  try {
    response = await fetch('/api/v1/backup/imports/preflight', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: file,
    })
  } catch {
    throw new BackupPreflightError(`Mất kết nối khi kiểm tra bản sao lưu, hãy thử lại. ${unchanged}`, 'network', null)
  }

  let body: unknown
  try {
    body = await response.json()
  } catch {
    body = undefined
  }

  if (!response.ok) {
    throw preflightFailureFor(response.status, body)
  }
  if (!isPreflightSummary(body)) {
    throw new BackupPreflightError(`Phản hồi kiểm tra bản sao lưu không khớp hợp đồng API. ${unchanged}`, 'invalid_response', response.status)
  }

  return body
}

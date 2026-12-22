import type { components } from './schema.generated'

export type BackupFile = components['schemas']['BackupFile']
export type BackupExportProblemDetails = components['schemas']['BackupExportProblemDetails']

export const BACKUP_FORMAT = 'noteflow-backup'
export const BACKUP_SCHEMA_VERSION = 1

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

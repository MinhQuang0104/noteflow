/** The outcome of the write is not known: it is neither reported as done nor as not done. */
export const UNKNOWN_OUTCOME_MESSAGE =
  'Chưa xác định được kết quả: thay đổi có thể đã được lưu hoặc chưa. Hãy kiểm tra kết nối rồi thử lại.'

/** Texts of the caller for the resource it writes; everything else keeps the shared text. */
export interface ApiErrorTexts {
  readonly notFound?: string
  readonly conflict?: string
  readonly invalid?: string
  readonly unknown?: string
}

export const CHALLENGE_ERROR_TEXTS: ApiErrorTexts = {
  notFound: 'Challenge này không còn tồn tại. Hãy tải lại danh sách.',
  conflict: 'Challenge đã thay đổi ở nơi khác. Hãy tải lại rồi thử lại.',
}

const CODE_MESSAGES: Readonly<Record<string, string>> = {
  stale_data_epoch: 'Dữ liệu tài khoản vừa được thay thế bằng bản khôi phục. Hãy tải lại trước khi tiếp tục.',
  write_fence_active: 'Tài khoản đang tạm khóa ghi. Hãy thử lại sau ít phút.',
  idempotency_key_reused: 'Yêu cầu này không khớp với lần gửi trước. Tải lại trang rồi thử lại.',
  challenge_archived: 'Challenge đã được lưu trữ nên không thể thay đổi.',
  after_archive: 'Không thể ghi nhận ngày nằm sau ngày lưu trữ challenge.',
  notebook_is_default: 'Không thể xóa cuốn vở mặc định.',
  notebook_not_empty: 'Không thể xóa cuốn vở còn chứa ghi chú.',
  note_empty: 'Ghi chú trống không được lưu.',
}

function statusOf(error: unknown): number | null {
  return typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number'
    ? error.status
    : null
}

function codeOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('problem' in error)) return null
  const problem = error.problem
  return typeof problem === 'object' && problem !== null && 'code' in problem && typeof problem.code === 'string'
    ? problem.code
    : null
}

/**
 * True when the server may have applied the write although no usable answer
 * arrived: a network failure, a timeout, a server error or an acknowledgement
 * that could not be read. Any other 4xx is a refusal.
 */
export function isUnknownOutcome(error: unknown): boolean {
  const status = statusOf(error)
  return status === null || status < 400 || status === 408 || status >= 500
}

/**
 * True when the refusal of a repeated command also settles its earlier try: the
 * server answers an applied command with its stored result before it checks the
 * resource, the version or the input. A refusal before that point (session, rate
 * limit, write fence, data epoch) says nothing about the earlier try.
 */
export function settlesEarlierTry(error: unknown): boolean {
  const status = statusOf(error)
  if (status === 409) {
    const code = codeOf(error)
    return code !== 'write_fence_active' && code !== 'stale_data_epoch'
  }
  return status === 404 || status === 422
}

/**
 * The text for a refusal that says nothing about an earlier try without an answer: first that
 * its outcome is unknown, then the reason, without the claim of a held write that nothing was saved.
 */
export function unknownEarlierTry(unknown: string, reason: string): string {
  return `${unknown} ${reason.replace(' và chưa được lưu.', '.')}`
}

/** The Vietnamese text for a failed write, from its status and problem code; the server's own text is never shown. */
export function apiErrorMessage(error: unknown, texts: ApiErrorTexts = {}): string {
  if (isUnknownOutcome(error)) return texts.unknown ?? UNKNOWN_OUTCOME_MESSAGE
  const code = codeOf(error)
  if (code !== null && Object.prototype.hasOwnProperty.call(CODE_MESSAGES, code)) return CODE_MESSAGES[code]!

  switch (statusOf(error)) {
    case 401:
    case 403:
      return 'Phiên làm việc không còn hợp lệ. Hãy đăng nhập lại.'
    case 404:
      return texts.notFound ?? 'Dữ liệu này không còn tồn tại. Hãy tải lại.'
    case 409:
      return texts.conflict ?? 'Dữ liệu đã thay đổi ở nơi khác. Hãy tải lại rồi thử lại.'
    case 419:
      return 'Phiên bảo mật đã hết hạn. Hãy thử lại.'
    case 422:
      return texts.invalid ?? 'Dữ liệu không hợp lệ. Hãy kiểm tra lại.'
    case 423:
      return CODE_MESSAGES.write_fence_active!
    case 429:
      return 'Quá nhiều yêu cầu. Hãy chờ một lát rồi thử lại.'
    default:
      return 'Yêu cầu không được chấp nhận. Hãy tải lại rồi thử lại.'
  }
}

/** The first reason of a refused field; an English one is replaced by the text of the caller. */
export function fieldErrorMessage(messages: readonly string[] | undefined, fallback: string): string {
  const first = messages?.[0]
  return first !== undefined && /[À-ỹ]/.test(first) ? first : fallback
}

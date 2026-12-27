import { describe, expect, it } from 'vitest'

import { ChallengeApiError } from '../challenges'
import {
  apiErrorMessage,
  fieldErrorMessage,
  isUnknownOutcome,
  settlesEarlierTry,
  UNKNOWN_OUTCOME_MESSAGE,
} from '../errorMessage'
import { EventApiError } from '../events'
import { NotebookApiError } from '../notebooks'
import { NoteApiError } from '../notes'

const SERVER_TEXT = 'The resource was refused by the server (locked_for_import).'

describe('Story 7.16 AC-1: apiErrorMessage', () => {
  it.each([
    ['a network failure', new TypeError('Failed to fetch'), 'Chưa xác định được kết quả'],
    ['401', new NoteApiError(SERVER_TEXT, 401), 'đăng nhập lại'],
    ['403', new NoteApiError(SERVER_TEXT, 403), 'đăng nhập lại'],
    ['404', new NotebookApiError(SERVER_TEXT, 404), 'không còn tồn tại'],
    ['408', new NotebookApiError(SERVER_TEXT, 408), 'Chưa xác định được kết quả'],
    ['409', new ChallengeApiError(SERVER_TEXT, 409), 'đã thay đổi ở nơi khác'],
    ['419', new EventApiError(SERVER_TEXT, 419), 'Phiên bảo mật đã hết hạn'],
    ['422', new EventApiError(SERVER_TEXT, 422), 'không hợp lệ'],
    ['423', new ChallengeApiError(SERVER_TEXT, 423), 'tạm khóa ghi'],
    ['429', new ChallengeApiError(SERVER_TEXT, 429), 'Quá nhiều yêu cầu'],
    ['another refusal', new ChallengeApiError(SERVER_TEXT, 400), 'không được chấp nhận'],
    ['500', new ChallengeApiError(SERVER_TEXT, 500), 'Chưa xác định được kết quả'],
    ['503', new NoteApiError(SERVER_TEXT, 503), 'Chưa xác định được kết quả'],
    ['an unreadable acknowledgement', new ChallengeApiError(SERVER_TEXT, 200), 'Chưa xác định được kết quả'],
  ])('says in Vietnamese what %s means and never shows the server text', (_label, error, expected) => {
    const text = apiErrorMessage(error)
    expect(text).toContain(expected)
    expect(text).not.toContain('server')
    expect(text).not.toContain('locked_for_import')
    expect(text).not.toMatch(/\d{3}/)
  })

  it.each([
    ['stale_data_epoch', 409, 'vừa được thay thế'],
    ['write_fence_active', 409, 'tạm khóa ghi'],
    ['idempotency_key_reused', 409, 'Tải lại'],
    ['challenge_archived', 409, 'đã được lưu trữ'],
    ['after_archive', 409, 'sau ngày lưu trữ'],
    ['notebook_is_default', 409, 'Không thể xóa cuốn vở mặc định.'],
    ['notebook_not_empty', 409, 'Không thể xóa cuốn vở còn chứa ghi chú.'],
    ['note_empty', 422, 'Ghi chú trống'],
  ])('names the reason of the problem code %s', (code, status, expected) => {
    const text = apiErrorMessage({ status, problem: { code, message: SERVER_TEXT } })
    expect(text).toContain(expected)
    expect(text).not.toContain(SERVER_TEXT)
    expect(text).not.toContain(code)
  })

  it('takes the text of the caller for the resource it is about', () => {
    const texts = { notFound: 'Cuốn vở không còn.', conflict: 'Cuốn vở đã đổi.' }
    expect(apiErrorMessage(new NotebookApiError(SERVER_TEXT, 404), texts)).toBe('Cuốn vở không còn.')
    expect(apiErrorMessage(new NotebookApiError(SERVER_TEXT, 409), texts)).toBe('Cuốn vở đã đổi.')
    expect(apiErrorMessage(new TypeError('x'), texts)).toBe(UNKNOWN_OUTCOME_MESSAGE)
  })
})

describe('isUnknownOutcome', () => {
  it.each([
    [new TypeError('Failed to fetch'), true],
    [new EventApiError('x', 200), true],
    [new EventApiError('x', 408), true],
    [new EventApiError('x', 500), true],
    [new EventApiError('x', 401), false],
    [new EventApiError('x', 404), false],
    [new EventApiError('x', 429), false],
  ])('%s: %s', (error, expected) => {
    expect(isUnknownOutcome(error)).toBe(expected)
  })
})

describe('settlesEarlierTry', () => {
  it.each([
    [404, undefined, true],
    [422, undefined, true],
    [409, 'version_conflict', true],
    [409, 'idempotency_key_reused', true],
    // Checked before the server looks for the stored result of the command.
    [409, 'stale_data_epoch', false],
    [409, 'write_fence_active', false],
    [423, 'write_fence_active', false],
    [401, undefined, false],
    [419, undefined, false],
    [429, undefined, false],
    [500, undefined, false],
  ])('a repeat answered with %i %s: %s', (status, code, expected) => {
    expect(settlesEarlierTry({ status, problem: code ? { code, message: SERVER_TEXT } : undefined })).toBe(expected)
  })
})

describe('fieldErrorMessage', () => {
  it('keeps a Vietnamese reason and replaces an English one', () => {
    expect(fieldErrorMessage(['Tiêu đề tối đa 255 ký tự.'], 'Tiêu đề không hợp lệ.')).toBe('Tiêu đề tối đa 255 ký tự.')
    expect(fieldErrorMessage(['The title field is required.'], 'Tiêu đề không hợp lệ.')).toBe('Tiêu đề không hợp lệ.')
    expect(fieldErrorMessage([], 'Tiêu đề không hợp lệ.')).toBe('Tiêu đề không hợp lệ.')
    expect(fieldErrorMessage(undefined, 'Tiêu đề không hợp lệ.')).toBe('Tiêu đề không hợp lệ.')
  })
})

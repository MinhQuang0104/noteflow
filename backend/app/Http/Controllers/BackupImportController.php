<?php

namespace App\Http\Controllers;

use App\Modules\Backup\Application\PreflightBackupQuery;
use App\Modules\Backup\Domain\Exceptions\InvalidBackupException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * POST /v1/backup/imports/preflight: checks an uploaded backup file and
 * returns its summary and fingerprint, or a problem with the reason. The body
 * is the file bytes as an application/json document of at most
 * config('backup.import_max_bytes'). Nothing is written, stored or logged; a
 * problem names at most the JSON path of the offending value, never a value
 * from the file.
 */
final class BackupImportController extends Controller
{
    public const INVALID_CODE = 'backup_invalid';

    public const TOO_LARGE_CODE = 'backup_too_large';

    public const UNSUPPORTED_MEDIA_TYPE_CODE = 'backup_unsupported_media_type';

    public const TOO_LARGE_MESSAGE = 'Tệp sao lưu lớn hơn 5 MB nên không thể kiểm tra. Dữ liệu hiện tại không thay đổi.';

    public const UNSUPPORTED_MEDIA_TYPE_MESSAGE = 'Tệp sao lưu phải được gửi dưới dạng JSON. Dữ liệu hiện tại không thay đổi.';

    /** @var array<string, string> The owner-facing message of every public reason. */
    public const INVALID_MESSAGES = [
        InvalidBackupException::PUBLIC_UNREADABLE => 'Không đọc được tệp: nội dung không phải JSON hợp lệ. Dữ liệu hiện tại không thay đổi.',
        InvalidBackupException::PUBLIC_NOT_A_BACKUP => 'Tệp này không phải bản sao lưu NoteFlow. Dữ liệu hiện tại không thay đổi.',
        InvalidBackupException::PUBLIC_UNSUPPORTED_VERSION => 'Phiên bản của bản sao lưu này chưa được hỗ trợ. Dữ liệu hiện tại không thay đổi.',
        InvalidBackupException::PUBLIC_INCOMPLETE => 'Bản sao lưu thiếu dữ liệu, có thể tệp đã bị cắt hoặc sửa. Dữ liệu hiện tại không thay đổi.',
        InvalidBackupException::PUBLIC_HASH_MISMATCH => 'Nội dung bản sao lưu đã bị thay đổi sau khi xuất (mã kiểm tra không khớp). Dữ liệu hiện tại không thay đổi.',
        InvalidBackupException::PUBLIC_COUNT_MISMATCH => 'Số bản ghi trong bản sao lưu không khớp với phần tóm tắt. Dữ liệu hiện tại không thay đổi.',
        InvalidBackupException::PUBLIC_INVALID_RECORD => 'Bản sao lưu có dữ liệu không hợp lệ tại %s. Dữ liệu hiện tại không thay đổi.',
    ];

    public function preflight(Request $request, PreflightBackupQuery $query): JsonResponse
    {
        $maxBytes = (int) config('backup.import_max_bytes');

        // A declared length over the limit is refused before the body is read.
        $declaredLength = $request->headers->get('Content-Length');
        if ($declaredLength !== null && ctype_digit($declaredLength) && (int) $declaredLength > $maxBytes) {
            return $this->tooLarge($maxBytes);
        }
        if (! self::isJsonBody($request)) {
            return self::problem(415, [
                'code' => self::UNSUPPORTED_MEDIA_TYPE_CODE,
                'message' => self::UNSUPPORTED_MEDIA_TYPE_MESSAGE,
            ]);
        }

        $bytes = $request->getContent();
        if (strlen($bytes) > $maxBytes) {
            return $this->tooLarge($maxBytes);
        }

        try {
            $summary = $query->execute($bytes);
        } catch (InvalidBackupException $exception) {
            $reason = $exception->publicReason();
            $path = $exception->publicPath();

            return self::problem(422, [
                'code' => self::INVALID_CODE,
                'message' => sprintf(self::INVALID_MESSAGES[$reason], $path),
                'reason' => $reason,
                'path' => $path,
            ]);
        }

        return response()->json($summary, 200, [], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    private function tooLarge(int $maxBytes): JsonResponse
    {
        return self::problem(413, [
            'code' => self::TOO_LARGE_CODE,
            'message' => self::TOO_LARGE_MESSAGE,
            'max_bytes' => $maxBytes,
        ]);
    }

    /** Only application/json (with optional parameters such as charset) carries a backup file. */
    private static function isJsonBody(Request $request): bool
    {
        $mediaType = strtolower(trim(explode(';', (string) $request->headers->get('Content-Type'), 2)[0]));

        return $mediaType === 'application/json';
    }

    /** @param  array<string, mixed>  $body */
    private static function problem(int $status, array $body): JsonResponse
    {
        return response()->json($body, $status, ['Content-Type' => 'application/problem+json'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }
}

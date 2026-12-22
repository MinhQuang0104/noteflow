<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Modules\Backup\Application\PreflightBackupQuery;
use App\Modules\Backup\Application\ReconcileImportOperation;
use App\Modules\Backup\Application\ReplaceDatasetUseCase;
use App\Modules\Backup\Application\StartRestoreUseCase;
use App\Modules\Backup\Domain\Exceptions\ImportRejectedException;
use App\Modules\Backup\Domain\Exceptions\InvalidBackupException;
use App\Modules\Backup\Domain\ImportOperation;
use DateTimeZone;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use LogicException;

/**
 * The backup import endpoints. POST /v1/backup/imports/preflight checks an
 * uploaded backup file and returns its summary and fingerprint, or a problem
 * with the reason; nothing is written or stored. POST /v1/backup/imports
 * restores a confirmed file and GET /v1/backup/imports/{operationId} reads
 * the durable result of a restore. Every body that carries a file is the file
 * bytes as an application/json document of at most
 * config('backup.import_max_bytes'). Nothing from a file is logged; a problem
 * names at most the JSON path of the offending value, never a value from the
 * file.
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

    public const FINGERPRINT_MISMATCH_CODE = 'backup_fingerprint_mismatch';

    public const NOT_FOUND_CODE = 'import_operation_not_found';

    /**
     * The problem of every refusal of the start step: HTTP status, public code
     * and owner-facing message. None of them carries a value from the request.
     *
     * @var array<string, array{0: int, 1: string, 2: string}>
     */
    public const REJECTIONS = [
        ImportRejectedException::IMPORT_IN_PROGRESS => [423, 'import_in_progress', 'Một lần khôi phục khác đang chạy. Dữ liệu hiện tại không thay đổi.'],
        ImportRejectedException::STALE_DATA_EPOCH => [409, 'stale_data_epoch', 'Dữ liệu đã thay đổi từ lúc kiểm tra bản sao lưu. Hãy tải lại trang rồi chọn lại tệp. Dữ liệu hiện tại không thay đổi.'],
        ImportRejectedException::FINGERPRINT_MISMATCH => [422, self::FINGERPRINT_MISMATCH_CODE, 'Tệp gửi lên khác với tệp đã kiểm tra. Hãy chọn và kiểm tra lại tệp. Dữ liệu hiện tại không thay đổi.'],
        ImportRejectedException::IDEMPOTENCY_KEY_REUSED => [409, 'idempotency_key_reused', 'Mã của lần khôi phục này đã được dùng cho một tệp khác. Dữ liệu hiện tại không thay đổi.'],
    ];

    public const NOT_FOUND_MESSAGE = 'Không tìm thấy lần khôi phục này.';

    private const UUID_PATTERN = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/';

    /** The only query parameters of the import request; the body is the file. */
    private const IMPORT_PARAMETERS = ['operation_id', 'data_epoch', 'fingerprint'];

    public function preflight(Request $request, PreflightBackupQuery $query): JsonResponse
    {
        $bytes = $this->readFile($request);
        if ($bytes instanceof JsonResponse) {
            return $bytes;
        }

        try {
            $summary = $query->execute($bytes);
        } catch (InvalidBackupException $exception) {
            return self::invalid($exception);
        }

        return response()->json($summary, 200, [], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    /**
     * POST /v1/backup/imports: restores the confirmed file (FR-041, FR-045,
     * AD-9). The body is the same file bytes as the preflight; operation_id
     * (a client UUID), data_epoch and the preflight fingerprint are query
     * parameters. The start step commits the operation and the write fence,
     * then the replacement commits every fact or nothing; the response is the
     * operation as committed (succeeded or failed). The same operation_id with
     * the same fingerprint returns the stored operation without a second
     * restore, so a client that lost the response can resend or read it.
     */
    public function import(
        Request $request,
        StartRestoreUseCase $start,
        ReplaceDatasetUseCase $replace,
        ReconcileImportOperation $reconcile,
    ): JsonResponse {
        /** @var User $owner */
        $owner = $request->user();

        $bytes = $this->readFile($request);
        if ($bytes instanceof JsonResponse) {
            return $bytes;
        }

        $parameters = $request->query->all();
        $errors = [];
        foreach (array_diff(array_keys($parameters), self::IMPORT_PARAMETERS) as $field) {
            $errors[(string) $field] = ["The {$field} parameter is not allowed."];
        }
        $validator = Validator::make($parameters, [
            'operation_id' => ['required', 'string', 'regex:'.self::UUID_PATTERN],
            'data_epoch' => ['required', 'string', 'regex:/^[1-9][0-9]{0,17}$/'],
            'fingerprint' => ['required', 'string', 'regex:/^[0-9a-f]{64}$/'],
        ]);
        if ($validator->fails()) {
            /** @var array<string, list<string>> $messages */
            $messages = $validator->errors()->toArray();
            $errors = [...$errors, ...$messages];
        }
        if ($errors !== []) {
            return response()->json(['message' => 'The import request is invalid.', 'errors' => $errors], 422);
        }

        $operationId = (string) $parameters['operation_id'];
        $this->reconcileActiveOperation($owner->id, $reconcile);

        try {
            $started = $start->execute($owner->id, $operationId, (int) $parameters['data_epoch'], (string) $parameters['fingerprint'], $bytes);
        } catch (ImportRejectedException $exception) {
            [$status, $code, $message] = self::REJECTIONS[$exception->reason];

            return self::problem($status, ['code' => $code, 'message' => $message]);
        } catch (InvalidBackupException $exception) {
            return self::invalid($exception);
        }

        if ($started['replayed'] || $started['snapshot'] === null) {
            // A resend: the stored result, reconciled if its executor was interrupted.
            $operation = $reconcile->execute($owner->id, $operationId) ?? $started['operation'];
        } else {
            $operation = $replace->execute($owner->id, $operationId, $started['snapshot']);
        }

        return $this->operation($owner->id, $operation);
    }

    /**
     * GET /v1/backup/imports/{operationId}: the operation of this owner, with
     * an interrupted one (pending after its lease expired) reconciled to
     * failed under the account lock first. Another owner's or an unknown
     * operation is not found.
     */
    public function show(Request $request, ReconcileImportOperation $reconcile, string $operationId): JsonResponse
    {
        /** @var User $owner */
        $owner = $request->user();

        $operation = $reconcile->execute($owner->id, $operationId);
        if ($operation === null) {
            return self::problem(404, ['code' => self::NOT_FOUND_CODE, 'message' => self::NOT_FOUND_MESSAGE]);
        }

        return $this->operation($owner->id, $operation);
    }

    /**
     * An expired operation still holding the fence would refuse every new
     * import; reading it reconciles it under the account lock (time alone
     * never fails it), so a retry after an interruption can start.
     */
    private function reconcileActiveOperation(int $ownerId, ReconcileImportOperation $reconcile): void
    {
        $active = DB::table('account_states')->where('owner_id', $ownerId)->value('active_import_operation_id');
        if (is_string($active)) {
            $reconcile->execute($ownerId, $active);
        }
    }

    /** The operation with the account's current data epoch and revision, for the client to adopt. */
    private function operation(int $ownerId, ImportOperation $operation): JsonResponse
    {
        $state = DB::table('account_states')->where('owner_id', $ownerId)->first();
        if ($state === null) {
            throw new LogicException('The owner is missing account state.');
        }

        return response()->json([
            'operation_id' => $operation->id,
            'status' => $operation->status,
            'error_code' => $operation->errorCode,
            'data_epoch' => (int) $state->data_epoch,
            'account_revision' => (int) $state->account_revision,
            'finished_at' => $operation->finishedAt?->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s\Z'),
        ], 200, [], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    /**
     * The backup file bytes of the request, or the problem that refuses them:
     * over the size limit (refused before the body is read when the declared
     * length is too large) or not sent as application/json.
     */
    private function readFile(Request $request): string|JsonResponse
    {
        $maxBytes = (int) config('backup.import_max_bytes');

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

        return $bytes;
    }

    private static function invalid(InvalidBackupException $exception): JsonResponse
    {
        $reason = $exception->publicReason();
        $path = $exception->publicPath();

        return self::problem(422, [
            'code' => self::INVALID_CODE,
            'message' => sprintf(self::INVALID_MESSAGES[$reason], $path),
            'reason' => $reason,
            'path' => $path,
        ]);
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

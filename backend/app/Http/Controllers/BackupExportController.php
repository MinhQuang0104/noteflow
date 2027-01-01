<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Modules\Backup\Application\ExportBackupQuery;
use App\Modules\Backup\Domain\Exceptions\InvalidBackupException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * GET /v1/backup/export: the whole validated backup file as an attachment, or
 * a backup_export_failed problem with no part of a snapshot when reading,
 * validation or serialisation fails. The body is built in full before the
 * response starts, and the payload is never logged.
 */
final class BackupExportController extends Controller
{
    public const FAILURE_CODE = 'backup_export_failed';

    public const FAILURE_MESSAGE = 'Không tạo được bản sao lưu. Chưa có tệp nào được tạo, hãy thử lại.';

    private const JSON_FLAGS = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR;

    public function __invoke(Request $request, ExportBackupQuery $query): Response|JsonResponse
    {
        /** @var User $owner */
        $owner = $request->user();

        try {
            $export = $query->execute((int) $owner->id);
            $body = json_encode($export['snapshot'], self::JSON_FLAGS);
        } catch (Throwable $exception) {
            // Only the failure kind is logged: never the snapshot, a record or an exception message.
            Log::error('Backup export failed.', [
                'owner_id' => (int) $owner->id,
                'exception' => $exception::class,
                'reason' => $exception instanceof InvalidBackupException ? $exception->reason : null,
            ]);

            return response()->json(
                ['code' => self::FAILURE_CODE, 'message' => self::FAILURE_MESSAGE],
                500,
                ['Content-Type' => 'application/problem+json'],
            );
        }

        $fileName = sprintf('noteflow-backup-%s.json', $export['time_context']->accountDate);

        return response($body, 200, [
            'Content-Type' => 'application/json',
            'Content-Disposition' => sprintf('attachment; filename="%s"', $fileName),
            'Content-Length' => (string) strlen($body),
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }
}

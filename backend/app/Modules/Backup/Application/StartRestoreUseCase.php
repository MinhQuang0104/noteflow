<?php

namespace App\Modules\Backup\Application;

use App\Modules\Backup\Domain\BackupValidator;
use App\Modules\Backup\Domain\Exceptions\ImportRejectedException;
use App\Modules\Backup\Domain\Exceptions\InvalidBackupException;
use App\Modules\Backup\Domain\ImportOperation;
use App\Modules\Identity\Contracts\Clock;
use DateInterval;
use Illuminate\Support\Facades\DB;
use InvalidArgumentException;
use JsonException;
use LogicException;
use Throwable;

/**
 * The start step of a restore (FR-041, FR-045, AD-9). In one transaction
 * under the account_states row lock it waits for every admitted write to
 * finish, requires write_state open and the request's data epoch,
 * revalidates the confirmed file and its fingerprint, inserts the pending
 * operation with an execution lease and sets the write fence
 * (locked_for_import with the active operation), then commits, so the fence
 * is durable before ReplaceDatasetUseCase deletes anything.
 *
 * The operation ID comes from the client. The same ID with the same
 * fingerprint replays the existing operation without a second restore; the
 * same ID with another fingerprint is idempotency_key_reused. Nothing from
 * the file is logged or stored except its fingerprint.
 */
final readonly class StartRestoreUseCase
{
    private const UUID_PATTERN = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D';

    private const FINGERPRINT_PATTERN = '/^[0-9a-f]{64}$/D';

    public function __construct(
        private BackupValidator $validator,
        private Clock $clock,
    ) {}

    /**
     * The snapshot is the validated file for the replacement; it is null for a replay.
     *
     * @return array{operation: ImportOperation, snapshot: array<mixed>|null, replayed: bool}
     *
     * @throws ImportRejectedException when the restore is refused (no operation and no fence)
     * @throws InvalidBackupException when the file is not a valid backup (no operation and no fence)
     */
    public function execute(int $ownerId, string $operationId, int $dataEpoch, string $fingerprint, string $bytes): array
    {
        if (preg_match(self::UUID_PATTERN, $operationId) !== 1) {
            throw new InvalidArgumentException('The operation ID must be a lowercase UUID.');
        }

        $connection = DB::connection();
        if ($connection->transactionLevel() > 0) {
            // The fence must be committed before the replacement starts; a
            // nested start could not commit it.
            throw new LogicException('The restore start step must run in its own transaction.');
        }

        $connection->beginTransaction();
        try {
            $state = $connection->table('account_states')
                ->where('owner_id', $ownerId)
                ->lockForUpdate()
                ->first();
            if ($state === null) {
                throw new LogicException('The owner is missing account state.');
            }

            $existing = $connection->table('backup_import_operations')
                ->where('owner_id', $ownerId)
                ->where('id', $operationId)
                ->first();
            if ($existing !== null) {
                // A resend after a lost response: the result is the stored
                // operation, whatever the account epoch is now.
                if (! hash_equals((string) $existing->fingerprint, $fingerprint)) {
                    throw new ImportRejectedException(ImportRejectedException::IDEMPOTENCY_KEY_REUSED);
                }
                $connection->commit();

                return ['operation' => ImportOperation::fromRow($existing), 'snapshot' => null, 'replayed' => true];
            }

            if ($state->write_state !== 'open') {
                throw new ImportRejectedException(ImportRejectedException::IMPORT_IN_PROGRESS);
            }
            if ($dataEpoch !== (int) $state->data_epoch) {
                throw new ImportRejectedException(ImportRejectedException::STALE_DATA_EPOCH);
            }

            if (preg_match(self::FINGERPRINT_PATTERN, $fingerprint) !== 1 || ! hash_equals(hash('sha256', $bytes), $fingerprint)) {
                throw new ImportRejectedException(ImportRejectedException::FINGERPRINT_MISMATCH);
            }
            $snapshot = $this->parse($bytes);
            $this->validator->validate($snapshot);

            $now = $this->clock->now();
            $leaseSeconds = (int) config('backup.restore_lease_seconds', 120);
            $leaseExpiresAt = $now->add(new DateInterval(sprintf('PT%dS', max(1, $leaseSeconds))));

            $connection->table('backup_import_operations')->insert([
                'owner_id' => $ownerId,
                'id' => $operationId,
                'status' => ImportOperation::STATUS_PENDING,
                'fingerprint' => $fingerprint,
                'schema_version' => BackupValidator::SCHEMA_VERSION,
                'from_epoch' => (int) $state->data_epoch,
                'to_epoch' => null,
                'error_code' => null,
                'lease_expires_at' => ImportOperation::databaseInstant($leaseExpiresAt),
                'created_at' => ImportOperation::databaseInstant($now),
                'finished_at' => null,
            ]);
            $connection->table('account_states')
                ->where('owner_id', $ownerId)
                ->update([
                    'write_state' => 'locked_for_import',
                    'active_import_operation_id' => $operationId,
                ]);

            $operation = $connection->table('backup_import_operations')
                ->where('owner_id', $ownerId)
                ->where('id', $operationId)
                ->first();
            if ($operation === null) {
                throw new LogicException('The import operation was not stored.');
            }

            $connection->commit();
        } catch (Throwable $exception) {
            $connection->rollBack();

            throw $exception;
        }

        return ['operation' => ImportOperation::fromRow($operation), 'snapshot' => $snapshot, 'replayed' => false];
    }

    /** @return array<mixed> */
    private function parse(string $bytes): array
    {
        try {
            $snapshot = json_decode($bytes, true, PreflightBackupQuery::MAX_JSON_DEPTH, JSON_THROW_ON_ERROR);
        } catch (JsonException) {
            // The parser message can quote the file, so only the reason is kept.
            throw new InvalidBackupException(InvalidBackupException::UNREADABLE, '$');
        }
        if (! is_array($snapshot)) {
            throw new InvalidBackupException(InvalidBackupException::INVALID_FORMAT, '$');
        }

        return $snapshot;
    }
}

<?php

namespace App\Modules\Backup\Application;

use App\Modules\Backup\Domain\ImportOperation;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Database\Connection;
use Illuminate\Support\Facades\DB;
use LogicException;
use Throwable;

/**
 * Reads an import operation by its ID and reconciles an interrupted one
 * (FR-045, AD-9). Time alone never proves failure: a pending operation whose
 * lease has expired is marked failed (restore_interrupted) only after the
 * account_states lock is held and the operation is re-read as still pending
 * with its lease gone. A replacement in progress holds that lock, so
 * reconciliation waits for it and then sees its committed result.
 *
 * The same locked step records a known replacement failure: it changes only
 * the operation's own status and reopens the fence only while that operation
 * still holds it.
 */
final readonly class ReconcileImportOperation
{
    private const UUID_PATTERN = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D';

    public function __construct(private Clock $clock) {}

    /** The operation of this owner, reconciled when its lease has expired; null when the owner has no such operation. */
    public function execute(int $ownerId, string $operationId): ?ImportOperation
    {
        if (preg_match(self::UUID_PATTERN, $operationId) !== 1) {
            // Not an operation ID at all, so no operation of this owner has it.
            return null;
        }

        $connection = DB::connection();
        $operation = $this->find($connection, $ownerId, $operationId);
        if ($operation === null || ! $operation->isPending() || ! $operation->leaseExpiredAt($this->clock->now())) {
            return $operation;
        }

        return $this->failUnderLock($connection, $ownerId, $operationId, ImportOperation::ERROR_INTERRUPTED, requireExpiredLease: true);
    }

    /**
     * Under the account_states lock, re-reads the operation and, only if it is
     * still pending (and, for reconciliation, its lease is still gone), marks
     * it failed with $errorCode and reopens the fence it holds. Returns the
     * operation as committed.
     */
    public function failUnderLock(Connection $connection, int $ownerId, string $operationId, string $errorCode, bool $requireExpiredLease): ?ImportOperation
    {
        if (! in_array($errorCode, ImportOperation::ERROR_CODES, true)) {
            throw new LogicException('Unknown import error code.');
        }
        if ($connection->transactionLevel() > 0) {
            throw new LogicException('The import failure step must run in its own transaction.');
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

            $operation = $this->find($connection, $ownerId, $operationId);
            $now = $this->clock->now();
            if ($operation !== null && $operation->isPending() && (! $requireExpiredLease || $operation->leaseExpiredAt($now))) {
                $connection->table('backup_import_operations')
                    ->where('owner_id', $ownerId)
                    ->where('id', $operationId)
                    ->where('status', ImportOperation::STATUS_PENDING)
                    ->update([
                        'status' => ImportOperation::STATUS_FAILED,
                        'error_code' => $errorCode,
                        'finished_at' => ImportOperation::databaseInstant($now),
                    ]);

                if ($state->active_import_operation_id === $operationId) {
                    $connection->table('account_states')
                        ->where('owner_id', $ownerId)
                        ->where('active_import_operation_id', $operationId)
                        ->update([
                            'write_state' => 'open',
                            'active_import_operation_id' => null,
                        ]);
                }

                $operation = $this->find($connection, $ownerId, $operationId);
            }

            $connection->commit();
        } catch (Throwable $exception) {
            $connection->rollBack();

            throw $exception;
        }

        return $operation;
    }

    private function find(Connection $connection, int $ownerId, string $operationId): ?ImportOperation
    {
        $row = $connection->table('backup_import_operations')
            ->where('owner_id', $ownerId)
            ->where('id', $operationId)
            ->first();

        return $row !== null ? ImportOperation::fromRow($row) : null;
    }
}

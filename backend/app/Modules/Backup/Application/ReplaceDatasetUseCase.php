<?php

namespace App\Modules\Backup\Application;

use App\Modules\Backup\Contracts\RestoreFaultInjector;
use App\Modules\Backup\Domain\ImportOperation;
use App\Modules\Identity\Contracts\Clock;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\Connection;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use LogicException;
use Throwable;

/**
 * The replacement step of a restore (FR-041, FR-045, AD-9, AD-13). In one
 * PostgreSQL transaction under the account_states row lock it re-reads the
 * operation (still pending, same owner, lease valid, still holding the
 * fence), deletes every fact of the owner, inserts the validated snapshot
 * with every constraint enabled and every version at 1, sets the snapshot
 * timezone, increments data_epoch and account_revision once, marks the
 * operation succeeded with to_epoch, clears the active operation and reopens
 * the fence, and commits all of it together.
 *
 * The backup module writes every product table directly here: the
 * orchestration exception ARCHITECTURE-PROPOSAL declares for backup. The
 * file's epoch, revision, write state, operations, credentials and versions
 * are never installed; the command ledger is keyed by epoch, so every command
 * of the old epoch is stale under the new one.
 *
 * A late executor that finds its operation no longer pending, its lease gone
 * or the fence held by another operation stops without writing. A known
 * failure rolls the whole replacement back; then the locked failure step of
 * ReconcileImportOperation marks the operation failed with a safe error code
 * and reopens the fence. Nothing from the file and no database message (which
 * can quote restored values) is logged.
 */
final readonly class ReplaceDatasetUseCase
{
    /** Rows per insert statement, well under the PostgreSQL bind parameter limit. */
    private const INSERT_CHUNK = 200;

    public function __construct(
        private RestoreFaultInjector $faults,
        private ReconcileImportOperation $reconcile,
        private Clock $clock,
    ) {}

    /**
     * @param  array<mixed>  $snapshot  The file StartRestoreUseCase validated for this operation.
     * @return ImportOperation the operation as committed: succeeded, failed, or untouched when this executor was late
     */
    public function execute(int $ownerId, string $operationId, array $snapshot): ImportOperation
    {
        $connection = DB::connection();
        if ($connection->transactionLevel() > 0) {
            throw new LogicException('The restore replacement must run in its own transaction.');
        }

        try {
            $operation = $this->replace($connection, $ownerId, $operationId, $snapshot);
        } catch (Throwable $exception) {
            // The replacement transaction was rolled back; only the operation
            // status and the fence change now, under the account lock.
            $errorCode = $exception instanceof QueryException && str_starts_with((string) $exception->getCode(), '23')
                ? ImportOperation::ERROR_CONSTRAINT_VIOLATION
                : ImportOperation::ERROR_RESTORE_FAILED;
            $operation = $this->reconcile->failUnderLock($connection, $ownerId, $operationId, $errorCode, requireExpiredLease: false);
        }

        if ($operation === null) {
            throw new LogicException('The import operation is missing.');
        }

        return $operation;
    }

    /** @param  array<mixed>  $snapshot */
    private function replace(Connection $connection, int $ownerId, string $operationId, array $snapshot): ?ImportOperation
    {
        $connection->beginTransaction();
        try {
            $state = $connection->table('account_states')
                ->where('owner_id', $ownerId)
                ->lockForUpdate()
                ->first();
            if ($state === null) {
                throw new LogicException('The owner is missing account state.');
            }

            $row = $connection->table('backup_import_operations')
                ->where('owner_id', $ownerId)
                ->where('id', $operationId)
                ->first();
            $operation = $row !== null ? ImportOperation::fromRow($row) : null;
            $now = $this->clock->now();

            if ($operation === null
                || ! $operation->isPending()
                || $operation->leaseExpiredAt($now)
                || $state->write_state !== 'locked_for_import'
                || $state->active_import_operation_id !== $operationId) {
                // Late: reconciliation or another step already decided this
                // operation, or its lease is gone. Nothing is written.
                $connection->commit();

                return $operation;
            }

            $this->faults->beforeReplacement($ownerId, $operationId);

            $this->deleteFacts($connection, $ownerId);

            $this->faults->afterDeletes($ownerId, $operationId);

            /** @var array<string, list<array<string, mixed>>> $data */
            $data = $snapshot['data'];
            $this->insertFacts($connection, $ownerId, $data, $now);

            $toEpoch = (int) $state->data_epoch + 1;
            $connection->table('account_states')
                ->where('owner_id', $ownerId)
                ->update([
                    'timezone' => (string) $snapshot['timezone'],
                    'data_epoch' => $toEpoch,
                    'account_revision' => (int) $state->account_revision + 1,
                    'write_state' => 'open',
                    'active_import_operation_id' => null,
                ]);
            $connection->table('backup_import_operations')
                ->where('owner_id', $ownerId)
                ->where('id', $operationId)
                ->update([
                    'status' => ImportOperation::STATUS_SUCCEEDED,
                    'to_epoch' => $toEpoch,
                    'finished_at' => ImportOperation::databaseInstant($now),
                ]);

            $committed = $connection->table('backup_import_operations')
                ->where('owner_id', $ownerId)
                ->where('id', $operationId)
                ->first();

            $connection->commit();
        } catch (Throwable $exception) {
            $connection->rollBack();

            throw $exception;
        }

        return $committed !== null ? ImportOperation::fromRow($committed) : null;
    }

    /** Every fact of the owner, children first; users, sessions, tokens and the ledger stay. */
    private function deleteFacts(Connection $connection, int $ownerId): void
    {
        foreach (['challenge_daily_records', 'challenge_target_periods', 'challenges', 'notes', 'notebooks', 'events'] as $table) {
            $connection->table($table)->where('owner_id', $ownerId)->delete();
        }
    }

    /** @param  array<string, list<array<string, mixed>>>  $data */
    private function insertFacts(Connection $connection, int $ownerId, array $data, DateTimeImmutable $now): void
    {
        // Target periods and daily records carry no timestamps in schema v1.
        $restoredAt = $now->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s.u');

        $this->insert($connection, 'notebooks', array_map(fn (array $notebook): array => [
            'id' => $notebook['id'],
            'owner_id' => $ownerId,
            'name' => $notebook['name'],
            'is_default' => $notebook['is_default'],
            'row_version' => 1,
            'created_at' => self::naive($notebook['created_at']),
            'updated_at' => self::naive($notebook['updated_at']),
        ], $data['notebooks']));

        $this->insert($connection, 'notes', array_map(fn (array $note): array => [
            'id' => $note['id'],
            'owner_id' => $ownerId,
            'notebook_id' => $note['notebook_id'],
            'title' => $note['title'],
            'body' => $note['body'],
            'row_version' => 1,
            'content_version' => 1,
            'membership_version' => 1,
            'created_at' => self::naive($note['created_at']),
            'updated_at' => self::naive($note['updated_at']),
        ], $data['notes']));

        $this->insert($connection, 'challenges', array_map(fn (array $challenge): array => [
            'id' => $challenge['id'],
            'owner_id' => $ownerId,
            'name' => $challenge['name'],
            'description' => $challenge['description'],
            'start_date' => $challenge['start_date'],
            'archived_on' => $challenge['archived_on'],
            'row_version' => 1,
            'created_at' => self::naive($challenge['created_at']),
            'updated_at' => self::naive($challenge['updated_at']),
        ], $data['challenges']));

        $this->insert($connection, 'challenge_target_periods', array_map(fn (array $period): array => [
            'owner_id' => $ownerId,
            'challenge_id' => $period['challenge_id'],
            'effective_from' => $period['effective_from'],
            'target_days' => $period['target_days'],
            'created_at' => $restoredAt,
            'updated_at' => $restoredAt,
        ], $data['challenge_target_periods']));

        $this->insert($connection, 'challenge_daily_records', array_map(fn (array $record): array => [
            'owner_id' => $ownerId,
            'challenge_id' => $record['challenge_id'],
            'local_date' => $record['local_date'],
            'is_done' => $record['is_done'],
            'journal' => $record['journal'],
            'completion_version' => 1,
            // Version zero means that no journal was ever saved for the day, as in the API contract.
            'journal_version' => $record['journal'] === null ? 0 : 1,
            'row_version' => 1,
            'created_at' => $restoredAt,
            'updated_at' => $restoredAt,
        ], $data['challenge_daily_records']));

        $this->insert($connection, 'events', array_map(fn (array $event): array => [
            'id' => $event['id'],
            'owner_id' => $ownerId,
            'name' => $event['name'],
            'description' => $event['description'],
            'starts_at' => self::zoned($event['starts_at']),
            'ends_at' => self::zoned($event['ends_at']),
            'row_version' => 1,
            'created_at' => self::zoned($event['created_at']),
            'updated_at' => self::zoned($event['updated_at']),
        ], $data['events']));
    }

    /** @param  list<array<string, mixed>>  $rows */
    private function insert(Connection $connection, string $table, array $rows): void
    {
        foreach (array_chunk($rows, self::INSERT_CHUNK) as $chunk) {
            $connection->table($table)->insert($chunk);
        }
    }

    /** A backup instant for a timestamp column without time zone, which holds UTC (the export reads it as UTC). */
    private static function naive(mixed $instant): string
    {
        return (new DateTimeImmutable((string) $instant))->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s.u');
    }

    /** A backup instant for a timestamptz column. */
    private static function zoned(mixed $instant): string
    {
        return (new DateTimeImmutable((string) $instant))->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s.uP');
    }
}

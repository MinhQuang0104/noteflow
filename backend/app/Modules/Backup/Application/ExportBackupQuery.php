<?php

namespace App\Modules\Backup\Application;

use App\Modules\Backup\Domain\BackupValidator;
use App\Modules\Backup\Domain\CanonicalJson;
use App\Modules\Identity\Application\AccountTimeContextFactory;
use App\Modules\Identity\Domain\AccountTimeContext;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\Connection;
use Illuminate\Support\Facades\DB;
use LogicException;
use Throwable;

/**
 * Builds the backup snapshot of one owner (FR-040, AD-9). Every fact table is
 * read in one read-only REPEATABLE READ transaction, so facts read at
 * different moments are never combined, and one account time context gives
 * exported_at and the account date of the file name. The file holds facts
 * only: no user, session, token, account_revision, data_epoch, write_state,
 * command ledger, import operation or row/component version. The assembled
 * snapshot is validated with the restore validator before it is returned.
 */
final readonly class ExportBackupQuery
{
    public const ISOLATION_STATEMENT = 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY';

    /** Bounds one export; a timed-out read fails the export instead of returning part of it. */
    public const STATEMENT_TIMEOUT = '30s';

    public function __construct(
        private AccountTimeContextFactory $timeContextFactory,
        private BackupValidator $validator,
    ) {}

    /**
     * @return array{snapshot: array<string, mixed>, time_context: AccountTimeContext}
     */
    public function execute(int $ownerId): array
    {
        $connection = DB::connection();
        if ($connection->transactionLevel() > 0) {
            // SET TRANSACTION only works as the first statement of a transaction;
            // a nested export could not prove its snapshot, so it refuses.
            throw new LogicException('The backup export must run in its own transaction.');
        }

        $connection->beginTransaction();
        try {
            $connection->statement(self::ISOLATION_STATEMENT);
            $connection->statement(sprintf("SET LOCAL statement_timeout = '%s'", self::STATEMENT_TIMEOUT));

            [$timeContext, $data] = $this->read($connection, $ownerId);

            $connection->commit();
        } catch (Throwable $exception) {
            $connection->rollBack();

            throw $exception;
        }

        $snapshot = [
            'format' => BackupValidator::FORMAT,
            'schema_version' => BackupValidator::SCHEMA_VERSION,
            'exported_at' => self::instant($timeContext->instant),
            'timezone' => $timeContext->timezone,
            'counts' => array_map(count(...), $data),
            'payload_sha256' => CanonicalJson::sha256($data),
            'data' => $data,
        ];

        $this->validator->validate($snapshot);

        return ['snapshot' => $snapshot, 'time_context' => $timeContext];
    }

    /**
     * @return array{0: AccountTimeContext, 1: array<string, list<array<string, mixed>>>}
     */
    private function read(Connection $connection, int $ownerId): array
    {
        $state = $connection->table('account_states')
            ->where('owner_id', $ownerId)
            ->first(['timezone']);
        if ($state === null) {
            throw new LogicException('The owner is missing account state.');
        }
        $timeContext = $this->timeContextFactory->capture((string) $state->timezone);

        $notebooks = $connection->table('notebooks')
            ->where('owner_id', $ownerId)
            ->orderBy('created_at')->orderBy('id')
            ->get(['id', 'name', 'is_default', 'created_at', 'updated_at'])
            ->map(fn (object $row): array => [
                'id' => (string) $row->id,
                'name' => (string) $row->name,
                'is_default' => (bool) $row->is_default,
                'created_at' => self::instant($row->created_at),
                'updated_at' => self::instant($row->updated_at),
            ]);

        $notes = $connection->table('notes')
            ->where('owner_id', $ownerId)
            ->orderBy('created_at')->orderBy('id')
            ->get(['id', 'notebook_id', 'title', 'body', 'created_at', 'updated_at'])
            ->map(fn (object $row): array => [
                'id' => (string) $row->id,
                'notebook_id' => (string) $row->notebook_id,
                'title' => (string) $row->title,
                'body' => (string) $row->body,
                'created_at' => self::instant($row->created_at),
                'updated_at' => self::instant($row->updated_at),
            ]);

        $challenges = $connection->table('challenges')
            ->where('owner_id', $ownerId)
            ->orderBy('created_at')->orderBy('id')
            ->get(['id', 'name', 'description', 'start_date', 'archived_on', 'created_at', 'updated_at'])
            ->map(fn (object $row): array => [
                'id' => (string) $row->id,
                'name' => (string) $row->name,
                'description' => $row->description !== null ? (string) $row->description : null,
                'start_date' => (string) $row->start_date,
                'archived_on' => $row->archived_on !== null ? (string) $row->archived_on : null,
                'created_at' => self::instant($row->created_at),
                'updated_at' => self::instant($row->updated_at),
            ]);

        $targetPeriods = $connection->table('challenge_target_periods')
            ->where('owner_id', $ownerId)
            ->orderBy('challenge_id')->orderBy('effective_from')
            ->get(['challenge_id', 'effective_from', 'target_days'])
            ->map(fn (object $row): array => [
                'challenge_id' => (string) $row->challenge_id,
                'effective_from' => (string) $row->effective_from,
                'target_days' => (int) $row->target_days,
            ]);

        $dailyRecords = $connection->table('challenge_daily_records')
            ->where('owner_id', $ownerId)
            ->orderBy('challenge_id')->orderBy('local_date')
            ->get(['challenge_id', 'local_date', 'is_done', 'journal'])
            ->map(fn (object $row): array => [
                'challenge_id' => (string) $row->challenge_id,
                'local_date' => (string) $row->local_date,
                'is_done' => (bool) $row->is_done,
                'journal' => $row->journal !== null ? (string) $row->journal : null,
            ]);

        $events = $connection->table('events')
            ->where('owner_id', $ownerId)
            ->orderBy('created_at')->orderBy('id')
            ->get(['id', 'name', 'description', 'starts_at', 'ends_at', 'created_at', 'updated_at'])
            ->map(fn (object $row): array => [
                'id' => (string) $row->id,
                'name' => (string) $row->name,
                'description' => $row->description !== null ? (string) $row->description : null,
                'starts_at' => self::instant($row->starts_at),
                'ends_at' => self::instant($row->ends_at),
                'created_at' => self::instant($row->created_at),
                'updated_at' => self::instant($row->updated_at),
            ]);

        return [$timeContext, [
            'notebooks' => $notebooks->values()->all(),
            'notes' => $notes->values()->all(),
            'challenges' => $challenges->values()->all(),
            'challenge_target_periods' => $targetPeriods->values()->all(),
            'challenge_daily_records' => $dailyRecords->values()->all(),
            'events' => $events->values()->all(),
        ]];
    }

    /** A stored timestamp as a UTC instant; sub-second digits are kept when present. */
    private static function instant(mixed $value): string
    {
        $instant = $value instanceof DateTimeImmutable ? $value : new DateTimeImmutable((string) $value);
        $utc = $instant->setTimezone(new DateTimeZone('UTC'));

        return $utc->format('u') === '000000'
            ? $utc->format('Y-m-d\TH:i:s\Z')
            : $utc->format('Y-m-d\TH:i:s.u\Z');
    }
}

<?php

use App\Models\User;
use App\Modules\Backup\Application\ReconcileImportOperation;
use App\Modules\Backup\Application\ReplaceDatasetUseCase;
use App\Modules\Backup\Application\StartRestoreUseCase;
use App\Modules\Backup\Contracts\RestoreFaultInjector;
use App\Modules\Backup\Domain\CanonicalJson;
use App\Modules\Backup\Domain\ImportOperation;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/*
 * Reconciliation contends for the account_states row lock with a second
 * PostgreSQL session, so these tests commit their data and clean up instead of
 * wrapping each test in RefreshDatabase.
 */

const BIR_OPERATION = '50000000-0000-4000-8000-000000000001';

function resetBackupImportReconciliationTables(): void
{
    DB::connection('pgsql')->table('account_states')->update(['active_import_operation_id' => null]);
    DB::connection('pgsql')->table('backup_import_operations')->delete();
    foreach (['events', 'mutation_commands', 'notes', 'notebooks', 'challenge_daily_records', 'challenge_target_periods', 'challenges', 'account_states', 'users'] as $table) {
        DB::connection('pgsql')->table($table)->delete();
    }
}

/** A clock the test moves forward; it starts at 2026-12-21T17:30:00Z. */
function birClock(): object
{
    $clock = new class implements Clock
    {
        public DateTimeImmutable $now;

        public function __construct()
        {
            $this->now = new DateTimeImmutable('2026-12-21T17:30:00+00:00');
        }

        public function now(): DateTimeImmutable
        {
            return $this->now;
        }

        public function advance(int $seconds): void
        {
            $this->now = $this->now->modify(sprintf('+%d seconds', $seconds));
        }
    };
    app()->instance(Clock::class, $clock);

    return $clock;
}

beforeEach(function () {
    config(['database.connections.pgsql_second' => config('database.connections.pgsql')]);
    TestCase::assertSafeTestDatabase('pgsql_second');
    DB::setDefaultConnection('pgsql');
    resetBackupImportReconciliationTables();
});

afterEach(function () {
    TestCase::assertSafeTestDatabase('pgsql_second');
    foreach (['pgsql', 'pgsql_second'] as $connection) {
        try {
            while (DB::connection($connection)->transactionLevel() > 0) {
                DB::connection($connection)->rollBack();
            }
        } catch (Throwable) {
        }
    }
    DB::disconnect('pgsql_second');
    DB::setDefaultConnection('pgsql');
    resetBackupImportReconciliationTables();
});

function birOwner(): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 6,
        'data_epoch' => 4,
        'write_state' => 'open',
    ]);
    DB::table('notebooks')->insert([
        'id' => '5a000000-0000-4000-8000-000000000001', 'owner_id' => $owner->id, 'name' => 'Sổ trước import', 'is_default' => true,
        'row_version' => 2, 'created_at' => '2026-10-01 00:00:00', 'updated_at' => '2026-10-01 00:00:00',
    ]);

    return $owner;
}

/** @return array<mixed> the validated snapshot of a started restore */
function birStart(User $owner): array
{
    $data = [
        'notebooks' => [
            ['id' => '5b000000-0000-4000-8000-000000000001', 'name' => 'Sổ từ backup', 'is_default' => true, 'created_at' => '2026-11-01T08:00:00Z', 'updated_at' => '2026-11-01T08:00:00Z'],
        ],
        'notes' => [], 'challenges' => [], 'challenge_target_periods' => [], 'challenge_daily_records' => [], 'events' => [],
    ];
    $bytes = json_encode([
        'format' => 'noteflow-backup', 'schema_version' => 1, 'exported_at' => '2026-12-21T09:00:00Z', 'timezone' => 'Asia/Ho_Chi_Minh',
        'counts' => array_map(count(...), $data), 'payload_sha256' => CanonicalJson::sha256($data), 'data' => $data,
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);

    $started = app(StartRestoreUseCase::class)->execute($owner->id, BIR_OPERATION, 4, hash('sha256', $bytes), $bytes);

    return $started['snapshot'];
}

function birAccount(int $ownerId): object
{
    return DB::connection('pgsql')->table('account_states')->where('owner_id', $ownerId)->first();
}

test('a pending operation with a live lease stays pending and keeps the fence', function () {
    $clock = birClock();
    $owner = birOwner();
    birStart($owner);
    $clock->advance(119);

    $operation = app(ReconcileImportOperation::class)->execute($owner->id, BIR_OPERATION);

    expect($operation?->status)->toBe(ImportOperation::STATUS_PENDING)
        ->and($operation?->errorCode)->toBeNull()
        ->and(birAccount($owner->id)->write_state)->toBe('locked_for_import')
        ->and(birAccount($owner->id)->active_import_operation_id)->toBe(BIR_OPERATION);
});

test('an expired lease is marked failed and the fence reopened only after the account lock is taken', function () {
    $clock = birClock();
    $owner = birOwner();
    birStart($owner);
    $clock->advance(120);
    $conn1 = DB::connection('pgsql');
    $conn2 = DB::connection('pgsql_second');

    // Another session holds the account lock: time alone must not decide the outcome.
    $conn1->beginTransaction();
    $conn1->table('account_states')->where('owner_id', $owner->id)->lockForUpdate()->first();
    $conn2->statement("SET lock_timeout = '200ms'");
    DB::setDefaultConnection('pgsql_second');
    try {
        app(ReconcileImportOperation::class)->execute($owner->id, BIR_OPERATION);
        $this->fail('Expected reconciliation to wait on the account-row lock.');
    } catch (QueryException $exception) {
        expect($exception->getCode())->toBe('55P03');
    }
    expect($conn2->table('backup_import_operations')->where('id', BIR_OPERATION)->value('status'))->toBe('pending')
        ->and($conn2->table('account_states')->where('owner_id', $owner->id)->value('write_state'))->toBe('locked_for_import');
    $conn1->commit();

    $operation = app(ReconcileImportOperation::class)->execute($owner->id, BIR_OPERATION);

    $account = $conn2->table('account_states')->where('owner_id', $owner->id)->first();
    expect($operation?->status)->toBe(ImportOperation::STATUS_FAILED)
        ->and($operation?->errorCode)->toBe(ImportOperation::ERROR_INTERRUPTED)
        ->and($operation?->finishedAt?->format(DATE_ATOM))->toBe('2026-12-21T17:32:00+00:00')
        ->and($account->write_state)->toBe('open')
        ->and($account->active_import_operation_id)->toBeNull()
        ->and((int) $account->data_epoch)->toBe(4)
        ->and((int) $account->account_revision)->toBe(6)
        ->and($conn2->table('notebooks')->where('owner_id', $owner->id)->pluck('name')->all())->toBe(['Sổ trước import']);

    // Reading it again changes nothing.
    expect(app(ReconcileImportOperation::class)->execute($owner->id, BIR_OPERATION))->toEqual($operation);
});

test('reconciliation waits while a replacement holds the lock and then sees succeeded', function () {
    $clock = birClock();
    $owner = birOwner();
    $snapshot = birStart($owner);
    $faults = new class($clock) implements RestoreFaultInjector
    {
        public ?string $sqlState = null;

        public ?string $statusSeenOutside = null;

        public function __construct(private object $clock) {}

        public function beforeReplacement(int $ownerId, string $operationId): void
        {
            // The replacement already re-read its live lease under the lock; the
            // lease now runs out while it works.
            $this->clock->advance(300);
            $second = DB::connection('pgsql_second');
            $second->statement("SET lock_timeout = '200ms'");
            DB::setDefaultConnection('pgsql_second');
            try {
                app(ReconcileImportOperation::class)->execute($ownerId, $operationId);
            } catch (QueryException $exception) {
                $this->sqlState = (string) $exception->getCode();
            } finally {
                DB::setDefaultConnection('pgsql');
            }
            $this->statusSeenOutside = (string) $second->table('backup_import_operations')->where('id', $operationId)->value('status');
        }

        public function afterDeletes(int $ownerId, string $operationId): void {}
    };
    app()->instance(RestoreFaultInjector::class, $faults);

    $finished = app(ReplaceDatasetUseCase::class)->execute($owner->id, BIR_OPERATION, $snapshot);

    expect($faults->sqlState)->toBe('55P03')
        ->and($faults->statusSeenOutside)->toBe('pending')
        ->and($finished->status)->toBe(ImportOperation::STATUS_SUCCEEDED);

    // With the lock released, reconciliation re-reads the operation and leaves the success alone.
    $operation = app(ReconcileImportOperation::class)->execute($owner->id, BIR_OPERATION);
    expect($operation?->status)->toBe(ImportOperation::STATUS_SUCCEEDED)
        ->and($operation?->toEpoch)->toBe(5)
        ->and($operation?->errorCode)->toBeNull()
        ->and(birAccount($owner->id)->write_state)->toBe('open')
        ->and((int) birAccount($owner->id)->data_epoch)->toBe(5);
});

test('a late replacement whose operation was reconciled stops without writing', function () {
    $clock = birClock();
    $owner = birOwner();
    $snapshot = birStart($owner);
    $clock->advance(121);
    $reconciled = app(ReconcileImportOperation::class)->execute($owner->id, BIR_OPERATION);
    $notebooksBefore = DB::table('notebooks')->where('owner_id', $owner->id)->get()->toJson();

    $late = app(ReplaceDatasetUseCase::class)->execute($owner->id, BIR_OPERATION, $snapshot);

    expect($reconciled?->status)->toBe(ImportOperation::STATUS_FAILED)
        ->and($late)->toEqual($reconciled)
        ->and(DB::table('notebooks')->where('owner_id', $owner->id)->get()->toJson())->toBe($notebooksBefore)
        ->and((int) birAccount($owner->id)->data_epoch)->toBe(4)
        ->and((int) birAccount($owner->id)->account_revision)->toBe(6)
        ->and(birAccount($owner->id)->write_state)->toBe('open');
});

test('a late replacement whose lease is gone stops without writing and leaves the decision to reconciliation', function () {
    $clock = birClock();
    $owner = birOwner();
    $snapshot = birStart($owner);
    $clock->advance(120);

    $late = app(ReplaceDatasetUseCase::class)->execute($owner->id, BIR_OPERATION, $snapshot);

    expect($late->status)->toBe(ImportOperation::STATUS_PENDING)
        ->and(DB::table('notebooks')->where('owner_id', $owner->id)->pluck('name')->all())->toBe(['Sổ trước import'])
        ->and(birAccount($owner->id)->write_state)->toBe('locked_for_import')
        ->and((int) birAccount($owner->id)->data_epoch)->toBe(4);

    expect(app(ReconcileImportOperation::class)->execute($owner->id, BIR_OPERATION)?->errorCode)->toBe(ImportOperation::ERROR_INTERRUPTED)
        ->and(birAccount($owner->id)->write_state)->toBe('open');
});

test('an unknown operation, another owner\'s operation and a malformed ID are not found', function () {
    birClock();
    $owner = birOwner();
    $other = User::factory()->create(['is_owner' => false]);
    DB::table('account_states')->insert(['owner_id' => $other->id, 'timezone' => 'Asia/Ho_Chi_Minh', 'account_revision' => 0, 'data_epoch' => 1, 'write_state' => 'open']);
    birStart($owner);

    expect(app(ReconcileImportOperation::class)->execute($owner->id, '50000000-0000-4000-8000-000000000099'))->toBeNull()
        ->and(app(ReconcileImportOperation::class)->execute($other->id, BIR_OPERATION))->toBeNull()
        ->and(app(ReconcileImportOperation::class)->execute($owner->id, 'not-a-uuid'))->toBeNull();
});

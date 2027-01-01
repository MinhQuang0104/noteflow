<?php

use App\Models\User;
use App\Modules\Backup\Application\ReconcileImportOperation;
use App\Modules\Backup\Application\ReplaceDatasetUseCase;
use App\Modules\Backup\Application\StartRestoreUseCase;
use App\Modules\Backup\Contracts\RestoreFaultInjector;
use App\Modules\Backup\Domain\CanonicalJson;
use App\Modules\Backup\Domain\ImportOperation;
use App\Modules\Backup\Infrastructure\NoRestoreFault;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Database\Events\TransactionRolledBack;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Log;
use Tests\TestCase;

/*
 * Restore owns its transactions, so these tests commit their data and clean up
 * instead of wrapping each test in RefreshDatabase.
 */

const BRF_FACT_TABLES = ['notebooks', 'notes', 'challenges', 'challenge_target_periods', 'challenge_daily_records', 'events'];

const BRF_FIRST = '30000000-0000-4000-8000-000000000001';

const BRF_SECOND = '30000000-0000-4000-8000-000000000002';

function resetBackupRestoreFailureTables(): void
{
    DB::table('account_states')->update(['active_import_operation_id' => null]);
    DB::table('backup_import_operations')->delete();
    DB::table('events')->delete();
    DB::table('mutation_commands')->delete();
    DB::table('notes')->delete();
    DB::table('notebooks')->delete();
    DB::table('challenge_daily_records')->delete();
    DB::table('challenge_target_periods')->delete();
    DB::table('challenges')->delete();
    DB::table('account_states')->delete();
    DB::table('users')->delete();
}

beforeEach(function () {
    config(['database.connections.pgsql_second' => config('database.connections.pgsql')]);
    TestCase::assertSafeTestDatabase('pgsql_second');
    DB::setDefaultConnection('pgsql');
    resetBackupRestoreFailureTables();

    app()->instance(Clock::class, new class implements Clock
    {
        public function now(): DateTimeImmutable
        {
            return new DateTimeImmutable('2026-12-21T17:30:00+00:00');
        }
    });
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
    resetBackupRestoreFailureTables();
});

function brfOwner(): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 11,
        'data_epoch' => 2,
        'write_state' => 'open',
    ]);
    DB::table('notebooks')->insert([
        ['id' => '3a000000-0000-4000-8000-000000000001', 'owner_id' => $owner->id, 'name' => 'Sổ trước import', 'is_default' => true, 'row_version' => 3, 'created_at' => '2026-10-01 00:00:00', 'updated_at' => '2026-10-01 00:00:00'],
    ]);
    DB::table('notes')->insert([
        'id' => '3a000000-0000-4000-8000-000000000011', 'owner_id' => $owner->id, 'notebook_id' => '3a000000-0000-4000-8000-000000000001',
        'title' => 'Giữ nguyên', 'body' => 'Không được mất', 'row_version' => 2, 'content_version' => 2, 'membership_version' => 1,
        'created_at' => '2026-10-02 00:00:00', 'updated_at' => '2026-10-02 00:00:00',
    ]);
    DB::table('challenges')->insert([
        'id' => '3a000000-0000-4000-8000-000000000021', 'owner_id' => $owner->id, 'name' => 'Thử thách trước import', 'description' => null,
        'start_date' => '2026-10-05', 'archived_on' => null, 'row_version' => 2, 'created_at' => '2026-10-05 00:00:00', 'updated_at' => '2026-10-05 00:00:00',
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => '3a000000-0000-4000-8000-000000000021', 'target_days' => 4, 'effective_from' => '2026-10-05',
        'created_at' => '2026-10-05 00:00:00', 'updated_at' => '2026-10-05 00:00:00',
    ]);
    DB::table('challenge_daily_records')->insert([
        'owner_id' => $owner->id, 'challenge_id' => '3a000000-0000-4000-8000-000000000021', 'local_date' => '2026-10-06', 'is_done' => true, 'journal' => 'Nhật ký cũ',
        'completion_version' => 2, 'journal_version' => 1, 'row_version' => 2, 'created_at' => '2026-10-06 00:00:00', 'updated_at' => '2026-10-06 00:00:00',
    ]);
    DB::table('events')->insert([
        'id' => '3a000000-0000-4000-8000-000000000031', 'owner_id' => $owner->id, 'name' => 'Sự kiện trước import', 'description' => null,
        'starts_at' => '2026-10-07 01:00:00+00', 'ends_at' => '2026-10-07 02:00:00+00', 'row_version' => 1,
        'created_at' => '2026-10-07 00:00:00+00', 'updated_at' => '2026-10-07 00:00:00+00',
    ]);

    return $owner;
}

function brfFile(): string
{
    $data = [
        'notebooks' => [
            ['id' => '3b000000-0000-4000-8000-000000000001', 'name' => 'Sổ từ backup', 'is_default' => true, 'created_at' => '2026-11-01T08:00:00Z', 'updated_at' => '2026-11-01T08:00:00Z'],
        ],
        'notes' => [
            ['id' => '3b000000-0000-4000-8000-000000000011', 'notebook_id' => '3b000000-0000-4000-8000-000000000001', 'title' => 'Từ backup', 'body' => 'Nội dung backup', 'created_at' => '2026-11-04T10:00:00Z', 'updated_at' => '2026-11-04T10:00:00Z'],
        ],
        'challenges' => [
            ['id' => '3b000000-0000-4000-8000-000000000021', 'name' => 'Thử thách backup', 'description' => null, 'start_date' => '2026-12-01', 'archived_on' => null, 'created_at' => '2026-12-01T01:00:00Z', 'updated_at' => '2026-12-01T01:00:00Z'],
        ],
        'challenge_target_periods' => [
            ['challenge_id' => '3b000000-0000-4000-8000-000000000021', 'effective_from' => '2026-12-01', 'target_days' => 3],
        ],
        'challenge_daily_records' => [
            ['challenge_id' => '3b000000-0000-4000-8000-000000000021', 'local_date' => '2026-12-01', 'is_done' => true, 'journal' => null],
        ],
        'events' => [],
    ];

    return json_encode([
        'format' => 'noteflow-backup',
        'schema_version' => 1,
        'exported_at' => '2026-12-21T09:00:00Z',
        'timezone' => 'Asia/Ho_Chi_Minh',
        'counts' => array_map(count(...), $data),
        'payload_sha256' => CanonicalJson::sha256($data),
        'data' => $data,
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
}

/** @return array<string, string> every fact table of the owner and its account state, as stored */
function brfStoredFacts(int $ownerId): array
{
    $state = [];
    foreach (BRF_FACT_TABLES as $table) {
        $state[$table] = DB::table($table)->where('owner_id', $ownerId)->orderBy('created_at')->get()->toJson();
    }
    $state['account'] = DB::table('account_states')->where('owner_id', $ownerId)->get(['timezone', 'account_revision', 'data_epoch'])->toJson();

    return $state;
}

/** Fails the replacement after every owner fact was deleted; records that the deletes really happened. */
function brfFailAfterDeletes(): object
{
    $faults = new class implements RestoreFaultInjector
    {
        public int $factsSeenAfterDeletes = -1;

        public function beforeReplacement(int $ownerId, string $operationId): void {}

        public function afterDeletes(int $ownerId, string $operationId): void
        {
            $this->factsSeenAfterDeletes = DB::table('notebooks')->where('owner_id', $ownerId)->count()
                + DB::table('notes')->where('owner_id', $ownerId)->count()
                + DB::table('challenges')->where('owner_id', $ownerId)->count()
                + DB::table('events')->where('owner_id', $ownerId)->count();

            throw new RuntimeException('Injected restore fault with backup text Nội dung backup');
        }
    };
    app()->instance(RestoreFaultInjector::class, $faults);

    return $faults;
}

/**
 * Records, at the moment the replacement transaction rolls back, what a second
 * session sees: the fence must still be held by the operation then.
 *
 * @return object{seen: list<array{write_state: string, active: ?string, status: string}>}
 */
function brfObserveRollback(int $ownerId, string $operationId): object
{
    $observed = new class
    {
        /** @var list<array{write_state: string, active: ?string, status: string}> */
        public array $seen = [];
    };
    Event::listen(TransactionRolledBack::class, function (TransactionRolledBack $event) use ($observed, $ownerId, $operationId): void {
        if ($event->connectionName !== 'pgsql') {
            return;
        }
        $second = DB::connection('pgsql_second');
        $account = $second->table('account_states')->where('owner_id', $ownerId)->first();
        $observed->seen[] = [
            'write_state' => (string) $account->write_state,
            'active' => $account->active_import_operation_id,
            'status' => (string) $second->table('backup_import_operations')->where('owner_id', $ownerId)->where('id', $operationId)->value('status'),
        ];
    });

    return $observed;
}

function brfRestore(User $owner, string $bytes, string $operationId, int $epoch = 2): ImportOperation
{
    $started = app(StartRestoreUseCase::class)->execute($owner->id, $operationId, $epoch, hash('sha256', $bytes), $bytes);

    return app(ReplaceDatasetUseCase::class)->execute($owner->id, $operationId, $started['snapshot']);
}

test('a failure after the deletes rolls everything back and only the locked failure step changes the operation and the fence', function () {
    $owner = brfOwner();
    $before = brfStoredFacts($owner->id);
    $faults = brfFailAfterDeletes();
    $observed = brfObserveRollback($owner->id, BRF_FIRST);
    Log::spy();

    $operation = brfRestore($owner, brfFile(), BRF_FIRST);

    // The deletes did run inside the transaction before the fault.
    expect($faults->factsSeenAfterDeletes)->toBe(0);

    // When the replacement rolled back, the fence was still held by the pending operation.
    expect($observed->seen)->toBe([['write_state' => 'locked_for_import', 'active' => BRF_FIRST, 'status' => 'pending']]);

    expect(brfStoredFacts($owner->id))->toBe($before)
        ->and($operation->status)->toBe(ImportOperation::STATUS_FAILED)
        ->and($operation->errorCode)->toBe(ImportOperation::ERROR_RESTORE_FAILED)
        ->and($operation->toEpoch)->toBeNull()
        ->and($operation->finishedAt?->format(DATE_ATOM))->toBe('2026-12-21T17:30:00+00:00');

    $account = DB::table('account_states')->where('owner_id', $owner->id)->first();
    $stored = DB::table('backup_import_operations')->where('owner_id', $owner->id)->where('id', BRF_FIRST)->first();
    expect($account->write_state)->toBe('open')
        ->and($account->active_import_operation_id)->toBeNull()
        ->and((int) $account->data_epoch)->toBe(2)
        ->and((int) $account->account_revision)->toBe(11)
        ->and($stored->status)->toBe('failed')
        ->and($stored->error_code)->toBe('restore_failed');

    // Neither the exception text nor the backup content reaches the log.
    Log::shouldNotHaveReceived('error');
    Log::shouldNotHaveReceived('warning');
    Log::shouldNotHaveReceived('info');
});

test('a constraint violation inside the replacement rolls everything back and fails the operation with a safe code', function () {
    $owner = brfOwner();
    $before = brfStoredFacts($owner->id);
    $observed = brfObserveRollback($owner->id, BRF_FIRST);

    // BackupValidator refuses every file PostgreSQL would refuse, so the
    // violation comes from inside: a row that takes the ID of the backup's
    // daily-record challenge makes a later insert of the replacement fail.
    app()->instance(RestoreFaultInjector::class, new class implements RestoreFaultInjector
    {
        public function beforeReplacement(int $ownerId, string $operationId): void {}

        public function afterDeletes(int $ownerId, string $operationId): void
        {
            DB::table('challenges')->insert([
                'id' => '3b000000-0000-4000-8000-000000000021', 'owner_id' => $ownerId, 'name' => 'Trùng ID', 'description' => null,
                'start_date' => '2026-12-01', 'archived_on' => null, 'row_version' => 1, 'created_at' => '2026-12-01 01:00:00', 'updated_at' => '2026-12-01 01:00:00',
            ]);
        }
    });
    $operation = brfRestore($owner, brfFile(), BRF_FIRST);

    expect($observed->seen)->toBe([['write_state' => 'locked_for_import', 'active' => BRF_FIRST, 'status' => 'pending']])
        ->and(brfStoredFacts($owner->id))->toBe($before)
        ->and($operation->status)->toBe(ImportOperation::STATUS_FAILED)
        ->and($operation->errorCode)->toBe(ImportOperation::ERROR_CONSTRAINT_VIOLATION);

    $account = DB::table('account_states')->where('owner_id', $owner->id)->first();
    expect($account->write_state)->toBe('open')
        ->and($account->active_import_operation_id)->toBeNull()
        ->and(DB::table('backup_import_operations')->where('id', BRF_FIRST)->value('error_code'))->toBe('restore_constraint_violation');
});

test('after a failed restore a new restore can succeed', function () {
    $owner = brfOwner();
    brfFailAfterDeletes();
    $failed = brfRestore($owner, brfFile(), BRF_FIRST);
    app()->instance(RestoreFaultInjector::class, new NoRestoreFault);

    $succeeded = brfRestore($owner, brfFile(), BRF_SECOND);

    $account = DB::table('account_states')->where('owner_id', $owner->id)->first();
    expect($failed->status)->toBe(ImportOperation::STATUS_FAILED)
        ->and($succeeded->status)->toBe(ImportOperation::STATUS_SUCCEEDED)
        ->and($succeeded->fromEpoch)->toBe(2)
        ->and($succeeded->toEpoch)->toBe(3)
        ->and((int) $account->data_epoch)->toBe(3)
        ->and((int) $account->account_revision)->toBe(12)
        ->and($account->write_state)->toBe('open')
        ->and(DB::table('notebooks')->where('owner_id', $owner->id)->pluck('name')->all())->toBe(['Sổ từ backup'])
        ->and(DB::table('backup_import_operations')->where('owner_id', $owner->id)->orderBy('created_at')->pluck('status')->all())->toEqualCanonicalizing(['failed', 'succeeded']);
});

test('the locked failure step fails its own pending operation but reopens only a fence that operation holds', function () {
    $owner = brfOwner();
    $bytes = brfFile();
    app(StartRestoreUseCase::class)->execute($owner->id, BRF_FIRST, 2, hash('sha256', $bytes), $bytes);
    // The fence is held without this operation (the e2e helper and older tests set it this way).
    DB::table('account_states')->where('owner_id', $owner->id)->update(['active_import_operation_id' => null]);

    $operation = app(ReconcileImportOperation::class)
        ->failUnderLock(DB::connection(), $owner->id, BRF_FIRST, ImportOperation::ERROR_RESTORE_FAILED, requireExpiredLease: false);

    expect($operation?->status)->toBe(ImportOperation::STATUS_FAILED)
        ->and(DB::table('account_states')->where('owner_id', $owner->id)->value('write_state'))->toBe('locked_for_import');
});

test('a replacement whose operation no longer holds the fence writes nothing and reopens no fence', function () {
    $owner = brfOwner();
    brfFailAfterDeletes();
    $bytes = brfFile();
    $started = app(StartRestoreUseCase::class)->execute($owner->id, BRF_FIRST, 2, hash('sha256', $bytes), $bytes);

    // Another step already decided this operation and the fence was handed on
    // (simulated): the late replacement must not write and must not reopen it.
    DB::table('account_states')->where('owner_id', $owner->id)->update(['active_import_operation_id' => null]);
    DB::table('backup_import_operations')->where('id', BRF_FIRST)->update(['status' => 'failed', 'error_code' => 'restore_interrupted', 'finished_at' => '2026-12-21 17:30:00+00']);

    $operation = app(ReplaceDatasetUseCase::class)->execute($owner->id, BRF_FIRST, $started['snapshot']);

    expect($operation->status)->toBe(ImportOperation::STATUS_FAILED)
        ->and($operation->errorCode)->toBe(ImportOperation::ERROR_INTERRUPTED)
        ->and(DB::table('account_states')->where('owner_id', $owner->id)->value('write_state'))->toBe('locked_for_import')
        ->and(DB::table('notebooks')->where('owner_id', $owner->id)->pluck('name')->all())->toBe(['Sổ trước import']);
});

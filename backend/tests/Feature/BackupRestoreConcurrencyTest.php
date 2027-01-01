<?php

use App\Models\User;
use App\Modules\Backup\Application\ReplaceDatasetUseCase;
use App\Modules\Backup\Application\StartRestoreUseCase;
use App\Modules\Backup\Contracts\RestoreFaultInjector;
use App\Modules\Backup\Domain\CanonicalJson;
use App\Modules\Backup\Domain\Exceptions\ImportRejectedException;
use App\Modules\Backup\Domain\ImportOperation;
use App\Modules\Challenges\Application\UseCases\GetChallengeListQuery;
use App\Modules\Events\Application\Commands\CreateEventCommand;
use App\Modules\Events\Application\UseCases\CreateEventUseCase;
use App\Modules\Events\Domain\Exceptions\InvalidEventException;
use App\Modules\Identity\Contracts\Clock;
use App\Modules\Notes\Application\Commands\CreateNotebookCommand;
use App\Modules\Notes\Application\UseCases\CreateNotebookUseCase;
use App\Modules\Notes\Domain\Exceptions\StaleDataEpochException;
use App\Modules\Notes\Domain\Exceptions\WriteFenceActiveException;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

/*
 * Two PostgreSQL sessions (pgsql and pgsql_second) contend for the
 * account_states row lock, so these tests commit their data and clean up
 * instead of wrapping each test in RefreshDatabase.
 */

const BRC_FIRST = '40000000-0000-4000-8000-000000000001';

const BRC_SECOND = '40000000-0000-4000-8000-000000000002';

function resetBackupRestoreConcurrencyTables(): void
{
    DB::connection('pgsql')->table('account_states')->update(['active_import_operation_id' => null]);
    DB::connection('pgsql')->table('backup_import_operations')->delete();
    foreach (['events', 'mutation_commands', 'notes', 'notebooks', 'challenge_daily_records', 'challenge_target_periods', 'challenges', 'account_states', 'users'] as $table) {
        DB::connection('pgsql')->table($table)->delete();
    }
}

beforeEach(function () {
    config(['database.connections.pgsql_second' => config('database.connections.pgsql')]);
    TestCase::assertSafeTestDatabase('pgsql_second');
    DB::setDefaultConnection('pgsql');
    resetBackupRestoreConcurrencyTables();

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
    resetBackupRestoreConcurrencyTables();
});

function brcOwner(): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 4,
        'data_epoch' => 1,
        'write_state' => 'open',
    ]);
    DB::table('notebooks')->insert([
        'id' => '4a000000-0000-4000-8000-000000000001', 'owner_id' => $owner->id, 'name' => 'Ghi chú nhanh', 'is_default' => true,
        'row_version' => 1, 'created_at' => '2026-10-01 00:00:00', 'updated_at' => '2026-10-01 00:00:00',
    ]);

    return $owner;
}

function brcFile(string $notebookName = 'Sổ từ backup'): string
{
    $data = [
        'notebooks' => [
            ['id' => '4b000000-0000-4000-8000-000000000001', 'name' => $notebookName, 'is_default' => true, 'created_at' => '2026-11-01T08:00:00Z', 'updated_at' => '2026-11-01T08:00:00Z'],
        ],
        'notes' => [],
        'challenges' => [],
        'challenge_target_periods' => [],
        'challenge_daily_records' => [],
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

/** @return array{operation: ImportOperation, snapshot: array<mixed>|null, replayed: bool} */
function brcStart(User $owner, string $operationId = BRC_FIRST, ?string $bytes = null, int $epoch = 1): array
{
    $bytes ??= brcFile();

    return app(StartRestoreUseCase::class)->execute($owner->id, $operationId, $epoch, hash('sha256', $bytes), $bytes);
}

function brcCreateNotebook(User $owner, string $name): array
{
    return app(CreateNotebookUseCase::class)->execute(new CreateNotebookCommand(
        ownerId: $owner->id,
        commandId: (string) Str::uuid(),
        dataEpoch: 1,
        name: $name,
    ));
}

test('a product write that holds the account lock finishes before the fence is set', function () {
    $owner = brcOwner();
    $conn1 = DB::connection('pgsql');
    $conn2 = DB::connection('pgsql_second');

    // The product write is admitted and still in flight: its transaction holds the account lock.
    $conn1->beginTransaction();
    brcCreateNotebook($owner, 'Ghi trước import');

    // The restore start on a second session must wait for it, so no fence and no operation appear meanwhile.
    $conn2->statement("SET lock_timeout = '200ms'");
    DB::setDefaultConnection('pgsql_second');
    try {
        brcStart($owner);
        $this->fail('Expected the start step to wait on the account-row lock.');
    } catch (QueryException $exception) {
        expect($exception->getCode())->toBe('55P03');
    }
    expect($conn2->table('backup_import_operations')->count())->toBe(0)
        ->and($conn2->table('account_states')->where('owner_id', $owner->id)->value('write_state'))->toBe('open');

    // The write commits with the account revision it was admitted under, then the start step proceeds.
    $conn1->commit();
    $started = brcStart($owner);

    expect($started['operation']->status)->toBe(ImportOperation::STATUS_PENDING)
        ->and($conn2->table('notebooks')->where('owner_id', $owner->id)->where('name', 'Ghi trước import')->exists())->toBeTrue()
        ->and((int) $conn2->table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(5)
        ->and($conn2->table('account_states')->where('owner_id', $owner->id)->value('write_state'))->toBe('locked_for_import');

    $finished = app(ReplaceDatasetUseCase::class)->execute($owner->id, BRC_FIRST, $started['snapshot']);

    // The admitted write is part of the replaced dataset, not written behind the restore.
    expect($finished->status)->toBe(ImportOperation::STATUS_SUCCEEDED)
        ->and($conn2->table('notebooks')->where('owner_id', $owner->id)->pluck('name')->all())->toBe(['Sổ từ backup'])
        ->and((int) $conn2->table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(6);
});

test('a write that arrives while the fence is set is refused with write_fence_active and changes nothing', function () {
    $owner = brcOwner();
    brcStart($owner);
    $notebooksBefore = DB::table('notebooks')->where('owner_id', $owner->id)->get()->toJson();

    expect(fn () => brcCreateNotebook($owner, 'Ghi trong lúc import'))->toThrow(WriteFenceActiveException::class);
    expect(fn () => app(CreateEventUseCase::class)->execute(new CreateEventCommand(
        ownerId: $owner->id,
        commandId: (string) Str::uuid(),
        dataEpoch: 1,
        name: 'Sự kiện trong lúc import',
        description: null,
        startLocal: '2026-12-22T09:00',
        endLocal: '2026-12-22T10:00',
    )))->toThrow(fn (InvalidEventException $e) => expect($e->reason)->toBe(InvalidEventException::WRITE_FENCE_ACTIVE));

    $account = DB::table('account_states')->where('owner_id', $owner->id)->first();
    expect(DB::table('notebooks')->where('owner_id', $owner->id)->get()->toJson())->toBe($notebooksBefore)
        ->and(DB::table('events')->where('owner_id', $owner->id)->count())->toBe(0)
        ->and(DB::table('mutation_commands')->where('owner_id', $owner->id)->count())->toBe(0)
        ->and((int) $account->account_revision)->toBe(4)
        ->and($account->write_state)->toBe('locked_for_import')
        ->and($account->active_import_operation_id)->toBe(BRC_FIRST);
});

test('a write that arrives during the replacement waits for its lock and is then refused under the new epoch', function () {
    $owner = brcOwner();
    $started = brcStart($owner);
    $faults = new class($owner) implements RestoreFaultInjector
    {
        public ?string $sqlState = null;

        public function __construct(private User $owner) {}

        public function beforeReplacement(int $ownerId, string $operationId): void {}

        public function afterDeletes(int $ownerId, string $operationId): void
        {
            $second = DB::connection('pgsql_second');
            $second->statement("SET lock_timeout = '200ms'");
            DB::setDefaultConnection('pgsql_second');
            try {
                brcCreateNotebook($this->owner, 'Ghi giữa lúc thay thế');
            } catch (QueryException $exception) {
                $this->sqlState = (string) $exception->getCode();
            } finally {
                DB::setDefaultConnection('pgsql');
            }
        }
    };
    app()->instance(RestoreFaultInjector::class, $faults);

    $finished = app(ReplaceDatasetUseCase::class)->execute($owner->id, BRC_FIRST, $started['snapshot']);

    // The write could not pass the fence while the replacement held the lock;
    // afterwards it carries the old epoch and is refused as stale.
    expect($faults->sqlState)->toBe('55P03')
        ->and($finished->status)->toBe(ImportOperation::STATUS_SUCCEEDED)
        ->and(fn () => brcCreateNotebook($owner, 'Ghi sau import với epoch cũ'))->toThrow(StaleDataEpochException::class);
    expect(DB::table('notebooks')->where('owner_id', $owner->id)->pluck('name')->all())->toBe(['Sổ từ backup']);
});

test('a second restore while one is pending is refused', function () {
    $owner = brcOwner();
    brcStart($owner, BRC_FIRST);

    expect(fn () => brcStart($owner, BRC_SECOND, brcFile('Một file khác')))
        ->toThrow(fn (ImportRejectedException $e) => expect($e->reason)->toBe(ImportRejectedException::IMPORT_IN_PROGRESS));

    expect(DB::table('backup_import_operations')->where('owner_id', $owner->id)->pluck('id')->all())->toBe([BRC_FIRST])
        ->and(DB::table('account_states')->where('owner_id', $owner->id)->value('active_import_operation_id'))->toBe(BRC_FIRST);
});

test('Story 7.15 AC-6: the challenge list and its progress come from one state when a challenge disappears between the reads', function () {
    $owner = brcOwner();
    $ids = ['4c000000-0000-4000-8000-000000000001', '4c000000-0000-4000-8000-000000000002'];
    foreach ($ids as $index => $id) {
        DB::table('challenges')->insert([
            'id' => $id, 'owner_id' => $owner->id, 'name' => 'Thử thách '.$index, 'description' => null, 'start_date' => '2026-12-01', 'archived_on' => null,
            'row_version' => 1, 'created_at' => "2026-12-01 01:00:0{$index}", 'updated_at' => '2026-12-01 01:00:00',
        ]);
        DB::table('challenge_target_periods')->insert([
            'owner_id' => $owner->id, 'challenge_id' => $id, 'target_days' => 4, 'effective_from' => '2026-12-01',
            'created_at' => '2026-12-01 01:00:00', 'updated_at' => '2026-12-01 01:00:00',
        ]);
    }

    // A second session deletes the first challenge right after the list was read.
    $deleted = false;
    DB::listen(function (QueryExecuted $query) use (&$deleted, $ids): void {
        if ($deleted || $query->connectionName !== 'pgsql' || ! str_starts_with($query->sql, 'select * from "challenges"')) {
            return;
        }
        $deleted = true;
        DB::connection('pgsql_second')->table('challenge_target_periods')->where('challenge_id', $ids[0])->delete();
        DB::connection('pgsql_second')->table('challenges')->where('id', $ids[0])->delete();
    });

    $this->actingAs($owner)->getJson('/api/v1/challenges')
        ->assertOk()
        ->assertJsonCount(2, 'challenges')
        ->assertJsonPath('challenges.0.id', $ids[0])
        ->assertJsonPath('challenges.0.target_days', 4);
    expect($deleted)->toBeTrue()
        ->and(DB::transactionLevel())->toBe(0);

    // The next read sees the new state.
    $this->getJson('/api/v1/challenges')->assertOk()->assertJsonCount(1, 'challenges')->assertJsonPath('challenges.0.id', $ids[1]);

    // Inside an open transaction the list uses that transaction and leaves it open.
    DB::beginTransaction();
    DB::table('challenges')->where('id', $ids[1])->update(['name' => 'Chưa commit']);
    $list = app(GetChallengeListQuery::class)->execute($owner->id);
    expect(array_column($list, 'name'))->toBe(['Chưa commit'])
        ->and(DB::transactionLevel())->toBe(1);
    DB::rollBack();
});

test('two starts with the same operation ID leave one operation', function () {
    $owner = brcOwner();
    $conn1 = DB::connection('pgsql');
    $conn2 = DB::connection('pgsql_second');

    // The resend arrives while a product write still holds the account lock, so both starts queue on it.
    $conn1->beginTransaction();
    $conn1->table('account_states')->where('owner_id', $owner->id)->lockForUpdate()->first();
    $conn2->statement("SET lock_timeout = '200ms'");
    DB::setDefaultConnection('pgsql_second');
    try {
        brcStart($owner);
        $this->fail('Expected the start step to wait on the account-row lock.');
    } catch (QueryException $exception) {
        expect($exception->getCode())->toBe('55P03');
    }
    $conn1->commit();

    $first = brcStart($owner);
    $second = brcStart($owner);

    expect($first['replayed'])->toBeFalse()
        ->and($second['replayed'])->toBeTrue()
        ->and($second['operation'])->toEqual($first['operation'])
        ->and($conn2->table('backup_import_operations')->where('owner_id', $owner->id)->count())->toBe(1)
        ->and($conn2->table('account_states')->where('owner_id', $owner->id)->value('active_import_operation_id'))->toBe(BRC_FIRST);

    // Only the first start's snapshot replaces the data; the replay carries none.
    $finished = app(ReplaceDatasetUseCase::class)->execute($owner->id, BRC_FIRST, $first['snapshot']);
    $third = brcStart($owner);
    expect($second['snapshot'])->toBeNull()
        ->and($third['operation'])->toEqual($finished)
        ->and((int) $conn2->table('account_states')->where('owner_id', $owner->id)->value('data_epoch'))->toBe(2);
});

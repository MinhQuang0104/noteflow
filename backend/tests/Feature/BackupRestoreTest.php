<?php

use App\Models\User;
use App\Modules\Backup\Application\ExportBackupQuery;
use App\Modules\Backup\Application\ReplaceDatasetUseCase;
use App\Modules\Backup\Application\StartRestoreUseCase;
use App\Modules\Backup\Contracts\RestoreFaultInjector;
use App\Modules\Backup\Domain\CanonicalJson;
use App\Modules\Backup\Domain\Exceptions\ImportRejectedException;
use App\Modules\Backup\Domain\Exceptions\InvalidBackupException;
use App\Modules\Backup\Domain\ImportOperation;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/*
 * Restore owns its transactions (the start step must commit before the
 * replacement), so these tests commit their data and clean up instead of
 * wrapping each test in RefreshDatabase.
 */

const BRS_FACT_TABLES = ['notebooks', 'notes', 'challenges', 'challenge_target_periods', 'challenge_daily_records', 'events'];

const BRS_OPERATION = '20000000-0000-4000-8000-000000000001';

function resetBackupRestoreTables(): void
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
    DB::table('personal_access_tokens')->delete();
    DB::table('sessions')->delete();
    DB::table('users')->delete();
}

beforeEach(function () {
    config(['database.connections.pgsql_second' => config('database.connections.pgsql')]);
    TestCase::assertSafeTestDatabase('pgsql_second');
    DB::setDefaultConnection('pgsql');
    resetBackupRestoreTables();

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
    resetBackupRestoreTables();
});

function brsOwner(int $epoch = 3, int $revision = 7, string $writeState = 'open'): User
{
    // Only one user may be the owner (users_single_owner); another account is a plain user with account state.
    $owner = User::query()->where('is_owner', true)->exists()
        ? User::factory()->create(['is_owner' => false])
        : User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => $revision,
        'data_epoch' => $epoch,
        'write_state' => $writeState,
    ]);

    return $owner;
}

/** The facts the owner has before the restore: they must all be gone afterwards. */
function brsSeedCurrentFacts(User $owner): void
{
    DB::table('notebooks')->insert([
        ['id' => '2a000000-0000-4000-8000-000000000001', 'owner_id' => $owner->id, 'name' => 'Sổ cũ', 'is_default' => true, 'row_version' => 5, 'created_at' => '2026-10-01 00:00:00', 'updated_at' => '2026-10-01 00:00:00'],
        ['id' => '2a000000-0000-4000-8000-000000000002', 'owner_id' => $owner->id, 'name' => 'Sổ phụ cũ', 'is_default' => false, 'row_version' => 2, 'created_at' => '2026-10-02 00:00:00', 'updated_at' => '2026-10-02 00:00:00'],
    ]);
    DB::table('notes')->insert([
        'id' => '2a000000-0000-4000-8000-000000000011', 'owner_id' => $owner->id, 'notebook_id' => '2a000000-0000-4000-8000-000000000002',
        'title' => 'Ghi chú cũ', 'body' => 'Nội dung cũ', 'row_version' => 4, 'content_version' => 3, 'membership_version' => 2,
        'created_at' => '2026-10-03 00:00:00', 'updated_at' => '2026-10-03 00:00:00',
    ]);
    DB::table('challenges')->insert([
        'id' => '2a000000-0000-4000-8000-000000000021', 'owner_id' => $owner->id, 'name' => 'Thử thách cũ', 'description' => null,
        'start_date' => '2026-10-05', 'archived_on' => null, 'row_version' => 3, 'created_at' => '2026-10-05 00:00:00', 'updated_at' => '2026-10-05 00:00:00',
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => '2a000000-0000-4000-8000-000000000021', 'target_days' => 2, 'effective_from' => '2026-10-05',
        'created_at' => '2026-10-05 00:00:00', 'updated_at' => '2026-10-05 00:00:00',
    ]);
    DB::table('challenge_daily_records')->insert([
        'owner_id' => $owner->id, 'challenge_id' => '2a000000-0000-4000-8000-000000000021', 'local_date' => '2026-10-06', 'is_done' => true, 'journal' => null,
        'completion_version' => 3, 'journal_version' => 0, 'row_version' => 3, 'created_at' => '2026-10-06 00:00:00', 'updated_at' => '2026-10-06 00:00:00',
    ]);
    DB::table('events')->insert([
        'id' => '2a000000-0000-4000-8000-000000000031', 'owner_id' => $owner->id, 'name' => 'Sự kiện cũ', 'description' => null,
        'starts_at' => '2026-10-07 01:00:00+00', 'ends_at' => '2026-10-07 02:00:00+00', 'row_version' => 2,
        'created_at' => '2026-10-07 00:00:00+00', 'updated_at' => '2026-10-07 00:00:00+00',
    ]);
}

/** @return array<string, list<array<string, mixed>>> the data section of the backup file restored by these tests */
function brsSnapshotData(): array
{
    return [
        'notebooks' => [
            ['id' => '2b000000-0000-4000-8000-000000000001', 'name' => 'Ghi chú nhanh', 'is_default' => true, 'created_at' => '2026-11-01T08:00:00Z', 'updated_at' => '2026-11-01T08:00:00Z'],
            ['id' => '2b000000-0000-4000-8000-000000000002', 'name' => 'Công việc', 'is_default' => false, 'created_at' => '2026-11-02T08:00:00Z', 'updated_at' => '2026-11-03T09:00:00Z'],
        ],
        'notes' => [
            ['id' => '2b000000-0000-4000-8000-000000000011', 'notebook_id' => '2b000000-0000-4000-8000-000000000002', 'title' => 'Kế hoạch', 'body' => "Dòng 1\nDòng 2 😀", 'created_at' => '2026-11-04T10:00:00Z', 'updated_at' => '2026-11-05T10:00:00Z'],
        ],
        'challenges' => [
            ['id' => '2b000000-0000-4000-8000-000000000021', 'name' => 'Chạy bộ', 'description' => 'Mỗi sáng', 'start_date' => '2026-12-01', 'archived_on' => null, 'created_at' => '2026-12-01T01:00:00Z', 'updated_at' => '2026-12-14T01:00:00Z'],
        ],
        'challenge_target_periods' => [
            ['challenge_id' => '2b000000-0000-4000-8000-000000000021', 'effective_from' => '2026-12-01', 'target_days' => 3],
            ['challenge_id' => '2b000000-0000-4000-8000-000000000021', 'effective_from' => '2026-12-28', 'target_days' => 5],
        ],
        'challenge_daily_records' => [
            ['challenge_id' => '2b000000-0000-4000-8000-000000000021', 'local_date' => '2026-12-01', 'is_done' => true, 'journal' => null],
            ['challenge_id' => '2b000000-0000-4000-8000-000000000021', 'local_date' => '2026-12-02', 'is_done' => false, 'journal' => 'Chỉ ghi nhật ký'],
        ],
        'events' => [
            ['id' => '2b000000-0000-4000-8000-000000000031', 'name' => 'Họp nhóm', 'description' => null, 'starts_at' => '2026-12-21T16:00:00Z', 'ends_at' => '2026-12-21T18:00:00Z', 'created_at' => '2026-12-20T00:00:00Z', 'updated_at' => '2026-12-20T01:00:00Z'],
        ],
    ];
}

/** @param  array<string, list<array<string, mixed>>>  $data */
function brsFile(array $data, string $timezone = 'Asia/Ho_Chi_Minh'): string
{
    return json_encode([
        'format' => 'noteflow-backup',
        'schema_version' => 1,
        'exported_at' => '2026-12-21T09:00:00Z',
        'timezone' => $timezone,
        'counts' => array_map(count(...), $data),
        'payload_sha256' => CanonicalJson::sha256($data),
        'data' => $data,
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
}

/** @return array<string, string> every fact table of the owner and its account state, as stored */
function brsStoredState(int $ownerId): array
{
    $state = [];
    foreach (BRS_FACT_TABLES as $table) {
        $state[$table] = DB::table($table)->where('owner_id', $ownerId)->orderBy('created_at')->get()->toJson();
    }
    $state['account_states'] = DB::table('account_states')->where('owner_id', $ownerId)->get()->toJson();

    return $state;
}

/** A fault port that records what a second connection sees just before the replacement deletes anything. */
function brsObservingFaults(): object
{
    $faults = new class implements RestoreFaultInjector
    {
        public ?object $operation = null;

        public ?object $account = null;

        public int $secondConnectionFacts = 0;

        public function beforeReplacement(int $ownerId, string $operationId): void
        {
            $second = DB::connection('pgsql_second');
            $this->operation = $second->table('backup_import_operations')->where('owner_id', $ownerId)->where('id', $operationId)->first();
            $this->account = $second->table('account_states')->where('owner_id', $ownerId)->first();
            $this->secondConnectionFacts = $second->table('notebooks')->where('owner_id', $ownerId)->count();
        }

        public function afterDeletes(int $ownerId, string $operationId): void {}
    };
    app()->instance(RestoreFaultInjector::class, $faults);

    return $faults;
}

function brsStart(User $owner, string $bytes, int $epoch = 3, ?string $fingerprint = null, string $operationId = BRS_OPERATION): array
{
    return app(StartRestoreUseCase::class)->execute($owner->id, $operationId, $epoch, $fingerprint ?? hash('sha256', $bytes), $bytes);
}

test('the start step commits the pending operation and the fence before the replacement begins', function () {
    $owner = brsOwner();
    brsSeedCurrentFacts($owner);
    $faults = brsObservingFaults();
    $bytes = brsFile(brsSnapshotData());

    $started = brsStart($owner, $bytes);

    // Committed: a second PostgreSQL session already sees the operation and the fence.
    $second = DB::connection('pgsql_second');
    $operation = $second->table('backup_import_operations')->where('owner_id', $owner->id)->where('id', BRS_OPERATION)->first();
    $account = $second->table('account_states')->where('owner_id', $owner->id)->first();
    expect($started['replayed'])->toBeFalse()
        ->and($started['operation']->status)->toBe(ImportOperation::STATUS_PENDING)
        ->and($started['operation']->fromEpoch)->toBe(3)
        ->and($started['operation']->leaseExpiresAt->format(DATE_ATOM))->toBe('2026-12-21T17:32:00+00:00')
        ->and($operation->status)->toBe('pending')
        ->and($operation->fingerprint)->toBe(hash('sha256', $bytes))
        ->and((int) $operation->schema_version)->toBe(1)
        ->and((int) $operation->from_epoch)->toBe(3)
        ->and($operation->to_epoch)->toBeNull()
        ->and($operation->finished_at)->toBeNull()
        ->and($account->write_state)->toBe('locked_for_import')
        ->and($account->active_import_operation_id)->toBe(BRS_OPERATION)
        ->and((int) $account->data_epoch)->toBe(3)
        ->and($second->table('notebooks')->where('owner_id', $owner->id)->count())->toBe(2);

    $finished = app(ReplaceDatasetUseCase::class)->execute($owner->id, BRS_OPERATION, $started['snapshot']);

    // Inside the replacement, before any delete, the second session saw the committed start state and the old facts.
    expect($faults->operation?->status)->toBe('pending')
        ->and($faults->account?->write_state)->toBe('locked_for_import')
        ->and($faults->account?->active_import_operation_id)->toBe(BRS_OPERATION)
        ->and($faults->secondConnectionFacts)->toBe(2)
        ->and($finished->status)->toBe(ImportOperation::STATUS_SUCCEEDED);
});

test('a successful replacement leaves exactly the snapshot facts, new epoch and revision and an open fence', function () {
    $owner = brsOwner();
    brsSeedCurrentFacts($owner);
    DB::table('mutation_commands')->insert([
        'owner_id' => $owner->id, 'data_epoch' => 3, 'command_id' => '2a000000-0000-4000-8000-000000000091', 'command_type' => 'create_note',
        'request_hash' => str_repeat('c', 64), 'resource_id' => null, 'response_payload' => '{}', 'response_status' => 201, 'created_at' => '2026-10-03 00:00:00',
    ]);
    $passwordBefore = DB::table('users')->where('id', $owner->id)->value('password');
    $data = brsSnapshotData();
    $bytes = brsFile($data);

    $started = brsStart($owner, $bytes);
    $finished = app(ReplaceDatasetUseCase::class)->execute($owner->id, BRS_OPERATION, $started['snapshot']);

    // The export of the restored owner holds exactly the snapshot.
    $export = app(ExportBackupQuery::class)->execute($owner->id)['snapshot'];
    expect($export['data'])->toBe($data)
        ->and($export['payload_sha256'])->toBe(CanonicalJson::sha256($data))
        ->and($export['timezone'])->toBe('Asia/Ho_Chi_Minh');

    expect(DB::table('notebooks')->where('owner_id', $owner->id)->where('is_default', true)->count())->toBe(1)
        ->and(DB::table('notebooks')->where('id', '2a000000-0000-4000-8000-000000000001')->exists())->toBeFalse()
        ->and(DB::table('notebooks')->where('owner_id', $owner->id)->pluck('row_version')->unique()->values()->all())->toBe([1])
        ->and(DB::table('notes')->where('owner_id', $owner->id)->get(['row_version', 'content_version', 'membership_version'])->map(fn ($r) => [(int) $r->row_version, (int) $r->content_version, (int) $r->membership_version])->all())->toBe([[1, 1, 1]])
        ->and(DB::table('challenges')->where('owner_id', $owner->id)->pluck('row_version')->all())->toBe([1])
        ->and(DB::table('challenge_daily_records')->where('owner_id', $owner->id)->orderBy('local_date')->get(['row_version', 'completion_version', 'journal_version'])->map(fn ($r) => [(int) $r->row_version, (int) $r->completion_version, (int) $r->journal_version])->all())->toBe([[1, 1, 0], [1, 1, 1]])
        ->and(DB::table('events')->where('owner_id', $owner->id)->pluck('row_version')->all())->toBe([1]);

    $account = DB::table('account_states')->where('owner_id', $owner->id)->first();
    $operation = DB::table('backup_import_operations')->where('owner_id', $owner->id)->where('id', BRS_OPERATION)->first();
    expect((int) $account->data_epoch)->toBe(4)
        ->and((int) $account->account_revision)->toBe(8)
        ->and($account->timezone)->toBe('Asia/Ho_Chi_Minh')
        ->and($account->write_state)->toBe('open')
        ->and($account->active_import_operation_id)->toBeNull()
        ->and($operation->status)->toBe('succeeded')
        ->and((int) $operation->to_epoch)->toBe(4)
        ->and($operation->finished_at)->not->toBeNull()
        ->and($operation->error_code)->toBeNull()
        ->and($finished->status)->toBe(ImportOperation::STATUS_SUCCEEDED)
        ->and($finished->toEpoch)->toBe(4)
        ->and($finished->finishedAt?->format(DATE_ATOM))->toBe('2026-12-21T17:30:00+00:00');

    // Users, credentials and the epoch-keyed ledger are never replaced.
    expect(DB::table('users')->where('id', $owner->id)->value('password'))->toBe($passwordBefore)
        ->and(DB::table('mutation_commands')->where('owner_id', $owner->id)->where('data_epoch', 3)->count())->toBe(1);
});

test('the replacement touches no other owner', function () {
    $owner = brsOwner();
    $other = brsOwner(epoch: 5, revision: 9);
    brsSeedCurrentFacts($other);
    $otherBefore = brsStoredState($other->id);
    $bytes = brsFile(brsSnapshotData());

    $started = brsStart($owner, $bytes);
    app(ReplaceDatasetUseCase::class)->execute($owner->id, BRS_OPERATION, $started['snapshot']);

    expect(brsStoredState($other->id))->toBe($otherBefore);
});

test('a stale data_epoch is rejected with no operation and no fence', function () {
    $owner = brsOwner(epoch: 3);
    $before = brsStoredState($owner->id);

    expect(fn () => brsStart($owner, brsFile(brsSnapshotData()), epoch: 2))
        ->toThrow(fn (ImportRejectedException $e) => expect($e->reason)->toBe(ImportRejectedException::STALE_DATA_EPOCH));

    expect(DB::table('backup_import_operations')->count())->toBe(0)
        ->and(brsStoredState($owner->id))->toBe($before);
});

test('a write_state other than open is rejected with no operation and no new fence', function () {
    $owner = brsOwner(writeState: 'locked_for_import');
    $before = brsStoredState($owner->id);

    expect(fn () => brsStart($owner, brsFile(brsSnapshotData())))
        ->toThrow(fn (ImportRejectedException $e) => expect($e->reason)->toBe(ImportRejectedException::IMPORT_IN_PROGRESS));

    expect(DB::table('backup_import_operations')->count())->toBe(0)
        ->and(DB::table('account_states')->where('owner_id', $owner->id)->value('active_import_operation_id'))->toBeNull()
        ->and(brsStoredState($owner->id))->toBe($before);
});

test('a fingerprint that differs from the file is rejected with no operation and no fence', function (string $fingerprint) {
    $owner = brsOwner();
    $before = brsStoredState($owner->id);

    expect(fn () => brsStart($owner, brsFile(brsSnapshotData()), fingerprint: $fingerprint))
        ->toThrow(fn (ImportRejectedException $e) => expect($e->reason)->toBe(ImportRejectedException::FINGERPRINT_MISMATCH));

    expect(DB::table('backup_import_operations')->count())->toBe(0)
        ->and(brsStoredState($owner->id))->toBe($before);
})->with([
    'another file' => [hash('sha256', 'another file')],
    'upper case' => [strtoupper(hash('sha256', 'x'))],
    'not a digest' => ['abc'],
]);

test('an invalid file is rejected with no operation and no fence', function (string $bytes, string $reason) {
    $owner = brsOwner();
    $before = brsStoredState($owner->id);

    expect(fn () => brsStart($owner, $bytes))
        ->toThrow(fn (InvalidBackupException $e) => expect($e->reason)->toBe($reason));

    expect(DB::table('backup_import_operations')->count())->toBe(0)
        ->and(brsStoredState($owner->id))->toBe($before);
})->with([
    'unreadable JSON' => ['{"format": ', 'unreadable'],
    'not an object' => ['"backup"', 'invalid_format'],
    'no default notebook' => [fn () => brsFile([...brsSnapshotData(), 'notebooks' => [['id' => '2b000000-0000-4000-8000-000000000002', 'name' => 'Công việc', 'is_default' => false, 'created_at' => '2026-11-02T08:00:00Z', 'updated_at' => '2026-11-02T08:00:00Z']], 'notes' => []]), 'no_default_notebook'],
    'a tampered payload' => [fn () => str_replace('Kế hoạch', 'Kế hoạch!', brsFile(brsSnapshotData())), 'payload_sha256_mismatch'],
]);

test('the same operation ID with the same file replays the operation, and with another file is refused', function () {
    $owner = brsOwner();
    $bytes = brsFile(brsSnapshotData());
    $started = brsStart($owner, $bytes);
    $finished = app(ReplaceDatasetUseCase::class)->execute($owner->id, BRS_OPERATION, $started['snapshot']);

    // The account moved to epoch 4; the resend still carries epoch 3 and gets the stored result.
    $replay = brsStart($owner, $bytes, epoch: 3);

    expect($replay['replayed'])->toBeTrue()
        ->and($replay['snapshot'])->toBeNull()
        ->and($replay['operation'])->toEqual($finished)
        ->and((int) DB::table('account_states')->where('owner_id', $owner->id)->value('data_epoch'))->toBe(4)
        ->and(DB::table('backup_import_operations')->count())->toBe(1);

    expect(fn () => brsStart($owner, brsFile(brsSnapshotData(), 'Asia/Ho_Chi_Minh').' '))
        ->toThrow(fn (ImportRejectedException $e) => expect($e->reason)->toBe(ImportRejectedException::IDEMPOTENCY_KEY_REUSED));
});

test('a start inside an outer transaction is refused before it locks anything', function () {
    $owner = brsOwner();

    DB::beginTransaction();
    try {
        expect(fn () => brsStart($owner, brsFile(brsSnapshotData())))
            ->toThrow(LogicException::class, 'The restore start step must run in its own transaction.');
    } finally {
        DB::rollBack();
    }
    expect(DB::table('backup_import_operations')->count())->toBe(0);
});

test('an operation ID that is not a lowercase UUID is refused', function () {
    $owner = brsOwner();

    expect(fn () => brsStart($owner, brsFile(brsSnapshotData()), operationId: 'not-a-uuid'))
        ->toThrow(InvalidArgumentException::class);
});

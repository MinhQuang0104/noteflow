<?php

use App\Models\User;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;

/*
 * Each rejected statement aborts its transaction in PostgreSQL, so these tests
 * commit their rows and clean up instead of wrapping each test in
 * RefreshDatabase.
 */

function resetImportOperationPersistenceTables(): void
{
    DB::table('account_states')->update(['active_import_operation_id' => null]);
    DB::table('backup_import_operations')->delete();
    DB::table('account_states')->delete();
    DB::table('users')->delete();
}

beforeEach(function () {
    DB::setDefaultConnection('pgsql');
    resetImportOperationPersistenceTables();
});

afterEach(function () {
    while (DB::connection('pgsql')->transactionLevel() > 0) {
        DB::connection('pgsql')->rollBack();
    }
    resetImportOperationPersistenceTables();
});

/** Only one user may be the owner (users_single_owner); further accounts are plain users with account state. */
function iopOwner(string $writeState = 'open'): User
{
    $owner = User::query()->where('is_owner', true)->exists()
        ? User::factory()->create(['is_owner' => false])
        : User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 0,
        'data_epoch' => 1,
        'write_state' => $writeState,
    ]);

    return $owner;
}

/** @return array<string, mixed> */
function iopOperation(int $ownerId, string $id, array $overrides = []): array
{
    return [
        'owner_id' => $ownerId,
        'id' => $id,
        'status' => 'pending',
        'fingerprint' => str_repeat('a', 64),
        'schema_version' => 1,
        'from_epoch' => 1,
        'to_epoch' => null,
        'error_code' => null,
        'lease_expires_at' => '2026-12-22 00:02:00+00',
        'created_at' => '2026-12-22 00:00:00+00',
        'finished_at' => null,
        ...$overrides,
    ];
}

function iopSqlState(Closure $statement): ?string
{
    try {
        $statement();
    } catch (QueryException $exception) {
        return (string) $exception->getCode();
    }

    return null;
}

const IOP_FIRST = '10000000-0000-4000-8000-000000000001';
const IOP_SECOND = '10000000-0000-4000-8000-000000000002';

test('a pending, a succeeded and a failed operation with their own fields are stored', function () {
    $owner = iopOwner();

    DB::table('backup_import_operations')->insert([
        iopOperation($owner->id, IOP_FIRST),
        iopOperation($owner->id, IOP_SECOND, ['status' => 'succeeded', 'to_epoch' => 2, 'finished_at' => '2026-12-22 00:01:00+00']),
        iopOperation($owner->id, '10000000-0000-4000-8000-000000000003', ['status' => 'failed', 'error_code' => 'restore_failed', 'finished_at' => '2026-12-22 00:01:00+00']),
    ]);

    expect(DB::table('backup_import_operations')->where('owner_id', $owner->id)->count())->toBe(3);
});

test('PostgreSQL rejects an unknown status', function () {
    $owner = iopOwner();

    expect(iopSqlState(fn () => DB::table('backup_import_operations')->insert(iopOperation($owner->id, IOP_FIRST, ['status' => 'running']))))
        ->toBe('23514')
        ->and(DB::table('backup_import_operations')->count())->toBe(0);
});

test('PostgreSQL rejects status fields that do not match the status', function (array $overrides) {
    $owner = iopOwner();

    expect(iopSqlState(fn () => DB::table('backup_import_operations')->insert(iopOperation($owner->id, IOP_FIRST, $overrides))))
        ->toBe('23514');
})->with([
    'pending with a result epoch' => [['to_epoch' => 2]],
    'pending with an error' => [['error_code' => 'restore_failed']],
    'succeeded without to_epoch' => [['status' => 'succeeded', 'finished_at' => '2026-12-22 00:01:00+00']],
    'succeeded without a later epoch' => [['status' => 'succeeded', 'to_epoch' => 1, 'finished_at' => '2026-12-22 00:01:00+00']],
    'succeeded without finished_at' => [['status' => 'succeeded', 'to_epoch' => 2]],
    'failed without an error code' => [['status' => 'failed', 'finished_at' => '2026-12-22 00:01:00+00']],
    'failed with a result epoch' => [['status' => 'failed', 'error_code' => 'restore_failed', 'to_epoch' => 2, 'finished_at' => '2026-12-22 00:01:00+00']],
    'a fingerprint that is not lowercase hex' => [['fingerprint' => str_repeat('A', 64)]],
]);

test('PostgreSQL rejects a second pending operation of the same owner', function () {
    $owner = iopOwner();
    DB::table('backup_import_operations')->insert(iopOperation($owner->id, IOP_FIRST));

    expect(iopSqlState(fn () => DB::table('backup_import_operations')->insert(iopOperation($owner->id, IOP_SECOND))))
        ->toBe('23505')
        ->and(DB::table('backup_import_operations')->where('status', 'pending')->count())->toBe(1);
});

test('a finished operation does not block a new pending one, and another owner may reuse the operation ID', function () {
    $owner = iopOwner();
    $other = iopOwner();
    DB::table('backup_import_operations')->insert(iopOperation($owner->id, IOP_FIRST, ['status' => 'failed', 'error_code' => 'restore_failed', 'finished_at' => '2026-12-22 00:01:00+00']));

    DB::table('backup_import_operations')->insert(iopOperation($owner->id, IOP_SECOND));
    DB::table('backup_import_operations')->insert(iopOperation($other->id, IOP_SECOND));

    expect(DB::table('backup_import_operations')->where('status', 'pending')->count())->toBe(2);
});

test('PostgreSQL rejects the same operation ID twice for one owner', function () {
    $owner = iopOwner();
    DB::table('backup_import_operations')->insert(iopOperation($owner->id, IOP_FIRST, ['status' => 'failed', 'error_code' => 'restore_failed', 'finished_at' => '2026-12-22 00:01:00+00']));

    expect(iopSqlState(fn () => DB::table('backup_import_operations')->insert(iopOperation($owner->id, IOP_FIRST))))->toBe('23505');
});

test('an active operation with write_state locked_for_import is stored, and locked_for_import alone stays legal', function () {
    $owner = iopOwner();
    $fenceOnly = iopOwner('locked_for_import');
    DB::table('backup_import_operations')->insert(iopOperation($owner->id, IOP_FIRST));

    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import', 'active_import_operation_id' => IOP_FIRST]);

    expect(DB::table('account_states')->where('owner_id', $owner->id)->value('active_import_operation_id'))->toBe(IOP_FIRST)
        ->and(DB::table('account_states')->where('owner_id', $fenceOnly->id)->value('write_state'))->toBe('locked_for_import')
        ->and(DB::table('account_states')->where('owner_id', $fenceOnly->id)->value('active_import_operation_id'))->toBeNull();
});

test('PostgreSQL rejects an active operation while write_state is open', function () {
    $owner = iopOwner();
    DB::table('backup_import_operations')->insert(iopOperation($owner->id, IOP_FIRST));

    expect(iopSqlState(fn () => DB::table('account_states')->where('owner_id', $owner->id)->update(['active_import_operation_id' => IOP_FIRST])))
        ->toBe('23514');

    // Reopening the fence while the operation stays active is rejected too.
    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import', 'active_import_operation_id' => IOP_FIRST]);
    expect(iopSqlState(fn () => DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'open'])))
        ->toBe('23514')
        ->and(DB::table('account_states')->where('owner_id', $owner->id)->value('write_state'))->toBe('locked_for_import');
});

test('PostgreSQL rejects an active operation of another owner or one that does not exist', function () {
    $owner = iopOwner('locked_for_import');
    $other = iopOwner();
    DB::table('backup_import_operations')->insert(iopOperation($other->id, IOP_FIRST));

    expect(iopSqlState(fn () => DB::table('account_states')->where('owner_id', $owner->id)->update(['active_import_operation_id' => IOP_FIRST])))
        ->toBe('23503')
        ->and(iopSqlState(fn () => DB::table('account_states')->where('owner_id', $owner->id)->update(['active_import_operation_id' => IOP_SECOND])))
        ->toBe('23503')
        ->and(DB::table('account_states')->where('owner_id', $owner->id)->value('active_import_operation_id'))->toBeNull();
});

test('PostgreSQL rejects a write_state outside open and locked_for_import', function (string $writeState) {
    $owner = iopOwner();

    expect(iopSqlState(fn () => DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => $writeState])))
        ->toBe('23514')
        ->and(DB::table('account_states')->where('owner_id', $owner->id)->value('write_state'))->toBe('open');
})->with(['importing', 'locked', '']);

test('the active operation cannot be deleted while it holds the fence, and deleting the owner removes both', function () {
    $owner = iopOwner();
    DB::table('backup_import_operations')->insert(iopOperation($owner->id, IOP_FIRST));
    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import', 'active_import_operation_id' => IOP_FIRST]);

    expect(iopSqlState(fn () => DB::table('backup_import_operations')->where('owner_id', $owner->id)->delete()))->toBe('23503');

    DB::table('users')->where('id', $owner->id)->delete();

    expect(DB::table('backup_import_operations')->count())->toBe(0)
        ->and(DB::table('account_states')->count())->toBe(0);
});

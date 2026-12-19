<?php

use App\Models\User;
use App\Modules\Notes\Application\Commands\CreateNotebookCommand;
use App\Modules\Notes\Application\Commands\CreateNoteCommand;
use App\Modules\Notes\Application\Commands\DeleteNoteCommand;
use App\Modules\Notes\Application\Commands\MoveNoteCommand;
use App\Modules\Notes\Application\Commands\UpdateNoteCommand;
use App\Modules\Notes\Application\DefaultNotebookProvisioner;
use App\Modules\Notes\Application\UseCases\CreateNotebookUseCase;
use App\Modules\Notes\Application\UseCases\CreateNoteUseCase;
use App\Modules\Notes\Application\UseCases\DeleteNoteUseCase;
use App\Modules\Notes\Application\UseCases\MoveNoteUseCase;
use App\Modules\Notes\Application\UseCases\UpdateNoteUseCase;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use PHPUnit\Framework\Assert;
use Tests\TestCase;

function resetNoteConcurrencyTables(): void
{
    DB::table('notes')->delete();
    DB::table('notebooks')->delete();
    DB::table('mutation_commands')->delete();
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

    resetNoteConcurrencyTables();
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

    resetNoteConcurrencyTables();
});

/**
 * @return array{0: User, 1: string}
 */
function committedNoteOwner(): array
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 0,
        'data_epoch' => 1,
        'write_state' => 'open',
    ]);
    app(DefaultNotebookProvisioner::class)->ensure($owner->id);

    return [$owner, (string) DB::table('notebooks')->where('owner_id', $owner->id)->value('id')];
}

test('two concurrent identical create commands leave one note and one account_revision step', function () {
    [$owner, $notebookId] = committedNoteOwner();
    $command = new CreateNoteCommand(
        ownerId: $owner->id,
        commandId: (string) Str::uuid(),
        dataEpoch: 1,
        notebookId: $notebookId,
        title: '',
        body: 'Gửi hai lần',
    );
    $conn1 = DB::connection('pgsql');
    $conn2 = DB::connection('pgsql_second');

    // The first request is still in flight: its transaction holds the account lock.
    $conn1->beginTransaction();
    $first = app(CreateNoteUseCase::class)->execute($command);

    // The duplicate arrives on a second PostgreSQL session and must wait on the account row.
    $conn2->statement("SET lock_timeout = '200ms'");
    DB::setDefaultConnection('pgsql_second');
    try {
        app(CreateNoteUseCase::class)->execute($command);
        $this->fail('Expected the duplicate to wait on the account-row lock.');
    } catch (QueryException $exception) {
        expect($exception->getCode())->toBe('55P03');
    }
    expect($conn2->table('notes')->where('owner_id', $owner->id)->count())->toBe(0);

    $conn1->commit();

    $replay = app(CreateNoteUseCase::class)->execute($command);

    expect($replay)->toEqual($first)
        ->and($conn2->table('notes')->where('owner_id', $owner->id)->count())->toBe(1)
        ->and($conn2->table('mutation_commands')->where('owner_id', $owner->id)->count())->toBe(1)
        ->and((int) $conn2->table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(1);
});

test('two concurrent updates on the same base_version leave one winner and one version conflict', function () {
    [$owner, $notebookId] = committedNoteOwner();
    $noteId = app(CreateNoteUseCase::class)->execute(new CreateNoteCommand(
        ownerId: $owner->id,
        commandId: (string) Str::uuid(),
        dataEpoch: 1,
        notebookId: $notebookId,
        title: 'Gốc',
        body: '',
    ))['note']['id'];
    $update = fn (string $body, string $commandId): ?array => app(UpdateNoteUseCase::class)->execute(new UpdateNoteCommand(
        ownerId: $owner->id,
        noteId: $noteId,
        commandId: $commandId,
        dataEpoch: 1,
        baseVersion: 1,
        title: 'Gốc',
        body: $body,
    ));
    $conn1 = DB::connection('pgsql');
    $conn2 = DB::connection('pgsql_second');
    $loserCommand = (string) Str::uuid();

    $conn1->beginTransaction();
    $winner = $update('Người thắng', (string) Str::uuid());

    $conn2->statement("SET lock_timeout = '200ms'");
    DB::setDefaultConnection('pgsql_second');
    try {
        $update('Người thua', $loserCommand);
        $this->fail('Expected the second update to wait on the account-row lock.');
    } catch (QueryException $exception) {
        expect($exception->getCode())->toBe('55P03');
    }

    $conn1->commit();

    $loser = $update('Người thua', $loserCommand);

    $persisted = $conn2->table('notes')->where('id', $noteId)->first();
    expect($winner['note']['row_version'])->toBe(2)
        ->and(array_keys($loser))->toBe(['conflict'])
        ->and($loser['conflict']['row_version'])->toBe(2)
        ->and($loser['conflict']['body'])->toBe('Người thắng')
        ->and($persisted->body)->toBe('Người thắng')
        ->and((int) $persisted->row_version)->toBe(2)
        ->and((int) $conn2->table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(2)
        ->and($conn2->table('mutation_commands')->where('owner_id', $owner->id)->count())->toBe(2);
});

/**
 * A committed note in the default notebook plus a committed second notebook.
 *
 * @return array{0: User, 1: string, 2: string, 3: string}
 */
function committedMovableNote(): array
{
    [$owner, $notebookId] = committedNoteOwner();
    $targetId = app(CreateNotebookUseCase::class)->execute(new CreateNotebookCommand(
        ownerId: $owner->id, commandId: (string) Str::uuid(), dataEpoch: 1, name: 'Đích',
    ))['notebook']['id'];
    $noteId = app(CreateNoteUseCase::class)->execute(new CreateNoteCommand(
        ownerId: $owner->id, commandId: (string) Str::uuid(), dataEpoch: 1,
        notebookId: $notebookId, title: 'Gốc', body: 'Ban đầu',
    ))['note']['id'];

    return [$owner, $notebookId, $targetId, $noteId];
}

/**
 * Runs $first inside an open transaction on the default session, proves
 * $second waits on the account-row lock from a second session, commits, then
 * runs $second on that session.
 *
 * @return array{0: mixed, 1: mixed}
 */
function raceOnAccountLock(Closure $first, Closure $second): array
{
    $conn1 = DB::connection('pgsql');
    $conn2 = DB::connection('pgsql_second');

    $conn1->beginTransaction();
    $firstResult = $first();

    $conn2->statement("SET lock_timeout = '200ms'");
    DB::setDefaultConnection('pgsql_second');
    try {
        $second();
        Assert::fail('Expected the second command to wait on the account-row lock.');
    } catch (QueryException $exception) {
        expect($exception->getCode())->toBe('55P03');
    }

    $conn1->commit();

    return [$firstResult, $second()];
}

test('a concurrent move and content save of the same note both succeed on their own versions', function () {
    [$owner, $sourceId, $targetId, $noteId] = committedMovableNote();
    $moveId = (string) Str::uuid();
    $saveId = (string) Str::uuid();

    [$moved, $saved] = raceOnAccountLock(
        fn () => app(MoveNoteUseCase::class)->execute(new MoveNoteCommand(
            ownerId: $owner->id, noteId: $noteId, commandId: $moveId, dataEpoch: 1,
            baseMembershipVersion: 1, notebookId: $targetId,
        )),
        fn () => app(UpdateNoteUseCase::class)->execute(new UpdateNoteCommand(
            ownerId: $owner->id, noteId: $noteId, commandId: $saveId, dataEpoch: 1,
            baseVersion: 1, title: 'Gốc', body: 'Lưu cùng lúc',
        )),
    );

    $persisted = DB::connection('pgsql_second')->table('notes')->where('id', $noteId)->first();
    expect($moved['note']['notebook_id'])->toBe($targetId)
        ->and($saved['note']['body'])->toBe('Lưu cùng lúc')
        ->and($saved['note']['notebook_id'])->toBe($targetId)
        ->and($persisted->notebook_id)->toBe($targetId)
        ->and($persisted->body)->toBe('Lưu cùng lúc')
        ->and((int) $persisted->content_version)->toBe(2)
        ->and((int) $persisted->membership_version)->toBe(2)
        ->and((int) $persisted->row_version)->toBe(3)
        ->and(DB::connection('pgsql_second')->table('notes')->where('owner_id', $owner->id)->count())->toBe(1)
        ->and((int) DB::connection('pgsql_second')->table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(4);
});

test('two concurrent moves on the same base leave one winner and one version conflict', function () {
    [$owner, $sourceId, $targetId, $noteId] = committedMovableNote();
    $thirdId = app(CreateNotebookUseCase::class)->execute(new CreateNotebookCommand(
        ownerId: $owner->id, commandId: (string) Str::uuid(), dataEpoch: 1, name: 'Thứ ba',
    ))['notebook']['id'];
    $move = fn (string $notebookId, string $commandId) => fn () => app(MoveNoteUseCase::class)->execute(new MoveNoteCommand(
        ownerId: $owner->id, noteId: $noteId, commandId: $commandId, dataEpoch: 1,
        baseMembershipVersion: 1, notebookId: $notebookId,
    ));

    [$winner, $loser] = raceOnAccountLock($move($targetId, (string) Str::uuid()), $move($thirdId, (string) Str::uuid()));

    $conn2 = DB::connection('pgsql_second');
    expect($winner['note']['notebook_id'])->toBe($targetId)
        ->and(array_keys($loser))->toBe(['conflict'])
        ->and($loser['conflict']['notebook_id'])->toBe($targetId)
        ->and($loser['conflict']['membership_version'])->toBe(2)
        ->and($conn2->table('notes')->where('id', $noteId)->value('notebook_id'))->toBe($targetId)
        ->and($conn2->table('notes')->where('owner_id', $owner->id)->count())->toBe(1)
        ->and((int) $conn2->table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(4);
});

test('a delete that wins over a concurrent content save leaves the note deleted and the save not found', function () {
    [$owner, , , $noteId] = committedMovableNote();

    [$deleted, $saved] = raceOnAccountLock(
        fn () => app(DeleteNoteUseCase::class)->execute(new DeleteNoteCommand(
            ownerId: $owner->id, noteId: $noteId, commandId: (string) Str::uuid(), dataEpoch: 1,
            baseContentVersion: 1, baseMembershipVersion: 1,
        )),
        fn () => app(UpdateNoteUseCase::class)->execute(new UpdateNoteCommand(
            ownerId: $owner->id, noteId: $noteId, commandId: (string) Str::uuid(), dataEpoch: 1,
            baseVersion: 1, title: 'Gốc', body: 'Lưu muộn',
        )),
    );

    $conn2 = DB::connection('pgsql_second');
    expect($deleted['deleted_note_id'])->toBe($noteId)
        ->and($saved)->toBeNull()
        ->and($conn2->table('notes')->where('id', $noteId)->exists())->toBeFalse()
        ->and((int) $conn2->table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(3);
});

test('a content save that wins over a concurrent delete keeps the saved note and refuses the stale delete', function () {
    [$owner, $sourceId, , $noteId] = committedMovableNote();

    [$saved, $refused] = raceOnAccountLock(
        fn () => app(UpdateNoteUseCase::class)->execute(new UpdateNoteCommand(
            ownerId: $owner->id, noteId: $noteId, commandId: (string) Str::uuid(), dataEpoch: 1,
            baseVersion: 1, title: 'Gốc', body: 'Lưu trước',
        )),
        fn () => app(DeleteNoteUseCase::class)->execute(new DeleteNoteCommand(
            ownerId: $owner->id, noteId: $noteId, commandId: (string) Str::uuid(), dataEpoch: 1,
            baseContentVersion: 1, baseMembershipVersion: 1,
        )),
    );

    $persisted = DB::connection('pgsql_second')->table('notes')->where('id', $noteId)->first();
    expect($saved['note']['content_version'])->toBe(2)
        ->and(array_keys($refused))->toBe(['conflict'])
        ->and($refused['conflict']['body'])->toBe('Lưu trước')
        ->and($persisted)->not->toBeNull()
        ->and($persisted->body)->toBe('Lưu trước')
        ->and($persisted->notebook_id)->toBe($sourceId)
        ->and((int) DB::connection('pgsql_second')->table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(3)
        ->and(DB::connection('pgsql_second')->table('mutation_commands')->where('command_type', 'delete_note')->count())->toBe(0);
});

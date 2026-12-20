<?php

use App\Models\User;
use App\Modules\Events\Application\Commands\CreateEventCommand;
use App\Modules\Events\Application\Commands\DeleteEventCommand;
use App\Modules\Events\Application\Commands\UpdateEventCommand;
use App\Modules\Events\Application\UseCases\CreateEventUseCase;
use App\Modules\Events\Application\UseCases\DeleteEventUseCase;
use App\Modules\Events\Application\UseCases\UpdateEventUseCase;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use PHPUnit\Framework\Assert;
use Tests\TestCase;

function resetEventConcurrencyTables(): void
{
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

    resetEventConcurrencyTables();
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

    resetEventConcurrencyTables();
});

function committedEventOwner(): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 0,
        'data_epoch' => 1,
        'write_state' => 'open',
    ]);

    return $owner;
}

/**
 * Runs $first inside an open transaction on the default session, proves
 * $second waits on the account-row lock from a second session, commits, then
 * runs $second on that session.
 *
 * @return array{0: mixed, 1: mixed}
 */
function raceEventsOnAccountLock(Closure $first, Closure $second): array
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

test('two concurrent identical creates leave one event and one account_revision step', function () {
    $owner = committedEventOwner();
    $command = new CreateEventCommand(
        ownerId: $owner->id,
        commandId: (string) Str::uuid(),
        dataEpoch: 1,
        name: 'Gửi hai lần',
        description: null,
        startLocal: '2026-12-01T22:00',
        endLocal: '2026-12-02T01:00',
    );

    [$first, $replay] = raceEventsOnAccountLock(
        fn () => app(CreateEventUseCase::class)->execute($command),
        fn () => app(CreateEventUseCase::class)->execute($command),
    );

    $conn2 = DB::connection('pgsql_second');
    expect($replay)->toEqual($first)
        ->and($conn2->table('events')->where('owner_id', $owner->id)->count())->toBe(1)
        ->and($conn2->table('mutation_commands')->where('owner_id', $owner->id)->count())->toBe(1)
        ->and((int) $conn2->table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(1);
});

test('two concurrent updates on the same base_version leave one winner and one version conflict', function () {
    $owner = committedEventOwner();
    $eventId = app(CreateEventUseCase::class)->execute(new CreateEventCommand(
        ownerId: $owner->id, commandId: (string) Str::uuid(), dataEpoch: 1,
        name: 'Gốc', description: null, startLocal: '2026-12-01T09:00', endLocal: '2026-12-01T10:00',
    ))['event']['id'];
    $update = fn (string $name, string $commandId) => fn () => app(UpdateEventUseCase::class)->execute(new UpdateEventCommand(
        ownerId: $owner->id, eventId: $eventId, commandId: $commandId, dataEpoch: 1, baseVersion: 1,
        name: $name, description: null, startLocal: '2026-12-01T09:00', endLocal: '2026-12-01T10:00',
    ));

    [$winner, $loser] = raceEventsOnAccountLock($update('Người thắng', (string) Str::uuid()), $update('Người thua', (string) Str::uuid()));

    $conn2 = DB::connection('pgsql_second');
    $persisted = $conn2->table('events')->where('id', $eventId)->first();
    expect($winner['event']['row_version'])->toBe(2)
        ->and(array_keys($loser))->toBe(['conflict'])
        ->and($loser['conflict']['name'])->toBe('Người thắng')
        ->and($loser['conflict']['row_version'])->toBe(2)
        ->and($persisted->name)->toBe('Người thắng')
        ->and((int) $persisted->row_version)->toBe(2)
        ->and((int) $conn2->table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(2)
        ->and($conn2->table('mutation_commands')->where('owner_id', $owner->id)->count())->toBe(2);
});

test('a delete that wins over a concurrent update leaves the event deleted and the update not found', function () {
    $owner = committedEventOwner();
    $eventId = app(CreateEventUseCase::class)->execute(new CreateEventCommand(
        ownerId: $owner->id, commandId: (string) Str::uuid(), dataEpoch: 1,
        name: 'Gốc', description: null, startLocal: '2026-12-01T09:00', endLocal: '2026-12-01T10:00',
    ))['event']['id'];

    [$deleted, $updated] = raceEventsOnAccountLock(
        fn () => app(DeleteEventUseCase::class)->execute(new DeleteEventCommand(
            ownerId: $owner->id, eventId: $eventId, commandId: (string) Str::uuid(), dataEpoch: 1, baseVersion: 1,
        )),
        fn () => app(UpdateEventUseCase::class)->execute(new UpdateEventCommand(
            ownerId: $owner->id, eventId: $eventId, commandId: (string) Str::uuid(), dataEpoch: 1, baseVersion: 1,
            name: 'Muộn', description: null, startLocal: '2026-12-01T09:00', endLocal: '2026-12-01T10:00',
        )),
    );

    $conn2 = DB::connection('pgsql_second');
    expect($deleted['deleted_event_id'])->toBe($eventId)
        ->and($updated)->toBeNull()
        ->and($conn2->table('events')->where('id', $eventId)->exists())->toBeFalse()
        ->and((int) $conn2->table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(2);
});

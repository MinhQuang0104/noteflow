<?php

use App\Models\User;
use App\Modules\Events\Application\Commands\CreateEventCommand;
use App\Modules\Events\Application\Commands\DeleteEventCommand;
use App\Modules\Events\Application\Commands\UpdateEventCommand;
use App\Modules\Events\Application\UseCases\CreateEventUseCase;
use App\Modules\Events\Application\UseCases\DeleteEventUseCase;
use App\Modules\Events\Application\UseCases\GetEventQuery;
use App\Modules\Events\Application\UseCases\UpdateEventUseCase;
use App\Modules\Events\Domain\Exceptions\InvalidEventException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

/**
 * The provisioned owner, or with $isOwner false a second identity with its own
 * account state, to prove owner scoping below the HTTP owner gate.
 */
function eventUseCaseOwner(bool $isOwner = true): User
{
    $owner = $isOwner ? User::factory()->owner()->create() : User::factory()->create(['is_owner' => false]);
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
 * @param  array<string, mixed>  $overrides
 */
function eventCreateCommand(User $owner, array $overrides = []): CreateEventCommand
{
    return new CreateEventCommand(...[
        'ownerId' => $owner->id,
        'commandId' => (string) Str::uuid(),
        'dataEpoch' => 1,
        'name' => 'Họp nhóm',
        'description' => null,
        'startLocal' => '2026-12-01T09:00',
        'endLocal' => '2026-12-01T10:30',
        ...$overrides,
    ]);
}

/**
 * @param  array<string, mixed>  $overrides
 */
function eventUpdateCommand(User $owner, string $eventId, array $overrides = []): UpdateEventCommand
{
    return new UpdateEventCommand(...[
        'ownerId' => $owner->id,
        'eventId' => $eventId,
        'commandId' => (string) Str::uuid(),
        'dataEpoch' => 1,
        'baseVersion' => 1,
        'name' => 'Họp nhóm',
        'description' => null,
        'startLocal' => '2026-12-01T09:00',
        'endLocal' => '2026-12-01T10:30',
        ...$overrides,
    ]);
}

/**
 * @param  array<string, mixed>  $overrides
 */
function eventDeleteCommand(User $owner, string $eventId, array $overrides = []): DeleteEventCommand
{
    return new DeleteEventCommand(...[
        'ownerId' => $owner->id,
        'eventId' => $eventId,
        'commandId' => (string) Str::uuid(),
        'dataEpoch' => 1,
        'baseVersion' => 1,
        ...$overrides,
    ]);
}

function eventRefusal(callable $action): InvalidEventException
{
    try {
        $action();
    } catch (InvalidEventException $exception) {
        return $exception;
    }

    throw new RuntimeException('Expected the event command to be refused.');
}

function eventRevision(User $owner): int
{
    return (int) DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision');
}

/**
 * @return array{events: int, revision: int, ledger: int, rows: list<array<string, mixed>>}
 */
function eventSnapshot(User $owner): array
{
    return [
        'events' => DB::table('events')->count(),
        'revision' => eventRevision($owner),
        'ledger' => DB::table('mutation_commands')->where('owner_id', $owner->id)->count(),
        'rows' => DB::table('events')->orderBy('id')->get()->map(fn (object $row): array => (array) $row)->all(),
    ];
}

function eventStoredUtc(string $eventId, string $column): string
{
    return (new DateTimeImmutable((string) DB::table('events')->where('id', $eventId)->value($column)))
        ->setTimezone(new DateTimeZone('UTC'))
        ->format('Y-m-d\TH:i:s\Z');
}

test('AC-1: create stores UTC instants from the account timezone and shows the local times again', function () {
    $owner = eventUseCaseOwner();
    $commandId = (string) Str::uuid();

    $result = app(CreateEventUseCase::class)->execute(eventCreateCommand($owner, [
        'commandId' => $commandId, 'description' => 'Phòng 3',
    ]));

    $id = $result['event']['id'];
    expect($result['account_revision'])->toBe(1)
        ->and($result['data_epoch'])->toBe(1)
        ->and($result['event'])->toMatchArray([
            'name' => 'Họp nhóm',
            'description' => 'Phòng 3',
            'starts_at' => '2026-12-01T02:00:00+00:00',
            'ends_at' => '2026-12-01T03:30:00+00:00',
            'start_local' => '2026-12-01T09:00',
            'end_local' => '2026-12-01T10:30',
            'row_version' => 1,
        ])
        ->and(eventStoredUtc($id, 'starts_at'))->toBe('2026-12-01T02:00:00Z')
        ->and(eventStoredUtc($id, 'ends_at'))->toBe('2026-12-01T03:30:00Z')
        ->and(eventRevision($owner))->toBe(1)
        ->and(app(GetEventQuery::class)->execute($owner->id, $id))->toBe($result['event']);

    $ledger = DB::table('mutation_commands')->where('command_id', $commandId)->first();
    expect($ledger->command_type)->toBe('create_event')
        ->and($ledger->resource_id)->toBe($id)
        ->and((int) $ledger->response_status)->toBe(201);
});

test('AC-1: update with a real change stores the new instants and advances row_version and account_revision once', function () {
    $owner = eventUseCaseOwner();
    $id = app(CreateEventUseCase::class)->execute(eventCreateCommand($owner))['event']['id'];

    $result = app(UpdateEventUseCase::class)->execute(eventUpdateCommand($owner, $id, [
        'name' => '  Họp dời giờ  ', 'description' => '  Phòng 5 ', 'startLocal' => '2026-12-01T14:00', 'endLocal' => '2026-12-01T15:15',
    ]));

    expect($result['event'])->toMatchArray([
        'name' => 'Họp dời giờ',
        'description' => 'Phòng 5',
        'starts_at' => '2026-12-01T07:00:00+00:00',
        'ends_at' => '2026-12-01T08:15:00+00:00',
        'start_local' => '2026-12-01T14:00',
        'end_local' => '2026-12-01T15:15',
        'row_version' => 2,
    ])
        ->and($result['account_revision'])->toBe(2)
        ->and(eventRevision($owner))->toBe(2)
        ->and(eventStoredUtc($id, 'starts_at'))->toBe('2026-12-01T07:00:00Z');
});

test('an update without a real change keeps account_revision and row_version', function () {
    $owner = eventUseCaseOwner();
    $id = app(CreateEventUseCase::class)->execute(eventCreateCommand($owner, ['description' => 'Ghi chú']))['event']['id'];
    $commandId = (string) Str::uuid();

    $result = app(UpdateEventUseCase::class)->execute(eventUpdateCommand($owner, $id, [
        'commandId' => $commandId, 'name' => ' Họp nhóm ', 'description' => "Ghi chú\n",
    ]));

    expect($result['event']['row_version'])->toBe(1)
        ->and($result['account_revision'])->toBe(1)
        ->and(eventRevision($owner))->toBe(1)
        ->and((int) DB::table('events')->where('id', $id)->value('row_version'))->toBe(1)
        ->and(DB::table('mutation_commands')->where('command_id', $commandId)->value('command_type'))->toBe('update_event');
});

test('AC-4: delete is a hard delete that advances account_revision once and leaves no restore state', function () {
    $owner = eventUseCaseOwner();
    $id = app(CreateEventUseCase::class)->execute(eventCreateCommand($owner))['event']['id'];
    $command = eventDeleteCommand($owner, $id);

    $result = app(DeleteEventUseCase::class)->execute($command);

    expect($result)->toBe(['deleted_event_id' => $id, 'account_revision' => 2, 'data_epoch' => 1])
        ->and(DB::table('events')->where('id', $id)->exists())->toBeFalse()
        ->and(DB::table('events')->count())->toBe(0)
        ->and(eventRevision($owner))->toBe(2)
        ->and(app(DeleteEventUseCase::class)->execute($command))->toEqual($result)
        ->and(eventRevision($owner))->toBe(2)
        ->and(app(GetEventQuery::class)->execute($owner->id, $id))->toBeNull();
});

test('the name is trimmed, required and at most 200 characters; the description is at most 5000 characters', function () {
    $owner = eventUseCaseOwner();
    $create = app(CreateEventUseCase::class);

    $longest = $create->execute(eventCreateCommand($owner, [
        'name' => '  '.str_repeat('ă', 200)."\n", 'description' => str_repeat('ô', 5000),
    ]))['event'];
    expect(mb_strlen($longest['name']))->toBe(200)
        ->and(mb_strlen((string) $longest['description']))->toBe(5000);

    expect($create->execute(eventCreateCommand($owner, ['description' => "  \n "]))['event']['description'])->toBeNull();

    $before = eventSnapshot($owner);
    foreach ([
        [['name' => str_repeat('ă', 201)], 'name', 'Tên sự kiện tối đa 200 ký tự.'],
        [['name' => "  \t "], 'name', 'Nhập tên sự kiện.'],
        [['name' => ''], 'name', 'Nhập tên sự kiện.'],
        [['description' => str_repeat('ô', 5001)], 'description', 'Mô tả tối đa 5000 ký tự.'],
    ] as [$overrides, $field, $message]) {
        $refusal = eventRefusal(fn () => $create->execute(eventCreateCommand($owner, $overrides)));
        expect($refusal->errors)->toBe([$field => [$message]]);
    }
    expect(eventSnapshot($owner))->toBe($before);
});

test('every failing field is reported together with no mutation', function () {
    $owner = eventUseCaseOwner();
    $before = eventSnapshot($owner);

    $refusal = eventRefusal(fn () => app(CreateEventUseCase::class)->execute(eventCreateCommand($owner, [
        'name' => ' ', 'description' => str_repeat('x', 5001), 'startLocal' => 'sáng mai', 'endLocal' => '2026-12-01T10:00',
    ])));

    expect(array_keys($refusal->errors))->toBe(['name', 'description', 'start_local'])
        ->and(eventSnapshot($owner))->toBe($before);
});

test('AC-2: an end not after the start is rejected on the end field with no mutation', function () {
    $owner = eventUseCaseOwner();
    $id = app(CreateEventUseCase::class)->execute(eventCreateCommand($owner))['event']['id'];
    $before = eventSnapshot($owner);

    $created = eventRefusal(fn () => app(CreateEventUseCase::class)->execute(eventCreateCommand($owner, [
        'startLocal' => '2026-12-01T10:00', 'endLocal' => '2026-12-01T10:00',
    ])));
    $updated = eventRefusal(fn () => app(UpdateEventUseCase::class)->execute(eventUpdateCommand($owner, $id, [
        'startLocal' => '2026-12-01T10:00', 'endLocal' => '2026-12-01T09:00',
    ])));

    expect($created->errors)->toBe(['end_local' => ['Thời gian kết thúc phải sau thời gian bắt đầu.']])
        ->and($updated->errors)->toBe(['end_local' => ['Thời gian kết thúc phải sau thời gian bắt đầu.']])
        ->and(eventSnapshot($owner))->toBe($before);
});

test('AC-3: an event crossing midnight is accepted and keeps both local dates', function () {
    $owner = eventUseCaseOwner();

    $event = app(CreateEventUseCase::class)->execute(eventCreateCommand($owner, [
        'startLocal' => '2026-12-31T22:00', 'endLocal' => '2027-01-01T01:30',
    ]))['event'];

    expect($event['start_local'])->toBe('2026-12-31T22:00')
        ->and($event['end_local'])->toBe('2027-01-01T01:30')
        ->and($event['starts_at'])->toBe('2026-12-31T15:00:00+00:00')
        ->and($event['ends_at'])->toBe('2026-12-31T18:30:00+00:00')
        ->and(array_keys($event))->toBe(['id', 'name', 'description', 'starts_at', 'ends_at', 'start_local', 'end_local', 'row_version']);
});

test('a malformed local date-time is refused on its field with no mutation', function () {
    $owner = eventUseCaseOwner();

    $refusal = eventRefusal(fn () => app(CreateEventUseCase::class)->execute(eventCreateCommand($owner, [
        'startLocal' => '2026-02-30T09:00', 'endLocal' => '2026-12-01T24:00',
    ])));

    expect(array_keys($refusal->errors))->toBe(['start_local', 'end_local'])
        ->and(DB::table('events')->count())->toBe(0)
        ->and(eventRevision($owner))->toBe(0);
});

test('an identical replay returns the stored acknowledgement without a second step', function () {
    $owner = eventUseCaseOwner();
    $createCommand = eventCreateCommand($owner);

    $first = app(CreateEventUseCase::class)->execute($createCommand);
    $replay = app(CreateEventUseCase::class)->execute($createCommand);
    expect($replay)->toEqual($first)
        ->and(DB::table('events')->count())->toBe(1)
        ->and(eventRevision($owner))->toBe(1);

    $updateCommand = eventUpdateCommand($owner, $first['event']['id'], ['name' => 'Đổi tên']);
    $updated = app(UpdateEventUseCase::class)->execute($updateCommand);
    expect(app(UpdateEventUseCase::class)->execute($updateCommand))->toEqual($updated)
        ->and(eventRevision($owner))->toBe(2)
        ->and((int) DB::table('events')->value('row_version'))->toBe(2);
});

test('a reused command ID with a different payload or another command type is rejected without mutation', function () {
    $owner = eventUseCaseOwner();
    $commandId = (string) Str::uuid();
    $id = app(CreateEventUseCase::class)->execute(eventCreateCommand($owner, ['commandId' => $commandId]))['event']['id'];
    $before = eventSnapshot($owner);

    foreach ([
        fn () => app(CreateEventUseCase::class)->execute(eventCreateCommand($owner, ['commandId' => $commandId, 'name' => 'Khác'])),
        fn () => app(UpdateEventUseCase::class)->execute(eventUpdateCommand($owner, $id, ['commandId' => $commandId, 'name' => 'Khác'])),
        fn () => app(DeleteEventUseCase::class)->execute(eventDeleteCommand($owner, $id, ['commandId' => $commandId])),
    ] as $action) {
        expect(eventRefusal($action)->reason)->toBe(InvalidEventException::IDEMPOTENCY_KEY_REUSED);
    }

    expect(eventSnapshot($owner))->toBe($before);
});

test('a stale base_version returns the current snapshot without changing data', function () {
    $owner = eventUseCaseOwner();
    $id = app(CreateEventUseCase::class)->execute(eventCreateCommand($owner))['event']['id'];
    $current = app(UpdateEventUseCase::class)->execute(eventUpdateCommand($owner, $id, ['name' => 'Phiên bản 2']))['event'];
    $before = eventSnapshot($owner);

    $update = app(UpdateEventUseCase::class)->execute(eventUpdateCommand($owner, $id, ['baseVersion' => 1, 'name' => 'Cũ']));
    $delete = app(DeleteEventUseCase::class)->execute(eventDeleteCommand($owner, $id, ['baseVersion' => 1]));

    expect($update)->toBe(['conflict' => $current])
        ->and($delete)->toBe(['conflict' => $current])
        ->and($current['row_version'])->toBe(2)
        ->and(eventSnapshot($owner))->toBe($before);
});

test('a stale data epoch is rejected without mutation', function () {
    $owner = eventUseCaseOwner();
    $id = app(CreateEventUseCase::class)->execute(eventCreateCommand($owner))['event']['id'];
    DB::table('account_states')->where('owner_id', $owner->id)->update(['data_epoch' => 2]);
    $before = eventSnapshot($owner);

    foreach ([
        fn () => app(CreateEventUseCase::class)->execute(eventCreateCommand($owner)),
        fn () => app(UpdateEventUseCase::class)->execute(eventUpdateCommand($owner, $id, ['name' => 'Khác'])),
        fn () => app(DeleteEventUseCase::class)->execute(eventDeleteCommand($owner, $id)),
    ] as $action) {
        expect(eventRefusal($action)->reason)->toBe(InvalidEventException::STALE_DATA_EPOCH);
    }

    expect(eventSnapshot($owner))->toBe($before);
});

test('a closed write fence rejects every event command without mutation', function () {
    $owner = eventUseCaseOwner();
    $id = app(CreateEventUseCase::class)->execute(eventCreateCommand($owner))['event']['id'];
    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);
    $before = eventSnapshot($owner);

    foreach ([
        fn () => app(CreateEventUseCase::class)->execute(eventCreateCommand($owner)),
        fn () => app(UpdateEventUseCase::class)->execute(eventUpdateCommand($owner, $id, ['name' => 'Khác'])),
        fn () => app(DeleteEventUseCase::class)->execute(eventDeleteCommand($owner, $id)),
    ] as $action) {
        expect(eventRefusal($action)->reason)->toBe(InvalidEventException::WRITE_FENCE_ACTIVE);
    }

    expect(eventSnapshot($owner))->toBe($before);
});

test('another owner\'s event is not found for read, update and delete', function () {
    $owner = eventUseCaseOwner();
    $other = eventUseCaseOwner(false);
    $id = app(CreateEventUseCase::class)->execute(eventCreateCommand($other))['event']['id'];
    $before = eventSnapshot($other);

    expect(app(GetEventQuery::class)->execute($owner->id, $id))->toBeNull()
        ->and(app(UpdateEventUseCase::class)->execute(eventUpdateCommand($owner, $id, ['name' => 'Chiếm'])))->toBeNull()
        ->and(app(DeleteEventUseCase::class)->execute(eventDeleteCommand($owner, $id)))->toBeNull()
        ->and(eventSnapshot($other))->toBe($before)
        ->and(eventRevision($owner))->toBe(0);
});

test('each real change advances account_revision exactly once and never touches challenge completions', function () {
    $owner = eventUseCaseOwner();
    $id = app(CreateEventUseCase::class)->execute(eventCreateCommand($owner))['event']['id'];
    expect(eventRevision($owner))->toBe(1);

    app(UpdateEventUseCase::class)->execute(eventUpdateCommand($owner, $id, ['endLocal' => '2026-12-01T11:00']));
    expect(eventRevision($owner))->toBe(2);

    app(UpdateEventUseCase::class)->execute(eventUpdateCommand($owner, $id, ['baseVersion' => 2, 'endLocal' => '2026-12-01T11:00']));
    expect(eventRevision($owner))->toBe(2);

    app(DeleteEventUseCase::class)->execute(eventDeleteCommand($owner, $id, ['baseVersion' => 2]));
    expect(eventRevision($owner))->toBe(3)
        ->and(DB::table('mutation_commands')->where('owner_id', $owner->id)->count())->toBe(4)
        ->and(DB::table('challenge_daily_records')->count())->toBe(0)
        ->and(DB::table('challenges')->count())->toBe(0);
});

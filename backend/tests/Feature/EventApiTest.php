<?php

use App\Models\User;
use App\Modules\Events\Application\Commands\CreateEventCommand;
use App\Modules\Events\Application\UseCases\CreateEventUseCase;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

function eventApiOwner(bool $isOwner = true): User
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
 * @return array<string, mixed>
 */
function eventApiCreate(array $overrides = []): array
{
    return [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'name' => 'Họp nhóm',
        'start_local' => '2026-12-01T09:00',
        'end_local' => '2026-12-01T10:30',
        ...$overrides,
    ];
}

/**
 * @param  array<string, mixed>  $overrides
 * @return array<string, mixed>
 */
function eventApiUpdate(array $overrides = []): array
{
    return [...eventApiCreate(), 'base_version' => 1, 'description' => null, ...$overrides];
}

/**
 * @param  array<string, mixed>  $overrides
 * @return array<string, mixed>
 */
function eventApiDelete(array $overrides = []): array
{
    return ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 1, ...$overrides];
}

function eventApiRevision(User $owner): int
{
    return (int) DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision');
}

test('guests are unauthenticated on every event endpoint', function () {
    $id = (string) Str::uuid();

    $this->getJson('/api/v1/events?from=2026-12-01&to=2026-12-02')->assertUnauthorized();
    $this->getJson("/api/v1/events/{$id}")->assertUnauthorized();
    $this->postJson('/api/v1/events', eventApiCreate())->assertUnauthorized();
    $this->patchJson("/api/v1/events/{$id}", eventApiUpdate())->assertUnauthorized();
    $this->deleteJson("/api/v1/events/{$id}", eventApiDelete())->assertUnauthorized();
    expect(DB::table('events')->count())->toBe(0);
});

test('a non-owner identity is forbidden on every event endpoint', function () {
    $user = User::factory()->create(['is_owner' => false]);
    $id = (string) Str::uuid();

    $this->actingAs($user)->getJson('/api/v1/events?from=2026-12-01&to=2026-12-02')->assertForbidden();
    $this->actingAs($user)->getJson("/api/v1/events/{$id}")->assertForbidden();
    $this->actingAs($user)->postJson('/api/v1/events', eventApiCreate())->assertForbidden();
    $this->actingAs($user)->patchJson("/api/v1/events/{$id}", eventApiUpdate())->assertForbidden();
    $this->actingAs($user)->deleteJson("/api/v1/events/{$id}", eventApiDelete())->assertForbidden();
});

test('AC-1 and AC-3: create, read, range and update show the account-local times with private no-store caching', function () {
    $owner = eventApiOwner();

    $created = $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate([
        'name' => '  Trực đêm ', 'description' => 'Mang áo', 'start_local' => '2026-12-01T22:00', 'end_local' => '2026-12-02T02:30',
    ]));
    $created->assertCreated()
        ->assertHeader('Cache-Control', 'no-store, private')
        ->assertJsonPath('event.name', 'Trực đêm')
        ->assertJsonPath('event.description', 'Mang áo')
        ->assertJsonPath('event.starts_at', '2026-12-01T15:00:00+00:00')
        ->assertJsonPath('event.ends_at', '2026-12-01T19:30:00+00:00')
        ->assertJsonPath('event.start_local', '2026-12-01T22:00')
        ->assertJsonPath('event.end_local', '2026-12-02T02:30')
        ->assertJsonPath('event.row_version', 1)
        ->assertJsonPath('account_revision', 1)
        ->assertJsonPath('data_epoch', 1);
    $id = $created->json('event.id');

    $this->actingAs($owner)->getJson("/api/v1/events/{$id}")
        ->assertOk()
        ->assertJsonPath('event', $created->json('event'));

    $range = $this->actingAs($owner)->getJson('/api/v1/events?from=2026-12-01&to=2026-12-03');
    $range->assertOk()
        ->assertJsonPath('timezone', 'Asia/Ho_Chi_Minh')
        ->assertJsonPath('from', '2026-12-01')
        ->assertJsonPath('to', '2026-12-03')
        ->assertJsonPath('events.0.id', $id)
        ->assertJsonPath('events.0.local_dates', ['2026-12-01', '2026-12-02']);

    $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventApiUpdate([
        'name' => 'Trực đêm', 'description' => '', 'start_local' => '2026-12-01T23:00', 'end_local' => '2026-12-02T03:00',
    ]))->assertOk()
        ->assertJsonPath('event.description', null)
        ->assertJsonPath('event.start_local', '2026-12-01T23:00')
        ->assertJsonPath('event.row_version', 2)
        ->assertJsonPath('account_revision', 2);
});

test('AC-4: delete removes the event and an identical retry replays the acknowledgement', function () {
    $owner = eventApiOwner();
    $id = $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate())->json('event.id');
    $command = eventApiDelete();

    $this->actingAs($owner)->deleteJson("/api/v1/events/{$id}", $command)
        ->assertOk()
        ->assertExactJson(['deleted_event_id' => $id, 'account_revision' => 2, 'data_epoch' => 1]);
    $this->actingAs($owner)->deleteJson("/api/v1/events/{$id}", $command)
        ->assertOk()
        ->assertExactJson(['deleted_event_id' => $id, 'account_revision' => 2, 'data_epoch' => 1]);

    expect(DB::table('events')->count())->toBe(0)
        ->and(eventApiRevision($owner))->toBe(2);
    $this->actingAs($owner)->getJson("/api/v1/events/{$id}")->assertNotFound();
});

test('another owner\'s event is not found on read, update and delete and never listed', function () {
    $owner = eventApiOwner();
    $other = eventApiOwner(false);
    $id = app(CreateEventUseCase::class)->execute(new CreateEventCommand(
        ownerId: $other->id, commandId: (string) Str::uuid(), dataEpoch: 1, name: 'Họp nhóm',
        description: null, startLocal: '2026-12-01T09:00', endLocal: '2026-12-01T10:30',
    ))['event']['id'];

    $this->actingAs($owner)->getJson("/api/v1/events/{$id}")->assertNotFound()->assertExactJson(['message' => 'Event not found']);
    $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventApiUpdate(['name' => 'Chiếm']))->assertNotFound();
    $this->actingAs($owner)->deleteJson("/api/v1/events/{$id}", eventApiDelete())->assertNotFound();
    $this->actingAs($owner)->getJson('/api/v1/events?from=2026-12-01&to=2026-12-02')->assertOk()->assertJsonPath('events', []);
    $this->actingAs($owner)->getJson('/api/v1/events/not-a-uuid')->assertNotFound();

    expect(DB::table('events')->where('id', $id)->value('name'))->toBe('Họp nhóm')
        ->and(eventApiRevision($owner))->toBe(0);
});

test('unknown fields and unknown query parameters are rejected with 422', function () {
    $owner = eventApiOwner();
    $id = $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate())->json('event.id');

    foreach (['all_day' => true, 'recurrence' => 'daily', 'reminder' => 10, 'starts_at' => '2026-12-01T02:00:00Z', 'timezone' => 'UTC'] as $field => $value) {
        $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate([$field => $value]))
            ->assertUnprocessable()
            ->assertJsonPath("errors.{$field}.0", "The {$field} field is not allowed.");
        $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventApiUpdate([$field => $value]))
            ->assertUnprocessable()
            ->assertJsonValidationErrors([$field]);
    }
    $this->actingAs($owner)->deleteJson("/api/v1/events/{$id}", eventApiDelete(['name' => 'X']))->assertUnprocessable()->assertJsonValidationErrors(['name']);
    $this->actingAs($owner)->getJson('/api/v1/events?from=2026-12-01&to=2026-12-02&tz=UTC')->assertUnprocessable()->assertJsonValidationErrors(['tz']);

    expect(DB::table('events')->count())->toBe(1)
        ->and(eventApiRevision($owner))->toBe(1);
});

test('AC-2: field errors name name, start_local, end_local and description and change nothing', function () {
    $owner = eventApiOwner();

    $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate(['start_local' => '2026-12-01T10:00', 'end_local' => '2026-12-01T10:00']))
        ->assertUnprocessable()
        ->assertExactJson(['message' => 'Validation failed', 'errors' => ['end_local' => ['Thời gian kết thúc phải sau thời gian bắt đầu.']]]);

    $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate([
        'name' => '   ', 'description' => str_repeat('a', 5001), 'start_local' => '2026-02-30T02:30', 'end_local' => '2026-12-01 10:00',
    ]))->assertUnprocessable()
        ->assertJsonValidationErrors(['name', 'description', 'start_local', 'end_local']);

    $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate(['name' => str_repeat('a', 201)]))
        ->assertUnprocessable()
        ->assertJsonPath('errors.name.0', 'Tên sự kiện tối đa 200 ký tự.');

    $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate(['name' => 5, 'start_local' => null, 'description' => ['x']]))
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['name', 'start_local', 'description']);

    $this->actingAs($owner)->postJson('/api/v1/events', ['command_id' => 'x', 'data_epoch' => 0])
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['command_id', 'data_epoch', 'name', 'start_local', 'end_local']);

    $id = $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate())->assertCreated()->json('event.id');
    $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventApiUpdate(['end_local' => '2026-12-01T08:00']))
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['end_local']);
    $withoutDescription = eventApiUpdate();
    unset($withoutDescription['description']);
    $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", $withoutDescription)
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['description']);

    expect(DB::table('events')->count())->toBe(1)
        ->and((int) DB::table('events')->value('row_version'))->toBe(1)
        ->and(eventApiRevision($owner))->toBe(1);
});

test('range parameters are validated on their field', function () {
    $owner = eventApiOwner();

    $this->actingAs($owner)->getJson('/api/v1/events')->assertUnprocessable()->assertJsonValidationErrors(['from', 'to']);
    $this->actingAs($owner)->getJson('/api/v1/events?from=2026-12-01&to=2027-01-13')->assertUnprocessable()->assertJsonPath('errors.to.0', 'Mỗi lần xem tối đa 42 ngày.');
    $this->actingAs($owner)->getJson('/api/v1/events?from=2026-12-01&to=2026-12-01')->assertUnprocessable()->assertJsonValidationErrors(['to']);
    $this->actingAs($owner)->getJson('/api/v1/events?from=2026-02-30&to=2026-03-02')->assertUnprocessable()->assertJsonValidationErrors(['from']);
    $this->actingAs($owner)->getJson('/api/v1/events?from[]=2026-12-01&to=2026-12-02')->assertUnprocessable()->assertJsonValidationErrors(['from']);
    $this->actingAs($owner)->getJson('/api/v1/events?from=2026-12-01&to=2027-01-12')->assertOk()->assertJsonPath('events', []);
});

test('Story 7.15 AC-2: years before 1900 are refused on their field on create, update and range, and 1900 is accepted', function () {
    $owner = eventApiOwner();
    $id = $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate())->assertCreated()->json('event.id');

    foreach (['1899-12-31T10:00', '0001-01-01T10:00'] as $early) {
        $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate(['start_local' => $early]))
            ->assertUnprocessable()
            ->assertJsonPath('errors', ['start_local' => ['Thời gian bắt đầu phải từ năm 1900 trở đi.']]);
        $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventApiUpdate(['end_local' => $early]))
            ->assertUnprocessable()
            ->assertJsonPath('errors', ['end_local' => ['Thời gian kết thúc phải từ năm 1900 trở đi.']]);
    }
    foreach (['1899-12-31', '0001-01-01'] as $early) {
        $this->actingAs($owner)->getJson("/api/v1/events?from={$early}&to=1900-01-02")
            ->assertUnprocessable()
            ->assertJsonPath('errors', ['from' => ['Ngày bắt đầu phải từ năm 1900 trở đi.']]);
        $this->actingAs($owner)->getJson("/api/v1/events?from=1900-01-01&to={$early}")
            ->assertUnprocessable()
            ->assertJsonPath('errors', ['to' => ['Ngày kết thúc phải từ năm 1900 trở đi.']]);
    }
    $this->actingAs($owner)->getJson('/api/v1/events?from=0000-01-01&to=0000-01-02')
        ->assertUnprocessable()->assertJsonValidationErrors(['from', 'to']);

    $first = $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate(['start_local' => '1900-01-01T00:00', 'end_local' => '1900-01-01T01:00']))
        ->assertCreated()
        ->assertJsonPath('event.start_local', '1900-01-01T00:00');
    $this->actingAs($owner)->getJson('/api/v1/events?from=1900-01-01&to=1900-01-02')
        ->assertOk()
        ->assertJsonPath('events.0.id', $first->json('event.id'))
        ->assertJsonPath('events.0.local_dates', ['1900-01-01']);
});

test('Story 7.15 AC-2: a stored event before 1900 is still readable', function () {
    $owner = eventApiOwner();
    $id = (string) Str::uuid();
    DB::table('events')->insert([
        'id' => $id, 'owner_id' => $owner->id, 'name' => 'Rất cũ', 'description' => null,
        'starts_at' => '1850-06-01 03:00:00+00', 'ends_at' => '1850-06-01 04:00:00+00', 'row_version' => 1,
        'created_at' => now(), 'updated_at' => now(),
    ]);

    $this->actingAs($owner)->getJson("/api/v1/events/{$id}")->assertOk()->assertJsonPath('event.name', 'Rất cũ');
});

test('Story 7.15 AC-1: a parameter name that is not valid UTF-8 never gives 500', function () {
    $owner = eventApiOwner();

    $response = $this->actingAs($owner)->getJson('/api/v1/events?from=2026-12-01&to=2026-12-02&a%FF=1')->assertUnprocessable();
    expect(array_keys($response->json('errors')))->toBe(['a?']);
    // The write endpoints read the JSON body only, so a query parameter is not one of their fields.
    $this->actingAs($owner)->postJson('/api/v1/events?a%FF=1', eventApiCreate())->assertCreated();
});

test('Story 7.15 AC-1: integer fields accept only JSON integers', function () {
    $owner = eventApiOwner();
    $id = $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate())->json('event.id');

    $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate(['data_epoch' => '1']))
        ->assertUnprocessable()->assertJsonPath('errors', ['data_epoch' => ['The data_epoch field must be a JSON integer.']]);
    foreach (['data_epoch', 'base_version'] as $field) {
        foreach (['1', true] as $value) {
            $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventApiUpdate([$field => $value]))
                ->assertUnprocessable()->assertJsonValidationErrors([$field]);
            $this->actingAs($owner)->deleteJson("/api/v1/events/{$id}", eventApiDelete([$field => $value]))
                ->assertUnprocessable()->assertJsonValidationErrors([$field]);
        }
    }
    expect(eventApiRevision($owner))->toBe(1);
});

test('every problem code is answered as problem details without mutation', function () {
    $owner = eventApiOwner();
    $commandId = (string) Str::uuid();
    $id = $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate(['command_id' => $commandId]))->json('event.id');
    $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventApiUpdate(['name' => 'Bản 2']))->assertOk();

    $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate(['command_id' => $commandId, 'name' => 'Khác']))
        ->assertStatus(409)
        ->assertHeader('Content-Type', 'application/problem+json')
        ->assertJsonPath('code', 'idempotency_key_reused');

    $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventApiUpdate(['name' => 'Cũ']))
        ->assertStatus(409)
        ->assertHeader('Content-Type', 'application/problem+json')
        ->assertJsonPath('code', 'version_conflict')
        ->assertJsonPath('resource_id', $id)
        ->assertJsonPath('current_version', 2)
        ->assertJsonPath('current_snapshot.name', 'Bản 2');
    $this->actingAs($owner)->deleteJson("/api/v1/events/{$id}", eventApiDelete())
        ->assertStatus(409)
        ->assertJsonPath('code', 'version_conflict')
        ->assertJsonPath('current_snapshot.row_version', 2);

    DB::table('account_states')->where('owner_id', $owner->id)->update(['data_epoch' => 2]);
    $this->actingAs($owner)->postJson('/api/v1/events', eventApiCreate())->assertStatus(409)->assertJsonPath('code', 'stale_data_epoch');
    $this->actingAs($owner)->deleteJson("/api/v1/events/{$id}", eventApiDelete(['base_version' => 2]))->assertStatus(409)->assertJsonPath('code', 'stale_data_epoch');

    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);
    $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventApiUpdate(['data_epoch' => 2, 'base_version' => 2]))
        ->assertStatus(423)
        ->assertHeader('Content-Type', 'application/problem+json')
        ->assertJsonPath('code', 'write_fence_active');

    expect(DB::table('events')->where('id', $id)->value('name'))->toBe('Bản 2')
        ->and(eventApiRevision($owner))->toBe(2);
});

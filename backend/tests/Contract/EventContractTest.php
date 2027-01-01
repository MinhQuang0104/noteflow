<?php

use App\Models\User;
use App\Modules\Events\Application\Commands\CreateEventCommand;
use App\Modules\Events\Application\UseCases\CreateEventUseCase;
use GuzzleHttp\Psr7\Response;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use League\OpenAPIValidation\PSR7\Exception\ValidationFailed;
use League\OpenAPIValidation\Schema\Exception\SchemaMismatch;
use Tests\Contract\OpenApiResponseValidator;

uses(RefreshDatabase::class);

const EVENT_LIST_PATH = '/api/v1/events';
const EVENT_ITEM_PATH = '/api/v1/events/{id}';

function eventContractValidator(): OpenApiResponseValidator
{
    return new OpenApiResponseValidator(dirname(__DIR__, 3).'/contracts/openapi.yaml');
}

function assertEventContract(string $method, string $path, TestResponse $response, int $status): void
{
    $response->assertStatus($status);
    eventContractValidator()->validate($method, $path, new Response(
        $response->getStatusCode(),
        $response->headers->all(),
        $response->getContent(),
    ));
    eventContractValidator()->validateRequestBehind($method, $path, $response);
}

function eventContractOwner(): User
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
 * @param  array<string, mixed>  $overrides
 * @return array<string, mixed>
 */
function eventContractCreate(array $overrides = []): array
{
    return [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'name' => 'Họp nhóm',
        'start_local' => '2026-12-01T22:00',
        'end_local' => '2026-12-02T01:00',
        ...$overrides,
    ];
}

/**
 * @param  array<string, mixed>  $overrides
 * @return array<string, mixed>
 */
function eventContractUpdate(array $overrides = []): array
{
    return [...eventContractCreate(), 'base_version' => 1, 'description' => null, ...$overrides];
}

/**
 * @param  array<string, mixed>  $overrides
 * @return array<string, mixed>
 */
function eventContractDelete(array $overrides = []): array
{
    return ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 1, ...$overrides];
}

test('every success response satisfies the OpenAPI contract', function () {
    $owner = eventContractOwner();

    $created = $this->actingAs($owner)->postJson('/api/v1/events', eventContractCreate(['description' => 'Mô tả']));
    assertEventContract('POST', EVENT_LIST_PATH, $created, 201);
    $id = $created->json('event.id');

    assertEventContract('POST', EVENT_LIST_PATH, $this->actingAs($owner)->postJson('/api/v1/events', eventContractCreate()), 201);

    $range = $this->actingAs($owner)->getJson('/api/v1/events?from=2026-12-01&to=2026-12-03');
    assertEventContract('GET', EVENT_LIST_PATH, $range, 200);
    expect($range->json('events'))->toHaveCount(2)
        ->and($range->json('events.0.local_dates'))->toBe(['2026-12-01', '2026-12-02']);
    assertEventContract('GET', EVENT_LIST_PATH, $this->actingAs($owner)->getJson('/api/v1/events?from=2027-01-01&to=2027-02-12'), 200);

    assertEventContract('GET', EVENT_ITEM_PATH, $this->actingAs($owner)->getJson("/api/v1/events/{$id}"), 200);

    $updated = $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventContractUpdate(['name' => 'Đổi']));
    assertEventContract('PATCH', EVENT_ITEM_PATH, $updated, 200);
    assertEventContract('PATCH', EVENT_ITEM_PATH, $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventContractUpdate([
        'base_version' => 2, 'name' => 'Đổi',
    ])), 200);

    assertEventContract('DELETE', EVENT_ITEM_PATH, $this->actingAs($owner)->deleteJson("/api/v1/events/{$id}", eventContractDelete(['base_version' => 2])), 200);
});

test('authentication, not-found and validation branches satisfy the OpenAPI contract', function () {
    $owner = eventContractOwner();
    $other = User::factory()->create(['is_owner' => false]);
    $id = $this->actingAs($owner)->postJson('/api/v1/events', eventContractCreate())->json('event.id');
    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');

    assertEventContract('GET', EVENT_LIST_PATH, $this->getJson('/api/v1/events?from=2026-12-01&to=2026-12-02'), 401);
    assertEventContract('POST', EVENT_LIST_PATH, $this->postJson('/api/v1/events', eventContractCreate()), 401);
    assertEventContract('GET', EVENT_ITEM_PATH, $this->getJson("/api/v1/events/{$id}"), 401);
    assertEventContract('PATCH', EVENT_ITEM_PATH, $this->patchJson("/api/v1/events/{$id}", eventContractUpdate()), 401);
    assertEventContract('DELETE', EVENT_ITEM_PATH, $this->deleteJson("/api/v1/events/{$id}", eventContractDelete()), 401);

    assertEventContract('GET', EVENT_LIST_PATH, $this->actingAs($other)->getJson('/api/v1/events?from=2026-12-01&to=2026-12-02'), 403);
    assertEventContract('POST', EVENT_LIST_PATH, $this->actingAs($other)->postJson('/api/v1/events', eventContractCreate()), 403);
    assertEventContract('GET', EVENT_ITEM_PATH, $this->actingAs($other)->getJson("/api/v1/events/{$id}"), 403);
    assertEventContract('PATCH', EVENT_ITEM_PATH, $this->actingAs($other)->patchJson("/api/v1/events/{$id}", eventContractUpdate()), 403);
    assertEventContract('DELETE', EVENT_ITEM_PATH, $this->actingAs($other)->deleteJson("/api/v1/events/{$id}", eventContractDelete()), 403);
    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');

    DB::table('account_states')->insert([
        'owner_id' => $other->id, 'timezone' => 'Asia/Ho_Chi_Minh', 'account_revision' => 0, 'data_epoch' => 1, 'write_state' => 'open',
    ]);
    $foreignId = app(CreateEventUseCase::class)->execute(new CreateEventCommand(
        ownerId: $other->id, commandId: (string) Str::uuid(), dataEpoch: 1, name: 'Của người khác',
        description: null, startLocal: '2026-12-01T09:00', endLocal: '2026-12-01T10:00',
    ))['event']['id'];
    assertEventContract('GET', EVENT_ITEM_PATH, $this->actingAs($owner)->getJson("/api/v1/events/{$foreignId}"), 404);
    assertEventContract('PATCH', EVENT_ITEM_PATH, $this->actingAs($owner)->patchJson("/api/v1/events/{$foreignId}", eventContractUpdate()), 404);
    assertEventContract('DELETE', EVENT_ITEM_PATH, $this->actingAs($owner)->deleteJson("/api/v1/events/{$foreignId}", eventContractDelete()), 404);
    assertEventContract('GET', EVENT_ITEM_PATH, $this->actingAs($owner)->getJson('/api/v1/events/'.Str::uuid()), 404);

    assertEventContract('GET', EVENT_LIST_PATH, $this->actingAs($owner)->getJson('/api/v1/events?from=2026-12-01&to=2027-01-13'), 422);
    assertEventContract('GET', EVENT_LIST_PATH, $this->actingAs($owner)->getJson('/api/v1/events?from=2026-12-01'), 422);
    assertEventContract('POST', EVENT_LIST_PATH, $this->actingAs($owner)->postJson('/api/v1/events', eventContractCreate(['all_day' => true])), 422);
    assertEventContract('POST', EVENT_LIST_PATH, $this->actingAs($owner)->postJson('/api/v1/events', eventContractCreate(['name' => ' '])), 422);
    assertEventContract('POST', EVENT_LIST_PATH, $this->actingAs($owner)->postJson('/api/v1/events', eventContractCreate(['start_local' => '2026-12-01T23:00', 'end_local' => '2026-12-01T22:00'])), 422);
    assertEventContract('POST', EVENT_LIST_PATH, $this->actingAs($owner)->postJson('/api/v1/events', eventContractCreate(['start_local' => 'x', 'description' => str_repeat('a', 5001)])), 422);
    assertEventContract('PATCH', EVENT_ITEM_PATH, $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventContractUpdate(['end_local' => '2026-12-01T21:00'])), 422);
    assertEventContract('DELETE', EVENT_ITEM_PATH, $this->actingAs($owner)->deleteJson("/api/v1/events/{$id}", eventContractDelete(['base_version' => 0])), 422);
});

test('Story 7.15 AC-1: the event request schemas and the server refuse the same bodies', function () {
    $owner = eventContractOwner();
    $id = $this->actingAs($owner)->postJson('/api/v1/events', eventContractCreate())->json('event.id');
    $validator = eventContractValidator();

    $content = [
        ['name' => ''], ['name' => ' '], ['name' => str_repeat('ữ', 201)], ['description' => str_repeat('ữ', 5001)],
        ['start_local' => '1899-12-31T23:59'], ['end_local' => '0001-01-01T00:00'], ['start_local' => '2026-12-01 22:00'], ['end_local' => '2026-12-02T01:00:00'],
        ['data_epoch' => '1'],
    ];
    $cases = [];
    foreach ($content as $bad) {
        $cases[] = ['POST', EVENT_LIST_PATH, '/api/v1/events', eventContractCreate($bad)];
        $cases[] = ['PATCH', EVENT_ITEM_PATH, "/api/v1/events/{$id}", eventContractUpdate($bad)];
    }
    $cases[] = ['PATCH', EVENT_ITEM_PATH, "/api/v1/events/{$id}", eventContractUpdate(['base_version' => '1'])];
    $cases[] = ['DELETE', EVENT_ITEM_PATH, "/api/v1/events/{$id}", eventContractDelete(['data_epoch' => '1'])];
    $cases[] = ['DELETE', EVENT_ITEM_PATH, "/api/v1/events/{$id}", eventContractDelete(['base_version' => '1'])];
    foreach ($cases as [$method, $path, $url, $body]) {
        assertEventContract($method, $path, $this->actingAs($owner)->json($method, $url, $body), 422);
        expect(fn () => $validator->validateRequestBody($method, $path, json_encode($body, JSON_THROW_ON_ERROR)))->toThrow(SchemaMismatch::class);
    }

    // The nearest accepted values.
    assertEventContract('POST', EVENT_LIST_PATH, $this->actingAs($owner)->postJson('/api/v1/events', eventContractCreate([
        'name' => str_repeat('ữ', 200), 'description' => str_repeat('ữ', 5000), 'start_local' => '1900-01-01T00:00', 'end_local' => '1900-01-01T00:01',
    ])), 201);
    assertEventContract('POST', EVENT_LIST_PATH, $this->actingAs($owner)->postJson('/api/v1/events', eventContractCreate(['description' => ''])), 201);
});

test('every event problem code satisfies the OpenAPI contract', function () {
    $owner = eventContractOwner();
    $commandId = (string) Str::uuid();
    $id = $this->actingAs($owner)->postJson('/api/v1/events', eventContractCreate(['command_id' => $commandId]))->json('event.id');
    $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventContractUpdate(['name' => 'Bản 2']))->assertOk();

    assertEventContract('POST', EVENT_LIST_PATH, $this->actingAs($owner)->postJson('/api/v1/events', eventContractCreate(['command_id' => $commandId, 'name' => 'Khác'])), 409);
    assertEventContract('PATCH', EVENT_ITEM_PATH, $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventContractUpdate(['command_id' => $commandId, 'base_version' => 2])), 409);
    assertEventContract('DELETE', EVENT_ITEM_PATH, $this->actingAs($owner)->deleteJson("/api/v1/events/{$id}", eventContractDelete(['command_id' => $commandId, 'base_version' => 2])), 409);

    $staleUpdate = $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventContractUpdate(['name' => 'Cũ']));
    assertEventContract('PATCH', EVENT_ITEM_PATH, $staleUpdate, 409);
    expect($staleUpdate->json('code'))->toBe('version_conflict')
        ->and($staleUpdate->json('current_snapshot.name'))->toBe('Bản 2');
    $staleDelete = $this->actingAs($owner)->deleteJson("/api/v1/events/{$id}", eventContractDelete());
    assertEventContract('DELETE', EVENT_ITEM_PATH, $staleDelete, 409);
    expect($staleDelete->json('current_version'))->toBe(2);

    DB::table('account_states')->where('owner_id', $owner->id)->update(['data_epoch' => 2]);
    assertEventContract('POST', EVENT_LIST_PATH, $this->actingAs($owner)->postJson('/api/v1/events', eventContractCreate()), 409);
    assertEventContract('PATCH', EVENT_ITEM_PATH, $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventContractUpdate(['base_version' => 2])), 409);
    assertEventContract('DELETE', EVENT_ITEM_PATH, $this->actingAs($owner)->deleteJson("/api/v1/events/{$id}", eventContractDelete(['base_version' => 2])), 409);

    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);
    assertEventContract('POST', EVENT_LIST_PATH, $this->actingAs($owner)->postJson('/api/v1/events', eventContractCreate(['data_epoch' => 2])), 423);
    assertEventContract('PATCH', EVENT_ITEM_PATH, $this->actingAs($owner)->patchJson("/api/v1/events/{$id}", eventContractUpdate(['data_epoch' => 2, 'base_version' => 2])), 423);
    assertEventContract('DELETE', EVENT_ITEM_PATH, $this->actingAs($owner)->deleteJson("/api/v1/events/{$id}", eventContractDelete(['data_epoch' => 2, 'base_version' => 2])), 423);
});

test('the contract rejects an event with an unknown or missing key, an all-day flag or an unknown problem code', function () {
    $validator = eventContractValidator();
    $json = ['Content-Type' => 'application/json', 'Cache-Control' => 'private, no-store'];
    $problem = ['Content-Type' => 'application/problem+json', 'Cache-Control' => 'private, no-store'];
    $event = [
        'id' => (string) Str::uuid(), 'name' => 'Họp', 'description' => null,
        'starts_at' => '2026-12-01T15:00:00+00:00', 'ends_at' => '2026-12-01T18:00:00+00:00',
        'start_local' => '2026-12-01T22:00', 'end_local' => '2026-12-02T01:00', 'row_version' => 1,
    ];
    $range = ['timezone' => 'Asia/Ho_Chi_Minh', 'from' => '2026-12-01', 'to' => '2026-12-03', 'events' => [
        [...$event, 'local_dates' => ['2026-12-01', '2026-12-02']],
    ]];
    $validator->validate('GET', EVENT_LIST_PATH, new Response(200, $json, json_encode($range, JSON_THROW_ON_ERROR)));
    $validator->validate('GET', EVENT_ITEM_PATH, new Response(200, $json, json_encode(['event' => $event], JSON_THROW_ON_ERROR)));

    $withoutLocal = $event;
    unset($withoutLocal['start_local']);
    foreach ([
        ['event' => $withoutLocal],
        ['event' => [...$event, 'all_day' => false]],
        ['event' => [...$event, 'name' => '']],
        ['event' => [...$event, 'description' => '']],
        ['event' => [...$event, 'start_local' => '2026-12-01T22:00:00']],
        ['event' => [...$event, 'row_version' => 0]],
    ] as $payload) {
        expect(fn () => $validator->validate('GET', EVENT_ITEM_PATH, new Response(200, $json, json_encode($payload, JSON_THROW_ON_ERROR))))
            ->toThrow(ValidationFailed::class);
    }

    foreach ([
        [...$range, 'events' => [$event]],
        [...$range, 'events' => [[...$event, 'local_dates' => []]]],
        ['from' => '2026-12-01', 'to' => '2026-12-03', 'events' => []],
    ] as $payload) {
        expect(fn () => $validator->validate('GET', EVENT_LIST_PATH, new Response(200, $json, json_encode($payload, JSON_THROW_ON_ERROR))))
            ->toThrow(ValidationFailed::class);
    }

    expect(fn () => $validator->validate('PATCH', EVENT_ITEM_PATH, new Response(409, $problem, json_encode([
        'message' => 'Xung đột', 'code' => 'event_conflict',
    ], JSON_THROW_ON_ERROR))))->toThrow(ValidationFailed::class);
    expect(fn () => $validator->validate('PATCH', EVENT_ITEM_PATH, new Response(409, $problem, json_encode([
        'message' => 'Xung đột', 'code' => 'version_conflict', 'resource_id' => $event['id'], 'current_version' => 1,
        'current_snapshot' => $withoutLocal,
    ], JSON_THROW_ON_ERROR))))->toThrow(ValidationFailed::class);

    $deletion = ['deleted_event_id' => $event['id'], 'account_revision' => 2, 'data_epoch' => 1];
    $validator->validate('DELETE', EVENT_ITEM_PATH, new Response(200, $json, json_encode($deletion, JSON_THROW_ON_ERROR)));
    expect(fn () => $validator->validate('DELETE', EVENT_ITEM_PATH, new Response(200, $json, json_encode([...$deletion, 'trashed' => true], JSON_THROW_ON_ERROR))))
        ->toThrow(ValidationFailed::class);
});

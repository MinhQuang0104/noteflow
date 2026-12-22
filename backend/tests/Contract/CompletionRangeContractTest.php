<?php

use App\Models\User;
use GuzzleHttp\Psr7\Response;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use League\OpenAPIValidation\PSR7\Exception\ValidationFailed;
use Tests\Contract\OpenApiResponseValidator;

uses(RefreshDatabase::class);

const COMPLETION_RANGE_PATH = '/api/v1/challenge-completions';

function completionRangeContractValidator(): OpenApiResponseValidator
{
    return new OpenApiResponseValidator(dirname(__DIR__, 3).'/contracts/openapi.yaml');
}

function assertCompletionRangeContract(TestResponse $response, int $status): void
{
    $response->assertStatus($status);
    completionRangeContractValidator()->validate('GET', COMPLETION_RANGE_PATH, new Response(
        $response->getStatusCode(),
        $response->headers->all(),
        $response->getContent(),
    ));
}

function completionRangeContractOwner(): User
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

function completionRangeContractDone(User $owner, string $name, string $date, ?string $archivedOn = null): string
{
    $id = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id, 'owner_id' => $owner->id, 'name' => $name, 'start_date' => '2026-11-02',
        'archived_on' => $archivedOn, 'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
    DB::table('challenge_daily_records')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $id, 'local_date' => $date, 'is_done' => true,
        'completion_version' => 1, 'journal' => null, 'journal_version' => 0,
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);

    return $id;
}

test('every success response satisfies the OpenAPI contract', function () {
    $owner = completionRangeContractOwner();
    completionRangeContractDone($owner, 'Walk', '2026-12-01');
    completionRangeContractDone($owner, 'Đọc sách', '2026-12-01', '2026-12-02');

    $range = $this->actingAs($owner)->getJson('/api/v1/challenge-completions?from=2026-11-30&to=2027-01-11');
    assertCompletionRangeContract($range, 200);
    expect($range->json('items'))->toHaveCount(2);

    $empty = $this->actingAs($owner)->getJson('/api/v1/challenge-completions?from=2027-01-11&to=2027-01-12');
    assertCompletionRangeContract($empty, 200);
    expect($empty->json('items'))->toBe([]);
});

test('authentication, authorization and every field problem satisfy the OpenAPI contract', function () {
    $owner = completionRangeContractOwner();
    $other = User::factory()->create(['is_owner' => false]);
    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');

    assertCompletionRangeContract($this->getJson('/api/v1/challenge-completions?from=2026-11-30&to=2027-01-11'), 401);
    assertCompletionRangeContract($this->actingAs($other)->getJson('/api/v1/challenge-completions?from=2026-11-30&to=2027-01-11'), 403);

    foreach ([
        'from=2026-11-30&to=2027-01-12',
        'from=2026-12-01&to=2026-12-01',
        'from=2026-12-02&to=2026-12-01',
        'from=2026-02-30&to=2026-03-02',
        'from=01/12/2026&to=mai',
        'from=2026-12-01',
        'from=2026-12-01&to=2026-12-02&tz=UTC',
    ] as $query) {
        assertCompletionRangeContract($this->actingAs($owner)->getJson("/api/v1/challenge-completions?{$query}"), 422);
    }
});

test('the contract rejects an item or result with an unknown or missing key, an empty name or a non-date day', function () {
    $validator = completionRangeContractValidator();
    $json = ['Content-Type' => 'application/json', 'Cache-Control' => 'private, no-store'];
    $item = ['local_date' => '2026-12-01', 'challenge_id' => (string) Str::uuid(), 'challenge_name' => 'Walk'];
    $range = ['timezone' => 'Asia/Ho_Chi_Minh', 'from' => '2026-11-30', 'to' => '2027-01-11', 'items' => [$item]];

    $validator->validate('GET', COMPLETION_RANGE_PATH, new Response(200, $json, json_encode($range, JSON_THROW_ON_ERROR)));

    $withoutName = $item;
    unset($withoutName['challenge_name']);
    foreach ([
        [...$range, 'items' => [$withoutName]],
        [...$range, 'items' => [[...$item, 'is_done' => true]]],
        [...$range, 'items' => [[...$item, 'challenge_name' => '']]],
        [...$range, 'items' => [[...$item, 'local_date' => '2026-12-01T00:00']]],
        [...$range, 'items' => [[...$item, 'challenge_id' => 'walk']]],
        ['from' => '2026-11-30', 'to' => '2027-01-11', 'items' => []],
        [...$range, 'events' => []],
    ] as $payload) {
        expect(fn () => $validator->validate('GET', COMPLETION_RANGE_PATH, new Response(200, $json, json_encode($payload, JSON_THROW_ON_ERROR))))
            ->toThrow(ValidationFailed::class);
    }
});

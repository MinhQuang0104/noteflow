<?php

use App\Models\User;
use App\Modules\Identity\Contracts\Clock;
use GuzzleHttp\Psr7\Response;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use League\OpenAPIValidation\PSR7\Exception\ValidationFailed;
use League\OpenAPIValidation\Schema\Exception\SchemaMismatch;
use Tests\Contract\OpenApiResponseValidator;

uses(RefreshDatabase::class);

function challengeContractValidator(): OpenApiResponseValidator
{
    return new OpenApiResponseValidator(dirname(__DIR__, 3).'/contracts/openapi.yaml');
}

function challengePsrResponse(TestResponse $response): Response
{
    return new Response(
        $response->getStatusCode(),
        $response->headers->all(),
        $response->getContent(),
    );
}

function assertChallengeContractResponse(
    OpenApiResponseValidator $validator,
    string $method,
    string $path,
    TestResponse $response,
    int $status,
): void {
    $response->assertStatus($status);
    $validator->validate($method, $path, challengePsrResponse($response));
    $validator->validateRequestBehind($method, $path, $response);
}

function createContractOwner(int $epoch = 1, string $writeState = 'open'): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->updateOrInsert(
        ['owner_id' => $owner->id],
        [
            'timezone' => 'Asia/Ho_Chi_Minh',
            'account_revision' => 0,
            'data_epoch' => $epoch,
            'write_state' => $writeState,
        ]
    );

    return $owner;
}

test('Story 7.15 AC-1 and AC-3: every challenge write route and its schema refuse text in an integer field and a description over 5,000 characters', function () {
    completionContractClock();
    $owner = createContractOwner();
    $validator = challengeContractValidator();
    $id = completionContractChallenge($owner);
    $command = fn (array $fields): array => ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, ...$fields];
    $item = '/api/v1/challenges/{id}';
    $url = "/api/v1/challenges/{$id}";
    $create = ['name' => 'X', 'target_days' => 3];
    $update = ['base_version' => 1, 'name' => 'X'];

    $bad = [
        ['POST', '/api/v1/challenges', '/api/v1/challenges', $command([...$create, 'description' => str_repeat('ữ', 5001)])],
        ['PATCH', $item, $url, $command([...$update, 'description' => str_repeat('ữ', 5001)])],
    ];
    foreach ([
        ['POST', '/api/v1/challenges', '/api/v1/challenges', $create, ['data_epoch', 'target_days']],
        ['PATCH', $item, $url, $update, ['data_epoch', 'base_version']],
        ['POST', "{$item}/archive", "{$url}/archive", ['base_version' => 1], ['data_epoch', 'base_version']],
        ['PUT', "{$item}/journals/{date}", "{$url}/journals/2026-09-20", ['base_version' => 0, 'journal' => 'X'], ['data_epoch', 'base_version']],
        ['PUT', "{$item}/completions/{date}", "{$url}/completions/2026-09-20", ['is_done' => true, 'base_completion_version' => 0], ['data_epoch', 'base_completion_version']],
        ['PUT', "{$item}/pending-target", "{$url}/pending-target", ['base_version' => 1, 'target_days' => 3], ['data_epoch', 'base_version', 'target_days']],
        ['DELETE', "{$item}/pending-target", "{$url}/pending-target", ['base_version' => 1], ['data_epoch', 'base_version']],
    ] as [$method, $path, $target, $body, $fields]) {
        $validator->validateRequestBody($method, $path, json_encode($command($body), JSON_THROW_ON_ERROR));
        foreach ($fields as $field) {
            $bad[] = [$method, $path, $target, $command([...$body, $field => '1'])];
        }
    }
    foreach ($bad as [$method, $path, $target, $body]) {
        assertChallengeContractResponse($validator, $method, $path, $this->actingAs($owner)->json($method, $target, $body), 422);
        expect(fn () => $validator->validateRequestBody($method, $path, json_encode($body, JSON_THROW_ON_ERROR)))->toThrow(SchemaMismatch::class);
    }

    assertChallengeContractResponse($validator, 'POST', '/api/v1/challenges',
        $this->actingAs($owner)->postJson('/api/v1/challenges', $command([...$create, 'description' => str_repeat('ữ', 5000)])), 201);
});

test('challenge list and detail responses satisfy OpenAPI contract', function () {
    $owner = createContractOwner();
    $validator = challengeContractValidator();

    // List empty
    $listRes = $this->actingAs($owner)->getJson('/api/v1/challenges');
    $validator->validate('GET', '/api/v1/challenges', challengePsrResponse($listRes));

    // Create a challenge
    $createRes = $this->actingAs($owner)->postJson('/api/v1/challenges', [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'name' => 'Contract Challenge',
        'description' => 'Test description',
        'target_days' => 4,
    ]);
    assertChallengeContractResponse($validator, 'POST', '/api/v1/challenges', $createRes, 201);
    $challengeId = $createRes->json('challenge.id');

    // Detail 200
    $detailRes = $this->actingAs($owner)->getJson('/api/v1/challenges/'.$challengeId);
    $validator->validate('GET', '/api/v1/challenges/{id}', challengePsrResponse($detailRes));

    // Detail 404
    $notfoundRes = $this->actingAs($owner)->getJson('/api/v1/challenges/'.Str::uuid());
    $validator->validate('GET', '/api/v1/challenges/{id}', challengePsrResponse($notfoundRes));

    expect(true)->toBeTrue();
});

test('challenge update, conflict, and validation responses satisfy OpenAPI contract', function () {
    $owner = createContractOwner();
    $validator = challengeContractValidator();

    $createRes = $this->actingAs($owner)->postJson('/api/v1/challenges', [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'name' => 'Original Challenge',
        'target_days' => 5,
    ]);
    $challengeId = $createRes->json('challenge.id');

    // Update 200
    $updateRes = $this->actingAs($owner)->patchJson('/api/v1/challenges/'.$challengeId, [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'base_version' => 1,
        'name' => 'Updated Challenge',
        'description' => 'Updated description',
    ]);
    assertChallengeContractResponse($validator, 'PATCH', '/api/v1/challenges/{id}', $updateRes, 200);

    // Stale conflict 409
    $conflictRes = $this->actingAs($owner)->patchJson('/api/v1/challenges/'.$challengeId, [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'base_version' => 1, // stale
        'name' => 'Stale Attempt',
    ]);
    assertChallengeContractResponse($validator, 'PATCH', '/api/v1/challenges/{id}', $conflictRes, 409);

    // Validation error 422
    $invalidRes = $this->actingAs($owner)->postJson('/api/v1/challenges', [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'name' => '',
        'target_days' => 9,
    ]);
    $validator->validate('POST', '/api/v1/challenges', challengePsrResponse($invalidRes));

    // Write fence 423
    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);
    $lockedRes = $this->actingAs($owner)->postJson('/api/v1/challenges', [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'name' => 'Locked',
        'target_days' => 3,
    ]);
    assertChallengeContractResponse($validator, 'POST', '/api/v1/challenges', $lockedRes, 423);

    expect(true)->toBeTrue();
});

test('journal read, write, conflict, validation, and write fence satisfy OpenAPI contract', function () {
    $owner = createContractOwner();
    $id = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id,
        'owner_id' => $owner->id,
        'name' => 'Journal contract',
        'start_date' => '2026-09-19',
        'row_version' => 1,
        'created_at' => now(),
        'updated_at' => now(),
    ]);
    $path = '/api/v1/challenges/{id}/journals/{date}';
    $url = "/api/v1/challenges/{$id}/journals/2026-09-19";
    $validator = challengeContractValidator();

    $read = $this->actingAs($owner)->getJson($url);
    $read->assertOk();
    $validator->validate('GET', $path, challengePsrResponse($read));

    $write = $this->actingAs($owner)->putJson($url, [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'base_version' => 0,
        'journal' => 'Saved text',
    ]);
    assertChallengeContractResponse($validator, 'PUT', $path, $write, 200);

    $conflict = $this->actingAs($owner)->putJson($url, [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'base_version' => 0,
        'journal' => 'Stale text',
    ]);
    $conflict->assertStatus(409)
        ->assertJsonPath('code', 'version_conflict')
        ->assertJsonPath('resource_id', $id)
        ->assertJsonPath('current_version', 1)
        ->assertJsonPath('current_snapshot.challenge_id', $id)
        ->assertJsonPath('current_snapshot.local_date', '2026-09-19')
        ->assertJsonPath('current_snapshot.journal', 'Saved text')
        ->assertJsonPath('current_snapshot.journal_version', 1);
    assertChallengeContractResponse($validator, 'PUT', $path, $conflict, 409);

    $invalid = $this->actingAs($owner)->putJson($url, [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'base_version' => 1,
        'journal' => ' ',
    ]);
    $invalid->assertStatus(422);
    $validator->validate('PUT', $path, challengePsrResponse($invalid));

    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);
    $locked = $this->actingAs($owner)->putJson($url, [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'base_version' => 1,
        'journal' => 'Blocked',
    ]);
    assertChallengeContractResponse($validator, 'PUT', $path, $locked, 423);
});

test('contract covers challenge list and detail authentication branches', function () {
    $owner = createContractOwner();
    $other = User::factory()->create(['is_owner' => false]);
    $validator = challengeContractValidator();
    $challengeId = (string) Str::uuid();

    assertChallengeContractResponse($validator, 'GET', '/api/v1/challenges', $this->getJson('/api/v1/challenges'), 401);
    assertChallengeContractResponse($validator, 'GET', '/api/v1/challenges', $this->actingAs($other)->getJson('/api/v1/challenges'), 403);

    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');
    assertChallengeContractResponse($validator, 'GET', '/api/v1/challenges/{id}', $this->getJson('/api/v1/challenges/'.$challengeId), 401);
    assertChallengeContractResponse($validator, 'GET', '/api/v1/challenges/{id}', $this->actingAs($other)->getJson('/api/v1/challenges/'.$challengeId), 403);
    expect($owner->exists)->toBeTrue();
});

test('contract covers challenge mutation authentication, conflict, not-found, validation, and fence branches', function () {
    $owner = createContractOwner();
    $other = User::factory()->create(['is_owner' => false]);
    $validator = challengeContractValidator();
    $createPayload = [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'name' => 'Contract mutation challenge',
        'target_days' => 3,
    ];
    $challengeId = $this->actingAs($owner)->postJson('/api/v1/challenges', $createPayload)->json('challenge.id');

    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');
    assertChallengeContractResponse($validator, 'POST', '/api/v1/challenges', $this->postJson('/api/v1/challenges', $createPayload), 401);
    assertChallengeContractResponse($validator, 'POST', '/api/v1/challenges', $this->actingAs($other)->postJson('/api/v1/challenges', $createPayload), 403);

    DB::table('account_states')->where('owner_id', $owner->id)->update(['data_epoch' => 2]);
    assertChallengeContractResponse($validator, 'POST', '/api/v1/challenges', $this->actingAs($owner)->postJson('/api/v1/challenges', [
        ...$createPayload,
        'command_id' => (string) Str::uuid(),
    ]), 409);

    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');
    assertChallengeContractResponse($validator, 'PATCH', '/api/v1/challenges/{id}', $this->patchJson('/api/v1/challenges/'.$challengeId, [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'base_version' => 1,
        'name' => 'Guest update',
    ]), 401);
    assertChallengeContractResponse($validator, 'PATCH', '/api/v1/challenges/{id}', $this->actingAs($other)->patchJson('/api/v1/challenges/'.$challengeId, [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'base_version' => 1,
        'name' => 'Other update',
    ]), 403);

    assertChallengeContractResponse($validator, 'PATCH', '/api/v1/challenges/{id}', $this->actingAs($owner)->patchJson('/api/v1/challenges/'.Str::uuid(), [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 2,
        'base_version' => 1,
        'name' => 'Missing challenge',
    ]), 404);
    assertChallengeContractResponse($validator, 'PATCH', '/api/v1/challenges/{id}', $this->actingAs($owner)->patchJson('/api/v1/challenges/'.$challengeId, [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 2,
        'base_version' => 1,
        'name' => '   ',
    ]), 422);

    DB::table('account_states')->where('owner_id', $owner->id)->update(['data_epoch' => 1, 'write_state' => 'locked_for_import']);
    assertChallengeContractResponse($validator, 'PATCH', '/api/v1/challenges/{id}', $this->actingAs($owner)->patchJson('/api/v1/challenges/'.$challengeId, [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'base_version' => 1,
        'name' => 'Blocked update',
    ]), 423);
});

test('contract covers journal read authentication, not-found, and invalid-day branches', function () {
    $owner = createContractOwner();
    $other = User::factory()->create(['is_owner' => false]);
    $validator = challengeContractValidator();
    $challengeId = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $challengeId,
        'owner_id' => $owner->id,
        'name' => 'Journal contract branches',
        'start_date' => '2026-09-19',
        'row_version' => 1,
        'created_at' => now(),
        'updated_at' => now(),
    ]);
    $path = '/api/v1/challenges/{id}/journals/{date}';
    $url = "/api/v1/challenges/{$challengeId}/journals/2026-09-20";

    assertChallengeContractResponse($validator, 'GET', $path, $this->getJson($url), 401);
    assertChallengeContractResponse($validator, 'GET', $path, $this->actingAs($other)->getJson($url), 403);
    assertChallengeContractResponse($validator, 'GET', $path, $this->actingAs($owner)->getJson('/api/v1/challenges/'.Str::uuid().'/journals/2026-09-20'), 404);
    assertChallengeContractResponse($validator, 'GET', $path, $this->actingAs($owner)->getJson("/api/v1/challenges/{$challengeId}/journals/2026-09-18"), 422);
});

test('contract covers journal write authentication and not-found branches', function () {
    $owner = createContractOwner();
    $other = User::factory()->create(['is_owner' => false]);
    $validator = challengeContractValidator();
    $payload = [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'base_version' => 0,
        'journal' => 'Contract journal branch',
    ];
    $path = '/api/v1/challenges/{id}/journals/{date}';
    $challengeId = (string) Str::uuid();
    $url = "/api/v1/challenges/{$challengeId}/journals/2026-09-20";

    assertChallengeContractResponse($validator, 'PUT', $path, $this->putJson($url, $payload), 401);
    assertChallengeContractResponse($validator, 'PUT', $path, $this->actingAs($other)->putJson($url, $payload), 403);
    assertChallengeContractResponse($validator, 'PUT', $path, $this->actingAs($owner)->putJson($url, $payload), 404);
});

test('journal conflict contract rejects a missing or wrong-family snapshot', function () {
    $validator = challengeContractValidator();
    $path = '/api/v1/challenges/{id}/journals/{date}';
    $headers = [
        'Content-Type' => 'application/problem+json',
        'Cache-Control' => 'private, no-store',
    ];

    foreach ([
        [
            'message' => 'Version conflict',
            'code' => 'version_conflict',
            'resource_id' => (string) Str::uuid(),
            'current_version' => 2,
        ],
        [
            'message' => 'Version conflict',
            'code' => 'version_conflict',
            'resource_id' => (string) Str::uuid(),
            'current_version' => 2,
            'current_snapshot' => [
                'id' => (string) Str::uuid(),
                'name' => 'Wrong family',
                'description' => null,
                'start_date' => '2026-09-19',
                'target_days' => 3,
                'row_version' => 2,
            ],
        ],
    ] as $payload) {
        expect(fn () => $validator->validate('PUT', $path, new Response(409, $headers, json_encode($payload, JSON_THROW_ON_ERROR))))
            ->toThrow(ValidationFailed::class);
    }
});

function completionContractClock(): void
{
    // Account-today in Asia/Ho_Chi_Minh is 2026-09-21.
    app()->instance(Clock::class, new class implements Clock
    {
        public function now(): DateTimeImmutable
        {
            return new DateTimeImmutable('2026-09-20T20:00:00+00:00');
        }
    });
}

function completionContractChallenge(User $owner): string
{
    $id = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id,
        'owner_id' => $owner->id,
        'name' => 'Completion contract',
        'start_date' => '2026-09-19',
        'row_version' => 1,
        'created_at' => now(),
        'updated_at' => now(),
    ]);

    return $id;
}

test('challenge list with week progress and today state satisfies OpenAPI contract', function () {
    completionContractClock();
    $owner = createContractOwner();
    $id = completionContractChallenge($owner);
    $validator = challengeContractValidator();

    $list = $this->actingAs($owner)->getJson('/api/v1/challenges');
    $list->assertOk()->assertJsonPath('challenges.0.id', $id);
    $validator->validate('GET', '/api/v1/challenges', challengePsrResponse($list));

    $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/2026-09-21", [
        'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => true, 'base_completion_version' => 0,
    ])->assertOk();
    $done = $this->actingAs($owner)->getJson('/api/v1/challenges');
    $done->assertJsonPath('challenges.0.today.is_done', true);
    $validator->validate('GET', '/api/v1/challenges', challengePsrResponse($done));
});

test('completion Done, replay, problem, validation, fence and access branches satisfy OpenAPI contract', function () {
    completionContractClock();
    $owner = createContractOwner();
    $other = User::factory()->create(['is_owner' => false]);
    $id = completionContractChallenge($owner);
    $validator = challengeContractValidator();
    $path = '/api/v1/challenges/{id}/completions/{date}';
    $url = "/api/v1/challenges/{$id}/completions/2026-09-21";
    $command = ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => true, 'base_completion_version' => 0];

    assertChallengeContractResponse($validator, 'PUT', $path, $this->putJson($url, $command), 401);
    assertChallengeContractResponse($validator, 'PUT', $path, $this->actingAs($other)->putJson($url, $command), 403);
    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');

    assertChallengeContractResponse($validator, 'PUT', $path, $this->actingAs($owner)->putJson($url, $command), 200);
    assertChallengeContractResponse($validator, 'PUT', $path, $this->actingAs($owner)->putJson($url, $command), 200);
    $otherChallenge = completionContractChallenge($owner);
    assertChallengeContractResponse($validator, 'PUT', $path,
        $this->actingAs($owner)->putJson("/api/v1/challenges/{$otherChallenge}/completions/2026-09-21", $command), 409);
    assertChallengeContractResponse($validator, 'PUT', $path,
        $this->actingAs($owner)->putJson('/api/v1/challenges/'.Str::uuid().'/completions/2026-09-21', [...$command, 'command_id' => (string) Str::uuid()]), 404);
    assertChallengeContractResponse($validator, 'PUT', $path,
        $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/2026-09-22", [...$command, 'command_id' => (string) Str::uuid()]), 422);
    assertChallengeContractResponse($validator, 'PUT', $path,
        $this->actingAs($owner)->putJson($url, ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => true]), 422);

    // Undo (version 2), an undo that converges on a day never Done (version 0) and a stale opposite change.
    assertChallengeContractResponse($validator, 'PUT', $path,
        $this->actingAs($owner)->putJson($url, ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => false, 'base_completion_version' => 1]), 200);
    assertChallengeContractResponse($validator, 'PUT', $path,
        $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/2026-09-20", ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => false, 'base_completion_version' => 0]), 200);
    $conflict = $this->actingAs($owner)->putJson($url, ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => true, 'base_completion_version' => 1]);
    assertChallengeContractResponse($validator, 'PUT', $path, $conflict, 409);
    expect($conflict->json('code'))->toBe('version_conflict');

    DB::table('account_states')->where('owner_id', $owner->id)->update(['data_epoch' => 2]);
    assertChallengeContractResponse($validator, 'PUT', $path,
        $this->actingAs($owner)->putJson($url, [...$command, 'command_id' => (string) Str::uuid()]), 409);
    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);
    assertChallengeContractResponse($validator, 'PUT', $path,
        $this->actingAs($owner)->putJson($url, ['command_id' => (string) Str::uuid(), 'data_epoch' => 2, 'is_done' => true, 'base_completion_version' => 2]), 423);
});

test('completion conflict contract rejects a missing or wrong-family snapshot', function () {
    $validator = challengeContractValidator();
    $headers = ['Content-Type' => 'application/problem+json', 'Cache-Control' => 'private, no-store'];
    $base = ['message' => 'Version conflict', 'code' => 'version_conflict', 'resource_id' => (string) Str::uuid(), 'current_version' => 2];

    foreach ([
        $base,
        [...$base, 'current_snapshot' => ['challenge_id' => (string) Str::uuid(), 'local_date' => '2026-09-21', 'journal' => 'x', 'journal_version' => 2]],
    ] as $payload) {
        expect(fn () => $validator->validate('PUT', '/api/v1/challenges/{id}/completions/{date}', new Response(409, $headers, json_encode($payload, JSON_THROW_ON_ERROR))))
            ->toThrow(ValidationFailed::class);
    }
});

test('week day history success, validation and access branches satisfy OpenAPI contract', function () {
    completionContractClock();
    $owner = createContractOwner();
    $other = User::factory()->create(['is_owner' => false]);
    $id = completionContractChallenge($owner);
    $validator = challengeContractValidator();
    $path = '/api/v1/challenges/{id}/weeks/{week_start}/days';
    $url = "/api/v1/challenges/{$id}/weeks/2026-09-14/days";

    assertChallengeContractResponse($validator, 'GET', $path, $this->getJson($url), 401);
    assertChallengeContractResponse($validator, 'GET', $path, $this->actingAs($other)->getJson($url), 403);
    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');

    $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/2026-09-20", [
        'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => true, 'base_completion_version' => 0,
    ])->assertOk();
    $week = $this->actingAs($owner)->getJson($url);
    assertChallengeContractResponse($validator, 'GET', $path, $week, 200);
    expect($week->json('days.5.not_editable_reason'))->toBeNull()
        ->and($week->json('days.0.not_editable_reason'))->toBe('before_start')
        // This contract challenge has no stored target period, so its target is the default of one.
        ->and($week->json('evaluation'))->toBe(['done_days' => 1, 'target_days' => 1, 'status' => 'met', 'warm_up' => true]);
    $current = $this->actingAs($owner)->getJson("/api/v1/challenges/{$id}/weeks/2026-09-21/days");
    assertChallengeContractResponse($validator, 'GET', $path, $current, 200);
    expect($current->json('days.1.not_editable_reason'))->toBe('future')
        ->and($current->json('evaluation'))->toBe(['done_days' => 0, 'target_days' => 1, 'status' => 'in_progress', 'warm_up' => false]);

    assertChallengeContractResponse($validator, 'GET', $path,
        $this->actingAs($owner)->getJson("/api/v1/challenges/{$id}/weeks/2026-09-16/days"), 422);
    assertChallengeContractResponse($validator, 'GET', $path,
        $this->actingAs($owner)->getJson('/api/v1/challenges/'.Str::uuid().'/weeks/2026-09-14/days'), 404);
});

test('week day history contract rejects an unknown reason, a short week and a null or malformed evaluation', function () {
    $validator = challengeContractValidator();
    $headers = ['Content-Type' => 'application/json', 'Cache-Control' => 'private, no-store'];
    $day = ['local_date' => '2026-09-14', 'is_done' => false, 'completion_version' => 0, 'has_journal' => false, 'editable' => false, 'not_editable_reason' => 'before_start'];
    $week = ['start_date' => '2026-09-14', 'end_date' => '2026-09-20', 'has_previous' => false, 'has_next' => true];
    $evaluation = ['done_days' => 4, 'target_days' => 3, 'status' => 'met'];
    $path = '/api/v1/challenges/{id}/weeks/{week_start}/days';

    // The valid shape, including more Done days than the target, passes.
    $validator->validate('GET', $path, new Response(200, $headers, json_encode(
        ['week' => $week, 'days' => array_fill(0, 7, $day), 'evaluation' => $evaluation], JSON_THROW_ON_ERROR)));
    // A warm-up week keeps its Done days and result.
    $validator->validate('GET', $path, new Response(200, $headers, json_encode(
        ['week' => $week, 'days' => array_fill(0, 7, $day), 'evaluation' => [...$evaluation, 'warm_up' => true]], JSON_THROW_ON_ERROR)));
    // The unmet archive week of an archived challenge (Story 3.6).
    $validator->validate('GET', $path, new Response(200, $headers, json_encode(
        ['week' => $week, 'days' => array_fill(0, 7, $day), 'evaluation' => ['done_days' => 1, 'target_days' => 3, 'status' => 'tracking_ended', 'warm_up' => false]], JSON_THROW_ON_ERROR)));

    foreach ([
        ['week' => $week, 'days' => array_fill(0, 7, $day), 'evaluation' => [...$evaluation, 'warm_up' => null]],
        ['week' => $week, 'days' => array_fill(0, 7, $day), 'evaluation' => [...$evaluation, 'warm_up' => 'yes']],
        ['week' => $week, 'days' => array_fill(0, 6, $day), 'evaluation' => $evaluation],
        ['week' => $week, 'days' => array_fill(0, 7, [...$day, 'not_editable_reason' => 'closed']), 'evaluation' => $evaluation],
        ['week' => $week, 'days' => array_fill(0, 7, $day), 'evaluation' => null],
        ['week' => $week, 'days' => array_fill(0, 7, $day), 'evaluation' => [...$evaluation, 'status' => 'failed']],
        ['week' => $week, 'days' => array_fill(0, 7, $day), 'evaluation' => [...$evaluation, 'done_days' => 8]],
        ['week' => $week, 'days' => array_fill(0, 7, $day), 'evaluation' => [...$evaluation, 'target_days' => 0]],
        ['week' => $week, 'days' => array_fill(0, 7, $day), 'evaluation' => ['done_days' => 4, 'target_days' => 3]],
        ['week' => $week, 'days' => array_fill(0, 7, $day), 'evaluation' => [...$evaluation, 'streak' => 1]],
    ] as $payload) {
        expect(fn () => $validator->validate('GET', $path, new Response(200, $headers, json_encode($payload, JSON_THROW_ON_ERROR))))
            ->toThrow(ValidationFailed::class);
    }
});

test('the challenge list week_progress keeps its shape and does not carry the evaluation status', function () {
    $validator = challengeContractValidator();
    $headers = ['Content-Type' => 'application/json', 'Cache-Control' => 'private, no-store'];
    $challenge = [
        'id' => (string) Str::uuid(), 'name' => 'Walk', 'description' => null, 'start_date' => '2026-09-14',
        'archived_on' => null, 'target_days' => 3, 'row_version' => 1,
        'created_at' => '2026-09-14T00:00:00+00:00', 'updated_at' => '2026-09-14T00:00:00+00:00',
        'week_progress' => ['start_date' => '2026-09-21', 'end_date' => '2026-09-27', 'done_days' => 2, 'target_days' => 3],
        'today' => ['local_date' => '2026-09-23', 'is_done' => false, 'completion_version' => 0],
    ];

    $validator->validate('GET', '/api/v1/challenges', new Response(200, $headers, json_encode(['challenges' => [$challenge]], JSON_THROW_ON_ERROR)));
    $withStatus = [...$challenge, 'week_progress' => [...$challenge['week_progress'], 'status' => 'in_progress']];
    expect(fn () => $validator->validate('GET', '/api/v1/challenges', new Response(200, $headers, json_encode(['challenges' => [$withStatus]], JSON_THROW_ON_ERROR))))
        ->toThrow(ValidationFailed::class);
});

test('completion contract rejects a result without the shared week projection', function () {
    $validator = challengeContractValidator();
    $headers = ['Content-Type' => 'application/json', 'Cache-Control' => 'private, no-store'];
    $payload = [
        'completion' => ['challenge_id' => (string) Str::uuid(), 'local_date' => '2026-09-21', 'is_done' => true, 'completion_version' => 1],
        'account_revision' => 1,
        'data_epoch' => 1,
    ];

    expect(fn () => $validator->validate('PUT', '/api/v1/challenges/{id}/completions/{date}', new Response(200, $headers, json_encode($payload, JSON_THROW_ON_ERROR))))
        ->toThrow(ValidationFailed::class);
});

function archiveContractChallenge(User $owner, ?string $archivedOn = null): string
{
    $id = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id, 'owner_id' => $owner->id, 'name' => 'Archive contract', 'start_date' => '2026-09-19',
        'archived_on' => $archivedOn, 'row_version' => $archivedOn === null ? 1 : 2,
        'created_at' => now(), 'updated_at' => now(),
    ]);

    return $id;
}

test('archive success, replay, problem, validation, fence and access branches satisfy OpenAPI contract', function () {
    completionContractClock();
    $owner = createContractOwner();
    $other = User::factory()->create(['is_owner' => false]);
    $id = archiveContractChallenge($owner);
    $validator = challengeContractValidator();
    $path = '/api/v1/challenges/{id}/archive';
    $url = "/api/v1/challenges/{$id}/archive";
    $command = ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 1];

    assertChallengeContractResponse($validator, 'POST', $path, $this->postJson($url, $command), 401);
    assertChallengeContractResponse($validator, 'POST', $path, $this->actingAs($other)->postJson($url, $command), 403);
    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');

    assertChallengeContractResponse($validator, 'POST', $path, $this->actingAs($owner)->postJson($url, $command + ['extra' => 1]), 422);
    assertChallengeContractResponse($validator, 'POST', $path, $this->actingAs($owner)->postJson($url, ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 3]), 409);
    assertChallengeContractResponse($validator, 'POST', $path, $this->actingAs($owner)->postJson($url, $command), 200);
    assertChallengeContractResponse($validator, 'POST', $path, $this->actingAs($owner)->postJson($url, $command), 200);
    assertChallengeContractResponse($validator, 'POST', $path, $this->actingAs($owner)->postJson($url, ['base_version' => 2] + $command), 409);
    assertChallengeContractResponse($validator, 'POST', $path, $this->actingAs($owner)->postJson($url, ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 2]), 409);
    assertChallengeContractResponse($validator, 'POST', $path, $this->actingAs($owner)->postJson($url, ['command_id' => (string) Str::uuid(), 'data_epoch' => 2, 'base_version' => 2]), 409);
    assertChallengeContractResponse($validator, 'POST', $path, $this->actingAs($owner)->postJson('/api/v1/challenges/'.Str::uuid().'/archive', ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 1]), 404);
    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);
    assertChallengeContractResponse($validator, 'POST', $path, $this->actingAs($owner)->postJson($url, ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 2]), 423);
});

test('archived list, archived detail, archived metadata edit and status validation satisfy OpenAPI contract', function () {
    completionContractClock();
    $owner = createContractOwner();
    $id = archiveContractChallenge($owner, '2026-09-20');
    archiveContractChallenge($owner);
    $validator = challengeContractValidator();

    $archived = $this->actingAs($owner)->getJson('/api/v1/challenges?status=archived');
    $archived->assertJsonPath('challenges.0.archived_on', '2026-09-20')->assertJsonCount(1, 'challenges');
    assertChallengeContractResponse($validator, 'GET', '/api/v1/challenges', $archived, 200);
    assertChallengeContractResponse($validator, 'GET', '/api/v1/challenges', $this->actingAs($owner)->getJson('/api/v1/challenges?status=active'), 200);
    assertChallengeContractResponse($validator, 'GET', '/api/v1/challenges', $this->actingAs($owner)->getJson('/api/v1/challenges?status=deleted'), 422);
    assertChallengeContractResponse($validator, 'GET', '/api/v1/challenges/{id}', $this->actingAs($owner)->getJson("/api/v1/challenges/{$id}"), 200);
    assertChallengeContractResponse($validator, 'PATCH', '/api/v1/challenges/{id}', $this->actingAs($owner)->patchJson("/api/v1/challenges/{$id}", [
        'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 2, 'name' => 'Renamed',
    ]), 409);
});

test('completion and journal after_archive problems satisfy OpenAPI contract', function () {
    completionContractClock();
    $owner = createContractOwner();
    $id = archiveContractChallenge($owner, '2026-09-20');
    $validator = challengeContractValidator();

    $completion = $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/2026-09-21", [
        'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => true, 'base_completion_version' => 0,
    ]);
    $completion->assertJsonPath('code', 'after_archive');
    assertChallengeContractResponse($validator, 'PUT', '/api/v1/challenges/{id}/completions/{date}', $completion, 409);

    $journal = $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/journals/2026-09-21", [
        'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 0, 'journal' => 'Too late',
    ]);
    $journal->assertJsonPath('code', 'after_archive');
    assertChallengeContractResponse($validator, 'PUT', '/api/v1/challenges/{id}/journals/{date}', $journal, 409);

    $week = $this->actingAs($owner)->getJson("/api/v1/challenges/{$id}/weeks/2026-09-21/days");
    $week->assertJsonPath('days.0.not_editable_reason', 'after_archive');
    assertChallengeContractResponse($validator, 'GET', '/api/v1/challenges/{id}/weeks/{week_start}/days', $week, 200);
});

test('archive problem contracts reject a missing archive date or a code from the wrong family', function () {
    $validator = challengeContractValidator();
    $headers = ['Content-Type' => 'application/problem+json', 'Cache-Control' => 'no-store, private'];
    $cases = [
        ['POST', '/api/v1/challenges/{id}/archive', ['code' => 'challenge_archived', 'message' => 'Archived']],
        ['POST', '/api/v1/challenges/{id}/archive', ['code' => 'after_archive', 'message' => 'After', 'archived_on' => '2026-09-20']],
        ['PUT', '/api/v1/challenges/{id}/completions/{date}', ['code' => 'challenge_archived', 'message' => 'Archived', 'archived_on' => '2026-09-20']],
        ['PUT', '/api/v1/challenges/{id}/journals/{date}', ['code' => 'after_archive', 'message' => 'After', 'archived_on' => null]],
    ];
    foreach ($cases as [$method, $path, $payload]) {
        expect(fn () => $validator->validate($method, $path, new Response(409, $headers, json_encode($payload, JSON_THROW_ON_ERROR))))
            ->toThrow(ValidationFailed::class);
    }
});

test('progress summary success and access branches satisfy OpenAPI contract', function () {
    // Account-today 2026-09-21 is the Monday counting starts for the Saturday 2026-09-19 start.
    completionContractClock();
    $owner = createContractOwner();
    $other = User::factory()->create(['is_owner' => false]);
    $id = completionContractChallenge($owner);
    $validator = challengeContractValidator();
    $path = '/api/v1/challenges/{id}/progress';
    $url = "/api/v1/challenges/{$id}/progress";

    assertChallengeContractResponse($validator, 'GET', $path, $this->getJson($url), 401);
    assertChallengeContractResponse($validator, 'GET', $path, $this->actingAs($other)->getJson($url), 403);
    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');

    $summary = $this->actingAs($owner)->getJson($url);
    assertChallengeContractResponse($validator, 'GET', $path, $summary, 200);
    expect($summary->json())->toBe([
        'counting_from' => '2026-09-21', 'warm_up_active' => false,
        'streak_unit' => 'week', 'current_streak' => 0, 'longest_streak' => 0,
        // No stored period keeps the default target of one.
        'current_target' => 1, 'pending_target' => null, 'longest_streak_by_unit' => ['week' => 0, 'day' => null],
        'final' => false, 'final_week_status' => null,
    ]);

    // A 7/7 target has the day unit; a pending target comes with its effective Monday.
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $id, 'target_days' => 7, 'effective_from' => '2026-09-19',
        'created_at' => now(), 'updated_at' => now(),
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $id, 'target_days' => 2, 'effective_from' => '2026-09-28',
        'created_at' => now(), 'updated_at' => now(),
    ]);
    $daily = $this->actingAs($owner)->getJson($url);
    assertChallengeContractResponse($validator, 'GET', $path, $daily, 200);
    expect($daily->json())->toBe([
        'counting_from' => '2026-09-21', 'warm_up_active' => false,
        'streak_unit' => 'day', 'current_streak' => 0, 'longest_streak' => 0,
        'current_target' => 7, 'pending_target' => ['target_days' => 2, 'effective_from' => '2026-09-28'],
        'longest_streak_by_unit' => ['week' => null, 'day' => 0],
        'final' => false, 'final_week_status' => null,
    ]);

    $foreign = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $foreign, 'owner_id' => $other->id, 'name' => 'Not mine', 'start_date' => '2026-09-19',
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
    assertChallengeContractResponse($validator, 'GET', $path, $this->actingAs($owner)->getJson("/api/v1/challenges/{$foreign}/progress"), 404);
    assertChallengeContractResponse($validator, 'GET', $path, $this->actingAs($owner)->getJson('/api/v1/challenges/'.Str::uuid().'/progress'), 404);
});

test('an archived challenge progress summary and its tracking_ended archive week satisfy OpenAPI contract', function () {
    // Account-today 2026-09-21; the challenge started Saturday 2026-09-19 (warm-up week) and is
    // archived on Monday 2026-09-21 with a 3/7 target and nothing Done.
    completionContractClock();
    $owner = createContractOwner();
    $id = completionContractChallenge($owner);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $id, 'target_days' => 3, 'effective_from' => '2026-09-19',
        'created_at' => now(), 'updated_at' => now(),
    ]);
    DB::table('challenges')->where('id', $id)->update(['archived_on' => '2026-09-21']);
    $validator = challengeContractValidator();

    $summary = $this->actingAs($owner)->getJson("/api/v1/challenges/{$id}/progress");
    assertChallengeContractResponse($validator, 'GET', '/api/v1/challenges/{id}/progress', $summary, 200);
    expect($summary->json('final'))->toBeTrue()
        ->and($summary->json('final_week_status'))->toBe('tracking_ended')
        ->and($summary->json('current_streak'))->toBe(0);

    $week = $this->actingAs($owner)->getJson("/api/v1/challenges/{$id}/weeks/2026-09-21/days");
    assertChallengeContractResponse($validator, 'GET', '/api/v1/challenges/{id}/weeks/{week_start}/days', $week, 200);
    expect($week->json('evaluation'))->toBe(['done_days' => 0, 'target_days' => 3, 'status' => 'tracking_ended', 'warm_up' => false]);
});

test('progress summary contract rejects a missing anchor, a non-boolean warm-up flag, invalid streak fields and unknown fields', function () {
    $validator = challengeContractValidator();
    $headers = ['Content-Type' => 'application/json', 'Cache-Control' => 'private, no-store'];
    $path = '/api/v1/challenges/{id}/progress';
    $summary = [
        'counting_from' => '2026-09-21', 'warm_up_active' => true,
        'streak_unit' => 'week', 'current_streak' => 2, 'longest_streak' => 3,
        'current_target' => 3, 'pending_target' => null, 'longest_streak_by_unit' => ['week' => 3, 'day' => null],
        'final' => false, 'final_week_status' => null,
    ];

    foreach ([
        $summary,
        // Archived (Story 3.6): the frozen streak with its archive week status.
        [...$summary, 'final' => true, 'final_week_status' => 'met'],
        [...$summary, 'final' => true, 'final_week_status' => 'tracking_ended'],
        [...$summary, 'streak_unit' => 'day', 'current_streak' => 9, 'longest_streak' => 12, 'final' => true],
        [...$summary, 'streak_unit' => 'day', 'current_streak' => 9, 'longest_streak' => 12],
        [...$summary, 'pending_target' => ['target_days' => 7, 'effective_from' => '2026-09-28'], 'longest_streak_by_unit' => ['week' => 3, 'day' => 12]],
        // Kept in the schema for clients written for Story 3.3; the server no longer sends it.
        [...$summary, 'streak_unit' => null, 'current_streak' => null, 'longest_streak' => null],
    ] as $valid) {
        $validator->validate('GET', $path, new Response(200, $headers, json_encode($valid, JSON_THROW_ON_ERROR)));
    }
    foreach ([
        ['warm_up_active' => true],
        ['counting_from' => '2026-09-21'],
        [...$summary, 'counting_from' => null],
        [...$summary, 'counting_from' => '21/09/2026'],
        [...$summary, 'warm_up_active' => 'true'],
        [...$summary, 'streak' => 0],
        array_diff_key($summary, ['streak_unit' => true]),
        array_diff_key($summary, ['current_streak' => true]),
        array_diff_key($summary, ['longest_streak' => true]),
        [...$summary, 'streak_unit' => 'days'],
        [...$summary, 'streak_unit' => 'ngày'],
        [...$summary, 'streak_unit' => 'tuần'],
        [...$summary, 'current_streak' => -1],
        [...$summary, 'current_streak' => '2'],
        [...$summary, 'longest_streak' => 1.5],
        array_diff_key($summary, ['current_target' => true]),
        array_diff_key($summary, ['pending_target' => true]),
        array_diff_key($summary, ['longest_streak_by_unit' => true]),
        [...$summary, 'current_target' => 0],
        [...$summary, 'current_target' => 8],
        [...$summary, 'current_target' => null],
        [...$summary, 'pending_target' => ['target_days' => 8, 'effective_from' => '2026-09-28']],
        [...$summary, 'pending_target' => ['target_days' => 5]],
        [...$summary, 'pending_target' => ['target_days' => 5, 'effective_from' => '28/09/2026']],
        [...$summary, 'pending_target' => ['target_days' => 5, 'effective_from' => '2026-09-28', 'unit' => 'week']],
        [...$summary, 'longest_streak_by_unit' => ['week' => 3]],
        [...$summary, 'longest_streak_by_unit' => ['week' => -1, 'day' => null]],
        [...$summary, 'longest_streak_by_unit' => ['week' => 3, 'day' => null, 'month' => 1]],
        [...$summary, 'longest_streak_by_unit' => 3],
        array_diff_key($summary, ['final' => true]),
        array_diff_key($summary, ['final_week_status' => true]),
        [...$summary, 'final' => null],
        [...$summary, 'final' => 'true'],
        [...$summary, 'final' => true, 'final_week_status' => 'not_met'],
        [...$summary, 'final' => true, 'final_week_status' => 'in_progress'],
        [...$summary, 'final_week_status' => 'kết thúc theo dõi'],
    ] as $payload) {
        expect(fn () => $validator->validate('GET', $path, new Response(200, $headers, json_encode($payload, JSON_THROW_ON_ERROR))))
            ->toThrow(ValidationFailed::class);
    }
});

test('pending target set, cancel, replay, problem, validation, fence and access branches satisfy OpenAPI contract', function () {
    // Account-today Monday 2026-09-21: a pending target starts Monday 2026-09-28.
    completionContractClock();
    $owner = createContractOwner();
    $other = User::factory()->create(['is_owner' => false]);
    $id = completionContractChallenge($owner);
    $archived = archiveContractChallenge($owner, '2026-09-20');
    $validator = challengeContractValidator();
    $path = '/api/v1/challenges/{id}/pending-target';
    $url = "/api/v1/challenges/{$id}/pending-target";
    $command = ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 1, 'target_days' => 5];

    assertChallengeContractResponse($validator, 'PUT', $path, $this->putJson($url, $command), 401);
    $cancelCommand = array_diff_key($command, ['target_days' => true]);
    assertChallengeContractResponse($validator, 'DELETE', $path, $this->deleteJson($url, $cancelCommand), 401);
    assertChallengeContractResponse($validator, 'PUT', $path, $this->actingAs($other)->putJson($url, $command), 403);
    assertChallengeContractResponse($validator, 'DELETE', $path, $this->actingAs($other)->deleteJson($url, $cancelCommand), 403);
    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');

    assertChallengeContractResponse($validator, 'PUT', $path, $this->actingAs($owner)->putJson($url, $command + ['extra' => 1]), 422);
    assertChallengeContractResponse($validator, 'PUT', $path, $this->actingAs($owner)->putJson($url, ['target_days' => 8] + $command), 422);
    assertChallengeContractResponse($validator, 'DELETE', $path, $this->actingAs($owner)->deleteJson($url, $command), 422);

    $set = $this->actingAs($owner)->putJson($url, $command);
    $set->assertJsonPath('pending_target', ['target_days' => 5, 'effective_from' => '2026-09-28']);
    assertChallengeContractResponse($validator, 'PUT', $path, $set, 200);
    assertChallengeContractResponse($validator, 'PUT', $path, $this->actingAs($owner)->putJson($url, $command), 200);
    assertChallengeContractResponse($validator, 'PUT', $path, $this->actingAs($owner)->putJson($url, ['target_days' => 6] + $command), 409);
    assertChallengeContractResponse($validator, 'PUT', $path, $this->actingAs($owner)->putJson($url, ['command_id' => (string) Str::uuid()] + $command), 409);
    assertChallengeContractResponse($validator, 'DELETE', $path, $this->actingAs($owner)->deleteJson($url, ['command_id' => (string) Str::uuid(), 'data_epoch' => 2, 'base_version' => 2]), 409);
    assertChallengeContractResponse($validator, 'PUT', $path, $this->actingAs($owner)->putJson("/api/v1/challenges/{$archived}/pending-target", ['command_id' => (string) Str::uuid()] + $command), 409);

    $cancel = $this->actingAs($owner)->deleteJson($url, ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 2]);
    $cancel->assertJsonPath('pending_target', null);
    assertChallengeContractResponse($validator, 'DELETE', $path, $cancel, 200);
    assertChallengeContractResponse($validator, 'DELETE', $path, $this->actingAs($owner)->deleteJson('/api/v1/challenges/'.Str::uuid().'/pending-target', ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 1]), 404);
    assertChallengeContractResponse($validator, 'PUT', $path, $this->actingAs($owner)->putJson('/api/v1/challenges/'.Str::uuid().'/pending-target', ['command_id' => (string) Str::uuid()] + $command), 404);

    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);
    assertChallengeContractResponse($validator, 'PUT', $path, $this->actingAs($owner)->putJson($url, ['command_id' => (string) Str::uuid(), 'base_version' => 3] + $command), 423);
    assertChallengeContractResponse($validator, 'DELETE', $path, $this->actingAs($owner)->deleteJson($url, ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 3]), 423);
});

test('pending target contract rejects a result without the pending target, a malformed pending target and a problem from another family', function () {
    $validator = challengeContractValidator();
    $path = '/api/v1/challenges/{id}/pending-target';
    $json = ['Content-Type' => 'application/json', 'Cache-Control' => 'private, no-store'];
    $problem = ['Content-Type' => 'application/problem+json', 'Cache-Control' => 'private, no-store'];
    $challenge = [
        'id' => (string) Str::uuid(), 'name' => 'Walk', 'description' => null, 'start_date' => '2026-09-19', 'archived_on' => null,
        'target_days' => 3, 'row_version' => 2, 'created_at' => '2026-09-19T01:00:00+00:00', 'updated_at' => '2026-09-21T01:00:00+00:00',
    ];
    $result = ['challenge' => $challenge, 'pending_target' => ['target_days' => 5, 'effective_from' => '2026-09-28'], 'account_revision' => 1, 'data_epoch' => 1];

    $validator->validate('PUT', $path, new Response(200, $json, json_encode($result, JSON_THROW_ON_ERROR)));
    $validator->validate('DELETE', $path, new Response(200, $json, json_encode([...$result, 'pending_target' => null], JSON_THROW_ON_ERROR)));
    foreach ([
        array_diff_key($result, ['pending_target' => true]),
        [...$result, 'pending_target' => ['target_days' => 0, 'effective_from' => '2026-09-28']],
        [...$result, 'pending_target' => ['effective_from' => '2026-09-28']],
        [...$result, 'pending_target' => 5],
        [...$result, 'extra' => true],
    ] as $payload) {
        expect(fn () => $validator->validate('PUT', $path, new Response(200, $json, json_encode($payload, JSON_THROW_ON_ERROR))))
            ->toThrow(ValidationFailed::class);
    }
    foreach ([
        ['code' => 'after_archive', 'message' => 'After', 'archived_on' => '2026-09-20'],
        ['code' => 'version_conflict', 'message' => 'Stale', 'resource_id' => $challenge['id'], 'current_version' => 2],
    ] as $payload) {
        expect(fn () => $validator->validate('PUT', $path, new Response(409, $problem, json_encode($payload, JSON_THROW_ON_ERROR))))
            ->toThrow(ValidationFailed::class);
    }
});

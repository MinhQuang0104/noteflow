<?php

use App\Models\User;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

beforeEach(function () {
    $this->app->instance(Clock::class, new class implements Clock
    {
        public function now(): DateTimeImmutable
        {
            // Thursday 2026-09-24 10:00 in Asia/Ho_Chi_Minh.
            return new DateTimeImmutable('2026-09-24T03:00:00+00:00');
        }
    });
});

function pendingApiOwner(int $epoch = 1): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->updateOrInsert(['owner_id' => $owner->id], [
        'timezone' => 'Asia/Ho_Chi_Minh', 'account_revision' => 0, 'data_epoch' => $epoch, 'write_state' => 'open',
    ]);

    return $owner;
}

function pendingApiChallenge(User $owner, ?string $archivedOn = null): string
{
    $id = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id, 'owner_id' => $owner->id, 'name' => 'Walk', 'start_date' => '2026-09-14', 'archived_on' => $archivedOn,
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $id, 'target_days' => 3, 'effective_from' => '2026-09-14',
        'created_at' => now(), 'updated_at' => now(),
    ]);

    return $id;
}

/** @return array{command_id: string, data_epoch: int, base_version: int} */
function pendingApiCommand(int $baseVersion = 1): array
{
    return ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => $baseVersion];
}

test('PUT sets the pending target for next Monday privately and the summary shows current and pending targets', function () {
    $owner = pendingApiOwner();
    $id = pendingApiChallenge($owner);

    $response = $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/pending-target", pendingApiCommand() + ['target_days' => 7])
        ->assertOk()
        ->assertJsonPath('pending_target', ['target_days' => 7, 'effective_from' => '2026-09-28'])
        ->assertJsonPath('challenge.target_days', 3)
        ->assertJsonPath('challenge.row_version', 2)
        ->assertJsonPath('challenge.archived_on', null)
        ->assertJsonPath('account_revision', 1)
        ->assertJsonPath('data_epoch', 1);
    expect($response->headers->get('cache-control'))->toContain('no-store');

    $this->actingAs($owner)->getJson("/api/v1/challenges/{$id}/progress")->assertOk()
        ->assertJsonPath('current_target', 3)
        ->assertJsonPath('pending_target', ['target_days' => 7, 'effective_from' => '2026-09-28'])
        ->assertJsonPath('longest_streak_by_unit', ['week' => 0, 'day' => null]);
    $this->actingAs($owner)->getJson("/api/v1/challenges/{$id}")->assertOk()->assertJsonPath('challenge.target_days', 3);
});

test('DELETE cancels the pending target and keeps the target in effect', function () {
    $owner = pendingApiOwner();
    $id = pendingApiChallenge($owner);
    $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/pending-target", pendingApiCommand() + ['target_days' => 5])->assertOk();

    $this->actingAs($owner)->deleteJson("/api/v1/challenges/{$id}/pending-target", pendingApiCommand(2))
        ->assertOk()
        ->assertJsonPath('pending_target', null)
        ->assertJsonPath('challenge.target_days', 3)
        ->assertJsonPath('challenge.row_version', 3)
        ->assertJsonPath('account_revision', 2);

    $this->actingAs($owner)->getJson("/api/v1/challenges/{$id}/progress")->assertOk()
        ->assertJsonPath('current_target', 3)
        ->assertJsonPath('pending_target', null);
});

test('unknown fields, missing fields, non-integer values and a target outside 1 to 7 are validation errors that change nothing', function () {
    $owner = pendingApiOwner();
    $id = pendingApiChallenge($owner);
    $url = "/api/v1/challenges/{$id}/pending-target";

    foreach ([
        pendingApiCommand() + ['target_days' => 0],
        pendingApiCommand() + ['target_days' => 8],
        pendingApiCommand() + ['target_days' => '5'],
        pendingApiCommand() + ['target_days' => 5.5],
        pendingApiCommand(),
        ['data_epoch' => 1, 'base_version' => 1, 'target_days' => 5],
        ['command_id' => 'not-a-uuid', 'data_epoch' => 1, 'base_version' => 1, 'target_days' => 5],
        pendingApiCommand() + ['target_days' => 5, 'effective_from' => '2026-09-25'],
        ['base_version' => '1'] + pendingApiCommand() + ['target_days' => 5],
    ] as $payload) {
        $this->actingAs($owner)->putJson($url, $payload)->assertStatus(422)->assertJsonPath('message', 'Validation failed');
    }
    foreach ([
        pendingApiCommand() + ['target_days' => 5],
        ['command_id' => (string) Str::uuid(), 'data_epoch' => 1],
        ['data_epoch' => '1'] + pendingApiCommand(),
    ] as $payload) {
        $this->actingAs($owner)->deleteJson($url, $payload)->assertStatus(422)->assertJsonPath('message', 'Validation failed');
    }
    $this->actingAs($owner)->putJson($url, pendingApiCommand() + ['target_days' => 9])->assertJsonValidationErrors(['target_days']);

    expect(DB::table('challenge_target_periods')->where('challenge_id', $id)->count())->toBe(1)
        ->and((int) DB::table('challenges')->where('id', $id)->value('row_version'))->toBe(1)
        ->and(DB::table('mutation_commands')->count())->toBe(0);
});

test('every problem code is returned as problem details', function () {
    $owner = pendingApiOwner();
    $id = pendingApiChallenge($owner);
    $url = "/api/v1/challenges/{$id}/pending-target";
    $command = pendingApiCommand() + ['target_days' => 5];
    $this->actingAs($owner)->putJson($url, $command)->assertOk();

    $this->actingAs($owner)->putJson($url, ['target_days' => 6] + $command)->assertStatus(409)
        ->assertHeader('Content-Type', 'application/problem+json')->assertJsonPath('code', 'idempotency_key_reused');
    $this->actingAs($owner)->putJson($url, pendingApiCommand() + ['target_days' => 6])->assertStatus(409)
        ->assertJsonPath('code', 'version_conflict')
        ->assertJsonPath('current_version', 2)
        ->assertJsonPath('current_snapshot.target_days', 3);
    $this->actingAs($owner)->deleteJson($url, ['data_epoch' => 2] + pendingApiCommand(2))->assertStatus(409)
        ->assertJsonPath('code', 'stale_data_epoch');

    $archived = pendingApiChallenge($owner, '2026-09-22');
    $this->actingAs($owner)->putJson("/api/v1/challenges/{$archived}/pending-target", pendingApiCommand() + ['target_days' => 5])
        ->assertStatus(409)->assertJsonPath('code', 'challenge_archived')->assertJsonPath('archived_on', '2026-09-22');
    $this->actingAs($owner)->deleteJson("/api/v1/challenges/{$archived}/pending-target", pendingApiCommand())
        ->assertStatus(409)->assertJsonPath('code', 'challenge_archived');

    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);
    $this->actingAs($owner)->deleteJson($url, pendingApiCommand(2))->assertStatus(423)
        ->assertHeader('Content-Type', 'application/problem+json')->assertJsonPath('code', 'write_fence_active');

    expect(DB::table('challenge_target_periods')->where('challenge_id', $id)->count())->toBe(2)
        ->and((int) DB::table('challenges')->where('id', $id)->value('row_version'))->toBe(2);
});

test('a guest is unauthenticated, a non-owner is forbidden and another owner challenge or a malformed id is not found', function () {
    $owner = pendingApiOwner();
    $id = pendingApiChallenge($owner);
    $url = "/api/v1/challenges/{$id}/pending-target";

    $this->putJson($url, pendingApiCommand() + ['target_days' => 5])->assertStatus(401);
    $this->deleteJson($url, pendingApiCommand())->assertStatus(401);

    $stranger = User::factory()->create(['is_owner' => false]);
    $this->actingAs($stranger)->putJson($url, pendingApiCommand() + ['target_days' => 5])->assertStatus(403);
    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');

    // Only one owner can exist: a challenge row of another account stands for another owner's.
    $foreign = pendingApiChallenge($stranger);
    $this->actingAs($owner)->putJson("/api/v1/challenges/{$foreign}/pending-target", pendingApiCommand() + ['target_days' => 5])
        ->assertStatus(404)->assertJsonPath('message', 'Challenge not found');
    $this->actingAs($owner)->deleteJson("/api/v1/challenges/{$foreign}/pending-target", pendingApiCommand())->assertStatus(404);
    $this->actingAs($owner)->putJson('/api/v1/challenges/not-a-uuid/pending-target', pendingApiCommand() + ['target_days' => 5])->assertStatus(404);
    $this->actingAs($owner)->deleteJson('/api/v1/challenges/'.Str::uuid().'/pending-target', pendingApiCommand())->assertStatus(404);

    expect(DB::table('challenge_target_periods')->count())->toBe(2)
        ->and(DB::table('mutation_commands')->count())->toBe(0);
});

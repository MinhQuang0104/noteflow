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
            // Wednesday 2026-09-23 in the account's UTC+7 timezone.
            return new DateTimeImmutable('2026-09-23T03:00:00+00:00');
        }
    });
});

function archiveApiOwner(int $epoch = 1, string $writeState = 'open'): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->updateOrInsert(['owner_id' => $owner->id], [
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 0,
        'data_epoch' => $epoch,
        'write_state' => $writeState,
    ]);

    return $owner;
}

function archiveApiChallenge(User $owner, string $name = 'Swim', string $startDate = '2026-09-16'): string
{
    $id = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id, 'owner_id' => $owner->id, 'name' => $name, 'start_date' => $startDate,
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $id, 'target_days' => 3, 'effective_from' => $startDate,
        'created_at' => now(), 'updated_at' => now(),
    ]);

    return $id;
}

/** @return array<string, mixed> */
function archiveApiPayload(int $baseVersion = 1, ?string $commandId = null, int $epoch = 1): array
{
    return ['command_id' => $commandId ?? (string) Str::uuid(), 'data_epoch' => $epoch, 'base_version' => $baseVersion];
}

test('guests and non-owners cannot archive', function () {
    $owner = archiveApiOwner();
    $id = archiveApiChallenge($owner);

    $this->postJson("/api/v1/challenges/{$id}/archive", archiveApiPayload())->assertUnauthorized();
    $this->actingAs(User::factory()->create(['is_owner' => false]))
        ->postJson("/api/v1/challenges/{$id}/archive", archiveApiPayload())->assertForbidden();

    expect(DB::table('challenges')->where('id', $id)->value('archived_on'))->toBeNull();
});

test('archive returns the archived snapshot, leaves the active list at once and appears under status archived', function () {
    $owner = archiveApiOwner();
    $id = archiveApiChallenge($owner);
    $keep = archiveApiChallenge($owner, 'Keep');

    $response = $this->actingAs($owner)->postJson("/api/v1/challenges/{$id}/archive", archiveApiPayload());

    $response->assertOk()
        ->assertHeader('Cache-Control', 'no-store, private')
        ->assertJsonPath('challenge.id', $id)
        ->assertJsonPath('challenge.archived_on', '2026-09-23')
        ->assertJsonPath('challenge.row_version', 2)
        ->assertJsonPath('account_revision', 1)
        ->assertJsonPath('data_epoch', 1);

    $active = $this->actingAs($owner)->getJson('/api/v1/challenges')->assertOk();
    expect(array_column($active->json('challenges'), 'id'))->toBe([$keep])
        ->and($active->json('challenges.0.archived_on'))->toBeNull();
    $this->actingAs($owner)->getJson('/api/v1/challenges?status=active')->assertOk()->assertJsonCount(1, 'challenges');
    $this->actingAs($owner)->getJson('/api/v1/challenges?status=archived')->assertOk()
        ->assertJsonCount(1, 'challenges')
        ->assertJsonPath('challenges.0.id', $id)
        ->assertJsonPath('challenges.0.archived_on', '2026-09-23');
    $this->actingAs($owner)->getJson("/api/v1/challenges/{$id}")->assertOk()
        ->assertJsonPath('challenge.archived_on', '2026-09-23');
});

test('an unknown status value is a status field error', function () {
    $owner = archiveApiOwner();

    foreach (['all', 'ARCHIVED', ''] as $status) {
        $this->actingAs($owner)->getJson('/api/v1/challenges?status='.$status)
            ->assertUnprocessable()
            ->assertJsonValidationErrors(['status']);
    }
    $this->actingAs($owner)->getJson('/api/v1/challenges?status[]=archived')
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['status']);
});

test('archive rejects unknown, missing and loosely typed fields without mutation', function () {
    $owner = archiveApiOwner();
    $id = archiveApiChallenge($owner);
    $url = "/api/v1/challenges/{$id}/archive";

    $this->actingAs($owner)->postJson($url, archiveApiPayload() + ['archived_on' => '2026-09-01'])
        ->assertUnprocessable()->assertJsonValidationErrors(['archived_on']);
    $this->actingAs($owner)->postJson($url, ['data_epoch' => 1, 'base_version' => 1])
        ->assertUnprocessable()->assertJsonValidationErrors(['command_id']);
    $this->actingAs($owner)->postJson($url, ['command_id' => (string) Str::uuid(), 'data_epoch' => 1])
        ->assertUnprocessable()->assertJsonValidationErrors(['base_version']);
    $this->actingAs($owner)->postJson($url, array_replace(archiveApiPayload(), ['base_version' => '1']))
        ->assertUnprocessable()->assertJsonValidationErrors(['base_version']);
    $this->actingAs($owner)->postJson($url, ['command_id' => 'not-a-uuid', 'data_epoch' => 1, 'base_version' => 1])
        ->assertUnprocessable()->assertJsonValidationErrors(['command_id']);

    expect(DB::table('challenges')->where('id', $id)->value('archived_on'))->toBeNull()
        ->and(DB::table('mutation_commands')->count())->toBe(0);
});

test('another owner challenge and a malformed id are not found', function () {
    $owner = archiveApiOwner();
    $other = User::factory()->create(['is_owner' => false]);
    DB::table('account_states')->insert(['owner_id' => $other->id, 'timezone' => 'Asia/Ho_Chi_Minh']);
    $foreign = archiveApiChallenge($other);

    $this->actingAs($owner)->postJson("/api/v1/challenges/{$foreign}/archive", archiveApiPayload())->assertNotFound();
    $this->actingAs($owner)->postJson('/api/v1/challenges/not-a-uuid/archive', archiveApiPayload())->assertNotFound();
    $this->actingAs($owner)->postJson('/api/v1/challenges/'.Str::uuid().'/archive', archiveApiPayload())->assertNotFound();

    expect(DB::table('challenges')->where('id', $foreign)->value('archived_on'))->toBeNull()
        ->and(DB::table('mutation_commands')->count())->toBe(0);
});

test('archive problem codes: already archived, archived metadata edit, stale version, replay and key reuse', function () {
    $owner = archiveApiOwner();
    $id = archiveApiChallenge($owner);
    $url = "/api/v1/challenges/{$id}/archive";

    $this->actingAs($owner)->postJson($url, archiveApiPayload(2))
        ->assertStatus(409)
        ->assertHeader('content-type', 'application/problem+json')
        ->assertJsonPath('code', 'version_conflict')
        ->assertJsonPath('current_version', 1)
        ->assertJsonPath('current_snapshot.archived_on', null);

    $commandId = (string) Str::uuid();
    $first = $this->actingAs($owner)->postJson($url, archiveApiPayload(commandId: $commandId))->assertOk();
    $this->actingAs($owner)->postJson($url, archiveApiPayload(commandId: $commandId))
        ->assertOk()->assertExactJson($first->json());
    $this->actingAs($owner)->postJson($url, archiveApiPayload(2, $commandId))
        ->assertStatus(409)->assertJsonPath('code', 'idempotency_key_reused');

    $this->actingAs($owner)->postJson($url, archiveApiPayload(2))
        ->assertStatus(409)
        ->assertHeader('content-type', 'application/problem+json')
        ->assertExactJson([
            'code' => 'challenge_archived',
            'message' => 'The challenge is archived and cannot be changed.',
            'archived_on' => '2026-09-23',
        ]);
    $this->actingAs($owner)->patchJson("/api/v1/challenges/{$id}", [
        'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 2, 'name' => 'Renamed',
    ])->assertStatus(409)
        ->assertHeader('content-type', 'application/problem+json')
        ->assertJsonPath('code', 'challenge_archived')
        ->assertJsonPath('archived_on', '2026-09-23');

    expect(DB::table('challenges')->where('id', $id)->value('name'))->toBe('Swim')
        ->and((int) DB::table('challenges')->where('id', $id)->value('row_version'))->toBe(2)
        ->and((int) DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(1);
});

test('archive is fenced by a stale data epoch and a closed write state', function () {
    $owner = archiveApiOwner(epoch: 2);
    $id = archiveApiChallenge($owner);
    $this->actingAs($owner)->postJson("/api/v1/challenges/{$id}/archive", archiveApiPayload())
        ->assertStatus(409)
        ->assertHeader('content-type', 'application/problem+json')
        ->assertJsonPath('code', 'stale_data_epoch');

    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);
    $this->actingAs($owner)->postJson("/api/v1/challenges/{$id}/archive", archiveApiPayload(epoch: 2))
        ->assertStatus(423)
        ->assertHeader('content-type', 'application/problem+json')
        ->assertJsonPath('code', 'write_fence_active');

    expect(DB::table('challenges')->whereNotNull('archived_on')->count())->toBe(0);
});

test('a completion or journal write after the archive date is an after_archive problem; days up to it stay writable', function () {
    $owner = archiveApiOwner();
    $id = archiveApiChallenge($owner);
    DB::table('challenges')->where('id', $id)->update(['archived_on' => '2026-09-21', 'row_version' => 2]);

    $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/2026-09-22", [
        'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => true, 'base_completion_version' => 0,
    ])->assertStatus(409)
        ->assertHeader('content-type', 'application/problem+json')
        ->assertHeader('Cache-Control', 'no-store, private')
        ->assertExactJson([
            'code' => 'after_archive',
            'message' => 'The day is after the challenge archive date.',
            'archived_on' => '2026-09-21',
        ]);
    $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/journals/2026-09-23", [
        'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 0, 'journal' => 'Too late',
    ])->assertStatus(409)
        ->assertHeader('content-type', 'application/problem+json')
        ->assertJsonPath('code', 'after_archive')
        ->assertJsonPath('archived_on', '2026-09-21');

    $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/2026-09-21", [
        'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => true, 'base_completion_version' => 0,
    ])->assertOk()->assertJsonPath('completion.completion_version', 1);
    $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/journals/2026-09-16", [
        'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 0, 'journal' => 'Backfilled',
    ])->assertOk()->assertJsonPath('journal.journal_version', 1);

    expect(DB::table('challenge_daily_records')->where('challenge_id', $id)->orderBy('local_date')->pluck('local_date')->all())
        ->toBe(['2026-09-16', '2026-09-21']);
});

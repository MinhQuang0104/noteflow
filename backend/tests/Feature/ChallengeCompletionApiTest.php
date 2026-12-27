<?php

use App\Models\User;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

beforeEach(function () {
    // 2026-09-21 03:00 in Asia/Ho_Chi_Minh: account-today is Monday 2026-09-21.
    $this->app->instance(Clock::class, new class implements Clock
    {
        public function now(): DateTimeImmutable
        {
            return new DateTimeImmutable('2026-09-20T20:00:00+00:00');
        }
    });
});

function completionApiOwner(int $epoch = 1, string $writeState = 'open'): User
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

function completionApiChallenge(User $owner, string $startDate = '2026-09-19', int $targetDays = 3): string
{
    $id = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id,
        'owner_id' => $owner->id,
        'name' => 'Read daily',
        'start_date' => $startDate,
        'row_version' => 1,
        'created_at' => now(),
        'updated_at' => now(),
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id,
        'challenge_id' => $id,
        'effective_from' => $startDate,
        'target_days' => $targetDays,
        'created_at' => now(),
        'updated_at' => now(),
    ]);

    return $id;
}

function completionApiPayload(?string $commandId = null, int $epoch = 1, bool $isDone = true, int $base = 0): array
{
    return [
        'command_id' => $commandId ?? (string) Str::uuid(),
        'data_epoch' => $epoch,
        'is_done' => $isDone,
        'base_completion_version' => $base,
    ];
}

test('Done over HTTP records account-today once and returns the shared projection', function () {
    $owner = completionApiOwner();
    $id = completionApiChallenge($owner);
    $url = "/api/v1/challenges/{$id}/completions/2026-09-21";

    $response = $this->actingAs($owner)->putJson($url, completionApiPayload());
    $response->assertOk()
        ->assertExactJson([
            'completion' => ['challenge_id' => $id, 'local_date' => '2026-09-21', 'is_done' => true, 'completion_version' => 1],
            'week_progress' => ['start_date' => '2026-09-21', 'end_date' => '2026-09-27', 'done_days' => 1, 'target_days' => 3],
            'account_revision' => 1,
            'data_epoch' => 1,
        ]);
    expect($response->headers->get('cache-control'))->toContain('no-store');

    // A second Done for the same day with a new command converges without a new completion or revision.
    $this->actingAs($owner)->putJson($url, completionApiPayload())->assertOk()
        ->assertJsonPath('completion.completion_version', 1)
        ->assertJsonPath('week_progress.done_days', 1)
        ->assertJsonPath('account_revision', 1);
    expect(DB::table('challenge_daily_records')->where('challenge_id', $id)->count())->toBe(1)
        ->and((int) DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(1);
});

test('Story 7.15 AC-1: Done with an upper-case challenge ID is stored once under the lower-case ID', function () {
    $owner = completionApiOwner();
    $id = completionApiChallenge($owner);
    $command = completionApiPayload();
    $done = ['challenge_id' => $id, 'local_date' => '2026-09-21', 'is_done' => true, 'completion_version' => 1];

    $this->actingAs($owner)->putJson('/api/v1/challenges/'.strtoupper($id).'/completions/2026-09-21', $command)
        ->assertOk()->assertJsonPath('completion', $done);
    // The same command under the lower-case ID is a replay, not another request.
    $replay = $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/2026-09-21", $command)
        ->assertOk()->assertJsonPath('account_revision', 1);

    expect($replay->json('completion'))->toEqual($done)
        ->and(DB::table('challenge_daily_records')->pluck('challenge_id')->all())->toBe([$id])
        ->and(DB::table('mutation_commands')->count())->toBe(1);
});

test('Story 7.15 AC-1: data_epoch and base_completion_version accept only JSON integers', function () {
    $owner = completionApiOwner();
    $url = '/api/v1/challenges/'.completionApiChallenge($owner).'/completions/2026-09-21';

    foreach (['data_epoch', 'base_completion_version'] as $field) {
        $this->actingAs($owner)->putJson($url, [...completionApiPayload(), $field => '1'])
            ->assertUnprocessable()->assertJsonPath('errors', [$field => ["The {$field} field must be a JSON integer."]]);
    }
    expect(DB::table('challenge_daily_records')->count())->toBe(0);
});

test('Done over HTTP replays an identical command and rejects a reused command ID', function () {
    $owner = completionApiOwner();
    $id = completionApiChallenge($owner);
    $url = "/api/v1/challenges/{$id}/completions/2026-09-21";
    $command = completionApiPayload();

    $first = $this->actingAs($owner)->putJson($url, $command)->assertOk();
    $replay = $this->actingAs($owner)->putJson($url, $command)->assertOk();
    expect($replay->json())->toEqual($first->json());

    $other = completionApiChallenge($owner);
    $this->actingAs($owner)->putJson("/api/v1/challenges/{$other}/completions/2026-09-21", $command)
        ->assertStatus(409)
        ->assertHeader('content-type', 'application/problem+json')
        ->assertExactJson(['code' => 'idempotency_key_reused', 'message' => 'Idempotency key has already been used with a different request payload.']);
    expect(DB::table('challenge_daily_records')->where('challenge_id', $other)->count())->toBe(0)
        ->and(DB::table('mutation_commands')->where('owner_id', $owner->id)->count())->toBe(1);
});

test('Done over HTTP is authenticated, owner scoped and private', function () {
    $owner = completionApiOwner();
    $id = completionApiChallenge($owner);
    $url = "/api/v1/challenges/{$id}/completions/2026-09-21";

    $this->putJson($url, completionApiPayload())->assertUnauthorized();
    $intruder = User::factory()->create(['is_owner' => false]);
    $this->actingAs($intruder)->putJson($url, completionApiPayload())->assertForbidden();

    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');
    $foreign = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $foreign, 'owner_id' => $intruder->id, 'name' => 'Not mine', 'start_date' => '2026-09-19',
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
    $this->actingAs($owner)->putJson("/api/v1/challenges/{$foreign}/completions/2026-09-21", completionApiPayload())
        ->assertNotFound();
    $this->actingAs($owner)->putJson('/api/v1/challenges/'.Str::uuid().'/completions/2026-09-21', completionApiPayload())
        ->assertNotFound();
    $this->actingAs($owner)->putJson('/api/v1/challenges/not-a-uuid/completions/2026-09-21', completionApiPayload())
        ->assertNotFound();
    expect(DB::table('challenge_daily_records')->count())->toBe(0)
        ->and(DB::table('mutation_commands')->count())->toBe(0);
});

test('Done over HTTP rejects unknown fields, days outside the window and malformed input', function () {
    $owner = completionApiOwner();
    $id = completionApiChallenge($owner);
    $base = "/api/v1/challenges/{$id}/completions";

    $this->actingAs($owner)->putJson("{$base}/2026-09-21", completionApiPayload() + ['journal' => 'x'])
        ->assertStatus(422)->assertJsonValidationErrors(['journal']);
    foreach (['2026-09-18', '2026-09-22', '2026-02-30', 'not-a-date'] as $day) {
        foreach ([true, false] as $isDone) {
            $this->actingAs($owner)->putJson("{$base}/{$day}", completionApiPayload(isDone: $isDone))
                ->assertStatus(422)
                ->assertExactJson(['message' => 'Validation failed', 'errors' => ['local_date' => ['The day must be from the challenge start date to the account-today date.']]]);
        }
    }
    $this->actingAs($owner)->putJson("{$base}/2026-09-21", ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => 'true', 'base_completion_version' => 0])
        ->assertStatus(422)->assertJsonValidationErrors(['is_done']);
    $this->actingAs($owner)->putJson("{$base}/2026-09-21", ['command_id' => 'nope', 'data_epoch' => 0])
        ->assertStatus(422)->assertJsonValidationErrors(['command_id', 'data_epoch', 'is_done', 'base_completion_version']);
    foreach ([-1, '0', 1.5, null] as $version) {
        $this->actingAs($owner)->putJson("{$base}/2026-09-21", ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => true, 'base_completion_version' => $version])
            ->assertStatus(422)->assertJsonValidationErrors(['base_completion_version']);
    }

    $late = completionApiChallenge($owner, '2026-09-22');
    $this->actingAs($owner)->putJson("/api/v1/challenges/{$late}/completions/2026-09-21", completionApiPayload())
        ->assertStatus(422)->assertJsonValidationErrors(['local_date']);
    expect(DB::table('challenge_daily_records')->count())->toBe(0)
        ->and(DB::table('mutation_commands')->count())->toBe(0);
});

test('backfill and undo over HTTP update the day and the list projection and keep the journal', function () {
    $owner = completionApiOwner();
    $id = completionApiChallenge($owner);
    DB::table('challenge_daily_records')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $id, 'local_date' => '2026-09-20', 'is_done' => false,
        'completion_version' => 0, 'journal' => 'Sunday note', 'journal_version' => 1, 'row_version' => 1,
        'created_at' => now(), 'updated_at' => now(),
    ]);
    $url = "/api/v1/challenges/{$id}/completions/2026-09-20";

    $this->actingAs($owner)->putJson($url, completionApiPayload())->assertOk()
        ->assertJsonPath('completion', ['challenge_id' => $id, 'local_date' => '2026-09-20', 'is_done' => true, 'completion_version' => 1])
        ->assertJsonPath('account_revision', 1);
    $this->actingAs($owner)->putJson($url, completionApiPayload(isDone: false, base: 1))->assertOk()
        ->assertJsonPath('completion', ['challenge_id' => $id, 'local_date' => '2026-09-20', 'is_done' => false, 'completion_version' => 2])
        ->assertJsonPath('account_revision', 2);
    $this->actingAs($owner)->getJson("/api/v1/challenges/{$id}/journals/2026-09-20")->assertOk()
        ->assertJsonPath('journal.journal', 'Sunday note')
        ->assertJsonPath('journal.journal_version', 1);

    // Today is part of the list projection: undo removes it from the current week.
    $today = "/api/v1/challenges/{$id}/completions/2026-09-21";
    $this->actingAs($owner)->putJson($today, completionApiPayload())->assertOk()->assertJsonPath('week_progress.done_days', 1);
    $this->actingAs($owner)->putJson($today, completionApiPayload(isDone: false, base: 1))->assertOk()->assertJsonPath('week_progress.done_days', 0);
    $this->actingAs($owner)->getJson('/api/v1/challenges')->assertOk()
        ->assertJsonPath('challenges.0.week_progress.done_days', 0)
        ->assertJsonPath('challenges.0.today', ['local_date' => '2026-09-21', 'is_done' => false, 'completion_version' => 2]);
});

test('an undo of a day without a record over HTTP converges with completion_version 0', function () {
    $owner = completionApiOwner();
    $id = completionApiChallenge($owner);

    $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/2026-09-20", completionApiPayload(isDone: false))
        ->assertOk()
        ->assertJsonPath('completion', ['challenge_id' => $id, 'local_date' => '2026-09-20', 'is_done' => false, 'completion_version' => 0])
        ->assertJsonPath('account_revision', 0);
    expect(DB::table('challenge_daily_records')->count())->toBe(0);
});

test('a stale opposite change over HTTP returns version_conflict with the current snapshot', function () {
    $owner = completionApiOwner();
    $id = completionApiChallenge($owner);
    $url = "/api/v1/challenges/{$id}/completions/2026-09-21";
    $this->actingAs($owner)->putJson($url, completionApiPayload())->assertOk();
    $this->actingAs($owner)->putJson($url, completionApiPayload(isDone: false, base: 1))->assertOk();

    // A device that still saw Done at version 1 tries to undo: the day is already not Done, so it converges.
    $this->actingAs($owner)->putJson($url, completionApiPayload(isDone: false, base: 1))->assertOk()
        ->assertJsonPath('completion.completion_version', 2);
    // A device that saw the day not Done at version 0 marks Done: opposite from a stale base.
    $this->actingAs($owner)->putJson($url, completionApiPayload(base: 0))
        ->assertStatus(409)
        ->assertHeader('content-type', 'application/problem+json')
        ->assertExactJson([
            'code' => 'version_conflict',
            'message' => 'The resource has been updated by another session or device.',
            'resource_id' => $id,
            'current_version' => 2,
            'current_snapshot' => ['challenge_id' => $id, 'local_date' => '2026-09-21', 'is_done' => false, 'completion_version' => 2],
        ]);
    expect((int) DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(2)
        ->and(DB::table('challenge_daily_records')->where('challenge_id', $id)->value('is_done'))->toBeFalse();
});

test('Done over HTTP returns problem details for a stale epoch and the write fence', function () {
    $owner = completionApiOwner(epoch: 2);
    $id = completionApiChallenge($owner);
    $url = "/api/v1/challenges/{$id}/completions/2026-09-21";

    $this->actingAs($owner)->putJson($url, completionApiPayload(epoch: 1))
        ->assertStatus(409)->assertHeader('content-type', 'application/problem+json')
        ->assertJsonPath('code', 'stale_data_epoch');
    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);
    $this->actingAs($owner)->putJson($url, completionApiPayload(epoch: 2))
        ->assertStatus(423)->assertHeader('content-type', 'application/problem+json')
        ->assertJsonPath('code', 'write_fence_active');
    expect(DB::table('challenge_daily_records')->count())->toBe(0);
});

test('challenge list carries the shared week progress and today state for each challenge', function () {
    $owner = completionApiOwner();
    $id = completionApiChallenge($owner, '2026-09-19', 4);

    $list = $this->actingAs($owner)->getJson('/api/v1/challenges')->assertOk();
    $list->assertJsonPath('challenges.0.id', $id)
        ->assertJsonPath('challenges.0.week_progress', ['start_date' => '2026-09-21', 'end_date' => '2026-09-27', 'done_days' => 0, 'target_days' => 4])
        ->assertJsonPath('challenges.0.today', ['local_date' => '2026-09-21', 'is_done' => false, 'completion_version' => 0]);

    $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/2026-09-21", completionApiPayload())->assertOk();
    $this->actingAs($owner)->getJson('/api/v1/challenges')->assertOk()
        ->assertJsonPath('challenges.0.week_progress.done_days', 1)
        ->assertJsonPath('challenges.0.today', ['local_date' => '2026-09-21', 'is_done' => true, 'completion_version' => 1]);
});

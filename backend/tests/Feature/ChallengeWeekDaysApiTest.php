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
            // Wednesday 2026-09-23 in Asia/Ho_Chi_Minh.
            return new DateTimeImmutable('2026-09-23T03:00:00+00:00');
        }
    });
});

function weekDaysApiOwner(): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->updateOrInsert(['owner_id' => $owner->id], [
        'timezone' => 'Asia/Ho_Chi_Minh', 'account_revision' => 0, 'data_epoch' => 1, 'write_state' => 'open',
    ]);

    return $owner;
}

function weekDaysApiChallenge(User $owner, string $startDate = '2026-09-16'): string
{
    $id = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id, 'owner_id' => $owner->id, 'name' => 'Walk', 'start_date' => $startDate,
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $id, 'target_days' => 3, 'effective_from' => $startDate,
        'created_at' => now(), 'updated_at' => now(),
    ]);

    return $id;
}

test('week days over HTTP return the private seven-day history and reflect a backfill', function () {
    $owner = weekDaysApiOwner();
    $id = weekDaysApiChallenge($owner);
    $url = "/api/v1/challenges/{$id}/weeks/2026-09-14/days";

    $response = $this->actingAs($owner)->getJson($url)->assertOk()
        ->assertJsonPath('week', ['start_date' => '2026-09-14', 'end_date' => '2026-09-20', 'has_previous' => false, 'has_next' => true])
        ->assertJsonCount(7, 'days')
        ->assertJsonPath('days.0', [
            'local_date' => '2026-09-14', 'is_done' => false, 'completion_version' => 0,
            'has_journal' => false, 'editable' => false, 'not_editable_reason' => 'before_start',
        ])
        ->assertJsonPath('evaluation', ['done_days' => 0, 'target_days' => 3, 'status' => 'not_met', 'warm_up' => true]);
    expect($response->headers->get('cache-control'))->toContain('no-store');

    $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/2026-09-17", [
        'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => true, 'base_completion_version' => 0,
    ])->assertOk();
    $this->actingAs($owner)->getJson($url)->assertOk()
        ->assertJsonPath('days.3', [
            'local_date' => '2026-09-17', 'is_done' => true, 'completion_version' => 1,
            'has_journal' => false, 'editable' => true, 'not_editable_reason' => null,
        ])
        ->assertJsonPath('evaluation', ['done_days' => 1, 'target_days' => 3, 'status' => 'not_met', 'warm_up' => true]);
});

test('week days over HTTP evaluate the current week as in_progress until it reaches its target', function () {
    $owner = weekDaysApiOwner();
    $id = weekDaysApiChallenge($owner);
    $url = "/api/v1/challenges/{$id}/weeks/2026-09-21/days";

    $this->actingAs($owner)->getJson($url)->assertOk()
        ->assertJsonPath('evaluation', ['done_days' => 0, 'target_days' => 3, 'status' => 'in_progress', 'warm_up' => false]);

    foreach (['2026-09-21', '2026-09-22', '2026-09-23'] as $date) {
        $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/{$date}", [
            'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => true, 'base_completion_version' => 0,
        ])->assertOk();
    }
    $this->actingAs($owner)->getJson($url)->assertOk()
        ->assertJsonPath('evaluation', ['done_days' => 3, 'target_days' => 3, 'status' => 'met', 'warm_up' => false]);
});

test('week days over HTTP require a Monday week_start', function () {
    $owner = weekDaysApiOwner();
    $id = weekDaysApiChallenge($owner);

    foreach (['2026-09-15', '2026-09-20', '2026-02-30', '2026-9-14', 'monday'] as $weekStart) {
        $this->actingAs($owner)->getJson("/api/v1/challenges/{$id}/weeks/{$weekStart}/days")
            ->assertStatus(422)
            ->assertExactJson(['message' => 'Validation failed', 'errors' => ['week_start' => ['The week_start must be a Monday date (YYYY-MM-DD).']]]);
    }
});

test('week days over HTTP are authenticated and owner scoped', function () {
    $owner = weekDaysApiOwner();
    $id = weekDaysApiChallenge($owner);
    $url = "/api/v1/challenges/{$id}/weeks/2026-09-14/days";

    $this->getJson($url)->assertUnauthorized();
    $intruder = User::factory()->create(['is_owner' => false]);
    $this->actingAs($intruder)->getJson($url)->assertForbidden();

    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');
    $foreign = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $foreign, 'owner_id' => $intruder->id, 'name' => 'Not mine', 'start_date' => '2026-09-14',
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
    $this->actingAs($owner)->getJson("/api/v1/challenges/{$foreign}/weeks/2026-09-14/days")->assertNotFound();
    $this->actingAs($owner)->getJson('/api/v1/challenges/'.Str::uuid().'/weeks/2026-09-14/days')->assertNotFound();
    $this->actingAs($owner)->getJson('/api/v1/challenges/not-a-uuid/weeks/2026-09-14/days')->assertNotFound();
});

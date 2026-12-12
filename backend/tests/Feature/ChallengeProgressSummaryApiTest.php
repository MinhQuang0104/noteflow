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
            // Thursday 2026-09-17 10:00 in Asia/Ho_Chi_Minh.
            return new DateTimeImmutable('2026-09-17T03:00:00+00:00');
        }
    });
});

function progressApiOwner(): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->updateOrInsert(['owner_id' => $owner->id], [
        'timezone' => 'Asia/Ho_Chi_Minh', 'account_revision' => 0, 'data_epoch' => 1, 'write_state' => 'open',
    ]);

    return $owner;
}

function progressApiChallenge(User $owner, string $startDate): string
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

test('the progress summary over HTTP returns counting_from, warm_up_active and the weekly streak privately', function () {
    $owner = progressApiOwner();
    $midWeek = progressApiChallenge($owner, '2026-09-16');
    $monday = progressApiChallenge($owner, '2026-09-14');

    $response = $this->actingAs($owner)->getJson("/api/v1/challenges/{$midWeek}/progress")->assertOk()
        ->assertExactJson(['counting_from' => '2026-09-21', 'warm_up_active' => true, 'streak_unit' => 'week', 'current_streak' => 0, 'longest_streak' => 0, 'current_target' => 3, 'pending_target' => null, 'longest_streak_by_unit' => ['week' => 0, 'day' => null], 'final' => false, 'final_week_status' => null]);
    expect($response->headers->get('cache-control'))->toContain('no-store');

    $this->actingAs($owner)->getJson("/api/v1/challenges/{$monday}/progress")->assertOk()
        ->assertExactJson(['counting_from' => '2026-09-14', 'warm_up_active' => false, 'streak_unit' => 'week', 'current_streak' => 0, 'longest_streak' => 0, 'current_target' => 3, 'pending_target' => null, 'longest_streak_by_unit' => ['week' => 0, 'day' => null], 'final' => false, 'final_week_status' => null]);
});

test('Done days in the warm-up week are kept in the week history and marked warm_up', function () {
    $owner = progressApiOwner();
    $id = progressApiChallenge($owner, '2026-09-16');

    foreach (['2026-09-16', '2026-09-17'] as $date) {
        $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/{$date}", [
            'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => true, 'base_completion_version' => 0,
        ])->assertOk();
    }

    $this->actingAs($owner)->getJson("/api/v1/challenges/{$id}/weeks/2026-09-14/days")->assertOk()
        ->assertJsonPath('days.2.is_done', true)
        ->assertJsonPath('days.3.is_done', true)
        ->assertJsonPath('evaluation', ['done_days' => 2, 'target_days' => 3, 'status' => 'in_progress', 'warm_up' => true]);
    $this->actingAs($owner)->getJson("/api/v1/challenges/{$id}/progress")->assertOk()
        ->assertExactJson(['counting_from' => '2026-09-21', 'warm_up_active' => true, 'streak_unit' => 'week', 'current_streak' => 0, 'longest_streak' => 0, 'current_target' => 3, 'pending_target' => null, 'longest_streak_by_unit' => ['week' => 0, 'day' => null], 'final' => false, 'final_week_status' => null]);
});

test('the progress summary over HTTP is authenticated and owner scoped', function () {
    $owner = progressApiOwner();
    $id = progressApiChallenge($owner, '2026-09-16');
    $url = "/api/v1/challenges/{$id}/progress";

    $this->getJson($url)->assertUnauthorized();
    $intruder = User::factory()->create(['is_owner' => false]);
    $this->actingAs($intruder)->getJson($url)->assertForbidden();

    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');
    $foreign = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $foreign, 'owner_id' => $intruder->id, 'name' => 'Not mine', 'start_date' => '2026-09-16',
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
    $this->actingAs($owner)->getJson("/api/v1/challenges/{$foreign}/progress")
        ->assertNotFound()->assertExactJson(['message' => 'Challenge not found']);
    $this->actingAs($owner)->getJson('/api/v1/challenges/'.Str::uuid().'/progress')->assertNotFound();
    $this->actingAs($owner)->getJson('/api/v1/challenges/not-a-uuid/progress')->assertNotFound();
});

test('the weekly streak over HTTP follows Done and undo on the server account-today', function () {
    $owner = progressApiOwner();
    // Monday start 2026-09-07; account-today is Thursday 2026-09-17.
    $id = progressApiChallenge($owner, '2026-09-07');
    $mark = function (string $date, bool $isDone, int $base) use ($owner, $id): void {
        $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/{$date}", [
            'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => $isDone, 'base_completion_version' => $base,
        ])->assertOk();
    };
    foreach (['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-14', '2026-09-15'] as $date) {
        $mark($date, true, 0);
    }
    $url = "/api/v1/challenges/{$id}/progress";

    // The current week is 2/3 and not ended: the first week still counts.
    $this->actingAs($owner)->getJson($url)->assertOk()->assertExactJson([
        'counting_from' => '2026-09-07', 'warm_up_active' => false,
        'streak_unit' => 'week', 'current_streak' => 1, 'longest_streak' => 1,
        'current_target' => 3, 'pending_target' => null, 'longest_streak_by_unit' => ['week' => 1, 'day' => null],
        'final' => false, 'final_week_status' => null,
    ]);

    $mark('2026-09-16', true, 0);
    $this->actingAs($owner)->getJson($url)->assertOk()
        ->assertJsonPath('current_streak', 2)->assertJsonPath('longest_streak', 2);

    // Undo a Done day of the first week: it is no longer met.
    $mark('2026-09-07', false, 1);
    $this->actingAs($owner)->getJson($url)->assertOk()
        ->assertJsonPath('current_streak', 1)->assertJsonPath('longest_streak', 1);
});

test('a 7/7 challenge over HTTP has the daily streak, following Done, backfill and undo on the server account-today', function () {
    $owner = progressApiOwner();
    // Monday start 2026-09-07; account-today is Thursday 2026-09-17.
    $id = progressApiChallenge($owner, '2026-09-07');
    DB::table('challenge_target_periods')->where('challenge_id', $id)->update(['target_days' => 7]);
    $mark = function (string $date, bool $isDone, int $base) use ($owner, $id): void {
        $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/{$date}", [
            'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => $isDone, 'base_completion_version' => $base,
        ])->assertOk();
    };
    // Saturday 2026-09-12 to Wednesday 2026-09-16, across Monday 2026-09-14.
    foreach (['2026-09-12', '2026-09-13', '2026-09-14', '2026-09-15', '2026-09-16'] as $date) {
        $mark($date, true, 0);
    }
    $url = "/api/v1/challenges/{$id}/progress";

    // Today is not Done yet: the streak is kept up to yesterday.
    $this->actingAs($owner)->getJson($url)->assertOk()->assertExactJson([
        'counting_from' => '2026-09-07', 'warm_up_active' => false,
        'streak_unit' => 'day', 'current_streak' => 5, 'longest_streak' => 5,
        'current_target' => 7, 'pending_target' => null, 'longest_streak_by_unit' => ['week' => null, 'day' => 5],
        'final' => false, 'final_week_status' => null,
    ]);

    $mark('2026-09-17', true, 0);
    $this->actingAs($owner)->getJson($url)->assertOk()
        ->assertJsonPath('current_streak', 6)->assertJsonPath('longest_streak', 6);

    // Backfill Friday 2026-09-11, then undo Sunday 2026-09-13.
    $mark('2026-09-11', true, 0);
    $this->actingAs($owner)->getJson($url)->assertOk()
        ->assertJsonPath('current_streak', 7)->assertJsonPath('longest_streak', 7);
    $mark('2026-09-13', false, 1);
    $this->actingAs($owner)->getJson($url)->assertOk()
        ->assertJsonPath('current_streak', 4)->assertJsonPath('longest_streak', 4);
});

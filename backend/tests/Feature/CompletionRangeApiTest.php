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
            // Thursday 3 December 2026 10:00 in the account's UTC+7 timezone.
            return new DateTimeImmutable('2026-12-03T03:00:00+00:00');
        }
    });
});

function completionRangeApiOwner(bool $isOwner = true): User
{
    $owner = $isOwner ? User::factory()->owner()->create() : User::factory()->create(['is_owner' => false]);
    DB::table('account_states')->updateOrInsert(['owner_id' => $owner->id], [
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 0,
        'data_epoch' => 1,
        'write_state' => 'open',
    ]);

    return $owner;
}

function completionRangeApiChallenge(User $owner, string $name): string
{
    $id = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id, 'owner_id' => $owner->id, 'name' => $name, 'start_date' => '2026-11-02',
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $id, 'target_days' => 3, 'effective_from' => '2026-11-02',
        'created_at' => now(), 'updated_at' => now(),
    ]);

    return $id;
}

/**
 * @return array<string, mixed>
 */
function completionRangeApiMark(int $base, bool $isDone = true): array
{
    return ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => $isDone, 'base_completion_version' => $base];
}

test('guests are unauthenticated and change nothing', function () {
    $this->getJson('/api/v1/challenge-completions?from=2026-11-30&to=2027-01-11')->assertUnauthorized();
});

test('a non-owner identity is forbidden', function () {
    $user = User::factory()->create(['is_owner' => false]);

    $this->actingAs($user)->getJson('/api/v1/challenge-completions?from=2026-11-30&to=2027-01-11')->assertForbidden();
});

test('AC-1 and AC-3: Done, backfill and undo through the API change the next read, with private no-store caching', function () {
    $owner = completionRangeApiOwner();
    $id = completionRangeApiChallenge($owner, 'Walk');

    $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/2026-12-03", completionRangeApiMark(0))->assertOk();
    $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/2026-12-01", completionRangeApiMark(0))->assertOk();

    $range = $this->actingAs($owner)->getJson('/api/v1/challenge-completions?from=2026-11-30&to=2027-01-11');
    $range->assertOk()
        ->assertHeader('Cache-Control', 'no-store, private')
        ->assertExactJson([
            'timezone' => 'Asia/Ho_Chi_Minh',
            'from' => '2026-11-30',
            'to' => '2027-01-11',
            'items' => [
                ['local_date' => '2026-12-01', 'challenge_id' => $id, 'challenge_name' => 'Walk'],
                ['local_date' => '2026-12-03', 'challenge_id' => $id, 'challenge_name' => 'Walk'],
            ],
        ]);

    $this->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/2026-12-01", completionRangeApiMark(1, false))->assertOk();

    $this->actingAs($owner)->getJson('/api/v1/challenge-completions?from=2026-11-30&to=2027-01-11')
        ->assertOk()
        ->assertJsonPath('items', [['local_date' => '2026-12-03', 'challenge_id' => $id, 'challenge_name' => 'Walk']]);
});

test('an empty span returns no items', function () {
    $owner = completionRangeApiOwner();

    $this->actingAs($owner)->getJson('/api/v1/challenge-completions?from=2026-11-30&to=2027-01-11')
        ->assertOk()
        ->assertExactJson(['timezone' => 'Asia/Ho_Chi_Minh', 'from' => '2026-11-30', 'to' => '2027-01-11', 'items' => []]);
});

test('Story 7.15 AC-1: a parameter name that is not valid UTF-8 is a field problem', function () {
    $response = $this->actingAs(completionRangeApiOwner())
        ->getJson('/api/v1/challenge-completions?from=2026-12-01&to=2026-12-02&a%FF=1')->assertUnprocessable();

    expect($response->json('errors'))->toBe(['a?' => ['The a? field is not allowed.']]);
});

test('another owner\'s records are never listed', function () {
    $owner = completionRangeApiOwner();
    $other = completionRangeApiOwner(false);
    $theirs = completionRangeApiChallenge($other, 'Của người khác');
    DB::table('challenge_daily_records')->insert([
        'owner_id' => $other->id, 'challenge_id' => $theirs, 'local_date' => '2026-12-01', 'is_done' => true,
        'completion_version' => 1, 'journal' => null, 'journal_version' => 0,
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);

    $this->actingAs($owner)->getJson('/api/v1/challenge-completions?from=2026-11-30&to=2027-01-11')
        ->assertOk()
        ->assertJsonPath('items', []);
});

test('a span over 42 days, to not after from and malformed dates are field problems', function () {
    $owner = completionRangeApiOwner();
    $get = fn (string $query) => $this->actingAs($owner)->getJson("/api/v1/challenge-completions?{$query}");

    $get('from=2026-11-30&to=2027-01-12')->assertUnprocessable()
        ->assertExactJson(['message' => 'Validation failed', 'errors' => ['to' => ['Mỗi lần xem tối đa 42 ngày.']]]);
    $get('from=2026-12-01&to=2026-12-01')->assertUnprocessable()
        ->assertJsonPath('errors.to.0', 'Ngày kết thúc phải sau ngày bắt đầu.');
    $get('from=2026-12-02&to=2026-12-01')->assertUnprocessable()->assertJsonValidationErrors(['to']);
    $get('from=2026-02-30&to=2026-03-02')->assertUnprocessable()->assertJsonValidationErrors(['from']);
    $get('from=01/12/2026&to=mai')->assertUnprocessable()->assertJsonValidationErrors(['from', 'to']);
    $get('from=2026-12-01&to=2026-12-02T00:00')->assertUnprocessable()->assertJsonValidationErrors(['to']);
    $get('from[]=2026-12-01&to=2026-12-02')->assertUnprocessable()->assertJsonValidationErrors(['from']);
    $get('from=2026-12-01')->assertUnprocessable()->assertJsonValidationErrors(['to']);
    $get('')->assertUnprocessable()->assertJsonValidationErrors(['from', 'to']);
    $get('from=2026-12-01&to=2026-12-02&tz=UTC')->assertUnprocessable()->assertJsonValidationErrors(['tz']);
    $get('from=2026-11-30&to=2027-01-11')->assertOk()->assertJsonPath('items', []);
});

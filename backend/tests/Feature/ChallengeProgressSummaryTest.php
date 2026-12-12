<?php

use App\Models\User;
use App\Modules\Challenges\Application\UseCases\GetChallengeProgressSummaryQuery;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

/** Pins the server clock; account-today follows from it and the account timezone. */
function progressSummaryClock(string $instant): void
{
    app()->instance(Clock::class, new class($instant) implements Clock
    {
        public function __construct(private string $instant) {}

        public function now(): DateTimeImmutable
        {
            return new DateTimeImmutable($this->instant);
        }
    });
}

function progressSummaryOwner(bool $isOwner = true): User
{
    $owner = $isOwner ? User::factory()->owner()->create() : User::factory()->create(['is_owner' => false]);
    DB::table('account_states')->updateOrInsert(['owner_id' => $owner->id], [
        'timezone' => 'Asia/Ho_Chi_Minh', 'account_revision' => 0, 'data_epoch' => 1, 'write_state' => 'open',
    ]);

    return $owner;
}

function progressSummaryChallenge(User $owner, string $startDate, int $targetDays = 3): string
{
    $id = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id, 'owner_id' => $owner->id, 'name' => 'Walk', 'start_date' => $startDate,
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $id, 'target_days' => $targetDays, 'effective_from' => $startDate,
        'created_at' => now(), 'updated_at' => now(),
    ]);

    return $id;
}

test('a mid-week start is in warm-up until the next Monday on the server account-today', function () {
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-16');
    $query = fn () => app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id);

    // Wednesday 10:00 in UTC+7.
    progressSummaryClock('2026-09-16T03:00:00+00:00');
    expect($query())->toBe(['counting_from' => '2026-09-21', 'warm_up_active' => true]);
    // Sunday 23:59 account-local is still the warm-up week.
    progressSummaryClock('2026-09-20T16:59:00+00:00');
    expect($query())->toBe(['counting_from' => '2026-09-21', 'warm_up_active' => true]);
    // Monday 00:00 account-local is counting_from: warm-up is over.
    progressSummaryClock('2026-09-20T17:00:00+00:00');
    expect($query())->toBe(['counting_from' => '2026-09-21', 'warm_up_active' => false]);
    progressSummaryClock('2026-10-14T03:00:00+00:00');
    expect($query())->toBe(['counting_from' => '2026-09-21', 'warm_up_active' => false]);
});

test('warm_up_active follows the account-local day, not the UTC or device date', function () {
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-16');
    $query = fn () => app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id);

    // 2026-09-20T20:00Z is still Sunday in UTC (and on a device west of it) but already
    // Monday 03:00 in the account's Asia/Ho_Chi_Minh timezone: warm-up is over.
    progressSummaryClock('2026-09-20T20:00:00+00:00');
    expect((new DateTimeImmutable('2026-09-20T20:00:00+00:00'))->format('Y-m-d'))->toBe('2026-09-20')
        ->and($query())->toBe(['counting_from' => '2026-09-21', 'warm_up_active' => false]);
    // 2026-09-15T18:00Z is still Tuesday in UTC, before the start date, but already
    // Wednesday 01:00 account-local: the warm-up week is running.
    progressSummaryClock('2026-09-15T18:00:00+00:00');
    expect($query())->toBe(['counting_from' => '2026-09-21', 'warm_up_active' => true]);
});

test('a Monday start counts from that day and has no warm-up', function () {
    progressSummaryClock('2026-09-21T03:00:00+00:00');
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-21');

    expect(app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id))
        ->toBe(['counting_from' => '2026-09-21', 'warm_up_active' => false]);
});

test('the anchor is the same for a 1–6/7 and a 7/7 target and a later target change does not move it', function () {
    progressSummaryClock('2026-09-17T03:00:00+00:00');
    $owner = progressSummaryOwner();
    $weekly = progressSummaryChallenge($owner, '2026-09-17', 3);
    $daily = progressSummaryChallenge($owner, '2026-09-17', 7);
    $query = app(GetChallengeProgressSummaryQuery::class);

    expect($query->execute($owner->id, $weekly))->toBe(['counting_from' => '2026-09-21', 'warm_up_active' => true])
        ->and($query->execute($owner->id, $daily))->toBe(['counting_from' => '2026-09-21', 'warm_up_active' => true]);

    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $weekly, 'target_days' => 7, 'effective_from' => '2026-09-28',
        'created_at' => now(), 'updated_at' => now(),
    ]);
    expect($query->execute($owner->id, $weekly))->toBe(['counting_from' => '2026-09-21', 'warm_up_active' => true]);
});

test('an archived challenge keeps its anchor', function () {
    progressSummaryClock('2026-09-23T03:00:00+00:00');
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-15');
    DB::table('challenges')->where('id', $id)->update(['archived_on' => '2026-09-18']);

    expect(app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id))
        ->toBe(['counting_from' => '2026-09-21', 'warm_up_active' => false]);
});

test('another owner challenge and an unknown challenge are not found', function () {
    progressSummaryClock('2026-09-17T03:00:00+00:00');
    $owner = progressSummaryOwner();
    $other = progressSummaryOwner(isOwner: false);
    $id = progressSummaryChallenge($owner, '2026-09-16');

    expect(app(GetChallengeProgressSummaryQuery::class)->execute($other->id, $id))->toBeNull()
        ->and(app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, (string) Str::uuid()))->toBeNull();
});

test('the progress summary is read-only', function () {
    progressSummaryClock('2026-09-17T03:00:00+00:00');
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-16');
    $before = [
        DB::table('challenges')->get()->toArray(),
        DB::table('account_states')->get()->toArray(),
        DB::table('challenge_daily_records')->count(),
    ];

    app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id);

    expect([
        DB::table('challenges')->get()->toArray(),
        DB::table('account_states')->get()->toArray(),
        DB::table('challenge_daily_records')->count(),
    ])->toEqual($before);
});

<?php

use App\Models\User;
use App\Modules\Challenges\Application\UseCases\GetChallengeProgressSummaryQuery;
use App\Modules\Challenges\Application\UseCases\GetChallengeWeekDaysQuery;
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

/**
 * The expected summary. A 1–6/7 target has the week unit; a 7/7 target has the day unit. By
 * default the current target is the 3/7 or 7/7 of the helpers, nothing is pending and only the
 * current unit has a record. An archived challenge passes final and its archive week status.
 *
 * @param  array{target_days: int, effective_from: string}|null  $pending
 * @param  array{week: ?int, day: ?int}|null  $byUnit
 * @return array<string, mixed>
 */
function progressSummary(
    string $countingFrom,
    bool $warmUpActive,
    int $current = 0,
    int $longest = 0,
    string $unit = 'week',
    ?int $target = null,
    ?array $pending = null,
    ?array $byUnit = null,
    bool $final = false,
    ?string $finalWeek = null,
): array {
    return [
        'counting_from' => $countingFrom,
        'warm_up_active' => $warmUpActive,
        'streak_unit' => $unit,
        'current_streak' => $current,
        'longest_streak' => $longest,
        'current_target' => $target ?? ($unit === 'day' ? 7 : 3),
        'pending_target' => $pending,
        'longest_streak_by_unit' => $byUnit ?? [
            'week' => $unit === 'week' ? $longest : null,
            'day' => $unit === 'day' ? $longest : null,
        ],
        'final' => $final,
        'final_week_status' => $finalWeek,
    ];
}

/** @param  list<string>  $dates */
function progressSummaryDone(User $owner, string $challengeId, array $dates, bool $isDone = true): void
{
    foreach ($dates as $date) {
        DB::table('challenge_daily_records')->insert([
            'owner_id' => $owner->id, 'challenge_id' => $challengeId, 'local_date' => $date, 'is_done' => $isDone,
            'completion_version' => 1, 'journal' => null, 'journal_version' => 0,
            'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
    }
}

test('a mid-week start is in warm-up until the next Monday on the server account-today', function () {
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-16');
    $query = fn () => app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id);

    // Wednesday 10:00 in UTC+7.
    progressSummaryClock('2026-09-16T03:00:00+00:00');
    expect($query())->toBe(progressSummary('2026-09-21', true));
    // Sunday 23:59 account-local is still the warm-up week.
    progressSummaryClock('2026-09-20T16:59:00+00:00');
    expect($query())->toBe(progressSummary('2026-09-21', true));
    // Monday 00:00 account-local is counting_from: warm-up is over.
    progressSummaryClock('2026-09-20T17:00:00+00:00');
    expect($query())->toBe(progressSummary('2026-09-21', false));
    progressSummaryClock('2026-10-14T03:00:00+00:00');
    expect($query())->toBe(progressSummary('2026-09-21', false));
});

test('warm_up_active follows the account-local day, not the UTC or device date', function () {
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-16');
    $query = fn () => app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id);

    // 2026-09-20T20:00Z is still Sunday in UTC (and on a device west of it) but already
    // Monday 03:00 in the account's Asia/Ho_Chi_Minh timezone: warm-up is over.
    progressSummaryClock('2026-09-20T20:00:00+00:00');
    expect((new DateTimeImmutable('2026-09-20T20:00:00+00:00'))->format('Y-m-d'))->toBe('2026-09-20')
        ->and($query())->toBe(progressSummary('2026-09-21', false));
    // 2026-09-15T18:00Z is still Tuesday in UTC, before the start date, but already
    // Wednesday 01:00 account-local: the warm-up week is running.
    progressSummaryClock('2026-09-15T18:00:00+00:00');
    expect($query())->toBe(progressSummary('2026-09-21', true));
});

test('a Monday start counts from that day and has no warm-up', function () {
    progressSummaryClock('2026-09-21T03:00:00+00:00');
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-21');

    expect(app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id))
        ->toBe(progressSummary('2026-09-21', false));
});

test('the anchor is the same for a 1–6/7 and a 7/7 target, a 7/7 target has the day unit, and a later target change does not move the anchor', function () {
    progressSummaryClock('2026-09-17T03:00:00+00:00');
    $owner = progressSummaryOwner();
    $weekly = progressSummaryChallenge($owner, '2026-09-17', 3);
    $daily = progressSummaryChallenge($owner, '2026-09-17', 7);
    $query = app(GetChallengeProgressSummaryQuery::class);

    expect($query->execute($owner->id, $weekly))->toBe(progressSummary('2026-09-21', true))
        ->and($query->execute($owner->id, $daily))->toBe(progressSummary('2026-09-21', true, unit: 'day'));

    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $weekly, 'target_days' => 7, 'effective_from' => '2026-09-28',
        'created_at' => now(), 'updated_at' => now(),
    ]);
    expect($query->execute($owner->id, $weekly))
        ->toBe(progressSummary('2026-09-21', true, pending: ['target_days' => 7, 'effective_from' => '2026-09-28']));
});

test('an archived challenge keeps its anchor', function () {
    progressSummaryClock('2026-09-23T03:00:00+00:00');
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-15');
    DB::table('challenges')->where('id', $id)->update(['archived_on' => '2026-09-18']);

    // Archived in the warm-up week with nothing Done: the streak is 0 and the week ended unmet.
    expect(app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id))
        ->toBe(progressSummary('2026-09-21', false, final: true, finalWeek: 'tracking_ended'));
});

test('an archived 1–6/7 challenge returns its final streak and archive week status, frozen as time passes', function () {
    $owner = progressSummaryOwner();
    $met = progressSummaryChallenge($owner, '2026-09-07');
    $unmet = progressSummaryChallenge($owner, '2026-09-07');
    $weeks = ['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-14', '2026-09-15', '2026-09-16'];
    progressSummaryDone($owner, $met, [...$weeks, '2026-09-21', '2026-09-22', '2026-09-23']);
    progressSummaryDone($owner, $unmet, [...$weeks, '2026-09-21']);
    DB::table('challenges')->whereIn('id', [$met, $unmet])->update(['archived_on' => '2026-09-23']);
    $query = app(GetChallengeProgressSummaryQuery::class);

    // The archive day, the following Monday and two months later.
    foreach (['2026-09-23T03:00:00+00:00', '2026-09-28T03:00:00+00:00', '2026-11-25T03:00:00+00:00'] as $instant) {
        progressSummaryClock($instant);
        expect($query->execute($owner->id, $met))->toBe(progressSummary('2026-09-07', false, 3, 3, final: true, finalWeek: 'met'))
            ->and($query->execute($owner->id, $unmet))->toBe(progressSummary('2026-09-07', false, 2, 2, final: true, finalWeek: 'tracking_ended'))
            ->and(app(GetChallengeWeekDaysQuery::class)->execute($owner->id, $unmet, '2026-09-21')['evaluation'])
            ->toBe(['done_days' => 1, 'target_days' => 3, 'status' => 'tracking_ended', 'warm_up' => false]);
    }
});

test('an archived 7/7 challenge keeps the streak up to the day before an archive day not Done', function () {
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-07', 7);
    progressSummaryDone($owner, $id, ['2026-09-07', '2026-09-08', '2026-09-10', '2026-09-11', '2026-09-12']);
    DB::table('challenges')->where('id', $id)->update(['archived_on' => '2026-09-13']);
    $query = app(GetChallengeProgressSummaryQuery::class);

    // The miss on 2026-09-09 still breaks it; the archive day 2026-09-13 does not.
    foreach (['2026-09-13T03:00:00+00:00', '2026-10-20T03:00:00+00:00'] as $instant) {
        progressSummaryClock($instant);
        expect($query->execute($owner->id, $id))->toBe(progressSummary('2026-09-07', false, 3, 3, 'day', final: true));
    }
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

test('consecutive met weeks give the weekly current and longest streak on the server account-today', function () {
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-07');
    progressSummaryDone($owner, $id, [
        '2026-09-07', '2026-09-08', '2026-09-09',
        // Seven Done days in one week still add one week.
        '2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20',
        '2026-09-21', '2026-09-22',
    ]);
    $query = fn () => app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id);

    // Tuesday 2026-09-22 account-local: the current week is 2/3 and does not break the streak.
    progressSummaryClock('2026-09-22T03:00:00+00:00');
    expect($query())->toBe(progressSummary('2026-09-07', false, 2, 2));

    // Sunday 23:59 account-local: still the same week.
    progressSummaryClock('2026-09-27T16:59:00+00:00');
    expect($query())->toBe(progressSummary('2026-09-07', false, 2, 2));

    // Monday 00:00 account-local (still Sunday in UTC): the 2/3 week has ended and breaks it.
    progressSummaryClock('2026-09-27T17:00:00+00:00');
    expect($query())->toBe(progressSummary('2026-09-07', false, 0, 2));
});

test('the current week adds once met', function () {
    progressSummaryClock('2026-09-16T03:00:00+00:00');
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-07');
    progressSummaryDone($owner, $id, ['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-14', '2026-09-15']);
    $query = fn () => app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id);

    expect($query())->toBe(progressSummary('2026-09-07', false, 1, 1));

    progressSummaryDone($owner, $id, ['2026-09-16']);
    expect($query())->toBe(progressSummary('2026-09-07', false, 2, 2));
});

test('a backfill or undo in an earlier week changes the streak on the next read', function () {
    progressSummaryClock('2026-09-28T03:00:00+00:00');
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-07');
    progressSummaryDone($owner, $id, [
        '2026-09-07', '2026-09-08', '2026-09-09',
        '2026-09-14', '2026-09-15',
        '2026-09-21', '2026-09-22', '2026-09-23',
    ]);
    $query = fn () => app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id);

    expect($query())->toBe(progressSummary('2026-09-07', false, 1, 1));

    // Backfill the missing day of the 2026-09-14 week.
    progressSummaryDone($owner, $id, ['2026-09-20']);
    expect($query())->toBe(progressSummary('2026-09-07', false, 3, 3));

    // Undo a Done day of the first week: the stored row stays, it is no longer Done.
    DB::table('challenge_daily_records')->where('challenge_id', $id)->where('local_date', '2026-09-07')
        ->update(['is_done' => false, 'completion_version' => 2]);
    expect($query())->toBe(progressSummary('2026-09-07', false, 2, 2));
});

test('Done days in the warm-up week neither add to nor break the weekly streak', function () {
    progressSummaryClock('2026-09-28T03:00:00+00:00');
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-16');
    // The warm-up week 2026-09-14 is met; the first counted week 2026-09-21 is met too.
    progressSummaryDone($owner, $id, ['2026-09-16', '2026-09-17', '2026-09-18', '2026-09-21', '2026-09-22', '2026-09-23']);

    expect(app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id))
        ->toBe(progressSummary('2026-09-21', false, 1, 1));
});

test('the streak of another challenge is not mixed in', function () {
    progressSummaryClock('2026-09-21T03:00:00+00:00');
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-07');
    $other = progressSummaryChallenge($owner, '2026-09-07');
    progressSummaryDone($owner, $other, ['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-14', '2026-09-15', '2026-09-16']);

    expect(app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id))
        ->toBe(progressSummary('2026-09-07', false, 0, 0))
        ->and(app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $other))
        ->toBe(progressSummary('2026-09-07', false, 2, 2));
});

test('a 7/7 challenge counts Done days across a week boundary on the server account-today while the weekly evaluation stays unchanged', function () {
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-07', 7);
    // The first week is 7/7; the second week has Done days Monday to Wednesday.
    progressSummaryDone($owner, $id, [
        '2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-11', '2026-09-12', '2026-09-13',
        '2026-09-14', '2026-09-15', '2026-09-16',
    ]);
    $query = fn () => app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id);
    $week = fn (string $weekStart) => app(GetChallengeWeekDaysQuery::class)->execute($owner->id, $id, $weekStart)['evaluation'];

    // Wednesday 2026-09-16 10:00 account-local: ten days, no reset at Monday 2026-09-14.
    progressSummaryClock('2026-09-16T03:00:00+00:00');
    expect($query())->toBe(progressSummary('2026-09-07', false, 10, 10, 'day'))
        ->and($week('2026-09-07'))->toBe(['done_days' => 7, 'target_days' => 7, 'status' => 'met', 'warm_up' => false])
        ->and($week('2026-09-14'))->toBe(['done_days' => 3, 'target_days' => 7, 'status' => 'in_progress', 'warm_up' => false]);

    // Thursday 23:59 account-local, Thursday not Done: the streak is kept up to yesterday.
    progressSummaryClock('2026-09-17T16:59:00+00:00');
    expect($query())->toBe(progressSummary('2026-09-07', false, 10, 10, 'day'));

    // Friday 00:00 account-local (still Thursday in UTC): Thursday has ended without Done.
    progressSummaryClock('2026-09-17T17:00:00+00:00');
    expect($query())->toBe(progressSummary('2026-09-07', false, 0, 10, 'day'))
        ->and($week('2026-09-14'))->toBe(['done_days' => 3, 'target_days' => 7, 'status' => 'in_progress', 'warm_up' => false]);
});

test('a backfill of a missed day restores the daily streak on the next read', function () {
    progressSummaryClock('2026-09-17T03:00:00+00:00');
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-07', 7);
    // Sunday 2026-09-13 is missed; today is Thursday 2026-09-17.
    progressSummaryDone($owner, $id, [
        '2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-11', '2026-09-12',
        '2026-09-14', '2026-09-15', '2026-09-16',
    ]);
    $query = fn () => app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id);

    expect($query())->toBe(progressSummary('2026-09-07', false, 3, 6, 'day'));

    progressSummaryDone($owner, $id, ['2026-09-13']);
    expect($query())->toBe(progressSummary('2026-09-07', false, 10, 10, 'day'));

    // Undo the backfilled day: the stored row stays, it is no longer Done.
    DB::table('challenge_daily_records')->where('challenge_id', $id)->where('local_date', '2026-09-13')
        ->update(['is_done' => false, 'completion_version' => 2]);
    expect($query())->toBe(progressSummary('2026-09-07', false, 3, 6, 'day'));
});

test('the unit follows the target in effect for the account-today week', function () {
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-07', 3);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $id, 'target_days' => 7, 'effective_from' => '2026-09-21',
        'created_at' => now(), 'updated_at' => now(),
    ]);
    progressSummaryDone($owner, $id, ['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-14', '2026-09-15', '2026-09-16']);
    $query = fn () => app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id);

    progressSummaryClock('2026-09-20T03:00:00+00:00');
    expect($query()['streak_unit'])->toBe('week');
    progressSummaryClock('2026-09-21T03:00:00+00:00');
    expect($query()['streak_unit'])->toBe('day');
});

/** Adds a target period to a seeded challenge. */
function progressSummaryPeriod(User $owner, string $challengeId, string $effectiveFrom, int $targetDays): void
{
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $challengeId, 'target_days' => $targetDays, 'effective_from' => $effectiveFrom,
        'created_at' => now(), 'updated_at' => now(),
    ]);
}

test('the summary shows the target in effect and the pending target with its effective Monday', function () {
    // Thursday 2026-09-24 account-local.
    progressSummaryClock('2026-09-24T03:00:00+00:00');
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-07');
    progressSummaryPeriod($owner, $id, '2026-09-21', 5);
    progressSummaryPeriod($owner, $id, '2026-09-28', 2);
    $query = fn () => app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id);

    expect($query())->toBe(progressSummary('2026-09-07', false, target: 5, pending: ['target_days' => 2, 'effective_from' => '2026-09-28']));

    // Monday 2026-09-28 account-local: it takes effect and nothing is pending.
    progressSummaryClock('2026-09-28T03:00:00+00:00');
    expect($query())->toMatchArray(['current_target' => 2, 'pending_target' => null]);
});

test('a target change within 1 to 6/7 continues the weekly streak and older weeks keep their target', function () {
    // Account-today Thursday 2026-10-01; 2/7 until 09-20, 5/7 from 09-21.
    progressSummaryClock('2026-10-01T03:00:00+00:00');
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-07', 2);
    progressSummaryPeriod($owner, $id, '2026-09-21', 5);
    progressSummaryDone($owner, $id, [
        '2026-09-07', '2026-09-08',
        '2026-09-14', '2026-09-15',
        '2026-09-21', '2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25',
        '2026-09-28',
    ]);

    // Two weeks met 2/7 and one met 5/7: three weeks, the current week is still in progress.
    expect(app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id))
        ->toBe(progressSummary('2026-09-07', false, 3, 3, target: 5));
    expect(app(GetChallengeWeekDaysQuery::class)->execute($owner->id, $id, '2026-09-14')['evaluation'])
        ->toBe(['done_days' => 2, 'target_days' => 2, 'status' => 'met', 'warm_up' => false]);
});

test('a switch between 1 to 6/7 and 7/7 starts the current streak at 0 in the new unit and keeps each unit record', function () {
    // 3/7 met for 09-07 and 09-14, 7/7 from Monday 09-21.
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-07', 3);
    progressSummaryPeriod($owner, $id, '2026-09-21', 7);
    progressSummaryDone($owner, $id, [
        '2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10', '2026-09-11', '2026-09-12', '2026-09-13',
        '2026-09-14', '2026-09-15', '2026-09-16',
    ]);
    $query = fn () => app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id);

    // Monday 2026-09-21 account-local, not Done yet: the daily streak starts at 0 with no warm-up.
    progressSummaryClock('2026-09-21T03:00:00+00:00');
    expect($query())->toBe(progressSummary('2026-09-07', false, 0, 0, 'day', byUnit: ['week' => 2, 'day' => 0]));

    // Two Done days count two days, never joined with the ten earlier ones.
    progressSummaryDone($owner, $id, ['2026-09-21', '2026-09-22']);
    progressSummaryClock('2026-09-22T03:00:00+00:00');
    expect($query())->toBe(progressSummary('2026-09-07', false, 2, 2, 'day', byUnit: ['week' => 2, 'day' => 2]));

    // Back to 3/7 from 09-28 after a 7/7 week of seven Done days: the weekly streak starts at 0 again.
    progressSummaryPeriod($owner, $id, '2026-09-28', 3);
    progressSummaryDone($owner, $id, ['2026-09-23', '2026-09-24', '2026-09-25', '2026-09-26', '2026-09-27', '2026-09-28']);
    progressSummaryClock('2026-09-28T03:00:00+00:00');
    expect($query())->toBe(progressSummary('2026-09-07', false, 0, 2, byUnit: ['week' => 2, 'day' => 7]));
});

test('a challenge archived in its warm-up week reports the week as the calendar does', function (array $done, string $status) {
    $owner = progressSummaryOwner();
    $id = progressSummaryChallenge($owner, '2026-09-09', targetDays: 1);
    progressSummaryDone($owner, $id, $done);
    DB::table('challenges')->where('id', $id)->update(['archived_on' => '2026-09-10']);
    progressSummaryClock('2026-09-10T03:00:00+00:00');

    // The warm-up week never counts for the streak, but its own status reads its Done days.
    expect(app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id))
        ->toBe(progressSummary('2026-09-14', true, target: 1, final: true, finalWeek: $status));
})->with([
    'target reached' => [['2026-09-09'], 'met'],
    'nothing done' => [[], 'tracking_ended'],
]);

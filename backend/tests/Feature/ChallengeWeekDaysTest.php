<?php

use App\Models\User;
use App\Modules\Challenges\Application\UseCases\GetChallengeWeekDaysQuery;
use App\Modules\Challenges\Application\UseCases\GetCurrentWeekProgressQuery;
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
            // Wednesday 2026-09-23 10:00 in the account's UTC+7 timezone.
            return new DateTimeImmutable('2026-09-23T03:00:00+00:00');
        }
    });
});

function weekDaysOwner(bool $isOwner = true): User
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

function weekDaysChallenge(User $owner, string $startDate = '2026-09-16'): string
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

function weekDaysRecord(User $owner, string $challengeId, string $date, bool $isDone, int $version, ?string $journal = null): void
{
    DB::table('challenge_daily_records')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $challengeId, 'local_date' => $date, 'is_done' => $isDone,
        'completion_version' => $version, 'journal' => $journal, 'journal_version' => $journal === null ? 0 : 1,
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
}

test('the week containing the start date lists seven days with stored state and editability', function () {
    $owner = weekDaysOwner();
    $id = weekDaysChallenge($owner);
    weekDaysRecord($owner, $id, '2026-09-16', true, 1);
    weekDaysRecord($owner, $id, '2026-09-18', false, 2, 'Undone, kept');
    weekDaysRecord($owner, $id, '2026-09-19', false, 0, 'Journal only');

    $result = app(GetChallengeWeekDaysQuery::class)->execute($owner->id, $id, '2026-09-14');

    $day = fn (string $date, bool $done, int $version, bool $journal, bool $editable, ?string $reason): array => [
        'local_date' => $date, 'is_done' => $done, 'completion_version' => $version,
        'has_journal' => $journal, 'editable' => $editable, 'not_editable_reason' => $reason,
    ];
    expect($result)->toBe([
        'week' => ['start_date' => '2026-09-14', 'end_date' => '2026-09-20', 'has_previous' => false, 'has_next' => true],
        'days' => [
            $day('2026-09-14', false, 0, false, false, 'before_start'),
            $day('2026-09-15', false, 0, false, false, 'before_start'),
            $day('2026-09-16', true, 1, false, true, null),
            $day('2026-09-17', false, 0, false, true, null),
            $day('2026-09-18', false, 2, true, true, null),
            $day('2026-09-19', false, 0, true, true, null),
            $day('2026-09-20', false, 0, false, true, null),
        ],
        // The week ended before account-today with one Done day of three.
        'evaluation' => ['done_days' => 1, 'target_days' => 3, 'status' => 'not_met', 'warm_up' => true],
    ]);
});

test('the week containing account-today marks later days future and has no next week', function () {
    $owner = weekDaysOwner();
    $id = weekDaysChallenge($owner);
    weekDaysRecord($owner, $id, '2026-09-23', true, 3);

    $result = app(GetChallengeWeekDaysQuery::class)->execute($owner->id, $id, '2026-09-21');

    expect($result['week'])->toBe(['start_date' => '2026-09-21', 'end_date' => '2026-09-27', 'has_previous' => true, 'has_next' => false])
        ->and(array_column($result['days'], 'editable'))->toBe([true, true, true, false, false, false, false])
        ->and(array_column($result['days'], 'not_editable_reason'))->toBe([null, null, null, 'future', 'future', 'future', 'future'])
        ->and($result['days'][2])->toMatchArray(['local_date' => '2026-09-23', 'is_done' => true, 'completion_version' => 3]);
});

test('a challenge that starts on a Monday has no previous week from its start week', function () {
    $owner = weekDaysOwner();
    $id = weekDaysChallenge($owner, '2026-09-21');

    $result = app(GetChallengeWeekDaysQuery::class)->execute($owner->id, $id, '2026-09-21');

    expect($result['week']['has_previous'])->toBeFalse()
        ->and($result['week']['has_next'])->toBeFalse()
        ->and($result['days'][0]['editable'])->toBeTrue();
});

test('another owner challenge is not found and records of other challenges never leak in', function () {
    $owner = weekDaysOwner();
    $other = weekDaysOwner(false);
    $id = weekDaysChallenge($owner);
    $otherId = weekDaysChallenge($owner);
    weekDaysRecord($owner, $otherId, '2026-09-17', true, 1, 'Other challenge');

    expect(app(GetChallengeWeekDaysQuery::class)->execute($other->id, $id, '2026-09-14'))->toBeNull()
        ->and(app(GetChallengeWeekDaysQuery::class)->execute($owner->id, (string) Str::uuid(), '2026-09-14'))->toBeNull();
    $days = app(GetChallengeWeekDaysQuery::class)->execute($owner->id, $id, '2026-09-14')['days'];
    expect(array_column($days, 'is_done'))->toBe([false, false, false, false, false, false, false])
        ->and(array_column($days, 'has_journal'))->toBe([false, false, false, false, false, false, false]);
});

test('an archived challenge marks days after the archive date not editable with after_archive', function () {
    $owner = weekDaysOwner();
    $id = weekDaysChallenge($owner);
    DB::table('challenges')->where('id', $id)->update(['archived_on' => '2026-09-18']);
    weekDaysRecord($owner, $id, '2026-09-18', true, 1, 'Last day');

    $result = app(GetChallengeWeekDaysQuery::class)->execute($owner->id, $id, '2026-09-14');

    expect($result['week'])->toBe(['start_date' => '2026-09-14', 'end_date' => '2026-09-20', 'has_previous' => false, 'has_next' => false])
        ->and(array_column($result['days'], 'editable'))->toBe([false, false, true, true, true, false, false])
        ->and(array_column($result['days'], 'not_editable_reason'))
        ->toBe(['before_start', 'before_start', null, null, null, 'after_archive', 'after_archive'])
        ->and($result['days'][4])->toMatchArray(['local_date' => '2026-09-18', 'is_done' => true, 'has_journal' => true]);
});

test('a week after the archive week is wholly after_archive and the archive week before account-today has no next week', function () {
    $owner = weekDaysOwner();
    $id = weekDaysChallenge($owner, '2026-09-09');
    DB::table('challenges')->where('id', $id)->update(['archived_on' => '2026-09-13']);

    $archiveWeek = app(GetChallengeWeekDaysQuery::class)->execute($owner->id, $id, '2026-09-07');
    $later = app(GetChallengeWeekDaysQuery::class)->execute($owner->id, $id, '2026-09-21');

    expect($archiveWeek['week']['has_next'])->toBeFalse()
        ->and($archiveWeek['week']['has_previous'])->toBeFalse()
        ->and(array_column($archiveWeek['days'], 'editable'))->toBe([false, false, true, true, true, true, true])
        ->and(array_column($later['days'], 'not_editable_reason'))->toBe(array_fill(0, 7, 'after_archive'));
});

function weekDaysTargetPeriod(User $owner, string $challengeId, string $effectiveFrom, int $targetDays): void
{
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $challengeId, 'target_days' => $targetDays, 'effective_from' => $effectiveFrom,
        'created_at' => now(), 'updated_at' => now(),
    ]);
}

test('an older week with an earlier target is evaluated with that target, not the current one', function () {
    $owner = weekDaysOwner();
    $id = weekDaysChallenge($owner, '2026-09-07');
    DB::table('challenge_target_periods')->where('challenge_id', $id)->update(['target_days' => 2]);
    weekDaysTargetPeriod($owner, $id, '2026-09-21', 4);
    foreach (['2026-09-14', '2026-09-15', '2026-09-21', '2026-09-22'] as $date) {
        weekDaysRecord($owner, $id, $date, true, 1);
    }

    $older = app(GetChallengeWeekDaysQuery::class)->execute($owner->id, $id, '2026-09-14');
    $current = app(GetChallengeWeekDaysQuery::class)->execute($owner->id, $id, '2026-09-21');

    expect($older['evaluation'])->toBe(['done_days' => 2, 'target_days' => 2, 'status' => 'met', 'warm_up' => false])
        ->and($current['evaluation'])->toBe(['done_days' => 2, 'target_days' => 4, 'status' => 'in_progress', 'warm_up' => false]);
});

test('the week day history evaluation matches the current-week projection used by Today and the list', function () {
    $owner = weekDaysOwner();
    $id = weekDaysChallenge($owner, '2026-09-07');
    weekDaysTargetPeriod($owner, $id, '2026-09-21', 2);
    weekDaysRecord($owner, $id, '2026-09-21', true, 1);
    weekDaysRecord($owner, $id, '2026-09-22', false, 2);
    weekDaysRecord($owner, $id, '2026-09-23', true, 1);

    $history = app(GetChallengeWeekDaysQuery::class)->execute($owner->id, $id, '2026-09-21');
    $projection = app(GetCurrentWeekProgressQuery::class)->execute($owner->id, [$id])[$id]['week_progress'];

    expect($history['evaluation'])->toBe(['done_days' => 2, 'target_days' => 2, 'status' => 'met', 'warm_up' => false])
        ->and([$projection['done_days'], $projection['target_days']])
        ->toBe([$history['evaluation']['done_days'], $history['evaluation']['target_days']])
        ->and([$projection['start_date'], $projection['end_date']])
        ->toBe([$history['week']['start_date'], $history['week']['end_date']]);
});

test('the evaluation of an archived challenge counts only Done days up to the archive date', function () {
    $owner = weekDaysOwner();
    $id = weekDaysChallenge($owner, '2026-09-07');
    DB::table('challenges')->where('id', $id)->update(['archived_on' => '2026-09-15']);
    // Seeded facts after the archive date can never be written through the API; they must not count.
    foreach (['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17'] as $date) {
        weekDaysRecord($owner, $id, $date, true, 1);
    }

    $result = app(GetChallengeWeekDaysQuery::class)->execute($owner->id, $id, '2026-09-14');

    // Below its target, the archive week is tracking_ended (FR-042), never not_met.
    expect($result['evaluation'])->toBe(['done_days' => 2, 'target_days' => 3, 'status' => 'tracking_ended', 'warm_up' => false]);
});

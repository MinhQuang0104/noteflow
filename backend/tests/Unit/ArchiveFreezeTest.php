<?php

use App\Modules\Challenges\Domain\Progress\ProgressEngine;
use App\Modules\Challenges\Domain\Progress\TargetTimeline;
use App\Modules\Challenges\Domain\Progress\WeekEvaluation;
use App\Modules\Challenges\Domain\Progress\WeeklyStreak;

/*
 * FR-042: an archived challenge is evaluated as of archived_on, never as of a later
 * account-today, so its "Chuỗi khi kết thúc theo dõi" and record never decay with time.
 */

/**
 * @param  list<string>  $doneDates
 * @param  array<string, int>  $periods
 * @return array{unit: 'week'|'day', current: int, longest: array{week: ?int, day: ?int}, final_week_status: ?string}
 */
function frozenStreaks(array $doneDates, string $archivedOn, string $accountToday, string $startDate = '2026-09-07', array $periods = ['2026-09-07' => 3]): array
{
    return (new ProgressEngine)->streaks(
        startDate: $startDate,
        accountToday: $accountToday,
        archivedOn: $archivedOn,
        timeline: new TargetTimeline($periods),
        doneDates: $doneDates,
    );
}

/** @return list<string> */
function freezeDays(string $from, int $count): array
{
    $days = [];
    for ($offset = 0; $offset < $count; $offset++) {
        $days[] = (new DateTimeImmutable($from))->modify("+{$offset} days")->format('Y-m-d');
    }

    return $days;
}

/** The same result on the archive day, the day after, and weeks and months later. */
function laterAccountDays(string $archivedOn): array
{
    return [$archivedOn, ...array_map(
        fn (string $offset): string => (new DateTimeImmutable($archivedOn))->modify($offset)->format('Y-m-d'),
        ['+1 day', '+3 weeks', '+5 months'],
    )];
}

test('a 1–6/7 archive week that met its target adds one week, frozen as time passes', function () {
    // 3/7 from Monday 2026-09-07: two met weeks, then archived on Wednesday 2026-09-23 with 3 Done.
    $done = [...freezeDays('2026-09-07', 3), ...freezeDays('2026-09-14', 3), ...freezeDays('2026-09-21', 3)];

    foreach (laterAccountDays('2026-09-23') as $accountToday) {
        expect(frozenStreaks($done, '2026-09-23', $accountToday))->toBe([
            'unit' => 'week', 'current' => 3, 'longest' => ['week' => 3, 'day' => null], 'final_week_status' => 'met',
        ]);
    }
});

test('an unmet 1–6/7 archive week is tracking_ended and neither adds nor breaks', function () {
    // Two met weeks, then only 1 of 3 Done by the archive day.
    $done = [...freezeDays('2026-09-07', 3), ...freezeDays('2026-09-14', 3), '2026-09-21'];

    foreach (laterAccountDays('2026-09-23') as $accountToday) {
        expect(frozenStreaks($done, '2026-09-23', $accountToday))->toBe([
            'unit' => 'week', 'current' => 2, 'longest' => ['week' => 2, 'day' => null], 'final_week_status' => 'tracking_ended',
        ]);

        $week = (new ProgressEngine)->evaluateWeek('2026-09-21', '2026-09-07', $accountToday, '2026-09-23', new TargetTimeline(['2026-09-07' => 3]), $done);
        expect($week->toArray())->toBe(['done_days' => 1, 'target_days' => 3, 'status' => WeekEvaluation::TRACKING_ENDED, 'warm_up' => false]);
    }
});

test('an unmet archive week stays tracking_ended when archived on its Sunday', function () {
    $done = [...freezeDays('2026-09-07', 3), '2026-09-14', '2026-09-20'];

    foreach (laterAccountDays('2026-09-20') as $accountToday) {
        expect(frozenStreaks($done, '2026-09-20', $accountToday))->toMatchArray(['current' => 1, 'final_week_status' => 'tracking_ended'])
            ->and((new ProgressEngine)->evaluateWeek('2026-09-14', '2026-09-07', $accountToday, '2026-09-20', new TargetTimeline(['2026-09-07' => 3]), $done)->status)
            ->toBe(WeekEvaluation::TRACKING_ENDED);
    }
});

test('weeks that ended before the archive week are judged normally', function () {
    // Week 1 met, week 2 not met (breaks), archive week met: the streak is 1, the record 1.
    $done = [...freezeDays('2026-09-07', 3), '2026-09-14', ...freezeDays('2026-09-21', 3)];
    // Week 1 met, week 2 not met, archive week unmet: the break of week 2 still holds.
    $unmet = [...freezeDays('2026-09-07', 3), '2026-09-14', '2026-09-21'];

    foreach (laterAccountDays('2026-09-24') as $accountToday) {
        expect(frozenStreaks($done, '2026-09-24', $accountToday))->toMatchArray(['current' => 1, 'longest' => ['week' => 1, 'day' => null], 'final_week_status' => 'met'])
            ->and(frozenStreaks($unmet, '2026-09-24', $accountToday))->toMatchArray(['current' => 0, 'longest' => ['week' => 1, 'day' => null], 'final_week_status' => 'tracking_ended'])
            ->and((new ProgressEngine)->evaluateWeek('2026-09-14', '2026-09-07', $accountToday, '2026-09-24', new TargetTimeline(['2026-09-07' => 3]), $unmet)->status)
            ->toBe(WeekEvaluation::NOT_MET);
    }
});

test('a 7/7 archive day that is Done counts', function () {
    $done = freezeDays('2026-09-07', 6);

    foreach (laterAccountDays('2026-09-12') as $accountToday) {
        expect(frozenStreaks($done, '2026-09-12', $accountToday, periods: ['2026-09-07' => 7]))->toBe([
            'unit' => 'day', 'current' => 6, 'longest' => ['week' => null, 'day' => 6], 'final_week_status' => null,
        ]);
    }
});

test('a 7/7 archive day not Done keeps the streak up to the day before', function () {
    $done = freezeDays('2026-09-07', 6);

    foreach (laterAccountDays('2026-09-13') as $accountToday) {
        expect(frozenStreaks($done, '2026-09-13', $accountToday, periods: ['2026-09-07' => 7]))->toBe([
            'unit' => 'day', 'current' => 6, 'longest' => ['week' => null, 'day' => 6], 'final_week_status' => null,
        ]);
    }
});

test('7/7 missed days before the archive day still break the streak', function () {
    // Missed Wednesday 2026-09-09; the archive day Sunday 2026-09-13 is not Done.
    $done = ['2026-09-07', '2026-09-08', '2026-09-10', '2026-09-11', '2026-09-12'];

    foreach (laterAccountDays('2026-09-13') as $accountToday) {
        expect(frozenStreaks($done, '2026-09-13', $accountToday, periods: ['2026-09-07' => 7]))
            ->toMatchArray(['current' => 3, 'longest' => ['week' => null, 'day' => 3]]);
    }
});

test('an archive in the warm-up week gives 0', function () {
    // Start Wednesday 2026-09-09, counting from Monday 2026-09-14, archived on Friday 2026-09-11.
    foreach (laterAccountDays('2026-09-11') as $accountToday) {
        expect(frozenStreaks(freezeDays('2026-09-09', 3), '2026-09-11', $accountToday, startDate: '2026-09-09', periods: ['2026-09-09' => 3]))
            ->toMatchArray(['unit' => 'week', 'current' => 0, 'longest' => ['week' => 0, 'day' => null]])
            ->and(frozenStreaks(freezeDays('2026-09-09', 3), '2026-09-11', $accountToday, startDate: '2026-09-09', periods: ['2026-09-09' => 7]))
            ->toMatchArray(['unit' => 'day', 'current' => 0, 'longest' => ['week' => null, 'day' => 0], 'final_week_status' => null]);
    }
});

test('the unit-switch boundary still applies to an archived challenge', function () {
    // 3/7 for two met weeks, then 7/7 from 2026-09-21 (new unit from 0), archived on 2026-09-23 with 2 Done days.
    $done = [...freezeDays('2026-09-07', 3), ...freezeDays('2026-09-14', 3), '2026-09-21', '2026-09-22'];
    $periods = ['2026-09-07' => 3, '2026-09-21' => 7];

    foreach (laterAccountDays('2026-09-23') as $accountToday) {
        expect(frozenStreaks($done, '2026-09-23', $accountToday, periods: $periods))->toBe([
            'unit' => 'day', 'current' => 2, 'longest' => ['week' => 2, 'day' => 2], 'final_week_status' => null,
        ]);
    }
});

test('an active challenge has no final week status', function () {
    $streaks = (new ProgressEngine)->streaks('2026-09-07', '2026-09-23', null, new TargetTimeline(['2026-09-07' => 3]), freezeDays('2026-09-07', 3));

    expect($streaks['final_week_status'])->toBeNull();
});

test('a tracking_ended week may only be the last week of a weekly streak', function () {
    $weeks = [
        new WeekEvaluation('2026-09-07', '2026-09-13', 3, 3, WeekEvaluation::MET),
        new WeekEvaluation('2026-09-14', '2026-09-20', 1, 3, WeekEvaluation::TRACKING_ENDED),
    ];
    $streak = WeeklyStreak::fromWeeks($weeks, '2026-09-07');

    expect([$streak->current, $streak->longest])->toBe([1, 1])
        ->and(fn () => WeeklyStreak::fromWeeks([...$weeks, new WeekEvaluation('2026-09-21', '2026-09-27', 3, 3, WeekEvaluation::MET)], '2026-09-07'))
        ->toThrow(InvalidArgumentException::class);
});

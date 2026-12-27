<?php

use App\Modules\Challenges\Domain\Progress\ProgressEngine;
use App\Modules\Challenges\Domain\Progress\TargetTimeline;
use App\Modules\Challenges\Domain\Progress\WeekEvaluation;
use App\Modules\Challenges\Domain\Progress\WeeklyStreak;

/**
 * Weekly streak of a challenge through the engine function the summary uses. The default
 * challenge starts on Monday 2026-09-07 with a 3/7 target, so counting_from is that day.
 *
 * @param  list<string>  $doneDates
 * @param  array<string, int>  $periods
 */
function weeklyStreakFor(
    array $doneDates,
    string $accountToday,
    string $startDate = '2026-09-07',
    ?string $archivedOn = null,
    array $periods = ['2026-09-07' => 3],
): WeeklyStreak {
    $streaks = (new ProgressEngine)->streaks(
        startDate: $startDate,
        accountToday: $accountToday,
        archivedOn: $archivedOn,
        timeline: new TargetTimeline($periods),
        doneDates: $doneDates,
    );
    expect($streaks['unit'])->toBe('week');

    return new WeeklyStreak($streaks['current'], $streaks['longest']['week']);
}

/** @return list<string> the first $count days of the week starting on $monday */
function weekDays(string $monday, int $count): array
{
    $days = [];
    for ($offset = 0; $offset < $count; $offset++) {
        $days[] = (new DateTimeImmutable($monday))->modify("+{$offset} days")->format('Y-m-d');
    }

    return $days;
}

test('consecutive met weeks add exactly one week each', function () {
    $done = [...weekDays('2026-09-07', 3), ...weekDays('2026-09-14', 3), ...weekDays('2026-09-21', 3)];

    // Monday of the fourth week: three ended met weeks, the fourth has no Done day yet.
    $streak = weeklyStreakFor($done, accountToday: '2026-09-28');

    expect($streak->current)->toBe(3)
        ->and($streak->longest)->toBe(3);
});

test('extra Done days in a week add nothing', function () {
    $done = [...weekDays('2026-09-07', 7), ...weekDays('2026-09-14', 5)];

    $streak = weeklyStreakFor($done, accountToday: '2026-09-21');

    expect($streak->current)->toBe(2)
        ->and($streak->longest)->toBe(2);
});

test('the current week adds once it is met, before it ends', function () {
    $done = [...weekDays('2026-09-07', 3), ...weekDays('2026-09-14', 2)];

    // Tuesday of the second week: 2/3, not met yet.
    expect(weeklyStreakFor($done, accountToday: '2026-09-15')->current)->toBe(1);

    // Wednesday: the third Done day meets the target and the week adds at once.
    $met = weeklyStreakFor([...$done, '2026-09-16'], accountToday: '2026-09-16');
    expect($met->current)->toBe(2)
        ->and($met->longest)->toBe(2);
});

test('the current week below target and not ended does not break the streak', function () {
    $done = [...weekDays('2026-09-07', 3), ...weekDays('2026-09-14', 3)];

    // Sunday of the third week with no Done day: still in progress.
    $streak = weeklyStreakFor($done, accountToday: '2026-09-27');

    expect($streak->current)->toBe(2)
        ->and($streak->longest)->toBe(2);
});

test('an ended week below target resets the current streak to zero', function () {
    $done = [...weekDays('2026-09-07', 3), ...weekDays('2026-09-14', 3), ...weekDays('2026-09-21', 2)];

    // Monday after the 2/3 week: that week has ended not met.
    $streak = weeklyStreakFor($done, accountToday: '2026-09-28');

    expect($streak->current)->toBe(0)
        ->and($streak->longest)->toBe(2);
});

test('the longest streak is kept across a break', function () {
    $done = [
        ...weekDays('2026-09-07', 3), ...weekDays('2026-09-14', 3), ...weekDays('2026-09-21', 3),
        // 2026-09-28 week: not met.
        ...weekDays('2026-10-05', 3),
    ];

    $streak = weeklyStreakFor($done, accountToday: '2026-10-12');

    expect($streak->current)->toBe(1)
        ->and($streak->longest)->toBe(3);
});

test('weeks before counting_from neither add nor break', function () {
    // Wednesday start: the 2026-09-07 week is the warm-up week, counting_from is 2026-09-14.
    $warmUpMet = weeklyStreakFor(
        [...weekDays('2026-09-09', 3), ...weekDays('2026-09-14', 3)],
        accountToday: '2026-09-21',
        startDate: '2026-09-09',
        periods: ['2026-09-09' => 3],
    );
    $warmUpMissed = weeklyStreakFor(
        weekDays('2026-09-14', 3),
        accountToday: '2026-09-21',
        startDate: '2026-09-09',
        periods: ['2026-09-09' => 3],
    );

    expect([$warmUpMet->current, $warmUpMet->longest])->toBe([1, 1])
        ->and([$warmUpMissed->current, $warmUpMissed->longest])->toBe([1, 1]);
});

test('no streak before counting_from', function () {
    $streak = weeklyStreakFor(weekDays('2026-09-09', 5), accountToday: '2026-09-13', startDate: '2026-09-09', periods: ['2026-09-09' => 3]);

    expect([$streak->current, $streak->longest])->toBe([0, 0]);
});

test('each week is judged against the target in effect for it', function () {
    // 2/7 for the first two weeks, then 4/7: a 3-day week meets the old target only.
    $periods = ['2026-09-07' => 2, '2026-09-21' => 4];
    $done = [...weekDays('2026-09-07', 2), ...weekDays('2026-09-14', 3), ...weekDays('2026-09-21', 3)];

    $streak = weeklyStreakFor($done, accountToday: '2026-09-28', periods: $periods);

    expect([$streak->current, $streak->longest])->toBe([0, 2]);
});

test('a backfill or undo in a past week changes the result on the next computation', function () {
    $done = [...weekDays('2026-09-07', 3), ...weekDays('2026-09-14', 2), ...weekDays('2026-09-21', 3)];

    expect(weeklyStreakFor($done, accountToday: '2026-09-28')->current)->toBe(1);

    // Backfilling the missing day of the 2026-09-14 week restores the streak.
    $backfilled = weeklyStreakFor([...$done, '2026-09-20'], accountToday: '2026-09-28');
    expect([$backfilled->current, $backfilled->longest])->toBe([3, 3]);

    // Undoing a day of the first week breaks it there instead.
    $undone = weeklyStreakFor(array_values(array_diff([...$done, '2026-09-20'], ['2026-09-07'])), accountToday: '2026-09-28');
    expect([$undone->current, $undone->longest])->toBe([2, 2]);
});

test('weeks after the week of archived_on are not walked', function () {
    $done = [...weekDays('2026-09-07', 3), ...weekDays('2026-09-14', 3)];

    $streak = weeklyStreakFor($done, accountToday: '2026-10-12', archivedOn: '2026-09-16');

    expect([$streak->current, $streak->longest])->toBe([2, 2]);
});

test('fromWeeks skips the warm-up week and weeks before counting_from', function () {
    $weeks = [
        new WeekEvaluation('2026-09-07', '2026-09-13', 3, 3, WeekEvaluation::NOT_MET, warmUp: true),
        new WeekEvaluation('2026-09-14', '2026-09-20', 3, 3, WeekEvaluation::MET),
        new WeekEvaluation('2026-09-21', '2026-09-27', 1, 3, WeekEvaluation::IN_PROGRESS),
    ];

    $streak = WeeklyStreak::fromWeeks($weeks, '2026-09-14');

    expect([$streak->current, $streak->longest])->toBe([1, 1]);
});

test('fromWeeks refuses weeks that are not consecutive and in calendar order', function () {
    $gap = [
        new WeekEvaluation('2026-09-14', '2026-09-20', 3, 3, WeekEvaluation::MET),
        new WeekEvaluation('2026-09-28', '2026-10-04', 3, 3, WeekEvaluation::MET),
    ];
    $reversed = array_reverse($gap);

    expect(fn () => WeeklyStreak::fromWeeks($gap, '2026-09-14'))->toThrow(InvalidArgumentException::class)
        ->and(fn () => WeeklyStreak::fromWeeks($reversed, '2026-09-14'))->toThrow(InvalidArgumentException::class);
});

test('an in-progress week before the last week is refused', function () {
    $weeks = [
        new WeekEvaluation('2026-09-14', '2026-09-20', 1, 3, WeekEvaluation::IN_PROGRESS),
        new WeekEvaluation('2026-09-21', '2026-09-27', 3, 3, WeekEvaluation::MET),
    ];

    expect(fn () => WeeklyStreak::fromWeeks($weeks, '2026-09-14'))->toThrow(InvalidArgumentException::class);
});

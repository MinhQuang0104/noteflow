<?php

use App\Modules\Challenges\Domain\Progress\DailyStreak;
use App\Modules\Challenges\Domain\Progress\ProgressEngine;
use App\Modules\Challenges\Domain\Progress\TargetTimeline;

/**
 * Daily streak of a 7/7 challenge through the engine function the summary uses. The default
 * challenge starts on Monday 2026-09-07, so counting_from is that day; 2026-09-13 is a Sunday.
 *
 * @param  list<string>  $doneDates
 */
function dailyStreakFor(
    array $doneDates,
    string $accountToday,
    string $startDate = '2026-09-07',
    ?string $archivedOn = null,
): DailyStreak {
    $streaks = (new ProgressEngine)->streaks(
        startDate: $startDate,
        accountToday: $accountToday,
        archivedOn: $archivedOn,
        timeline: new TargetTimeline([$startDate => 7]),
        doneDates: $doneDates,
    );
    expect($streaks['unit'])->toBe('day');

    return new DailyStreak($streaks['current'], $streaks['longest']['day']);
}

/** @return list<string> $count consecutive days from $first */
function consecutiveDays(string $first, int $count): array
{
    $days = [];
    for ($offset = 0; $offset < $count; $offset++) {
        $days[] = (new DateTimeImmutable($first))->modify("+{$offset} days")->format('Y-m-d');
    }

    return $days;
}

test('consecutive Done days count across a Sunday to Monday boundary', function () {
    // Friday to Tuesday, across Sunday 2026-09-13 and Monday 2026-09-14; today is that Tuesday.
    $streak = dailyStreakFor(consecutiveDays('2026-09-11', 5), accountToday: '2026-09-15');

    expect($streak->current)->toBe(5)
        ->and($streak->longest)->toBe(5);
});

test('today Done adds one day', function () {
    $before = dailyStreakFor(consecutiveDays('2026-09-11', 4), accountToday: '2026-09-15');
    $after = dailyStreakFor(consecutiveDays('2026-09-11', 5), accountToday: '2026-09-15');

    expect([$before->current, $before->longest])->toBe([4, 4])
        ->and([$after->current, $after->longest])->toBe([5, 5]);
});

test('today not Done keeps the streak up to yesterday until today ends', function () {
    // Done up to Monday 2026-09-14; Tuesday is today and not Done yet.
    $today = dailyStreakFor(consecutiveDays('2026-09-11', 4), accountToday: '2026-09-15');
    // Wednesday: Tuesday has ended without Done.
    $tomorrow = dailyStreakFor(consecutiveDays('2026-09-11', 4), accountToday: '2026-09-16');

    expect([$today->current, $today->longest])->toBe([4, 4])
        ->and([$tomorrow->current, $tomorrow->longest])->toBe([0, 4]);
});

test('one fully missed day before today resets the current streak to zero', function () {
    // Done 2026-09-07 to 2026-09-12, Sunday 2026-09-13 missed, today Monday 2026-09-14.
    $missed = consecutiveDays('2026-09-07', 6);
    $notDoneToday = dailyStreakFor($missed, accountToday: '2026-09-14');
    $doneToday = dailyStreakFor([...$missed, '2026-09-14'], accountToday: '2026-09-14');

    expect([$notDoneToday->current, $notDoneToday->longest])->toBe([0, 6])
        ->and([$doneToday->current, $doneToday->longest])->toBe([1, 6]);
});

test('days before counting_from neither add to nor break the streak', function () {
    // Wednesday start: the warm-up week 2026-09-14 is before counting_from 2026-09-21.
    $warmUpDone = dailyStreakFor([...consecutiveDays('2026-09-16', 5), ...consecutiveDays('2026-09-21', 2)], accountToday: '2026-09-22', startDate: '2026-09-16');
    $warmUpMissed = dailyStreakFor(consecutiveDays('2026-09-21', 2), accountToday: '2026-09-22', startDate: '2026-09-16');
    $duringWarmUp = dailyStreakFor(consecutiveDays('2026-09-16', 3), accountToday: '2026-09-18', startDate: '2026-09-16');

    expect([$warmUpDone->current, $warmUpDone->longest])->toBe([2, 2])
        ->and([$warmUpMissed->current, $warmUpMissed->longest])->toBe([2, 2])
        ->and([$duringWarmUp->current, $duringWarmUp->longest])->toBe([0, 0]);
});

test('the longest daily streak is kept across a break', function () {
    // Five days, a missed Saturday 2026-09-12, then two days; today Tuesday is not Done.
    $streak = dailyStreakFor([...consecutiveDays('2026-09-07', 5), ...consecutiveDays('2026-09-13', 2)], accountToday: '2026-09-15');

    expect($streak->current)->toBe(2)
        ->and($streak->longest)->toBe(5);
});

test('a backfill of a missed day restores the run and an undo breaks it', function () {
    $missing = [...consecutiveDays('2026-09-07', 3), ...consecutiveDays('2026-09-11', 3)];

    expect(dailyStreakFor($missing, accountToday: '2026-09-14')->current)->toBe(3)
        ->and(dailyStreakFor([...$missing, '2026-09-10'], accountToday: '2026-09-14')->current)->toBe(7)
        ->and(dailyStreakFor(array_values(array_diff([...$missing, '2026-09-10'], ['2026-09-12'])), accountToday: '2026-09-14')->current)->toBe(1);
});

test('Done dates after the last counted day and duplicate dates add nothing', function () {
    // A Done date after account-today and one after archived_on are not counted.
    $future = dailyStreakFor([...consecutiveDays('2026-09-07', 3), '2026-09-10', '2026-09-09'], accountToday: '2026-09-09');
    $archived = dailyStreakFor(consecutiveDays('2026-09-07', 10), accountToday: '2026-09-20', archivedOn: '2026-09-10');

    expect([$future->current, $future->longest])->toBe([3, 3])
        ->and([$archived->current, $archived->longest])->toBe([4, 4]);
});

test('the daily streak rejects malformed bounds and a last day after account-today', function () {
    expect(fn () => DailyStreak::fromDays([], '2026-09-07', '2026-09-10', '2026/09/10'))->toThrow(InvalidArgumentException::class)
        ->and(fn () => DailyStreak::fromDays([], 'not-a-date', '2026-09-10', '2026-09-10'))->toThrow(InvalidArgumentException::class)
        ->and(fn () => DailyStreak::fromDays([], '2026-09-07', '2026-09-11', '2026-09-10'))->toThrow(InvalidArgumentException::class);
});

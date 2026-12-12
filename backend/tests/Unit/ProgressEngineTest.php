<?php

use App\Modules\Challenges\Domain\Progress\ProgressEngine;
use App\Modules\Challenges\Domain\Progress\TargetTimeline;
use App\Modules\Challenges\Domain\Progress\WeekEvaluation;

/** @param  list<string>  $doneDates */
function evaluateProgressWeek(
    string $weekStart,
    array $doneDates,
    string $accountToday = '2026-09-30',
    string $startDate = '2026-09-01',
    ?string $archivedOn = null,
    array $periods = ['2026-09-01' => 3],
): WeekEvaluation {
    return (new ProgressEngine)->evaluateWeek(
        weekStart: $weekStart,
        startDate: $startDate,
        accountToday: $accountToday,
        archivedOn: $archivedOn,
        timeline: new TargetTimeline($periods),
        doneDates: $doneDates,
    );
}

test('a 3/7 challenge with 2 to 7 Done days in a week returns 2/3 to 7/3', function () {
    $week = ['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20'];

    foreach (range(2, 7) as $count) {
        $evaluation = evaluateProgressWeek('2026-09-14', array_slice($week, 0, $count));

        expect($evaluation->doneDays)->toBe($count)
            ->and($evaluation->targetDays)->toBe(3)
            ->and($evaluation->weekStart)->toBe('2026-09-14')
            ->and($evaluation->weekEnd)->toBe('2026-09-20');
    }
});

test('days before the start date, after account-today and after archived_on do not count', function () {
    $week = ['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20'];

    // Start date Wednesday: Monday and Tuesday are before it.
    expect(evaluateProgressWeek('2026-09-14', $week, startDate: '2026-09-16', periods: ['2026-09-16' => 3])->doneDays)->toBe(5)
        // Account-today Thursday: Friday to Sunday are after it.
        ->and(evaluateProgressWeek('2026-09-14', $week, accountToday: '2026-09-17')->doneDays)->toBe(4)
        // Archived on Tuesday: Wednesday to Sunday are after it.
        ->and(evaluateProgressWeek('2026-09-14', $week, archivedOn: '2026-09-15')->doneDays)->toBe(2)
        // The earliest bound wins when they combine.
        ->and(evaluateProgressWeek('2026-09-14', $week, accountToday: '2026-09-19', startDate: '2026-09-15', archivedOn: '2026-09-18', periods: ['2026-09-15' => 3])->doneDays)->toBe(4);
});

test('only distinct Done days inside the evaluated week count', function () {
    $evaluation = evaluateProgressWeek('2026-09-14', ['2026-09-13', '2026-09-14', '2026-09-14', '2026-09-16', '2026-09-21']);

    expect($evaluation->doneDays)->toBe(2);
});

test('a week not ended and below target is in_progress', function () {
    $evaluation = evaluateProgressWeek('2026-09-21', ['2026-09-21', '2026-09-22'], accountToday: '2026-09-24');

    expect($evaluation->status)->toBe(WeekEvaluation::IN_PROGRESS)
        ->and($evaluation->toArray())->toBe(['done_days' => 2, 'target_days' => 3, 'status' => 'in_progress', 'warm_up' => false]);
});

test('the Sunday of the current week is not ended yet', function () {
    expect(evaluateProgressWeek('2026-09-21', ['2026-09-21'], accountToday: '2026-09-27')->status)->toBe(WeekEvaluation::IN_PROGRESS)
        ->and(evaluateProgressWeek('2026-09-21', ['2026-09-21'], accountToday: '2026-09-28')->status)->toBe(WeekEvaluation::NOT_MET);
});

test('a week reaching its target is met even before it ends', function () {
    $evaluation = evaluateProgressWeek('2026-09-21', ['2026-09-21', '2026-09-22', '2026-09-23'], accountToday: '2026-09-23');

    expect($evaluation->status)->toBe(WeekEvaluation::MET)
        ->and($evaluation->toArray())->toBe(['done_days' => 3, 'target_days' => 3, 'status' => 'met', 'warm_up' => false]);
});

test('an ended week below target is not_met and an ended week above target stays met with every Done day', function () {
    $below = evaluateProgressWeek('2026-09-14', ['2026-09-14', '2026-09-20']);
    $above = evaluateProgressWeek('2026-09-14', ['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17']);

    expect($below->toArray())->toBe(['done_days' => 2, 'target_days' => 3, 'status' => 'not_met', 'warm_up' => false])
        ->and($above->toArray())->toBe(['done_days' => 4, 'target_days' => 3, 'status' => 'met', 'warm_up' => false]);
});

test('each week uses its own target when periods change', function () {
    $periods = ['2026-09-01' => 2, '2026-09-21' => 4];
    $done = ['2026-09-14', '2026-09-15', '2026-09-21', '2026-09-22', '2026-09-23'];

    $older = evaluateProgressWeek('2026-09-14', $done, periods: $periods);
    $newer = evaluateProgressWeek('2026-09-21', $done, periods: $periods);

    expect($older->toArray())->toBe(['done_days' => 2, 'target_days' => 2, 'status' => 'met', 'warm_up' => false])
        ->and($newer->toArray())->toBe(['done_days' => 3, 'target_days' => 4, 'status' => 'not_met', 'warm_up' => false]);
});

test('a week wholly after account-today counts nothing and is in_progress', function () {
    expect(evaluateProgressWeek('2026-10-05', ['2026-10-05'], accountToday: '2026-09-30')->toArray())
        ->toBe(['done_days' => 0, 'target_days' => 3, 'status' => 'in_progress', 'warm_up' => false]);
});

test('the engine rejects a week start that is not a Monday and malformed bounds', function () {
    expect(fn () => evaluateProgressWeek('2026-09-15', []))->toThrow(InvalidArgumentException::class)
        ->and(fn () => evaluateProgressWeek('2026-09-14', [], accountToday: '2026-9-30'))->toThrow(InvalidArgumentException::class)
        ->and(fn () => evaluateProgressWeek('2026-09-14', [], startDate: 'start'))->toThrow(InvalidArgumentException::class)
        ->and(fn () => evaluateProgressWeek('2026-09-14', [], archivedOn: '2026-13-01'))->toThrow(InvalidArgumentException::class);
});

test('the week before counting_from is evaluated as warm_up and keeps its done days and result', function () {
    // Start date Wednesday 2026-09-16: counting_from is Monday 2026-09-21.
    $warmUp = evaluateProgressWeek('2026-09-14', ['2026-09-16', '2026-09-17'], startDate: '2026-09-16', periods: ['2026-09-16' => 3]);
    $met = evaluateProgressWeek('2026-09-14', ['2026-09-16', '2026-09-17', '2026-09-18'], startDate: '2026-09-16', periods: ['2026-09-16' => 3]);
    $first = evaluateProgressWeek('2026-09-21', ['2026-09-21'], startDate: '2026-09-16', periods: ['2026-09-16' => 3]);

    expect($warmUp->warmUp)->toBeTrue()
        ->and($warmUp->toArray())->toBe(['done_days' => 2, 'target_days' => 3, 'status' => 'not_met', 'warm_up' => true])
        ->and($met->toArray())->toBe(['done_days' => 3, 'target_days' => 3, 'status' => 'met', 'warm_up' => true])
        ->and($first->toArray())->toBe(['done_days' => 1, 'target_days' => 3, 'status' => 'not_met', 'warm_up' => false]);
});

test('a running warm-up week stays in_progress with warm_up and a Monday start has no warm-up week', function () {
    $running = evaluateProgressWeek('2026-09-14', ['2026-09-19'], accountToday: '2026-09-19', startDate: '2026-09-19', periods: ['2026-09-19' => 2]);
    $monday = evaluateProgressWeek('2026-09-14', ['2026-09-14'], startDate: '2026-09-14', periods: ['2026-09-14' => 3]);

    expect($running->toArray())->toBe(['done_days' => 1, 'target_days' => 2, 'status' => 'in_progress', 'warm_up' => true])
        ->and($monday->warmUp)->toBeFalse()
        ->and($monday->toArray())->toBe(['done_days' => 1, 'target_days' => 3, 'status' => 'not_met', 'warm_up' => false]);
});

test('the weekly streak rejects malformed bounds', function () {
    $engine = new ProgressEngine;
    $timeline = new TargetTimeline(['2026-09-07' => 3]);

    expect(fn () => $engine->weeklyStreak('2026-09-07', '2026/09/30', null, $timeline, []))->toThrow(InvalidArgumentException::class)
        ->and(fn () => $engine->weeklyStreak('2026-09-07', '2026-09-30', '30-09-2026', $timeline, []))->toThrow(InvalidArgumentException::class)
        ->and(fn () => $engine->weeklyStreak('not-a-date', '2026-09-30', null, $timeline, []))->toThrow(InvalidArgumentException::class);
});

test('the daily streak rejects malformed bounds and never changes the weekly evaluation of the same days', function () {
    $engine = new ProgressEngine;

    expect(fn () => $engine->dailyStreak('2026-09-07', '2026/09/30', null, []))->toThrow(InvalidArgumentException::class)
        ->and(fn () => $engine->dailyStreak('2026-09-07', '2026-09-30', '30-09-2026', []))->toThrow(InvalidArgumentException::class)
        ->and(fn () => $engine->dailyStreak('not-a-date', '2026-09-30', null, []))->toThrow(InvalidArgumentException::class);

    // A 7/7 week with a missed Thursday: the daily streak breaks, the week is 6/7 not_met.
    $done = ['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-11', '2026-09-12', '2026-09-13'];
    $streak = $engine->dailyStreak('2026-09-07', '2026-09-14', null, $done);
    $week = evaluateProgressWeek('2026-09-07', $done, accountToday: '2026-09-14', startDate: '2026-09-07', periods: ['2026-09-07' => 7]);

    expect([$streak->current, $streak->longest])->toBe([3, 3])
        ->and($week->toArray())->toBe(['done_days' => 6, 'target_days' => 7, 'status' => 'not_met', 'warm_up' => false]);
});

/**
 * Done days of whole weeks: each entry is [Monday, number of Done days from that Monday].
 *
 * @param  list<array{0: string, 1: int}>  $weeks
 * @return list<string>
 */
function progressDoneWeeks(array $weeks): array
{
    $dates = [];
    foreach ($weeks as [$monday, $count]) {
        for ($i = 0; $i < $count; $i++) {
            $dates[] = (new DateTimeImmutable($monday))->modify("+{$i} days")->format('Y-m-d');
        }
    }

    return $dates;
}

/** @param  array<string, int>  $periods */
function progressStreaks(array $periods, array $doneDates, string $accountToday, string $startDate = '2026-09-07', ?string $archivedOn = null): array
{
    return (new ProgressEngine)->streaks(
        startDate: $startDate,
        accountToday: $accountToday,
        archivedOn: $archivedOn,
        timeline: new TargetTimeline($periods),
        doneDates: $doneDates,
    );
}

test('a change within 1 to 6/7 continues the weekly streak and judges each week by its own target', function () {
    // 2/7 for 09-07 and 09-14, 5/7 from 09-21. Account-today Sunday 2026-10-04.
    $done = progressDoneWeeks([['2026-09-07', 2], ['2026-09-14', 3], ['2026-09-21', 5], ['2026-09-28', 5]]);
    $streaks = progressStreaks(['2026-09-07' => 2, '2026-09-21' => 5], $done, '2026-10-04');

    expect($streaks)->toBe(['unit' => 'week', 'current' => 4, 'longest' => ['week' => 4, 'day' => null], 'final_week_status' => null]);

    // Three Done days met 2/7 in 09-14, but the same three miss 5/7 from 09-21: the old week keeps its result.
    $missed = progressDoneWeeks([['2026-09-07', 2], ['2026-09-14', 3], ['2026-09-21', 3], ['2026-09-28', 5]]);
    expect(progressStreaks(['2026-09-07' => 2, '2026-09-21' => 5], $missed, '2026-10-04'))
        ->toBe(['unit' => 'week', 'current' => 1, 'longest' => ['week' => 2, 'day' => null], 'final_week_status' => null]);
});

test('a switch from 1 to 6/7 to 7/7 starts the daily streak at 0 on the effective Monday with no warm-up', function () {
    // 3/7 met 09-07 and 09-14 (two weeks), 7/7 from Monday 09-21. Account-today Monday 09-21, not Done yet.
    $done = progressDoneWeeks([['2026-09-07', 7], ['2026-09-14', 7]]);
    $streaks = progressStreaks(['2026-09-07' => 3, '2026-09-21' => 7], $done, '2026-09-21');

    expect($streaks)->toBe(['unit' => 'day', 'current' => 0, 'longest' => ['week' => 2, 'day' => 0], 'final_week_status' => null]);

    // Fourteen earlier Done days never join the new daily run: three Done days from the switch count three.
    $later = progressStreaks(['2026-09-07' => 3, '2026-09-21' => 7], [...$done, '2026-09-21', '2026-09-22', '2026-09-23'], '2026-09-23');
    expect($later)->toBe(['unit' => 'day', 'current' => 3, 'longest' => ['week' => 2, 'day' => 3], 'final_week_status' => null]);
});

test('a switch from 7/7 back to 1 to 6/7 starts at 0 and never joins the older weekly run', function () {
    // 4/7 met 09-07 and 09-14, 7/7 for 09-21, 4/7 again from 09-28. Account-today Wednesday 09-30.
    $done = progressDoneWeeks([['2026-09-07', 4], ['2026-09-14', 4], ['2026-09-21', 7], ['2026-09-28', 2]]);
    $streaks = progressStreaks(['2026-09-07' => 4, '2026-09-21' => 7, '2026-09-28' => 4], $done, '2026-09-30');

    expect($streaks)->toBe(['unit' => 'week', 'current' => 0, 'longest' => ['week' => 2, 'day' => 7], 'final_week_status' => null]);

    // Once the new week is met it counts one week, not three: records stay per unit and are never added.
    $met = progressDoneWeeks([['2026-09-07', 4], ['2026-09-14', 4], ['2026-09-21', 7], ['2026-09-28', 4]]);
    expect(progressStreaks(['2026-09-07' => 4, '2026-09-21' => 7, '2026-09-28' => 4], $met, '2026-10-01'))
        ->toBe(['unit' => 'week', 'current' => 1, 'longest' => ['week' => 2, 'day' => 7], 'final_week_status' => null]);
});

test('the longest streak of a unit is the best over every segment of that unit', function () {
    // Week segment of 1 met week, day segment, week segment of 3 met weeks (current), all 2/7 or 7/7.
    $done = progressDoneWeeks([
        ['2026-09-07', 2], ['2026-09-14', 0], ['2026-09-21', 7], ['2026-09-28', 2], ['2026-10-05', 2], ['2026-10-12', 2],
    ]);
    $streaks = progressStreaks(['2026-09-07' => 2, '2026-09-21' => 7, '2026-09-28' => 2], $done, '2026-10-18');

    expect($streaks)->toBe(['unit' => 'week', 'current' => 3, 'longest' => ['week' => 3, 'day' => 7], 'final_week_status' => null]);
});

test('streaks before counting_from are zero in the current unit and an archive date bounds the history', function () {
    // Start Wednesday 2026-09-09, counting from Monday 09-14; account-today in the warm-up week.
    expect(progressStreaks(['2026-09-09' => 7], ['2026-09-09', '2026-09-10'], '2026-09-11', '2026-09-09'))
        ->toBe(['unit' => 'day', 'current' => 0, 'longest' => ['week' => null, 'day' => 0], 'final_week_status' => null]);

    // Archived Wednesday 09-23 inside a 7/7 week: days after it never count.
    $done = progressDoneWeeks([['2026-09-14', 3], ['2026-09-21', 7]]);
    expect(progressStreaks(['2026-09-14' => 3, '2026-09-21' => 7], $done, '2026-10-04', '2026-09-14', '2026-09-23'))
        ->toBe(['unit' => 'day', 'current' => 3, 'longest' => ['week' => 1, 'day' => 3], 'final_week_status' => null]);
});

test('streaks reject malformed bounds', function () {
    expect(fn () => progressStreaks(['2026-09-07' => 3], [], '2026/09/21'))->toThrow(InvalidArgumentException::class)
        ->and(fn () => progressStreaks(['2026-09-07' => 3], [], '2026-09-21', '2026-09-07', '21-09-2026'))->toThrow(InvalidArgumentException::class);
});

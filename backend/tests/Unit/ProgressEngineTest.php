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

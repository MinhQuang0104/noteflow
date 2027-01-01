<?php

use App\Modules\Challenges\Domain\Progress\ProgressEngine;
use App\Modules\Challenges\Domain\Progress\StreakAnchor;
use App\Modules\Challenges\Domain\Progress\TargetTimeline;

test('a Monday start date counts at once and has no warm-up week', function () {
    expect(StreakAnchor::countingFrom('2026-09-14'))->toBe('2026-09-14')
        ->and(StreakAnchor::hasWarmUpWeek('2026-09-14'))->toBeFalse()
        ->and(StreakAnchor::isWarmUpWeek('2026-09-14', '2026-09-14'))->toBeFalse();
});

test('a start date from Tuesday to Sunday counts from the next Monday', function () {
    foreach ([
        '2026-09-15' => '2026-09-21', // Tuesday
        '2026-09-16' => '2026-09-21', // Wednesday
        '2026-09-17' => '2026-09-21', // Thursday
        '2026-09-18' => '2026-09-21', // Friday
        '2026-09-19' => '2026-09-21', // Saturday
        '2026-09-20' => '2026-09-21', // Sunday: the warm-up week is that one day
    ] as $startDate => $countingFrom) {
        expect(StreakAnchor::countingFrom($startDate))->toBe($countingFrom)
            ->and(StreakAnchor::hasWarmUpWeek($startDate))->toBeTrue()
            ->and(StreakAnchor::isWarmUpWeek('2026-09-14', $startDate))->toBeTrue()
            ->and(StreakAnchor::isWarmUpWeek('2026-09-21', $startDate))->toBeFalse();
    }
});

test('the next Monday crosses a month and a year boundary', function () {
    // Wednesday 2026-09-30 -> Monday 2026-10-05.
    expect(StreakAnchor::countingFrom('2026-09-30'))->toBe('2026-10-05')
        // Thursday 2026-12-31 -> Monday 2027-01-04.
        ->and(StreakAnchor::countingFrom('2026-12-31'))->toBe('2027-01-04')
        // Sunday 2027-01-03 -> Monday 2027-01-04; its warm-up week starts in the old year.
        ->and(StreakAnchor::countingFrom('2027-01-03'))->toBe('2027-01-04')
        ->and(StreakAnchor::isWarmUpWeek('2026-12-28', '2027-01-03'))->toBeTrue()
        // Leap day Monday 2028-02-28 counts at once; Tuesday 2028-02-29 counts from 2028-03-06.
        ->and(StreakAnchor::countingFrom('2028-02-28'))->toBe('2028-02-28')
        ->and(StreakAnchor::countingFrom('2028-02-29'))->toBe('2028-03-06');
});

test('only the week containing a mid-week start date is the warm-up week', function () {
    $startDate = '2026-09-16';

    // A week wholly before the start date is no warm-up week; nor is any week from counting_from on.
    expect(StreakAnchor::isWarmUpWeek('2026-09-07', $startDate))->toBeFalse()
        ->and(StreakAnchor::isWarmUpWeek('2026-09-14', $startDate))->toBeTrue()
        ->and(StreakAnchor::isWarmUpWeek('2026-09-21', $startDate))->toBeFalse()
        ->and(StreakAnchor::isWarmUpWeek('2026-10-26', $startDate))->toBeFalse();
});

test('warm-up is active from the start date until the day before counting_from', function () {
    expect(StreakAnchor::isWarmUpActive('2026-09-16', '2026-09-16'))->toBeTrue()
        ->and(StreakAnchor::isWarmUpActive('2026-09-16', '2026-09-20'))->toBeTrue()
        ->and(StreakAnchor::isWarmUpActive('2026-09-16', '2026-09-21'))->toBeFalse()
        ->and(StreakAnchor::isWarmUpActive('2026-09-16', '2026-10-01'))->toBeFalse()
        // A Monday start is never in warm-up.
        ->and(StreakAnchor::isWarmUpActive('2026-09-14', '2026-09-14'))->toBeFalse();
});

test('the anchor is the same for 1–6/7 and 7/7 targets and never moves with a target change', function () {
    $engine = new ProgressEngine;
    $evaluate = fn (string $weekStart, array $periods) => $engine->evaluateWeek(
        weekStart: $weekStart,
        startDate: '2026-09-17',
        accountToday: '2026-10-01',
        archivedOn: null,
        timeline: new TargetTimeline($periods),
        doneDates: ['2026-09-17', '2026-09-18', '2026-09-21'],
    );

    foreach ([1, 3, 6, 7] as $target) {
        expect($evaluate('2026-09-14', ['2026-09-17' => $target])->warmUp)->toBeTrue()
            ->and($evaluate('2026-09-21', ['2026-09-17' => $target])->warmUp)->toBeFalse();
    }
    // A later target change (Story 3.5) adds no new warm-up week.
    $changed = ['2026-09-17' => 3, '2026-09-30' => 7];
    expect($evaluate('2026-09-14', $changed)->warmUp)->toBeTrue()
        ->and($evaluate('2026-09-28', $changed)->warmUp)->toBeFalse()
        ->and(StreakAnchor::countingFrom('2026-09-17'))->toBe('2026-09-21');
});

test('the anchor rejects a malformed start date or week start', function () {
    expect(fn () => StreakAnchor::countingFrom('2026-9-16'))->toThrow(InvalidArgumentException::class)
        ->and(fn () => StreakAnchor::countingFrom('2026-02-30'))->toThrow(InvalidArgumentException::class)
        ->and(fn () => StreakAnchor::isWarmUpWeek('2026-09-15', '2026-09-16'))->toThrow(InvalidArgumentException::class)
        ->and(fn () => StreakAnchor::isWarmUpActive('2026-09-16', 'today'))->toThrow(InvalidArgumentException::class);
});

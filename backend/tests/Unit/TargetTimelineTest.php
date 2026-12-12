<?php

use App\Modules\Challenges\Domain\Progress\TargetTimeline;

test('the initial period applies from the start date, including the start week that began before it', function () {
    // Start date Wednesday 2026-09-16; its week starts Monday 2026-09-14.
    $timeline = new TargetTimeline(['2026-09-16' => 3]);

    expect($timeline->targetForWeek('2026-09-14'))->toBe(3)
        ->and($timeline->targetForWeek('2026-09-21'))->toBe(3)
        ->and($timeline->targetForWeek('2027-01-04'))->toBe(3);
});

test('a week uses the latest period effective on or before its Monday', function () {
    $timeline = new TargetTimeline(['2026-09-01' => 2, '2026-09-21' => 4, '2026-10-05' => 6]);

    expect($timeline->targetForWeek('2026-09-14'))->toBe(2)
        ->and($timeline->targetForWeek('2026-09-21'))->toBe(4)
        ->and($timeline->targetForWeek('2026-09-28'))->toBe(4)
        ->and($timeline->targetForWeek('2026-10-05'))->toBe(6)
        ->and($timeline->targetForWeek('2026-10-12'))->toBe(6);
});

test('a period effective next Monday does not apply to the current week', function () {
    $timeline = new TargetTimeline(['2026-09-01' => 5, '2026-09-28' => 1]);

    expect($timeline->targetForWeek('2026-09-21'))->toBe(5)
        ->and($timeline->targetForWeek('2026-09-28'))->toBe(1);
});

test('a later period never reinterprets an older week whatever the input order', function () {
    $timeline = new TargetTimeline(['2026-10-05' => 7, '2026-09-01' => 3, '2026-09-21' => 1]);

    expect($timeline->targetForWeek('2026-08-31'))->toBe(3)
        ->and($timeline->targetForWeek('2026-09-14'))->toBe(3)
        ->and($timeline->targetForWeek('2026-09-21'))->toBe(1)
        ->and($timeline->targetForWeek('2026-10-05'))->toBe(7);
});

test('a period starting mid-week takes effect from the following Monday', function () {
    $timeline = new TargetTimeline(['2026-09-01' => 2, '2026-09-23' => 5]);

    expect($timeline->targetForWeek('2026-09-21'))->toBe(2)
        ->and($timeline->targetForWeek('2026-09-28'))->toBe(5);
});

test('a challenge without stored periods keeps the previous default target of one', function () {
    expect((new TargetTimeline([]))->targetForWeek('2026-09-21'))->toBe(1);
});

test('the timeline rejects a target outside 1 to 7, a malformed date and a week start that is not a Monday', function () {
    expect(fn () => new TargetTimeline(['2026-09-01' => 0]))->toThrow(InvalidArgumentException::class)
        ->and(fn () => new TargetTimeline(['2026-09-01' => 8]))->toThrow(InvalidArgumentException::class)
        ->and(fn () => new TargetTimeline(['2026-02-30' => 3]))->toThrow(InvalidArgumentException::class)
        ->and(fn () => (new TargetTimeline(['2026-09-01' => 3]))->targetForWeek('2026-09-22'))->toThrow(InvalidArgumentException::class);
});

test('the target on a date is the target in effect for its week, never a pending period', function () {
    // Account-today Thursday 2026-09-24; a pending period starts Monday 2026-09-28.
    $timeline = new TargetTimeline(['2026-09-16' => 3, '2026-09-28' => 7]);

    expect($timeline->targetOn('2026-09-24'))->toBe(3)
        ->and($timeline->targetOn('2026-09-27'))->toBe(3)
        ->and($timeline->targetOn('2026-09-28'))->toBe(7)
        ->and($timeline->targetOn('2026-09-16'))->toBe(3);
});

test('the pending target is the period effective after account-today and none once it takes effect', function () {
    $timeline = new TargetTimeline(['2026-09-16' => 3, '2026-09-28' => 5]);

    expect($timeline->pendingAfter('2026-09-24'))->toBe(['target_days' => 5, 'effective_from' => '2026-09-28'])
        ->and($timeline->pendingAfter('2026-09-27'))->toBe(['target_days' => 5, 'effective_from' => '2026-09-28'])
        ->and($timeline->pendingAfter('2026-09-28'))->toBeNull()
        ->and((new TargetTimeline(['2026-09-16' => 3]))->pendingAfter('2026-09-24'))->toBeNull()
        ->and(fn () => $timeline->pendingAfter('24/09/2026'))->toThrow(InvalidArgumentException::class);
});

test('a pending target takes effect on the Monday after account-today, a week later on a Monday', function () {
    expect(TargetTimeline::nextMondayAfter('2026-09-24'))->toBe('2026-09-28')
        ->and(TargetTimeline::nextMondayAfter('2026-09-27'))->toBe('2026-09-28')
        ->and(TargetTimeline::nextMondayAfter('2026-09-21'))->toBe('2026-09-28')
        ->and(TargetTimeline::nextMondayAfter('2026-12-31'))->toBe('2027-01-04')
        ->and(TargetTimeline::mondayOf('2026-09-27'))->toBe('2026-09-21')
        ->and(fn () => TargetTimeline::mondayOf('2026-02-30'))->toThrow(InvalidArgumentException::class);
});

test('a 7/7 week counts in days and a 1 to 6/7 week counts in weeks', function () {
    $timeline = new TargetTimeline(['2026-09-14' => 6, '2026-09-21' => 7, '2026-09-28' => 1]);

    expect($timeline->unitForWeek('2026-09-14'))->toBe(TargetTimeline::UNIT_WEEK)
        ->and($timeline->unitForWeek('2026-09-21'))->toBe(TargetTimeline::UNIT_DAY)
        ->and($timeline->unitForWeek('2026-09-28'))->toBe(TargetTimeline::UNIT_WEEK);
});

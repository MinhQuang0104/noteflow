<?php

use App\Modules\Challenges\Domain\ChallengeDayWindow;

test('the start date, account-today and the days between are inside the window', function () {
    $window = new ChallengeDayWindow('2026-09-19', '2026-09-21');

    foreach (['2026-09-19', '2026-09-20', '2026-09-21'] as $date) {
        expect($window->contains($date))->toBeTrue()
            ->and($window->reasonFor($date))->toBeNull();
    }
});

test('a day before the start date is before_start and a day after account-today is future', function () {
    $window = new ChallengeDayWindow('2026-09-19', '2026-09-21');

    expect($window->contains('2026-09-18'))->toBeFalse()
        ->and($window->reasonFor('2026-09-18'))->toBe(ChallengeDayWindow::BEFORE_START)
        ->and($window->reasonFor('2025-12-31'))->toBe(ChallengeDayWindow::BEFORE_START)
        ->and($window->contains('2026-09-22'))->toBeFalse()
        ->and($window->reasonFor('2026-09-22'))->toBe(ChallengeDayWindow::FUTURE)
        ->and($window->reasonFor('2027-01-01'))->toBe(ChallengeDayWindow::FUTURE);
});

test('an archive date closes the window after it, ahead of the future reason', function () {
    $window = new ChallengeDayWindow('2026-09-10', '2026-09-21', '2026-09-15');

    expect($window->contains('2026-09-15'))->toBeTrue()
        ->and($window->contains('2026-09-16'))->toBeFalse()
        ->and($window->reasonFor('2026-09-16'))->toBe(ChallengeDayWindow::AFTER_ARCHIVE)
        ->and($window->reasonFor('2026-09-22'))->toBe(ChallengeDayWindow::AFTER_ARCHIVE)
        ->and($window->reasonFor('2026-09-09'))->toBe(ChallengeDayWindow::BEFORE_START);
});

test('a start date equal to account-today accepts only that day', function () {
    $window = new ChallengeDayWindow('2026-09-21', '2026-09-21');

    expect($window->contains('2026-09-21'))->toBeTrue()
        ->and($window->reasonFor('2026-09-20'))->toBe(ChallengeDayWindow::BEFORE_START)
        ->and($window->reasonFor('2026-09-22'))->toBe(ChallengeDayWindow::FUTURE);
});

test('malformed or impossible dates are never inside the window', function () {
    $window = new ChallengeDayWindow('2026-01-01', '2026-12-31');

    foreach (['2026-02-30', '2026-13-01', '2026-1-5', '2026-09-21 ', ' 2026-09-21', "2026-09-21\n", "2026-09-21\0", '20260921', 'today', ''] as $date) {
        expect(ChallengeDayWindow::isCalendarDate($date))->toBeFalse()
            ->and($window->contains($date))->toBeFalse();
    }
    expect(ChallengeDayWindow::isCalendarDate('2024-02-29'))->toBeTrue()
        ->and(ChallengeDayWindow::isCalendarDate('2026-02-29'))->toBeFalse();
});

test('Story 7.15 AC-1: year 0000 is not a calendar date and year 0001 is', function () {
    expect(ChallengeDayWindow::isCalendarDate('0000-01-03'))->toBeFalse()
        ->and(ChallengeDayWindow::isCalendarDate('0000-12-31'))->toBeFalse()
        ->and(ChallengeDayWindow::isCalendarDate('0001-01-01'))->toBeTrue();
});

<?php

namespace App\Modules\Challenges\Domain\Progress;

use App\Modules\Challenges\Domain\ChallengeDayWindow;
use DateTimeImmutable;
use InvalidArgumentException;

/**
 * The day streaks start counting (FR-016). It derives from the start date only: the start
 * date itself when it is a Monday, otherwise the next Monday. A mid-week start makes its
 * Monday-to-Sunday week the warm-up week, whose Done days are kept and shown but never add
 * to or break a streak. The anchor is the same for every target and never moves when a
 * target changes. Pure: account-today is passed in. Dates are Y-m-d strings, so lexical
 * comparison is calendar order.
 */
final class StreakAnchor
{
    public static function countingFrom(string $startDate): string
    {
        $start = self::date($startDate);
        if ($start->format('N') === '1') {
            return $startDate;
        }

        return $start->modify('next monday')->format('Y-m-d');
    }

    /** A start date from Tuesday to Sunday has a warm-up week; a Monday start counts at once. */
    public static function hasWarmUpWeek(string $startDate): bool
    {
        return self::countingFrom($startDate) !== $startDate;
    }

    /** Only the week containing a mid-week start date is the warm-up week. */
    public static function isWarmUpWeek(string $weekStart, string $startDate): bool
    {
        TargetTimeline::assertMonday($weekStart);
        $countingFrom = self::countingFrom($startDate);
        if ($countingFrom === $startDate) {
            return false;
        }

        return $weekStart === self::date($countingFrom)->modify('-7 days')->format('Y-m-d');
    }

    /** Warm-up is active while account-today is before counting_from in a challenge that has one. */
    public static function isWarmUpActive(string $startDate, string $accountToday): bool
    {
        self::date($accountToday);

        return self::hasWarmUpWeek($startDate) && $accountToday < self::countingFrom($startDate);
    }

    private static function date(string $date): DateTimeImmutable
    {
        if (! ChallengeDayWindow::isCalendarDate($date)) {
            throw new InvalidArgumentException('Streak anchor dates must be Y-m-d dates.');
        }

        return new DateTimeImmutable($date);
    }
}

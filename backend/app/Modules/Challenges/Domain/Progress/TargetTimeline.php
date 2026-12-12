<?php

namespace App\Modules\Challenges\Domain\Progress;

use App\Modules\Challenges\Domain\ChallengeDayWindow;
use DateTimeImmutable;
use InvalidArgumentException;

/**
 * The target periods of one challenge as a timeline of Monday-to-Sunday weeks (AD-13).
 * A week is evaluated with the latest period effective on or before its Monday, so a
 * later period never reinterprets an older week; the initial period (effective on the
 * start date) also covers the start week that began before it. A period effective after
 * account-today is the one pending target (Story 3.5): it always starts on a Monday, so it
 * never changes the week in effect. A target of 7/7 counts in days, 1–6/7 in weeks.
 * Dates are Y-m-d strings.
 */
final readonly class TargetTimeline
{
    /** A challenge without stored periods keeps the default the projection always used. */
    public const DEFAULT_TARGET_DAYS = 1;

    public const UNIT_WEEK = 'week';

    public const UNIT_DAY = 'day';

    /** @var array<string, int> effective_from => target_days, ascending */
    private array $periods;

    /** @param  array<string, int>  $periods  effective_from => target_days */
    public function __construct(array $periods)
    {
        foreach ($periods as $effectiveFrom => $targetDays) {
            if (! ChallengeDayWindow::isCalendarDate((string) $effectiveFrom)) {
                throw new InvalidArgumentException('A target period must start on a Y-m-d date.');
            }
            if ($targetDays < 1 || $targetDays > 7) {
                throw new InvalidArgumentException('A target period must have 1 to 7 target days.');
            }
        }
        ksort($periods, SORT_STRING);
        $this->periods = $periods;
    }

    /**
     * Builds the timeline from stored period rows of one challenge.
     *
     * @param  iterable<object{effective_from: mixed, target_days: mixed}>  $rows
     */
    public static function fromRows(iterable $rows): self
    {
        $periods = [];
        foreach ($rows as $row) {
            $periods[(string) $row->effective_from] = (int) $row->target_days;
        }

        return new self($periods);
    }

    public function targetForWeek(string $weekStart): int
    {
        self::assertMonday($weekStart);
        if ($this->periods === []) {
            return self::DEFAULT_TARGET_DAYS;
        }

        $target = null;
        foreach ($this->periods as $effectiveFrom => $targetDays) {
            if ((string) $effectiveFrom > $weekStart) {
                break;
            }
            $target = $targetDays;
        }

        // No period starts by this Monday: the start week, covered by the initial period.
        return $target ?? $this->periods[array_key_first($this->periods)];
    }

    /** The target in effect for the Monday-to-Sunday week containing the date. */
    public function targetOn(string $date): int
    {
        return $this->targetForWeek(self::mondayOf($date));
    }

    /** @return self::UNIT_WEEK|self::UNIT_DAY */
    public function unitForWeek(string $weekStart): string
    {
        return $this->targetForWeek($weekStart) === 7 ? self::UNIT_DAY : self::UNIT_WEEK;
    }

    /**
     * The pending target: the earliest period effective after account-today, or null.
     *
     * @return array{target_days: int, effective_from: string}|null
     */
    public function pendingAfter(string $accountToday): ?array
    {
        if (! ChallengeDayWindow::isCalendarDate($accountToday)) {
            throw new InvalidArgumentException('Account-today must be a Y-m-d date.');
        }
        foreach ($this->periods as $effectiveFrom => $targetDays) {
            if ((string) $effectiveFrom > $accountToday) {
                return ['target_days' => $targetDays, 'effective_from' => (string) $effectiveFrom];
            }
        }

        return null;
    }

    /** The Monday of the week containing the date. */
    public static function mondayOf(string $date): string
    {
        if (! ChallengeDayWindow::isCalendarDate($date)) {
            throw new InvalidArgumentException('A date must be a Y-m-d date.');
        }
        $day = new DateTimeImmutable($date);

        return $day->modify('-'.((int) $day->format('N') - 1).' days')->format('Y-m-d');
    }

    /** The first Monday strictly after the date: a pending target takes effect then. */
    public static function nextMondayAfter(string $date): string
    {
        return (new DateTimeImmutable(self::mondayOf($date)))->modify('+7 days')->format('Y-m-d');
    }

    public static function assertMonday(string $weekStart): void
    {
        if (! ChallengeDayWindow::isCalendarDate($weekStart) || (new DateTimeImmutable($weekStart))->format('N') !== '1') {
            throw new InvalidArgumentException('A week must start on a Monday Y-m-d date.');
        }
    }
}

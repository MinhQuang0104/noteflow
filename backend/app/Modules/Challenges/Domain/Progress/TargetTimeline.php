<?php

namespace App\Modules\Challenges\Domain\Progress;

use App\Modules\Challenges\Domain\ChallengeDayWindow;
use DateTimeImmutable;
use InvalidArgumentException;

/**
 * The target periods of one challenge as a timeline of Monday-to-Sunday weeks (AD-13).
 * A week is evaluated with the latest period effective on or before its Monday, so a
 * later period never reinterprets an older week; the initial period (effective on the
 * start date) also covers the start week that began before it. Dates are Y-m-d strings.
 */
final readonly class TargetTimeline
{
    /** A challenge without stored periods keeps the default the projection always used. */
    public const DEFAULT_TARGET_DAYS = 1;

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

    public static function assertMonday(string $weekStart): void
    {
        if (! ChallengeDayWindow::isCalendarDate($weekStart) || (new DateTimeImmutable($weekStart))->format('N') !== '1') {
            throw new InvalidArgumentException('A week must start on a Monday Y-m-d date.');
        }
    }
}

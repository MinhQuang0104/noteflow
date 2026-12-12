<?php

namespace App\Modules\Challenges\Domain\Progress;

use DateTimeImmutable;
use InvalidArgumentException;

/**
 * The weekly streak of a 1–6/7 target (FR-017, FR-019), in weeks. It is a projection of
 * evaluated weeks (AD-3) and never stored: each met week adds exactly one week however many
 * days above the target were Done, the current week adds once met and never breaks while it
 * is in progress, an ended week below its target resets the current streak to zero, and
 * weeks before counting_from (including the warm-up week) neither add nor break. The longest
 * streak is the longest run over the whole history.
 */
final readonly class WeeklyStreak
{
    public function __construct(
        public int $current,
        public int $longest,
    ) {}

    /**
     * @param  iterable<WeekEvaluation>  $weeks  consecutive weeks in calendar order; only the last may be in progress
     */
    public static function fromWeeks(iterable $weeks, string $countingFrom): self
    {
        $run = 0;
        $longest = 0;
        $previous = null;
        $inProgressSeen = false;
        foreach ($weeks as $week) {
            if ($previous !== null && $week->weekStart !== self::nextMonday($previous)) {
                throw new InvalidArgumentException('Weeks of a streak must be consecutive and in calendar order.');
            }
            if ($inProgressSeen) {
                throw new InvalidArgumentException('Only the last week of a streak may be in progress.');
            }
            $previous = $week->weekStart;

            if ($week->warmUp || $week->weekStart < $countingFrom) {
                continue;
            }

            if ($week->status === WeekEvaluation::MET) {
                $run++;
                $longest = max($longest, $run);
            } elseif ($week->status === WeekEvaluation::NOT_MET) {
                $run = 0;
            } else {
                $inProgressSeen = true;
            }
        }

        return new self($run, $longest);
    }

    private static function nextMonday(string $weekStart): string
    {
        return (new DateTimeImmutable($weekStart))->modify('+7 days')->format('Y-m-d');
    }
}

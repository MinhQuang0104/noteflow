<?php

namespace App\Modules\Challenges\Domain\Progress;

use App\Modules\Challenges\Domain\ChallengeDayWindow;
use DateTimeImmutable;
use InvalidArgumentException;

/**
 * The daily streak of a 7/7 target (FR-018, FR-019), in days. It is a projection of Done
 * days (AD-3) and never stored: each Done day from counting_from adds one day, with no reset
 * at a week boundary; today adds once Done and, while it is not Done, keeps the streak up to
 * yesterday; a fully ended day without Done resets the current streak to zero; days before
 * counting_from (including the warm-up week) neither add nor break. The longest streak is the
 * longest run over the whole history.
 */
final readonly class DailyStreak
{
    public function __construct(
        public int $current,
        public int $longest,
    ) {}

    /**
     * Walks every day from counting_from to the last counted day. A day before account-today
     * has ended; only the last counted day may be account-today itself.
     *
     * @param  iterable<string>  $doneDates  local dates whose stored state is Done
     */
    public static function fromDays(iterable $doneDates, string $countingFrom, string $lastDay, string $accountToday): self
    {
        foreach ([$countingFrom, $lastDay, $accountToday] as $date) {
            if (! ChallengeDayWindow::isCalendarDate($date)) {
                throw new InvalidArgumentException('Daily streak bounds must be Y-m-d dates.');
            }
        }
        if ($lastDay > $accountToday) {
            throw new InvalidArgumentException('A daily streak cannot count a day after account-today.');
        }
        if ($lastDay < $countingFrom) {
            return new self(0, 0);
        }

        $done = [];
        foreach ($doneDates as $date) {
            if ($date >= $countingFrom && $date <= $lastDay) {
                $done[$date] = true;
            }
        }

        $run = 0;
        $longest = 0;
        $last = new DateTimeImmutable($lastDay);
        for ($day = new DateTimeImmutable($countingFrom); $day <= $last; $day = $day->modify('+1 day')) {
            $date = $day->format('Y-m-d');
            if (isset($done[$date])) {
                $run++;
                $longest = max($longest, $run);
            } elseif ($date < $accountToday) {
                $run = 0;
            }
        }

        return new self($run, $longest);
    }
}

<?php

namespace App\Modules\Challenges\Domain\Progress;

use App\Modules\Challenges\Domain\ChallengeDayWindow;
use DateTimeImmutable;
use InvalidArgumentException;

/**
 * The one progress engine (AD-3): weekly results derive only from persisted facts (start
 * date, archived_on, target periods and Done days), never from a stored count. Pure: no
 * database, clock or framework; account-today is passed in. Dates are Y-m-d strings, so
 * lexical comparison is calendar order.
 */
final readonly class ProgressEngine
{
    /**
     * Counts distinct Done days of the week from the start date up to the earliest of the
     * week end, account-today and archived_on. A week is met once the count reaches its
     * target, even before it ends; otherwise it is not_met once its Sunday is before
     * account-today, and in_progress until then. The week containing a mid-week start date
     * is marked warm_up (StreakAnchor); its Done days and status are kept as they are.
     *
     * @param  iterable<string>  $doneDates  local dates whose stored state is Done
     */
    public function evaluateWeek(
        string $weekStart,
        string $startDate,
        string $accountToday,
        ?string $archivedOn,
        TargetTimeline $timeline,
        iterable $doneDates,
    ): WeekEvaluation {
        TargetTimeline::assertMonday($weekStart);
        foreach ([$startDate, $accountToday, ...($archivedOn !== null ? [$archivedOn] : [])] as $date) {
            if (! ChallengeDayWindow::isCalendarDate($date)) {
                throw new InvalidArgumentException('Progress bounds must be Y-m-d dates.');
            }
        }

        $weekEnd = (new DateTimeImmutable($weekStart))->modify('+6 days')->format('Y-m-d');
        $firstCounted = max($weekStart, $startDate);
        $lastCounted = min($weekEnd, $accountToday, $archivedOn ?? $weekEnd);

        $counted = [];
        foreach ($doneDates as $date) {
            if ($date >= $firstCounted && $date <= $lastCounted) {
                $counted[$date] = true;
            }
        }
        $doneDays = count($counted);
        $targetDays = $timeline->targetForWeek($weekStart);

        $status = match (true) {
            $doneDays >= $targetDays => WeekEvaluation::MET,
            $weekEnd < $accountToday => WeekEvaluation::NOT_MET,
            default => WeekEvaluation::IN_PROGRESS,
        };

        return new WeekEvaluation(
            $weekStart,
            $weekEnd,
            $doneDays,
            $targetDays,
            $status,
            StreakAnchor::isWarmUpWeek($weekStart, $startDate),
        );
    }
}

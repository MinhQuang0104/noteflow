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

    /**
     * The weekly streak from counting_from to the week of the last counted day (account-today,
     * or archived_on when earlier), each week evaluated with the target in effect for it.
     * Recalculated from facts on every call, so a backfill or undo in any week changes it.
     *
     * @param  iterable<string>  $doneDates  local dates whose stored state is Done
     */
    public function weeklyStreak(
        string $startDate,
        string $accountToday,
        ?string $archivedOn,
        TargetTimeline $timeline,
        iterable $doneDates,
    ): WeeklyStreak {
        $countingFrom = StreakAnchor::countingFrom($startDate);
        if (! ChallengeDayWindow::isCalendarDate($accountToday)
            || ($archivedOn !== null && ! ChallengeDayWindow::isCalendarDate($archivedOn))) {
            throw new InvalidArgumentException('Progress bounds must be Y-m-d dates.');
        }
        $lastDay = min($accountToday, $archivedOn ?? $accountToday);
        if ($lastDay < $countingFrom) {
            return new WeeklyStreak(0, 0);
        }

        $done = [];
        foreach ($doneDates as $date) {
            $done[] = $date;
        }
        $last = new DateTimeImmutable($lastDay);
        $lastWeekStart = $last->modify('-'.((int) $last->format('N') - 1).' days')->format('Y-m-d');

        $weeks = [];
        for ($week = $countingFrom; $week <= $lastWeekStart; $week = (new DateTimeImmutable($week))->modify('+7 days')->format('Y-m-d')) {
            $weeks[] = $this->evaluateWeek($week, $startDate, $accountToday, $archivedOn, $timeline, $done);
        }

        return WeeklyStreak::fromWeeks($weeks, $countingFrom);
    }

    /**
     * The daily streak from counting_from to the last counted day (account-today, or
     * archived_on when earlier), ignoring week boundaries. Recalculated from facts on every
     * call, so a backfill or undo of any day changes it. The weekly evaluation of the same
     * days is unaffected.
     *
     * @param  iterable<string>  $doneDates  local dates whose stored state is Done
     */
    public function dailyStreak(
        string $startDate,
        string $accountToday,
        ?string $archivedOn,
        iterable $doneDates,
    ): DailyStreak {
        $countingFrom = StreakAnchor::countingFrom($startDate);
        if (! ChallengeDayWindow::isCalendarDate($accountToday)
            || ($archivedOn !== null && ! ChallengeDayWindow::isCalendarDate($archivedOn))) {
            throw new InvalidArgumentException('Progress bounds must be Y-m-d dates.');
        }

        return DailyStreak::fromDays($doneDates, $countingFrom, min($accountToday, $archivedOn ?? $accountToday), $accountToday);
    }
}

<?php

namespace App\Modules\Challenges\Domain\Progress;

use App\Modules\Challenges\Domain\ChallengeDayWindow;
use DateTimeImmutable;
use InvalidArgumentException;

/**
 * The one progress engine (AD-3): weekly results derive only from persisted facts (start
 * date, archived_on, target periods and Done days), never from a stored count. Pure: no
 * database, clock or framework; account-today is passed in. Dates are Y-m-d strings, so
 * lexical comparison is calendar order. An archived challenge is evaluated as of archived_on
 * (FR-042): its weeks and streaks never change as account-today moves on after the archive
 * date, only when its facts change.
 */
final readonly class ProgressEngine
{
    /**
     * Counts distinct Done days of the week from the start date up to the earliest of the
     * week end, account-today and archived_on. A week is met once the count reaches its
     * target, even before it ends. Below its target, the week of archived_on (or a later one)
     * is tracking_ended (FR-042), whatever account-today is; any other week is not_met once
     * its Sunday is before account-today, and in_progress until then. The week containing a
     * mid-week start date is marked warm_up (StreakAnchor); its Done days and status are kept
     * as they are.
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
            $archivedOn !== null && $weekEnd >= $archivedOn => WeekEvaluation::TRACKING_ENDED,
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
     * The weekly streak of one unit over the whole history, from counting_from to the week of
     * the last counted day (account-today, or archived_on when earlier), each week evaluated
     * with the target in effect for it. The summary uses streaks(), which splits the history
     * at unit switches.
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
     * The daily streak of one unit over the whole history, from counting_from to the last
     * counted day (account-today, or archived_on when earlier), ignoring week boundaries. The
     * summary uses streaks(), which splits the history at unit switches. Recalculated from facts on every
     * call, so a backfill or undo of any day changes it. The weekly evaluation of the same
     * days is unaffected. An archived challenge is read as of archived_on (FR-042): an archive
     * day that is not Done keeps the streak up to the day before, like today.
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

        $asOf = self::asOf($accountToday, $archivedOn);

        return DailyStreak::fromDays($doneDates, $countingFrom, $asOf, $asOf);
    }

    /**
     * The streaks of the summary across target changes (FR-021, FR-022). The weeks from
     * counting_from to the week of the last counted day (account-today, or archived_on when
     * earlier) split into unit segments: consecutive weeks whose target in effect has the same
     * unit (week for 1–6/7, day for 7/7) form one segment. A change within 1–6/7 stays in the
     * segment, each week judged by its own target; a switch of unit starts a new segment at 0
     * from its effective Monday with no warm-up, and a return to an earlier unit never joins
     * an older segment. The current streak is the last segment's; the longest streak is kept
     * per unit over all segments of that unit, never converted or added across units, and is
     * null for a unit that has no segment, except the current unit, which is at least 0.
     *
     * An archived challenge is read as of archived_on (FR-042), so the result never changes as
     * account-today moves on: a met archive week adds one week and an unmet one is
     * tracking_ended, neither adding nor breaking; a 7/7 archive day not Done keeps the streak up
     * to the day before, and earlier misses still break it. final_week_status is the status of
     * the archive week (met or tracking_ended) when the challenge is archived in the week unit,
     * and null otherwise.
     *
     * @param  iterable<string>  $doneDates  local dates whose stored state is Done
     * @return array{unit: 'week'|'day', current: int, longest: array{week: ?int, day: ?int}, final_week_status: 'met'|'tracking_ended'|null}
     */
    public function streaks(
        string $startDate,
        string $accountToday,
        ?string $archivedOn,
        TargetTimeline $timeline,
        iterable $doneDates,
    ): array {
        $countingFrom = StreakAnchor::countingFrom($startDate);
        if (! ChallengeDayWindow::isCalendarDate($accountToday)
            || ($archivedOn !== null && ! ChallengeDayWindow::isCalendarDate($archivedOn))) {
            throw new InvalidArgumentException('Progress bounds must be Y-m-d dates.');
        }
        $lastDay = self::asOf($accountToday, $archivedOn);
        $lastWeekStart = TargetTimeline::mondayOf($lastDay);
        $unit = $timeline->unitForWeek($lastWeekStart);
        $longest = [TargetTimeline::UNIT_WEEK => null, TargetTimeline::UNIT_DAY => null];
        $longest[$unit] = 0;

        $done = [];
        foreach ($doneDates as $date) {
            $done[] = $date;
        }

        $finalWeekStatus = null;
        if ($archivedOn !== null && $unit === TargetTimeline::UNIT_WEEK) {
            // The week holding archived_on always ends on or after it: met or tracking_ended.
            $finalWeekStatus = $this->evaluateWeek(TargetTimeline::mondayOf($archivedOn), $startDate, $lastDay, $archivedOn, $timeline, $done)->status;
        }
        if ($lastDay < $countingFrom) {
            return ['unit' => $unit, 'current' => 0, 'longest' => $longest, 'final_week_status' => $finalWeekStatus];
        }

        /** @var list<array{unit: 'week'|'day', weeks: non-empty-list<string>}> $segments */
        $segments = [];
        for ($week = $countingFrom; $week <= $lastWeekStart; $week = (new DateTimeImmutable($week))->modify('+7 days')->format('Y-m-d')) {
            $weekUnit = $timeline->unitForWeek($week);
            $last = array_key_last($segments);
            if ($last !== null && $segments[$last]['unit'] === $weekUnit) {
                $segments[$last]['weeks'][] = $week;
            } else {
                $segments[] = ['unit' => $weekUnit, 'weeks' => [$week]];
            }
        }

        $current = 0;
        foreach ($segments as $segment) {
            $first = $segment['weeks'][0];
            if ($segment['unit'] === TargetTimeline::UNIT_DAY) {
                $segmentEnd = min((new DateTimeImmutable(end($segment['weeks'])))->modify('+6 days')->format('Y-m-d'), $lastDay);
                $streak = DailyStreak::fromDays($done, $first, $segmentEnd, $lastDay);
            } else {
                $streak = WeeklyStreak::fromWeeks(array_map(
                    fn (string $week): WeekEvaluation => $this->evaluateWeek($week, $startDate, $lastDay, $archivedOn, $timeline, $done),
                    $segment['weeks'],
                ), $first);
            }
            $longest[$segment['unit']] = max($longest[$segment['unit']] ?? 0, $streak->longest);
            $current = $streak->current;
        }

        return ['unit' => $unit, 'current' => $current, 'longest' => $longest, 'final_week_status' => $finalWeekStatus];
    }

    /**
     * The day an evaluation is read as of: account-today, or archived_on when the challenge is
     * archived and that date is not later (FR-042).
     */
    private static function asOf(string $accountToday, ?string $archivedOn): string
    {
        return $archivedOn !== null ? min($accountToday, $archivedOn) : $accountToday;
    }
}

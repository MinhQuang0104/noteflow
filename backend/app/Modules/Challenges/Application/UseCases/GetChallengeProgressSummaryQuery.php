<?php

namespace App\Modules\Challenges\Application\UseCases;

use App\Modules\Challenges\Domain\Progress\ProgressEngine;
use App\Modules\Challenges\Domain\Progress\StreakAnchor;
use App\Modules\Challenges\Domain\Progress\TargetTimeline;
use App\Modules\Identity\Application\AccountTimeContextFactory;
use Illuminate\Support\Facades\DB;

/**
 * The owner's progress summary of one challenge for its detail: the day streaks start
 * counting, whether its warm-up week is running, and its streak, all on the server
 * account-today, never the device date. Streaks are recalculated from facts on every read
 * (AD-3). Read-only; Stories 3.5 and 3.6 extend it with target changes and the archive
 * freeze.
 */
final readonly class GetChallengeProgressSummaryQuery
{
    public function __construct(
        private AccountTimeContextFactory $timeContextFactory,
        private ProgressEngine $engine,
    ) {}

    /**
     * Another owner's challenge is null. The target in effect for the account-today week
     * picks the unit: 1–6/7 counts met weeks, 7/7 counts Done days. Both walk the whole
     * history from counting_from in that unit; streaks across a target change are Story 3.5.
     *
     * @return array{
     *     counting_from: string,
     *     warm_up_active: bool,
     *     streak_unit: 'week'|'day',
     *     current_streak: int,
     *     longest_streak: int,
     * }|null
     */
    public function execute(int $ownerId, string $challengeId): ?array
    {
        $challenge = DB::table('challenges')
            ->where('id', $challengeId)
            ->where('owner_id', $ownerId)
            ->first(['start_date', 'archived_on']);
        if ($challenge === null) {
            return null;
        }
        $startDate = (string) $challenge->start_date;
        $archivedOn = $challenge->archived_on !== null ? (string) $challenge->archived_on : null;

        $timezone = DB::table('account_states')->where('owner_id', $ownerId)->value('timezone');
        $context = $this->timeContextFactory->capture((string) $timezone);
        $countingFrom = StreakAnchor::countingFrom($startDate);

        $timeline = TargetTimeline::fromRows(DB::table('challenge_target_periods')
            ->where('owner_id', $ownerId)
            ->where('challenge_id', $challengeId)
            ->get(['effective_from', 'target_days']));

        $doneDates = DB::table('challenge_daily_records')
            ->where('owner_id', $ownerId)
            ->where('challenge_id', $challengeId)
            ->where('is_done', true)
            ->where('local_date', '>=', $countingFrom)
            ->orderBy('local_date')
            ->pluck('local_date')
            ->map(fn ($date): string => (string) $date);

        $daily = $timeline->targetForWeek($context->weekStart) === 7;
        $streak = $daily
            ? $this->engine->dailyStreak(
                startDate: $startDate,
                accountToday: $context->accountDate,
                archivedOn: $archivedOn,
                doneDates: $doneDates,
            )
            : $this->engine->weeklyStreak(
                startDate: $startDate,
                accountToday: $context->accountDate,
                archivedOn: $archivedOn,
                timeline: $timeline,
                doneDates: $doneDates,
            );

        return [
            'counting_from' => $countingFrom,
            'warm_up_active' => StreakAnchor::isWarmUpActive($startDate, $context->accountDate),
            'streak_unit' => $daily ? 'day' : 'week',
            'current_streak' => $streak->current,
            'longest_streak' => $streak->longest,
        ];
    }
}

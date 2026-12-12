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
 * (AD-3). Read-only; Stories 3.4 to 3.6 extend it with the day unit, target changes and
 * the archive freeze.
 */
final readonly class GetChallengeProgressSummaryQuery
{
    public function __construct(
        private AccountTimeContextFactory $timeContextFactory,
        private ProgressEngine $engine,
    ) {}

    /**
     * Another owner's challenge is null. A 1–6/7 target in effect this week has the week
     * unit; a 7/7 target has no streak yet, so its unit and streaks are null.
     *
     * @return array{
     *     counting_from: string,
     *     warm_up_active: bool,
     *     streak_unit: 'week'|null,
     *     current_streak: int|null,
     *     longest_streak: int|null,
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

        $summary = [
            'counting_from' => $countingFrom,
            'warm_up_active' => StreakAnchor::isWarmUpActive($startDate, $context->accountDate),
            'streak_unit' => null,
            'current_streak' => null,
            'longest_streak' => null,
        ];
        if ($timeline->targetForWeek($context->weekStart) === 7) {
            return $summary;
        }

        $doneDates = DB::table('challenge_daily_records')
            ->where('owner_id', $ownerId)
            ->where('challenge_id', $challengeId)
            ->where('is_done', true)
            ->where('local_date', '>=', $countingFrom)
            ->orderBy('local_date')
            ->pluck('local_date')
            ->map(fn ($date): string => (string) $date);

        $streak = $this->engine->weeklyStreak(
            startDate: $startDate,
            accountToday: $context->accountDate,
            archivedOn: $archivedOn,
            timeline: $timeline,
            doneDates: $doneDates,
        );

        return [
            ...$summary,
            'streak_unit' => 'week',
            'current_streak' => $streak->current,
            'longest_streak' => $streak->longest,
        ];
    }
}

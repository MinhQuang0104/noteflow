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
 * (AD-3). Read-only; it carries the target in effect, the pending target and the record of
 * each unit (Story 3.5) and, for an archived challenge, the archive freeze (Story 3.6, FR-042):
 * final is true and the streak is "Chuỗi khi kết thúc theo dõi", read as of archived_on so it
 * never decays with time but changes on the next read after a valid history edit.
 */
final readonly class GetChallengeProgressSummaryQuery
{
    public function __construct(
        private AccountTimeContextFactory $timeContextFactory,
        private ProgressEngine $engine,
    ) {}

    /**
     * Another owner's challenge is null. The target in effect for the week of the last
     * counted day (account-today, or archived_on when earlier) picks the unit: 1–6/7 counts
     * met weeks, 7/7 counts Done days. The history splits into unit segments
     * (ProgressEngine::streaks): the current streak runs in the current unit only, and
     * longest_streak is the record of the current unit, also listed per unit. final_week_status
     * is met or tracking_ended for the archive week of a challenge archived in the week unit,
     * and null otherwise.
     *
     * @return array{
     *     counting_from: string,
     *     warm_up_active: bool,
     *     streak_unit: 'week'|'day',
     *     current_streak: int,
     *     longest_streak: int,
     *     current_target: int,
     *     pending_target: array{target_days: int, effective_from: string}|null,
     *     longest_streak_by_unit: array{week: ?int, day: ?int},
     *     final: bool,
     *     final_week_status: 'met'|'tracking_ended'|null,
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

        // From the start, not from counting_from: the status of an archive week inside the warm-up reads its days.
        $doneDates = DB::table('challenge_daily_records')
            ->where('owner_id', $ownerId)
            ->where('challenge_id', $challengeId)
            ->where('is_done', true)
            ->where('local_date', '>=', $startDate)
            ->orderBy('local_date')
            ->pluck('local_date')
            ->map(fn ($date): string => (string) $date);

        $streaks = $this->engine->streaks(
            startDate: $startDate,
            accountToday: $context->accountDate,
            archivedOn: $archivedOn,
            timeline: $timeline,
            doneDates: $doneDates,
        );

        return [
            'counting_from' => $countingFrom,
            'warm_up_active' => StreakAnchor::isWarmUpActive($startDate, $context->accountDate),
            'streak_unit' => $streaks['unit'],
            'current_streak' => $streaks['current'],
            'longest_streak' => $streaks['longest'][$streaks['unit']] ?? 0,
            'current_target' => $timeline->targetForWeek($context->weekStart),
            'pending_target' => $timeline->pendingAfter($context->accountDate),
            'longest_streak_by_unit' => $streaks['longest'],
            'final' => $archivedOn !== null,
            'final_week_status' => $streaks['final_week_status'],
        ];
    }
}

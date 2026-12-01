<?php

namespace App\Modules\Challenges\Application\UseCases;

use App\Modules\Challenges\Domain\Progress\ProgressEngine;
use App\Modules\Challenges\Domain\Progress\TargetTimeline;
use App\Modules\Identity\Application\AccountTimeContextFactory;
use App\Modules\Identity\Domain\AccountTimeContext;
use Illuminate\Support\Facades\DB;

/**
 * The single source of current-week progress: clients render these fields and
 * never derive counts themselves. The counts come from the shared ProgressEngine,
 * so Today, the challenge list and the week day history agree for the same week.
 */
final readonly class GetCurrentWeekProgressQuery
{
    public function __construct(
        private AccountTimeContextFactory $timeContextFactory,
        private ProgressEngine $engine,
    ) {}

    /**
     * Challenges the owner does not own are omitted. Pass the context captured by a
     * write so the projection uses the same account day as that write.
     *
     * @param  list<string>  $challengeIds
     * @return array<string, array{
     *     week_progress: array{start_date: string, end_date: string, done_days: int, target_days: int},
     *     today: array{local_date: string, is_done: bool, completion_version: int},
     * }>
     */
    public function execute(int $ownerId, array $challengeIds, ?AccountTimeContext $context = null): array
    {
        if ($challengeIds === []) {
            return [];
        }

        $challenges = DB::table('challenges')
            ->where('owner_id', $ownerId)
            ->whereIn('id', $challengeIds)
            ->get(['id', 'start_date', 'archived_on']);
        if ($challenges->isEmpty()) {
            return [];
        }

        if ($context === null) {
            $timezone = DB::table('account_states')->where('owner_id', $ownerId)->value('timezone');
            $context = $this->timeContextFactory->capture((string) $timezone);
        }
        $ownedIds = $challenges->map(fn ($challenge): string => (string) $challenge->id)->all();

        // The whole week is loaded once; the engine bounds what counts.
        $weekRecords = DB::table('challenge_daily_records')
            ->where('owner_id', $ownerId)
            ->whereIn('challenge_id', $ownedIds)
            ->whereBetween('local_date', [$context->weekStart, $context->weekEnd])
            ->get(['challenge_id', 'local_date', 'is_done', 'completion_version'])
            ->groupBy('challenge_id');

        $targetPeriods = DB::table('challenge_target_periods')
            ->where('owner_id', $ownerId)
            ->whereIn('challenge_id', $ownedIds)
            ->get(['challenge_id', 'effective_from', 'target_days'])
            ->groupBy('challenge_id');

        $result = [];
        foreach ($challenges as $challenge) {
            $id = (string) $challenge->id;
            $records = $weekRecords->get($id, collect());
            $evaluation = $this->engine->evaluateWeek(
                weekStart: $context->weekStart,
                startDate: (string) $challenge->start_date,
                accountToday: $context->accountDate,
                archivedOn: $challenge->archived_on !== null ? (string) $challenge->archived_on : null,
                timeline: TargetTimeline::fromRows($targetPeriods->get($id, collect())),
                doneDates: $records
                    ->filter(fn ($record): bool => (bool) $record->is_done)
                    ->map(fn ($record): string => (string) $record->local_date),
            );
            $today = $records->first(fn ($record): bool => (string) $record->local_date === $context->accountDate);

            $result[$id] = [
                'week_progress' => [
                    'start_date' => $evaluation->weekStart,
                    'end_date' => $evaluation->weekEnd,
                    'done_days' => $evaluation->doneDays,
                    'target_days' => $evaluation->targetDays,
                ],
                'today' => [
                    'local_date' => $context->accountDate,
                    'is_done' => $today !== null && (bool) $today->is_done,
                    'completion_version' => $today !== null ? (int) $today->completion_version : 0,
                ],
            ];
        }

        return $result;
    }
}

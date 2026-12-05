<?php

namespace App\Modules\Challenges\Application\UseCases;

use App\Modules\Challenges\Domain\ChallengeDayWindow;
use App\Modules\Challenges\Domain\Progress\ProgressEngine;
use App\Modules\Challenges\Domain\Progress\TargetTimeline;
use App\Modules\Identity\Application\AccountTimeContextFactory;
use DateTimeImmutable;
use Illuminate\Support\Facades\DB;

/**
 * The seven days of one Monday to Sunday week of a challenge. Editability comes from
 * ChallengeDayWindow and the weekly evaluation from the shared ProgressEngine with the
 * target in effect for that week, including whether it is the warm-up week, so clients
 * render both and never decide them.
 */
final readonly class GetChallengeWeekDaysQuery
{
    public function __construct(
        private AccountTimeContextFactory $timeContextFactory,
        private ProgressEngine $engine,
    ) {}

    /**
     * $weekStart must already be a validated Monday (Y-m-d). Another owner's challenge is null.
     *
     * @return array{
     *     week: array{start_date: string, end_date: string, has_previous: bool, has_next: bool},
     *     days: list<array{local_date: string, is_done: bool, completion_version: int, has_journal: bool, editable: bool, not_editable_reason: string|null}>,
     *     evaluation: array{done_days: int, target_days: int, status: string, warm_up: bool},
     * }|null
     */
    public function execute(int $ownerId, string $challengeId, string $weekStart): ?array
    {
        $challenge = DB::table('challenges')
            ->where('id', $challengeId)
            ->where('owner_id', $ownerId)
            ->first();
        if ($challenge === null) {
            return null;
        }

        $timezone = DB::table('account_states')->where('owner_id', $ownerId)->value('timezone');
        $accountToday = $this->timeContextFactory->capture((string) $timezone)->accountDate;
        $archivedOn = $challenge->archived_on !== null ? (string) $challenge->archived_on : null;
        $window = new ChallengeDayWindow((string) $challenge->start_date, $accountToday, $archivedOn);
        // The last day that can be changed: account-today, or the archive date once archived.
        $lastWritableDay = $archivedOn !== null ? min($archivedOn, $accountToday) : $accountToday;

        $monday = new DateTimeImmutable($weekStart);
        $weekEnd = $monday->modify('+6 days')->format('Y-m-d');

        $records = DB::table('challenge_daily_records')
            ->where('owner_id', $ownerId)
            ->where('challenge_id', $challengeId)
            ->whereBetween('local_date', [$weekStart, $weekEnd])
            ->get(['local_date', 'is_done', 'completion_version', 'journal'])
            ->keyBy(fn ($record): string => (string) $record->local_date);

        $days = [];
        for ($offset = 0; $offset < 7; $offset++) {
            $date = $monday->modify("+{$offset} days")->format('Y-m-d');
            $record = $records->get($date);
            $reason = $window->reasonFor($date);
            $days[] = [
                'local_date' => $date,
                'is_done' => $record !== null && (bool) $record->is_done,
                'completion_version' => $record !== null ? (int) $record->completion_version : 0,
                'has_journal' => $record !== null && $record->journal !== null,
                'editable' => $reason === null,
                'not_editable_reason' => $reason,
            ];
        }

        return [
            'week' => [
                'start_date' => $weekStart,
                'end_date' => $weekEnd,
                // The previous week has a day on or after the start date; the next week has a day
                // up to account-today and, for an archived challenge, up to its archive date.
                'has_previous' => $weekStart > $window->startDate,
                'has_next' => $weekEnd < $lastWritableDay,
            ],
            'days' => $days,
            'evaluation' => $this->engine->evaluateWeek(
                weekStart: $weekStart,
                startDate: (string) $challenge->start_date,
                accountToday: $accountToday,
                archivedOn: $archivedOn,
                timeline: TargetTimeline::fromRows(DB::table('challenge_target_periods')
                    ->where('owner_id', $ownerId)
                    ->where('challenge_id', $challengeId)
                    ->get(['effective_from', 'target_days'])),
                doneDates: $records
                    ->filter(fn ($record): bool => (bool) $record->is_done)
                    ->keys()
                    ->map(fn ($date): string => (string) $date),
            )->toArray(),
        ];
    }
}

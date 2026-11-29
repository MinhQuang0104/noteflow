<?php

namespace App\Modules\Challenges\Application\UseCases;

use App\Modules\Challenges\Domain\ChallengeDayWindow;
use App\Modules\Identity\Application\AccountTimeContextFactory;
use DateTimeImmutable;
use Illuminate\Support\Facades\DB;

/**
 * The seven days of one Monday to Sunday week of a challenge. Editability comes from
 * ChallengeDayWindow, so clients render it and never decide it themselves. Story 3.1
 * extends this read model with target periods and weekly evaluation.
 */
final readonly class GetChallengeWeekDaysQuery
{
    public function __construct(private AccountTimeContextFactory $timeContextFactory) {}

    /**
     * $weekStart must already be a validated Monday (Y-m-d). Another owner's challenge is null.
     *
     * @return array{
     *     week: array{start_date: string, end_date: string, has_previous: bool, has_next: bool},
     *     days: list<array{local_date: string, is_done: bool, completion_version: int, has_journal: bool, editable: bool, not_editable_reason: string|null}>,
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
        ];
    }
}

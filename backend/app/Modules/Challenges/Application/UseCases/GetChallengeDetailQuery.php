<?php

namespace App\Modules\Challenges\Application\UseCases;

use App\Modules\Challenges\Domain\Progress\TargetTimeline;
use App\Modules\Identity\Application\AccountTimeContextFactory;
use DateTimeImmutable;
use Illuminate\Support\Facades\DB;

final readonly class GetChallengeDetailQuery
{
    public function __construct(private AccountTimeContextFactory $timeContextFactory) {}

    /**
     * @return array{
     *     id: string,
     *     name: string,
     *     description: ?string,
     *     start_date: string,
     *     archived_on: ?string,
     *     target_days: int,
     *     row_version: int,
     *     created_at: string,
     *     updated_at: string,
     * }|null
     */
    public function execute(int $ownerId, string $challengeId): ?array
    {
        $challenge = DB::table('challenges')
            ->where('id', $challengeId)
            ->where('owner_id', $ownerId)
            ->first();

        if ($challenge === null) {
            return null;
        }

        // The target in effect for the account-today week, never a pending one (Story 3.5).
        $timezone = DB::table('account_states')->where('owner_id', $ownerId)->value('timezone');
        $targetDays = TargetTimeline::fromRows(DB::table('challenge_target_periods')
            ->where('owner_id', $ownerId)
            ->where('challenge_id', $challengeId)
            ->get(['effective_from', 'target_days']))
            ->targetOn($this->timeContextFactory->capture((string) $timezone)->accountDate);

        return [
            'id' => (string) $challenge->id,
            'name' => (string) $challenge->name,
            'description' => $challenge->description !== null ? (string) $challenge->description : null,
            'start_date' => (string) $challenge->start_date,
            'archived_on' => $challenge->archived_on !== null ? (string) $challenge->archived_on : null,
            'target_days' => $targetDays,
            'row_version' => (int) $challenge->row_version,
            'created_at' => (new DateTimeImmutable((string) $challenge->created_at))->format('c'),
            'updated_at' => (new DateTimeImmutable((string) $challenge->updated_at))->format('c'),
        ];
    }
}

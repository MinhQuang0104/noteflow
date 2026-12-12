<?php

namespace App\Modules\Challenges\Application\UseCases;

use App\Modules\Challenges\Domain\Progress\StreakAnchor;
use App\Modules\Identity\Application\AccountTimeContextFactory;
use Illuminate\Support\Facades\DB;

/**
 * The owner's progress summary of one challenge for its detail: the day streaks start
 * counting and whether its warm-up week is running on the server account-today, never the
 * device date. Read-only; Stories 3.3 to 3.6 extend it with streaks and records.
 */
final readonly class GetChallengeProgressSummaryQuery
{
    public function __construct(
        private AccountTimeContextFactory $timeContextFactory,
    ) {}

    /**
     * Another owner's challenge is null.
     *
     * @return array{counting_from: string, warm_up_active: bool}|null
     */
    public function execute(int $ownerId, string $challengeId): ?array
    {
        $startDate = DB::table('challenges')
            ->where('id', $challengeId)
            ->where('owner_id', $ownerId)
            ->value('start_date');
        if ($startDate === null) {
            return null;
        }
        $startDate = (string) $startDate;

        $timezone = DB::table('account_states')->where('owner_id', $ownerId)->value('timezone');
        $accountToday = $this->timeContextFactory->capture((string) $timezone)->accountDate;

        return [
            'counting_from' => StreakAnchor::countingFrom($startDate),
            'warm_up_active' => StreakAnchor::isWarmUpActive($startDate, $accountToday),
        ];
    }
}

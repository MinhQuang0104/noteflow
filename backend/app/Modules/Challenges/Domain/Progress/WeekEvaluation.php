<?php

namespace App\Modules\Challenges\Domain\Progress;

/**
 * The result of one Monday-to-Sunday week: Done days counted by the engine, the target
 * in effect for that week and its status. Done days may exceed the target, up to seven.
 * A warm-up week (StreakAnchor) keeps its Done days and status but never counts toward
 * or breaks a streak. The week of archived_on that did not meet its target is
 * tracking_ended (FR-042): it neither adds to nor breaks the streak, whenever it is read.
 */
final readonly class WeekEvaluation
{
    public const IN_PROGRESS = 'in_progress';

    public const MET = 'met';

    public const NOT_MET = 'not_met';

    public const TRACKING_ENDED = 'tracking_ended';

    /** @param  self::IN_PROGRESS|self::MET|self::NOT_MET|self::TRACKING_ENDED  $status */
    public function __construct(
        public string $weekStart,
        public string $weekEnd,
        public int $doneDays,
        public int $targetDays,
        public string $status,
        public bool $warmUp = false,
    ) {}

    /** @return array{done_days: int, target_days: int, status: string, warm_up: bool} */
    public function toArray(): array
    {
        return [
            'done_days' => $this->doneDays,
            'target_days' => $this->targetDays,
            'status' => $this->status,
            'warm_up' => $this->warmUp,
        ];
    }
}

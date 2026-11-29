<?php

namespace App\Modules\Challenges\Domain\Progress;

/**
 * The result of one Monday-to-Sunday week: Done days counted by the engine, the target
 * in effect for that week and its status. Done days may exceed the target, up to seven.
 */
final readonly class WeekEvaluation
{
    public const IN_PROGRESS = 'in_progress';

    public const MET = 'met';

    public const NOT_MET = 'not_met';

    /** @param  self::IN_PROGRESS|self::MET|self::NOT_MET  $status */
    public function __construct(
        public string $weekStart,
        public string $weekEnd,
        public int $doneDays,
        public int $targetDays,
        public string $status,
    ) {}

    /** @return array{done_days: int, target_days: int, status: string} */
    public function toArray(): array
    {
        return [
            'done_days' => $this->doneDays,
            'target_days' => $this->targetDays,
            'status' => $this->status,
        ];
    }
}

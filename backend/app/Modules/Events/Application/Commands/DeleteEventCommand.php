<?php

namespace App\Modules\Events\Application\Commands;

final readonly class DeleteEventCommand
{
    public function __construct(
        public int $ownerId,
        public string $eventId,
        public string $commandId,
        public int $dataEpoch,
        public int $baseVersion,
    ) {}
}

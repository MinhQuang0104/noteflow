<?php

namespace App\Modules\Events\Application\Commands;

final readonly class UpdateEventCommand
{
    public function __construct(
        public int $ownerId,
        public string $eventId,
        public string $commandId,
        public int $dataEpoch,
        public int $baseVersion,
        public string $name,
        public ?string $description,
        public string $startLocal,
        public string $endLocal,
    ) {}
}

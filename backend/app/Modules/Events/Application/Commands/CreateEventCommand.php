<?php

namespace App\Modules\Events\Application\Commands;

final readonly class CreateEventCommand
{
    public function __construct(
        public int $ownerId,
        public string $commandId,
        public int $dataEpoch,
        public string $name,
        public ?string $description,
        public string $startLocal,
        public string $endLocal,
    ) {}
}

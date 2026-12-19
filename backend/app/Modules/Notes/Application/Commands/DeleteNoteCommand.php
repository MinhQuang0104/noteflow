<?php

namespace App\Modules\Notes\Application\Commands;

final readonly class DeleteNoteCommand
{
    public function __construct(
        public int $ownerId,
        public string $noteId,
        public string $commandId,
        public int $dataEpoch,
        public int $baseContentVersion,
        public int $baseMembershipVersion,
    ) {}
}

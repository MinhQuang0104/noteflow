<?php

namespace App\Modules\Backup\Infrastructure;

use App\Modules\Backup\Contracts\RestoreFaultInjector;

/** The production binding of the restore fault port: it never interferes. */
final class NoRestoreFault implements RestoreFaultInjector
{
    public function beforeReplacement(int $ownerId, string $operationId): void {}

    public function afterDeletes(int $ownerId, string $operationId): void {}
}

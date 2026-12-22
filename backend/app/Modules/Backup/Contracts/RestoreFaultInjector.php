<?php

namespace App\Modules\Backup\Contracts;

/**
 * A test-only seam inside the replacement transaction (Story 6.3). Production
 * binds NoRestoreFault, which does nothing. A test binds its own
 * implementation to observe the committed start state from a second
 * connection, to contend for the account lock while the replacement holds it,
 * or to throw and prove the whole replacement rolls back.
 */
interface RestoreFaultInjector
{
    /**
     * Called inside the replacement transaction after the account lock is held
     * and the operation was re-read as pending with a live lease, before any
     * fact is deleted.
     */
    public function beforeReplacement(int $ownerId, string $operationId): void;

    /** Called inside the replacement transaction after every owner fact was deleted, before the snapshot is inserted. */
    public function afterDeletes(int $ownerId, string $operationId): void;
}

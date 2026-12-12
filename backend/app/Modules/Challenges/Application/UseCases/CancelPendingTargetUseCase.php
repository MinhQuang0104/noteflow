<?php

namespace App\Modules\Challenges\Application\UseCases;

use App\Modules\Challenges\Application\Commands\CancelPendingTargetCommand;

/**
 * Cancels the one pending target of an active challenge before it takes effect (FR-020).
 * It shares the protocol of SetPendingTargetUseCase (account lock, write fence, data epoch,
 * command ledger and the challenge row_version as base); only the pending period is removed
 * and the period in effect never changes. Cancelling when nothing is pending changes nothing
 * and steps no version.
 */
final readonly class CancelPendingTargetUseCase
{
    public function __construct(private SetPendingTargetUseCase $pendingTarget) {}

    /**
     * @return array{
     *     challenge: array{id: string, name: string, description: ?string, start_date: string, archived_on: null, target_days: int, row_version: int, created_at: string, updated_at: string},
     *     pending_target: array{target_days: int, effective_from: string}|null,
     *     account_revision: int,
     *     data_epoch: int,
     * }|null
     */
    public function execute(CancelPendingTargetCommand $command): ?array
    {
        return $this->pendingTarget->change(
            ownerId: $command->ownerId,
            challengeId: $command->challengeId,
            commandId: $command->commandId,
            dataEpoch: $command->dataEpoch,
            baseVersion: $command->baseVersion,
            targetDays: null,
        );
    }
}

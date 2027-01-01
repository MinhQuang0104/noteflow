<?php

namespace App\Modules\Challenges\Application\UseCases;

use App\Modules\Challenges\Application\Commands\SetPendingTargetCommand;
use App\Modules\Challenges\Domain\Exceptions\ChallengeArchivedException;
use App\Modules\Challenges\Domain\Exceptions\IdempotencyKeyReusedException;
use App\Modules\Challenges\Domain\Exceptions\InvalidTargetDaysException;
use App\Modules\Challenges\Domain\Exceptions\StaleDataEpochException;
use App\Modules\Challenges\Domain\Exceptions\VersionConflictException;
use App\Modules\Challenges\Domain\Exceptions\WriteFenceActiveException;
use App\Modules\Challenges\Domain\Progress\TargetTimeline;
use App\Modules\Identity\Application\AccountTimeContextFactory;
use DateTimeImmutable;
use Illuminate\Support\Facades\DB;
use LogicException;

/**
 * Sets the one pending target of an active challenge (FR-020, AD-13): it takes effect on the
 * Monday after the server account-today, replaces a pending target set earlier, and never
 * changes the period in effect, so older weeks keep the target they were judged with. Every
 * change runs under the account lock, the open write state, the data epoch and the command
 * ledger, with the challenge row_version as base (AD-6); a real change steps row_version and
 * account_revision exactly once. Setting the same pending target again changes nothing.
 */
final readonly class SetPendingTargetUseCase
{
    private const SET = 'set_pending_target';

    private const CANCEL = 'cancel_pending_target';

    public function __construct(private AccountTimeContextFactory $timeContextFactory) {}

    /**
     * @return array{
     *     challenge: array{id: string, name: string, description: ?string, start_date: string, archived_on: null, target_days: int, row_version: int, created_at: string, updated_at: string},
     *     pending_target: array{target_days: int, effective_from: string}|null,
     *     account_revision: int,
     *     data_epoch: int,
     * }|null
     */
    public function execute(SetPendingTargetCommand $command): ?array
    {
        if ($command->targetDays < 1 || $command->targetDays > 7) {
            throw new InvalidTargetDaysException($command->targetDays);
        }

        return $this->change(
            ownerId: $command->ownerId,
            challengeId: $command->challengeId,
            commandId: $command->commandId,
            dataEpoch: $command->dataEpoch,
            baseVersion: $command->baseVersion,
            targetDays: $command->targetDays,
        );
    }

    /**
     * Sets (target days) or cancels (null) the pending target of an owned challenge; another
     * owner's challenge is null. Shared with CancelPendingTargetUseCase.
     *
     * @return array{
     *     challenge: array{id: string, name: string, description: ?string, start_date: string, archived_on: null, target_days: int, row_version: int, created_at: string, updated_at: string},
     *     pending_target: array{target_days: int, effective_from: string}|null,
     *     account_revision: int,
     *     data_epoch: int,
     * }|null
     */
    public function change(int $ownerId, string $challengeId, string $commandId, int $dataEpoch, int $baseVersion, ?int $targetDays): ?array
    {
        return DB::transaction(function () use ($ownerId, $challengeId, $commandId, $dataEpoch, $baseVersion, $targetDays): ?array {
            $accountState = DB::table('account_states')
                ->where('owner_id', $ownerId)
                ->lockForUpdate()
                ->first();
            if ($accountState === null) {
                throw new LogicException('The owner is missing account state.');
            }
            if ($accountState->write_state !== 'open') {
                throw new WriteFenceActiveException;
            }
            if ($dataEpoch !== (int) $accountState->data_epoch) {
                throw new StaleDataEpochException;
            }

            $commandType = $targetDays === null ? self::CANCEL : self::SET;
            $canonicalData = [
                'base_version' => $baseVersion,
                'challenge_id' => $challengeId,
                ...($targetDays === null ? [] : ['target_days' => $targetDays]),
            ];
            ksort($canonicalData);
            $requestHash = hash('sha256', (string) json_encode($canonicalData, JSON_THROW_ON_ERROR));

            $existingCommand = DB::table('mutation_commands')
                ->where('owner_id', $ownerId)
                ->where('data_epoch', $dataEpoch)
                ->where('command_id', $commandId)
                ->first();
            if ($existingCommand !== null) {
                if ($existingCommand->command_type === $commandType && $existingCommand->request_hash === $requestHash) {
                    /** @var array{challenge: array{id: string, name: string, description: ?string, start_date: string, archived_on: null, target_days: int, row_version: int, created_at: string, updated_at: string}, pending_target: array{target_days: int, effective_from: string}|null, account_revision: int, data_epoch: int} */
                    return json_decode((string) $existingCommand->response_payload, true, 512, JSON_THROW_ON_ERROR);
                }

                throw new IdempotencyKeyReusedException;
            }

            $challenge = DB::table('challenges')
                ->where('id', $challengeId)
                ->where('owner_id', $ownerId)
                ->lockForUpdate()
                ->first();
            if ($challenge === null) {
                return null;
            }
            if ($challenge->archived_on !== null) {
                throw ChallengeArchivedException::alreadyArchived((string) $challenge->archived_on);
            }

            $accountToday = $this->timeContextFactory->capture((string) $accountState->timezone)->accountDate;
            $timeline = $this->timeline($ownerId, $challengeId);
            $currentTarget = $timeline->targetOn($accountToday);

            if ($baseVersion !== (int) $challenge->row_version) {
                throw new VersionConflictException(
                    resourceId: (string) $challenge->id,
                    currentVersion: (int) $challenge->row_version,
                    currentSnapshot: [
                        'id' => (string) $challenge->id,
                        'name' => (string) $challenge->name,
                        'description' => $challenge->description !== null ? (string) $challenge->description : null,
                        'start_date' => (string) $challenge->start_date,
                        'target_days' => $currentTarget,
                        'row_version' => (int) $challenge->row_version,
                        'archived_on' => null,
                    ],
                );
            }

            $pending = $timeline->pendingAfter($accountToday);
            $desired = $targetDays === null ? null : [
                'target_days' => $targetDays,
                'effective_from' => TargetTimeline::nextMondayAfter($accountToday),
            ];

            $now = now();
            $rowVersion = (int) $challenge->row_version;
            $revision = (int) $accountState->account_revision;
            $updatedAt = new DateTimeImmutable((string) $challenge->updated_at);

            if ($desired !== $pending) {
                // Only periods effective after account-today: the period in effect stays.
                DB::table('challenge_target_periods')
                    ->where('owner_id', $ownerId)
                    ->where('challenge_id', $challengeId)
                    ->where('effective_from', '>', $accountToday)
                    ->delete();
                // A challenge without a stored period in effect keeps its default as the period in
                // effect from the start date, so the new period can never read as the initial one.
                if ($desired !== null && ! DB::table('challenge_target_periods')
                    ->where('owner_id', $ownerId)
                    ->where('challenge_id', $challengeId)
                    ->where('effective_from', '<=', $accountToday)
                    ->exists()) {
                    DB::table('challenge_target_periods')->insert([
                        'owner_id' => $ownerId,
                        'challenge_id' => $challengeId,
                        'target_days' => $currentTarget,
                        'effective_from' => (string) $challenge->start_date,
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                }
                if ($desired !== null) {
                    DB::table('challenge_target_periods')->insert([
                        'owner_id' => $ownerId,
                        'challenge_id' => $challengeId,
                        'target_days' => $desired['target_days'],
                        'effective_from' => $desired['effective_from'],
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                }

                $rowVersion++;
                $revision++;
                $updatedAt = $now->toDateTimeImmutable();
                DB::table('challenges')
                    ->where('id', $challengeId)
                    ->where('owner_id', $ownerId)
                    ->update(['row_version' => $rowVersion, 'updated_at' => $now]);
                DB::table('account_states')
                    ->where('owner_id', $ownerId)
                    ->update(['account_revision' => $revision]);
            }

            $responsePayload = [
                'challenge' => [
                    'id' => (string) $challenge->id,
                    'name' => (string) $challenge->name,
                    'description' => $challenge->description !== null ? (string) $challenge->description : null,
                    'start_date' => (string) $challenge->start_date,
                    'archived_on' => null,
                    'target_days' => $currentTarget,
                    'row_version' => $rowVersion,
                    'created_at' => (new DateTimeImmutable((string) $challenge->created_at))->format('c'),
                    'updated_at' => $updatedAt->format('c'),
                ],
                'pending_target' => $desired,
                'account_revision' => $revision,
                'data_epoch' => (int) $accountState->data_epoch,
            ];

            DB::table('mutation_commands')->insert([
                'owner_id' => $ownerId,
                'data_epoch' => (int) $accountState->data_epoch,
                'command_id' => $commandId,
                'command_type' => $commandType,
                'request_hash' => $requestHash,
                'resource_id' => (string) $challenge->id,
                'response_payload' => json_encode($responsePayload, JSON_THROW_ON_ERROR),
                'response_status' => 200,
                'created_at' => $now,
            ]);

            return $responsePayload;
        });
    }

    private function timeline(int $ownerId, string $challengeId): TargetTimeline
    {
        return TargetTimeline::fromRows(DB::table('challenge_target_periods')
            ->where('owner_id', $ownerId)
            ->where('challenge_id', $challengeId)
            ->get(['effective_from', 'target_days']));
    }
}

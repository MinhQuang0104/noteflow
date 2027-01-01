<?php

namespace App\Modules\Challenges\Application\UseCases;

use App\Modules\Challenges\Application\Commands\ArchiveChallengeCommand;
use App\Modules\Challenges\Domain\Exceptions\ChallengeArchivedException;
use App\Modules\Challenges\Domain\Exceptions\IdempotencyKeyReusedException;
use App\Modules\Challenges\Domain\Exceptions\StaleDataEpochException;
use App\Modules\Challenges\Domain\Exceptions\VersionConflictException;
use App\Modules\Challenges\Domain\Exceptions\WriteFenceActiveException;
use App\Modules\Challenges\Domain\Progress\TargetTimeline;
use App\Modules\Identity\Application\AccountTimeContextFactory;
use DateTimeImmutable;
use Illuminate\Support\Facades\DB;
use LogicException;

final readonly class ArchiveChallengeUseCase
{
    public function __construct(private AccountTimeContextFactory $timeContextFactory) {}

    /**
     * End a challenge on the server account-today. There is no reopen: the archive date
     * never changes, completions, journals and target periods effective by it are kept,
     * and only target periods effective after it are removed.
     *
     * @return array{
     *     challenge: array{
     *         id: string,
     *         name: string,
     *         description: ?string,
     *         start_date: string,
     *         archived_on: string,
     *         target_days: int,
     *         row_version: int,
     *         created_at: string,
     *         updated_at: string,
     *     },
     *     account_revision: int,
     *     data_epoch: int,
     * }|null
     */
    public function execute(ArchiveChallengeCommand $command): ?array
    {
        return DB::transaction(function () use ($command): ?array {
            $accountState = DB::table('account_states')
                ->where('owner_id', $command->ownerId)
                ->lockForUpdate()
                ->first();

            if ($accountState === null) {
                throw new LogicException('The owner is missing account state.');
            }
            if ($accountState->write_state !== 'open') {
                throw new WriteFenceActiveException;
            }
            if ($command->dataEpoch !== (int) $accountState->data_epoch) {
                throw new StaleDataEpochException;
            }

            $canonicalData = [
                'base_version' => $command->baseVersion,
                'challenge_id' => $command->challengeId,
            ];
            ksort($canonicalData);
            $requestHash = hash('sha256', (string) json_encode($canonicalData, JSON_THROW_ON_ERROR));

            $existingCommand = DB::table('mutation_commands')
                ->where('owner_id', $command->ownerId)
                ->where('data_epoch', $command->dataEpoch)
                ->where('command_id', $command->commandId)
                ->first();
            if ($existingCommand !== null) {
                if ($existingCommand->command_type === 'archive_challenge'
                    && $existingCommand->request_hash === $requestHash) {
                    /** @var array{challenge: array{id: string, name: string, description: ?string, start_date: string, archived_on: string, target_days: int, row_version: int, created_at: string, updated_at: string}, account_revision: int, data_epoch: int} */
                    return json_decode((string) $existingCommand->response_payload, true, 512, JSON_THROW_ON_ERROR);
                }

                throw new IdempotencyKeyReusedException;
            }

            $challenge = DB::table('challenges')
                ->where('id', $command->challengeId)
                ->where('owner_id', $command->ownerId)
                ->first();
            if ($challenge === null) {
                return null;
            }
            if ($challenge->archived_on !== null) {
                throw ChallengeArchivedException::alreadyArchived((string) $challenge->archived_on);
            }

            // Account-today, bounded by the start date should a timezone ever move it earlier.
            $accountToday = $this->timeContextFactory->capture((string) $accountState->timezone)->accountDate;
            $archivedOn = max($accountToday, (string) $challenge->start_date);

            if ($command->baseVersion !== (int) $challenge->row_version) {
                throw new VersionConflictException(
                    resourceId: (string) $challenge->id,
                    currentVersion: (int) $challenge->row_version,
                    currentSnapshot: [
                        'id' => (string) $challenge->id,
                        'name' => (string) $challenge->name,
                        'description' => $challenge->description !== null ? (string) $challenge->description : null,
                        'start_date' => (string) $challenge->start_date,
                        'target_days' => $this->currentTargetDays($command->ownerId, (string) $challenge->id, $accountToday),
                        'row_version' => (int) $challenge->row_version,
                        'archived_on' => null,
                    ],
                );
            }

            // Removes the pending target in this transaction (FR-013, Story 3.5).
            DB::table('challenge_target_periods')
                ->where('owner_id', $command->ownerId)
                ->where('challenge_id', $challenge->id)
                ->where('effective_from', '>', $archivedOn)
                ->delete();

            $now = now();
            $newVersion = (int) $challenge->row_version + 1;
            $nextRevision = (int) $accountState->account_revision + 1;

            DB::table('challenges')
                ->where('id', $challenge->id)
                ->where('owner_id', $command->ownerId)
                ->update([
                    'archived_on' => $archivedOn,
                    'row_version' => $newVersion,
                    'updated_at' => $now,
                ]);

            DB::table('account_states')
                ->where('owner_id', $command->ownerId)
                ->update(['account_revision' => $nextRevision]);

            $responsePayload = [
                'challenge' => [
                    'id' => (string) $challenge->id,
                    'name' => (string) $challenge->name,
                    'description' => $challenge->description !== null ? (string) $challenge->description : null,
                    'start_date' => (string) $challenge->start_date,
                    'archived_on' => $archivedOn,
                    'target_days' => $this->currentTargetDays($command->ownerId, (string) $challenge->id, $archivedOn),
                    'row_version' => $newVersion,
                    'created_at' => (new DateTimeImmutable((string) $challenge->created_at))->format('c'),
                    'updated_at' => $now->toIso8601String(),
                ],
                'account_revision' => $nextRevision,
                'data_epoch' => (int) $accountState->data_epoch,
            ];

            DB::table('mutation_commands')->insert([
                'owner_id' => $command->ownerId,
                'data_epoch' => (int) $accountState->data_epoch,
                'command_id' => $command->commandId,
                'command_type' => 'archive_challenge',
                'request_hash' => $requestHash,
                'resource_id' => (string) $challenge->id,
                'response_payload' => json_encode($responsePayload, JSON_THROW_ON_ERROR),
                'response_status' => 200,
                'created_at' => $now,
            ]);

            return $responsePayload;
        });
    }

    /** The target in effect for the week of the date, never a pending one (Story 3.5). */
    private function currentTargetDays(int $ownerId, string $challengeId, string $date): int
    {
        return TargetTimeline::fromRows(DB::table('challenge_target_periods')
            ->where('owner_id', $ownerId)
            ->where('challenge_id', $challengeId)
            ->get(['effective_from', 'target_days']))
            ->targetOn($date);
    }
}

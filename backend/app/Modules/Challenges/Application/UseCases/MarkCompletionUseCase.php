<?php

namespace App\Modules\Challenges\Application\UseCases;

use App\Modules\Challenges\Application\Commands\MarkCompletionCommand;
use App\Modules\Challenges\Domain\ChallengeDayWindow;
use App\Modules\Challenges\Domain\Exceptions\ChallengeArchivedException;
use App\Modules\Challenges\Domain\Exceptions\IdempotencyKeyReusedException;
use App\Modules\Challenges\Domain\Exceptions\InvalidCompletionDayException;
use App\Modules\Challenges\Domain\Exceptions\StaleDataEpochException;
use App\Modules\Challenges\Domain\Exceptions\VersionConflictException;
use App\Modules\Challenges\Domain\Exceptions\WriteFenceActiveException;
use App\Modules\Identity\Application\AccountTimeContextFactory;
use Illuminate\Support\Facades\DB;
use LogicException;

final readonly class MarkCompletionUseCase
{
    public function __construct(
        private AccountTimeContextFactory $timeContextFactory,
        private GetCurrentWeekProgressQuery $weekProgressQuery,
    ) {}

    /**
     * Done or undo one day inside the challenge day window.
     *
     * A desired state equal to the stored state converges without a version step, even
     * from a stale base. An opposite change from a stale base_completion_version is a
     * version conflict that mutates nothing. Only completion fields are ever written.
     *
     * @return array{
     *     completion: array{challenge_id: string, local_date: string, is_done: bool, completion_version: int},
     *     week_progress: array{start_date: string, end_date: string, done_days: int, target_days: int},
     *     account_revision: int,
     *     data_epoch: int,
     * }|null
     */
    public function execute(MarkCompletionCommand $command): ?array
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
                'base_completion_version' => $command->baseCompletionVersion,
                'challenge_id' => $command->challengeId,
                'is_done' => $command->isDone,
                'local_date' => $command->localDate,
            ];
            ksort($canonicalData);
            $requestHash = hash('sha256', (string) json_encode($canonicalData, JSON_THROW_ON_ERROR));

            $existingCommand = DB::table('mutation_commands')
                ->where('owner_id', $command->ownerId)
                ->where('data_epoch', $command->dataEpoch)
                ->where('command_id', $command->commandId)
                ->first();
            if ($existingCommand !== null) {
                if ($existingCommand->command_type === 'mark_challenge_completion'
                    && $existingCommand->request_hash === $requestHash) {
                    /** @var array{completion: array{challenge_id: string, local_date: string, is_done: bool, completion_version: int}, week_progress: array{start_date: string, end_date: string, done_days: int, target_days: int}, account_revision: int, data_epoch: int} */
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

            $timeContext = $this->timeContextFactory->capture((string) $accountState->timezone);
            $archivedOn = $challenge->archived_on !== null ? (string) $challenge->archived_on : null;
            $window = new ChallengeDayWindow((string) $challenge->start_date, $timeContext->accountDate, $archivedOn);
            if (! $window->contains($command->localDate)) {
                if ($archivedOn !== null && ChallengeDayWindow::isCalendarDate($command->localDate)
                    && $window->reasonFor($command->localDate) === ChallengeDayWindow::AFTER_ARCHIVE) {
                    throw ChallengeArchivedException::afterArchive($archivedOn);
                }
                throw new InvalidCompletionDayException('local_date');
            }

            $record = DB::table('challenge_daily_records')
                ->where('owner_id', $command->ownerId)
                ->where('challenge_id', $command->challengeId)
                ->where('local_date', $command->localDate)
                ->first();
            $currentDone = $record !== null && (bool) $record->is_done;
            $currentVersion = $record !== null ? (int) $record->completion_version : 0;
            $isChanged = $command->isDone !== $currentDone;

            if ($isChanged && $command->baseCompletionVersion !== $currentVersion) {
                throw new VersionConflictException(
                    resourceId: $command->challengeId,
                    currentVersion: $currentVersion,
                    currentSnapshot: [
                        'challenge_id' => $command->challengeId,
                        'local_date' => $command->localDate,
                        'is_done' => $currentDone,
                        'completion_version' => $currentVersion,
                    ],
                );
            }

            $nextVersion = $currentVersion + ($isChanged ? 1 : 0);
            $nextRevision = (int) $accountState->account_revision + ($isChanged ? 1 : 0);
            $now = now();

            // Only completion fields are written; journal and journal_version stay as they are.
            if ($isChanged && $record === null) {
                DB::table('challenge_daily_records')->insert([
                    'owner_id' => $command->ownerId,
                    'challenge_id' => $command->challengeId,
                    'local_date' => $command->localDate,
                    'is_done' => true,
                    'completion_version' => $nextVersion,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            } elseif ($isChanged) {
                DB::table('challenge_daily_records')
                    ->where('owner_id', $command->ownerId)
                    ->where('challenge_id', $command->challengeId)
                    ->where('local_date', $command->localDate)
                    ->update([
                        'is_done' => $command->isDone,
                        'completion_version' => $nextVersion,
                        'row_version' => (int) $record->row_version + 1,
                        'updated_at' => $now,
                    ]);
            }

            if ($isChanged) {
                DB::table('account_states')
                    ->where('owner_id', $command->ownerId)
                    ->update(['account_revision' => $nextRevision]);
            }

            $projection = $this->weekProgressQuery->execute($command->ownerId, [$command->challengeId], $timeContext);
            $responsePayload = [
                'completion' => [
                    'challenge_id' => $command->challengeId,
                    'local_date' => $command->localDate,
                    'is_done' => $command->isDone,
                    'completion_version' => $nextVersion,
                ],
                'week_progress' => $projection[$command->challengeId]['week_progress'],
                'account_revision' => $nextRevision,
                'data_epoch' => (int) $accountState->data_epoch,
            ];
            DB::table('mutation_commands')->insert([
                'owner_id' => $command->ownerId,
                'data_epoch' => (int) $accountState->data_epoch,
                'command_id' => $command->commandId,
                'command_type' => 'mark_challenge_completion',
                'request_hash' => $requestHash,
                'resource_id' => $command->challengeId,
                'response_payload' => json_encode($responsePayload, JSON_THROW_ON_ERROR),
                'response_status' => 200,
                'created_at' => $now,
            ]);

            return $responsePayload;
        });
    }
}

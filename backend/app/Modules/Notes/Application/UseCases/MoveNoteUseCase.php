<?php

namespace App\Modules\Notes\Application\UseCases;

use App\Modules\Notes\Application\Commands\MoveNoteCommand;
use App\Modules\Notes\Domain\Exceptions\IdempotencyKeyReusedException;
use App\Modules\Notes\Domain\Exceptions\StaleDataEpochException;
use App\Modules\Notes\Domain\Exceptions\WriteFenceActiveException;
use Illuminate\Support\Facades\DB;
use LogicException;

/**
 * @phpstan-import-type NoteView from GetNoteListQuery
 */
final readonly class MoveNoteUseCase
{
    public function __construct(private GetNoteListQuery $notes) {}

    /**
     * Moves one note into another notebook of the same owner. The note keeps
     * its ID, title, body and content_version, so a content save of the same
     * note based on its content_version stays valid. A real move advances
     * membership_version, row_version and account_revision once. A move to
     * the notebook the note is already in converges without a step.
     *
     * Returns null when the owner has no such note,
     * `['notebook_not_found' => true]` when the owner has no such target
     * notebook, and `['conflict' => <current note>]` when
     * base_membership_version is stale; none of them changes data.
     *
     * @return array{note: NoteView, account_revision: int, data_epoch: int}|array{conflict: NoteView}|array{notebook_not_found: true}|null
     */
    public function execute(MoveNoteCommand $command): ?array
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

            $requestHash = hash('sha256', (string) json_encode([
                'base_membership_version' => $command->baseMembershipVersion,
                'note_id' => $command->noteId,
                'notebook_id' => $command->notebookId,
            ], JSON_THROW_ON_ERROR));

            $existingCommand = DB::table('mutation_commands')
                ->where('owner_id', $command->ownerId)
                ->where('data_epoch', $command->dataEpoch)
                ->where('command_id', $command->commandId)
                ->first();

            if ($existingCommand !== null) {
                if ($existingCommand->command_type === 'move_note' && $existingCommand->request_hash === $requestHash) {
                    /** @var array{note: NoteView, account_revision: int, data_epoch: int} */
                    return json_decode((string) $existingCommand->response_payload, true, 512, JSON_THROW_ON_ERROR);
                }

                throw new IdempotencyKeyReusedException;
            }

            $current = $this->notes->find($command->ownerId, $command->noteId);
            if ($current === null) {
                return null;
            }

            $targetExists = DB::table('notebooks')
                ->where('owner_id', $command->ownerId)
                ->where('id', $command->notebookId)
                ->exists();

            if (! $targetExists) {
                return ['notebook_not_found' => true];
            }

            $now = now();
            $revision = (int) $accountState->account_revision;
            $note = $current;

            // The note already belongs to the target: the requested state holds,
            // so the command converges without a step whatever base it carried.
            if ($current['notebook_id'] !== $command->notebookId) {
                if ($command->baseMembershipVersion !== $current['membership_version']) {
                    return ['conflict' => $current];
                }

                $revision++;

                DB::table('notes')
                    ->where('owner_id', $command->ownerId)
                    ->where('id', $current['id'])
                    ->update([
                        'notebook_id' => $command->notebookId,
                        'membership_version' => $current['membership_version'] + 1,
                        'row_version' => $current['row_version'] + 1,
                        'updated_at' => $now,
                    ]);

                DB::table('account_states')
                    ->where('owner_id', $command->ownerId)
                    ->update(['account_revision' => $revision]);

                $note = $this->notes->find($command->ownerId, $current['id']);
                if ($note === null) {
                    throw new LogicException('The moved note could not be read back.');
                }
            }

            $responsePayload = [
                'note' => $note,
                'account_revision' => $revision,
                'data_epoch' => (int) $accountState->data_epoch,
            ];

            DB::table('mutation_commands')->insert([
                'owner_id' => $command->ownerId,
                'data_epoch' => (int) $accountState->data_epoch,
                'command_id' => $command->commandId,
                'command_type' => 'move_note',
                'request_hash' => $requestHash,
                'resource_id' => $current['id'],
                'response_payload' => json_encode($responsePayload, JSON_THROW_ON_ERROR),
                'response_status' => 200,
                'created_at' => $now,
            ]);

            return $responsePayload;
        });
    }
}

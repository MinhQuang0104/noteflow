<?php

namespace App\Modules\Notes\Application\UseCases;

use App\Modules\Notes\Application\Commands\DeleteNoteCommand;
use App\Modules\Notes\Domain\Exceptions\IdempotencyKeyReusedException;
use App\Modules\Notes\Domain\Exceptions\StaleDataEpochException;
use App\Modules\Notes\Domain\Exceptions\WriteFenceActiveException;
use Illuminate\Support\Facades\DB;
use LogicException;

/**
 * @phpstan-import-type NoteView from GetNoteListQuery
 *
 * @phpstan-type NoteDeletion array{deleted_note_id: string, notebook_id: string, account_revision: int, data_epoch: int}
 */
final readonly class DeleteNoteUseCase
{
    public function __construct(private GetNoteListQuery $notes) {}

    /**
     * Hard-deletes one note of the owner: the row is removed, with no trash,
     * restore or soft-delete state. The delete is refused when the content or
     * the membership of the note changed since the versions the client sent.
     * An identical retry replays the stored acknowledgement after the row is
     * gone.
     *
     * Returns null when the owner has no such note, and
     * `['conflict' => <current note>]` when base_content_version or
     * base_membership_version is stale; neither changes data.
     *
     * @return NoteDeletion|array{conflict: NoteView}|null
     */
    public function execute(DeleteNoteCommand $command): ?array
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
                'base_content_version' => $command->baseContentVersion,
                'base_membership_version' => $command->baseMembershipVersion,
                'note_id' => $command->noteId,
            ], JSON_THROW_ON_ERROR));

            $existingCommand = DB::table('mutation_commands')
                ->where('owner_id', $command->ownerId)
                ->where('data_epoch', $command->dataEpoch)
                ->where('command_id', $command->commandId)
                ->first();

            if ($existingCommand !== null) {
                if ($existingCommand->command_type === 'delete_note' && $existingCommand->request_hash === $requestHash) {
                    /** @var NoteDeletion */
                    return json_decode((string) $existingCommand->response_payload, true, 512, JSON_THROW_ON_ERROR);
                }

                throw new IdempotencyKeyReusedException;
            }

            $current = $this->notes->find($command->ownerId, $command->noteId);
            if ($current === null) {
                return null;
            }

            if ($command->baseContentVersion !== $current['content_version']
                || $command->baseMembershipVersion !== $current['membership_version']) {
                return ['conflict' => $current];
            }

            $deleted = DB::table('notes')
                ->where('owner_id', $command->ownerId)
                ->where('id', $current['id'])
                ->where('content_version', $current['content_version'])
                ->where('membership_version', $current['membership_version'])
                ->delete();

            if ($deleted !== 1) {
                throw new LogicException('The note changed under the account lock.');
            }

            $nextRevision = (int) $accountState->account_revision + 1;
            DB::table('account_states')
                ->where('owner_id', $command->ownerId)
                ->update(['account_revision' => $nextRevision]);

            $responsePayload = [
                'deleted_note_id' => $current['id'],
                'notebook_id' => $current['notebook_id'],
                'account_revision' => $nextRevision,
                'data_epoch' => (int) $accountState->data_epoch,
            ];

            DB::table('mutation_commands')->insert([
                'owner_id' => $command->ownerId,
                'data_epoch' => (int) $accountState->data_epoch,
                'command_id' => $command->commandId,
                'command_type' => 'delete_note',
                'request_hash' => $requestHash,
                'resource_id' => $current['id'],
                'response_payload' => json_encode($responsePayload, JSON_THROW_ON_ERROR),
                'response_status' => 200,
                'created_at' => now(),
            ]);

            return $responsePayload;
        });
    }
}

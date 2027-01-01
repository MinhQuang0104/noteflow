<?php

namespace App\Modules\Events\Application\UseCases;

use App\Modules\Events\Application\Commands\DeleteEventCommand;
use App\Modules\Events\Domain\Exceptions\InvalidEventException;
use Illuminate\Support\Facades\DB;
use LogicException;

/**
 * @phpstan-import-type EventView from GetEventQuery
 *
 * @phpstan-type EventDeletion array{deleted_event_id: string, account_revision: int, data_epoch: int}
 */
final readonly class DeleteEventUseCase
{
    public function __construct(private GetEventQuery $events) {}

    /**
     * Hard-deletes one event of the owner at base_version (its row_version):
     * the row is removed, with no trash, restore or soft-delete state. The
     * delete advances account_revision once; an identical retry replays the
     * stored acknowledgement after the row is gone.
     *
     * Returns null when the owner has no such event, and
     * `['conflict' => <current event>]` when base_version is stale; neither
     * changes data.
     *
     * @return EventDeletion|array{conflict: EventView}|null
     */
    public function execute(DeleteEventCommand $command): ?array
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
                throw InvalidEventException::writeFenceActive();
            }

            if ($command->dataEpoch !== (int) $accountState->data_epoch) {
                throw InvalidEventException::staleDataEpoch();
            }

            $requestHash = hash('sha256', (string) json_encode([
                'base_version' => $command->baseVersion,
                'event_id' => $command->eventId,
            ], JSON_THROW_ON_ERROR));

            $existingCommand = DB::table('mutation_commands')
                ->where('owner_id', $command->ownerId)
                ->where('data_epoch', $command->dataEpoch)
                ->where('command_id', $command->commandId)
                ->first();

            if ($existingCommand !== null) {
                if ($existingCommand->command_type === 'delete_event' && $existingCommand->request_hash === $requestHash) {
                    /** @var EventDeletion */
                    return json_decode((string) $existingCommand->response_payload, true, 512, JSON_THROW_ON_ERROR);
                }

                throw InvalidEventException::idempotencyKeyReused();
            }

            $current = $this->events->find($command->ownerId, $command->eventId, (string) $accountState->timezone);
            if ($current === null) {
                return null;
            }

            if ($command->baseVersion !== $current['row_version']) {
                return ['conflict' => $current];
            }

            $deleted = DB::table('events')
                ->where('owner_id', $command->ownerId)
                ->where('id', $current['id'])
                ->where('row_version', $current['row_version'])
                ->delete();

            if ($deleted !== 1) {
                throw new LogicException('The event changed under the account lock.');
            }

            $nextRevision = (int) $accountState->account_revision + 1;
            DB::table('account_states')
                ->where('owner_id', $command->ownerId)
                ->update(['account_revision' => $nextRevision]);

            $responsePayload = [
                'deleted_event_id' => $current['id'],
                'account_revision' => $nextRevision,
                'data_epoch' => (int) $accountState->data_epoch,
            ];

            DB::table('mutation_commands')->insert([
                'owner_id' => $command->ownerId,
                'data_epoch' => (int) $accountState->data_epoch,
                'command_id' => $command->commandId,
                'command_type' => 'delete_event',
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

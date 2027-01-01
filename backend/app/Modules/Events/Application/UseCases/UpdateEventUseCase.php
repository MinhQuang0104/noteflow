<?php

namespace App\Modules\Events\Application\UseCases;

use App\Modules\Events\Application\Commands\UpdateEventCommand;
use App\Modules\Events\Domain\Exceptions\InvalidEventException;
use Illuminate\Support\Facades\DB;
use LogicException;

/**
 * @phpstan-import-type EventView from GetEventQuery
 * @phpstan-import-type EventMutation from CreateEventUseCase
 */
final readonly class UpdateEventUseCase
{
    public function __construct(private GetEventQuery $events) {}

    /**
     * Replaces the name, description, start and end of one event of the owner
     * at base_version (its row_version). A real change advances row_version
     * and account_revision once; an update without a real change is
     * acknowledged without a step. A field rule failure changes nothing.
     *
     * Returns null when the owner has no such event, and
     * `['conflict' => <current event>]` when base_version is stale.
     *
     * @return EventMutation|array{conflict: EventView}|null
     */
    public function execute(UpdateEventCommand $command): ?array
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
                'description' => $command->description,
                'end_local' => $command->endLocal,
                'event_id' => $command->eventId,
                'name' => $command->name,
                'start_local' => $command->startLocal,
            ], JSON_THROW_ON_ERROR));

            $existingCommand = DB::table('mutation_commands')
                ->where('owner_id', $command->ownerId)
                ->where('data_epoch', $command->dataEpoch)
                ->where('command_id', $command->commandId)
                ->first();

            if ($existingCommand !== null) {
                if ($existingCommand->command_type === 'update_event' && $existingCommand->request_hash === $requestHash) {
                    /** @var EventMutation */
                    return json_decode((string) $existingCommand->response_payload, true, 512, JSON_THROW_ON_ERROR);
                }

                throw InvalidEventException::idempotencyKeyReused();
            }

            $timezone = (string) $accountState->timezone;
            $current = $this->events->find($command->ownerId, $command->eventId, $timezone);
            if ($current === null) {
                return null;
            }

            if ($command->baseVersion !== $current['row_version']) {
                return ['conflict' => $current];
            }

            $draft = CreateEventUseCase::validated($command->name, $command->description, $command->startLocal, $command->endLocal, $timezone);
            $startsAt = $draft['interval']->startsAt;
            $endsAt = $draft['interval']->endsAt;

            $changed = $draft['name'] !== $current['name']
                || $draft['description'] !== $current['description']
                || $startsAt->getTimestamp() !== GetEventQuery::instant($current['starts_at'])->getTimestamp()
                || $endsAt->getTimestamp() !== GetEventQuery::instant($current['ends_at'])->getTimestamp();

            $now = now();
            $revision = (int) $accountState->account_revision;
            $event = $current;

            if ($changed) {
                $revision++;

                $updated = DB::table('events')
                    ->where('owner_id', $command->ownerId)
                    ->where('id', $current['id'])
                    ->where('row_version', $current['row_version'])
                    ->update([
                        'name' => $draft['name'],
                        'description' => $draft['description'],
                        'starts_at' => $startsAt->format('Y-m-d H:i:sP'),
                        'ends_at' => $endsAt->format('Y-m-d H:i:sP'),
                        'row_version' => $current['row_version'] + 1,
                        'updated_at' => $now,
                    ]);

                if ($updated !== 1) {
                    throw new LogicException('The event changed under the account lock.');
                }

                DB::table('account_states')
                    ->where('owner_id', $command->ownerId)
                    ->update(['account_revision' => $revision]);

                $event = $this->events->find($command->ownerId, $current['id'], $timezone);
                if ($event === null) {
                    throw new LogicException('The updated event could not be read back.');
                }
            }

            $responsePayload = [
                'event' => $event,
                'account_revision' => $revision,
                'data_epoch' => (int) $accountState->data_epoch,
            ];

            DB::table('mutation_commands')->insert([
                'owner_id' => $command->ownerId,
                'data_epoch' => (int) $accountState->data_epoch,
                'command_id' => $command->commandId,
                'command_type' => 'update_event',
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

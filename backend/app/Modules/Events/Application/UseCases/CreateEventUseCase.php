<?php

namespace App\Modules\Events\Application\UseCases;

use App\Modules\Events\Application\Commands\CreateEventCommand;
use App\Modules\Events\Domain\EventInterval;
use App\Modules\Events\Domain\Exceptions\InvalidEventException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use LogicException;

/**
 * @phpstan-import-type EventView from GetEventQuery
 *
 * @phpstan-type EventMutation array{event: EventView, account_revision: int, data_epoch: int}
 */
final readonly class CreateEventUseCase
{
    public function __construct(private GetEventQuery $events) {}

    /**
     * Creates one timed event of the owner under the account lock, open write
     * state, data epoch and command ledger. The account-local start and end
     * become UTC instants with the account timezone; the end must be after
     * the start and the event may cross midnight. A real create advances
     * account_revision once; an identical command replays its stored
     * acknowledgement.
     *
     * @return EventMutation
     */
    public function execute(CreateEventCommand $command): array
    {
        return DB::transaction(function () use ($command): array {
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
                'description' => $command->description,
                'end_local' => $command->endLocal,
                'name' => $command->name,
                'start_local' => $command->startLocal,
            ], JSON_THROW_ON_ERROR));

            $existingCommand = DB::table('mutation_commands')
                ->where('owner_id', $command->ownerId)
                ->where('data_epoch', $command->dataEpoch)
                ->where('command_id', $command->commandId)
                ->first();

            if ($existingCommand !== null) {
                if ($existingCommand->command_type === 'create_event' && $existingCommand->request_hash === $requestHash) {
                    /** @var EventMutation */
                    return json_decode((string) $existingCommand->response_payload, true, 512, JSON_THROW_ON_ERROR);
                }

                throw InvalidEventException::idempotencyKeyReused();
            }

            $timezone = (string) $accountState->timezone;
            $draft = self::validated($command->name, $command->description, $command->startLocal, $command->endLocal, $timezone);

            $eventId = (string) Str::uuid();
            $now = now();
            $nextRevision = (int) $accountState->account_revision + 1;

            DB::table('events')->insert([
                'id' => $eventId,
                'owner_id' => $command->ownerId,
                'name' => $draft['name'],
                'description' => $draft['description'],
                'starts_at' => $draft['interval']->startsAt->format('Y-m-d H:i:sP'),
                'ends_at' => $draft['interval']->endsAt->format('Y-m-d H:i:sP'),
                'row_version' => 1,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            DB::table('account_states')
                ->where('owner_id', $command->ownerId)
                ->update(['account_revision' => $nextRevision]);

            $event = $this->events->find($command->ownerId, $eventId, $timezone);
            if ($event === null) {
                throw new LogicException('The created event could not be read back.');
            }

            $responsePayload = [
                'event' => $event,
                'account_revision' => $nextRevision,
                'data_epoch' => (int) $accountState->data_epoch,
            ];

            DB::table('mutation_commands')->insert([
                'owner_id' => $command->ownerId,
                'data_epoch' => (int) $accountState->data_epoch,
                'command_id' => $command->commandId,
                'command_type' => 'create_event',
                'request_hash' => $requestHash,
                'resource_id' => $eventId,
                'response_payload' => json_encode($responsePayload, JSON_THROW_ON_ERROR),
                'response_status' => 201,
                'created_at' => $now,
            ]);

            return $responsePayload;
        });
    }

    /**
     * Every field rule of an event write, reported together: name and
     * description after trimming, and the account-local interval.
     *
     * @return array{name: string, description: ?string, interval: EventInterval}
     *
     * @throws InvalidEventException with field errors
     */
    public static function validated(string $name, ?string $description, string $startLocal, string $endLocal, string $timezone): array
    {
        $text = InvalidEventException::checkText($name, $description);
        $errors = $text['errors'];

        $interval = null;
        try {
            $interval = EventInterval::fromLocal($startLocal, $endLocal, $timezone);
        } catch (InvalidEventException $exception) {
            $errors = [...$errors, ...$exception->errors];
        }

        if ($errors !== [] || $interval === null) {
            throw InvalidEventException::fields($errors);
        }

        return ['name' => $text['name'], 'description' => $text['description'], 'interval' => $interval];
    }
}

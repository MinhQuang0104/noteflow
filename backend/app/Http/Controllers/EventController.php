<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Modules\Events\Application\Commands\CreateEventCommand;
use App\Modules\Events\Application\Commands\DeleteEventCommand;
use App\Modules\Events\Application\Commands\UpdateEventCommand;
use App\Modules\Events\Application\UseCases\CreateEventUseCase;
use App\Modules\Events\Application\UseCases\DeleteEventUseCase;
use App\Modules\Events\Application\UseCases\GetEventQuery;
use App\Modules\Events\Application\UseCases\GetEventsInRangeQuery;
use App\Modules\Events\Application\UseCases\UpdateEventUseCase;
use App\Modules\Events\Domain\Exceptions\InvalidEventException;
use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;

/**
 * @phpstan-import-type EventView from GetEventQuery
 */
final class EventController extends Controller
{
    private const COMMAND_RULES = [
        'command_id' => ['required', 'string', 'uuid'],
        'data_epoch' => ['required', 'integer', 'min:1'],
    ];

    private const BASE_VERSION_RULES = [
        'base_version' => ['required', 'integer', 'min:1'],
    ];

    /**
     * The owner's events intersecting the account-local days from
     * (inclusive) to to (exclusive). from and to are the only accepted query
     * parameters.
     */
    public function index(Request $request, GetEventsInRangeQuery $query): JsonResponse
    {
        /** @var array<string, mixed> $parameters */
        $parameters = $request->query->all();

        $errors = [];
        foreach (array_keys($parameters) as $field) {
            if ($field !== 'from' && $field !== 'to') {
                $errors[$field] = ["The {$field} field is not allowed."];
            }
        }
        foreach (['from', 'to'] as $field) {
            if (! array_key_exists($field, $parameters)) {
                $errors[$field] = ["The {$field} field is required."];
            } elseif (! is_string($parameters[$field])) {
                $errors[$field] = ["The {$field} field must be a date (YYYY-MM-DD)."];
            }
        }

        $from = $parameters['from'] ?? null;
        $to = $parameters['to'] ?? null;
        if ($errors !== [] || ! is_string($from) || ! is_string($to)) {
            return $this->validationError($errors);
        }

        return $this->handle(fn (): JsonResponse => response()->json(
            $query->execute($this->owner($request)->id, $from, $to),
        ));
    }

    public function show(Request $request, string $id, GetEventQuery $query): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return $this->notFound();
        }

        $event = $query->execute($this->owner($request)->id, strtolower($id));

        return $event === null ? $this->notFound() : response()->json(['event' => $event]);
    }

    public function store(Request $request, CreateEventUseCase $useCase): JsonResponse
    {
        $payload = $this->validatedPayload($request, self::COMMAND_RULES, true, false);
        if ($payload instanceof JsonResponse) {
            return $payload;
        }

        return $this->handle(function () use ($request, $payload, $useCase): JsonResponse {
            $result = $useCase->execute(new CreateEventCommand(
                ownerId: $this->owner($request)->id,
                commandId: (string) $payload['command_id'],
                dataEpoch: (int) $payload['data_epoch'],
                name: (string) $payload['name'],
                description: self::description($payload),
                startLocal: (string) $payload['start_local'],
                endLocal: (string) $payload['end_local'],
            ));

            return response()->json($result, 201);
        });
    }

    public function update(Request $request, string $id, UpdateEventUseCase $useCase): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return $this->notFound();
        }

        $payload = $this->validatedPayload($request, [...self::COMMAND_RULES, ...self::BASE_VERSION_RULES], true, true);
        if ($payload instanceof JsonResponse) {
            return $payload;
        }

        return $this->handle(function () use ($request, $id, $payload, $useCase): JsonResponse {
            $result = $useCase->execute(new UpdateEventCommand(
                ownerId: $this->owner($request)->id,
                eventId: strtolower($id),
                commandId: (string) $payload['command_id'],
                dataEpoch: (int) $payload['data_epoch'],
                baseVersion: (int) $payload['base_version'],
                name: (string) $payload['name'],
                description: self::description($payload),
                startLocal: (string) $payload['start_local'],
                endLocal: (string) $payload['end_local'],
            ));

            if ($result === null) {
                return $this->notFound();
            }

            if (isset($result['conflict'])) {
                return $this->versionConflict($result['conflict']);
            }

            return response()->json($result);
        });
    }

    public function destroy(Request $request, string $id, DeleteEventUseCase $useCase): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return $this->notFound();
        }

        $payload = $this->validatedPayload($request, [...self::COMMAND_RULES, ...self::BASE_VERSION_RULES], false, false);
        if ($payload instanceof JsonResponse) {
            return $payload;
        }

        return $this->handle(function () use ($request, $id, $payload, $useCase): JsonResponse {
            $result = $useCase->execute(new DeleteEventCommand(
                ownerId: $this->owner($request)->id,
                eventId: strtolower($id),
                commandId: (string) $payload['command_id'],
                dataEpoch: (int) $payload['data_epoch'],
                baseVersion: (int) $payload['base_version'],
            ));

            if ($result === null) {
                return $this->notFound();
            }

            if (isset($result['conflict'])) {
                return $this->versionConflict($result['conflict']);
            }

            return response()->json($result);
        });
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private static function description(array $payload): ?string
    {
        $value = $payload['description'] ?? null;

        return is_string($value) ? $value : null;
    }

    /**
     * A stale base_version: the current event travels with the problem so the
     * client keeps its input and shows the saved values.
     *
     * @param  EventView  $current
     */
    private function versionConflict(array $current): JsonResponse
    {
        return response()->json([
            'code' => 'version_conflict',
            'message' => 'The event has been updated by another session or device.',
            'resource_id' => $current['id'],
            'current_version' => $current['row_version'],
            'current_snapshot' => $current,
        ], 409, ['Content-Type' => 'application/problem+json']);
    }

    private function owner(Request $request): User
    {
        /** @var User $owner */
        $owner = $request->user();

        return $owner;
    }

    /**
     * Reads the raw JSON body, rejects unknown fields, validates the command
     * fields and, with content, requires name, start_local and end_local as
     * strings and description as a string or null (required only when
     * $descriptionRequired). The domain applies trimming, lengths and the
     * time rules.
     *
     * @param  array<string, list<string>>  $rules
     * @return array<string, mixed>|JsonResponse
     */
    private function validatedPayload(Request $request, array $rules, bool $withContent, bool $descriptionRequired): array|JsonResponse
    {
        $content = $request->getContent();
        $payload = $content === '' ? [] : json_decode($content, true);
        if (! is_array($payload) || ($payload !== [] && array_is_list($payload))) {
            return $this->validationError(['request' => ['The request body must be a JSON object.']]);
        }

        /** @var array<string, mixed> $payload */
        $contentFields = $withContent ? ['name', 'start_local', 'end_local', 'description'] : [];
        $unexpected = array_diff(array_keys($payload), [...array_keys($rules), ...$contentFields]);
        if ($unexpected !== []) {
            $errors = [];
            foreach ($unexpected as $field) {
                $errors[$field] = ["The {$field} field is not allowed."];
            }

            return $this->validationError($errors);
        }

        $validator = Validator::make($payload, $rules);
        /** @var array<string, list<string>> $errors */
        $errors = $validator->errors()->toArray();

        if ($withContent) {
            foreach (['name', 'start_local', 'end_local'] as $field) {
                $error = $this->textError($field, $payload, false);
                if ($error !== null) {
                    $errors[$field] = [$error];
                }
            }

            if ($descriptionRequired || array_key_exists('description', $payload)) {
                $error = $this->textError('description', $payload, true);
                if ($error !== null) {
                    $errors['description'] = [$error];
                }
            }
        }

        return $errors === [] ? $payload : $this->validationError($errors);
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private function textError(string $field, array $payload, bool $nullable): ?string
    {
        if (! array_key_exists($field, $payload)) {
            return "The {$field} field is required.";
        }

        $value = $payload[$field];
        if ($value === null && $nullable) {
            return null;
        }

        if (! is_string($value)) {
            return $nullable ? "The {$field} field must be a string or null." : "The {$field} field must be a string.";
        }

        if (! mb_check_encoding($value, 'UTF-8') || str_contains($value, "\0")) {
            return "The {$field} field must be valid text without a null character.";
        }

        return null;
    }

    /**
     * @param  Closure(): JsonResponse  $action
     */
    private function handle(Closure $action): JsonResponse
    {
        try {
            return $action();
        } catch (InvalidEventException $e) {
            if ($e->isFieldError()) {
                return $this->validationError($e->errors);
            }

            $status = $e->reason === InvalidEventException::WRITE_FENCE_ACTIVE ? 423 : 409;

            return response()->json([
                'code' => $e->reason,
                'message' => $e->getMessage(),
            ], $status, ['Content-Type' => 'application/problem+json']);
        }
    }

    /**
     * @param  array<string, list<string>>  $errors
     */
    private function validationError(array $errors): JsonResponse
    {
        return response()->json([
            'message' => 'Validation failed',
            'errors' => $errors,
        ], 422);
    }

    private function notFound(): JsonResponse
    {
        return response()->json(['message' => 'Event not found'], 404);
    }
}

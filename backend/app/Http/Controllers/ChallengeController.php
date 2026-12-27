<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Modules\Challenges\Application\Commands\ArchiveChallengeCommand;
use App\Modules\Challenges\Application\Commands\CreateChallengeCommand;
use App\Modules\Challenges\Application\Commands\UpdateChallengeMetadataCommand;
use App\Modules\Challenges\Application\UseCases\ArchiveChallengeUseCase;
use App\Modules\Challenges\Application\UseCases\CreateChallengeUseCase;
use App\Modules\Challenges\Application\UseCases\GetChallengeDetailQuery;
use App\Modules\Challenges\Application\UseCases\GetChallengeListQuery;
use App\Modules\Challenges\Application\UseCases\UpdateChallengeMetadataUseCase;
use App\Modules\Challenges\Domain\Exceptions\ChallengeArchivedException;
use App\Modules\Challenges\Domain\Exceptions\IdempotencyKeyReusedException;
use App\Modules\Challenges\Domain\Exceptions\InvalidChallengeNameException;
use App\Modules\Challenges\Domain\Exceptions\InvalidTargetDaysException;
use App\Modules\Challenges\Domain\Exceptions\StaleDataEpochException;
use App\Modules\Challenges\Domain\Exceptions\VersionConflictException;
use App\Modules\Challenges\Domain\Exceptions\WriteFenceActiveException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class ChallengeController extends Controller
{
    /** In code points, for new input only: a longer stored description stays readable and exportable. */
    private const DESCRIPTION_MAX_LENGTH = 5000;

    /** Active challenges by default; status=archived lists archived ones. */
    public function index(Request $request, GetChallengeListQuery $query): JsonResponse
    {
        /** @var User $owner */
        $owner = $request->user();

        // Read the raw query so an empty or repeated status is an error, not the default.
        $parameters = $request->query->all();
        $status = array_key_exists('status', $parameters) ? $parameters['status'] : GetChallengeListQuery::STATUS_ACTIVE;
        if ($status !== GetChallengeListQuery::STATUS_ACTIVE && $status !== GetChallengeListQuery::STATUS_ARCHIVED) {
            return response()->json([
                'message' => 'Validation failed',
                'errors' => ['status' => ['The status must be active or archived.']],
            ], 422);
        }

        return response()->json([
            'challenges' => $query->execute($owner->id, $status),
        ]);
    }

    public function store(Request $request, CreateChallengeUseCase $useCase): JsonResponse
    {
        /** @var User $owner */
        $owner = $request->user();

        $errors = self::fieldErrors($request, [
            'command_id' => ['required', 'string', 'uuid'],
            'data_epoch' => ['required', 'integer', 'min:1'],
            'name' => ['required', 'string', 'not_regex:/\x00/'],
            'description' => ['nullable', 'string', 'not_regex:/\x00/'],
            'target_days' => ['required', 'integer', 'min:1', 'max:7'],
        ]);
        if ($errors !== []) {
            return self::validationFailed($errors);
        }
        $name = trim((string) $request->input('name'));

        try {
            $result = $useCase->execute(new CreateChallengeCommand(
                ownerId: $owner->id,
                commandId: (string) $request->input('command_id'),
                dataEpoch: (int) $request->input('data_epoch'),
                name: $name,
                description: $request->has('description') && $request->input('description') !== null ? (string) $request->input('description') : null,
                targetDays: (int) $request->input('target_days'),
            ));

            return response()->json(self::withArchivedOn($result), 201);
        } catch (WriteFenceActiveException $e) {
            return response()->json([
                'code' => 'write_fence_active',
                'message' => $e->getMessage(),
            ], 423, ['Content-Type' => 'application/problem+json']);
        } catch (StaleDataEpochException $e) {
            return response()->json([
                'code' => 'stale_data_epoch',
                'message' => $e->getMessage(),
            ], 409, ['Content-Type' => 'application/problem+json']);
        } catch (IdempotencyKeyReusedException $e) {
            return response()->json([
                'code' => 'idempotency_key_reused',
                'message' => $e->getMessage(),
            ], 409, ['Content-Type' => 'application/problem+json']);
        } catch (InvalidTargetDaysException $e) {
            return response()->json([
                'message' => 'Validation failed',
                'errors' => ['target_days' => [$e->getMessage()]],
            ], 422);
        } catch (InvalidChallengeNameException $e) {
            return response()->json([
                'message' => 'Validation failed',
                'errors' => ['name' => [$e->getMessage()]],
            ], 422);
        }
    }

    public function show(Request $request, string $id, GetChallengeDetailQuery $query): JsonResponse
    {
        $id = self::challengeId($id);
        if ($id === null) {
            return self::challengeNotFound();
        }

        /** @var User $owner */
        $owner = $request->user();

        $detail = $query->execute($owner->id, $id);
        if ($detail === null) {
            return self::challengeNotFound();
        }

        return response()->json(['challenge' => $detail]);
    }

    public function update(Request $request, string $id, UpdateChallengeMetadataUseCase $useCase): JsonResponse
    {
        $id = self::challengeId($id);
        if ($id === null) {
            return self::challengeNotFound();
        }

        /** @var User $owner */
        $owner = $request->user();

        $errors = self::fieldErrors($request, [
            'command_id' => ['required', 'string', 'uuid'],
            'data_epoch' => ['required', 'integer', 'min:1'],
            'base_version' => ['required', 'integer', 'min:1'],
            'name' => ['required', 'string', 'not_regex:/\x00/'],
            'description' => ['nullable', 'string', 'not_regex:/\x00/'],
        ]);
        if ($errors !== []) {
            return self::validationFailed($errors);
        }
        $name = trim((string) $request->input('name'));

        try {
            $result = $useCase->execute(new UpdateChallengeMetadataCommand(
                ownerId: $owner->id,
                challengeId: $id,
                commandId: (string) $request->input('command_id'),
                dataEpoch: (int) $request->input('data_epoch'),
                baseVersion: (int) $request->input('base_version'),
                name: $name,
                description: $request->has('description') && $request->input('description') !== null ? (string) $request->input('description') : null,
            ));

            if ($result === null) {
                return self::challengeNotFound();
            }

            return response()->json(self::withArchivedOn($result), 200);
        } catch (ChallengeArchivedException $e) {
            return $e->render();
        } catch (WriteFenceActiveException $e) {
            return response()->json([
                'code' => 'write_fence_active',
                'message' => $e->getMessage(),
            ], 423, ['Content-Type' => 'application/problem+json']);
        } catch (StaleDataEpochException $e) {
            return response()->json([
                'code' => 'stale_data_epoch',
                'message' => $e->getMessage(),
            ], 409, ['Content-Type' => 'application/problem+json']);
        } catch (IdempotencyKeyReusedException $e) {
            return response()->json([
                'code' => 'idempotency_key_reused',
                'message' => $e->getMessage(),
            ], 409, ['Content-Type' => 'application/problem+json']);
        } catch (VersionConflictException $e) {
            return response()->json([
                'code' => 'version_conflict',
                'message' => $e->getMessage(),
                'resource_id' => $e->resourceId,
                'current_version' => $e->currentVersion,
                'current_snapshot' => $e->currentSnapshot,
            ], 409, ['Content-Type' => 'application/problem+json']);
        } catch (InvalidChallengeNameException $e) {
            return response()->json([
                'message' => 'Validation failed',
                'errors' => ['name' => [$e->getMessage()]],
            ], 422);
        }
    }

    /** End the challenge on account-today; there is no reopen. */
    public function archive(Request $request, string $id, ArchiveChallengeUseCase $useCase): JsonResponse
    {
        $id = self::challengeId($id);
        if ($id === null) {
            return self::challengeNotFound();
        }

        /** @var User $owner */
        $owner = $request->user();

        $errors = self::fieldErrors($request, [
            'command_id' => ['required', 'string', 'uuid'],
            'data_epoch' => ['required', 'integer', 'min:1'],
            'base_version' => ['required', 'integer', 'min:1'],
        ]);
        if ($errors !== []) {
            return self::validationFailed($errors);
        }

        try {
            $result = $useCase->execute(new ArchiveChallengeCommand(
                ownerId: $owner->id,
                challengeId: $id,
                commandId: (string) $request->input('command_id'),
                dataEpoch: (int) $request->input('data_epoch'),
                baseVersion: (int) $request->input('base_version'),
            ));
            if ($result === null) {
                return self::challengeNotFound();
            }

            return response()->json($result);
        } catch (ChallengeArchivedException $e) {
            return $e->render();
        } catch (WriteFenceActiveException $e) {
            return response()->json(['code' => 'write_fence_active', 'message' => $e->getMessage()], 423, ['Content-Type' => 'application/problem+json']);
        } catch (StaleDataEpochException $e) {
            return response()->json(['code' => 'stale_data_epoch', 'message' => $e->getMessage()], 409, ['Content-Type' => 'application/problem+json']);
        } catch (IdempotencyKeyReusedException $e) {
            return response()->json(['code' => 'idempotency_key_reused', 'message' => $e->getMessage()], 409, ['Content-Type' => 'application/problem+json']);
        } catch (VersionConflictException $e) {
            return response()->json([
                'code' => 'version_conflict',
                'message' => $e->getMessage(),
                'resource_id' => $e->resourceId,
                'current_version' => $e->currentVersion,
                'current_snapshot' => $e->currentSnapshot,
            ], 409, ['Content-Type' => 'application/problem+json']);
        }
    }

    /**
     * Unknown fields first, then the declared rules, then the trimmed name and
     * the description limit in code points when the rules declare them.
     *
     * @param  array<string, list<string>>  $rules
     * @return array<array-key, list<string>>
     */
    private static function fieldErrors(Request $request, array $rules): array
    {
        $errors = self::unknownNameErrors($request->all(), array_keys($rules)) ?: self::ruleErrors($request->all(), $rules);
        if ($errors !== []) {
            return $errors;
        }

        if (isset($rules['name'])) {
            $name = trim((string) $request->input('name'));
            if ($name === '' || mb_strlen($name) > 255) {
                $errors['name'] = ['Challenge name must be non-empty and less than 255 characters.'];
            }
        }
        if (isset($rules['description']) && mb_strlen(trim((string) $request->input('description'))) > self::DESCRIPTION_MAX_LENGTH) {
            $errors['description'] = ['Mô tả tối đa '.self::DESCRIPTION_MAX_LENGTH.' ký tự.'];
        }

        return $errors;
    }

    /**
     * Every challenge snapshot carries archived_on. A create is never archived, and an
     * acknowledgement stored before archive existed was written while archived_on was null.
     *
     * @template T of array{challenge: array<string, mixed>}
     *
     * @param  T  $result
     * @return T
     */
    private static function withArchivedOn(array $result): array
    {
        $result['challenge'] += ['archived_on' => null];

        return $result;
    }
}

<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Modules\Challenges\Application\Commands\CancelPendingTargetCommand;
use App\Modules\Challenges\Application\Commands\SetPendingTargetCommand;
use App\Modules\Challenges\Application\UseCases\CancelPendingTargetUseCase;
use App\Modules\Challenges\Application\UseCases\SetPendingTargetUseCase;
use App\Modules\Challenges\Domain\Exceptions\IdempotencyKeyReusedException;
use App\Modules\Challenges\Domain\Exceptions\StaleDataEpochException;
use App\Modules\Challenges\Domain\Exceptions\VersionConflictException;
use App\Modules\Challenges\Domain\Exceptions\WriteFenceActiveException;
use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;

/**
 * The one pending target of a challenge (Story 3.5): PUT sets or replaces it, effective the
 * Monday after the server account-today; DELETE cancels it. A challenge_archived problem
 * renders itself (ChallengeArchivedException).
 */
final class ChallengeTargetController extends Controller
{
    public function set(Request $request, string $id, SetPendingTargetUseCase $useCase): JsonResponse
    {
        return $this->handle($request, $id, ['target_days'], fn (User $owner): ?array => $useCase->execute(new SetPendingTargetCommand(
            ownerId: $owner->id,
            challengeId: $id,
            commandId: (string) $request->input('command_id'),
            dataEpoch: (int) $request->input('data_epoch'),
            baseVersion: (int) $request->input('base_version'),
            targetDays: (int) $request->input('target_days'),
        )));
    }

    public function cancel(Request $request, string $id, CancelPendingTargetUseCase $useCase): JsonResponse
    {
        return $this->handle($request, $id, [], fn (User $owner): ?array => $useCase->execute(new CancelPendingTargetCommand(
            ownerId: $owner->id,
            challengeId: $id,
            commandId: (string) $request->input('command_id'),
            dataEpoch: (int) $request->input('data_epoch'),
            baseVersion: (int) $request->input('base_version'),
        )));
    }

    /**
     * @param  list<'target_days'>  $extraFields
     * @param  Closure(User): (array<string, mixed>|null)  $execute
     */
    private function handle(Request $request, string $id, array $extraFields, Closure $execute): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json(['message' => 'Challenge not found'], 404);
        }

        /** @var User $owner */
        $owner = $request->user();

        $allowed = ['command_id', 'data_epoch', 'base_version', ...$extraFields];
        $unexpected = array_diff(array_keys($request->all()), $allowed);
        if (! empty($unexpected)) {
            $errors = [];
            foreach ($unexpected as $field) {
                $errors[$field] = ["The {$field} field is not allowed."];
            }

            return response()->json(['message' => 'Validation failed', 'errors' => $errors], 422);
        }

        $rules = [
            'command_id' => ['required', 'string', 'uuid'],
            'data_epoch' => ['required', 'integer', 'min:1'],
            'base_version' => ['required', 'integer', 'min:1'],
        ];
        if ($extraFields !== []) {
            $rules['target_days'] = ['required', 'integer', 'min:1', 'max:7'];
        }
        $errors = Validator::make($request->all(), $rules)->errors()->toArray();
        // JSON integers only: "1" and 1.0 are not accepted as a version, epoch or target.
        foreach (['data_epoch', 'base_version', ...$extraFields] as $field) {
            if ($request->has($field) && ! is_int($request->input($field)) && ! isset($errors[$field])) {
                $errors[$field] = ["The {$field} field must be a JSON integer."];
            }
        }
        if ($errors !== []) {
            return response()->json(['message' => 'Validation failed', 'errors' => $errors], 422);
        }

        try {
            $result = $execute($owner);
            if ($result === null) {
                return response()->json(['message' => 'Challenge not found'], 404);
            }

            return response()->json($result);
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
}

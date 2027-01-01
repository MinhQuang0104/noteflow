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

/**
 * The one pending target of a challenge (Story 3.5): PUT sets or replaces it, effective the
 * Monday after the server account-today; DELETE cancels it. A challenge_archived problem
 * renders itself (ChallengeArchivedException).
 */
final class ChallengeTargetController extends Controller
{
    public function set(Request $request, string $id, SetPendingTargetUseCase $useCase): JsonResponse
    {
        return $this->handle($request, $id, ['target_days' => ['required', 'integer', 'min:1', 'max:7']], fn (User $owner, string $challengeId): ?array => $useCase->execute(new SetPendingTargetCommand(
            ownerId: $owner->id,
            challengeId: $challengeId,
            commandId: (string) $request->input('command_id'),
            dataEpoch: (int) $request->input('data_epoch'),
            baseVersion: (int) $request->input('base_version'),
            targetDays: (int) $request->input('target_days'),
        )));
    }

    public function cancel(Request $request, string $id, CancelPendingTargetUseCase $useCase): JsonResponse
    {
        return $this->handle($request, $id, [], fn (User $owner, string $challengeId): ?array => $useCase->execute(new CancelPendingTargetCommand(
            ownerId: $owner->id,
            challengeId: $challengeId,
            commandId: (string) $request->input('command_id'),
            dataEpoch: (int) $request->input('data_epoch'),
            baseVersion: (int) $request->input('base_version'),
        )));
    }

    /**
     * @param  array<string, list<string>>  $extraRules
     * @param  Closure(User, string): (array<string, mixed>|null)  $execute  Called with the owner and the lower-case challenge ID.
     */
    private function handle(Request $request, string $id, array $extraRules, Closure $execute): JsonResponse
    {
        $id = self::challengeId($id);
        if ($id === null) {
            return self::challengeNotFound();
        }

        /** @var User $owner */
        $owner = $request->user();

        $rules = [
            'command_id' => ['required', 'string', 'uuid'],
            'data_epoch' => ['required', 'integer', 'min:1'],
            'base_version' => ['required', 'integer', 'min:1'],
            ...$extraRules,
        ];
        $errors = self::unknownNameErrors($request->all(), array_keys($rules)) ?: self::ruleErrors($request->all(), $rules);
        if ($errors !== []) {
            return self::validationFailed($errors);
        }

        try {
            $result = $execute($owner, $id);
            if ($result === null) {
                return self::challengeNotFound();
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

<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Modules\Challenges\Application\Commands\MarkCompletionCommand;
use App\Modules\Challenges\Application\UseCases\MarkCompletionUseCase;
use App\Modules\Challenges\Domain\Exceptions\IdempotencyKeyReusedException;
use App\Modules\Challenges\Domain\Exceptions\InvalidCompletionDayException;
use App\Modules\Challenges\Domain\Exceptions\StaleDataEpochException;
use App\Modules\Challenges\Domain\Exceptions\VersionConflictException;
use App\Modules\Challenges\Domain\Exceptions\WriteFenceActiveException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;

final class ChallengeCompletionController extends Controller
{
    private const DAY_OUTSIDE_WINDOW = 'The day must be from the challenge start date to the account-today date.';

    /** Done (is_done true) or undo (is_done false) for one day inside the challenge day window. */
    public function mark(Request $request, string $id, string $date, MarkCompletionUseCase $useCase): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json(['message' => 'Challenge not found'], 404);
        }

        /** @var User $owner */
        $owner = $request->user();
        $allowed = ['command_id', 'data_epoch', 'is_done', 'base_completion_version'];
        $unexpected = array_diff(array_keys($request->all()), $allowed);
        if (! empty($unexpected)) {
            $errors = [];
            foreach ($unexpected as $field) {
                $errors[$field] = ["The {$field} field is not allowed."];
            }

            return response()->json(['message' => 'Validation failed', 'errors' => $errors], 422);
        }

        $validator = Validator::make($request->all(), [
            'command_id' => ['required', 'string', 'uuid'],
            'data_epoch' => ['required', 'integer', 'min:1'],
            'is_done' => ['required', 'boolean'],
            'base_completion_version' => ['required', 'integer', 'min:0'],
        ]);
        $errors = $validator->errors()->toArray();
        // JSON booleans only: "true", 1 and similar loose forms are not accepted.
        if ($request->has('is_done') && ! is_bool($request->input('is_done')) && ! isset($errors['is_done'])) {
            $errors['is_done'] = ['The is_done field must be a JSON boolean.'];
        }
        // JSON integers only: "2" and 2.0 are not accepted as a version.
        if ($request->has('base_completion_version') && ! is_int($request->input('base_completion_version'))
            && ! isset($errors['base_completion_version'])) {
            $errors['base_completion_version'] = ['The base_completion_version field must be a JSON integer.'];
        }
        if ($errors !== []) {
            return response()->json(['message' => 'Validation failed', 'errors' => $errors], 422);
        }

        try {
            $result = $useCase->execute(new MarkCompletionCommand(
                ownerId: $owner->id,
                challengeId: $id,
                localDate: $date,
                commandId: (string) $request->input('command_id'),
                dataEpoch: (int) $request->input('data_epoch'),
                isDone: (bool) $request->input('is_done'),
                baseCompletionVersion: (int) $request->input('base_completion_version'),
            ));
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
        } catch (InvalidCompletionDayException) {
            return response()->json(['message' => 'Validation failed', 'errors' => ['local_date' => [self::DAY_OUTSIDE_WINDOW]]], 422);
        }
    }
}

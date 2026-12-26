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

final class ChallengeCompletionController extends Controller
{
    private const DAY_OUTSIDE_WINDOW = 'The day must be from the challenge start date to the account-today date.';

    /** Done (is_done true) or undo (is_done false) for one day inside the challenge day window. */
    public function mark(Request $request, string $id, string $date, MarkCompletionUseCase $useCase): JsonResponse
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
            'is_done' => ['required', 'boolean'],
            'base_completion_version' => ['required', 'integer', 'min:0'],
        ];
        $unknown = self::unknownNameErrors($request->all(), array_keys($rules));
        if ($unknown !== []) {
            return self::validationFailed($unknown);
        }

        $errors = self::ruleErrors($request->all(), $rules);
        // JSON booleans only: "true", 1 and similar loose forms are not accepted.
        if ($request->has('is_done') && ! is_bool($request->input('is_done')) && ! isset($errors['is_done'])) {
            $errors['is_done'] = ['The is_done field must be a JSON boolean.'];
        }
        if ($errors !== []) {
            return self::validationFailed($errors);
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
        } catch (InvalidCompletionDayException) {
            return self::validationFailed(['local_date' => [self::DAY_OUTSIDE_WINDOW]]);
        }
    }
}

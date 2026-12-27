<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Modules\Challenges\Application\UseCases\GetChallengeProgressSummaryQuery;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class ChallengeProgressController extends Controller
{
    public function show(Request $request, string $id, GetChallengeProgressSummaryQuery $query): JsonResponse
    {
        $id = self::challengeId($id);
        if ($id === null) {
            return self::challengeNotFound();
        }

        /** @var User $owner */
        $owner = $request->user();
        $summary = $query->execute($owner->id, $id);
        if ($summary === null) {
            return self::challengeNotFound();
        }

        return response()->json($summary);
    }
}

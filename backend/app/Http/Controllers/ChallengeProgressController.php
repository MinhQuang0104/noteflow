<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Modules\Challenges\Application\UseCases\GetChallengeProgressSummaryQuery;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

final class ChallengeProgressController extends Controller
{
    public function show(Request $request, string $id, GetChallengeProgressSummaryQuery $query): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json(['message' => 'Challenge not found'], 404);
        }

        /** @var User $owner */
        $owner = $request->user();
        $summary = $query->execute($owner->id, $id);
        if ($summary === null) {
            return response()->json(['message' => 'Challenge not found'], 404);
        }

        return response()->json($summary);
    }
}

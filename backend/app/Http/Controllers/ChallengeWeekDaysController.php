<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Modules\Challenges\Application\UseCases\GetChallengeWeekDaysQuery;
use App\Modules\Challenges\Domain\ChallengeDayWindow;
use DateTimeImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

final class ChallengeWeekDaysController extends Controller
{
    public function show(Request $request, string $id, string $weekStart, GetChallengeWeekDaysQuery $query): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json(['message' => 'Challenge not found'], 404);
        }
        if (! ChallengeDayWindow::isCalendarDate($weekStart)
            || (new DateTimeImmutable($weekStart))->format('N') !== '1') {
            return response()->json([
                'message' => 'Validation failed',
                'errors' => ['week_start' => ['The week_start must be a Monday date (YYYY-MM-DD).']],
            ], 422);
        }

        /** @var User $owner */
        $owner = $request->user();
        $result = $query->execute($owner->id, $id, $weekStart);
        if ($result === null) {
            return response()->json(['message' => 'Challenge not found'], 404);
        }

        return response()->json($result);
    }
}

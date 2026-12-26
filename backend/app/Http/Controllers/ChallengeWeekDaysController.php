<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Modules\Challenges\Application\UseCases\GetChallengeWeekDaysQuery;
use App\Modules\Challenges\Domain\ChallengeDayWindow;
use DateTimeImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class ChallengeWeekDaysController extends Controller
{
    public function show(Request $request, string $id, string $weekStart, GetChallengeWeekDaysQuery $query): JsonResponse
    {
        $id = self::challengeId($id);
        if ($id === null) {
            return self::challengeNotFound();
        }
        if (! ChallengeDayWindow::isCalendarDate($weekStart)
            || (new DateTimeImmutable($weekStart))->format('N') !== '1') {
            return self::validationFailed(['week_start' => ['The week_start must be a Monday date (YYYY-MM-DD).']]);
        }

        /** @var User $owner */
        $owner = $request->user();
        $result = $query->execute($owner->id, $id, $weekStart);
        if ($result === null) {
            return self::challengeNotFound();
        }

        return response()->json($result);
    }
}

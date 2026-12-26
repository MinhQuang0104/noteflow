<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Modules\Challenges\Application\UseCases\GetCompletionsInRangeQuery;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class ChallengeCompletionRangeController extends Controller
{
    /**
     * The owner's Done records on the account-local days from (inclusive) to
     * to (exclusive), at most 42 days. from and to are the only accepted query
     * parameters; every bad parameter is a field problem.
     */
    public function index(Request $request, GetCompletionsInRangeQuery $query): JsonResponse
    {
        /** @var array<string, mixed> $parameters */
        $parameters = $request->query->all();

        $errors = self::unknownNameErrors($parameters, ['from', 'to']);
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
            return self::validationFailed($errors);
        }

        $spanErrors = GetCompletionsInRangeQuery::errorsFor($from, $to);
        if ($spanErrors !== []) {
            return self::validationFailed($spanErrors);
        }

        /** @var User $owner */
        $owner = $request->user();

        return response()->json($query->execute($owner->id, $from, $to));
    }
}

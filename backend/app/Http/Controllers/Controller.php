<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;

abstract class Controller
{
    /**
     * One error per name in the request that the endpoint does not know, keyed
     * by that name. A name comes from the client and may hold invalid UTF-8,
     * which JSON cannot carry, so it is cleaned before it is echoed.
     *
     * @param  array<mixed>  $input  The request fields or query parameters by name.
     * @param  list<string>  $allowed
     * @return array<array-key, list<string>>
     */
    protected static function unknownNameErrors(array $input, array $allowed, string $kind = 'field'): array
    {
        $errors = [];
        foreach (array_diff(array_keys($input), $allowed) as $name) {
            $clean = mb_scrub((string) $name, 'UTF-8');
            $errors[$clean] = ["The {$clean} {$kind} is not allowed."];
        }

        return $errors;
    }

    /**
     * The errors of the declared fields. An integer rule means a JSON integer
     * here: text such as "1", a boolean and 1.0 are refused, which Laravel's
     * integer rule alone lets through.
     *
     * @param  array<mixed>  $input
     * @param  array<string, list<string>>  $rules
     * @return array<string, list<string>>
     */
    protected static function ruleErrors(array $input, array $rules): array
    {
        /** @var array<string, list<string>> $errors */
        $errors = Validator::make($input, $rules)->errors()->toArray();
        foreach ($rules as $field => $fieldRules) {
            if (in_array('integer', $fieldRules, true) && array_key_exists($field, $input)
                && ! is_int($input[$field]) && ! isset($errors[$field])) {
                $errors[$field] = ["The {$field} field must be a JSON integer."];
            }
        }

        return $errors;
    }

    /**
     * The 422 answer with errors by field. The object cast keeps the errors a
     * JSON object when a refused name is a number.
     *
     * @param  array<array-key, list<string>>  $errors
     */
    protected static function validationFailed(array $errors, string $message = 'Validation failed'): JsonResponse
    {
        return response()->json(['message' => $message, 'errors' => (object) $errors], 422);
    }

    /**
     * The challenge ID of a route in its stored, lower-case form, or null when
     * it is not a UUID. Every comparison, write and answer uses this form.
     */
    protected static function challengeId(string $routeId): ?string
    {
        return Str::isUuid($routeId) ? strtolower($routeId) : null;
    }

    protected static function challengeNotFound(): JsonResponse
    {
        return response()->json(['message' => 'Challenge not found'], 404);
    }
}

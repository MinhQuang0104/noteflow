<?php

namespace App\Modules\Backup\Domain;

/**
 * Canonical JSON for backup integrity (AD-9): object keys sorted by byte
 * order at every depth, list order kept, no insignificant whitespace, UTF-8
 * and slashes unescaped. payload_sha256 is the SHA-256 of this text, so the
 * same data in any key order has the same digest and any change of a value
 * changes it.
 */
final class CanonicalJson
{
    private const FLAGS = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR;

    public static function encode(mixed $value): string
    {
        return json_encode(self::normalize($value), self::FLAGS);
    }

    public static function sha256(mixed $value): string
    {
        return hash('sha256', self::encode($value));
    }

    private static function normalize(mixed $value): mixed
    {
        if (! is_array($value)) {
            return $value;
        }

        if (array_is_list($value)) {
            return array_map(self::normalize(...), $value);
        }

        $sorted = [];
        foreach ($value as $key => $item) {
            $sorted[(string) $key] = self::normalize($item);
        }
        ksort($sorted, SORT_STRING);

        // An object whose keys are all numeric strings would encode as a list
        // once PHP turns the keys into integers; an object keeps its braces.
        return (object) $sorted;
    }
}

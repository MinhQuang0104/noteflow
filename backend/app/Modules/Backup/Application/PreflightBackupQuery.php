<?php

namespace App\Modules\Backup\Application;

use App\Modules\Backup\Domain\BackupValidator;
use App\Modules\Backup\Domain\Exceptions\InvalidBackupException;
use JsonException;

/**
 * Checks an uploaded backup file before an import is confirmed (FR-044,
 * AD-9). It is stateless: it reads only the bytes it is given, never the
 * database, writes nothing, keeps no copy of the file and logs nothing, so a
 * cancelled import needs no cleanup. The file is parsed and checked with the
 * same BackupValidator that export and restore use; the fingerprint is the
 * SHA-256 of the bytes as received, which the confirm request of Story 6.3
 * sends back with the same file so restore revalidates exactly this file.
 */
final readonly class PreflightBackupQuery
{
    /** Schema v1 nests five levels deep; anything far deeper is not a backup to read. */
    public const MAX_JSON_DEPTH = 64;

    public function __construct(private BackupValidator $validator) {}

    /**
     * @return array{
     *     schema_version: int,
     *     exported_at: string,
     *     timezone: string,
     *     counts: array<string, int>,
     *     done_days: int,
     *     journals: int,
     *     fingerprint: string,
     * }
     *
     * @throws InvalidBackupException with the reason and JSON path of the first problem found
     */
    public function execute(string $bytes): array
    {
        try {
            $snapshot = json_decode($bytes, true, self::MAX_JSON_DEPTH, JSON_THROW_ON_ERROR);
        } catch (JsonException) {
            // The parser message can quote the file, so only the reason is kept.
            throw new InvalidBackupException(InvalidBackupException::UNREADABLE, '$');
        }
        if (! is_array($snapshot)) {
            throw new InvalidBackupException(InvalidBackupException::INVALID_FORMAT, '$');
        }

        $this->validator->validate($snapshot);

        /** @var list<array{is_done: bool, journal: ?string}> $dailyRecords */
        $dailyRecords = $snapshot['data']['challenge_daily_records'];
        // The validator proved every count equals its records; list them in schema order.
        $counts = [];
        foreach (array_keys(BackupValidator::COLLECTIONS) as $collection) {
            $counts[$collection] = count($snapshot['data'][$collection]);
        }

        return [
            'schema_version' => BackupValidator::SCHEMA_VERSION,
            'exported_at' => (string) $snapshot['exported_at'],
            'timezone' => (string) $snapshot['timezone'],
            'counts' => $counts,
            'done_days' => count(array_filter($dailyRecords, fn (array $record): bool => $record['is_done'] === true)),
            'journals' => count(array_filter($dailyRecords, fn (array $record): bool => $record['journal'] !== null && $record['journal'] !== '')),
            'fingerprint' => hash('sha256', $bytes),
        ];
    }
}

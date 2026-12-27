<?php

namespace App\Modules\Backup\Domain;

use App\Modules\Backup\Domain\Exceptions\InvalidBackupException;
use DateTimeImmutable;
use DateTimeZone;
use JsonException;

/**
 * The authority for backup schema v1 (contracts/backup/backup-v1.schema.json
 * documents the same format). Export validates a snapshot before it offers the
 * file; preflight (Story 6.2) and restore (Story 6.3) reuse this class
 * unchanged, so it holds every rule PostgreSQL and the domain enforce on the
 * restored facts. The first violation found is thrown as an
 * InvalidBackupException with a reason code and the JSON path of the offending
 * value or record.
 */
final class BackupValidator
{
    public const FORMAT = 'noteflow-backup';

    public const SCHEMA_VERSION = 1;

    public const TOP_LEVEL_FIELDS = ['format', 'schema_version', 'exported_at', 'timezone', 'counts', 'payload_sha256', 'data'];

    /** Every fact collection of schema v1 with the exact fields of its records. */
    public const COLLECTIONS = [
        'notebooks' => ['id', 'name', 'is_default', 'created_at', 'updated_at'],
        'notes' => ['id', 'notebook_id', 'title', 'body', 'created_at', 'updated_at'],
        'challenges' => ['id', 'name', 'description', 'start_date', 'archived_on', 'created_at', 'updated_at'],
        'challenge_target_periods' => ['challenge_id', 'effective_from', 'target_days'],
        'challenge_daily_records' => ['challenge_id', 'local_date', 'is_done', 'journal'],
        'events' => ['id', 'name', 'description', 'starts_at', 'ends_at', 'created_at', 'updated_at'],
    ];

    /** The existing length limits in Unicode code points (domain rules and PostgreSQL columns). */
    public const NOTEBOOK_NAME_MAX_LENGTH = 255;

    public const NOTE_TITLE_MAX_LENGTH = 255;

    public const NOTE_BODY_MAX_LENGTH = 100000;

    public const CHALLENGE_NAME_MAX_LENGTH = 255;

    public const EVENT_NAME_MAX_LENGTH = 200;

    public const EVENT_DESCRIPTION_MAX_LENGTH = 5000;

    public const TARGET_DAYS_MIN = 1;

    public const TARGET_DAYS_MAX = 7;

    /** The only timezone PostgreSQL lets an account hold (account_states_fixed_timezone, D-01). */
    public const TIMEZONE = 'Asia/Ho_Chi_Minh';

    /** 2000-01-01T00:00:00Z, the instant PostgreSQL counts a timestamp from. */
    private const POSTGRES_EPOCH = 946684800;

    // The D modifier keeps $ from matching before a trailing newline.
    private const UUID_PATTERN = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/D';

    private const DATE_PATTERN = '/^(\d{4})-(\d{2})-(\d{2})$/D';

    private const INSTANT_PATTERN = '/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,6})?Z$/D';

    private const SHA256_PATTERN = '/^[0-9a-f]{64}$/D';

    /**
     * @param  array<mixed>  $snapshot  The decoded backup file (json_decode with associative arrays).
     *
     * @throws InvalidBackupException
     */
    public function validate(array $snapshot): void
    {
        $this->assertEnvelope($snapshot);

        /** @var array<string, list<array<string, mixed>>> $data */
        $data = $snapshot['data'];
        /** @var array<string, int> $counts */
        $counts = $snapshot['counts'];
        $this->assertCounts($counts, $data);
        $this->assertPayloadDigest((string) $snapshot['payload_sha256'], $data);

        $accountDate = (new DateTimeImmutable((string) $snapshot['exported_at']))
            ->setTimezone(new DateTimeZone((string) $snapshot['timezone']))
            ->format('Y-m-d');

        $this->assertNotebooks($data['notebooks']);
        $this->assertNotes($data['notes'], $data['notebooks']);
        $challenges = $this->assertChallenges($data['challenges']);
        $this->assertTargetPeriods($data['challenge_target_periods'], $challenges, $accountDate);
        $this->assertDailyRecords($data['challenge_daily_records'], $challenges, $accountDate);
        $this->assertEvents($data['events']);
    }

    /** @param  array<mixed>  $snapshot */
    private function assertEnvelope(array $snapshot): void
    {
        if (($snapshot['format'] ?? null) !== self::FORMAT) {
            throw new InvalidBackupException(InvalidBackupException::INVALID_FORMAT, '$.format');
        }
        if (! array_key_exists('schema_version', $snapshot) || $snapshot['schema_version'] !== self::SCHEMA_VERSION) {
            throw new InvalidBackupException(InvalidBackupException::UNSUPPORTED_SCHEMA_VERSION, '$.schema_version');
        }
        $this->assertExactFields($snapshot, self::TOP_LEVEL_FIELDS, '$');

        $this->assertInstant($snapshot['exported_at'], '$.exported_at');
        if ($snapshot['timezone'] !== self::TIMEZONE) {
            throw new InvalidBackupException(InvalidBackupException::INVALID_TIMEZONE, '$.timezone');
        }
        if (! is_string($snapshot['payload_sha256']) || preg_match(self::SHA256_PATTERN, $snapshot['payload_sha256']) !== 1) {
            throw new InvalidBackupException(InvalidBackupException::INVALID_VALUE, '$.payload_sha256');
        }

        $collections = array_keys(self::COLLECTIONS);
        $this->assertObject($snapshot['counts'], '$.counts');
        $this->assertExactFields($snapshot['counts'], $collections, '$.counts');
        $this->assertObject($snapshot['data'], '$.data');
        $this->assertExactFields($snapshot['data'], $collections, '$.data');

        foreach (self::COLLECTIONS as $collection => $fields) {
            $count = $snapshot['counts'][$collection];
            if (! is_int($count) || $count < 0) {
                throw new InvalidBackupException(InvalidBackupException::INVALID_VALUE, '$.counts.'.$collection);
            }
            $records = $snapshot['data'][$collection];
            if (! is_array($records) || ! array_is_list($records)) {
                throw new InvalidBackupException(InvalidBackupException::INVALID_VALUE, '$.data.'.$collection);
            }
            foreach ($records as $index => $record) {
                $path = sprintf('$.data.%s[%d]', $collection, $index);
                $this->assertObject($record, $path);
                $this->assertExactFields($record, $fields, $path);
            }
        }
    }

    /**
     * @param  array<string, int>  $counts
     * @param  array<string, list<array<string, mixed>>>  $data
     */
    private function assertCounts(array $counts, array $data): void
    {
        foreach (array_keys(self::COLLECTIONS) as $collection) {
            if ($counts[$collection] !== count($data[$collection])) {
                throw new InvalidBackupException(InvalidBackupException::COUNT_MISMATCH, '$.counts.'.$collection);
            }
        }
    }

    /** @param  array<string, list<array<string, mixed>>>  $data */
    private function assertPayloadDigest(string $expected, array $data): void
    {
        try {
            $actual = CanonicalJson::sha256($data);
        } catch (JsonException) {
            throw new InvalidBackupException(InvalidBackupException::INVALID_VALUE, '$.data');
        }
        if (! hash_equals($expected, $actual)) {
            throw new InvalidBackupException(InvalidBackupException::PAYLOAD_SHA256_MISMATCH, '$.payload_sha256');
        }
    }

    /** @param  list<array<string, mixed>>  $notebooks */
    private function assertNotebooks(array $notebooks): void
    {
        $ids = [];
        $defaults = 0;
        foreach ($notebooks as $index => $notebook) {
            $path = sprintf('$.data.notebooks[%d]', $index);
            $this->assertUniqueId($notebook['id'], $ids, $path);
            $this->assertName($notebook['name'], self::NOTEBOOK_NAME_MAX_LENGTH, $path.'.name');
            $this->assertBoolean($notebook['is_default'], $path.'.is_default');
            $this->assertInstant($notebook['created_at'], $path.'.created_at');
            $this->assertInstant($notebook['updated_at'], $path.'.updated_at');

            if ($notebook['is_default'] === true) {
                $defaults++;
                if ($defaults > 1) {
                    throw new InvalidBackupException(InvalidBackupException::MULTIPLE_DEFAULT_NOTEBOOKS, $path.'.is_default');
                }
            }
        }
        if ($defaults === 0) {
            throw new InvalidBackupException(InvalidBackupException::NO_DEFAULT_NOTEBOOK, '$.data.notebooks');
        }
    }

    /**
     * @param  list<array<string, mixed>>  $notes
     * @param  list<array<string, mixed>>  $notebooks
     */
    private function assertNotes(array $notes, array $notebooks): void
    {
        $notebookIds = array_fill_keys(array_column($notebooks, 'id'), true);
        $ids = [];
        foreach ($notes as $index => $note) {
            $path = sprintf('$.data.notes[%d]', $index);
            $this->assertUniqueId($note['id'], $ids, $path);
            $this->assertUuid($note['notebook_id'], $path.'.notebook_id');
            $this->assertText($note['title'], self::NOTE_TITLE_MAX_LENGTH, $path.'.title');
            $this->assertText($note['body'], self::NOTE_BODY_MAX_LENGTH, $path.'.body');
            $this->assertInstant($note['created_at'], $path.'.created_at');
            $this->assertInstant($note['updated_at'], $path.'.updated_at');

            if (! isset($notebookIds[$note['notebook_id']])) {
                throw new InvalidBackupException(InvalidBackupException::NOTE_NOTEBOOK_MISSING, $path.'.notebook_id');
            }
        }
    }

    /**
     * @param  list<array<string, mixed>>  $challenges
     * @return array<string, array{start_date: string, archived_on: ?string}>
     */
    private function assertChallenges(array $challenges): array
    {
        $ids = [];
        $byId = [];
        foreach ($challenges as $index => $challenge) {
            $path = sprintf('$.data.challenges[%d]', $index);
            $this->assertUniqueId($challenge['id'], $ids, $path);
            $this->assertName($challenge['name'], self::CHALLENGE_NAME_MAX_LENGTH, $path.'.name');
            if ($challenge['description'] !== null) {
                $this->assertText($challenge['description'], null, $path.'.description');
            }
            $this->assertDate($challenge['start_date'], $path.'.start_date');
            if ($challenge['archived_on'] !== null) {
                $this->assertDate($challenge['archived_on'], $path.'.archived_on');
                if ($challenge['archived_on'] < $challenge['start_date']) {
                    throw new InvalidBackupException(InvalidBackupException::ARCHIVED_BEFORE_START, $path.'.archived_on');
                }
            }
            $this->assertInstant($challenge['created_at'], $path.'.created_at');
            $this->assertInstant($challenge['updated_at'], $path.'.updated_at');

            $byId[(string) $challenge['id']] = [
                'start_date' => (string) $challenge['start_date'],
                'archived_on' => $challenge['archived_on'] !== null ? (string) $challenge['archived_on'] : null,
            ];
        }

        return $byId;
    }

    /**
     * AD-13: one period per challenge and effective date, target days 1 to 7,
     * the first period effective on the start date, every later period on a
     * Monday and at most one future period (after the account date of
     * exported_at), which is the pending target.
     *
     * @param  list<array<string, mixed>>  $periods
     * @param  array<string, array{start_date: string, archived_on: ?string}>  $challenges
     */
    private function assertTargetPeriods(array $periods, array $challenges, string $accountDate): void
    {
        /** @var array<string, array<string, string>> $byChallenge challenge_id => effective_from => path */
        $byChallenge = [];
        foreach ($periods as $index => $period) {
            $path = sprintf('$.data.challenge_target_periods[%d]', $index);
            $this->assertUuid($period['challenge_id'], $path.'.challenge_id');
            $this->assertDate($period['effective_from'], $path.'.effective_from');
            if (! is_int($period['target_days'])) {
                throw new InvalidBackupException(InvalidBackupException::INVALID_VALUE, $path.'.target_days');
            }
            if ($period['target_days'] < self::TARGET_DAYS_MIN || $period['target_days'] > self::TARGET_DAYS_MAX) {
                throw new InvalidBackupException(InvalidBackupException::TARGET_DAYS_OUT_OF_RANGE, $path.'.target_days');
            }

            $challengeId = (string) $period['challenge_id'];
            if (! isset($challenges[$challengeId])) {
                throw new InvalidBackupException(InvalidBackupException::TARGET_CHALLENGE_MISSING, $path.'.challenge_id');
            }
            $effectiveFrom = (string) $period['effective_from'];
            if (isset($byChallenge[$challengeId][$effectiveFrom])) {
                throw new InvalidBackupException(InvalidBackupException::DUPLICATE_TARGET_PERIOD, $path);
            }
            $byChallenge[$challengeId][$effectiveFrom] = $path;
        }

        foreach ($byChallenge as $challengeId => $timeline) {
            ksort($timeline, SORT_STRING);
            $first = array_key_first($timeline);
            if ($first !== $challenges[$challengeId]['start_date']) {
                throw new InvalidBackupException(InvalidBackupException::FIRST_TARGET_NOT_ON_START_DATE, $timeline[$first].'.effective_from');
            }

            $pending = 0;
            foreach ($timeline as $effectiveFrom => $path) {
                if ($effectiveFrom === $first) {
                    continue;
                }
                if ((new DateTimeImmutable($effectiveFrom))->format('N') !== '1') {
                    throw new InvalidBackupException(InvalidBackupException::TARGET_NOT_ON_MONDAY, $path.'.effective_from');
                }
                if ($effectiveFrom > $accountDate) {
                    $pending++;
                    if ($pending > 1) {
                        throw new InvalidBackupException(InvalidBackupException::MULTIPLE_PENDING_TARGETS, $path.'.effective_from');
                    }
                }
            }
        }
    }

    /**
     * One record per challenge and day, from the start date to the archive
     * date and never after the account date of exported_at: a day that has not
     * come yet cannot have a Done or a journal.
     *
     * @param  list<array<string, mixed>>  $records
     * @param  array<string, array{start_date: string, archived_on: ?string}>  $challenges
     */
    private function assertDailyRecords(array $records, array $challenges, string $accountDate): void
    {
        $seen = [];
        foreach ($records as $index => $record) {
            $path = sprintf('$.data.challenge_daily_records[%d]', $index);
            $this->assertUuid($record['challenge_id'], $path.'.challenge_id');
            $this->assertDate($record['local_date'], $path.'.local_date');
            $this->assertBoolean($record['is_done'], $path.'.is_done');
            if ($record['journal'] !== null) {
                $this->assertText($record['journal'], null, $path.'.journal');
            }

            $challengeId = (string) $record['challenge_id'];
            if (! isset($challenges[$challengeId])) {
                throw new InvalidBackupException(InvalidBackupException::RECORD_CHALLENGE_MISSING, $path.'.challenge_id');
            }
            $localDate = (string) $record['local_date'];
            $key = $challengeId.'|'.$localDate;
            if (isset($seen[$key])) {
                throw new InvalidBackupException(InvalidBackupException::DUPLICATE_DAILY_RECORD, $path);
            }
            $seen[$key] = true;

            $challenge = $challenges[$challengeId];
            if ($localDate < $challenge['start_date']
                || ($challenge['archived_on'] !== null && $localDate > $challenge['archived_on'])) {
                throw new InvalidBackupException(InvalidBackupException::RECORD_OUTSIDE_CHALLENGE_RANGE, $path.'.local_date');
            }
            if ($localDate > $accountDate) {
                throw new InvalidBackupException(InvalidBackupException::RECORD_AFTER_EXPORT_DATE, $path.'.local_date');
            }
        }
    }

    /** @param  list<array<string, mixed>>  $events */
    private function assertEvents(array $events): void
    {
        $ids = [];
        foreach ($events as $index => $event) {
            $path = sprintf('$.data.events[%d]', $index);
            $this->assertUniqueId($event['id'], $ids, $path);
            $this->assertName($event['name'], self::EVENT_NAME_MAX_LENGTH, $path.'.name');
            if ($event['description'] !== null) {
                $this->assertText($event['description'], self::EVENT_DESCRIPTION_MAX_LENGTH, $path.'.description');
            }
            $startsAt = $this->assertInstant($event['starts_at'], $path.'.starts_at');
            $endsAt = $this->assertInstant($event['ends_at'], $path.'.ends_at');
            $this->assertInstant($event['created_at'], $path.'.created_at');
            $this->assertInstant($event['updated_at'], $path.'.updated_at');

            if (self::storedSecond($endsAt) <= self::storedSecond($startsAt)) {
                throw new InvalidBackupException(InvalidBackupException::EVENT_NOT_AFTER_START, $path.'.ends_at');
            }
        }
    }

    /**
     * The second PostgreSQL keeps for an instant in a timestamptz(0) column,
     * counted from its own epoch: rounded to the nearest second, a half away
     * from 2000-01-01. Two bounds that differ only below that precision would
     * be stored as equal.
     */
    private static function storedSecond(DateTimeImmutable $instant): int
    {
        $microseconds = ($instant->getTimestamp() - self::POSTGRES_EPOCH) * 1_000_000 + (int) $instant->format('u');

        return $microseconds >= 0
            ? intdiv($microseconds + 500_000, 1_000_000)
            : -intdiv(-$microseconds + 500_000, 1_000_000);
    }

    /** @phpstan-assert array<string, mixed> $value */
    private function assertObject(mixed $value, string $path): void
    {
        if (! is_array($value) || ($value !== [] && array_is_list($value))) {
            throw new InvalidBackupException(InvalidBackupException::INVALID_VALUE, $path);
        }
    }

    /**
     * @param  array<mixed>  $value
     * @param  list<string>  $fields
     */
    private function assertExactFields(array $value, array $fields, string $path): void
    {
        foreach ($fields as $field) {
            if (! array_key_exists($field, $value)) {
                throw new InvalidBackupException(InvalidBackupException::MISSING_FIELD, $path.'.'.$field);
            }
        }
        foreach (array_keys($value) as $field) {
            if (! in_array((string) $field, $fields, true)) {
                throw new InvalidBackupException(InvalidBackupException::UNKNOWN_FIELD, $path.'.'.$field, $path);
            }
        }
    }

    /** @param  array<string, true>  $seen */
    private function assertUniqueId(mixed $id, array &$seen, string $recordPath): void
    {
        $this->assertUuid($id, $recordPath.'.id');
        if (isset($seen[$id])) {
            throw new InvalidBackupException(InvalidBackupException::DUPLICATE_ID, $recordPath.'.id');
        }
        $seen[$id] = true;
    }

    /** @phpstan-assert string $value */
    private function assertUuid(mixed $value, string $path): void
    {
        if (! is_string($value) || preg_match(self::UUID_PATTERN, $value) !== 1) {
            throw new InvalidBackupException(InvalidBackupException::INVALID_VALUE, $path);
        }
    }

    /** A required name: text that is not blank after trimming, within the limit. */
    private function assertName(mixed $value, int $maxLength, string $path): void
    {
        $this->assertText($value, $maxLength, $path);
        if (trim($value) === '') {
            throw new InvalidBackupException(InvalidBackupException::BLANK_FIELD, $path);
        }
    }

    /** @phpstan-assert string $value */
    private function assertText(mixed $value, ?int $maxLength, string $path): void
    {
        if (! is_string($value) || ! mb_check_encoding($value, 'UTF-8') || str_contains($value, "\0")) {
            throw new InvalidBackupException(InvalidBackupException::INVALID_VALUE, $path);
        }
        if ($maxLength !== null && mb_strlen($value) > $maxLength) {
            throw new InvalidBackupException(InvalidBackupException::FIELD_TOO_LONG, $path);
        }
    }

    private function assertBoolean(mixed $value, string $path): void
    {
        if (! is_bool($value)) {
            throw new InvalidBackupException(InvalidBackupException::INVALID_VALUE, $path);
        }
    }

    /** @phpstan-assert string $value */
    private function assertDate(mixed $value, string $path): void
    {
        if (! is_string($value) || ! self::isCalendarDate($value)) {
            throw new InvalidBackupException(InvalidBackupException::INVALID_VALUE, $path);
        }
    }

    private static function isCalendarDate(string $value): bool
    {
        return preg_match(self::DATE_PATTERN, $value, $parts) === 1
            && checkdate((int) $parts[2], (int) $parts[3], (int) $parts[1]);
    }

    /** A UTC instant (RFC 3339 with Z); returns it as a comparable value. */
    private function assertInstant(mixed $value, string $path): DateTimeImmutable
    {
        if (! is_string($value) || preg_match(self::INSTANT_PATTERN, $value, $parts) !== 1) {
            throw new InvalidBackupException(InvalidBackupException::INVALID_VALUE, $path);
        }
        if (! self::isCalendarDate($parts[1]) || (int) $parts[2] > 23 || (int) $parts[3] > 59 || (int) $parts[4] > 59) {
            throw new InvalidBackupException(InvalidBackupException::INVALID_VALUE, $path);
        }

        return new DateTimeImmutable($value);
    }
}

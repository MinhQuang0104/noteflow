<?php

use App\Modules\Backup\Domain\BackupValidator;
use App\Modules\Backup\Domain\CanonicalJson;
use App\Modules\Backup\Domain\Exceptions\InvalidBackupException;
use PHPUnit\Framework\Assert;

const BV_NOTEBOOK_DEFAULT = '10000000-0000-4000-8000-000000000001';
const BV_NOTEBOOK_OTHER = '10000000-0000-4000-8000-000000000002';
const BV_NOTE = '20000000-0000-4000-8000-000000000001';
const BV_CHALLENGE_ACTIVE = '30000000-0000-4000-8000-000000000001';
const BV_CHALLENGE_ARCHIVED = '30000000-0000-4000-8000-000000000002';
const BV_EVENT = '40000000-0000-4000-8000-000000000001';
const BV_MISSING = '90000000-0000-4000-8000-000000000009';

/**
 * Valid schema v1 data. exported_at is 2026-12-22T03:00:00Z, account date
 * 2026-12-22 (a Tuesday) in Asia/Ho_Chi_Minh.
 *
 * @return array<string, list<array<string, mixed>>>
 */
function bvData(): array
{
    return [
        'notebooks' => [
            ['id' => BV_NOTEBOOK_DEFAULT, 'name' => 'Ghi chú nhanh', 'is_default' => true, 'created_at' => '2026-11-01T00:00:00Z', 'updated_at' => '2026-11-01T00:00:00Z'],
            ['id' => BV_NOTEBOOK_OTHER, 'name' => 'Công việc', 'is_default' => false, 'created_at' => '2026-11-02T00:00:00Z', 'updated_at' => '2026-11-03T00:00:00.123456Z'],
        ],
        'notes' => [
            ['id' => BV_NOTE, 'notebook_id' => BV_NOTEBOOK_OTHER, 'title' => 'Kế hoạch', 'body' => 'Nội dung', 'created_at' => '2026-11-04T00:00:00Z', 'updated_at' => '2026-11-05T00:00:00Z'],
        ],
        'challenges' => [
            ['id' => BV_CHALLENGE_ACTIVE, 'name' => 'Chạy bộ', 'description' => null, 'start_date' => '2026-12-01', 'archived_on' => null, 'created_at' => '2026-12-01T00:00:00Z', 'updated_at' => '2026-12-01T00:00:00Z'],
            ['id' => BV_CHALLENGE_ARCHIVED, 'name' => 'Đọc sách', 'description' => 'Mỗi ngày 10 trang', 'start_date' => '2026-11-02', 'archived_on' => '2026-11-20', 'created_at' => '2026-11-02T00:00:00Z', 'updated_at' => '2026-11-20T00:00:00Z'],
        ],
        'challenge_target_periods' => [
            ['challenge_id' => BV_CHALLENGE_ACTIVE, 'effective_from' => '2026-12-01', 'target_days' => 3],
            ['challenge_id' => BV_CHALLENGE_ACTIVE, 'effective_from' => '2026-12-14', 'target_days' => 5],
            ['challenge_id' => BV_CHALLENGE_ACTIVE, 'effective_from' => '2026-12-28', 'target_days' => 7],
            ['challenge_id' => BV_CHALLENGE_ARCHIVED, 'effective_from' => '2026-11-02', 'target_days' => 7],
        ],
        'challenge_daily_records' => [
            ['challenge_id' => BV_CHALLENGE_ACTIVE, 'local_date' => '2026-12-01', 'is_done' => true, 'journal' => null],
            ['challenge_id' => BV_CHALLENGE_ACTIVE, 'local_date' => '2026-12-02', 'is_done' => false, 'journal' => 'Mệt, nghỉ'],
            ['challenge_id' => BV_CHALLENGE_ARCHIVED, 'local_date' => '2026-11-20', 'is_done' => true, 'journal' => 'Ngày cuối'],
        ],
        'events' => [
            ['id' => BV_EVENT, 'name' => 'Họp', 'description' => null, 'starts_at' => '2026-12-21T15:00:00Z', 'ends_at' => '2026-12-21T18:00:00Z', 'created_at' => '2026-12-20T00:00:00Z', 'updated_at' => '2026-12-20T00:00:00Z'],
        ],
    ];
}

/**
 * A snapshot of $data with matching counts and digest.
 *
 * @param  array<string, list<array<string, mixed>>>  $data
 * @return array<string, mixed>
 */
function bvSnapshot(?array $data = null): array
{
    $data ??= bvData();

    return [
        'format' => 'noteflow-backup',
        'schema_version' => 1,
        'exported_at' => '2026-12-22T03:00:00Z',
        'timezone' => 'Asia/Ho_Chi_Minh',
        'counts' => array_map(count(...), $data),
        'payload_sha256' => CanonicalJson::sha256($data),
        'data' => $data,
    ];
}

/** A snapshot whose data was changed by $change, with counts and digest recomputed. */
function bvSnapshotWith(Closure $change): array
{
    $data = bvData();
    $change($data);

    return bvSnapshot($data);
}

/** @param  array<mixed>  $snapshot */
function bvExpectInvalid(array $snapshot, string $reason, string $path): void
{
    try {
        (new BackupValidator)->validate($snapshot);
    } catch (InvalidBackupException $exception) {
        expect($exception->reason)->toBe($reason)
            ->and($exception->path)->toBe($path);

        return;
    }

    Assert::fail("Expected the backup to fail with {$reason} at {$path}.");
}

test('a valid snapshot passes', function () {
    (new BackupValidator)->validate(bvSnapshot());

    expect(true)->toBeTrue();
});

test('a valid snapshot with empty collections other than the default notebook passes', function () {
    $data = bvData();
    $data['notebooks'] = [$data['notebooks'][0]];
    foreach (['notes', 'challenges', 'challenge_target_periods', 'challenge_daily_records', 'events'] as $collection) {
        $data[$collection] = [];
    }

    (new BackupValidator)->validate(bvSnapshot($data));

    expect(true)->toBeTrue();
});

test('a challenge without stored target periods passes', function () {
    (new BackupValidator)->validate(bvSnapshotWith(function (array &$data): void {
        $data['challenge_target_periods'] = [];
    }));

    expect(true)->toBeTrue();
});

test('a wrong format marker fails with invalid_format', function () {
    bvExpectInvalid([...bvSnapshot(), 'format' => 'other-backup'], 'invalid_format', '$.format');
});

test('an unsupported schema_version fails', function (mixed $version) {
    bvExpectInvalid([...bvSnapshot(), 'schema_version' => $version], 'unsupported_schema_version', '$.schema_version');
})->with([2, 0, '1', 1.0, null]);

test('a missing top-level field fails with missing_field', function () {
    $snapshot = bvSnapshot();
    unset($snapshot['timezone']);

    bvExpectInvalid($snapshot, 'missing_field', '$.timezone');
});

test('an extra top-level field fails with unknown_field', function () {
    bvExpectInvalid([...bvSnapshot(), 'account_revision' => 4], 'unknown_field', '$.account_revision');
});

test('a missing record field fails with missing_field and the record path', function () {
    $snapshot = bvSnapshotWith(function (array &$data): void {
        unset($data['notes'][0]['notebook_id']);
    });

    bvExpectInvalid($snapshot, 'missing_field', '$.data.notes[0].notebook_id');
});

test('an extra record field fails with unknown_field and the record path', function (string $collection, int $index, string $field) {
    $snapshot = bvSnapshotWith(function (array &$data) use ($collection, $index, $field): void {
        $data[$collection][$index][$field] = 1;
    });

    bvExpectInvalid($snapshot, 'unknown_field', "\$.data.{$collection}[{$index}].{$field}");
})->with([
    ['notebooks', 1, 'row_version'],
    ['notes', 0, 'content_version'],
    ['challenges', 1, 'owner_id'],
    ['challenge_daily_records', 2, 'completion_version'],
    ['events', 0, 'password'],
]);

test('an extra collection fails with unknown_field', function () {
    $snapshot = bvSnapshot();
    $snapshot['data']['mutation_commands'] = [];

    bvExpectInvalid($snapshot, 'unknown_field', '$.data.mutation_commands');
});

test('a count mismatch fails with count_mismatch', function () {
    $snapshot = bvSnapshot();
    $snapshot['counts']['notes'] = 2;

    bvExpectInvalid($snapshot, 'count_mismatch', '$.counts.notes');
});

test('a payload_sha256 mismatch fails', function () {
    $snapshot = bvSnapshot();
    $snapshot['data']['notes'][0]['title'] = 'Đã sửa';

    bvExpectInvalid($snapshot, 'payload_sha256_mismatch', '$.payload_sha256');
});

test('a malformed payload_sha256 fails with invalid_value', function () {
    bvExpectInvalid([...bvSnapshot(), 'payload_sha256' => 'ABC'], 'invalid_value', '$.payload_sha256');
});

test('an invalid timezone fails with invalid_timezone', function (mixed $timezone) {
    bvExpectInvalid([...bvSnapshot(), 'timezone' => $timezone], 'invalid_timezone', '$.timezone');
})->with(['Mars/Olympus', '+07:00', '', null]);

test('an exported_at that is not a UTC instant fails', function (string $value) {
    bvExpectInvalid([...bvSnapshot(), 'exported_at' => $value], 'invalid_value', '$.exported_at');
})->with(['2026-12-22T10:00:00+07:00', '2026-02-30T00:00:00Z', '2026-12-22 03:00:00', '2026-12-22T24:00:00Z']);

test('a duplicate ID fails with duplicate_id and the path of the second record', function (string $collection) {
    $snapshot = bvSnapshotWith(function (array &$data) use ($collection): void {
        $copy = $data[$collection][0];
        if ($collection === 'notebooks') {
            $copy['is_default'] = false;
        }
        $data[$collection][] = $copy;
    });
    $index = count(bvData()[$collection]);

    bvExpectInvalid($snapshot, 'duplicate_id', "\$.data.{$collection}[{$index}].id");
})->with(['notebooks', 'notes', 'challenges', 'events']);

test('an ID that is not a lowercase UUID fails with invalid_value', function () {
    $snapshot = bvSnapshotWith(function (array &$data): void {
        $data['events'][0]['id'] = 'ABCDEF00-0000-4000-8000-000000000001';
    });

    bvExpectInvalid($snapshot, 'invalid_value', '$.data.events[0].id');
});

test('zero default notebooks fails with no_default_notebook', function () {
    $snapshot = bvSnapshotWith(function (array &$data): void {
        $data['notebooks'][0]['is_default'] = false;
    });

    bvExpectInvalid($snapshot, 'no_default_notebook', '$.data.notebooks');
});

test('two default notebooks fail with multiple_default_notebooks', function () {
    $snapshot = bvSnapshotWith(function (array &$data): void {
        $data['notebooks'][1]['is_default'] = true;
    });

    bvExpectInvalid($snapshot, 'multiple_default_notebooks', '$.data.notebooks[1].is_default');
});

test('a note in a missing notebook fails with note_notebook_missing', function () {
    $snapshot = bvSnapshotWith(function (array &$data): void {
        $data['notes'][0]['notebook_id'] = BV_MISSING;
    });

    bvExpectInvalid($snapshot, 'note_notebook_missing', '$.data.notes[0].notebook_id');
});

test('a daily record of a missing challenge fails with record_challenge_missing', function () {
    $snapshot = bvSnapshotWith(function (array &$data): void {
        $data['challenge_daily_records'][1]['challenge_id'] = BV_MISSING;
    });

    bvExpectInvalid($snapshot, 'record_challenge_missing', '$.data.challenge_daily_records[1].challenge_id');
});

test('a target period of a missing challenge fails with target_challenge_missing', function () {
    $snapshot = bvSnapshotWith(function (array &$data): void {
        $data['challenge_target_periods'][3]['challenge_id'] = BV_MISSING;
    });

    bvExpectInvalid($snapshot, 'target_challenge_missing', '$.data.challenge_target_periods[3].challenge_id');
});

test('a target outside 1 to 7 fails with target_days_out_of_range', function (int $targetDays) {
    $snapshot = bvSnapshotWith(function (array &$data) use ($targetDays): void {
        $data['challenge_target_periods'][1]['target_days'] = $targetDays;
    });

    bvExpectInvalid($snapshot, 'target_days_out_of_range', '$.data.challenge_target_periods[1].target_days');
})->with([0, 8, -1]);

test('a target_days that is not an integer fails with invalid_value', function () {
    $snapshot = bvSnapshotWith(function (array &$data): void {
        $data['challenge_target_periods'][1]['target_days'] = '5';
    });

    bvExpectInvalid($snapshot, 'invalid_value', '$.data.challenge_target_periods[1].target_days');
});

test('a duplicate daily record per challenge and date fails with duplicate_daily_record', function () {
    $snapshot = bvSnapshotWith(function (array &$data): void {
        $data['challenge_daily_records'][] = ['challenge_id' => BV_CHALLENGE_ACTIVE, 'local_date' => '2026-12-01', 'is_done' => false, 'journal' => 'Lần hai'];
    });

    bvExpectInvalid($snapshot, 'duplicate_daily_record', '$.data.challenge_daily_records[3]');
});

test('a duplicate target period per challenge and effective date fails with duplicate_target_period', function () {
    $snapshot = bvSnapshotWith(function (array &$data): void {
        $data['challenge_target_periods'][] = ['challenge_id' => BV_CHALLENGE_ACTIVE, 'effective_from' => '2026-12-14', 'target_days' => 2];
    });

    bvExpectInvalid($snapshot, 'duplicate_target_period', '$.data.challenge_target_periods[4]');
});

test('a first target not effective on start_date fails with first_target_not_on_start_date', function () {
    $snapshot = bvSnapshotWith(function (array &$data): void {
        $data['challenge_target_periods'][0]['effective_from'] = '2026-12-07';
    });

    bvExpectInvalid($snapshot, 'first_target_not_on_start_date', '$.data.challenge_target_periods[0].effective_from');
});

test('a later target not on a Monday fails with target_not_on_monday', function () {
    $snapshot = bvSnapshotWith(function (array &$data): void {
        $data['challenge_target_periods'][1]['effective_from'] = '2026-12-15';
    });

    bvExpectInvalid($snapshot, 'target_not_on_monday', '$.data.challenge_target_periods[1].effective_from');
});

test('more than one later target after the account date fails with multiple_pending_targets', function () {
    $snapshot = bvSnapshotWith(function (array &$data): void {
        $data['challenge_target_periods'][] = ['challenge_id' => BV_CHALLENGE_ACTIVE, 'effective_from' => '2027-01-04', 'target_days' => 2];
    });

    bvExpectInvalid($snapshot, 'multiple_pending_targets', '$.data.challenge_target_periods[4].effective_from');
});

test('archived_on before start_date fails with archived_before_start', function () {
    $snapshot = bvSnapshotWith(function (array &$data): void {
        $data['challenges'][1]['archived_on'] = '2026-11-01';
    });

    bvExpectInvalid($snapshot, 'archived_before_start', '$.data.challenges[1].archived_on');
});

test('a record outside start_date to archived_on fails with record_outside_challenge_range', function (int $index, string $date) {
    $snapshot = bvSnapshotWith(function (array &$data) use ($index, $date): void {
        $data['challenge_daily_records'][$index]['local_date'] = $date;
    });

    bvExpectInvalid($snapshot, 'record_outside_challenge_range', "\$.data.challenge_daily_records[{$index}].local_date");
})->with([
    'before the start' => [0, '2026-11-30'],
    'after the archive' => [2, '2026-11-21'],
    'before the start of an archived challenge' => [2, '2026-11-01'],
]);

test('an event that does not end after it starts fails with event_not_after_start', function (string $endsAt) {
    $snapshot = bvSnapshotWith(function (array &$data) use ($endsAt): void {
        $data['events'][0]['ends_at'] = $endsAt;
    });

    bvExpectInvalid($snapshot, 'event_not_after_start', '$.data.events[0].ends_at');
})->with(['2026-12-21T15:00:00Z', '2026-12-21T14:59:59Z']);

test('an over-long field fails with field_too_long', function (string $collection, int $index, string $field, int $length) {
    $snapshot = bvSnapshotWith(function (array &$data) use ($collection, $index, $field, $length): void {
        $data[$collection][$index][$field] = str_repeat('ữ', $length);
    });

    bvExpectInvalid($snapshot, 'field_too_long', "\$.data.{$collection}[{$index}].{$field}");
})->with([
    ['notebooks', 1, 'name', 256],
    ['notes', 0, 'title', 256],
    ['notes', 0, 'body', 100001],
    ['challenges', 0, 'name', 256],
    ['events', 0, 'name', 201],
    ['events', 0, 'description', 5001],
]);

test('fields at their length limits pass, counted in code points', function () {
    (new BackupValidator)->validate(bvSnapshotWith(function (array &$data): void {
        $data['notebooks'][1]['name'] = str_repeat('😀', 255);
        $data['notes'][0]['title'] = str_repeat('ữ', 255);
        $data['events'][0]['name'] = str_repeat('ữ', 200);
        $data['events'][0]['description'] = str_repeat('ữ', 5000);
    }));

    expect(true)->toBeTrue();
});

test('a blank name fails with blank_field', function (string $collection, int $index) {
    $snapshot = bvSnapshotWith(function (array &$data) use ($collection, $index): void {
        $data[$collection][$index]['name'] = "  \t";
    });

    bvExpectInvalid($snapshot, 'blank_field', "\$.data.{$collection}[{$index}].name");
})->with([['notebooks', 0], ['challenges', 1], ['events', 0]]);

test('a wrongly typed value fails with invalid_value and its path', function (string $collection, int $index, string $field, mixed $value) {
    $snapshot = bvSnapshotWith(function (array &$data) use ($collection, $index, $field, $value): void {
        $data[$collection][$index][$field] = $value;
    });

    bvExpectInvalid($snapshot, 'invalid_value', "\$.data.{$collection}[{$index}].{$field}");
})->with([
    ['notebooks', 0, 'is_default', 1],
    ['challenge_daily_records', 0, 'is_done', 'true'],
    ['challenges', 0, 'start_date', '2026-02-30'],
    ['challenges', 0, 'description', 12],
    ['challenge_daily_records', 1, 'journal', ['text']],
    ['notes', 0, 'body', null],
    ['events', 0, 'starts_at', '2026-12-21T22:00:00+07:00'],
]);

test('a collection that is not a list fails with invalid_value', function () {
    $snapshot = bvSnapshot();
    $snapshot['data']['events'] = ['first' => $snapshot['data']['events'][0]];

    bvExpectInvalid($snapshot, 'invalid_value', '$.data.events');
});

test('every reason code is distinct', function () {
    // The reason codes are the public string constants; PUBLIC_* are the import reasons they map to.
    $codes = [];
    foreach ((new ReflectionClass(InvalidBackupException::class))->getReflectionConstants(ReflectionClassConstant::IS_PUBLIC) as $constant) {
        if (is_string($constant->getValue()) && ! str_starts_with($constant->getName(), 'PUBLIC_')) {
            $codes[] = $constant->getValue();
        }
    }

    expect($codes)->toContain('unreadable')
        ->and(array_unique($codes))->toHaveCount(count($codes))
        ->and(array_unique(InvalidBackupException::PUBLIC_REASONS))->toHaveCount(count(InvalidBackupException::PUBLIC_REASONS));
});

test('the exception message names the reason and path but no value of the snapshot', function () {
    $secret = 'bí mật riêng tư';
    $snapshot = bvSnapshotWith(function (array &$data) use ($secret): void {
        $data['notes'][0]['title'] = $secret.str_repeat('x', 300);
    });

    try {
        (new BackupValidator)->validate($snapshot);
        Assert::fail('Expected the backup to be invalid.');
    } catch (InvalidBackupException $exception) {
        expect($exception->getMessage())->toBe('The backup is invalid: field_too_long at $.data.notes[0].title.')
            ->not->toContain($secret);
    }
});

/**
 * @param  array<string, mixed>  $schema
 * @return list<string>
 */
function bvSchemaFields(array $schema, string $ref): array
{
    $definition = $schema['$defs'][$ref];
    $properties = array_keys($definition['properties']);
    sort($properties);
    $required = $definition['required'];
    sort($required);

    expect($required)->toBe($properties)
        ->and($definition['additionalProperties'])->toBeFalse();

    return $properties;
}

test('backup-v1.schema.json lists exactly the fields the validator accepts', function () {
    $schema = json_decode(
        (string) file_get_contents(dirname(__DIR__, 3).'/contracts/backup/backup-v1.schema.json'),
        true,
        512,
        JSON_THROW_ON_ERROR,
    );

    $topLevel = array_keys($schema['properties']);
    $expectedTopLevel = BackupValidator::TOP_LEVEL_FIELDS;
    sort($topLevel);
    sort($expectedTopLevel);
    expect($topLevel)->toBe($expectedTopLevel)
        ->and($schema['additionalProperties'])->toBeFalse()
        ->and($schema['properties']['format']['const'])->toBe(BackupValidator::FORMAT)
        ->and($schema['properties']['schema_version']['const'])->toBe(BackupValidator::SCHEMA_VERSION);

    $collections = array_keys(BackupValidator::COLLECTIONS);
    foreach (['counts', 'data'] as $container) {
        $keys = array_keys($schema['properties'][$container]['properties']);
        expect($keys)->toBe($collections)
            ->and($schema['properties'][$container]['required'])->toBe($collections)
            ->and($schema['properties'][$container]['additionalProperties'])->toBeFalse();
    }

    $refs = [
        'notebooks' => 'notebook',
        'notes' => 'note',
        'challenges' => 'challenge',
        'challenge_target_periods' => 'challenge_target_period',
        'challenge_daily_records' => 'challenge_daily_record',
        'events' => 'event',
    ];
    foreach (BackupValidator::COLLECTIONS as $collection => $fields) {
        expect($schema['properties']['data']['properties'][$collection]['items']['$ref'])->toBe('#/$defs/'.$refs[$collection]);
        $accepted = $fields;
        sort($accepted);
        expect(bvSchemaFields($schema, $refs[$collection]))->toBe($accepted);
    }

    expect($schema['$defs']['notebook']['properties']['name']['maxLength'])->toBe(BackupValidator::NOTEBOOK_NAME_MAX_LENGTH)
        ->and($schema['$defs']['note']['properties']['title']['maxLength'])->toBe(BackupValidator::NOTE_TITLE_MAX_LENGTH)
        ->and($schema['$defs']['note']['properties']['body']['maxLength'])->toBe(BackupValidator::NOTE_BODY_MAX_LENGTH)
        ->and($schema['$defs']['challenge']['properties']['name']['maxLength'])->toBe(BackupValidator::CHALLENGE_NAME_MAX_LENGTH)
        ->and($schema['$defs']['event']['properties']['name']['maxLength'])->toBe(BackupValidator::EVENT_NAME_MAX_LENGTH)
        ->and($schema['$defs']['event']['properties']['description']['maxLength'])->toBe(BackupValidator::EVENT_DESCRIPTION_MAX_LENGTH)
        ->and($schema['$defs']['challenge_target_period']['properties']['target_days']['minimum'])->toBe(BackupValidator::TARGET_DAYS_MIN)
        ->and($schema['$defs']['challenge_target_period']['properties']['target_days']['maximum'])->toBe(BackupValidator::TARGET_DAYS_MAX);
});

/** @param  array<mixed>  $snapshot */
function bvRejection(array $snapshot): InvalidBackupException
{
    try {
        (new BackupValidator)->validate($snapshot);
    } catch (InvalidBackupException $exception) {
        return $exception;
    }

    Assert::fail('Expected the backup to be rejected.');
}

test('every validator rejection maps to one public import reason', function (Closure $snapshot, string $publicReason, string $publicPath) {
    $exception = bvRejection($snapshot());

    expect($exception->publicReason())->toBe($publicReason)
        ->and(InvalidBackupException::PUBLIC_REASONS)->toContain($publicReason)
        ->and($exception->publicPath())->toBe($publicPath);
})->with([
    'a list instead of an object' => [fn (): array => [1, 2], 'not_a_backup', '$.format'],
    'a wrong format marker' => [fn (): array => [...bvSnapshot(), 'format' => 'other-backup'], 'not_a_backup', '$.format'],
    'schema_version 2' => [fn (): array => [...bvSnapshot(), 'schema_version' => 2], 'unsupported_version', '$.schema_version'],
    'a missing data section' => [function (): array {
        $snapshot = bvSnapshot();
        unset($snapshot['data']);

        return $snapshot;
    }, 'incomplete', '$.data'],
    'a missing collection' => [function (): array {
        $snapshot = bvSnapshot();
        unset($snapshot['data']['events'], $snapshot['counts']['events']);

        return $snapshot;
    }, 'incomplete', '$.counts.events'],
    'a null data section' => [fn (): array => [...bvSnapshot(), 'data' => null], 'incomplete', '$.data'],
    'a collection that is not a list' => [function (): array {
        $snapshot = bvSnapshot();
        $snapshot['data']['notes'] = 'none';

        return $snapshot;
    }, 'incomplete', '$.data.notes'],
    'an edited record without a new hash' => [function (): array {
        $snapshot = bvSnapshot();
        $snapshot['data']['notes'][0]['title'] = 'Đã sửa';

        return $snapshot;
    }, 'hash_mismatch', '$.payload_sha256'],
    'a count mismatch' => [function (): array {
        $snapshot = bvSnapshot();
        $snapshot['counts']['notes'] = 2;

        return $snapshot;
    }, 'count_mismatch', '$.counts.notes'],
    'a record missing a field' => [fn (): array => bvSnapshotWith(function (array &$data): void {
        unset($data['notes'][0]['body']);
    }), 'invalid_record', '$.data.notes[0].body'],
    'a record with a dangling reference' => [fn (): array => bvSnapshotWith(function (array &$data): void {
        $data['notes'][0]['notebook_id'] = BV_MISSING;
    }), 'invalid_record', '$.data.notes[0].notebook_id'],
    'an invalid envelope value' => [fn (): array => [...bvSnapshot(), 'timezone' => 'Mars/Base'], 'invalid_record', '$.timezone'],
    'a negative count' => [function (): array {
        $snapshot = bvSnapshot();
        $snapshot['counts']['events'] = -1;

        return $snapshot;
    }, 'invalid_record', '$.counts.events'],
]);

test('the public path of an unknown field names its holder, never the field name from the file', function (Closure $snapshot, string $publicPath) {
    $exception = bvRejection($snapshot());

    expect($exception->reason)->toBe(InvalidBackupException::UNKNOWN_FIELD)
        ->and($exception->publicPath())->toBe($publicPath)
        ->and($exception->publicPath())->not->toContain('bí mật');
})->with([
    'in a record' => [fn (): array => bvSnapshotWith(function (array &$data): void {
        $data['notes'][0]['bí mật.x[0].y'] = 1;
    }), '$.data.notes[0]'],
    'in counts' => [function (): array {
        $snapshot = bvSnapshot();
        $snapshot['counts']['bí mật'] = 1;

        return $snapshot;
    }, '$.counts'],
    'in data' => [function (): array {
        $snapshot = bvSnapshot();
        $snapshot['data']['bí mật'] = [];

        return $snapshot;
    }, '$.data'],
    'at the top level' => [fn (): array => [...bvSnapshot(), 'bí mật' => true], '$'],
]);

test('a path-like unknown field name never reaches the public path or the message', function (Closure $snapshot, string $field, string $publicPath) {
    $exception = bvRejection($snapshot());

    expect($exception->reason)->toBe(InvalidBackupException::UNKNOWN_FIELD)
        ->and($exception->publicPath())->toBe($publicPath)
        ->and($exception->publicPath())->not->toContain($field)
        ->and($exception->getMessage())->toBe("The backup is invalid: unknown_field at {$publicPath}.")
        ->and($exception->getMessage())->not->toContain($field);
})->with([
    'at the top level, shaped like a record path' => [
        fn (): array => [...bvSnapshot(), 'data.abc[12].x' => true], 'data.abc[12].x', '$',
    ],
    'at the top level, shaped like the counts holder' => [
        fn (): array => [...bvSnapshot(), 'counts.notes' => 1], 'counts.notes', '$',
    ],
    'in data, shaped like a record' => [function (): array {
        $snapshot = bvSnapshot();
        $snapshot['data']['secret[99].z'] = [];

        return $snapshot;
    }, 'secret[99].z', '$.data'],
    'in counts, shaped like a record' => [function (): array {
        $snapshot = bvSnapshot();
        $snapshot['counts']['secret[1].y'] = 1;

        return $snapshot;
    }, 'secret[1].y', '$.counts'],
    'in a record, shaped like a nested record' => [fn (): array => bvSnapshotWith(function (array &$data): void {
        $data['notes'][0]['events[7].z'] = 1;
    }), 'events[7].z', '$.data.notes[0]'],
]);

test('Story 7.15 AC-1: a value with a trailing newline is refused by every pattern', function (Closure $snapshot, string $path) {
    bvExpectInvalid($snapshot(), 'invalid_value', $path);
})->with([
    'an ID' => [fn (): array => bvSnapshotWith(function (array &$data): void {
        $data['events'][0]['id'] = BV_EVENT."\n";
    }), '$.data.events[0].id'],
    'a reference' => [fn (): array => bvSnapshotWith(function (array &$data): void {
        $data['challenge_daily_records'][0]['challenge_id'] = BV_CHALLENGE_ACTIVE."\n";
    }), '$.data.challenge_daily_records[0].challenge_id'],
    'a date' => [fn (): array => bvSnapshotWith(function (array &$data): void {
        $data['challenge_daily_records'][0]['local_date'] = "2026-12-01\n";
    }), '$.data.challenge_daily_records[0].local_date'],
    'an instant' => [fn (): array => bvSnapshotWith(function (array &$data): void {
        $data['events'][0]['starts_at'] = "2026-12-21T15:00:00Z\n";
    }), '$.data.events[0].starts_at'],
    'exported_at' => [fn (): array => [...bvSnapshot(), 'exported_at' => "2026-12-22T03:00:00Z\n"], '$.exported_at'],
    'the payload digest' => [function (): array {
        $snapshot = bvSnapshot();

        return [...$snapshot, 'payload_sha256' => $snapshot['payload_sha256']."\n"];
    }, '$.payload_sha256'],
]);

test('Story 7.15 AC-4: a real timezone that account_states cannot hold fails with invalid_timezone', function (string $timezone) {
    bvExpectInvalid([...bvSnapshot(), 'timezone' => $timezone], 'invalid_timezone', '$.timezone');
})->with(['Asia/Bangkok', 'UTC', "Asia/Ho_Chi_Minh\n"]);

test('Story 7.15 AC-4: an event whose bounds are equal once stored to the second fails', function (string $startsAt, string $endsAt) {
    $snapshot = bvSnapshotWith(function (array &$data) use ($startsAt, $endsAt): void {
        $data['events'][0]['starts_at'] = $startsAt;
        $data['events'][0]['ends_at'] = $endsAt;
    });

    bvExpectInvalid($snapshot, 'event_not_after_start', '$.data.events[0].ends_at');
})->with([
    'both round down' => ['2026-12-21T15:00:00Z', '2026-12-21T15:00:00.499999Z'],
    'both round up' => ['2026-12-21T15:00:00.500000Z', '2026-12-21T15:00:01Z'],
    // PostgreSQL rounds a half away from 2000-01-01, so before that date a half goes down.
    'before 2000 a half rounds down' => ['1999-12-31T23:59:58Z', '1999-12-31T23:59:58.500000Z'],
]);

test('Story 7.15 AC-4: an event whose bounds stay apart once stored passes', function (string $startsAt, string $endsAt) {
    (new BackupValidator)->validate(bvSnapshotWith(function (array &$data) use ($startsAt, $endsAt): void {
        $data['events'][0]['starts_at'] = $startsAt;
        $data['events'][0]['ends_at'] = $endsAt;
    }));

    expect(true)->toBeTrue();
})->with([
    'one second' => ['2026-12-21T15:00:00Z', '2026-12-21T15:00:01Z'],
    'a half rounds up' => ['2026-12-21T15:00:00Z', '2026-12-21T15:00:00.500000Z'],
    'two parts of one second' => ['2026-12-21T15:00:00.499999Z', '2026-12-21T15:00:00.500000Z'],
    'before 2000, just over a half' => ['1999-12-31T23:59:58Z', '1999-12-31T23:59:58.500001Z'],
    'before 1900' => ['1899-12-31T00:00:00Z', '1899-12-31T01:00:00Z'],
]);

test('Story 7.15 AC-4: a daily record after the account date of exported_at fails and one on that date passes', function () {
    // 2026-12-21T17:30Z is already 2026-12-22 for the account.
    $withRecordOn = fn (string $date): array => [...bvSnapshotWith(function (array &$data) use ($date): void {
        $data['challenge_daily_records'][1]['local_date'] = $date;
    }), 'exported_at' => '2026-12-21T17:30:00Z'];

    (new BackupValidator)->validate($withRecordOn('2026-12-22'));
    bvExpectInvalid($withRecordOn('2026-12-23'), 'record_after_export_date', '$.data.challenge_daily_records[1].local_date');
    expect(bvRejection($withRecordOn('2026-12-23'))->publicReason())->toBe('invalid_record');
});

test('Story 7.15 AC-4: a blank journal and a challenge description over 5,000 characters stay valid', function () {
    (new BackupValidator)->validate(bvSnapshotWith(function (array &$data): void {
        $data['challenge_daily_records'][1]['journal'] = '   ';
        $data['challenge_daily_records'][2]['journal'] = '';
        $data['challenges'][0]['description'] = str_repeat('ữ', 5001);
    }));

    expect(true)->toBeTrue();
});

test('an unreadable file maps to the unreadable public reason at the root', function () {
    $exception = new InvalidBackupException(InvalidBackupException::UNREADABLE, '$');

    expect($exception->publicReason())->toBe('unreadable')
        ->and($exception->publicPath())->toBe('$');
});

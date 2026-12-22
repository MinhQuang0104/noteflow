<?php

use App\Models\User;
use App\Modules\Backup\Application\PreflightBackupQuery;
use App\Modules\Backup\Domain\CanonicalJson;
use App\Modules\Backup\Domain\Exceptions\InvalidBackupException;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Assert;

/*
 * The file under test comes from the Story 6.1 export, which owns its
 * read-only REPEATABLE READ transaction, so these tests commit their data and
 * clean up instead of using RefreshDatabase.
 */

const BPF_FACT_TABLES = ['notebooks', 'notes', 'challenges', 'challenge_target_periods', 'challenge_daily_records', 'events'];

function resetBackupPreflightTables(): void
{
    DB::table('events')->delete();
    DB::table('mutation_commands')->delete();
    DB::table('notes')->delete();
    DB::table('notebooks')->delete();
    DB::table('challenge_daily_records')->delete();
    DB::table('challenge_target_periods')->delete();
    DB::table('challenges')->delete();
    DB::table('account_states')->delete();
    DB::table('users')->delete();
}

beforeEach(function () {
    DB::setDefaultConnection('pgsql');
    resetBackupPreflightTables();
    app()->instance(Clock::class, new class implements Clock
    {
        public function now(): DateTimeImmutable
        {
            return new DateTimeImmutable('2026-12-21T17:30:00+00:00');
        }
    });
});

afterEach(function () {
    while (DB::connection('pgsql')->transactionLevel() > 0) {
        DB::connection('pgsql')->rollBack();
    }
    resetBackupPreflightTables();
});

/** An owner with two notebooks, a note, a challenge with a target, two daily records (one done, one journal) and an event. */
function bpfOwner(): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 7,
        'data_epoch' => 3,
        'write_state' => 'open',
    ]);
    $notebookId = 'e0000000-0000-4000-8000-000000000001';
    $challengeId = 'e0000000-0000-4000-8000-000000000021';
    DB::table('notebooks')->insert([
        ['id' => $notebookId, 'owner_id' => $owner->id, 'name' => 'Ghi chú nhanh', 'is_default' => true, 'row_version' => 1, 'created_at' => '2026-11-01 00:00:00', 'updated_at' => '2026-11-01 00:00:00'],
        ['id' => 'e0000000-0000-4000-8000-000000000002', 'owner_id' => $owner->id, 'name' => 'Công việc', 'is_default' => false, 'row_version' => 1, 'created_at' => '2026-11-02 00:00:00', 'updated_at' => '2026-11-02 00:00:00'],
    ]);
    DB::table('notes')->insert([
        'id' => 'e0000000-0000-4000-8000-000000000011', 'owner_id' => $owner->id, 'notebook_id' => $notebookId,
        'title' => 'Tiêu đề', 'body' => 'Nội dung', 'row_version' => 1, 'content_version' => 1, 'membership_version' => 1,
        'created_at' => '2026-11-02 00:00:00', 'updated_at' => '2026-11-02 00:00:00',
    ]);
    DB::table('challenges')->insert([
        'id' => $challengeId, 'owner_id' => $owner->id, 'name' => 'Chạy bộ', 'description' => null,
        'start_date' => '2026-12-01', 'archived_on' => null, 'row_version' => 1, 'created_at' => '2026-12-01 00:00:00', 'updated_at' => '2026-12-01 00:00:00',
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $challengeId, 'target_days' => 4, 'effective_from' => '2026-12-01',
        'created_at' => '2026-12-01 00:00:00', 'updated_at' => '2026-12-01 00:00:00',
    ]);
    DB::table('challenge_daily_records')->insert([
        ['owner_id' => $owner->id, 'challenge_id' => $challengeId, 'local_date' => '2026-12-01', 'is_done' => true, 'journal' => null, 'completion_version' => 1, 'journal_version' => 0, 'row_version' => 1, 'created_at' => '2026-12-01 00:00:00', 'updated_at' => '2026-12-01 00:00:00'],
        ['owner_id' => $owner->id, 'challenge_id' => $challengeId, 'local_date' => '2026-12-02', 'is_done' => false, 'journal' => 'Nhật ký', 'completion_version' => 0, 'journal_version' => 1, 'row_version' => 1, 'created_at' => '2026-12-02 00:00:00', 'updated_at' => '2026-12-02 00:00:00'],
    ]);
    DB::table('events')->insert([
        'id' => 'e0000000-0000-4000-8000-000000000031', 'owner_id' => $owner->id, 'name' => 'Họp', 'description' => null,
        'starts_at' => '2026-12-21 15:00:00+00', 'ends_at' => '2026-12-21 16:00:00+00', 'row_version' => 1,
        'created_at' => '2026-12-20 00:00:00+00', 'updated_at' => '2026-12-20 00:00:00+00',
    ]);

    return $owner;
}

/** The bytes of the owner's backup file as the Story 6.1 export hands them over. */
function bpfExportedBytes(User $owner): string
{
    $response = test()->actingAs($owner)->get('/api/v1/backup/export', ['Accept' => 'application/json']);
    $response->assertOk();

    return (string) $response->getContent();
}

/**
 * The exported file decoded, changed by $change and encoded again.
 *
 * @param  Closure(array<string, mixed>&): void  $change
 */
function bpfEdited(string $bytes, Closure $change, bool $rehash = false): string
{
    /** @var array<string, mixed> $file */
    $file = json_decode($bytes, true, 512, JSON_THROW_ON_ERROR);
    $change($file);
    if ($rehash) {
        $file['payload_sha256'] = CanonicalJson::sha256($file['data']);
    }

    return json_encode($file, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR);
}

function bpfPreflight(User $owner, string $bytes): TestResponse
{
    return test()->actingAs($owner)->call(
        'POST',
        '/api/v1/backup/imports/preflight',
        [],
        [],
        [],
        ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json', 'CONTENT_LENGTH' => (string) strlen($bytes)],
        $bytes,
    );
}

/**
 * Everything a preflight must leave untouched: the owner's facts, the
 * account state (revision, epoch, write state), the command ledger and the
 * files under storage/app.
 *
 * @return array<string, mixed>
 */
function bpfLiveState(User $owner): array
{
    $files = is_dir(storage_path('app')) ? File::allFiles(storage_path('app')) : [];
    $state = ['files' => array_map(fn (SplFileInfo $file): string => $file->getPathname(), $files)];
    foreach (BPF_FACT_TABLES as $table) {
        $state[$table] = DB::table($table)->where('owner_id', $owner->id)->get()
            ->map(fn (object $row): array => (array) $row)
            ->sortBy(fn (array $row): string => json_encode($row, JSON_THROW_ON_ERROR))
            ->values()->all();
    }
    $state['account_state'] = (array) DB::table('account_states')->where('owner_id', $owner->id)
        ->first(['account_revision', 'data_epoch', 'write_state', 'timezone']);
    $state['mutation_commands'] = DB::table('mutation_commands')->count();

    return $state;
}

/** @return list<string> The SQL of every statement that $action runs. */
function bpfStatements(Closure $action): array
{
    $statements = [];
    DB::connection('pgsql')->listen(function (QueryExecuted $query) use (&$statements): void {
        $statements[] = $query->sql;
    });
    $action();

    return $statements;
}

test('a file exported by Story 6.1 passes with its summary and the SHA-256 of its bytes, and nothing changes', function () {
    $owner = bpfOwner();
    $bytes = bpfExportedBytes($owner);
    $before = bpfLiveState($owner);

    $response = null;
    $statements = bpfStatements(function () use ($owner, $bytes, &$response): void {
        $response = bpfPreflight($owner, $bytes);
    });

    $response->assertOk();
    expect($response->json())->toBe([
        'schema_version' => 1,
        'exported_at' => '2026-12-21T17:30:00Z',
        'timezone' => 'Asia/Ho_Chi_Minh',
        'counts' => [
            'notebooks' => 2,
            'notes' => 1,
            'challenges' => 1,
            'challenge_target_periods' => 1,
            'challenge_daily_records' => 2,
            'events' => 1,
        ],
        'done_days' => 1,
        'journals' => 1,
        'fingerprint' => hash('sha256', $bytes),
    ]);
    expect(bpfLiveState($owner))->toBe($before);
    foreach ($statements as $sql) {
        expect($sql)->not->toMatch('/^\s*(insert|update|delete|truncate|create|alter|drop|lock)\b/i');
    }
});

test('the fingerprint is the SHA-256 of the bytes as sent, so reformatting the same backup changes it', function () {
    $owner = bpfOwner();
    $bytes = bpfExportedBytes($owner);
    $pretty = json_encode(json_decode($bytes, true, 512, JSON_THROW_ON_ERROR), JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);

    $compact = bpfPreflight($owner, $bytes)->assertOk();
    $reformatted = bpfPreflight($owner, $pretty)->assertOk();

    expect($compact->json('fingerprint'))->toBe(hash('sha256', $bytes))
        ->and($reformatted->json('fingerprint'))->toBe(hash('sha256', $pretty))
        ->and($reformatted->json('fingerprint'))->not->toBe($compact->json('fingerprint'))
        ->and($reformatted->json('counts'))->toBe($compact->json('counts'));
});

test('an invalid file fails with its own reason and JSON path, and nothing changes', function (Closure $file, string $reason, string $path) {
    $owner = bpfOwner();
    $bytes = $file(bpfExportedBytes($owner));
    $before = bpfLiveState($owner);

    $response = null;
    $statements = bpfStatements(function () use ($owner, $bytes, &$response): void {
        $response = bpfPreflight($owner, $bytes);
    });

    $response->assertStatus(422);
    expect($response->json('code'))->toBe('backup_invalid')
        ->and($response->json('reason'))->toBe($reason)
        ->and($response->json('path'))->toBe($path)
        ->and($response->json('message'))->toContain('Dữ liệu hiện tại không thay đổi.')
        ->and($response->json())->not->toHaveKey('fingerprint');
    expect(bpfLiveState($owner))->toBe($before);
    foreach ($statements as $sql) {
        expect($sql)->not->toMatch('/^\s*(insert|update|delete|truncate|create|alter|drop|lock)\b/i');
    }
})->with([
    'unreadable JSON' => [fn (string $bytes): string => substr($bytes, 0, intdiv(strlen($bytes), 2)), 'unreadable', '$'],
    'bytes that are not UTF-8' => [fn (string $bytes): string => "\xFF\xFE".$bytes, 'unreadable', '$'],
    'an empty body' => [fn (string $bytes): string => '', 'unreadable', '$'],
    'a JSON document that is not a backup' => [fn (string $bytes): string => '{"title":"Ghi chú","items":[]}', 'not_a_backup', '$.format'],
    'a JSON scalar' => [fn (string $bytes): string => '"noteflow-backup"', 'not_a_backup', '$'],
    'schema_version 2' => [fn (string $bytes): string => bpfEdited($bytes, function (array &$file): void {
        $file['schema_version'] = 2;
    }), 'unsupported_version', '$.schema_version'],
    'a missing data section' => [fn (string $bytes): string => bpfEdited($bytes, function (array &$file): void {
        unset($file['data']);
    }), 'incomplete', '$.data'],
    'an edited record without a new hash' => [fn (string $bytes): string => bpfEdited($bytes, function (array &$file): void {
        $file['data']['notes'][0]['title'] = 'Tiêu đề đã sửa';
    }), 'hash_mismatch', '$.payload_sha256'],
    'a count mismatch' => [fn (string $bytes): string => bpfEdited($bytes, function (array &$file): void {
        $file['counts']['events'] = 2;
    }), 'count_mismatch', '$.counts.events'],
    'an invalid record with a matching hash' => [fn (string $bytes): string => bpfEdited($bytes, function (array &$file): void {
        $file['data']['notes'][0]['notebook_id'] = 'e0000000-0000-4000-8000-000000000099';
    }, rehash: true), 'invalid_record', '$.data.notes[0].notebook_id'],
]);

test('preflight reads no table and keeps nothing: the query is a pure function of the bytes', function () {
    $owner = bpfOwner();
    $bytes = bpfExportedBytes($owner);
    $query = app(PreflightBackupQuery::class);

    $statements = bpfStatements(function () use ($query, $bytes): void {
        $query->execute($bytes);
        try {
            $query->execute('{"format":"other"}');
        } catch (InvalidBackupException) {
            // Expected: the rejection path runs no statement either.
        }
    });

    expect($statements)->toBe([]);
});

test('a file preflight accepts is accepted again with the same fingerprint, as restore will revalidate it', function () {
    $owner = bpfOwner();
    $bytes = bpfExportedBytes($owner);

    $first = bpfPreflight($owner, $bytes)->assertOk();
    $second = bpfPreflight($owner, $bytes)->assertOk();

    expect($second->json())->toBe($first->json());
});

test('a rejection never reaches a summary', function () {
    $owner = bpfOwner();
    $bytes = bpfEdited(bpfExportedBytes($owner), function (array &$file): void {
        $file['counts']['notes'] = 5;
    });

    try {
        app(PreflightBackupQuery::class)->execute($bytes);
    } catch (InvalidBackupException $exception) {
        expect($exception->publicReason())->toBe('count_mismatch');

        return;
    }

    Assert::fail('Expected the preflight to reject the file.');
});

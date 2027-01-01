<?php

use App\Models\User;
use App\Modules\Backup\Domain\CanonicalJson;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Testing\TestResponse;

/*
 * The preflight reads no table, so these tests build backup files in memory
 * and only need an owner; they commit it and clean up like the export tests.
 */

const BPA_SECRET_TITLE = 'Tiêu đề riêng tư không được lộ ra';
const BPA_SECRET_KEY = 'khóa riêng tư không được lộ ra';
const BPA_MAX_BYTES = 5 * 1024 * 1024;
// The contract's PrivateNoStore header; Symfony may normalise the directive order.
const BPA_PRIVATE_NO_STORE = '/^(private, ?no-store|no-store, ?private)$/';

function resetBackupPreflightApiTables(): void
{
    DB::table('account_states')->delete();
    DB::table('users')->delete();
}

beforeEach(function () {
    DB::setDefaultConnection('pgsql');
    resetBackupPreflightApiTables();
});

afterEach(function () {
    while (DB::connection('pgsql')->transactionLevel() > 0) {
        DB::connection('pgsql')->rollBack();
    }
    resetBackupPreflightApiTables();
});

function bpaOwner(): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 4,
        'data_epoch' => 1,
        'write_state' => 'open',
    ]);

    return $owner;
}

/**
 * A valid backup file whose note carries BPA_SECRET_TITLE, changed by $change
 * before the counts and digest are computed.
 *
 * @param  (Closure(array<string, list<array<string, mixed>>>&): void)|null  $change
 * @return array<string, mixed>
 */
function bpaFile(?Closure $change = null): array
{
    $data = [
        'notebooks' => [
            ['id' => 'f0000000-0000-4000-8000-000000000001', 'name' => 'Ghi chú nhanh', 'is_default' => true, 'created_at' => '2026-11-01T00:00:00Z', 'updated_at' => '2026-11-01T00:00:00Z'],
        ],
        'notes' => [
            ['id' => 'f0000000-0000-4000-8000-000000000011', 'notebook_id' => 'f0000000-0000-4000-8000-000000000001', 'title' => BPA_SECRET_TITLE, 'body' => 'Nội dung', 'created_at' => '2026-11-02T00:00:00Z', 'updated_at' => '2026-11-02T00:00:00Z'],
        ],
        'challenges' => [],
        'challenge_target_periods' => [],
        'challenge_daily_records' => [],
        'events' => [],
    ];
    if ($change !== null) {
        $change($data);
    }

    return [
        'format' => 'noteflow-backup',
        'schema_version' => 1,
        'exported_at' => '2026-12-21T17:30:00Z',
        'timezone' => 'Asia/Ho_Chi_Minh',
        'counts' => array_map(count(...), $data),
        'payload_sha256' => CanonicalJson::sha256($data),
        'data' => $data,
    ];
}

/** @param  array<string, mixed>  $file */
function bpaBytes(array $file): string
{
    return json_encode($file, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
}

/** @param  array<string, string>  $server */
function bpaPost(string $bytes, array $server = []): TestResponse
{
    return test()->call('POST', '/api/v1/backup/imports/preflight', [], [], [], [
        'CONTENT_TYPE' => 'application/json',
        'HTTP_ACCEPT' => 'application/json',
        'CONTENT_LENGTH' => (string) strlen($bytes),
        ...$server,
    ], $bytes);
}

/** @return ArrayObject<int, MessageLogged> Every message logged from now on. */
function bpaCaptureLogs(): ArrayObject
{
    $logged = new ArrayObject;
    Event::listen(MessageLogged::class, function (MessageLogged $event) use ($logged): void {
        $logged->append($event);
    });

    return $logged;
}

test('a guest gets 401 and the file is not checked', function () {
    $response = bpaPost(bpaBytes(bpaFile()));

    $response->assertStatus(401);
    expect($response->headers->get('Cache-Control'))->toMatch(BPA_PRIVATE_NO_STORE)
        ->and((string) $response->getContent())->not->toContain('fingerprint')
        ->not->toContain(BPA_SECRET_TITLE);
});

test('a non-owner gets 403 and the file is not checked', function () {
    $this->actingAs(User::factory()->create());

    $response = bpaPost(bpaBytes(bpaFile()));

    $response->assertStatus(403);
    expect((string) $response->getContent())->not->toContain('fingerprint');
});

test('the owner gets the summary of a valid file as private JSON without any record content', function () {
    $this->actingAs(bpaOwner());
    $bytes = bpaBytes(bpaFile());

    $response = bpaPost($bytes);

    $response->assertOk();
    expect($response->headers->get('Content-Type'))->toBe('application/json')
        ->and($response->headers->get('Cache-Control'))->toMatch(BPA_PRIVATE_NO_STORE)
        ->and($response->json('fingerprint'))->toBe(hash('sha256', $bytes))
        ->and($response->json('counts.notes'))->toBe(1)
        ->and((string) $response->getContent())->not->toContain(BPA_SECRET_TITLE);
});

test('a charset parameter on application/json is accepted', function () {
    $this->actingAs(bpaOwner());

    bpaPost(bpaBytes(bpaFile()), ['CONTENT_TYPE' => 'application/json; charset=utf-8'])->assertOk();
});

test('a body over 5 MB is refused as backup_too_large before it is checked', function (bool $declareLength) {
    $this->actingAs(bpaOwner());
    $logged = bpaCaptureLogs();
    $bytes = '{"pad":"'.str_repeat('a', BPA_MAX_BYTES - 9).'"}';
    expect(strlen($bytes))->toBe(BPA_MAX_BYTES + 1);
    $server = $declareLength ? [] : ['CONTENT_LENGTH' => ''];

    $response = bpaPost($bytes, $server);

    $response->assertStatus(413);
    expect($response->headers->get('Content-Type'))->toBe('application/problem+json')
        ->and($response->headers->get('Cache-Control'))->toMatch(BPA_PRIVATE_NO_STORE)
        ->and($response->json())->toBe([
            'code' => 'backup_too_large',
            'message' => 'Tệp sao lưu lớn hơn 5 MB nên không thể kiểm tra. Dữ liệu hiện tại không thay đổi.',
            'max_bytes' => BPA_MAX_BYTES,
        ])
        ->and($logged->getArrayCopy())->toBe([]);
})->with(['declared Content-Length' => [true], 'no Content-Length' => [false]]);

test('a declared length over 5 MB is refused even when the body is small', function () {
    $this->actingAs(bpaOwner());

    $response = bpaPost(bpaBytes(bpaFile()), ['CONTENT_LENGTH' => (string) (BPA_MAX_BYTES + 1)]);

    $response->assertStatus(413);
    expect($response->json('code'))->toBe('backup_too_large');
});

test('a body of exactly 5 MB is checked, not refused for its size', function () {
    $this->actingAs(bpaOwner());
    $bytes = '{"pad":"'.str_repeat('a', BPA_MAX_BYTES - 10).'"}';
    expect(strlen($bytes))->toBe(BPA_MAX_BYTES);

    $response = bpaPost($bytes);

    $response->assertStatus(422);
    expect($response->json('reason'))->toBe('not_a_backup');
});

test('a body that is not sent as application/json is refused with 415', function (string $contentType) {
    $this->actingAs(bpaOwner());

    $response = bpaPost(bpaBytes(bpaFile()), ['CONTENT_TYPE' => $contentType]);

    $response->assertStatus(415);
    expect($response->headers->get('Content-Type'))->toBe('application/problem+json')
        ->and($response->json())->toBe([
            'code' => 'backup_unsupported_media_type',
            'message' => 'Tệp sao lưu phải được gửi dưới dạng JSON. Dữ liệu hiện tại không thay đổi.',
        ]);
})->with(['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'application/jsonp', '']);

test('every backup_invalid reason carries its JSON path and a message with no file content', function (Closure $bytes, string $reason, string $path) {
    $this->actingAs(bpaOwner());
    $logged = bpaCaptureLogs();
    $body = $bytes();

    $response = bpaPost($body);

    $response->assertStatus(422);
    expect($response->headers->get('Content-Type'))->toBe('application/problem+json')
        ->and($response->headers->get('Cache-Control'))->toMatch(BPA_PRIVATE_NO_STORE)
        ->and(array_keys($response->json()))->toBe(['code', 'message', 'reason', 'path'])
        ->and($response->json('code'))->toBe('backup_invalid')
        ->and($response->json('reason'))->toBe($reason)
        ->and($response->json('path'))->toBe($path)
        ->and((string) $response->getContent())->not->toContain(BPA_SECRET_TITLE)
        ->not->toContain(BPA_SECRET_KEY)
        ->and($logged->getArrayCopy())->toBe([]);
    if ($reason === 'invalid_record') {
        expect($response->json('message'))->toContain($path);
    }
})->with([
    'unreadable' => [fn (): string => '{"note":"'.BPA_SECRET_TITLE.'",', 'unreadable', '$'],
    'not_a_backup' => [fn (): string => json_encode(['title' => BPA_SECRET_TITLE], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR), 'not_a_backup', '$.format'],
    'unsupported_version' => [fn (): string => bpaBytes([...bpaFile(), 'schema_version' => 2]), 'unsupported_version', '$.schema_version'],
    'incomplete' => [function (): string {
        $file = bpaFile();
        unset($file['data']['events']);

        return bpaBytes($file);
    }, 'incomplete', '$.data.events'],
    'hash_mismatch' => [function (): string {
        $file = bpaFile();
        $file['data']['notes'][0]['body'] = 'Sửa tay';

        return bpaBytes($file);
    }, 'hash_mismatch', '$.payload_sha256'],
    'count_mismatch' => [fn (): string => bpaBytes([...bpaFile(), 'counts' => [...bpaFile()['counts'], 'notes' => 3]]), 'count_mismatch', '$.counts.notes'],
    'invalid_record (a value too long)' => [fn (): string => bpaBytes(bpaFile(function (array &$data): void {
        $data['notes'][0]['title'] = str_repeat(BPA_SECRET_TITLE, 20);
    })), 'invalid_record', '$.data.notes[0].title'],
    'invalid_record (an unknown field named by the file)' => [fn (): string => bpaBytes(bpaFile(function (array &$data): void {
        $data['notes'][0][BPA_SECRET_KEY] = BPA_SECRET_TITLE;
    })), 'invalid_record', '$.data.notes[0]'],
    'invalid_record (a top-level unknown field shaped like a record path)' => [
        fn (): string => bpaBytes([...bpaFile(), 'data.abc[12].x' => true]), 'invalid_record', '$',
    ],
    'invalid_record (an unknown collection shaped like a record)' => [function (): string {
        $file = bpaFile();
        $file['data']['secret[99].z'] = [];

        return bpaBytes($file);
    }, 'invalid_record', '$.data'],
]);

test('preflight leaves account_revision, data_epoch and write_state unchanged', function () {
    $owner = bpaOwner();
    $this->actingAs($owner);
    $before = (array) DB::table('account_states')->where('owner_id', $owner->id)->first();

    bpaPost(bpaBytes(bpaFile()))->assertOk();
    bpaPost('not json')->assertStatus(422);

    expect((array) DB::table('account_states')->where('owner_id', $owner->id)->first())->toBe($before);
});

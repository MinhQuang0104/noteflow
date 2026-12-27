<?php

use App\Models\User;
use App\Modules\Backup\Contracts\RestoreFaultInjector;
use App\Modules\Backup\Domain\CanonicalJson;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Testing\TestResponse;

/*
 * The import endpoints run the restore, which owns its transactions (the
 * start step commits before the replacement), so these tests commit their
 * data and clean up instead of wrapping each test in RefreshDatabase.
 */

const BIA_OPERATION = '30000000-0000-4000-8000-000000000001';

const BIA_OTHER_OPERATION = '30000000-0000-4000-8000-000000000002';

/** A value that appears only inside the backup file; it must never reach a log. */
const BIA_SECRET = 'NỘI-DUNG-RIÊNG-7f3a9c';

function resetBackupImportApiTables(): void
{
    DB::table('account_states')->update(['active_import_operation_id' => null]);
    DB::table('backup_import_operations')->delete();
    DB::table('events')->delete();
    DB::table('mutation_commands')->delete();
    DB::table('notes')->delete();
    DB::table('notebooks')->delete();
    DB::table('challenge_daily_records')->delete();
    DB::table('challenge_target_periods')->delete();
    DB::table('challenges')->delete();
    DB::table('account_states')->delete();
    DB::table('personal_access_tokens')->delete();
    DB::table('sessions')->delete();
    DB::table('users')->delete();
}

beforeEach(function () {
    DB::setDefaultConnection('pgsql');
    resetBackupImportApiTables();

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
    resetBackupImportApiTables();
});

function biaOwner(int $epoch = 3, int $revision = 7): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => $revision,
        'data_epoch' => $epoch,
        'write_state' => 'open',
    ]);
    DB::table('notebooks')->insert([
        'id' => '3a000000-0000-4000-8000-000000000001', 'owner_id' => $owner->id, 'name' => 'Sổ cũ', 'is_default' => true,
        'row_version' => 4, 'created_at' => '2026-10-01 00:00:00', 'updated_at' => '2026-10-01 00:00:00',
    ]);

    return $owner;
}

/** Another account (a plain user, since only one owner may exist) with its own account state. */
function biaOtherAccount(): User
{
    $other = User::factory()->create(['is_owner' => false]);
    DB::table('account_states')->insert([
        'owner_id' => $other->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 0,
        'data_epoch' => 1,
        'write_state' => 'open',
    ]);

    return $other;
}

function biaFile(string $noteTitle = 'Kế hoạch'): string
{
    $data = [
        'notebooks' => [
            ['id' => '3b000000-0000-4000-8000-000000000001', 'name' => 'Ghi chú nhanh', 'is_default' => true, 'created_at' => '2026-11-01T08:00:00Z', 'updated_at' => '2026-11-01T08:00:00Z'],
        ],
        'notes' => [
            ['id' => '3b000000-0000-4000-8000-000000000011', 'notebook_id' => '3b000000-0000-4000-8000-000000000001', 'title' => $noteTitle, 'body' => BIA_SECRET, 'created_at' => '2026-11-04T10:00:00Z', 'updated_at' => '2026-11-05T10:00:00Z'],
        ],
        'challenges' => [
            ['id' => '3b000000-0000-4000-8000-000000000021', 'name' => 'Chạy bộ', 'description' => null, 'start_date' => '2026-12-01', 'archived_on' => null, 'created_at' => '2026-12-01T01:00:00Z', 'updated_at' => '2026-12-01T01:00:00Z'],
        ],
        'challenge_target_periods' => [
            ['challenge_id' => '3b000000-0000-4000-8000-000000000021', 'effective_from' => '2026-12-01', 'target_days' => 3],
        ],
        'challenge_daily_records' => [
            ['challenge_id' => '3b000000-0000-4000-8000-000000000021', 'local_date' => '2026-12-01', 'is_done' => true, 'journal' => null],
        ],
        'events' => [],
    ];

    return json_encode([
        'format' => 'noteflow-backup',
        'schema_version' => 1,
        'exported_at' => '2026-12-21T09:00:00Z',
        'timezone' => 'Asia/Ho_Chi_Minh',
        'counts' => array_map(count(...), $data),
        'payload_sha256' => CanonicalJson::sha256($data),
        'data' => $data,
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
}

/** @param  array<string, string>  $server */
function biaImport(string $bytes, array $query = [], array $server = []): TestResponse
{
    $query = [
        'operation_id' => BIA_OPERATION,
        'data_epoch' => '3',
        'fingerprint' => hash('sha256', $bytes),
        ...$query,
    ];

    return test()->call('POST', '/api/v1/backup/imports?'.http_build_query($query), [], [], [], [
        'CONTENT_TYPE' => 'application/json',
        'HTTP_ACCEPT' => 'application/json',
        'CONTENT_LENGTH' => (string) strlen($bytes),
        ...$server,
    ], $bytes);
}

/** A fault port that counts replacements and can fail one after the deletes. */
function biaFaults(bool $fail = false): object
{
    $faults = new class($fail) implements RestoreFaultInjector
    {
        public int $replacements = 0;

        public function __construct(private bool $fail) {}

        public function beforeReplacement(int $ownerId, string $operationId): void
        {
            $this->replacements++;
        }

        public function afterDeletes(int $ownerId, string $operationId): void
        {
            if ($this->fail) {
                throw new RuntimeException('Injected restore failure.');
            }
        }
    };
    app()->instance(RestoreFaultInjector::class, $faults);

    return $faults;
}

function biaInsertOperation(int $ownerId, string $id, string $status, string $leaseExpiresAt, ?string $errorCode = null, ?int $toEpoch = null, ?string $finishedAt = null): void
{
    DB::table('backup_import_operations')->insert([
        'owner_id' => $ownerId,
        'id' => $id,
        'status' => $status,
        'fingerprint' => str_repeat('a', 64),
        'schema_version' => 1,
        'from_epoch' => $toEpoch !== null ? $toEpoch - 1 : 3,
        'to_epoch' => $toEpoch,
        'error_code' => $errorCode,
        'lease_expires_at' => $leaseExpiresAt,
        'created_at' => '2026-12-21 17:00:00+00',
        'finished_at' => $finishedAt,
    ]);
}

function biaFence(int $ownerId, string $operationId): void
{
    DB::table('account_states')->where('owner_id', $ownerId)->update([
        'write_state' => 'locked_for_import',
        'active_import_operation_id' => $operationId,
    ]);
}

/** @return array<string, mixed> the account state and every fact table of the owner, as stored */
function biaStored(int $ownerId): array
{
    $stored = [];
    foreach (['notebooks', 'notes', 'challenges', 'challenge_target_periods', 'challenge_daily_records', 'events'] as $table) {
        $stored[$table] = DB::table($table)->where('owner_id', $ownerId)->get()->toJson();
    }
    $stored['account_states'] = DB::table('account_states')->where('owner_id', $ownerId)->get()->toJson();

    return $stored;
}

test('a guest cannot import or read an operation', function () {
    biaImport(biaFile())->assertUnauthorized();
    $this->getJson('/api/v1/backup/imports/'.BIA_OPERATION)->assertUnauthorized();

    expect(DB::table('backup_import_operations')->count())->toBe(0);
});

test('a successful import returns succeeded with the new data epoch and revision', function () {
    $owner = biaOwner();
    $this->actingAs($owner);

    $response = biaImport(biaFile());

    $response->assertOk()->assertExactJson([
        'operation_id' => BIA_OPERATION,
        'status' => 'succeeded',
        'error_code' => null,
        'data_epoch' => 4,
        'account_revision' => 8,
        'finished_at' => '2026-12-21T17:30:00Z',
    ]);
    expect($response->headers->get('cache-control'))->toContain('private')->toContain('no-store');

    $account = DB::table('account_states')->where('owner_id', $owner->id)->first();
    expect($account->write_state)->toBe('open')
        ->and($account->active_import_operation_id)->toBeNull()
        ->and((int) $account->data_epoch)->toBe(4)
        ->and(DB::table('notebooks')->where('owner_id', $owner->id)->pluck('id')->all())->toBe(['3b000000-0000-4000-8000-000000000001'])
        ->and(DB::table('notes')->where('owner_id', $owner->id)->value('body'))->toBe(BIA_SECRET);

    $this->getJson('/api/v1/backup/imports/'.BIA_OPERATION)->assertOk()->assertJson([
        'operation_id' => BIA_OPERATION, 'status' => 'succeeded', 'data_epoch' => 4, 'account_revision' => 8,
    ]);
});

test('a resend with the same operation ID and fingerprint returns the same operation without a second restore', function () {
    $owner = biaOwner();
    $this->actingAs($owner);
    $faults = biaFaults();
    $bytes = biaFile();

    $first = biaImport($bytes)->assertOk();
    // The owner writes after the restore; a replay must not restore over it.
    DB::table('notebooks')->where('owner_id', $owner->id)->update(['name' => 'Đổi sau khôi phục']);
    $before = biaStored($owner->id);

    // The client lost the response and resends the same request (its data_epoch is now stale).
    $second = biaImport($bytes)->assertOk();

    expect($faults->replacements)->toBe(1)
        ->and($second->json())->toBe($first->json())
        ->and(DB::table('backup_import_operations')->where('owner_id', $owner->id)->count())->toBe(1)
        ->and(biaStored($owner->id))->toBe($before);
});

test('a different fingerprint under the same operation ID is idempotency_key_reused', function () {
    $owner = biaOwner();
    $this->actingAs($owner);
    biaImport(biaFile())->assertOk();
    $before = biaStored($owner->id);

    $response = biaImport(biaFile('Tệp khác'), ['data_epoch' => '4']);

    $response->assertStatus(409)
        ->assertHeader('content-type', 'application/problem+json')
        ->assertJsonPath('code', 'idempotency_key_reused');
    expect(biaStored($owner->id))->toBe($before)
        ->and(DB::table('backup_import_operations')->value('fingerprint'))->toBe(hash('sha256', biaFile()));
});

test('a stale data epoch is refused with no operation and no fence', function () {
    $owner = biaOwner();
    $this->actingAs($owner);
    $before = biaStored($owner->id);

    biaImport(biaFile(), ['data_epoch' => '2'])
        ->assertStatus(409)
        ->assertHeader('content-type', 'application/problem+json')
        ->assertJsonPath('code', 'stale_data_epoch');

    expect(biaStored($owner->id))->toBe($before)
        ->and(DB::table('backup_import_operations')->count())->toBe(0);
});

test('a fingerprint that is not the file is refused with no operation and no fence', function () {
    $owner = biaOwner();
    $this->actingAs($owner);
    $before = biaStored($owner->id);

    biaImport(biaFile(), ['fingerprint' => hash('sha256', biaFile('Tệp đã kiểm tra'))])
        ->assertStatus(422)
        ->assertHeader('content-type', 'application/problem+json')
        ->assertJsonPath('code', 'backup_fingerprint_mismatch');

    expect(biaStored($owner->id))->toBe($before)
        ->and(DB::table('backup_import_operations')->count())->toBe(0);
});

test('an import while another operation is pending is import_in_progress', function () {
    $owner = biaOwner();
    $this->actingAs($owner);
    biaInsertOperation($owner->id, BIA_OTHER_OPERATION, 'pending', '2026-12-21 17:31:00+00');
    biaFence($owner->id, BIA_OTHER_OPERATION);
    $before = biaStored($owner->id);

    biaImport(biaFile())
        ->assertStatus(423)
        ->assertHeader('content-type', 'application/problem+json')
        ->assertJsonPath('code', 'import_in_progress');

    expect(biaStored($owner->id))->toBe($before)
        ->and(DB::table('backup_import_operations')->pluck('id')->all())->toBe([BIA_OTHER_OPERATION]);
});

test('an import after an interrupted operation reconciles it and then restores', function () {
    $owner = biaOwner();
    $this->actingAs($owner);
    biaInsertOperation($owner->id, BIA_OTHER_OPERATION, 'pending', '2026-12-21 17:29:00+00');
    biaFence($owner->id, BIA_OTHER_OPERATION);

    biaImport(biaFile())->assertOk()->assertJsonPath('status', 'succeeded');

    $interrupted = DB::table('backup_import_operations')->where('id', BIA_OTHER_OPERATION)->first();
    expect($interrupted->status)->toBe('failed')
        ->and($interrupted->error_code)->toBe('restore_interrupted');
});

test('an invalid file is backup_invalid with no operation and no fence', function () {
    $owner = biaOwner();
    $this->actingAs($owner);
    $before = biaStored($owner->id);
    $bytes = str_replace('"schema_version":1', '"schema_version":3', biaFile());

    biaImport($bytes)
        ->assertStatus(422)
        ->assertHeader('content-type', 'application/problem+json')
        ->assertJsonPath('code', 'backup_invalid')
        ->assertJsonPath('reason', 'unsupported_version');

    expect(biaStored($owner->id))->toBe($before)
        ->and(DB::table('backup_import_operations')->count())->toBe(0);
});

test('a file over 5 MB is backup_too_large and is not read', function () {
    $owner = biaOwner();
    $this->actingAs($owner);
    $before = biaStored($owner->id);

    biaImport(biaFile(), [], ['CONTENT_LENGTH' => (string) (5 * 1024 * 1024 + 1)])
        ->assertStatus(413)
        ->assertJsonPath('code', 'backup_too_large')
        ->assertJsonPath('max_bytes', 5 * 1024 * 1024);

    $big = biaFile(str_repeat('x', 5 * 1024 * 1024));
    biaImport($big)->assertStatus(413)->assertJsonPath('code', 'backup_too_large');

    expect(biaStored($owner->id))->toBe($before)
        ->and(DB::table('backup_import_operations')->count())->toBe(0);
});

test('a body that is not JSON and invalid query parameters are refused with no operation', function () {
    $owner = biaOwner();
    $this->actingAs($owner);
    $bytes = biaFile();

    biaImport($bytes, [], ['CONTENT_TYPE' => 'text/plain'])->assertStatus(415)->assertJsonPath('code', 'backup_unsupported_media_type');
    biaImport($bytes, ['operation_id' => 'not-a-uuid'])->assertStatus(422)->assertJsonValidationErrors(['operation_id']);
    biaImport($bytes, ['operation_id' => 'ABCDEF00-0000-4000-8000-000000000001'])->assertStatus(422)->assertJsonValidationErrors(['operation_id']);
    biaImport($bytes, ['data_epoch' => '0'])->assertStatus(422)->assertJsonValidationErrors(['data_epoch']);
    biaImport($bytes, ['fingerprint' => 'abc'])->assertStatus(422)->assertJsonValidationErrors(['fingerprint']);
    biaImport($bytes, ['extra' => '1'])->assertStatus(422)->assertJsonValidationErrors(['extra']);

    expect(DB::table('backup_import_operations')->count())->toBe(0)
        ->and(DB::table('account_states')->where('owner_id', $owner->id)->value('write_state'))->toBe('open');
});

test('Story 7.15 AC-1: an encoded newline after a value and a name that is not valid UTF-8 never give 500', function () {
    $owner = biaOwner();
    $this->actingAs($owner);
    $bytes = biaFile();

    $this->getJson('/api/v1/backup/imports/'.BIA_OPERATION.'%0A')
        ->assertNotFound()->assertJsonPath('code', 'import_operation_not_found');
    $response = biaImport($bytes, ["a\xFF" => '1'])->assertStatus(422);
    expect($response->json('errors'))->toBe(['a?' => ['The a? parameter is not allowed.']])
        ->and(DB::table('backup_import_operations')->count())->toBe(0);

    // The framework trims query values, so this is the operation without the newline.
    biaImport($bytes, ['operation_id' => BIA_OPERATION."\n"])->assertOk()->assertJsonPath('operation_id', BIA_OPERATION);
    expect(DB::table('backup_import_operations')->pluck('id')->all())->toBe([BIA_OPERATION]);
});

test('a failed replacement returns failed and leaves the previous data', function () {
    $owner = biaOwner();
    $this->actingAs($owner);
    biaFaults(fail: true);
    $before = biaStored($owner->id);

    biaImport(biaFile())->assertOk()->assertExactJson([
        'operation_id' => BIA_OPERATION,
        'status' => 'failed',
        'error_code' => 'restore_failed',
        'data_epoch' => 3,
        'account_revision' => 7,
        'finished_at' => '2026-12-21T17:30:00Z',
    ]);

    expect(biaStored($owner->id))->toBe($before);
});

test('an unknown operation and another owner\'s operation are not found', function () {
    $owner = biaOwner();
    $other = biaOtherAccount();
    biaInsertOperation($other->id, BIA_OTHER_OPERATION, 'succeeded', '2026-12-21 17:31:00+00', toEpoch: 2, finishedAt: '2026-12-21 17:10:00+00');
    $this->actingAs($owner);

    foreach ([BIA_OPERATION, BIA_OTHER_OPERATION, 'not-a-uuid'] as $id) {
        $this->getJson('/api/v1/backup/imports/'.$id)
            ->assertNotFound()
            ->assertHeader('content-type', 'application/problem+json')
            ->assertExactJson(['code' => 'import_operation_not_found', 'message' => 'Không tìm thấy lần khôi phục này.']);
    }
    expect(DB::table('backup_import_operations')->where('id', BIA_OTHER_OPERATION)->value('status'))->toBe('succeeded');
});

test('GET returns a succeeded, a failed, a live pending and an interrupted operation', function () {
    $owner = biaOwner();
    $this->actingAs($owner);
    biaInsertOperation($owner->id, '30000000-0000-4000-8000-000000000011', 'succeeded', '2026-12-21 17:02:00+00', toEpoch: 3, finishedAt: '2026-12-21 17:01:00+00');
    biaInsertOperation($owner->id, '30000000-0000-4000-8000-000000000012', 'failed', '2026-12-21 17:12:00+00', errorCode: 'restore_constraint_violation', finishedAt: '2026-12-21 17:11:01+00');

    $this->getJson('/api/v1/backup/imports/30000000-0000-4000-8000-000000000011')->assertOk()->assertExactJson([
        'operation_id' => '30000000-0000-4000-8000-000000000011', 'status' => 'succeeded', 'error_code' => null,
        'data_epoch' => 3, 'account_revision' => 7, 'finished_at' => '2026-12-21T17:01:00Z',
    ]);
    $this->getJson('/api/v1/backup/imports/30000000-0000-4000-8000-000000000012')->assertOk()->assertExactJson([
        'operation_id' => '30000000-0000-4000-8000-000000000012', 'status' => 'failed', 'error_code' => 'restore_constraint_violation',
        'data_epoch' => 3, 'account_revision' => 7, 'finished_at' => '2026-12-21T17:11:01Z',
    ]);

    // A live lease: the restore may still be running, so the operation stays pending.
    biaInsertOperation($owner->id, BIA_OPERATION, 'pending', '2026-12-21 17:31:00+00');
    biaFence($owner->id, BIA_OPERATION);
    $this->getJson('/api/v1/backup/imports/'.BIA_OPERATION)->assertOk()->assertExactJson([
        'operation_id' => BIA_OPERATION, 'status' => 'pending', 'error_code' => null,
        'data_epoch' => 3, 'account_revision' => 7, 'finished_at' => null,
    ]);
    expect(DB::table('account_states')->where('owner_id', $owner->id)->value('write_state'))->toBe('locked_for_import');

    // The lease expires: reading it reconciles it to failed and reopens the fence.
    DB::table('backup_import_operations')->where('id', BIA_OPERATION)->update(['lease_expires_at' => '2026-12-21 17:29:59+00']);
    $this->getJson('/api/v1/backup/imports/'.BIA_OPERATION)->assertOk()->assertExactJson([
        'operation_id' => BIA_OPERATION, 'status' => 'failed', 'error_code' => 'restore_interrupted',
        'data_epoch' => 3, 'account_revision' => 7, 'finished_at' => '2026-12-21T17:30:00Z',
    ]);
    $account = DB::table('account_states')->where('owner_id', $owner->id)->first();
    expect($account->write_state)->toBe('open')
        ->and($account->active_import_operation_id)->toBeNull();
});

test('a non-owner cannot import or read an operation', function () {
    biaOwner();
    $other = biaOtherAccount();
    $this->actingAs($other);

    biaImport(biaFile(), ['data_epoch' => '1'])->assertForbidden();
    $this->getJson('/api/v1/backup/imports/'.BIA_OPERATION)->assertForbidden();

    expect(DB::table('backup_import_operations')->count())->toBe(0);
});

test('no backup content reaches the log on success, failure, rejection or an invalid file', function () {
    $logged = [];
    Event::listen(MessageLogged::class, function (MessageLogged $event) use (&$logged): void {
        $logged[] = $event->message.' '.json_encode($event->context);
    });
    $owner = biaOwner();
    $this->actingAs($owner);
    $bytes = biaFile();

    biaFaults(fail: true);
    biaImport($bytes, ['operation_id' => '30000000-0000-4000-8000-000000000021'])->assertOk()->assertJsonPath('status', 'failed');
    biaFaults();
    biaImport($bytes)->assertOk()->assertJsonPath('status', 'succeeded');
    biaImport(biaFile('Khác'), ['data_epoch' => '4'])->assertStatus(409);
    biaImport(str_replace('"Chạy bộ"', '"Chạy bộ '.BIA_SECRET.'"', $bytes), ['operation_id' => '30000000-0000-4000-8000-000000000022', 'data_epoch' => '4'])
        ->assertStatus(422)->assertJsonPath('reason', 'hash_mismatch');

    foreach ($logged as $line) {
        expect($line)->not->toContain(BIA_SECRET);
    }
    expect(true)->toBeTrue();
});

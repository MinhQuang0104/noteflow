<?php

use App\Http\Controllers\BackupImportController;
use App\Models\User;
use App\Modules\Backup\Contracts\RestoreFaultInjector;
use App\Modules\Backup\Domain\CanonicalJson;
use App\Modules\Backup\Domain\Exceptions\ImportRejectedException;
use App\Modules\Backup\Domain\ImportOperation;
use App\Modules\Identity\Contracts\Clock;
use GuzzleHttp\Psr7\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Symfony\Component\Yaml\Yaml;
use Tests\Contract\OpenApiResponseValidator;

/*
 * Every success and problem response of POST /api/v1/backup/imports and
 * GET /api/v1/backup/imports/{operation_id}, and the account context with
 * and without an active import operation, checked against the OpenAPI
 * schemas. The restore commits its own transactions, so data is committed
 * and cleaned up instead of RefreshDatabase.
 */

const BIC_IMPORT = '/api/v1/backup/imports';

const BIC_SHOW = '/api/v1/backup/imports/{operation_id}';

const BIC_OPERATION = '60000000-0000-4000-8000-000000000001';

function resetBackupImportContractTables(): void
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
    resetBackupImportContractTables();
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
    resetBackupImportContractTables();
});

function bicValidator(): OpenApiResponseValidator
{
    return new OpenApiResponseValidator(dirname(__DIR__, 3).'/contracts/openapi.yaml');
}

function bicAssert(string $method, string $path, TestResponse $response, int $status): void
{
    expect($response->getStatusCode())->toBe($status, (string) $response->getContent());
    bicValidator()->validate($method, $path, new Response($response->getStatusCode(), $response->headers->all(), (string) $response->getContent()));
}

function bicOwner(): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 5,
        'data_epoch' => 2,
        'write_state' => 'open',
    ]);

    return $owner;
}

function bicFile(string $name = 'Ghi chú nhanh'): string
{
    $data = [
        'notebooks' => [
            ['id' => '6b000000-0000-4000-8000-000000000001', 'name' => $name, 'is_default' => true, 'created_at' => '2026-11-01T08:00:00Z', 'updated_at' => '2026-11-01T08:00:00Z'],
        ],
        'notes' => [],
        'challenges' => [],
        'challenge_target_periods' => [],
        'challenge_daily_records' => [],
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

/**
 * @param  array<string, string>  $query
 * @param  array<string, string>  $server
 */
function bicImport(string $bytes, array $query = [], array $server = []): TestResponse
{
    $query = ['operation_id' => BIC_OPERATION, 'data_epoch' => '2', 'fingerprint' => hash('sha256', $bytes), ...$query];

    return test()->call('POST', BIC_IMPORT.'?'.http_build_query($query), [], [], [], [
        'CONTENT_TYPE' => 'application/json',
        'HTTP_ACCEPT' => 'application/json',
        'CONTENT_LENGTH' => (string) strlen($bytes),
        ...$server,
    ], $bytes);
}

function bicPendingOperation(int $ownerId, string $id, string $fingerprint, string $leaseExpiresAt = '2026-12-21 17:31:00+00'): void
{
    DB::table('backup_import_operations')->insert([
        'owner_id' => $ownerId, 'id' => $id, 'status' => 'pending', 'fingerprint' => $fingerprint, 'schema_version' => 1,
        'from_epoch' => 2, 'lease_expires_at' => $leaseExpiresAt, 'created_at' => '2026-12-21 17:29:00+00',
    ]);
    DB::table('account_states')->where('owner_id', $ownerId)->update(['write_state' => 'locked_for_import', 'active_import_operation_id' => $id]);
}

test('a succeeded import and its status satisfy the OpenAPI contract', function () {
    $this->actingAs(bicOwner());

    bicAssert('POST', BIC_IMPORT, bicImport(bicFile()), 200);
    bicAssert('POST', BIC_IMPORT, bicImport(bicFile()), 200);
    bicAssert('GET', BIC_SHOW, $this->getJson(BIC_IMPORT.'/'.BIC_OPERATION), 200);
});

test('a failed import and its status satisfy the OpenAPI contract', function () {
    $this->actingAs(bicOwner());
    app()->instance(RestoreFaultInjector::class, new class implements RestoreFaultInjector
    {
        public function beforeReplacement(int $ownerId, string $operationId): void {}

        public function afterDeletes(int $ownerId, string $operationId): void
        {
            throw new RuntimeException('Injected restore failure.');
        }
    });

    $response = bicImport(bicFile());
    bicAssert('POST', BIC_IMPORT, $response, 200);
    expect($response->json('status'))->toBe('failed');
    bicAssert('GET', BIC_SHOW, $this->getJson(BIC_IMPORT.'/'.BIC_OPERATION), 200);
});

test('a pending operation, a resend while it runs and an interrupted operation satisfy the OpenAPI contract', function () {
    $owner = bicOwner();
    $this->actingAs($owner);
    $bytes = bicFile();
    bicPendingOperation($owner->id, BIC_OPERATION, hash('sha256', $bytes));

    $account = $this->getJson('/api/v1/account');
    bicAssert('GET', '/api/v1/account', $account, 200);
    expect($account->json('active_import_operation_id'))->toBe(BIC_OPERATION);

    $resend = bicImport($bytes);
    bicAssert('POST', BIC_IMPORT, $resend, 200);
    expect($resend->json('status'))->toBe('pending');
    bicAssert('GET', BIC_SHOW, $this->getJson(BIC_IMPORT.'/'.BIC_OPERATION), 200);

    DB::table('backup_import_operations')->where('id', BIC_OPERATION)->update(['lease_expires_at' => '2026-12-21 17:29:30+00']);
    $interrupted = $this->getJson(BIC_IMPORT.'/'.BIC_OPERATION);
    bicAssert('GET', BIC_SHOW, $interrupted, 200);
    expect($interrupted->json('error_code'))->toBe('restore_interrupted');

    $reopened = $this->getJson('/api/v1/account');
    bicAssert('GET', '/api/v1/account', $reopened, 200);
    expect($reopened->json('active_import_operation_id'))->toBeNull();
});

test('every import problem satisfies the OpenAPI contract', function () {
    $owner = bicOwner();
    $this->actingAs($owner);
    $bytes = bicFile();

    bicAssert('POST', BIC_IMPORT, bicImport($bytes, ['data_epoch' => '1']), 409);
    bicAssert('POST', BIC_IMPORT, bicImport($bytes, ['fingerprint' => hash('sha256', bicFile('Khác'))]), 422);
    bicAssert('POST', BIC_IMPORT, bicImport(str_replace('"schema_version":1', '"schema_version":2', $bytes)), 422);
    bicAssert('POST', BIC_IMPORT, bicImport($bytes, ['operation_id' => 'x']), 422);
    bicAssert('POST', BIC_IMPORT, bicImport($bytes, [], ['CONTENT_LENGTH' => (string) (5 * 1024 * 1024 + 1)]), 413);
    bicAssert('POST', BIC_IMPORT, bicImport($bytes, [], ['CONTENT_TYPE' => 'text/plain']), 415);

    bicAssert('POST', BIC_IMPORT, bicImport($bytes), 200);
    bicAssert('POST', BIC_IMPORT, bicImport(bicFile('Khác'), ['data_epoch' => '3']), 409);

    bicPendingOperation($owner->id, '60000000-0000-4000-8000-000000000002', str_repeat('d', 64));
    bicAssert('POST', BIC_IMPORT, bicImport(bicFile('Khác'), ['operation_id' => '60000000-0000-4000-8000-000000000003', 'data_epoch' => '3']), 423);

    bicAssert('GET', BIC_SHOW, $this->getJson(BIC_IMPORT.'/60000000-0000-4000-8000-0000000000ff'), 404);
});

test('guest and non-owner responses of both endpoints satisfy the OpenAPI contract', function () {
    bicAssert('POST', BIC_IMPORT, bicImport(bicFile()), 401);
    bicAssert('GET', BIC_SHOW, $this->getJson(BIC_IMPORT.'/'.BIC_OPERATION), 401);

    $this->actingAs(User::factory()->create());
    bicAssert('POST', BIC_IMPORT, bicImport(bicFile()), 403);
    bicAssert('GET', BIC_SHOW, $this->getJson(BIC_IMPORT.'/'.BIC_OPERATION), 403);
});

test('the extended account context satisfies the OpenAPI contract when open', function () {
    $this->actingAs(bicOwner());

    $response = $this->getJson('/api/v1/account');

    bicAssert('GET', '/api/v1/account', $response, 200);
    expect($response->json())->toHaveKey('active_import_operation_id')
        ->and($response->json('active_import_operation_id'))->toBeNull();
});

test('the contract rejects an operation outside its schema', function () {
    $headers = ['Content-Type' => 'application/json', 'Cache-Control' => 'private, no-store'];
    $valid = ['operation_id' => BIC_OPERATION, 'status' => 'succeeded', 'error_code' => null, 'data_epoch' => 3, 'account_revision' => 6, 'finished_at' => '2026-12-21T17:30:00Z'];

    bicValidator()->validate('GET', BIC_SHOW, new Response(200, $headers, (string) json_encode($valid)));
    foreach ([
        [...$valid, 'status' => 'running'],
        [...$valid, 'error_code' => 'database said: secret'],
        [...$valid, 'fingerprint' => str_repeat('a', 64)],
        array_diff_key($valid, ['finished_at' => true]),
    ] as $invalid) {
        expect(fn () => bicValidator()->validate('GET', BIC_SHOW, new Response(200, $headers, (string) json_encode($invalid))))->toThrow(Exception::class);
    }
});

test('the OpenAPI enums are exactly the statuses, error codes and problem codes the server sends', function () {
    $schemas = Yaml::parseFile(dirname(__DIR__, 3).'/contracts/openapi.yaml')['components']['schemas'];
    $problemCodes = array_map(fn (array $rejection): string => $rejection[1], BackupImportController::REJECTIONS);

    expect($schemas['BackupImportOperation']['properties']['status']['enum'])->toBe(ImportOperation::STATUSES)
        ->and($schemas['BackupImportOperation']['properties']['error_code']['enum'])->toBe([...ImportOperation::ERROR_CODES, null])
        ->and(array_keys(BackupImportController::REJECTIONS))->toBe(ImportRejectedException::REASONS)
        ->and($schemas['BackupImportProblemDetails']['properties']['code']['enum'])->toBe([...array_values($problemCodes), BackupImportController::NOT_FOUND_CODE])
        ->and(array_key_exists('active_import_operation_id', $schemas['AccountContext']['properties']))->toBeTrue()
        ->and($schemas['AccountContext']['required'])->not->toContain('active_import_operation_id');
});

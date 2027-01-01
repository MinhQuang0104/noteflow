<?php

use App\Http\Controllers\BackupImportController;
use App\Models\User;
use App\Modules\Backup\Domain\CanonicalJson;
use App\Modules\Backup\Domain\Exceptions\InvalidBackupException;
use GuzzleHttp\Psr7\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Symfony\Component\Yaml\Yaml;
use Tests\Contract\OpenApiResponseValidator;

const BPC_PATH = '/api/v1/backup/imports/preflight';

function resetBackupPreflightContractTables(): void
{
    DB::table('account_states')->delete();
    DB::table('users')->delete();
}

beforeEach(function () {
    DB::setDefaultConnection('pgsql');
    resetBackupPreflightContractTables();
});

afterEach(function () {
    while (DB::connection('pgsql')->transactionLevel() > 0) {
        DB::connection('pgsql')->rollBack();
    }
    resetBackupPreflightContractTables();
});

function bpcValidator(): OpenApiResponseValidator
{
    return new OpenApiResponseValidator(dirname(__DIR__, 3).'/contracts/openapi.yaml');
}

function bpcPsrResponse(TestResponse $response): Response
{
    return new Response($response->getStatusCode(), $response->headers->all(), (string) $response->getContent());
}

function bpcOwner(): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 1,
        'data_epoch' => 1,
        'write_state' => 'open',
    ]);

    return $owner;
}

function bpcBytes(?Closure $change = null): string
{
    $data = [
        'notebooks' => [
            ['id' => 'a1000000-0000-4000-8000-000000000001', 'name' => 'Ghi chú nhanh', 'is_default' => true, 'created_at' => '2026-11-01T00:00:00Z', 'updated_at' => '2026-11-01T00:00:00Z'],
        ],
        'notes' => [],
        'challenges' => [
            ['id' => 'a1000000-0000-4000-8000-000000000021', 'name' => 'Chạy bộ', 'description' => null, 'start_date' => '2026-12-01', 'archived_on' => null, 'created_at' => '2026-12-01T00:00:00Z', 'updated_at' => '2026-12-01T00:00:00Z'],
        ],
        'challenge_target_periods' => [],
        'challenge_daily_records' => [
            ['challenge_id' => 'a1000000-0000-4000-8000-000000000021', 'local_date' => '2026-12-01', 'is_done' => true, 'journal' => 'Tốt'],
        ],
        'events' => [],
    ];
    $file = [
        'format' => 'noteflow-backup',
        'schema_version' => 1,
        'exported_at' => '2026-12-21T17:30:00.250000Z',
        'timezone' => 'Asia/Ho_Chi_Minh',
        'counts' => array_map(count(...), $data),
        'payload_sha256' => CanonicalJson::sha256($data),
        'data' => $data,
    ];
    if ($change !== null) {
        $change($file);
    }

    return json_encode($file, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
}

/** @param  array<string, string>  $server */
function bpcPost(string $bytes, array $server = []): TestResponse
{
    return test()->call('POST', BPC_PATH, [], [], [], [
        'CONTENT_TYPE' => 'application/json',
        'HTTP_ACCEPT' => 'application/json',
        'CONTENT_LENGTH' => (string) strlen($bytes),
        ...$server,
    ], $bytes);
}

test('the preflight summary satisfies the OpenAPI contract', function () {
    $this->actingAs(bpcOwner());

    $response = bpcPost(bpcBytes());

    $response->assertOk();
    expect($response->json('done_days'))->toBe(1)
        ->and($response->json('journals'))->toBe(1)
        ->and($response->json('exported_at'))->toBe('2026-12-21T17:30:00.250000Z');
    bpcValidator()->validate('POST', BPC_PATH, bpcPsrResponse($response));
});

test('the unauthenticated preflight response satisfies the OpenAPI contract', function () {
    $response = bpcPost(bpcBytes());

    $response->assertStatus(401);
    bpcValidator()->validate('POST', BPC_PATH, bpcPsrResponse($response));
});

test('the non-owner preflight response satisfies the OpenAPI contract', function () {
    $this->actingAs(User::factory()->create());

    $response = bpcPost(bpcBytes());

    $response->assertStatus(403);
    bpcValidator()->validate('POST', BPC_PATH, bpcPsrResponse($response));
});

test('the backup_too_large problem satisfies the OpenAPI contract', function () {
    $this->actingAs(bpcOwner());

    $response = bpcPost(bpcBytes(), ['CONTENT_LENGTH' => (string) (5 * 1024 * 1024 + 1)]);

    $response->assertStatus(413);
    bpcValidator()->validate('POST', BPC_PATH, bpcPsrResponse($response));
});

test('the unsupported media type problem satisfies the OpenAPI contract', function () {
    $this->actingAs(bpcOwner());

    $response = bpcPost(bpcBytes(), ['CONTENT_TYPE' => 'text/plain']);

    $response->assertStatus(415);
    bpcValidator()->validate('POST', BPC_PATH, bpcPsrResponse($response));
});

test('every backup_invalid problem satisfies the OpenAPI contract', function (string $bytes, string $reason) {
    $this->actingAs(bpcOwner());

    $response = bpcPost($bytes);

    $response->assertStatus(422);
    expect($response->json('reason'))->toBe($reason);
    bpcValidator()->validate('POST', BPC_PATH, bpcPsrResponse($response));
})->with([
    'unreadable' => ['{', 'unreadable'],
    'not_a_backup' => ['[]', 'not_a_backup'],
    'unsupported_version' => [bpcBytes(function (array &$file): void {
        $file['schema_version'] = 3;
    }), 'unsupported_version'],
    'incomplete' => [bpcBytes(function (array &$file): void {
        unset($file['counts']);
    }), 'incomplete'],
    'hash_mismatch' => [bpcBytes(function (array &$file): void {
        $file['data']['challenge_daily_records'][0]['journal'] = 'Sửa';
    }), 'hash_mismatch'],
    'count_mismatch' => [bpcBytes(function (array &$file): void {
        $file['counts']['challenges'] = 0;
    }), 'count_mismatch'],
    'invalid_record' => [bpcBytes(function (array &$file): void {
        $file['data']['notebooks'][0]['is_default'] = 'yes';
        $file['payload_sha256'] = CanonicalJson::sha256($file['data']);
    }), 'invalid_record'],
]);

test('the OpenAPI reason enum is exactly the public reasons, and every reason has a message', function () {
    $schemas = Yaml::parseFile(dirname(__DIR__, 3).'/contracts/openapi.yaml')['components']['schemas'];

    expect($schemas['BackupInvalidProblemDetails']['properties']['reason']['enum'])->toBe(InvalidBackupException::PUBLIC_REASONS)
        ->and(array_keys(BackupImportController::INVALID_MESSAGES))->toBe(InvalidBackupException::PUBLIC_REASONS)
        ->and($schemas['BackupPreflightSummary']['properties']['counts']['$ref'])->toBe('#/components/schemas/BackupCounts')
        ->and($schemas['BackupTooLargeProblemDetails']['properties']['code']['enum'])->toBe([BackupImportController::TOO_LARGE_CODE])
        ->and($schemas['BackupUnsupportedMediaTypeProblemDetails']['properties']['code']['enum'])->toBe([BackupImportController::UNSUPPORTED_MEDIA_TYPE_CODE])
        ->and($schemas['BackupInvalidProblemDetails']['properties']['code']['enum'])->toBe([BackupImportController::INVALID_CODE]);
});

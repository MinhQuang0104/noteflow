<?php

use App\Models\User;
use App\Modules\Backup\Domain\BackupValidator;
use App\Modules\Identity\Contracts\Clock;
use GuzzleHttp\Psr7\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Symfony\Component\Yaml\Yaml;
use Tests\Contract\OpenApiResponseValidator;

/*
 * The export owns its read-only REPEATABLE READ transaction, so these tests
 * commit their data and clean up instead of using RefreshDatabase.
 */

function resetBackupContractTables(): void
{
    DB::table('events')->delete();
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
    resetBackupContractTables();
    app()->instance(Clock::class, new class implements Clock
    {
        public function now(): DateTimeImmutable
        {
            return new DateTimeImmutable('2026-12-21T17:30:00.250000+00:00');
        }
    });
});

afterEach(function () {
    while (DB::connection('pgsql')->transactionLevel() > 0) {
        DB::connection('pgsql')->rollBack();
    }
    resetBackupContractTables();
});

function backupContractValidator(): OpenApiResponseValidator
{
    return new OpenApiResponseValidator(dirname(__DIR__, 3).'/contracts/openapi.yaml');
}

function backupPsrResponse(TestResponse $response): Response
{
    return new Response(
        $response->getStatusCode(),
        $response->headers->all(),
        (string) $response->getContent(),
    );
}

function backupContractOwner(bool $withDefaultNotebook = true): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 1,
        'data_epoch' => 1,
        'write_state' => 'open',
    ]);
    $notebookId = 'd0000000-0000-4000-8000-000000000001';
    $challengeId = 'd0000000-0000-4000-8000-000000000021';
    DB::table('notebooks')->insert([
        'id' => $notebookId, 'owner_id' => $owner->id, 'name' => 'Ghi chú nhanh', 'is_default' => $withDefaultNotebook,
        'row_version' => 1, 'created_at' => '2026-11-01 00:00:00', 'updated_at' => '2026-11-01 00:00:00',
    ]);
    DB::table('notes')->insert([
        'id' => 'd0000000-0000-4000-8000-000000000011', 'owner_id' => $owner->id, 'notebook_id' => $notebookId,
        'title' => 'Tiêu đề', 'body' => 'Nội dung', 'row_version' => 1, 'content_version' => 1, 'membership_version' => 1,
        'created_at' => '2026-11-02 00:00:00', 'updated_at' => '2026-11-02 00:00:00',
    ]);
    DB::table('challenges')->insert([
        ['id' => $challengeId, 'owner_id' => $owner->id, 'name' => 'Chạy bộ', 'description' => 'Sáng sớm', 'start_date' => '2026-12-01', 'archived_on' => null, 'row_version' => 1, 'created_at' => '2026-12-01 00:00:00', 'updated_at' => '2026-12-01 00:00:00'],
        ['id' => 'd0000000-0000-4000-8000-000000000022', 'owner_id' => $owner->id, 'name' => 'Đã lưu trữ', 'description' => null, 'start_date' => '2026-11-02', 'archived_on' => '2026-11-09', 'row_version' => 2, 'created_at' => '2026-11-02 00:00:00', 'updated_at' => '2026-11-09 00:00:00'],
    ]);
    DB::table('challenge_target_periods')->insert([
        ['owner_id' => $owner->id, 'challenge_id' => $challengeId, 'target_days' => 4, 'effective_from' => '2026-12-01', 'created_at' => '2026-12-01 00:00:00', 'updated_at' => '2026-12-01 00:00:00'],
        ['owner_id' => $owner->id, 'challenge_id' => $challengeId, 'target_days' => 6, 'effective_from' => '2026-12-28', 'created_at' => '2026-12-21 00:00:00', 'updated_at' => '2026-12-21 00:00:00'],
    ]);
    DB::table('challenge_daily_records')->insert([
        ['owner_id' => $owner->id, 'challenge_id' => $challengeId, 'local_date' => '2026-12-01', 'is_done' => true, 'journal' => null, 'completion_version' => 1, 'journal_version' => 0, 'row_version' => 1, 'created_at' => '2026-12-01 00:00:00', 'updated_at' => '2026-12-01 00:00:00'],
        ['owner_id' => $owner->id, 'challenge_id' => $challengeId, 'local_date' => '2026-12-02', 'is_done' => false, 'journal' => 'Nhật ký', 'completion_version' => 0, 'journal_version' => 1, 'row_version' => 1, 'created_at' => '2026-12-02 00:00:00', 'updated_at' => '2026-12-02 00:00:00'],
    ]);
    DB::table('events')->insert([
        'id' => 'd0000000-0000-4000-8000-000000000031', 'owner_id' => $owner->id, 'name' => 'Họp', 'description' => 'Phòng 1',
        'starts_at' => '2026-12-21 15:00:00+00', 'ends_at' => '2026-12-21 16:00:00+00', 'row_version' => 1,
        'created_at' => '2026-12-20 00:00:00+00', 'updated_at' => '2026-12-20 00:00:00+00',
    ]);

    return $owner;
}

test('the real backup file response satisfies the OpenAPI contract', function () {
    $owner = backupContractOwner();

    $response = $this->actingAs($owner)->get('/api/v1/backup/export', ['Accept' => 'application/json']);

    $response->assertOk();
    expect($response->json('counts.challenges'))->toBe(2)
        ->and($response->json('exported_at'))->toBe('2026-12-21T17:30:00.250000Z');
    backupContractValidator()->validate('GET', '/api/v1/backup/export', backupPsrResponse($response));
});

test('the unauthenticated backup response satisfies the OpenAPI contract', function () {
    $response = $this->getJson('/api/v1/backup/export');

    $response->assertStatus(401);
    backupContractValidator()->validate('GET', '/api/v1/backup/export', backupPsrResponse($response));
});

test('the non-owner backup response satisfies the OpenAPI contract', function () {
    $response = $this->actingAs(User::factory()->create())->getJson('/api/v1/backup/export');

    $response->assertStatus(403);
    backupContractValidator()->validate('GET', '/api/v1/backup/export', backupPsrResponse($response));
});

test('the backup_export_failed problem satisfies the OpenAPI contract', function () {
    $owner = backupContractOwner(withDefaultNotebook: false);

    $response = $this->actingAs($owner)->get('/api/v1/backup/export', ['Accept' => 'application/json']);

    $response->assertStatus(500);
    backupContractValidator()->validate('GET', '/api/v1/backup/export', backupPsrResponse($response));
});

test('the OpenAPI backup schemas list exactly the fields the validator accepts', function () {
    $schemas = Yaml::parseFile(dirname(__DIR__, 3).'/contracts/openapi.yaml')['components']['schemas'];
    $names = [
        'notebooks' => 'BackupNotebook',
        'notes' => 'BackupNote',
        'challenges' => 'BackupChallenge',
        'challenge_target_periods' => 'BackupChallengeTargetPeriod',
        'challenge_daily_records' => 'BackupChallengeDailyRecord',
        'events' => 'BackupEvent',
    ];

    expect(array_keys($schemas['BackupFile']['properties']))->toBe(BackupValidator::TOP_LEVEL_FIELDS)
        ->and($schemas['BackupFile']['required'])->toBe(BackupValidator::TOP_LEVEL_FIELDS)
        ->and(array_keys($schemas['BackupCounts']['properties']))->toBe(array_keys(BackupValidator::COLLECTIONS))
        ->and(array_keys($schemas['BackupData']['properties']))->toBe(array_keys(BackupValidator::COLLECTIONS));

    foreach (BackupValidator::COLLECTIONS as $collection => $fields) {
        $schema = $schemas[$names[$collection]];
        expect(array_keys($schema['properties']))->toBe($fields)
            ->and($schema['required'])->toBe($fields)
            ->and($schema['additionalProperties'])->toBeFalse();
    }
});

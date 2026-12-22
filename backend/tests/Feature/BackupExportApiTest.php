<?php

use App\Models\User;
use App\Modules\Backup\Application\ExportBackupQuery;
use App\Modules\Backup\Domain\BackupValidator;
use App\Modules\Backup\Domain\Exceptions\InvalidBackupException;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Tests\TestCase;

/*
 * The export owns its read-only REPEATABLE READ transaction, so these tests
 * commit their data and clean up instead of using RefreshDatabase.
 */

function resetBackupExportApiTables(): void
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
    resetBackupExportApiTables();

    // 2026-12-21T17:30:00Z is already 2026-12-22 in Asia/Ho_Chi_Minh.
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
    resetBackupExportApiTables();
});

const BACKUP_API_SECRET_TITLE = 'Tiêu đề riêng tư không được ghi log';
const BACKUP_API_SECRET_JOURNAL = 'Nhật ký riêng tư không được ghi log';
// The contract's PrivateNoStore header; Symfony may normalise the directive order.
const BACKUP_API_PRIVATE_NO_STORE = '/^(private, ?no-store|no-store, ?private)$/';

/** An owner with a default notebook, a note, a challenge with a journal and an event. */
function backupApiOwner(bool $withDefaultNotebook = true): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 5,
        'data_epoch' => 2,
        'write_state' => 'open',
    ]);
    $notebookId = 'c0000000-0000-4000-8000-000000000001';
    DB::table('notebooks')->insert([
        'id' => $notebookId, 'owner_id' => $owner->id, 'name' => 'Ghi chú nhanh', 'is_default' => $withDefaultNotebook,
        'row_version' => 1, 'created_at' => '2026-11-01 00:00:00', 'updated_at' => '2026-11-01 00:00:00',
    ]);
    DB::table('notes')->insert([
        'id' => 'c0000000-0000-4000-8000-000000000011', 'owner_id' => $owner->id, 'notebook_id' => $notebookId,
        'title' => BACKUP_API_SECRET_TITLE, 'body' => 'Nội dung', 'row_version' => 1, 'content_version' => 1, 'membership_version' => 1,
        'created_at' => '2026-11-02 00:00:00', 'updated_at' => '2026-11-02 00:00:00',
    ]);
    DB::table('challenges')->insert([
        'id' => 'c0000000-0000-4000-8000-000000000021', 'owner_id' => $owner->id, 'name' => 'Chạy bộ', 'description' => null,
        'start_date' => '2026-12-01', 'archived_on' => null, 'row_version' => 1, 'created_at' => '2026-12-01 00:00:00', 'updated_at' => '2026-12-01 00:00:00',
    ]);
    DB::table('challenge_daily_records')->insert([
        'owner_id' => $owner->id, 'challenge_id' => 'c0000000-0000-4000-8000-000000000021', 'local_date' => '2026-12-02',
        'is_done' => true, 'journal' => BACKUP_API_SECRET_JOURNAL, 'completion_version' => 1, 'journal_version' => 1, 'row_version' => 2,
        'created_at' => '2026-12-02 00:00:00', 'updated_at' => '2026-12-02 00:00:00',
    ]);
    DB::table('events')->insert([
        'id' => 'c0000000-0000-4000-8000-000000000031', 'owner_id' => $owner->id, 'name' => 'Họp', 'description' => null,
        'starts_at' => '2026-12-21 15:00:00+00', 'ends_at' => '2026-12-21 16:00:00+00', 'row_version' => 1,
        'created_at' => '2026-12-20 00:00:00+00', 'updated_at' => '2026-12-20 00:00:00+00',
    ]);

    return $owner;
}

test('a guest gets 401 and no file', function () {
    $response = $this->getJson('/api/v1/backup/export');

    $response->assertStatus(401);
    expect($response->headers->get('Content-Disposition'))->toBeNull()
        ->and($response->headers->get('Cache-Control'))->toMatch(BACKUP_API_PRIVATE_NO_STORE)
        ->and($response->json())->not->toHaveKey('data');
});

test('a non-owner gets 403 and no file', function () {
    $user = User::factory()->create();

    $response = $this->actingAs($user)->getJson('/api/v1/backup/export');

    $response->assertStatus(403);
    expect($response->headers->get('Content-Disposition'))->toBeNull();
});

test('the owner downloads the whole validated file as a private attachment named with the account-local date', function () {
    $owner = backupApiOwner();
    $logged = [];
    Event::listen(MessageLogged::class, function (MessageLogged $event) use (&$logged): void {
        $logged[] = $event;
    });

    $response = $this->actingAs($owner)->get('/api/v1/backup/export', ['Accept' => 'application/json']);

    $response->assertOk();
    expect($response->headers->get('Content-Type'))->toBe('application/json')
        ->and($response->headers->get('Content-Disposition'))->toBe('attachment; filename="noteflow-backup-2026-12-22.json"')
        ->and($response->headers->get('Cache-Control'))->toMatch(BACKUP_API_PRIVATE_NO_STORE)
        ->and($response->headers->get('Content-Length'))->toBe((string) strlen((string) $response->getContent()));

    $file = json_decode((string) $response->getContent(), true, 512, JSON_THROW_ON_ERROR);
    (new BackupValidator)->validate($file);
    expect($file['exported_at'])->toBe('2026-12-21T17:30:00Z')
        ->and($file['counts'])->toBe(['notebooks' => 1, 'notes' => 1, 'challenges' => 1, 'challenge_target_periods' => 0, 'challenge_daily_records' => 1, 'events' => 1])
        ->and($file['data']['notes'][0]['title'])->toBe(BACKUP_API_SECRET_TITLE)
        // UTF-8 is written as is, not as \u escapes.
        ->and((string) $response->getContent())->toContain(BACKUP_API_SECRET_TITLE);

    foreach ($logged as $event) {
        $line = $event->message.json_encode($event->context, JSON_UNESCAPED_UNICODE);
        expect($line)->not->toContain(BACKUP_API_SECRET_TITLE)->not->toContain(BACKUP_API_SECRET_JOURNAL);
    }
});

test('the export leaves account_revision unchanged', function () {
    $owner = backupApiOwner();

    $this->actingAs($owner)->get('/api/v1/backup/export')->assertOk();

    expect((int) DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(5)
        ->and(DB::table('mutation_commands')->count())->toBe(0);
});

test('a validator failure returns backup_export_failed with no snapshot body and logs no payload', function () {
    $owner = backupApiOwner(withDefaultNotebook: false);
    $logged = [];
    Event::listen(MessageLogged::class, function (MessageLogged $event) use (&$logged): void {
        $logged[] = $event;
    });

    $response = $this->actingAs($owner)->get('/api/v1/backup/export', ['Accept' => 'application/json']);

    $response->assertStatus(500);
    expect($response->headers->get('Content-Type'))->toBe('application/problem+json')
        ->and($response->headers->get('Content-Disposition'))->toBeNull()
        ->and($response->headers->get('Cache-Control'))->toMatch(BACKUP_API_PRIVATE_NO_STORE)
        ->and($response->json())->toBe([
            'code' => 'backup_export_failed',
            'message' => 'Không tạo được bản sao lưu. Chưa có tệp nào được tạo, hãy thử lại.',
        ])
        ->and((string) $response->getContent())->not->toContain(BACKUP_API_SECRET_TITLE)
        ->not->toContain('noteflow-backup"');

    expect($logged)->toHaveCount(1)
        ->and($logged[0]->level)->toBe('error')
        ->and($logged[0]->message)->toBe('Backup export failed.')
        ->and($logged[0]->context)->toBe([
            'owner_id' => $owner->id,
            'exception' => InvalidBackupException::class,
            'reason' => 'no_default_notebook',
        ]);
    foreach ($logged as $event) {
        $line = $event->message.json_encode($event->context, JSON_UNESCAPED_UNICODE);
        expect($line)->not->toContain(BACKUP_API_SECRET_TITLE)->not->toContain(BACKUP_API_SECRET_JOURNAL);
    }
});

test('a reader failure returns backup_export_failed with no snapshot body and logs no payload', function () {
    $owner = backupApiOwner();
    // The reader cannot build a time context without the account state.
    DB::table('account_states')->where('owner_id', $owner->id)->delete();
    $logged = [];
    Event::listen(MessageLogged::class, function (MessageLogged $event) use (&$logged): void {
        $logged[] = $event;
    });

    $response = $this->actingAs($owner)->get('/api/v1/backup/export', ['Accept' => 'application/json']);

    $response->assertStatus(500);
    expect($response->headers->get('Content-Type'))->toBe('application/problem+json')
        ->and($response->headers->get('Content-Disposition'))->toBeNull()
        ->and($response->json('code'))->toBe('backup_export_failed')
        ->and(array_keys($response->json()))->toBe(['code', 'message'])
        ->and(DB::connection('pgsql')->transactionLevel())->toBe(0);

    expect($logged)->toHaveCount(1)
        ->and($logged[0]->context)->toBe([
            'owner_id' => $owner->id,
            'exception' => LogicException::class,
            'reason' => null,
        ]);
    foreach ($logged as $event) {
        $line = $event->message.json_encode($event->context, JSON_UNESCAPED_UNICODE);
        expect($line)->not->toContain(BACKUP_API_SECRET_TITLE)->not->toContain(BACKUP_API_SECRET_JOURNAL);
    }
});

test('a timed-out read returns backup_export_failed and the export can be retried', function () {
    $owner = backupApiOwner();
    // Hold a lock that the export's statement_timeout cannot wait out: an ACCESS EXCLUSIVE lock on notes.
    config(['database.connections.pgsql_second' => config('database.connections.pgsql')]);
    TestCase::assertSafeTestDatabase('pgsql_second');
    $blocker = DB::connection('pgsql_second');
    $blocker->beginTransaction();
    $blocker->statement('LOCK TABLE notes IN ACCESS EXCLUSIVE MODE');

    try {
        DB::connection('pgsql')->listen(function (QueryExecuted $query): void {
            if ($query->sql === sprintf("SET LOCAL statement_timeout = '%s'", ExportBackupQuery::STATEMENT_TIMEOUT)) {
                // Shorten the wait for this test only; the production bound is ExportBackupQuery::STATEMENT_TIMEOUT.
                DB::connection('pgsql')->statement("SET LOCAL statement_timeout = '300ms'");
            }
        });

        $failed = $this->actingAs($owner)->get('/api/v1/backup/export', ['Accept' => 'application/json']);
    } finally {
        $blocker->rollBack();
        DB::disconnect('pgsql_second');
    }

    $failed->assertStatus(500);
    expect($failed->json('code'))->toBe('backup_export_failed')
        ->and($failed->headers->get('Content-Disposition'))->toBeNull()
        ->and(DB::connection('pgsql')->transactionLevel())->toBe(0);

    $retried = $this->actingAs($owner)->get('/api/v1/backup/export', ['Accept' => 'application/json']);
    $retried->assertOk();
    expect($retried->headers->get('Content-Disposition'))->toBe('attachment; filename="noteflow-backup-2026-12-22.json"');
});

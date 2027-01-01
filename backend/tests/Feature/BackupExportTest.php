<?php

use App\Models\User;
use App\Modules\Backup\Application\ExportBackupQuery;
use App\Modules\Backup\Domain\BackupValidator;
use App\Modules\Backup\Domain\CanonicalJson;
use App\Modules\Backup\Domain\Exceptions\InvalidBackupException;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/*
 * The export owns a read-only REPEATABLE READ transaction, which PostgreSQL
 * only accepts as the first statement of a transaction, so these tests commit
 * their data and clean up instead of wrapping each test in RefreshDatabase.
 */

function resetBackupExportTables(): void
{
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
    config(['database.connections.pgsql_second' => config('database.connections.pgsql')]);
    TestCase::assertSafeTestDatabase('pgsql_second');
    DB::setDefaultConnection('pgsql');

    resetBackupExportTables();
});

afterEach(function () {
    TestCase::assertSafeTestDatabase('pgsql_second');

    foreach (['pgsql', 'pgsql_second'] as $connection) {
        try {
            while (DB::connection($connection)->transactionLevel() > 0) {
                DB::connection($connection)->rollBack();
            }
        } catch (Throwable) {
        }
    }

    DB::disconnect('pgsql_second');
    DB::setDefaultConnection('pgsql');

    resetBackupExportTables();
});

/** A clock fixed at 2026-12-21T17:30:00Z (2026-12-22 00:30 in Asia/Ho_Chi_Minh) that counts its reads. */
function fixedBackupClock(): object
{
    $clock = new class implements Clock
    {
        public int $reads = 0;

        public function now(): DateTimeImmutable
        {
            $this->reads++;

            return new DateTimeImmutable('2026-12-21T17:30:00+00:00');
        }
    };
    app()->instance(Clock::class, $clock);

    return $clock;
}

function backupAccount(User $user, int $revision = 7): void
{
    DB::table('account_states')->insert([
        'owner_id' => $user->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => $revision,
        'data_epoch' => 3,
        'write_state' => 'open',
    ]);
}

/**
 * Seeds every fact type for $user, plus credentials, a session, a token and a
 * ledger row that must never reach the file.
 *
 * @return array<string, string>
 */
function seedBackupFacts(User $user, string $prefix = 'a'): array
{
    $id = fn (string $n): string => sprintf('%s0000000-0000-4000-8000-%012d', $prefix, (int) $n);
    $ids = [
        'notebook_default' => $id('1'),
        'notebook_work' => $id('2'),
        'note_first' => $id('11'),
        'note_second' => $id('12'),
        'note_tied' => $id('13'),
        'challenge_active' => $id('21'),
        'challenge_archived' => $id('22'),
        'event' => $id('31'),
    ];

    DB::table('notebooks')->insert([
        ['id' => $ids['notebook_work'], 'owner_id' => $user->id, 'name' => 'Công việc', 'is_default' => false, 'row_version' => 4, 'created_at' => '2026-11-02 08:00:00', 'updated_at' => '2026-11-03 09:00:00'],
        ['id' => $ids['notebook_default'], 'owner_id' => $user->id, 'name' => 'Ghi chú nhanh', 'is_default' => true, 'row_version' => 1, 'created_at' => '2026-11-01 08:00:00', 'updated_at' => '2026-11-01 08:00:00'],
    ]);
    DB::table('notes')->insert([
        ['id' => $ids['note_tied'], 'owner_id' => $user->id, 'notebook_id' => $ids['notebook_default'], 'title' => 'Cùng giờ', 'body' => '', 'row_version' => 1, 'content_version' => 1, 'membership_version' => 1, 'created_at' => '2026-11-05 10:00:00', 'updated_at' => '2026-11-05 10:00:00'],
        ['id' => $ids['note_second'], 'owner_id' => $user->id, 'notebook_id' => $ids['notebook_work'], 'title' => 'Kế hoạch/Q1', 'body' => "Dòng 1\nDòng 2 😀", 'row_version' => 3, 'content_version' => 2, 'membership_version' => 2, 'created_at' => '2026-11-05 10:00:00', 'updated_at' => '2026-11-06 10:00:00'],
        ['id' => $ids['note_first'], 'owner_id' => $user->id, 'notebook_id' => $ids['notebook_default'], 'title' => '', 'body' => 'Chỉ có nội dung', 'row_version' => 1, 'content_version' => 1, 'membership_version' => 1, 'created_at' => '2026-11-04 10:00:00', 'updated_at' => '2026-11-04 10:00:00'],
    ]);
    DB::table('challenges')->insert([
        ['id' => $ids['challenge_active'], 'owner_id' => $user->id, 'name' => 'Chạy bộ', 'description' => null, 'start_date' => '2026-12-01', 'archived_on' => null, 'row_version' => 2, 'created_at' => '2026-12-01 01:00:00', 'updated_at' => '2026-12-14 01:00:00'],
        ['id' => $ids['challenge_archived'], 'owner_id' => $user->id, 'name' => 'Đọc sách', 'description' => 'Mỗi ngày 10 trang', 'start_date' => '2026-11-02', 'archived_on' => '2026-11-20', 'row_version' => 5, 'created_at' => '2026-11-02 01:00:00', 'updated_at' => '2026-11-20 01:00:00'],
    ]);
    DB::table('challenge_target_periods')->insert([
        ['owner_id' => $user->id, 'challenge_id' => $ids['challenge_active'], 'target_days' => 7, 'effective_from' => '2026-12-28', 'created_at' => '2026-12-14 01:00:00', 'updated_at' => '2026-12-14 01:00:00'],
        ['owner_id' => $user->id, 'challenge_id' => $ids['challenge_active'], 'target_days' => 3, 'effective_from' => '2026-12-01', 'created_at' => '2026-12-01 01:00:00', 'updated_at' => '2026-12-01 01:00:00'],
        ['owner_id' => $user->id, 'challenge_id' => $ids['challenge_archived'], 'target_days' => 5, 'effective_from' => '2026-11-02', 'created_at' => '2026-11-02 01:00:00', 'updated_at' => '2026-11-02 01:00:00'],
    ]);
    DB::table('challenge_daily_records')->insert([
        ['owner_id' => $user->id, 'challenge_id' => $ids['challenge_active'], 'local_date' => '2026-12-02', 'is_done' => false, 'journal' => 'Mệt, nghỉ một hôm', 'completion_version' => 2, 'journal_version' => 1, 'row_version' => 3, 'created_at' => '2026-12-02 01:00:00', 'updated_at' => '2026-12-02 02:00:00'],
        ['owner_id' => $user->id, 'challenge_id' => $ids['challenge_active'], 'local_date' => '2026-12-01', 'is_done' => true, 'journal' => null, 'completion_version' => 1, 'journal_version' => 0, 'row_version' => 1, 'created_at' => '2026-12-01 01:00:00', 'updated_at' => '2026-12-01 01:00:00'],
        ['owner_id' => $user->id, 'challenge_id' => $ids['challenge_active'], 'local_date' => '2026-12-03', 'is_done' => false, 'journal' => 'Chỉ ghi nhật ký', 'completion_version' => 0, 'journal_version' => 1, 'row_version' => 1, 'created_at' => '2026-12-03 01:00:00', 'updated_at' => '2026-12-03 01:00:00'],
        ['owner_id' => $user->id, 'challenge_id' => $ids['challenge_archived'], 'local_date' => '2026-11-20', 'is_done' => true, 'journal' => 'Ngày cuối', 'completion_version' => 1, 'journal_version' => 1, 'row_version' => 2, 'created_at' => '2026-11-20 01:00:00', 'updated_at' => '2026-11-20 01:00:00'],
    ]);
    DB::table('events')->insert([
        ['id' => $ids['event'], 'owner_id' => $user->id, 'name' => 'Họp nhóm', 'description' => 'Phòng 2', 'starts_at' => '2026-12-21 15:00:00+00', 'ends_at' => '2026-12-21 18:00:00+00', 'row_version' => 2, 'created_at' => '2026-12-20 00:00:00+00', 'updated_at' => '2026-12-20 01:00:00+00'],
    ]);

    DB::table('mutation_commands')->insert([
        'owner_id' => $user->id,
        'data_epoch' => 3,
        'command_id' => $id('91'),
        'command_type' => 'create_note',
        'request_hash' => str_repeat('c', 64),
        'resource_id' => $ids['note_first'],
        'response_payload' => json_encode(['ledger' => 'ledger-only-marker']),
        'response_status' => 201,
        'created_at' => '2026-11-04 10:00:00',
    ]);
    DB::table('personal_access_tokens')->insert([
        'tokenable_type' => User::class,
        'tokenable_id' => $user->id,
        'name' => 'token-name-marker',
        'token' => hash('sha256', 'token-'.$prefix),
        'created_at' => '2026-11-01 00:00:00',
        'updated_at' => '2026-11-01 00:00:00',
    ]);
    DB::table('sessions')->insert([
        'id' => 'session-id-'.$prefix,
        'user_id' => $user->id,
        'payload' => 'session-payload-marker',
        'last_activity' => 1,
    ]);

    return $ids;
}

/** @return list<string> every key at every depth of $value */
function backupKeysOf(mixed $value): array
{
    if (! is_array($value)) {
        return [];
    }
    $keys = [];
    foreach ($value as $key => $item) {
        if (is_string($key)) {
            $keys[] = $key;
        }
        array_push($keys, ...backupKeysOf($item));
    }

    return array_values(array_unique($keys));
}

test('the snapshot holds every fact of the owner, in a stable order, with the timezone', function () {
    fixedBackupClock();
    $owner = User::factory()->owner()->create();
    backupAccount($owner);
    $ids = seedBackupFacts($owner);

    $snapshot = app(ExportBackupQuery::class)->execute($owner->id)['snapshot'];

    expect(array_keys($snapshot))->toBe(['format', 'schema_version', 'exported_at', 'timezone', 'counts', 'payload_sha256', 'data'])
        ->and($snapshot['format'])->toBe('noteflow-backup')
        ->and($snapshot['schema_version'])->toBe(1)
        ->and($snapshot['timezone'])->toBe('Asia/Ho_Chi_Minh')
        ->and($snapshot['counts'])->toBe([
            'notebooks' => 2,
            'notes' => 3,
            'challenges' => 2,
            'challenge_target_periods' => 3,
            'challenge_daily_records' => 4,
            'events' => 1,
        ])
        ->and($snapshot['payload_sha256'])->toBe(CanonicalJson::sha256($snapshot['data']));

    expect($snapshot['data']['notebooks'])->toBe([
        ['id' => $ids['notebook_default'], 'name' => 'Ghi chú nhanh', 'is_default' => true, 'created_at' => '2026-11-01T08:00:00Z', 'updated_at' => '2026-11-01T08:00:00Z'],
        ['id' => $ids['notebook_work'], 'name' => 'Công việc', 'is_default' => false, 'created_at' => '2026-11-02T08:00:00Z', 'updated_at' => '2026-11-03T09:00:00Z'],
    ]);
    // created_at then id: the two notes created at the same second keep id order.
    expect($snapshot['data']['notes'])->toBe([
        ['id' => $ids['note_first'], 'notebook_id' => $ids['notebook_default'], 'title' => '', 'body' => 'Chỉ có nội dung', 'created_at' => '2026-11-04T10:00:00Z', 'updated_at' => '2026-11-04T10:00:00Z'],
        ['id' => $ids['note_second'], 'notebook_id' => $ids['notebook_work'], 'title' => 'Kế hoạch/Q1', 'body' => "Dòng 1\nDòng 2 😀", 'created_at' => '2026-11-05T10:00:00Z', 'updated_at' => '2026-11-06T10:00:00Z'],
        ['id' => $ids['note_tied'], 'notebook_id' => $ids['notebook_default'], 'title' => 'Cùng giờ', 'body' => '', 'created_at' => '2026-11-05T10:00:00Z', 'updated_at' => '2026-11-05T10:00:00Z'],
    ]);
    expect($snapshot['data']['challenges'])->toBe([
        ['id' => $ids['challenge_archived'], 'name' => 'Đọc sách', 'description' => 'Mỗi ngày 10 trang', 'start_date' => '2026-11-02', 'archived_on' => '2026-11-20', 'created_at' => '2026-11-02T01:00:00Z', 'updated_at' => '2026-11-20T01:00:00Z'],
        ['id' => $ids['challenge_active'], 'name' => 'Chạy bộ', 'description' => null, 'start_date' => '2026-12-01', 'archived_on' => null, 'created_at' => '2026-12-01T01:00:00Z', 'updated_at' => '2026-12-14T01:00:00Z'],
    ]);
    expect($snapshot['data']['challenge_target_periods'])->toBe([
        ['challenge_id' => $ids['challenge_active'], 'effective_from' => '2026-12-01', 'target_days' => 3],
        ['challenge_id' => $ids['challenge_active'], 'effective_from' => '2026-12-28', 'target_days' => 7],
        ['challenge_id' => $ids['challenge_archived'], 'effective_from' => '2026-11-02', 'target_days' => 5],
    ]);
    // Done, undone with a journal (a Done that was undone) and journal only.
    expect($snapshot['data']['challenge_daily_records'])->toBe([
        ['challenge_id' => $ids['challenge_active'], 'local_date' => '2026-12-01', 'is_done' => true, 'journal' => null],
        ['challenge_id' => $ids['challenge_active'], 'local_date' => '2026-12-02', 'is_done' => false, 'journal' => 'Mệt, nghỉ một hôm'],
        ['challenge_id' => $ids['challenge_active'], 'local_date' => '2026-12-03', 'is_done' => false, 'journal' => 'Chỉ ghi nhật ký'],
        ['challenge_id' => $ids['challenge_archived'], 'local_date' => '2026-11-20', 'is_done' => true, 'journal' => 'Ngày cuối'],
    ]);
    expect($snapshot['data']['events'])->toBe([
        ['id' => $ids['event'], 'name' => 'Họp nhóm', 'description' => 'Phòng 2', 'starts_at' => '2026-12-21T15:00:00Z', 'ends_at' => '2026-12-21T18:00:00Z', 'created_at' => '2026-12-20T00:00:00Z', 'updated_at' => '2026-12-20T01:00:00Z'],
    ]);
});

test('the snapshot holds no other owner data', function () {
    fixedBackupClock();
    $owner = User::factory()->owner()->create();
    backupAccount($owner);
    $ownIds = seedBackupFacts($owner, 'a');
    $other = User::factory()->create();
    backupAccount($other);
    $otherIds = seedBackupFacts($other, 'b');

    $snapshot = app(ExportBackupQuery::class)->execute($owner->id)['snapshot'];
    $json = json_encode($snapshot, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);

    foreach ($otherIds as $otherId) {
        expect($json)->not->toContain($otherId);
    }
    foreach ($ownIds as $ownId) {
        expect($json)->toContain($ownId);
    }
    expect($snapshot['counts']['notes'])->toBe(3)
        ->and($snapshot['counts']['challenge_daily_records'])->toBe(4);
});

test('the snapshot holds no users, sessions, tokens, revision, epoch, write state, ledger, operation or version fields', function () {
    fixedBackupClock();
    $owner = User::factory()->owner()->create();
    backupAccount($owner);
    seedBackupFacts($owner);
    $user = DB::table('users')->where('id', $owner->id)->first();

    $snapshot = app(ExportBackupQuery::class)->execute($owner->id)['snapshot'];
    $json = json_encode($snapshot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);

    $forbiddenKeys = [
        'users', 'user', 'user_id', 'owner_id', 'email', 'password', 'remember_token', 'sessions', 'session', 'token',
        'tokens', 'personal_access_tokens', 'account_revision', 'data_epoch', 'write_state', 'mutation_commands',
        'command_id', 'request_hash', 'response_payload', 'operation', 'operations', 'import_operations',
        'row_version', 'content_version', 'membership_version', 'completion_version', 'journal_version', 'draft', 'lock',
    ];
    expect(array_intersect(backupKeysOf($snapshot), $forbiddenKeys))->toBe([]);

    foreach ([(string) $user->password, (string) $user->email, 'ledger-only-marker', 'token-name-marker', hash('sha256', 'token-a'), 'session-payload-marker', 'session-id-a'] as $secret) {
        expect($json)->not->toContain($secret);
    }
});

test('the export reads in one REPEATABLE READ read-only transaction that does not see a later committed write', function () {
    fixedBackupClock();
    $owner = User::factory()->owner()->create();
    backupAccount($owner);
    $ids = seedBackupFacts($owner);

    $statements = [];
    $settings = null;
    $concurrentWriteDone = false;
    DB::connection('pgsql')->listen(function (QueryExecuted $query) use (&$statements, &$settings, &$concurrentWriteDone, $owner, $ids): void {
        $statements[] = $query->sql;
        if ($concurrentWriteDone || ! str_contains($query->sql, 'from "account_states"')) {
            return;
        }
        $concurrentWriteDone = true;

        // The snapshot started with the first read; another session now commits a new note and a title change.
        $settings = DB::connection('pgsql')->selectOne("select current_setting('transaction_isolation') as isolation, current_setting('transaction_read_only') as read_only");
        $second = DB::connection('pgsql_second');
        $second->table('notes')->insert([
            'id' => 'a0000000-0000-4000-8000-000000000099', 'owner_id' => $owner->id, 'notebook_id' => $ids['notebook_default'],
            'title' => 'Ghi sau khi bắt đầu xuất', 'body' => '', 'row_version' => 1, 'content_version' => 1, 'membership_version' => 1,
            'created_at' => '2026-12-21 17:30:00', 'updated_at' => '2026-12-21 17:30:00',
        ]);
        $second->table('notes')->where('id', $ids['note_second'])->update(['title' => 'Đã đổi sau khi bắt đầu xuất']);
        $second->table('challenge_daily_records')->where('challenge_id', $ids['challenge_active'])->where('local_date', '2026-12-02')->update(['is_done' => true]);
    });

    $snapshot = app(ExportBackupQuery::class)->execute($owner->id)['snapshot'];

    expect($statements[0])->toBe(ExportBackupQuery::ISOLATION_STATEMENT)
        ->and($statements[1])->toStartWith('SET LOCAL statement_timeout')
        ->and($concurrentWriteDone)->toBeTrue()
        ->and($settings?->isolation)->toBe('repeatable read')
        ->and($settings?->read_only)->toBe('on')
        ->and($snapshot['counts']['notes'])->toBe(3)
        ->and(array_column($snapshot['data']['notes'], 'title'))->toBe(['', 'Kế hoạch/Q1', 'Cùng giờ'])
        ->and($snapshot['data']['challenge_daily_records'][1]['is_done'])->toBeFalse();

    // The writes did commit: they are visible after the export transaction ended.
    expect(DB::table('notes')->where('owner_id', $owner->id)->count())->toBe(4)
        ->and(DB::table('notes')->where('id', $ids['note_second'])->value('title'))->toBe('Đã đổi sau khi bắt đầu xuất')
        ->and(DB::connection('pgsql')->transactionLevel())->toBe(0);
});

test('the export transaction refuses writes', function () {
    fixedBackupClock();
    $owner = User::factory()->owner()->create();
    backupAccount($owner);
    seedBackupFacts($owner);

    $writeError = null;
    $attempted = false;
    DB::connection('pgsql')->listen(function (QueryExecuted $query) use (&$writeError, &$attempted, $owner): void {
        if ($attempted || ! str_contains($query->sql, 'from "notebooks"')) {
            return;
        }
        $attempted = true;
        try {
            DB::connection('pgsql')->statement('savepoint backup_write_probe');
            try {
                DB::connection('pgsql')->table('notebooks')->where('owner_id', $owner->id)->update(['name' => 'Không được ghi']);
            } finally {
                DB::connection('pgsql')->statement('rollback to savepoint backup_write_probe');
            }
        } catch (QueryException $exception) {
            $writeError = $exception->errorInfo[0] ?? null;
        }
    });

    app(ExportBackupQuery::class)->execute($owner->id);

    // 25006: read_only_sql_transaction.
    expect($attempted)->toBeTrue()
        ->and($writeError)->toBe('25006')
        ->and(DB::table('notebooks')->where('name', 'Không được ghi')->exists())->toBeFalse();
});

test('one time context gives exported_at and the account-local date', function () {
    $clock = fixedBackupClock();
    $owner = User::factory()->owner()->create();
    backupAccount($owner);
    seedBackupFacts($owner);

    $export = app(ExportBackupQuery::class)->execute($owner->id);

    expect($clock->reads)->toBe(1)
        ->and($export['snapshot']['exported_at'])->toBe('2026-12-21T17:30:00Z')
        ->and($export['time_context']->accountDate)->toBe('2026-12-22')
        ->and($export['time_context']->instant->format(DATE_ATOM))->toBe('2026-12-21T17:30:00+00:00');
});

test('the exported file is accepted by the restore validator after a JSON round trip', function () {
    fixedBackupClock();
    $owner = User::factory()->owner()->create();
    backupAccount($owner);
    seedBackupFacts($owner);

    $snapshot = app(ExportBackupQuery::class)->execute($owner->id)['snapshot'];
    $file = json_encode($snapshot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    $decoded = json_decode($file, true, 512, JSON_THROW_ON_ERROR);

    (new BackupValidator)->validate($decoded);

    expect($decoded)->toBe($snapshot)
        ->and(CanonicalJson::sha256($decoded['data']))->toBe($snapshot['payload_sha256']);
});

test('the export leaves account_revision and every stored row unchanged', function () {
    fixedBackupClock();
    $owner = User::factory()->owner()->create();
    backupAccount($owner, revision: 42);
    seedBackupFacts($owner);
    $tables = ['account_states', 'notebooks', 'notes', 'challenges', 'challenge_target_periods', 'challenge_daily_records', 'events', 'mutation_commands'];
    $before = array_map(fn (string $table) => DB::table($table)->get()->toJson(), array_combine($tables, $tables));

    app(ExportBackupQuery::class)->execute($owner->id);

    $after = array_map(fn (string $table) => DB::table($table)->get()->toJson(), array_combine($tables, $tables));
    expect($after)->toBe($before)
        ->and((int) DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(42);
});

test('an export inside an outer transaction is refused instead of reading an unproven snapshot', function () {
    fixedBackupClock();
    $owner = User::factory()->owner()->create();
    backupAccount($owner);
    seedBackupFacts($owner);

    DB::beginTransaction();
    try {
        expect(fn () => app(ExportBackupQuery::class)->execute($owner->id))
            ->toThrow(LogicException::class, 'The backup export must run in its own transaction.');
    } finally {
        DB::rollBack();
    }
});

test('a snapshot the validator rejects is not returned', function () {
    fixedBackupClock();
    $owner = User::factory()->owner()->create();
    backupAccount($owner);
    $ids = seedBackupFacts($owner);
    // PostgreSQL allows a later target on a Wednesday; the domain does not.
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $ids['challenge_active'], 'target_days' => 2, 'effective_from' => '2026-12-09',
        'created_at' => '2026-12-09 00:00:00', 'updated_at' => '2026-12-09 00:00:00',
    ]);

    expect(fn () => app(ExportBackupQuery::class)->execute($owner->id))
        ->toThrow(InvalidBackupException::class, 'target_not_on_monday');
    expect(DB::connection('pgsql')->transactionLevel())->toBe(0);
});

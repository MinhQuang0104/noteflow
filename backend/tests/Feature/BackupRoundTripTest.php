<?php

use App\Models\User;
use App\Modules\Backup\Application\ExportBackupQuery;
use App\Modules\Backup\Application\ReplaceDatasetUseCase;
use App\Modules\Backup\Application\StartRestoreUseCase;
use App\Modules\Backup\Domain\ImportOperation;
use App\Modules\Challenges\Application\UseCases\GetChallengeDetailQuery;
use App\Modules\Challenges\Application\UseCases\GetChallengeListQuery;
use App\Modules\Challenges\Application\UseCases\GetChallengeProgressSummaryQuery;
use App\Modules\Challenges\Application\UseCases\GetChallengeWeekDaysQuery;
use App\Modules\Challenges\Application\UseCases\GetCompletionsInRangeQuery;
use App\Modules\Challenges\Application\UseCases\GetJournalQuery;
use App\Modules\Events\Application\UseCases\GetEventsInRangeQuery;
use App\Modules\Identity\Contracts\Clock;
use App\Modules\Notes\Application\UseCases\GetNotebookListQuery;
use App\Modules\Notes\Application\UseCases\GetNoteListQuery;
use App\Modules\Notes\Application\UseCases\SearchNotesQuery;
use Illuminate\Support\Facades\DB;

/*
 * The export owns its read-only REPEATABLE READ transaction and the restore
 * owns its own transactions, so these tests commit their data and clean up
 * instead of wrapping each test in RefreshDatabase.
 *
 * The account timezone is Asia/Ho_Chi_Minh, not the application's UTC
 * default: PostgreSQL keeps every account on that fixed zone (D-01,
 * account_states_fixed_timezone), and the clock sits at 2026-12-21T17:30Z,
 * which is already 2026-12-22 00:30 for the account, so every account-local
 * date and day range below differs from its UTC reading.
 */

const BRT_ACTIVE = '6a000000-0000-4000-8000-000000000021';

const BRT_ARCHIVED = '6a000000-0000-4000-8000-000000000022';

const BRT_NOTEBOOK_DEFAULT = '6a000000-0000-4000-8000-000000000001';

const BRT_NOTEBOOK_WORK = '6a000000-0000-4000-8000-000000000002';

function resetBackupRoundTripTables(): void
{
    DB::table('account_states')->update(['active_import_operation_id' => null]);
    DB::table('backup_import_operations')->delete();
    foreach (['events', 'mutation_commands', 'notes', 'notebooks', 'challenge_daily_records', 'challenge_target_periods', 'challenges', 'account_states', 'users'] as $table) {
        DB::table($table)->delete();
    }
}

beforeEach(function () {
    DB::setDefaultConnection('pgsql');
    resetBackupRoundTripTables();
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
    resetBackupRoundTripTables();
});

function brtOwner(): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 40,
        'data_epoch' => 2,
        'write_state' => 'open',
    ]);

    return $owner;
}

/** The dataset that is exported, then restored over a different one. */
function brtSeedDataset(User $owner): void
{
    $o = $owner->id;
    DB::table('notebooks')->insert([
        ['id' => BRT_NOTEBOOK_DEFAULT, 'owner_id' => $o, 'name' => 'Ghi chú nhanh', 'is_default' => true, 'row_version' => 1, 'created_at' => '2026-11-01 08:00:00', 'updated_at' => '2026-11-01 08:00:00'],
        ['id' => BRT_NOTEBOOK_WORK, 'owner_id' => $o, 'name' => 'Công việc', 'is_default' => false, 'row_version' => 6, 'created_at' => '2026-11-02 08:00:00', 'updated_at' => '2026-11-03 09:00:00.250000'],
    ]);
    DB::table('notes')->insert([
        ['id' => '6a000000-0000-4000-8000-000000000011', 'owner_id' => $o, 'notebook_id' => BRT_NOTEBOOK_DEFAULT, 'title' => '', 'body' => 'Chỉ có nội dung', 'row_version' => 1, 'content_version' => 1, 'membership_version' => 1, 'created_at' => '2026-11-04 10:00:00', 'updated_at' => '2026-11-04 10:00:00'],
        ['id' => '6a000000-0000-4000-8000-000000000012', 'owner_id' => $o, 'notebook_id' => BRT_NOTEBOOK_WORK, 'title' => 'Kế hoạch quý', 'body' => "Đường đi\nDòng 2 😀", 'row_version' => 5, 'content_version' => 3, 'membership_version' => 3, 'created_at' => '2026-11-05 10:00:00', 'updated_at' => '2026-11-06 10:00:00'],
        ['id' => '6a000000-0000-4000-8000-000000000013', 'owner_id' => $o, 'notebook_id' => BRT_NOTEBOOK_DEFAULT, 'title' => 'Kế hoạch đọc sách', 'body' => '', 'row_version' => 2, 'content_version' => 2, 'membership_version' => 1, 'created_at' => '2026-11-05 10:00:00', 'updated_at' => '2026-11-07 10:00:00'],
    ]);
    DB::table('challenges')->insert([
        ['id' => BRT_ACTIVE, 'owner_id' => $o, 'name' => 'Chạy bộ', 'description' => null, 'start_date' => '2026-12-01', 'archived_on' => null, 'row_version' => 4, 'created_at' => '2026-12-01 01:00:00', 'updated_at' => '2026-12-14 01:00:00'],
        ['id' => BRT_ARCHIVED, 'owner_id' => $o, 'name' => 'Đọc sách', 'description' => 'Mỗi ngày 10 trang', 'start_date' => '2026-11-02', 'archived_on' => '2026-11-20', 'row_version' => 7, 'created_at' => '2026-11-02 01:00:00', 'updated_at' => '2026-11-20 01:00:00'],
    ]);
    // A past target change on Monday 2026-12-14 and a pending one on Monday 2026-12-28.
    DB::table('challenge_target_periods')->insert([
        ['owner_id' => $o, 'challenge_id' => BRT_ACTIVE, 'target_days' => 3, 'effective_from' => '2026-12-01', 'created_at' => '2026-12-01 01:00:00', 'updated_at' => '2026-12-01 01:00:00'],
        ['owner_id' => $o, 'challenge_id' => BRT_ACTIVE, 'target_days' => 4, 'effective_from' => '2026-12-14', 'created_at' => '2026-12-10 01:00:00', 'updated_at' => '2026-12-10 01:00:00'],
        ['owner_id' => $o, 'challenge_id' => BRT_ACTIVE, 'target_days' => 6, 'effective_from' => '2026-12-28', 'created_at' => '2026-12-21 01:00:00', 'updated_at' => '2026-12-21 01:00:00'],
        ['owner_id' => $o, 'challenge_id' => BRT_ARCHIVED, 'target_days' => 5, 'effective_from' => '2026-11-02', 'created_at' => '2026-11-02 01:00:00', 'updated_at' => '2026-11-02 01:00:00'],
    ]);
    $record = fn (string $challenge, string $date, bool $done, ?string $journal, int $version = 1): array => [
        'owner_id' => $o, 'challenge_id' => $challenge, 'local_date' => $date, 'is_done' => $done, 'journal' => $journal,
        'completion_version' => $done ? $version : 2, 'journal_version' => $journal !== null ? 1 : 0, 'row_version' => $version,
        'created_at' => '2026-12-01 01:00:00', 'updated_at' => '2026-12-01 01:00:00',
    ];
    DB::table('challenge_daily_records')->insert([
        $record(BRT_ACTIVE, '2026-12-01', true, null),
        $record(BRT_ACTIVE, '2026-12-02', false, 'Mệt, bỏ Done'),
        $record(BRT_ACTIVE, '2026-12-03', false, 'Chỉ ghi nhật ký'),
        $record(BRT_ACTIVE, '2026-12-04', true, null),
        $record(BRT_ACTIVE, '2026-12-05', true, null),
        $record(BRT_ACTIVE, '2026-12-08', true, null, 3),
        $record(BRT_ACTIVE, '2026-12-09', true, null),
        $record(BRT_ACTIVE, '2026-12-10', true, 'Ngày tốt'),
        $record(BRT_ACTIVE, '2026-12-15', true, null),
        $record(BRT_ACTIVE, '2026-12-16', true, null),
        $record(BRT_ACTIVE, '2026-12-17', true, null),
        $record(BRT_ACTIVE, '2026-12-18', true, null),
        $record(BRT_ACTIVE, '2026-12-21', true, null),
        $record(BRT_ACTIVE, '2026-12-22', true, 'Hôm nay'),
        $record(BRT_ARCHIVED, '2026-11-02', true, null),
        $record(BRT_ARCHIVED, '2026-11-03', true, null),
        $record(BRT_ARCHIVED, '2026-11-04', true, null),
        $record(BRT_ARCHIVED, '2026-11-05', true, null),
        $record(BRT_ARCHIVED, '2026-11-06', true, null),
        $record(BRT_ARCHIVED, '2026-11-20', true, 'Ngày cuối'),
    ]);
    DB::table('events')->insert([
        // 23:00 on 2026-12-21 to 01:00 on 2026-12-22, account time: it crosses midnight.
        ['id' => '6a000000-0000-4000-8000-000000000031', 'owner_id' => $o, 'name' => 'Trực đêm', 'description' => 'Qua nửa đêm', 'starts_at' => '2026-12-21 16:00:00+00', 'ends_at' => '2026-12-21 18:00:00+00', 'row_version' => 3, 'created_at' => '2026-12-20 00:00:00+00', 'updated_at' => '2026-12-20 01:00:00+00'],
        ['id' => '6a000000-0000-4000-8000-000000000032', 'owner_id' => $o, 'name' => 'Họp sáng', 'description' => null, 'starts_at' => '2026-12-22 02:00:00+00', 'ends_at' => '2026-12-22 03:30:00+00', 'row_version' => 1, 'created_at' => '2026-12-20 00:00:00+00', 'updated_at' => '2026-12-20 00:00:00+00'],
    ]);
}

/** The dataset the owner has when the restore starts: different facts, ids and versions. */
function brtSeedDifferentDataset(User $owner): void
{
    $o = $owner->id;
    DB::table('notebooks')->insert([
        ['id' => '6c000000-0000-4000-8000-000000000001', 'owner_id' => $o, 'name' => 'Sổ khác', 'is_default' => true, 'row_version' => 9, 'created_at' => '2026-12-21 08:00:00', 'updated_at' => '2026-12-21 08:00:00'],
    ]);
    DB::table('notes')->insert([
        'id' => '6c000000-0000-4000-8000-000000000011', 'owner_id' => $o, 'notebook_id' => '6c000000-0000-4000-8000-000000000001', 'title' => 'Kế hoạch khác',
        'body' => 'Không thuộc backup', 'row_version' => 2, 'content_version' => 2, 'membership_version' => 1, 'created_at' => '2026-12-21 08:00:00', 'updated_at' => '2026-12-21 08:00:00',
    ]);
    DB::table('challenges')->insert([
        'id' => '6c000000-0000-4000-8000-000000000021', 'owner_id' => $o, 'name' => 'Bơi', 'description' => null,
        'start_date' => '2026-12-14', 'archived_on' => null, 'row_version' => 2, 'created_at' => '2026-12-14 01:00:00', 'updated_at' => '2026-12-14 01:00:00',
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $o, 'challenge_id' => '6c000000-0000-4000-8000-000000000021', 'target_days' => 7, 'effective_from' => '2026-12-14',
        'created_at' => '2026-12-14 01:00:00', 'updated_at' => '2026-12-14 01:00:00',
    ]);
    DB::table('challenge_daily_records')->insert([
        'owner_id' => $o, 'challenge_id' => '6c000000-0000-4000-8000-000000000021', 'local_date' => '2026-12-21', 'is_done' => true, 'journal' => null,
        'completion_version' => 1, 'journal_version' => 0, 'row_version' => 1, 'created_at' => '2026-12-21 01:00:00', 'updated_at' => '2026-12-21 01:00:00',
    ]);
    DB::table('events')->insert([
        'id' => '6c000000-0000-4000-8000-000000000031', 'owner_id' => $o, 'name' => 'Sự kiện khác', 'description' => null,
        'starts_at' => '2026-12-21 20:00:00+00', 'ends_at' => '2026-12-21 21:00:00+00', 'row_version' => 1,
        'created_at' => '2026-12-21 00:00:00+00', 'updated_at' => '2026-12-21 00:00:00+00',
    ]);
}

function brtWipeFacts(int $ownerId): void
{
    foreach (['challenge_daily_records', 'challenge_target_periods', 'challenges', 'notes', 'notebooks', 'events'] as $table) {
        DB::table($table)->where('owner_id', $ownerId)->delete();
    }
}

/** Removes version, revision and epoch fields: a restore restarts versions at 1 under a new epoch by design. */
function brtWithoutVersions(mixed $value): mixed
{
    if (! is_array($value)) {
        return $value;
    }
    $result = [];
    foreach ($value as $key => $item) {
        if (is_string($key) && (str_ends_with($key, 'version') || in_array($key, ['account_revision', 'data_epoch'], true))) {
            continue;
        }
        $result[$key] = brtWithoutVersions($item);
    }

    return $result;
}

/** @return array<string, mixed> every derived read the owner sees for the dataset */
function brtDerivedResults(int $ownerId): array
{
    $results = [
        'active_list' => app(GetChallengeListQuery::class)->execute($ownerId, GetChallengeListQuery::STATUS_ACTIVE),
        'archived_list' => app(GetChallengeListQuery::class)->execute($ownerId, GetChallengeListQuery::STATUS_ARCHIVED),
        'completions_november' => app(GetCompletionsInRangeQuery::class)->execute($ownerId, '2026-11-02', '2026-12-14'),
        'completions_december' => app(GetCompletionsInRangeQuery::class)->execute($ownerId, '2026-12-14', '2027-01-11'),
        'events_around_midnight' => app(GetEventsInRangeQuery::class)->execute($ownerId, '2026-12-21', '2026-12-23'),
        'events_first_day' => app(GetEventsInRangeQuery::class)->execute($ownerId, '2026-12-21', '2026-12-22'),
        'notebooks' => app(GetNotebookListQuery::class)->execute($ownerId),
        'notes_default' => app(GetNoteListQuery::class)->execute($ownerId, BRT_NOTEBOOK_DEFAULT),
        'notes_work' => app(GetNoteListQuery::class)->execute($ownerId, BRT_NOTEBOOK_WORK),
        'search_plan' => app(SearchNotesQuery::class)->execute($ownerId, 'ke hoach'),
        'search_road' => app(SearchNotesQuery::class)->execute($ownerId, 'duong di'),
    ];
    foreach ([BRT_ACTIVE, BRT_ARCHIVED] as $challengeId) {
        $results['detail_'.$challengeId] = app(GetChallengeDetailQuery::class)->execute($ownerId, $challengeId);
        $results['progress_'.$challengeId] = app(GetChallengeProgressSummaryQuery::class)->execute($ownerId, $challengeId);
    }
    foreach (['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'] as $weekStart) {
        $results['week_active_'.$weekStart] = app(GetChallengeWeekDaysQuery::class)->execute($ownerId, BRT_ACTIVE, $weekStart);
    }
    foreach (['2026-11-02', '2026-11-16'] as $weekStart) {
        $results['week_archived_'.$weekStart] = app(GetChallengeWeekDaysQuery::class)->execute($ownerId, BRT_ARCHIVED, $weekStart);
    }
    $results['journal_today'] = app(GetJournalQuery::class)->execute($ownerId, BRT_ACTIVE, '2026-12-22');

    return brtWithoutVersions($results);
}

test('Story 7.15 AC-4: data stored before the new limits can still be exported and restored', function () {
    $owner = brtOwner();
    brtSeedDataset($owner);
    $longDescription = str_repeat('ữ', 5001);
    DB::table('events')->insert([
        'id' => '6a000000-0000-4000-8000-000000000033', 'owner_id' => $owner->id, 'name' => 'Trước 1900', 'description' => null,
        'starts_at' => '1850-06-01 03:00:00+00', 'ends_at' => '1850-06-01 04:00:00+00', 'row_version' => 1,
        'created_at' => '2026-12-21 00:00:00+00', 'updated_at' => '2026-12-21 00:00:00+00',
    ]);
    DB::table('challenges')->where('id', BRT_ACTIVE)->update(['description' => $longDescription]);
    DB::table('challenge_daily_records')->where('challenge_id', BRT_ACTIVE)->where('local_date', '2026-12-03')->update(['journal' => '   ']);

    $exported = app(ExportBackupQuery::class)->execute($owner->id)['snapshot'];
    $bytes = json_encode($exported, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    $started = app(StartRestoreUseCase::class)->execute($owner->id, '6d000000-0000-4000-8000-000000000002', 2, hash('sha256', $bytes), $bytes);
    $operation = app(ReplaceDatasetUseCase::class)->execute($owner->id, '6d000000-0000-4000-8000-000000000002', $started['snapshot']);

    expect($operation->status)->toBe(ImportOperation::STATUS_SUCCEEDED)
        ->and(app(ExportBackupQuery::class)->execute($owner->id)['snapshot']['data'])->toBe($exported['data'])
        ->and(DB::table('challenges')->where('id', BRT_ACTIVE)->value('description'))->toBe($longDescription)
        ->and(DB::table('challenge_daily_records')->where('challenge_id', BRT_ACTIVE)->where('local_date', '2026-12-03')->value('journal'))->toBe('   ')
        ->and(DB::table('events')->where('name', 'Trước 1900')->count())->toBe(1);
});

test('a restored export exports again to the same data and digest and gives the same derived results', function () {
    $owner = brtOwner();
    brtSeedDataset($owner);
    $derivedBefore = brtDerivedResults($owner->id);
    $exported = app(ExportBackupQuery::class)->execute($owner->id)['snapshot'];
    $bytes = json_encode($exported, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);

    // The seeded dataset holds what the proof needs.
    expect($exported['counts'])->toBe([
        'notebooks' => 2, 'notes' => 3, 'challenges' => 2, 'challenge_target_periods' => 4, 'challenge_daily_records' => 20, 'events' => 2,
    ])
        ->and($derivedBefore['search_plan'])->not->toBe([])
        ->and($derivedBefore['progress_'.BRT_ACTIVE])->not->toBeNull()
        ->and($derivedBefore['events_first_day']['events'])->not->toBe([]);

    // The owner continues with a different dataset before restoring the file.
    brtWipeFacts($owner->id);
    brtSeedDifferentDataset($owner);
    expect(brtDerivedResults($owner->id))->not->toEqual($derivedBefore);

    $started = app(StartRestoreUseCase::class)->execute($owner->id, '6d000000-0000-4000-8000-000000000001', 2, hash('sha256', $bytes), $bytes);
    $operation = app(ReplaceDatasetUseCase::class)->execute($owner->id, '6d000000-0000-4000-8000-000000000001', $started['snapshot']);

    $reexported = app(ExportBackupQuery::class)->execute($owner->id)['snapshot'];
    expect($operation->status)->toBe(ImportOperation::STATUS_SUCCEEDED)
        ->and($reexported['data'])->toBe($exported['data'])
        ->and($reexported['payload_sha256'])->toBe($exported['payload_sha256'])
        ->and($reexported['counts'])->toBe($exported['counts'])
        ->and($reexported['timezone'])->toBe($exported['timezone'])
        ->and(json_encode($reexported, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR))->toBe($bytes);

    // Challenge progress, current, longest and archived streaks, the week
    // history, the event day ranges and note search read the same.
    expect(brtDerivedResults($owner->id))->toEqual($derivedBefore);

    $account = DB::table('account_states')->where('owner_id', $owner->id)->first();
    expect((int) $account->data_epoch)->toBe(3)
        ->and((int) $account->account_revision)->toBe(41)
        ->and($account->write_state)->toBe('open');
});

<?php

use App\Models\User;
use App\Modules\Notes\Application\DefaultNotebookProvisioner;
use App\Modules\Notes\Application\UseCases\SearchNotesQuery;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

/**
 * The app admits one owner; another account's rows stand in for "another
 * owner" so the owner scope of the query is exercised.
 */
function noteSearchOwner(bool $isOwner = true): User
{
    $owner = $isOwner ? User::factory()->owner()->create() : User::factory()->create(['is_owner' => false]);
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 0,
        'data_epoch' => 1,
        'write_state' => 'open',
    ]);
    app(DefaultNotebookProvisioner::class)->ensure($owner->id);

    return $owner;
}

function noteSearchNotebook(User $owner): string
{
    return (string) DB::table('notebooks')->where('owner_id', $owner->id)->where('is_default', true)->value('id');
}

function noteSearchNote(User $owner, string $title, string $body, string $updatedAt = '2026-11-28 10:00:00', ?string $notebookId = null, int $rowVersion = 1, ?string $id = null): string
{
    $id ??= (string) Str::uuid();
    DB::table('notes')->insert([
        'id' => $id,
        'owner_id' => $owner->id,
        'notebook_id' => $notebookId ?? noteSearchNotebook($owner),
        'title' => $title,
        'body' => $body,
        'row_version' => $rowVersion,
        'created_at' => '2026-11-28 09:00:00',
        'updated_at' => $updatedAt,
    ]);

    return $id;
}

/**
 * @return list<string>
 */
function noteSearchIds(User $owner, string $query): array
{
    return array_column(app(SearchNotesQuery::class)->execute($owner->id, $query), 'id');
}

test('AC-1: "HOC TIENG ANH" finds a saved title "Học tiếng Anh" and a saved body containing it', function () {
    $owner = noteSearchOwner();
    $byTitle = noteSearchNote($owner, 'Học tiếng Anh', 'Ôn tập', '2026-11-28 10:00:00');
    $byBody = noteSearchNote($owner, 'Kế hoạch', "Tuần này:\nhọc TIẾNG anh mỗi sáng", '2026-11-28 11:00:00');
    noteSearchNote($owner, 'Học tiếng Pháp', 'Không liên quan');

    expect(noteSearchIds($owner, 'HOC TIENG ANH'))->toEqualCanonicalizing([$byTitle, $byBody])
        ->and(noteSearchIds($owner, 'học tiếng anh'))->toEqualCanonicalizing([$byTitle, $byBody]);
});

test('AC-1: "đi học" and "DI HOC" match each other through đ/Đ, accents and case', function () {
    $owner = noteSearchOwner();
    $accented = noteSearchNote($owner, 'Đi học', '');
    $plain = noteSearchNote($owner, '', 'DI HOC sớm');

    expect(noteSearchIds($owner, 'DI HOC'))->toEqualCanonicalizing([$accented, $plain])
        ->and(noteSearchIds($owner, 'đi học'))->toEqualCanonicalizing([$accented, $plain])
        ->and(noteSearchIds($owner, 'ĐI HỌC'))->toEqualCanonicalizing([$accented, $plain]);
});

test('AC-1: decomposed and precomposed Vietnamese text match after NFC', function () {
    $owner = noteSearchOwner();
    // "học" written with o + combining dot below (U+0323) instead of U+1ECD.
    $decomposed = noteSearchNote($owner, "ho\u{0323}c", '');

    expect(noteSearchIds($owner, 'học'))->toBe([$decomposed])
        ->and(noteSearchIds($owner, "ho\u{0323}c"))->toBe([$decomposed])
        ->and(noteSearchIds($owner, 'hoc'))->toBe([$decomposed]);
});

test('AC-1: every token must match (AND) and as a whole token, never as a prefix or substring', function () {
    $owner = noteSearchOwner();
    $both = noteSearchNote($owner, 'Học', 'tiếng Anh');
    $onlyHoc = noteSearchNote($owner, 'Học', 'Toán');
    noteSearchNote($owner, 'học2', '');
    noteSearchNote($owner, 'họcsinh', '');
    noteSearchNote($owner, 'Tiếng', 'hochoc');

    expect(noteSearchIds($owner, 'hoc anh'))->toBe([$both])
        ->and(noteSearchIds($owner, 'hoc'))->toEqualCanonicalizing([$both, $onlyHoc])
        ->and(noteSearchIds($owner, 'hoc vat'))->toBe([])
        ->and(noteSearchIds($owner, 'ho'))->toBe([])
        ->and(noteSearchIds($owner, 'hocsinh'))->toHaveCount(1)
        ->and(noteSearchIds($owner, 'sinh'))->toBe([]);
});

test('AC-1: a challenge journal containing the words is never returned, only saved notes are', function () {
    $owner = noteSearchOwner();
    $challengeId = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $challengeId, 'owner_id' => $owner->id, 'name' => 'Học tiếng Anh', 'description' => 'Học tiếng Anh',
        'start_date' => '2026-11-01', 'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
    DB::table('challenge_daily_records')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $challengeId, 'local_date' => '2026-11-02', 'is_done' => true,
        'completion_version' => 1, 'journal' => 'Hôm nay học tiếng Anh', 'journal_version' => 1, 'row_version' => 1,
        'created_at' => now(), 'updated_at' => now(),
    ]);

    expect(noteSearchIds($owner, 'hoc tieng anh'))->toBe([]);

    $note = noteSearchNote($owner, '', 'Ghi chú học tiếng Anh');
    expect(noteSearchIds($owner, 'hoc tieng anh'))->toBe([$note]);
});

test('another owner\'s note is never returned', function () {
    $owner = noteSearchOwner();
    $other = noteSearchOwner(false);
    $mine = noteSearchNote($owner, 'Học tiếng Anh', '');
    noteSearchNote($other, 'Học tiếng Anh', 'Học tiếng Anh');

    expect(noteSearchIds($owner, 'hoc tieng anh'))->toBe([$mine])
        ->and(noteSearchIds($other, 'hoc'))->toHaveCount(1)->not->toContain($mine);
});

test('a result carries note ID, notebook ID and name, label, a plain-text snippet from the saved body and row_version', function () {
    $owner = noteSearchOwner();
    $notebookId = (string) Str::uuid();
    DB::table('notebooks')->insert([
        'id' => $notebookId, 'owner_id' => $owner->id, 'name' => 'Ngoại ngữ', 'is_default' => false,
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
    $body = "  <b>Học</b> tiếng Anh\r\n\n  mỗi\tsáng  ";
    $id = noteSearchNote($owner, '', $body, notebookId: $notebookId, rowVersion: 4);

    $results = app(SearchNotesQuery::class)->execute($owner->id, 'hoc');

    expect($results)->toBe([[
        'id' => $id,
        'notebook_id' => $notebookId,
        'notebook_name' => 'Ngoại ngữ',
        'label' => '<b>Học</b> tiếng Anh',
        'snippet' => '<b>Học</b> tiếng Anh mỗi sáng',
        'row_version' => 4,
    ]]);
});

test('a long body gives a snippet of at most 160 characters plus an ellipsis and an empty body an empty snippet', function () {
    $owner = noteSearchOwner();
    noteSearchNote($owner, 'Dài', 'học '.str_repeat('ạ', 300));
    noteSearchNote($owner, 'Học', '');

    $results = app(SearchNotesQuery::class)->execute($owner->id, 'hoc');
    $snippets = array_column($results, 'snippet', 'label');

    expect(mb_strlen($snippets['Dài']))->toBe(161)
        ->and($snippets['Dài'])->toEndWith('…')->toStartWith('học ạạ')
        ->and($snippets['Học'])->toBe('');
});

test('an update is searchable with its new text and no longer with the old text', function () {
    $owner = noteSearchOwner();
    $id = $this->actingAs($owner)->postJson('/api/v1/notes', [
        'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'notebook_id' => noteSearchNotebook($owner),
        'title' => 'Học tiếng Anh', 'body' => '',
    ])->assertCreated()->json('note.id');

    expect(noteSearchIds($owner, 'anh'))->toBe([$id]);

    $this->actingAs($owner)->patchJson("/api/v1/notes/{$id}", [
        'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 1,
        'title' => 'Học tiếng Nhật', 'body' => '',
    ])->assertOk();

    expect(noteSearchIds($owner, 'anh'))->toBe([])
        ->and(noteSearchIds($owner, 'nhat'))->toBe([$id])
        ->and(app(SearchNotesQuery::class)->execute($owner->id, 'nhat')[0]['row_version'])->toBe(2);
});

test('ordering is rank, then updated_at descending, then id', function () {
    $owner = noteSearchOwner();
    $strong = noteSearchNote($owner, 'học học học', 'học học', '2026-11-01 10:00:00');
    $sameTimeHighId = noteSearchNote($owner, 'học', '', '2026-11-10 10:00:00', id: '00000000-0000-4000-8000-0000000000a2');
    $newer = noteSearchNote($owner, 'học', '', '2026-11-20 10:00:00');
    $sameTimeLowId = noteSearchNote($owner, 'học', '', '2026-11-10 10:00:00', id: '00000000-0000-4000-8000-0000000000a1');

    expect(noteSearchIds($owner, 'hoc'))->toBe([$strong, $newer, $sameTimeLowId, $sameTimeHighId]);
});

test('at most 50 results are returned', function () {
    $owner = noteSearchOwner();
    for ($i = 0; $i < 55; $i++) {
        noteSearchNote($owner, "học {$i}", '');
    }

    expect(noteSearchIds($owner, 'hoc'))->toHaveCount(SearchNotesQuery::MAX_RESULTS)
        ->and(SearchNotesQuery::MAX_RESULTS)->toBe(50);
});

test('a query without lexemes matches nothing', function () {
    $owner = noteSearchOwner();
    noteSearchNote($owner, 'Học', '!!!');

    expect(noteSearchIds($owner, '!!! ...'))->toBe([]);
});

test('the migration keeps existing notes searchable without a backfill step', function () {
    $owner = noteSearchOwner();
    $migration = require database_path('migrations/2026_11_28_010000_add_search_to_notes_table.php');

    $migration->down();
    expect(DB::selectOne("SELECT count(*) AS n FROM pg_indexes WHERE indexname = 'notes_search_vector_gin'")->n)->toBe(0);
    $existing = noteSearchNote($owner, 'Học tiếng Anh', 'trước khi có tìm kiếm');

    $migration->up();

    expect(noteSearchIds($owner, 'HOC TIENG ANH'))->toBe([$existing])
        ->and(noteSearchIds($owner, 'truoc'))->toBe([$existing])
        ->and(Schema::getColumnListing('notes'))->toEqualCanonicalizing([
            'id', 'owner_id', 'notebook_id', 'title', 'body', 'row_version', 'content_version', 'membership_version', 'created_at', 'updated_at',
        ]);
});

test('the normalization routine is immutable and used by both the index and the query', function () {
    $routine = DB::selectOne(
        'SELECT p.provolatile, p.proisstrict, n.nspname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE p.proname = ?',
        [SearchNotesQuery::NORMALIZER],
    );
    expect($routine)->not->toBeNull()
        ->and($routine->provolatile)->toBe('i')
        ->and($routine->nspname)->toBe('public');

    $normalized = DB::selectOne('SELECT public.noteflow_search_normalize_v1(?) AS value', ["Học TIẾNG Anh ĐI đường ho\u{0323}c"]);
    expect($normalized->value)->toBe('hoc tieng anh di duong hoc');

    $index = DB::selectOne("SELECT indexdef FROM pg_indexes WHERE tablename = 'notes' AND indexname = 'notes_search_vector_gin'");
    expect($index->indexdef)->toContain(SearchNotesQuery::NORMALIZER.'((title)::text)')
        ->and($index->indexdef)->toContain(SearchNotesQuery::NORMALIZER.'(body)')
        ->and($index->indexdef)->toContain("to_tsvector('simple'::regconfig");

    expect(SearchNotesQuery::TS_QUERY)->toBe("plainto_tsquery('simple'::regconfig, public.".SearchNotesQuery::NORMALIZER.'(?))')
        ->and(SearchNotesQuery::SEARCH_VECTOR)->toContain('public.'.SearchNotesQuery::NORMALIZER.'(notes.title)')
        ->and(SearchNotesQuery::SEARCH_VECTOR)->toContain('public.'.SearchNotesQuery::NORMALIZER.'(notes.body)');
});

test('the GIN index exists on the search vector and the search query uses it', function () {
    $index = DB::selectOne("SELECT indexdef FROM pg_indexes WHERE tablename = 'notes' AND indexname = 'notes_search_vector_gin'");
    expect($index)->not->toBeNull()
        ->and($index->indexdef)->toContain('USING gin (to_tsvector(');

    $owner = noteSearchOwner();
    noteSearchNote($owner, 'Học tiếng Anh', '');
    $statement = app(SearchNotesQuery::class)->matching($owner->id, 'hoc anh');
    expect($statement->toSql())->toContain('('.SearchNotesQuery::SEARCH_VECTOR.') @@ '.SearchNotesQuery::TS_QUERY);

    // The query's own match predicate is answerable from the GIN index; with
    // few rows the planner may still prefer the owner index for the full query.
    DB::statement('SET LOCAL enable_seqscan = off');
    $plan = implode("\n", array_map(
        fn (object $row): string => (string) $row->{'QUERY PLAN'},
        DB::select('EXPLAIN SELECT notes.id FROM notes WHERE ('.SearchNotesQuery::SEARCH_VECTOR.') @@ '.SearchNotesQuery::TS_QUERY, ['hoc anh']),
    ));

    expect($plan)->toContain('notes_search_vector_gin');
});

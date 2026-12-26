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

test('words next to punctuation are found by each part and by the whole text', function (string $text, array $parts) {
    $owner = noteSearchOwner();
    $byTitle = noteSearchNote($owner, $text, '');
    $byBody = noteSearchNote($owner, '', "Dòng đầu\n{$text}\ndòng cuối");
    noteSearchNote($owner, 'Không liên quan', 'Ghi chú khác');

    foreach ([...$parts, $text] as $query) {
        expect(noteSearchIds($owner, $query))->toEqualCanonicalizing([$byTitle, $byBody], "query: {$query}");
    }
})->with([
    'AC-1: slash' => ['Hiệp ước Anh/Pháp', ['pháp', 'PHAP', 'anh', 'anh pháp']],
    'AC-1: full stop without a space' => ['Đã xong.Tiếp theo', ['tiếp', 'xong', 'xong tiep']],
    'AC-1: date' => ['họp 24/12', ['24', '12', 'hop 24']],
    'AC-2: email address' => ['lan.nguyen@example.com', ['lan', 'nguyen', 'example', 'example.com', 'nguyen@example']],
    'AC-2: web address' => ['https://www.example.com/bai-viet/tim_kiem?trang=2#muc', ['example', 'example.com', 'viet', 'bai-viet', 'kiem', 'trang', 'muc']],
    'hyphenated word' => ['Covid-19', ['covid', '19']],
    'decimal point' => ['3.14', ['3', '14']],
]);

test('AC-3: a part of a word next to punctuation still does not match', function () {
    $owner = noteSearchOwner();
    noteSearchNote($owner, 'Hiệp ước Anh/Pháp', 'lan.nguyen@example.com họp 24/12');

    foreach (['pha', 'hap', 'nguy', 'exam', '2', 'anh/pha'] as $query) {
        expect(noteSearchIds($owner, $query))->toBe([], "query: {$query}");
    }
});

test('AC-4: a query of any ASCII punctuation only matches nothing', function () {
    $owner = noteSearchOwner();
    $punctuation = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';
    noteSearchNote($owner, 'Anh/Pháp', $punctuation);

    foreach ([$punctuation, ...str_split($punctuation), '/ . @'] as $query) {
        expect(noteSearchIds($owner, $query))->toBe([], "query: {$query}");
    }
});

test('the version 2 routine is version 1 with each of the 32 ASCII punctuation characters as a space', function () {
    $punctuation = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';
    expect(strlen($punctuation))->toBe(32);

    $row = DB::selectOne(
        'SELECT public.noteflow_search_normalize_v2(?) AS punctuation, public.noteflow_search_normalize_v2(?) AS words, public.noteflow_search_normalize_v2(?) AS plain, public.noteflow_search_normalize_v1(?) AS plain_v1',
        [$punctuation, 'Anh/PHÁP…Đi', "Học TIẾNG Anh 2026 ho\u{0323}c\n\tđường", "Học TIẾNG Anh 2026 ho\u{0323}c\n\tđường"],
    );

    expect($row->punctuation)->toBe(str_repeat(' ', 32))
        ->and($row->words)->toBe('anh phap   di')
        ->and($row->plain)->toBe($row->plain_v1);
});

test('AC-5: the version 2 migration runs up, down and up again with notes present and changes no note', function () {
    $owner = noteSearchOwner();
    $id = noteSearchNote($owner, 'Hiệp ước Anh/Pháp', 'họp 24/12');
    $before = DB::table('notes')->get()->toArray();
    $indexes = fn (): array => DB::table('pg_indexes')->where('tablename', 'notes')
        ->where('indexname', 'like', 'notes_search_vector%')->pluck('indexname')->all();
    $routines = fn (): array => DB::table('pg_proc')->where('proname', 'like', 'noteflow_search_normalize%')
        ->orderBy('proname')->pluck('proname')->all();
    $migration = require database_path('migrations/2026_12_25_010000_add_search_normalizer_v2.php');

    expect($indexes())->toBe(['notes_search_vector_v2_gin']);

    $migration->down();
    expect($indexes())->toBe(['notes_search_vector_gin'])
        ->and($routines())->toBe(['noteflow_search_normalize_v1'])
        ->and(DB::table('notes')->get()->toArray())->toEqual($before);
    $restored = DB::selectOne("SELECT indexdef FROM pg_indexes WHERE indexname = 'notes_search_vector_gin'");
    expect($restored->indexdef)->toContain('noteflow_search_normalize_v1((title)::text)')
        ->and($restored->indexdef)->toContain('noteflow_search_normalize_v1(body)');
    $between = noteSearchNote($owner, 'Đức/Pháp', '');

    $migration->up();
    expect($indexes())->toBe(['notes_search_vector_v2_gin'])
        ->and($routines())->toBe(['noteflow_search_normalize_v1', 'noteflow_search_normalize_v2'])
        ->and(DB::table('notes')->where('id', $id)->get()->toArray())->toEqual($before)
        ->and(noteSearchIds($owner, 'phap'))->toEqualCanonicalizing([$id, $between]);
});

test('AC-5: with 5,000 notes the search uses the index and stays within the one-second target', function () {
    $owner = noteSearchOwner();
    DB::insert(
        "INSERT INTO notes (id, owner_id, notebook_id, title, body, row_version, created_at, updated_at)
         SELECT gen_random_uuid(), ?, ?, 'Ghi chú ' || n, 'Việc cần làm/đã làm trong ngày ' || n || CASE WHEN n % 1000 = 0 THEN ' Anh/Pháp' ELSE '' END, 1, now(), now()
         FROM generate_series(1, 5000) AS n",
        [$owner->id, noteSearchNotebook($owner)],
    );
    DB::statement('ANALYZE notes');

    // The complete search statement, with no planner setting changed.
    $statement = app(SearchNotesQuery::class)->matching($owner->id, 'phap');
    $plan = implode("\n", array_map(
        fn (object $row): string => (string) $row->{'QUERY PLAN'},
        DB::select('EXPLAIN '.$statement->toSql(), $statement->getBindings()),
    ));
    expect($plan)->toContain('notes_search_vector_v2_gin');

    foreach (['phap' => 5, 'ghi chu' => SearchNotesQuery::MAX_RESULTS] as $query => $count) {
        $start = hrtime(true);
        $ids = noteSearchIds($owner, $query);
        $milliseconds = (hrtime(true) - $start) / 1_000_000;

        expect($ids)->toHaveCount($count)
            ->and($milliseconds)->toBeLessThan(1000);
    }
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

    $index = DB::selectOne("SELECT indexdef FROM pg_indexes WHERE tablename = 'notes' AND indexname = 'notes_search_vector_v2_gin'");
    expect($index)->not->toBeNull()
        ->and($index->indexdef)->toContain(SearchNotesQuery::NORMALIZER.'((title)::text)')
        ->and($index->indexdef)->toContain(SearchNotesQuery::NORMALIZER.'(body)')
        ->and($index->indexdef)->toContain("to_tsvector('simple'::regconfig");

    expect(SearchNotesQuery::TS_QUERY)->toBe("plainto_tsquery('simple'::regconfig, public.".SearchNotesQuery::NORMALIZER.'(?))')
        ->and(SearchNotesQuery::SEARCH_VECTOR)->toContain('public.'.SearchNotesQuery::NORMALIZER.'(notes.title)')
        ->and(SearchNotesQuery::SEARCH_VECTOR)->toContain('public.'.SearchNotesQuery::NORMALIZER.'(notes.body)');
});

test('the GIN index exists on the search vector and the search query uses it', function () {
    $index = DB::selectOne("SELECT indexdef FROM pg_indexes WHERE tablename = 'notes' AND indexname = 'notes_search_vector_v2_gin'");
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

    expect($plan)->toContain('notes_search_vector_v2_gin');
});

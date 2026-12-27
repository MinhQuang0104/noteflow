<?php

use App\Models\User;
use App\Modules\Notes\Application\DefaultNotebookProvisioner;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

function noteSearchApiOwner(): User
{
    $owner = User::factory()->owner()->create();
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

function noteSearchApiNote(User $owner, string $title, string $body): string
{
    return test()->actingAs($owner)->postJson('/api/v1/notes', [
        'command_id' => (string) Str::uuid(),
        'data_epoch' => 1,
        'notebook_id' => (string) DB::table('notebooks')->where('owner_id', $owner->id)->value('id'),
        'title' => $title,
        'body' => $body,
    ])->assertCreated()->json('note.id');
}

test('a guest is unauthenticated and a non-owner is forbidden', function () {
    $this->getJson('/api/v1/notes/search?q=hoc')->assertUnauthorized();

    $user = User::factory()->create(['is_owner' => false]);
    $this->actingAs($user)->getJson('/api/v1/notes/search?q=hoc')->assertForbidden();
});

test('AC-1: the owner finds a saved note with an accent and case-insensitive query, with private no-store caching', function () {
    $owner = noteSearchApiOwner();
    $id = noteSearchApiNote($owner, 'Học tiếng Anh', "Ôn tập\n<script>x</script>");

    $response = $this->actingAs($owner)->getJson('/api/v1/notes/search?q='.rawurlencode('  HOC TIENG ANH  '));

    $response->assertOk()
        ->assertHeader('Cache-Control', 'no-store, private')
        ->assertExactJson(['results' => [[
            'id' => $id,
            'notebook_id' => (string) DB::table('notebooks')->where('owner_id', $owner->id)->value('id'),
            'notebook_name' => 'Ghi chú nhanh',
            'label' => 'Học tiếng Anh',
            'snippet' => 'Ôn tập <script>x</script>',
            'row_version' => 1,
        ]]]);
});

test('a query without a match returns an empty list', function () {
    $owner = noteSearchApiOwner();
    noteSearchApiNote($owner, 'Học', '');

    $this->actingAs($owner)->getJson('/api/v1/notes/search?q=toan')
        ->assertOk()->assertExactJson(['results' => []]);
});

test('AC-1, AC-2: the owner finds a word next to a slash and a part of an email address', function () {
    $owner = noteSearchApiOwner();
    $id = noteSearchApiNote($owner, 'Hiệp ước Anh/Pháp', 'lan.nguyen@example.com');

    foreach (['pháp', 'Anh/Pháp', 'nguyen', 'lan.nguyen@example.com'] as $query) {
        $this->actingAs($owner)->getJson('/api/v1/notes/search?q='.rawurlencode($query))
            ->assertOk()->assertJsonCount(1, 'results')->assertJsonPath('results.0.id', $id);
    }
});

test('AC-4: a query of punctuation only returns an empty list, not an error', function (string $query) {
    $owner = noteSearchApiOwner();
    noteSearchApiNote($owner, 'Anh/Pháp', '... !!!');

    $this->actingAs($owner)->getJson('/api/v1/notes/search?q='.rawurlencode($query))
        ->assertOk()->assertExactJson(['results' => []]);
})->with([
    'slash' => ['/'],
    'mixed' => ['!?. @ #%&'],
    'quotes and backslash' => ['\'"\\'],
]);

test('a missing, blank or whitespace-only query is a 422 validation error', function (string $query) {
    $owner = noteSearchApiOwner();

    $this->actingAs($owner)->getJson('/api/v1/notes/search'.$query)
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['q'])
        ->assertJsonPath('message', 'Validation failed');
})->with([
    'missing' => [''],
    'empty' => ['?q='],
    'spaces' => ['?q=%20%20%20'],
    'tabs and line breaks' => ['?q=%09%0A%0D'],
    'no-break spaces' => ['?q=%C2%A0%E3%80%80'],
]);

test('a query of 200 characters is accepted and one of 201 characters is a 422', function () {
    $owner = noteSearchApiOwner();
    $long = str_repeat('ạ', 200);
    $id = noteSearchApiNote($owner, $long, '');

    $this->actingAs($owner)->getJson('/api/v1/notes/search?q='.rawurlencode($long))
        ->assertOk()->assertJsonPath('results.0.id', $id);
    $this->actingAs($owner)->getJson('/api/v1/notes/search?q='.rawurlencode(' '.$long.' '))
        ->assertOk()->assertJsonPath('results.0.id', $id);

    $this->actingAs($owner)->getJson('/api/v1/notes/search?q='.rawurlencode($long.'a'))
        ->assertUnprocessable()->assertJsonValidationErrors(['q']);
});

test('an unknown query parameter is a 422 naming that parameter', function () {
    $owner = noteSearchApiOwner();

    $this->actingAs($owner)->getJson('/api/v1/notes/search?q=hoc&limit=5')
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['limit'])
        ->assertJsonMissingValidationErrors(['q']);
    $this->actingAs($owner)->getJson('/api/v1/notes/search?query=hoc')
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['query', 'q']);
});

test('a non-string, null-character or invalid UTF-8 query is a 422, never a server error', function (string $query) {
    $owner = noteSearchApiOwner();

    $this->actingAs($owner)->getJson('/api/v1/notes/search'.$query)
        ->assertUnprocessable()->assertJsonValidationErrors(['q']);
})->with([
    'array' => ['?q[]=hoc'],
    'null character' => ['?q=ho%00c'],
    'invalid UTF-8' => ['?q=%FF%FE'],
]);

test('search reads only and leaves the account revision and notes unchanged', function () {
    $owner = noteSearchApiOwner();
    noteSearchApiNote($owner, 'Học', '');
    $revision = DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision');
    $notes = DB::table('notes')->orderBy('id')->get(['id', 'row_version', 'updated_at'])->toArray();

    $this->actingAs($owner)->getJson('/api/v1/notes/search?q=hoc')->assertOk();

    expect(DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe($revision)
        ->and(DB::table('notes')->orderBy('id')->get(['id', 'row_version', 'updated_at'])->toArray())->toEqual($notes)
        ->and(DB::table('mutation_commands')->where('command_type', 'like', '%search%')->count())->toBe(0);
});

<?php

use App\Models\User;
use App\Modules\Notes\Application\DefaultNotebookProvisioner;
use GuzzleHttp\Psr7\Response;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use League\OpenAPIValidation\PSR7\Exception\ValidationFailed;
use League\OpenAPIValidation\Schema\Exception\SchemaMismatch;
use Tests\Contract\OpenApiResponseValidator;

uses(RefreshDatabase::class);

function noteContractValidator(): OpenApiResponseValidator
{
    return new OpenApiResponseValidator(dirname(__DIR__, 3).'/contracts/openapi.yaml');
}

function assertNoteContract(string $method, string $path, TestResponse $response, int $status): void
{
    $response->assertStatus($status);
    noteContractValidator()->validate($method, $path, new Response(
        $response->getStatusCode(),
        $response->headers->all(),
        $response->getContent(),
    ));
    noteContractValidator()->validateRequestBehind($method, $path, $response);
}

function noteContractOwner(): User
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

/**
 * @param  array<string, mixed>  $overrides
 * @return array<string, mixed>
 */
function noteContractCommand(array $overrides = []): array
{
    return ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, ...$overrides];
}

const NOTE_LIST_PATH = '/api/v1/notebooks/{id}/notes';
const NOTE_CREATE_PATH = '/api/v1/notes';
const NOTE_ITEM_PATH = '/api/v1/notes/{id}';
const NOTE_SEARCH_PATH = '/api/v1/notes/search';
const NOTE_MOVE_PATH = '/api/v1/notes/{id}/move';

test('Story 7.15 AC-1: every note write route and its schema refuse text in an integer field', function () {
    $owner = noteContractOwner();
    $notebookId = (string) DB::table('notebooks')->where('owner_id', $owner->id)->value('id');
    $create = ['notebook_id' => $notebookId, 'title' => 'X', 'body' => ''];
    $id = $this->actingAs($owner)->postJson('/api/v1/notes', noteContractCommand($create))->json('note.id');

    foreach ([
        ['POST', NOTE_CREATE_PATH, '/api/v1/notes', $create, ['data_epoch']],
        ['PATCH', NOTE_ITEM_PATH, "/api/v1/notes/{$id}", ['base_version' => 1, 'title' => 'Y', 'body' => ''], ['data_epoch', 'base_version']],
        ['POST', NOTE_MOVE_PATH, "/api/v1/notes/{$id}/move", ['base_membership_version' => 1, 'notebook_id' => $notebookId], ['data_epoch', 'base_membership_version']],
        ['DELETE', NOTE_ITEM_PATH, "/api/v1/notes/{$id}", ['base_content_version' => 1, 'base_membership_version' => 1], ['data_epoch', 'base_content_version', 'base_membership_version']],
    ] as [$method, $path, $url, $body, $fields]) {
        noteContractValidator()->validateRequestBody($method, $path, json_encode(noteContractCommand($body), JSON_THROW_ON_ERROR));
        foreach ($fields as $field) {
            $bad = noteContractCommand([...$body, $field => '1']);
            assertNoteContract($method, $path, $this->actingAs($owner)->json($method, $url, $bad), 422);
            expect(fn () => noteContractValidator()->validateRequestBody($method, $path, json_encode($bad, JSON_THROW_ON_ERROR)))->toThrow(SchemaMismatch::class);
        }
    }
});

test('search success responses, with and without results, satisfy the OpenAPI contract', function () {
    $owner = noteContractOwner();
    $notebookId = (string) DB::table('notebooks')->where('owner_id', $owner->id)->value('id');
    $this->actingAs($owner)->postJson('/api/v1/notes', noteContractCommand([
        'notebook_id' => $notebookId, 'title' => '', 'body' => "Học tiếng Anh\n".str_repeat('dài ', 100),
    ]))->assertCreated();

    $found = $this->actingAs($owner)->getJson('/api/v1/notes/search?q=HOC+TIENG+ANH');
    assertNoteContract('GET', NOTE_SEARCH_PATH, $found, 200);
    expect($found->json('results'))->toHaveCount(1)
        ->and($found->json('results.0.label'))->toBe('Học tiếng Anh')
        ->and(mb_strlen($found->json('results.0.snippet')))->toBe(161);

    $none = $this->actingAs($owner)->getJson('/api/v1/notes/search?q=toan');
    assertNoteContract('GET', NOTE_SEARCH_PATH, $none, 200);
    expect($none->json('results'))->toBe([]);
});

test('search authentication and validation branches satisfy the OpenAPI contract', function () {
    $owner = noteContractOwner();
    $other = User::factory()->create(['is_owner' => false]);

    assertNoteContract('GET', NOTE_SEARCH_PATH, $this->getJson('/api/v1/notes/search?q=hoc'), 401);
    assertNoteContract('GET', NOTE_SEARCH_PATH, $this->actingAs($other)->getJson('/api/v1/notes/search?q=hoc'), 403);
    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');

    foreach ([
        '',
        '?q=',
        '?q=%20%20',
        '?q='.str_repeat('a', 201),
        '?q=hoc&limit=5',
        '?q[]=hoc',
    ] as $query) {
        assertNoteContract('GET', NOTE_SEARCH_PATH, $this->actingAs($owner)->getJson('/api/v1/notes/search'.$query), 422);
    }
    assertNoteContract('GET', NOTE_SEARCH_PATH, $this->actingAs($owner)->getJson('/api/v1/notes/search?q='.str_repeat('a', 200)), 200);
});

test('the search contract rejects a result with a missing or unknown key and more than 50 results', function () {
    $validator = noteContractValidator();
    $json = ['Content-Type' => 'application/json', 'Cache-Control' => 'private, no-store'];
    $result = [
        'id' => (string) Str::uuid(), 'notebook_id' => (string) Str::uuid(), 'notebook_name' => 'Ghi chú nhanh',
        'label' => 'Học', 'snippet' => '', 'row_version' => 1,
    ];
    $validator->validate('GET', NOTE_SEARCH_PATH, new Response(200, $json, json_encode(['results' => [$result]], JSON_THROW_ON_ERROR)));

    $withoutSnippet = $result;
    unset($withoutSnippet['snippet']);
    foreach ([
        ['results' => [$withoutSnippet]],
        ['results' => [[...$result, 'body' => 'x']]],
        ['results' => [[...$result, 'label' => '']]],
        ['results' => [[...$result, 'row_version' => 0]]],
        ['results' => array_fill(0, 51, $result)],
        ['results' => [$result], 'total' => 1],
    ] as $payload) {
        expect(fn () => $validator->validate('GET', NOTE_SEARCH_PATH, new Response(200, $json, json_encode($payload, JSON_THROW_ON_ERROR))))
            ->toThrow(ValidationFailed::class);
    }
});

test('list, create and update success responses carry the label and satisfy the OpenAPI contract', function () {
    $owner = noteContractOwner();
    $notebookId = (string) DB::table('notebooks')->where('owner_id', $owner->id)->value('id');

    $created = $this->actingAs($owner)->postJson('/api/v1/notes', noteContractCommand([
        'notebook_id' => $notebookId, 'title' => '', 'body' => "\nDòng đầu\r\nDòng hai",
    ]));
    assertNoteContract('POST', NOTE_CREATE_PATH, $created, 201);
    expect($created->json('note.label'))->toBe('Dòng đầu');
    $id = $created->json('note.id');

    $list = $this->actingAs($owner)->getJson("/api/v1/notebooks/{$notebookId}/notes");
    assertNoteContract('GET', NOTE_LIST_PATH, $list, 200);
    expect($list->json('notes.0.label'))->toBe('Dòng đầu');

    $updated = $this->actingAs($owner)->patchJson("/api/v1/notes/{$id}", noteContractCommand([
        'base_version' => 1, 'title' => '', 'body' => '',
    ]));
    assertNoteContract('PATCH', NOTE_ITEM_PATH, $updated, 200);
    expect($updated->json('note.label'))->toBe('Không tiêu đề');
});

test('authentication, not-found and validation branches satisfy the OpenAPI contract', function () {
    $owner = noteContractOwner();
    $other = User::factory()->create(['is_owner' => false]);
    $notebookId = (string) DB::table('notebooks')->where('owner_id', $owner->id)->value('id');
    $id = $this->actingAs($owner)->postJson('/api/v1/notes', noteContractCommand(['notebook_id' => $notebookId, 'title' => 'X', 'body' => '']))->json('note.id');
    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');
    $create = noteContractCommand(['notebook_id' => $notebookId, 'title' => 'X', 'body' => '']);
    $update = noteContractCommand(['base_version' => 1, 'title' => 'Y', 'body' => '']);

    assertNoteContract('GET', NOTE_LIST_PATH, $this->getJson("/api/v1/notebooks/{$notebookId}/notes"), 401);
    assertNoteContract('POST', NOTE_CREATE_PATH, $this->postJson('/api/v1/notes', $create), 401);
    assertNoteContract('PATCH', NOTE_ITEM_PATH, $this->patchJson("/api/v1/notes/{$id}", $update), 401);

    assertNoteContract('GET', NOTE_LIST_PATH, $this->actingAs($other)->getJson("/api/v1/notebooks/{$notebookId}/notes"), 403);
    assertNoteContract('POST', NOTE_CREATE_PATH, $this->actingAs($other)->postJson('/api/v1/notes', $create), 403);
    assertNoteContract('PATCH', NOTE_ITEM_PATH, $this->actingAs($other)->patchJson("/api/v1/notes/{$id}", $update), 403);
    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');

    assertNoteContract('GET', NOTE_LIST_PATH, $this->actingAs($owner)->getJson('/api/v1/notebooks/'.Str::uuid().'/notes'), 404);
    assertNoteContract('POST', NOTE_CREATE_PATH, $this->actingAs($owner)->postJson('/api/v1/notes', [...$create, 'notebook_id' => (string) Str::uuid()]), 404);
    assertNoteContract('PATCH', NOTE_ITEM_PATH, $this->actingAs($owner)->patchJson('/api/v1/notes/'.Str::uuid(), $update), 404);

    assertNoteContract('POST', NOTE_CREATE_PATH, $this->actingAs($owner)->postJson('/api/v1/notes', [...$create, 'title' => str_repeat('a', 256)]), 422);
    assertNoteContract('POST', NOTE_CREATE_PATH, $this->actingAs($owner)->postJson('/api/v1/notes', [...$create, 'label' => 'X']), 422);
    assertNoteContract('POST', NOTE_CREATE_PATH, $this->actingAs($owner)->postJson('/api/v1/notes', [...$create, 'title' => ' ', 'body' => '']), 422);
    assertNoteContract('PATCH', NOTE_ITEM_PATH, $this->actingAs($owner)->patchJson("/api/v1/notes/{$id}", [...$update, 'body' => str_repeat('a', 100001)]), 422);
    assertNoteContract('PATCH', NOTE_ITEM_PATH, $this->actingAs($owner)->patchJson("/api/v1/notes/{$id}", noteContractCommand(['title' => 'X', 'body' => ''])), 422);
});

test('every note problem code satisfies the OpenAPI contract', function () {
    $owner = noteContractOwner();
    $notebookId = (string) DB::table('notebooks')->where('owner_id', $owner->id)->value('id');
    $commandId = (string) Str::uuid();
    $id = $this->actingAs($owner)->postJson('/api/v1/notes', noteContractCommand([
        'command_id' => $commandId, 'notebook_id' => $notebookId, 'title' => 'Gốc', 'body' => '',
    ]))->json('note.id');

    $empty = $this->actingAs($owner)->postJson('/api/v1/notes', noteContractCommand(['notebook_id' => $notebookId, 'title' => '', 'body' => ' ']));
    assertNoteContract('POST', NOTE_CREATE_PATH, $empty, 422);
    expect($empty->json('code'))->toBe('note_empty');

    assertNoteContract('POST', NOTE_CREATE_PATH, $this->actingAs($owner)->postJson('/api/v1/notes', noteContractCommand([
        'command_id' => $commandId, 'notebook_id' => $notebookId, 'title' => 'Khác', 'body' => '',
    ])), 409);
    assertNoteContract('PATCH', NOTE_ITEM_PATH, $this->actingAs($owner)->patchJson("/api/v1/notes/{$id}", noteContractCommand([
        'command_id' => $commandId, 'base_version' => 1, 'title' => 'Lỗi', 'body' => '',
    ])), 409);
    $conflict = $this->actingAs($owner)->patchJson("/api/v1/notes/{$id}", noteContractCommand(['base_version' => 5, 'title' => 'Cũ', 'body' => '']));
    assertNoteContract('PATCH', NOTE_ITEM_PATH, $conflict, 409);
    expect($conflict->json('current_snapshot.label'))->toBe('Gốc');

    DB::table('account_states')->where('owner_id', $owner->id)->update(['data_epoch' => 2]);
    assertNoteContract('POST', NOTE_CREATE_PATH, $this->actingAs($owner)->postJson('/api/v1/notes', noteContractCommand([
        'notebook_id' => $notebookId, 'title' => 'Cũ', 'body' => '',
    ])), 409);
    assertNoteContract('PATCH', NOTE_ITEM_PATH, $this->actingAs($owner)->patchJson("/api/v1/notes/{$id}", noteContractCommand([
        'base_version' => 1, 'title' => 'Cũ', 'body' => '',
    ])), 409);

    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);
    assertNoteContract('POST', NOTE_CREATE_PATH, $this->actingAs($owner)->postJson('/api/v1/notes', noteContractCommand([
        'data_epoch' => 2, 'notebook_id' => $notebookId, 'title' => 'Khóa', 'body' => '',
    ])), 423);
    assertNoteContract('PATCH', NOTE_ITEM_PATH, $this->actingAs($owner)->patchJson("/api/v1/notes/{$id}", noteContractCommand([
        'data_epoch' => 2, 'base_version' => 1, 'title' => 'Khóa', 'body' => '',
    ])), 423);
});

test('the contract rejects a note without a label, with an unknown key or an unknown problem code', function () {
    $validator = noteContractValidator();
    $json = ['Content-Type' => 'application/json', 'Cache-Control' => 'private, no-store'];
    $problem = ['Content-Type' => 'application/problem+json', 'Cache-Control' => 'private, no-store'];
    $note = [
        'id' => (string) Str::uuid(), 'notebook_id' => (string) Str::uuid(), 'title' => '', 'body' => 'x',
        'label' => 'x', 'row_version' => 1, 'content_version' => 1, 'membership_version' => 1,
        'created_at' => '2026-11-14T10:00:00+00:00', 'updated_at' => '2026-11-14T10:00:00+00:00',
    ];
    $validator->validate('GET', NOTE_LIST_PATH, new Response(200, $json, json_encode(['notes' => [$note]], JSON_THROW_ON_ERROR)));

    $withoutLabel = $note;
    unset($withoutLabel['label']);
    $withoutContentVersion = $note;
    unset($withoutContentVersion['content_version']);
    $withoutMembershipVersion = $note;
    unset($withoutMembershipVersion['membership_version']);
    foreach ([
        ['notes' => [$withoutLabel]],
        ['notes' => [$withoutContentVersion]],
        ['notes' => [$withoutMembershipVersion]],
        ['notes' => [[...$note, 'content_version' => 0]]],
        ['notes' => [[...$note, 'membership_version' => 0]]],
        ['notes' => [[...$note, 'label' => '']]],
        ['notes' => [[...$note, 'excerpt' => 'x']]],
        ['notes' => [[...$note, 'deleted_at' => null]]],
    ] as $payload) {
        expect(fn () => $validator->validate('GET', NOTE_LIST_PATH, new Response(200, $json, json_encode($payload, JSON_THROW_ON_ERROR))))
            ->toThrow(ValidationFailed::class);
    }

    expect(fn () => $validator->validate('POST', NOTE_CREATE_PATH, new Response(422, $problem, json_encode([
        'message' => 'Rỗng', 'code' => 'note_blank',
    ], JSON_THROW_ON_ERROR))))->toThrow(ValidationFailed::class);
    expect(fn () => $validator->validate('PATCH', NOTE_ITEM_PATH, new Response(409, $problem, json_encode([
        'message' => 'Xung đột', 'code' => 'version_conflict', 'resource_id' => $note['id'], 'current_version' => 1,
        'current_snapshot' => $withoutLabel,
    ], JSON_THROW_ON_ERROR))))->toThrow(ValidationFailed::class);
    expect(fn () => $validator->validate('POST', NOTE_MOVE_PATH, new Response(409, $problem, json_encode([
        'message' => 'Xung đột', 'code' => 'version_conflict', 'resource_id' => $note['id'], 'current_version' => 1,
        'current_snapshot' => $withoutMembershipVersion,
    ], JSON_THROW_ON_ERROR))))->toThrow(ValidationFailed::class);

    $deletion = ['deleted_note_id' => $note['id'], 'notebook_id' => $note['notebook_id'], 'account_revision' => 2, 'data_epoch' => 1];
    $validator->validate('DELETE', NOTE_ITEM_PATH, new Response(200, $json, json_encode($deletion, JSON_THROW_ON_ERROR)));
    $withoutNotebook = $deletion;
    unset($withoutNotebook['notebook_id']);
    foreach ([$withoutNotebook, [...$deletion, 'trashed' => true], [...$deletion, 'note' => $note]] as $payload) {
        expect(fn () => $validator->validate('DELETE', NOTE_ITEM_PATH, new Response(200, $json, json_encode($payload, JSON_THROW_ON_ERROR))))
            ->toThrow(ValidationFailed::class);
    }
});

test('move and delete success responses carry the component versions and satisfy the OpenAPI contract', function () {
    $owner = noteContractOwner();
    $sourceId = (string) DB::table('notebooks')->where('owner_id', $owner->id)->value('id');
    $targetId = $this->actingAs($owner)->postJson('/api/v1/notebooks', noteContractCommand(['name' => 'Đích']))->json('notebook.id');
    $id = $this->actingAs($owner)->postJson('/api/v1/notes', noteContractCommand([
        'notebook_id' => $sourceId, 'title' => 'Chuyển', 'body' => '',
    ]))->json('note.id');

    $moved = $this->actingAs($owner)->postJson("/api/v1/notes/{$id}/move", noteContractCommand([
        'base_membership_version' => 1, 'notebook_id' => $targetId,
    ]));
    assertNoteContract('POST', NOTE_MOVE_PATH, $moved, 200);
    expect($moved->json('note.membership_version'))->toBe(2)
        ->and($moved->json('note.content_version'))->toBe(1);

    $same = $this->actingAs($owner)->postJson("/api/v1/notes/{$id}/move", noteContractCommand([
        'base_membership_version' => 2, 'notebook_id' => $targetId,
    ]));
    assertNoteContract('POST', NOTE_MOVE_PATH, $same, 200);

    $list = $this->actingAs($owner)->getJson("/api/v1/notebooks/{$targetId}/notes");
    assertNoteContract('GET', NOTE_LIST_PATH, $list, 200);
    expect($list->json('notes.0.membership_version'))->toBe(2);

    $deleted = $this->actingAs($owner)->deleteJson("/api/v1/notes/{$id}", noteContractCommand([
        'base_content_version' => 1, 'base_membership_version' => 2,
    ]));
    assertNoteContract('DELETE', NOTE_ITEM_PATH, $deleted, 200);
    expect($deleted->json('deleted_note_id'))->toBe($id)
        ->and($deleted->json('notebook_id'))->toBe($targetId);
});

test('move and delete authentication, not-found and validation branches satisfy the OpenAPI contract', function () {
    $owner = noteContractOwner();
    $other = User::factory()->create(['is_owner' => false]);
    $notebookId = (string) DB::table('notebooks')->where('owner_id', $owner->id)->value('id');
    $id = $this->actingAs($owner)->postJson('/api/v1/notes', noteContractCommand(['notebook_id' => $notebookId, 'title' => 'X', 'body' => '']))->json('note.id');
    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');
    $move = noteContractCommand(['base_membership_version' => 1, 'notebook_id' => $notebookId]);
    $delete = noteContractCommand(['base_content_version' => 1, 'base_membership_version' => 1]);

    assertNoteContract('POST', NOTE_MOVE_PATH, $this->postJson("/api/v1/notes/{$id}/move", $move), 401);
    assertNoteContract('DELETE', NOTE_ITEM_PATH, $this->deleteJson("/api/v1/notes/{$id}", $delete), 401);

    assertNoteContract('POST', NOTE_MOVE_PATH, $this->actingAs($other)->postJson("/api/v1/notes/{$id}/move", $move), 403);
    assertNoteContract('DELETE', NOTE_ITEM_PATH, $this->actingAs($other)->deleteJson("/api/v1/notes/{$id}", $delete), 403);
    $this->actingAsGuest('web');
    $this->actingAsGuest('sanctum');

    assertNoteContract('POST', NOTE_MOVE_PATH, $this->actingAs($owner)->postJson('/api/v1/notes/'.Str::uuid().'/move', $move), 404);
    assertNoteContract('POST', NOTE_MOVE_PATH, $this->actingAs($owner)->postJson("/api/v1/notes/{$id}/move", [...$move, 'notebook_id' => (string) Str::uuid()]), 404);
    assertNoteContract('DELETE', NOTE_ITEM_PATH, $this->actingAs($owner)->deleteJson('/api/v1/notes/'.Str::uuid(), $delete), 404);

    assertNoteContract('POST', NOTE_MOVE_PATH, $this->actingAs($owner)->postJson("/api/v1/notes/{$id}/move", [...$move, 'base_membership_version' => -1]), 422);
    assertNoteContract('POST', NOTE_MOVE_PATH, $this->actingAs($owner)->postJson("/api/v1/notes/{$id}/move", [...$move, 'title' => 'X']), 422);
    assertNoteContract('DELETE', NOTE_ITEM_PATH, $this->actingAs($owner)->deleteJson("/api/v1/notes/{$id}", [...$delete, 'base_content_version' => 0]), 422);
    assertNoteContract('DELETE', NOTE_ITEM_PATH, $this->actingAs($owner)->deleteJson("/api/v1/notes/{$id}", noteContractCommand(['base_content_version' => 1])), 422);
});

test('every move and delete problem code satisfies the OpenAPI contract', function () {
    $owner = noteContractOwner();
    $sourceId = (string) DB::table('notebooks')->where('owner_id', $owner->id)->value('id');
    $targetId = $this->actingAs($owner)->postJson('/api/v1/notebooks', noteContractCommand(['name' => 'Đích']))->json('notebook.id');
    $id = $this->actingAs($owner)->postJson('/api/v1/notes', noteContractCommand([
        'notebook_id' => $sourceId, 'title' => 'Gốc', 'body' => '',
    ]))->json('note.id');
    $commandId = (string) Str::uuid();

    $this->actingAs($owner)->postJson("/api/v1/notes/{$id}/move", noteContractCommand([
        'command_id' => $commandId, 'base_membership_version' => 1, 'notebook_id' => $targetId,
    ]))->assertOk();
    assertNoteContract('POST', NOTE_MOVE_PATH, $this->actingAs($owner)->postJson("/api/v1/notes/{$id}/move", noteContractCommand([
        'command_id' => $commandId, 'base_membership_version' => 1, 'notebook_id' => $sourceId,
    ])), 409);
    assertNoteContract('DELETE', NOTE_ITEM_PATH, $this->actingAs($owner)->deleteJson("/api/v1/notes/{$id}", noteContractCommand([
        'command_id' => $commandId, 'base_content_version' => 1, 'base_membership_version' => 2,
    ])), 409);

    $staleMove = $this->actingAs($owner)->postJson("/api/v1/notes/{$id}/move", noteContractCommand([
        'base_membership_version' => 1, 'notebook_id' => $sourceId,
    ]));
    assertNoteContract('POST', NOTE_MOVE_PATH, $staleMove, 409);
    expect($staleMove->json('current_snapshot.membership_version'))->toBe(2);

    $staleDelete = $this->actingAs($owner)->deleteJson("/api/v1/notes/{$id}", noteContractCommand([
        'base_content_version' => 1, 'base_membership_version' => 1,
    ]));
    assertNoteContract('DELETE', NOTE_ITEM_PATH, $staleDelete, 409);
    expect($staleDelete->json('code'))->toBe('version_conflict');

    DB::table('account_states')->where('owner_id', $owner->id)->update(['data_epoch' => 2]);
    assertNoteContract('POST', NOTE_MOVE_PATH, $this->actingAs($owner)->postJson("/api/v1/notes/{$id}/move", noteContractCommand([
        'base_membership_version' => 2, 'notebook_id' => $sourceId,
    ])), 409);
    assertNoteContract('DELETE', NOTE_ITEM_PATH, $this->actingAs($owner)->deleteJson("/api/v1/notes/{$id}", noteContractCommand([
        'base_content_version' => 1, 'base_membership_version' => 2,
    ])), 409);

    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);
    assertNoteContract('POST', NOTE_MOVE_PATH, $this->actingAs($owner)->postJson("/api/v1/notes/{$id}/move", noteContractCommand([
        'data_epoch' => 2, 'base_membership_version' => 2, 'notebook_id' => $sourceId,
    ])), 423);
    assertNoteContract('DELETE', NOTE_ITEM_PATH, $this->actingAs($owner)->deleteJson("/api/v1/notes/{$id}", noteContractCommand([
        'data_epoch' => 2, 'base_content_version' => 1, 'base_membership_version' => 2,
    ])), 423);
});

<?php

use App\Models\User;
use App\Modules\Notes\Application\DefaultNotebookProvisioner;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

uses(RefreshDatabase::class);

function moveDeleteApiAccount(bool $isOwner = true): User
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

function moveDeleteApiDefaultId(User $owner): string
{
    return (string) DB::table('notebooks')->where('owner_id', $owner->id)->where('is_default', true)->value('id');
}

/**
 * @param  array<string, mixed>  $overrides
 * @return array<string, mixed>
 */
function moveDeleteApiCommand(array $overrides = []): array
{
    return ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, ...$overrides];
}

function moveDeleteApiRevision(User $owner): int
{
    return (int) DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision');
}

/**
 * @return array{0: User, 1: string, 2: string, 3: string}
 */
function moveDeleteApiFixture(TestCase $test): array
{
    $owner = moveDeleteApiAccount();
    $sourceId = moveDeleteApiDefaultId($owner);
    $targetId = $test->actingAs($owner)->postJson('/api/v1/notebooks', moveDeleteApiCommand(['name' => 'Công việc']))->json('notebook.id');
    $noteId = $test->actingAs($owner)->postJson('/api/v1/notes', moveDeleteApiCommand([
        'notebook_id' => $sourceId, 'title' => 'Họp', 'body' => "Dòng một\nDòng hai",
    ]))->json('note.id');

    return [$owner, $sourceId, $targetId, $noteId];
}

test('AC-1: POST move returns the moved note with its component versions and private no-store caching', function () {
    [$owner, $sourceId, $targetId, $noteId] = moveDeleteApiFixture($this);

    $moved = $this->actingAs($owner)->postJson("/api/v1/notes/{$noteId}/move", moveDeleteApiCommand([
        'base_membership_version' => 1, 'notebook_id' => strtoupper($targetId),
    ]));

    $moved->assertOk()
        ->assertJsonPath('note.id', $noteId)
        ->assertJsonPath('note.notebook_id', $targetId)
        ->assertJsonPath('note.title', 'Họp')
        ->assertJsonPath('note.body', "Dòng một\nDòng hai")
        ->assertJsonPath('note.content_version', 1)
        ->assertJsonPath('note.membership_version', 2)
        ->assertJsonPath('note.row_version', 2)
        ->assertJsonPath('account_revision', 3)
        ->assertJsonPath('data_epoch', 1);
    expect($moved->headers->get('cache-control'))->toContain('private')->toContain('no-store');

    $this->actingAs($owner)->getJson("/api/v1/notebooks/{$sourceId}/notes")->assertOk()->assertJsonCount(0, 'notes');
    $this->actingAs($owner)->getJson("/api/v1/notebooks/{$targetId}/notes")->assertOk()
        ->assertJsonCount(1, 'notes')
        ->assertJsonPath('notes.0.id', $noteId)
        ->assertJsonPath('notes.0.membership_version', 2);
});

test('AC-3: DELETE removes the note for good and an identical retry replays the acknowledgement', function () {
    [$owner, $sourceId, , $noteId] = moveDeleteApiFixture($this);
    $command = moveDeleteApiCommand(['base_content_version' => 1, 'base_membership_version' => 1]);

    $deleted = $this->actingAs($owner)->deleteJson("/api/v1/notes/{$noteId}", $command);

    $deleted->assertOk()->assertExactJson([
        'deleted_note_id' => $noteId,
        'notebook_id' => $sourceId,
        'account_revision' => 3,
        'data_epoch' => 1,
    ]);
    expect($deleted->headers->get('cache-control'))->toContain('private')->toContain('no-store')
        ->and(DB::table('notes')->where('id', $noteId)->exists())->toBeFalse();

    $this->actingAs($owner)->deleteJson("/api/v1/notes/{$noteId}", $command)->assertOk()->assertExactJson($deleted->json());
    $this->actingAs($owner)->deleteJson("/api/v1/notes/{$noteId}", moveDeleteApiCommand([
        'base_content_version' => 1, 'base_membership_version' => 1,
    ]))->assertNotFound();
    $this->actingAs($owner)->getJson("/api/v1/notebooks/{$sourceId}/notes")->assertOk()->assertJsonCount(0, 'notes');
    expect(moveDeleteApiRevision($owner))->toBe(3);
});

test('another owner\'s note or notebook, unknown ids and malformed ids are not found', function () {
    [$owner, , $targetId, $noteId] = moveDeleteApiFixture($this);
    $other = moveDeleteApiAccount(isOwner: false);
    $foreignNotebook = moveDeleteApiDefaultId($other);
    $foreignNote = (string) Str::uuid();
    DB::table('notes')->insert([
        'id' => $foreignNote, 'owner_id' => $other->id, 'notebook_id' => $foreignNotebook, 'title' => 'Riêng', 'body' => '',
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
    $move = fn (array $overrides = []) => moveDeleteApiCommand(['base_membership_version' => 1, 'notebook_id' => $targetId, ...$overrides]);
    $delete = moveDeleteApiCommand(['base_content_version' => 1, 'base_membership_version' => 1]);

    $this->actingAs($owner)->postJson("/api/v1/notes/{$foreignNote}/move", $move())->assertNotFound()->assertExactJson(['message' => 'Note not found']);
    $this->actingAs($owner)->postJson("/api/v1/notes/{$noteId}/move", $move(['notebook_id' => $foreignNotebook]))->assertNotFound()->assertExactJson(['message' => 'Notebook not found']);
    $this->actingAs($owner)->postJson("/api/v1/notes/{$noteId}/move", $move(['notebook_id' => (string) Str::uuid()]))->assertNotFound()->assertExactJson(['message' => 'Notebook not found']);
    $this->actingAs($owner)->postJson('/api/v1/notes/'.Str::uuid().'/move', $move())->assertNotFound();
    $this->actingAs($owner)->postJson('/api/v1/notes/not-a-uuid/move', $move())->assertNotFound();
    $this->actingAs($owner)->deleteJson("/api/v1/notes/{$foreignNote}", $delete)->assertNotFound()->assertExactJson(['message' => 'Note not found']);
    $this->actingAs($owner)->deleteJson('/api/v1/notes/'.Str::uuid(), $delete)->assertNotFound();
    $this->actingAs($owner)->deleteJson('/api/v1/notes/not-a-uuid', $delete)->assertNotFound();

    expect(DB::table('notes')->where('id', $foreignNote)->value('notebook_id'))->toBe($foreignNotebook)
        ->and(DB::table('notes')->where('id', $noteId)->value('notebook_id'))->not->toBe($targetId)
        ->and(moveDeleteApiRevision($owner))->toBe(2)
        ->and(moveDeleteApiRevision($other))->toBe(0);
});

test('unknown fields, missing, non-integer or non-positive versions and malformed ids return 422 without change', function () {
    [$owner, , $targetId, $noteId] = moveDeleteApiFixture($this);
    $move = moveDeleteApiCommand(['base_membership_version' => 1, 'notebook_id' => $targetId]);
    $delete = moveDeleteApiCommand(['base_content_version' => 1, 'base_membership_version' => 1]);

    foreach ([
        [[...$move, 'title' => 'X'], 'title'],
        [[...$move, 'membership_version' => 1], 'membership_version'],
        [array_diff_key($move, ['base_membership_version' => true]), 'base_membership_version'],
        [[...$move, 'base_membership_version' => 0], 'base_membership_version'],
        [[...$move, 'base_membership_version' => -1], 'base_membership_version'],
        [[...$move, 'base_membership_version' => 'một'], 'base_membership_version'],
        [array_diff_key($move, ['notebook_id' => true]), 'notebook_id'],
        [[...$move, 'notebook_id' => 'vở'], 'notebook_id'],
        [array_diff_key($move, ['command_id' => true]), 'command_id'],
        [[...$move, 'data_epoch' => 0], 'data_epoch'],
    ] as [$payload, $field]) {
        $this->actingAs($owner)->postJson("/api/v1/notes/{$noteId}/move", $payload)
            ->assertUnprocessable()->assertJsonValidationErrors([$field]);
    }

    foreach ([
        [[...$delete, 'body' => ''], 'body'],
        [[...$delete, 'base_version' => 1], 'base_version'],
        [array_diff_key($delete, ['base_content_version' => true]), 'base_content_version'],
        [array_diff_key($delete, ['base_membership_version' => true]), 'base_membership_version'],
        [[...$delete, 'base_content_version' => -2], 'base_content_version'],
        [[...$delete, 'base_membership_version' => 0], 'base_membership_version'],
        [[...$delete, 'command_id' => 'x'], 'command_id'],
    ] as [$payload, $field]) {
        $this->actingAs($owner)->deleteJson("/api/v1/notes/{$noteId}", $payload)
            ->assertUnprocessable()->assertJsonValidationErrors([$field]);
    }

    $this->actingAs($owner)->deleteJson("/api/v1/notes/{$noteId}")
        ->assertUnprocessable()->assertJsonValidationErrors(['command_id', 'data_epoch', 'base_content_version', 'base_membership_version']);

    expect(DB::table('notes')->where('id', $noteId)->exists())->toBeTrue()
        ->and((int) DB::table('notes')->where('id', $noteId)->value('membership_version'))->toBe(1)
        ->and(moveDeleteApiRevision($owner))->toBe(2)
        ->and(DB::table('mutation_commands')->whereIn('command_type', ['move_note', 'delete_note'])->count())->toBe(0);
});

test('stale versions, stale epoch, write fence and idempotency reuse return their problem codes for move and delete', function () {
    [$owner, $sourceId, $targetId, $noteId] = moveDeleteApiFixture($this);
    $moveId = (string) Str::uuid();
    $move = moveDeleteApiCommand(['command_id' => $moveId, 'base_membership_version' => 1, 'notebook_id' => $targetId]);

    $moved = $this->actingAs($owner)->postJson("/api/v1/notes/{$noteId}/move", $move)->assertOk();
    $this->actingAs($owner)->postJson("/api/v1/notes/{$noteId}/move", $move)->assertOk()->assertExactJson($moved->json());
    $this->actingAs($owner)->postJson("/api/v1/notes/{$noteId}/move", [...$move, 'notebook_id' => $sourceId])
        ->assertStatus(409)->assertExactJson(['code' => 'idempotency_key_reused', 'message' => 'Idempotency key has already been used with a different request payload.']);
    $this->actingAs($owner)->deleteJson("/api/v1/notes/{$noteId}", moveDeleteApiCommand([
        'command_id' => $moveId, 'base_content_version' => 1, 'base_membership_version' => 2,
    ]))->assertStatus(409)->assertJsonPath('code', 'idempotency_key_reused');

    $staleMove = $this->actingAs($owner)->postJson("/api/v1/notes/{$noteId}/move", moveDeleteApiCommand([
        'base_membership_version' => 1, 'notebook_id' => $sourceId,
    ]));
    $staleMove->assertStatus(409)
        ->assertJsonPath('code', 'version_conflict')
        ->assertJsonPath('resource_id', $noteId)
        ->assertJsonPath('current_version', 2)
        ->assertJsonPath('current_snapshot.notebook_id', $targetId)
        ->assertJsonPath('current_snapshot.membership_version', 2)
        ->assertJsonPath('current_snapshot.content_version', 1);
    expect($staleMove->headers->get('content-type'))->toContain('application/problem+json');

    $staleDelete = $this->actingAs($owner)->deleteJson("/api/v1/notes/{$noteId}", moveDeleteApiCommand([
        'base_content_version' => 1, 'base_membership_version' => 1,
    ]));
    $staleDelete->assertStatus(409)
        ->assertJsonPath('code', 'version_conflict')
        ->assertJsonPath('current_version', 2)
        ->assertJsonPath('current_snapshot.row_version', 2)
        ->assertJsonPath('current_snapshot.membership_version', 2);
    expect($staleDelete->headers->get('content-type'))->toContain('application/problem+json');

    DB::table('account_states')->where('owner_id', $owner->id)->update(['data_epoch' => 2]);
    $this->actingAs($owner)->postJson("/api/v1/notes/{$noteId}/move", moveDeleteApiCommand(['base_membership_version' => 2, 'notebook_id' => $sourceId]))
        ->assertStatus(409)->assertJsonPath('code', 'stale_data_epoch');
    $this->actingAs($owner)->deleteJson("/api/v1/notes/{$noteId}", moveDeleteApiCommand(['base_content_version' => 1, 'base_membership_version' => 2]))
        ->assertStatus(409)->assertJsonPath('code', 'stale_data_epoch');

    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);
    $this->actingAs($owner)->postJson("/api/v1/notes/{$noteId}/move", moveDeleteApiCommand(['data_epoch' => 2, 'base_membership_version' => 2, 'notebook_id' => $sourceId]))
        ->assertStatus(423)->assertJsonPath('code', 'write_fence_active');
    $this->actingAs($owner)->deleteJson("/api/v1/notes/{$noteId}", moveDeleteApiCommand(['data_epoch' => 2, 'base_content_version' => 1, 'base_membership_version' => 2]))
        ->assertStatus(423)->assertJsonPath('code', 'write_fence_active');

    $row = DB::table('notes')->where('id', $noteId)->first();
    expect($row)->not->toBeNull()
        ->and($row->notebook_id)->toBe($targetId)
        ->and((int) $row->membership_version)->toBe(2)
        ->and(moveDeleteApiRevision($owner))->toBe(3);
});

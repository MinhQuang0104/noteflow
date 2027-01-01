<?php

use App\Models\User;
use App\Modules\Notes\Application\Commands\CreateNotebookCommand;
use App\Modules\Notes\Application\Commands\CreateNoteCommand;
use App\Modules\Notes\Application\Commands\DeleteNoteCommand;
use App\Modules\Notes\Application\Commands\MoveNoteCommand;
use App\Modules\Notes\Application\Commands\UpdateNoteCommand;
use App\Modules\Notes\Application\DefaultNotebookProvisioner;
use App\Modules\Notes\Application\UseCases\CreateNotebookUseCase;
use App\Modules\Notes\Application\UseCases\CreateNoteUseCase;
use App\Modules\Notes\Application\UseCases\DeleteNoteUseCase;
use App\Modules\Notes\Application\UseCases\GetNotebookListQuery;
use App\Modules\Notes\Application\UseCases\MoveNoteUseCase;
use App\Modules\Notes\Application\UseCases\UpdateNoteUseCase;
use App\Modules\Notes\Domain\Exceptions\IdempotencyKeyReusedException;
use App\Modules\Notes\Domain\Exceptions\StaleDataEpochException;
use App\Modules\Notes\Domain\Exceptions\WriteFenceActiveException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

function moveDeleteOwner(int $epoch = 1, bool $isOwner = true): User
{
    $owner = $isOwner ? User::factory()->owner()->create() : User::factory()->create(['is_owner' => false]);
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 0,
        'data_epoch' => $epoch,
        'write_state' => 'open',
    ]);
    app(DefaultNotebookProvisioner::class)->ensure($owner->id);

    return $owner;
}

function moveDeleteRevision(User $owner): int
{
    return (int) DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision');
}

function moveDeleteDefaultNotebook(User $owner): string
{
    return (string) DB::table('notebooks')->where('owner_id', $owner->id)->where('is_default', true)->value('id');
}

function moveDeleteNotebook(User $owner, string $name, int $epoch = 1): string
{
    return app(CreateNotebookUseCase::class)->execute(new CreateNotebookCommand(
        ownerId: $owner->id, commandId: (string) Str::uuid(), dataEpoch: $epoch, name: $name,
    ))['notebook']['id'];
}

/**
 * @return array<string, mixed>
 */
function moveDeleteNote(User $owner, string $notebookId, string $title, string $body, int $epoch = 1): array
{
    return app(CreateNoteUseCase::class)->execute(new CreateNoteCommand(
        ownerId: $owner->id, commandId: (string) Str::uuid(), dataEpoch: $epoch,
        notebookId: $notebookId, title: $title, body: $body,
    ))['note'];
}

/**
 * @return array<string, mixed>|null
 */
function moveNoteFor(User $owner, string $noteId, int $baseMembershipVersion, string $notebookId, ?string $commandId = null, int $epoch = 1): ?array
{
    return app(MoveNoteUseCase::class)->execute(new MoveNoteCommand(
        ownerId: $owner->id,
        noteId: $noteId,
        commandId: $commandId ?? (string) Str::uuid(),
        dataEpoch: $epoch,
        baseMembershipVersion: $baseMembershipVersion,
        notebookId: $notebookId,
    ));
}

/**
 * @return array<string, mixed>|null
 */
function deleteNoteFor(User $owner, string $noteId, int $baseContentVersion, int $baseMembershipVersion, ?string $commandId = null, int $epoch = 1): ?array
{
    return app(DeleteNoteUseCase::class)->execute(new DeleteNoteCommand(
        ownerId: $owner->id,
        noteId: $noteId,
        commandId: $commandId ?? (string) Str::uuid(),
        dataEpoch: $epoch,
        baseContentVersion: $baseContentVersion,
        baseMembershipVersion: $baseMembershipVersion,
    ));
}

/**
 * @return array<string, int>
 */
function moveDeleteCounts(User $owner): array
{
    return array_column(app(GetNotebookListQuery::class)->execute($owner->id), 'note_count', 'id');
}

test('AC-1: a move keeps the note identity and content and advances membership_version, row_version and account_revision once', function () {
    $owner = moveDeleteOwner();
    $sourceId = moveDeleteDefaultNotebook($owner);
    $targetId = moveDeleteNotebook($owner, 'Công việc');
    $note = moveDeleteNote($owner, $sourceId, "  Họp tuần \n", "Dòng một\r\nDòng hai");
    $before = DB::table('notes')->where('id', $note['id'])->first();

    $moved = moveNoteFor($owner, $note['id'], 1, $targetId);

    $row = DB::table('notes')->where('id', $note['id'])->first();
    expect($moved['note']['id'])->toBe($note['id'])
        ->and($moved['note']['notebook_id'])->toBe($targetId)
        ->and($moved['note']['title'])->toBe("  Họp tuần \n")
        ->and($moved['note']['body'])->toBe("Dòng một\r\nDòng hai")
        ->and($moved['note']['label'])->toBe('Họp tuần')
        ->and($moved['note']['content_version'])->toBe(1)
        ->and($moved['note']['membership_version'])->toBe(2)
        ->and($moved['note']['row_version'])->toBe(2)
        ->and($moved['note']['created_at'])->toBe($note['created_at'])
        ->and($moved['account_revision'])->toBe(3)
        ->and($moved['data_epoch'])->toBe(1)
        ->and(moveDeleteRevision($owner))->toBe(3)
        ->and($row->notebook_id)->toBe($targetId)
        ->and($row->title)->toBe($before->title)
        ->and($row->body)->toBe($before->body)
        ->and((int) $row->content_version)->toBe(1)
        ->and(DB::table('notes')->where('owner_id', $owner->id)->count())->toBe(1)
        ->and(moveDeleteCounts($owner))->toBe([$sourceId => 0, $targetId => 1]);
});

test('AC-1: a move to the notebook the note is already in converges without a step', function () {
    $owner = moveDeleteOwner();
    $sourceId = moveDeleteDefaultNotebook($owner);
    $note = moveDeleteNote($owner, $sourceId, 'Ở yên', '');
    $updatedAt = DB::table('notes')->where('id', $note['id'])->value('updated_at');

    $result = moveNoteFor($owner, $note['id'], 1, $sourceId);

    expect($result['note'])->toEqual($note)
        ->and($result['account_revision'])->toBe(1)
        ->and(moveDeleteRevision($owner))->toBe(1)
        ->and(DB::table('notes')->where('id', $note['id'])->value('updated_at'))->toBe($updatedAt)
        ->and(DB::table('mutation_commands')->where('command_type', 'move_note')->count())->toBe(1);
});

test('AC-1: the source and target note_count follow a move there and back', function () {
    $owner = moveDeleteOwner();
    $sourceId = moveDeleteDefaultNotebook($owner);
    $targetId = moveDeleteNotebook($owner, 'Đích');
    $first = moveDeleteNote($owner, $sourceId, 'Một', '');
    moveDeleteNote($owner, $sourceId, 'Hai', '');

    moveNoteFor($owner, $first['id'], 1, $targetId);
    expect(moveDeleteCounts($owner))->toBe([$sourceId => 1, $targetId => 1]);

    $back = moveNoteFor($owner, $first['id'], 2, $sourceId);
    expect($back['note']['membership_version'])->toBe(3)
        ->and($back['note']['row_version'])->toBe(3)
        ->and($back['note']['content_version'])->toBe(1)
        ->and(moveDeleteCounts($owner))->toBe([$sourceId => 2, $targetId => 0]);
});

test('AC-2: an unknown or another owner\'s target notebook is not found and changes nothing', function () {
    $owner = moveDeleteOwner();
    $other = moveDeleteOwner(isOwner: false);
    $sourceId = moveDeleteDefaultNotebook($owner);
    $note = moveDeleteNote($owner, $sourceId, 'Giữ chỗ', '');

    expect(moveNoteFor($owner, $note['id'], 1, (string) Str::uuid()))->toBe(['notebook_not_found' => true])
        ->and(moveNoteFor($owner, $note['id'], 1, moveDeleteDefaultNotebook($other)))->toBe(['notebook_not_found' => true])
        ->and(DB::table('notes')->where('id', $note['id'])->value('notebook_id'))->toBe($sourceId)
        ->and((int) DB::table('notes')->where('id', $note['id'])->value('membership_version'))->toBe(1)
        ->and(moveDeleteRevision($owner))->toBe(1)
        ->and(moveDeleteRevision($other))->toBe(0)
        ->and(DB::table('mutation_commands')->where('command_type', 'move_note')->count())->toBe(0);
});

test('AC-2: a stale base_membership_version returns the current snapshot with no change', function () {
    $owner = moveDeleteOwner();
    $sourceId = moveDeleteDefaultNotebook($owner);
    $firstId = moveDeleteNotebook($owner, 'Một');
    $secondId = moveDeleteNotebook($owner, 'Hai');
    $note = moveDeleteNote($owner, $sourceId, 'Đi lạc', '');
    moveNoteFor($owner, $note['id'], 1, $firstId);

    $stale = moveNoteFor($owner, $note['id'], 1, $secondId);

    expect(array_keys($stale))->toBe(['conflict'])
        ->and($stale['conflict']['id'])->toBe($note['id'])
        ->and($stale['conflict']['notebook_id'])->toBe($firstId)
        ->and($stale['conflict']['membership_version'])->toBe(2)
        ->and(DB::table('notes')->where('id', $note['id'])->value('notebook_id'))->toBe($firstId)
        ->and((int) DB::table('notes')->where('id', $note['id'])->value('membership_version'))->toBe(2)
        ->and(moveDeleteRevision($owner))->toBe(4)
        // Notebooks created in the same second list in id order, so the counts are compared without key order.
        ->and(moveDeleteCounts($owner))->toEqual([$sourceId => 0, $firstId => 1, $secondId => 0]);
});

test('a content save does not make a move stale and a move does not change content_version', function () {
    $owner = moveDeleteOwner();
    $sourceId = moveDeleteDefaultNotebook($owner);
    $targetId = moveDeleteNotebook($owner, 'Đích');
    $note = moveDeleteNote($owner, $sourceId, '', 'Ban đầu');

    app(UpdateNoteUseCase::class)->execute(new UpdateNoteCommand(
        ownerId: $owner->id, noteId: $note['id'], commandId: (string) Str::uuid(), dataEpoch: 1,
        baseVersion: 1, title: '', body: 'Đã sửa',
    ));
    $moved = moveNoteFor($owner, $note['id'], 1, $targetId);

    expect($moved['note']['notebook_id'])->toBe($targetId)
        ->and($moved['note']['body'])->toBe('Đã sửa')
        ->and($moved['note']['content_version'])->toBe(2)
        ->and($moved['note']['membership_version'])->toBe(2)
        ->and($moved['note']['row_version'])->toBe(3);
});

test('AC-3: a delete removes the row with no trash or soft-delete state and advances account_revision once', function () {
    $owner = moveDeleteOwner();
    $sourceId = moveDeleteDefaultNotebook($owner);
    $note = moveDeleteNote($owner, $sourceId, 'Xóa hẳn', 'nội dung');
    $kept = moveDeleteNote($owner, $sourceId, 'Giữ', '');

    $result = deleteNoteFor($owner, $note['id'], 1, 1);

    expect($result)->toBe([
        'deleted_note_id' => $note['id'],
        'notebook_id' => $sourceId,
        'account_revision' => 3,
        'data_epoch' => 1,
    ])
        ->and(DB::table('notes')->where('id', $note['id'])->exists())->toBeFalse()
        ->and(DB::table('notes')->where('id', $kept['id'])->exists())->toBeTrue()
        ->and(moveDeleteRevision($owner))->toBe(3)
        ->and(moveDeleteCounts($owner))->toBe([$sourceId => 1])
        ->and(Schema::hasColumn('notes', 'deleted_at'))->toBeFalse()
        ->and(Schema::hasTable('note_trash'))->toBeFalse()
        ->and(Schema::hasTable('deleted_notes'))->toBeFalse();
});

test('AC-3: a delete with a stale base_content_version or base_membership_version returns the current snapshot without deleting', function () {
    $owner = moveDeleteOwner();
    $sourceId = moveDeleteDefaultNotebook($owner);
    $targetId = moveDeleteNotebook($owner, 'Đích');
    $note = moveDeleteNote($owner, $sourceId, '', 'Ban đầu');

    app(UpdateNoteUseCase::class)->execute(new UpdateNoteCommand(
        ownerId: $owner->id, noteId: $note['id'], commandId: (string) Str::uuid(), dataEpoch: 1,
        baseVersion: 1, title: '', body: 'Đã sửa ở nơi khác',
    ));
    $staleContent = deleteNoteFor($owner, $note['id'], 1, 1);

    expect(array_keys($staleContent))->toBe(['conflict'])
        ->and($staleContent['conflict']['body'])->toBe('Đã sửa ở nơi khác')
        ->and($staleContent['conflict']['content_version'])->toBe(2)
        ->and(DB::table('notes')->where('id', $note['id'])->exists())->toBeTrue();

    moveNoteFor($owner, $note['id'], 1, $targetId);
    $staleMembership = deleteNoteFor($owner, $note['id'], 2, 1);

    expect(array_keys($staleMembership))->toBe(['conflict'])
        ->and($staleMembership['conflict']['notebook_id'])->toBe($targetId)
        ->and($staleMembership['conflict']['membership_version'])->toBe(2)
        ->and(DB::table('notes')->where('id', $note['id'])->exists())->toBeTrue()
        ->and(moveDeleteRevision($owner))->toBe(4)
        ->and(DB::table('mutation_commands')->where('command_type', 'delete_note')->count())->toBe(0);

    expect(deleteNoteFor($owner, $note['id'], 2, 2)['deleted_note_id'])->toBe($note['id'])
        ->and(DB::table('notes')->where('id', $note['id'])->exists())->toBeFalse();
});

test('an identical move or delete retry replays the acknowledgement and a reused command ID is rejected', function () {
    $owner = moveDeleteOwner();
    $sourceId = moveDeleteDefaultNotebook($owner);
    $targetId = moveDeleteNotebook($owner, 'Đích');
    $note = moveDeleteNote($owner, $sourceId, 'Lặp lại', '');
    $moveId = (string) Str::uuid();

    $moved = moveNoteFor($owner, $note['id'], 1, $targetId, $moveId);
    expect(moveNoteFor($owner, $note['id'], 1, $targetId, $moveId))->toEqual($moved)
        ->and(fn () => moveNoteFor($owner, $note['id'], 1, $sourceId, $moveId))->toThrow(IdempotencyKeyReusedException::class)
        ->and(fn () => moveNoteFor($owner, $note['id'], 2, $targetId, $moveId))->toThrow(IdempotencyKeyReusedException::class)
        ->and(fn () => deleteNoteFor($owner, $note['id'], 1, 2, $moveId))->toThrow(IdempotencyKeyReusedException::class);
    expect(moveDeleteRevision($owner))->toBe(3);

    $deleteId = (string) Str::uuid();
    $deleted = deleteNoteFor($owner, $note['id'], 1, 2, $deleteId);
    expect(deleteNoteFor($owner, $note['id'], 1, 2, $deleteId))->toEqual($deleted)
        ->and(fn () => deleteNoteFor($owner, $note['id'], 1, 1, $deleteId))->toThrow(IdempotencyKeyReusedException::class)
        ->and(fn () => moveNoteFor($owner, $note['id'], 2, $sourceId, $deleteId))->toThrow(IdempotencyKeyReusedException::class)
        ->and(fn () => app(UpdateNoteUseCase::class)->execute(new UpdateNoteCommand(
            ownerId: $owner->id, noteId: $note['id'], commandId: $deleteId, dataEpoch: 1,
            baseVersion: 1, title: 'Lặp lại', body: '',
        )))->toThrow(IdempotencyKeyReusedException::class);

    expect(moveDeleteRevision($owner))->toBe(4)
        ->and(DB::table('notes')->where('owner_id', $owner->id)->count())->toBe(0)
        ->and(DB::table('mutation_commands')->whereIn('command_type', ['move_note', 'delete_note'])->count())->toBe(2);
});

test('a stale data epoch and a closed write fence reject move and delete without change', function () {
    $owner = moveDeleteOwner(epoch: 2);
    $sourceId = moveDeleteDefaultNotebook($owner);
    $targetId = moveDeleteNotebook($owner, 'Đích', epoch: 2);
    $note = moveDeleteNote($owner, $sourceId, 'Có sẵn', '', epoch: 2);

    expect(fn () => moveNoteFor($owner, $note['id'], 1, $targetId, epoch: 1))->toThrow(StaleDataEpochException::class)
        ->and(fn () => deleteNoteFor($owner, $note['id'], 1, 1, epoch: 1))->toThrow(StaleDataEpochException::class);

    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);

    expect(fn () => moveNoteFor($owner, $note['id'], 1, $targetId, epoch: 2))->toThrow(WriteFenceActiveException::class)
        ->and(fn () => deleteNoteFor($owner, $note['id'], 1, 1, epoch: 2))->toThrow(WriteFenceActiveException::class);

    $row = DB::table('notes')->where('id', $note['id'])->first();
    expect($row->notebook_id)->toBe($sourceId)
        ->and((int) $row->membership_version)->toBe(1)
        ->and(moveDeleteRevision($owner))->toBe(2)
        ->and(DB::table('mutation_commands')->whereIn('command_type', ['move_note', 'delete_note'])->count())->toBe(0);
});

test('Story 4.5 AC-2: a content update after the note is deleted is not found and never recreates the note', function () {
    $owner = moveDeleteOwner();
    $sourceId = moveDeleteDefaultNotebook($owner);
    $note = moveDeleteNote($owner, $sourceId, 'Sẽ bị xóa', 'nội dung');
    $kept = moveDeleteNote($owner, $sourceId, 'Giữ', '');
    deleteNoteFor($owner, $note['id'], 1, 1);
    $revision = moveDeleteRevision($owner);

    $command = ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'base_version' => 1, 'title' => 'Bản nháp muộn', 'body' => 'gõ tiếp'];
    $this->actingAs($owner)->patchJson("/api/v1/notes/{$note['id']}", $command)
        ->assertNotFound()->assertExactJson(['message' => 'Note not found']);
    // The identical command sent again, as an unknown-outcome replay would, is still not found.
    $this->actingAs($owner)->patchJson("/api/v1/notes/{$note['id']}", $command)
        ->assertNotFound()->assertExactJson(['message' => 'Note not found']);

    expect(DB::table('notes')->where('id', $note['id'])->exists())->toBeFalse()
        ->and(DB::table('notes')->where('owner_id', $owner->id)->pluck('id')->all())->toBe([$kept['id']])
        ->and(moveDeleteCounts($owner))->toBe([$sourceId => 1])
        ->and(moveDeleteRevision($owner))->toBe($revision)
        ->and(DB::table('mutation_commands')->where('command_type', 'update_note')->count())->toBe(0);
});

test('Story 4.5 AC-2: the replay of an update acknowledged before the delete returns the stored acknowledgement and never inserts a note', function () {
    $owner = moveDeleteOwner();
    $sourceId = moveDeleteDefaultNotebook($owner);
    $note = moveDeleteNote($owner, $sourceId, 'Trước', '');
    $commandId = (string) Str::uuid();
    $update = fn () => app(UpdateNoteUseCase::class)->execute(new UpdateNoteCommand(
        ownerId: $owner->id, noteId: $note['id'], commandId: $commandId, dataEpoch: 1,
        baseVersion: 1, title: 'Sau', body: 'đã lưu',
    ));

    $acknowledged = $update();
    deleteNoteFor($owner, $note['id'], 2, 1);
    $revision = moveDeleteRevision($owner);

    expect($update())->toEqual($acknowledged)
        ->and(DB::table('notes')->where('id', $note['id'])->exists())->toBeFalse()
        ->and(DB::table('notes')->where('owner_id', $owner->id)->count())->toBe(0)
        ->and(moveDeleteCounts($owner))->toBe([$sourceId => 0])
        ->and(moveDeleteRevision($owner))->toBe($revision)
        ->and(DB::table('mutation_commands')->where('command_type', 'update_note')->count())->toBe(1);

    // A new command for the deleted note is not found and changes nothing.
    expect(app(UpdateNoteUseCase::class)->execute(new UpdateNoteCommand(
        ownerId: $owner->id, noteId: $note['id'], commandId: (string) Str::uuid(), dataEpoch: 1,
        baseVersion: 2, title: 'Tái tạo', body: '',
    )))->toBeNull()
        ->and(DB::table('notes')->where('owner_id', $owner->id)->count())->toBe(0)
        ->and(moveDeleteRevision($owner))->toBe($revision);
});

test('another owner\'s or an unknown note is not found for move and delete and stays unchanged', function () {
    $owner = moveDeleteOwner();
    $other = moveDeleteOwner(isOwner: false);
    $ownTarget = moveDeleteNotebook($owner, 'Của tôi');
    $foreign = moveDeleteNote($other, moveDeleteDefaultNotebook($other), 'Của người khác', '');

    expect(moveNoteFor($owner, $foreign['id'], 1, $ownTarget))->toBeNull()
        ->and(deleteNoteFor($owner, $foreign['id'], 1, 1))->toBeNull()
        ->and(moveNoteFor($owner, (string) Str::uuid(), 1, $ownTarget))->toBeNull()
        ->and(deleteNoteFor($owner, (string) Str::uuid(), 1, 1))->toBeNull()
        ->and(DB::table('notes')->where('id', $foreign['id'])->value('notebook_id'))->toBe(moveDeleteDefaultNotebook($other))
        ->and(DB::table('notes')->where('id', $foreign['id'])->exists())->toBeTrue()
        ->and(moveDeleteRevision($owner))->toBe(1)
        ->and(moveDeleteRevision($other))->toBe(1);
});

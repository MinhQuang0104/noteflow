<?php

use App\Models\User;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/*
 * AC-2 (FR-046): while a restore holds the write fence (write_state
 * locked_for_import with its active operation), every product mutation of
 * Challenges, Notes and Events from any device is refused with 423
 * write_fence_active and changes no fact and no account_revision, while every
 * read still answers.
 *
 * The export read runs its own REPEATABLE READ transaction, so these tests
 * commit their data and clean up instead of using RefreshDatabase.
 */

const WFT_OPERATION = '50000000-0000-4000-8000-000000000001';

const WFT_CHALLENGE = '5a000000-0000-4000-8000-000000000021';

const WFT_DEFAULT_NOTEBOOK = '5a000000-0000-4000-8000-000000000001';

const WFT_NOTEBOOK = '5a000000-0000-4000-8000-000000000002';

const WFT_EMPTY_NOTEBOOK = '5a000000-0000-4000-8000-000000000003';

const WFT_NOTE = '5a000000-0000-4000-8000-000000000011';

const WFT_EVENT = '5a000000-0000-4000-8000-000000000031';

function resetWriteFenceTables(): void
{
    DB::table('account_states')->update(['active_import_operation_id' => null]);
    DB::table('backup_import_operations')->delete();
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

afterEach(function () {
    while (DB::connection('pgsql')->transactionLevel() > 0) {
        DB::connection('pgsql')->rollBack();
    }
    resetWriteFenceTables();
});

beforeEach(function () {
    DB::setDefaultConnection('pgsql');
    resetWriteFenceTables();

    // Monday 2026-12-21, 12:00 in Asia/Ho_Chi_Minh.
    app()->instance(Clock::class, new class implements Clock
    {
        public function now(): DateTimeImmutable
        {
            return new DateTimeImmutable('2026-12-21T05:00:00+00:00');
        }
    });
});

/** The owner with one fact of every kind, each at a known version, and the write fence held by a pending restore. */
function wftFencedOwner(): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 9,
        'data_epoch' => 2,
        'write_state' => 'open',
    ]);
    DB::table('notebooks')->insert([
        ['id' => WFT_DEFAULT_NOTEBOOK, 'owner_id' => $owner->id, 'name' => 'Ghi chú nhanh', 'is_default' => true, 'row_version' => 1, 'created_at' => '2026-10-01 00:00:00', 'updated_at' => '2026-10-01 00:00:00'],
        ['id' => WFT_NOTEBOOK, 'owner_id' => $owner->id, 'name' => 'Công việc', 'is_default' => false, 'row_version' => 2, 'created_at' => '2026-10-02 00:00:00', 'updated_at' => '2026-10-02 00:00:00'],
        ['id' => WFT_EMPTY_NOTEBOOK, 'owner_id' => $owner->id, 'name' => 'Sổ trống', 'is_default' => false, 'row_version' => 1, 'created_at' => '2026-10-04 00:00:00', 'updated_at' => '2026-10-04 00:00:00'],
    ]);
    DB::table('notes')->insert([
        'id' => WFT_NOTE, 'owner_id' => $owner->id, 'notebook_id' => WFT_NOTEBOOK,
        'title' => 'Kế hoạch', 'body' => 'Nội dung', 'row_version' => 3, 'content_version' => 2, 'membership_version' => 1,
        'created_at' => '2026-10-03 00:00:00', 'updated_at' => '2026-10-03 00:00:00',
    ]);
    DB::table('challenges')->insert([
        'id' => WFT_CHALLENGE, 'owner_id' => $owner->id, 'name' => 'Chạy bộ', 'description' => null,
        'start_date' => '2026-12-07', 'archived_on' => null, 'row_version' => 3, 'created_at' => '2026-12-07 00:00:00', 'updated_at' => '2026-12-07 00:00:00',
    ]);
    DB::table('challenge_target_periods')->insert([
        ['owner_id' => $owner->id, 'challenge_id' => WFT_CHALLENGE, 'target_days' => 3, 'effective_from' => '2026-12-07', 'created_at' => '2026-12-07 00:00:00', 'updated_at' => '2026-12-07 00:00:00'],
        ['owner_id' => $owner->id, 'challenge_id' => WFT_CHALLENGE, 'target_days' => 5, 'effective_from' => '2026-12-28', 'created_at' => '2026-12-20 00:00:00', 'updated_at' => '2026-12-20 00:00:00'],
    ]);
    DB::table('challenge_daily_records')->insert([
        'owner_id' => $owner->id, 'challenge_id' => WFT_CHALLENGE, 'local_date' => '2026-12-20', 'is_done' => true, 'journal' => 'Tốt',
        'completion_version' => 1, 'journal_version' => 1, 'row_version' => 2, 'created_at' => '2026-12-20 00:00:00', 'updated_at' => '2026-12-20 00:00:00',
    ]);
    DB::table('events')->insert([
        'id' => WFT_EVENT, 'owner_id' => $owner->id, 'name' => 'Họp nhóm', 'description' => null,
        'starts_at' => '2026-12-21 02:00:00+00', 'ends_at' => '2026-12-21 03:00:00+00', 'row_version' => 2,
        'created_at' => '2026-12-20 00:00:00+00', 'updated_at' => '2026-12-20 00:00:00+00',
    ]);

    DB::table('backup_import_operations')->insert([
        'owner_id' => $owner->id,
        'id' => WFT_OPERATION,
        'status' => 'pending',
        'fingerprint' => str_repeat('c', 64),
        'schema_version' => 1,
        'from_epoch' => 2,
        'lease_expires_at' => '2026-12-21 05:02:00+00',
        'created_at' => '2026-12-21 05:00:00+00',
    ]);
    DB::table('account_states')->where('owner_id', $owner->id)->update([
        'write_state' => 'locked_for_import',
        'active_import_operation_id' => WFT_OPERATION,
    ]);

    return $owner;
}

/** @return array<string, string> every fact table, the command ledger and the account state, as stored */
function wftStored(int $ownerId): array
{
    $stored = [];
    foreach (['notebooks', 'notes', 'challenges', 'challenge_target_periods', 'challenge_daily_records', 'events', 'mutation_commands'] as $table) {
        $stored[$table] = DB::table($table)->where('owner_id', $ownerId)->get()->sortBy(fn (object $row) => json_encode($row))->values()->toJson();
    }
    $stored['account_states'] = DB::table('account_states')->where('owner_id', $ownerId)->get()->toJson();
    $stored['backup_import_operations'] = DB::table('backup_import_operations')->where('owner_id', $ownerId)->get()->toJson();

    return $stored;
}

/** @return array<string, array{0: string, 1: string, 2: array<string, mixed>}> every product mutation, with a request that is valid apart from the fence */
function wftMutations(): array
{
    $command = fn (array $fields): array => ['command_id' => (string) Str::uuid(), 'data_epoch' => 2, ...$fields];

    return [
        'challenge create' => ['POST', '/api/v1/challenges', $command(['name' => 'Đọc sách', 'target_days' => 3])],
        'challenge update' => ['PATCH', '/api/v1/challenges/'.WFT_CHALLENGE, $command(['base_version' => 3, 'name' => 'Chạy bộ buổi sáng'])],
        'challenge archive' => ['POST', '/api/v1/challenges/'.WFT_CHALLENGE.'/archive', $command(['base_version' => 3])],
        'challenge completion' => ['PUT', '/api/v1/challenges/'.WFT_CHALLENGE.'/completions/2026-12-21', $command(['is_done' => true, 'base_completion_version' => 0])],
        'challenge journal' => ['PUT', '/api/v1/challenges/'.WFT_CHALLENGE.'/journals/2026-12-20', $command(['base_version' => 1, 'journal' => 'Sửa nhật ký'])],
        'pending target set' => ['PUT', '/api/v1/challenges/'.WFT_CHALLENGE.'/pending-target', $command(['base_version' => 3, 'target_days' => 6])],
        'pending target cancel' => ['DELETE', '/api/v1/challenges/'.WFT_CHALLENGE.'/pending-target', $command(['base_version' => 3])],
        'notebook create' => ['POST', '/api/v1/notebooks', $command(['name' => 'Sổ mới'])],
        'notebook update' => ['PATCH', '/api/v1/notebooks/'.WFT_NOTEBOOK, $command(['base_version' => 2, 'name' => 'Đổi tên'])],
        'notebook delete' => ['DELETE', '/api/v1/notebooks/'.WFT_EMPTY_NOTEBOOK, $command(['base_version' => 1])],
        'note create' => ['POST', '/api/v1/notes', $command(['notebook_id' => WFT_NOTEBOOK, 'title' => 'Mới', 'body' => 'Nội dung mới'])],
        'note update' => ['PATCH', '/api/v1/notes/'.WFT_NOTE, $command(['base_version' => 2, 'title' => 'Sửa', 'body' => 'Sửa nội dung'])],
        'note move' => ['POST', '/api/v1/notes/'.WFT_NOTE.'/move', $command(['base_membership_version' => 1, 'notebook_id' => WFT_DEFAULT_NOTEBOOK])],
        'note delete' => ['DELETE', '/api/v1/notes/'.WFT_NOTE, $command(['base_content_version' => 2, 'base_membership_version' => 1])],
        'event create' => ['POST', '/api/v1/events', $command(['name' => 'Sự kiện mới', 'description' => null, 'start_local' => '2026-12-22T09:00', 'end_local' => '2026-12-22T10:00'])],
        'event update' => ['PATCH', '/api/v1/events/'.WFT_EVENT, $command(['base_version' => 2, 'name' => 'Họp dời', 'description' => null, 'start_local' => '2026-12-21T10:00', 'end_local' => '2026-12-21T11:00'])],
        'event delete' => ['DELETE', '/api/v1/events/'.WFT_EVENT, $command(['base_version' => 2])],
    ];
}

test('every product mutation is refused with write_fence_active while a restore holds the fence', function () {
    $owner = wftFencedOwner();
    $before = wftStored($owner->id);

    foreach (wftMutations() as $name => [$method, $uri, $body]) {
        $response = $this->actingAs($owner)->json($method, $uri, $body);

        expect($response->getStatusCode())->toBe(423, "{$name} answered {$response->getStatusCode()}: {$response->getContent()}")
            ->and($response->headers->get('content-type'))->toBe('application/problem+json')
            ->and($response->json('code'))->toBe('write_fence_active');
    }

    expect(wftStored($owner->id))->toBe($before)
        ->and((int) DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(9);
});

test('every mutation request is valid apart from the fence, so the refusal is the fence', function () {
    foreach (wftMutations() as $name => [$method, $uri, $body]) {
        // Each request on a fresh copy of the same state, with the fence reopened as the restore commit does.
        resetWriteFenceTables();
        $owner = wftFencedOwner();
        DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'open', 'active_import_operation_id' => null]);

        $response = $this->actingAs($owner)->json($method, $uri, $body);

        expect($response->getStatusCode())->toBeLessThan(300, "{$name} answered {$response->getStatusCode()}: {$response->getContent()}")
            ->and((int) DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(10, $name);
    }
});

test('every read endpoint still answers while a restore holds the fence', function () {
    $owner = wftFencedOwner();
    $before = wftStored($owner->id);

    $reads = [
        '/api/v1/account',
        '/api/v1/session',
        '/api/v1/challenges',
        '/api/v1/challenges?status=archived',
        '/api/v1/challenges/'.WFT_CHALLENGE,
        '/api/v1/challenges/'.WFT_CHALLENGE.'/journals/2026-12-20',
        '/api/v1/challenges/'.WFT_CHALLENGE.'/weeks/2026-12-14/days',
        '/api/v1/challenges/'.WFT_CHALLENGE.'/progress',
        '/api/v1/challenge-completions?from=2026-12-14&to=2026-12-28',
        '/api/v1/notebooks',
        '/api/v1/notebooks/'.WFT_NOTEBOOK.'/notes',
        '/api/v1/notes/search?q=K%E1%BA%BF',
        '/api/v1/events?from=2026-12-14&to=2026-12-28',
        '/api/v1/events/'.WFT_EVENT,
        '/api/v1/backup/export',
        '/api/v1/backup/imports/'.WFT_OPERATION,
    ];
    foreach ($reads as $uri) {
        $response = $this->actingAs($owner)->getJson($uri);

        expect($response->getStatusCode())->toBe(200, "{$uri} answered {$response->getStatusCode()}: {$response->getContent()}");
    }

    $this->actingAs($owner)->getJson('/api/v1/account')
        ->assertJsonPath('write_state', 'locked_for_import')
        ->assertJsonPath('active_import_operation_id', WFT_OPERATION);
    $this->actingAs($owner)->getJson('/api/v1/backup/imports/'.WFT_OPERATION)->assertJsonPath('status', 'pending');
    expect(wftStored($owner->id))->toBe($before);
});

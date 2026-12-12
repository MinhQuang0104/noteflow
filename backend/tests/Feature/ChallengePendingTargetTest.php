<?php

use App\Models\User;
use App\Modules\Challenges\Application\Commands\ArchiveChallengeCommand;
use App\Modules\Challenges\Application\Commands\CancelPendingTargetCommand;
use App\Modules\Challenges\Application\Commands\SetPendingTargetCommand;
use App\Modules\Challenges\Application\Commands\UpdateChallengeMetadataCommand;
use App\Modules\Challenges\Application\UseCases\ArchiveChallengeUseCase;
use App\Modules\Challenges\Application\UseCases\CancelPendingTargetUseCase;
use App\Modules\Challenges\Application\UseCases\GetChallengeDetailQuery;
use App\Modules\Challenges\Application\UseCases\GetChallengeListQuery;
use App\Modules\Challenges\Application\UseCases\GetChallengeProgressSummaryQuery;
use App\Modules\Challenges\Application\UseCases\SetPendingTargetUseCase;
use App\Modules\Challenges\Application\UseCases\UpdateChallengeMetadataUseCase;
use App\Modules\Challenges\Domain\Exceptions\ChallengeArchivedException;
use App\Modules\Challenges\Domain\Exceptions\IdempotencyKeyReusedException;
use App\Modules\Challenges\Domain\Exceptions\InvalidTargetDaysException;
use App\Modules\Challenges\Domain\Exceptions\StaleDataEpochException;
use App\Modules\Challenges\Domain\Exceptions\VersionConflictException;
use App\Modules\Challenges\Domain\Exceptions\WriteFenceActiveException;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

function pendingTargetClock(string $instant): void
{
    app()->instance(Clock::class, new class($instant) implements Clock
    {
        public function __construct(private string $instant) {}

        public function now(): DateTimeImmutable
        {
            return new DateTimeImmutable($this->instant);
        }
    });
}

beforeEach(function () {
    // Thursday 2026-09-24 06:00 in the account's UTC+7 timezone, while the server's UTC date is still 2026-09-23.
    pendingTargetClock('2026-09-23T23:00:00+00:00');
});

function pendingTargetOwner(int $epoch = 1, string $writeState = 'open', bool $isOwner = true): User
{
    $owner = $isOwner ? User::factory()->owner()->create() : User::factory()->create(['is_owner' => false]);
    DB::table('account_states')->updateOrInsert(['owner_id' => $owner->id], [
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 0,
        'data_epoch' => $epoch,
        'write_state' => $writeState,
    ]);

    return $owner;
}

function pendingTargetChallenge(User $owner, string $startDate = '2026-09-16', int $targetDays = 3, ?string $archivedOn = null): string
{
    $id = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id,
        'owner_id' => $owner->id,
        'name' => 'Read daily',
        'description' => null,
        'start_date' => $startDate,
        'archived_on' => $archivedOn,
        'row_version' => 1,
        'created_at' => '2026-09-16 01:00:00',
        'updated_at' => '2026-09-16 01:00:00',
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id,
        'challenge_id' => $id,
        'target_days' => $targetDays,
        'effective_from' => $startDate,
        'created_at' => now(),
        'updated_at' => now(),
    ]);

    return $id;
}

function setPendingTarget(User $owner, string $id, int $targetDays, int $baseVersion = 1, ?string $commandId = null, int $dataEpoch = 1): ?array
{
    return app(SetPendingTargetUseCase::class)->execute(new SetPendingTargetCommand(
        ownerId: $owner->id,
        challengeId: $id,
        commandId: $commandId ?? (string) Str::uuid(),
        dataEpoch: $dataEpoch,
        baseVersion: $baseVersion,
        targetDays: $targetDays,
    ));
}

function cancelPendingTarget(User $owner, string $id, int $baseVersion = 1, ?string $commandId = null, int $dataEpoch = 1): ?array
{
    return app(CancelPendingTargetUseCase::class)->execute(new CancelPendingTargetCommand(
        ownerId: $owner->id,
        challengeId: $id,
        commandId: $commandId ?? (string) Str::uuid(),
        dataEpoch: $dataEpoch,
        baseVersion: $baseVersion,
    ));
}

/** @return array<string, int> effective_from => target_days */
function pendingTargetPeriods(string $id): array
{
    return DB::table('challenge_target_periods')->where('challenge_id', $id)->orderBy('effective_from')
        ->pluck('target_days', 'effective_from')->map(fn ($days): int => (int) $days)->all();
}

/** @return array{row_version: int, account_revision: int} */
function pendingTargetVersions(User $owner, string $id): array
{
    return [
        'row_version' => (int) DB::table('challenges')->where('id', $id)->value('row_version'),
        'account_revision' => (int) DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision'),
    ];
}

test('setting a target schedules one pending period for the Monday after the server account-today and keeps the target in effect', function () {
    $owner = pendingTargetOwner();
    $id = pendingTargetChallenge($owner);

    $result = setPendingTarget($owner, $id, 5);

    expect(pendingTargetPeriods($id))->toBe(['2026-09-16' => 3, '2026-09-28' => 5])
        ->and(pendingTargetVersions($owner, $id))->toBe(['row_version' => 2, 'account_revision' => 1])
        ->and($result['pending_target'])->toBe(['target_days' => 5, 'effective_from' => '2026-09-28'])
        ->and($result['challenge'])->toMatchArray([
            'id' => $id,
            'start_date' => '2026-09-16',
            'archived_on' => null,
            'target_days' => 3,
            'row_version' => 2,
        ])
        ->and($result['account_revision'])->toBe(1)
        ->and($result['data_epoch'])->toBe(1);
    $ledger = DB::table('mutation_commands')->where('owner_id', $owner->id)->sole();
    expect($ledger->command_type)->toBe('set_pending_target')
        ->and($ledger->resource_id)->toBe($id);
});

test('a target set on a Monday takes effect the next Monday and never changes the week in effect', function () {
    // Monday 2026-09-21 10:00 account-local.
    pendingTargetClock('2026-09-21T03:00:00+00:00');
    $owner = pendingTargetOwner();
    $id = pendingTargetChallenge($owner);

    setPendingTarget($owner, $id, 7);

    expect(pendingTargetPeriods($id))->toBe(['2026-09-16' => 3, '2026-09-28' => 7]);
});

test('setting again replaces the one pending period and cancelling removes only it', function () {
    $owner = pendingTargetOwner();
    $id = pendingTargetChallenge($owner);
    // A change that already took effect this Monday is the period in effect, not a pending one.
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $id, 'target_days' => 4, 'effective_from' => '2026-09-21',
        'created_at' => now(), 'updated_at' => now(),
    ]);

    setPendingTarget($owner, $id, 5);
    $replaced = setPendingTarget($owner, $id, 6, baseVersion: 2);

    expect(pendingTargetPeriods($id))->toBe(['2026-09-16' => 3, '2026-09-21' => 4, '2026-09-28' => 6])
        ->and($replaced['pending_target'])->toBe(['target_days' => 6, 'effective_from' => '2026-09-28'])
        ->and($replaced['challenge']['target_days'])->toBe(4);

    $cancelled = cancelPendingTarget($owner, $id, baseVersion: 3);

    expect(pendingTargetPeriods($id))->toBe(['2026-09-16' => 3, '2026-09-21' => 4])
        ->and($cancelled['pending_target'])->toBeNull()
        ->and($cancelled['challenge']['target_days'])->toBe(4)
        ->and($cancelled['challenge']['row_version'])->toBe(4)
        ->and(pendingTargetVersions($owner, $id))->toBe(['row_version' => 4, 'account_revision' => 3])
        ->and(DB::table('mutation_commands')->where('owner_id', $owner->id)->pluck('command_type')->sort()->values()->all())
        ->toBe(['cancel_pending_target', 'set_pending_target', 'set_pending_target']);
});

test('setting the same pending target again or cancelling with nothing pending changes nothing and steps no version', function () {
    $owner = pendingTargetOwner();
    $id = pendingTargetChallenge($owner);

    $nothing = cancelPendingTarget($owner, $id);
    expect($nothing['pending_target'])->toBeNull()
        ->and($nothing['challenge']['row_version'])->toBe(1)
        ->and($nothing['account_revision'])->toBe(0)
        ->and(pendingTargetVersions($owner, $id))->toBe(['row_version' => 1, 'account_revision' => 0]);

    setPendingTarget($owner, $id, 5);
    $same = setPendingTarget($owner, $id, 5, baseVersion: 2);

    expect($same['pending_target'])->toBe(['target_days' => 5, 'effective_from' => '2026-09-28'])
        ->and($same['challenge']['row_version'])->toBe(2)
        ->and(pendingTargetVersions($owner, $id))->toBe(['row_version' => 2, 'account_revision' => 1])
        ->and(pendingTargetPeriods($id))->toBe(['2026-09-16' => 3, '2026-09-28' => 5]);

    // A pending target equal to the target in effect is allowed and keeps the target.
    $equal = setPendingTarget($owner, $id, 3, baseVersion: 2);
    expect($equal['pending_target'])->toBe(['target_days' => 3, 'effective_from' => '2026-09-28'])
        ->and(pendingTargetPeriods($id))->toBe(['2026-09-16' => 3, '2026-09-28' => 3]);
});

test('a target outside 1 to 7 is rejected and nothing changes', function () {
    $owner = pendingTargetOwner();
    $id = pendingTargetChallenge($owner);

    foreach ([0, 8, -1] as $targetDays) {
        expect(fn () => setPendingTarget($owner, $id, $targetDays))->toThrow(InvalidTargetDaysException::class);
    }

    expect(pendingTargetPeriods($id))->toBe(['2026-09-16' => 3])
        ->and(pendingTargetVersions($owner, $id))->toBe(['row_version' => 1, 'account_revision' => 0])
        ->and(DB::table('mutation_commands')->count())->toBe(0);
});

test('an archived challenge rejects setting and cancelling a pending target and nothing changes', function () {
    $owner = pendingTargetOwner();
    $id = pendingTargetChallenge($owner, archivedOn: '2026-09-22');

    foreach ([fn () => setPendingTarget($owner, $id, 5), fn () => cancelPendingTarget($owner, $id)] as $write) {
        try {
            $write();
            $this->fail('Expected ChallengeArchivedException was not thrown');
        } catch (ChallengeArchivedException $e) {
            expect($e->problemCode)->toBe('challenge_archived')
                ->and($e->archivedOn)->toBe('2026-09-22');
        }
    }

    expect(pendingTargetPeriods($id))->toBe(['2026-09-16' => 3])
        ->and(pendingTargetVersions($owner, $id))->toBe(['row_version' => 1, 'account_revision' => 0])
        ->and(DB::table('mutation_commands')->count())->toBe(0);
});

test('replaying a set or cancel returns the stored acknowledgement without a second step', function () {
    $owner = pendingTargetOwner();
    $id = pendingTargetChallenge($owner);
    $setId = (string) Str::uuid();
    $cancelId = (string) Str::uuid();

    $first = setPendingTarget($owner, $id, 5, commandId: $setId);
    $cancelled = cancelPendingTarget($owner, $id, baseVersion: 2, commandId: $cancelId);
    $replayedSet = setPendingTarget($owner, $id, 5, commandId: $setId);
    $replayedCancel = cancelPendingTarget($owner, $id, baseVersion: 2, commandId: $cancelId);

    // The ledger stores JSON, so key order may differ; the values are the stored acknowledgement.
    expect($replayedSet)->toEqual($first)
        ->and($replayedCancel)->toEqual($cancelled)
        ->and(pendingTargetPeriods($id))->toBe(['2026-09-16' => 3])
        ->and(pendingTargetVersions($owner, $id))->toBe(['row_version' => 3, 'account_revision' => 2])
        ->and(DB::table('mutation_commands')->count())->toBe(2);
});

test('a command ID reused with another payload or by another command type is rejected without mutation', function () {
    $owner = pendingTargetOwner();
    $id = pendingTargetChallenge($owner);
    $commandId = (string) Str::uuid();
    setPendingTarget($owner, $id, 5, commandId: $commandId);

    expect(fn () => setPendingTarget($owner, $id, 6, baseVersion: 2, commandId: $commandId))->toThrow(IdempotencyKeyReusedException::class)
        ->and(fn () => cancelPendingTarget($owner, $id, baseVersion: 2, commandId: $commandId))->toThrow(IdempotencyKeyReusedException::class)
        ->and(fn () => app(ArchiveChallengeUseCase::class)->execute(new ArchiveChallengeCommand($owner->id, $id, $commandId, 1, 2)))
        ->toThrow(IdempotencyKeyReusedException::class);

    // An archive command ID cannot be replayed as a pending target change either.
    $archiveId = (string) Str::uuid();
    $other = pendingTargetChallenge($owner);
    app(ArchiveChallengeUseCase::class)->execute(new ArchiveChallengeCommand($owner->id, $other, $archiveId, 1, 1));
    expect(fn () => cancelPendingTarget($owner, $other, commandId: $archiveId))->toThrow(IdempotencyKeyReusedException::class);

    expect(pendingTargetPeriods($id))->toBe(['2026-09-16' => 3, '2026-09-28' => 5])
        ->and((int) DB::table('challenges')->where('id', $id)->value('row_version'))->toBe(2);
});

test('a stale base_version is a version conflict carrying the current snapshot with the target in effect', function () {
    $owner = pendingTargetOwner();
    $id = pendingTargetChallenge($owner);
    setPendingTarget($owner, $id, 7);

    foreach ([fn () => setPendingTarget($owner, $id, 5, baseVersion: 1), fn () => cancelPendingTarget($owner, $id, baseVersion: 1)] as $write) {
        try {
            $write();
            $this->fail('Expected VersionConflictException was not thrown');
        } catch (VersionConflictException $e) {
            expect($e->resourceId)->toBe($id)
                ->and($e->currentVersion)->toBe(2)
                ->and($e->currentSnapshot)->toBe([
                    'id' => $id,
                    'name' => 'Read daily',
                    'description' => null,
                    'start_date' => '2026-09-16',
                    'target_days' => 3,
                    'row_version' => 2,
                    'archived_on' => null,
                ]);
        }
    }

    expect(pendingTargetPeriods($id))->toBe(['2026-09-16' => 3, '2026-09-28' => 7])
        ->and(pendingTargetVersions($owner, $id))->toBe(['row_version' => 2, 'account_revision' => 1]);
});

test('a stale data epoch or a closed write fence changes nothing', function () {
    $owner = pendingTargetOwner(epoch: 2);
    $id = pendingTargetChallenge($owner);

    expect(fn () => setPendingTarget($owner, $id, 5, dataEpoch: 1))->toThrow(StaleDataEpochException::class)
        ->and(fn () => cancelPendingTarget($owner, $id, dataEpoch: 1))->toThrow(StaleDataEpochException::class);

    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'locked_for_import']);
    expect(fn () => setPendingTarget($owner, $id, 5, dataEpoch: 2))->toThrow(WriteFenceActiveException::class)
        ->and(fn () => cancelPendingTarget($owner, $id, dataEpoch: 2))->toThrow(WriteFenceActiveException::class);

    expect(pendingTargetPeriods($id))->toBe(['2026-09-16' => 3])
        ->and(pendingTargetVersions($owner, $id))->toBe(['row_version' => 1, 'account_revision' => 0])
        ->and(DB::table('mutation_commands')->count())->toBe(0);
});

test('another owner challenge is not found and unchanged', function () {
    $owner = pendingTargetOwner();
    // Only one owner can exist; another account with its own state stands for another owner.
    $other = pendingTargetOwner(isOwner: false);
    $id = pendingTargetChallenge($owner);

    expect(setPendingTarget($other, $id, 5))->toBeNull()
        ->and(cancelPendingTarget($other, $id))->toBeNull()
        ->and(setPendingTarget($owner, (string) Str::uuid(), 5))->toBeNull()
        ->and(pendingTargetPeriods($id))->toBe(['2026-09-16' => 3])
        ->and(pendingTargetVersions($owner, $id))->toBe(['row_version' => 1, 'account_revision' => 0])
        ->and((int) DB::table('account_states')->where('owner_id', $other->id)->value('account_revision'))->toBe(0);
});

test('a pending target never shows as the target in effect in the list, detail, metadata edit or summary until its Monday', function () {
    $owner = pendingTargetOwner();
    $id = pendingTargetChallenge($owner);
    setPendingTarget($owner, $id, 7);

    $detail = fn () => app(GetChallengeDetailQuery::class)->execute($owner->id, $id);
    $list = fn () => app(GetChallengeListQuery::class)->execute($owner->id)[0];
    $summary = fn () => app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id);

    expect($detail()['target_days'])->toBe(3)
        ->and($list()['target_days'])->toBe(3)
        ->and($list()['week_progress']['target_days'])->toBe(3)
        ->and($summary())->toMatchArray([
            'streak_unit' => 'week',
            'current_target' => 3,
            'pending_target' => ['target_days' => 7, 'effective_from' => '2026-09-28'],
        ]);

    $renamed = app(UpdateChallengeMetadataUseCase::class)->execute(new UpdateChallengeMetadataCommand(
        ownerId: $owner->id, challengeId: $id, commandId: (string) Str::uuid(), dataEpoch: 1, baseVersion: 2, name: 'Read more', description: null,
    ));
    expect($renamed['challenge']['target_days'])->toBe(3);
    try {
        app(UpdateChallengeMetadataUseCase::class)->execute(new UpdateChallengeMetadataCommand(
            ownerId: $owner->id, challengeId: $id, commandId: (string) Str::uuid(), dataEpoch: 1, baseVersion: 1, name: 'Stale', description: null,
        ));
        $this->fail('Expected VersionConflictException was not thrown');
    } catch (VersionConflictException $e) {
        expect($e->currentSnapshot['target_days'])->toBe(3);
    }
    try {
        app(ArchiveChallengeUseCase::class)->execute(new ArchiveChallengeCommand($owner->id, $id, (string) Str::uuid(), 1, 1));
        $this->fail('Expected VersionConflictException was not thrown');
    } catch (VersionConflictException $e) {
        expect($e->currentSnapshot['target_days'])->toBe(3);
    }

    // Monday 2026-09-28 00:00 account-local: the pending target is the target in effect.
    pendingTargetClock('2026-09-27T17:00:00+00:00');
    expect($detail()['target_days'])->toBe(7)
        ->and($list()['target_days'])->toBe(7)
        ->and($summary())->toMatchArray(['streak_unit' => 'day', 'current_target' => 7, 'pending_target' => null]);
});

test('every real pending target change steps row_version and account_revision exactly once', function () {
    $owner = pendingTargetOwner();
    $id = pendingTargetChallenge($owner);
    $other = pendingTargetChallenge($owner);

    setPendingTarget($owner, $id, 2);
    setPendingTarget($owner, $other, 7);
    setPendingTarget($owner, $id, 4, baseVersion: 2);
    cancelPendingTarget($owner, $other, baseVersion: 2);

    expect((int) DB::table('challenges')->where('id', $id)->value('row_version'))->toBe(3)
        ->and((int) DB::table('challenges')->where('id', $other)->value('row_version'))->toBe(3)
        ->and((int) DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(4)
        ->and(pendingTargetPeriods($id))->toBe(['2026-09-16' => 3, '2026-09-28' => 4])
        ->and(pendingTargetPeriods($other))->toBe(['2026-09-16' => 3]);
});

test('a challenge without a stored period keeps its default target in effect when a pending target is set', function () {
    $owner = pendingTargetOwner();
    $id = pendingTargetChallenge($owner);
    DB::table('challenge_target_periods')->where('challenge_id', $id)->delete();

    $result = setPendingTarget($owner, $id, 5);

    expect(pendingTargetPeriods($id))->toBe(['2026-09-16' => 1, '2026-09-28' => 5])
        ->and($result['challenge']['target_days'])->toBe(1)
        ->and(app(GetChallengeDetailQuery::class)->execute($owner->id, $id)['target_days'])->toBe(1);
});

<?php

use App\Models\User;
use App\Modules\Challenges\Application\Commands\MarkCompletionCommand;
use App\Modules\Challenges\Application\UseCases\MarkCompletionUseCase;
use App\Modules\Challenges\Domain\Exceptions\ChallengeArchivedException;
use App\Modules\Challenges\Domain\Exceptions\IdempotencyKeyReusedException;
use App\Modules\Challenges\Domain\Exceptions\InvalidCompletionDayException;
use App\Modules\Challenges\Domain\Exceptions\StaleDataEpochException;
use App\Modules\Challenges\Domain\Exceptions\VersionConflictException;
use App\Modules\Challenges\Domain\Exceptions\WriteFenceActiveException;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

function completionClock(string $instant): void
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
    // Monday 2026-09-21 in the account's UTC+7 timezone.
    completionClock('2026-09-20T20:00:00+00:00');
});

function completionOwner(int $epoch = 1, string $writeState = 'open', bool $isOwner = true): User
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

function completionChallenge(User $owner, string $startDate = '2026-09-19'): string
{
    $id = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id,
        'owner_id' => $owner->id,
        'name' => 'Stretch each day',
        'start_date' => $startDate,
        'row_version' => 1,
        'created_at' => now(),
        'updated_at' => now(),
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id,
        'challenge_id' => $id,
        'target_days' => 4,
        'effective_from' => $startDate,
        'created_at' => now(),
        'updated_at' => now(),
    ]);

    return $id;
}

function completionCommand(User $owner, string $challengeId, string $date = '2026-09-21', bool $isDone = true, ?string $commandId = null, int $dataEpoch = 1, int $baseVersion = 0): MarkCompletionCommand
{
    return new MarkCompletionCommand(
        ownerId: $owner->id,
        challengeId: $challengeId,
        localDate: $date,
        commandId: $commandId ?? (string) Str::uuid(),
        dataEpoch: $dataEpoch,
        isDone: $isDone,
        baseCompletionVersion: $baseVersion,
    );
}

function completionRecord(User $owner, string $challengeId, string $date, bool $isDone, int $completionVersion, ?string $journal = null, int $journalVersion = 0, int $rowVersion = 1): void
{
    DB::table('challenge_daily_records')->insert([
        'owner_id' => $owner->id,
        'challenge_id' => $challengeId,
        'local_date' => $date,
        'is_done' => $isDone,
        'completion_version' => $completionVersion,
        'journal' => $journal,
        'journal_version' => $journalVersion,
        'row_version' => $rowVersion,
        'created_at' => now(),
        'updated_at' => now(),
    ]);
}

function completionRevision(User $owner): int
{
    return (int) DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision');
}

test('Done for account-today records one completion without a journal and returns the shared projection', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);

    $result = app(MarkCompletionUseCase::class)->execute(completionCommand($owner, $challengeId));

    $row = DB::table('challenge_daily_records')->where('challenge_id', $challengeId)->sole();
    expect($row->local_date)->toBe('2026-09-21')
        ->and((bool) $row->is_done)->toBeTrue()
        ->and((int) $row->completion_version)->toBe(1)
        ->and($row->journal)->toBeNull()
        ->and((int) $row->journal_version)->toBe(0)
        ->and((int) $row->row_version)->toBe(1)
        ->and(completionRevision($owner))->toBe(1)
        ->and($result)->toBe([
            'completion' => [
                'challenge_id' => $challengeId,
                'local_date' => '2026-09-21',
                'is_done' => true,
                'completion_version' => 1,
            ],
            'week_progress' => [
                'start_date' => '2026-09-21',
                'end_date' => '2026-09-27',
                'done_days' => 1,
                'target_days' => 4,
            ],
            'account_revision' => 1,
            'data_epoch' => 1,
        ]);
});

test('Done on a journaled day changes only completion fields and keeps journal text and version', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);
    DB::table('challenge_daily_records')->insert([
        'owner_id' => $owner->id,
        'challenge_id' => $challengeId,
        'local_date' => '2026-09-21',
        'is_done' => false,
        'completion_version' => 0,
        'journal' => 'Wrote first',
        'journal_version' => 3,
        'row_version' => 3,
        'created_at' => now(),
        'updated_at' => now(),
    ]);

    $result = app(MarkCompletionUseCase::class)->execute(completionCommand($owner, $challengeId));

    $row = DB::table('challenge_daily_records')->where('challenge_id', $challengeId)->sole();
    expect((bool) $row->is_done)->toBeTrue()
        ->and((int) $row->completion_version)->toBe(1)
        ->and((int) $row->row_version)->toBe(4)
        ->and($row->journal)->toBe('Wrote first')
        ->and((int) $row->journal_version)->toBe(3)
        ->and($result['completion']['completion_version'])->toBe(1)
        ->and($result['account_revision'])->toBe(1);
});

test('repeated Done with a new command converges without another completion, version or revision', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);
    $useCase = app(MarkCompletionUseCase::class);

    $first = $useCase->execute(completionCommand($owner, $challengeId));
    $second = $useCase->execute(completionCommand($owner, $challengeId));

    $row = DB::table('challenge_daily_records')->where('challenge_id', $challengeId)->sole();
    expect($second)->toBe($first)
        ->and((int) $row->completion_version)->toBe(1)
        ->and((int) $row->row_version)->toBe(1)
        ->and(completionRevision($owner))->toBe(1)
        ->and($second['week_progress']['done_days'])->toBe(1)
        ->and(DB::table('mutation_commands')->where('owner_id', $owner->id)->count())->toBe(2);
});

test('backfill records Done for a past day of the current week and updates the current-week projection', function () {
    // Thursday 2026-09-24 in UTC+7; the week is 2026-09-21..27.
    completionClock('2026-09-24T03:00:00+00:00');
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);

    $result = app(MarkCompletionUseCase::class)->execute(completionCommand($owner, $challengeId, '2026-09-22'));

    $row = DB::table('challenge_daily_records')->where('challenge_id', $challengeId)->sole();
    expect($row->local_date)->toBe('2026-09-22')
        ->and((bool) $row->is_done)->toBeTrue()
        ->and((int) $row->completion_version)->toBe(1)
        ->and(completionRevision($owner))->toBe(1)
        ->and($result['completion'])->toBe([
            'challenge_id' => $challengeId,
            'local_date' => '2026-09-22',
            'is_done' => true,
            'completion_version' => 1,
        ])
        ->and($result['week_progress'])->toBe([
            'start_date' => '2026-09-21',
            'end_date' => '2026-09-27',
            'done_days' => 1,
            'target_days' => 4,
        ]);
});

test('backfill of a day in an earlier week is stored without changing the current-week projection', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner, '2026-09-10');

    $result = app(MarkCompletionUseCase::class)->execute(completionCommand($owner, $challengeId, '2026-09-15'));

    expect(DB::table('challenge_daily_records')->where('challenge_id', $challengeId)->where('local_date', '2026-09-15')->value('is_done'))->toBeTrue()
        ->and($result['completion']['local_date'])->toBe('2026-09-15')
        ->and($result['week_progress']['done_days'])->toBe(0)
        ->and(completionRevision($owner))->toBe(1);
});

test('the start date and account-today are accepted; earlier, future and malformed days are rejected without changes', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);
    $useCase = app(MarkCompletionUseCase::class);

    expect($useCase->execute(completionCommand($owner, $challengeId, '2026-09-19'))['completion']['is_done'])->toBeTrue()
        ->and($useCase->execute(completionCommand($owner, $challengeId, '2026-09-21'))['completion']['is_done'])->toBeTrue();
    $records = DB::table('challenge_daily_records')->count();
    $revision = completionRevision($owner);
    $commands = DB::table('mutation_commands')->count();

    foreach (['2026-09-18', '2026-09-22', '2027-01-01', '2026-02-30', '2026-9-21', "2026-09-21\0", 'today', ''] as $date) {
        foreach ([true, false] as $isDone) {
            try {
                $useCase->execute(completionCommand($owner, $challengeId, $date, $isDone));
                $this->fail("Expected {$date} to be rejected");
            } catch (InvalidCompletionDayException $exception) {
                expect($exception->field)->toBe('local_date');
            }
        }
    }

    expect(DB::table('challenge_daily_records')->count())->toBe($records)
        ->and(DB::table('mutation_commands')->count())->toBe($commands)
        ->and(completionRevision($owner))->toBe($revision);
});

test('Done is rejected when account-today is before the challenge start date', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner, '2026-09-22');

    try {
        app(MarkCompletionUseCase::class)->execute(completionCommand($owner, $challengeId));
        $this->fail('Expected a day before the start date to be rejected');
    } catch (InvalidCompletionDayException $exception) {
        expect($exception->field)->toBe('local_date');
    }

    expect(DB::table('challenge_daily_records')->count())->toBe(0);
});

test('undo of a Done day with a journal keeps the journal and advances completion, row and account versions once', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);
    completionRecord($owner, $challengeId, '2026-09-20', true, 1, 'Kept context', 2, 3);
    $before = completionRevision($owner);

    $result = app(MarkCompletionUseCase::class)->execute(completionCommand($owner, $challengeId, '2026-09-20', false, baseVersion: 1));

    $row = DB::table('challenge_daily_records')->where('challenge_id', $challengeId)->sole();
    expect((bool) $row->is_done)->toBeFalse()
        ->and((int) $row->completion_version)->toBe(2)
        ->and((int) $row->row_version)->toBe(4)
        ->and($row->journal)->toBe('Kept context')
        ->and((int) $row->journal_version)->toBe(2)
        ->and(completionRevision($owner))->toBe($before + 1)
        ->and($result['completion'])->toBe([
            'challenge_id' => $challengeId,
            'local_date' => '2026-09-20',
            'is_done' => false,
            'completion_version' => 2,
        ]);
});

test('undo then Done again of today updates the current-week projection each time', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);
    $useCase = app(MarkCompletionUseCase::class);

    expect($useCase->execute(completionCommand($owner, $challengeId))['week_progress']['done_days'])->toBe(1);
    $undone = $useCase->execute(completionCommand($owner, $challengeId, isDone: false, baseVersion: 1));
    expect($undone['week_progress']['done_days'])->toBe(0)
        ->and($undone['completion']['completion_version'])->toBe(2);
    $redone = $useCase->execute(completionCommand($owner, $challengeId, baseVersion: 2));
    expect($redone['week_progress']['done_days'])->toBe(1)
        ->and($redone['completion']['completion_version'])->toBe(3)
        ->and(completionRevision($owner))->toBe(3);
});

test('a change equal to the stored state converges from a stale base without a version step', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);
    completionRecord($owner, $challengeId, '2026-09-20', true, 3);
    completionRecord($owner, $challengeId, '2026-09-19', false, 2, 'Note', 1, 4);
    $useCase = app(MarkCompletionUseCase::class);

    $done = $useCase->execute(completionCommand($owner, $challengeId, '2026-09-20', true, baseVersion: 0));
    $undone = $useCase->execute(completionCommand($owner, $challengeId, '2026-09-19', false, baseVersion: 1));

    expect($done['completion'])->toMatchArray(['is_done' => true, 'completion_version' => 3])
        ->and($undone['completion'])->toMatchArray(['is_done' => false, 'completion_version' => 2])
        ->and(DB::table('challenge_daily_records')->where('local_date', '2026-09-20')->value('row_version'))->toBe(1)
        ->and(DB::table('challenge_daily_records')->where('local_date', '2026-09-19')->value('row_version'))->toBe(4)
        ->and(completionRevision($owner))->toBe(0)
        ->and(DB::table('mutation_commands')->where('owner_id', $owner->id)->count())->toBe(2);
});

test('undo of a day without a record converges without creating one and reports completion_version 0', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);

    $result = app(MarkCompletionUseCase::class)->execute(completionCommand($owner, $challengeId, '2026-09-20', false));

    expect(DB::table('challenge_daily_records')->count())->toBe(0)
        ->and(completionRevision($owner))->toBe(0)
        ->and($result['completion'])->toBe([
            'challenge_id' => $challengeId,
            'local_date' => '2026-09-20',
            'is_done' => false,
            'completion_version' => 0,
        ]);
});

test('an opposite change from a stale base is a version conflict with the current snapshot and changes nothing', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);
    // Another device marked Done (v1) then undid it (v2); this device still saw v1 Done and undoes.
    completionRecord($owner, $challengeId, '2026-09-20', true, 3, 'Text', 1, 5);
    $useCase = app(MarkCompletionUseCase::class);

    foreach ([[false, 2], [false, 0], [false, 4]] as [$isDone, $base]) {
        try {
            $useCase->execute(completionCommand($owner, $challengeId, '2026-09-20', $isDone, baseVersion: $base));
            $this->fail('Expected a version conflict');
        } catch (VersionConflictException $exception) {
            expect($exception->resourceId)->toBe($challengeId)
                ->and($exception->currentVersion)->toBe(3)
                ->and($exception->currentSnapshot)->toBe([
                    'challenge_id' => $challengeId,
                    'local_date' => '2026-09-20',
                    'is_done' => true,
                    'completion_version' => 3,
                ]);
        }
    }
    // Done on a day without a record from a nonzero base is also stale.
    expect(fn () => $useCase->execute(completionCommand($owner, $challengeId, '2026-09-21', true, baseVersion: 1)))
        ->toThrow(VersionConflictException::class);

    $row = DB::table('challenge_daily_records')->where('challenge_id', $challengeId)->sole();
    expect((bool) $row->is_done)->toBeTrue()
        ->and((int) $row->completion_version)->toBe(3)
        ->and((int) $row->row_version)->toBe(5)
        ->and($row->journal)->toBe('Text')
        ->and(completionRevision($owner))->toBe(0)
        ->and(DB::table('mutation_commands')->count())->toBe(0);
});

/**
 * Device A undid today's Done (v1 → v2) while device B still showed today not Done at v0;
 * B's Done from that stale view conflicts. Returns the conflict snapshot.
 *
 * @return array<string, mixed>
 */
function completionStaleDoneConflict(User $owner, string $challengeId): array
{
    completionRecord($owner, $challengeId, '2026-09-21', true, 1, 'Kept', 1, 2);
    $useCase = app(MarkCompletionUseCase::class);
    $undo = $useCase->execute(completionCommand($owner, $challengeId, isDone: false, baseVersion: 1));
    expect($undo['week_progress']['done_days'])->toBe(0);

    try {
        $useCase->execute(completionCommand($owner, $challengeId, isDone: true, baseVersion: 0));
    } catch (VersionConflictException $exception) {
        return $exception->currentSnapshot;
    }

    throw new RuntimeException('Expected the stale Done to conflict');
}

test('a resolution from the conflict snapshot version with the current epoch applies once and returns the recomputed week progress', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);
    $snapshot = completionStaleDoneConflict($owner, $challengeId);
    expect($snapshot)->toBe([
        'challenge_id' => $challengeId,
        'local_date' => '2026-09-21',
        'is_done' => false,
        'completion_version' => 2,
    ])->and(completionRevision($owner))->toBe(1);

    $resolution = completionCommand($owner, $challengeId, isDone: true, dataEpoch: 1, baseVersion: $snapshot['completion_version']);
    $useCase = app(MarkCompletionUseCase::class);
    $result = $useCase->execute($resolution);

    expect($result)->toBe([
        'completion' => [
            'challenge_id' => $challengeId,
            'local_date' => '2026-09-21',
            'is_done' => true,
            'completion_version' => 3,
        ],
        'week_progress' => [
            'start_date' => '2026-09-21',
            'end_date' => '2026-09-27',
            'done_days' => 1,
            'target_days' => 4,
        ],
        'account_revision' => 2,
        'data_epoch' => 1,
    ]);
    // A retry of the same resolution replays instead of applying twice.
    expect($useCase->execute($resolution))->toEqual($result);

    $row = DB::table('challenge_daily_records')->where('challenge_id', $challengeId)->sole();
    expect((bool) $row->is_done)->toBeTrue()
        ->and((int) $row->completion_version)->toBe(3)
        ->and($row->journal)->toBe('Kept')
        ->and((int) $row->journal_version)->toBe(1)
        ->and(completionRevision($owner))->toBe(2)
        ->and(DB::table('mutation_commands')->count())->toBe(2);
});

test('a resolution whose base was overtaken by another opposite change is a new version conflict without mutation', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);
    $snapshot = completionStaleDoneConflict($owner, $challengeId);
    $useCase = app(MarkCompletionUseCase::class);
    // A third device marks Done (v3) and undoes it again (v4) before the owner's choice arrives.
    $useCase->execute(completionCommand($owner, $challengeId, isDone: true, baseVersion: 2));
    $useCase->execute(completionCommand($owner, $challengeId, isDone: false, baseVersion: 3));
    $commands = DB::table('mutation_commands')->count();
    $revision = completionRevision($owner);

    try {
        $useCase->execute(completionCommand($owner, $challengeId, isDone: true, baseVersion: $snapshot['completion_version']));
        $this->fail('Expected the overtaken resolution to conflict');
    } catch (VersionConflictException $exception) {
        expect($exception->currentVersion)->toBe(4)
            ->and($exception->currentSnapshot)->toBe([
                'challenge_id' => $challengeId,
                'local_date' => '2026-09-21',
                'is_done' => false,
                'completion_version' => 4,
            ]);
    }

    $row = DB::table('challenge_daily_records')->where('challenge_id', $challengeId)->sole();
    expect((bool) $row->is_done)->toBeFalse()
        ->and((int) $row->completion_version)->toBe(4)
        ->and($row->journal)->toBe('Kept')
        ->and(completionRevision($owner))->toBe($revision)
        ->and(DB::table('mutation_commands')->count())->toBe($commands);

    // Choosing again from the newer snapshot applies.
    expect($useCase->execute(completionCommand($owner, $challengeId, isDone: true, baseVersion: 4))['completion'])
        ->toMatchArray(['is_done' => true, 'completion_version' => 5]);
});

test('a resolution with a stale data epoch is rejected without mutation', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);
    $snapshot = completionStaleDoneConflict($owner, $challengeId);
    DB::table('account_states')->where('owner_id', $owner->id)->update(['data_epoch' => 2]);
    $commands = DB::table('mutation_commands')->count();

    expect(fn () => app(MarkCompletionUseCase::class)->execute(
        completionCommand($owner, $challengeId, isDone: true, dataEpoch: 1, baseVersion: $snapshot['completion_version']),
    ))->toThrow(StaleDataEpochException::class);

    $row = DB::table('challenge_daily_records')->where('challenge_id', $challengeId)->sole();
    expect((bool) $row->is_done)->toBeFalse()
        ->and((int) $row->completion_version)->toBe(2)
        ->and(completionRevision($owner))->toBe(1)
        ->and(DB::table('mutation_commands')->count())->toBe($commands);
});

test('the same command ID with another base version is a reused key, not a replay', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);
    $useCase = app(MarkCompletionUseCase::class);
    $commandId = (string) Str::uuid();

    $useCase->execute(completionCommand($owner, $challengeId, commandId: $commandId));
    expect(fn () => $useCase->execute(completionCommand($owner, $challengeId, commandId: $commandId, baseVersion: 1)))
        ->toThrow(IdempotencyKeyReusedException::class);
    expect(completionRevision($owner))->toBe(1);
});

test('an identical command replays its acknowledgement and a reused command ID with another payload is rejected', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);
    $otherChallengeId = completionChallenge($owner);
    $useCase = app(MarkCompletionUseCase::class);
    $commandId = (string) Str::uuid();

    $first = $useCase->execute(completionCommand($owner, $challengeId, commandId: $commandId));
    // The ledger stores jsonb, so the replay keeps values but not key order.
    expect($useCase->execute(completionCommand($owner, $challengeId, commandId: $commandId)))->toEqual($first)
        ->and(DB::table('mutation_commands')->where('command_id', $commandId)->count())->toBe(1);

    expect(fn () => $useCase->execute(completionCommand($owner, $otherChallengeId, commandId: $commandId)))
        ->toThrow(IdempotencyKeyReusedException::class);
    expect(DB::table('challenge_daily_records')->where('challenge_id', $otherChallengeId)->count())->toBe(0)
        ->and(completionRevision($owner))->toBe(1);
});

test('a journal command ID cannot be replayed as a Done command', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);
    $commandId = (string) Str::uuid();
    DB::table('mutation_commands')->insert([
        'owner_id' => $owner->id,
        'data_epoch' => 1,
        'command_id' => $commandId,
        'command_type' => 'save_challenge_journal',
        'request_hash' => hash('sha256', 'journal'),
        'resource_id' => $challengeId,
        'response_payload' => '{}',
        'response_status' => 200,
        'created_at' => now(),
    ]);

    expect(fn () => app(MarkCompletionUseCase::class)->execute(completionCommand($owner, $challengeId, commandId: $commandId)))
        ->toThrow(IdempotencyKeyReusedException::class);
    expect(DB::table('challenge_daily_records')->count())->toBe(0);
});

test('stale data epoch and closed write state reject Done without state changes', function () {
    $owner = completionOwner(writeState: 'locked_for_import');
    $challengeId = completionChallenge($owner);
    $useCase = app(MarkCompletionUseCase::class);

    expect(fn () => $useCase->execute(completionCommand($owner, $challengeId)))
        ->toThrow(WriteFenceActiveException::class);
    DB::table('account_states')->where('owner_id', $owner->id)->update(['write_state' => 'open', 'data_epoch' => 2]);
    expect(fn () => $useCase->execute(completionCommand($owner, $challengeId)))
        ->toThrow(StaleDataEpochException::class);

    expect(DB::table('challenge_daily_records')->count())->toBe(0)
        ->and(DB::table('mutation_commands')->count())->toBe(0)
        ->and(completionRevision($owner))->toBe(0);
});

test('an owner cannot mark Done on another owner challenge', function () {
    $owner = completionOwner();
    $other = completionOwner(isOwner: false);
    $challengeId = completionChallenge($owner);

    expect(app(MarkCompletionUseCase::class)->execute(completionCommand($other, $challengeId)))->toBeNull()
        ->and(DB::table('challenge_daily_records')->count())->toBe(0)
        ->and(DB::table('mutation_commands')->count())->toBe(0)
        ->and(completionRevision($other))->toBe(0);
});

test('Done or undo after the archive date is rejected as after_archive without a record, version or revision change', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);
    DB::table('challenges')->where('id', $challengeId)->update(['archived_on' => '2026-09-20', 'row_version' => 2]);
    completionRecord($owner, $challengeId, '2026-09-20', true, 1);

    foreach ([['2026-09-21', true], ['2026-09-21', false], ['2026-09-22', true]] as [$date, $isDone]) {
        try {
            app(MarkCompletionUseCase::class)->execute(completionCommand($owner, $challengeId, $date, $isDone));
            $this->fail("Expected after_archive for {$date}");
        } catch (ChallengeArchivedException $exception) {
            expect($exception->problemCode)->toBe('after_archive')
                ->and($exception->archivedOn)->toBe('2026-09-20');
        }
    }

    expect(DB::table('challenge_daily_records')->where('challenge_id', $challengeId)->pluck('local_date')->all())->toBe(['2026-09-20'])
        ->and((int) DB::table('challenges')->where('id', $challengeId)->value('row_version'))->toBe(2)
        ->and(completionRevision($owner))->toBe(0)
        ->and(DB::table('mutation_commands')->count())->toBe(0);
});

test('every day from the start date to the archive date stays writable for backfill and undo', function () {
    $owner = completionOwner();
    $challengeId = completionChallenge($owner);
    DB::table('challenges')->where('id', $challengeId)->update(['archived_on' => '2026-09-20']);
    $useCase = app(MarkCompletionUseCase::class);

    $backfill = $useCase->execute(completionCommand($owner, $challengeId, '2026-09-19'));
    $archiveDay = $useCase->execute(completionCommand($owner, $challengeId, '2026-09-20'));
    $undo = $useCase->execute(completionCommand($owner, $challengeId, '2026-09-20', false, baseVersion: 1));

    expect($backfill['completion'])->toMatchArray(['local_date' => '2026-09-19', 'is_done' => true, 'completion_version' => 1])
        ->and($archiveDay['completion'])->toMatchArray(['local_date' => '2026-09-20', 'is_done' => true, 'completion_version' => 1])
        ->and($undo['completion'])->toMatchArray(['local_date' => '2026-09-20', 'is_done' => false, 'completion_version' => 2])
        ->and(completionRevision($owner))->toBe(3);
    expect(fn () => $useCase->execute(completionCommand($owner, $challengeId, '2026-09-18')))
        ->toThrow(InvalidCompletionDayException::class);
});

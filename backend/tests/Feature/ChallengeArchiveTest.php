<?php

use App\Models\User;
use App\Modules\Challenges\Application\Commands\ArchiveChallengeCommand;
use App\Modules\Challenges\Application\UseCases\ArchiveChallengeUseCase;
use App\Modules\Challenges\Application\UseCases\GetChallengeProgressSummaryQuery;
use App\Modules\Challenges\Domain\Exceptions\ChallengeArchivedException;
use App\Modules\Challenges\Domain\Exceptions\IdempotencyKeyReusedException;
use App\Modules\Challenges\Domain\Exceptions\StaleDataEpochException;
use App\Modules\Challenges\Domain\Exceptions\VersionConflictException;
use App\Modules\Challenges\Domain\Exceptions\WriteFenceActiveException;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

function archiveClock(string $instant): void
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
    // 2026-09-23 06:00 in the account's UTC+7 timezone, while the server's UTC date is still 2026-09-22.
    archiveClock('2026-09-22T23:00:00+00:00');
});

function archiveOwner(int $epoch = 1, string $writeState = 'open', bool $isOwner = true): User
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

function archiveChallengeRow(User $owner, string $startDate = '2026-09-16', int $rowVersion = 1): string
{
    $id = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id,
        'owner_id' => $owner->id,
        'name' => 'Run each morning',
        'description' => 'Five kilometres',
        'start_date' => $startDate,
        'row_version' => $rowVersion,
        'created_at' => '2026-09-16 01:00:00',
        'updated_at' => '2026-09-16 01:00:00',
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

function archiveCommand(User $owner, string $challengeId, int $baseVersion = 1, ?string $commandId = null, int $dataEpoch = 1): ArchiveChallengeCommand
{
    return new ArchiveChallengeCommand(
        ownerId: $owner->id,
        challengeId: $challengeId,
        commandId: $commandId ?? (string) Str::uuid(),
        dataEpoch: $dataEpoch,
        baseVersion: $baseVersion,
    );
}

function archiveRevision(User $owner): int
{
    return (int) DB::table('account_states')->where('owner_id', $owner->id)->value('account_revision');
}

function archiveTargetPeriod(User $owner, string $challengeId, string $effectiveFrom, int $targetDays): void
{
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id,
        'challenge_id' => $challengeId,
        'target_days' => $targetDays,
        'effective_from' => $effectiveFrom,
        'created_at' => now(),
        'updated_at' => now(),
    ]);
}

test('archive dates the challenge by the account-today of the time context, not the server date, and steps versions once', function () {
    $owner = archiveOwner();
    $id = archiveChallengeRow($owner);

    $result = app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, $id));

    $row = DB::table('challenges')->where('id', $id)->sole();
    expect($row->archived_on)->toBe('2026-09-23')
        ->and((int) $row->row_version)->toBe(2)
        ->and($row->name)->toBe('Run each morning')
        ->and($row->description)->toBe('Five kilometres')
        ->and($row->start_date)->toBe('2026-09-16')
        ->and(archiveRevision($owner))->toBe(1)
        ->and($result['challenge'])->toMatchArray([
            'id' => $id,
            'name' => 'Run each morning',
            'description' => 'Five kilometres',
            'start_date' => '2026-09-16',
            'target_days' => 4,
            'row_version' => 2,
            'archived_on' => '2026-09-23',
        ])
        ->and($result['account_revision'])->toBe(1)
        ->and($result['data_epoch'])->toBe(1);
    $ledger = DB::table('mutation_commands')->where('owner_id', $owner->id)->sole();
    expect($ledger->command_type)->toBe('archive_challenge')
        ->and($ledger->resource_id)->toBe($id);
});

test('archive on the start date keeps that single day inside the range', function () {
    $owner = archiveOwner();
    $id = archiveChallengeRow($owner, '2026-09-23');

    $result = app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, $id));

    expect($result['challenge']['archived_on'])->toBe('2026-09-23')
        ->and($result['challenge']['start_date'])->toBe('2026-09-23')
        ->and(DB::table('challenges')->where('id', $id)->value('archived_on'))->toBe('2026-09-23');
});

test('archive keeps completions, journals and target periods up to the archive date and removes later ones', function () {
    $owner = archiveOwner();
    $id = archiveChallengeRow($owner);
    archiveTargetPeriod($owner, $id, '2026-09-21', 5);
    archiveTargetPeriod($owner, $id, '2026-09-23', 6);
    archiveTargetPeriod($owner, $id, '2026-09-24', 2);
    archiveTargetPeriod($owner, $id, '2026-09-28', 7);
    foreach (['2026-09-16' => 'First day', '2026-09-23' => 'Last day'] as $date => $journal) {
        DB::table('challenge_daily_records')->insert([
            'owner_id' => $owner->id, 'challenge_id' => $id, 'local_date' => $date, 'is_done' => true,
            'completion_version' => 1, 'journal' => $journal, 'journal_version' => 1, 'row_version' => 1,
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    $result = app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, $id));

    $periods = DB::table('challenge_target_periods')->where('challenge_id', $id)->orderBy('effective_from')
        ->get(['effective_from', 'target_days'])->map(fn ($period): array => [(string) $period->effective_from, (int) $period->target_days])->all();
    // The kept mid-week period of the archive date only takes effect the following Monday, so the
    // target in effect for the archive week is the Monday period (Story 3.5), never the latest row.
    expect($periods)->toBe([['2026-09-16', 4], ['2026-09-21', 5], ['2026-09-23', 6]])
        ->and($result['challenge']['target_days'])->toBe(5);
    $records = DB::table('challenge_daily_records')->where('challenge_id', $id)->orderBy('local_date')->get();
    expect($records)->toHaveCount(2)
        ->and($records->pluck('journal')->all())->toBe(['First day', 'Last day'])
        ->and($records->every(fn ($record): bool => (bool) $record->is_done && (int) $record->completion_version === 1))->toBeTrue();
});

test('an archived challenge cannot be archived again and nothing changes', function () {
    $owner = archiveOwner();
    $id = archiveChallengeRow($owner);
    app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, $id));
    archiveClock('2026-09-25T03:00:00+00:00');

    try {
        app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, $id, baseVersion: 2));
        $this->fail('Expected ChallengeArchivedException was not thrown');
    } catch (ChallengeArchivedException $e) {
        expect($e->problemCode)->toBe('challenge_archived')
            ->and($e->archivedOn)->toBe('2026-09-23');
    }

    $row = DB::table('challenges')->where('id', $id)->sole();
    expect($row->archived_on)->toBe('2026-09-23')
        ->and((int) $row->row_version)->toBe(2)
        ->and(archiveRevision($owner))->toBe(1)
        ->and(DB::table('mutation_commands')->where('owner_id', $owner->id)->count())->toBe(1);
});

test('replaying an archive returns the stored acknowledgement without a second step', function () {
    $owner = archiveOwner();
    $id = archiveChallengeRow($owner);
    $commandId = (string) Str::uuid();

    $first = app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, $id, commandId: $commandId));
    archiveClock('2026-09-25T03:00:00+00:00');
    $replay = app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, $id, commandId: $commandId));

    // The ledger stores jsonb, so the replay matches by value, not by key order.
    expect($replay)->toEqual($first)
        ->and(DB::table('challenges')->where('id', $id)->value('archived_on'))->toBe('2026-09-23')
        ->and((int) DB::table('challenges')->where('id', $id)->value('row_version'))->toBe(2)
        ->and(archiveRevision($owner))->toBe(1)
        ->and(DB::table('mutation_commands')->where('owner_id', $owner->id)->count())->toBe(1);
});

test('a command ID reused with another payload or by another command type is rejected without mutation', function () {
    $owner = archiveOwner();
    $id = archiveChallengeRow($owner);
    $otherId = archiveChallengeRow($owner);
    $commandId = (string) Str::uuid();
    app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, $id, commandId: $commandId));

    expect(fn () => app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, $otherId, commandId: $commandId)))
        ->toThrow(IdempotencyKeyReusedException::class);

    $metadataCommandId = (string) Str::uuid();
    DB::table('mutation_commands')->insert([
        'owner_id' => $owner->id, 'data_epoch' => 1, 'command_id' => $metadataCommandId,
        'command_type' => 'update_challenge_metadata',
        'request_hash' => hash('sha256', (string) json_encode(['base_version' => 1, 'challenge_id' => $otherId], JSON_THROW_ON_ERROR)),
        'resource_id' => $otherId, 'response_payload' => '{}', 'response_status' => 200, 'created_at' => now(),
    ]);
    expect(fn () => app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, $otherId, commandId: $metadataCommandId)))
        ->toThrow(IdempotencyKeyReusedException::class)
        ->and(DB::table('challenges')->where('id', $otherId)->value('archived_on'))->toBeNull()
        ->and(archiveRevision($owner))->toBe(1);
});

test('a stale base_version is a version conflict carrying the current snapshot and archives nothing', function () {
    $owner = archiveOwner();
    $id = archiveChallengeRow($owner, rowVersion: 3);

    try {
        app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, $id, baseVersion: 2));
        $this->fail('Expected VersionConflictException was not thrown');
    } catch (VersionConflictException $e) {
        expect($e->resourceId)->toBe($id)
            ->and($e->currentVersion)->toBe(3)
            ->and($e->currentSnapshot)->toBe([
                'id' => $id,
                'name' => 'Run each morning',
                'description' => 'Five kilometres',
                'start_date' => '2026-09-16',
                'target_days' => 4,
                'row_version' => 3,
                'archived_on' => null,
            ]);
    }

    expect(DB::table('challenges')->where('id', $id)->value('archived_on'))->toBeNull()
        ->and(archiveRevision($owner))->toBe(0)
        ->and(DB::table('mutation_commands')->count())->toBe(0);
});

test('a stale data epoch or a closed write fence archives nothing', function () {
    $stale = archiveOwner(epoch: 2);
    $staleId = archiveChallengeRow($stale);
    expect(fn () => app(ArchiveChallengeUseCase::class)->execute(archiveCommand($stale, $staleId, dataEpoch: 1)))
        ->toThrow(StaleDataEpochException::class);

    $fenced = archiveOwner(writeState: 'locked_for_import', isOwner: false);
    $fencedId = archiveChallengeRow($fenced);
    expect(fn () => app(ArchiveChallengeUseCase::class)->execute(archiveCommand($fenced, $fencedId)))
        ->toThrow(WriteFenceActiveException::class);

    expect(DB::table('challenges')->whereNotNull('archived_on')->count())->toBe(0)
        ->and(DB::table('mutation_commands')->count())->toBe(0)
        ->and(archiveRevision($stale))->toBe(0)
        ->and(archiveRevision($fenced))->toBe(0);
});

test('another owner challenge is not found and stays active', function () {
    $owner = archiveOwner();
    $other = archiveOwner(isOwner: false);
    $id = archiveChallengeRow($owner);

    expect(app(ArchiveChallengeUseCase::class)->execute(archiveCommand($other, $id)))->toBeNull()
        ->and(app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, (string) Str::uuid())))->toBeNull()
        ->and(DB::table('challenges')->where('id', $id)->value('archived_on'))->toBeNull()
        ->and((int) DB::table('challenges')->where('id', $id)->value('row_version'))->toBe(1)
        ->and(archiveRevision($owner))->toBe(0)
        ->and(archiveRevision($other))->toBe(0);
});

test('every real archive steps row_version and account_revision exactly once per challenge', function () {
    $owner = archiveOwner();
    $first = archiveChallengeRow($owner);
    $second = archiveChallengeRow($owner);

    app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, $first));
    $result = app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, $second));

    expect($result['account_revision'])->toBe(2)
        ->and(archiveRevision($owner))->toBe(2)
        ->and(DB::table('challenges')->whereIn('id', [$first, $second])->pluck('row_version')->map(fn ($v): int => (int) $v)->all())->toBe([2, 2]);
});

test('archive removes the pending target in the same transaction and no pending target is left', function () {
    $owner = archiveOwner();
    $id = archiveChallengeRow($owner);
    // Account-today is Wednesday 2026-09-23; the pending target starts Monday 2026-09-28.
    archiveTargetPeriod($owner, $id, '2026-09-28', 7);

    $result = app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, $id));

    expect(DB::table('challenge_target_periods')->where('challenge_id', $id)->pluck('effective_from')->all())->toBe(['2026-09-16'])
        ->and($result['challenge']['target_days'])->toBe(4)
        ->and(app(GetChallengeProgressSummaryQuery::class)->execute($owner->id, $id))
        ->toMatchArray(['current_target' => 4, 'pending_target' => null]);
});

test('a failed archive leaves the pending target in place', function () {
    $owner = archiveOwner();
    $id = archiveChallengeRow($owner);
    archiveTargetPeriod($owner, $id, '2026-09-28', 7);

    // The account revision step runs after the pending target is removed; failing it rolls the archive back.
    DB::listen(function ($query) {
        if (str_starts_with($query->sql, 'update "account_states"')) {
            throw new RuntimeException('Simulated failure after the pending target was removed.');
        }
    });

    expect(fn () => app(ArchiveChallengeUseCase::class)->execute(archiveCommand($owner, $id)))
        ->toThrow(RuntimeException::class, 'Simulated failure');

    expect(DB::table('challenge_target_periods')->where('challenge_id', $id)->orderBy('effective_from')->pluck('effective_from')->all())
        ->toBe(['2026-09-16', '2026-09-28'])
        ->and(DB::table('challenges')->where('id', $id)->value('archived_on'))->toBeNull()
        ->and((int) DB::table('challenges')->where('id', $id)->value('row_version'))->toBe(1)
        ->and(archiveRevision($owner))->toBe(0)
        ->and(DB::table('mutation_commands')->count())->toBe(0);
});

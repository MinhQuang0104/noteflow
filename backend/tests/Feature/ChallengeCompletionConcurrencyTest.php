<?php

use App\Models\User;
use App\Modules\Challenges\Application\Commands\MarkCompletionCommand;
use App\Modules\Challenges\Application\UseCases\MarkCompletionUseCase;
use App\Modules\Challenges\Domain\Exceptions\VersionConflictException;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

beforeEach(function () {
    config(['database.connections.pgsql_second' => config('database.connections.pgsql')]);
    TestCase::assertSafeTestDatabase('pgsql_second');

    $this->app->instance(Clock::class, new class implements Clock
    {
        public function now(): DateTimeImmutable
        {
            return new DateTimeImmutable('2026-09-20T20:00:00+00:00');
        }
    });

    DB::setDefaultConnection('pgsql');
    DB::table('mutation_commands')->delete();
    DB::table('challenge_daily_records')->delete();
    DB::table('challenge_target_periods')->delete();
    DB::table('challenges')->delete();
    DB::table('account_states')->delete();
    DB::table('users')->delete();
});

afterEach(function () {
    TestCase::assertSafeTestDatabase('pgsql_second');

    try {
        DB::connection('pgsql')->rollBack();
    } catch (Throwable) {
    }
    try {
        DB::connection('pgsql_second')->rollBack();
    } catch (Throwable) {
    }

    DB::setDefaultConnection('pgsql');
    DB::disconnect('pgsql_second');

    DB::table('mutation_commands')->delete();
    DB::table('challenge_daily_records')->delete();
    DB::table('challenge_target_periods')->delete();
    DB::table('challenges')->delete();
    DB::table('account_states')->delete();
    DB::table('users')->delete();
});

function completionConcurrencyOwner(): User
{
    $owner = User::create([
        'id' => (string) Str::uuid(),
        'email' => 'completion-concurrency-'.Str::uuid().'@example.com',
        'name' => 'Completion Owner',
        'is_owner' => true,
        'password' => bcrypt('secret'),
    ]);

    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 0,
        'data_epoch' => 1,
        'write_state' => 'open',
    ]);

    return $owner;
}

function completionConcurrencyChallenge(User $owner): string
{
    $id = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id,
        'owner_id' => $owner->id,
        'name' => 'Concurrent Done challenge',
        'start_date' => '2026-09-19',
        'row_version' => 1,
        'created_at' => now(),
        'updated_at' => now(),
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id,
        'challenge_id' => $id,
        'target_days' => 3,
        'effective_from' => '2026-09-19',
        'created_at' => now(),
        'updated_at' => now(),
    ]);

    return $id;
}

function completionConcurrencyCommand(User $owner, string $challengeId, bool $isDone = true, int $base = 0): MarkCompletionCommand
{
    return new MarkCompletionCommand(
        ownerId: $owner->id,
        challengeId: $challengeId,
        localDate: '2026-09-21',
        commandId: (string) Str::uuid(),
        dataEpoch: 1,
        isDone: $isDone,
        baseCompletionVersion: $base,
    );
}

/**
 * Runs the first command in an open transaction on pgsql, proves the second waits on the
 * account-row lock, commits the first, and returns a closure that runs the second on pgsql_second.
 *
 * @return array{0: array<string, mixed>, 1: Closure(): ?array<string, mixed>}
 */
function completionConcurrencyRace(MarkCompletionCommand $first, MarkCompletionCommand $second): array
{
    $conn1 = DB::connection('pgsql');
    $conn2 = DB::connection('pgsql_second');

    $conn1->beginTransaction();
    DB::setDefaultConnection('pgsql');
    $firstResult = app(MarkCompletionUseCase::class)->execute($first);

    $conn2->statement("SET lock_timeout = '200ms'");
    DB::setDefaultConnection('pgsql_second');
    try {
        app(MarkCompletionUseCase::class)->execute($second);
        throw new RuntimeException('Expected the second writer to wait on the account-row lock');
    } catch (QueryException $exception) {
        expect($exception->getCode())->toBe('55P03');
    }
    $conn1->commit();

    return [$firstResult, fn (): ?array => app(MarkCompletionUseCase::class)->execute($second)];
}

function completionConcurrencyDone(User $owner, string $challengeId): void
{
    DB::table('challenge_daily_records')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $challengeId, 'local_date' => '2026-09-21', 'is_done' => true,
        'completion_version' => 1, 'journal' => 'Kept', 'journal_version' => 1, 'row_version' => 2,
        'created_at' => now(), 'updated_at' => now(),
    ]);
}

test('two PostgreSQL Done writers for the same day leave one completion, one version step and one revision step', function () {
    $owner = completionConcurrencyOwner();
    $challengeId = completionConcurrencyChallenge($owner);
    $conn1 = DB::connection('pgsql');
    $conn2 = DB::connection('pgsql_second');
    $secondDevice = completionConcurrencyCommand($owner, $challengeId);

    $conn1->beginTransaction();
    DB::setDefaultConnection('pgsql');
    $first = app(MarkCompletionUseCase::class)->execute(completionConcurrencyCommand($owner, $challengeId));

    $conn2->statement("SET lock_timeout = '200ms'");
    DB::setDefaultConnection('pgsql_second');
    try {
        app(MarkCompletionUseCase::class)->execute($secondDevice);
        $this->fail('Expected the second writer to wait on the account-row lock');
    } catch (QueryException $exception) {
        expect($exception->getCode())->toBe('55P03')
            ->and($exception->getMessage())->toContain('lock timeout');
    }

    $conn1->commit();

    $second = app(MarkCompletionUseCase::class)->execute($secondDevice);

    $rows = $conn2->table('challenge_daily_records')->where('challenge_id', $challengeId)->get();
    expect($first['completion']['completion_version'])->toBe(1)
        ->and($second)->toBe($first)
        ->and($rows)->toHaveCount(1)
        ->and((bool) $rows[0]->is_done)->toBeTrue()
        ->and((int) $rows[0]->completion_version)->toBe(1)
        ->and((int) $rows[0]->row_version)->toBe(1)
        ->and((int) $conn2->table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(1)
        ->and($conn2->table('mutation_commands')->where('owner_id', $owner->id)->count())->toBe(2);
});

test('two PostgreSQL undo writers on the same base leave one version step and keep the journal', function () {
    $owner = completionConcurrencyOwner();
    $challengeId = completionConcurrencyChallenge($owner);
    completionConcurrencyDone($owner, $challengeId);

    [$first, $runSecond] = completionConcurrencyRace(
        completionConcurrencyCommand($owner, $challengeId, false, 1),
        completionConcurrencyCommand($owner, $challengeId, false, 1),
    );
    $second = $runSecond();

    $conn2 = DB::connection('pgsql_second');
    $row = $conn2->table('challenge_daily_records')->where('challenge_id', $challengeId)->sole();
    expect($first['completion'])->toMatchArray(['is_done' => false, 'completion_version' => 2])
        ->and($second['completion'])->toMatchArray(['is_done' => false, 'completion_version' => 2])
        ->and((bool) $row->is_done)->toBeFalse()
        ->and((int) $row->completion_version)->toBe(2)
        ->and((int) $row->row_version)->toBe(3)
        ->and($row->journal)->toBe('Kept')
        ->and((int) $conn2->table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(1);
});

test('two PostgreSQL opposite writers on the same base leave one winner and one version conflict', function () {
    $owner = completionConcurrencyOwner();
    $challengeId = completionConcurrencyChallenge($owner);
    completionConcurrencyDone($owner, $challengeId);

    // Both devices saw Done at version 1: one undoes, the other re-sends Done from that stale view.
    [$first, $runSecond] = completionConcurrencyRace(
        completionConcurrencyCommand($owner, $challengeId, false, 1),
        completionConcurrencyCommand($owner, $challengeId, true, 1),
    );

    try {
        $runSecond();
        $this->fail('Expected the stale opposite writer to conflict');
    } catch (VersionConflictException $exception) {
        expect($exception->currentVersion)->toBe(2)
            ->and($exception->currentSnapshot['is_done'])->toBeFalse();
    }

    $conn2 = DB::connection('pgsql_second');
    $row = $conn2->table('challenge_daily_records')->where('challenge_id', $challengeId)->sole();
    expect($first['completion'])->toMatchArray(['is_done' => false, 'completion_version' => 2])
        ->and((bool) $row->is_done)->toBeFalse()
        ->and((int) $row->completion_version)->toBe(2)
        ->and((int) $conn2->table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(1)
        ->and($conn2->table('mutation_commands')->where('owner_id', $owner->id)->count())->toBe(1);
});

test('the losing device resolves a PostgreSQL opposite race from the conflict snapshot once with one version and revision step', function () {
    $owner = completionConcurrencyOwner();
    $challengeId = completionConcurrencyChallenge($owner);
    completionConcurrencyDone($owner, $challengeId);

    [, $runSecond] = completionConcurrencyRace(
        completionConcurrencyCommand($owner, $challengeId, false, 1),
        completionConcurrencyCommand($owner, $challengeId, true, 1),
    );

    $snapshot = null;
    try {
        $runSecond();
        $this->fail('Expected the stale opposite writer to conflict');
    } catch (VersionConflictException $exception) {
        $snapshot = $exception->currentSnapshot;
    }
    expect($snapshot)->toMatchArray(['is_done' => false, 'completion_version' => 2]);

    // The owner chooses Done again: a new command from the snapshot's version with the current epoch.
    $resolution = completionConcurrencyCommand($owner, $challengeId, true, $snapshot['completion_version']);
    $resolved = app(MarkCompletionUseCase::class)->execute($resolution);
    $replayed = app(MarkCompletionUseCase::class)->execute($resolution);

    $conn2 = DB::connection('pgsql_second');
    $row = $conn2->table('challenge_daily_records')->where('challenge_id', $challengeId)->sole();
    expect($resolved['completion'])->toMatchArray(['is_done' => true, 'completion_version' => 3])
        ->and($resolved['week_progress'])->toMatchArray(['done_days' => 1, 'target_days' => 3])
        ->and($resolved['account_revision'])->toBe(2)
        ->and($replayed)->toEqual($resolved)
        ->and((bool) $row->is_done)->toBeTrue()
        ->and((int) $row->completion_version)->toBe(3)
        ->and($row->journal)->toBe('Kept')
        ->and((int) $row->journal_version)->toBe(1)
        ->and((int) $conn2->table('account_states')->where('owner_id', $owner->id)->value('account_revision'))->toBe(2)
        ->and($conn2->table('mutation_commands')->where('owner_id', $owner->id)->count())->toBe(2);
});

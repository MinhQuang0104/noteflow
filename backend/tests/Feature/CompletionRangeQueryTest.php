<?php

use App\Models\User;
use App\Modules\Challenges\Application\Commands\ArchiveChallengeCommand;
use App\Modules\Challenges\Application\Commands\MarkCompletionCommand;
use App\Modules\Challenges\Application\UseCases\ArchiveChallengeUseCase;
use App\Modules\Challenges\Application\UseCases\GetCompletionsInRangeQuery;
use App\Modules\Challenges\Application\UseCases\MarkCompletionUseCase;
use App\Modules\Events\Application\Commands\CreateEventCommand;
use App\Modules\Events\Application\UseCases\CreateEventUseCase;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

beforeEach(function () {
    $this->app->instance(Clock::class, new class implements Clock
    {
        public function now(): DateTimeImmutable
        {
            // 01:00 on Thursday 3 December 2026 in Ho Chi Minh City is still 2 December in UTC
            // and in America/Los_Angeles.
            return new DateTimeImmutable('2026-12-02T18:00:00+00:00');
        }
    });
});

function completionRangeOwner(bool $isOwner = true): User
{
    $owner = $isOwner ? User::factory()->owner()->create() : User::factory()->create(['is_owner' => false]);
    DB::table('account_states')->updateOrInsert(['owner_id' => $owner->id], [
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 0,
        'data_epoch' => 1,
        'write_state' => 'open',
    ]);

    return $owner;
}

function completionRangeChallenge(User $owner, string $name, ?string $id = null, string $startDate = '2026-11-02'): string
{
    $id ??= (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id, 'owner_id' => $owner->id, 'name' => $name, 'start_date' => $startDate,
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $id, 'target_days' => 3, 'effective_from' => $startDate,
        'created_at' => now(), 'updated_at' => now(),
    ]);

    return $id;
}

/**
 * Done (or undo) through the same use case Today and the history use, so the record is the
 * one a real write stores.
 */
function completionRangeMark(User $owner, string $challengeId, string $date, bool $isDone = true): void
{
    $base = (int) (DB::table('challenge_daily_records')
        ->where('owner_id', $owner->id)
        ->where('challenge_id', $challengeId)
        ->where('local_date', $date)
        ->value('completion_version') ?? 0);

    $result = app(MarkCompletionUseCase::class)->execute(new MarkCompletionCommand(
        ownerId: $owner->id,
        challengeId: $challengeId,
        localDate: $date,
        commandId: (string) Str::uuid(),
        dataEpoch: 1,
        isDone: $isDone,
        baseCompletionVersion: $base,
    ));

    expect($result)->not->toBeNull();
}

/**
 * @return list<string> "local_date name" per item, in response order
 */
function completionRangeDays(User $owner, string $from, string $to): array
{
    return array_map(
        fn (array $item): string => $item['local_date'].' '.$item['challenge_name'],
        app(GetCompletionsInRangeQuery::class)->execute($owner->id, $from, $to)['items'],
    );
}

test('the span uses the account timezone, not the server, database session or device timezone', function () {
    $owner = completionRangeOwner();
    $id = completionRangeChallenge($owner, 'Walk');
    // Account-today is 3 December although the instant is still 2 December in UTC and in America.
    completionRangeMark($owner, $id, '2026-12-03');

    $previousServer = date_default_timezone_get();
    $previousSession = (string) DB::selectOne('SHOW TIME ZONE')->TimeZone;
    date_default_timezone_set('America/Los_Angeles');
    DB::statement("SET TIME ZONE 'America/Los_Angeles'");
    try {
        $onThird = app(GetCompletionsInRangeQuery::class)->execute($owner->id, '2026-12-03', '2026-12-04');
        $onSecond = completionRangeDays($owner, '2026-12-02', '2026-12-03');
    } finally {
        date_default_timezone_set($previousServer);
        DB::statement('SET TIME ZONE '.DB::getPdo()->quote($previousSession));
    }

    expect($onThird)->toBe([
        'timezone' => 'Asia/Ho_Chi_Minh',
        'from' => '2026-12-03',
        'to' => '2026-12-04',
        'items' => [['local_date' => '2026-12-03', 'challenge_id' => $id, 'challenge_name' => 'Walk']],
    ])->and($onSecond)->toBe([]);
});

test('AC-1: from is inclusive, to is exclusive, and Done and backfilled Done records appear on their account-local date', function () {
    $owner = completionRangeOwner();
    $id = completionRangeChallenge($owner, 'Walk');
    completionRangeMark($owner, $id, '2026-12-03');
    // Backfill of earlier days through the history.
    completionRangeMark($owner, $id, '2026-11-30');
    completionRangeMark($owner, $id, '2026-12-01');

    expect(completionRangeDays($owner, '2026-11-30', '2026-12-04'))->toBe(['2026-11-30 Walk', '2026-12-01 Walk', '2026-12-03 Walk'])
        ->and(completionRangeDays($owner, '2026-12-01', '2026-12-03'))->toBe(['2026-12-01 Walk'])
        ->and(completionRangeDays($owner, '2026-11-30', '2026-12-01'))->toBe(['2026-11-30 Walk'])
        ->and(completionRangeDays($owner, '2026-12-02', '2026-12-03'))->toBe([]);
});

test('AC-4: a record that is not Done and a day without a record never appear', function () {
    $owner = completionRangeOwner();
    $id = completionRangeChallenge($owner, 'Walk');
    DB::table('challenge_daily_records')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $id, 'local_date' => '2026-12-01', 'is_done' => false,
        'completion_version' => 0, 'journal' => 'Journal only', 'journal_version' => 1,
        'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);

    expect(completionRangeDays($owner, '2026-11-30', '2026-12-04'))->toBe([]);
});

test('AC-3: an undo removes the record from the next read and a new Done brings it back', function () {
    $owner = completionRangeOwner();
    $id = completionRangeChallenge($owner, 'Walk');
    completionRangeMark($owner, $id, '2026-12-02');
    expect(completionRangeDays($owner, '2026-12-01', '2026-12-04'))->toBe(['2026-12-02 Walk']);

    completionRangeMark($owner, $id, '2026-12-02', false);
    expect(completionRangeDays($owner, '2026-12-01', '2026-12-04'))->toBe([]);

    completionRangeMark($owner, $id, '2026-12-02');
    expect(completionRangeDays($owner, '2026-12-01', '2026-12-04'))->toBe(['2026-12-02 Walk']);
});

test('an archived challenge keeps its Done days up to its archive date', function () {
    $owner = completionRangeOwner();
    $id = completionRangeChallenge($owner, 'Walk');
    completionRangeMark($owner, $id, '2026-11-20');
    completionRangeMark($owner, $id, '2026-12-03');

    $archived = app(ArchiveChallengeUseCase::class)->execute(new ArchiveChallengeCommand(
        ownerId: $owner->id, challengeId: $id, commandId: (string) Str::uuid(), dataEpoch: 1, baseVersion: 1,
    ));

    expect($archived['challenge']['archived_on'] ?? null)->toBe('2026-12-03')
        ->and(completionRangeDays($owner, '2026-11-16', '2026-12-28'))->toBe(['2026-11-20 Walk', '2026-12-03 Walk']);
});

test('AC-4: events never appear', function () {
    $owner = completionRangeOwner();
    app(CreateEventUseCase::class)->execute(new CreateEventCommand(
        ownerId: $owner->id, commandId: (string) Str::uuid(), dataEpoch: 1, name: 'Họp',
        description: null, startLocal: '2026-12-01T09:00', endLocal: '2026-12-01T10:00',
    ));

    expect(completionRangeDays($owner, '2026-11-30', '2026-12-04'))->toBe([]);
});

test('items are ordered by local_date, then challenge name, then challenge_id', function () {
    $owner = completionRangeOwner();
    $first = '00000000-0000-4000-8000-000000000001';
    $second = '00000000-0000-4000-8000-000000000002';
    $beta = completionRangeChallenge($owner, 'Beta');
    $sameB = completionRangeChallenge($owner, 'Alpha', $second);
    $sameA = completionRangeChallenge($owner, 'Alpha', $first);
    foreach ([$beta, $sameB, $sameA] as $id) {
        completionRangeMark($owner, $id, '2026-12-02');
    }
    completionRangeMark($owner, $beta, '2026-12-01');

    $items = app(GetCompletionsInRangeQuery::class)->execute($owner->id, '2026-12-01', '2026-12-03')['items'];

    expect(array_map(fn (array $item): array => [$item['local_date'], $item['challenge_id']], $items))->toBe([
        ['2026-12-01', $beta],
        ['2026-12-02', $sameA],
        ['2026-12-02', $sameB],
        ['2026-12-02', $beta],
    ]);
});

test('another owner\'s records never appear', function () {
    $owner = completionRangeOwner();
    $other = completionRangeOwner(false);
    $mine = completionRangeChallenge($owner, 'Của tôi');
    $theirs = completionRangeChallenge($other, 'Của người khác');
    completionRangeMark($owner, $mine, '2026-12-01');
    completionRangeMark($other, $theirs, '2026-12-01');

    expect(completionRangeDays($owner, '2026-12-01', '2026-12-02'))->toBe(['2026-12-01 Của tôi'])
        ->and(completionRangeDays($other, '2026-12-01', '2026-12-02'))->toBe(['2026-12-01 Của người khác']);
});

test('more than 42 days, to not after from and malformed dates are field errors and the query refuses them', function () {
    $owner = completionRangeOwner();

    expect(app(GetCompletionsInRangeQuery::class)->execute($owner->id, '2026-11-30', '2027-01-11')['items'])->toBe([])
        ->and(GetCompletionsInRangeQuery::errorsFor('2026-11-30', '2027-01-11'))->toBe([])
        ->and(GetCompletionsInRangeQuery::errorsFor('2026-11-30', '2027-01-12'))->toBe(['to' => ['Mỗi lần xem tối đa 42 ngày.']])
        ->and(GetCompletionsInRangeQuery::errorsFor('2026-12-01', '2026-12-01'))->toBe(['to' => ['Ngày kết thúc phải sau ngày bắt đầu.']])
        ->and(GetCompletionsInRangeQuery::errorsFor('2026-12-02', '2026-12-01'))->toBe(['to' => ['Ngày kết thúc phải sau ngày bắt đầu.']])
        ->and(array_keys(GetCompletionsInRangeQuery::errorsFor('2026-02-30', '2026-03-01')))->toBe(['from'])
        ->and(array_keys(GetCompletionsInRangeQuery::errorsFor('2026-12-01', '2026-12-02T00:00')))->toBe(['to'])
        ->and(array_keys(GetCompletionsInRangeQuery::errorsFor('01/12/2026', 'mai')))->toBe(['from', 'to']);

    expect(fn () => app(GetCompletionsInRangeQuery::class)->execute($owner->id, '2026-11-30', '2027-01-12'))
        ->toThrow(InvalidArgumentException::class);
});

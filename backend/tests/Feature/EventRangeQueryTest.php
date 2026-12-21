<?php

use App\Models\User;
use App\Modules\Events\Application\Commands\CreateEventCommand;
use App\Modules\Events\Application\UseCases\CreateEventUseCase;
use App\Modules\Events\Application\UseCases\GetEventsInRangeQuery;
use App\Modules\Events\Domain\Exceptions\InvalidEventException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

function eventRangeOwner(bool $isOwner = true): User
{
    $owner = $isOwner ? User::factory()->owner()->create() : User::factory()->create(['is_owner' => false]);
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 0,
        'data_epoch' => 1,
        'write_state' => 'open',
    ]);

    return $owner;
}

function eventRangeCreate(User $owner, string $name, string $start, string $end): string
{
    return app(CreateEventUseCase::class)->execute(new CreateEventCommand(
        ownerId: $owner->id,
        commandId: (string) Str::uuid(),
        dataEpoch: 1,
        name: $name,
        description: null,
        startLocal: $start,
        endLocal: $end,
    ))['event']['id'];
}

/**
 * @return array<string, list<string>>
 */
function eventRangeDays(User $owner, string $from, string $to): array
{
    $result = app(GetEventsInRangeQuery::class)->execute($owner->id, $from, $to);

    $days = [];
    foreach ($result['events'] as $event) {
        $days[$event['name']] = $event['local_dates'];
    }

    return $days;
}

/**
 * @return array<string, list<string>>
 */
function eventRangeRefusal(User $owner, string $from, string $to): array
{
    try {
        app(GetEventsInRangeQuery::class)->execute($owner->id, $from, $to);
    } catch (InvalidEventException $exception) {
        return $exception->errors;
    }

    throw new RuntimeException('Expected the range to be refused.');
}

test('the day range uses the account timezone, not the server, database session or device timezone', function () {
    $owner = eventRangeOwner();
    // 00:30 on 2 December in Ho Chi Minh City is still 1 December in UTC and in America.
    eventRangeCreate($owner, 'Sau nửa đêm', '2026-12-02T00:30', '2026-12-02T01:00');

    $previousServer = date_default_timezone_get();
    $previousSession = (string) DB::selectOne('SHOW TIME ZONE')->TimeZone;
    date_default_timezone_set('America/Los_Angeles');
    DB::statement("SET TIME ZONE 'America/Los_Angeles'");
    try {
        $onSecond = app(GetEventsInRangeQuery::class)->execute($owner->id, '2026-12-02', '2026-12-03');
        $onFirst = eventRangeDays($owner, '2026-12-01', '2026-12-02');
    } finally {
        date_default_timezone_set($previousServer);
        DB::statement('SET TIME ZONE '.DB::getPdo()->quote($previousSession));
    }

    expect($onSecond['timezone'])->toBe('Asia/Ho_Chi_Minh')
        ->and($onSecond['events'])->toHaveCount(1)
        ->and($onSecond['events'][0]['local_dates'])->toBe(['2026-12-02'])
        ->and($onSecond['events'][0]['start_local'])->toBe('2026-12-02T00:30')
        ->and($onSecond['events'][0]['starts_at'])->toBe('2026-12-01T17:30:00+00:00')
        ->and($onFirst)->toBe([]);

    // In UTC (and in any American device timezone) the instant is still 1 December; the account day wins.
    expect(eventRangeDays($owner, '2026-12-02', '2026-12-03'))->toBe(['Sau nửa đêm' => ['2026-12-02']])
        ->and(eventRangeDays($owner, '2026-12-01', '2026-12-02'))->toBe([]);
});

test('AC-3: an event appears on every account-local day its half-open interval intersects', function () {
    $owner = eventRangeOwner();
    eventRangeCreate($owner, 'Ba ngày', '2026-12-01T22:00', '2026-12-03T01:00');

    expect(eventRangeDays($owner, '2026-11-30', '2026-12-05'))->toBe(['Ba ngày' => ['2026-12-01', '2026-12-02', '2026-12-03']])
        ->and(eventRangeDays($owner, '2026-12-02', '2026-12-03'))->toBe(['Ba ngày' => ['2026-12-02']])
        ->and(eventRangeDays($owner, '2026-12-03', '2026-12-04'))->toBe(['Ba ngày' => ['2026-12-03']])
        ->and(eventRangeDays($owner, '2026-12-04', '2026-12-05'))->toBe([]);
});

test('an event ending exactly at midnight does not appear on the next day', function () {
    $owner = eventRangeOwner();
    eventRangeCreate($owner, 'Đến nửa đêm', '2026-12-01T22:00', '2026-12-02T00:00');
    eventRangeCreate($owner, 'Từ nửa đêm', '2026-12-02T00:00', '2026-12-02T00:30');

    expect(eventRangeDays($owner, '2026-12-01', '2026-12-03'))->toBe([
        'Đến nửa đêm' => ['2026-12-01'],
        'Từ nửa đêm' => ['2026-12-02'],
    ])
        ->and(eventRangeDays($owner, '2026-12-02', '2026-12-03'))->toBe(['Từ nửa đêm' => ['2026-12-02']])
        ->and(eventRangeDays($owner, '2026-12-01', '2026-12-02'))->toBe(['Đến nửa đêm' => ['2026-12-01']]);
});

test('each event lists exactly the account-local dates it covers inside the span', function () {
    $owner = eventRangeOwner();
    eventRangeCreate($owner, 'Cả tháng', '2026-11-20T08:00', '2026-12-20T08:00');
    eventRangeCreate($owner, 'Một giờ', '2026-12-05T08:00', '2026-12-05T09:00');

    expect(eventRangeDays($owner, '2026-12-04', '2026-12-07'))->toBe([
        'Cả tháng' => ['2026-12-04', '2026-12-05', '2026-12-06'],
        'Một giờ' => ['2026-12-05'],
    ]);
});

test('an event starting before the range and ending inside it appears', function () {
    $owner = eventRangeOwner();
    eventRangeCreate($owner, 'Bắt đầu trước', '2026-11-29T20:00', '2026-12-01T08:00');
    eventRangeCreate($owner, 'Kết thúc trước', '2026-11-29T20:00', '2026-11-30T23:59');

    $result = app(GetEventsInRangeQuery::class)->execute($owner->id, '2026-12-01', '2026-12-02');

    expect($result['events'])->toHaveCount(1)
        ->and($result['events'][0]['name'])->toBe('Bắt đầu trước')
        ->and($result['events'][0]['local_dates'])->toBe(['2026-12-01'])
        ->and($result['events'][0]['start_local'])->toBe('2026-11-29T20:00');
});

test('events are ordered by starts_at then id', function () {
    $owner = eventRangeOwner();
    $late = eventRangeCreate($owner, 'Muộn', '2026-12-01T15:00', '2026-12-01T16:00');
    $sameA = eventRangeCreate($owner, 'Cùng giờ A', '2026-12-01T09:00', '2026-12-01T10:00');
    $sameB = eventRangeCreate($owner, 'Cùng giờ B', '2026-12-01T09:00', '2026-12-01T09:30');
    $early = eventRangeCreate($owner, 'Sớm', '2026-11-30T23:00', '2026-12-01T07:00');

    $ids = array_column(app(GetEventsInRangeQuery::class)->execute($owner->id, '2026-12-01', '2026-12-02')['events'], 'id');
    $same = [$sameA, $sameB];
    sort($same);

    expect($ids)->toBe([$early, ...$same, $late]);
});

test('more than 42 days, to not after from, and malformed dates are rejected on their field', function () {
    $owner = eventRangeOwner();

    expect(app(GetEventsInRangeQuery::class)->execute($owner->id, '2026-12-01', '2027-01-12')['events'])->toBe([])
        ->and(eventRangeRefusal($owner, '2026-12-01', '2027-01-13'))->toBe(['to' => ['Mỗi lần xem tối đa 42 ngày.']])
        ->and(eventRangeRefusal($owner, '2026-12-01', '2026-12-01'))->toBe(['to' => ['Ngày kết thúc phải sau ngày bắt đầu.']])
        ->and(eventRangeRefusal($owner, '2026-12-02', '2026-12-01'))->toBe(['to' => ['Ngày kết thúc phải sau ngày bắt đầu.']])
        ->and(array_keys(eventRangeRefusal($owner, '2026-02-30', '2026-03-01')))->toBe(['from'])
        ->and(array_keys(eventRangeRefusal($owner, '2026-12-01', '2026-12-02T00:00')))->toBe(['to'])
        ->and(array_keys(eventRangeRefusal($owner, '01/12/2026', 'mai')))->toBe(['from', 'to']);
});

test('another owner\'s events never appear', function () {
    $owner = eventRangeOwner();
    $other = eventRangeOwner(false);
    eventRangeCreate($other, 'Của người khác', '2026-12-01T09:00', '2026-12-01T10:00');
    eventRangeCreate($owner, 'Của tôi', '2026-12-01T11:00', '2026-12-01T12:00');

    expect(eventRangeDays($owner, '2026-12-01', '2026-12-02'))->toBe(['Của tôi' => ['2026-12-01']])
        ->and(eventRangeDays($other, '2026-12-01', '2026-12-02'))->toBe(['Của người khác' => ['2026-12-01']]);
});

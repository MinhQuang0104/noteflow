<?php

use App\Modules\Events\Domain\EventInterval;
use App\Modules\Events\Domain\Exceptions\InvalidEventException;

/**
 * @return array<string, list<string>>
 */
function eventIntervalErrors(string $start, string $end, string $timezone): array
{
    try {
        EventInterval::fromLocal($start, $end, $timezone);
    } catch (InvalidEventException $exception) {
        expect($exception->isFieldError())->toBeTrue();

        return $exception->errors;
    }

    throw new RuntimeException('Expected the interval to be rejected.');
}

function eventIntervalUtc(DateTimeImmutable $instant): string
{
    return $instant->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s\Z');
}

test('AC-1: account-local start and end in Asia/Ho_Chi_Minh become the right UTC instants', function () {
    $interval = EventInterval::fromLocal('2026-12-01T09:15', '2026-12-01T10:45', 'Asia/Ho_Chi_Minh');

    expect(eventIntervalUtc($interval->startsAt))->toBe('2026-12-01T02:15:00Z')
        ->and(eventIntervalUtc($interval->endsAt))->toBe('2026-12-01T03:45:00Z')
        ->and(EventInterval::localOf($interval->startsAt, 'Asia/Ho_Chi_Minh'))->toBe('2026-12-01T09:15')
        ->and(EventInterval::localOf($interval->endsAt, 'Asia/Ho_Chi_Minh'))->toBe('2026-12-01T10:45');
});

test('the server timezone never decides the instant', function () {
    $previous = date_default_timezone_get();
    try {
        date_default_timezone_set('Pacific/Kiritimati');
        $interval = EventInterval::fromLocal('2026-12-01T09:15', '2026-12-01T10:45', 'Asia/Ho_Chi_Minh');
    } finally {
        date_default_timezone_set($previous);
    }

    expect(eventIntervalUtc($interval->startsAt))->toBe('2026-12-01T02:15:00Z')
        ->and(eventIntervalUtc($interval->endsAt))->toBe('2026-12-01T03:45:00Z');
});

test('AC-2: an end equal to or before the start is rejected on the end field', function () {
    expect(eventIntervalErrors('2026-12-01T10:00', '2026-12-01T10:00', 'Asia/Ho_Chi_Minh'))
        ->toBe(['end_local' => ['Thời gian kết thúc phải sau thời gian bắt đầu.']])
        ->and(eventIntervalErrors('2026-12-01T10:00', '2026-12-01T09:59', 'Asia/Ho_Chi_Minh'))
        ->toHaveKeys(['end_local'])
        ->and(eventIntervalErrors('2026-12-02T00:30', '2026-12-01T23:30', 'Asia/Ho_Chi_Minh'))
        ->toHaveKeys(['end_local']);
});

test('AC-3: an interval crossing midnight is accepted', function () {
    $interval = EventInterval::fromLocal('2026-12-01T22:00', '2026-12-02T02:30', 'Asia/Ho_Chi_Minh');

    expect(eventIntervalUtc($interval->startsAt))->toBe('2026-12-01T15:00:00Z')
        ->and(eventIntervalUtc($interval->endsAt))->toBe('2026-12-01T19:30:00Z')
        ->and(EventInterval::localDateOf($interval->endsAt, 'Asia/Ho_Chi_Minh'))->toBe('2026-12-02');
});

test('a local time that does not exist in America/New_York (spring gap) is rejected on its field', function () {
    $errors = eventIntervalErrors('2026-03-08T02:30', '2026-03-08T04:00', 'America/New_York');
    expect(array_keys($errors))->toBe(['start_local'])
        ->and($errors['start_local'][0])->toContain('America/New_York');

    expect(array_keys(eventIntervalErrors('2026-03-08T01:00', '2026-03-08T02:00', 'America/New_York')))->toBe(['end_local']);

    $around = EventInterval::fromLocal('2026-03-08T01:59', '2026-03-08T03:00', 'America/New_York');
    expect(eventIntervalUtc($around->startsAt))->toBe('2026-03-08T06:59:00Z')
        ->and(eventIntervalUtc($around->endsAt))->toBe('2026-03-08T07:00:00Z');
});

test('an ambiguous local time in America/New_York (autumn overlap) takes the earlier instant', function () {
    $interval = EventInterval::fromLocal('2026-11-01T01:30', '2026-11-01T03:00', 'America/New_York');

    // 01:30 happens at 05:30Z (EDT) and again at 06:30Z (EST); the earlier one wins.
    expect(eventIntervalUtc($interval->startsAt))->toBe('2026-11-01T05:30:00Z')
        ->and(eventIntervalUtc($interval->endsAt))->toBe('2026-11-01T08:00:00Z')
        ->and(EventInterval::localOf($interval->startsAt, 'America/New_York'))->toBe('2026-11-01T01:30');

    $overlapEnd = EventInterval::fromLocal('2026-11-01T00:30', '2026-11-01T01:00', 'America/New_York');
    expect(eventIntervalUtc($overlapEnd->endsAt))->toBe('2026-11-01T05:00:00Z');
});

test('malformed date-times are rejected on their own field', function (string $malformed) {
    expect(eventIntervalErrors($malformed, '2026-12-01T10:00', 'Asia/Ho_Chi_Minh'))
        ->toBe(['start_local' => ['Thời gian bắt đầu không hợp lệ.']])
        ->and(eventIntervalErrors('2026-12-01T10:00', $malformed, 'Asia/Ho_Chi_Minh'))
        ->toBe(['end_local' => ['Thời gian kết thúc không hợp lệ.']]);
})->with([
    'empty' => [''],
    'text' => ['ngày mai'],
    'space separator' => ['2026-12-01 09:00'],
    'seconds' => ['2026-12-01T09:00:00'],
    'offset' => ['2026-12-01T09:00+07:00'],
    'utc suffix' => ['2026-12-01T09:00Z'],
    'february 30' => ['2026-02-30T09:00'],
    'month 13' => ['2026-13-01T09:00'],
    'hour 24' => ['2026-12-01T24:00'],
    'minute 60' => ['2026-12-01T09:60'],
    'year zero' => ['0000-12-01T09:00'],
    'short' => ['2026-12-1T9:00'],
    'trailing newline' => ["2026-12-01T09:00\n"],
]);

test('Story 7.15 AC-1: a date with a trailing newline is not a date', function () {
    expect(EventInterval::isDate("2026-12-01\n"))->toBeFalse();
});

test('Story 7.15 AC-2: a start or end before 1900 is refused on its field and 1900-01-01 is accepted', function () {
    $start = 'Thời gian bắt đầu phải từ năm 1900 trở đi.';
    $end = 'Thời gian kết thúc phải từ năm 1900 trở đi.';

    expect(eventIntervalErrors('1899-12-31T23:59', '1900-01-01T00:00', 'Asia/Ho_Chi_Minh'))->toBe(['start_local' => [$start]])
        ->and(eventIntervalErrors('2026-12-01T10:00', '1899-12-31T23:59', 'Asia/Ho_Chi_Minh'))->toBe(['end_local' => [$end]])
        ->and(eventIntervalErrors('0001-01-01T00:00', '0001-01-01T01:00', 'Asia/Ho_Chi_Minh'))
        ->toBe(['start_local' => [$start], 'end_local' => [$end]]);

    $interval = EventInterval::fromLocal('1900-01-01T00:00', '1900-01-01T00:01', 'Asia/Ho_Chi_Minh');
    expect(EventInterval::localOf($interval->startsAt, 'Asia/Ho_Chi_Minh'))->toBe('1900-01-01T00:00')
        ->and(EventInterval::localOf($interval->endsAt, 'Asia/Ho_Chi_Minh'))->toBe('1900-01-01T00:01');
});

test('both malformed fields are reported together', function () {
    expect(array_keys(eventIntervalErrors('x', 'y', 'Asia/Ho_Chi_Minh')))->toBe(['start_local', 'end_local']);
});

test('day helpers use the account timezone', function () {
    expect(EventInterval::isDate('2026-12-01'))->toBeTrue()
        ->and(EventInterval::isDate('2026-02-29'))->toBeFalse()
        ->and(EventInterval::isDate('2026-12-01T00:00'))->toBeFalse()
        ->and(eventIntervalUtc(EventInterval::dayStart('2026-12-01', 'Asia/Ho_Chi_Minh')))->toBe('2026-11-30T17:00:00Z')
        ->and(eventIntervalUtc(EventInterval::dayStart('2026-03-08', 'America/New_York')))->toBe('2026-03-08T05:00:00Z')
        ->and(eventIntervalUtc(EventInterval::dayStart('2026-03-09', 'America/New_York')))->toBe('2026-03-09T04:00:00Z')
        // America/Santiago skips 00:00-00:59 on 2026-09-06; the day starts at 01:00 local.
        ->and(eventIntervalUtc(EventInterval::dayStart('2026-09-06', 'America/Santiago')))->toBe('2026-09-06T04:00:00Z')
        ->and(EventInterval::daysBetween('2026-12-01', '2027-01-12'))->toBe(42)
        ->and(EventInterval::nextDate('2026-12-31'))->toBe('2027-01-01');
});

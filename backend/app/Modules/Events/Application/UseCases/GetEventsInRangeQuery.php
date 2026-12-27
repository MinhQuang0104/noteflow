<?php

namespace App\Modules\Events\Application\UseCases;

use App\Modules\Events\Domain\EventInterval;
use App\Modules\Events\Domain\Exceptions\InvalidEventException;

/**
 * @phpstan-import-type EventView from GetEventQuery
 *
 * @phpstan-type EventRangeItem array{
 *     id: string,
 *     name: string,
 *     description: string|null,
 *     starts_at: string,
 *     ends_at: string,
 *     start_local: string,
 *     end_local: string,
 *     row_version: int,
 *     local_dates: list<string>,
 * }
 * @phpstan-type EventRange array{timezone: string, from: string, to: string, events: list<EventRangeItem>}
 */
final readonly class GetEventsInRangeQuery
{
    public const MAX_DAYS = 42;

    /**
     * The owner's events whose half-open [starts_at, ends_at) intersects the
     * UTC interval of the account-local days from (inclusive) to to
     * (exclusive), ordered by starts_at then id. Each event lists the
     * account-local dates it covers inside the span, computed here with the
     * account timezone so no client converts instants to days. An event that
     * ends exactly at a day boundary does not belong to the next day.
     *
     * @return EventRange
     *
     * @throws InvalidEventException with field errors on from or to
     */
    public function execute(int $ownerId, string $from, string $to): array
    {
        $errors = [];
        if (! EventInterval::isDate($from)) {
            $errors['from'] = ['Ngày bắt đầu phải có dạng YYYY-MM-DD.'];
        } elseif (EventInterval::isBeforeMinYear($from)) {
            $errors['from'] = ['Ngày bắt đầu phải từ năm '.EventInterval::MIN_YEAR.' trở đi.'];
        }
        if (! EventInterval::isDate($to)) {
            $errors['to'] = ['Ngày kết thúc phải có dạng YYYY-MM-DD.'];
        } elseif (EventInterval::isBeforeMinYear($to)) {
            $errors['to'] = ['Ngày kết thúc phải từ năm '.EventInterval::MIN_YEAR.' trở đi.'];
        }
        if ($errors !== []) {
            throw InvalidEventException::fields($errors);
        }

        $days = EventInterval::daysBetween($from, $to);
        if ($days < 1) {
            throw InvalidEventException::field('to', 'Ngày kết thúc phải sau ngày bắt đầu.');
        }
        if ($days > self::MAX_DAYS) {
            throw InvalidEventException::field('to', 'Mỗi lần xem tối đa '.self::MAX_DAYS.' ngày.');
        }

        $timezone = GetEventQuery::timezoneOf($ownerId);

        /** @var list<array{date: string, start: \DateTimeImmutable, end: \DateTimeImmutable}> $span */
        $span = [];
        $date = $from;
        $start = EventInterval::dayStart($date, $timezone);
        for ($i = 0; $i < $days; $i++) {
            $next = EventInterval::nextDate($date);
            $end = EventInterval::dayStart($next, $timezone);
            $span[] = ['date' => $date, 'start' => $start, 'end' => $end];
            $date = $next;
            $start = $end;
        }

        $rangeStart = $span[0]['start'];
        $rangeEnd = $span[count($span) - 1]['end'];

        $rows = GetEventQuery::baseQuery($ownerId)
            ->where('starts_at', '<', $rangeEnd->format('Y-m-d H:i:sP'))
            ->where('ends_at', '>', $rangeStart->format('Y-m-d H:i:sP'))
            ->orderBy('starts_at')
            ->orderBy('id')
            ->get();

        $events = [];
        foreach ($rows as $row) {
            $view = GetEventQuery::present($row, $timezone);
            $startsAt = GetEventQuery::instant($row->starts_at);
            $endsAt = GetEventQuery::instant($row->ends_at);

            $dates = [];
            foreach ($span as $day) {
                if ($startsAt < $day['end'] && $endsAt > $day['start']) {
                    $dates[] = $day['date'];
                }
            }

            $events[] = [...$view, 'local_dates' => $dates];
        }

        return ['timezone' => $timezone, 'from' => $from, 'to' => $to, 'events' => $events];
    }
}

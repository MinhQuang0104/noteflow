<?php

namespace App\Modules\Events\Application\UseCases;

use App\Modules\Events\Domain\EventInterval;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use LogicException;

/**
 * @phpstan-type EventView array{
 *     id: string,
 *     name: string,
 *     description: string|null,
 *     starts_at: string,
 *     ends_at: string,
 *     start_local: string,
 *     end_local: string,
 *     row_version: int,
 * }
 */
final readonly class GetEventQuery
{
    /**
     * One event of the owner with its UTC instants and its account-local
     * start and end; another owner's event is not found (null).
     *
     * @return EventView|null
     */
    public function execute(int $ownerId, string $eventId): ?array
    {
        return $this->find($ownerId, $eventId, self::timezoneOf($ownerId));
    }

    /**
     * @return EventView|null
     */
    public function find(int $ownerId, string $eventId, string $timezone): ?array
    {
        $row = self::baseQuery($ownerId)->where('id', $eventId)->first();

        return $row === null ? null : self::present($row, $timezone);
    }

    public static function timezoneOf(int $ownerId): string
    {
        $timezone = DB::table('account_states')->where('owner_id', $ownerId)->value('timezone');
        if (! is_string($timezone) || $timezone === '') {
            throw new LogicException('The owner is missing account state.');
        }

        return $timezone;
    }

    public static function baseQuery(int $ownerId): Builder
    {
        return DB::table('events')
            ->where('owner_id', $ownerId)
            ->select(['id', 'name', 'description', 'starts_at', 'ends_at', 'row_version']);
    }

    public static function instant(mixed $stored): DateTimeImmutable
    {
        return (new DateTimeImmutable((string) $stored))->setTimezone(new DateTimeZone('UTC'));
    }

    /**
     * @return EventView
     */
    public static function present(object $row, string $timezone): array
    {
        $startsAt = self::instant($row->starts_at);
        $endsAt = self::instant($row->ends_at);

        return [
            'id' => (string) $row->id,
            'name' => (string) $row->name,
            'description' => $row->description === null ? null : (string) $row->description,
            'starts_at' => $startsAt->format('Y-m-d\TH:i:sP'),
            'ends_at' => $endsAt->format('Y-m-d\TH:i:sP'),
            'start_local' => EventInterval::localOf($startsAt, $timezone),
            'end_local' => EventInterval::localOf($endsAt, $timezone),
            'row_version' => (int) $row->row_version,
        ];
    }
}

<?php

namespace App\Modules\Events\Domain;

use App\Modules\Events\Domain\Exceptions\InvalidEventException;
use DateTimeImmutable;
use DateTimeZone;

/**
 * The half-open interval [startsAt, endsAt) of one event as UTC instants.
 *
 * Account-local input has minute precision (YYYY-MM-DDTHH:MM) and is turned
 * into an instant with the account timezone on the server, never the server
 * or device timezone. A local time that does not exist in that timezone (a
 * spring-forward gap) is rejected; an ambiguous one (an autumn overlap) takes
 * the earlier instant. The end must be strictly after the start; an interval
 * may cross midnight. New input starts at year 1900 (MIN_YEAR).
 */
final readonly class EventInterval
{
    public const LOCAL_FORMAT = 'Y-m-d\TH:i';

    /** The first year an event or a range may use; stored events before it stay readable. */
    public const MIN_YEAR = 1900;

    private const LOCAL_PATTERN = '/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/D';

    private const DATE_PATTERN = '/^(\d{4})-(\d{2})-(\d{2})$/D';

    private function __construct(
        public DateTimeImmutable $startsAt,
        public DateTimeImmutable $endsAt,
    ) {}

    /**
     * @throws InvalidEventException with field errors on start_local or end_local
     */
    public static function fromLocal(string $startLocal, string $endLocal, string $timezone): self
    {
        $zone = new DateTimeZone($timezone);
        $errors = [];

        $start = self::resolveField($startLocal, $zone, 'start_local', 'bắt đầu', $errors);
        $end = self::resolveField($endLocal, $zone, 'end_local', 'kết thúc', $errors);

        if ($start === null || $end === null) {
            throw InvalidEventException::fields($errors);
        }

        if ($end <= $start) {
            throw InvalidEventException::field('end_local', 'Thời gian kết thúc phải sau thời gian bắt đầu.');
        }

        return new self($start, $end);
    }

    /**
     * The UTC instant of an account-local minute, the earlier one when the
     * local time is ambiguous. Returns null when the text is not a valid
     * YYYY-MM-DDTHH:MM date-time ('malformed') or the local time does not exist
     * in the timezone ('nonexistent'), reported through $problem.
     */
    public static function instantOf(string $local, DateTimeZone $zone, ?string &$problem = null): ?DateTimeImmutable
    {
        $problem = null;
        if (preg_match(self::LOCAL_PATTERN, $local, $parts) !== 1) {
            $problem = 'malformed';

            return null;
        }

        [, $year, $month, $day, $hour, $minute] = array_map('intval', $parts);
        if ($year < 1 || ! checkdate($month, $day, $year) || $hour > 23 || $minute > 59) {
            $problem = 'malformed';

            return null;
        }

        $wall = DateTimeImmutable::createFromFormat('!'.self::LOCAL_FORMAT, $local, new DateTimeZone('UTC'));
        if ($wall === false) {
            $problem = 'malformed';

            return null;
        }

        $wallSeconds = $wall->getTimestamp();
        $offsets = [];
        foreach ([-2, -1, 0, 1, 2] as $days) {
            $probe = new DateTimeImmutable('@'.($wallSeconds + $days * 86400));
            $offsets[$zone->getOffset($probe)] = true;
        }

        $earliest = null;
        foreach (array_keys($offsets) as $offset) {
            $candidate = new DateTimeImmutable('@'.($wallSeconds - $offset));
            if ($candidate->setTimezone($zone)->format(self::LOCAL_FORMAT) !== $local) {
                continue;
            }

            if ($earliest === null || $candidate < $earliest) {
                $earliest = $candidate;
            }
        }

        if ($earliest === null) {
            $problem = 'nonexistent';
        }

        return $earliest;
    }

    /** The account-local minute of an instant. */
    public static function localOf(DateTimeImmutable $instant, string $timezone): string
    {
        return $instant->setTimezone(new DateTimeZone($timezone))->format(self::LOCAL_FORMAT);
    }

    /** The account-local date of an instant. */
    public static function localDateOf(DateTimeImmutable $instant, string $timezone): string
    {
        return $instant->setTimezone(new DateTimeZone($timezone))->format('Y-m-d');
    }

    /** True for a real calendar date written as YYYY-MM-DD. */
    public static function isDate(string $date): bool
    {
        if (preg_match(self::DATE_PATTERN, $date, $parts) !== 1) {
            return false;
        }

        [, $year, $month, $day] = array_map('intval', $parts);

        return $year >= 1 && checkdate($month, $day, $year);
    }

    /** True when a valid YYYY-MM-DD date or YYYY-MM-DDTHH:MM date-time is before MIN_YEAR. */
    public static function isBeforeMinYear(string $local): bool
    {
        return (int) substr($local, 0, 4) < self::MIN_YEAR;
    }

    /**
     * The first instant of an account-local day. When midnight itself does not
     * exist (a gap at midnight) the day starts at the first local time after it.
     */
    public static function dayStart(string $date, string $timezone): DateTimeImmutable
    {
        $zone = new DateTimeZone($timezone);
        $instant = self::instantOf($date.'T00:00', $zone);
        if ($instant !== null) {
            return $instant;
        }

        // PHP moves a nonexistent wall time forward past the gap.
        return (new DateTimeImmutable($date.' 00:00:00', $zone))->setTimezone(new DateTimeZone('UTC'));
    }

    /** The calendar date after the given YYYY-MM-DD date. */
    public static function nextDate(string $date): string
    {
        return (new DateTimeImmutable($date.' 00:00:00', new DateTimeZone('UTC')))->modify('+1 day')->format('Y-m-d');
    }

    /** Whole calendar days from one date to another. */
    public static function daysBetween(string $from, string $to): int
    {
        $utc = new DateTimeZone('UTC');
        $seconds = (new DateTimeImmutable($to.' 00:00:00', $utc))->getTimestamp()
            - (new DateTimeImmutable($from.' 00:00:00', $utc))->getTimestamp();

        return intdiv($seconds, 86400);
    }

    /**
     * @param  array<string, list<string>>  $errors
     */
    private static function resolveField(string $local, DateTimeZone $zone, string $field, string $label, array &$errors): ?DateTimeImmutable
    {
        $problem = null;
        $instant = self::instantOf($local, $zone, $problem);
        if ($problem === 'malformed') {
            $errors[$field] = ["Thời gian {$label} không hợp lệ."];
        } elseif (self::isBeforeMinYear($local)) {
            $errors[$field] = ["Thời gian {$label} phải từ năm ".self::MIN_YEAR.' trở đi.'];

            return null;
        } elseif ($problem === 'nonexistent') {
            $errors[$field] = ["Giờ {$label} không tồn tại ở múi giờ {$zone->getName()} do chuyển giờ."];
        }

        return $instant;
    }
}

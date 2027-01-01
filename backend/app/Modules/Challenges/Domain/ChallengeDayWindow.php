<?php

namespace App\Modules\Challenges\Domain;

use DateTimeImmutable;

/**
 * The account-local days a challenge accepts writes for: from its start date to
 * the server account-today, and never after its archive date (Story 2.5).
 * All dates are Y-m-d strings, so lexical comparison is calendar order.
 */
final readonly class ChallengeDayWindow
{
    public const BEFORE_START = 'before_start';

    public const FUTURE = 'future';

    public const AFTER_ARCHIVE = 'after_archive';

    public function __construct(
        public string $startDate,
        public string $accountToday,
        public ?string $archivedOn = null,
    ) {}

    /** A real date from year 0001 on; PostgreSQL has no year 0000. */
    public static function isCalendarDate(string $date): bool
    {
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/D', $date) !== 1 || str_starts_with($date, '0000')) {
            return false;
        }
        $parsed = DateTimeImmutable::createFromFormat('!Y-m-d', $date);

        return $parsed !== false && $parsed->format('Y-m-d') === $date;
    }

    public function contains(string $date): bool
    {
        return self::isCalendarDate($date) && $this->reasonFor($date) === null;
    }

    /**
     * Why a well-formed date is outside the window, or null when it is inside.
     *
     * @return self::BEFORE_START|self::FUTURE|self::AFTER_ARCHIVE|null
     */
    public function reasonFor(string $date): ?string
    {
        if ($date < $this->startDate) {
            return self::BEFORE_START;
        }
        if ($this->archivedOn !== null && $date > $this->archivedOn) {
            return self::AFTER_ARCHIVE;
        }
        if ($date > $this->accountToday) {
            return self::FUTURE;
        }

        return null;
    }
}

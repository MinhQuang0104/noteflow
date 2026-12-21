<?php

namespace App\Modules\Challenges\Application\UseCases;

use App\Modules\Challenges\Domain\ChallengeDayWindow;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Support\Facades\DB;
use InvalidArgumentException;
use LogicException;

/**
 * The owner's Done records on a span of account-local days, for the calendar.
 *
 * @phpstan-type CompletionRangeItem array{local_date: string, challenge_id: string, challenge_name: string}
 * @phpstan-type CompletionRange array{timezone: string, from: string, to: string, items: list<CompletionRangeItem>}
 */
final readonly class GetCompletionsInRangeQuery
{
    public const MAX_DAYS = 42;

    /**
     * Field errors on from or to: a malformed date, to not after from, or a
     * span over 42 days. An empty array means the span is valid.
     *
     * @return array<string, list<string>>
     */
    public static function errorsFor(string $from, string $to): array
    {
        $errors = [];
        if (! ChallengeDayWindow::isCalendarDate($from)) {
            $errors['from'] = ['Ngày bắt đầu phải có dạng YYYY-MM-DD.'];
        }
        if (! ChallengeDayWindow::isCalendarDate($to)) {
            $errors['to'] = ['Ngày kết thúc phải có dạng YYYY-MM-DD.'];
        }
        if ($errors !== []) {
            return $errors;
        }

        // Y-m-d strings compare in calendar order.
        if ($to <= $from) {
            return ['to' => ['Ngày kết thúc phải sau ngày bắt đầu.']];
        }

        $utc = new DateTimeZone('UTC');
        $days = (new DateTimeImmutable($from, $utc))->diff(new DateTimeImmutable($to, $utc))->days;
        if ($days > self::MAX_DAYS) {
            return ['to' => ['Mỗi lần xem tối đa '.self::MAX_DAYS.' ngày.']];
        }

        return [];
    }

    /**
     * The stored Done records (is_done true) of the owner's challenges, active
     * and archived alike, whose account-local date lies in from (inclusive) to
     * to (exclusive), ordered by local_date, then challenge name, then
     * challenge_id. local_date is the account-local day the record was written
     * for, so no server or device timezone moves a record to another day. A
     * record with is_done false, a day without a record and events never
     * appear. Read-only.
     *
     * @return CompletionRange
     *
     * @throws InvalidArgumentException when errorsFor($from, $to) is not empty
     */
    public function execute(int $ownerId, string $from, string $to): array
    {
        if (self::errorsFor($from, $to) !== []) {
            throw new InvalidArgumentException('The completion range is invalid.');
        }

        $timezone = DB::table('account_states')->where('owner_id', $ownerId)->value('timezone');
        if (! is_string($timezone) || $timezone === '') {
            throw new LogicException('The owner is missing account state.');
        }

        $rows = DB::table('challenge_daily_records as records')
            ->join('challenges', function ($join): void {
                $join->on('challenges.id', '=', 'records.challenge_id')
                    ->on('challenges.owner_id', '=', 'records.owner_id');
            })
            ->where('records.owner_id', $ownerId)
            ->where('records.is_done', true)
            ->where('records.local_date', '>=', $from)
            ->where('records.local_date', '<', $to)
            ->orderBy('records.local_date')
            ->orderBy('challenges.name')
            ->orderBy('challenges.id')
            ->get(['records.local_date', 'challenges.id as challenge_id', 'challenges.name as challenge_name']);

        $items = [];
        foreach ($rows as $row) {
            $items[] = [
                'local_date' => substr((string) $row->local_date, 0, 10),
                'challenge_id' => (string) $row->challenge_id,
                'challenge_name' => (string) $row->challenge_name,
            ];
        }

        return ['timezone' => $timezone, 'from' => $from, 'to' => $to, 'items' => $items];
    }
}

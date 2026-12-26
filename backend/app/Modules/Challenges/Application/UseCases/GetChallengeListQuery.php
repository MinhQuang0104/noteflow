<?php

namespace App\Modules\Challenges\Application\UseCases;

use DateTimeImmutable;
use Illuminate\Support\Facades\DB;
use Throwable;

final readonly class GetChallengeListQuery
{
    public function __construct(private GetCurrentWeekProgressQuery $weekProgressQuery) {}

    public const STATUS_ACTIVE = 'active';

    public const STATUS_ARCHIVED = 'archived';

    private const ISOLATION_STATEMENT = 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY';

    /**
     * Active challenges in creation order, or archived ones newest archive first. Today and
     * the active week progress read the active list, so they never see an archived challenge.
     * Week progress and today's state come from the shared projection only.
     *
     * @param  self::STATUS_ACTIVE|self::STATUS_ARCHIVED  $status
     * @return array<int, array{
     *     id: string,
     *     name: string,
     *     description: ?string,
     *     start_date: string,
     *     archived_on: ?string,
     *     target_days: int,
     *     row_version: int,
     *     created_at: string,
     *     updated_at: string,
     *     week_progress: array{start_date: string, end_date: string, done_days: int, target_days: int},
     *     today: array{local_date: string, is_done: bool, completion_version: int},
     * }>
     */
    public function execute(int $ownerId, string $status = self::STATUS_ACTIVE): array
    {
        $connection = DB::connection();
        if ($connection->transactionLevel() > 0) {
            return $this->read($ownerId, $status);
        }

        // The list and its progress are separate reads, so both use one snapshot: a
        // challenge removed or archived in between stays in this answer as it was.
        $connection->beginTransaction();
        try {
            $connection->statement(self::ISOLATION_STATEMENT);
            $result = $this->read($ownerId, $status);
            $connection->commit();
        } catch (Throwable $exception) {
            $connection->rollBack();

            throw $exception;
        }

        return $result;
    }

    /**
     * @param  self::STATUS_ACTIVE|self::STATUS_ARCHIVED  $status
     * @return array<int, array{
     *     id: string,
     *     name: string,
     *     description: ?string,
     *     start_date: string,
     *     archived_on: ?string,
     *     target_days: int,
     *     row_version: int,
     *     created_at: string,
     *     updated_at: string,
     *     week_progress: array{start_date: string, end_date: string, done_days: int, target_days: int},
     *     today: array{local_date: string, is_done: bool, completion_version: int},
     * }>
     */
    private function read(int $ownerId, string $status): array
    {
        $query = DB::table('challenges')->where('owner_id', $ownerId);
        if ($status === self::STATUS_ARCHIVED) {
            $query->whereNotNull('archived_on')->orderBy('archived_on', 'desc')->orderBy('id');
        } else {
            $query->whereNull('archived_on')->orderBy('created_at', 'asc');
        }
        $challenges = $query->get();

        if ($challenges->isEmpty()) {
            return [];
        }

        $challengeIds = $challenges->pluck('id')->map(fn ($id): string => (string) $id)->all();

        $projection = $this->weekProgressQuery->execute($ownerId, $challengeIds);

        $result = [];
        foreach ($challenges as $challenge) {
            $id = (string) $challenge->id;
            // The target in effect for the account-today week, never a pending one (Story 3.5):
            // the shared projection evaluates that week with it.
            $targetDays = $projection[$id]['week_progress']['target_days'];

            $result[] = [
                'id' => $id,
                'name' => (string) $challenge->name,
                'description' => $challenge->description !== null ? (string) $challenge->description : null,
                'start_date' => (string) $challenge->start_date,
                'archived_on' => $challenge->archived_on !== null ? (string) $challenge->archived_on : null,
                'target_days' => $targetDays,
                'row_version' => (int) $challenge->row_version,
                'created_at' => (new DateTimeImmutable((string) $challenge->created_at))->format('c'),
                'updated_at' => (new DateTimeImmutable((string) $challenge->updated_at))->format('c'),
                'week_progress' => $projection[$id]['week_progress'],
                'today' => $projection[$id]['today'],
            ];
        }

        return $result;
    }
}

<?php

namespace App\Modules\Challenges\Application\UseCases;

use DateTimeImmutable;
use Illuminate\Support\Facades\DB;

final readonly class GetChallengeListQuery
{
    public function __construct(private GetCurrentWeekProgressQuery $weekProgressQuery) {}

    public const STATUS_ACTIVE = 'active';

    public const STATUS_ARCHIVED = 'archived';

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

        // Get latest effective target period for each challenge, scoped by owner
        $targetPeriods = DB::table('challenge_target_periods')
            ->where('owner_id', $ownerId)
            ->whereIn('challenge_id', $challengeIds)
            ->orderBy('effective_from', 'desc')
            ->get()
            ->groupBy('challenge_id');

        $projection = $this->weekProgressQuery->execute($ownerId, $challengeIds);

        $result = [];
        foreach ($challenges as $challenge) {
            $id = (string) $challenge->id;
            $periods = $targetPeriods->get($id);
            $targetDays = ($periods !== null && $periods->isNotEmpty())
                ? (int) $periods->first()->target_days
                : 1;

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

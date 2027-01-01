<?php

use App\Models\User;
use App\Modules\Identity\Contracts\Clock;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;

/*
 * FR-023 and AD-3: progress, history, the current streak (or "Chuỗi khi kết thúc theo dõi")
 * and the record are projections of facts with no stored counter, so every successful backfill,
 * undo or conflict resolution changes them on the next read.
 */

uses(RefreshDatabase::class);

function recalculationClock(string $instant): void
{
    app()->instance(Clock::class, new class($instant) implements Clock
    {
        public function __construct(private string $instant) {}

        public function now(): DateTimeImmutable
        {
            return new DateTimeImmutable($this->instant);
        }
    });
}

function recalculationOwner(): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->updateOrInsert(['owner_id' => $owner->id], [
        'timezone' => 'Asia/Ho_Chi_Minh', 'account_revision' => 0, 'data_epoch' => 1, 'write_state' => 'open',
    ]);

    return $owner;
}

/** @param  list<string>  $doneDates  seeded Done facts at completion_version 1 */
function recalculationChallenge(User $owner, array $doneDates, ?string $archivedOn = null, int $targetDays = 3): string
{
    $id = (string) Str::uuid();
    DB::table('challenges')->insert([
        'id' => $id, 'owner_id' => $owner->id, 'name' => 'Run', 'start_date' => '2026-09-07',
        'archived_on' => $archivedOn, 'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
    ]);
    DB::table('challenge_target_periods')->insert([
        'owner_id' => $owner->id, 'challenge_id' => $id, 'target_days' => $targetDays, 'effective_from' => '2026-09-07',
        'created_at' => now(), 'updated_at' => now(),
    ]);
    foreach ($doneDates as $date) {
        DB::table('challenge_daily_records')->insert([
            'owner_id' => $owner->id, 'challenge_id' => $id, 'local_date' => $date, 'is_done' => true,
            'completion_version' => 1, 'journal' => null, 'journal_version' => 0,
            'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    return $id;
}

/** @return list<string> */
function recalculationWeek(string $monday, int $days = 3): array
{
    return array_map(fn (int $offset): string => (new DateTimeImmutable($monday))->modify("+{$offset} days")->format('Y-m-d'), range(0, $days - 1));
}

function recalculationMark(object $test, User $owner, string $id, string $date, bool $isDone, int $base): TestResponse
{
    return $test->actingAs($owner)->putJson("/api/v1/challenges/{$id}/completions/{$date}", [
        'command_id' => (string) Str::uuid(), 'data_epoch' => 1, 'is_done' => $isDone, 'base_completion_version' => $base,
    ]);
}

/** @return array{current: int, longest: int, final: bool, final_week_status: ?string} */
function recalculationStreak(object $test, User $owner, string $id): array
{
    $summary = $test->actingAs($owner)->getJson("/api/v1/challenges/{$id}/progress")->assertOk()->json();

    return [
        'current' => $summary['current_streak'],
        'longest' => $summary['longest_streak'],
        'final' => $summary['final'],
        'final_week_status' => $summary['final_week_status'],
    ];
}

function recalculationWeekStatus(object $test, User $owner, string $id, string $monday): array
{
    $evaluation = $test->actingAs($owner)->getJson("/api/v1/challenges/{$id}/weeks/{$monday}/days")->assertOk()->json('evaluation');

    return [$evaluation['done_days'], $evaluation['status']];
}

test('a backfill, an undo and a conflict resolution on an active challenge change progress, history and streaks on the next read', function () {
    // Account-today Wednesday 2026-09-30, 3/7 from Monday 2026-09-07: week 1 met, week 2 not met
    // (2 of 3), week 3 met, week 4 in progress.
    recalculationClock('2026-09-30T03:00:00+00:00');
    $owner = recalculationOwner();
    $id = recalculationChallenge($owner, [...recalculationWeek('2026-09-07'), ...recalculationWeek('2026-09-14', 2), ...recalculationWeek('2026-09-21')]);

    expect(recalculationStreak($this, $owner, $id))->toBe(['current' => 1, 'longest' => 1, 'final' => false, 'final_week_status' => null])
        ->and(recalculationWeekStatus($this, $owner, $id, '2026-09-14'))->toBe([2, 'not_met']);

    // Backfill Wednesday 2026-09-16: week 2 is met and the three weeks join.
    recalculationMark($this, $owner, $id, '2026-09-16', true, 0)->assertOk()->assertJsonPath('week_progress.done_days', 0);
    expect(recalculationWeekStatus($this, $owner, $id, '2026-09-14'))->toBe([3, 'met'])
        ->and(recalculationStreak($this, $owner, $id))->toMatchArray(['current' => 3, 'longest' => 3]);

    // Undo Tuesday 2026-09-08: week 1 is no longer met; the record follows the facts down.
    recalculationMark($this, $owner, $id, '2026-09-08', false, 1)->assertOk();
    expect(recalculationWeekStatus($this, $owner, $id, '2026-09-07'))->toBe([2, 'not_met'])
        ->and(recalculationStreak($this, $owner, $id))->toMatchArray(['current' => 2, 'longest' => 2]);

    // Redo it, then a device that still saw it not Done at version 2 undoes it: version conflict.
    recalculationMark($this, $owner, $id, '2026-09-08', true, 2)->assertOk();
    expect(recalculationStreak($this, $owner, $id))->toMatchArray(['current' => 3, 'longest' => 3]);
    recalculationMark($this, $owner, $id, '2026-09-08', false, 2)->assertStatus(409)->assertJsonPath('code', 'version_conflict');
    expect(recalculationStreak($this, $owner, $id))->toMatchArray(['current' => 3, 'longest' => 3]);

    // Resolving the conflict from its snapshot (version 3) to not Done recalculates again.
    recalculationMark($this, $owner, $id, '2026-09-08', false, 3)->assertOk();
    expect(recalculationWeekStatus($this, $owner, $id, '2026-09-07'))->toBe([2, 'not_met'])
        ->and(recalculationStreak($this, $owner, $id))->toMatchArray(['current' => 2, 'longest' => 2]);
});

test('a history edit within the start to archive range of an archived 1–6/7 challenge recalculates its final streak, never time', function () {
    // Archived on Wednesday 2026-09-23 with weeks 1 and 2 met and 1 of 3 Done in the archive week;
    // account-today is weeks later.
    recalculationClock('2026-10-21T03:00:00+00:00');
    $owner = recalculationOwner();
    $id = recalculationChallenge($owner, [...recalculationWeek('2026-09-07'), ...recalculationWeek('2026-09-14'), '2026-09-21'], '2026-09-23');

    expect(recalculationStreak($this, $owner, $id))->toBe(['current' => 2, 'longest' => 2, 'final' => true, 'final_week_status' => 'tracking_ended'])
        ->and(recalculationWeekStatus($this, $owner, $id, '2026-09-21'))->toBe([1, 'tracking_ended']);

    // Backfilling Tuesday and the archive day meets the archive week: it adds one week.
    recalculationMark($this, $owner, $id, '2026-09-22', true, 0)->assertOk();
    recalculationMark($this, $owner, $id, '2026-09-23', true, 0)->assertOk();
    expect(recalculationStreak($this, $owner, $id))->toBe(['current' => 3, 'longest' => 3, 'final' => true, 'final_week_status' => 'met'])
        ->and(recalculationWeekStatus($this, $owner, $id, '2026-09-21'))->toBe([3, 'met']);

    // Undoing a day of week 2 breaks the run there: the final streak and the record fall.
    recalculationMark($this, $owner, $id, '2026-09-15', false, 1)->assertOk();
    expect(recalculationStreak($this, $owner, $id))->toMatchArray(['current' => 1, 'longest' => 1, 'final_week_status' => 'met']);

    // A day after the archive date cannot be written and changes nothing.
    recalculationMark($this, $owner, $id, '2026-09-24', true, 0)->assertStatus(409)->assertJsonPath('code', 'after_archive');
    expect(recalculationStreak($this, $owner, $id))->toMatchArray(['current' => 1, 'longest' => 1]);

    // Months later the result is the same: it never decays with time.
    recalculationClock('2027-02-10T03:00:00+00:00');
    expect(recalculationStreak($this, $owner, $id))->toBe(['current' => 1, 'longest' => 1, 'final' => true, 'final_week_status' => 'met']);
});

test('a history edit of an archived 7/7 challenge recalculates its final daily streak', function () {
    // Archived on Sunday 2026-09-13, missed Wednesday 2026-09-09, archive day not Done.
    recalculationClock('2026-10-21T03:00:00+00:00');
    $owner = recalculationOwner();
    $id = recalculationChallenge($owner, ['2026-09-07', '2026-09-08', '2026-09-10', '2026-09-11', '2026-09-12'], '2026-09-13', 7);

    expect(recalculationStreak($this, $owner, $id))->toBe(['current' => 3, 'longest' => 3, 'final' => true, 'final_week_status' => null]);

    // Backfilling the missed day joins the run; marking the archive day Done adds it.
    recalculationMark($this, $owner, $id, '2026-09-09', true, 0)->assertOk();
    expect(recalculationStreak($this, $owner, $id))->toMatchArray(['current' => 6, 'longest' => 6]);
    recalculationMark($this, $owner, $id, '2026-09-13', true, 0)->assertOk();
    expect(recalculationStreak($this, $owner, $id))->toMatchArray(['current' => 7, 'longest' => 7]);
    expect(recalculationWeekStatus($this, $owner, $id, '2026-09-07'))->toBe([7, 'met']);
});

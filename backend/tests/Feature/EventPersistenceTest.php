<?php

use App\Models\User;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

/**
 * @param  array<string, mixed>  $columns
 */
function eventPersistenceRow(?int $ownerId, array $columns = []): string
{
    $id = (string) Str::uuid();
    DB::table('events')->insert([
        'id' => $id,
        'owner_id' => $ownerId,
        'name' => 'Họp',
        'description' => null,
        'starts_at' => '2026-12-01 02:00:00+00:00',
        'ends_at' => '2026-12-01 03:00:00+00:00',
        'row_version' => 1,
        'created_at' => now(),
        'updated_at' => now(),
        ...$columns,
    ]);

    return $id;
}

function eventSqlStateOf(callable $statement): ?string
{
    try {
        DB::transaction(function () use ($statement): void {
            $statement();
        });
    } catch (QueryException $exception) {
        return (string) $exception->getCode();
    }

    return null;
}

test('starts_at, ends_at and the timestamps are stored as timestamptz', function () {
    $types = collect(DB::select(
        "SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'events'"
    ))->mapWithKeys(fn (object $column): array => [$column->column_name => $column->data_type]);

    expect($types['starts_at'])->toBe('timestamp with time zone')
        ->and($types['ends_at'])->toBe('timestamp with time zone')
        ->and($types['created_at'])->toBe('timestamp with time zone')
        ->and($types['updated_at'])->toBe('timestamp with time zone')
        ->and($types['id'])->toBe('uuid')
        ->and(Schema::getColumnListing('events'))->toEqualCanonicalizing([
            'id', 'owner_id', 'name', 'description', 'starts_at', 'ends_at', 'row_version', 'created_at', 'updated_at',
        ]);
});

test('a stored instant does not depend on the session timezone', function () {
    $owner = User::factory()->owner()->create();
    $id = eventPersistenceRow($owner->id, ['starts_at' => '2026-12-01 09:00:00+07:00', 'ends_at' => '2026-12-01 10:00:00+07:00']);

    $previous = (string) DB::selectOne('SHOW TIME ZONE')->TimeZone;
    DB::statement("SET TIME ZONE 'America/New_York'");
    try {
        $row = DB::table('events')->where('id', $id)->first();
        $startsAt = (new DateTimeImmutable((string) $row->starts_at))->getTimestamp();
    } finally {
        DB::statement('SET TIME ZONE '.DB::getPdo()->quote($previous));
    }

    expect($startsAt)->toBe((new DateTimeImmutable('2026-12-01T02:00:00Z'))->getTimestamp());
});

test('PostgreSQL rejects an event whose ends_at is not after starts_at', function () {
    $owner = User::factory()->owner()->create();

    expect(eventSqlStateOf(fn () => eventPersistenceRow($owner->id, ['ends_at' => '2026-12-01 02:00:00+00:00'])))->toBe('23514')
        ->and(eventSqlStateOf(fn () => eventPersistenceRow($owner->id, ['ends_at' => '2026-12-01 01:59:00+00:00'])))->toBe('23514')
        ->and(DB::table('events')->count())->toBe(0);

    $id = eventPersistenceRow($owner->id);
    expect(eventSqlStateOf(fn () => DB::table('events')->where('id', $id)->update(['ends_at' => '2026-12-01 01:00:00+00:00'])))->toBe('23514')
        ->and((string) DB::table('events')->where('id', $id)->value('ends_at'))->toContain('03:00:00');

    // An interval crossing midnight is a normal row.
    eventPersistenceRow($owner->id, ['starts_at' => '2026-12-01 15:00:00+00:00', 'ends_at' => '2026-12-01 19:30:00+00:00']);
    expect(DB::table('events')->count())->toBe(2);
});

test('PostgreSQL rejects an event without an owner or with an unknown owner', function () {
    expect(eventSqlStateOf(fn () => eventPersistenceRow(null)))->toBe('23502')
        ->and(eventSqlStateOf(fn () => eventPersistenceRow(999999)))->toBe('23503')
        ->and(DB::table('events')->count())->toBe(0);
});

test('PostgreSQL enforces the name, description and row_version rules', function () {
    $owner = User::factory()->owner()->create();

    expect(eventSqlStateOf(fn () => eventPersistenceRow($owner->id, ['name' => str_repeat('ă', 201)])))->toBe('22001')
        ->and(eventSqlStateOf(fn () => eventPersistenceRow($owner->id, ['name' => '   '])))->toBe('23514')
        ->and(eventSqlStateOf(fn () => eventPersistenceRow($owner->id, ['name' => null])))->toBe('23502')
        ->and(eventSqlStateOf(fn () => eventPersistenceRow($owner->id, ['description' => str_repeat('ă', 5001)])))->toBe('23514')
        ->and(eventSqlStateOf(fn () => eventPersistenceRow($owner->id, ['row_version' => 0])))->toBe('23514')
        ->and(eventSqlStateOf(fn () => eventPersistenceRow($owner->id, ['starts_at' => null])))->toBe('23502')
        ->and(DB::table('events')->count())->toBe(0);

    $id = eventPersistenceRow($owner->id, ['name' => str_repeat('ă', 200), 'description' => str_repeat('ă', 5000)]);
    expect(mb_strlen((string) DB::table('events')->where('id', $id)->value('description')))->toBe(5000);
});

test('deleting the owner removes the owner events', function () {
    $owner = User::factory()->owner()->create();
    eventPersistenceRow($owner->id);

    $owner->delete();

    expect(DB::table('events')->count())->toBe(0);
});

<?php

use App\Models\User;
use App\Modules\Notes\Application\DefaultNotebookProvisioner;
use Illuminate\Database\QueryException;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Str;

uses(RefreshDatabase::class);

/*
 * Story 7.15 AC-5: a database error is logged with its SQLSTATE and route only.
 * A CHECK (false) constraint, added inside the test transaction, refuses the
 * insert; PostgreSQL then puts the whole row into the driver message.
 */

const QEL_SECRET = 'NỘI-DUNG-RIÊNG-9c41';

function qelOwner(): User
{
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id, 'timezone' => 'Asia/Ho_Chi_Minh', 'account_revision' => 0, 'data_epoch' => 1, 'write_state' => 'open',
    ]);
    app(DefaultNotebookProvisioner::class)->ensure($owner->id);

    return $owner;
}

/** @return ArrayObject<int, array{level: string, message: string, context: array<mixed>}> Every message logged from now on. */
function qelCaptureLogs(): ArrayObject
{
    $logged = new ArrayObject;
    Event::listen(MessageLogged::class, function (MessageLogged $event) use ($logged): void {
        $logged->append(['level' => $event->level, 'message' => $event->message, 'context' => $event->context]);
    });

    return $logged;
}

function qelRefuseInserts(string $table): void
{
    DB::statement("ALTER TABLE {$table} ADD CONSTRAINT qel_refuse CHECK (false) NOT VALID");
}

test('a database error while content is saved logs the SQLSTATE and route and none of the content', function (string $table, Closure $request, string $route) {
    $owner = qelOwner();
    [$method, $url, $body] = $request($owner);
    qelRefuseInserts($table);
    $logged = qelCaptureLogs();

    $this->actingAs($owner)->json($method, $url, ['command_id' => (string) Str::uuid(), 'data_epoch' => 1, ...$body])->assertStatus(500);

    expect($logged->getArrayCopy())->toBe([[
        'level' => 'error',
        'message' => 'Database query failed.',
        'context' => ['sqlstate' => '23514', 'route' => $route],
    ]]);
})->with([
    'a note' => ['notes', fn (User $owner): array => ['POST', '/api/v1/notes?ref='.QEL_SECRET, [
        'notebook_id' => (string) DB::table('notebooks')->where('owner_id', $owner->id)->value('id'), 'title' => QEL_SECRET, 'body' => QEL_SECRET,
    ]], 'POST api/v1/notes'],
    'a journal' => ['challenge_daily_records', function (User $owner): array {
        $id = (string) Str::uuid();
        DB::table('challenges')->insert([
            'id' => $id, 'owner_id' => $owner->id, 'name' => 'Walk', 'start_date' => '2026-01-05', 'row_version' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);

        return ['PUT', "/api/v1/challenges/{$id}/journals/2026-01-06", ['base_version' => 0, 'journal' => QEL_SECRET]];
    }, 'PUT api/v1/challenges/{id}/journals/{date}'],
    'an event' => ['events', fn (User $owner): array => ['POST', '/api/v1/events', [
        'name' => QEL_SECRET, 'description' => QEL_SECRET, 'start_local' => '2026-12-01T09:00', 'end_local' => '2026-12-01T10:00',
    ]], 'POST api/v1/events'],
]);

test('a query exception on pgsql does not carry the bound values in its own message', function () {
    try {
        DB::transaction(fn () => DB::select('select 1/0 as n, ?::text as t', [QEL_SECRET]));
        $this->fail('Expected the query to fail.');
    } catch (QueryException $exception) {
        expect($exception->getMessage())->not->toContain(QEL_SECRET)
            ->toContain('select 1/0 as n')
            ->and($exception->getBindings())->toBe(['?'])
            ->and($exception->getCode())->toBe('22012');
    }
});

test('masking keeps the exception class, so a unique violation is still recognised', function () {
    $owner = qelOwner();
    $row = (array) DB::table('notebooks')->where('owner_id', $owner->id)->first();

    expect(fn () => DB::transaction(fn () => DB::table('notebooks')->insert([...$row, 'is_default' => false])))
        ->toThrow(UniqueConstraintViolationException::class);
});

test('a database error wrapped in another exception is logged the same way outside a request', function () {
    $logged = qelCaptureLogs();
    try {
        DB::transaction(fn () => DB::select('select ?::integer', [QEL_SECRET]));
        $this->fail('Expected the query to fail.');
    } catch (QueryException $exception) {
        report(new RuntimeException('Wrapped: '.$exception->getMessage(), 0, $exception));
    }

    expect($logged->getArrayCopy())->toBe([[
        'level' => 'error',
        'message' => 'Database query failed.',
        'context' => ['sqlstate' => '22P02', 'route' => 'none'],
    ]]);
});

test('an error that is not from the database is still reported as before', function () {
    $logged = qelCaptureLogs();
    report(new RuntimeException('Something else failed.'));

    expect($logged)->toHaveCount(1)
        ->and($logged[0]['message'])->toBe('Something else failed.')
        ->and($logged[0]['context']['exception'])->toBeInstanceOf(RuntimeException::class);
});

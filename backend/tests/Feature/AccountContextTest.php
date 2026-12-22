<?php

use App\Models\User;
use App\Modules\Identity\Contracts\Clock;
use DateTimeImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;

uses(RefreshDatabase::class);

test('the account context endpoint is private and never cacheable for guests', function () {
    $response = $this->getJson('/api/v1/account');

    $response
        ->assertUnauthorized()
        ->assertJsonMissingPath('timezone')
        ->assertJsonMissingPath('account_date')
        ->assertJsonMissingPath('week');

    expect($response->headers->get('cache-control'))
        ->toContain('private')
        ->toContain('no-store');
});

test('the owner receives one server-authoritative account date and Monday to Sunday week', function () {
    $clock = new class implements Clock
    {
        public int $calls = 0;

        public function now(): DateTimeImmutable
        {
            $this->calls++;

            return $this->calls === 1
                ? new DateTimeImmutable('2026-09-20T16:59:59+00:00')
                : new DateTimeImmutable('2026-09-20T17:00:00+00:00');
        }
    };
    $this->app->instance(Clock::class, $clock);

    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
    ]);

    $response = $this->actingAs($owner)
        ->withHeader('X-Timezone', 'America/Los_Angeles')
        ->getJson('/api/v1/account?timezone=Asia%2FBangkok');

    $response->assertOk()->assertExactJson([
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_date' => '2026-09-20',
        'week' => [
            'start_date' => '2026-09-14',
            'end_date' => '2026-09-20',
        ],
        'account_revision' => 0,
        'data_epoch' => 1,
        'write_state' => 'open',
        'active_import_operation_id' => null,
    ]);
    expect($clock->calls)->toBe(1);
    expect($response->headers->get('cache-control'))
        ->toContain('private')
        ->toContain('no-store');
});

test('the account context names the active import operation only while the write fence is held', function () {
    $owner = User::factory()->owner()->create();
    DB::table('account_states')->insert([
        'owner_id' => $owner->id,
        'timezone' => 'Asia/Ho_Chi_Minh',
        'account_revision' => 4,
        'data_epoch' => 2,
        'write_state' => 'open',
    ]);

    $this->actingAs($owner)->getJson('/api/v1/account')
        ->assertOk()
        ->assertJsonPath('write_state', 'open')
        ->assertJsonPath('active_import_operation_id', null);

    $operationId = '40000000-0000-4000-8000-0000000000ab';
    DB::table('backup_import_operations')->insert([
        'owner_id' => $owner->id,
        'id' => $operationId,
        'status' => 'pending',
        'fingerprint' => str_repeat('b', 64),
        'schema_version' => 1,
        'from_epoch' => 2,
        'lease_expires_at' => '2099-01-01 00:00:00+00',
        'created_at' => '2026-12-21 17:00:00+00',
    ]);
    DB::table('account_states')->where('owner_id', $owner->id)->update([
        'write_state' => 'locked_for_import',
        'active_import_operation_id' => $operationId,
    ]);

    $this->actingAs($owner)->getJson('/api/v1/account')
        ->assertOk()
        ->assertJsonPath('write_state', 'locked_for_import')
        ->assertJsonPath('active_import_operation_id', $operationId)
        ->assertJsonPath('data_epoch', 2)
        ->assertJsonPath('account_revision', 4);

    // The fence without an operation (as earlier tests set it) still reports no operation.
    DB::table('account_states')->where('owner_id', $owner->id)->update(['active_import_operation_id' => null]);
    $this->actingAs($owner)->getJson('/api/v1/account')
        ->assertOk()
        ->assertJsonPath('write_state', 'locked_for_import')
        ->assertJsonPath('active_import_operation_id', null);
});

test('a non owner cannot read account time context', function () {
    $response = $this->actingAs(User::factory()->create())->getJson('/api/v1/account');

    $response
        ->assertForbidden()
        ->assertJsonMissingPath('timezone')
        ->assertJsonMissingPath('account_date')
        ->assertJsonMissingPath('week');
});

test('a missing account state fails closed instead of falling back to runtime time', function () {
    $owner = User::factory()->owner()->create();
    $this->withoutExceptionHandling();

    expect(fn () => $this->actingAs($owner)->getJson('/api/v1/account'))
        ->toThrow(LogicException::class, 'The provisioned owner is missing account state.');
});

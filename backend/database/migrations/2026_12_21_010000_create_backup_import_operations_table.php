<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * The durable import operation of a restore (AD-9, Story 6.3) and the
     * operation that holds the account write fence.
     *
     * The operation ID comes from the client, so a lost response can be
     * queried and a resend replays instead of restoring twice. The key is
     * (owner_id, id): the same ID of another owner is a different operation
     * and never reveals that one exists. At most one operation of an owner is
     * pending. Each status has exactly the fields its result needs.
     *
     * account_states.active_import_operation_id names the operation that set
     * write_state locked_for_import. The check is one-directional: an active
     * operation requires locked_for_import, while locked_for_import without an
     * operation stays legal (existing tests and the e2e helper set it to
     * exercise the write fence). The composite foreign key keeps the active
     * operation within the same owner.
     */
    public function up(): void
    {
        Schema::create('backup_import_operations', function (Blueprint $table) {
            $table->foreignId('owner_id')->constrained('users')->cascadeOnDelete();
            $table->uuid('id');
            $table->string('status', 16);
            $table->char('fingerprint', 64);
            $table->unsignedSmallInteger('schema_version');
            $table->unsignedInteger('from_epoch');
            $table->unsignedInteger('to_epoch')->nullable();
            $table->string('error_code', 64)->nullable();
            $table->timestampTz('lease_expires_at');
            $table->timestampTz('created_at');
            $table->timestampTz('finished_at')->nullable();

            $table->primary(['owner_id', 'id']);
        });

        DB::statement("ALTER TABLE backup_import_operations ADD CONSTRAINT backup_import_operations_valid_status CHECK (status IN ('pending', 'succeeded', 'failed'))");
        DB::statement("ALTER TABLE backup_import_operations ADD CONSTRAINT backup_import_operations_fingerprint_hex CHECK (fingerprint ~ '^[0-9a-f]{64}$')");
        DB::statement(<<<'SQL'
            ALTER TABLE backup_import_operations ADD CONSTRAINT backup_import_operations_status_fields CHECK (
                (status = 'pending' AND to_epoch IS NULL AND error_code IS NULL AND finished_at IS NULL)
                OR (status = 'succeeded' AND to_epoch IS NOT NULL AND to_epoch > from_epoch AND error_code IS NULL AND finished_at IS NOT NULL)
                OR (status = 'failed' AND to_epoch IS NULL AND error_code IS NOT NULL AND finished_at IS NOT NULL)
            )
            SQL);
        DB::statement("CREATE UNIQUE INDEX backup_import_operations_one_pending_per_owner ON backup_import_operations (owner_id) WHERE status = 'pending'");

        Schema::table('account_states', function (Blueprint $table) {
            $table->uuid('active_import_operation_id')->nullable();

            $table->foreign(['owner_id', 'active_import_operation_id'], 'account_states_active_import_operation_foreign')
                ->references(['owner_id', 'id'])
                ->on('backup_import_operations');
        });

        DB::statement("ALTER TABLE account_states ADD CONSTRAINT account_states_active_import_requires_lock CHECK (active_import_operation_id IS NULL OR write_state = 'locked_for_import')");
    }

    public function down(): void
    {
        DB::statement('ALTER TABLE account_states DROP CONSTRAINT IF EXISTS account_states_active_import_requires_lock');

        Schema::table('account_states', function (Blueprint $table) {
            $table->dropForeign('account_states_active_import_operation_foreign');
            $table->dropColumn('active_import_operation_id');
        });

        Schema::dropIfExists('backup_import_operations');
    }
};

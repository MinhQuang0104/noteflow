<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Single timed events of an owner. starts_at and ends_at are UTC instants
     * (timestamptz) derived on the server from account-local input; the
     * interval is half-open [starts_at, ends_at) and must not be empty.
     */
    public function up(): void
    {
        Schema::create('events', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->foreignId('owner_id')->constrained('users')->cascadeOnDelete();
            $table->string('name', 200);
            $table->text('description')->nullable();
            $table->timestampTz('starts_at');
            $table->timestampTz('ends_at');
            $table->unsignedInteger('row_version')->default(1);
            $table->timestampsTz();

            // Day-range reads filter one owner by starts_at < to and ends_at > from.
            $table->index(['owner_id', 'starts_at', 'id']);
            $table->index(['owner_id', 'ends_at']);
        });

        DB::statement('ALTER TABLE events ADD CONSTRAINT events_ends_after_starts CHECK (ends_at > starts_at)');
        DB::statement("ALTER TABLE events ADD CONSTRAINT events_name_not_blank CHECK (btrim(name) <> '')");
        DB::statement('ALTER TABLE events ADD CONSTRAINT events_description_length CHECK (description IS NULL OR char_length(description) <= 5000)');
        DB::statement('ALTER TABLE events ADD CONSTRAINT events_row_version_positive CHECK (row_version >= 1)');
    }

    public function down(): void
    {
        Schema::dropIfExists('events');
    }
};

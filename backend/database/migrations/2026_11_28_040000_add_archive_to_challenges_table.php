<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Every existing challenge stays active (archived_on null). An archive date is an
     * account-local day that is never before the challenge start date.
     */
    public function up(): void
    {
        Schema::table('challenges', function (Blueprint $table) {
            $table->date('archived_on')->nullable();
            $table->index(['owner_id', 'archived_on']);
        });

        DB::statement('ALTER TABLE challenges ADD CONSTRAINT challenges_archived_on_after_start CHECK (archived_on IS NULL OR archived_on >= start_date)');
    }

    public function down(): void
    {
        DB::statement('ALTER TABLE challenges DROP CONSTRAINT IF EXISTS challenges_archived_on_after_start');

        Schema::table('challenges', function (Blueprint $table) {
            $table->dropIndex(['owner_id', 'archived_on']);
            $table->dropColumn('archived_on');
        });
    }
};

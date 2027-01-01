<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Splits the note version into its components (D-05 conflict matrix):
     * content_version for title and body, membership_version for the
     * notebook. row_version stays the whole-resource revision.
     *
     * Existing notes stay valid: content_version takes the current
     * row_version, so a client that saved with that row_version still sends
     * a valid base_version, and membership_version starts at 1.
     */
    public function up(): void
    {
        Schema::table('notes', function (Blueprint $table) {
            $table->unsignedInteger('content_version')->default(1);
            $table->unsignedInteger('membership_version')->default(1);
        });

        DB::statement('UPDATE notes SET content_version = row_version');

        DB::statement('ALTER TABLE notes ADD CONSTRAINT notes_content_version_positive CHECK (content_version >= 1)');
        DB::statement('ALTER TABLE notes ADD CONSTRAINT notes_membership_version_positive CHECK (membership_version >= 1)');
    }

    public function down(): void
    {
        DB::statement('ALTER TABLE notes DROP CONSTRAINT IF EXISTS notes_membership_version_positive');
        DB::statement('ALTER TABLE notes DROP CONSTRAINT IF EXISTS notes_content_version_positive');

        Schema::table('notes', function (Blueprint $table) {
            $table->dropColumn(['content_version', 'membership_version']);
        });
    }
};

<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /**
     * Frozen copy of the version 1 search vector, matching
     * SearchNotesQuery::SEARCH_VECTOR so the query uses this index. A change
     * of normalization needs a new versioned routine and a rebuilt index,
     * never an edit of this one.
     */
    private const SEARCH_VECTOR = "to_tsvector('simple'::regconfig, public.noteflow_search_normalize_v1(title) || ' ' || public.noteflow_search_normalize_v1(body))";

    /**
     * Saved-note search (AD-10). Only the persisted title and body of notes
     * are indexed; challenge journals and events are not touched.
     *
     * The routine applies Unicode NFC, lower case with the fixed ICU root
     * collation (independent of the database locale), then unaccent, whose
     * rules also map đ/Đ to d. The tsvector is stored in a GIN expression
     * index over the normalized title and body, so the notes table keeps its
     * columns, building the index covers every existing note and PostgreSQL
     * keeps it current on every insert and update: no backfill step exists.
     */
    public function up(): void
    {
        DB::statement('CREATE EXTENSION IF NOT EXISTS unaccent SCHEMA public');

        DB::statement(<<<'SQL'
            CREATE OR REPLACE FUNCTION public.noteflow_search_normalize_v1(input text)
            RETURNS text
            LANGUAGE sql
            IMMUTABLE
            STRICT
            PARALLEL SAFE
            AS $$
                SELECT public.unaccent(
                    'public.unaccent'::regdictionary,
                    lower(normalize(input, NFC) COLLATE "und-x-icu")
                )
            $$
            SQL);

        DB::statement('CREATE INDEX notes_search_vector_gin ON notes USING gin (('.self::SEARCH_VECTOR.'))');
    }

    public function down(): void
    {
        DB::statement('DROP INDEX IF EXISTS notes_search_vector_gin');
        DB::statement('DROP FUNCTION IF EXISTS public.noteflow_search_normalize_v1(text)');
        // The unaccent extension stays: it holds no data and dropping it could
        // break another object that later depends on it.
    }
};

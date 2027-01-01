<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /** Frozen copy of the version 1 search vector, for the down migration. */
    private const SEARCH_VECTOR_V1 = "to_tsvector('simple'::regconfig, public.noteflow_search_normalize_v1(title) || ' ' || public.noteflow_search_normalize_v1(body))";

    /**
     * Frozen copy of the version 2 search vector, matching
     * SearchNotesQuery::SEARCH_VECTOR so the query uses this index. A change
     * of normalization needs a new versioned routine and a rebuilt index,
     * never an edit of this one.
     */
    private const SEARCH_VECTOR_V2 = "to_tsvector('simple'::regconfig, public.noteflow_search_normalize_v2(title) || ' ' || public.noteflow_search_normalize_v2(body))";

    /**
     * Version 2 is version 1 followed by a translation of the 32 ASCII
     * punctuation characters to spaces. Without it PostgreSQL keeps text such
     * as "Anh/Pháp", "xong.Tiếp" or an email address as one token. The
     * translation comes last because unaccent can produce ASCII punctuation.
     * The version 1 steps are repeated here, not called, so the index depends
     * on this routine only. No note is changed.
     */
    public function up(): void
    {
        // Unprepared: the text holds a question mark that is not a binding.
        DB::unprepared(<<<'SQL'
            CREATE OR REPLACE FUNCTION public.noteflow_search_normalize_v2(input text)
            RETURNS text
            LANGUAGE sql
            IMMUTABLE
            STRICT
            PARALLEL SAFE
            AS $$
                SELECT translate(
                    public.unaccent(
                        'public.unaccent'::regdictionary,
                        lower(normalize(input, NFC) COLLATE "und-x-icu")
                    ),
                    '!"#$%&''()*+,-./:;<=>?@[\]^_`{|}~',
                    repeat(' ', 32)
                )
            $$
            SQL);

        DB::statement('CREATE INDEX notes_search_vector_v2_gin ON notes USING gin (('.self::SEARCH_VECTOR_V2.'))');
        DB::statement('DROP INDEX IF EXISTS notes_search_vector_gin');
    }

    public function down(): void
    {
        DB::statement('CREATE INDEX notes_search_vector_gin ON notes USING gin (('.self::SEARCH_VECTOR_V1.'))');
        DB::statement('DROP INDEX IF EXISTS notes_search_vector_v2_gin');
        DB::statement('DROP FUNCTION IF EXISTS public.noteflow_search_normalize_v2(text)');
    }
};

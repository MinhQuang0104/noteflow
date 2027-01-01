<?php

namespace App\Modules\Notes\Application\UseCases;

use App\Modules\Notes\Domain\NoteLabel;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\Query\JoinClause;
use Illuminate\Support\Facades\DB;

/**
 * @phpstan-type NoteSearchResult array{
 *     id: string,
 *     notebook_id: string,
 *     notebook_name: string,
 *     label: string,
 *     snippet: string,
 *     row_version: int,
 * }
 */
final readonly class SearchNotesQuery
{
    /** Most results one search returns. */
    public const MAX_RESULTS = 50;

    /** Longest accepted query, in characters. */
    public const MAX_QUERY_LENGTH = 200;

    /** Longest snippet, in characters, before the ellipsis. */
    public const SNIPPET_LENGTH = 160;

    /**
     * The versioned database normalization routine of both the search index
     * and the query. Version 2 also turns ASCII punctuation into spaces, so
     * the words around a slash, a full stop or an "@" are separate tokens.
     */
    public const NORMALIZER = 'noteflow_search_normalize_v2';

    /**
     * The indexed search vector. It must stay identical to the expression of
     * the notes_search_vector_v2_gin index so PostgreSQL uses that index.
     */
    public const SEARCH_VECTOR = "to_tsvector('simple'::regconfig, public.".self::NORMALIZER."(notes.title) || ' ' || public.".self::NORMALIZER.'(notes.body))';

    /** Every normalized query token, joined with AND. */
    public const TS_QUERY = "plainto_tsquery('simple'::regconfig, public.".self::NORMALIZER.'(?))';

    /**
     * Saved notes of the owner whose normalized title or body contains every
     * normalized query token as a whole token. Ordered by rank, then most
     * recently updated, then id; at most MAX_RESULTS. Only the notes table is
     * read, so journals, events and unsaved client drafts are never results.
     *
     * @return list<NoteSearchResult>
     */
    public function execute(int $ownerId, string $query): array
    {
        $rows = $this->matching($ownerId, $query)->get();

        $results = [];
        foreach ($rows as $row) {
            $title = (string) $row->title;
            $body = (string) $row->body;
            $results[] = [
                'id' => (string) $row->id,
                'notebook_id' => (string) $row->notebook_id,
                'notebook_name' => (string) $row->notebook_name,
                'label' => NoteLabel::for($title, $body),
                'snippet' => self::snippet($body),
                'row_version' => (int) $row->row_version,
            ];
        }

        return $results;
    }

    /**
     * The owner-scoped, ranked and capped search statement.
     */
    public function matching(int $ownerId, string $query): Builder
    {
        return DB::table('notes')
            ->join('notebooks', function (JoinClause $join): void {
                $join->on('notebooks.owner_id', '=', 'notes.owner_id')
                    ->on('notebooks.id', '=', 'notes.notebook_id');
            })
            ->where('notes.owner_id', $ownerId)
            ->whereRaw('('.self::SEARCH_VECTOR.') @@ '.self::TS_QUERY, [$query])
            ->select([
                'notes.id',
                'notes.notebook_id',
                'notebooks.name as notebook_name',
                'notes.title',
                'notes.body',
                'notes.row_version',
            ])
            ->selectRaw('ts_rank('.self::SEARCH_VECTOR.', '.self::TS_QUERY.') AS search_rank', [$query])
            ->orderByDesc('search_rank')
            ->orderByDesc('notes.updated_at')
            ->orderBy('notes.id')
            ->limit(self::MAX_RESULTS);
    }

    /**
     * Plain text from the saved body: whitespace runs, including line
     * breaks, collapse to one space and the text is cut at SNIPPET_LENGTH
     * characters with an ellipsis. Never HTML; clients render it as text.
     */
    public static function snippet(string $body): string
    {
        $text = trim((string) preg_replace('/[\s\p{Z}]+/u', ' ', $body));

        return mb_strlen($text) > self::SNIPPET_LENGTH
            ? rtrim(mb_substr($text, 0, self::SNIPPET_LENGTH)).'…'
            : $text;
    }
}

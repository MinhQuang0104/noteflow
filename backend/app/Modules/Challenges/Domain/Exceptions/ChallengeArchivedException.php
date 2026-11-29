<?php

namespace App\Modules\Challenges\Domain\Exceptions;

use Illuminate\Http\JsonResponse;
use RuntimeException;

/**
 * A write refused because the challenge is archived: challenge_archived for a second
 * archive or a metadata edit, after_archive for a day after the archive date. It renders
 * itself, so every challenge, completion and journal endpoint answers with the same
 * problem details without catching it.
 */
final class ChallengeArchivedException extends RuntimeException
{
    public const CHALLENGE_ARCHIVED = 'challenge_archived';

    public const AFTER_ARCHIVE = 'after_archive';

    /** @param  self::CHALLENGE_ARCHIVED|self::AFTER_ARCHIVE  $problemCode */
    private function __construct(
        public readonly string $problemCode,
        public readonly string $archivedOn,
        string $message,
    ) {
        parent::__construct($message);
    }

    public static function alreadyArchived(string $archivedOn): self
    {
        return new self(self::CHALLENGE_ARCHIVED, $archivedOn, 'The challenge is archived and cannot be changed.');
    }

    public static function afterArchive(string $archivedOn): self
    {
        return new self(self::AFTER_ARCHIVE, $archivedOn, 'The day is after the challenge archive date.');
    }

    /** An expected domain refusal, not an error to log. */
    public function report(): void {}

    public function render(): JsonResponse
    {
        return response()->json([
            'code' => $this->problemCode,
            'message' => $this->getMessage(),
            'archived_on' => $this->archivedOn,
        ], 409, ['Content-Type' => 'application/problem+json']);
    }
}

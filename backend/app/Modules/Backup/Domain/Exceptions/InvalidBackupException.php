<?php

namespace App\Modules\Backup\Domain\Exceptions;

use DomainException;

/**
 * A backup snapshot that schema v1 or a restore rule rejects. The reason is a
 * stable code and the path is the JSON path of the offending value or record
 * (for example $.data.notes[2].notebook_id). The message never carries a value
 * from the snapshot, so it is safe to log.
 */
final class InvalidBackupException extends DomainException
{
    public const INVALID_FORMAT = 'invalid_format';

    public const UNSUPPORTED_SCHEMA_VERSION = 'unsupported_schema_version';

    public const MISSING_FIELD = 'missing_field';

    public const UNKNOWN_FIELD = 'unknown_field';

    public const INVALID_VALUE = 'invalid_value';

    public const COUNT_MISMATCH = 'count_mismatch';

    public const PAYLOAD_SHA256_MISMATCH = 'payload_sha256_mismatch';

    public const INVALID_TIMEZONE = 'invalid_timezone';

    public const DUPLICATE_ID = 'duplicate_id';

    public const NO_DEFAULT_NOTEBOOK = 'no_default_notebook';

    public const MULTIPLE_DEFAULT_NOTEBOOKS = 'multiple_default_notebooks';

    public const NOTE_NOTEBOOK_MISSING = 'note_notebook_missing';

    public const RECORD_CHALLENGE_MISSING = 'record_challenge_missing';

    public const TARGET_CHALLENGE_MISSING = 'target_challenge_missing';

    public const TARGET_DAYS_OUT_OF_RANGE = 'target_days_out_of_range';

    public const DUPLICATE_DAILY_RECORD = 'duplicate_daily_record';

    public const DUPLICATE_TARGET_PERIOD = 'duplicate_target_period';

    public const FIRST_TARGET_NOT_ON_START_DATE = 'first_target_not_on_start_date';

    public const TARGET_NOT_ON_MONDAY = 'target_not_on_monday';

    public const MULTIPLE_PENDING_TARGETS = 'multiple_pending_targets';

    public const ARCHIVED_BEFORE_START = 'archived_before_start';

    public const RECORD_OUTSIDE_CHALLENGE_RANGE = 'record_outside_challenge_range';

    public const RECORD_AFTER_EXPORT_DATE = 'record_after_export_date';

    public const EVENT_NOT_AFTER_START = 'event_not_after_start';

    public const FIELD_TOO_LONG = 'field_too_long';

    public const BLANK_FIELD = 'blank_field';

    /** The uploaded bytes are not one readable UTF-8 JSON document (raised by preflight and restore, not the validator). */
    public const UNREADABLE = 'unreadable';

    /*
     * The public reasons an import (preflight in Story 6.2, restore in Story
     * 6.3) reports to the owner. Every validator reason maps to exactly one.
     */
    public const PUBLIC_UNREADABLE = 'unreadable';

    public const PUBLIC_NOT_A_BACKUP = 'not_a_backup';

    public const PUBLIC_UNSUPPORTED_VERSION = 'unsupported_version';

    public const PUBLIC_INCOMPLETE = 'incomplete';

    public const PUBLIC_HASH_MISMATCH = 'hash_mismatch';

    public const PUBLIC_COUNT_MISMATCH = 'count_mismatch';

    public const PUBLIC_INVALID_RECORD = 'invalid_record';

    public const PUBLIC_REASONS = [
        self::PUBLIC_UNREADABLE,
        self::PUBLIC_NOT_A_BACKUP,
        self::PUBLIC_UNSUPPORTED_VERSION,
        self::PUBLIC_INCOMPLETE,
        self::PUBLIC_HASH_MISMATCH,
        self::PUBLIC_COUNT_MISMATCH,
        self::PUBLIC_INVALID_RECORD,
    ];

    /** The envelope (not a record) paths: $, $.field, $.counts.collection and $.data.collection. */
    private const ENVELOPE_PATH_PATTERN = '/^\$(\.[a-z_]+){0,2}$/';

    private const DATA_SECTION_PATH_PATTERN = '/^\$\.data(\.[a-z_]+)?$/';

    /**
     * @param  string  $path  The full internal JSON path. For unknown_field it ends with the
     *                        unknown name, which is file content.
     * @param  string|null  $holderPath  For unknown_field, the schema-derived path of the object
     *                                   that holds the unknown name ($, $.counts, $.data or a
     *                                   record). Never parsed back out of $path.
     */
    public function __construct(
        public readonly string $reason,
        public readonly string $path,
        public readonly ?string $holderPath = null,
    ) {
        parent::__construct(sprintf('The backup is invalid: %s at %s.', $reason, $this->publicPath()));
    }

    /**
     * The reason shown to the owner: a file that cannot be read, is not a
     * NoteFlow backup, has an unsupported schema version, misses part of the
     * envelope or data section, fails its payload digest or a count, or holds
     * a record (or envelope value) that schema v1 rejects.
     */
    public function publicReason(): string
    {
        return match (true) {
            $this->reason === self::UNREADABLE => self::PUBLIC_UNREADABLE,
            $this->reason === self::INVALID_FORMAT => self::PUBLIC_NOT_A_BACKUP,
            $this->reason === self::UNSUPPORTED_SCHEMA_VERSION => self::PUBLIC_UNSUPPORTED_VERSION,
            $this->reason === self::MISSING_FIELD && preg_match(self::ENVELOPE_PATH_PATTERN, $this->path) === 1 => self::PUBLIC_INCOMPLETE,
            $this->reason === self::INVALID_VALUE && preg_match(self::DATA_SECTION_PATH_PATTERN, $this->path) === 1 => self::PUBLIC_INCOMPLETE,
            $this->reason === self::PAYLOAD_SHA256_MISMATCH => self::PUBLIC_HASH_MISMATCH,
            $this->reason === self::COUNT_MISMATCH => self::PUBLIC_COUNT_MISMATCH,
            default => self::PUBLIC_INVALID_RECORD,
        };
    }

    /**
     * The JSON path that may be shown to the owner. Every path segment comes
     * from schema v1 or a record index, except the name of an unknown field,
     * which is file content: for unknown_field the holder path given by the
     * validator is returned instead. The internal path is never reparsed,
     * since a file-chosen name can itself look like a path; without a holder
     * the root is returned.
     */
    public function publicPath(): string
    {
        if ($this->reason !== self::UNKNOWN_FIELD) {
            return $this->path;
        }

        return $this->holderPath ?? '$';
    }
}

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

    public const EVENT_NOT_AFTER_START = 'event_not_after_start';

    public const FIELD_TOO_LONG = 'field_too_long';

    public const BLANK_FIELD = 'blank_field';

    public function __construct(
        public readonly string $reason,
        public readonly string $path,
    ) {
        parent::__construct(sprintf('The backup is invalid: %s at %s.', $reason, $path));
    }
}

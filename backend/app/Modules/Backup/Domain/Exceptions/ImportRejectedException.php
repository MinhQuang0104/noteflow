<?php

namespace App\Modules\Backup\Domain\Exceptions;

use DomainException;

/**
 * The start step refused a restore before creating an operation or setting
 * the write fence. The reason is a stable code; the message never carries a
 * value from the request or the file, so it is safe to log. An invalid file
 * is reported as InvalidBackupException instead.
 */
final class ImportRejectedException extends DomainException
{
    /** write_state is not open: another import holds the fence or the account is locked for import. */
    public const IMPORT_IN_PROGRESS = 'import_in_progress';

    /** The request's data_epoch is not the account's current data epoch. */
    public const STALE_DATA_EPOCH = 'stale_data_epoch';

    /** The confirmed preflight fingerprint is not the SHA-256 of the bytes sent with the confirm request. */
    public const FINGERPRINT_MISMATCH = 'fingerprint_mismatch';

    /** The operation ID already names an operation of this owner for a different file. */
    public const IDEMPOTENCY_KEY_REUSED = 'idempotency_key_reused';

    public const REASONS = [
        self::IMPORT_IN_PROGRESS,
        self::STALE_DATA_EPOCH,
        self::FINGERPRINT_MISMATCH,
        self::IDEMPOTENCY_KEY_REUSED,
    ];

    public function __construct(public readonly string $reason)
    {
        parent::__construct(sprintf('The restore was refused: %s.', $reason));
    }
}

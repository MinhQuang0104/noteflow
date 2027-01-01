<?php

namespace App\Modules\Backup\Domain;

use DateTimeImmutable;
use DateTimeZone;

/**
 * One durable restore operation (AD-9). It is pending from the start step,
 * which commits it together with the write fence, until the replacement
 * commits it as succeeded with the new data epoch, or the locked failure or
 * reconciliation step commits it as failed with a safe error code. The error
 * code never carries backup content.
 */
final readonly class ImportOperation
{
    public const STATUS_PENDING = 'pending';

    public const STATUS_SUCCEEDED = 'succeeded';

    public const STATUS_FAILED = 'failed';

    public const STATUSES = [self::STATUS_PENDING, self::STATUS_SUCCEEDED, self::STATUS_FAILED];

    /** The replacement failed for a reason other than a database constraint; nothing was changed. */
    public const ERROR_RESTORE_FAILED = 'restore_failed';

    /** PostgreSQL rejected a restored fact (a constraint violation); nothing was changed. */
    public const ERROR_CONSTRAINT_VIOLATION = 'restore_constraint_violation';

    /** The lease expired and reconciliation found the operation still pending under the account lock. */
    public const ERROR_INTERRUPTED = 'restore_interrupted';

    public const ERROR_CODES = [self::ERROR_RESTORE_FAILED, self::ERROR_CONSTRAINT_VIOLATION, self::ERROR_INTERRUPTED];

    public function __construct(
        public string $id,
        public int $ownerId,
        public string $status,
        public string $fingerprint,
        public int $schemaVersion,
        public int $fromEpoch,
        public ?int $toEpoch,
        public ?string $errorCode,
        public DateTimeImmutable $leaseExpiresAt,
        public DateTimeImmutable $createdAt,
        public ?DateTimeImmutable $finishedAt,
    ) {}

    public static function fromRow(object $row): self
    {
        return new self(
            id: (string) $row->id,
            ownerId: (int) $row->owner_id,
            status: (string) $row->status,
            fingerprint: (string) $row->fingerprint,
            schemaVersion: (int) $row->schema_version,
            fromEpoch: (int) $row->from_epoch,
            toEpoch: $row->to_epoch !== null ? (int) $row->to_epoch : null,
            errorCode: $row->error_code !== null ? (string) $row->error_code : null,
            leaseExpiresAt: self::instant($row->lease_expires_at),
            createdAt: self::instant($row->created_at),
            finishedAt: $row->finished_at !== null ? self::instant($row->finished_at) : null,
        );
    }

    public function isPending(): bool
    {
        return $this->status === self::STATUS_PENDING;
    }

    /** The lease is gone at $now; on its own this never proves that the restore failed. */
    public function leaseExpiredAt(DateTimeImmutable $now): bool
    {
        return $this->leaseExpiresAt <= $now;
    }

    /** A value for a timestamptz column, in UTC with microseconds. */
    public static function databaseInstant(DateTimeImmutable $instant): string
    {
        return $instant->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d H:i:s.uP');
    }

    private static function instant(mixed $value): DateTimeImmutable
    {
        $instant = $value instanceof DateTimeImmutable ? $value : new DateTimeImmutable((string) $value);

        return $instant->setTimezone(new DateTimeZone('UTC'));
    }
}

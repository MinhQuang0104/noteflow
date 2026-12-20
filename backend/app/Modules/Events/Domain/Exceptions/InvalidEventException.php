<?php

namespace App\Modules\Events\Domain\Exceptions;

use DomainException;

/**
 * An event command or query is refused without changing data.
 *
 * Either a field rule fails (errors holds the messages per field: name,
 * description, start_local, end_local, from or to), or the account state
 * refuses the command (reason is write_fence_active, stale_data_epoch or
 * idempotency_key_reused and errors is empty).
 */
final class InvalidEventException extends DomainException
{
    public const NAME_MAX_LENGTH = 200;

    public const DESCRIPTION_MAX_LENGTH = 5000;

    public const FIELD_INVALID = 'field_invalid';

    public const WRITE_FENCE_ACTIVE = 'write_fence_active';

    public const STALE_DATA_EPOCH = 'stale_data_epoch';

    public const IDEMPOTENCY_KEY_REUSED = 'idempotency_key_reused';

    /**
     * @param  array<string, list<string>>  $errors
     */
    private function __construct(
        public readonly string $reason,
        public readonly array $errors,
        string $message,
    ) {
        parent::__construct($message);
    }

    /**
     * @param  array<string, list<string>>  $errors
     */
    public static function fields(array $errors): self
    {
        return new self(self::FIELD_INVALID, $errors, 'Validation failed');
    }

    public static function field(string $field, string $message): self
    {
        return self::fields([$field => [$message]]);
    }

    public static function writeFenceActive(): self
    {
        return new self(self::WRITE_FENCE_ACTIVE, [], 'Account writes are temporarily locked.');
    }

    public static function staleDataEpoch(): self
    {
        return new self(self::STALE_DATA_EPOCH, [], 'The account data epoch has changed. Refresh and try again.');
    }

    public static function idempotencyKeyReused(): self
    {
        return new self(self::IDEMPOTENCY_KEY_REUSED, [], 'The command ID was already used for a different request.');
    }

    public function isFieldError(): bool
    {
        return $this->reason === self::FIELD_INVALID;
    }

    /**
     * Name and description rules, counted in characters after trimming. The
     * name is required; a blank description is stored as no description.
     *
     * @return array{name: string, description: ?string, errors: array<string, list<string>>}
     */
    public static function checkText(string $name, ?string $description): array
    {
        $errors = [];
        $trimmedName = trim($name);
        if ($trimmedName === '') {
            $errors['name'] = ['Nhập tên sự kiện.'];
        } elseif (mb_strlen($trimmedName) > self::NAME_MAX_LENGTH) {
            $errors['name'] = ['Tên sự kiện tối đa '.self::NAME_MAX_LENGTH.' ký tự.'];
        }

        $trimmedDescription = $description === null ? null : trim($description);
        if ($trimmedDescription === '') {
            $trimmedDescription = null;
        }
        if ($trimmedDescription !== null && mb_strlen($trimmedDescription) > self::DESCRIPTION_MAX_LENGTH) {
            $errors['description'] = ['Mô tả tối đa '.self::DESCRIPTION_MAX_LENGTH.' ký tự.'];
        }

        return ['name' => $trimmedName, 'description' => $trimmedDescription, 'errors' => $errors];
    }
}

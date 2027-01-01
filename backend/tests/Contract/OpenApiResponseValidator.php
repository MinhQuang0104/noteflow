<?php

namespace Tests\Contract;

use Illuminate\Testing\TestResponse;
use League\OpenAPIValidation\PSR7\OperationAddress;
use League\OpenAPIValidation\PSR7\ResponseValidator;
use League\OpenAPIValidation\PSR7\ValidatorBuilder;
use League\OpenAPIValidation\Schema\SchemaValidator;
use Psr\Http\Message\ResponseInterface;
use RuntimeException;

final class OpenApiResponseValidator
{
    private readonly ResponseValidator $validator;

    public function __construct(string $specPath)
    {
        $this->validator = (new ValidatorBuilder)
            ->fromYamlFile($specPath)
            ->getResponseValidator();
    }

    public function validate(string $method, string $path, ResponseInterface $response): void
    {
        $this->validator->validate(
            new OperationAddress($path, strtolower($method)),
            $response,
        );
    }

    /**
     * The JSON body schema of a write operation accepts this body. Only the
     * body is checked: the test client sends no session cookie or CSRF header.
     */
    public function validateRequestBody(string $method, string $path, string $body): void
    {
        $operation = $this->validator->getSchema()->paths->getPath($path)?->getOperations()[strtolower($method)] ?? null;
        $schema = $operation?->requestBody?->content['application/json']->schema ?? null;
        if ($schema === null) {
            throw new RuntimeException("The contract has no JSON request body for {$method} {$path}.");
        }

        (new SchemaValidator(SchemaValidator::VALIDATE_AS_REQUEST))
            ->validate(json_decode($body, true, 512, JSON_THROW_ON_ERROR), $schema);
    }

    /**
     * The body of the write request behind a response matches the contract. A
     * 422 is the answer to a body that may break it, so that one is skipped.
     */
    public function validateRequestBehind(string $method, string $path, TestResponse $response): void
    {
        if (strtoupper($method) === 'GET' || $response->getStatusCode() === 422) {
            return;
        }

        $this->validateRequestBody($method, $path, (string) $response->baseRequest?->getContent());
    }
}

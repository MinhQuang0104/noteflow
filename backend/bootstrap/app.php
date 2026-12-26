<?php

use App\Http\Middleware\EnsureOwner;
use App\Http\Middleware\PreserveJournalWhitespace;
use App\Http\Middleware\PrivateNoStore;
use Illuminate\Contracts\Auth\Middleware\AuthenticatesRequests;
use Illuminate\Database\Connection;
use Illuminate\Database\PostgresConnection;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Foundation\Http\Middleware\TrimStrings;
use Illuminate\Http\Request;
use Illuminate\Routing\Route;
use Illuminate\Session\TokenMismatchException;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\HttpException;

// Bound values are note, journal and event content. Every pgsql connection masks them, so a
// query exception shows "?" in its message and bindings; its class and other details stay.
Connection::resolverFor('pgsql', static fn ($pdo, $database, $prefix, $config): PostgresConnection => new class($pdo, $database, $prefix, $config) extends PostgresConnection
{
    protected function runQueryCallback($query, $bindings, Closure $callback)
    {
        try {
            return parent::runQueryCallback($query, $bindings, $callback);
        } catch (QueryException $exception) {
            $masked = array_fill(0, count($bindings), '?');
            $twin = new QueryException($exception->getConnectionName(), $exception->getSql(), $masked, $exception->getPrevious() ?? $exception, $exception->getConnectionDetails());
            (new ReflectionProperty(QueryException::class, 'bindings'))->setValue($exception, $masked);
            (new ReflectionProperty(Exception::class, 'message'))->setValue($exception, $twin->getMessage());

            throw $exception;
        }
    }
});

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->statefulApi();
        $middleware->replace(TrimStrings::class, PreserveJournalWhitespace::class);
        $middleware->alias([
            'owner' => EnsureOwner::class,
            'private.no-store' => PrivateNoStore::class,
        ]);
        $middleware->prependToPriorityList(AuthenticatesRequests::class, PrivateNoStore::class);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        // A database error carries the bound values and, in the driver message, the whole
        // refused row: note, journal and event content. Only its SQLSTATE and the route are
        // logged, also when another exception wraps it; false stops the default report.
        $exceptions->report(function (Throwable $exception): ?bool {
            for ($cause = $exception; $cause !== null; $cause = $cause->getPrevious()) {
                if (! $cause instanceof PDOException) {
                    continue;
                }

                $sqlState = (string) ($cause->errorInfo[0] ?? $cause->getCode());
                $route = request()->route();
                Log::error('Database query failed.', [
                    'sqlstate' => preg_match('/^[0-9A-Z]{5}$/D', $sqlState) === 1 ? $sqlState : 'unknown',
                    'route' => $route instanceof Route ? request()->method().' '.$route->uri() : 'none',
                ]);

                return false;
            }

            return null;
        });

        $exceptions->render(function (HttpException $exception, Request $request) {
            if (
                $exception->getStatusCode() === 419
                && $exception->getPrevious() instanceof TokenMismatchException
                && $request->is('login', 'logout')
            ) {
                return response()->json([
                    'message' => 'Phiên bảo mật đã hết hạn. Vui lòng thử lại.',
                    'code' => 'csrf_expired',
                ], 419);
            }
        });

        $exceptions->respond(function (Response $response, Throwable $exception, Request $request): Response {
            if ($request->is('login', 'logout', 'api/v1/session')) {
                $response->headers->set('Cache-Control', 'private, no-store');
            }

            return $response;
        });
    })->create();

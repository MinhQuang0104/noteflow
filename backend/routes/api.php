<?php

use App\Http\Controllers\AccountContextController;
use App\Http\Controllers\Auth\AuthenticatedSessionController;
use App\Http\Controllers\BackupExportController;
use App\Http\Controllers\BackupImportController;
use App\Http\Controllers\ChallengeCompletionController;
use App\Http\Controllers\ChallengeCompletionRangeController;
use App\Http\Controllers\ChallengeController;
use App\Http\Controllers\ChallengeJournalController;
use App\Http\Controllers\ChallengeProgressController;
use App\Http\Controllers\ChallengeTargetController;
use App\Http\Controllers\ChallengeWeekDaysController;
use App\Http\Controllers\EventController;
use App\Http\Controllers\FoundationHealthController;
use App\Http\Controllers\NotebookController;
use App\Http\Controllers\NoteController;
use Illuminate\Support\Facades\Route;

Route::get('/v1/foundation', FoundationHealthController::class)
    ->name('foundation.health');

Route::get('/v1/session', [AuthenticatedSessionController::class, 'show'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('session.show');

Route::get('/v1/account', AccountContextController::class)
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('account.show');

Route::get('/v1/backup/export', BackupExportController::class)
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('backup.export');

Route::post('/v1/backup/imports/preflight', [BackupImportController::class, 'preflight'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('backup.imports.preflight');

Route::post('/v1/backup/imports', [BackupImportController::class, 'import'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('backup.imports.store');

Route::get('/v1/backup/imports/{operationId}', [BackupImportController::class, 'show'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('backup.imports.show');

Route::get('/v1/challenges', [ChallengeController::class, 'index'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('challenges.index');

Route::post('/v1/challenges', [ChallengeController::class, 'store'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('challenges.store');

Route::get('/v1/challenges/{id}', [ChallengeController::class, 'show'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('challenges.show');

Route::patch('/v1/challenges/{id}', [ChallengeController::class, 'update'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('challenges.update');

Route::post('/v1/challenges/{id}/archive', [ChallengeController::class, 'archive'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('challenges.archive');

Route::get('/v1/challenges/{id}/journals/{date}', [ChallengeJournalController::class, 'show'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('challenges.journals.show');

Route::put('/v1/challenges/{id}/journals/{date}', [ChallengeJournalController::class, 'save'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('challenges.journals.save');

Route::get('/v1/challenge-completions', [ChallengeCompletionRangeController::class, 'index'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('challenge-completions.index');

Route::put('/v1/challenges/{id}/completions/{date}', [ChallengeCompletionController::class, 'mark'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('challenges.completions.mark');

Route::get('/v1/challenges/{id}/weeks/{weekStart}/days', [ChallengeWeekDaysController::class, 'show'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('challenges.weeks.days');

Route::get('/v1/challenges/{id}/progress', [ChallengeProgressController::class, 'show'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('challenges.progress');

Route::put('/v1/challenges/{id}/pending-target', [ChallengeTargetController::class, 'set'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('challenges.pending-target.set');

Route::delete('/v1/challenges/{id}/pending-target', [ChallengeTargetController::class, 'cancel'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('challenges.pending-target.cancel');

Route::get('/v1/notebooks', [NotebookController::class, 'index'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('notebooks.index');

Route::post('/v1/notebooks', [NotebookController::class, 'store'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('notebooks.store');

Route::patch('/v1/notebooks/{id}', [NotebookController::class, 'update'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('notebooks.update');

Route::delete('/v1/notebooks/{id}', [NotebookController::class, 'destroy'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('notebooks.destroy');

Route::get('/v1/notebooks/{id}/notes', [NoteController::class, 'index'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('notebooks.notes.index');

Route::get('/v1/notes/search', [NoteController::class, 'search'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('notes.search');

Route::post('/v1/notes', [NoteController::class, 'store'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('notes.store');

Route::patch('/v1/notes/{id}', [NoteController::class, 'update'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('notes.update');

Route::post('/v1/notes/{id}/move', [NoteController::class, 'move'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('notes.move');

Route::delete('/v1/notes/{id}', [NoteController::class, 'destroy'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('notes.destroy');

Route::get('/v1/events', [EventController::class, 'index'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('events.index');

Route::post('/v1/events', [EventController::class, 'store'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('events.store');

Route::get('/v1/events/{id}', [EventController::class, 'show'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('events.show');

Route::patch('/v1/events/{id}', [EventController::class, 'update'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('events.update');

Route::delete('/v1/events/{id}', [EventController::class, 'destroy'])
    ->middleware(['private.no-store', 'auth:sanctum', 'owner'])
    ->name('events.destroy');

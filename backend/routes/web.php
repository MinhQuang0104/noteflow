<?php

use App\Http\Controllers\Auth\AuthenticatedSessionController;
use Illuminate\Support\Facades\Route;

// Not limited to guests: another tab may have signed in already, and this one gets the same answer.
Route::post('/login', [AuthenticatedSessionController::class, 'store'])
    ->middleware(['private.no-store', 'throttle:login'])
    ->name('login');

Route::post('/logout', [AuthenticatedSessionController::class, 'destroy'])
    ->middleware(['private.no-store', 'auth'])
    ->name('logout');

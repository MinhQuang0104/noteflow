<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Backup import size limit
    |--------------------------------------------------------------------------
    |
    | The largest backup file, in bytes, that an import request may upload
    | (Story 6.2). 5 MB is about a hundred times the expected owner dataset and
    | stays below PHP's default 8 MB post limit; nginx allows 6 MB on the
    | import routes so a request just over the limit reaches the API and gets
    | the backup_too_large problem instead of an nginx error page.
    |
    */

    'import_max_bytes' => 5 * 1024 * 1024,

    /*
    |--------------------------------------------------------------------------
    | Restore execution lease
    |--------------------------------------------------------------------------
    |
    | How long, in seconds, a started restore may hold its pending operation
    | before reconciliation may conclude it was interrupted (Story 6.3, AD-9).
    | An expired lease alone never proves failure: reconciliation marks the
    | operation failed only under the account lock, after re-reading it as
    | still pending, and a replacement that finds its lease gone stops
    | without writing.
    |
    */

    'restore_lease_seconds' => 120,

];

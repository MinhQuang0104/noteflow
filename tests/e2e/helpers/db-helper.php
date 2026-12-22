<?php

declare(strict_types=1);

$requiredEnvironment = ['APP_ENV', 'DB_DATABASE', 'DB_HOST', 'DB_PORT', 'DB_USERNAME', 'DB_PASSWORD'];
$missingEnvironment = array_values(array_filter(
    $requiredEnvironment,
    static fn (string $name): bool => getenv($name) === false || trim((string) getenv($name)) === '',
));

if (getenv('DB_URL') === false) {
    $missingEnvironment[] = 'DB_URL';
}

if ($missingEnvironment !== []) {
    fwrite(STDERR, 'FATAL: db-helper requires explicit test identity environment: '.implode(', ', $missingEnvironment)."\n");
    exit(1);
}

$appEnv = (string) getenv('APP_ENV');
$database = (string) getenv('DB_DATABASE');

if ($appEnv !== 'testing') {
    fwrite(STDERR, "FATAL: db-helper is strictly fail-closed. APP_ENV must be 'testing'. Got: '{$appEnv}'\n");
    exit(1);
}

if ($database !== 'noteflow_test') {
    fwrite(STDERR, "FATAL: db-helper is strictly forbidden to run on database '{$database}'. Only 'noteflow_test' is permitted.\n");
    exit(1);
}

$host = (string) getenv('DB_HOST');
$port = (string) getenv('DB_PORT');
$user = (string) getenv('DB_USERNAME');
$pass = (string) getenv('DB_PASSWORD');
$url = trim((string) getenv('DB_URL'));

if ($url !== '') {
    fwrite(STDERR, "FATAL: db-helper requires DB_URL to be empty; refusing URL-based database identity.\n");
    exit(1);
}

$testEndpoints = [
    'postgres-test:5432',
    '127.0.0.1:5432',
    '127.0.0.1:55414',
    'localhost:5432',
    'localhost:55414',
];
if (! in_array($host.':'.$port, $testEndpoints, true)) {
    fwrite(STDERR, "FATAL: db-helper requires a test PostgreSQL endpoint; refusing {$host}:{$port}.\n");
    exit(1);
}

try {
    $dsn = "pgsql:host={$host};port={$port};dbname={$database}";
    $pdo = new PDO($dsn, $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
} catch (PDOException $e) {
    fwrite(STDERR, "Failed to connect to PostgreSQL at {$host}:{$port}/{$database}: ".$e->getMessage()."\n");
    exit(1);
}

$action = $argv[1] ?? 'reset';

switch ($action) {
    case 'reset':
        // A restore-failure trigger left armed by an earlier spec must never survive a reset.
        if ($pdo->query("SELECT to_regclass('public.notes')")->fetchColumn()) {
            $pdo->exec('DROP TRIGGER IF EXISTS e2e_fail_restore ON notes');
        }
        if ($pdo->query("SELECT to_regclass('public.backup_import_operations')")->fetchColumn()) {
            // Release the owner's write fence first: an active operation may
            // not be deleted while it holds it. Then drop every import
            // operation of the owner, so each spec starts open with none.
            $pdo->exec("
                UPDATE account_states
                SET write_state = 'open', active_import_operation_id = NULL
                FROM users
                WHERE account_states.owner_id = users.id AND users.email = 'owner@example.test'
            ");
            $pdo->exec("
                DELETE FROM backup_import_operations
                USING users
                WHERE backup_import_operations.owner_id = users.id AND users.email = 'owner@example.test'
            ");
        }
        $pdo->exec('DELETE FROM mutation_commands');
        if ($pdo->query("SELECT to_regclass('public.events')")->fetchColumn()) {
            $pdo->exec('DELETE FROM events');
        }
        if ($pdo->query("SELECT to_regclass('public.notes')")->fetchColumn()) {
            $pdo->exec('DELETE FROM notes');
        }
        if ($pdo->query("SELECT to_regclass('public.notebooks')")->fetchColumn()) {
            $pdo->exec('DELETE FROM notebooks');
        }
        $pdo->exec('DELETE FROM challenge_target_periods');
        $pdo->exec('DELETE FROM challenges');
        if ($pdo->query("SELECT to_regclass('public.sessions')")->fetchColumn()) {
            $pdo->exec('DELETE FROM sessions');
        }

        $passwordHash = password_hash('secret123', PASSWORD_BCRYPT);

        $stmt = $pdo->prepare('SELECT id FROM users WHERE email = :email');
        $stmt->execute(['email' => 'owner@example.test']);
        $ownerId = $stmt->fetchColumn();

        if ($ownerId) {
            $updateUser = $pdo->prepare("UPDATE users SET name = 'NoteFlow Owner', password = :password, is_owner = true, updated_at = NOW() WHERE id = :id");
            $updateUser->execute(['password' => $passwordHash, 'id' => $ownerId]);
        } else {
            $insertUser = $pdo->prepare("INSERT INTO users (name, email, password, is_owner, created_at, updated_at) VALUES ('NoteFlow Owner', 'owner@example.test', :password, true, NOW(), NOW()) RETURNING id");
            $insertUser->execute(['password' => $passwordHash]);
            $ownerId = $insertUser->fetchColumn();
        }

        $upsertAccount = $pdo->prepare("
            INSERT INTO account_states (owner_id, timezone, account_revision, data_epoch, write_state)
            VALUES (:owner_id, 'Asia/Ho_Chi_Minh', 0, 1, 'open')
            ON CONFLICT (owner_id) DO UPDATE
            SET timezone = 'Asia/Ho_Chi_Minh', account_revision = 0, data_epoch = 1, write_state = 'open'
        ");
        $upsertAccount->execute(['owner_id' => $ownerId]);

        if ($pdo->query("SELECT to_regclass('public.notebooks')")->fetchColumn()) {
            $data = random_bytes(16);
            $data[6] = chr(ord($data[6]) & 0x0F | 0x40);
            $data[8] = chr(ord($data[8]) & 0x3F | 0x80);
            $defaultNotebookId = vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($data), 4));

            $insertNotebook = $pdo->prepare("
                INSERT INTO notebooks (id, owner_id, name, is_default, row_version, created_at, updated_at)
                VALUES (:id, :owner_id, 'Ghi chú nhanh', true, 1, NOW(), NOW())
                ON CONFLICT (owner_id) WHERE is_default DO NOTHING
            ");
            $insertNotebook->execute(['id' => $defaultNotebookId, 'owner_id' => $ownerId]);
        }

        echo json_encode(['status' => 'ok', 'owner_id' => $ownerId, 'database' => $database, 'app_env' => $appEnv]);
        break;

    case 'set-write-state':
        $state = $argv[2] ?? 'open';
        if (! in_array($state, ['open', 'locked_for_import'], true)) {
            fwrite(STDERR, "Invalid write state: {$state}\n");
            exit(1);
        }
        $stmt = $pdo->prepare("
            UPDATE account_states
            SET write_state = :state
            FROM users
            WHERE account_states.owner_id = users.id AND users.email = 'owner@example.test'
        ");
        $stmt->execute(['state' => $state]);
        echo json_encode(['status' => 'ok', 'write_state' => $state]);
        break;

    case 'arm-restore-failure':
        // Every insert into notes now raises, so the restore replacement rolls back and the
        // operation fails with restore_failed. Arm it only after seeding: seeding inserts notes too.
        $pdo->exec("
            CREATE OR REPLACE FUNCTION e2e_fail_restore() RETURNS trigger AS \$\$
            BEGIN
                RAISE EXCEPTION 'e2e restore failure';
            END;
            \$\$ LANGUAGE plpgsql
        ");
        $pdo->exec('DROP TRIGGER IF EXISTS e2e_fail_restore ON notes');
        $pdo->exec('CREATE TRIGGER e2e_fail_restore BEFORE INSERT ON notes FOR EACH ROW EXECUTE FUNCTION e2e_fail_restore()');
        echo json_encode(['status' => 'ok', 'armed' => true]);
        break;

    case 'disarm-restore-failure':
        $pdo->exec('DROP TRIGGER IF EXISTS e2e_fail_restore ON notes');
        echo json_encode(['status' => 'ok', 'armed' => false]);
        break;

    case 'list-note-titles':
        $stmt = $pdo->prepare("
            SELECT n.title
            FROM notes n
            JOIN users u ON u.id = n.owner_id
            WHERE u.email = 'owner@example.test'
            ORDER BY n.title
        ");
        $stmt->execute();
        echo json_encode(['status' => 'ok', 'titles' => $stmt->fetchAll(PDO::FETCH_COLUMN)], JSON_THROW_ON_ERROR);
        break;

    case 'get-completion-state':
    case 'get-journal-state':
        $challengeId = $argv[2] ?? '';
        $localDate = $argv[3] ?? '';
        $date = DateTimeImmutable::createFromFormat('!Y-m-d', $localDate);
        if (preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $challengeId) !== 1
            || $date === false || $date->format('Y-m-d') !== $localDate) {
            fwrite(STDERR, "Invalid journal identity\n");
            exit(1);
        }
        $stmt = $pdo->prepare("
            SELECT c.id AS challenge_id, CAST(:local_date AS date) AS local_date,
                   c.start_date, c.archived_on, r.journal, COALESCE(r.journal_version, 0) AS journal_version,
                   COALESCE(r.completion_version, 0) AS completion_version,
                   COALESCE(r.is_done, false) AS is_done, a.account_revision,
                   (SELECT COUNT(*) FROM mutation_commands m
                    WHERE m.owner_id = c.owner_id AND m.resource_id = c.id
                      AND m.command_type = 'save_challenge_journal') AS journal_commands,
                   (SELECT COUNT(*) FROM mutation_commands m
                    WHERE m.owner_id = c.owner_id AND m.resource_id = c.id
                      AND m.command_type = 'mark_challenge_completion') AS completion_commands,
                   (SELECT COUNT(*) FROM mutation_commands m
                    WHERE m.owner_id = c.owner_id AND m.resource_id = c.id
                      AND m.command_type = 'archive_challenge') AS archive_commands
            FROM challenges c
            JOIN users u ON u.id = c.owner_id AND u.email = 'owner@example.test'
            JOIN account_states a ON a.owner_id = c.owner_id
            LEFT JOIN challenge_daily_records r
              ON r.owner_id = c.owner_id AND r.challenge_id = c.id AND r.local_date = :record_date
            WHERE c.id = :challenge_id
        ");
        $stmt->execute(['local_date' => $localDate, 'record_date' => $localDate, 'challenge_id' => $challengeId]);
        $state = $stmt->fetch();
        if ($state !== false) {
            foreach (['journal_version', 'completion_version', 'account_revision', 'journal_commands', 'completion_commands', 'archive_commands'] as $field) {
                $state[$field] = (int) $state[$field];
            }
            $state['is_done'] = filter_var($state['is_done'], FILTER_VALIDATE_BOOLEAN);
        }
        echo json_encode($state === false ? null : $state, JSON_THROW_ON_ERROR);
        break;

    case 'get-challenge-state':
        $challengeId = $argv[2] ?? '';
        if (preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $challengeId) !== 1) {
            fwrite(STDERR, "Invalid challenge ID\n");
            exit(1);
        }
        $stmt = $pdo->prepare("
            SELECT c.id, c.name, c.start_date, c.archived_on, c.target_days, c.row_version,
                   a.account_revision,
                   (SELECT COUNT(*) FROM mutation_commands m
                    WHERE m.owner_id = c.owner_id AND m.resource_id = c.id
                      AND m.command_type = 'archive_challenge') AS archive_commands
            FROM challenges c
            JOIN users u ON u.id = c.owner_id AND u.email = 'owner@example.test'
            JOIN account_states a ON a.owner_id = c.owner_id
            WHERE c.id = :challenge_id
        ");
        $stmt->execute(['challenge_id' => $challengeId]);
        $state = $stmt->fetch();
        if ($state !== false) {
            $state['row_version'] = (int) $state['row_version'];
            $state['target_days'] = (int) $state['target_days'];
            $state['account_revision'] = (int) $state['account_revision'];
            $state['archive_commands'] = (int) $state['archive_commands'];
        }
        echo json_encode($state === false ? null : $state, JSON_THROW_ON_ERROR);
        break;

    case 'get-revision':
        $stmt = $pdo->prepare("
            SELECT account_states.account_revision
            FROM account_states
            JOIN users ON account_states.owner_id = users.id
            WHERE users.email = 'owner@example.test'
        ");
        $stmt->execute();
        $rev = $stmt->fetchColumn();
        echo json_encode(['status' => 'ok', 'account_revision' => (int) $rev]);
        break;

    case 'get-epoch':
        $stmt = $pdo->prepare("
            SELECT account_states.data_epoch
            FROM account_states
            JOIN users ON account_states.owner_id = users.id
            WHERE users.email = 'owner@example.test'
        ");
        $stmt->execute();
        $epoch = $stmt->fetchColumn();
        echo json_encode(['status' => 'ok', 'data_epoch' => (int) $epoch]);
        break;

    case 'bump-revision':
        $stmt = $pdo->prepare("
            UPDATE account_states
            SET account_revision = account_revision + 1
            FROM users
            WHERE account_states.owner_id = users.id AND users.email = 'owner@example.test'
            RETURNING account_states.account_revision
        ");
        $stmt->execute();
        $rev = $stmt->fetchColumn();
        echo json_encode(['status' => 'ok', 'account_revision' => (int) $rev]);
        break;

    case 'list-events':
        // The stored events of the owner: UTC instants as stored, in start order.
        $stmt = $pdo->prepare("
            SELECT e.id, e.name, e.description, e.row_version,
                   to_char(e.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS starts_at,
                   to_char(e.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS ends_at
            FROM events e
            JOIN users u ON u.id = e.owner_id
            WHERE u.email = 'owner@example.test'
            ORDER BY e.starts_at, e.id
        ");
        $stmt->execute();
        $rows = $stmt->fetchAll();
        foreach ($rows as &$row) {
            $row['row_version'] = (int) $row['row_version'];
        }
        unset($row);
        echo json_encode(['status' => 'ok', 'events' => $rows], JSON_THROW_ON_ERROR);
        break;

    case 'get-notes-count':
        $stmt = $pdo->prepare("
            SELECT COUNT(*)
            FROM notes
            JOIN users ON notes.owner_id = users.id
            WHERE users.email = 'owner@example.test'
        ");
        $stmt->execute();
        $count = (int) $stmt->fetchColumn();
        echo json_encode(['status' => 'ok', 'count' => $count]);
        break;

    case 'get-note':
        // The stored state of one note, or exists=false once it is hard-deleted.
        $noteId = $argv[2] ?? '';
        $stmt = $pdo->prepare("
            SELECT n.notebook_id, nb.name AS notebook_name, n.title, n.body, n.content_version, n.membership_version
            FROM notes n
            JOIN notebooks nb ON nb.id = n.notebook_id
            JOIN users u ON u.id = n.owner_id
            WHERE n.id = CAST(:id AS uuid) AND u.email = 'owner@example.test'
        ");
        $stmt->execute(['id' => $noteId]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        if ($row === false) {
            echo json_encode(['status' => 'ok', 'exists' => false], JSON_THROW_ON_ERROR);
            break;
        }
        echo json_encode([
            'status' => 'ok',
            'exists' => true,
            'notebook_id' => $row['notebook_id'],
            'notebook_name' => $row['notebook_name'],
            'title' => $row['title'],
            'body' => $row['body'],
            'content_version' => (int) $row['content_version'],
            'membership_version' => (int) $row['membership_version'],
        ], JSON_THROW_ON_ERROR);
        break;

    case 'seed-note':
        // A saved note; a larger age sorts it further down the note list. It goes into the default
        // notebook, or into the named one, which is created on first use.
        $title = $argv[2] ?? '';
        $body = $argv[3] ?? '';
        $minutesAgo = (int) ($argv[4] ?? 0);
        $notebookName = trim($argv[5] ?? '');
        if (trim($title) === '' || $minutesAgo < 0) {
            fwrite(STDERR, "Invalid note seed\n");
            exit(1);
        }
        $data = random_bytes(16);
        $data[6] = chr(ord($data[6]) & 0x0F | 0x40);
        $data[8] = chr(ord($data[8]) & 0x3F | 0x80);
        $noteId = vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($data), 4));
        if ($notebookName !== '') {
            $createNotebook = $pdo->prepare("
                INSERT INTO notebooks (id, owner_id, name, is_default, row_version, created_at, updated_at)
                SELECT gen_random_uuid(), u.id, CAST(:name AS varchar), false, 1, NOW(), NOW()
                FROM users u
                WHERE u.email = 'owner@example.test'
                  AND NOT EXISTS (SELECT 1 FROM notebooks n WHERE n.owner_id = u.id AND n.name = CAST(:existing AS varchar))
            ");
            $createNotebook->execute(['name' => $notebookName, 'existing' => $notebookName]);
        }
        $target = $notebookName === '' ? 'n.is_default' : 'n.name = :notebook_name';
        $stmt = $pdo->prepare("
            INSERT INTO notes (id, owner_id, notebook_id, title, body, row_version, created_at, updated_at)
            SELECT :id, u.id, n.id, :title, :body, 1,
                   NOW() - make_interval(mins => CAST(:created_age AS integer)),
                   NOW() - make_interval(mins => CAST(:updated_age AS integer))
            FROM users u
            JOIN notebooks n ON n.owner_id = u.id AND {$target}
            WHERE u.email = 'owner@example.test'
            RETURNING notebook_id
        ");
        $stmt->execute([
            'id' => $noteId,
            'title' => $title,
            'body' => $body,
            'created_age' => $minutesAgo,
            'updated_age' => $minutesAgo,
            ...($notebookName === '' ? [] : ['notebook_name' => $notebookName]),
        ]);
        $notebookId = $stmt->fetchColumn();
        if ($notebookId === false) {
            fwrite(STDERR, "No notebook to seed into\n");
            exit(1);
        }
        echo json_encode(['status' => 'ok', 'id' => $noteId, 'notebook_id' => $notebookId], JSON_THROW_ON_ERROR);
        break;

    case 'seed-short-notes':
        // Many short notes in the default notebook, for the search timing fixture.
        $count = (int) ($argv[2] ?? 0);
        if ($count < 1 || $count > 5000) {
            fwrite(STDERR, "Invalid note count (must be 1-5000)\n");
            exit(1);
        }
        $stmt = $pdo->prepare("
            INSERT INTO notes (id, owner_id, notebook_id, title, body, row_version, created_at, updated_at)
            SELECT gen_random_uuid(), u.id, n.id,
                   'Ghi chú số ' || i,
                   'Nội dung ngắn của ghi chú số ' || i || ' để đo thời gian tìm kiếm.',
                   1, NOW() - make_interval(secs => i), NOW() - make_interval(secs => i)
            FROM users u
            JOIN notebooks n ON n.owner_id = u.id AND n.is_default
            CROSS JOIN generate_series(1, CAST(:count AS integer)) AS i
            WHERE u.email = 'owner@example.test'
        ");
        $stmt->execute(['count' => $count]);
        echo json_encode(['status' => 'ok', 'count' => $stmt->rowCount()], JSON_THROW_ON_ERROR);
        break;

    case 'seed-journal':
        // A challenge whose journal holds the text: note search must never return it.
        $journal = $argv[2] ?? '';
        if (trim($journal) === '') {
            fwrite(STDERR, "Invalid journal seed\n");
            exit(1);
        }
        $stmt = $pdo->prepare("
            WITH challenge AS (
                INSERT INTO challenges (id, owner_id, name, start_date, row_version, created_at, updated_at)
                SELECT gen_random_uuid(), u.id, 'Challenge có nhật ký', CURRENT_DATE, 1, NOW(), NOW()
                FROM users u WHERE u.email = 'owner@example.test'
                RETURNING id, owner_id, start_date
            )
            INSERT INTO challenge_daily_records (owner_id, challenge_id, local_date, journal, journal_version, created_at, updated_at)
            SELECT owner_id, id, start_date, :journal, 1, NOW(), NOW() FROM challenge
        ");
        $stmt->execute(['journal' => $journal]);
        echo json_encode(['status' => 'ok', 'count' => $stmt->rowCount()], JSON_THROW_ON_ERROR);
        break;

    case 'seed-challenge':
        // A challenge with its first target period on start_date; archived_on is optional.
        $name = $argv[2] ?? '';
        $startDate = $argv[3] ?? '';
        $targetDays = (int) ($argv[4] ?? 0);
        $archivedOn = $argv[5] ?? '';
        $start = DateTimeImmutable::createFromFormat('!Y-m-d', $startDate);
        if (trim($name) === '' || $start === false || $start->format('Y-m-d') !== $startDate || $targetDays < 1 || $targetDays > 7) {
            fwrite(STDERR, "Invalid challenge seed\n");
            exit(1);
        }
        if ($archivedOn !== '') {
            $archived = DateTimeImmutable::createFromFormat('!Y-m-d', $archivedOn);
            if ($archived === false || $archived->format('Y-m-d') !== $archivedOn || $archivedOn < $startDate) {
                fwrite(STDERR, "Invalid archived_on\n");
                exit(1);
            }
        }
        $data = random_bytes(16);
        $data[6] = chr(ord($data[6]) & 0x0F | 0x40);
        $data[8] = chr(ord($data[8]) & 0x3F | 0x80);
        $challengeId = vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($data), 4));
        $pdo->beginTransaction();
        $stmt = $pdo->prepare("
            INSERT INTO challenges (id, owner_id, name, start_date, archived_on, row_version, created_at, updated_at)
            SELECT :id, u.id, :name, :start_date, CAST(NULLIF(:archived_on, '') AS date), 1, NOW(), NOW()
            FROM users u WHERE u.email = 'owner@example.test'
        ");
        $stmt->execute(['id' => $challengeId, 'name' => $name, 'start_date' => $startDate, 'archived_on' => $archivedOn]);
        $stmt = $pdo->prepare("
            INSERT INTO challenge_target_periods (owner_id, challenge_id, target_days, effective_from, created_at, updated_at)
            SELECT u.id, :id, :target_days, :start_date, NOW(), NOW()
            FROM users u WHERE u.email = 'owner@example.test'
        ");
        $stmt->execute(['id' => $challengeId, 'target_days' => $targetDays, 'start_date' => $startDate]);
        $pdo->commit();
        echo json_encode(['status' => 'ok', 'id' => $challengeId], JSON_THROW_ON_ERROR);
        break;

    case 'seed-event':
        $name = $argv[2] ?? '';
        $startsAt = $argv[3] ?? '';
        $endsAt = $argv[4] ?? '';
        if (trim($name) === '' || strtotime($startsAt) === false || strtotime($endsAt) === false || strtotime($endsAt) <= strtotime($startsAt)) {
            fwrite(STDERR, "Invalid event seed\n");
            exit(1);
        }
        $stmt = $pdo->prepare("
            INSERT INTO events (id, owner_id, name, description, starts_at, ends_at, row_version, created_at, updated_at)
            SELECT gen_random_uuid(), u.id, :name, 'Mô tả sự kiện', CAST(:starts_at AS timestamptz), CAST(:ends_at AS timestamptz), 1, NOW(), NOW()
            FROM users u WHERE u.email = 'owner@example.test'
        ");
        $stmt->execute(['name' => $name, 'starts_at' => $startsAt, 'ends_at' => $endsAt]);
        echo json_encode(['status' => 'ok', 'count' => $stmt->rowCount()], JSON_THROW_ON_ERROR);
        break;

    case 'seed-target-period':
        $challengeId = $argv[2] ?? '';
        $effectiveFrom = $argv[3] ?? '';
        $targetDays = (int) ($argv[4] ?? 0);
        if (preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $challengeId) !== 1) {
            fwrite(STDERR, "Invalid challenge ID\n");
            exit(1);
        }
        $date = DateTimeImmutable::createFromFormat('!Y-m-d', $effectiveFrom);
        if ($date === false || $date->format('Y-m-d') !== $effectiveFrom) {
            fwrite(STDERR, "Invalid effective_from date\n");
            exit(1);
        }
        if ($targetDays < 1 || $targetDays > 7) {
            fwrite(STDERR, "Invalid target_days (must be 1-7)\n");
            exit(1);
        }
        $stmt = $pdo->prepare("
            INSERT INTO challenge_target_periods (owner_id, challenge_id, target_days, effective_from, created_at, updated_at)
            SELECT u.id, :challenge_id, :target_days, :effective_from, NOW(), NOW()
            FROM users u WHERE u.email = 'owner@example.test'
            ON CONFLICT (challenge_id, effective_from) DO UPDATE
            SET target_days = :target_days, updated_at = NOW()
        ");
        $stmt->execute([
            'challenge_id' => $challengeId,
            'target_days' => $targetDays,
            'effective_from' => $effectiveFrom,
        ]);
        echo json_encode(['status' => 'ok', 'challenge_id' => $challengeId, 'effective_from' => $effectiveFrom, 'target_days' => $targetDays], JSON_THROW_ON_ERROR);
        break;

    case 'clear-target-periods':
        $challengeId = $argv[2] ?? '';
        if (preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $challengeId) !== 1) {
            fwrite(STDERR, "Invalid challenge ID\n");
            exit(1);
        }
        $stmt = $pdo->prepare('DELETE FROM challenge_target_periods WHERE challenge_id = :challenge_id');
        $stmt->execute(['challenge_id' => $challengeId]);
        echo json_encode(['status' => 'ok', 'challenge_id' => $challengeId], JSON_THROW_ON_ERROR);
        break;

    case 'set-challenge-start-date':
        $challengeId = $argv[2] ?? '';
        $startDate = $argv[3] ?? '';
        if (preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $challengeId) !== 1) {
            fwrite(STDERR, "Invalid challenge ID\n");
            exit(1);
        }
        $date = DateTimeImmutable::createFromFormat('!Y-m-d', $startDate);
        if ($date === false || $date->format('Y-m-d') !== $startDate) {
            fwrite(STDERR, "Invalid start_date\n");
            exit(1);
        }
        $stmt = $pdo->prepare('
            UPDATE challenges
            SET start_date = :start_date, updated_at = NOW()
            WHERE id = :challenge_id
        ');
        $stmt->execute([
            'challenge_id' => $challengeId,
            'start_date' => $startDate,
        ]);
        echo json_encode(['status' => 'ok', 'challenge_id' => $challengeId, 'start_date' => $startDate], JSON_THROW_ON_ERROR);
        break;

    case 'set-challenge-archived-on':
        $challengeId = $argv[2] ?? '';
        $archivedOn = $argv[3] ?? '';
        if (preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $challengeId) !== 1) {
            fwrite(STDERR, "Invalid challenge ID\n");
            exit(1);
        }
        $date = DateTimeImmutable::createFromFormat('!Y-m-d', $archivedOn);
        if ($date === false || $date->format('Y-m-d') !== $archivedOn) {
            fwrite(STDERR, "Invalid archived_on\n");
            exit(1);
        }
        $stmt = $pdo->prepare('
            UPDATE challenges
            SET archived_on = :archived_on, updated_at = NOW()
            WHERE id = :challenge_id
        ');
        $stmt->execute(['challenge_id' => $challengeId, 'archived_on' => $archivedOn]);
        echo json_encode(['status' => 'ok', 'challenge_id' => $challengeId, 'archived_on' => $archivedOn], JSON_THROW_ON_ERROR);
        break;

    case 'age-challenge':
        // Moves every fact of a challenge into the past, which reads the same as account-today
        // moving on. Whole weeks keep the weekdays; keep the shift longer than the seeded
        // history so that no row collides with one not moved yet.
        $challengeId = $argv[2] ?? '';
        $days = (int) ($argv[3] ?? 0);
        if (preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $challengeId) !== 1) {
            fwrite(STDERR, "Invalid challenge ID\n");
            exit(1);
        }
        if ($days < 7 || $days % 7 !== 0) {
            fwrite(STDERR, "Invalid shift (must be a positive number of whole weeks in days)\n");
            exit(1);
        }
        $pdo->beginTransaction();
        foreach ([
            'UPDATE challenges SET start_date = start_date - CAST(:days AS integer), archived_on = archived_on - CAST(:archived_days AS integer) WHERE id = :challenge_id',
            'UPDATE challenge_target_periods SET effective_from = effective_from - CAST(:days AS integer) WHERE challenge_id = :challenge_id',
            'UPDATE challenge_daily_records SET local_date = local_date - CAST(:days AS integer) WHERE challenge_id = :challenge_id',
        ] as $sql) {
            $params = ['challenge_id' => $challengeId, 'days' => $days];
            if (str_contains($sql, ':archived_days')) {
                $params['archived_days'] = $days;
            }
            $pdo->prepare($sql)->execute($params);
        }
        $pdo->commit();
        echo json_encode(['status' => 'ok', 'challenge_id' => $challengeId, 'days' => $days], JSON_THROW_ON_ERROR);
        break;

    case 'seed-daily-record':
        $challengeId = $argv[2] ?? '';
        $localDate = $argv[3] ?? '';
        $isDone = filter_var($argv[4] ?? 'true', FILTER_VALIDATE_BOOLEAN);
        $completionVersion = (int) ($argv[5] ?? 1);
        if (preg_match('/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iD', $challengeId) !== 1) {
            fwrite(STDERR, "Invalid challenge ID\n");
            exit(1);
        }
        $date = DateTimeImmutable::createFromFormat('!Y-m-d', $localDate);
        if ($date === false || $date->format('Y-m-d') !== $localDate) {
            fwrite(STDERR, "Invalid local_date\n");
            exit(1);
        }
        $journalText = $argv[6] ?? '';
        $stmt = $pdo->prepare("
            INSERT INTO challenge_daily_records (owner_id, challenge_id, local_date, is_done, completion_version, journal, journal_version, created_at, updated_at)
            SELECT u.id, :challenge_id, :local_date, :is_done, :completion_version, NULLIF(CAST(:journal AS text), ''), CASE WHEN CAST(:journal_flag AS text) = '' THEN 0 ELSE 1 END, NOW(), NOW()
            FROM users u WHERE u.email = 'owner@example.test'
            ON CONFLICT (challenge_id, local_date) DO UPDATE
            SET is_done = :is_done, completion_version = :completion_version, updated_at = NOW()
        ");
        $stmt->execute([
            'challenge_id' => $challengeId,
            'local_date' => $localDate,
            'is_done' => $isDone ? 1 : 0,
            'completion_version' => $completionVersion,
            'journal' => $journalText,
            'journal_flag' => $journalText,
        ]);
        echo json_encode(['status' => 'ok', 'challenge_id' => $challengeId, 'local_date' => $localDate, 'is_done' => $isDone], JSON_THROW_ON_ERROR);
        break;

    default:
        fwrite(STDERR, "Unknown action: {$action}\n");
        exit(1);
}

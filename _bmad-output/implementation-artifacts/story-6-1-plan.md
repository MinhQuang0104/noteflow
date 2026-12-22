---
schema_version: 2
story_id: "6.1"
story:
  path: _bmad-output/implementation-artifacts/6-1-xuất-backup-đầy-đủ-và-nhất-quán.md
  normative_digest: sha256:6ba8f48bce774fdeb5aefcdb868dd51eef982248a09a5a820346ced8d83d3310
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:278becd39cdda682776c3bdc9904343508f436084c590391de0903d814c8a45f
sprint_key: 6-1-xuất-backup-đầy-đủ-và-nhất-quán
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:6ba8f48bce774fdeb5aefcdb868dd51eef982248a09a5a820346ced8d83d3310
  approved_at: 2026-12-21
readiness:
  status: READY
  story_normative_digest: sha256:6ba8f48bce774fdeb5aefcdb868dd51eef982248a09a5a820346ced8d83d3310
  dependency_sprint_keys: [5-3-hiển-thị-challenge-done-trên-lịch]
current_slice: B
risk:
  level: HIGH
  flags: [security, public_contract]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [security, public_contract]
    scope:
      paths: [contracts/backup/backup-v1.schema.json, backend/app/Modules/Backup/Domain/CanonicalJson.php, backend/app/Modules/Backup/Domain/BackupValidator.php, backend/app/Modules/Backup/Domain/Exceptions/InvalidBackupException.php, backend/app/Modules/Backup/Application/ExportBackupQuery.php, backend/app/Http/Controllers/BackupExportController.php, backend/routes/api.php, contracts/openapi.yaml, backend/tests/Unit/CanonicalJsonTest.php, backend/tests/Unit/BackupValidatorTest.php, backend/tests/Feature/BackupExportTest.php, backend/tests/Feature/BackupExportApiTest.php, backend/tests/Contract/BackupExportContractTest.php, frontend/src/api/schema.generated.ts, frontend/src/api/backup.ts, frontend/src/api/__tests__/backup.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:validate and npm run contract:check in frontend
      - npm run type-check, npm run lint and npm run test:unit -- --run src/api/__tests__/backup.spec.ts in frontend
      - CanonicalJsonTest proves sorted keys at every depth, no insignificant whitespace, unescaped UTF-8 and slashes, list order kept, and the same SHA-256 for the same data in any key order
      - BackupValidatorTest proves a valid snapshot passes, and that a wrong format marker, an unsupported schema_version, a missing or extra field, a count mismatch, a payload_sha256 mismatch, an invalid timezone, a duplicate ID, zero or two default notebooks, a note in a missing notebook, a record or target of a missing challenge, a target outside 1 to 7, a duplicate record per challenge and date, a first target not effective on start_date, a later target not on a Monday or more than one later target, archived_on before start_date, a record outside start_date to archived_on, an event not ending after it starts and an over-long field each fail with their own reason code and the JSON path of the offending record; a parity test proves backup-v1.schema.json lists exactly the fields the validator accepts
      - BackupExportTest proves the snapshot holds every notebook, note, challenge (active and archived), target period, daily record (Done, undone with a journal, journal only) and event of the owner with the timezone, holds no other owner's data, holds no users, sessions, tokens, revision, epoch, write state, ledger, operation or version fields, reads in one REPEATABLE READ read-only transaction (a write committed by another connection after the export transaction started is absent), uses one time context for exported_at and the file name, is accepted by the validator, and leaves account_revision unchanged
      - BackupExportApiTest and BackupExportContractTest cover guest 401, the attachment headers and file name in the account-local date, Cache-Control private, no-store, a forced reader or validator failure returning backup_export_failed with no snapshot body, no payload in the log, and every success and problem response against the OpenAPI schemas
      - backup.spec.ts proves the client returns a file only for a complete response with format "noteflow-backup" and schema_version 1, and rejects a problem response, a truncated or unparsable body and a wrong format marker without returning a file
    baseline_commit: d911df2fb50d7024de2a14d834411ba1fe2b3f2c
    checkpoint_commit: 74e27585cabd511ef101bd86847c4a59a58961db
    subject_digest: sha256:f02fe1502d3cc1f0d920f2bb38b99902c3ab5c62a926971e601144419c7fc0ab
    changed_paths_sha256: sha256:0786a6c364d2eb426bf9ee52041fe08c96537abf523be245d12a5f56ff9d4ff1
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-6-1/A-implementation.json
        digest: sha256:6c62cd68597b2c11b3875fef452176a2fa86b3b48db8681214b3243eb85b8b98
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-6-1/A-verification.json
        digest: sha256:1a9d0b7509317e817ef7d83fd715394a628dc97ddf62c2ecc654fd4a075c2de3
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-6-1/A-review.json
        digest: sha256:89eedc756a728629b0fa6e84e6e7091a429f43cb841369e9685c499af44db1ef
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 16 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 74e27585cabd511ef101bd86847c4a59a58961db
      risk_context_digest: sha256:5882f66decc89717eab4858616acfb3a39ac67286539c5c9fbd661c664f75496
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
  - id: B
    status: reviewed
    task_refs: [T-4]
    depends_on: [A]
    executor: claude
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/BackupExportPanel.vue, frontend/src/components/__tests__/BackupExportPanel.spec.ts, frontend/src/views/AccountSettingsView.vue, frontend/src/views/__tests__/account-time.spec.ts, tests/e2e/backup-export.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/BackupExportPanel.spec.ts src/views/__tests__/account-time.spec.ts in frontend
      - BackupExportPanel.spec.ts proves "Xuất bản sao lưu" starts one export and is disabled while it runs with a "Đang tạo bản sao lưu…" status, a success saves exactly one file and shows its name and time, a failure shows the reason and "Thử lại" and saves no file, "Thử lại" starts a new export, the unsaved-data notice appears only while a note or journal draft is dirty, saving, failed or conflicting, and status messages are announced through a live region
      - account-time.spec.ts proves the Cài đặt view still shows the read-only timezone and now shows the "Sao lưu dữ liệu" section
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including backup-export.spec.ts (seed notebooks, notes, challenges with Done, journal, targets and an archive, and events; export from Cài đặt; the downloaded file parses, has schema_version 1, the expected counts and names, and contains no password, session, token or epoch field)
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: 6448a02110ff9e8da9d9e7d4e97f90d296e7dcd0
        checkpoint_commit: 4b8490f037cc49637dcd7f81a0d045ce345b9daa
        subject_digest: sha256:f02fe1502d3cc1f0d920f2bb38b99902c3ab5c62a926971e601144419c7fc0ab
        changed_paths_sha256: sha256:046868996cd125268dec6c9d360baebcdc32ef500563396c951df2266653d1ba
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-6-1/B-implementation.json
            digest: sha256:f63576bae5717b975f17798d5b4bff34a585834728826ff5640bb3500f088576
    current_attempt:
      attempt_id: 2
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-6-1/B-implementation-attempt-2.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-6-1/B-verification-attempt-2.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-6-1/B-review-attempt-2.json
    baseline_commit: 0ffc4a2335bfa6fa400a78db8bc068613ae3431a
    checkpoint_commit: 01809244dcd730abc6826ecacedea84929a6b2b4
    subject_digest: sha256:f02fe1502d3cc1f0d920f2bb38b99902c3ab5c62a926971e601144419c7fc0ab
    changed_paths_sha256: sha256:d6c9a6a8708da76727cbea96258ea282408c139aa295fb7fba63005028378706
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-6-1/B-implementation-attempt-2.json
        digest: sha256:6ad7c6d57b463d8a37a5bca43fe539fa6bb541d26f1e14f58e21042e36947545
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-6-1/B-verification-attempt-2.json
        digest: sha256:755430c95e2e762c7437c1235034ecd8250fe0b98292b0b3cf9dcfcc9c5fb2c3
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-6-1/B-review-attempt-2.json
        digest: sha256:2a0a281e6c8374c23ef4b9eb071e31705f49fe192a635ec5b7a3549003ee996a
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the Claude worker-authored MEDIUM slice, 1 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 01809244dcd730abc6826ecacedea84929a6b2b4
      risk_context_digest: sha256:5882f66decc89717eab4858616acfb3a39ac67286539c5c9fbd661c664f75496
      reviewer:
        type: lead
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-6-1/finalization.json
  receipt_digest: sha256:ab0001f6f30536c04bfc7a0d1aabe7137f8facd5127a2b92210b50cbf2c3a227
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:1583e44049a432196838b99caa99f9f6295572ee1267f970179e396e86660669
  implementation_commit_set_digest: sha256:3b9c5190e25eebe59df63ef63fb5f368e773b487ec196dbc1f271f415bcd89de
  final_scoped_tree_digest: sha256:1182922b5600f64588fbf826bf32e323b10f5c55a240ede679548ec7fd23896d
  prepared_from_head: cc6efa6aeca7f939003b7df575629b8fa571f4c5
human_approval:
  schema_version: 1
  story_id: "6.1"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-22T14:41:11.958Z"
  story_normative_digest: "sha256:6ba8f48bce774fdeb5aefcdb868dd51eef982248a09a5a820346ced8d83d3310"
  finalization_receipt_digest: "sha256:ab0001f6f30536c04bfc7a0d1aabe7137f8facd5127a2b92210b50cbf2c3a227"
  done_gate_summary_digest: "sha256:6b7d084f19344d70a30154fd9d0239b7b314bd8194df858d72018aad4bc51aa1"
  scope_paths_digest: "sha256:1583e44049a432196838b99caa99f9f6295572ee1267f970179e396e86660669"
  implementation_commit_set_digest: "sha256:3b9c5190e25eebe59df63ef63fb5f368e773b487ec196dbc1f271f415bcd89de"
  final_scope_digest: "sha256:1182922b5600f64588fbf826bf32e323b10f5c55a240ede679548ec7fd23896d"
  final_scoped_tree_digest: "sha256:1182922b5600f64588fbf826bf32e323b10f5c55a240ede679548ec7fd23896d"
  approved_review_head: "6eac8ad6a1341f2bf6a52b6d73f7b8504c5a6545"
  approved_commit: "6eac8ad6a1341f2bf6a52b6d73f7b8504c5a6545"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 6.1 execution plan

Slice A (Lead) creates the Backup module's export side: backup schema v1 (a
JSON Schema file documenting the format and a PHP validator that is the
authority), canonical JSON and payload_sha256, the export query that reads
every fact table in one read-only REPEATABLE READ transaction, and GET
/v1/backup/export that returns the validated file or a backup_export_failed
problem. The validator already holds every rule restore needs, so Stories 6.2
(preflight) and 6.3 (restore) reuse it unchanged. Slice A is HIGH (security,
public contract), so it takes the AI or owner review path.

Slice B (Claude worker) adds the "Sao lưu dữ liệu" section to Cài đặt with the
export button, its running, success and failure states and the unsaved-data
notice. Slice B is MEDIUM with a Claude worker executor, so it takes the
independent Lead review path.

Lead decisions confirmed by the owner with planning approval on 2026-12-21:
the backup file goes through the API, not private object storage (one owner
and a small dataset; no S3 SDK, bucket or presigned URLs), recorded as a
deviation from the AD-9 transport; the export is synchronous, so an error
returns a problem and no file, and there is no export operation row; the
PHP validator is the authority and backup-v1.schema.json documents the format
with a parity test, because adding a JSON Schema library to the backend image
is not worth it for one schema; row and component versions are not facts and
are not exported (restore starts every version at 1 under a new epoch);
created_at and updated_at are exported for notebooks, notes, challenges and
events because lists order by them.

Sequencing: slice A edits contracts/openapi.yaml, backend/routes/api.php and
frontend/src/api/schema.generated.ts after Story 5.3, so this Story depends on
5.3 to keep the chain's contract edits in order.

No feature map is added: the slices are verified by the obligations above, and
any changed path outside a recipe is disclosed at finalization as before.

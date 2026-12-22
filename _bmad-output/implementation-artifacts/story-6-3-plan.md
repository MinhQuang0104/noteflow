---
schema_version: 2
story_id: "6.3"
story:
  path: _bmad-output/implementation-artifacts/6-3-khôi-phục-toàn-bộ-dataset-nguyên-tử.md
  normative_digest: sha256:8b6414963634b88fa522962172ff6fc48b5080499d350470ebf29bef9253859a
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:b08a683dd1b31c6256fd827afc988fa4c7d50212e10b8fbb1b52cbab49da4a5c
sprint_key: 6-3-khôi-phục-toàn-bộ-dataset-nguyên-tử
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:8b6414963634b88fa522962172ff6fc48b5080499d350470ebf29bef9253859a
  approved_at: 2026-12-21
readiness:
  status: READY
  story_normative_digest: sha256:8b6414963634b88fa522962172ff6fc48b5080499d350470ebf29bef9253859a
  dependency_sprint_keys: [6-2-kiểm-tra-backup-trước-xác-nhận-import]
current_slice: B
risk:
  level: HIGH
  flags: [security, migration, destructive, concurrency, idempotency, public_contract]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [migration, destructive, concurrency, idempotency]
    scope:
      paths: [backend/database/migrations/2026_12_21_010000_create_backup_import_operations_table.php, backend/app/Modules/Backup/Domain/ImportOperation.php, backend/app/Modules/Backup/Domain/Exceptions/ImportRejectedException.php, backend/app/Modules/Backup/Contracts/RestoreFaultInjector.php, backend/app/Modules/Backup/Infrastructure/NoRestoreFault.php, backend/app/Modules/Backup/Application/StartRestoreUseCase.php, backend/app/Modules/Backup/Application/ReplaceDatasetUseCase.php, backend/app/Modules/Backup/Application/ReconcileImportOperation.php, backend/app/Providers/AppServiceProvider.php, backend/config/backup.php, backend/tests/Feature/BackupImportOperationPersistenceTest.php, backend/tests/Feature/BackupRestoreTest.php, backend/tests/Feature/BackupRestoreFailureTest.php, backend/tests/Feature/BackupRestoreConcurrencyTest.php, backend/tests/Feature/BackupImportReconciliationTest.php, backend/tests/Feature/BackupRoundTripTest.php]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - BackupImportOperationPersistenceTest proves PostgreSQL rejects an unknown status, a second pending operation of the same owner, an active operation while write_state is open, an active operation of another owner and a write_state outside open and locked_for_import
      - BackupRestoreTest proves the start step commits the pending operation, write_state locked_for_import and the active operation before the replacement begins (observed from a second connection through the fault port), that a stale data_epoch, a write_state other than open, a fingerprint that differs from the file and an invalid file are rejected with no operation and no fence, and that a successful replacement leaves exactly the snapshot's facts, one default notebook, every version at 1, the snapshot timezone, data_epoch and account_revision each one higher, the operation succeeded with to_epoch and finished_at, no active operation and write_state open
      - BackupRestoreFailureTest injects a failure after the deletes and a constraint violation inside the replacement and proves the previous facts, data_epoch and account_revision are unchanged, the operation is failed with a safe error code, the fence is reopened only by the locked failure step, and a new restore can then succeed
      - BackupRestoreConcurrencyTest proves a product write that holds the account lock finishes before the fence is set, a write that arrives while the fence is set is refused with write_fence_active and changes nothing, a second restore while one is pending is refused, and two starts with the same operation ID leave one operation
      - BackupImportReconciliationTest proves a pending operation with a live lease stays pending, an expired one is marked failed (restore_interrupted) and the fence reopened only after the account lock is taken and the operation re-read as pending, reconciliation waits while a replacement holds the lock and then sees succeeded, and a late replacement whose operation was reconciled stops without writing
      - BackupRoundTripTest exports a seeded dataset (notebooks, notes, active and archived challenges with target changes, Done, undone and journal-only records, events crossing midnight, a non-default timezone), restores it over a different dataset, exports again and proves the data section and payload_sha256 are identical, and that challenge progress, current, longest and archived streaks, the week history, the event day range and note search return the same results as before
    baseline_commit: e62c1f46a2ebfe4ddbb4cb32257755d2b069753f
    checkpoint_commit: 3fc73b875f4d0488c926616be5e5c94fc75f7e8a
    subject_digest: sha256:b2eab70f5f68cf94e78e8017f1c078bbe31e5f47b308e60b51593acab07dde30
    changed_paths_sha256: sha256:3630e222c70cb35e605e7358327a9b267f781f661da1254b7d5d7c3d4c779c05
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-6-3/A-implementation.json
        digest: sha256:c145c2ccd7c4dfa471dae10a75b2491007c6695d12b4cc492cecc9ba1eb09e86
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-6-3/A-verification.json
        digest: sha256:0082fe47ae423172800f78b76542177af44f57e264489c3fa741e1d255dcf3ae
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-6-3/A-review.json
        digest: sha256:4dbc522c17ac3b2021bd6d67054d6d88bd6ca4643d369f219c6fe72eab11cc09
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
      reviewed_commit: 3fc73b875f4d0488c926616be5e5c94fc75f7e8a
      risk_context_digest: sha256:4269be525bf350a20ec5f4c223ecb9eac254476abde1043e1b5bac979da97aef
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
  - id: B
    status: reviewed
    task_refs: [T-4]
    depends_on: [A]
    executor: lead
    risk:
      level: HIGH
      flags: [security, concurrency, idempotency, public_contract]
    scope:
      paths: [backend/app/Http/Controllers/BackupImportController.php, backend/app/Http/Controllers/AccountContextController.php, backend/routes/api.php, contracts/openapi.yaml, backend/tests/Feature/BackupImportApiTest.php, backend/tests/Feature/WriteFenceTest.php, backend/tests/Feature/AccountContextTest.php, backend/tests/Contract/BackupImportContractTest.php, frontend/src/api/schema.generated.ts, frontend/src/api/backup.ts, frontend/src/api/__tests__/backup.spec.ts, frontend/src/api/__tests__/account.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:validate and npm run contract:check in frontend
      - npm run type-check, npm run lint and npm run test:unit -- --run src/api/__tests__/backup.spec.ts src/api/__tests__/account.spec.ts in frontend
      - BackupImportApiTest covers guest 401, a successful import returning succeeded with the new data_epoch and account_revision, a replay of the same operation_id and fingerprint returning the same operation without a second restore, a different fingerprint under the same operation_id as idempotency_key_reused, stale_data_epoch, import_in_progress while another operation is pending, backup_invalid, backup_too_large, GET of an unknown or another owner's operation as not found, GET of a succeeded, failed and interrupted operation, and no backup content in the log
      - WriteFenceTest sets write_state locked_for_import with an active operation and proves every product mutation endpoint (challenge create, update, archive, completion, journal, pending target set and cancel; notebook create, update and delete; note create, update, move and delete; event create, update and delete) returns 423 write_fence_active and leaves facts and account_revision unchanged, while every read endpoint still answers
      - AccountContextTest proves active_import_operation_id is null when open and the operation ID while write_state is locked_for_import
      - BackupImportContractTest checks every success and problem response of both endpoints and the extended account context against the OpenAPI schemas
      - backup.spec.ts and account.spec.ts prove the import client sends operation_id, data_epoch, fingerprint and the file unchanged, the status client reads an operation by ID, a network failure is reported as an unknown outcome and not as failed, and an account context without active_import_operation_id still parses
      - tests/e2e/helpers/db-helper.php reset deletes the owner's import operations and restores write_state open with no active operation (inspected in the diff; the full e2e suite is run by Story 6.4)
    baseline_commit: e783f3620af6dc2a87fa19d9e8ddad040a61d62b
    checkpoint_commit: 69f34aa506daaf6fc5dd5cc28eb8d8755ebb0d3a
    subject_digest: sha256:b2eab70f5f68cf94e78e8017f1c078bbe31e5f47b308e60b51593acab07dde30
    changed_paths_sha256: sha256:9397200f00c78475b9f80f6d9ae2eef132265ac2bb4c2332e38dccda8d1e4707
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-6-3/B-implementation.json
        digest: sha256:abd7b4b82ee0c626656a247400e2df52edff969559adf17d54f5a6496b1e41d5
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-6-3/B-verification.json
        digest: sha256:b2f54f1c7fa4fa8bc3098cb0c7cc77bedb1b8181058e4ce6d37a06a3f06cfb6b
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-6-3/B-review.json
        digest: sha256:c819f75fa5df4f3ae4c6b71bd1675e45e7effacc8a9911d83d79b671f4ead6f7
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 13 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 69f34aa506daaf6fc5dd5cc28eb8d8755ebb0d3a
      risk_context_digest: sha256:4269be525bf350a20ec5f4c223ecb9eac254476abde1043e1b5bac979da97aef
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-6-3/finalization.json
  receipt_digest: sha256:132f151206e7e022a15eed14b8a07ebdf72b267e43de76bbbaffa7cbcaad99ee
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:7ca60fdd0f0750fe735293fd302f50c0b0d6956c18dba4a113052fda45bc2358
  implementation_commit_set_digest: sha256:a106eb220600facbb5421ac723b88cff5013ac09a9cfb89c8206049e53bf0105
  final_scoped_tree_digest: sha256:1926c8bdf244a9c5be42767e2602f47877411d74244348a8acd9534ed4c2add2
  prepared_from_head: f02035432f38d93da73e45ad098a71ab2c9b0058
human_approval:
  schema_version: 1
  story_id: "6.3"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-22T14:41:57.950Z"
  story_normative_digest: "sha256:8b6414963634b88fa522962172ff6fc48b5080499d350470ebf29bef9253859a"
  finalization_receipt_digest: "sha256:132f151206e7e022a15eed14b8a07ebdf72b267e43de76bbbaffa7cbcaad99ee"
  done_gate_summary_digest: "sha256:eae83978fc587790071e0444f1921bd2e542fdacb0af47f041426be6f2db5564"
  scope_paths_digest: "sha256:7ca60fdd0f0750fe735293fd302f50c0b0d6956c18dba4a113052fda45bc2358"
  implementation_commit_set_digest: "sha256:a106eb220600facbb5421ac723b88cff5013ac09a9cfb89c8206049e53bf0105"
  final_scope_digest: "sha256:1926c8bdf244a9c5be42767e2602f47877411d74244348a8acd9534ed4c2add2"
  final_scoped_tree_digest: "sha256:1926c8bdf244a9c5be42767e2602f47877411d74244348a8acd9534ed4c2add2"
  approved_review_head: "35de22b13103fb397af3831df04ec23440fbaaaa"
  approved_commit: "35de22b13103fb397af3831df04ec23440fbaaaa"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 6.3 execution plan

Slice A (Lead) builds restore in the Backup module without HTTP: the
backup_import_operations table and the active operation on account_states,
the start step that commits the operation and the write fence, the
replacement transaction that swaps every fact and opens the fence in the same
commit, the locked failure step, reconciliation of an interrupted operation,
and the round-trip proof through the Story 6.1 export. Slice B (Lead) exposes
it: POST /v1/backup/imports and GET /v1/backup/imports/{operationId}, the
account context field, a fence proof across every product mutation, the
contract and the typed client. Both slices are HIGH, so they take the AI or
owner review path.

Lead decisions confirmed by the owner with planning approval on 2026-12-21:
restore runs synchronously inside the confirm request (start step committed
first, then the replacement), so no queue worker is added; the confirm request
carries the file again with the preflight fingerprint and the server
revalidates it; the operation ID is generated by the client so a lost response
can be queried and a resend replays instead of restoring twice; the lease is
120 seconds (config backup.restore_lease_seconds) and reconciliation runs when
the status is read; versions restart at 1 under the new epoch; the backup
module writes every product table directly inside one transaction, the
orchestration exception ARCHITECTURE-PROPOSAL declares for backup;
active_import_operation_id is nullable and not required in the OpenAPI
schema, so existing client mocks of the account context stay valid.

Lead Plan maintenance 1 (night chain, 2026-12-22, slice A not started):
the Story calls the fenced state "importing"; since Story 2.1 the stored
value and the public AccountContext.write_state enum are locked_for_import,
so "importing" means locked_for_import and nothing is renamed (no contract
or e2e helper change). The database check is one-directional: a non-null
active_import_operation_id requires write_state locked_for_import, while
locked_for_import without an operation stays legal, because 23 existing
backend tests and the e2e helper set it to exercise the write fence. The
restore use case always sets both together under the account_states lock,
and failure and reconciliation reopen the fence only for their own
operation. No acceptance criterion changes.

Sequencing: slice A adds a migration and slice B edits contracts/openapi.yaml,
backend/routes/api.php and frontend/src/api/schema.generated.ts after Story
6.2. The full e2e suite is not an obligation here because no UI changes;
Story 6.4 runs it with the restore journey.

No feature map is added: the slices are verified by the obligations above, and
any changed path outside a recipe is disclosed at finalization as before.

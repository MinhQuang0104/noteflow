---
schema_version: 2
story_id: "7.15"
story:
  path: _bmad-output/implementation-artifacts/7-15-từ-chối-đúng-dữ-liệu-đầu-vào-sai.md
  normative_digest: sha256:263b0704f99f6914f1cd17025ad6d4d0ddbcc6d34bdeef9484f81384a64fc621
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:0fe3ef60f3f5229a12743b444f6d3891084372dbda456b10a33cdfed313cee46
sprint_key: 7-15-từ-chối-đúng-dữ-liệu-đầu-vào-sai
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:263b0704f99f6914f1cd17025ad6d4d0ddbcc6d34bdeef9484f81384a64fc621
  approved_at: 2026-12-25
readiness:
  status: READY
  story_normative_digest: sha256:263b0704f99f6914f1cd17025ad6d4d0ddbcc6d34bdeef9484f81384a64fc621
  dependency_sprint_keys: [7-10-nhập-và-xuất-bản-sao-lưu-báo-đúng-kết-quả, 7-12-trạng-thái-trống-focus-và-màn-hình-nhỏ]
current_slice: A
risk:
  level: HIGH
  flags: [security, public_contract, time_invariant]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4, T-5, T-6, T-7, T-8]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [security, public_contract, time_invariant]
    scope:
      paths: [backend/app/Modules/Backup/Domain/BackupValidator.php, backend/app/Modules/Backup/Application/ReconcileImportOperation.php, backend/app/Modules/Backup/Application/StartRestoreUseCase.php, backend/app/Modules/Challenges/Domain/ChallengeDayWindow.php, backend/app/Modules/Challenges/Application/UseCases/GetChallengeListQuery.php, backend/app/Modules/Challenges/Application/UseCases/GetCurrentWeekProgressQuery.php, backend/app/Modules/Challenges/Application/UseCases/MarkCompletionUseCase.php, backend/app/Modules/Events/Domain/EventInterval.php, backend/app/Modules/Events/Application/UseCases/GetEventsInRangeQuery.php, backend/app/Http/Controllers/BackupImportController.php, backend/app/Http/Controllers/ChallengeCompletionController.php, backend/app/Http/Controllers/ChallengeCompletionRangeController.php, backend/app/Http/Controllers/ChallengeController.php, backend/app/Http/Controllers/ChallengeJournalController.php, backend/app/Http/Controllers/ChallengeProgressController.php, backend/app/Http/Controllers/ChallengeTargetController.php, backend/app/Http/Controllers/ChallengeWeekDaysController.php, backend/app/Http/Controllers/Controller.php, backend/app/Http/Controllers/EventController.php, backend/app/Http/Controllers/NotebookController.php, backend/app/Http/Controllers/NoteController.php, backend/bootstrap/app.php, backend/config/database.php, backend/tests/Unit/BackupValidatorTest.php, backend/tests/Unit/ChallengeDayWindowTest.php, backend/tests/Unit/EventIntervalTest.php, backend/tests/Feature/BackupRestoreFailureTest.php, backend/tests/Feature/BackupPreflightTest.php, backend/tests/Feature/BackupPreflightApiTest.php, backend/tests/Feature/BackupRoundTripTest.php, backend/tests/Feature/BackupImportReconciliationTest.php, backend/tests/Feature/BackupImportApiTest.php, backend/tests/Feature/ChallengeApiTest.php, backend/tests/Feature/ChallengeCompletionApiTest.php, backend/tests/Feature/ChallengeJournalApiTest.php, backend/tests/Feature/ChallengePendingTargetApiTest.php, backend/tests/Feature/ChallengeUseCasesTest.php, backend/tests/Feature/ChallengeWeekDaysApiTest.php, backend/tests/Feature/CompletionRangeApiTest.php, backend/tests/Feature/EventApiTest.php, backend/tests/Feature/EventRangeQueryTest.php, backend/tests/Feature/NoteApiTest.php, backend/tests/Feature/NotebookApiTest.php, backend/tests/Feature/QueryErrorLogTest.php, backend/tests/Contract/ChallengeContractTest.php, backend/tests/Contract/EventContractTest.php, backend/tests/Contract/NoteContractTest.php, backend/tests/Contract/NotebookContractTest.php, backend/tests/Contract/OpenApiResponseValidator.php, contracts/openapi.yaml, frontend/src/api/schema.generated.ts, frontend/src/views/ChallengesView.vue, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/components/EventFormDialog.vue, frontend/src/components/__tests__/EventFormDialog.spec.ts, tests/e2e/events.spec.ts, tests/e2e/challenges.spec.ts, backend/app/Modules/Backup/Domain/Exceptions/InvalidBackupException.php, backend/tests/Feature/BackupExportTest.php, backend/tests/Feature/BackupExportApiTest.php, backend/tests/Feature/BackupRestoreTest.php, backend/tests/Feature/BackupRestoreConcurrencyTest.php, backend/tests/Feature/ChallengeArchiveApiTest.php, backend/tests/Feature/ChallengePendingTargetTest.php, backend/tests/Feature/ChallengeProgressSummaryApiTest.php, backend/tests/Feature/ChallengeWeekProgressTest.php, backend/tests/Feature/EventUseCasesTest.php, backend/tests/Feature/NoteMoveDeleteApiTest.php, backend/tests/Feature/NoteSearchApiTest.php, backend/tests/Contract/BackupExportContractTest.php, backend/tests/Contract/BackupImportContractTest.php, backend/tests/Contract/BackupPreflightContractTest.php, backend/tests/Contract/CompletionRangeContractTest.php, frontend/src/views/__tests__/calendar.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:generate, npm run contract:validate and npm run contract:check in frontend
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - BackupValidatorTest proves a trailing newline is refused for each pattern, and the three new rules, each with the nearest accepted value, and that a blank journal and a long description still pass
      - BackupRoundTripTest proves a dataset with an event before 1900, a description over 5,000 characters and a blank journal can still be exported and restored
      - the API tests prove a year 0000, an upper-case challenge ID on every challenge route, a parameter name with invalid UTF-8 on every endpoint that refuses unknown parameters, read and write, and an operation ID with an encoded newline never give a 500, and that a Done with an upper-case ID is stored once under the lower-case ID
      - EventIntervalTest and EventApiTest prove 1899-12-31 is refused and 1900-01-01 accepted for start, end and range, and that year 0001 gives 422
      - the contract tests prove every write route refuses the text "1" for an integer field and that the request bodies used in the tests match the schemas
      - QueryErrorLogTest forces a database error while a note, a journal and an event are saved and proves the log holds the SQLSTATE and the route and none of the content
      - a test that removes a challenge between the two list reads proves the answer is one consistent state without a 500
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including the error at the date field for 1899 and at the description field for 5,001 characters
    baseline_commit: 5ec1a9c32f0bafb4064f7ae5e26645f421d2f51b
    checkpoint_commit: 2493fbea67fb51cc7cb96626bc4a839c5246236f
    subject_digest: sha256:6e65115695e223a7a2db7d47096aca25db360f0baa90532928b4dacce8764669
    changed_paths_sha256: sha256:12f0ba909a667bde63db8311976b0303ab8d4141350fbe42960cdda7295131ee
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-15/A-implementation.json
        digest: sha256:b24fb7f6e681acefb5c446dc10020cbb4ee4f494cc6cfd0b7a637f852b9d1b92
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-15/A-verification.json
        digest: sha256:8f227e3e8de1a816bc5e1df0ed6c38a3d1a187a9228f691e438cdf8e12d22739
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-15/A-review.json
        digest: sha256:ca134fce8b532f5908c35359220d0ea68dce373d4920cc233d373afb34988c8d
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 48 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 2493fbea67fb51cc7cb96626bc4a839c5246236f
      risk_context_digest: sha256:9104e81fcac5a5b1506a0f6becebd241b61a436cefdeb8f110385e15e1e18fc1
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-15/finalization.json
  receipt_digest: sha256:9302f71bef0cc76bfa32f54c832aec64f3d7504b701122317cf8a5797c09c3f2
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:35dbfce6f48b7615b22b674295e5ed43f89ef4c699a92df4973be5a0d8cd7912
  implementation_commit_set_digest: sha256:edec98a35760a8ba8edfb0d91adf4d87243c032b0eb68970a14c80257c604240
  final_scoped_tree_digest: sha256:aba1d14f84321a62053c51e633bc104c051f64bcd5f1dbf82c6f3a1e7ac0895d
  prepared_from_head: e087e938497787752aab41d617569fba07e422ea
human_approval:
  schema_version: 1
  story_id: "7.15"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-27T02:39:26.586Z"
  story_normative_digest: "sha256:263b0704f99f6914f1cd17025ad6d4d0ddbcc6d34bdeef9484f81384a64fc621"
  finalization_receipt_digest: "sha256:9302f71bef0cc76bfa32f54c832aec64f3d7504b701122317cf8a5797c09c3f2"
  done_gate_summary_digest: "sha256:179b82d902426365e4a549b68c1c16f9619e0b79a2109764817103ad7820fde5"
  scope_paths_digest: "sha256:35dbfce6f48b7615b22b674295e5ed43f89ef4c699a92df4973be5a0d8cd7912"
  implementation_commit_set_digest: "sha256:edec98a35760a8ba8edfb0d91adf4d87243c032b0eb68970a14c80257c604240"
  final_scope_digest: "sha256:aba1d14f84321a62053c51e633bc104c051f64bcd5f1dbf82c6f3a1e7ac0895d"
  final_scoped_tree_digest: "sha256:aba1d14f84321a62053c51e633bc104c051f64bcd5f1dbf82c6f3a1e7ac0895d"
  approved_review_head: "d036cd51edbf0e09cb87b3d30e038ffc9239d958"
  approved_commit: "d036cd51edbf0e09cb87b3d30e038ffc9239d958"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.15 execution plan

One Lead slice, package P13 of the audit fix plan without its document changes. The causes
were confirmed by reading the code at 1e7027b1; the audit reproduced SE-02 with a synthetic
error and ran the SQL of K-01 and K-02. No further trial was made.

BackupValidator also guards the export, so a rule that refuses data already stored would
stop every backup. Therefore a blank journal stays accepted. The application never writes
one, and a restored blank journal does no harm.

Lead decisions, confirmed by the owner on 2026-12-25. First, BK-06 is done only
for records after the export date, not for blank journals. Second, a challenge whose stored
description is longer than 5,000 characters must be shortened before its name can be
changed.

Scope review of 2026-12-26 at 77481bd2: the write controllers check the names of $request->all(),
which holds the query string too, and echo them like the read endpoints. The helper of T-1 is
therefore used by every controller that refuses unknown names, not by four only. The reason of
a record after the export date is a constant of InvalidBackupException. The backup tests that
build their own files and the API tests of the other challenge and note routes are in the scope
because soft scope is off for this slice.

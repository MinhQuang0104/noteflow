---
schema_version: 2
story_id: "6.2"
story:
  path: _bmad-output/implementation-artifacts/6-2-kiểm-tra-backup-trước-xác-nhận-import.md
  normative_digest: sha256:2cd8b2a655f02d26b17f9c0a9a415236bb4078dad662c5e84f765830f3be17cb
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:d0d50315e19239cc16fa08b7e0337b735285ed3c5b1be3398e9b0e9fa4451086
sprint_key: 6-2-kiểm-tra-backup-trước-xác-nhận-import
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:2cd8b2a655f02d26b17f9c0a9a415236bb4078dad662c5e84f765830f3be17cb
  approved_at: 2026-12-21
readiness:
  status: READY
  story_normative_digest: sha256:2cd8b2a655f02d26b17f9c0a9a415236bb4078dad662c5e84f765830f3be17cb
  dependency_sprint_keys: [6-1-xuất-backup-đầy-đủ-và-nhất-quán]
current_slice: B
risk:
  level: HIGH
  flags: [security, public_contract]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [security, public_contract]
    scope:
      paths: [backend/app/Modules/Backup/Application/PreflightBackupQuery.php, backend/app/Modules/Backup/Domain/BackupValidator.php, backend/app/Modules/Backup/Domain/Exceptions/InvalidBackupException.php, backend/app/Http/Controllers/BackupImportController.php, backend/config/backup.php, backend/routes/api.php, contracts/openapi.yaml, deploy/nginx/noteflow.conf, backend/tests/Unit/BackupValidatorTest.php, backend/tests/Feature/BackupPreflightTest.php, backend/tests/Feature/BackupPreflightApiTest.php, backend/tests/Contract/BackupPreflightContractTest.php, frontend/src/api/schema.generated.ts, frontend/src/api/backup.ts, frontend/src/api/__tests__/backup.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:validate and npm run contract:check in frontend
      - npm run type-check, npm run lint and npm run test:unit -- --run src/api/__tests__/backup.spec.ts in frontend
      - BackupPreflightTest proves a file exported by Story 6.1 passes with the right summary and a fingerprint equal to the SHA-256 of the bytes, that unreadable JSON, a non-backup JSON document, schema_version 2, a missing data section, an edited record without a new hash, a count mismatch and an invalid record each fail with their own reason code, and that after every passing or failing preflight the owner's facts, account_revision, data_epoch and write_state are unchanged and no file is stored
      - BackupPreflightApiTest and BackupPreflightContractTest cover guest 401, a body over 5 MB as 413 backup_too_large, a wrong content type, the 422 backup_invalid reason codes and JSON path, no file content in the log or error message beyond the JSON path, and every success and problem response against the OpenAPI schemas
      - backup.spec.ts proves the preflight client rejects a file over 5 MB before upload, sends the bytes unchanged, parses the summary and fingerprint, and surfaces backup_invalid and backup_too_large with their reason
      - deploy/nginx/noteflow.conf sets a request body limit of at least 6 MB for /api/v1/backup/imports and keeps the default elsewhere (inspected in the diff)
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: fb91d8a9b4c3bc2c66f0d6b10e87085ecf545d7a
        checkpoint_commit: ecdd431cbea1f0f47f4aa7dbfc49fa285a3d6301
        subject_digest: sha256:0d88e9be950f8ad580b517c942c8616b8b050d53fbe7825c768dee7517da94ba
        changed_paths_sha256: sha256:3fe20e9b4212991edf9038c26f51a93269af4049983c2ed5e1e97316b681371e
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-6-2/A-implementation.json
            digest: sha256:effe1f155c1b4f0f2ce61bf944dd4aa4db47b7fcc5c25db9746ab2906eaca82a
    current_attempt:
      attempt_id: 2
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-6-2/A-implementation-attempt-2.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-6-2/A-verification-attempt-2.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-6-2/A-review-attempt-2.json
    baseline_commit: 122f17836c7e882fb2349b34800d9577df1063ab
    checkpoint_commit: 3d82297f0eefe3a0608b44362fb199328b8e4e8d
    subject_digest: sha256:0d88e9be950f8ad580b517c942c8616b8b050d53fbe7825c768dee7517da94ba
    changed_paths_sha256: sha256:25b0a661a1031f4b30e6807443768a7a7286c093e95bdf6dd65213f77e6bb87a
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-6-2/A-implementation-attempt-2.json
        digest: sha256:9a5925c155d33b911d45b0a9ac53a4497413516df5e0983554b570366cba9f2f
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-6-2/A-verification-attempt-2.json
        digest: sha256:424502304c7d28940d824b4902102de0f38c3f8c415dbc731159d64544c81361
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-6-2/A-review-attempt-2.json
        digest: sha256:fffe54ff991c85593d81f41809b0d5bd97c8b7dd476dcd63cedf60873f3a542a
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 4 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 3d82297f0eefe3a0608b44362fb199328b8e4e8d
      risk_context_digest: sha256:5882f66decc89717eab4858616acfb3a39ac67286539c5c9fbd661c664f75496
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
  - id: B
    status: reviewed
    task_refs: [T-3]
    depends_on: [A]
    executor: claude
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/BackupImportPanel.vue, frontend/src/components/__tests__/BackupImportPanel.spec.ts, frontend/src/components/BackupImportDialog.vue, frontend/src/components/__tests__/BackupImportDialog.spec.ts, frontend/src/views/AccountSettingsView.vue, frontend/src/views/__tests__/account-time.spec.ts, tests/e2e/backup-preflight.spec.ts, tests/e2e/fixtures/backup-invalid.json, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/BackupImportPanel.spec.ts src/components/__tests__/BackupImportDialog.spec.ts src/views/__tests__/account-time.spec.ts in frontend
      - BackupImportPanel.spec.ts proves a labelled .json chooser, one preflight per chosen file with a "Đang kiểm tra tệp…" status, an invalid file showing its reason with no continue action, a file over 5 MB rejected before upload, choosing another file replacing the previous result, and a valid file opening the inspect dialog
      - BackupImportDialog.spec.ts proves the export time in the account timezone, the timezone, the counts of notebooks, notes, challenges, Done days, journals and events, the replace-all and no-merge warning, "Hủy" focused on open, Hủy, Escape and closing sending no request, focus trapped and returned to the chooser, a scrollable body on a 360 px viewport, and labels for every value
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including backup-preflight.spec.ts (export a backup, choose it and see its summary and warning, cancel and confirm the data and revision are unchanged; choose backup-invalid.json and an edited export and see their reasons with no continue action; keyboard-only path on a laptop and the dialog on a narrow viewport)
    baseline_commit: 2f12e84d3f1c222e5ec456d3f2c50baf6037b0fa
    checkpoint_commit: a3eef486b35b46686f498d4bccdeb2ce1f8da18d
    subject_digest: sha256:0d88e9be950f8ad580b517c942c8616b8b050d53fbe7825c768dee7517da94ba
    changed_paths_sha256: sha256:dffd58870dce939b65918dead4593ff09deff7ee45a479b287fe266b440c0a58
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-6-2/B-implementation.json
        digest: sha256:e2a10cf035571c21dc44f8af47723a6e9dac92200216d40fdb41f5ef1e851456
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-6-2/B-verification.json
        digest: sha256:a4bdb03e210059d792572eaebb5ebaaa3a5c94c11e13cb72a983627c96113bc4
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-6-2/B-review.json
        digest: sha256:a95fcd9087682924324501b2bbbe3f7a991ffb55c226c8716d1c954f685cc933
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the Claude worker-authored MEDIUM slice, 9 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: a3eef486b35b46686f498d4bccdeb2ce1f8da18d
      risk_context_digest: sha256:5882f66decc89717eab4858616acfb3a39ac67286539c5c9fbd661c664f75496
      reviewer:
        type: lead
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-6-2/finalization.json
  receipt_digest: sha256:056eb92eacb39bef93ec2f0b6c50d9d6aa1aadb329c1a05719e0520333cc85a7
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:aa3d82273848dbe1ca2f6ebe41d3ec917733a8902dd33bab2e524441f088d09c
  implementation_commit_set_digest: sha256:381cbcd3cda8f05cf6be22eb25d029f32a9e98cf755e26728dc1757302279095
  final_scoped_tree_digest: sha256:57cd6e2375da2ba66339d02db9024d1dbb711a251ff4f1706c8e9b1aea3c15bf
  prepared_from_head: 8a7e976366accdfe207f4c2e4f5f237dbe6f31f0
human_approval:
  schema_version: 1
  story_id: "6.2"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-22T14:41:35.251Z"
  story_normative_digest: "sha256:2cd8b2a655f02d26b17f9c0a9a415236bb4078dad662c5e84f765830f3be17cb"
  finalization_receipt_digest: "sha256:056eb92eacb39bef93ec2f0b6c50d9d6aa1aadb329c1a05719e0520333cc85a7"
  done_gate_summary_digest: "sha256:a67cdd1c2098a1ecd32b1192c1d03e1ca3f18e2250d2279b2db3a13d0dd5ec71"
  scope_paths_digest: "sha256:aa3d82273848dbe1ca2f6ebe41d3ec917733a8902dd33bab2e524441f088d09c"
  implementation_commit_set_digest: "sha256:381cbcd3cda8f05cf6be22eb25d029f32a9e98cf755e26728dc1757302279095"
  final_scope_digest: "sha256:57cd6e2375da2ba66339d02db9024d1dbb711a251ff4f1706c8e9b1aea3c15bf"
  final_scoped_tree_digest: "sha256:57cd6e2375da2ba66339d02db9024d1dbb711a251ff4f1706c8e9b1aea3c15bf"
  approved_review_head: "f3b923210fcbbccecf1d8ff962d451355fb5cce8"
  approved_commit: "f3b923210fcbbccecf1d8ff962d451355fb5cce8"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 6.2 execution plan

Slice A (Lead) adds the stateless preflight: POST /v1/backup/imports/preflight
reads at most 5 MB, runs the Story 6.1 BackupValidator, and returns the summary
and the file fingerprint or a typed reason, without writing anything. The
nginx body limit for the import routes rises to fit the file. Slice A is HIGH
(security, public contract), so it takes the AI or owner review path.

Slice B (Claude worker) adds "Nhập bản sao lưu" to Cài đặt: the file chooser,
the checking and invalid states, and the inspect dialog with the summary, the
replace-all warning and "Hủy" as the safe default. Slice B is MEDIUM with a
Claude worker executor, so it takes the independent Lead review path.

Lead decisions confirmed by the owner with planning approval on 2026-12-21:
the file is uploaded directly to the API (no object storage); preflight keeps
nothing on the server, so Story 6.3's confirm request sends the same file again
with the fingerprint shown here and the server revalidates it, which AD-9 asks
for anyway; the size limit is 5 MB (about a hundred times the expected owner
dataset, below PHP's default 8 MB post limit), with nginx raised to 6 MB for
the import routes only; the inspect dialog in this Story offers only "Hủy" and
Story 6.4 adds the confirm action with its unsaved-draft guard, because a
confirm button without restore behind it would promise a result this Story
cannot give.

Sequencing: slice A edits contracts/openapi.yaml, backend/routes/api.php,
frontend/src/api/schema.generated.ts and the 6.1 validator after Story 6.1.

No feature map is added: the slices are verified by the obligations above, and
any changed path outside a recipe is disclosed at finalization as before.

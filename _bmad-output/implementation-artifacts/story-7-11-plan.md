---
schema_version: 2
story_id: "7.11"
story:
  path: _bmad-output/implementation-artifacts/7-11-bản-nháp-nhật-ký-và-form-đang-mở-an-toàn-sau-khôi-phục.md
  normative_digest: sha256:1c45c2d14adcdfd3171b32a599a44813a11c57904518c144b0f2330817458674
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:c642a0f5da2acba7806e670bcc6259467fd3b08e977d75879856ca988605c391
sprint_key: 7-11-bản-nháp-nhật-ký-và-form-đang-mở-an-toàn-sau-khôi-phục
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:1c45c2d14adcdfd3171b32a599a44813a11c57904518c144b0f2330817458674
  approved_at: 2026-12-25
readiness:
  status: READY
  story_normative_digest: sha256:1c45c2d14adcdfd3171b32a599a44813a11c57904518c144b0f2330817458674
  dependency_sprint_keys: [7-10-nhập-và-xuất-bản-sao-lưu-báo-đúng-kết-quả]
current_slice: A
risk:
  level: HIGH
  flags: [concurrency, idempotency]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4, T-5, T-6, T-7, T-8, T-9]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [concurrency, idempotency]
    scope:
      paths: [frontend/src/stores/journalDrafts.ts, frontend/src/stores/__tests__/journalDrafts.spec.ts, frontend/src/components/ChallengeJournalEditor.vue, frontend/src/views/__tests__/journal.spec.ts, frontend/src/views/__tests__/journal-draft-lifecycle.spec.ts, frontend/src/components/ChallengeWeekHistory.vue, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, frontend/src/components/ContentConflictDialog.vue, frontend/src/components/__tests__/ContentConflictDialog.spec.ts, frontend/src/components/QuarantinedDraftNotice.vue, frontend/src/components/__tests__/QuarantinedDraftNotice.spec.ts, frontend/src/components/EventFormDialog.vue, frontend/src/components/__tests__/EventFormDialog.spec.ts, frontend/src/components/EventDeleteDialog.vue, frontend/src/components/__tests__/EventDeleteDialog.spec.ts, frontend/src/components/BackupImportDialog.vue, frontend/src/components/__tests__/BackupImportDialog.spec.ts, frontend/src/views/ChallengesView.vue, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, frontend/src/stores/sync.ts, frontend/src/stores/__tests__/sync.spec.ts, tests/e2e/backup-restore.spec.ts, tests/e2e/content-conflict.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - journalDrafts.spec.ts proves a dirty draft of an older data epoch is quarantined after a new login, the restored text is shown, nothing is sent, and that two restores keep two quarantined drafts of the same day
      - challenges.spec.ts proves a quarantined journal of a missing challenge can be read, copied and discarded, and that hasUnsavedDrafts is false afterwards
      - EventFormDialog.spec.ts, EventDeleteDialog.spec.ts and notes.spec.ts prove no request is sent when the data epoch changed while the form was open
      - sync.spec.ts proves a 404 of an active detail query completes the epoch reset and a 500 keeps the write lock, and challenges.spec.ts proves the archived challenge shown before a restore is left
      - notes.spec.ts proves the restore from /notes without a note in the location keeps the note that was open and shows no notice
      - journalDrafts.spec.ts proves typing and restoring the saved text leaves no unsaved draft, a 423 on a resolution allows the other choice with a new command, an unknown outcome does not, and a lower journal_version does not replace a newer draft base
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including backup-restore.spec.ts with an unsaved journal of a challenge that the backup does not hold
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: 22ca7c1d8cf8551a1d6a88cd4532bf80da727201
        checkpoint_commit: fd94c9b8f25cac67b89ef322f63ba12398e78a4a
        subject_digest: sha256:37235f06c4f4d63800ef021f956da625cba0f8d5ad76cb286bd9562e1c726ae6
        changed_paths_sha256: sha256:c80ab87c2348809593534826ef4d8d9c80f0d63944e82c81e0f33624c57971c1
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-7-11/A-implementation.json
            digest: sha256:7e1cae450e49ac90f8a9bac6c4922f0de3ac5e17464fa3409764e2ae012cc8fa
    current_attempt:
      attempt_id: 2
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-7-11/A-implementation-attempt-2.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-7-11/A-verification-attempt-2.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-7-11/A-review-attempt-2.json
    baseline_commit: 6a40eaee2a94b0d2377b1bfcf2d7096d8a480ae6
    checkpoint_commit: 5a7379fbb330ca0c0e3c5bdb65b0f61bb0643972
    subject_digest: sha256:37235f06c4f4d63800ef021f956da625cba0f8d5ad76cb286bd9562e1c726ae6
    changed_paths_sha256: sha256:9c89af20b0e0207b92cd77aae8b6767f1f069bfab90f5e4027b99ebdae32e0a7
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-11/A-implementation-attempt-2.json
        digest: sha256:458942513e0073135e900f5e90256f253597f0efb868487afc69ec7da03e12ec
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-11/A-verification-attempt-2.json
        digest: sha256:f3be9066a2c6b0159f630b72247b4350061bad28ae9fa251e47e8ec3e5be8eba
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-11/A-review-attempt-2.json
        digest: sha256:c4ae40494c1672ed515b9aae3b8d995570ce49df4f25ee6f76b44e5fc62d66cc
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 2 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 5a7379fbb330ca0c0e3c5bdb65b0f61bb0643972
      risk_context_digest: sha256:83a08356adc3ab73147744342d0f86a264320a9f9dcf0b095133eb2f770ce196
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-11/finalization.json
  receipt_digest: sha256:05ed8bf41733187064c5a21ca6c3b6aa8ee70076e8958238d296952e439af6ae
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:1cfa8ca464a952f49c09e9982fde67f3fbe3caca35588de57f3417ffc46e5cc9
  implementation_commit_set_digest: sha256:6ac9000f9b41b0875bf4f1d6cba1dc10dcbeccd1f7e7c9f91fff5b208adb7635
  final_scoped_tree_digest: sha256:08d70576409317b7075448553f4d640b862a4bb9ee9e85ed5fafba33906dddc1
  prepared_from_head: 75d8f5be8512a5a8942e7fc00e2760d00c4419e9
human_approval:
  schema_version: 1
  story_id: "7.11"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-26T04:03:34.863Z"
  story_normative_digest: "sha256:1c45c2d14adcdfd3171b32a599a44813a11c57904518c144b0f2330817458674"
  finalization_receipt_digest: "sha256:05ed8bf41733187064c5a21ca6c3b6aa8ee70076e8958238d296952e439af6ae"
  done_gate_summary_digest: "sha256:a30c909e9338699dbc7ac1802a55becd9a6eaef652a3a7115373c23ba19b01a6"
  scope_paths_digest: "sha256:1cfa8ca464a952f49c09e9982fde67f3fbe3caca35588de57f3417ffc46e5cc9"
  implementation_commit_set_digest: "sha256:6ac9000f9b41b0875bf4f1d6cba1dc10dcbeccd1f7e7c9f91fff5b208adb7635"
  final_scope_digest: "sha256:08d70576409317b7075448553f4d640b862a4bb9ee9e85ed5fafba33906dddc1"
  final_scoped_tree_digest: "sha256:08d70576409317b7075448553f4d640b862a4bb9ee9e85ed5fafba33906dddc1"
  approved_review_head: "b9eee4f9dbe1c8f5064e92e699e2ed52472dd782"
  approved_commit: "b9eee4f9dbe1c8f5064e92e699e2ed52472dd782"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.11 execution plan

One Lead slice, the second half of package P9 of the audit fix plan. The causes were
confirmed by reading the code at 1e7027b1; the audit reproduced X7-04, X7-05, BK-04 and
X3-04. No trial was made.

The slice has nine small tasks because they share journalDrafts.ts and one rule, that
nothing from before a restore is written after it. If T-1 or T-4 turns out larger than
planned, stop and split the Story instead of widening the slice.

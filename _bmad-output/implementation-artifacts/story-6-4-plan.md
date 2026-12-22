---
schema_version: 2
story_id: "6.4"
story:
  path: _bmad-output/implementation-artifacts/6-4-khóa-ghi-và-phục-hồi-sau-kết-quả-import-chưa-rõ.md
  normative_digest: sha256:5ba014f4ccbe17f9820d8baf9878be48f6c12543352279713ce05170a1de6c34
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:db11c7a5c10870510fc192d9f5283159414e102bd9b9e18a934ddce5662fbfc3
sprint_key: 6-4-khóa-ghi-và-phục-hồi-sau-kết-quả-import-chưa-rõ
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:5ba014f4ccbe17f9820d8baf9878be48f6c12543352279713ce05170a1de6c34
  approved_at: 2026-12-21
readiness:
  status: READY
  story_normative_digest: sha256:5ba014f4ccbe17f9820d8baf9878be48f6c12543352279713ce05170a1de6c34
  dependency_sprint_keys: [6-3-khôi-phục-toàn-bộ-dataset-nguyên-tử]
current_slice: B
risk:
  level: HIGH
  flags: [concurrency, idempotency]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [concurrency, idempotency]
    scope:
      paths: [frontend/src/stores/sync.ts, frontend/src/stores/backupImport.ts, frontend/src/stores/noteDrafts.ts, frontend/src/stores/journalDrafts.ts, frontend/src/stores/completionConflicts.ts, frontend/src/stores/__tests__/sync.spec.ts, frontend/src/stores/__tests__/backupImport.spec.ts, frontend/src/stores/__tests__/noteDrafts.spec.ts, frontend/src/stores/__tests__/journalDrafts.spec.ts, frontend/src/stores/__tests__/completionConflicts.spec.ts, frontend/src/components/EventFormDialog.vue, frontend/src/components/__tests__/EventFormDialog.spec.ts, frontend/src/components/EventDeleteDialog.vue, frontend/src/components/__tests__/EventDeleteDialog.spec.ts, frontend/src/components/NoteSearchOverlay.vue, frontend/src/components/__tests__/NoteSearchOverlay.spec.ts, frontend/src/api/notes.ts, frontend/src/api/__tests__/notes.spec.ts, frontend/src/views/NotesView.vue, frontend/src/views/TodayView.vue, frontend/src/views/__tests__/today.spec.ts, frontend/src/components/ChallengeArchiveDialog.vue, frontend/src/components/__tests__/ChallengeArchiveDialog.spec.ts, frontend/src/components/ChallengeWeekHistory.vue, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit in frontend - the full unit suite passes
      - sync.spec.ts proves that write_state importing blocks reconcileBeforeWrite and every draft save without marking anything saved, that each poll while importing reads the active operation's status, that a new data epoch resets every owner query (challenges, challenge-journal, notebooks, notes, note search, events, challenge completions) and refetches them before writes are allowed, that late responses and ACKs of the old epoch are dropped, and that after a failed operation writes resume only when the account context reports open
      - backupImport.spec.ts proves one import per confirm with a fresh operation ID, succeeded and failed responses settling the state, a network error, timeout or aborted response making it unknown, no second import and no write while unknown, reconciliation by operation status on reconnect, focus and explicit check until succeeded or failed, an unknown state surviving an account poll that still shows importing, and logout clearing the store
      - noteDrafts.spec.ts and journalDrafts.spec.ts prove a dirty, saving or retrying draft of the old epoch is quarantined after an epoch change with its text kept, its pending command and retries cancelled, never sent again, readable and discardable, and that a draft typed while importing stays dirty and is sent only after the fence opens in the same epoch
      - completionConflicts.spec.ts proves a conflict of the old epoch is dropped after the epoch change and never sent
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: 78bb7b3f6ddf441f1f6a5502bebf16e27bbaaa9a
        checkpoint_commit: 16d0538e55b98244d9b012194baa01981b8d8219
        subject_digest: sha256:c7a3b2d440c51183c20ce28f1a1c323a2bf2ecb968fd83b9e4e5b4b8c34de169
        changed_paths_sha256: sha256:b9be90e0856966a9ec36370b57ea712970b1b80ab22ef62779f6233243a5843a
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-6-4/A-implementation.json
            digest: sha256:2387c2f2e033a2d7187dc9faffae189276c57e4ef12a72f26209a74706514c10
      - attempt_id: 2
        status: checkpointed
        baseline_commit: 40b7a12390861a9a1e858273de003ae6a12a1fa5
        checkpoint_commit: 9c4adb562ee69df5da74d38d87027d6c7ad80f3b
        subject_digest: sha256:c7a3b2d440c51183c20ce28f1a1c323a2bf2ecb968fd83b9e4e5b4b8c34de169
        changed_paths_sha256: sha256:98f4bb0013dd8b714077082fdeb354fe807d154f307ed65030b4eafc9cfa2935
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-6-4/A-implementation-attempt-2.json
            digest: sha256:31d51c7beb11ac8bda863ab8626c4e6b42baaaf8979ff7f5fbebadcbcdeb5a96
      - attempt_id: 3
        status: checkpointed
        baseline_commit: ca1b9d59acb7211176935cb66011cacec10eeb19
        checkpoint_commit: 41b24c6bd838a84b50d32d63f5589a4aa8864562
        subject_digest: sha256:c7a3b2d440c51183c20ce28f1a1c323a2bf2ecb968fd83b9e4e5b4b8c34de169
        changed_paths_sha256: sha256:509fd52429ba72fe4bf00cf20c930b55c138d7d7f210f459849ca543c14c6b98
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-6-4/A-implementation-attempt-3.json
            digest: sha256:d2666475f7100ca6e303ad69a60dd28f942cf51ad078ff8c0dc9b2cd7364c563
    current_attempt:
      attempt_id: 4
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-6-4/A-implementation-attempt-4.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-6-4/A-verification-attempt-4.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-6-4/A-review-attempt-4.json
    baseline_commit: 558fc5e9004f2b8cc03a2bddc7b5342a072be358
    checkpoint_commit: 26b10ca75fe74f84b5009fa1e4409085b757d97e
    subject_digest: sha256:c7a3b2d440c51183c20ce28f1a1c323a2bf2ecb968fd83b9e4e5b4b8c34de169
    changed_paths_sha256: sha256:03c466874e800ab0c155135013c48735c78d9ef5850853361314ece0993ef153
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-6-4/A-implementation-attempt-4.json
        digest: sha256:dfaa2ee44d57210adab776d33f94b6a051d9e1852495291643d50c08328ad424
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-6-4/A-verification-attempt-4.json
        digest: sha256:069265d975a3e8416cc3f522acdc2e2f95b0fa97d6400a9999f219f35104f569
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-6-4/A-review-attempt-4.json
        digest: sha256:ceaa599c007d2a60afa2a0a6ce3a75529458f76e544d8271ebb6a6b24fdfb737
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 5 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 26b10ca75fe74f84b5009fa1e4409085b757d97e
      risk_context_digest: sha256:83a08356adc3ab73147744342d0f86a264320a9f9dcf0b095133eb2f770ce196
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
  - id: B
    status: reviewed
    task_refs: [T-3, T-4]
    depends_on: [A]
    executor: claude
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/BackupImportDialog.vue, frontend/src/components/__tests__/BackupImportDialog.spec.ts, frontend/src/components/BackupImportPanel.vue, frontend/src/components/__tests__/BackupImportPanel.spec.ts, frontend/src/components/RestoreStatusBanner.vue, frontend/src/components/__tests__/RestoreStatusBanner.spec.ts, frontend/src/components/QuarantinedDraftNotice.vue, frontend/src/components/__tests__/QuarantinedDraftNotice.spec.ts, frontend/src/components/AppShell.vue, frontend/src/components/__tests__/AppShell.spec.ts, frontend/src/components/ChallengeJournalEditor.vue, frontend/src/views/NotesView.vue, frontend/src/views/ChallengesView.vue, frontend/src/views/CalendarView.vue, frontend/src/views/__tests__/notes.spec.ts, frontend/src/views/__tests__/journal.spec.ts, tests/e2e/backup-restore.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit in frontend - the full unit suite passes
      - BackupImportDialog.spec.ts and BackupImportPanel.spec.ts prove the confirm action "Thay thế toàn bộ dữ liệu" appears only for a valid preflight, "Hủy" stays the default focus, confirming with a dirty, failed or conflicting draft first asks to save, resolve or discard and sends nothing until that is done, confirming sends one import, "Đang khôi phục dữ liệu…" has no cancel, a success shows the result, a failure says the previous data is kept with "Thử lại", and an unknown outcome shows "Chưa xác định được kết quả nhập" with "Kiểm tra kết quả" and no new import
      - RestoreStatusBanner.spec.ts and AppShell.spec.ts prove the app-wide banner on every route while importing or unknown, its live-region announcement, that write actions are disabled under it, and that it disappears only when the account context is open and the outcome is settled
      - QuarantinedDraftNotice.spec.ts, notes.spec.ts and journal.spec.ts prove a quarantined note or journal draft is shown read-only with "Sao chép nội dung" copying its text and "Bỏ bản nháp" removing it, the restored saved content stays in the editor, and nothing is sent
      - notes.spec.ts also proves that after a restore an open note or notebook the restored data no longer has returns to the notebook list with a notice, and the selection is kept when it still exists
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including backup-restore.spec.ts (two contexts: B types an unsaved note, A exports, changes data and restores the backup, B sees the lock banner and cannot save, both then show the backup's data, B's old draft is quarantined, copied and discarded; A's import response is aborted after the server handled it and A shows the unknown state, then "Kiểm tra kết quả" shows succeeded; with the db helper's restore-failure trigger armed, a restore fails, the data is kept and "Thử lại" succeeds after the trigger is removed) and the existing backup-export and backup-preflight specs
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: 888d1337eeadd3b7a119441b7d87546b46fe8a03
        checkpoint_commit: 7b2495b257a9669b0cd1e8f315f2280f2a8fc409
        subject_digest: sha256:c7a3b2d440c51183c20ce28f1a1c323a2bf2ecb968fd83b9e4e5b4b8c34de169
        changed_paths_sha256: sha256:2c88b66e73ffd60971de9c60dbe85cdb888598870481d785e34d37c7314edbdc
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-6-4/B-implementation.json
            digest: sha256:04bcec9f754bcf2bfd283aaae79c4efdd04c4ddfc6c19b6db16c6c8ffcfa9462
      - attempt_id: 2
        status: checkpointed
        baseline_commit: 2a87913e44684ef1cd6e4b0fd5d1e243e39b7005
        checkpoint_commit: 1ca8e55a97842dc79274dfc4211f5a80e6c0a394
        subject_digest: sha256:c7a3b2d440c51183c20ce28f1a1c323a2bf2ecb968fd83b9e4e5b4b8c34de169
        changed_paths_sha256: sha256:ecc3f527f670aa14bd1a452453ce2fa24d3cb6c7bb27e2bc1f0fba81fe063420
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-6-4/B-implementation-attempt-2.json
            digest: sha256:277b6fe7f23b7c8dfe61bd72af98208eb079f8e9d9cb420d5dbf4aaab226277b
    current_attempt:
      attempt_id: 3
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-6-4/B-implementation-attempt-3.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-6-4/B-verification-attempt-3.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-6-4/B-review-attempt-3.json
    baseline_commit: 41de271fcad8e1f13ec79dbd63c7408c50b4f92e
    checkpoint_commit: 072b6f1c63c4d38591996791c69829a479b2f4d4
    subject_digest: sha256:c7a3b2d440c51183c20ce28f1a1c323a2bf2ecb968fd83b9e4e5b4b8c34de169
    changed_paths_sha256: sha256:b35168c88e0c295af4449ceca2c5df910a5e3493619a206c81c03648a757c840
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-6-4/B-implementation-attempt-3.json
        digest: sha256:75ead720f31ab492abdb01898a1d4de2f62241c8e3526ef1169ef9233928346f
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-6-4/B-verification-attempt-3.json
        digest: sha256:fa0c31996d73f1ea9169eacd95e16d0974de38650073ced26cd7d58ba52bef58
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-6-4/B-review-attempt-3.json
        digest: sha256:95aa50c0d70c5c10558479a6229fb0998228af4432d5f0fa7fa86df7f653dd30
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the Claude worker-authored MEDIUM slice, 1 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 072b6f1c63c4d38591996791c69829a479b2f4d4
      risk_context_digest: sha256:83a08356adc3ab73147744342d0f86a264320a9f9dcf0b095133eb2f770ce196
      reviewer:
        type: lead
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-6-4/finalization.json
  receipt_digest: sha256:d1b482eed3b57e10efab73049117e869eb617754cf27d64831b627b40484e122
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:b43bbb9622a1111593662b21cffad62e104ccfb83b86c599b57859aa6ecb4019
  implementation_commit_set_digest: sha256:e95a3a5f6b27a724dcf4b0c8c739de61928ca2ccf858fcba1209d4a8248022c9
  final_scoped_tree_digest: sha256:04d2bd985f390cbb49e719808d836bccd5d88188d2084b1ba54e138fdc8d0183
  prepared_from_head: 9ab6b7e1eb2c5e43b91eda55c6aa985d43225605
human_approval:
  schema_version: 1
  story_id: "6.4"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-22T14:42:23.692Z"
  story_normative_digest: "sha256:5ba014f4ccbe17f9820d8baf9878be48f6c12543352279713ce05170a1de6c34"
  finalization_receipt_digest: "sha256:d1b482eed3b57e10efab73049117e869eb617754cf27d64831b627b40484e122"
  done_gate_summary_digest: "sha256:d95007babaae35f505b9346a467a1ae9bb59164241d6c8862ebeb9fc49d66f0f"
  scope_paths_digest: "sha256:b43bbb9622a1111593662b21cffad62e104ccfb83b86c599b57859aa6ecb4019"
  implementation_commit_set_digest: "sha256:e95a3a5f6b27a724dcf4b0c8c739de61928ca2ccf858fcba1209d4a8248022c9"
  final_scope_digest: "sha256:04d2bd985f390cbb49e719808d836bccd5d88188d2084b1ba54e138fdc8d0183"
  final_scoped_tree_digest: "sha256:04d2bd985f390cbb49e719808d836bccd5d88188d2084b1ba54e138fdc8d0183"
  approved_review_head: "cea2f37b18059d9f7a462fe1a734cf6d0307938f"
  approved_commit: "cea2f37b18059d9f7a462fe1a734cf6d0307938f"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 6.4 execution plan

Slice A (Lead) finishes the client side of AD-8 and AD-9 in the stores: the
sync coordinator reads the active operation while the fence is set, resets
every owner query on a new epoch (today it resets only challenges and
journals) and refetches before writes resume; a session-only restore store
runs the initiating device's confirm, settles it from the response or, when
the response is lost, holds an unknown state and reconciles it from the
operation status. The note and journal draft stores already quarantine a draft
of another epoch; this slice proves it for restore and adds the discard path.
Slice A is HIGH (concurrency), so it takes the AI or owner review path.

Slice B (Claude worker) adds the screens: the confirm action and unsaved-draft
guard in the Story 6.2 dialog, the restoring, unknown, success and failure
states, an app-wide banner on every device, the quarantined-draft notice with
copy and discard, and navigation cleanup after a restore; and the two-device
restore e2e. Slice B is MEDIUM with a Claude worker executor, so it takes the
independent Lead review path.

Lead decisions confirmed by the owner with planning approval on 2026-12-21: a
quarantined note or journal draft is recovered by reading and copying it, then
discarding it; it is never resent or merged into the restored data (the owner
placed this recovery in Story 6.4 on 2026-12-14); the restore state and
operation ID live in memory only, so a reload during an import relies on the
account context's active operation and the new epoch, not on stored state; the
e2e loses the import response by letting the request reach the server and
aborting it in the browser, and fails a restore through a db helper command
that installs a temporary PostgreSQL trigger raising on insert into events, so
the replacement transaction fails after its deletes and rolls back for real
(the e2e backend runs as a separate process, so the Story 6.3 in-process fault
port cannot be armed from the test); the helper's reset drops that trigger.

Sequencing: this Story edits only frontend stores, components, views and the
e2e helper after Story 6.3; it adds no endpoint or contract change.

No feature map is added: the slices are verified by the obligations above, and
any changed path outside a recipe is disclosed at finalization as before.

Lead Plan maintenance 1 (night chain, 2026-12-22, slice A rework attempt 2):
the AI review of slice A found two VALID gaps that live outside the stores.
F-1: event create, update and delete (EventFormDialog.vue, EventDeleteDialog.vue)
and notebook create, rename and delete (NotesView.vue) send without the write
check while the fence is held or the outcome is unknown. F-2: note search
results live in NoteSearchOverlay.vue through createLatestNoteSearch
(api/notes.ts), so the ['note-search'] root in sync.ts never clears them after
an epoch change. Slice A's concurrency flag disables soft admission, so these
files and their specs are added to slice A's scope. NotesView.vue is shared
with slice B: slice A only adds the write check to the notebook actions, slice
B keeps its UI work there. No acceptance criterion changes.

Lead Plan maintenance 2 (night chain, 2026-12-22, slice A rework attempt 3):
the AI review found three more product writes without the fence check:
TodayView.vue handleMarkDone, ChallengeArchiveDialog.vue confirmArchive and
ChallengeWeekHistory.vue changeCompletion. A search of every caller of the
write functions in api/challenges.ts, events.ts, notebooks.ts and notes.ts
found no other unguarded caller, so these three files and their specs are
added to slice A's scope. No acceptance criterion changes.

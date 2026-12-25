---
schema_version: 2
story_id: "7.5"
story:
  path: _bmad-output/implementation-artifacts/7-5-khôi-phục-bản-nháp-sau-khi-đăng-nhập-lại.md
  normative_digest: sha256:dd2defdb20d1b9d604aba71a9b0275803ae9a7c1bb2ee2b10904124e43ef5a90
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:32d9894634947fc866e0fa28fe54e766b033ad9677283c200a2d44563572b1fb
sprint_key: 7-5-khôi-phục-bản-nháp-sau-khi-đăng-nhập-lại
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:dd2defdb20d1b9d604aba71a9b0275803ae9a7c1bb2ee2b10904124e43ef5a90
  approved_at: 2026-12-24
readiness:
  status: READY
  story_normative_digest: sha256:dd2defdb20d1b9d604aba71a9b0275803ae9a7c1bb2ee2b10904124e43ef5a90
  dependency_sprint_keys: [7-4-giữ-bản-nháp-khi-ghi-chú-đổi-vở-hoặc-bị-xóa-từ-xa]
current_slice: A
risk:
  level: HIGH
  flags: [security, concurrency, idempotency]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4, T-5, T-6]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [security, concurrency, idempotency]
    scope:
      paths: [frontend/src/stores/noteDrafts.ts, frontend/src/stores/__tests__/noteDrafts.spec.ts, frontend/src/components/QuarantinedDraftNotice.vue, frontend/src/components/__tests__/QuarantinedDraftNotice.spec.ts, frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, tests/e2e/note-autosave.spec.ts, tests/e2e/backup-restore.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - noteDrafts.spec.ts proves a new note with text and no server ID is returned by quarantinedNotes after the same owner logs in again, is never sent, and leaves no unsaved warning after it is discarded, while a blank one is dropped
      - noteDrafts.spec.ts proves an unsaved edit of an existing note is sent exactly once after the new login with its old content_version and ends saved, a 409 opens a conflict with both versions, a conflict that was open at the expiry is a conflict again, and a newer listed note opens the conflict without a request
      - noteDrafts.spec.ts proves a save with an unknown outcome and a save in flight at the expiry are repeated with the identical command, that a late 200, 409 or 404 of the first request changes nothing, and that one more edit is saved afterwards
      - noteDrafts.spec.ts proves another owner sees no draft and no copy, a changed data epoch gives a read-only copy, and neither sends a request, also when the login finishes before the account context is ready
      - QuarantinedDraftNotice.spec.ts and notes.spec.ts prove the session text is shown for these copies and the restore text is unchanged for restore copies and journals
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including note-autosave.spec.ts (the session ends on the server while an existing note and a new note hold unsaved text, the same owner signs in again without a reload, the existing note is stored with the text and the new note is shown as a copy and is not stored) and the existing backup-restore.spec.ts
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: 793a1baf1b581e336176e3640b356a91c1d750f0
        checkpoint_commit: df26327d7b4cbd78166bf68baf632e7f92e7ec5b
        subject_digest: sha256:43c710dec31b72554d03a23bda9d4c1375dc61259484220e1e37d092bbfd00c7
        changed_paths_sha256: sha256:1c446351f8e9e779c1644d21917faf1cd91e7b763c910be66be6b7043ed91eab
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-7-5/A-implementation.json
            digest: sha256:a300196bb56626a75892ea21c87ed04527158e47dbde55d202faaaf21857b454
    current_attempt:
      attempt_id: 2
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-7-5/A-implementation-attempt-2.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-7-5/A-verification-attempt-2.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-7-5/A-review-attempt-2.json
    baseline_commit: 86cc0c21268d00f3406ee47a31d186f6c1408126
    checkpoint_commit: fd65fdfb72f196c480596e1002501a51ea85d9d4
    subject_digest: sha256:43c710dec31b72554d03a23bda9d4c1375dc61259484220e1e37d092bbfd00c7
    changed_paths_sha256: sha256:83b716896643caf8b298faf3a418be096fcbd030b43f13e2b5543f3cbf09956b
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-5/A-implementation-attempt-2.json
        digest: sha256:3b3210750c4ab8f73a56a8306e253999b4009164eb793d2a06a78982f0388e15
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-5/A-verification-attempt-2.json
        digest: sha256:43a4ae6ed4e8773cb718246c01806cdbf4f14f77c2c37b57e790dbb1f74045a2
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-5/A-review-attempt-2.json
        digest: sha256:b967261b9204e3731258451d1c55b09a97e7554b8298f51325e94e4f49005296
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
      reviewed_commit: fd65fdfb72f196c480596e1002501a51ea85d9d4
      risk_context_digest: sha256:ea2ef292960a6219c92bd3aca7db6e443f3bbe7cbe58870af2ee429c27dcf55e
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-5/finalization.json
  receipt_digest: sha256:ed9656a1261f18efb220ed76f38f8ab9aa82d269bfe91dbe4f58bcd95182ee5e
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:9fb79df540ef8a7cf43938b0a764e596c80064c83d699a0c6fc4fe77d5ad8501
  implementation_commit_set_digest: sha256:0ee69badb35e4c08567b578da2bd5ae52606680d0dd9f9edf36f428aa0850cdd
  final_scoped_tree_digest: sha256:fec862427c56a12dbefdfd14c60b27120b4033c57dbec62226c229cf06ca1c2b
  prepared_from_head: e49e112236ef527e1650fa0ee2cac1d800c019be
human_approval:
  schema_version: 1
  story_id: "7.5"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-25T00:34:12.978Z"
  story_normative_digest: "sha256:dd2defdb20d1b9d604aba71a9b0275803ae9a7c1bb2ee2b10904124e43ef5a90"
  finalization_receipt_digest: "sha256:ed9656a1261f18efb220ed76f38f8ab9aa82d269bfe91dbe4f58bcd95182ee5e"
  done_gate_summary_digest: "sha256:a992fcd49617b321b60adb6fd54498ff7f59dfa7b028a9d2de3861262169c272"
  scope_paths_digest: "sha256:9fb79df540ef8a7cf43938b0a764e596c80064c83d699a0c6fc4fe77d5ad8501"
  implementation_commit_set_digest: "sha256:0ee69badb35e4c08567b578da2bd5ae52606680d0dd9f9edf36f428aa0850cdd"
  final_scope_digest: "sha256:fec862427c56a12dbefdfd14c60b27120b4033c57dbec62226c229cf06ca1c2b"
  final_scoped_tree_digest: "sha256:fec862427c56a12dbefdfd14c60b27120b4033c57dbec62226c229cf06ca1c2b"
  approved_review_head: "fefdfdb42a53ea5dbc171810331d1886e9dc6f54"
  approved_commit: "fefdfdb42a53ea5dbc171810331d1886e9dc6f54"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.5 execution plan

One Lead slice, the first half of package P5 of the audit fix plan. P5 is split into this
Story and Story 7.6 because a Story with two slices on noteDrafts.ts stops with
UNEXPLAINED_DRIFT (V4 backlog item 1), and because the two halves can be reviewed apart.

A trial on a scratch copy of 7c5d8c26 passed for nine cases (new note, same version,
unknown outcome, conflict, other epoch, other owner, and a save in flight answered late
with 200, 409 and 404). Eight of them failed on the old code; the other-owner case
already passed there and guards the rule. No existing test failed in the trial. The test "never resolves, marks or
sends a draft quarantined for another auth generation" sets a new generation without a
login, so the Lead must rewrite it to the new rule and keep its data epoch twin.

Owner decision 1 of the audit (2026-12-24) is "reconcile as the journal does". Notes
differ in one point. The journal waits until its day is opened; a note may belong to a
notebook that is not open, so the draft is reconciled as soon as the account is ready
and the version check of the server replaces the listed snapshot.

Lead decision for the owner to confirm with planning approval: an unsaved edit of an
existing note is sent by itself once after the new login. If the note changed
elsewhere, nothing is overwritten and the conflict choice opens.

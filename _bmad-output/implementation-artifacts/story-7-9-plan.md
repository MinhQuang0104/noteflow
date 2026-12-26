---
schema_version: 2
story_id: "7.9"
story:
  path: _bmad-output/implementation-artifacts/7-9-hủy-và-back-không-làm-sai-ý-người-dùng.md
  normative_digest: sha256:2cb06cc83c34603bc6848c66cb18c71e6536546ddb3aa6985d67eee066e0afbb
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:33bfd63f79ffafde5b1f2dac629ae026f78398f7ec4c8e19d38409da5044d2c9
sprint_key: 7-9-hủy-và-back-không-làm-sai-ý-người-dùng
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:2cb06cc83c34603bc6848c66cb18c71e6536546ddb3aa6985d67eee066e0afbb
  approved_at: 2026-12-25
readiness:
  status: READY
  story_normative_digest: sha256:2cb06cc83c34603bc6848c66cb18c71e6536546ddb3aa6985d67eee066e0afbb
  dependency_sprint_keys: [7-8-thấy-thay-đổi-của-thiết-bị-khác-mà-không-tải-lại-trang]
current_slice: A
risk:
  level: MEDIUM
  flags: [concurrency, idempotency]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4, T-5, T-6, T-7]
    depends_on: []
    executor: lead
    risk:
      level: MEDIUM
      flags: [concurrency, idempotency]
    scope:
      paths: [frontend/src/components/ChallengeArchiveDialog.vue, frontend/src/components/__tests__/ChallengeArchiveDialog.spec.ts, frontend/src/components/ContentConflictDialog.vue, frontend/src/components/__tests__/ContentConflictDialog.spec.ts, frontend/src/components/CompletionConflictDialog.vue, frontend/src/components/__tests__/CompletionConflictDialog.spec.ts, frontend/src/components/NoteConflictDialog.vue, frontend/src/components/__tests__/NoteConflictDialog.spec.ts, frontend/src/components/NoteDeleteDialog.vue, frontend/src/components/__tests__/NoteDeleteDialog.spec.ts, frontend/src/components/ChallengeTargetEditor.vue, frontend/src/components/__tests__/ChallengeTargetEditor.spec.ts, frontend/src/components/ChallengeWeekHistory.vue, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, frontend/src/components/ChallengeJournalEditor.vue, frontend/src/views/__tests__/journal.spec.ts, frontend/src/components/AppShell.vue, frontend/src/components/__tests__/AppShell.spec.ts, frontend/src/views/ChallengesView.vue, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/views/TodayView.vue, frontend/src/views/__tests__/today.spec.ts, frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, tests/e2e/challenge-archive.spec.ts, tests/e2e/challenges.spec.ts, tests/e2e/content-conflict.spec.ts, tests/e2e/done-conflict.spec.ts, tests/e2e/note-conflict.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - ChallengeArchiveDialog.spec.ts proves a cancel during the preflight sends nothing, a cancel during the request does not close, a changed version while the dialog is open sends the version it was opened with and shows the conflict, and a retry after a lost answer sends the identical command
      - the specs of the four native dialogs prove a native close without a cancel event tells the parent once in effect, a native close while busy opens the dialog again, and that it can be opened again afterwards
      - challenges.spec.ts proves a create cancelled during the preflight sends nothing, a create sends the description typed before the submit, and that a route change during an edit never sends the edit to the other challenge
      - today.spec.ts proves the late result of one Done conflict changes nothing in the dialog of another challenge
      - notes.spec.ts proves the delete dialog stays open while its request runs, and AppShell.spec.ts proves the shortcut is ignored over an alertdialog
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including browser Back over an open conflict dialog in the phone project
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: 30c62b62f4ef9fadb7d1902940c93e087aa40d18
        checkpoint_commit: 2e4bf9d9f3dbee813f69c0d80fc6eab4b291ee3d
        subject_digest: sha256:fd258c310405db20913399272bb68a138e1fe89fdd019b1d6363fdc271e6cb96
        changed_paths_sha256: sha256:815fe2504bf4a3fb2fd26c8a241392792afb4feb4749ad3ca981f5ff66965f9f
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-7-9/A-implementation.json
            digest: sha256:43c7609d39c6d377938b008d6ea167d94b2a75294975abd62ef6be7fa3dec9c2
      - attempt_id: 2
        status: checkpointed
        baseline_commit: 527e96a21dc820256ee5ffa6e4a6ed82e5cf7919
        checkpoint_commit: 40eeef06e1b5e98967484750aacc2457a5547351
        subject_digest: sha256:fd258c310405db20913399272bb68a138e1fe89fdd019b1d6363fdc271e6cb96
        changed_paths_sha256: sha256:bb797cb8f9225ae8771ef24c5733d9ac6f0a6ce0cc3e114668234ca588495fc1
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-7-9/A-implementation-attempt-2.json
            digest: sha256:a735c1923c1ded9121434c88e2d1e15cf1c4fe3d0a25fce2f31608014eef572d
      - attempt_id: 3
        status: checkpointed
        baseline_commit: 9442ec1e4071a6f427f9dc85f0e7f7b2d05411a9
        checkpoint_commit: 1a25867b4d34e030b0bcf9eb037b6fe2c1a82b0e
        subject_digest: sha256:fd258c310405db20913399272bb68a138e1fe89fdd019b1d6363fdc271e6cb96
        changed_paths_sha256: sha256:a800b9527165db3073f5642f24ff8c6c98febb6810cd6e24008bed1fff5e81f3
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-7-9/A-implementation-attempt-3.json
            digest: sha256:21fe3bec0d62e55fda901e466331ecf479e3dba957f9a091a370ebd35ed8bff6
    current_attempt:
      attempt_id: 4
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-7-9/A-implementation-attempt-4.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-7-9/A-verification-attempt-4.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-7-9/A-review-attempt-4.json
    baseline_commit: 6122733ad92ebf30314885e9eaed848733878688
    checkpoint_commit: 46f068bfb3d44cbaf3405ff25dda39a3006ef636
    subject_digest: sha256:fd258c310405db20913399272bb68a138e1fe89fdd019b1d6363fdc271e6cb96
    changed_paths_sha256: sha256:f5a7b02104b8a4db920eeec3bac9c2164a979647b2bbeec8976954484c9f4f99
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-9/A-implementation-attempt-4.json
        digest: sha256:92a57dbb58c7290bb67443bc85279e4a5e9a10d0537ff925d7fffb4d989120a9
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-9/A-verification-attempt-4.json
        digest: sha256:42ff8811d9ddcb4b5ab5b54bbd82c32c6c3e505764f49d17a11effe451a64661
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-9/A-review-attempt-4.json
        digest: sha256:4a049b4eb17eff44d12f5801b0861d3d8d68bc2a70356a40c0be4eb1f076db51
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the MEDIUM slice, 2 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 46f068bfb3d44cbaf3405ff25dda39a3006ef636
      risk_context_digest: sha256:9697d79e7f74b74c96c08ea7684da28e444e27e590d0b29c6a11e8a8af5a1fe1
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-9/finalization.json
  receipt_digest: sha256:46ce7d3191ab66e3481a02ea1f564be2ae3dd5618ca11a31743847605866f732
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:b4292a581e1d1d95e43f2f0e653fc55a521853d0d9f91a4d9bdffc32b4195ebd
  implementation_commit_set_digest: sha256:8280ceef022c8b3d568637c997c850cef36f154dd5a4112c9b2cac20a674abad
  final_scoped_tree_digest: sha256:78e15a0222fb8c3895b92b16c5f5b481d07127ce80beebf6f67ff438aabc03dc
  prepared_from_head: f72d8000c5912c9a29cf6daec9465f5cd902f6ee
human_approval:
  schema_version: 1
  story_id: "7.9"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-26T04:02:54.812Z"
  story_normative_digest: "sha256:2cb06cc83c34603bc6848c66cb18c71e6536546ddb3aa6985d67eee066e0afbb"
  finalization_receipt_digest: "sha256:46ce7d3191ab66e3481a02ea1f564be2ae3dd5618ca11a31743847605866f732"
  done_gate_summary_digest: "sha256:aff51e17990f3dce00cbca60b48d609e29487248ba6e35374eef45f99fdacfad"
  scope_paths_digest: "sha256:b4292a581e1d1d95e43f2f0e653fc55a521853d0d9f91a4d9bdffc32b4195ebd"
  implementation_commit_set_digest: "sha256:8280ceef022c8b3d568637c997c850cef36f154dd5a4112c9b2cac20a674abad"
  final_scope_digest: "sha256:78e15a0222fb8c3895b92b16c5f5b481d07127ce80beebf6f67ff438aabc03dc"
  final_scoped_tree_digest: "sha256:78e15a0222fb8c3895b92b16c5f5b481d07127ce80beebf6f67ff438aabc03dc"
  approved_review_head: "75d29537715b08d2aaefa009ae05c25d3e7a2d9c"
  approved_commit: "75d29537715b08d2aaefa009ae05c25d3e7a2d9c"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.9 execution plan

One Lead slice, package P8 of the audit fix plan. The causes were confirmed by reading
the code at 1e7027b1. No trial was made; the audit reproduced X7-01 and X3-02.

Desktop Chromium does not fully imitate the Back gesture of Android, which may close a
native dialog without a cancel event. The unit tests simulate that event. The owner
checks it once on a real Android phone at the Human Gate: open the choice of a conflict,
press Back twice, and open it again.

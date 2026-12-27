---
schema_version: 2
story_id: "7.16"
story:
  path: _bmad-output/implementation-artifacts/7-16-câu-báo-rõ-ràng-khi-thao-tác-hỏng-hoặc-chưa-rõ-kết-quả.md
  normative_digest: sha256:1c8f432870a79b365c58f3eb63984e9971a48a5c16c87f7e0d76e1e2201ff5a2
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:7d5a64c6f5d798b5cfbf50b5b5464a973aa3390edd984dfc3fa56aec3c56f68d
sprint_key: 7-16-câu-báo-rõ-ràng-khi-thao-tác-hỏng-hoặc-chưa-rõ-kết-quả
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:1c8f432870a79b365c58f3eb63984e9971a48a5c16c87f7e0d76e1e2201ff5a2
  approved_at: 2026-12-25
readiness:
  status: READY
  story_normative_digest: sha256:1c8f432870a79b365c58f3eb63984e9971a48a5c16c87f7e0d76e1e2201ff5a2
  dependency_sprint_keys: [7-15-từ-chối-đúng-dữ-liệu-đầu-vào-sai]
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
      paths: [frontend/src/api/errorMessage.ts, frontend/src/api/__tests__/errorMessage.spec.ts, frontend/src/stores/completionConflicts.ts, frontend/src/stores/__tests__/completionConflicts.spec.ts, frontend/src/stores/noteDrafts.ts, frontend/src/stores/__tests__/noteDrafts.spec.ts, frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, frontend/src/views/TodayView.vue, frontend/src/views/__tests__/today.spec.ts, frontend/src/views/ChallengesView.vue, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/components/ChallengeWeekHistory.vue, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, frontend/src/components/ChallengeArchiveDialog.vue, frontend/src/components/__tests__/ChallengeArchiveDialog.spec.ts, frontend/src/components/ChallengeTargetEditor.vue, frontend/src/components/__tests__/ChallengeTargetEditor.spec.ts, frontend/src/components/ChallengeProgressSummary.vue, frontend/src/components/__tests__/ChallengeProgressSummary.spec.ts, frontend/src/components/EventFormDialog.vue, frontend/src/components/__tests__/EventFormDialog.spec.ts, frontend/src/components/EventDeleteDialog.vue, frontend/src/components/__tests__/EventDeleteDialog.spec.ts, frontend/src/components/NoteDeleteDialog.vue, frontend/src/components/__tests__/NoteDeleteDialog.spec.ts, frontend/src/components/NoteConflictDialog.vue, frontend/src/components/__tests__/NoteConflictDialog.spec.ts, tests/e2e/events.spec.ts, tests/e2e/notebooks.spec.ts, tests/e2e/note-move-delete.spec.ts, frontend/src/stores/journalDrafts.ts, frontend/src/stores/__tests__/journalDrafts.spec.ts, frontend/src/stores/__tests__/sync.spec.ts, frontend/src/components/ChallengeJournalEditor.vue, frontend/src/views/__tests__/journal.spec.ts, frontend/src/views/__tests__/journal-draft-lifecycle.spec.ts, frontend/src/views/__tests__/calendar.spec.ts, tests/e2e/note-conflict.spec.ts, tests/e2e/challenge-target.spec.ts, tests/e2e/challenge-progress.spec.ts, tests/e2e/challenges.spec.ts, tests/e2e/cross-device-sync.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - errorMessage.spec.ts proves a Vietnamese text for a network failure, 401, 404, 409, 419, 422, 423, 429 and 5xx, and that no server text or write_state value reaches the screen in the views that use it
      - journalDrafts.spec.ts and journal.spec.ts prove the same for a refused journal save, for example a 404 whose server text is English
      - EventDeleteDialog.spec.ts and noteDrafts.spec.ts prove a lost delete answer shows the unknown text, the retry sends the identical command, and its acknowledgement removes the item
      - EventFormDialog.spec.ts proves that after a lost create answer an edited form first repeats the first command and then updates the returned event, and notes.spec.ts proves a repeated notebook create uses the same command ID
      - notes.spec.ts proves the dialog shows the reason for a title that is too long and stays open after a lost answer
      - ChallengeTargetEditor.spec.ts and ChallengeProgressSummary.spec.ts prove AC-5 and AC-6
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including one event after a create whose answer was lost
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: 9d76b794c46a61fafb78b463d841ed376534b356
        checkpoint_commit: b03e70213cdf56ff2e0e728636f0751887aadb2b
        subject_digest: sha256:03d60027cdcaead43a1dde11336ae0210ea32fafe227c5e01d043bc151aebe51
        changed_paths_sha256: sha256:225883293abe61d52c731c23815b96bc8bd1197d46e533d094b01caf26d21495
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-7-16/A-implementation.json
            digest: sha256:7805203d2d62e53c32b15554ee6e87c122861f7691bd47378cc56829c4fa60e3
      - attempt_id: 2
        status: checkpointed
        baseline_commit: 65cb919e5839e497115e4b5d9d0d4ee9969244fd
        checkpoint_commit: 911d59469a328820ba97041ac34048cf31bbde2c
        subject_digest: sha256:03d60027cdcaead43a1dde11336ae0210ea32fafe227c5e01d043bc151aebe51
        changed_paths_sha256: sha256:7c5db7757f7b8ad83a9fd795e517a496ba3d161d603e105a1bf096e3f78e9f81
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-7-16/A-implementation-attempt-2.json
            digest: sha256:eb3036478af0d41cccb5970393ba4f656a65a5cfd3841bede5c2e6263a475a91
      - attempt_id: 3
        status: checkpointed
        baseline_commit: 99f1ec634ba9964ea98cad05f3d852279f25b88d
        checkpoint_commit: f36b252c167bf01f0add9dd816ada2692d9c58ef
        subject_digest: sha256:03d60027cdcaead43a1dde11336ae0210ea32fafe227c5e01d043bc151aebe51
        changed_paths_sha256: sha256:ece91a874c57a903112f12b0dee8295463edf08a58a07fc0bc2de2028886cd48
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-7-16/A-implementation-attempt-3.json
            digest: sha256:623c8fcceb2046ce05167611e9c662c1691ea779255c71f3ba707dff03cdb254
    current_attempt:
      attempt_id: 4
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-7-16/A-implementation-attempt-4.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-7-16/A-verification-attempt-4.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-7-16/A-review-attempt-4.json
    baseline_commit: 7ebf440dc59bcee0ef04ea558a5338cb2a2ec410
    checkpoint_commit: fb3a09d915feca2ef1ec3c19a6285e5db7284ca8
    subject_digest: sha256:03d60027cdcaead43a1dde11336ae0210ea32fafe227c5e01d043bc151aebe51
    changed_paths_sha256: sha256:69416169cc3e6dce217a7022b22b260d59bd55aa0b231d7d9d4d859b3d4bf361
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-16/A-implementation-attempt-4.json
        digest: sha256:474106b339af8ff127beb4e13638fc7a88a132a272780ad767d6686cd8e257cb
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-16/A-verification-attempt-4.json
        digest: sha256:587acea1e7fba7d8ec7e822296d3a994b0b1e47bda7b23443f6efeeb0fb96b7d
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-16/A-review-attempt-4.json
        digest: sha256:d3d109531e1e2839bff5642dfccfb57f2c25d7091a2dbd4b892d22675f4512a8
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "owner review of the Lead-authored MEDIUM slice A; the canonical verification is INCOMPLETE only because of the unmapped path question; the open findings F-1, F-2 and F-3 of the AI review of attempt 4 are accepted and move to a follow-up Story"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: fb3a09d915feca2ef1ec3c19a6285e5db7284ca8
      risk_context_digest: sha256:9697d79e7f74b74c96c08ea7684da28e444e27e590d0b29c6a11e8a8af5a1fe1
      reviewer:
        type: human
        vendor: null
        independent: false
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-16/finalization.json
  receipt_digest: sha256:043a1bb5844d6e06a22d184a45e41c3455bcef2e81512543356351ba92363fd2
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:aeac03fe3e5312c9fead29f1bf1e42f725d137953ed901656e36d8cc797511ca
  implementation_commit_set_digest: sha256:75ee3726a6d4c787e0a75e1ffb9c790196860bd55fd79ab452b9dda24caf9da4
  final_scoped_tree_digest: sha256:3e38c5c8afda491490a1faca95b09b3f3b2381639c4977f4e86e3ace2ab518be
  prepared_from_head: 4f473f081beeee5c197759aa606490e3d4a58f30
human_approval:
  schema_version: 1
  story_id: "7.16"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-27T02:39:50.418Z"
  story_normative_digest: "sha256:1c8f432870a79b365c58f3eb63984e9971a48a5c16c87f7e0d76e1e2201ff5a2"
  finalization_receipt_digest: "sha256:043a1bb5844d6e06a22d184a45e41c3455bcef2e81512543356351ba92363fd2"
  done_gate_summary_digest: "sha256:a9911fbdefff6f790f936d93a928ec0717067593260167363d2d3507f81a9fc2"
  scope_paths_digest: "sha256:aeac03fe3e5312c9fead29f1bf1e42f725d137953ed901656e36d8cc797511ca"
  implementation_commit_set_digest: "sha256:75ee3726a6d4c787e0a75e1ffb9c790196860bd55fd79ab452b9dda24caf9da4"
  final_scope_digest: "sha256:3e38c5c8afda491490a1faca95b09b3f3b2381639c4977f4e86e3ace2ab518be"
  final_scoped_tree_digest: "sha256:3e38c5c8afda491490a1faca95b09b3f3b2381639c4977f4e86e3ace2ab518be"
  approved_review_head: "e741c12b91dc55d553a84e65f9709540de2ae716"
  approved_commit: "e741c12b91dc55d553a84e65f9709540de2ae716"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.16 execution plan

One Lead slice, the first part of package P14 of the audit fix plan. All findings have the
severity LOW. The Story can wait without an effect on the others. The causes were taken
from the audit and checked by reading at 1e7027b1; no trial was made.

Scope review of 2026-12-26 at 77481bd2: AC-1 speaks of every write, and a refused journal save
still shows the text of the server (handleSaveError in journalDrafts), which is English for a
404 and for the default client text. The journal store and editor use the helper as well. The
backup dialogs already have their own Vietnamese texts for each status.

Plan maintenance of 2026-12-26 (finding L-A-1): cross-device-sync.spec.ts line 233 still expects
the raw text locked_for_import, which AC-1 removes. In that line only, change the expected text
to 'tạm khóa ghi'; the setTestAccountWriteState call of line 216 stays. No product change.

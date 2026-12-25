---
schema_version: 2
story_id: "7.6"
story:
  path: _bmad-output/implementation-artifacts/7-6-lưu-lại-bản-nháp-bị-từ-chối.md
  normative_digest: sha256:0d73397b3c81b22256e50fe630cee03bd747e0cacdb94154ae0e0d1c31d5d363
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:85a3eb867f39e6c080e7775fbc0f7cab633066261941c19fe287e41783deb251
sprint_key: 7-6-lưu-lại-bản-nháp-bị-từ-chối
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:0d73397b3c81b22256e50fe630cee03bd747e0cacdb94154ae0e0d1c31d5d363
  approved_at: 2026-12-24
readiness:
  status: READY
  story_normative_digest: sha256:0d73397b3c81b22256e50fe630cee03bd747e0cacdb94154ae0e0d1c31d5d363
  dependency_sprint_keys: [7-5-khôi-phục-bản-nháp-sau-khi-đăng-nhập-lại]
current_slice: A
risk:
  level: HIGH
  flags: [concurrency, idempotency]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4, T-5, T-6]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [concurrency, idempotency]
    scope:
      paths: [frontend/src/stores/noteDrafts.ts, frontend/src/stores/__tests__/noteDrafts.spec.ts, frontend/src/components/NoteEditor.vue, frontend/src/components/AppShell.vue, frontend/src/components/__tests__/AppShell.spec.ts, frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, frontend/src/stores/sync.ts, frontend/src/stores/__tests__/sync.spec.ts, tests/e2e/note-autosave.spec.ts, tests/e2e/note-move-delete.spec.ts, tests/e2e/backup-restore.spec.ts, tests/e2e/cross-device-sync.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - AppShell.spec.ts proves flushAll runs exactly once after paused, syncing, synced and once after error, syncing, synced, and not again on the next normal poll
      - notes.spec.ts proves the retry button appears for a blocked draft and for a network error, sends exactly one request, repeats the identical command when the outcome is unknown, and is absent for a conflict, a validation error and a remote-deleted draft
      - noteDrafts.spec.ts and notes.spec.ts prove a create answered with 404 shows the Vietnamese message, sends nothing on later edits or flushAll, is saved once in the default notebook with the latest text and a new command ID after the button, stays reachable when its notebook is gone, and that deleting a notebook with an unsaved new note of this device is refused without a request
      - noteDrafts.spec.ts proves a save answered with 423 is sent again exactly once with the same command on the first reconcile that reports the account open in the same data epoch, and never after a data epoch change
      - noteDrafts.spec.ts proves a delete after a save with a lost answer repeats that save once and then sends one delete with the version it returned, a second lost answer sends no delete, and a real remote change still refuses the delete
      - noteDrafts.spec.ts and sync.spec.ts prove with the real sync store that an answer which arrives while the session is loading is accepted for the same owner and generation, refused for another generation, and that the next edit is saved
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including note-autosave.spec.ts (the page is hidden before the autosave runs and shown again, and the text is stored after exactly one save request without another key press) and the existing note-move-delete.spec.ts, backup-restore.spec.ts and cross-device-sync.spec.ts
    baseline_commit: d88db87449f76bb4f3b6bf20824a05aa9fdf89d5
    checkpoint_commit: b1e8e2a7b8b3620530d0171c0fe5e38d22431e52
    subject_digest: sha256:b23e1ce2afcb38a45064fe7431a56e90486f3cbcd813d5d6ba826a762a42e5c1
    changed_paths_sha256: sha256:5c01b5bbe622d33a9886c37f11da335f6778a95c273fb963d115a12bcc3b83e9
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-6/A-implementation.json
        digest: sha256:609d73a7c43baf7e454375d3e53f2dc581db1e2e45739fa98f8cf4359868020c
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-6/A-verification.json
        digest: sha256:43acba3415592336a93f8be9709a1d498fe5bda06382d64bdaee340c40b070b5
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-6/A-review.json
        digest: sha256:e0a26341bb6e6f83fd2eff18de8d64d3800f33ca9799b4b38a8d0b90a7a1e465
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 11 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: b1e8e2a7b8b3620530d0171c0fe5e38d22431e52
      risk_context_digest: sha256:83a08356adc3ab73147744342d0f86a264320a9f9dcf0b095133eb2f770ce196
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-6/finalization.json
  receipt_digest: sha256:42f5043896e15f411bf51af049af8e03b3da576b3d8d3db988b75773c571d4d7
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:1450209d0179c234c17aff8e9f8928d9a1a0da965c0004a74825819241801fda
  implementation_commit_set_digest: sha256:88bcae77204dd91d4bb8b41bceaca17d5a621f9d2b091a69e503042f34879edc
  final_scoped_tree_digest: sha256:88aaeead46de1199cce05c7d7721399fa756771114e05518a58542eb3756a679
  prepared_from_head: 0795756704cf8edfbb44ce4de8e8da4d0c546eca
human_approval:
  schema_version: 1
  story_id: "7.6"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-25T00:34:28.231Z"
  story_normative_digest: "sha256:0d73397b3c81b22256e50fe630cee03bd747e0cacdb94154ae0e0d1c31d5d363"
  finalization_receipt_digest: "sha256:42f5043896e15f411bf51af049af8e03b3da576b3d8d3db988b75773c571d4d7"
  done_gate_summary_digest: "sha256:ca0903bb9eb3532a7a9c733c4895bb78fbed4d61e8290fac23f06ebef30c06bf"
  scope_paths_digest: "sha256:1450209d0179c234c17aff8e9f8928d9a1a0da965c0004a74825819241801fda"
  implementation_commit_set_digest: "sha256:88bcae77204dd91d4bb8b41bceaca17d5a621f9d2b091a69e503042f34879edc"
  final_scope_digest: "sha256:88aaeead46de1199cce05c7d7721399fa756771114e05518a58542eb3756a679"
  final_scoped_tree_digest: "sha256:88aaeead46de1199cce05c7d7721399fa756771114e05518a58542eb3756a679"
  approved_review_head: "d51a00debc19055c0ab8afb302ed7305f2873779"
  approved_commit: "d51a00debc19055c0ab8afb302ed7305f2873779"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.6 execution plan

One Lead slice, the second half of package P5 of the audit fix plan.

A trial on a scratch copy of 7c5d8c26 covered both sync recovery paths, the 423 resend,
the delete after a lost save, the create for a deleted notebook and the answer during a
session check. All passed, all failed on the old code, and no existing test changed. The
retry button and the refused notebook delete were not part of the trial.

T-1 follows the audit correction. The first idea, a watcher for synced directly after
paused, does not work because the status passes through syncing.

Owner decision 3 of the audit (2026-12-24) extends decision F-3 of Story 4.3. F-3 named
two recovery events, back online and writes reopened. A successful sync after an
interrupted one is the third. There is still no timer.

Lead decision for the owner to confirm with planning approval: deleting a notebook is
refused while this device holds a new note in it that is not saved yet.

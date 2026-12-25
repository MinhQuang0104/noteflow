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
lifecycle_snapshot: ready-for-dev
execution_status: ready-for-dev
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
    status: pending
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
blockers: []
unresolved_questions: []
next_action:
  kind: start_story
  target: story
---

# Story 7.9 execution plan

One Lead slice, package P8 of the audit fix plan. The causes were confirmed by reading
the code at 1e7027b1. No trial was made; the audit reproduced X7-01 and X3-02.

Desktop Chromium does not fully imitate the Back gesture of Android, which may close a
native dialog without a cancel event. The unit tests simulate that event. The owner
checks it once on a real Android phone at the Human Gate: open the choice of a conflict,
press Back twice, and open it again.

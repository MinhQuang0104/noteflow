---
schema_version: 2
story_id: "8.6"
story:
  path: _bmad-output/implementation-artifacts/8-6-tìm-chuyển-xóa-và-giải-quyết-xung-đột-ghi-chú.md
  normative_digest: sha256:6237a07e74b510448c6508bf87455ec0ba1bb3ebc7dbd90dae28219de18b006a
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:b105cfa3c5bdb5ee59cb091e30d8fde332d0080d1a8bcf7e1037e59410efc0b3
sprint_key: 8-6-tìm-chuyển-xóa-và-giải-quyết-xung-đột-ghi-chú
lifecycle_snapshot: ready-for-dev
execution_status: ready-for-dev
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:6237a07e74b510448c6508bf87455ec0ba1bb3ebc7dbd90dae28219de18b006a
  approved_at: 2027-01-01
readiness:
  status: READY
  story_normative_digest: sha256:6237a07e74b510448c6508bf87455ec0ba1bb3ebc7dbd90dae28219de18b006a
  dependency_sprint_keys: [8-5-ghi-chú-với-hàng-vở-và-trang-giấy-liền]
current_slice: A
risk:
  level: MEDIUM
  flags: []
slices:
  - id: A
    status: pending
    task_refs: [T-1, T-2, T-3, T-4, T-5, T-6, T-7]
    depends_on: []
    executor: lead
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/assets/main.css, frontend/src/components/NoteSearchOverlay.vue, frontend/src/components/__tests__/NoteSearchOverlay.spec.ts, frontend/src/components/NoteMoveDialog.vue, frontend/src/components/__tests__/NoteMoveDialog.spec.ts, frontend/src/components/NoteDeleteDialog.vue, frontend/src/components/__tests__/NoteDeleteDialog.spec.ts, frontend/src/components/NoteConflictDialog.vue, frontend/src/components/__tests__/NoteConflictDialog.spec.ts, frontend/src/components/NoteEditor.vue, frontend/src/components/__tests__/NoteEditor.spec.ts, frontend/src/components/AppShell.vue, frontend/src/components/__tests__/AppShell.spec.ts, frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, frontend/src/highlightMatch.ts, frontend/src/__tests__/highlightMatch.spec.ts, frontend/src/__tests__/App.spec.ts, frontend/src/__tests__/asBuiltDocuments.spec.ts, frontend/src/router/__tests__/router.spec.ts, frontend/src/stores/__tests__/sync.spec.ts, frontend/src/views/__tests__/today.spec.ts, tests/e2e/account-time.spec.ts, tests/e2e/backup-export.spec.ts, tests/e2e/backup-preflight.spec.ts, tests/e2e/backup-restore.spec.ts, tests/e2e/calendar-done.spec.ts, tests/e2e/calendar-month.spec.ts, tests/e2e/challenge-archive-streak.spec.ts, tests/e2e/challenge-archive.spec.ts, tests/e2e/challenge-history.spec.ts, tests/e2e/challenge-progress.spec.ts, tests/e2e/challenge-streak.spec.ts, tests/e2e/challenge-target.spec.ts, tests/e2e/challenges.spec.ts, tests/e2e/content-conflict.spec.ts, tests/e2e/cross-device-sync.spec.ts, tests/e2e/design-screens.spec.ts, tests/e2e/done-conflict.spec.ts, tests/e2e/events.spec.ts, tests/e2e/foundation.spec.ts, tests/e2e/note-autosave.spec.ts, tests/e2e/note-conflict.spec.ts, tests/e2e/note-move-delete.spec.ts, tests/e2e/note-search.spec.ts, tests/e2e/notebooks.spec.ts, tests/e2e/quick-note.spec.ts, tests/e2e/responsive.spec.ts, tests/e2e/routing.spec.ts, tests/e2e/today-events.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - NoteSearchOverlay.spec.ts proves every state, the keys, the focus return and the mark for a match with other case and other diacritics, also when the typed and the stored text are composed differently
      - the dialog specs prove the safe focus, Tab inside the dialog, Escape, failure and unknown outcome
      - design-screens.spec.ts passes alone, and the Plan text names the pictures that were opened and compared with docs/ux/redesign/screens
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes
blockers: []
unresolved_questions: []
next_action:
  kind: start_story
  target: story
---

# Story 8.6 execution plan

One Lead slice. The dialogs around a note. It is separate from Story 8.5 because both change NotesView.vue and its large test file, and one slice with everything would be too large to review.

Read docs/ux/redesign/README.md and the pictures of this Story first. The scope lists all
e2e specs because a redraw moves selectors in many of them; only the lines that touch the
redrawn screens may change. Many files in the scope are optional new components.

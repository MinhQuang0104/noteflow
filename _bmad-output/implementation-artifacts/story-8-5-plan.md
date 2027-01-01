---
schema_version: 2
story_id: "8.5"
story:
  path: _bmad-output/implementation-artifacts/8-5-ghi-chú-với-hàng-vở-và-trang-giấy-liền.md
  normative_digest: sha256:20845c0cb5f935622f2a5cba0ff4662f94a5dc6b54b3804b2629f2d4acbde4f8
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:067d600986c4fc4a39c6bfa5a40bcd158767ac26347bfe75f03ecf85e0d2f929
sprint_key: 8-5-ghi-chú-với-hàng-vở-và-trang-giấy-liền
lifecycle_snapshot: ready-for-dev
execution_status: ready-for-dev
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:20845c0cb5f935622f2a5cba0ff4662f94a5dc6b54b3804b2629f2d4acbde4f8
  approved_at: 2027-01-01
readiness:
  status: READY
  story_normative_digest: sha256:20845c0cb5f935622f2a5cba0ff4662f94a5dc6b54b3804b2629f2d4acbde4f8
  dependency_sprint_keys: [8-4-chi-tiết-challenge-với-chuỗi-lớn-và-lịch-sử-12-tuần]
current_slice: A
risk:
  level: MEDIUM
  flags: []
slices:
  - id: A
    status: pending
    task_refs: [T-1, T-2, T-3, T-4, T-5, T-6, T-7, T-8]
    depends_on: []
    executor: lead
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/assets/main.css, frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, frontend/src/components/NoteEditor.vue, frontend/src/components/__tests__/NoteEditor.spec.ts, frontend/src/components/NotebookRow.vue, frontend/src/components/__tests__/NotebookRow.spec.ts, frontend/src/components/NoteList.vue, frontend/src/components/__tests__/NoteList.spec.ts, frontend/src/components/AppShell.vue, frontend/src/components/__tests__/AppShell.spec.ts, frontend/src/components/NoteSearchButton.vue, frontend/src/components/__tests__/NoteSearchButton.spec.ts, frontend/src/components/QuarantinedDraftNotice.vue, frontend/src/components/__tests__/QuarantinedDraftNotice.spec.ts, frontend/src/__tests__/App.spec.ts, frontend/src/stores/__tests__/sync.spec.ts, frontend/src/stores/__tests__/noteDrafts.spec.ts, frontend/src/__tests__/asBuiltDocuments.spec.ts, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, frontend/src/router/__tests__/router.spec.ts, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/views/__tests__/journal-draft-lifecycle.spec.ts, frontend/src/views/__tests__/journal.spec.ts, frontend/src/views/__tests__/today.spec.ts, tests/e2e/account-time.spec.ts, tests/e2e/backup-export.spec.ts, tests/e2e/backup-preflight.spec.ts, tests/e2e/backup-restore.spec.ts, tests/e2e/calendar-done.spec.ts, tests/e2e/calendar-month.spec.ts, tests/e2e/challenge-archive-streak.spec.ts, tests/e2e/challenge-archive.spec.ts, tests/e2e/challenge-history.spec.ts, tests/e2e/challenge-progress.spec.ts, tests/e2e/challenge-streak.spec.ts, tests/e2e/challenge-target.spec.ts, tests/e2e/challenges.spec.ts, tests/e2e/content-conflict.spec.ts, tests/e2e/cross-device-sync.spec.ts, tests/e2e/design-screens.spec.ts, tests/e2e/done-conflict.spec.ts, tests/e2e/events.spec.ts, tests/e2e/foundation.spec.ts, tests/e2e/note-autosave.spec.ts, tests/e2e/note-conflict.spec.ts, tests/e2e/note-move-delete.spec.ts, tests/e2e/note-search.spec.ts, tests/e2e/notebooks.spec.ts, tests/e2e/quick-note.spec.ts, tests/e2e/responsive.spec.ts, tests/e2e/routing.spec.ts, tests/e2e/today-events.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - notes.spec.ts proves the notebook row with create, rename, delete and their refusals, the arrow keys, the save and conflict marks, every save status, the two screens of the phone with Back, and an old link with pane=notebooks
      - the e2e specs note-autosave, notebooks and quick-note pass with unchanged assertions about saved text
      - design-screens.spec.ts passes alone, and the Plan text names the pictures that were opened and compared with docs/ux/redesign/screens
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes
blockers: []
unresolved_questions: []
next_action:
  kind: start_story
  target: story
---

# Story 8.5 execution plan

One Lead slice. The largest view of the application. Its state code stays where it is; the template may be split into the components in the scope when that helps.

Read docs/ux/redesign/README.md and the pictures of this Story first. The scope lists all
e2e specs because a redraw moves selectors in many of them; only the lines that touch the
redrawn screens may change. Many files in the scope are optional new components.

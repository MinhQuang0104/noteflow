---
schema_version: 2
story_id: "8.8"
story:
  path: _bmad-output/implementation-artifacts/8-8-đăng-nhập-cài-đặt-và-nền-tối.md
  normative_digest: sha256:567768cadbb722eff7afce67ac4dd1087e0704442c5ef90579bdeae6da512032
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:7beab5fbf5cca5be44d77b311f2a69197f12a93b971a825de2bf9504222f6065
sprint_key: 8-8-đăng-nhập-cài-đặt-và-nền-tối
lifecycle_snapshot: ready-for-dev
execution_status: ready-for-dev
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:567768cadbb722eff7afce67ac4dd1087e0704442c5ef90579bdeae6da512032
  approved_at: 2027-01-01
readiness:
  status: READY
  story_normative_digest: sha256:567768cadbb722eff7afce67ac4dd1087e0704442c5ef90579bdeae6da512032
  dependency_sprint_keys: [8-7-lịch-tháng-với-dải-màu-challenge]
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
      paths: [frontend/src/assets/main.css, frontend/index.html, frontend/src/views/LoginView.vue, frontend/src/views/__tests__/login.spec.ts, frontend/src/views/AccountSettingsView.vue, frontend/src/views/__tests__/account-settings.spec.ts, frontend/src/components/BackupExportPanel.vue, frontend/src/components/__tests__/BackupExportPanel.spec.ts, frontend/src/components/BackupImportPanel.vue, frontend/src/components/__tests__/BackupImportPanel.spec.ts, frontend/src/components/BackupImportDialog.vue, frontend/src/components/__tests__/BackupImportDialog.spec.ts, frontend/src/components/AppShell.vue, frontend/src/components/__tests__/AppShell.spec.ts, docs/ux/ux-spec.md, frontend/src/__tests__/asBuiltDocuments.spec.ts, frontend/src/__tests__/App.spec.ts, frontend/src/__tests__/designTokens.spec.ts, frontend/src/views/TodayView.vue, frontend/src/views/ChallengesView.vue, frontend/src/views/NotesView.vue, frontend/src/views/CalendarView.vue, frontend/src/components/WeekRibbon.vue, frontend/src/components/TodayEvents.vue, frontend/src/components/ChallengeList.vue, frontend/src/components/ChallengeForm.vue, frontend/src/components/ChallengeMenu.vue, frontend/src/components/ChallengeTargetEditor.vue, frontend/src/components/ChallengeArchiveDialog.vue, frontend/src/components/ContentConflictDialog.vue, frontend/src/components/CompletionConflictDialog.vue, frontend/src/components/ChallengeProgressSummary.vue, frontend/src/components/ChallengeHero.vue, frontend/src/components/ChallengeWeekHistory.vue, frontend/src/components/ChallengeJournalEditor.vue, frontend/src/components/ChallengeTwelveWeeks.vue, frontend/src/components/NoteEditor.vue, frontend/src/components/NotebookRow.vue, frontend/src/components/NoteList.vue, frontend/src/components/NoteSearchButton.vue, frontend/src/components/NoteSearchOverlay.vue, frontend/src/components/NoteMoveDialog.vue, frontend/src/components/NoteDeleteDialog.vue, frontend/src/components/NoteConflictDialog.vue, frontend/src/components/CalendarMonthGrid.vue, frontend/src/components/CalendarLegend.vue, frontend/src/components/ChallengeDoneBadge.vue, frontend/src/components/EventFormDialog.vue, frontend/src/components/EventDeleteDialog.vue, frontend/src/components/RestoreStatusBanner.vue, frontend/src/components/QuarantinedDraftNotice.vue, frontend/src/components/__tests__/CalendarMonthGrid.spec.ts, frontend/src/components/__tests__/ChallengeArchiveDialog.spec.ts, frontend/src/components/__tests__/ChallengeDoneBadge.spec.ts, frontend/src/components/__tests__/ChallengeProgressSummary.spec.ts, frontend/src/components/__tests__/ChallengeTargetEditor.spec.ts, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, frontend/src/components/__tests__/CompletionConflictDialog.spec.ts, frontend/src/components/__tests__/ContentConflictDialog.spec.ts, frontend/src/components/__tests__/EventDeleteDialog.spec.ts, frontend/src/components/__tests__/EventFormDialog.spec.ts, frontend/src/components/__tests__/NoteConflictDialog.spec.ts, frontend/src/components/__tests__/NoteDeleteDialog.spec.ts, frontend/src/components/__tests__/NoteMoveDialog.spec.ts, frontend/src/components/__tests__/NoteSearchOverlay.spec.ts, frontend/src/components/__tests__/QuarantinedDraftNotice.spec.ts, frontend/src/components/__tests__/RestoreStatusBanner.spec.ts, frontend/src/components/__tests__/TodayEvents.spec.ts, frontend/src/router/__tests__/router.spec.ts, frontend/src/stores/__tests__/sync.spec.ts, frontend/src/views/__tests__/account-time.spec.ts, frontend/src/views/__tests__/calendar.spec.ts, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/views/__tests__/journal-draft-lifecycle.spec.ts, frontend/src/views/__tests__/journal.spec.ts, frontend/src/views/__tests__/notes.spec.ts, frontend/src/views/__tests__/today.spec.ts, tests/e2e/account-time.spec.ts, tests/e2e/backup-export.spec.ts, tests/e2e/backup-preflight.spec.ts, tests/e2e/backup-restore.spec.ts, tests/e2e/calendar-done.spec.ts, tests/e2e/calendar-month.spec.ts, tests/e2e/challenge-archive-streak.spec.ts, tests/e2e/challenge-archive.spec.ts, tests/e2e/challenge-history.spec.ts, tests/e2e/challenge-progress.spec.ts, tests/e2e/challenge-streak.spec.ts, tests/e2e/challenge-target.spec.ts, tests/e2e/challenges.spec.ts, tests/e2e/content-conflict.spec.ts, tests/e2e/cross-device-sync.spec.ts, tests/e2e/design-screens.spec.ts, tests/e2e/done-conflict.spec.ts, tests/e2e/events.spec.ts, tests/e2e/foundation.spec.ts, tests/e2e/note-autosave.spec.ts, tests/e2e/note-conflict.spec.ts, tests/e2e/note-move-delete.spec.ts, tests/e2e/note-search.spec.ts, tests/e2e/notebooks.spec.ts, tests/e2e/quick-note.spec.ts, tests/e2e/responsive.spec.ts, tests/e2e/routing.spec.ts, tests/e2e/today-events.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - login.spec.ts and the three backup specs pass with their behaviour unchanged
      - designTokens.spec.ts proves that no template uses a colour outside the tokens and the challenge palette, with a named list of exceptions
      - design-screens.spec.ts covers every screen, menu and dialog in both colour schemes
      - asBuiltDocuments.spec.ts passes against the changed ux-spec.md
      - design-screens.spec.ts passes alone, and the Plan text names the pictures that were opened and compared with docs/ux/redesign/screens
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes
blockers: []
unresolved_questions: []
next_action:
  kind: start_story
  target: story
---

# Story 8.8 execution plan

One Lead slice. The last Story switches the dark theme on and closes the gaps that only a look at all screens together can show. This is the last Story of epics.md: do not append Stories before it is finalized, because its section digest runs to the end of the file.

Read docs/ux/redesign/README.md and the pictures of this Story first. The scope lists all
e2e specs because a redraw moves selectors in many of them; only the lines that touch the
redrawn screens may change. Many files in the scope are optional new components.

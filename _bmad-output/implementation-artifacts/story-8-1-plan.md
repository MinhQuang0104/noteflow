---
schema_version: 2
story_id: "8.1"
story:
  path: _bmad-output/implementation-artifacts/8-1-màu-chữ-và-khung-điều-hướng-mới.md
  normative_digest: sha256:5a53236b2a143f0223ea1ef267b41c89ab2ea5c77b2cced162fab2a8c0ed0f3d
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:c42f7fe101dfec927cc77b2f564ae51826bfc7a162d98beb016c2936446ebe44
sprint_key: 8-1-màu-chữ-và-khung-điều-hướng-mới
lifecycle_snapshot: ready-for-dev
execution_status: ready-for-dev
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:5a53236b2a143f0223ea1ef267b41c89ab2ea5c77b2cced162fab2a8c0ed0f3d
  approved_at: 2027-01-01
readiness:
  status: READY
  story_normative_digest: sha256:5a53236b2a143f0223ea1ef267b41c89ab2ea5c77b2cced162fab2a8c0ed0f3d
  dependency_sprint_keys: [7-19-nhớ-yêu-cầu-chưa-rõ-kết-quả-ở-mọi-màn-hình]
current_slice: A
risk:
  level: MEDIUM
  flags: []
slices:
  - id: A
    status: pending
    task_refs: [T-1, T-2, T-3, T-4, T-5, T-6, T-7, T-8, T-9, T-10]
    depends_on: []
    executor: lead
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/assets/main.css, frontend/index.html, frontend/src/components/AppShell.vue, frontend/src/components/__tests__/AppShell.spec.ts, frontend/src/components/NoteSearchButton.vue, frontend/src/components/__tests__/NoteSearchButton.spec.ts, frontend/src/components/NoteSearchOverlay.vue, frontend/src/components/__tests__/NoteSearchOverlay.spec.ts, frontend/src/components/RestoreStatusBanner.vue, frontend/src/components/__tests__/RestoreStatusBanner.spec.ts, frontend/src/components/QuarantinedDraftNotice.vue, frontend/src/components/__tests__/QuarantinedDraftNotice.spec.ts, frontend/src/views/AccountSettingsView.vue, frontend/src/views/__tests__/account-settings.spec.ts, frontend/src/views/TodayView.vue, frontend/src/views/__tests__/today.spec.ts, frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, frontend/src/views/__tests__/account-time.spec.ts, frontend/src/App.vue, frontend/src/__tests__/App.spec.ts, frontend/src/__tests__/asBuiltDocuments.spec.ts, frontend/src/composables/useLogOut.ts, frontend/src/composables/__tests__/useLogOut.spec.ts, frontend/src/noteSearchNavigation.ts, tests/e2e/playwright.config.ts, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, frontend/src/router/__tests__/router.spec.ts, frontend/src/stores/__tests__/sync.spec.ts, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/views/__tests__/journal-draft-lifecycle.spec.ts, frontend/src/views/__tests__/journal.spec.ts, tests/e2e/account-time.spec.ts, tests/e2e/backup-export.spec.ts, tests/e2e/backup-preflight.spec.ts, tests/e2e/backup-restore.spec.ts, tests/e2e/calendar-done.spec.ts, tests/e2e/calendar-month.spec.ts, tests/e2e/challenge-archive-streak.spec.ts, tests/e2e/challenge-archive.spec.ts, tests/e2e/challenge-history.spec.ts, tests/e2e/challenge-progress.spec.ts, tests/e2e/challenge-streak.spec.ts, tests/e2e/challenge-target.spec.ts, tests/e2e/challenges.spec.ts, tests/e2e/content-conflict.spec.ts, tests/e2e/cross-device-sync.spec.ts, tests/e2e/design-screens.spec.ts, tests/e2e/done-conflict.spec.ts, tests/e2e/events.spec.ts, tests/e2e/foundation.spec.ts, tests/e2e/note-autosave.spec.ts, tests/e2e/note-conflict.spec.ts, tests/e2e/note-move-delete.spec.ts, tests/e2e/note-search.spec.ts, tests/e2e/notebooks.spec.ts, tests/e2e/quick-note.spec.ts, tests/e2e/responsive.spec.ts, tests/e2e/routing.spec.ts, tests/e2e/today-events.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - AppShell.spec.ts proves the five places, aria-current, the offline and error states with retry, Ctrl/Cmd + K and the unchanged live region
      - the logout tests prove the question about unsaved drafts, the error text and the redirect from the settings page
      - design-screens.spec.ts passes alone, and the Plan text names the pictures that were opened and compared with docs/ux/redesign/screens
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes
blockers: []
unresolved_questions: []
next_action:
  kind: start_story
  target: story
---

# Story 8.1 execution plan

One Lead slice. The base of the redesign: tokens, fonts, shared classes, the shell and the picture test that every later Story extends. The dark values exist from the first Story, but the page asks for them only after the last one, so a chain that stops early never shows half a dark theme.

Read docs/ux/redesign/README.md and the pictures of this Story first. The scope lists all
e2e specs because a redraw moves selectors in many of them; only the lines that touch the
redrawn screens may change. Many files in the scope are optional new components.

---
schema_version: 2
story_id: "8.2"
story:
  path: _bmad-output/implementation-artifacts/8-2-hôm-nay-với-dải-ngày-liền-mạch.md
  normative_digest: sha256:95cc630c13e869568ad96b091626176d78dd6f3227d376bb7f1bec9a8a1a8938
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:88a77ab5211f51afbd6db47a2d202a4d00c2d4159619ae9bccdfaa8f29e76920
sprint_key: 8-2-hôm-nay-với-dải-ngày-liền-mạch
lifecycle_snapshot: ready-for-dev
execution_status: ready-for-dev
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:95cc630c13e869568ad96b091626176d78dd6f3227d376bb7f1bec9a8a1a8938
  approved_at: 2027-01-01
readiness:
  status: READY
  story_normative_digest: sha256:95cc630c13e869568ad96b091626176d78dd6f3227d376bb7f1bec9a8a1a8938
  dependency_sprint_keys: [8-1-màu-chữ-và-khung-điều-hướng-mới]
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
      paths: [frontend/src/assets/main.css, frontend/src/views/TodayView.vue, frontend/src/views/__tests__/today.spec.ts, frontend/src/views/__tests__/account-time.spec.ts, frontend/src/components/TodayEvents.vue, frontend/src/components/__tests__/TodayEvents.spec.ts, frontend/src/components/WeekRibbon.vue, frontend/src/components/__tests__/WeekRibbon.spec.ts, frontend/src/components/CompletionConflictDialog.vue, frontend/src/components/__tests__/CompletionConflictDialog.spec.ts, frontend/src/composables/useChallengeColours.ts, frontend/src/composables/__tests__/useChallengeColours.spec.ts, frontend/src/composables/useSideRead.ts, frontend/src/composables/__tests__/useSideRead.spec.ts, frontend/src/composables/useAccountDates.ts, frontend/src/composables/__tests__/useAccountDates.spec.ts, frontend/src/__tests__/App.spec.ts, frontend/src/stores/__tests__/sync.spec.ts, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, frontend/src/router/__tests__/router.spec.ts, frontend/src/views/__tests__/calendar.spec.ts, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/views/__tests__/journal.spec.ts, tests/e2e/account-time.spec.ts, tests/e2e/backup-export.spec.ts, tests/e2e/backup-preflight.spec.ts, tests/e2e/backup-restore.spec.ts, tests/e2e/calendar-done.spec.ts, tests/e2e/calendar-month.spec.ts, tests/e2e/challenge-archive-streak.spec.ts, tests/e2e/challenge-archive.spec.ts, tests/e2e/challenge-history.spec.ts, tests/e2e/challenge-progress.spec.ts, tests/e2e/challenge-streak.spec.ts, tests/e2e/challenge-target.spec.ts, tests/e2e/challenges.spec.ts, tests/e2e/content-conflict.spec.ts, tests/e2e/cross-device-sync.spec.ts, tests/e2e/design-screens.spec.ts, tests/e2e/done-conflict.spec.ts, tests/e2e/events.spec.ts, tests/e2e/foundation.spec.ts, tests/e2e/note-autosave.spec.ts, tests/e2e/note-conflict.spec.ts, tests/e2e/note-move-delete.spec.ts, tests/e2e/note-search.spec.ts, tests/e2e/notebooks.spec.ts, tests/e2e/quick-note.spec.ts, tests/e2e/responsive.spec.ts, tests/e2e/routing.spec.ts, tests/e2e/today-events.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - useSideRead.spec.ts proves a failed read, a cancelled read that is read again, a read after an invalidation and after an epoch reset, and a sync status and write lock that none of them changes
      - today.spec.ts proves one click for Done, no undo by a repeated click, the run that grows only after the answer, Hoàn tác with its failure and unknown outcome, every row state with its text, and a usable list with an unchanged sync status when the week or the streak cannot be read
      - useChallengeColours.spec.ts proves the same colour for the same set of challenges in any order, after an archive, and eight different colours for eight challenges in a row, with at least 4.5:1 for the text colours
      - design-screens.spec.ts passes alone, and the Plan text names the pictures that were opened and compared with docs/ux/redesign/screens
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes
blockers: []
unresolved_questions: []
next_action:
  kind: start_story
  target: story
---

# Story 8.2 execution plan

One Lead slice. The screen that is opened every day. It also builds the two parts that Stories 8.3, 8.4 and 8.7 reuse: the colour of a challenge and the week ribbon.

Read docs/ux/redesign/README.md and the pictures of this Story first. The scope lists all
e2e specs because a redraw moves selectors in many of them; only the lines that touch the
redrawn screens may change. Many files in the scope are optional new components.

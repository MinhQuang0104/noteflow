---
schema_version: 2
story_id: "8.4"
story:
  path: _bmad-output/implementation-artifacts/8-4-chi-tiết-challenge-với-chuỗi-lớn-và-lịch-sử-12-tuần.md
  normative_digest: sha256:7f23fe0bf4f78d7fa3c82fd69a53366170aab43e0e83eb454f56415e4ffaf09b
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:42729d56d8ac79cad8381ac4280eaca65176a6c2f304e048f4e23423ea39a792
sprint_key: 8-4-chi-tiết-challenge-với-chuỗi-lớn-và-lịch-sử-12-tuần
lifecycle_snapshot: ready-for-dev
execution_status: ready-for-dev
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:7f23fe0bf4f78d7fa3c82fd69a53366170aab43e0e83eb454f56415e4ffaf09b
  approved_at: 2027-01-01
readiness:
  status: READY
  story_normative_digest: sha256:7f23fe0bf4f78d7fa3c82fd69a53366170aab43e0e83eb454f56415e4ffaf09b
  dependency_sprint_keys: [8-3-danh-sách-và-form-challenge-theo-giao-diện-mới]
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
      paths: [frontend/src/assets/main.css, frontend/src/views/ChallengesView.vue, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/views/TodayView.vue, frontend/src/views/__tests__/today.spec.ts, frontend/src/views/__tests__/journal.spec.ts, frontend/src/views/__tests__/journal-draft-lifecycle.spec.ts, frontend/src/components/ChallengeProgressSummary.vue, frontend/src/components/__tests__/ChallengeProgressSummary.spec.ts, frontend/src/components/ChallengeWeekHistory.vue, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, frontend/src/components/ChallengeJournalEditor.vue, frontend/src/components/__tests__/ChallengeJournalEditor.spec.ts, frontend/src/components/ChallengeTwelveWeeks.vue, frontend/src/components/__tests__/ChallengeTwelveWeeks.spec.ts, frontend/src/components/ChallengeHero.vue, frontend/src/components/__tests__/ChallengeHero.spec.ts, frontend/src/components/WeekRibbon.vue, frontend/src/components/__tests__/WeekRibbon.spec.ts, frontend/src/components/CompletionConflictDialog.vue, frontend/src/components/__tests__/CompletionConflictDialog.spec.ts, frontend/src/components/ContentConflictDialog.vue, frontend/src/components/__tests__/ContentConflictDialog.spec.ts, frontend/src/components/ChallengeMenu.vue, frontend/src/components/__tests__/ChallengeMenu.spec.ts, frontend/src/composables/useChallengeColours.ts, frontend/src/composables/useSideRead.ts, frontend/src/composables/useAccountDates.ts, frontend/src/challengeWeekQuery.ts, frontend/src/composables/useOpenOrigin.ts, frontend/src/composables/__tests__/useOpenOrigin.spec.ts, frontend/src/__tests__/App.spec.ts, frontend/src/stores/__tests__/sync.spec.ts, frontend/src/router/__tests__/router.spec.ts, frontend/src/views/__tests__/account-time.spec.ts, tests/e2e/account-time.spec.ts, tests/e2e/backup-export.spec.ts, tests/e2e/backup-preflight.spec.ts, tests/e2e/backup-restore.spec.ts, tests/e2e/calendar-done.spec.ts, tests/e2e/calendar-month.spec.ts, tests/e2e/challenge-archive-streak.spec.ts, tests/e2e/challenge-archive.spec.ts, tests/e2e/challenge-history.spec.ts, tests/e2e/challenge-progress.spec.ts, tests/e2e/challenge-streak.spec.ts, tests/e2e/challenge-target.spec.ts, tests/e2e/challenges.spec.ts, tests/e2e/content-conflict.spec.ts, tests/e2e/cross-device-sync.spec.ts, tests/e2e/design-screens.spec.ts, tests/e2e/done-conflict.spec.ts, tests/e2e/events.spec.ts, tests/e2e/foundation.spec.ts, tests/e2e/note-autosave.spec.ts, tests/e2e/note-conflict.spec.ts, tests/e2e/note-move-delete.spec.ts, tests/e2e/note-search.spec.ts, tests/e2e/notebooks.spec.ts, tests/e2e/quick-note.spec.ts, tests/e2e/responsive.spec.ts, tests/e2e/routing.spec.ts, tests/e2e/today-events.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - the detail specs prove that the name, the line with target and start date and the menu stay when the progress summary fails
      - ChallengeTwelveWeeks.spec.ts proves the days and the count of each week, the mark taken from the evaluation of that week after a target change, the limits by start and archive date, a missing week with retry and an unchanged sync status, a column that follows a changed Done, and the choice of a week
      - ChallengeWeekHistory.spec.ts, ChallengeProgressSummary.spec.ts and journal.spec.ts pass with their behaviour unchanged, also for warm-up, archived and unknown outcomes
      - design-screens.spec.ts passes alone, and the Plan text names the pictures that were opened and compared with docs/ux/redesign/screens
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes
blockers: []
unresolved_questions: []
next_action:
  kind: start_story
  target: story
---

# Story 8.4 execution plan

One Lead slice. The inner half of the challenge page. The twelve weeks use the week endpoint and not the completions range, because only the week endpoint says with which target each week was judged.

Read docs/ux/redesign/README.md and the pictures of this Story first. The scope lists all
e2e specs because a redraw moves selectors in many of them; only the lines that touch the
redrawn screens may change. Many files in the scope are optional new components.

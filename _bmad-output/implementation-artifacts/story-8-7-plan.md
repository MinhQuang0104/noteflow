---
schema_version: 2
story_id: "8.7"
story:
  path: _bmad-output/implementation-artifacts/8-7-lịch-tháng-với-dải-màu-challenge.md
  normative_digest: sha256:a3b91c28d8e80d8f545201095fdfb2fee12d09bf9a24e6dbc60c984fd3292c45
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:df3775d1a7b11285ee713e716a96098766a5cdb1fb6f54dc7d2a3bdaeda9a68b
sprint_key: 8-7-lịch-tháng-với-dải-màu-challenge
lifecycle_snapshot: ready-for-dev
execution_status: ready-for-dev
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:a3b91c28d8e80d8f545201095fdfb2fee12d09bf9a24e6dbc60c984fd3292c45
  approved_at: 2027-01-01
readiness:
  status: READY
  story_normative_digest: sha256:a3b91c28d8e80d8f545201095fdfb2fee12d09bf9a24e6dbc60c984fd3292c45
  dependency_sprint_keys: [8-6-tìm-chuyển-xóa-và-giải-quyết-xung-đột-ghi-chú]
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
      paths: [frontend/src/assets/main.css, frontend/src/views/CalendarView.vue, frontend/src/views/__tests__/calendar.spec.ts, frontend/src/components/CalendarMonthGrid.vue, frontend/src/components/__tests__/CalendarMonthGrid.spec.ts, frontend/src/components/CalendarLegend.vue, frontend/src/components/__tests__/CalendarLegend.spec.ts, frontend/src/components/ChallengeDoneBadge.vue, frontend/src/components/__tests__/ChallengeDoneBadge.spec.ts, frontend/src/components/EventFormDialog.vue, frontend/src/components/__tests__/EventFormDialog.spec.ts, frontend/src/components/EventDeleteDialog.vue, frontend/src/components/__tests__/EventDeleteDialog.spec.ts, frontend/src/calendarLanes.ts, frontend/src/__tests__/calendarLanes.spec.ts, frontend/src/composables/useChallengeColours.ts, frontend/src/composables/useSideRead.ts, frontend/src/composables/useAccountDates.ts, frontend/src/__tests__/App.spec.ts, frontend/src/stores/__tests__/sync.spec.ts, frontend/src/router/__tests__/router.spec.ts, tests/e2e/account-time.spec.ts, tests/e2e/backup-export.spec.ts, tests/e2e/backup-preflight.spec.ts, tests/e2e/backup-restore.spec.ts, tests/e2e/calendar-done.spec.ts, tests/e2e/calendar-month.spec.ts, tests/e2e/challenge-archive-streak.spec.ts, tests/e2e/challenge-archive.spec.ts, tests/e2e/challenge-history.spec.ts, tests/e2e/challenge-progress.spec.ts, tests/e2e/challenge-streak.spec.ts, tests/e2e/challenge-target.spec.ts, tests/e2e/challenges.spec.ts, tests/e2e/content-conflict.spec.ts, tests/e2e/cross-device-sync.spec.ts, tests/e2e/design-screens.spec.ts, tests/e2e/done-conflict.spec.ts, tests/e2e/events.spec.ts, tests/e2e/foundation.spec.ts, tests/e2e/note-autosave.spec.ts, tests/e2e/note-conflict.spec.ts, tests/e2e/note-move-delete.spec.ts, tests/e2e/note-search.spec.ts, tests/e2e/notebooks.spec.ts, tests/e2e/quick-note.spec.ts, tests/e2e/responsive.spec.ts, tests/e2e/routing.spec.ts, tests/e2e/today-events.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - calendarLanes.spec.ts runs the table of T-1 and proves for every case that the lanes and +N of a day add up to the Done challenges of that day
      - CalendarMonthGrid.spec.ts and calendar.spec.ts prove the filter, the keys, the accessible names, the separate errors and the unchanged event flows
      - design-screens.spec.ts passes alone, and the Plan text names the pictures that were opened and compared with docs/ux/redesign/screens
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes
blockers: []
unresolved_questions: []
next_action:
  kind: start_story
  target: story
---

# Story 8.7 execution plan

One Lead slice. The calendar with more than four challenges was drawn after the approved mock-up. Its rule is in section 5.4 of the design reference and is part of what the owner approves with this Plan.

Read docs/ux/redesign/README.md and the pictures of this Story first. The scope lists all
e2e specs because a redraw moves selectors in many of them; only the lines that touch the
redrawn screens may change. Many files in the scope are optional new components.

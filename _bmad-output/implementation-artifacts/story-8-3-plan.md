---
schema_version: 2
story_id: "8.3"
story:
  path: _bmad-output/implementation-artifacts/8-3-danh-sách-và-form-challenge-theo-giao-diện-mới.md
  normative_digest: sha256:56823ec635fa117e857a83411e895a78e60669b50d1463c573a4bd473717bc93
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:f9651ed7a6146db7ae959e06953d4aca2a0ed7b8780ca7cdd37bcc1d31c5be81
sprint_key: 8-3-danh-sách-và-form-challenge-theo-giao-diện-mới
lifecycle_snapshot: ready-for-dev
execution_status: ready-for-dev
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:56823ec635fa117e857a83411e895a78e60669b50d1463c573a4bd473717bc93
  approved_at: 2027-01-01
readiness:
  status: READY
  story_normative_digest: sha256:56823ec635fa117e857a83411e895a78e60669b50d1463c573a4bd473717bc93
  dependency_sprint_keys: [8-2-hôm-nay-với-dải-ngày-liền-mạch]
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
      paths: [frontend/src/assets/main.css, frontend/src/views/ChallengesView.vue, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/views/__tests__/journal.spec.ts, frontend/src/views/__tests__/journal-draft-lifecycle.spec.ts, frontend/src/components/ChallengeList.vue, frontend/src/components/__tests__/ChallengeList.spec.ts, frontend/src/components/ChallengeForm.vue, frontend/src/components/__tests__/ChallengeForm.spec.ts, frontend/src/components/ChallengeMenu.vue, frontend/src/components/__tests__/ChallengeMenu.spec.ts, frontend/src/components/ChallengeTargetEditor.vue, frontend/src/components/__tests__/ChallengeTargetEditor.spec.ts, frontend/src/components/ChallengeArchiveDialog.vue, frontend/src/components/__tests__/ChallengeArchiveDialog.spec.ts, frontend/src/components/ContentConflictDialog.vue, frontend/src/components/__tests__/ContentConflictDialog.spec.ts, frontend/src/components/WeekRibbon.vue, frontend/src/components/__tests__/WeekRibbon.spec.ts, frontend/src/composables/useChallengeColours.ts, frontend/src/composables/useSideRead.ts, frontend/src/composables/useAccountDates.ts, frontend/src/__tests__/App.spec.ts, frontend/src/stores/__tests__/sync.spec.ts, frontend/src/router/__tests__/router.spec.ts, tests/e2e/account-time.spec.ts, tests/e2e/backup-export.spec.ts, tests/e2e/backup-preflight.spec.ts, tests/e2e/backup-restore.spec.ts, tests/e2e/calendar-done.spec.ts, tests/e2e/calendar-month.spec.ts, tests/e2e/challenge-archive-streak.spec.ts, tests/e2e/challenge-archive.spec.ts, tests/e2e/challenge-history.spec.ts, tests/e2e/challenge-progress.spec.ts, tests/e2e/challenge-streak.spec.ts, tests/e2e/challenge-target.spec.ts, tests/e2e/challenges.spec.ts, tests/e2e/content-conflict.spec.ts, tests/e2e/cross-device-sync.spec.ts, tests/e2e/design-screens.spec.ts, tests/e2e/done-conflict.spec.ts, tests/e2e/events.spec.ts, tests/e2e/foundation.spec.ts, tests/e2e/note-autosave.spec.ts, tests/e2e/note-conflict.spec.ts, tests/e2e/note-move-delete.spec.ts, tests/e2e/note-search.spec.ts, tests/e2e/notebooks.spec.ts, tests/e2e/quick-note.spec.ts, tests/e2e/responsive.spec.ts, tests/e2e/routing.spec.ts, tests/e2e/today-events.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - challenges.spec.ts proves the list states, the two screens of the phone with the focus, Back from a detail to the list that stays open after a refetch, and a direct link to a detail, and the unchanged create, edit, conflict and epoch flows
      - ChallengeTargetEditor.spec.ts and ChallengeArchiveDialog.spec.ts pass with the menu, including keyboard, Escape and the return of the focus
      - design-screens.spec.ts passes alone, and the Plan text names the pictures that were opened and compared with docs/ux/redesign/screens
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes
blockers: []
unresolved_questions: []
next_action:
  kind: start_story
  target: story
---

# Story 8.3 execution plan

One Lead slice. The outer half of the challenge page. Components may be taken out of ChallengesView.vue where it makes the redraw simpler, under the names in the scope; it is not required.

Read docs/ux/redesign/README.md and the pictures of this Story first. The scope lists all
e2e specs because a redraw moves selectors in many of them; only the lines that touch the
redrawn screens may change. Many files in the scope are optional new components.

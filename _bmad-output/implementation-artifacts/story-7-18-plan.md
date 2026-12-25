---
schema_version: 2
story_id: "7.18"
story:
  path: _bmad-output/implementation-artifacts/7-18-dọn-code-thừa-và-sửa-tài-liệu-lệch.md
  normative_digest: sha256:99861bee1db876c6de86a44316ec36ead7ca45eca589a33bccf14bdf323f4bae
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:00e71090a8d926e66514552d91ad6db8c03428565fa681d8ebdfd2754fdd538d
sprint_key: 7-18-dọn-code-thừa-và-sửa-tài-liệu-lệch
lifecycle_snapshot: ready-for-dev
execution_status: ready-for-dev
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:99861bee1db876c6de86a44316ec36ead7ca45eca589a33bccf14bdf323f4bae
  approved_at: 2026-12-25
readiness:
  status: READY
  story_normative_digest: sha256:99861bee1db876c6de86a44316ec36ead7ca45eca589a33bccf14bdf323f4bae
  dependency_sprint_keys: [7-17-danh-sách-ghi-chú-và-giao-diện-dễ-tiếp-cận]
current_slice: A
risk:
  level: MEDIUM
  flags: [time_invariant]
slices:
  - id: A
    status: pending
    task_refs: [T-1, T-2, T-3, T-4]
    depends_on: []
    executor: lead
    risk:
      level: MEDIUM
      flags: [time_invariant]
    scope:
      paths: [backend/app/Modules/Challenges/Domain/Progress/ProgressEngine.php, backend/tests/Unit/DailyStreakTest.php, backend/tests/Unit/WeeklyStreakTest.php, backend/tests/Unit/ProgressEngineTest.php, backend/tests/Unit/ArchiveFreezeTest.php, backend/tests/Unit/StreakAnchorTest.php, frontend/src/views/TodayView.vue, frontend/src/views/__tests__/today.spec.ts, frontend/src/views/FoundationView.vue, frontend/src/views/DeepLinkView.vue, frontend/src/views/PrivatePlaceholderView.vue, frontend/src/api/http.ts, frontend/src/api/__tests__/http.spec.ts, frontend/src/api/challenges.ts, frontend/src/api/__tests__/challenges.spec.ts, docs/ux/ux-spec.md, docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - DailyStreakTest and WeeklyStreakTest pass through streaks with their present expected values, and a new case compares the grouped and the old evaluation over five years of generated days before the old one is removed
      - today.spec.ts proves two mounts and unmounts leave one registered reset
      - a recorded search proves the removed files and functions have no use, and npm run build in frontend passes
      - a recorded check proves every link from the Story files to the two documents still resolves
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including foundation.spec.ts and routing.spec.ts
blockers: []
unresolved_questions: []
next_action:
  kind: start_story
  target: story
---

# Story 7.18 execution plan

One Lead slice, the last part of package P14 of the audit fix plan plus the document part
of P13. It changes nothing that the owner can see and can be left out.

This is the last Story of epics.md. Do not append Stories before it is finalized, because
its section digest runs to the end of the file.

---
schema_version: 2
story_id: "5.2"
story:
  path: _bmad-output/implementation-artifacts/5-2-xem-lịch-tháng-và-danh-sách-ngày.md
  normative_digest: sha256:121eafaf3af1c46ce8472d0b9ccaf2c9c0b05af14f6cb1258bcb90e855b27dd5
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:0f6b599cc179f9ac159a1870bd1c35993099b3a6500c1230eb9a388d0dcbd634
sprint_key: 5-2-xem-lịch-tháng-và-danh-sách-ngày
lifecycle_snapshot: in-progress
execution_status: in-progress
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:121eafaf3af1c46ce8472d0b9ccaf2c9c0b05af14f6cb1258bcb90e855b27dd5
  approved_at: 2026-11-28
readiness:
  status: READY
  story_normative_digest: sha256:121eafaf3af1c46ce8472d0b9ccaf2c9c0b05af14f6cb1258bcb90e855b27dd5
  dependency_sprint_keys: [5-1-tạo-và-quản-lý-event-có-giờ]
current_slice: A
risk:
  level: MEDIUM
  flags: []
slices:
  - id: A
    status: checkpointed
    task_refs: [T-1, T-2, T-3, T-4]
    depends_on: []
    executor: claude
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/CalendarMonthGrid.vue, frontend/src/components/__tests__/CalendarMonthGrid.spec.ts, frontend/src/views/CalendarView.vue, frontend/src/views/__tests__/calendar.spec.ts, tests/e2e/calendar-month.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/CalendarMonthGrid.spec.ts src/views/__tests__/calendar.spec.ts src/components/__tests__/EventFormDialog.spec.ts in frontend
      - CalendarMonthGrid.spec.ts proves six Monday-first weeks around the shown month, one day-range request for exactly those 42 days, the event count per day taken only from the server's account-local dates (an event crossing midnight counted on both days, an event ending exactly at midnight not counted on the next day), one focusable day, arrow keys by day and week, Home and End within the week, Page Up and Page Down by month, Enter, Space and click selecting a day, and visible "Hôm nay" and "Đã chọn" labels with accessible names on the right cells
      - calendar.spec.ts proves selecting a day loads it in the day panel, the selected date is in the /calendar query and a link with ?date= opens that day, back and forward return to the previous day, previous, next and "Hôm nay" move the month with account-today taken from the account context and not the device date, an invalid date in the query falls back to account-today, a viewport change keeps the day panel and an open event form mounted with their input, and the Story 5.1 day panel, form and delete behaviour still pass
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including calendar-month.spec.ts (an event crossing midnight appears on both days and an event ending at midnight not on the next day, keyboard selection opens the day list, touch selection on a narrow viewport with the day panel stacked below, today and selected labels, back and forward between selected days) and the existing events.spec.ts
    baseline_commit: 1ffa5986ba06afd4b6e919fca85f8db1d9d84401
    checkpoint_commit: 05d3da28434b59b47bcf7bec8d4846f3617f7cf8
    subject_digest: sha256:92c292e089fb3aeb4d5f7f0cc9e3ef0b2d2097edd5dda0ed5564d68abae3f6ff
    changed_paths_sha256: sha256:6f32d141302da51ae5cda1652d0f75c473c0645dcaea038da70dbfd00a358273
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-5-2/A-implementation.json
        digest: sha256:b3f1eab5dcf6ceabab5faeca03b6e77bacad89b7705b57e61ad7afc13942a844
blockers: []
unresolved_questions: []
next_action:
  kind: verify_slice
  target: A
---

# Story 5.2 execution plan

Slice A (Claude worker) adds the month grid next to the Story 5.1 day panel: six
Monday-first weeks loaded with one day-range request, an event count per day
taken from the server's account-local dates, keyboard and touch selection with
text labels for today and the selected day, month navigation, the selected
date in the /calendar query, and side-by-side or stacked layout. It changes no
backend, contract or client code. Slice A is MEDIUM with a Claude worker executor, so it
takes the independent Lead review path.

Lead decisions confirmed by the owner with planning approval on 2026-11-28: a day cell
shows the number of events as text ("2 sự kiện") and the full list stays in
the day panel, so cells stay readable on a phone and leave room for the Story
5.3 Done icons; the selected date lives in the /calendar query for links and
back and forward; the grid always shows six weeks so its height does not jump
between months.

Every path in the slice scope is anchored by the calendar-view recipe; anchors
of files that do not exist yet use the empty-blob placeholder, so the slice
must create every listed path. A path that turns out to be unnecessary is a
Plan maintenance, not an omission.

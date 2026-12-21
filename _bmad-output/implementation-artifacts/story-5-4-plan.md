---
schema_version: 2
story_id: "5.4"
story:
  path: _bmad-output/implementation-artifacts/5-4-xem-event-trong-hôm-nay.md
  normative_digest: sha256:e541be8f07d17849f4857aa1b2571bcf8ea40fd8d6125157d1816c7aca3b6677
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:0878cf1dfffb65a2c953bfb0758c7c85d3e46d1106e6fa8fcafee66fcc9638c0
sprint_key: 5-4-xem-event-trong-hôm-nay
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:e541be8f07d17849f4857aa1b2571bcf8ea40fd8d6125157d1816c7aca3b6677
  approved_at: 2026-11-28
readiness:
  status: READY
  story_normative_digest: sha256:e541be8f07d17849f4857aa1b2571bcf8ea40fd8d6125157d1816c7aca3b6677
  dependency_sprint_keys: [5-1-tạo-và-quản-lý-event-có-giờ]
current_slice: A
risk:
  level: MEDIUM
  flags: []
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3]
    depends_on: []
    executor: claude
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/TodayEvents.vue, frontend/src/components/__tests__/TodayEvents.spec.ts, frontend/src/views/TodayView.vue, frontend/src/views/__tests__/today.spec.ts, frontend/src/views/CalendarView.vue, frontend/src/views/__tests__/calendar.spec.ts, tests/e2e/today-events.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/TodayEvents.spec.ts src/views/__tests__/today.spec.ts src/views/__tests__/account-time.spec.ts src/views/__tests__/calendar.spec.ts in frontend
      - TodayEvents.spec.ts proves the section requests the day from account-today to the next day using the account context date and not the device date, lists events in starts_at order with account-local times, labels an event that started on an earlier day or ends on a later day with that date, shows "Không có sự kiện hôm nay" only after a successful empty load, shows retry on a load error, and links to the Calendar day
      - today.spec.ts proves the events section sits after the challenge list in reading order, the challenge list, Done and journal behaviour are unchanged, a successful event mutation invalidating the ["events"] prefix refreshes the section, and an account revision change refetches it
      - calendar.spec.ts proves Calendar and Today use queries under the same ["events"] key prefix and an event created, edited or deleted in Calendar is reflected when Today is shown
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including today-events.spec.ts (an event crossing midnight appears on Today on both account days, a browser context with a device timezone different from the account timezone shows the account-day membership, an event created, edited and deleted in Calendar is reflected on Today without a reload)
    baseline_commit: 084766a89d56976bece5e3effbe9bf3a70138f9e
    checkpoint_commit: 4130cfcd46d0b16a7daed12dc100cd39ee46a523
    subject_digest: sha256:8211631a2ffa035b948b31f10e2afe9b214abc259d98c5ebd0c38e5931731db5
    changed_paths_sha256: sha256:06362429932be0ac9bacea3cfedf46a119a4b06d3bf2493c38bdcd73523fbd37
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-5-4/A-implementation.json
        digest: sha256:4facf6cb8774668502036d9aabac7bdbc55874a56df4f94d29fc069e4555ad29
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-5-4/A-verification.json
        digest: sha256:d80cf0624fa0cb6b6eec432568a7fd120611f4417363191ec8b4e7f4b3f4539a
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-5-4/A-review.json
        digest: sha256:e845f782d3698d2c26279bc5128c48b39afb57d4b40b34a1ea510feb664f4043
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the Claude worker-authored MEDIUM slice, 6 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 4130cfcd46d0b16a7daed12dc100cd39ee46a523
      risk_context_digest: sha256:4b4419c42dd10eae898e250b40debc96c02fdbc1a2b4a5f18002d15aed628385
      reviewer:
        type: lead
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-5-4/finalization.json
  receipt_digest: sha256:535e8668c819722d6dc2182cd1a21edeaf6e9e6d11e46ea14cea77a7c8d6c86d
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:77fc486d2a69c81d4ad62c5309319181b43445d61ad7a266e5819faebc5c2f0b
  implementation_commit_set_digest: sha256:7980246fdbf0226ec8fe403527871f52ee64b7be9a38e9d678eb2be94a6f76a0
  final_scoped_tree_digest: sha256:3948c417c248a1fdd54c4f7a370e8508b723456711b9eb16275c349fafe070db
  prepared_from_head: 56a9040515553a1dca0a26d56c663ac2461fb36b
human_approval:
  schema_version: 1
  story_id: "5.4"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-21T12:23:25.715Z"
  story_normative_digest: "sha256:e541be8f07d17849f4857aa1b2571bcf8ea40fd8d6125157d1816c7aca3b6677"
  finalization_receipt_digest: "sha256:535e8668c819722d6dc2182cd1a21edeaf6e9e6d11e46ea14cea77a7c8d6c86d"
  done_gate_summary_digest: "sha256:80350b10fab5e10a68b07df1219d2d8827edc8638b2945c094036400efd93b10"
  scope_paths_digest: "sha256:77fc486d2a69c81d4ad62c5309319181b43445d61ad7a266e5819faebc5c2f0b"
  implementation_commit_set_digest: "sha256:7980246fdbf0226ec8fe403527871f52ee64b7be9a38e9d678eb2be94a6f76a0"
  final_scope_digest: "sha256:3948c417c248a1fdd54c4f7a370e8508b723456711b9eb16275c349fafe070db"
  final_scoped_tree_digest: "sha256:3948c417c248a1fdd54c4f7a370e8508b723456711b9eb16275c349fafe070db"
  approved_review_head: "4bf22f9b56c4519633a283d35ee6ea7d9c5f7bf8"
  approved_commit: "4bf22f9b56c4519633a283d35ee6ea7d9c5f7bf8"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 5.4 execution plan

Slice A (Claude worker) adds the "Sự kiện hôm nay" section to Today on top of the Story
5.1 day-range query and typed client: account-today from the account context,
events in time order with labels for events crossing from or into another day,
empty, error and link states, and the shared ["events"] query prefix that every
event mutation invalidates so Today and Calendar converge. It changes no
backend, contract or client code. Slice A is MEDIUM with a Claude worker executor, so it
takes the independent Lead review path.

Lead decisions confirmed by the owner with planning approval on 2026-11-28: Today only
shows events and links to the Calendar day for creating or editing; the
section sits beside the challenge list when wide and below it when narrow,
always after it in reading order so challenges stay first.

Sequencing: slice A edits frontend/src/views/TodayView.vue and today.spec.ts,
which Story 2.4 slice A also edits, so this Story starts after Story 2.4 is
integrated.

Every path in the slice scope is anchored by the today-view or calendar-view
recipe; anchors of files that do not exist yet use the empty-blob placeholder,
so the slice must create every listed path. A path that turns out to be
unnecessary is a Plan maintenance, not an omission.

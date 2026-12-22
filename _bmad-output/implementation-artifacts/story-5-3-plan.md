---
schema_version: 2
story_id: "5.3"
story:
  path: _bmad-output/implementation-artifacts/5-3-hiển-thị-challenge-done-trên-lịch.md
  normative_digest: sha256:7ee01d1834d915b0412344d02f3141d6d4e099c74d2beb80b65f55d7b148ee70
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:6702ae64c648f8caceba6beb62e89723c2aa0c90de1ab4fb17c1b584e82378b8
sprint_key: 5-3-hiển-thị-challenge-done-trên-lịch
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:7ee01d1834d915b0412344d02f3141d6d4e099c74d2beb80b65f55d7b148ee70
  approved_at: 2026-12-21
readiness:
  status: READY
  story_normative_digest: sha256:7ee01d1834d915b0412344d02f3141d6d4e099c74d2beb80b65f55d7b148ee70
  dependency_sprint_keys: [3-6-tính-lại-và-chốt-streak-khi-archive, 5-2-xem-lịch-tháng-và-danh-sách-ngày]
current_slice: B
risk:
  level: HIGH
  flags: [public_contract, time_invariant]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [public_contract, time_invariant]
    scope:
      paths: [backend/app/Modules/Challenges/Application/UseCases/GetCompletionsInRangeQuery.php, backend/app/Http/Controllers/ChallengeCompletionRangeController.php, backend/routes/api.php, contracts/openapi.yaml, backend/tests/Feature/CompletionRangeQueryTest.php, backend/tests/Feature/CompletionRangeApiTest.php, backend/tests/Contract/CompletionRangeContractTest.php, frontend/src/api/schema.generated.ts, frontend/src/api/challenges.ts, frontend/src/api/__tests__/challenges.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:validate and npm run contract:check in frontend
      - npm run type-check, npm run lint and npm run test:unit -- --run src/api/__tests__/challenges.spec.ts in frontend
      - CompletionRangeQueryTest proves the span uses the account timezone and not the server or device timezone, from is inclusive and to exclusive, a Done record and a backfilled Done record appear on their account-local date, a record with is_done false and a day without a record do not, an undo removes the record from the next read, an archived challenge's Done days up to its archive date still appear, events never appear, the order is local_date then challenge name then challenge_id, and another owner's records never appear
      - CompletionRangeApiTest and CompletionRangeContractTest cover guest 401, a span over 42 days, to not after from and malformed dates as field problems, an empty span result, and every success and problem response against the OpenAPI schemas
      - challenges.spec.ts proves the client sends from and to, parses the items, uses a query key under the ["challenges"] prefix, and surfaces a field problem
    baseline_commit: 62338ec611a9eaa61ed90e8f1f57fbb57947d3e2
    checkpoint_commit: f9cfd31955d883ca32b19460ee3521790d16f557
    subject_digest: sha256:9f80deacc4ab6ff5b031020d47d6a2f1933ec74072bd1096ebcba4b7157acce3
    changed_paths_sha256: sha256:0d0542a4097ac165a9ea8223f198a80a42e3aea3ed74628a6d08395ac02a4856
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-5-3/A-implementation.json
        digest: sha256:5462b8bab0c4873bbdcd63277cfc626729164a51d12ac9de589eafc52773850b
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-5-3/A-verification.json
        digest: sha256:dcd514fe5df7800755225dec43d49a174b33672d8f9b4bbb82594e0d38f18a06
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-5-3/A-review.json
        digest: sha256:485ba8e00f90d7b135d4c069f62af4f585b2f6332c3cb5eb16708403cf0449db
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 10 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: f9cfd31955d883ca32b19460ee3521790d16f557
      risk_context_digest: sha256:501d849e2ddf202990d2051d9bcb3cfe4d987a04def96be6440924a726b51813
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
  - id: B
    status: reviewed
    task_refs: [T-3, T-4]
    depends_on: [A]
    executor: claude
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/ChallengeDoneBadge.vue, frontend/src/components/__tests__/ChallengeDoneBadge.spec.ts, frontend/src/components/CalendarMonthGrid.vue, frontend/src/components/__tests__/CalendarMonthGrid.spec.ts, frontend/src/views/CalendarView.vue, frontend/src/views/__tests__/calendar.spec.ts, tests/e2e/calendar-done.spec.ts, tests/e2e/calendar-month.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/ChallengeDoneBadge.spec.ts src/components/__tests__/CalendarMonthGrid.spec.ts src/views/__tests__/calendar.spec.ts in frontend
      - ChallengeDoneBadge.spec.ts proves the badge shows the upper-case first letter of the trimmed challenge name, the same challenge ID always gets the same colour from a fixed palette, the name is shown on hover, and the badge itself is not focusable and not the only carrier of the name
      - CalendarMonthGrid.spec.ts proves one completions request for exactly the 42 days shown next to the events request, up to 3 badges at 640 px or wider and 2 below with "+N" equal to the hidden count, badges plus N equal to the day's Done challenges, no badge for a day without Done records, the focused cell shows the Done names, the cell's accessible name states the Done challenges, the cell stays the only focusable element, and the Story 5.2 keyboard, selection and event count behaviour still pass
      - calendar.spec.ts proves the day panel "Challenge đã Done" section lists every Done challenge of the selected day with badge and full name, says when none is Done, selecting a cell with +N by click, Enter or touch shows the full list, and a ["challenges"] invalidation (completion ACK or revision change) updates the badges, +N and the list
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including calendar-done.spec.ts (Done today shows a badge with the name on hover, a backfilled day shows a badge, undo removes it, four Done challenges on one day show 2 badges and "+2" on a narrow viewport and 3 and "+1" on a laptop with the full list in the day panel, an ended event and an undone challenge show no badge, an archived challenge keeps its Done days) and the existing calendar-month.spec.ts and events.spec.ts
    baseline_commit: 235c74d6904e60204194d60729db152f3945fe14
    checkpoint_commit: 910efd7bd61da46d219e22ff43dd4ac62c01f48f
    subject_digest: sha256:9f80deacc4ab6ff5b031020d47d6a2f1933ec74072bd1096ebcba4b7157acce3
    changed_paths_sha256: sha256:2f12a8df1f5148e50af8c7f1205e66f9f327a861767bc8a215ed361acec96126
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-5-3/B-implementation.json
        digest: sha256:e58422e2fb9f99ec7baed667e2fd0ad1819e2e7967945c28b9a9f5de4bd6ce4c
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-5-3/B-verification.json
        digest: sha256:85bbe86d2433ae46f234b0dffdaf9d0471b1c4699521892df2ac38703c461597
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-5-3/B-review.json
        digest: sha256:4332ae0be16ee5a5ffb43aecf9f96272050d007c9129b3697aa3905da0f8fcf4
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the Claude worker-authored MEDIUM slice, 7 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 910efd7bd61da46d219e22ff43dd4ac62c01f48f
      risk_context_digest: sha256:501d849e2ddf202990d2051d9bcb3cfe4d987a04def96be6440924a726b51813
      reviewer:
        type: lead
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-5-3/finalization.json
  receipt_digest: sha256:8b7b0ac99ba1e5e4589a8cbb594fff398e61e2f4dc18eaefdaa444d843b0f096
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:a3f5d99845d8caeb9ed430e18b1c02aa00795ed35c4fcbfb7a712955f4603ba7
  implementation_commit_set_digest: sha256:2d1ec37a1fdb9ff863e44522dc7ba849118bc3ad0f07a447ed00e1be485e7cc2
  final_scoped_tree_digest: sha256:b690f92210573e9bd7555d84adb179d18962c87b9bc8850a0e2710e8ab564159
  prepared_from_head: ed4e8b4a812e66cb4ba60e7a266430819ab1234b
human_approval:
  schema_version: 1
  story_id: "5.3"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-22T14:40:53.300Z"
  story_normative_digest: "sha256:7ee01d1834d915b0412344d02f3141d6d4e099c74d2beb80b65f55d7b148ee70"
  finalization_receipt_digest: "sha256:8b7b0ac99ba1e5e4589a8cbb594fff398e61e2f4dc18eaefdaa444d843b0f096"
  done_gate_summary_digest: "sha256:b99b7fffc833e3524ebc80ab0489d23a8bc66c0ffcb04e8b56c7572d03082e7f"
  scope_paths_digest: "sha256:a3f5d99845d8caeb9ed430e18b1c02aa00795ed35c4fcbfb7a712955f4603ba7"
  implementation_commit_set_digest: "sha256:2d1ec37a1fdb9ff863e44522dc7ba849118bc3ad0f07a447ed00e1be485e7cc2"
  final_scope_digest: "sha256:b690f92210573e9bd7555d84adb179d18962c87b9bc8850a0e2710e8ab564159"
  final_scoped_tree_digest: "sha256:b690f92210573e9bd7555d84adb179d18962c87b9bc8850a0e2710e8ab564159"
  approved_review_head: "11a77252a937d91c6985a9e0275ca4a1f3373a2d"
  approved_commit: "11a77252a937d91c6985a9e0275ca4a1f3373a2d"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 5.3 execution plan

Slice A (Lead) adds the read side the calendar needs: an owner-scoped
Challenges query for the Done records of an account-local date span (at most
42 days, the month grid's six weeks), GET /v1/challenge-completions with the
OpenAPI contract, regenerated types and a typed client whose query key sits
under the ["challenges"] prefix. Revision polling and the completion ACK
already refetch that prefix, so backfill, undo and conflict choices reach the
calendar with no sync change. Slice A is HIGH (public contract, time
invariant), so it takes the AI or owner review path.

Slice B (Claude worker) shows the Done records in the Calendar view: letter
badges and "+N" in each month cell, names on hover and focus, and a "Challenge
đã Done" section in the day panel that is the full accessible list. It changes
no backend, contract or client code. Slice B is MEDIUM with a Claude worker
executor, so it takes the independent Lead review path.

Lead decisions confirmed by the owner with planning approval on 2026-12-21:
the "icon" is a badge with the challenge's first letter on a colour fixed by
its ID, because challenges have no icon field and choosing one would be new
product scope; a cell shows up to 3 badges at 640 px or wider and 2 below,
then "+N"; the day cell stays the only interactive element of a cell (the Story
5.2 grid keeps one focusable day), so a tap, click or Enter on a cell, its
badges or its "+N" selects the day and the day panel lists every Done
challenge with its full name, which is the equivalent list UX §11 asks for on
touch; an archived challenge keeps its Done days on the calendar because they
are recorded history.

Sequencing: slice A edits contracts/openapi.yaml, backend/routes/api.php and
frontend/src/api/schema.generated.ts, which Epic 6 Stories also edit, so 5.3
runs before 6.1 in the chain.

No feature map is added: the slices are verified by the obligations above, and
any changed path outside a recipe is disclosed at finalization as before.

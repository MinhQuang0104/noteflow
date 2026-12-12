---
schema_version: 2
story_id: "3.3"
story:
  path: _bmad-output/implementation-artifacts/3-3-tính-streak-theo-tuần-cho-target-1-6-7.md
  normative_digest: sha256:f7d96ed98d00d2487e92e0176d765087e772d77f8064cc36a2d51a310670439b
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:d91c96cda1bea8abf5588ca9e2c8403d2bf41d5dfe461078eaf25d44a7368050
sprint_key: 3-3-tính-streak-theo-tuần-cho-target-1-6-7
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:f7d96ed98d00d2487e92e0176d765087e772d77f8064cc36a2d51a310670439b
  approved_at: 2026-11-28
readiness:
  status: READY
  story_normative_digest: sha256:f7d96ed98d00d2487e92e0176d765087e772d77f8064cc36a2d51a310670439b
  dependency_sprint_keys: [3-2-áp-dụng-tuần-khởi-động]
current_slice: B
risk:
  level: HIGH
  flags: [time_invariant, public_contract]
slices:
  - id: A
    status: reviewed
    baseline_commit: 60149cfa5d0031e784da5302bac65261e17eff87
    checkpoint_commit: 09062ae21fd4ee5f0c09a2ee87c6b5a9cad3bbe8
    subject_digest: sha256:fef523067da1ac6b7ec2d2dae5ec9b844062547082c72947364274fc399d1f1a
    changed_paths_sha256: sha256:7d3d08974b16ddb5cf657c0441be3a58b84affcb1ef983ce274e558cfa5a1aea
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-3-3/A-implementation.json
        digest: sha256:ffe0a5b56a030c7bbb97b5e3834a62a5435f4c16250c23266ce942720d67e4c3
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-3-3/A-verification.json
        digest: sha256:38c73130eef39ad3ea27eaff7bd5748a19f0aba97f631b0b0d0278530ac9dd43
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-3-3/A-review.json
        digest: sha256:2ca7698d21cb609196132b28a3ad9534de3552952c4343dee9de83890f6f636d
    task_refs: [T-1, T-2]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [time_invariant, public_contract]
    scope:
      paths: [backend/app/Modules/Challenges/Domain/Progress/WeeklyStreak.php, backend/app/Modules/Challenges/Domain/Progress/ProgressEngine.php, backend/app/Modules/Challenges/Application/UseCases/GetChallengeProgressSummaryQuery.php, contracts/openapi.yaml, backend/tests/Unit/WeeklyStreakTest.php, backend/tests/Unit/ProgressEngineTest.php, backend/tests/Feature/ChallengeProgressSummaryTest.php, backend/tests/Feature/ChallengeProgressSummaryApiTest.php, backend/tests/Contract/ChallengeContractTest.php, frontend/src/api/schema.generated.ts, frontend/src/api/challenges.ts, frontend/src/api/__tests__/challenges.spec.ts, frontend/src/components/__tests__/ChallengeProgressSummary.spec.ts, frontend/src/views/__tests__/challenges.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:validate and npm run contract:check in frontend
      - npm run type-check, npm run lint and npm run test:unit -- --run src/api/__tests__/challenges.spec.ts in frontend
      - WeeklyStreakTest proves consecutive met weeks add one week each, extra Done days in a week add nothing, the current week adds once met, the current week below target and not ended does not break the streak, an ended week below target resets the current streak to zero, weeks before counting_from neither add nor break, and the longest streak is kept across a break
      - ChallengeProgressSummaryTest proves streak_unit week, current_streak and longest_streak for a 1–6/7 challenge from the server account-today, and that a backfill or undo in an earlier week changes them on the next read
      - ChallengeProgressSummaryApiTest and ChallengeContractTest cover the streak fields against the OpenAPI schemas
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "owner exact-scope review of the Lead-authored HIGH slice, 14 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 09062ae21fd4ee5f0c09a2ee87c6b5a9cad3bbe8
      risk_context_digest: sha256:e89dcd43008dd0b1a8b95397f94e414688869049baab1512d13d93f1d9e3c993
      reviewer:
        type: human
        vendor: null
        independent: false
  - id: B
    status: reviewed
    baseline_commit: e5b8d233ed1ced481330bd956fced85e86a18ca4
    checkpoint_commit: f788ce8d3940ac3f55bf37df5015a14f93efc29a
    subject_digest: sha256:fef523067da1ac6b7ec2d2dae5ec9b844062547082c72947364274fc399d1f1a
    changed_paths_sha256: sha256:90c507ddc3dba1ad2376f7ee1dbf606e8f68c566c42a0008380fc56c935d1325
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-3-3/B-implementation.json
        digest: sha256:9b14bfecdd32933cce68043f6482ccb2a34d103bd6db2a8cff6074effe280e74
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-3-3/B-verification.json
        digest: sha256:764cf97c2b76be4f821133c3c5645336b1d9424820c7fb95a27884c9176cbb29
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-3-3/B-review.json
        digest: sha256:0a2d077cf9462fad3d60f1ca49f8cd99ef25e279dfc530ff9eed079ddc94c09b
    task_refs: [T-3]
    depends_on: [A]
    executor: claude
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/ChallengeProgressSummary.vue, frontend/src/components/__tests__/ChallengeProgressSummary.spec.ts, frontend/src/views/__tests__/challenges.spec.ts, tests/e2e/challenge-streak.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/ChallengeProgressSummary.spec.ts src/views/__tests__/challenges.spec.ts in frontend
      - ChallengeProgressSummary.spec.ts proves "Chuỗi hiện tại: N tuần" and "Kỷ lục: N tuần" with their accessible names, kept apart from "x/y ngày tuần này", and refetched after Done, backfill or undo
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including challenge-streak.spec.ts (seeded met weeks show the weekly streak and record; backfilling a missing day in an ended week restores the streak; the current week below target keeps it) and the existing challenge e2e
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the Claude-worker-authored MEDIUM slice, 4 changed paths; full e2e after the checkpoint 91 passed, 5 skipped"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: f788ce8d3940ac3f55bf37df5015a14f93efc29a
      risk_context_digest: sha256:e89dcd43008dd0b1a8b95397f94e414688869049baab1512d13d93f1d9e3c993
      reviewer:
        type: lead
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-3-3/finalization.json
  receipt_digest: sha256:cf466b344e941b498a46356730f8fcb629ea7dd7817ad314d75d74fce634ee35
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:2de495435bf5dc2a1936051ebe1951649cde39055673afd1bc1ed2ff4f0c35c6
  implementation_commit_set_digest: sha256:e26aef0892378263a6abe337007a4ac9b87897b2019274fd8cbfec3c9b6c260a
  final_scoped_tree_digest: sha256:e7eff13cd82cbd5fea11946d0a79ff862764e1b0b5f0348705d931c4a20403ab
  prepared_from_head: dc4148846b888097ba9577fa8c752318e327e1aa
human_approval:
  schema_version: 1
  story_id: "3.3"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-12T04:40:56.833Z"
  story_normative_digest: "sha256:f7d96ed98d00d2487e92e0176d765087e772d77f8064cc36a2d51a310670439b"
  finalization_receipt_digest: "sha256:cf466b344e941b498a46356730f8fcb629ea7dd7817ad314d75d74fce634ee35"
  done_gate_summary_digest: "sha256:fdad18118d06ded9c83fd0b2bf5e50bbb16e101a890ab936fe827f90ad1d56ea"
  scope_paths_digest: "sha256:2de495435bf5dc2a1936051ebe1951649cde39055673afd1bc1ed2ff4f0c35c6"
  implementation_commit_set_digest: "sha256:e26aef0892378263a6abe337007a4ac9b87897b2019274fd8cbfec3c9b6c260a"
  final_scope_digest: "sha256:e7eff13cd82cbd5fea11946d0a79ff862764e1b0b5f0348705d931c4a20403ab"
  final_scoped_tree_digest: "sha256:e7eff13cd82cbd5fea11946d0a79ff862764e1b0b5f0348705d931c4a20403ab"
  approved_review_head: "43625b8703e49f2548ca07aa33360011505e177b"
  approved_commit: "43625b8703e49f2548ca07aa33360011505e177b"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
autopilot:
  schema_version: 1
  authorized_at: "2026-12-12T03:43:33.610Z"
  authorized_plan_digest: sha256:93ca89824cecbf7bb4243de2e298d90bf92a2767fdae88f19ff7694a9708c4f6
  authorized_head: 02b304165362615775fb0853a4b5a838cc809c91
  budgets:
    max_slices: 2
    max_rework_per_slice: 3
    max_minutes_per_slice: 120
  lead_vendor: claude
  revoked: false
---

# Story 3.3 execution plan

Slice A (Lead) adds the weekly streak for 1–6/7 targets to the progress engine
and the current and longest streak with the week unit to the progress summary.
Slice A is HIGH, so its review stops for the owner.

Slice B (Claude worker) shows the weekly streak and record in the challenge
detail summary. Slice B is MEDIUM with a Claude worker executor
(claude-sonnet-5-5, effort medium), so it takes the independent Lead review
path.

Lead decisions confirmed by the owner with planning approval on 2026-11-28: the current
week adds to the streak as soon as it is met; streaks are recalculated on
every read with no stored counter; Story 3.4 runs after this Story because
both extend the same engine and summary.

Sequencing: Epic 3 runs in the order 3.1, 3.2, 3.3, 3.4, 3.5, 3.6 after Story
2.5; slice A edits contracts/openapi.yaml and schema.generated.ts, which other
Stories also edit, so each Story starts from a main where the running Story is
integrated.

Every path in each slice scope is anchored by the challenges-backend,
challenges-client or challenge-history-view recipe; anchors of files that do
not exist yet use the empty-blob placeholder, so the slice must create every
listed path. A path that turns out to be unnecessary is a Plan maintenance,
not an omission. Slice A paths are never anchored in the slice B map, except
the two frontend specs below.

Plan maintenance 2026-12-12 (owner-approved): slice B moves from `agy` to
`claude` because the Antigravity subscription ended (PR #26). Slice A also
lists ChallengeProgressSummary.spec.ts and views/__tests__/challenges.spec.ts:
they mock the progress summary with the Story 3.2 shape, frontend type-check
includes test files, so the required streak fields would fail slice A's
type-check. Slice A only completes those mocks; slice B still owns the UI
assertions in them.

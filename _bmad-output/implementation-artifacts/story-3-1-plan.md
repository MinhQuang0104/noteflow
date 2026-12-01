---
schema_version: 2
story_id: "3.1"
story:
  path: _bmad-output/implementation-artifacts/3-1-xem-tiến-độ-tuần-và-lịch-sử-theo-target.md
  normative_digest: sha256:7718c877f2aa84305de0b125cf909556cda34fcd244a68dffacbd0a7e6df4287
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:fae1cc15a2508e6820a6d736da1776103bc8036f43092ceb51de5426d538dd61
sprint_key: 3-1-xem-tiến-độ-tuần-và-lịch-sử-theo-target
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:7718c877f2aa84305de0b125cf909556cda34fcd244a68dffacbd0a7e6df4287
  approved_at: 2026-11-28
readiness:
  status: READY
  story_normative_digest: sha256:7718c877f2aa84305de0b125cf909556cda34fcd244a68dffacbd0a7e6df4287
  dependency_sprint_keys: [2-4-ghi-bù-và-sửa-lần-done-sai, 2-5-lưu-trữ-challenge]
current_slice: B
risk:
  level: HIGH
  flags: [time_invariant, public_contract, shared_boundary]
slices:
  - id: A
    status: reviewed
    baseline_commit: 9c09aca3d1216497c71ec8ed87e20d6b907eb41a
    checkpoint_commit: f524422e72db5671f5e6ecf5883efef1ea3fb5de
    subject_digest: sha256:e7b2bc32ebbfe54d3f53b4434507884d61db7ce2131be7451baee5072bd3b7e4
    changed_paths_sha256: sha256:fb748a626afad5427ad127fabcf93185240604ebcde93512e45b2d8aebd4cf31
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-3-1/A-implementation.json
        digest: sha256:1ef0ffdb800bd6bb1df022ae5cc6edceac81254547951322498717d27580f177
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-3-1/A-verification.json
        digest: sha256:c6c7bac9cfad099ee830602344a7e0a32a1f2da21a3e8659d5d31c3f34bc3f11
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-3-1/A-review.json
        digest: sha256:a81b2bd56a2478af63fb56b94c3e5a1e6931b63df759895fc4862d72c8d37470
    task_refs: [T-1, T-2, T-3]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [time_invariant, public_contract, shared_boundary]
    scope:
      paths: [backend/app/Modules/Challenges/Domain/Progress/TargetTimeline.php, backend/app/Modules/Challenges/Domain/Progress/WeekEvaluation.php, backend/app/Modules/Challenges/Domain/Progress/ProgressEngine.php, backend/app/Modules/Challenges/Application/UseCases/GetCurrentWeekProgressQuery.php, backend/app/Modules/Challenges/Application/UseCases/GetChallengeWeekDaysQuery.php, backend/app/Http/Controllers/ChallengeWeekDaysController.php, contracts/openapi.yaml, backend/tests/Unit/TargetTimelineTest.php, backend/tests/Unit/ProgressEngineTest.php, backend/tests/Feature/ChallengeWeekProgressTest.php, backend/tests/Feature/ChallengeWeekDaysTest.php, backend/tests/Feature/ChallengeWeekDaysApiTest.php, backend/tests/Contract/ChallengeContractTest.php, frontend/src/api/schema.generated.ts, frontend/src/api/challenges.ts, frontend/src/api/__tests__/challenges.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:validate and npm run contract:check in frontend
      - npm run type-check, npm run lint and npm run test:unit -- --run src/api/__tests__/challenges.spec.ts src/views/__tests__/today.spec.ts in frontend
      - TargetTimelineTest proves the target in effect for a week is the latest period effective on or before that week's Monday, the initial period applies from the start date, and a period effective next Monday does not apply to the current week
      - ProgressEngineTest proves a 3/7 challenge with 2 to 7 Done days in a week returns 2/3 to 7/3, days before the start date, after account-today and after archived_on do not count, a week not ended and below target is in_progress, a week reaching its target is met even before it ends, an ended week below target is not_met, and each week uses its own target when periods change
      - ChallengeWeekProgressTest and ChallengeWeekDaysTest prove Today, the challenge list and the week day history return the same done_days and target_days for the same week through the engine, an older week with an earlier target is evaluated with it, and the week day history carries the evaluation
      - ChallengeWeekDaysApiTest and ChallengeContractTest cover the evaluation in every week day history response against the OpenAPI schemas and the unchanged week_progress shape of the list
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: owner exact-scope review of a Lead-authored HIGH slice; all nine focused checks and the canonical recipes PASS; bounded diff of the 15 changed paths reviewed
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: f524422e72db5671f5e6ecf5883efef1ea3fb5de
      risk_context_digest: sha256:ae9e34b41d3afe5aac6fc30d2fbda08f9f438d2ba8c12345a0d1d3e3cbca7711
      reviewer:
        type: human
        vendor: null
        independent: false
  - id: B
    status: reviewed
    baseline_commit: c2e4592932264ff4c7f147687ee12e614f8e5550
    checkpoint_commit: bfec7ac54231d584ebb3dfcdf922bbb9a8ee03dc
    subject_digest: sha256:e7b2bc32ebbfe54d3f53b4434507884d61db7ce2131be7451baee5072bd3b7e4
    changed_paths_sha256: sha256:4a6945fe4b8d852d5cc26114172d0be7868ea701a987eb81179fb1ab0638499c
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-3-1/B-implementation-attempt-2.json
        digest: sha256:c03e51b335afb9af803ce4e89b23439b4685f93aa05fbfd92618ebe9d5ce813a
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-3-1/B-verification-attempt-2.json
        digest: sha256:c19112679ec9eea336a29fb9570c55526a2ed0af046c3d6992e72925804f7a52
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-3-1/B-review-attempt-2.json
        digest: sha256:fbf72a33e7ce23d804d3fc253ddfd0bc88f8e9b35e70714350d3267536afeb02
    task_refs: [T-4]
    depends_on: [A]
    executor: agy
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/ChallengeWeekHistory.vue, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, frontend/src/views/__tests__/challenges.spec.ts, tests/e2e/challenge-progress.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/ChallengeWeekHistory.spec.ts src/views/__tests__/challenges.spec.ts in frontend
      - ChallengeWeekHistory.spec.ts proves the week shows "x/y ngày" with the week's target and "Đạt mục tiêu", "Chưa đạt" or "Đang diễn ra" from the evaluation, more Done days than the target such as 4/3 are shown, loading shows a status, an error shows retry and never the empty state, a week without data shows the no-data state, and the Story 2.4 and 2.6 history behaviour still passes
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including challenge-progress.spec.ts (a 3/7 challenge shows 2/3 then 4/3 after more Done days in Today and the history alike; an older week seeded with another target shows that target; a failed history load shows retry) and the existing challenge e2e
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: independent Lead review of the AGY-authored MEDIUM slice B attempt 2 after the F-31B-1..3 rework; type-check, lint and 49 focused unit tests PASS; full e2e 83 passed, 5 skipped on an idle machine after two red runs under heavy load; the F-31B-1 unit test does not discriminate against attempt 1 (nit)
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: bfec7ac54231d584ebb3dfcdf922bbb9a8ee03dc
      risk_context_digest: sha256:ae9e34b41d3afe5aac6fc30d2fbda08f9f438d2ba8c12345a0d1d3e3cbca7711
      reviewer:
        type: lead
        vendor: claude
        independent: true
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: eb0d5166bb0e5465058d194c357f2762e98c2dce
        checkpoint_commit: 53d0488c619648188e5a53f7b3efe29bb05a3120
        subject_digest: sha256:e7b2bc32ebbfe54d3f53b4434507884d61db7ce2131be7451baee5072bd3b7e4
        changed_paths_sha256: sha256:8fd7bdabf8752b91e5413e3f310b2da6ec5ad799551c6bf7d2d64874b623c538
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-3-1/B-implementation.json
            digest: sha256:2db9f9db8210c56bf072b257e3153fe40ab5a6593bed97eb8269774e4665a8d5
    current_attempt:
      attempt_id: 2
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-3-1/B-implementation-attempt-2.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-3-1/B-verification-attempt-2.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-3-1/B-review-attempt-2.json
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-3-1/finalization.json
  receipt_digest: sha256:3819fb5db6fead757dd855227799a280533811bc3e1600a26c180ffee06e3caf
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:8ec59c1e98c8dfae31067e96fbbcc1eedd6b87285867626e474a9633d98e6a39
  implementation_commit_set_digest: sha256:e4f32a025d3eef6d5beacbb06fe98648772be3b6a8501ceaefc57254683681de
  final_scoped_tree_digest: sha256:5be828642af3cd135dd9269b71474a55c55782735a695254f42675069b4eb66b
  prepared_from_head: 3db8777b752a7df246fcb1beb0cfac1ae0f38c5f
human_approval:
  schema_version: 1
  story_id: "3.1"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-01T13:58:11.024Z"
  story_normative_digest: "sha256:7718c877f2aa84305de0b125cf909556cda34fcd244a68dffacbd0a7e6df4287"
  finalization_receipt_digest: "sha256:3819fb5db6fead757dd855227799a280533811bc3e1600a26c180ffee06e3caf"
  done_gate_summary_digest: "sha256:a6d4cdcb9d56a3d4866ecf3ce2f1addc04a7a0bd063a71ec5a43d7e14347249c"
  scope_paths_digest: "sha256:8ec59c1e98c8dfae31067e96fbbcc1eedd6b87285867626e474a9633d98e6a39"
  implementation_commit_set_digest: "sha256:e4f32a025d3eef6d5beacbb06fe98648772be3b6a8501ceaefc57254683681de"
  final_scope_digest: "sha256:5be828642af3cd135dd9269b71474a55c55782735a695254f42675069b4eb66b"
  final_scoped_tree_digest: "sha256:5be828642af3cd135dd9269b71474a55c55782735a695254f42675069b4eb66b"
  approved_review_head: "e64fc1d66595211d59a6fc2897ecaf78f69d4e7d"
  approved_commit: "e64fc1d66595211d59a6fc2897ecaf78f69d4e7d"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
autopilot:
  schema_version: 1
  authorized_at: "2026-11-29T13:46:32.185Z"
  authorized_plan_digest: sha256:2ca260f1f62bf7dd86146d485561f79fd05862987b4894dee5c68210ad0c87eb
  authorized_head: 5986de4531663bec2cef39580479b2d7fde17a6b
  budgets:
    max_slices: 2
    max_rework_per_slice: 3
    max_minutes_per_slice: 120
  lead_vendor: claude
  revoked: false
  time_extensions:
    - slice_id: "B"
      minutes: 180
      granted_at: "2026-12-01T12:25:51.359Z"
---

# Story 3.1 execution plan

Slice A (Lead) adds the pure progress engine that AD-3 requires: a target
timeline from the challenge target periods and a weekly evaluation bounded by
the start date, account-today and archived_on. Today, the challenge list and
the week day history read the same engine, and the week day history gains the
evaluation. Slice A is HIGH, so its review stops for the owner.

Slice B (AGY) shows the weekly result in the challenge history and separates
loading, error and no-data states. Slice B is MEDIUM with an AGY executor, so
it takes the independent Lead review path.

Lead decisions confirmed by the owner with planning approval on 2026-11-28: Story 2.5 is
an added dependency because the evaluation stops at archived_on; a week is met
as soon as its Done days reach the target, even before the week ends; tests
seed extra target periods directly until Story 3.5 adds the commands.

Sequencing: Epic 3 runs in the order 3.1, 3.2, 3.3, 3.4, 3.5, 3.6 after Story
2.5; slice A edits contracts/openapi.yaml and schema.generated.ts, which other
Stories also edit, so each Story starts from a main where the running Story is
integrated.

Every path in each slice scope is anchored by the challenges-backend,
challenges-client or challenge-history-view recipe; anchors of files that do
not exist yet use the empty-blob placeholder, so the slice must create every
listed path. A path that turns out to be unnecessary is a Plan maintenance,
not an omission. Slice A paths are never anchored in the slice B map.

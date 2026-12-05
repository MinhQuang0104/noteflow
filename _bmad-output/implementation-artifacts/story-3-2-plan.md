---
schema_version: 2
story_id: "3.2"
story:
  path: _bmad-output/implementation-artifacts/3-2-áp-dụng-tuần-khởi-động.md
  normative_digest: sha256:b7b032cdd8a663fea0dfc761d090fdd507f6e105e7db38b6d015bb1658a5063c
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:91c22d4a51aa88355cac35a64866e72e051b4fe842eb4bbdcbf1feb1573b0b11
sprint_key: 3-2-áp-dụng-tuần-khởi-động
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:b7b032cdd8a663fea0dfc761d090fdd507f6e105e7db38b6d015bb1658a5063c
  approved_at: 2026-11-28
readiness:
  status: READY
  story_normative_digest: sha256:b7b032cdd8a663fea0dfc761d090fdd507f6e105e7db38b6d015bb1658a5063c
  dependency_sprint_keys: [3-1-xem-tiến-độ-tuần-và-lịch-sử-theo-target]
current_slice: B
risk:
  level: HIGH
  flags: [time_invariant, public_contract, shared_boundary]
slices:
  - id: A
    status: reviewed
    baseline_commit: 9b1f2186b35d61ec43602ea5b6798496f43ac19a
    checkpoint_commit: d48844c5fbd085ae8ca879f68ae75d84e26d5306
    subject_digest: sha256:8f8de570ff518dc3da88c101a6256f80cf2bf77fe2a5e6c9cfe99efdc58e4b41
    changed_paths_sha256: sha256:481e6f363a3aa2b91b876a316272c9735ff7b7fe585c4469624918f8a75900b9
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-3-2/A-implementation.json
        digest: sha256:d771e3d546481551ec711bb7c880481f0e34d39ff03882722db6756e219def78
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-3-2/A-verification.json
        digest: sha256:88f1c3c76c444ff6cee4c1ddc8c97a71a2b7cd0b7c9fe28c08ffc1d48f084cad
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-3-2/A-review.json
        digest: sha256:f8d695844f82a252407eee15bcbe72c7ef02d334e45447039e5f2e203761cea5
    task_refs: [T-1, T-2]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [time_invariant, public_contract, shared_boundary]
    scope:
      paths: [backend/app/Modules/Challenges/Domain/Progress/StreakAnchor.php, backend/app/Modules/Challenges/Domain/Progress/ProgressEngine.php, backend/app/Modules/Challenges/Domain/Progress/WeekEvaluation.php, backend/app/Modules/Challenges/Application/UseCases/GetChallengeProgressSummaryQuery.php, backend/app/Modules/Challenges/Application/UseCases/GetChallengeWeekDaysQuery.php, backend/app/Http/Controllers/ChallengeProgressController.php, backend/routes/api.php, contracts/openapi.yaml, backend/tests/Unit/StreakAnchorTest.php, backend/tests/Unit/ProgressEngineTest.php, backend/tests/Feature/ChallengeProgressSummaryTest.php, backend/tests/Feature/ChallengeProgressSummaryApiTest.php, backend/tests/Feature/ChallengeWeekDaysTest.php, backend/tests/Feature/ChallengeWeekDaysApiTest.php, backend/tests/Contract/ChallengeContractTest.php, frontend/src/api/schema.generated.ts, frontend/src/api/challenges.ts, frontend/src/api/__tests__/challenges.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:validate and npm run contract:check in frontend
      - npm run type-check, npm run lint and npm run test:unit -- --run src/api/__tests__/challenges.spec.ts in frontend
      - StreakAnchorTest proves counting_from is the start date for a Monday start and the next Monday for a start on Tuesday to Sunday, identically for 1–6/7 and 7/7 targets, including a Sunday start and a start across a month and year boundary
      - ProgressEngineTest proves the week before counting_from is evaluated as warm_up with its done days and result kept, and a Monday start has no warm-up week
      - ChallengeProgressSummaryTest proves counting_from and warm_up_active from the server account-today and not the device date, warm_up_active true during the warm-up week and false from counting_from, and another owner's challenge as not found
      - ChallengeProgressSummaryApiTest and ChallengeContractTest cover guest 401, another owner's challenge 404, the progress summary and the warm_up week evaluation against the OpenAPI schemas
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "owner exact-scope review of the Lead-authored HIGH slice, 18 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: d48844c5fbd085ae8ca879f68ae75d84e26d5306
      risk_context_digest: sha256:ae9e34b41d3afe5aac6fc30d2fbda08f9f438d2ba8c12345a0d1d3e3cbca7711
      reviewer:
        type: human
        vendor: null
        independent: false
  - id: B
    status: reviewed
    baseline_commit: 95af5d1c25dfdd2c0bddbb40b305b9225cfc1145
    checkpoint_commit: 3aa1043be847cca63b69b077e10e361bc1f965ed
    subject_digest: sha256:8f8de570ff518dc3da88c101a6256f80cf2bf77fe2a5e6c9cfe99efdc58e4b41
    changed_paths_sha256: sha256:bd5f4e3d3d8d8d219adaa4f3f837d6516f7db8f5623e631c1ea92f259fbaef22
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-3-2/B-implementation.json
        digest: sha256:3953ba47cbf495683ff3c4b135b6abf312118d8b85cd3ac4907a700674510157
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-3-2/B-verification.json
        digest: sha256:5e099430a990b65bc0b4831d6a64d2f7d8ee065f62e6b93b2b43fb322321c825
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-3-2/B-review.json
        digest: sha256:ae0893fafb9301b6a01c1c671f02f6be53a929951f49d3183f5fb35ac1927e13
    task_refs: [T-3]
    depends_on: [A]
    executor: agy
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/ChallengeProgressSummary.vue, frontend/src/components/__tests__/ChallengeProgressSummary.spec.ts, frontend/src/views/ChallengesView.vue, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/components/ChallengeWeekHistory.vue, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, tests/e2e/challenge-streak.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/ChallengeProgressSummary.spec.ts src/views/__tests__/challenges.spec.ts src/components/__tests__/ChallengeWeekHistory.spec.ts in frontend
      - ChallengeProgressSummary.spec.ts proves the detail shows during the warm-up week that its Done days are kept and that the streak starts counting from the stated Monday, shows nothing about warm-up from counting_from on, and shows loading and error states
      - ChallengeWeekHistory.spec.ts proves the warm-up week is labelled "Tuần khởi động" with its done days still shown
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including challenge-streak.spec.ts (a challenge started mid-week shows the warm-up notice with the next Monday and its history week labelled "Tuần khởi động"; a Monday start shows no warm-up) and the existing challenge e2e
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the AGY-authored MEDIUM slice, 7 changed paths; full e2e after the checkpoint 89 passed, 5 skipped"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 3aa1043be847cca63b69b077e10e361bc1f965ed
      risk_context_digest: sha256:ae9e34b41d3afe5aac6fc30d2fbda08f9f438d2ba8c12345a0d1d3e3cbca7711
      reviewer:
        type: lead
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-3-2/finalization.json
  receipt_digest: sha256:22ad1715b9f4b89396a3c23115dd740f7f457b693b41c882d7b8f5fabf20af53
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:125008b898b63425c0963b0d470803838ee21422868109b9e42a760b19dc0dc6
  implementation_commit_set_digest: sha256:52e1cc093be68653f25783609455ccd616c3834887c52e15a1ebe274a2361124
  final_scoped_tree_digest: sha256:50e4a6c7511379cdf6e70047a7490d5871ff8534a9a818bcae5147484255b841
  prepared_from_head: e9416eb05a2b54caa9d0695435fa23f7570e8af7
human_approval:
  schema_version: 1
  story_id: "3.2"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-05T04:56:12.976Z"
  story_normative_digest: "sha256:b7b032cdd8a663fea0dfc761d090fdd507f6e105e7db38b6d015bb1658a5063c"
  finalization_receipt_digest: "sha256:22ad1715b9f4b89396a3c23115dd740f7f457b693b41c882d7b8f5fabf20af53"
  done_gate_summary_digest: "sha256:27ed2f536d38aaa95c755de1879b2a667ecc0d9ef53192cb72f0deda6b357b9e"
  scope_paths_digest: "sha256:125008b898b63425c0963b0d470803838ee21422868109b9e42a760b19dc0dc6"
  implementation_commit_set_digest: "sha256:52e1cc093be68653f25783609455ccd616c3834887c52e15a1ebe274a2361124"
  final_scope_digest: "sha256:50e4a6c7511379cdf6e70047a7490d5871ff8534a9a818bcae5147484255b841"
  final_scoped_tree_digest: "sha256:50e4a6c7511379cdf6e70047a7490d5871ff8534a9a818bcae5147484255b841"
  approved_review_head: "8de5195a68be0e2061e9472b8a83763aa83d8d3f"
  approved_commit: "8de5195a68be0e2061e9472b8a83763aa83d8d3f"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
autopilot:
  schema_version: 1
  authorized_at: "2026-12-02T05:54:57.749Z"
  authorized_plan_digest: sha256:2cb6dd16bca92ae15586d25cf345d8e19f27134a1e3fa189bd1cdcd092713e70
  authorized_head: 256bfd0c44b64895560b9670f9db5803e5f6fb20
  budgets:
    max_slices: 2
    max_rework_per_slice: 3
    max_minutes_per_slice: 120
  lead_vendor: claude
  revoked: false
---

# Story 3.2 execution plan

Slice A (Lead) adds the streak anchor to the progress engine and the
owner-scoped progress summary at GET /v1/challenges/{id}/progress with
counting_from and warm_up_active, plus the warm_up week evaluation. Stories
3.3 to 3.6 extend this summary. Slice A is HIGH, so its review stops for the
owner.

Slice B (AGY) adds the progress summary block to the challenge detail with the
warm-up notice and labels the warm-up week in the history. Slice B is MEDIUM
with an AGY executor, so it takes the independent Lead review path.

Lead decisions confirmed by the owner with planning approval on 2026-11-28: one progress
summary endpoint for the challenge detail instead of adding streaks to the
challenge list, so the list and Today stay light; the warm-up notice shows
only while the warm-up week is running.

Sequencing: Epic 3 runs in the order 3.1, 3.2, 3.3, 3.4, 3.5, 3.6 after Story
2.5; slice A edits contracts/openapi.yaml and schema.generated.ts, which other
Stories also edit, so each Story starts from a main where the running Story is
integrated.

Every path in each slice scope is anchored by the challenges-backend,
challenges-client or challenge-history-view recipe; anchors of files that do
not exist yet use the empty-blob placeholder, so the slice must create every
listed path. A path that turns out to be unnecessary is a Plan maintenance,
not an omission. Slice A paths are never anchored in the slice B map.

---
schema_version: 2
story_id: "3.4"
story:
  path: _bmad-output/implementation-artifacts/3-4-tính-streak-theo-ngày-cho-target-7-7.md
  normative_digest: sha256:668655dbde1a966ba281f3adde08cd7ceb110affa1a563bec8811f1f7275e687
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:6a3c91339cc4924dc5f4e46f6c9aeab3829c567de565c12501e9522c28ee990f
sprint_key: 3-4-tính-streak-theo-ngày-cho-target-7-7
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:668655dbde1a966ba281f3adde08cd7ceb110affa1a563bec8811f1f7275e687
  approved_at: 2026-11-28
readiness:
  status: READY
  story_normative_digest: sha256:668655dbde1a966ba281f3adde08cd7ceb110affa1a563bec8811f1f7275e687
  dependency_sprint_keys: [3-2-áp-dụng-tuần-khởi-động, 3-3-tính-streak-theo-tuần-cho-target-1-6-7]
current_slice: B
risk:
  level: HIGH
  flags: [time_invariant, public_contract]
slices:
  - id: A
    status: reviewed
    baseline_commit: 23ac4ee97e16e723a00c6d6407ed3091cea5c077
    checkpoint_commit: 971cd46ffb8cb3112d384a46214abd70584d9c5f
    subject_digest: sha256:1cc52529e888378b9288beaec342a4fb056129d19810bda0a60566e5b604cba7
    changed_paths_sha256: sha256:377bab2cadb22c26a4f96c3cc18e74f91e62fab3e44602f6b52d3166172b4c84
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-3-4/A-implementation.json
        digest: sha256:e4cf0067077c88fc1a6a2d89f95a1ca8b931822929d6e3c8f1556c3460209afe
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-3-4/A-verification.json
        digest: sha256:203b4ee4c847faa46ba5a8b7042bcaaf948651ec62432804e55d4936891571db
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-3-4/A-review.json
        digest: sha256:70f7e10a0a8625b84ea4801b12a18c5c827bb88f511849e34cf1228c0dcaef8c
    task_refs: [T-1, T-2]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [time_invariant, public_contract]
    scope:
      paths: [backend/app/Modules/Challenges/Domain/Progress/DailyStreak.php, backend/app/Modules/Challenges/Domain/Progress/ProgressEngine.php, backend/app/Modules/Challenges/Application/UseCases/GetChallengeProgressSummaryQuery.php, contracts/openapi.yaml, backend/tests/Unit/DailyStreakTest.php, backend/tests/Unit/ProgressEngineTest.php, backend/tests/Feature/ChallengeProgressSummaryTest.php, backend/tests/Feature/ChallengeProgressSummaryApiTest.php, backend/tests/Contract/ChallengeContractTest.php, frontend/src/api/schema.generated.ts, frontend/src/api/challenges.ts, frontend/src/api/__tests__/challenges.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:validate and npm run contract:check in frontend
      - npm run type-check, npm run lint and npm run test:unit -- --run src/api/__tests__/challenges.spec.ts in frontend
      - DailyStreakTest proves consecutive Done days count across a Sunday to Monday boundary, today Done adds one, today not Done keeps the streak up to yesterday, one fully missed day before today resets it to zero, days before counting_from neither add nor break, and the longest daily streak is kept across a break
      - ChallengeProgressSummaryTest proves streak_unit day, current_streak and longest_streak for a 7/7 challenge from the server account-today while the weekly evaluation stays unchanged, and that a backfill of a missed day restores the run on the next read
      - ChallengeProgressSummaryApiTest and ChallengeContractTest cover the day-unit streak against the OpenAPI schemas
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "owner exact-scope review of the Lead-authored HIGH slice, 12 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 971cd46ffb8cb3112d384a46214abd70584d9c5f
      risk_context_digest: sha256:e89dcd43008dd0b1a8b95397f94e414688869049baab1512d13d93f1d9e3c993
      reviewer:
        type: human
        vendor: null
        independent: false
  - id: B
    status: reviewed
    baseline_commit: 8e860d69c5b6af6fac791eefd9f481a8f250e677
    checkpoint_commit: b6954c6ae012713e2db00da351f1225519177a5a
    subject_digest: sha256:1cc52529e888378b9288beaec342a4fb056129d19810bda0a60566e5b604cba7
    changed_paths_sha256: sha256:90c507ddc3dba1ad2376f7ee1dbf606e8f68c566c42a0008380fc56c935d1325
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-3-4/B-implementation.json
        digest: sha256:e805f40727fb9aea8656857331f979a10efb2803b3c69987a54b0baa712d8272
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-3-4/B-verification.json
        digest: sha256:1307192ee9458d238b1753a136572538def6f1809414ddb45914b3811c428b3e
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-3-4/B-review.json
        digest: sha256:9ef1ed56b9a254de4f30d9d21c08b3437be1344c9c87f720217a97c75968b6a0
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
      - ChallengeProgressSummary.spec.ts proves "Chuỗi hiện tại: N ngày" and "Kỷ lục: N ngày" for a 7/7 challenge with "x/7 ngày tuần này" still shown, and the 1–6/7 week display from Story 3.3 unchanged
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including challenge-streak.spec.ts (a 7/7 challenge with seeded consecutive days across a week boundary shows the daily streak; today not Done keeps it; a missed day resets it while the weekly progress stays right) and the existing challenge e2e
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the Claude-worker-authored MEDIUM slice, 4 changed paths; full e2e after the checkpoint 93 passed, 5 skipped"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: b6954c6ae012713e2db00da351f1225519177a5a
      risk_context_digest: sha256:e89dcd43008dd0b1a8b95397f94e414688869049baab1512d13d93f1d9e3c993
      reviewer:
        type: lead
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-3-4/finalization.json
  receipt_digest: sha256:1442b74f402b71ad7055aba9885cc7ca7e02cb88744d03c564823ad2a973483c
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:4dd5b3fb647278c1d5a02b7171f8b8ff320d1b185ee287b208cc26bbe14a3619
  implementation_commit_set_digest: sha256:823a6c10c1964dbd0920672b6df2924a8be8679a31f3630ec2f5fe67da18e64a
  final_scoped_tree_digest: sha256:483a28e09740ad846e5d08ded27b0b6fab2541a126593f4b50854351d3159da1
  prepared_from_head: 5e4a309a12e78b92fbbb4211cb6d0ed6dc69ad0a
human_approval:
  schema_version: 1
  story_id: "3.4"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-12T07:40:51.546Z"
  story_normative_digest: "sha256:668655dbde1a966ba281f3adde08cd7ceb110affa1a563bec8811f1f7275e687"
  finalization_receipt_digest: "sha256:1442b74f402b71ad7055aba9885cc7ca7e02cb88744d03c564823ad2a973483c"
  done_gate_summary_digest: "sha256:964a7166ff9a8dc1dd4ea32aed973c59f176fcd53e9f4163206820261aaae310"
  scope_paths_digest: "sha256:4dd5b3fb647278c1d5a02b7171f8b8ff320d1b185ee287b208cc26bbe14a3619"
  implementation_commit_set_digest: "sha256:823a6c10c1964dbd0920672b6df2924a8be8679a31f3630ec2f5fe67da18e64a"
  final_scope_digest: "sha256:483a28e09740ad846e5d08ded27b0b6fab2541a126593f4b50854351d3159da1"
  final_scoped_tree_digest: "sha256:483a28e09740ad846e5d08ded27b0b6fab2541a126593f4b50854351d3159da1"
  approved_review_head: "18bbccdd614a7720b48b6b0b4c3f09c50c261692"
  approved_commit: "18bbccdd614a7720b48b6b0b4c3f09c50c261692"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
autopilot:
  schema_version: 1
  authorized_at: "2026-12-12T05:18:21.606Z"
  authorized_plan_digest: sha256:2603c8f3d1e756a4789db53b0babba51d632a1d6acdde58fae5fa9badf9397e0
  authorized_head: 6ec0d9de585e94dd91dd236a0a9ecca724829b99
  budgets:
    max_slices: 2
    max_rework_per_slice: 3
    max_minutes_per_slice: 120
  lead_vendor: claude
  revoked: false
---

# Story 3.4 execution plan

Slice A (Lead) adds the daily streak for 7/7 targets to the progress engine
and the day-unit current and longest streak to the progress summary. Slice A
is HIGH, so its review stops for the owner.

Slice B (Claude worker) shows the daily streak and record in the challenge
detail summary next to the weekly progress. Slice B is MEDIUM with a Claude
worker executor (claude-sonnet-5-5, effort medium), so it takes the
independent Lead review path.

Lead decisions confirmed by the owner with planning approval on 2026-11-28: Story 3.3 is
an added dependency because both Stories extend the same engine, summary and
detail block.

Sequencing: Epic 3 runs in the order 3.1, 3.2, 3.3, 3.4, 3.5, 3.6 after Story
2.5; slice A edits contracts/openapi.yaml and schema.generated.ts, which other
Stories also edit, so each Story starts from a main where the running Story is
integrated.

Every path in each slice scope is anchored by the challenges-backend,
challenges-client or challenge-history-view recipe; anchors of files that do
not exist yet use the empty-blob placeholder, so the slice must create every
listed path. A path that turns out to be unnecessary is a Plan maintenance,
not an omission. Slice A paths are never anchored in the slice B map.

Plan maintenance 2026-12-12 (owner-approved): slice B moves from `agy` to
`claude` because the Antigravity subscription ended (PR #26); PR #29 lets the
worker run the declared check commands.

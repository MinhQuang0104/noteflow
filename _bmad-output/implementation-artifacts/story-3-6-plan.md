---
schema_version: 2
story_id: "3.6"
story:
  path: _bmad-output/implementation-artifacts/3-6-tính-lại-và-chốt-streak-khi-archive.md
  normative_digest: sha256:b48729d5010517bcf3f69c43dd1dc76af3e2c45c91536dbfc73e70b6f071c7df
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:c8ef4171e9eac03baea687d51970882d33ab2b995e38b9349fc533263035143d
sprint_key: 3-6-tính-lại-và-chốt-streak-khi-archive
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:b48729d5010517bcf3f69c43dd1dc76af3e2c45c91536dbfc73e70b6f071c7df
  approved_at: 2026-11-28
readiness:
  status: READY
  story_normative_digest: sha256:b48729d5010517bcf3f69c43dd1dc76af3e2c45c91536dbfc73e70b6f071c7df
  dependency_sprint_keys: [3-5-lên-lịch-thay-đổi-target]
current_slice: B
risk:
  level: HIGH
  flags: [time_invariant, public_contract]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [time_invariant, public_contract]
    scope:
      paths: [backend/app/Modules/Challenges/Domain/Progress/ProgressEngine.php, backend/app/Modules/Challenges/Domain/Progress/WeeklyStreak.php, backend/app/Modules/Challenges/Domain/Progress/DailyStreak.php, backend/app/Modules/Challenges/Domain/Progress/WeekEvaluation.php, backend/app/Modules/Challenges/Application/UseCases/GetChallengeProgressSummaryQuery.php, backend/app/Modules/Challenges/Application/UseCases/GetChallengeWeekDaysQuery.php, contracts/openapi.yaml, backend/tests/Unit/ProgressEngineTest.php, backend/tests/Unit/ArchiveFreezeTest.php, backend/tests/Feature/ChallengeProgressSummaryTest.php, backend/tests/Feature/ChallengeProgressRecalculationTest.php, backend/tests/Feature/ChallengeProgressSummaryApiTest.php, backend/tests/Feature/ChallengeWeekDaysTest.php, backend/tests/Contract/ChallengeContractTest.php, frontend/src/api/schema.generated.ts, frontend/src/api/challenges.ts, frontend/src/api/__tests__/challenges.spec.ts, frontend/src/components/__tests__/ChallengeProgressSummary.spec.ts, frontend/src/components/__tests__/ChallengeTargetEditor.spec.ts, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/components/ChallengeWeekHistory.vue]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:validate and npm run contract:check in frontend
      - npm run type-check, npm run lint and npm run test:unit -- --run src/api/__tests__/challenges.spec.ts in frontend
      - ArchiveFreezeTest proves a 1–6/7 archive week that met its target adds one week, an unmet archive week is tracking_ended and neither adds nor breaks, weeks ended before it are judged normally, a 7/7 Done archive day counts, an archive day not Done keeps the streak up to the day before, earlier missed days still break it, an archive in the warm-up week gives 0, and the result is identical when account-today is weeks later
      - ChallengeProgressRecalculationTest proves a backfill, undo or conflict resolution on an active challenge and a history edit within the start–archive range of an archived challenge change progress, history, current streak and longest record on the next read from the facts alone
      - ChallengeProgressSummaryTest and ChallengeContractTest cover final, final_week_status and the tracking_ended week evaluation against the OpenAPI schemas
    baseline_commit: 23b84f160ee3b9a37d4a7d89caaaf3fb4270f3a7
    checkpoint_commit: 74412ed324cf0b1d8da95d159b09f41b6b2dc819
    subject_digest: sha256:c8dfeb276b741e7cec281d5978961eee3fee37d00d5e0b1fd4f0c7ea1199e8ed
    changed_paths_sha256: sha256:336c6de84aa3c38afa75e49aae08d93a2535d4dcee39b264376a7c2fd225323a
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-3-6/A-implementation.json
        digest: sha256:cc8f88c5a7d378043c81b6dca8a1674d9d356cdfef12986adc3cfe4daf286b1a
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-3-6/A-verification.json
        digest: sha256:678f477f3aa726c5cdbe3f6f74ddb53780933ec34b18e43a0c59760ee6fa6a63
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-3-6/A-review.json
        digest: sha256:162c45fe7861b1672a82759a2daf469e508ac51ec222a4690cea1ee67e705315
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "owner exact-scope review of the Lead-authored HIGH slice, 19 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 74412ed324cf0b1d8da95d159b09f41b6b2dc819
      risk_context_digest: sha256:e89dcd43008dd0b1a8b95397f94e414688869049baab1512d13d93f1d9e3c993
      reviewer:
        type: human
        vendor: null
        independent: false
  - id: B
    status: reviewed
    task_refs: [T-3]
    depends_on: [A]
    executor: claude
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/ChallengeProgressSummary.vue, frontend/src/components/__tests__/ChallengeProgressSummary.spec.ts, frontend/src/components/ChallengeWeekHistory.vue, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, frontend/src/views/ChallengesView.vue, frontend/src/views/__tests__/challenges.spec.ts, tests/e2e/challenge-archive-streak.spec.ts, tests/e2e/challenge-streak.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/ChallengeProgressSummary.spec.ts src/components/__tests__/ChallengeWeekHistory.spec.ts src/views/__tests__/challenges.spec.ts src/views/__tests__/today.spec.ts in frontend
      - ChallengeProgressSummary.spec.ts and ChallengeWeekHistory.spec.ts prove an archived challenge shows "Chuỗi khi kết thúc theo dõi" with its unit and record, an unmet archive week is labelled "Kết thúc theo dõi", and the summary, history and Today refetch after a Done, backfill, undo or conflict resolution
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including challenge-archive-streak.spec.ts (archive a 1–6/7 challenge mid-week with the week met and not met, archive a 7/7 challenge with the archive day Done and not Done, edit the archived history within range and see the final streak and record change, and see no change after the account date moves on) and the existing challenge e2e
    baseline_commit: 7ef419cae2049ecfecf81309e1edf1b1927d4ae9
    checkpoint_commit: 2e82af5297e3237a1fe5b58ac67298481c351919
    subject_digest: sha256:c8dfeb276b741e7cec281d5978961eee3fee37d00d5e0b1fd4f0c7ea1199e8ed
    changed_paths_sha256: sha256:1824620b227fe52b306a2f032ea9250141dee322e3eea91a1ee4dcd87d1009f1
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-3-6/B-implementation.json
        digest: sha256:ef366dd16704bc9a08d2e4c91d5beee30cdc5c2fac73d2bed7020a8bb4c0c649
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-3-6/B-verification.json
        digest: sha256:b3c5202e85ccbb6d001df0c7f2e003ef88f93dd097736a2c51a4354f167b8a7b
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-3-6/B-review.json
        digest: sha256:d40ffdfd7415a967e310eda52b12aff93fae65fa66cea586cc0ab2fed18d61b1
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the Claude worker-authored MEDIUM slice, 6 changed paths; open note: a challenge archived during its warm-up week still shows the warm-up notice until that week ends because warm_up_active follows account-today (Lead decision in slice A, not part of FR-042)"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 2e82af5297e3237a1fe5b58ac67298481c351919
      risk_context_digest: sha256:e89dcd43008dd0b1a8b95397f94e414688869049baab1512d13d93f1d9e3c993
      reviewer:
        type: lead
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-3-6/finalization.json
  receipt_digest: sha256:cd0c286584fc8bd8ea4d5493a057db0e57d24391ebfd7e8b38859aaca74b04b3
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:9ee310a44cf970eb92bc1ce2ad7fdd675a037ebb6cb75499723b6d00edea729c
  implementation_commit_set_digest: sha256:c6e5d8dcc071d7c7b5b6555b09f7d0c1f650efc34dc966eb90139a208070f04a
  final_scoped_tree_digest: sha256:d92e9c2bfab7b16e12c5eb44ab8d58ef6af7f58d49c943d7e425bf9de6a3a8e7
  prepared_from_head: 086d1683c5100bdf8e52a983fe3038797f8a050c
human_approval:
  schema_version: 1
  story_id: "3.6"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-12T14:18:45.711Z"
  story_normative_digest: "sha256:b48729d5010517bcf3f69c43dd1dc76af3e2c45c91536dbfc73e70b6f071c7df"
  finalization_receipt_digest: "sha256:cd0c286584fc8bd8ea4d5493a057db0e57d24391ebfd7e8b38859aaca74b04b3"
  done_gate_summary_digest: "sha256:05f2d92cb0c78fbf5fcadb82f1673c5a7080c28bcc4c1bd3e7332d6b4561ffff"
  scope_paths_digest: "sha256:9ee310a44cf970eb92bc1ce2ad7fdd675a037ebb6cb75499723b6d00edea729c"
  implementation_commit_set_digest: "sha256:c6e5d8dcc071d7c7b5b6555b09f7d0c1f650efc34dc966eb90139a208070f04a"
  final_scope_digest: "sha256:d92e9c2bfab7b16e12c5eb44ab8d58ef6af7f58d49c943d7e425bf9de6a3a8e7"
  final_scoped_tree_digest: "sha256:d92e9c2bfab7b16e12c5eb44ab8d58ef6af7f58d49c943d7e425bf9de6a3a8e7"
  approved_review_head: "92418f830dbea7a5cc9f32d5a60fdcfa766d932d"
  approved_commit: "92418f830dbea7a5cc9f32d5a60fdcfa766d932d"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
autopilot:
  schema_version: 1
  authorized_at: "2026-12-12T12:53:45.478Z"
  authorized_plan_digest: sha256:282579e991661876843438382abfa203b3c0b8f4e190b3a4b2344c3c1cde8676
  authorized_head: 12fdab3185be937d03c6dc4dd354cf83efc5bc31
  budgets:
    max_slices: 2
    max_rework_per_slice: 3
    max_minutes_per_slice: 120
  lead_vendor: claude
  revoked: false
---

# Story 3.6 execution plan

Slice A (Lead) adds the FR-042 archive freeze to the progress engine,
evaluating an archived challenge as of archived_on, and the final and
final_week_status fields, with feature tests proving every projection is
recalculated from facts after any valid history edit. Slice A is HIGH, so its
review stops for the owner.

Slice B (Claude worker) labels the archived streak "Chuỗi khi kết thúc theo dõi" and an
unmet archive week "Kết thúc theo dõi" and refreshes the summary, history and
Today after each change. Slice B is MEDIUM with a Claude worker executor, so it takes
the independent Lead review path.

Lead decisions confirmed by the owner with planning approval on 2026-11-28: the calendar
projection named in AC-1 is left to Story 5.3, which will read the same
engine; no stored streak or cache is added, so recalculation is proven by
reading after each write.

Sequencing: Epic 3 runs in the order 3.1, 3.2, 3.3, 3.4, 3.5, 3.6 after Story
2.5; slice A edits contracts/openapi.yaml and schema.generated.ts, which other
Stories also edit, so each Story starts from a main where the running Story is
integrated.

Every path in each slice scope is anchored by the challenges-backend,
challenges-client or challenge-history-view recipe; anchors of files that do
not exist yet use the empty-blob placeholder, so the slice must create every
listed path. A path that turns out to be unnecessary is a Plan maintenance,
not an omission. Slice A paths are never anchored in the slice B map.

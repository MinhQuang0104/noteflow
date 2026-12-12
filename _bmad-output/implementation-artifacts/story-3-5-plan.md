---
schema_version: 2
story_id: "3.5"
story:
  path: _bmad-output/implementation-artifacts/3-5-lên-lịch-thay-đổi-target.md
  normative_digest: sha256:fd6f32ce7f35031e80319c044da25d422cc5369ccb33a64dbdade62e265d1de7
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:42b7bd5293a1f846a0dec8276996c92eff4da2594bcf19b783d4a526af3bc31f
sprint_key: 3-5-lên-lịch-thay-đổi-target
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:fd6f32ce7f35031e80319c044da25d422cc5369ccb33a64dbdade62e265d1de7
  approved_at: 2026-11-28
readiness:
  status: READY
  story_normative_digest: sha256:fd6f32ce7f35031e80319c044da25d422cc5369ccb33a64dbdade62e265d1de7
  dependency_sprint_keys: [2-5-lưu-trữ-challenge, 3-3-tính-streak-theo-tuần-cho-target-1-6-7, 3-4-tính-streak-theo-ngày-cho-target-7-7]
current_slice: B
risk:
  level: HIGH
  flags: [security, concurrency, public_contract, time_invariant, shared_boundary]
slices:
  - id: A
    status: reviewed
    baseline_commit: c7e56ecd3dfdef9b927bffeb743ff94733941d9b
    checkpoint_commit: 197df639dc53f95b5dd9469faf3a894cfa57e02d
    subject_digest: sha256:746b28bbb586e54014b2845923a22873bb886c95be470c730c687b75fdcb3624
    changed_paths_sha256: sha256:50f623fb6de5985f0824737745a04f83150fae705a491e54d1ec3eeada731d97
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-3-5/A-implementation.json
        digest: sha256:aa5a432987dced702d05ea42f639be49c21783049fe3d566ef9e8c3810debc7e
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-3-5/A-verification.json
        digest: sha256:7c606b98427efbf605e0937e3a7e742e6f56021edff8befcd80f54af3bbe09c6
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-3-5/A-review.json
        digest: sha256:fd09b2e208ffa743a7fd20ac644a0ac2acfe11177b85c5a114118a4d7d415f7b
    task_refs: [T-1, T-2, T-3, T-4]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [security, concurrency, public_contract, time_invariant, shared_boundary]
    scope:
      paths: [backend/app/Modules/Challenges/Application/Commands/SetPendingTargetCommand.php, backend/app/Modules/Challenges/Application/Commands/CancelPendingTargetCommand.php, backend/app/Modules/Challenges/Application/UseCases/SetPendingTargetUseCase.php, backend/app/Modules/Challenges/Application/UseCases/CancelPendingTargetUseCase.php, backend/app/Modules/Challenges/Domain/Progress/TargetTimeline.php, backend/app/Modules/Challenges/Domain/Progress/ProgressEngine.php, backend/app/Modules/Challenges/Domain/Progress/WeeklyStreak.php, backend/app/Modules/Challenges/Domain/Progress/DailyStreak.php, backend/app/Modules/Challenges/Application/UseCases/GetChallengeProgressSummaryQuery.php, backend/app/Modules/Challenges/Application/UseCases/GetChallengeDetailQuery.php, backend/app/Modules/Challenges/Application/UseCases/GetChallengeListQuery.php, backend/app/Modules/Challenges/Application/UseCases/UpdateChallengeMetadataUseCase.php, backend/app/Modules/Challenges/Application/UseCases/ArchiveChallengeUseCase.php, backend/app/Http/Controllers/ChallengeTargetController.php, backend/routes/api.php, contracts/openapi.yaml, backend/tests/Feature/ChallengePendingTargetTest.php, backend/tests/Feature/ChallengePendingTargetApiTest.php, backend/tests/Feature/ChallengeArchiveTest.php, backend/tests/Unit/TargetTimelineTest.php, backend/tests/Unit/ProgressEngineTest.php, backend/tests/Feature/ChallengeProgressSummaryTest.php, backend/tests/Feature/ChallengeProgressSummaryApiTest.php, backend/tests/Contract/ChallengeContractTest.php, frontend/src/api/schema.generated.ts, frontend/src/api/challenges.ts, frontend/src/api/__tests__/challenges.spec.ts, frontend/src/components/__tests__/ChallengeProgressSummary.spec.ts, frontend/src/views/__tests__/challenges.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:validate and npm run contract:check in frontend
      - npm run type-check, npm run lint and npm run test:unit -- --run src/api/__tests__/challenges.spec.ts in frontend
      - ChallengePendingTargetTest covers set with effective_from the Monday after the server account-today, set again replacing the one pending period, cancel removing only it, the period in effect unchanged, target_days outside 1 to 7 rejected, an archived challenge rejected, replay, reused command ID, stale base_version with the current snapshot, stale data epoch, closed write fence, another owner's challenge as not found, and one row_version and account_revision step per real change
      - ChallengeArchiveTest proves archive removes the pending period in the same transaction and a failed archive leaves it in place
      - TargetTimelineTest and ProgressEngineTest prove a change within 1–6/7 continues the weekly streak with each week judged by its own target, a switch to 7/7 or back starts the current streak at 0 from the effective Monday with no warm-up and without joining an earlier run of that unit, and the longest streak is kept per unit and never added across units
      - ChallengeProgressSummaryTest, ChallengePendingTargetApiTest and ChallengeContractTest cover current_target, pending_target with effective_from, per-unit longest_streak, guest 401, another owner's challenge 404, unknown fields 422 and every problem code against the OpenAPI schemas
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "owner exact-scope review of the Lead-authored HIGH slice, 27 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 197df639dc53f95b5dd9469faf3a894cfa57e02d
      risk_context_digest: sha256:8d92520ea33f8db6b0b89b166264b2847970b65e45618879e525efb4fbc9d4bc
      reviewer:
        type: human
        vendor: null
        independent: false
  - id: B
    status: reviewed
    baseline_commit: 889d16e4f27539ca202f728fd526b615b57245b2
    checkpoint_commit: e089d2002301909f48a3e25dc206dbcb388840e7
    subject_digest: sha256:746b28bbb586e54014b2845923a22873bb886c95be470c730c687b75fdcb3624
    changed_paths_sha256: sha256:86d9abe5da84140b72e245d8d49fd3c1aa86c92874a56a03b48871bbc2c43aa8
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-3-5/B-implementation.json
        digest: sha256:16c5b8653b837b8095abed9fb27b60d0c06b1f6d2bd377553c921e5b081c4f4a
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-3-5/B-verification.json
        digest: sha256:f2f72b95ef2ef2669e013927016e4d731dbd5ba80b8e532394694b648fb69c27
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-3-5/B-review.json
        digest: sha256:e3764c5ec1aea0f43553c71b006c8ebcb5ab1576e7e57f63c64aac1dc432596d
    task_refs: [T-5]
    depends_on: [A]
    executor: claude
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/ChallengeTargetEditor.vue, frontend/src/components/__tests__/ChallengeTargetEditor.spec.ts, frontend/src/components/ChallengeProgressSummary.vue, frontend/src/components/__tests__/ChallengeProgressSummary.spec.ts, frontend/src/views/ChallengesView.vue, frontend/src/views/__tests__/challenges.spec.ts, tests/e2e/challenge-target.spec.ts, tests/e2e/challenge-streak.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/ChallengeTargetEditor.spec.ts src/components/__tests__/ChallengeProgressSummary.spec.ts src/views/__tests__/challenges.spec.ts in frontend
      - ChallengeTargetEditor.spec.ts proves the current target, the pending target with its effective Monday, set, change and cancel each sending one command with the latest base_version, a field error for a value outside 1 to 7 keeping the input, a stale or failed change keeping the previous state with a message, and no editor for an archived challenge
      - ChallengeProgressSummary.spec.ts proves a record per unit ("Kỷ lục: N tuần" and "Kỷ lục: N ngày") once both exist and the current streak in the current unit only
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including challenge-target.spec.ts (set a pending target and see it with next Monday, change it, cancel it, set one and archive the challenge and see no pending target; a seeded unit switch shows the current streak from 0 and both records) and the existing challenge e2e
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the Claude-worker-authored MEDIUM slice, 9 changed paths; full e2e after the checkpoint 97 passed, 5 skipped"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: e089d2002301909f48a3e25dc206dbcb388840e7
      risk_context_digest: sha256:8d92520ea33f8db6b0b89b166264b2847970b65e45618879e525efb4fbc9d4bc
      reviewer:
        type: lead
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-3-5/finalization.json
  receipt_digest: sha256:bcc841b31bb263aaa76b805f441e9a3e1d7030c4de56ebb41873c4ebe9cc305b
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:3651ebeb8fb0abe9d0ea9e25696d9c5515d916bed630b511463bbf51a0ac516a
  implementation_commit_set_digest: sha256:13c943362b5ebf50dcfd328386e6eaf39d0c6595039e940ef123cb7101d572ea
  final_scoped_tree_digest: sha256:e41e67db8130b1b832519a20505d2aa9ecd96e12d0686a1ef76f20c76e992bfb
  prepared_from_head: 64e2353b4ce11acc4284512df8d2664349b2d98f
human_approval:
  schema_version: 1
  story_id: "3.5"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-12T10:20:43.044Z"
  story_normative_digest: "sha256:fd6f32ce7f35031e80319c044da25d422cc5369ccb33a64dbdade62e265d1de7"
  finalization_receipt_digest: "sha256:bcc841b31bb263aaa76b805f441e9a3e1d7030c4de56ebb41873c4ebe9cc305b"
  done_gate_summary_digest: "sha256:9aee1348607d569a2f9039f30b8fb77de803782675331b6e07015d56f3412b0c"
  scope_paths_digest: "sha256:3651ebeb8fb0abe9d0ea9e25696d9c5515d916bed630b511463bbf51a0ac516a"
  implementation_commit_set_digest: "sha256:13c943362b5ebf50dcfd328386e6eaf39d0c6595039e940ef123cb7101d572ea"
  final_scope_digest: "sha256:e41e67db8130b1b832519a20505d2aa9ecd96e12d0686a1ef76f20c76e992bfb"
  final_scoped_tree_digest: "sha256:e41e67db8130b1b832519a20505d2aa9ecd96e12d0686a1ef76f20c76e992bfb"
  approved_review_head: "a5f796b74debc38527df18f55950cd8e021b2bd8"
  approved_commit: "a5f796b74debc38527df18f55950cd8e021b2bd8"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
autopilot:
  schema_version: 1
  authorized_at: "2026-12-12T08:42:55.583Z"
  authorized_plan_digest: sha256:f88ab272cde283f0d26846d631995e0d72adc79135837bc7a25b5cf32fcf04de
  authorized_head: 95442bb2e2cab909c8eb50723f9fa037025cbc3b
  budgets:
    max_slices: 2
    max_rework_per_slice: 3
    max_minutes_per_slice: 120
  lead_vendor: claude
  revoked: false
---

# Story 3.5 execution plan

Slice A (Lead) adds the set and cancel pending target commands under the AD-6
mutation protocol with the challenge row_version as base, proves archive
removes a pending period in the same transaction, splits the target timeline
into unit segments in the progress engine with per-unit records, and exposes
the endpoints and summary fields through the OpenAPI contract and typed
client. Slice A is HIGH, so its review stops for the owner.

Slice B (Claude worker) adds the target editor to the challenge detail and
shows per-unit records. Slice B is MEDIUM with a Claude worker executor
(claude-sonnet-5-5, effort medium), so it takes the independent Lead review
path.

Lead decisions confirmed by the owner with planning approval on 2026-11-28: the challenge
row_version is the base version of a pending target change; a pending target
equal to the current target is allowed and simply keeps the target; the editor
is hidden for archived challenges.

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
they mock the progress summary with the Story 3.4 shape, frontend type-check
includes test files and the client guard checks exact keys, so the new summary
fields would fail slice A type-check. Slice A only completes those mocks; slice
B still owns the UI assertions in them. Slice B also lists
tests/e2e/challenge-streak.spec.ts, whose route mock of the progress summary
uses the Story 3.4 shape and would fail the exact-key guard in the full e2e
suite.

Plan maintenance 2026-12-12, second (owner-approved): slice A also lists
GetChallengeDetailQuery, GetChallengeListQuery, UpdateChallengeMetadataUseCase
and ArchiveChallengeUseCase. They read the challenge target_days as the latest
target period, so a pending period would show as the current target in the
challenge list and detail; slice A makes them return the target in effect for
the account-today week. No contract change; ChallengePendingTargetTest covers it.

Plan maintenance 2026-12-12, third (owner-approved): slice A also lists
ChallengeProgressSummaryApiTest, whose assertExactJson cases pin the Story 3.4
summary shape; slice A only adds the new summary fields to its expectations.

---
schema_version: 2
story_id: "2.5"
story:
  path: _bmad-output/implementation-artifacts/2-5-lưu-trữ-challenge.md
  normative_digest: sha256:f8664777f88d6ca2d4aa258a3e0087ad40b454735a7b8364d017308aee8d1080
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:157c886a2e5b5a150e655418b75ba31e101eee83bb0747d51aef47684dd8d292
sprint_key: 2-5-lưu-trữ-challenge
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:f8664777f88d6ca2d4aa258a3e0087ad40b454735a7b8364d017308aee8d1080
  approved_at: 2026-11-28
readiness:
  status: READY
  story_normative_digest: sha256:f8664777f88d6ca2d4aa258a3e0087ad40b454735a7b8364d017308aee8d1080
  dependency_sprint_keys: [2-4-ghi-bù-và-sửa-lần-done-sai]
current_slice: B
risk:
  level: HIGH
  flags: [security, concurrency, migration, public_contract, destructive, time_invariant]
slices:
  - id: A
    status: reviewed
    baseline_commit: b85baa7ad18cc01accd6d778ca371246c5b04105
    checkpoint_commit: 87e4c4ffe6b78ddc7d53159bd9b3544f55eba438
    subject_digest: sha256:6c8dd6e8ac2b147f002f95ca9fc400f97f2d289ab4c764dd9fbc574d304b73f8
    changed_paths_sha256: sha256:72a4db94c43c6c3a52d6f899c956cdd07292145ff8943cb2b2008b039e9dc318
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-2-5/A-implementation.json
        digest: sha256:74b680fa72a04ae69323f83c299b4af5ef7bdb234894069070c5746dfcfcfb9f
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-2-5/A-verification.json
        digest: sha256:dfa262bb21055b7e10b55a47c95eee8d131fae27c56b2bc18788f19813b5e3c6
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-2-5/A-review.json
        digest: sha256:e40624d4be2875e9263f44e08da26ce562c52fb441fb66b93b42d14db8f43939
    task_refs: [T-1, T-2, T-3, T-4]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [security, concurrency, migration, public_contract, destructive, time_invariant]
    scope:
      paths: [backend/database/migrations/2026_11_28_040000_add_archive_to_challenges_table.php, backend/app/Modules/Challenges/Application/Commands/ArchiveChallengeCommand.php, backend/app/Modules/Challenges/Application/UseCases/ArchiveChallengeUseCase.php, backend/app/Modules/Challenges/Application/UseCases/MarkCompletionUseCase.php, backend/app/Modules/Challenges/Application/UseCases/SaveJournalUseCase.php, backend/app/Modules/Challenges/Application/UseCases/GetChallengeWeekDaysQuery.php, backend/app/Modules/Challenges/Application/UseCases/GetChallengeListQuery.php, backend/app/Modules/Challenges/Application/UseCases/GetChallengeDetailQuery.php, backend/app/Modules/Challenges/Application/UseCases/UpdateChallengeMetadataUseCase.php, backend/app/Modules/Challenges/Domain/Exceptions/ChallengeArchivedException.php, backend/app/Http/Controllers/ChallengeController.php, backend/routes/api.php, contracts/openapi.yaml, backend/tests/Feature/ChallengeArchiveTest.php, backend/tests/Feature/ChallengeArchiveApiTest.php, backend/tests/Feature/ChallengeCompletionTest.php, backend/tests/Feature/ChallengeJournalTest.php, backend/tests/Feature/ChallengeWeekDaysTest.php, backend/tests/Feature/ChallengeUseCasesTest.php, backend/tests/Feature/ChallengeApiTest.php, backend/tests/Feature/ChallengePersistenceTest.php, backend/tests/Contract/ChallengeContractTest.php, frontend/src/api/schema.generated.ts, frontend/src/api/challenges.ts, frontend/src/api/__tests__/challenges.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:validate and npm run contract:check in frontend
      - npm run type-check, npm run lint and npm run test:unit -- --run src/api/__tests__/challenges.spec.ts src/views/__tests__/today.spec.ts src/views/__tests__/challenges.spec.ts in frontend
      - ChallengePersistenceTest proves the migration keeps every existing challenge active with archived_on null and PostgreSQL rejects an archived_on before start_date
      - ChallengeArchiveTest covers archive setting archived_on to the account-today of the AccountTimeContext and not the server or device date, archive on the start date, an already archived challenge rejected, target periods effective after archived_on removed while earlier ones, completions and journals stay, replay, reused command ID, stale base_version with the current snapshot, stale data epoch, closed write fence, another owner's challenge as not found, and one row_version and account_revision step per real archive
      - ChallengeCompletionTest, ChallengeJournalTest and ChallengeWeekDaysTest prove a completion or journal write after archived_on is rejected as after_archive with no record, version or account_revision change, every day from start_date to archived_on stays writable including backfill and undo, and the week day history marks days after archived_on not editable with after_archive and has_next false for the archive week
      - ChallengeUseCasesTest proves a metadata edit of an archived challenge is rejected without mutation, the default list returns only active challenges, status=archived returns only archived ones ordered by archived_on descending then id, the detail of an archived challenge carries archived_on, and Today's week progress never includes an archived challenge
      - ChallengeArchiveApiTest, ChallengeApiTest and ChallengeContractTest cover guest 401, another owner's challenge 404, unknown fields and an unknown status value 422, every problem code and archived_on in every challenge response against the OpenAPI schemas
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: owner exact-scope review of a Lead-authored HIGH slice; all nine focused checks and the canonical recipes PASS (33 checks); bounded diff of the 25 changed paths reviewed
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 87e4c4ffe6b78ddc7d53159bd9b3544f55eba438
      risk_context_digest: sha256:4b2eff5dc9533abf443bcbf3124dc596d0195acf945fc69ad232b0f48cb37b88
      reviewer:
        type: human
        vendor: null
        independent: false
  - id: B
    status: reviewed
    baseline_commit: 337ffecf0f5a69d1f7ec390c365df329aa38540d
    checkpoint_commit: c298b434ec83013fb4ae3d24f51db4c9d0117600
    subject_digest: sha256:6c8dd6e8ac2b147f002f95ca9fc400f97f2d289ab4c764dd9fbc574d304b73f8
    changed_paths_sha256: sha256:dd744963372347a2550238eb13feecc21f13a04e967f85bef9a7103b8e784ccd
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-2-5/B-implementation-attempt-2.json
        digest: sha256:43d6f7b8e085f9dc121ffa80f214f7a834ef6dd81813a19011a6cd5f766bc391
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-2-5/B-verification-attempt-2.json
        digest: sha256:c80173c8c7f15fe56dac9346b51d1bf5d4310c8d1a682462a4626480740c4041
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-2-5/B-review-attempt-2.json
        digest: sha256:1c055c90f11714cbfcc7fcf991656ab37a8eb171935f1b790e53755209e578d2
    task_refs: [T-5]
    depends_on: [A]
    executor: agy
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/ChallengeArchiveDialog.vue, frontend/src/components/__tests__/ChallengeArchiveDialog.spec.ts, frontend/src/views/ChallengesView.vue, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/components/ChallengeWeekHistory.vue, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, tests/e2e/challenge-archive.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/ChallengeArchiveDialog.spec.ts src/views/__tests__/challenges.spec.ts src/components/__tests__/ChallengeWeekHistory.spec.ts src/views/__tests__/today.spec.ts in frontend
      - ChallengeArchiveDialog.spec.ts proves the dialog names the challenge, states account-today as the archive date, says it cannot be reopened, that a pending target is cancelled and that history and journals are kept, focuses "Hủy" by default, traps focus, cancelling or Escape sends nothing and changes nothing, and confirming sends one archive with the latest base_version
      - challenges.spec.ts proves a confirmed archive removes the challenge from the active list at once and opens its archived detail, a failed or stale archive keeps it active with a message and no success state, the "Đã lưu trữ" entry lists archived challenges with "Chưa có challenge đã lưu trữ." when empty, the archived detail shows the archived label with its date and offers no edit, archive or reopen action, and the active list, create and edit flows still pass
      - ChallengeWeekHistory.spec.ts proves an archived challenge's history allows backfill, undo and journal edits from the start date to the archive date, shows days after the archive date as not editable with a readable reason, and has no next week after the archive week
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including challenge-archive.spec.ts (archive a challenge after confirmation, it leaves the active list and Today at once, it appears under "Đã lưu trữ" after reload, a day before the archive date can still be backfilled and its journal edited, a day after it offers no action, and no reopen action exists) and the existing challenge e2e
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: independent Lead review of the AGY-authored MEDIUM slice B attempt 2 after the F-25B-1..2 rework; focused type-check, lint and four unit files PASS; full e2e 77 passed, 5 skipped
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: c298b434ec83013fb4ae3d24f51db4c9d0117600
      risk_context_digest: sha256:4b2eff5dc9533abf443bcbf3124dc596d0195acf945fc69ad232b0f48cb37b88
      reviewer:
        type: lead
        vendor: claude
        independent: true
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: 83a51caa68b6af5cdf2d7cc01ac3d14410ccc94d
        checkpoint_commit: fd50abc321139a9788aa933eb3fb1722fcf36727
        subject_digest: sha256:6c8dd6e8ac2b147f002f95ca9fc400f97f2d289ab4c764dd9fbc574d304b73f8
        changed_paths_sha256: sha256:c425d6906e27212798e9a3be2ed78a31fd012c57cb44a0f753c5e7cec34c51ab
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-2-5/B-implementation.json
            digest: sha256:0cdeda7977f7f75b36427a988bf8fd9440b41232f49f05c0b8c228efb526ffe8
    current_attempt:
      attempt_id: 2
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-2-5/B-implementation-attempt-2.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-2-5/B-verification-attempt-2.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-2-5/B-review-attempt-2.json
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-2-5/finalization.json
  receipt_digest: sha256:4b216338481a8660e8f7b092f624059261b9dc08a27c63c39b2cd67d54e74ee7
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:50401af7e9e8f00b665ea8e593fa3f492bf3e031b6358af6a4e00a1d2bbb817d
  implementation_commit_set_digest: sha256:8c67233f2dbd8cc45a2bf23b6f3bbef74ea52c5318d9ae9b4bfc985fb5b9dd37
  final_scoped_tree_digest: sha256:598eb911f545370bf555b037b5f85ab41e22da4b7cb74e7b9c34cfdb651d2179
  prepared_from_head: f49eb003b97be43fbad1c2a872dbc432ce4d087c
human_approval:
  schema_version: 1
  story_id: "2.5"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-11-29T12:46:30.527Z"
  story_normative_digest: "sha256:f8664777f88d6ca2d4aa258a3e0087ad40b454735a7b8364d017308aee8d1080"
  finalization_receipt_digest: "sha256:4b216338481a8660e8f7b092f624059261b9dc08a27c63c39b2cd67d54e74ee7"
  done_gate_summary_digest: "sha256:8c9c43f7cb54bf4dbbb40153735c1c4878b4dd04b2438632e35daa44eb7e866f"
  scope_paths_digest: "sha256:50401af7e9e8f00b665ea8e593fa3f492bf3e031b6358af6a4e00a1d2bbb817d"
  implementation_commit_set_digest: "sha256:8c67233f2dbd8cc45a2bf23b6f3bbef74ea52c5318d9ae9b4bfc985fb5b9dd37"
  final_scope_digest: "sha256:598eb911f545370bf555b037b5f85ab41e22da4b7cb74e7b9c34cfdb651d2179"
  final_scoped_tree_digest: "sha256:598eb911f545370bf555b037b5f85ab41e22da4b7cb74e7b9c34cfdb651d2179"
  approved_review_head: "f4f1745364e02e0d4ad306aca86e17e8f40f06e5"
  approved_commit: "f4f1745364e02e0d4ad306aca86e17e8f40f06e5"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
autopilot:
  schema_version: 1
  authorized_at: "2026-11-29T06:12:24.447Z"
  authorized_plan_digest: sha256:ce805c360446928f243c547b767e00243c757d7540218a530fb0e1a9da56683c
  authorized_head: 000a92bd1c370773022922391629100aab7dce75
  budgets:
    max_slices: 2
    max_rework_per_slice: 3
    max_minutes_per_slice: 120
  lead_vendor: claude
  revoked: false
  time_extensions:
    - slice_id: "A"
      minutes: 90
      granted_at: "2026-11-29T09:00:19.197Z"
---

# Story 2.5 execution plan

Slice A (Lead) adds archive: archived_on with a PostgreSQL bound on the start
date, the archive command under the AD-6 mutation protocol dated by the
server account-today, removal of target periods effective after it, the
archive bound passed into ChallengeDayWindow in every completion and journal
writer and the week day history, the active and archived list filter,
POST /v1/challenges/{id}/archive with the OpenAPI contract, regenerated types
and the extended typed client. Slice A is HIGH, so its review stops for the
owner.

Slice B (AGY) adds the archive confirmation in the challenge detail, the
"Đã lưu trữ" list entry, the archived detail with its label and no edit or
reopen action, and the archive bound in the week history UI. Slice B is MEDIUM
with an AGY executor, so it takes the independent Lead review path.

Lead decisions confirmed by the owner with planning approval on 2026-11-28: an archived
challenge's name and description become read-only, because the UX lists only
history and journal edits for archived challenges; GET /v1/challenges stays
active-only by default so Today needs no change, and archived ones come from
status=archived; archive removes only target periods effective after the
archive date, which is a no-op until Story 3.5 adds pending targets.

Sequencing: this Story follows Story 2.6, whose slice B edits
ChallengeWeekHistory.vue and its tests too. Slice A edits
contracts/openapi.yaml, backend/routes/api.php and schema.generated.ts, which
Stories 4.4, 4.6 and 5.1 also edit, so it starts from a main where the running
Story is integrated.

Every path in each slice scope is anchored by the challenges-backend,
challenges-client or challenge-history-view recipe; anchors of files that do
not exist yet use the empty-blob placeholder, so the slice must create every
listed path. A path that turns out to be unnecessary is a Plan maintenance,
not an omission. Slice A paths are never anchored in the slice B map.

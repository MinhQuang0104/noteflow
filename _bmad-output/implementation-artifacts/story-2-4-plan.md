---
schema_version: 2
story_id: "2.4"
story:
  path: _bmad-output/implementation-artifacts/2-4-ghi-bù-và-sửa-lần-done-sai.md
  normative_digest: sha256:381e7cec3e33829dcf86a6c02c2c5375c316aea4bdd0b58a417dd16af98ee581
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:eeb94cca4c23d7fdb36d0523efb2403829a8289eeed1f2a83f2790c98175cd13
sprint_key: 2-4-ghi-bù-và-sửa-lần-done-sai
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:381e7cec3e33829dcf86a6c02c2c5375c316aea4bdd0b58a417dd16af98ee581
  approved_at: 2026-11-22
readiness:
  status: READY
  story_normative_digest: sha256:381e7cec3e33829dcf86a6c02c2c5375c316aea4bdd0b58a417dd16af98ee581
  dependency_sprint_keys: [2-2-xem-challenge-và-done-nhanh-từ-hôm-nay, 2-3-ghi-và-sửa-journal-tùy-chọn]
current_slice: B
risk:
  level: HIGH
  flags: [security, concurrency, public_contract, shared_boundary]
slices:
  - id: A
    status: reviewed
    baseline_commit: 01ba560725ecda9ed5cfcf58f061e56e975febc3
    checkpoint_commit: a10b21af9373b806dbed744a99bbc18b2cddd97c
    subject_digest: sha256:2b757f58387c034ea522fec85ddd771ee706b4c30ae4b11e2ce530349e66ef64
    changed_paths_sha256: sha256:039ff6984609fe72851c46e95da4fdea6f9e7efefe8a2535013f066a0fb2d11f
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-2-4/A-implementation.json
        digest: sha256:3fbdafce1a1561db54934e0744d54fd7bc35998fe4b347106a9d9527639baed6
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-2-4/A-verification.json
        digest: sha256:3289e55e5517f9c317098b6a39b9a0915d0d9ea571bb91176cc112b92faa990a
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-2-4/A-review.json
        digest: sha256:7ebd02949174a83263a3dea032e173ee5e2f4f345453037af15c39e7f2a2639e
    task_refs: [T-1, T-2, T-3, T-4]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [security, concurrency, public_contract, shared_boundary]
    scope:
      paths: [backend/app/Modules/Challenges/Domain/ChallengeDayWindow.php, backend/app/Modules/Challenges/Application/Commands/MarkCompletionCommand.php, backend/app/Modules/Challenges/Application/UseCases/MarkCompletionUseCase.php, backend/app/Modules/Challenges/Application/UseCases/SaveJournalUseCase.php, backend/app/Modules/Challenges/Application/UseCases/GetChallengeWeekDaysQuery.php, backend/app/Http/Controllers/ChallengeCompletionController.php, backend/app/Http/Controllers/ChallengeWeekDaysController.php, backend/routes/api.php, contracts/openapi.yaml, docs/architecture/daily-record-field-ownership.md, backend/tests/Unit/ChallengeDayWindowTest.php, backend/tests/Feature/ChallengeCompletionTest.php, backend/tests/Feature/ChallengeCompletionApiTest.php, backend/tests/Feature/ChallengeCompletionConcurrencyTest.php, backend/tests/Feature/ChallengeWeekDaysTest.php, backend/tests/Feature/ChallengeWeekDaysApiTest.php, backend/tests/Contract/ChallengeContractTest.php, frontend/src/api/schema.generated.ts, frontend/src/api/challenges.ts, frontend/src/api/__tests__/challenges.spec.ts, frontend/src/views/TodayView.vue, frontend/src/views/__tests__/today.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings, including the unchanged ChallengeJournalTest, ChallengeJournalApiTest and JournalConflictConcurrencyTest
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:validate and npm run contract:check in frontend
      - npm run type-check, npm run lint and npm run test:unit -- --run src/api/__tests__/challenges.spec.ts src/views/__tests__/today.spec.ts in frontend
      - ChallengeDayWindowTest proves the start date and account-today are inside the window, the day before the start date is before_start, the day after account-today is future, a date after a given archive date is after_archive, and malformed or impossible dates (2026-02-30, 2026-1-5, empty) are rejected
      - ChallengeCompletionTest covers Done for account-today, for a past day in the current week and for a day in an earlier week; rejection of the day before the start date, a future day and a malformed date with no record, completion_version, row_version or account_revision change; undo of a Done day that has a journal keeping journal and journal_version and advancing completion_version, row_version and account_revision once; Done of an already Done day and undo of a day that is not Done converging from a stale base without a step; undo of a day without a record creating no record and reporting completion_version 0; an opposite change from a stale base_completion_version raising a version conflict with the current snapshot and no mutation; replay, a reused command ID with another payload, stale data epoch, closed write fence and another owner's challenge
      - ChallengeCompletionConcurrencyTest proves two concurrent identical Done or identical undo commands on the same base leave one completion_version step, and two concurrent opposite commands on the same base leave one winner and one version conflict
      - ChallengeWeekDaysTest covers seven days from Monday to Sunday with is_done, completion_version, has_journal, editable and not_editable_reason, a week containing the start date, the week containing account-today, has_previous false for the start week and has_next false for the account-today week, and owner scope
      - ChallengeCompletionApiTest, ChallengeWeekDaysApiTest and ChallengeContractTest cover guest 401, another owner's challenge 404, unknown fields 422, missing or negative base_completion_version 422, a malformed or non-Monday week_start 422, the 409 version_conflict body with the current completion snapshot, and every success and problem response against the OpenAPI schemas
      - today.spec.ts proves Done sends the current completion_version as base_completion_version and, on a version conflict, refetches and shows the latest saved state with a notice that the action was not applied, never showing Done as saved before the acknowledgement
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: owner exact-scope review of a Lead-authored HIGH slice; canonical challenges-backend, challenges-client, today-view, journal-frontend and challenge-list recipes PASS; full e2e 61 passed, 5 skipped
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: a10b21af9373b806dbed744a99bbc18b2cddd97c
      risk_context_digest: sha256:0ad146d3a0b61c2e49f1273e059c5eaf2646a65e1a1c12ea2a79250a00e9654f
      reviewer:
        type: human
        vendor: null
        independent: false
  - id: B
    status: reviewed
    baseline_commit: 6b99600e00deb03b9d7456677871e4bc0c01a32e
    checkpoint_commit: aad2f2cad1a0148fa00f98e3024408a34feeb124
    subject_digest: sha256:2b757f58387c034ea522fec85ddd771ee706b4c30ae4b11e2ce530349e66ef64
    changed_paths_sha256: sha256:ab2c690624e435f1fe46c98a40f3b1fb4e0a756b7a70ea9cb398af6670a97ce7
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-2-4/B-implementation.json
        digest: sha256:cfa7fac6d895d7001bddde27f7b4e2973e84429dbe431399bac7e7ce6f3cd9bc
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-2-4/B-verification.json
        digest: sha256:acf37397daa6c6374f2bfc3f0fc6cfafb3b7460d6be43d05005e757820e8d829
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-2-4/B-review.json
        digest: sha256:af4dd9a05d7af6b22934cb9047de862aca06bb78076236aa1f8d6137fa51510d
    task_refs: [T-5]
    depends_on: [A]
    executor: lead
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/ChallengeWeekHistory.vue, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, frontend/src/views/ChallengesView.vue, frontend/src/components/ChallengeJournalEditor.vue, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/views/__tests__/journal.spec.ts, frontend/src/views/__tests__/journal-draft-lifecycle.spec.ts, tests/e2e/challenge-history.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/ChallengeWeekHistory.spec.ts src/views/__tests__/challenges.spec.ts src/views/__tests__/journal.spec.ts src/views/__tests__/journal-draft-lifecycle.spec.ts in frontend
      - ChallengeWeekHistory.spec.ts proves the week shows seven labelled day buttons distinguishing today, Done, journal and not editable with a readable reason, previous and next navigation follow has_previous and has_next, "Đánh dấu Done" on a valid day that is not Done sends one completion with the day's completion_version and shows Done only after the acknowledgement, "Bỏ Done" opens a confirmation dialog naming the challenge and the day and saying the journal is kept, cancelling sends nothing, confirming sends one undo, focus returns to the triggering control after the dialog, a not editable day offers no action, and a failed or conflicting change keeps the latest saved state with a notice and a retry
      - challenges.spec.ts, journal.spec.ts and journal-draft-lifecycle.spec.ts prove the detail shows the week history, selecting a day opens the journal editor for that day, and the existing journal draft behavior still passes
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including challenge-history.spec.ts (backfill a past day and see Today and list week progress update, a day before the start date offers no Done, undo a Done day with a journal after confirmation and the journal is still there)
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: owner exact-scope review of a Lead-authored MEDIUM slice; canonical challenge-history-view, challenges-client and journal-frontend recipes and the focused type-check, lint and four declared unit specs PASS; full e2e 67 passed, 5 skipped
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: aad2f2cad1a0148fa00f98e3024408a34feeb124
      risk_context_digest: sha256:0ad146d3a0b61c2e49f1273e059c5eaf2646a65e1a1c12ea2a79250a00e9654f
      reviewer:
        type: human
        vendor: null
        independent: false
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-2-4/finalization.json
  receipt_digest: sha256:8ccf63666a28546a437ccb22c06ff9cddb3bdb5d201b6c7ea5c5911d922864b8
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:4ccec6db16e29092c75d8946cfd579499d0ee40c3055d1f5619f2dd250ebb870
  implementation_commit_set_digest: sha256:928cd3a103b877519574ef218c1167d758054361b56568e427d30df2766ed285
  final_scoped_tree_digest: sha256:2b8b9282dcebb2e9d04188d18a0643ca543df6b4fa21e1a5e70dd7d8feb9b704
  prepared_from_head: 2fca1eafddd795e27acb049d6026c2719f43cbe3
human_approval:
  schema_version: 1
  story_id: "2.4"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-11-28T09:20:15.329Z"
  story_normative_digest: "sha256:381e7cec3e33829dcf86a6c02c2c5375c316aea4bdd0b58a417dd16af98ee581"
  finalization_receipt_digest: "sha256:8ccf63666a28546a437ccb22c06ff9cddb3bdb5d201b6c7ea5c5911d922864b8"
  done_gate_summary_digest: "sha256:0dc08bd554008537290a02614dcbaf17e0db46c8e61b79d8dcce2aadad20e490"
  scope_paths_digest: "sha256:4ccec6db16e29092c75d8946cfd579499d0ee40c3055d1f5619f2dd250ebb870"
  implementation_commit_set_digest: "sha256:928cd3a103b877519574ef218c1167d758054361b56568e427d30df2766ed285"
  final_scope_digest: "sha256:2b8b9282dcebb2e9d04188d18a0643ca543df6b4fa21e1a5e70dd7d8feb9b704"
  final_scoped_tree_digest: "sha256:2b8b9282dcebb2e9d04188d18a0643ca543df6b4fa21e1a5e70dd7d8feb9b704"
  approved_review_head: "3e75df0e8b3f60dc239f003be9925ca23264383c"
  approved_commit: "3e75df0e8b3f60dc239f003be9925ca23264383c"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
autopilot:
  schema_version: 1
  authorized_at: "2026-11-22T03:19:24.964Z"
  authorized_plan_digest: sha256:d2d9297178377f9057f8cb43d61ca1756cfa6f1a33e9b05564aaafa4b7cd5437
  authorized_head: 4b84960a761d2765ffd2f17d9ac3ab48235eba0b
  budgets:
    max_slices: 2
    max_rework_per_slice: 3
    max_minutes_per_slice: 120
  lead_vendor: claude
  revoked: false
  time_extensions:
    - slice_id: "A"
      minutes: 240
      granted_at: "2026-11-22T03:19:39.175Z"
---

# Story 2.4 execution plan

Slice A (Lead) adds the pure ChallengeDayWindow rule and uses it in the
completion and journal writers. It extends the completion writer to Done or
undo any day from the start date to account-today with a required
base_completion_version: a desired state equal to the current state converges,
an opposite change from a stale base is a version conflict with the current
snapshot, and only a real change advances completion_version, row_version and
account_revision. It adds the owner-scoped week day history query and
GET /v1/challenges/{id}/weeks/{week_start}/days, updates the OpenAPI contract,
regenerates types, extends the typed client and makes Today send the base
version and handle a conflict safely. The contract change and its typed
consumers stay in one slice so every checkpoint passes type-check. Slice A is
HIGH, so its review stops for the owner.

Slice B (Lead) adds the week history to challenge detail on top of that
client: day selection, one-action backfill, undo behind a confirmation that
keeps the journal, and the journal editor for the selected day. Story 2.6
replaces the simple conflict notice with the "Đã hoàn thành" / "Chưa hoàn
thành" choice. Slice B is MEDIUM.

Every path in each slice scope is anchored by the challenges-backend,
challenges-client, today-view or challenge-history-view recipe; anchors of
files that do not exist yet use a placeholder blob, so the slice must create
every listed path. A path that turns out to be unnecessary is a Plan
maintenance, not an omission. Slice A paths are never anchored in the slice B
map.

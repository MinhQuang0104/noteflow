---
schema_version: 2
story_id: "2.6"
story:
  path: _bmad-output/implementation-artifacts/2-6-hội-tụ-và-giải-quyết-xung-đột-done.md
  normative_digest: sha256:6533a7b012ffa62b8a20eecb2a117f6a13640dc546794a03c81bbceca17914a1
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:68232a81628fc8a6e52cbd9a4d8f860fbb6e09ac62124a185f4b3b3f4b25b748
sprint_key: 2-6-hội-tụ-và-giải-quyết-xung-đột-done
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:6533a7b012ffa62b8a20eecb2a117f6a13640dc546794a03c81bbceca17914a1
  approved_at: 2026-11-28
readiness:
  status: READY
  story_normative_digest: sha256:6533a7b012ffa62b8a20eecb2a117f6a13640dc546794a03c81bbceca17914a1
  dependency_sprint_keys: [2-4-ghi-bù-và-sửa-lần-done-sai]
current_slice: B
risk:
  level: HIGH
  flags: [concurrency, shared_boundary]
slices:
  - id: A
    status: reviewed
    baseline_commit: 00b19c3f3f07f1e3058f32b691df10960fbd978c
    checkpoint_commit: 7cbc66769b9ffb7ea731f47ad450048a52cc77e4
    subject_digest: sha256:ca3d0eb097767deb5faa60e306d1cbd2f74b59f2110755fbf24b98505b267d7e
    changed_paths_sha256: sha256:bbf0b71b1e6eb8f34d1cb381720c06a346bf07b3d84da76655a305b2aaaddd9a
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-2-6/A-implementation.json
        digest: sha256:e1f28c2630bfbec80fa32d2bc005cfcb40bd38567c229e7313f57ed68b8750fa
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-2-6/A-verification.json
        digest: sha256:505c2d2aeeefcd0d6382ff517496264b3c3b5ada5b66f35c284565cba69f504b
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-2-6/A-review.json
        digest: sha256:2fdc13548502aaeafdb7d51100084e2f4edb9362616248152e316ce0702e6e1d
    task_refs: [T-1, T-2]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [concurrency, shared_boundary]
    scope:
      paths: [frontend/src/stores/completionConflicts.ts, frontend/src/stores/__tests__/completionConflicts.spec.ts, backend/tests/Feature/ChallengeCompletionConcurrencyTest.php, backend/tests/Feature/ChallengeCompletionTest.php]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - npm run type-check, npm run lint and npm run test:unit -- --run src/stores/__tests__/completionConflicts.spec.ts src/views/__tests__/today.spec.ts src/components/__tests__/ChallengeWeekHistory.spec.ts in frontend
      - ChallengeCompletionConcurrencyTest keeps the Story 2.4 proofs that two concurrent identical Done commands and two concurrent identical undo commands from the same base each leave one completion_version step, one account_revision step and no version conflict and that undo keeps journal and journal_version, and proves that after two concurrent opposite commands on one base the losing device's resolution from the conflict snapshot's completion_version with the current epoch applies once with one completion_version step and one account_revision step
      - ChallengeCompletionTest proves a resolution command with the conflict snapshot's completion_version as base and the current epoch applies once and returns the recomputed week_progress, a resolution whose base was overtaken by another change and whose desired state differs from the saved state is a new version_conflict without mutation, and a resolution with a stale epoch is rejected without mutation
      - completionConflicts.spec.ts proves a 409 version_conflict records the intended is_done and the saved snapshot per owner, challenge and local date; the conflict stays across refetches until a choice unless a refetch shows the saved state equal to the intended state, which clears it; a refetch with a newer saved completion_version that still differs from the intended state replaces the snapshot; logout and a data epoch change discard it; choosing the option equal to the saved state sends no request and clears the conflict; choosing the other sends exactly one completion command with a new command_id, the snapshot's completion_version and the current epoch; a second 409 replaces the snapshot with the newer one; and another challenge's or day's conflict is unaffected
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: owner exact-scope review of a Lead-authored HIGH slice; focused completion backend tests, type-check, lint and the three focused unit specs PASS; full backend suite 233 passed
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 7cbc66769b9ffb7ea731f47ad450048a52cc77e4
      risk_context_digest: sha256:40eac4661d27441b51baa2867b8925b5448d0524bd490af96035f32ee676559e
      reviewer:
        type: human
        vendor: null
        independent: false
  - id: B
    status: reviewed
    baseline_commit: 3c25bd6735a473e33c6cfc98032691bbedfb50e4
    checkpoint_commit: 735dfeedaf650bb65a916247735e9f00346204f4
    subject_digest: sha256:ca3d0eb097767deb5faa60e306d1cbd2f74b59f2110755fbf24b98505b267d7e
    changed_paths_sha256: sha256:45950a9c8e7b81368ce73532698720c65f26e47b8ab16bf03b5e17c179e8f5ff
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-2-6/B-implementation-attempt-2.json
        digest: sha256:80b5dcb15875a0ee7cc291583bd44037042bbc29e1f68e925f61c6d70996118d
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-2-6/B-verification-attempt-2.json
        digest: sha256:42f49e90c153cc79442cf819802830c5b3eec849ce1dafe06d40c5ff6470050c
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-2-6/B-review-attempt-2.json
        digest: sha256:7df1f7b70f1381f5a1fe8fd168b8516dd36b3d90f286c28b18086ee8d9cbf78b
    task_refs: [T-3, T-4]
    depends_on: [A]
    executor: agy
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/CompletionConflictDialog.vue, frontend/src/components/__tests__/CompletionConflictDialog.spec.ts, frontend/src/views/TodayView.vue, frontend/src/views/__tests__/today.spec.ts, frontend/src/components/ChallengeWeekHistory.vue, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, frontend/src/views/ChallengesView.vue, frontend/src/views/__tests__/challenges.spec.ts, tests/e2e/done-conflict.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/CompletionConflictDialog.spec.ts src/views/__tests__/today.spec.ts src/components/__tests__/ChallengeWeekHistory.spec.ts src/views/__tests__/challenges.spec.ts src/stores/__tests__/completionConflicts.spec.ts in frontend
      - CompletionConflictDialog.spec.ts proves the dialog names the challenge and the day, shows the latest saved state, offers "Đã hoàn thành" and "Chưa hoàn thành" with no default choice so confirm is disabled until one is chosen, says the journal is kept, traps focus, closes on Escape with no change and returns focus to "Chọn trạng thái"
      - today.spec.ts proves a conflicting Done keeps the latest saved state with the unapplied warning and "Chọn trạng thái" across refetches, choosing "Đã hoàn thành" sends one Done from the snapshot version and updates the row and week progress from the result, choosing "Chưa hoàn thành" sends no request and clears the warning, Today offers no undo control, and Done without a conflict is unchanged
      - ChallengeWeekHistory.spec.ts proves a conflicting backfill or undo on a day keeps the latest saved state with the warning, the dialog resolves it with one request only when the choice differs from the saved state, the week refetches after the resolution, and backfill, undo confirmation and the selected-day journal from Story 2.4 still pass
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including done-conflict.spec.ts with two browser contexts against the real backend on a challenge created on account-today (both mark the same day Done and converge with one count in week progress and no warning; device A marks the day Done and then undoes it in the history while device B's challenge reads are held so it still shows the day not Done at the old completion_version, device B marks it Done from that stale state, sees the unapplied warning and "Chọn trạng thái", and each choice leaves both devices on the same final state and week progress after refetch with the journal of that day kept) and the existing challenge-history.spec.ts
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: independent Lead review of the AGY-authored MEDIUM slice B attempt 2 after the F-26B-1..3 rework; focused type-check, lint and five unit files PASS; full e2e 73 passed, 5 skipped
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 735dfeedaf650bb65a916247735e9f00346204f4
      risk_context_digest: sha256:40eac4661d27441b51baa2867b8925b5448d0524bd490af96035f32ee676559e
      reviewer:
        type: lead
        vendor: claude
        independent: true
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: 62090003750f34a575cc7aebdc9a7e67bc679c55
        checkpoint_commit: 6837d119e5e8fa3459b6d50d8f0816038ffc2b25
        subject_digest: sha256:ca3d0eb097767deb5faa60e306d1cbd2f74b59f2110755fbf24b98505b267d7e
        changed_paths_sha256: sha256:87dca27996b6273f23569d5a284e813dca1e60e03bb84b65c976de97d8d22a6d
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-2-6/B-implementation.json
            digest: sha256:f4accb14cdee0b87e20663a9617414717c0d1b4a1af21b7adb0d3652fc75a829
    current_attempt:
      attempt_id: 2
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-2-6/B-implementation-attempt-2.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-2-6/B-verification-attempt-2.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-2-6/B-review-attempt-2.json
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-2-6/finalization.json
  receipt_digest: sha256:d33e6c3a9e1b6c01e023fb5e6ea02465e823c9cd59ce1b17fb91a36b3dfde5b0
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:3239ab7eb5246a4ec872e1e74a0285e82267db740bf763bcbbeb0e893f9426fd
  implementation_commit_set_digest: sha256:24180272756675544bf9f9288e89e1fd5ae9306480d28ee611575bcaaaff06e7
  final_scoped_tree_digest: sha256:68fe333d341951efcaf7d0bf95f4201873f88ef319ff0f72becf7c337c95489d
  prepared_from_head: 5421117557b463c40f11f6756989f920035dde5f
human_approval:
  schema_version: 1
  story_id: "2.6"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-11-28T15:47:54.742Z"
  story_normative_digest: "sha256:6533a7b012ffa62b8a20eecb2a117f6a13640dc546794a03c81bbceca17914a1"
  finalization_receipt_digest: "sha256:d33e6c3a9e1b6c01e023fb5e6ea02465e823c9cd59ce1b17fb91a36b3dfde5b0"
  done_gate_summary_digest: "sha256:20ae24949ff36b27b75b2f8181b553fbaa8d76015bc26fce9cd72aea5f95a928"
  scope_paths_digest: "sha256:3239ab7eb5246a4ec872e1e74a0285e82267db740bf763bcbbeb0e893f9426fd"
  implementation_commit_set_digest: "sha256:24180272756675544bf9f9288e89e1fd5ae9306480d28ee611575bcaaaff06e7"
  final_scope_digest: "sha256:68fe333d341951efcaf7d0bf95f4201873f88ef319ff0f72becf7c337c95489d"
  final_scoped_tree_digest: "sha256:68fe333d341951efcaf7d0bf95f4201873f88ef319ff0f72becf7c337c95489d"
  approved_review_head: "28d673c63c8cc1b8862491306d96ccce68f66103"
  approved_commit: "28d673c63c8cc1b8862491306d96ccce68f66103"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
autopilot:
  schema_version: 1
  authorized_at: "2026-11-28T13:36:49.936Z"
  authorized_plan_digest: sha256:0cb7d2bf6f5ab5b66a387a847343bfe9337b702e321b88d29b06b9a7a36397b1
  authorized_head: 1caad1a366bf22e14203ff743aa5f1424b0b6c76
  budgets:
    max_slices: 2
    max_rework_per_slice: 3
    max_minutes_per_slice: 120
  lead_vendor: claude
  revoked: false
---

# Story 2.6 execution plan

Slice A (Lead) adds the in-session completion conflict store: a 409 from a
completion command records the intended state and the saved snapshot until the
owner chooses, a refetch that already shows the intended state clears it,
logout and an epoch change discard it, and a choice either closes it with no
request or sends one new command from the snapshot's completion_version with
the current epoch. It also extends the backend tests that prove identical
concurrent Done or undo converge and a resolution applies once with recomputed
week progress. No backend code, contract or client changes, because Story 2.4
built the server rules. Slice A is HIGH, so its review stops for the owner.

Slice B (AGY) adds the completion conflict dialog and wires it into Today and
the challenge history in place of the Story 2.4 notice, keeping the warning
until a choice, plus the two-device e2e. Slice B is MEDIUM with an AGY
executor, so it takes the independent Lead review path.

Lead decisions confirmed by the owner with planning approval on 2026-11-28: no backend
change; only the option that differs from the saved state sends a request, so
Today never sends an undo; a refetch showing the intended state clears the
conflict without asking; the conflict lives only in the session.

Every path in each slice scope is anchored by the completion-conflicts,
challenges-backend, today-view or challenge-history-view recipe; anchors of
files that do not exist yet use the empty-blob placeholder, so the slice must
create every listed path. A path that turns out to be unnecessary is a Plan
maintenance, not an omission. Slice A paths are never anchored in the slice B
map.

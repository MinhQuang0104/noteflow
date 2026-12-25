---
schema_version: 2
story_id: "7.7"
story:
  path: _bmad-output/implementation-artifacts/7-7-đồng-bộ-đúng-ngay-khi-mở-ứng-dụng.md
  normative_digest: sha256:7b43d893d46f74d99befc85de7e4424af2e4440f46d5e4ff9fe25386af161c86
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:c2108287b37d5ec14bfcae865b4af11fee64b2b3bfb59408ffbd8970cd1f4f67
sprint_key: 7-7-đồng-bộ-đúng-ngay-khi-mở-ứng-dụng
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:7b43d893d46f74d99befc85de7e4424af2e4440f46d5e4ff9fe25386af161c86
  approved_at: 2026-12-24
readiness:
  status: READY
  story_normative_digest: sha256:7b43d893d46f74d99befc85de7e4424af2e4440f46d5e4ff9fe25386af161c86
  dependency_sprint_keys: [7-1-ghi-done-đúng-ngày-và-không-lặp-lệnh-cũ, 7-6-lưu-lại-bản-nháp-bị-từ-chối]
current_slice: A
risk:
  level: HIGH
  flags: [concurrency]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4, T-5, T-6]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [concurrency]
    scope:
      paths: [frontend/src/stores/sync.ts, frontend/src/stores/__tests__/sync.spec.ts, frontend/src/api/account.ts, frontend/src/api/__tests__/account.spec.ts, frontend/src/components/AppShell.vue, frontend/src/components/__tests__/AppShell.spec.ts, tests/e2e/cross-device-sync.spec.ts, tests/e2e/backup-restore.spec.ts, tests/e2e/account-time.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - sync.spec.ts proves a coordinator stopped while hidden or offline reads the state of the browser when it starts again and reaches synced, and that one visibilitychange causes one reconcile
      - sync.spec.ts proves the first reconcile refetches when the revision is newer than the loaded context, tells the epoch listeners exactly once and resets the owner queries when the data epoch is newer, and refetches nothing when both are unchanged
      - sync.spec.ts proves a preflight whose refetch is overtaken by an acknowledgement is allowed after one more reconcile, is refused when that one fails, and that the existing test of an older poll against a newer acknowledgement failure passes unchanged
      - sync.spec.ts and account.spec.ts prove an account read without an answer ends after 15 seconds with a sync error, releases a waiting preflight with a refusal, and that the next read succeeds without overlapping
      - AppShell.spec.ts proves with the real auth and sync stores that a 401 poll during a logout which then fails is followed by further polls that end in the signed-out state
      - sync.spec.ts proves the existing case of a connection that drops during a preflight is still refused, with navigator.onLine set to false in the test like in a browser
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including the existing cross-device-sync.spec.ts, backup-restore.spec.ts and account-time.spec.ts
    baseline_commit: c96f3858ed1a92e6553cf2438637fcd93098bfaa
    checkpoint_commit: 1f405f44c80c205a8a54cab0b6cd121abcb9de04
    subject_digest: sha256:9b2383633af1861710941ad39a0f4b25e994c0e36dc02a65e937ed855fcf972e
    changed_paths_sha256: sha256:ae08a914829d6d15d1ef3abfadd0a8adbbe46e62b6bb7f7e998c679b48e06d21
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-7/A-implementation.json
        digest: sha256:f4e3a3a0ab5782c7086e1252a6126691f3682a0f0d0be7b531e6713565fbc833
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-7/A-verification.json
        digest: sha256:16c6e06ceb7728e3c26407da4f0d70a13c36465c8fa3ba1649538d97dd0e6ebb
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-7/A-review.json
        digest: sha256:04c42f77e50df3d377e60ddc3c8a78979768ae5cbda0b116596fcaaa82eb07a3
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 6 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 1f405f44c80c205a8a54cab0b6cd121abcb9de04
      risk_context_digest: sha256:6f706f0f29862f095c4c24aa6292a37193eec68eae045dff79571eb9649622a4
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-7/finalization.json
  receipt_digest: sha256:2cc32855c1a9c93835b8dafef0ca084d0fbf249e46c4b6b4085be2f6f278a0bc
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:030e30bf8d75e335383e4a597624f981b358ab8edd7f0a9bdbd21750c2af7f38
  implementation_commit_set_digest: sha256:758c888e5783a7ff7ea774b929923a742720338c535dc707299b40076dde0b8b
  final_scoped_tree_digest: sha256:de8b8c9ff25fcd1226a9e5e21c8b1310281d4e366645f108be59f8d89007c26d
  prepared_from_head: bb758d4bcda0beb7c66fc76e353a2d1250311304
human_approval:
  schema_version: 1
  story_id: "7.7"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-25T00:34:41.838Z"
  story_normative_digest: "sha256:7b43d893d46f74d99befc85de7e4424af2e4440f46d5e4ff9fe25386af161c86"
  finalization_receipt_digest: "sha256:2cc32855c1a9c93835b8dafef0ca084d0fbf249e46c4b6b4085be2f6f278a0bc"
  done_gate_summary_digest: "sha256:82c68392cc5074f5588223b2ce1680d96c57535d46adf4fafe41fe5ac342d1af"
  scope_paths_digest: "sha256:030e30bf8d75e335383e4a597624f981b358ab8edd7f0a9bdbd21750c2af7f38"
  implementation_commit_set_digest: "sha256:758c888e5783a7ff7ea774b929923a742720338c535dc707299b40076dde0b8b"
  final_scope_digest: "sha256:de8b8c9ff25fcd1226a9e5e21c8b1310281d4e366645f108be59f8d89007c26d"
  final_scoped_tree_digest: "sha256:de8b8c9ff25fcd1226a9e5e21c8b1310281d4e366645f108be59f8d89007c26d"
  approved_review_head: "10157775d3a7e016741df6b85bbf5c71aec75faa"
  approved_commit: "10157775d3a7e016741df6b85bbf5c71aec75faa"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.7 execution plan

One Lead slice, package P6 of the audit fix plan.

The audit marked SY-11, SY-12 and SY-13 as plausible only. A trial on a scratch copy of
7c5d8c26 reproduced SY-11 and SY-13 on the old code. For SY-12 it showed only that
AppShell does not start the coordinator again after a failed logout; the full sequence
with a 401 poll is still to be reproduced, and T-6 says what happens if it cannot be.

Two existing tests changed in the trial. account.spec.ts compares the exact fetch
options and must accept the abort signal. "S14-F01 reconcile-before-write fails closed
if connection drops mid-reconcile" in sync.spec.ts simulates the lost connection only
in the store; start now reads the browser, so the test must set navigator.onLine too.
Its expectation does not change.

T-3 is limited to the preflight on purpose. Running the second reconcile for every poll
broke the existing rule that an older poll does not hide a newer acknowledgement
failure.

Lead decision for the owner to confirm with planning approval: the time limit is 15
seconds and applies only to the account read.

This is the last Story of epics.md. Do not append Stories for package P7 and later
before it is finalized, because its section digest runs to the end of the file.

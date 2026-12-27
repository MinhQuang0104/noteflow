---
schema_version: 2
story_id: "7.18"
story:
  path: _bmad-output/implementation-artifacts/7-18-dọn-code-thừa-và-sửa-tài-liệu-lệch.md
  normative_digest: sha256:99861bee1db876c6de86a44316ec36ead7ca45eca589a33bccf14bdf323f4bae
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:00e71090a8d926e66514552d91ad6db8c03428565fa681d8ebdfd2754fdd538d
sprint_key: 7-18-dọn-code-thừa-và-sửa-tài-liệu-lệch
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:99861bee1db876c6de86a44316ec36ead7ca45eca589a33bccf14bdf323f4bae
  approved_at: 2026-12-25
readiness:
  status: READY
  story_normative_digest: sha256:99861bee1db876c6de86a44316ec36ead7ca45eca589a33bccf14bdf323f4bae
  dependency_sprint_keys: [7-17-danh-sách-ghi-chú-và-giao-diện-dễ-tiếp-cận]
current_slice: A
risk:
  level: MEDIUM
  flags: [time_invariant]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4]
    depends_on: []
    executor: lead
    risk:
      level: MEDIUM
      flags: [time_invariant]
    scope:
      paths: [backend/app/Modules/Challenges/Domain/Progress/ProgressEngine.php, backend/tests/Unit/DailyStreakTest.php, backend/tests/Unit/WeeklyStreakTest.php, backend/tests/Unit/ProgressEngineTest.php, backend/tests/Unit/ArchiveFreezeTest.php, backend/tests/Unit/StreakAnchorTest.php, frontend/src/views/TodayView.vue, frontend/src/views/__tests__/today.spec.ts, frontend/src/views/FoundationView.vue, frontend/src/views/DeepLinkView.vue, frontend/src/views/PrivatePlaceholderView.vue, frontend/src/api/http.ts, frontend/src/api/__tests__/http.spec.ts, frontend/src/api/challenges.ts, frontend/src/api/__tests__/challenges.spec.ts, docs/ux/ux-spec.md, docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - DailyStreakTest and WeeklyStreakTest pass through streaks with their present expected values, and a new case compares the grouped and the old evaluation over five years of generated days before the old one is removed
      - today.spec.ts proves two mounts and unmounts leave one registered reset
      - a recorded search proves the removed files and functions have no use, and npm run build in frontend passes
      - a recorded check proves every link from the Story files to the two documents still resolves
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including foundation.spec.ts and routing.spec.ts
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: 769c33806a868965ba609e33c9613e434ad7d641
        checkpoint_commit: 6a3ffd106153a571e1ef6687ffa4d236b451870a
        subject_digest: sha256:62a5c50283ffbba5d7d7ffd4dba877587103eed481bc29f644c6787ef404e58c
        changed_paths_sha256: sha256:3ccd7e5b8d407a2a99d91405b0a8935219087d6eea237d0c659de36fbe72250d
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-7-18/A-implementation.json
            digest: sha256:346fa57e86eb94ef291fb1dc2750d66f816f81ec7f448c74b106ad2aa80b2c1c
    current_attempt:
      attempt_id: 2
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-7-18/A-implementation-attempt-2.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-7-18/A-verification-attempt-2.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-7-18/A-review-attempt-2.json
    baseline_commit: 64eade1829798fe081c56d8b3885b66ff481fdae
    checkpoint_commit: d1d3d619bee3e423a18883774a0edc2a49a845a7
    subject_digest: sha256:62a5c50283ffbba5d7d7ffd4dba877587103eed481bc29f644c6787ef404e58c
    changed_paths_sha256: sha256:8547f4abd0726736822d86638631544017211875e42f4badb5f428353b80ad7e
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-18/A-implementation-attempt-2.json
        digest: sha256:22ee5367d5848fdf84107e4d89919671e42498a43ae37a6990258784df6c4ef1
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-18/A-verification-attempt-2.json
        digest: sha256:db56bce6873068da4f96709dd09c97c16ef6aafb7e20e03e821247430a8f429a
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-18/A-review-attempt-2.json
        digest: sha256:b4262351f17d55e06e0a331cf6d9d08c697eff58bedd5fb747a180e0152af111
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the MEDIUM slice, 1 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: d1d3d619bee3e423a18883774a0edc2a49a845a7
      risk_context_digest: sha256:a1b0a982c6ce631a7435f0f987827485b1093907ac164ae425d3a9d524ba1720
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-18/finalization.json
  receipt_digest: sha256:c35ac75799a635941039ea1092e63e549cfe353e437707bdd645bd42e6bfd526
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:50780f8001b0e7d2d05827a8166df0f5d6ab5fb7f76cfdedeb7732410a2a7bce
  implementation_commit_set_digest: sha256:779b1a54e146118ca04086893e925260728cf08cb0d2ca2376be2ede6902dcea
  final_scoped_tree_digest: sha256:5bb554eaceb21f30f338913205d356a74a10b51432ab1a9ef32325c9fd72c656
  prepared_from_head: c1947229941f65c5f1f0df47432c3cc0d196def2
human_approval:
  schema_version: 1
  story_id: "7.18"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-27T02:40:28.899Z"
  story_normative_digest: "sha256:99861bee1db876c6de86a44316ec36ead7ca45eca589a33bccf14bdf323f4bae"
  finalization_receipt_digest: "sha256:c35ac75799a635941039ea1092e63e549cfe353e437707bdd645bd42e6bfd526"
  done_gate_summary_digest: "sha256:d3c90f1793afcabd8d06deb7fff5c524b6229a9bdead9fd3b00e3a3a02658810"
  scope_paths_digest: "sha256:50780f8001b0e7d2d05827a8166df0f5d6ab5fb7f76cfdedeb7732410a2a7bce"
  implementation_commit_set_digest: "sha256:779b1a54e146118ca04086893e925260728cf08cb0d2ca2376be2ede6902dcea"
  final_scope_digest: "sha256:5bb554eaceb21f30f338913205d356a74a10b51432ab1a9ef32325c9fd72c656"
  final_scoped_tree_digest: "sha256:5bb554eaceb21f30f338913205d356a74a10b51432ab1a9ef32325c9fd72c656"
  approved_review_head: "62ccaf736d7e7338fb405c6c253c0081584cfe0d"
  approved_commit: "62ccaf736d7e7338fb405c6c253c0081584cfe0d"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.18 execution plan

One Lead slice, the last part of package P14 of the audit fix plan plus the document part
of P13. It changes nothing that the owner can see and can be left out.

This is the last Story of epics.md. Do not append Stories before it is finalized, because
its section digest runs to the end of the file.

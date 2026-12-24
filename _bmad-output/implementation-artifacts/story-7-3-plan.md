---
schema_version: 2
story_id: "7.3"
story:
  path: _bmad-output/implementation-artifacts/7-3-giữ-gốc-phiên-bản-khi-chuyển-vở.md
  normative_digest: sha256:1e8c61d7be9b62c3b2d64a49d9e420d0022af3c5e466efbf2a0b58e493e8aa72
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:8d5c90afb63165d338c31236c8743e645e743fe1b809f99a3a367b4ae9ec22b1
sprint_key: 7-3-giữ-gốc-phiên-bản-khi-chuyển-vở
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:1e8c61d7be9b62c3b2d64a49d9e420d0022af3c5e466efbf2a0b58e493e8aa72
  approved_at: 2026-12-24
readiness:
  status: READY
  story_normative_digest: sha256:1e8c61d7be9b62c3b2d64a49d9e420d0022af3c5e466efbf2a0b58e493e8aa72
  dependency_sprint_keys: [6-4-khóa-ghi-và-phục-hồi-sau-kết-quả-import-chưa-rõ]
current_slice: A
risk:
  level: HIGH
  flags: [concurrency]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [concurrency]
    scope:
      paths: [frontend/src/stores/noteDrafts.ts, frontend/src/stores/__tests__/noteDrafts.spec.ts, frontend/src/views/__tests__/notes.spec.ts, tests/e2e/note-conflict.spec.ts, tests/e2e/note-move-delete.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - noteDrafts.spec.ts proves a blocked draft moved with an answer that carries a newer content_version and another body keeps its text, sends its next save with the old content_version, ends in a conflict on the 409, and choosing the saved version shows the remote text in the target notebook
      - noteDrafts.spec.ts proves the same old base is kept for a draft with a running autosave timer and for a draft with a save in flight
      - noteDrafts.spec.ts proves a clean draft moved with a newer content_version shows the title and body of the answer as saved, and its next edit sends that content_version
      - noteDrafts.spec.ts proves a save the server ran before the move but acknowledged after it leaves the draft saved in the target notebook, and one more edit sends the content_version of that save and is accepted without a conflict
      - noteDrafts.spec.ts proves a 409 that arrives after the move answer opens a conflict in the target notebook, choosing the local version sends exactly one content save at the snapshot content_version, choosing the saved version sends none, and a snapshot changed again on the server opens a new conflict
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including note-conflict.spec.ts (device B has an unsaved edit its write check refused, device A saves the same note, B moves the note and saves, B gets the conflict choice in the target notebook and the text of A is still stored until B chooses) and the existing note-move-delete.spec.ts
    baseline_commit: 4712abe27f49c9b45873806777806a69d81d0711
    checkpoint_commit: e0093720141a840235ed2a69f869746cc42d092b
    subject_digest: sha256:e5cf181d8a2c1a8c9e56b05706daef29cec45f84c8efcab4265ca6e94b1fc8a4
    changed_paths_sha256: sha256:ea61f377afb0741a415c2cb1a19daf8c64a3eed229395440f031806742800108
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-3/A-implementation.json
        digest: sha256:431187a4b5a7575b08c6b92cb8174ccc03766d0f4065c4ac1275b5bc07e790a5
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-3/A-verification.json
        digest: sha256:c3a4fdbe6c5a17c0e2aa64c671cc4d60cc0e28b7e0acb0aa75e73e8dc5b3fa86
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-3/A-review.json
        digest: sha256:73efc4bb74687efda1a75201ae380f20a0bdd88ef0858b8b85033786d99030c5
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 4 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: e0093720141a840235ed2a69f869746cc42d092b
      risk_context_digest: sha256:6f706f0f29862f095c4c24aa6292a37193eec68eae045dff79571eb9649622a4
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-3/finalization.json
  receipt_digest: sha256:c07b0bbd074165d8ea3149626efdb2fa651b84c7d6abdfcec62b7598f97dc57c
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:1374c842a586fc6ffdf25e4cfa08a676b9be083311b49855e36949b70db93bec
  implementation_commit_set_digest: sha256:eb14d14fa2f138983b95aa6ffc741a1711deeb5355882e366e0fbbe0e8b77d39
  final_scoped_tree_digest: sha256:9017d32d3368e63c8d5256b69e454e248652f24c26465b69a0b7f35e1c7f47a7
  prepared_from_head: b72ebc6b7f8f4ac298db8ba930170d8154bf17f4
human_approval:
  schema_version: 1
  story_id: "7.3"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-24T04:51:26.454Z"
  story_normative_digest: "sha256:1e8c61d7be9b62c3b2d64a49d9e420d0022af3c5e466efbf2a0b58e493e8aa72"
  finalization_receipt_digest: "sha256:c07b0bbd074165d8ea3149626efdb2fa651b84c7d6abdfcec62b7598f97dc57c"
  done_gate_summary_digest: "sha256:5d9bc4c158a3d67791bffd03560c4205d95b86462f22d35632b6d3a4ec035bc0"
  scope_paths_digest: "sha256:1374c842a586fc6ffdf25e4cfa08a676b9be083311b49855e36949b70db93bec"
  implementation_commit_set_digest: "sha256:eb14d14fa2f138983b95aa6ffc741a1711deeb5355882e366e0fbbe0e8b77d39"
  final_scope_digest: "sha256:9017d32d3368e63c8d5256b69e454e248652f24c26465b69a0b7f35e1c7f47a7"
  final_scoped_tree_digest: "sha256:9017d32d3368e63c8d5256b69e454e248652f24c26465b69a0b7f35e1c7f47a7"
  approved_review_head: "e0520011d5c94b1b2e8a76fa502fd6037c3514cf"
  approved_commit: "e0520011d5c94b1b2e8a76fa502fd6037c3514cf"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.3 execution plan

One Lead slice changes three places in the note draft store. T-1 and T-2 are the two
parts of the audit fix for NT-03; T-1 alone would create false conflicts.

T-3 differs from the audit text on purpose. The audit proposed to use the acknowledged
note as the conflict snapshot. A trial on a scratch copy of cd36f481 showed that this
fails together with T-1: the acknowledged note now keeps the old content base, so both
choices are still refused as stale. Combining the content of the refused snapshot with
the notebook and row version of the move passed all five trial cases, and no existing
test had to change.

If the note was edited remotely again after that snapshot, the local choice is sent on
the older content_version, the server refuses it and a new conflict opens. Nothing is
overwritten.

The concurrency flag turns soft test scope off, so notes.spec.ts and both e2e specs are
listed although only noteDrafts.spec.ts and note-conflict.spec.ts are expected to change.

Lead decision for the owner to confirm with planning approval: a clean draft takes the
remote text at the moment of the move, as a normal list refresh already does today.

Package P7 (Notes convergence) must not start before Stories 7.2 and 7.3 are done.

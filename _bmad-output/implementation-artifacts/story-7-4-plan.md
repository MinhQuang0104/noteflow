---
schema_version: 2
story_id: "7.4"
story:
  path: _bmad-output/implementation-artifacts/7-4-giữ-bản-nháp-khi-ghi-chú-đổi-vở-hoặc-bị-xóa-từ-xa.md
  normative_digest: sha256:32b9da92ef6780d4248582cd7df98e372ba51fc02899e6ce28ec51fbd5eb40ea
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:3ba58dd44684619ef6e94b8f1604954dfb612c6da8382478693b23513a8d00a4
sprint_key: 7-4-giữ-bản-nháp-khi-ghi-chú-đổi-vở-hoặc-bị-xóa-từ-xa
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:32b9da92ef6780d4248582cd7df98e372ba51fc02899e6ce28ec51fbd5eb40ea
  approved_at: 2026-12-24
readiness:
  status: READY
  story_normative_digest: sha256:32b9da92ef6780d4248582cd7df98e372ba51fc02899e6ce28ec51fbd5eb40ea
  dependency_sprint_keys: [7-3-giữ-gốc-phiên-bản-khi-chuyển-vở]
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
      paths: [frontend/src/stores/noteDrafts.ts, frontend/src/stores/__tests__/noteDrafts.spec.ts, frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, tests/e2e/note-conflict.spec.ts, tests/e2e/note-move-delete.spec.ts, tests/e2e/note-autosave.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - noteDrafts.spec.ts proves a blocked draft missing from a fresh list sends exactly one save, a 404 marks it remote-deleted with its text kept and nothing sent afterwards, and a 200 that names another notebook leaves it saved in that notebook
      - noteDrafts.spec.ts proves a conflict whose snapshot names another notebook survives a list of the old notebook, belongs to the new notebook and can be settled by either choice, and that the local choice for a note deleted meanwhile ends remote-deleted without a new note
      - noteDrafts.spec.ts proves a list of the target notebook moves a blocked, dirty or conflicting draft there without changing its content_version, an older list of the old notebook does not move it back, a draft marked remote-deleted becomes a conflict when its note is listed again, and a quarantined draft is not changed
      - notes.spec.ts proves the same editor element keeps the focus and the selected notebook follows when a save answer names another notebook, for a notebook with no cached list, with a cached list that lacks the note, and for one that is not in the notebook list yet
      - notes.spec.ts proves a remote-deleted draft that is neither listed nor open has a row and an announcement button, both open its notice with the text, also when its notebook is gone, and discarding it removes both
      - notes.spec.ts proves the rename form sends the row_version it was opened with after the notebook list was refreshed
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including note-conflict.spec.ts (device A moves a note while device B types in it, B keeps typing in the same editor and both parts of the text are stored in the target notebook; device A deletes a note whose edit on B is not saved, B shows the notice after its save and the note count stays unchanged) and the existing note-move-delete.spec.ts and note-autosave.spec.ts
    baseline_commit: 4220cc7e4b23d1663de858f00ba9a93de46cff7e
    checkpoint_commit: 5a737db11877d8043515763615a613f9ae361fc3
    subject_digest: sha256:3de0ba01652ee3ff6fd87b8f6e7d4836aef6514a498b94723a6e0968bad29ac7
    changed_paths_sha256: sha256:7dd424a0bf8080694550f839a4dc78695edae4f702c5072317aea0897d0079ae
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-4/A-implementation.json
        digest: sha256:6f7af6237d047a679b4a570ea3373334c8cfc7815a64a89749109eddee6c925c
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-4/A-verification.json
        digest: sha256:7188073f62cd5c7ea7bd4eeda5db3554040e972303fad6ca4cfe4717d06f12aa
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-4/A-review.json
        digest: sha256:a5ee39d6722f6b2f181be238b6c826baf93aa33311a9824946d4c18bdf11faa9
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 5 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 5a737db11877d8043515763615a613f9ae361fc3
      risk_context_digest: sha256:6f706f0f29862f095c4c24aa6292a37193eec68eae045dff79571eb9649622a4
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-4/finalization.json
  receipt_digest: sha256:8c4b6ed3eaf153068003b6fc07da01b6471985e1000bc2eb0374e5266978f5d1
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:c174f7f43f08546c0f1bbb3e4954d9c262ed1f8e84a8ebda026f69e697b508a5
  implementation_commit_set_digest: sha256:cc87cabca0b1bce571be5611d823fb2a8742c4c352de4a552121fda2dee13c33
  final_scoped_tree_digest: sha256:8a5ae648a24b7891b6de5ae67cd149cb470ebc9a86853a42ec93812441ddb66a
  prepared_from_head: 3bfb8d213d74adf8c8c33d75612cec7f152ef69e
human_approval:
  schema_version: 1
  story_id: "7.4"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-25T00:33:59.732Z"
  story_normative_digest: "sha256:32b9da92ef6780d4248582cd7df98e372ba51fc02899e6ce28ec51fbd5eb40ea"
  finalization_receipt_digest: "sha256:8c4b6ed3eaf153068003b6fc07da01b6471985e1000bc2eb0374e5266978f5d1"
  done_gate_summary_digest: "sha256:d6ca6719779d9344ba02db50dfb5f87f8dab7807ee4d58b2221b8f199b83ef9c"
  scope_paths_digest: "sha256:c174f7f43f08546c0f1bbb3e4954d9c262ed1f8e84a8ebda026f69e697b508a5"
  implementation_commit_set_digest: "sha256:cc87cabca0b1bce571be5611d823fb2a8742c4c352de4a552121fda2dee13c33"
  final_scope_digest: "sha256:8a5ae648a24b7891b6de5ae67cd149cb470ebc9a86853a42ec93812441ddb66a"
  final_scoped_tree_digest: "sha256:8a5ae648a24b7891b6de5ae67cd149cb470ebc9a86853a42ec93812441ddb66a"
  approved_review_head: "59ba75bf2c2207b4921e0d43bf3db0d03d00eb7c"
  approved_commit: "59ba75bf2c2207b4921e0d43bf3db0d03d00eb7c"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.4 execution plan

One Lead slice changes the note draft store and NotesView. It is package P4 of the audit
fix plan.

A trial on a scratch copy of 7c5d8c26 passed for every case above that it covered (six
store cases, five view cases), and each of them failed on the old code. Exactly two
existing tests changed, both because they pin the replaced rule: "marks an unsaved
draft remote-deleted and drops a clean one when a list refetch no longer holds the
note" in noteDrafts.spec.ts and "a list refetch without a note that has an unsaved
draft shows the remote-delete notice with the text read-only" in notes.spec.ts. They
must now expect the save to decide.

T-2 follows a note only when the notebook differs. A first trial that also took the
newer row_version inside the same notebook broke the rule that a refetch never touches
a dirty draft.

Owner decision 4 of the audit (2026-12-24) replaces the sentence of the Story 4.5 plan
that a list refetch without an unsaved note is a remote delete. The 404 rule and the
read-only notice of Story 4.5 stay.

Lead decisions for the owner to confirm with planning approval: the selected notebook
follows the open note to its new notebook without asking; an open conflict stays a
conflict when its note is missing from the list, and a deletion is shown only after the
owner chooses a version.

Package P7 (Notes convergence) must not start before this Story is done.

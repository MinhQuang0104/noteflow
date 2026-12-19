---
schema_version: 2
story_id: "4.5"
story:
  path: _bmad-output/implementation-artifacts/4-5-giải-quyết-conflict-note-và-remote-delete.md
  normative_digest: sha256:e19f539cbb42764a01a07b8df043c6a4383be1a41a57f0e0c4d8684fb79fe374
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:e4a673574a22866ba71ecd92bc37600944ba3ebf363f77e810336bbb1d378a9f
sprint_key: 4-5-giải-quyết-conflict-note-và-remote-delete
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:e19f539cbb42764a01a07b8df043c6a4383be1a41a57f0e0c4d8684fb79fe374
  approved_at: 2026-11-28
readiness:
  status: READY
  story_normative_digest: sha256:e19f539cbb42764a01a07b8df043c6a4383be1a41a57f0e0c4d8684fb79fe374
  dependency_sprint_keys: [4-4-chuyển-và-xóa-note-an-toàn]
current_slice: B
risk:
  level: HIGH
  flags: [concurrency, shared_boundary]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [concurrency, shared_boundary]
    scope:
      paths: [frontend/src/stores/noteDrafts.ts, frontend/src/stores/__tests__/noteDrafts.spec.ts, frontend/src/api/notes.ts, frontend/src/api/__tests__/notes.spec.ts, backend/tests/Feature/NoteMoveDeleteTest.php]
    verification_obligations:
      - npm run type-check, npm run lint and npm run test:unit -- --run src/stores/__tests__/noteDrafts.spec.ts src/api/__tests__/notes.spec.ts src/views/__tests__/notes.spec.ts in frontend
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - noteDrafts.spec.ts proves a 409 version_conflict keeps the local title and body and stores the saved snapshot with its content_version, stops automatic retry and never marks the note saved, a saved snapshot equal to the draft converges to saved without a conflict, and an edit during the conflict stays in the draft without resolving it
      - noteDrafts.spec.ts proves choosing the saved version replaces the draft with the snapshot and marks it saved with no request, choosing the local version sends exactly one content save of the whole draft with the snapshot's content_version as base_version, a second 409 after that choice shows a new conflict with the newer snapshot, a resolution with a stale content_version or client revision sends nothing and cancels, and an unknown outcome replays the identical frozen command before any newer save
      - noteDrafts.spec.ts proves a 404 on a content save, or a list refetch without a note whose draft is unsaved, marks the draft remote-deleted with its title and body kept, no create, update or retry is ever sent for it afterwards, a clean draft of a deleted note is dropped, another note's saves are unaffected, and logout clears remote-deleted drafts
      - notes.spec.ts proves the notes client reports a 404 on a content save as a not-found error distinct from network and validation errors
      - noteDrafts.spec.ts proves a draft quarantined for another auth generation or data epoch stays quarantined with its title and body kept, conflict resolution and remote-delete marking never change its status or release it, and no request is sent for it
      - NoteMoveDeleteTest proves a content update and the replay of a command after the note is deleted return not found or the stored acknowledgement and never insert a note, and the note count stays unchanged
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: ea411850a175a89bb4a5a698fbb41e46da416a68
        checkpoint_commit: 4d2c09d50edd63d09769cd1d5acf9f60fe62d622
        subject_digest: sha256:d0a985d48f675ec7efcfa0b09fa0596fbbe41da5ac8595f7b1f3f73df8866e16
        changed_paths_sha256: sha256:245405576b7867d091f42902021276d29de5f211ec0f636c7c6d7a005450d96e
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-4-5/A-implementation.json
            digest: sha256:d909bbd856e50d480c5cf76533cbb2072bb989d34a985a94377cc4808b4cb4b9
    current_attempt:
      attempt_id: 2
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-4-5/A-implementation-attempt-2.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-4-5/A-verification-attempt-2.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-4-5/A-review-attempt-2.json
    baseline_commit: 561f68f909c8103f6219b4a344ad951bca62ea60
    checkpoint_commit: bcfcf99b773595f48021a38f6abd7b0b6347ce24
    subject_digest: sha256:d0a985d48f675ec7efcfa0b09fa0596fbbe41da5ac8595f7b1f3f73df8866e16
    changed_paths_sha256: sha256:83b716896643caf8b298faf3a418be096fcbd030b43f13e2b5543f3cbf09956b
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-4-5/A-implementation-attempt-2.json
        digest: sha256:51f18ab4fcf226cd0d7b4bc017863492ca930241b257fca4a0c109cb3d0df9e2
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-4-5/A-verification-attempt-2.json
        digest: sha256:583bfae9add63b1daa0ade5aaa5e2461e70af64b49332220f1b8de782c3a63e7
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-4-5/A-review-attempt-2.json
        digest: sha256:38c57d00e170bef7d47724452ee7f2d9daf6a2de5693f25501b8ba55dd3dda56
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 2 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: bcfcf99b773595f48021a38f6abd7b0b6347ce24
      risk_context_digest: sha256:40eac4661d27441b51baa2867b8925b5448d0524bd490af96035f32ee676559e
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
  - id: B
    status: reviewed
    task_refs: [T-4]
    depends_on: [A]
    executor: claude
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/NoteConflictDialog.vue, frontend/src/components/__tests__/NoteConflictDialog.spec.ts, frontend/src/components/NoteEditor.vue, frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, tests/e2e/note-conflict.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/NoteConflictDialog.spec.ts src/views/__tests__/notes.spec.ts src/components/__tests__/ContentConflictDialog.spec.ts in frontend
      - NoteConflictDialog.spec.ts proves the dialog labels "Bản trên thiết bị này" and "Bản đã lưu", shows each title and body in full with scrolling, places them side by side on a wide viewport and stacked on a narrow one, has no default choice so confirm is disabled until one is chosen, traps focus, closes on Escape without a change, and emits the choice with the snapshot's content_version and the draft's client revision
      - notes.spec.ts proves a conflict shows a notice in the affected editor and a marker on its list row, the dialog opens only from that note and never over another open note, choosing the saved version shows the saved text marked saved, choosing the local version shows "Đã lưu" only after the acknowledgement, a remote-deleted note shows the notice with its text read-only, the copy action copies title and body, closing asks to discard the draft and then removes the note from the view, and the unchanged journal conflict dialog test still passes
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including note-conflict.spec.ts with two browser contexts (both edit the same note, the later save shows the conflict, each choice saves the chosen snapshot and the other device converges after refetch; one device deletes the note while the other is typing, the typing device shows the remote-delete notice with its text and no note is recreated after reload on either device)
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: 84166b64b87998e47c8141ecc57e378d5a4457e9
        checkpoint_commit: ffa4cba5df6caa0212698e2e18fff027e1dc6ed9
        subject_digest: sha256:d0a985d48f675ec7efcfa0b09fa0596fbbe41da5ac8595f7b1f3f73df8866e16
        changed_paths_sha256: sha256:50aa0571f8627e0b680d67f963b26679e289c5b510b343e1b96d62e1561ac6db
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-4-5/B-implementation.json
            digest: sha256:b3188da0ed8c2460ba255410fcbc685ea1eda1a5a08edfc282ace66e33fedc76
    current_attempt:
      attempt_id: 2
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-4-5/B-implementation-attempt-2.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-4-5/B-verification-attempt-2.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-4-5/B-review-attempt-2.json
    baseline_commit: dbc086ae5197ab3a5c3d5e963a02eb8a97e48fae
    checkpoint_commit: 9324f52c9ffe34649b60f6eeb7e9c3df92b98b1d
    subject_digest: sha256:d0a985d48f675ec7efcfa0b09fa0596fbbe41da5ac8595f7b1f3f73df8866e16
    changed_paths_sha256: sha256:9c89af20b0e0207b92cd77aae8b6767f1f069bfab90f5e4027b99ebdae32e0a7
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-4-5/B-implementation-attempt-2.json
        digest: sha256:9edcc9e896d6467baa8dc892fe5eec40f1d60c8fe1caee4c6da06db9c53bfe80
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-4-5/B-verification-attempt-2.json
        digest: sha256:f22929e1e14ac0302eb2597e1d87ec33c3edf625dee2ab8a8fa23605dd13bcf6
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-4-5/B-review-attempt-2.json
        digest: sha256:ce78a7b85434dc2db76c5eb583130d4b9b341f9dcb675cf2a17c6170f17f6c2e
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the Claude worker-authored MEDIUM slice, 2 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 9324f52c9ffe34649b60f6eeb7e9c3df92b98b1d
      risk_context_digest: sha256:40eac4661d27441b51baa2867b8925b5448d0524bd490af96035f32ee676559e
      reviewer:
        type: lead
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-4-5/finalization.json
  receipt_digest: sha256:d9b1f3aac109c9dfc08bb4de18b118475ad50637095a421bf703acf84e23629f
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:8910e2d369d331eba7aa495a021dd279cd6c8bd41ec4e60075e96edf2b6f749a
  implementation_commit_set_digest: sha256:e3130410935b2c414904af2c4ebcb76afe26977ab20eac0abd951ba24867ea18
  final_scoped_tree_digest: sha256:985d916db55b4ddde9141df3122cf5c3c444092140054904a5d48d1334341d34
  prepared_from_head: de167acb27875583cc83e77299df199068189281
human_approval:
  schema_version: 1
  story_id: "4.5"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-19T14:49:12.979Z"
  story_normative_digest: "sha256:e19f539cbb42764a01a07b8df043c6a4383be1a41a57f0e0c4d8684fb79fe374"
  finalization_receipt_digest: "sha256:d9b1f3aac109c9dfc08bb4de18b118475ad50637095a421bf703acf84e23629f"
  done_gate_summary_digest: "sha256:1633efa5a10c54f896aa33984c24e16d20acecacaeb5a557003497e0bb7607a0"
  scope_paths_digest: "sha256:8910e2d369d331eba7aa495a021dd279cd6c8bd41ec4e60075e96edf2b6f749a"
  implementation_commit_set_digest: "sha256:e3130410935b2c414904af2c4ebcb76afe26977ab20eac0abd951ba24867ea18"
  final_scope_digest: "sha256:985d916db55b4ddde9141df3122cf5c3c444092140054904a5d48d1334341d34"
  final_scoped_tree_digest: "sha256:985d916db55b4ddde9141df3122cf5c3c444092140054904a5d48d1334341d34"
  approved_review_head: "e10ab3a45f31a6b45759d7eabf50650ce0917078"
  approved_commit: "e10ab3a45f31a6b45759d7eabf50650ce0917078"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 4.5 execution plan

Slice A (Lead) extends the noteDrafts store with the D-05 whole-note conflict:
a 409 keeps the draft and the saved snapshot side by side, the owner's choice
is bound to the snapshot's content_version and the draft's client revision as
in the Story 1.6 journal flow, choosing the local version sends one content
save from that version, and a server change after the choice leads to a new
conflict. It adds the remote-delete state: a 404 or a missing note with an
unsaved draft keeps the text in the session and stops every write for it, and
a backend test proves an update or replay never recreates a deleted note.
Slice A is HIGH, so its review stops for the owner.

Slice B (Claude worker) adds the note conflict dialog, the conflict notice and list
marker, and the remote-delete notice with read-only text, copy and close.
Slice B is MEDIUM with a Claude worker executor, so it takes the independent Lead review
path.

Lead decisions confirmed by the owner with planning approval on 2026-11-28: a new
NoteConflictDialog is added instead of changing the journal ContentConflictDialog,
so the journal flow stays untouched; a saved snapshot equal to the draft
converges without a dialog; a remote-deleted draft is read-only with copy and
close, and no "save as new note" action, because D-05 marks recreate as new
behaviour; a list refetch that drops a note with an unsaved draft is treated as
a remote delete.

Decision (owner, 2026-12-14, carrying the Story 4.3 decision of 2026-12-13 on
AI review finding F-3): recovering a draft quarantined for a changed data epoch
is not part of this Story. A data epoch changes only after a successful
restore, and Story 6.4 owns what happens to old drafts then (epics.md, Story
6.4: quarantine old drafts and refetch before writes reopen). This Story adds
no recovery for a quarantined draft and must keep the Story 4.3 quarantine
invariant: the conflict and remote-delete states never apply to a quarantined
draft, never release it and never send it. No acceptance criterion changes.

Re-check before start: this Plan was written at the owner's request before
Stories 4.3 and 4.4 are built. Before start_story, compare slice A with the
built noteDrafts store and the Story 4.4 delete flow, and update the Plan as a
maintenance if names or states differ.

Every path in each slice scope is anchored by the note-drafts, notes-client,
notes-backend or notes-view recipe; anchors of files that do not exist yet use
the empty-blob placeholder, so the slice must create every listed path. A path
that turns out to be unnecessary is a Plan maintenance, not an omission.
Slice A paths are never anchored in the slice B map.

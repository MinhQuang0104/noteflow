---
schema_version: 2
story_id: "4.4"
story:
  path: _bmad-output/implementation-artifacts/4-4-chuyển-và-xóa-note-an-toàn.md
  normative_digest: sha256:d513fa1c05485ed739240909ce2be28ee981b5747ca07e055518fd4154233384
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:8d221cce57f865a1a83b45cfa813d709f40b696971dd842bb277c8d9d0887700
sprint_key: 4-4-chuyển-và-xóa-note-an-toàn
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:d513fa1c05485ed739240909ce2be28ee981b5747ca07e055518fd4154233384
  approved_at: 2026-11-28
readiness:
  status: READY
  story_normative_digest: sha256:d513fa1c05485ed739240909ce2be28ee981b5747ca07e055518fd4154233384
  dependency_sprint_keys: [4-3-chỉnh-sửa-tự-lưu-và-chuyển-note-không-gián-đoạn]
current_slice: B
risk:
  level: HIGH
  flags: [security, concurrency, migration, public_contract, destructive]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4, T-5]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [security, concurrency, migration, public_contract, destructive]
    scope:
      paths: [backend/database/migrations/2026_11_28_020000_add_component_versions_to_notes_table.php, backend/app/Modules/Notes/Application/Commands/MoveNoteCommand.php, backend/app/Modules/Notes/Application/Commands/DeleteNoteCommand.php, backend/app/Modules/Notes/Application/UseCases/MoveNoteUseCase.php, backend/app/Modules/Notes/Application/UseCases/DeleteNoteUseCase.php, backend/app/Modules/Notes/Application/UseCases/UpdateNoteUseCase.php, backend/app/Modules/Notes/Application/UseCases/CreateNoteUseCase.php, backend/app/Modules/Notes/Application/UseCases/GetNoteListQuery.php, backend/app/Http/Controllers/NoteController.php, backend/routes/api.php, contracts/openapi.yaml, backend/tests/Feature/NoteMoveDeleteTest.php, backend/tests/Feature/NoteMoveDeleteApiTest.php, backend/tests/Feature/NoteUseCasesTest.php, backend/tests/Feature/NoteConcurrencyTest.php, backend/tests/Feature/NotePersistenceTest.php, backend/tests/Feature/NoteApiTest.php, backend/tests/Feature/NoteSearchTest.php, backend/tests/Feature/NotebookPersistenceTest.php, backend/tests/Contract/NoteContractTest.php, frontend/src/api/schema.generated.ts, frontend/src/api/notes.ts, frontend/src/api/__tests__/notes.spec.ts, frontend/src/stores/noteDrafts.ts, frontend/src/stores/__tests__/noteDrafts.spec.ts, frontend/src/views/__tests__/notes.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings, including the notebook tests
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:validate and npm run contract:check in frontend
      - npm run type-check, npm run lint and npm run test:unit -- --run src/api/__tests__/notes.spec.ts src/stores/__tests__/noteDrafts.spec.ts src/views/__tests__/notes.spec.ts in frontend
      - NotePersistenceTest proves the migration keeps every existing note with content_version equal to its row_version and membership_version 1, and PostgreSQL still restricts deleting a notebook that has notes and rejects a note in another owner's notebook
      - NoteUseCasesTest proves a content update checks and advances content_version and row_version and leaves membership_version, and a content update based on the content_version still succeeds after a move of the same note
      - NoteMoveDeleteTest covers a move to another notebook of the owner keeping ID, title, body and content_version and advancing membership_version, row_version and account_revision once, the source and target note_count, a move to the current notebook converging without a step, an unknown or foreign target notebook as not found, a stale base_membership_version returning the current snapshot with no change, a delete removing the row with no trash or soft-delete state, a delete with a stale base_content_version or base_membership_version returning the current snapshot without deleting, replay and reused command ID for both commands, stale data epoch, closed write fence and another owner's note
      - NoteConcurrencyTest proves a concurrent move and content save of the same note both succeed on their own versions, two concurrent moves on the same base leave one winner and one version conflict, and a concurrent delete and content save leave either the deleted note or the saved note with a refused stale delete, never a partial state
      - NoteMoveDeleteApiTest, NoteApiTest and NoteContractTest cover guest 401, another owner's note or notebook 404, unknown fields 422, missing or negative versions 422, every problem code and the content_version and membership_version fields in every note response against the OpenAPI schemas
      - noteDrafts.spec.ts proves content saves send content_version as base_version, a move runs beside an in-flight content save and keeps the draft on the same note ID, a successful move moves the note between notebook list caches and note counts, a delete cancels the pending save, waits for an in-flight save and sends the acknowledged versions, the draft and caches are dropped only after the delete is acknowledged, and a failed, stale or unknown move or delete keeps the note, its notebook and its draft and never reports success
    baseline_commit: 3f45a2d31d14ebea3f7c0bf865166b858b8eb2fc
    checkpoint_commit: 5f8c020f61067102282ba5846ca057c826e0b700
    subject_digest: sha256:ed8f861b187ceefb357fd143e5fca6a7d4636f6c3936150824bd4521c2f32536
    changed_paths_sha256: sha256:c34e5f6308c9fa26768debeee3b55a9a7439ed1fa92a72ce91a2002b3bc672da
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-4-4/A-implementation.json
        digest: sha256:69feee90e831aa0b0fced9cd7606ebceb04c1fd6c2bb4e6d1f7e114fea488aff
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-4-4/A-verification.json
        digest: sha256:6bc609d21ef89fd9de6da1a8b56c6add66409d741c38f9cd7951413b9f9ffd7b
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-4-4/A-review.json
        digest: sha256:264b342090b66cfb12e7e5414ea99d8de0085ec5e774b5fccb09f1b3f16294bf
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 26 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 5f8c020f61067102282ba5846ca057c826e0b700
      risk_context_digest: sha256:c68a31bf1eda81537feedd1300095cb9fa7d471d2b3f28542ebba36f9e8de150
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
  - id: B
    status: reviewed
    task_refs: [T-6]
    depends_on: [A]
    executor: claude
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/NoteMoveDialog.vue, frontend/src/components/NoteDeleteDialog.vue, frontend/src/components/__tests__/NoteMoveDialog.spec.ts, frontend/src/components/__tests__/NoteDeleteDialog.spec.ts, frontend/src/components/NoteEditor.vue, frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, tests/e2e/note-move-delete.spec.ts, tests/e2e/helpers/db-helper.php, tests/e2e/quick-note.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/NoteMoveDialog.spec.ts src/components/__tests__/NoteDeleteDialog.spec.ts src/views/__tests__/notes.spec.ts in frontend
      - NoteMoveDialog.spec.ts proves the dialog lists only the other notebooks of the owner, "Chuyển" is disabled until a target is chosen, cancelling or Escape sends nothing, confirming sends one move, focus is trapped while open and returns to the note menu on close, and a failure shows that the note was not moved
      - NoteDeleteDialog.spec.ts proves the dialog names the note label and notebook and says there is no trash, adds a warning that the unsaved draft will be lost only when the note has one, focuses "Hủy" by default, traps focus, cancelling or Escape sends nothing and changes nothing, and confirming sends one delete
      - notes.spec.ts proves the editor header menu offers "Chuyển đến…" and "Xóa ghi chú", a successful move keeps the editor open with its draft and switches the list context to the target notebook, a failed or stale move keeps the note in the source notebook with its draft and no success message, a confirmed delete selects the adjacent note or the empty notebook state and moves focus there, and a failed delete keeps the note, its draft and the selection
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including note-move-delete.spec.ts (move a note with an unsaved edit and see it in the target notebook with its text after reload, cancel a delete and see no change, delete a note with a draft after the draft warning and see it gone after reload with focus on the adjacent note) and the existing notes e2e
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: a0d1b0707618d50c25186c3df3e6b4ed9e42e271
        checkpoint_commit: 051f7a3b80b145cd624d186a71e88eac1e3fb9a3
        subject_digest: sha256:ed8f861b187ceefb357fd143e5fca6a7d4636f6c3936150824bd4521c2f32536
        changed_paths_sha256: sha256:0e8d94a01e05d8d1f109d8e7380569e909cd4a180a5591fbd4bff73a59c6323a
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-4-4/B-implementation.json
            digest: sha256:4c1b1013f44dff913f53204f57cb53b9f8f1034ad000e5bf8f471f24685aa4b1
    current_attempt:
      attempt_id: 2
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-4-4/B-implementation-attempt-2.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-4-4/B-verification-attempt-2.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-4-4/B-review-attempt-2.json
    baseline_commit: eaefd3b269f55dfacf2d913ab3c6b007578743ed
    checkpoint_commit: 9d70111f8864db58a7f9a3be3e5faa25e44669f7
    subject_digest: sha256:ed8f861b187ceefb357fd143e5fca6a7d4636f6c3936150824bd4521c2f32536
    changed_paths_sha256: sha256:c904048a73730107c709ca8328e0791a0ba3eae59f363a58653b4951096c108b
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-4-4/B-implementation-attempt-2.json
        digest: sha256:b32f21279097c307c2f0a9fbe69212a053ddaab8e24c5c2a2957b3b1ad673eec
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-4-4/B-verification-attempt-2.json
        digest: sha256:4f6b216795d3be802771e58ec6bc2afc8e7f9fcc3e29f4c7f922a4d0243fd191
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-4-4/B-review-attempt-2.json
        digest: sha256:2fa2a7df180cf4f6e3268c06d1f5c31be0ec907703c0f2b1e5f3bdb80a3774f2
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the Claude worker-authored MEDIUM slice, 1 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 9d70111f8864db58a7f9a3be3e5faa25e44669f7
      risk_context_digest: sha256:c68a31bf1eda81537feedd1300095cb9fa7d471d2b3f28542ebba36f9e8de150
      reviewer:
        type: lead
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-4-4/finalization.json
  receipt_digest: sha256:5525db2117c7c8831a3dbce84c30cfaea5a75e500b84c34b40a5936d7b071209
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:2b5cce9bee7f32e909fad6541dea6b598effcb6e9cb620de7a48afb75bd81569
  implementation_commit_set_digest: sha256:93de09c5c4f95691d747484918ed32a0f04a320caaf0b8eda585381bbd651643
  final_scoped_tree_digest: sha256:e7a4a8106a0f47455cdac2c0efb9853e8eac852bddc12ea7deaca6a1036f89a5
  prepared_from_head: acfecd3ae19e45ba360c7749b976a90aa0d4b31d
human_approval:
  schema_version: 1
  story_id: "4.4"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-19T09:19:39.166Z"
  story_normative_digest: "sha256:d513fa1c05485ed739240909ce2be28ee981b5747ca07e055518fd4154233384"
  finalization_receipt_digest: "sha256:5525db2117c7c8831a3dbce84c30cfaea5a75e500b84c34b40a5936d7b071209"
  done_gate_summary_digest: "sha256:b363fcfcecd0a93bc4aadab79eee95595855106d0c3c832806c19cf3c38d0177"
  scope_paths_digest: "sha256:2b5cce9bee7f32e909fad6541dea6b598effcb6e9cb620de7a48afb75bd81569"
  implementation_commit_set_digest: "sha256:93de09c5c4f95691d747484918ed32a0f04a320caaf0b8eda585381bbd651643"
  final_scope_digest: "sha256:e7a4a8106a0f47455cdac2c0efb9853e8eac852bddc12ea7deaca6a1036f89a5"
  final_scoped_tree_digest: "sha256:e7a4a8106a0f47455cdac2c0efb9853e8eac852bddc12ea7deaca6a1036f89a5"
  approved_review_head: "27b3ecbc669fcbc1c29c056b0a2641773a8df127"
  approved_commit: "27b3ecbc669fcbc1c29c056b0a2641773a8df127"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
autopilot:
  schema_version: 1
  authorized_at: "2026-12-15T05:17:23.694Z"
  authorized_plan_digest: sha256:c88962bfc6dac5f5086492d5a96d51f3bb3cf66b449771cff55dc96bf94e0e19
  authorized_head: e6b5664ecdf174022422a78ff009251a3887a55d
  budgets:
    max_slices: 2
    max_rework_per_slice: 3
    max_minutes_per_slice: 240
  lead_vendor: claude
  revoked: false
---

# Story 4.4 execution plan

Slice A (Lead) splits the note version as the approved D-05 conflict matrix
requires: content_version for title and body, membership_version for the
notebook, row_version kept as the whole-resource revision. It adds the move and
delete commands under the AD-6 mutation protocol with their component version
checks, POST /v1/notes/{id}/move and DELETE /v1/notes/{id} with the OpenAPI
contract, regenerated types, moveNote and deleteNote in the typed client, and
the noteDrafts store changes for content_version, move and delete. The contract
change and its typed consumers stay in one slice so every checkpoint passes
type-check. Slice A is HIGH, so its review stops for the owner.

Slice B (Claude worker) adds the note menu in the editor header and the move and delete
dialogs on top of that store, with focus handling and the draft warning.
Slice B is MEDIUM with a Claude worker executor, so it takes the independent Lead review
path.

Lead decisions confirmed by the owner with planning approval on 2026-11-28: content_version
and membership_version are added here because Story 4.2 shipped only
row_version, and without them a move would make an autosave of the same note
fail as stale; PATCH keeps the field name base_version, documented as the
content_version, so no consumer field is renamed; a move to the current
notebook converges without a step; a stale move or delete only keeps the note
and its draft with a notice, and Story 4.5 owns the choice and the remote
delete rules.

Plan maintenance (Lead, night chain, 2026-12-15): the two new notes columns and
the two required Note fields break three existing consumer tests that assert the
exact notes columns or build Note objects, so slice A also edits NoteSearchTest,
NotebookPersistenceTest and the notes view spec (adding the two fields only).
No acceptance criterion changes.

Sequencing: this Story follows Stories 4.3 and 4.6. Its migration is ordered
after the Story 4.6 search migration, and slice A edits NoteController,
routes, contracts/openapi.yaml, NoteContractTest, notes.ts and
schema.generated.ts that Story 4.6 slice A also edits, so it starts from a main
that contains Story 4.6.

Every path in each slice scope is anchored by the notes-backend, notes-client,
note-drafts or notes-view recipe; anchors of files that do not exist yet use
the empty-blob placeholder, so the slice must create every listed path. A path
that turns out to be unnecessary is a Plan maintenance, not an omission.
Slice A paths are never anchored in the slice B map.

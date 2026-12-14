---
schema_version: 2
story_id: "4.6"
story:
  path: _bmad-output/implementation-artifacts/4-6-tìm-và-mở-note-đã-lưu.md
  normative_digest: sha256:eac23cc396ffae3f0b22ae56c0600c00a0c4d25356529d4775bf96634458b34f
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:dfb460edc1fc1a8ecce7f073c9f8c5d9c7c3acc0bb10f88dc3ab20a6496cc38e
sprint_key: 4-6-tìm-và-mở-note-đã-lưu
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:eac23cc396ffae3f0b22ae56c0600c00a0c4d25356529d4775bf96634458b34f
  approved_at: 2026-11-28
readiness:
  status: READY
  story_normative_digest: sha256:eac23cc396ffae3f0b22ae56c0600c00a0c4d25356529d4775bf96634458b34f
  dependency_sprint_keys: [4-2-tạo-quick-note-với-title-tùy-chọn, 4-3-chỉnh-sửa-tự-lưu-và-chuyển-note-không-gián-đoạn]
current_slice: B
risk:
  level: HIGH
  flags: [security, migration, public_contract, shared_boundary]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [security, migration, public_contract, shared_boundary]
    scope:
      paths: [backend/database/migrations/2026_11_28_010000_add_search_to_notes_table.php, backend/app/Modules/Notes/Application/UseCases/SearchNotesQuery.php, backend/app/Http/Controllers/NoteController.php, backend/routes/api.php, contracts/openapi.yaml, backend/tests/Feature/NoteSearchTest.php, backend/tests/Feature/NoteSearchApiTest.php, backend/tests/Contract/NoteContractTest.php, frontend/src/api/schema.generated.ts, frontend/src/api/notes.ts, frontend/src/api/__tests__/notes.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings, including the unchanged NoteUseCasesTest, NoteApiTest, NotePersistenceTest and ChallengeJournalTest
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:validate and npm run contract:check in frontend
      - npm run type-check, npm run lint and npm run test:unit -- --run src/api/__tests__/notes.spec.ts in frontend
      - NoteSearchTest proves "HOC TIENG ANH" finds a note whose saved title is "Học tiếng Anh" and another whose saved body contains it, "đi học" and "DI HOC" match each other, every token must match (AND) and as a whole token ("hoc" does not match "học2" or "họcsinh"), a challenge journal containing the words is never returned, another owner's note is never returned, results carry note ID, notebook ID and name, label, a plain-text snippet from the saved body and the saved row_version, an update is searchable with its new text and no longer with the old text, ordering is rank then updated_at descending then id, and at most 50 results are returned
      - NoteSearchTest proves the migration keeps existing notes searchable without a backfill step, the normalization routine is immutable and used by both the index and the query, and the GIN index exists on the search vector
      - NoteSearchApiTest and NoteContractTest cover guest 401, a blank or whitespace-only query 422, a query of 200 characters accepted and of 201 characters 422, an unknown query parameter 422 and every success and problem response against the OpenAPI schemas
      - notes.spec.ts proves searchNotes sends the trimmed query, aborts a superseded request through its signal and validates the response shape
    baseline_commit: fbdf7c7e2299e87df511dce4b0dbba03324924d1
    checkpoint_commit: 371e3a9984fffd2096317bfaa5f01d003f476682
    subject_digest: sha256:dbf2755eb50f9c2489c891d8f45265e10c9d87168a2e80872ad0f13940c10ba5
    changed_paths_sha256: sha256:7bfe56c058ac6938ba63204f19733de5f16162e8b65eedf112d7b5a3b8d4df8f
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-4-6/A-implementation.json
        digest: sha256:4d25a293502f57683af07d92b85fa8c0cd333164a3d7b0a1da02a1e21c06256b
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-4-6/A-verification.json
        digest: sha256:b57cdbd2fc935eee8c06ac2fcf05834e1d370991dd76125e859a54d4377aeda8
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-4-6/A-review.json
        digest: sha256:aa27909074962b7a5793480fed392e9ac916cd6f69eaea29f0ed11a3b665f696
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 11 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 371e3a9984fffd2096317bfaa5f01d003f476682
      risk_context_digest: sha256:12e96ca9e4e09bf35c4bcbba3df0a43d7b28baae946d3de6a4f741e98ee6b03d
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
  - id: B
    status: reviewed
    task_refs: [T-4, T-5]
    depends_on: [A]
    executor: claude
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/NoteSearchOverlay.vue, frontend/src/components/__tests__/NoteSearchOverlay.spec.ts, frontend/src/components/AppShell.vue, frontend/src/components/__tests__/AppShell.spec.ts, frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, tests/e2e/note-search.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/components/__tests__/NoteSearchOverlay.spec.ts src/components/__tests__/AppShell.spec.ts src/views/__tests__/notes.spec.ts in frontend
      - NoteSearchOverlay.spec.ts proves opening focuses the query field labelled as searching every saved note, an empty query shows a prompt and sends no request, results show label, notebook and snippet as plain text, no match shows an empty state that offers no note creation, a slower earlier response arriving after a later one is discarded and the latest results stay, Up/Down move the active result with aria-activedescendant, Enter or click opens the active result, and Escape closes the overlay and returns focus to the control that opened it
      - AppShell.spec.ts proves the header search button and Ctrl/Cmd+K open the overlay from any private page, the shortcut is ignored while the overlay is already open, and opening a result navigates to the /notes deep link with the result's notebook and note
      - notes.spec.ts proves the /notes deep link from a search result selects that notebook and note, shows the note's draft when one exists, otherwise its current saved version even when it is newer than the result's row_version, and falls back to the list for an unknown or foreign note
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including note-search.spec.ts (accent and case-insensitive whole-token search finds title and body matches and not journal text, the keyboard flow opens the right note in the right notebook, Escape returns focus) and its 1,000 short-note fixture, which records the time from the last keystroke to visible results with the browser and device and marks the one-second target met or not met without failing on a miss
    baseline_commit: 24da197af8438c820cca5293601cc1e6566f6ba1
    checkpoint_commit: b25baa7466bb6940864403049d411b8ab84c0c00
    subject_digest: sha256:dbf2755eb50f9c2489c891d8f45265e10c9d87168a2e80872ad0f13940c10ba5
    changed_paths_sha256: sha256:f91627690469b4b5348239a5efa2c8a92799a19eacf053f6c41ae15f969d158b
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-4-6/B-implementation.json
        digest: sha256:6acf1c7603cb7ac2b1b9f41e9bf3791c6ba0a563d44e6047217ae142e059a9d8
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-4-6/B-verification.json
        digest: sha256:a59e45ef109ef5764a36ef999727bc600cc66ea3973237f90f61a8745bbc2299
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-4-6/B-review.json
        digest: sha256:407292c63dd86b45903e07b2650a3f75bc67eba02c5315b2df72943a62a8a169
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the Claude worker-authored MEDIUM slice, 8 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: b25baa7466bb6940864403049d411b8ab84c0c00
      risk_context_digest: sha256:12e96ca9e4e09bf35c4bcbba3df0a43d7b28baae946d3de6a4f741e98ee6b03d
      reviewer:
        type: lead
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-4-6/finalization.json
  receipt_digest: sha256:c0deccd9c49bdac0c349af9290dc4f5aa60c669e8bdafee1d96942dc6b19e936
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:56ebd88ad58be3257e8f120a7668ae3d630720c642823720440f25d460da851f
  implementation_commit_set_digest: sha256:744fcdd5a2f23ea91e0b67013d3ef054679557c4ee6402f18a2371ff09e7c0f2
  final_scoped_tree_digest: sha256:0c286bd7240ab6c5fbe9491afd54959a8efb7a9a570228fbf0e9c2580b1710d3
  prepared_from_head: b0387b1448bb25fe96b27b4294f2356558ef43a6
human_approval:
  schema_version: 1
  story_id: "4.6"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-14T14:20:12.285Z"
  story_normative_digest: "sha256:eac23cc396ffae3f0b22ae56c0600c00a0c4d25356529d4775bf96634458b34f"
  finalization_receipt_digest: "sha256:c0deccd9c49bdac0c349af9290dc4f5aa60c669e8bdafee1d96942dc6b19e936"
  done_gate_summary_digest: "sha256:73dcb55a63621b3600e5b794e1d8d8afad5acd9115b5b2ba93dfbd8bf3ef0fdc"
  scope_paths_digest: "sha256:56ebd88ad58be3257e8f120a7668ae3d630720c642823720440f25d460da851f"
  implementation_commit_set_digest: "sha256:744fcdd5a2f23ea91e0b67013d3ef054679557c4ee6402f18a2371ff09e7c0f2"
  final_scope_digest: "sha256:0c286bd7240ab6c5fbe9491afd54959a8efb7a9a570228fbf0e9c2580b1710d3"
  final_scoped_tree_digest: "sha256:0c286bd7240ab6c5fbe9491afd54959a8efb7a9a570228fbf0e9c2580b1710d3"
  approved_review_head: "4a0ddee811ad83302363e57baeac0b069d6bf270"
  approved_commit: "4a0ddee811ad83302363e57baeac0b069d6bf270"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 4.6 execution plan

Slice A (Lead) adds saved-note search as AD-10 prescribes: a migration that
enables unaccent and creates one versioned immutable normalization routine
(NFC, lower case, unaccent with đ/Đ), a stored tsvector over the normalized
title and body with the simple configuration and a GIN index, the owner-scoped
Notes module search query with whole-token AND matching, and
GET /v1/notes/search with the OpenAPI contract, regenerated types and
searchNotes in the typed notes client. Slice A is HIGH, so its review stops for
the owner.

Slice B (Claude worker) adds the search overlay opened from the header button and
Ctrl/Cmd+K, current-results-only display, keyboard navigation, and opening a
result through the Story 4.3 /notes deep link. Its e2e carries the 1,000
short-note fixture that measures and reports the one-second target. Slice B is
MEDIUM with a Claude worker executor, so it takes the independent Lead review path.

Lead decisions confirmed by the owner with planning approval on 2026-11-28: Story 4.3 is
an added dependency because opening a result reuses its deep link and draft
store; the performance fixture runs on the local stack with Chromium and
records a miss instead of failing, because DEP-005 and DEP-006 are still open;
search returns at most 50 results and accepts a query of at most 200
characters, both stated in the contract; matching stays whole-token AND as the
Epic AC fixes, without prefix or substring matching.

Sequencing: slice A edits contracts/openapi.yaml and
frontend/src/api/schema.generated.ts, which Story 2.4 slice A also edits, so
this Story starts only after Story 2.4 is integrated into main.

Every path in each slice scope is anchored by the notes-backend, notes-client
or notes-view recipe; anchors of files that do not exist yet use the
empty-blob placeholder, so the slice must create every listed path. A path that
turns out to be unnecessary is a Plan maintenance, not an omission. Slice A
paths are never anchored in the slice B map.

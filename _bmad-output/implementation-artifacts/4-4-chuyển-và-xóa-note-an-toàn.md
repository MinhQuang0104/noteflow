---
story_id: "4.4"
title: Chuyển và xóa note an toàn
status: done
---

# Story 4.4: Chuyển và xóa note an toàn

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want chuyển hoặc xóa note có kiểm soát, So that tôi tổ chức lại mà không tạo bản sao hay xóa nhầm.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-11-28 with two slices (A component versions, move and delete commands, API, contract, typed client and draft store, HIGH, Lead; B note menu, move and delete dialogs, MEDIUM, AGY), and the separate content_version and membership_version that the approved conflict matrix requires, so a move never conflicts with an autosave of the same note; the owner also confirmed that PATCH keeps base_version as the content_version, a move to the current notebook converges without a step, and a stale move or delete only keeps the note and its draft with a notice.
- dependencies: Story 4.3, ready-for-dev, which must be done before this Story starts; Story 4.6 is planned to run first and is not a dependency.
- prerequisites: Story 4.2 notes table, NoteLabel, note list, create and update; Story 4.3 noteDrafts store, non-blocking switching and the /notes query; Story 4.1 notebooks and note_count; Story 2.1 account revision, data epoch, write state and command ledger; the DELETE /v1/notebooks/{id} JSON-body command as the precedent for a delete command.
- api: POST /v1/notes/{id}/move with command_id, data_epoch, base_membership_version and notebook_id; DELETE /v1/notes/{id} with command_id, data_epoch, base_content_version and base_membership_version in the JSON body; PATCH /v1/notes/{id} keeps base_version, now compared with content_version; every note snapshot adds content_version and membership_version.
- scope: FR-027 (delete with confirmation, hard delete, no trash) and FR-028 (move keeping content in exactly one notebook), UX-DR7 (move and delete with confirmation and draft warning) and UX-DR16 (dialog focus, trap and focus after delete), following the D-05 conflict matrix. Story 4.5 owns the whole-note conflict choice, a save that meets a remote delete and the no-recreate rule; here a stale move or delete only keeps the note where it is with its draft and says it changed elsewhere. Notebook delete rules stay as Story 4.1 built them.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** note tồn tại **When** chuyển sang vở khác **Then** giữ identity/content, thuộc đúng một vở và các list cập nhật.
- AC-2: **Given** move lỗi hoặc stale **When** server từ chối **Then** note ở vở cũ, draft được giữ và UI không báo thành công.
- AC-3: **Given** yêu cầu delete **When** chưa xác nhận **Then** không đổi dữ liệu; sau xác nhận xóa hard-delete và không có trash.
- AC-4: **Given** note có draft **When** xác nhận delete **Then** cảnh báo nêu draft sẽ mất và focus trả về vị trí hợp lệ.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2, AC-3]: Add content_version and membership_version to the notes table, backfilling content_version from row_version and membership_version as 1 so existing notes and their saved versions stay valid; a content save checks and advances content_version, a move checks and advances membership_version, and row_version stays the whole-resource revision for invalidation.
- [ ] T-2 [AC-1, AC-2]: Add the Notes module move use case under the account lock, open write state, data epoch, command ledger and base_membership_version: the target must be a notebook of the same owner, the note keeps its ID, title, body and content_version, a move to its current notebook converges without a step, a stale base_membership_version returns the current snapshot, and a real move advances membership_version, row_version and account_revision once.
- [ ] T-3 [AC-3]: Add the Notes module delete use case under the same protocol with base_content_version and base_membership_version: either stale version returns the current snapshot without deleting, success hard-deletes the row with no trash or soft-delete column, an identical retry replays the stored acknowledgement, and another owner's or an unknown note is not found.
- [ ] T-4 [AC-1, AC-2, AC-3]: Expose POST /v1/notes/{id}/move and DELETE /v1/notes/{id} through the versioned OpenAPI contract, add content_version and membership_version to the note schema and document that PATCH base_version is the content_version, with problem details for validation, unknown or foreign notebook, stale version with the current snapshot, stale epoch, write fence and idempotency reuse; regenerate frontend types and add moveNote and deleteNote to the typed notes client with API and contract tests.
- [ ] T-5 [AC-1, AC-2, AC-3, AC-4]: Extend the noteDrafts store: content saves use content_version as base; a move runs as its own command beside any content save, keeps the draft on the same note ID and, on success, moves the note between notebook list caches and note counts; a delete cancels the note's pending save, waits for an in-flight save to settle, sends the acknowledged versions and drops the draft and caches only after success; a failed, stale or unknown move or delete keeps the note, its notebook and its draft; cover it with store unit tests.
- [ ] T-6 [AC-1, AC-2, AC-3, AC-4]: Add a note menu in the editor header with "Chuyển đến…" and "Xóa ghi chú": the move dialog lists the other notebooks and confirms with "Chuyển", keeps the editor open and switches the list context to the target notebook on success, and on failure says the note was not moved; the delete dialog names the note label and notebook, says there is no trash, warns that the unsaved draft will be lost when one exists, focuses "Hủy" by default, traps focus and closes on Escape without change, and after a confirmed delete selects the adjacent note or the empty notebook state and moves focus there; add dialog unit tests and a move-and-delete e2e and collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (a migration, owner-scoped versioned concurrent writes including a destructive hard delete, a public API/OpenAPI contract and the client draft store ordering); MEDIUM for slice B (UI consumer of the slice A client and store with new dialogs and focus handling, no contract change).
- invariant: A note belongs to exactly one notebook of its owner at every commit; a move never copies, recreates or changes title, body or content_version.
- invariant: Content saves, moves and deletes check their own component versions; a move does not make an in-flight content save of the same note stale, and a delete is refused when either component changed since the versions it sent.
- invariant: Every note mutation keeps the account lock, write-state fence, data epoch and command ledger; each real change advances account_revision exactly once and a converging or replayed command does not.
- invariant: A delete is a hard delete with no trash, restore or soft-delete state; nothing is deleted before the owner confirms.
- boundary: The client drops a draft only after the server acknowledged the delete; a failed, stale or unknown move or delete never reports success and keeps the draft.
- boundary: All reads and writes are owner-scoped; another owner's note or notebook is not found.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-44-chuyển-và-xóa-note-an-toàn
- product: docs/product/prd.md#fr-027
- product: docs/product/prd.md#fr-028
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-4--modules-own-data-and-mutations-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-7--per-note-in-session-draft-state-machine-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-13--relational-invariants-and-target-timeline-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-15--phptypescript-api-contract-ownership-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-PROPOSAL.md#5-api-architecture-đề-xuất
- ux: docs/ux/ux-spec.md#pf-05-tổ-chức-và-xóa-ghi-chú
- ux: docs/ux/ux-spec.md#51-notes-workspace
- ux: docs/ux/ux-spec.md#84-challenge-biểu-mẫu-và-hành-động-có-hậu-quả
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-4-4/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-4-4/A-verification.json (sha256:6bc609d21ef89fd9de6da1a8b56c6add66409d741c38f9cd7951413b9f9ffd7b); _bmad-output/implementation-artifacts/receipts/story-4-4/B-verification-attempt-2.json (sha256:4f6b216795d3be802771e58ec6bc2afc8e7f9fcc3e29f4c7f922a4d0243fd191)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-4-4/A-verification.json (sha256:6bc609d21ef89fd9de6da1a8b56c6add66409d741c38f9cd7951413b9f9ffd7b); _bmad-output/implementation-artifacts/receipts/story-4-4/B-verification-attempt-2.json (sha256:4f6b216795d3be802771e58ec6bc2afc8e7f9fcc3e29f4c7f922a4d0243fd191)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-4-4/A-verification.json (sha256:6bc609d21ef89fd9de6da1a8b56c6add66409d741c38f9cd7951413b9f9ffd7b); _bmad-output/implementation-artifacts/receipts/story-4-4/B-verification-attempt-2.json (sha256:4f6b216795d3be802771e58ec6bc2afc8e7f9fcc3e29f4c7f922a4d0243fd191)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-4-4/A-verification.json (sha256:6bc609d21ef89fd9de6da1a8b56c6add66409d741c38f9cd7951413b9f9ffd7b); _bmad-output/implementation-artifacts/receipts/story-4-4/B-verification-attempt-2.json (sha256:4f6b216795d3be802771e58ec6bc2afc8e7f9fcc3e29f4c7f922a4d0243fd191)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** note tồn tại **When** chuyển sang vở khác **Then** giữ identity/content, thuộc đúng một vở và các list cập nhật.
- Evidenced behavior: **Given** move lỗi hoặc stale **When** server từ chối **Then** note ở vở cũ, draft được giữ và UI không báo thành công.
- Evidenced behavior: **Given** yêu cầu delete **When** chưa xác nhận **Then** không đổi dữ liệu; sau xác nhận xóa hard-delete và không có trash.
- Evidenced behavior: **Given** note có draft **When** xác nhận delete **Then** cảnh báo nêu draft sẽ mất và focus trả về vị trí hợp lệ.

### File List

- backend/app/Http/Controllers/NoteController.php
- backend/app/Modules/Notes/Application/Commands/DeleteNoteCommand.php
- backend/app/Modules/Notes/Application/Commands/MoveNoteCommand.php
- backend/app/Modules/Notes/Application/UseCases/CreateNoteUseCase.php
- backend/app/Modules/Notes/Application/UseCases/DeleteNoteUseCase.php
- backend/app/Modules/Notes/Application/UseCases/GetNoteListQuery.php
- backend/app/Modules/Notes/Application/UseCases/MoveNoteUseCase.php
- backend/app/Modules/Notes/Application/UseCases/UpdateNoteUseCase.php
- backend/database/migrations/2026_11_28_020000_add_component_versions_to_notes_table.php
- backend/routes/api.php
- backend/tests/Contract/NoteContractTest.php
- backend/tests/Feature/NoteApiTest.php
- backend/tests/Feature/NoteConcurrencyTest.php
- backend/tests/Feature/NoteMoveDeleteApiTest.php
- backend/tests/Feature/NoteMoveDeleteTest.php
- backend/tests/Feature/NotePersistenceTest.php
- backend/tests/Feature/NoteSearchTest.php
- backend/tests/Feature/NoteUseCasesTest.php
- backend/tests/Feature/NotebookPersistenceTest.php
- contracts/openapi.yaml
- frontend/src/api/__tests__/notes.spec.ts
- frontend/src/api/notes.ts
- frontend/src/api/schema.generated.ts
- frontend/src/components/NoteDeleteDialog.vue
- frontend/src/components/NoteEditor.vue
- frontend/src/components/NoteMoveDialog.vue
- frontend/src/components/__tests__/NoteDeleteDialog.spec.ts
- frontend/src/components/__tests__/NoteMoveDialog.spec.ts
- frontend/src/stores/__tests__/noteDrafts.spec.ts
- frontend/src/stores/noteDrafts.ts
- frontend/src/views/NotesView.vue
- frontend/src/views/__tests__/notes.spec.ts
- tests/e2e/helpers/db-helper.php
- tests/e2e/note-move-delete.spec.ts
- tests/e2e/quick-note.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

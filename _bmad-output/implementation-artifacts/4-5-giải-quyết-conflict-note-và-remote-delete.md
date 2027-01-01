---
story_id: "4.5"
title: Giải quyết conflict note và remote delete
status: done
---

# Story 4.5: Giải quyết conflict note và remote delete

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want kiểm soát thay đổi note đồng thời, So that draft không bị ghi đè hoặc tự tái tạo note đã xóa.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-11-28, written at the owner's request before Stories 4.3 and 4.4 are built, with two slices (A conflict and remote-delete states in the draft store, HIGH, Lead; B note conflict dialog and remote-delete notice, MEDIUM, AGY), no new endpoint, and a re-check of the Plan against the built noteDrafts store before start; the owner also confirmed a separate NoteConflictDialog, convergence without a dialog when the saved snapshot equals the draft, a read-only remote-deleted draft with copy and close and no save-as-new action, and a list refetch that drops a note with an unsaved draft treated as a remote delete.
- dependencies: Story 4.4, ready-for-dev, which must be done before this Story starts; Stories 4.3 and 4.6 come before it.
- prerequisites: Story 4.2 PATCH /v1/notes/{id} 409 version_conflict carrying the current snapshot; Story 4.3 noteDrafts store with per-note conflict state and retry disabled; Story 4.4 content_version, membership_version and hard delete; Story 1.6 journal conflict flow (frozen resolution bound to the server version and client revision) as the precedent.
- api: no new endpoint, field or problem code; resolving with the local version sends a normal content save based on the content_version of the saved snapshot, and a save on a deleted note keeps its 404 not found.
- scope: FR-004 and FR-029 with NFR-006, UX-DR5 (saved, error and conflict state per note) and UX-DR16 (dialog focus and trap, not blocking the editor), following the D-05 conflict matrix: whole-note title and body choice, no automatic merge, no recreate after a remote delete. Creating a new note from a deleted note's draft is out of scope because D-05 marks recreate and auto-copy as new behaviour; the owner can copy the text. Move and delete conflicts keep the Story 4.4 notice.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** stale whole-note save **When** title/body đã đổi từ thiết bị khác **Then** giữ draft và saved snapshot để owner chọn, không auto-merge.
- AC-2: **Given** note bị remote delete **When** local save tới sau **Then** không recreate; giữ draft trong session với retry disabled và thông báo rõ.
- AC-3: **Given** owner resolve conflict **When** save lựa chọn với current version **Then** lưu đúng snapshot chọn và devices hội tụ.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-3]: In the noteDrafts store, turn a 409 version_conflict on a content save into a conflict that keeps the local draft and the server's saved snapshot (title, body, content_version) side by side with automatic retry stopped; when the saved snapshot already equals the draft, converge to saved without asking; a later edit during the conflict stays in the draft and never resolves it.
- [ ] T-2 [AC-3]: Add resolveConflict bound to the snapshot's content_version and the draft's client revision: choosing the saved version replaces the draft with the snapshot and marks it saved without a request; choosing the local version sends one content save of the whole draft based on that content_version and, if the server changed again, shows a new conflict; a stale binding or a changed draft cancels the resolution, and an unknown outcome replays the identical frozen command.
- [ ] T-3 [AC-2]: Mark a draft remote-deleted when its content save gets 404 not found or a list refetch no longer contains a note whose draft is unsaved; keep the title and body in the session with every retry disabled, never send a create or another save for it, drop a clean draft of a deleted note silently, and clear remote-deleted drafts on logout; prove on the server that an update or its replay after a delete never recreates the note.
- [ ] T-4 [AC-1, AC-2, AC-3]: Add a note conflict dialog showing "Bản trên thiết bị này" and "Bản đã lưu" with title and body readable in full, side by side on desktop and stacked on a narrow viewport, no default choice, focus trap and Escape closing without a change; open it from a conflict notice in the editor and a marker in the note list instead of over another open note; show the remote-delete notice in the editor with the draft read-only, a copy-text action and a close action that confirms discarding the draft; add unit tests and a two-device e2e and collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (client-side concurrency on note writes: conflict binding, frozen resolution, unknown-outcome replay and remote-delete fencing); MEDIUM for slice B (UI consumer of the slice A store with a new dialog and notices, no contract or backend change).
- invariant: A version conflict never replaces the draft or the saved snapshot by itself and never merges title or body; only the owner's choice resolves it.
- invariant: A resolution is bound to the saved snapshot's content_version and the draft's client revision; a stale binding sends nothing, and a server change after the choice leads to a new conflict instead of an overwrite.
- invariant: A note deleted on another device is never recreated: after a 404 the draft sends no create, update or retry, and the server never inserts a note from an update or a replayed command.
- invariant: Devices converge after a resolution: the chosen snapshot is saved once, advancing account_revision once, and other devices refetch it without replacing their own unsaved drafts.
- boundary: The conflict dialog and remote-delete notice never take focus from another open note; they open only from the affected note.
- boundary: Drafts, saved snapshots and remote-deleted text live only in browser memory for the session and are cleared on logout after the unsaved-draft guard.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-45-giải-quyết-conflict-note-và-remote-delete
- product: docs/product/prd.md#fr-004
- product: docs/product/prd.md#fr-029
- product: docs/product/prd.md#nfr-006
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-7--per-note-in-session-draft-state-machine-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-8--revision-polling-and-refetch-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-PROPOSAL.md#5-api-architecture-đề-xuất
- ux: docs/ux/ux-spec.md#pf-09-tiếp-tục-trên-thiết-bị-khác-và-xử-lý-xung-đột
- ux: docs/ux/ux-spec.md#81-tự-lưu-và-bản-đang-nhập
- ux: docs/ux/ux-spec.md#12-responsive-behavior
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-4-5/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-4-5/A-verification-attempt-2.json (sha256:583bfae9add63b1daa0ade5aaa5e2461e70af64b49332220f1b8de782c3a63e7); _bmad-output/implementation-artifacts/receipts/story-4-5/B-verification-attempt-2.json (sha256:f22929e1e14ac0302eb2597e1d87ec33c3edf625dee2ab8a8fa23605dd13bcf6)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-4-5/A-verification-attempt-2.json (sha256:583bfae9add63b1daa0ade5aaa5e2461e70af64b49332220f1b8de782c3a63e7); _bmad-output/implementation-artifacts/receipts/story-4-5/B-verification-attempt-2.json (sha256:f22929e1e14ac0302eb2597e1d87ec33c3edf625dee2ab8a8fa23605dd13bcf6)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-4-5/A-verification-attempt-2.json (sha256:583bfae9add63b1daa0ade5aaa5e2461e70af64b49332220f1b8de782c3a63e7); _bmad-output/implementation-artifacts/receipts/story-4-5/B-verification-attempt-2.json (sha256:f22929e1e14ac0302eb2597e1d87ec33c3edf625dee2ab8a8fa23605dd13bcf6)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** stale whole-note save **When** title/body đã đổi từ thiết bị khác **Then** giữ draft và saved snapshot để owner chọn, không auto-merge.
- Evidenced behavior: **Given** note bị remote delete **When** local save tới sau **Then** không recreate; giữ draft trong session với retry disabled và thông báo rõ.
- Evidenced behavior: **Given** owner resolve conflict **When** save lựa chọn với current version **Then** lưu đúng snapshot chọn và devices hội tụ.

### File List

- backend/tests/Feature/NoteMoveDeleteTest.php
- frontend/src/api/__tests__/notes.spec.ts
- frontend/src/api/notes.ts
- frontend/src/components/NoteConflictDialog.vue
- frontend/src/components/NoteEditor.vue
- frontend/src/components/__tests__/NoteConflictDialog.spec.ts
- frontend/src/stores/__tests__/noteDrafts.spec.ts
- frontend/src/stores/noteDrafts.ts
- frontend/src/views/NotesView.vue
- frontend/src/views/__tests__/notes.spec.ts
- tests/e2e/note-conflict.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

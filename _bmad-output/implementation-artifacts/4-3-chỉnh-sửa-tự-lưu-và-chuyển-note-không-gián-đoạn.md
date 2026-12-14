---
story_id: "4.3"
title: Chỉnh sửa, tự lưu và chuyển note không gián đoạn
status: done
---

# Story 4.3: Chỉnh sửa, tự lưu và chuyển note không gián đoạn

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want chuyển note trong khi autosave, So that tôi làm việc nhanh mà không mất draft.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-11-28 with two slices (A per-note draft store, HIGH, Lead; B Notes workspace on the store with mobile drill-down, MEDIUM, AGY), no backend or contract change, the 800 ms pause fixed by the Epic AC, and the open note and pane carried in the /notes query so browser back/forward moves between panes; the owner also confirmed that a version conflict only keeps the draft with retry disabled and that the AppShell unsaved-draft guard covers notes.
- dependencies: Story 4.2, recorded done in sprint-status.yaml and implemented on main.
- prerequisites: Story 4.2 notes client (GET /v1/notebooks/{id}/notes, POST /v1/notes, PATCH /v1/notes/{id} with command_id, data_epoch and base_version, and the 409 version_conflict problem carrying the current snapshot); Story 2.1 account revision, data epoch and write state; Story 1.4 revision polling and refetch; Story 1.5 journalDrafts store as the precedent for per-resource drafts, unknown-outcome retry and the logout and beforeunload guard in AppShell.
- api: no new endpoint, field or problem code; the client revision is a browser-memory counter per note and is never sent to the server.
- scope: FR-029 with NFR-004 and NFR-005, UX-DR3 (mobile drill-down without losing selection, scroll or draft) and UX-DR5 (non-blocking autosave and flush, saved, error and conflict state per note), following AD-7 and AD-14. Story 4.5 owns the conflict choice between the draft and the saved snapshot and remote delete; in this Story a version conflict keeps the draft, never shows "Đã lưu" and shows that the note changed elsewhere with retry disabled. Moving and deleting notes stay in Story 4.4, search in Story 4.6, keyboard shortcuts (UX-10, DEP-005) stay out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** note thay đổi và ngừng gõ 800 ms **When** autosave chạy **Then** save đúng note với client revision/base version/epoch.
- AC-2: **Given** đang sửa A **When** chọn B **Then** flush A bất đồng bộ, mở B ngay và giữ state riêng của A.
- AC-3: **Given** ACK của A về khi B đang mở **When** xử lý **Then** không đổi editor/focus của B và chỉ latest revision A được marked saved.
- AC-4: **Given** resize/mobile back-forward **When** layout đổi **Then** không remount mất draft, selection hoặc scroll hợp lệ.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2, AC-3]: Add a Pinia noteDrafts store above the Notes view, keyed by owner and note ID (a client ID for a brand-new note until its create is acknowledged), holding title, body, client revision, acknowledged client revision, acknowledged server version, auth generation, data epoch, the pending command, error and conflict, with status saved, dirty, saving, error, conflict, blocked or quarantined; editing bumps the client revision and marks the note unsaved at once.
- [ ] T-2 [AC-1, AC-2, AC-3]: In the store, schedule a save 800 ms after the last edit of each note and add a non-blocking flush; keep at most one save per note in flight and coalesce later edits, send the latest revision with the acknowledged version as base_version and the captured data epoch, mark a note saved only when the acknowledgement is for its latest client revision, never send a second create for a brand-new note while its create is in flight, let different notes save concurrently, retry an unknown outcome with the identical command before any newer save, keep the draft on version conflict, stale epoch, closed write state or session change, and never let a list refetch replace a dirty draft; cover it with store unit tests using fake timers and out-of-order responses.
- [ ] T-3 [AC-2, AC-3]: Make NoteEditor a view of the selected note's draft and NotesView switch, create, change notebook and leave the route without awaiting a save: flush the current note, open the next one at once, apply an acknowledgement only to its own note (list row and cache) without touching the open editor, its focus or caret, mark unsaved, error and conflict notes in the note list, announce a failed save of a note that is not open, and extend the AppShell beforeunload and logout guard to unsaved notes.
- [ ] T-4 [AC-4]: Carry the selected notebook, the open note and, on a narrow viewport, the visible pane (notebooks, note list or editor) in the /notes query so browser back and forward move between panes; show one pane at a time on a narrow viewport with a back-to-list control in the editor header and keep the NoteEditor mounted across viewport changes; keep each note's caret, selection and editor scroll in its draft and restore them when the note reopens, clamped to the current text; keep the note list scroll when returning from the editor; ignore an unknown or foreign note ID in the query and fall back to the list.
- [ ] T-5 [AC-1, AC-2, AC-3, AC-4]: Update the Notes view unit tests and the quick-note e2e for the 800 ms pause and the non-blocking switch, add an AppShell guard unit test and a note-autosave e2e (type in A, switch to B before the save returns, A becomes saved while B keeps focus and text; reload shows A's saved text; a narrow viewport drill-down with back and forward keeps the draft), and collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (client-side concurrency: out-of-order acknowledgements, coalescing, unknown-outcome retry and session/epoch fencing for note writes); MEDIUM for slice B (UI consumer of the slice A store with new view and navigation state, no contract or backend change).
- invariant: "Đã lưu" appears for a note only when the server acknowledged that note's latest client revision; any edit after the save started keeps the note unsaved and schedules another save from the acknowledged version.
- invariant: At most one save per note is in flight; one brand-new editor creates at most one note even when it is flushed, switched away from or retried before the create returns.
- invariant: An acknowledgement, error or conflict changes only its own note's draft, list row and cache; it never replaces the open editor's text, focus, caret or scroll, and a refetch never replaces a dirty draft.
- invariant: Every save captures the auth generation and data epoch; a response from another generation or epoch is discarded and the draft is quarantined, never marked saved or replayed into a new epoch.
- boundary: Drafts live only in browser memory for the session, as AD-7 requires; logout clears them after the unsaved-draft guard and reload does not restore them.
- boundary: Switching note, notebook or route never waits for a save; a version conflict keeps the draft with retry disabled until Story 4.5 adds the choice.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-43-chỉnh-sửa-tự-lưu-và-chuyển-note-không-gián-đoạn
- product: docs/product/prd.md#fr-029
- product: docs/product/prd.md#nfr-004
- product: docs/product/prd.md#nfr-005
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-7--per-note-in-session-draft-state-machine-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-8--revision-polling-and-refetch-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-14--client-navigation-and-private-cache-lifecycle-proposed
- ux: docs/ux/ux-spec.md#51-notes-workspace
- ux: docs/ux/ux-spec.md#pf-03-chuyển-note-trong-khi-đang-lưu
- ux: docs/ux/ux-spec.md#81-tự-lưu-và-bản-đang-nhập
- ux: docs/ux/ux-spec.md#12-responsive-behavior
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-4-3/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-4-3/A-verification.json (sha256:64e53ce2cf85572f9062818d759a64429d3a7dde9086d3d3e5ecd1efe978764d); _bmad-output/implementation-artifacts/receipts/story-4-3/B-verification.json (sha256:1c50bf011fc9ac0842411d8fdc0d7339ce297778c66cebfb052f19d1f56f849e); _bmad-output/implementation-artifacts/receipts/story-4-3/C-verification-attempt-2.json (sha256:c93f9afb9305a080fd9da50a73b29582330566230969bc63764863d35f364010)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-4-3/A-verification.json (sha256:64e53ce2cf85572f9062818d759a64429d3a7dde9086d3d3e5ecd1efe978764d); _bmad-output/implementation-artifacts/receipts/story-4-3/B-verification.json (sha256:1c50bf011fc9ac0842411d8fdc0d7339ce297778c66cebfb052f19d1f56f849e); _bmad-output/implementation-artifacts/receipts/story-4-3/C-verification-attempt-2.json (sha256:c93f9afb9305a080fd9da50a73b29582330566230969bc63764863d35f364010)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-4-3/A-verification.json (sha256:64e53ce2cf85572f9062818d759a64429d3a7dde9086d3d3e5ecd1efe978764d); _bmad-output/implementation-artifacts/receipts/story-4-3/B-verification.json (sha256:1c50bf011fc9ac0842411d8fdc0d7339ce297778c66cebfb052f19d1f56f849e); _bmad-output/implementation-artifacts/receipts/story-4-3/C-verification-attempt-2.json (sha256:c93f9afb9305a080fd9da50a73b29582330566230969bc63764863d35f364010)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-4-3/B-verification.json (sha256:1c50bf011fc9ac0842411d8fdc0d7339ce297778c66cebfb052f19d1f56f849e)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** note thay đổi và ngừng gõ 800 ms **When** autosave chạy **Then** save đúng note với client revision/base version/epoch.
- Evidenced behavior: **Given** đang sửa A **When** chọn B **Then** flush A bất đồng bộ, mở B ngay và giữ state riêng của A.
- Evidenced behavior: **Given** ACK của A về khi B đang mở **When** xử lý **Then** không đổi editor/focus của B và chỉ latest revision A được marked saved.
- Evidenced behavior: **Given** resize/mobile back-forward **When** layout đổi **Then** không remount mất draft, selection hoặc scroll hợp lệ.

### File List

- frontend/src/components/AppShell.vue
- frontend/src/components/NoteEditor.vue
- frontend/src/components/__tests__/AppShell.spec.ts
- frontend/src/stores/__tests__/noteDrafts.spec.ts
- frontend/src/stores/noteDrafts.ts
- frontend/src/views/NotesView.vue
- frontend/src/views/__tests__/notes.spec.ts
- tests/e2e/helpers/db-helper.php
- tests/e2e/note-autosave.spec.ts
- tests/e2e/notebooks.spec.ts
- tests/e2e/quick-note.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

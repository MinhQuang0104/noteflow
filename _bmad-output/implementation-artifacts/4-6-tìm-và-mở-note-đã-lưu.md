---
story_id: "4.6"
title: Tìm và mở note đã lưu
status: done
---

# Story 4.6: Tìm và mở note đã lưu

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want tìm note bằng từ khóa tiếng Việt, So that tôi nhanh chóng dùng lại knowledge.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-11-28 with two slices (A database search, API, contract and typed client, HIGH, Lead; B search overlay, shortcut and open-result navigation, MEDIUM, AGY), whole-token AND matching on a versioned accent-insensitive normalization as the Epic AC fixes, and Story 4.3 as an added dependency because opening a result reuses its /notes deep link for notebook and note; the owner also confirmed at most 50 results and a query of at most 200 characters, and a local Chromium performance fixture that records a miss of the one-second target instead of failing.
- dependencies: Story 4.2, recorded done in sprint-status.yaml and implemented on main; Story 4.3, ready-for-dev, which must be done before this Story starts.
- prerequisites: Story 4.2 notes table with title, body and row_version, the derived NoteLabel and the notes client; Story 4.3 noteDrafts store and the /notes query carrying notebook and note; Story 4.1 notebooks; the local and test PostgreSQL 17 images, which ship the unaccent extension.
- api: GET /v1/notes/search?q= returns, for the owner's saved notes only, note ID, notebook ID and name, label, a plain-text snippet and the saved row_version; a blank or over-long query is a validation error; no mutation, command ID or data epoch is involved.
- scope: FR-030 with NFR-009, UX-DR6 (search overlay with focus, current results only, keyboard navigation and empty state) and UX-DR17 (the approved Ctrl/Cmd+K shortcut with the search button as the tested alternative where a browser blocks it), following AD-10. Searching journals, events or unsaved drafts is out of scope; the performance target is measured and reported on the local stack, and the DEP-005 device list and DEP-006 measurement rules are still open, so a miss is reported, not hidden. Prefix, substring and fuzzy matching stay out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** saved title/body chứa “Học tiếng Anh” **When** tìm “HOC TIENG ANH” **Then** tìm thấy bằng AND whole-token, không phân biệt dấu/hoa thường và không gồm journal/event.
- AC-2: **Given** nhiều query liên tiếp **When** response cũ về sau **Then** không thay current results.
- AC-3: **Given** chọn result **When** mở **Then** route đúng note/notebook/version; keyboard Up/Down/Enter/Escape hoạt động theo context.
- AC-4: **Given** khoảng 1.000 note ngắn **When** chạy fixture trên matrix đã duyệt **Then** ghi phép đo và đáp ứng mục tiêu khoảng một giây hoặc báo chưa đạt.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-4]: Add a migration that enables unaccent, creates the versioned immutable normalization routine (Unicode NFC, lower case, unaccent including đ/Đ) and a stored tsvector over the normalized title and body with the simple configuration and a GIN index, keeping existing notes searchable without a backfill step and leaving journals and events untouched.
- [ ] T-2 [AC-1, AC-3, AC-4]: Add the Notes module search query: normalize the query through the same routine, match every token as a whole token (AND), scope to the owner's saved notes, order by rank then updated_at descending then id, cap the result count, and return note ID, notebook ID and name, label, a plain-text snippet from the saved body and row_version.
- [ ] T-3 [AC-1, AC-3]: Expose GET /v1/notes/search through the versioned OpenAPI contract with problem details for a blank, over-long or unknown query parameter; regenerate frontend types, add searchNotes to the typed notes client with request cancellation, and cover the boundary with API and contract tests.
- [ ] T-4 [AC-2, AC-3]: Add a search overlay opened from a header button and Ctrl/Cmd+K anywhere in the private app: focus the query field, state that it searches every saved note, prompt on an empty query, show title label, notebook and snippet per result and an empty state, show only the results of the latest query (sequence check and cancellation), move through results with Up/Down, open with Enter or click, close with Escape returning focus to the caller, and open a result through the /notes deep link on its notebook and note showing the note's current saved version or its draft.
- [ ] T-5 [AC-1, AC-2, AC-3, AC-4]: Add overlay unit tests and a note-search e2e (accent and case-insensitive whole-token search, journal text not returned, out-of-order responses, keyboard flow, opening the right note and notebook) with a 1,000 short-note fixture that records the time from the last keystroke to visible results against the one-second target and reports a miss; record the browser and device used and collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (a migration with a database extension and a shared normalization routine, owner-scoped reads and a public API/OpenAPI contract); MEDIUM for slice B (UI consumer of the slice A client with new overlay and navigation state, no contract change).
- invariant: Index and query use the same versioned normalization routine; changing it requires a new version and a rebuilt index.
- invariant: A note matches only when every query token equals a whole token of its saved title or body after normalization; journals, events and unsaved drafts are never returned.
- invariant: Search reads are owner-scoped; another owner's notes never appear and the result count is capped.
- invariant: The overlay shows only the results of the latest query; an older response arriving later is discarded.
- boundary: Snippets are plain text taken from the saved version and are never rendered as HTML.
- boundary: Opening a result never replaces a dirty draft of that note; the editor shows the draft if one exists, otherwise the current saved version.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-46-tìm-và-mở-note-đã-lưu
- product: docs/product/prd.md#fr-030
- product: docs/product/prd.md#nfr-009
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-7--per-note-in-session-draft-state-machine-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-10--database-native-saved-note-search-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-14--client-navigation-and-private-cache-lifecycle-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-15--phptypescript-api-contract-ownership-adopted
- ux: docs/ux/ux-spec.md#pf-04-tìm-và-mở-lại-note
- ux: docs/ux/ux-spec.md#83-tìm-kiếm
- ux: docs/ux/ux-spec.md#131-ánh-xạ-ux-10-đã-được-duyệt
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-4-6/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-4-6/A-verification.json (sha256:b57cdbd2fc935eee8c06ac2fcf05834e1d370991dd76125e859a54d4377aeda8); _bmad-output/implementation-artifacts/receipts/story-4-6/B-verification.json (sha256:a59e45ef109ef5764a36ef999727bc600cc66ea3973237f90f61a8745bbc2299)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-4-6/B-verification.json (sha256:a59e45ef109ef5764a36ef999727bc600cc66ea3973237f90f61a8745bbc2299)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-4-6/A-verification.json (sha256:b57cdbd2fc935eee8c06ac2fcf05834e1d370991dd76125e859a54d4377aeda8); _bmad-output/implementation-artifacts/receipts/story-4-6/B-verification.json (sha256:a59e45ef109ef5764a36ef999727bc600cc66ea3973237f90f61a8745bbc2299)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-4-6/A-verification.json (sha256:b57cdbd2fc935eee8c06ac2fcf05834e1d370991dd76125e859a54d4377aeda8); _bmad-output/implementation-artifacts/receipts/story-4-6/B-verification.json (sha256:a59e45ef109ef5764a36ef999727bc600cc66ea3973237f90f61a8745bbc2299)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** saved title/body chứa “Học tiếng Anh” **When** tìm “HOC TIENG ANH” **Then** tìm thấy bằng AND whole-token, không phân biệt dấu/hoa thường và không gồm journal/event.
- Evidenced behavior: **Given** nhiều query liên tiếp **When** response cũ về sau **Then** không thay current results.
- Evidenced behavior: **Given** chọn result **When** mở **Then** route đúng note/notebook/version; keyboard Up/Down/Enter/Escape hoạt động theo context.
- Evidenced behavior: **Given** khoảng 1.000 note ngắn **When** chạy fixture trên matrix đã duyệt **Then** ghi phép đo và đáp ứng mục tiêu khoảng một giây hoặc báo chưa đạt.

### File List

- backend/app/Http/Controllers/NoteController.php
- backend/app/Modules/Notes/Application/UseCases/SearchNotesQuery.php
- backend/database/migrations/2026_11_28_010000_add_search_to_notes_table.php
- backend/routes/api.php
- backend/tests/Contract/NoteContractTest.php
- backend/tests/Feature/NoteSearchApiTest.php
- backend/tests/Feature/NoteSearchTest.php
- contracts/openapi.yaml
- frontend/src/api/__tests__/notes.spec.ts
- frontend/src/api/notes.ts
- frontend/src/api/schema.generated.ts
- frontend/src/components/AppShell.vue
- frontend/src/components/NoteSearchOverlay.vue
- frontend/src/components/__tests__/AppShell.spec.ts
- frontend/src/components/__tests__/NoteSearchOverlay.spec.ts
- frontend/src/views/NotesView.vue
- frontend/src/views/__tests__/notes.spec.ts
- tests/e2e/helpers/db-helper.php
- tests/e2e/note-search.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

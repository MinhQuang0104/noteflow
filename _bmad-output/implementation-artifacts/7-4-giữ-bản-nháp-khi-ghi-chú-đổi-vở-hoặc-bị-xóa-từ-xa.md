---
story_id: "7.4"
title: Giữ bản nháp khi ghi chú đổi vở hoặc bị xóa từ xa
status: done
---

# Story 7.4: Giữ bản nháp khi ghi chú đổi vở hoặc bị xóa từ xa

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want bản nháp đi theo ghi chú khi thiết bị khác chuyển vở và chỉ báo đã xóa khi ghi chú thật sự bị xóa, So that tôi không mất chữ hoặc bị báo sai.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-24 with one slice (A the note draft store, NotesView and their specs, HIGH, Lead).
- dependencies: Story 7.3, recorded done.
- prerequisites: Story 7.3 content base after a move, Story 4.5 conflict choice and remote-delete notice, on develop 7c5d8c26. Owner decision 4 of the audit (2026-12-24) replaces rule T-3 of Story 4.5.
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 findings NT-07, NT-08, NT-09 and the rename part of X3-12. Notes polling (NT-06), list races (X3-05), drafts after a session expiry and refused saves (Stories 7.5 and 7.6) and backend changes are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** ghi chú có bản nháp chưa lưu không còn trong danh sách của vở **When** danh sách mới về **Then** client không kết luận là đã xóa; lần lưu cho server quyết định, 404 mới là đã xóa và không ghi chú nào được tạo lại.
- AC-2: **Given** thiết bị khác đã chuyển ghi chú sang vở khác trong khi thiết bị này còn thay đổi chưa lưu hoặc xung đột **When** client biết vở mới từ danh sách, phản hồi lưu hoặc bản xung đột **Then** bản nháp giữ chữ, gốc phiên bản và trạng thái, và mở được ở vở mới.
- AC-3: **Given** người dùng đang gõ trong một ghi chú vừa bị chuyển vở ở thiết bị khác **When** lần lưu trả về vở mới **Then** editor vẫn mở, giữ focus và vở đang chọn đi theo ghi chú, kể cả khi vở đó chưa có trong danh sách.
- AC-4: **Given** một ghi chú cần xử lý không còn trong danh sách và không đang mở **When** người dùng xem thông báo lỗi hoặc danh sách ghi chú **Then** có một dòng và một nút để mở lại bản nháp đó.
- AC-5: **Given** form đổi tên cuốn vở đang mở và thiết bị khác vừa đổi tên vở **When** người dùng gửi form **Then** client gửi phiên bản lúc mở form và báo xung đột, không ghi đè tên mới.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1]: In reconcileMissingNotes, stop marking a draft with unsaved work remote-deleted because a list lacks it. Leave a running timer or a save in flight alone, flush a draft that can save, and keep a conflict or quarantined draft as it is. Only a 404 marks a draft remote-deleted; a clean draft is still dropped.
- [ ] T-2 [AC-2]: When a listed note or a conflict snapshot names another notebook with a newer row_version, update the notebook, membership_version and row_version of the draft and keep the title, body and content_version it was edited from. An older list never moves a draft back. A listed note proves that it exists, so a draft of this session and data epoch that was marked remote-deleted becomes a conflict with that note as snapshot.
- [ ] T-3 [AC-3]: In NotesView, let the selected notebook follow the open draft when its notebook changes by an acknowledgement, a list or a snapshot, before the next render so that the editor element stays. When the target notebook is not known yet, keep the editor open and reload the notebook list first. Replace the location instead of pushing one.
- [ ] T-4 [AC-4]: List drafts that need attention, have a server ID and are missing from the loaded list as rows of their notebook, with the same mark as other rows. Show such a draft in the default notebook when its own notebook is gone. Turn the "Chưa lưu được ghi chú" announcement into a button that opens the draft in the right notebook and pane.
- [ ] T-5 [AC-5]: Remember the row_version of the notebook when the rename form opens and send it as base_version.
- [ ] T-6 [AC-1, AC-2, AC-3, AC-4, AC-5]: Write the regression tests first and see them fail on the old code. Change the two existing tests that pin the old rule, and add two-device e2e cases for a note moved and a note deleted while the other device holds unsaved text.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH (decides when unsaved text is declared deleted and which notebook and version a late save uses).
- invariant: Only a 404 of the server marks a draft with unsaved text remote-deleted; absence from a list never does.
- invariant: A deleted note is never created again, and at most one save is sent to learn that it is gone.
- invariant: Following a note to another notebook never raises the content_version its draft was edited from.
- invariant: The open editor keeps its element, text, focus and caret when the notebook of its note changes.
- boundary: Drafts quarantined for another owner, session or data epoch are neither moved, opened nor sent by this Story.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-74-giữ-bản-nháp-khi-ghi-chú-đổi-vở-hoặc-bị-xóa-từ-xa
- product: docs/product/prd.md#fr-004
- product: docs/product/prd.md#fr-005
- product: docs/product/prd.md#fr-028
- product: docs/product/prd.md#nfr-006
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-7--per-note-in-session-draft-state-machine-proposed
- ux: docs/ux/ux-spec.md#81-tự-lưu-và-bản-đang-nhập
- ux: docs/ux/ux-spec.md#pf-09-tiếp-tục-trên-thiết-bị-khác-và-xử-lý-xung-đột
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-4/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-4/A-verification.json (sha256:7188073f62cd5c7ea7bd4eeda5db3554040e972303fad6ca4cfe4717d06f12aa)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-4/A-verification.json (sha256:7188073f62cd5c7ea7bd4eeda5db3554040e972303fad6ca4cfe4717d06f12aa)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-4/A-verification.json (sha256:7188073f62cd5c7ea7bd4eeda5db3554040e972303fad6ca4cfe4717d06f12aa)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-4/A-verification.json (sha256:7188073f62cd5c7ea7bd4eeda5db3554040e972303fad6ca4cfe4717d06f12aa)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-5: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-4/A-verification.json (sha256:7188073f62cd5c7ea7bd4eeda5db3554040e972303fad6ca4cfe4717d06f12aa)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** ghi chú có bản nháp chưa lưu không còn trong danh sách của vở **When** danh sách mới về **Then** client không kết luận là đã xóa; lần lưu cho server quyết định, 404 mới là đã xóa và không ghi chú nào được tạo lại.
- Evidenced behavior: **Given** thiết bị khác đã chuyển ghi chú sang vở khác trong khi thiết bị này còn thay đổi chưa lưu hoặc xung đột **When** client biết vở mới từ danh sách, phản hồi lưu hoặc bản xung đột **Then** bản nháp giữ chữ, gốc phiên bản và trạng thá
- Evidenced behavior: **Given** người dùng đang gõ trong một ghi chú vừa bị chuyển vở ở thiết bị khác **When** lần lưu trả về vở mới **Then** editor vẫn mở, giữ focus và vở đang chọn đi theo ghi chú, kể cả khi vở đó chưa có trong danh sách.
- Evidenced behavior: **Given** một ghi chú cần xử lý không còn trong danh sách và không đang mở **When** người dùng xem thông báo lỗi hoặc danh sách ghi chú **Then** có một dòng và một nút để mở lại bản nháp đó.
- Evidenced behavior: **Given** form đổi tên cuốn vở đang mở và thiết bị khác vừa đổi tên vở **When** người dùng gửi form **Then** client gửi phiên bản lúc mở form và báo xung đột, không ghi đè tên mới.

### File List

- frontend/src/stores/__tests__/noteDrafts.spec.ts
- frontend/src/stores/noteDrafts.ts
- frontend/src/views/NotesView.vue
- frontend/src/views/__tests__/notes.spec.ts
- tests/e2e/note-conflict.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

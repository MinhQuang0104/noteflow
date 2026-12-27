---
story_id: "7.17"
title: Danh sách ghi chú và giao diện dễ tiếp cận
status: done
---

# Story 7.17: Danh sách ghi chú và giao diện dễ tiếp cận

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want danh sách ghi chú nhớ đúng chỗ, dùng được bằng bàn phím, và ứng dụng đọc được bằng trình đọc màn hình, So that tôi dùng NoteFlow thoải mái trên mọi thiết bị.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-25 with one slice (A note list behaviour and accessibility, MEDIUM, Lead).
- dependencies: Story 7.16, recorded done or provisionally done on the same chain.
- prerequisites: Stories 7.8 and 7.12, which decide which note opens and where the focus goes.
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 findings NT-15, NT-16, X3-09, X3-10, Y3-06, the arrow keys of AR-08, AR-04, AR-13, AR-14, AR-16 and CA-10. An excerpt from the server or paging for the note list (rest of AR-08), an axe tool and new shortcuts (AR-15) are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** người dùng đã mở một ghi chú trong một cuốn vở **When** người dùng sang vở khác rồi quay lại **Then** ghi chú đó mở lại nếu còn.
- AC-2: **Given** liên kết hoặc Back trỏ tới ghi chú không còn **When** màn hình Ghi chú mở **Then** client báo không tìm thấy ghi chú, không lặng lẽ mở ghi chú khác.
- AC-3: **Given** focus đang ở một hàng ghi chú **When** người dùng bấm mũi tên lên hoặc xuống, hoặc ghi chú vừa lưu đổi chỗ trong danh sách **Then** focus đi đúng hàng và không rơi khỏi danh sách.
- AC-4: **Given** danh sách cuốn vở tải lỗi **When** người dùng tạo cuốn vở mới **Then** các cuốn vở khác không bị ẩn.
- AC-5: **Given** người dùng dùng trình đọc màn hình **When** ứng dụng đồng bộ định kỳ, có lỗi ở form hoặc chuyển khu vực **Then** chỉ thay đổi cần biết được đọc, lỗi gắn với ô nhập, và mục đang mở được đánh dấu.
- AC-6: **Given** người dùng xem trên điện thoại hoặc có thị lực kém **When** người dùng đọc và bấm **Then** chữ đạt độ tương phản 4,5:1 và nút đủ lớn để bấm.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2]: In NotesView remember the last open note of each notebook for the session and use it before the first note. When the location names a note that the loaded list does not hold and no draft exists for it, show a notice and open no other note, as Story 7.8 does.
- [ ] T-2 [AC-3]: Move the focus between note rows with the arrow keys and keep one row in the tab order. When a row moves after a save and had the focus, focus it again.
- [ ] T-3 [AC-4]: After a notebook create without a loaded list, invalidate notebooks instead of writing a list with one entry. Use one blank check for notes that treats U+FEFF and U+0085 like the server.
- [ ] T-4 [AC-5]: In AppShell keep the visual sync text outside the live region and announce only changes to and from offline and error. Announce a saved note once after a manual retry, not on each autosave. Mark the open section, notebook and note with aria-current and set the page title from the route.
- [ ] T-5 [AC-5]: Connect the errors of the challenge and notebook forms to their fields and focus the first wrong field, after the model of the event form. Use aria-pressed buttons for the two challenge lists.
- [ ] T-6 [AC-6]: Use darker text at the places listed in AR-16 and CA-10, make the notebook buttons at least 44 px high on small screens, fit the day buttons at 320 px, and honour reduced motion for the pulse.
- [ ] T-7 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6]: Write the regression tests first and see them fail on the old code.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (selection and focus of the note list).
- invariant: The rules of Story 7.8 stay valid; no change of the list opens another note while the owner types.
- invariant: Offline and error states are still announced and still visible.
- boundary: No new dependency, no change of layout beyond size and colour, no change to requests or drafts.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-717-danh-sách-ghi-chú-và-giao-diện-dễ-tiếp-cận
- product: docs/product/prd.md#fr-024
- product: docs/product/prd.md#fr-027
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-14--client-navigation-and-private-cache-lifecycle-proposed
- ux: docs/ux/ux-spec.md#132-điều-hướng-bàn-phím-không-phụ-thuộc-shortcut-toàn-cục
- ux: docs/ux/ux-spec.md#14-accessibility-considerations
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-17/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-17/A-verification.json (sha256:8d5a8b88afa68774702e97c2c7db525b2e098a118bc0400b62c4fc62e017eea7)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-17/A-verification.json (sha256:8d5a8b88afa68774702e97c2c7db525b2e098a118bc0400b62c4fc62e017eea7)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-17/A-verification.json (sha256:8d5a8b88afa68774702e97c2c7db525b2e098a118bc0400b62c4fc62e017eea7)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-17/A-verification.json (sha256:8d5a8b88afa68774702e97c2c7db525b2e098a118bc0400b62c4fc62e017eea7)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-5: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-17/A-verification.json (sha256:8d5a8b88afa68774702e97c2c7db525b2e098a118bc0400b62c4fc62e017eea7)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-6: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-17/A-verification.json (sha256:8d5a8b88afa68774702e97c2c7db525b2e098a118bc0400b62c4fc62e017eea7)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** người dùng đã mở một ghi chú trong một cuốn vở **When** người dùng sang vở khác rồi quay lại **Then** ghi chú đó mở lại nếu còn.
- Evidenced behavior: **Given** liên kết hoặc Back trỏ tới ghi chú không còn **When** màn hình Ghi chú mở **Then** client báo không tìm thấy ghi chú, không lặng lẽ mở ghi chú khác.
- Evidenced behavior: **Given** focus đang ở một hàng ghi chú **When** người dùng bấm mũi tên lên hoặc xuống, hoặc ghi chú vừa lưu đổi chỗ trong danh sách **Then** focus đi đúng hàng và không rơi khỏi danh sách.
- Evidenced behavior: **Given** danh sách cuốn vở tải lỗi **When** người dùng tạo cuốn vở mới **Then** các cuốn vở khác không bị ẩn.
- Evidenced behavior: **Given** người dùng dùng trình đọc màn hình **When** ứng dụng đồng bộ định kỳ, có lỗi ở form hoặc chuyển khu vực **Then** chỉ thay đổi cần biết được đọc, lỗi gắn với ô nhập, và mục đang mở được đánh dấu.
- Evidenced behavior: **Given** người dùng xem trên điện thoại hoặc có thị lực kém **When** người dùng đọc và bấm **Then** chữ đạt độ tương phản 4,5:1 và nút đủ lớn để bấm.

### File List

- backend/tests/Unit/NoteLabelTest.php
- frontend/src/components/AppShell.vue
- frontend/src/components/CalendarMonthGrid.vue
- frontend/src/components/ChallengeJournalEditor.vue
- frontend/src/components/ChallengeWeekHistory.vue
- frontend/src/components/NoteEditor.vue
- frontend/src/components/__tests__/AppShell.spec.ts
- frontend/src/router/__tests__/router.spec.ts
- frontend/src/router/index.ts
- frontend/src/stores/__tests__/noteDrafts.spec.ts
- frontend/src/stores/noteDrafts.ts
- frontend/src/views/ChallengesView.vue
- frontend/src/views/NotesView.vue
- frontend/src/views/TodayView.vue
- frontend/src/views/__tests__/challenges.spec.ts
- frontend/src/views/__tests__/notes.spec.ts
- tests/e2e/challenge-archive.spec.ts
- tests/e2e/notebooks.spec.ts
- tests/e2e/responsive.spec.ts
- tests/e2e/routing.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

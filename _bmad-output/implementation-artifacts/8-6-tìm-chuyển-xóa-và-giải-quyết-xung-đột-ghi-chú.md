---
story_id: "8.6"
title: Tìm, chuyển, xóa và giải quyết xung đột ghi chú
status: ready-for-dev
---

# Story 8.6: Tìm, chuyển, xóa và giải quyết xung đột ghi chú

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want lớp tìm kiếm và các hộp thoại ghi chú rõ ràng theo giao diện mới, So that tôi tìm lại và quyết định nhanh mà không sợ mất nội dung.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2027-01-01 with one slice (A, MEDIUM, Lead).
- dependencies: Story 8.5, in the same night chain.
- prerequisites: docs/ux/redesign/README.md with its pictures in docs/ux/redesign/screens.
- api: no new or changed endpoint, field or problem code.
- scope: The search endpoint and its ranking do not change.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** người dùng gọi tìm ghi chú từ nút hoặc Ctrl/Cmd + K **When** gõ từ khóa có hoặc không dấu **Then** kết quả hiện tên, vở và đoạn trích có phần khớp được tô, mũi tên và Enter dùng được, Esc trả focus về chỗ cũ.
- AC-2: **Given** đang tìm, không có kết quả, tìm hỏng hoặc mất mạng **When** nhìn lớp tìm kiếm **Then** mỗi trạng thái được nói riêng và từ khóa được giữ.
- AC-3: **Given** người dùng chuyển hoặc xóa ghi chú **When** mở hộp thoại **Then** tên ghi chú, vở và hậu quả được nói rõ, nút an toàn nhận focus trước khi xóa, và kết quả hỏng hay chưa rõ được báo như trước.
- AC-4: **Given** ghi chú có xung đột **When** mở hộp thoại so sánh **Then** đọc được trọn cả hai bản, cạnh nhau trên laptop và xếp dọc trên điện thoại, không bản nào được chọn sẵn, và đóng lại thì xung đột vẫn còn.
- AC-5: **Given** thiết bị bật giảm chuyển động **When** người dùng thao tác ở các màn hình này **Then** không có chuyển động nào chạy và kết quả cuối vẫn như nhau.
- AC-6: **Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2]: Redraw NoteSearchOverlay.vue as section 5.3: the large field, the marked match in title and excerpt, the notebook name, the selected row. The client has no folding rule today. Write one in highlightMatch.ts after noteflow_search_normalize_v2 in backend/database/migrations: NFC, lower case, no diacritics, punctuation as a space, compared word by word as the search does; when the place cannot be found, show the text without a mark. Keep the request order, IME handling, keys and focus return.
- [ ] T-2 [AC-3]: Redraw NoteMoveDialog.vue and NoteDeleteDialog.vue as section 5.6. The move keeps the choice of a notebook and the button Chuyển. With twenty notebooks the list scrolls and the buttons stay in view.
- [ ] T-3 [AC-4]: Redraw NoteConflictDialog.vue with both versions in full.
- [ ] T-4 [AC-3]: Redraw the confirm dialog for the delete of a notebook in NotesView.vue.
- [ ] T-5 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6]: Show every state of this Story that has no picture as the table in section 5.7 of docs/ux/redesign/README.md says, with the text it has now.
- [ ] T-6 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6]: Keep every data-testid, id, role, accessible name, error text, API call and route parameter that docs/ux/redesign/README.md does not name as changed. An existing test may change only the selector, text or layout value that this Story redraws; no assertion about behaviour is removed or made weaker, and the test of a removed element moves to the element that replaces it. Delete no file.
- [ ] T-7 [AC-6]: Add the screens of this Story to tests/e2e/design-screens.spec.ts, run it alone with local.ps1 e2e -Spec design-screens.spec.ts, open every new picture and the matching picture of docs/ux/redesign/screens with the Read tool, and fix what differs in hierarchy, spacing, elevation, corners, cut or overlapping text. Record in the Plan text which pictures were compared and which differences stay and why.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (a redraw of screens that hold drafts, retries and conflicts).
- invariant: Every product rule, API call, draft, unknown request, conflict flow, write lock and route stays as it is; only form and layout change.
- invariant: Nothing is shown as saved or Done before the server has answered.
- invariant: No status is told by colour alone, and the focus stays visible.
- invariant: A result of an older query is never shown as the result of the current one.
- invariant: No version of a conflict is chosen or dropped without the decision of the owner.
- boundary: The search endpoint and its ranking do not change.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-86-tìm-chuyển-xóa-và-giải-quyết-xung-đột-ghi-chú
- product: docs/product/prd.md#fr-027
- product: docs/product/prd.md#fr-028
- product: docs/product/prd.md#fr-030
- product: docs/product/prd.md#fr-004
- ux: docs/ux/redesign/README.md#56-hộp-thoại-câu-báo-trạng-thái-trống
- ux: docs/ux/ux-spec.md#83-tìm-kiếm
<!-- v4:references:end -->

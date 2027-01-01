---
story_id: "8.5"
title: Ghi chú với hàng vở và trang giấy liền
status: ready-for-dev
---

# Story 8.5: Ghi chú với hàng vở và trang giấy liền

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want cuốn vở, danh sách và trang viết nằm liền nhau và rộng rãi, So that tôi đổi vở, đổi ghi chú và viết mà không rối mắt.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2027-01-01 with one slice (A, MEDIUM, Lead).
- dependencies: Story 8.4, in the same night chain.
- prerequisites: docs/ux/redesign/README.md with its pictures in docs/ux/redesign/screens.
- api: no new or changed endpoint, field or problem code.
- scope: Search, move, delete and conflict dialogs are Story 8.6. The draft store, autosave timing and API calls are not changed.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** có nhiều cuốn vở **When** mở Ghi chú **Then** các vở là một hàng ngang cuộn được có số ghi chú, vở đang chọn luôn nhìn thấy, và chọn vở bằng bàn phím hoặc chạm đều được.
- AC-2: **Given** người dùng tạo, đổi tên hoặc xóa vở **When** thao tác không hợp lệ, hỏng hoặc chưa rõ kết quả **Then** lý do hiện ngay tại chỗ với câu chữ như trước và tên đã nhập được giữ.
- AC-3: **Given** danh sách ghi chú **When** người dùng chuyển ghi chú bằng chuột hoặc phím mũi tên **Then** hàng đang mở dính liền với trang viết, bản đang viết của ghi chú trước được giữ, và hàng có lỗi lưu hay xung đột vẫn có dấu riêng.
- AC-4: **Given** người dùng đang viết **When** nội dung đổi, đang lưu, đã lưu, lưu hỏng hoặc bị giữ lại **Then** trạng thái lưu đúng như trước, và con trỏ, vị trí cuộn, chữ đang ghép không bị đổi.
- AC-5: **Given** màn hình điện thoại **When** mở ghi chú rồi quay lại **Then** trang viết chiếm toàn màn hình, nút quay lại và Back về đúng danh sách.
- AC-6: **Given** thiết bị bật giảm chuyển động **When** người dùng thao tác ở các màn hình này **Then** không có chuyển động nào chạy và kết quả cuối vẫn như nhau.
- AC-7: **Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2]: Redraw the notebooks of NotesView.vue as the row of section 5.3. Show note_count. Create opens a field in the row; rename and delete are in the menu of the selected notebook. Keep the forms, their test ids, the rules for the default and the filled notebook, the unknown requests and the error states. Scroll the selected notebook into view.
- [ ] T-2 [AC-3, AC-6]: Redraw the note list with rows of 92 px, the gliding white tab with its concave corners, time and one line of the text. Keep the arrow keys, the pending row, the save mark, the conflict mark and the stable order during a keyboard run.
- [ ] T-3 [AC-4]: Redraw NoteEditor.vue as the white page: large title without a border, the text at 18 px and at most 700 px wide, the save status with the drawn check, the menu. Do not touch the draft store, the autosave or the IME handling.
- [ ] T-4 [AC-5]: At most 760 px wide (NARROW_MEDIA of NotesView.vue) show the list, then the editor over the whole screen with the back button. The pane notebooks goes away as section 5.3 says: an old link with pane=notebooks opens the list, the location never gets that value again, and the tests of the three panes become tests of two. The bottom bar is not shown over the editor while a field of it has the focus.
- [ ] T-5 [AC-2, AC-4]: Redraw the notices of NotesView.vue, among them gone note, restored data, dropped result, lost rename and old drafts, with the two looks of section 5.6.
- [ ] T-6 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7]: Show every state of this Story that has no picture as the table in section 5.7 of docs/ux/redesign/README.md says, with the text it has now.
- [ ] T-7 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7]: Keep every data-testid, id, role, accessible name, error text, API call and route parameter that docs/ux/redesign/README.md does not name as changed. An existing test may change only the selector, text or layout value that this Story redraws; no assertion about behaviour is removed or made weaker, and the test of a removed element moves to the element that replaces it. Delete no file.
- [ ] T-8 [AC-7]: Add the screens of this Story to tests/e2e/design-screens.spec.ts, run it alone with local.ps1 e2e -Spec design-screens.spec.ts, open every new picture and the matching picture of docs/ux/redesign/screens with the Read tool, and fix what differs in hierarchy, spacing, elevation, corners, cut or overlapping text. Record in the Plan text which pictures were compared and which differences stay and why.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (a redraw of screens that hold drafts, retries and conflicts).
- invariant: Every product rule, API call, draft, unknown request, conflict flow, write lock and route stays as it is; only form and layout change.
- invariant: Nothing is shown as saved or Done before the server has answered.
- invariant: No status is told by colour alone, and the focus stays visible.
- invariant: No typed character is lost by a change of note, notebook, screen size or layout.
- invariant: The label Đã lưu is shown only for the content that the server has confirmed.
- boundary: Search, move, delete and conflict dialogs are Story 8.6. The draft store, autosave timing and API calls are not changed.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-85-ghi-chú-với-hàng-vở-và-trang-giấy-liền
- product: docs/product/prd.md#fr-024
- product: docs/product/prd.md#fr-026
- product: docs/product/prd.md#fr-029
- product: docs/product/prd.md#nfr-005
- ux: docs/ux/redesign/README.md#53-ghi-chú
- ux: docs/ux/ux-spec.md#81-tự-lưu-và-bản-đang-nhập
<!-- v4:references:end -->

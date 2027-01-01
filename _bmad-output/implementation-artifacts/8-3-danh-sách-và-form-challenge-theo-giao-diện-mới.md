---
story_id: "8.3"
title: Danh sách và form challenge theo giao diện mới
status: ready-for-dev
---

# Story 8.3: Danh sách và form challenge theo giao diện mới

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want danh sách challenge gọn có tiến độ tuần và các form rõ ràng, So that tôi chọn, tạo, sửa và lưu trữ challenge mà không lạc.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2027-01-01 with one slice (A, MEDIUM, Lead).
- dependencies: Story 8.2, in the same night chain.
- prerequisites: docs/ux/redesign/README.md with its pictures in docs/ux/redesign/screens.
- api: no new or changed endpoint, field or problem code.
- scope: The coloured panel, the week, the journal and the twelve weeks are Story 8.4; until then they keep their look inside the new layout.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** có nhiều challenge **When** mở Challenge **Then** danh sách hiện tên, số ngày trên mục tiêu và thanh bảy ngày của tuần theo màu của từng challenge, và mục đang mở được đánh dấu.
- AC-2: **Given** màn hình điện thoại **When** người dùng chọn một challenge rồi quay lại **Then** danh sách và chi tiết là hai màn hình, tiêu đề chi tiết nhận focus và vị trí danh sách được giữ.
- AC-3: **Given** người dùng tạo hoặc sửa challenge **When** form có lỗi, mất phản hồi, xung đột hoặc dữ liệu vừa được khôi phục **Then** chữ đã nhập được giữ và mọi câu báo, lựa chọn vẫn như trước trong hình thức mới.
- AC-4: **Given** một challenge đang theo dõi **When** mở menu của nó **Then** đổi mục tiêu, sửa tên và mô tả, lưu trữ đều tới được bằng bàn phím và chạm, mục tiêu chờ và ngày áp dụng được nói rõ.
- AC-5: **Given** challenge đã lưu trữ hoặc danh sách trống **When** mở danh sách đó **Then** ngày lưu trữ, trạng thái trống và đường quay lại đều rõ ràng.
- AC-6: **Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-5]: Redraw the list of ChallengesView.vue as section 5.2: progress, the small bar of the week from the completions range that Today reads, through useSideRead, the round create button, the archived list and its empty, loading, error and offline states. The two filter buttons follow section 5.2: only the one to the other list is visible.
- [ ] T-2 [AC-2]: On the narrow layout (at most 1080 px, NARROW_MEDIA of ChallengesView.vue) show the list and the detail as two screens with a back button. Opening a challenge from the list now pushes /challenges/<id> there instead of replacing the location, and /challenges shows the list again at its old scroll position; today the route watcher ignores a location without an id and a later watcher opens the kept selection again as soon as the lists are read again. So on the narrow layout a location without an id clears the selection and shows the list, and it stays there after a refetch; test this with a refetch. A link straight to a challenge has the back button to the list. On a wide screen the location is replaced as before. Keep the focus on the heading. Back leaves a create or an edit form exactly as it does today.
- [ ] T-3 [AC-3]: Redraw the create and the edit form and ContentConflictDialog.vue with the shared classes. The target of the create form becomes the group of seven choices of section 5.2; the client check and the error text stay, and tests that type a number outside 1 to 7 are replaced as that section says, in the unit and the e2e specs. Keep the other validation, the epoch notice, the unknown request and the conflict choices.
- [ ] T-4 [AC-4]: Put edit, target and archive into the menu with three dots. ChallengeTargetEditor.vue keeps its rules and texts and offers the same group of seven choices, 44 px high. It stays mounted while the menu is closed (v-show), so a running, refused or unknown change is not lost. The menu closes with Escape and gives the focus back; the key listener is on the menu, not on the document or the window, as asBuiltDocuments.spec.ts demands.
- [ ] T-5 [AC-4, AC-5]: Redraw ChallengeArchiveDialog.vue as section 5.6.
- [ ] T-6 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6]: Show every state of this Story that has no picture as the table in section 5.7 of docs/ux/redesign/README.md says, with the text it has now.
- [ ] T-7 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6]: Keep every data-testid, id, role, accessible name, error text, API call and route parameter that docs/ux/redesign/README.md does not name as changed. An existing test may change only the selector, text or layout value that this Story redraws; no assertion about behaviour is removed or made weaker, and the test of a removed element moves to the element that replaces it. Delete no file.
- [ ] T-8 [AC-6]: Add the screens of this Story to tests/e2e/design-screens.spec.ts, run it alone with local.ps1 e2e -Spec design-screens.spec.ts, open every new picture and the matching picture of docs/ux/redesign/screens with the Read tool, and fix what differs in hierarchy, spacing, elevation, corners, cut or overlapping text. Record in the Plan text which pictures were compared and which differences stay and why.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (a redraw of screens that hold drafts, retries and conflicts).
- invariant: Every product rule, API call, draft, unknown request, conflict flow, write lock and route stays as it is; only form and layout change.
- invariant: Nothing is shown as saved or Done before the server has answered.
- invariant: No status is told by colour alone, and the focus stays visible.
- invariant: A typed text of a form is never lost by a change of layout, a conflict or a restore.
- boundary: The coloured panel, the week, the journal and the twelve weeks are Story 8.4; until then they keep their look inside the new layout.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-83-danh-sách-và-form-challenge-theo-giao-diện-mới
- product: docs/product/prd.md#fr-007
- product: docs/product/prd.md#fr-013
- product: docs/product/prd.md#fr-020
- ux: docs/ux/redesign/README.md#52-challenge
- ux: docs/ux/redesign/README.md#56-hộp-thoại-câu-báo-trạng-thái-trống
<!-- v4:references:end -->

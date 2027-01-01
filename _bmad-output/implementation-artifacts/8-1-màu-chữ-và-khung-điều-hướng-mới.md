---
story_id: "8.1"
title: Màu, chữ và khung điều hướng mới
status: ready-for-dev
---

# Story 8.1: Màu, chữ và khung điều hướng mới

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want một khung ứng dụng mới với thanh điều hướng gọn và chữ dễ đọc, So that tôi chuyển giữa các khu vực nhanh và thấy ứng dụng liền mạch trên laptop và điện thoại.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2027-01-01 with one slice (A, MEDIUM, Lead).
- dependencies: Story 7.19, done.
- prerequisites: docs/ux/redesign/README.md with its pictures in docs/ux/redesign/screens.
- api: no new or changed endpoint, field or problem code.
- scope: The inside of the views is redrawn by Stories 8.2 to 8.8. The dark theme is built here but switched on only by Story 8.8.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** người dùng đã đăng nhập trên laptop **When** mở bất kỳ khu vực nào **Then** thanh bên trái có Hôm nay, Challenge, Ghi chú, Lịch và Cài đặt, mục đang mở được đánh dấu bằng hình và cho trình đọc màn hình.
- AC-2: **Given** màn hình rộng từ 760 px trở xuống **When** người dùng chuyển khu vực **Then** thanh ở đáy có đủ năm mục, một lần chạm là tới, và không che nội dung cuối trang hay ô đang nhập.
- AC-3: **Given** mất mạng hoặc đồng bộ lỗi **When** người dùng ở bất kỳ màn hình nào **Then** trạng thái đó hiện rõ kèm cách thử lại, còn khi bình thường nó chỉ là chữ phụ.
- AC-4: **Given** người dùng muốn đăng xuất **When** mở Cài đặt **Then** nút Đăng xuất nằm ở phần Tài khoản, vẫn hỏi khi còn bản nháp chưa lưu và vẫn báo khi đăng xuất không thành công.
- AC-5: **Given** thiết bị không có mạng ra ngoài **When** ứng dụng chạy **Then** chữ Be Vietnam Pro vẫn hiện vì font nằm trong ứng dụng.
- AC-6: **Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-5, AC-6]: Put the tokens of section 2 of docs/ux/redesign/README.md into frontend/src/assets/main.css, exposed to Tailwind through @theme inline, with the dark values behind :root[data-theme=auto] and prefers-color-scheme; index.html does not get the attribute yet. Declare the twelve font files of frontend/src/assets/fonts/be-vietnam-pro with font-display swap and the listed unicode-range. Add the shared classes for sheet, primary, secondary and danger button, field, dialog, scrim, warning and failure notice, and one global rule that turns motion off for prefers-reduced-motion.
- [ ] T-2 [AC-1, AC-2]: Rebuild AppShell.vue as the left rail and the bottom bar of section 4. Remove the button Mở điều hướng and its state. Keep the skip link, aria-current, Ctrl/Cmd + K, the session gate, the write lock marker and the live region. On a screen that is wide but at most 620 px high the rail is the compact one of section 4. The shell no longer limits the width of a page; the views that later Stories redraw keep their current look inside a plain wrapper.
- [ ] T-3 [AC-3]: Show the sync status as section 4 says, with the same data-testid, texts and retry.
- [ ] T-4 [AC-1]: Add one small component for the search button that opens the overlay of the shell through provide and inject, with the test id search-button; its key goes to noteSearchNavigation.ts and SEARCH_OPEN_REQUEST stays in NoteSearchOverlay.vue, and put it at the top of Today and of Notes.
- [ ] T-5 [AC-4]: Move the logout to the account part of AccountSettingsView.vue with one function that keeps the question about unsaved drafts, the error and the redirect. Show the email of the owner there.
- [ ] T-6 [AC-3]: Give RestoreStatusBanner.vue and QuarantinedDraftNotice.vue the warning look of section 5.6.
- [ ] T-7 [AC-6]: Create tests/e2e/design-screens.spec.ts as section 8 describes: fixed mocked data, the projects laptop and phone, light and dark by setting data-theme and the colour scheme, a check of horizontal overflow, of the contrast of every visible text that is not over a gradient, and of the height of buttons on the phone. It starts with the shell. In every Story the contrast check covers what that Story or an earlier one has redrawn; a part that still waits for its own Story is left out by name. In tests/e2e/playwright.config.ts wait for the frontend by url instead of port, because the port probe can meet its own connection.
- [ ] T-8 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6]: Show every state of this Story that has no picture as the table in section 5.7 of docs/ux/redesign/README.md says, with the text it has now.
- [ ] T-9 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6]: Keep every data-testid, id, role, accessible name, error text, API call and route parameter that docs/ux/redesign/README.md does not name as changed. An existing test may change only the selector, text or layout value that this Story redraws; no assertion about behaviour is removed or made weaker, and the test of a removed element moves to the element that replaces it. Delete no file.
- [ ] T-10 [AC-6]: Add the screens of this Story to tests/e2e/design-screens.spec.ts, run it alone with local.ps1 e2e -Spec design-screens.spec.ts, open every new picture and the matching picture of docs/ux/redesign/screens with the Read tool, and fix what differs in hierarchy, spacing, elevation, corners, cut or overlapping text. Record in the Plan text which pictures were compared and which differences stay and why.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (a redraw of screens that hold drafts, retries and conflicts).
- invariant: Every product rule, API call, draft, unknown request, conflict flow, write lock and route stays as it is; only form and layout change.
- invariant: Nothing is shown as saved or Done before the server has answered.
- invariant: No status is told by colour alone, and the focus stays visible.
- boundary: The inside of the views is redrawn by Stories 8.2 to 8.8. The dark theme is built here but switched on only by Story 8.8.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-81-màu-chữ-và-khung-điều-hướng-mới
- product: docs/product/prd.md#fr-001
- product: docs/product/prd.md#nfr-002
- ux: docs/ux/redesign/README.md#4-khung-ứng-dụng
- ux: docs/ux/redesign/README.md#2-token
- ux: docs/ux/ux-spec.md#4-navigation
<!-- v4:references:end -->

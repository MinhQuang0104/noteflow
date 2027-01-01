---
story_id: "8.8"
title: Đăng nhập, cài đặt và nền tối
status: ready-for-dev
---

# Story 8.8: Đăng nhập, cài đặt và nền tối

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want đăng nhập, cài đặt và nền tối cùng một giao diện với phần còn lại, So that ứng dụng trông trọn vẹn ở mọi nơi và dễ nhìn vào buổi tối.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2027-01-01 with one slice (A, MEDIUM, Lead).
- dependencies: Story 8.7, in the same night chain.
- prerequisites: docs/ux/redesign/README.md with its pictures in docs/ux/redesign/screens.
- api: no new or changed endpoint, field or problem code.
- scope: No theme switch and no stored preference. A late visual fault of an earlier Story may be fixed here inside the files of the scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** người dùng chưa đăng nhập hoặc phiên hết hạn **When** mở ứng dụng **Then** màn hình đăng nhập và câu báo hết phiên có giao diện mới, lỗi đăng nhập hiện cạnh form, và không lộ dữ liệu riêng tư.
- AC-2: **Given** người dùng ở Cài đặt **When** xuất, kiểm tra, xác nhận nhập, nhập hỏng hoặc chưa rõ kết quả **Then** mọi bước, cảnh báo và khóa ghi vẫn như trước trong hình thức mới.
- AC-3: **Given** thiết bị dùng nền tối **When** mở bất kỳ màn hình, menu hay hộp thoại nào **Then** cả ứng dụng dùng nền tối, không còn mảng sáng lạc và không lóe nền sáng lúc mở.
- AC-4: **Given** người dùng đổi cài đặt sáng tối của thiết bị khi ứng dụng đang mở **When** nhìn lại ứng dụng **Then** giao diện đổi theo ngay, không mất chữ đang nhập và không lưu gì trên thiết bị.
- AC-5: **Given** tài liệu UX **When** đối chiếu với ứng dụng **Then** phần điều hướng, bố cục, màn hình nhỏ và trạng thái mô tả đúng giao diện mới.
- AC-6: **Given** thiết bị bật giảm chuyển động **When** người dùng thao tác ở các màn hình này **Then** không có chuyển động nào chạy và kết quả cuối vẫn như nhau.
- AC-7: **Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1]: Redraw LoginView.vue as section 5.5 and the session gate of AppShell.vue with the same classes.
- [ ] T-2 [AC-2]: Redraw AccountSettingsView.vue, BackupExportPanel.vue, BackupImportPanel.vue and BackupImportDialog.vue as section 5.5. The file field stays a native input with a label. Keep every state, text, lock and focus rule.
- [ ] T-3 [AC-3, AC-4]: Set data-theme="auto" on the html element of index.html, with a colour-scheme meta tag and a theme-color for both schemes, and a background before the application starts.
- [ ] T-4 [AC-3]: Search all templates for colours that do not come from the tokens, such as slate, indigo, emerald, rose, amber, white and hex values, and replace what is left. Check every row of section 5.7 in the dark theme as well. Record the search and its remaining hits in the Plan text. Extend design-screens.spec.ts to every screen, menu and dialog in both schemes, including 320 and 820 px wide.
- [ ] T-5 [AC-5]: Update docs/ux/ux-spec.md sections 4, 5, 7, 12 and 14 to the new interface, with a link to docs/ux/redesign/README.md. Keep section 2 and 13.1 true for asBuiltDocuments.spec.ts.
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
- invariant: No private data is shown before the session is confirmed.
- boundary: No theme switch and no stored preference. A late visual fault of an earlier Story may be fixed here inside the files of the scope.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-88-đăng-nhập-cài-đặt-và-nền-tối
- product: docs/product/prd.md#fr-001
- product: docs/product/prd.md#fr-041
- product: docs/product/prd.md#fr-046
- ux: docs/ux/redesign/README.md#55-cài-đặt-và-đăng-nhập
- ux: docs/ux/redesign/README.md#2-token
- ux: docs/ux/ux-spec.md#14-accessibility-considerations
<!-- v4:references:end -->

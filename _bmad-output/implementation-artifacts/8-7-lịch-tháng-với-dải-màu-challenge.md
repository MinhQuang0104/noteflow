---
story_id: "8.7"
title: Lịch tháng với dải màu challenge
status: ready-for-dev
---

# Story 8.7: Lịch tháng với dải màu challenge

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want thấy chuỗi ngày của từng challenge chạy thành dải trên lịch tháng cạnh các sự kiện, So that tôi nhìn một lần là biết mình đều hay đứt ở đâu.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2027-01-01 with one slice (A, MEDIUM, Lead).
- dependencies: Story 8.6, in the same night chain.
- prerequisites: docs/ux/redesign/README.md with its pictures in docs/ux/redesign/screens.
- api: no new or changed endpoint, field or problem code.
- scope: No new endpoint. The event rules and the account time zone do not change.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** một tháng có challenge Done **When** mở Lịch **Then** các ngày Done liền nhau của một challenge nối thành một dải đúng ngày và đúng màu, gồm ghi bù, challenge đã lưu trữ, và cả tuần nối sang tháng khác.
- AC-2: **Given** một tuần có hơn bốn challenge Done **When** xem tuần đó ở laptop hoặc điện thoại **Then** ba challenge có dải, mỗi ngày có challenge bị ẩn ghi +N với N đúng bằng số bị ẩn của ngày đó, và chọn ngày thì thấy đủ danh sách.
- AC-3: **Given** người dùng bấm một challenge ở chú thích **When** đang lọc **Then** lịch chỉ vẽ dải của challenge đó, không có +N, danh sách của tấm ngày không đổi, và bấm lại thì bỏ lọc.
- AC-4: **Given** người dùng dùng chuột, bàn phím hoặc chạm **When** chọn ngày, đổi tháng hay về Hôm nay **Then** ngày đang chọn, hôm nay, số sự kiện và tên challenge đã Done đều nhận ra được mà không cần màu, và các phím như trước.
- AC-5: **Given** người dùng tạo, sửa hoặc xóa sự kiện **When** nhập sai, lưu hỏng, xung đột hoặc chưa rõ kết quả **Then** form và hộp thoại trong hình thức mới giữ chữ đã nhập và mọi câu báo như trước.
- AC-6: **Given** không tải được sự kiện hoặc challenge đã Done **When** xem lịch **Then** phần hỏng được báo riêng và không bị vẽ thành không có gì.
- AC-7: **Given** thiết bị bật giảm chuyển động **When** người dùng thao tác ở các màn hình này **Then** không có chuyển động nào chạy và kết quả cuối vẫn như nhau.
- AC-8: **Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2, AC-3]: Write one pure function that turns the completions of the six weeks into lanes per week with the rules of section 5.4: one fixed lane for the month with at most four challenges in the weeks that are drawn, otherwise per week, three lanes and +N above four, one lane with a filter. Test it with a table: run over a week border, run into another month, exactly four, five, twelve challenges, hidden challenges only on some days, archived, filtered.
- [ ] T-2 [AC-1, AC-4, AC-7]: Redraw CalendarMonthGrid.vue with these lanes, the gliding tile, the circle of today, event names or dots, and only the weeks that hold a day of the month; the request still covers six weeks. Section 5.4 names the words, badges and test ids that change in a cell, among them the names that stay visible on keyboard focus. Keep the grid roles, the accessible name of a day, the arrow keys, and the test ids calendar-day-<date>, calendar-day-count and calendar-day-done-more.
- [ ] T-3 [AC-3]: Add the legend with one button per challenge that is Done in the shown weeks, with aria-pressed. The filter lives in the view only.
- [ ] T-4 [AC-1, AC-4, AC-6]: Redraw CalendarView.vue: month title, buttons, day sheet with large times and the list of Done challenges, which opens the challenge. ChallengeDoneBadge.vue becomes the round check in the colour of useChallengeColours; its two tests for the first letter and for the colour by id are rewritten for the new rule.
- [ ] T-5 [AC-5]: Redraw EventFormDialog.vue and EventDeleteDialog.vue as section 5.4: still modal, over the place of the day sheet on a wide screen and from the bottom on the phone. Keep all rules and texts.
- [ ] T-6 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8]: Show every state of this Story that has no picture as the table in section 5.7 of docs/ux/redesign/README.md says, with the text it has now.
- [ ] T-7 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8]: Keep every data-testid, id, role, accessible name, error text, API call and route parameter that docs/ux/redesign/README.md does not name as changed. An existing test may change only the selector, text or layout value that this Story redraws; no assertion about behaviour is removed or made weaker, and the test of a removed element moves to the element that replaces it. Delete no file.
- [ ] T-8 [AC-8]: Add the screens of this Story to tests/e2e/design-screens.spec.ts, run it alone with local.ps1 e2e -Spec design-screens.spec.ts, open every new picture and the matching picture of docs/ux/redesign/screens with the Read tool, and fix what differs in hierarchy, spacing, elevation, corners, cut or overlapping text. Record in the Plan text which pictures were compared and which differences stay and why.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (a redraw of screens that hold drafts, retries and conflicts).
- invariant: Every product rule, API call, draft, unknown request, conflict flow, write lock and route stays as it is; only form and layout change.
- invariant: Nothing is shown as saved or Done before the server has answered.
- invariant: No status is told by colour alone, and the focus stays visible.
- invariant: For every day, drawn lanes plus +N equal the Done challenges that the server reported for that day, unless a filter is on.
- invariant: A challenge that is not Done is never drawn on a day.
- boundary: No new endpoint. The event rules and the account time zone do not change.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-87-lịch-tháng-với-dải-màu-challenge
- product: docs/product/prd.md#fr-033
- product: docs/product/prd.md#fr-034
- product: docs/product/prd.md#fr-035
- product: docs/product/prd.md#fr-036
- ux: docs/ux/redesign/README.md#54-lịch
<!-- v4:references:end -->

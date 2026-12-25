---
story_id: "7.12"
title: Trạng thái trống, focus và màn hình nhỏ
status: ready-for-dev
---

# Story 7.12: Trạng thái trống, focus và màn hình nhỏ

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want ứng dụng chỉ nói trống khi thật sự trống, giữ focus đúng chỗ và dùng được trên điện thoại, So that tôi không hiểu nhầm dữ liệu và luôn bấm được nút cần dùng.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-25 with one slice (A empty states, focus and small screens, MEDIUM, Lead).
- dependencies: Story 7.11, recorded done or provisionally done on the same chain. In behaviour only Story 7.8 is needed.
- prerequisites: Story 7.8 refetch and the notice for a note that is gone, on the same chain. Owner decision 10 of the audit (2026-12-25), scroll and focus instead of a separate page.
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 findings CA-03, X3-01, X3-03, AR-02, AR-03, AR-05, CA-08, Y3-04, Y1-02, Y1-03 and Y1-04. Contrast and touch size (Story 7.17), a visual redesign and backend changes are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** dữ liệu của một ngày, tháng, cuốn vở hoặc challenge chưa tải xong, tải lỗi hoặc đang mất mạng **When** người dùng mở màn hình đó **Then** client nói đúng trạng thái, cho thử lại khi được, và không nói là trống.
- AC-2: **Given** dữ liệu đã hiện và một lần tải lại thất bại **When** client báo lỗi **Then** dữ liệu cũ vẫn còn trên màn hình cùng thông báo.
- AC-3: **Given** editor ghi chú mở ra mà người dùng không tạo ghi chú mới **When** editor hiện **Then** focus ở lại chỗ cũ và chữ gõ tiếp không vào ghi chú đó.
- AC-4: **Given** điện thoại có nhiều cuốn vở hoặc màn hình thấp **When** người dùng mở dialog chuyển ghi chú hoặc form sự kiện **Then** mọi phần và nút của dialog đều cuộn tới được.
- AC-5: **Given** điện thoại đang ở trang Challenge **When** người dùng chọn một challenge hoặc bấm tạo mới **Then** màn hình cuộn tới phần chi tiết và focus vào tiêu đề của nó.
- AC-6: **Given** trang Hôm nay chưa có challenge nào **When** người dùng xem danh sách **Then** có nút Tạo challenge mở đúng form tạo.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1]: Show an empty state only when the query has data. Before it show loading, an offline text when the fetch is paused, or the error with a retry, in CalendarView (events and Done), TodayEvents, TodayView, CalendarMonthGrid and the notebook list, note list and editor pane of NotesView. A missing account date is also a pending query, so handle it first. On a narrow screen the editor pane keeps a way back to the list.
- [ ] T-2 [AC-1]: In CalendarMonthGrid leave the event and Done part out of the name of a day while its counts are unknown.
- [ ] T-3 [AC-1]: In ChallengesView show loading, error or "Không tìm thấy challenge này." when an ID is selected and no challenge is available.
- [ ] T-4 [AC-2]: In TodayView, TodayEvents and CalendarView keep the loaded rows when a later fetch fails and show the error above them.
- [ ] T-5 [AC-3]: In NoteEditor use the rule for a new note on mount instead of an unconditional focus. In NotesView replace a client ID in the location whenever its server ID is known, also on the first render, so that a delete finds the neighbour.
- [ ] T-6 [AC-4]: Limit NoteMoveDialog to the viewport height and let its notebook list scroll. Let EventFormDialog scroll from its first line on a short viewport.
- [ ] T-7 [AC-5]: Below the lg breakpoint, after the owner selects a challenge or starts a create, scroll to the detail and focus its heading. Do nothing on a load by a link or on a wide screen.
- [ ] T-8 [AC-6]: Add a "Tạo challenge" action to the empty state of TodayView that opens the create form of the Challenge page.
- [ ] T-9 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6]: Write the regression tests first and see them fail on the old code.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (wide display change without a change of stored data).
- invariant: An empty text appears only after a successful load.
- invariant: A note receives the focus by itself only when the owner just created it.
- invariant: A failed refetch never removes data or a Done button that was on screen.
- boundary: No change to requests, caches, drafts or the desktop layout.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-712-trạng-thái-trống-focus-và-màn-hình-nhỏ
- product: docs/product/prd.md#fr-003
- product: docs/product/prd.md#fr-033
- product: docs/product/prd.md#fr-037
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-14--client-navigation-and-private-cache-lifecycle-proposed
- ux: docs/ux/ux-spec.md#9-empty-states
- ux: docs/ux/ux-spec.md#10-loading-states
- ux: docs/ux/ux-spec.md#12-responsive-behavior
- ux: docs/ux/ux-spec.md#132-điều-hướng-bàn-phím-không-phụ-thuộc-shortcut-toàn-cục
<!-- v4:references:end -->

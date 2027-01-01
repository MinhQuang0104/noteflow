---
story_id: "5.2"
title: Xem lịch tháng và danh sách ngày
status: done
---

# Story 5.2: Xem lịch tháng và danh sách ngày

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want xem month calendar và ngày đã chọn, So that tôi thấy event diễn ra khi nào.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-11-28 with one slice (A month grid, day selection, keyboard navigation and responsive layout, MEDIUM, AGY), no backend or contract change because the Story 5.1 day-range query already returns each event's account-local dates, and the selected date carried in the /calendar query. The owner also confirmed a text event count per day cell with the full list in the day panel and a six-week Monday-first grid.
- dependencies: Story 5.1, backlog, which must be done before this Story starts.
- prerequisites: Story 5.1 GET /v1/events?from=&to= (at most 42 days, half-open intersection, account-local dates per event), the Calendar view day panel, the event form and delete dialogs and the typed events client; Story 1.3 account date and Monday–Sunday week from the account context; Story 1.4 revision polling and refetch.
- api: no new endpoint, field or problem code; the month grid loads the six weeks it shows with one day-range request.
- scope: FR-033 (month calendar and the selected day's events; an event crossing days is found from every day it covers) with UX-DR11 (month and day views with event span), UX-DR15 (reflow, touch, focus, labels and contrast, not colour only) and UX-DR16 (keyboard), following AD-2, AD-11 and AD-14. Challenge Done icons and +N stay in Story 5.3, events in Today in Story 5.4; week or agenda views, drag and drop and recurrence are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** event range half-open qua nhiều ngày **When** xem các ngày nó diễn ra **Then** event xuất hiện đúng mọi ngày giao range và không xuất hiện tại end boundary ngoài range.
- AC-2: **Given** chọn ngày bằng touch/keyboard **When** Enter/chạm **Then** day list hiển thị đúng event và selected/today có label phân biệt.
- AC-3: **Given** mobile/desktop **When** render **Then** month/day xếp dọc hoặc cạnh nhau, không mất chức năng.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1]: Add a month grid of six Monday-first weeks built from account-local dates, loaded with one day-range request for the days it shows; each day cell shows its date and, from the server's account-local dates of each event, the number of events that day as text, so an event crossing days counts on every day it covers and never on the day its end boundary falls on.
- [ ] T-2 [AC-2]: Make the grid keyboard and touch operable: one focusable day at a time, arrow keys move by day and week, Home and End to the week's start and end, Page Up and Page Down by month, Enter, Space or a tap select the day and load it in the day panel, Tab moves on to the day panel; today and the selected day carry visible text labels and accessible names, not colour alone.
- [ ] T-3 [AC-2, AC-3]: Add month navigation (previous, next and "Hôm nay" back to account-today) and carry the selected date in the /calendar query so links open that day and browser back and forward return to it; place month and day panel side by side when wide and stacked with the day panel below when narrow, with every action available in both layouts and no remount of the day panel or an open event form on resize.
- [ ] T-4 [AC-1, AC-2, AC-3]: Add month grid unit tests, extend the Calendar view tests and add a calendar-month e2e (an event crossing midnight on both days and not on the day after an end exactly at midnight, keyboard selection, touch selection on a narrow viewport, the today and selected labels, back and forward); collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM for slice A (UI consumer of the Story 5.1 client with new view and navigation state, no contract or backend change).
- invariant: Day membership comes only from the server's account-local dates for each event; the client never converts UTC instants to days with the device timezone.
- invariant: Today is the account date from the account context, not the device date; weeks start on Monday as the account week does.
- invariant: Selected, today and focused days are told apart by text and accessible names, not by colour alone.
- boundary: The month grid and day panel never show Done icons or infer Done from events; Story 5.3 owns Done on the calendar.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-52-xem-lịch-tháng-và-danh-sách-ngày
- product: docs/product/prd.md#fr-033
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-2--server-authoritative-account-clock-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-11--explicit-temporal-storage-types-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-14--client-navigation-and-private-cache-lifecycle-proposed
- ux: docs/ux/ux-spec.md#pf-08-quản-lý-lịch-cá-nhân
- ux: docs/ux/ux-spec.md#72-các-khu-vực-khác
- ux: docs/ux/ux-spec.md#12-responsive-behavior
- ux: docs/ux/ux-spec.md#132-điều-hướng-bàn-phím-không-phụ-thuộc-shortcut-toàn-cục
- ux: docs/ux/ux-spec.md#14-accessibility-considerations
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-5-2/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-5-2/A-verification.json (sha256:b0c488acf1e791c7e30b134f800fb9f1fbd79eb34e0162762dd178ecbf82bcd6)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-5-2/A-verification.json (sha256:b0c488acf1e791c7e30b134f800fb9f1fbd79eb34e0162762dd178ecbf82bcd6)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-5-2/A-verification.json (sha256:b0c488acf1e791c7e30b134f800fb9f1fbd79eb34e0162762dd178ecbf82bcd6)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** event range half-open qua nhiều ngày **When** xem các ngày nó diễn ra **Then** event xuất hiện đúng mọi ngày giao range và không xuất hiện tại end boundary ngoài range.
- Evidenced behavior: **Given** chọn ngày bằng touch/keyboard **When** Enter/chạm **Then** day list hiển thị đúng event và selected/today có label phân biệt.
- Evidenced behavior: **Given** mobile/desktop **When** render **Then** month/day xếp dọc hoặc cạnh nhau, không mất chức năng.

### File List

- frontend/src/components/CalendarMonthGrid.vue
- frontend/src/components/__tests__/CalendarMonthGrid.spec.ts
- frontend/src/views/CalendarView.vue
- frontend/src/views/__tests__/calendar.spec.ts
- tests/e2e/calendar-month.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

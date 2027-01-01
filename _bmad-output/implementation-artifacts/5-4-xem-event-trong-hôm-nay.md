---
story_id: "5.4"
title: Xem event trong Hôm nay
status: done
---

# Story 5.4: Xem event trong Hôm nay

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want xem event hôm nay cùng challenge, So that tôi có một điểm bắt đầu ngày.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-11-28 with one slice (A Today events section, MEDIUM, AGY), no backend or contract change because the Story 5.1 day-range query already gives the account-local day membership, and the Today and Calendar views sharing one events query key that every event mutation invalidates. The owner also confirmed that Today only shows events, links to the Calendar day for changes, and keeps the events section after the challenge list.
- dependencies: Story 5.1, backlog, which must be done before this Story starts.
- prerequisites: Story 5.1 GET /v1/events?from=&to= with account-local dates per event and the typed events client; Story 1.3 account date from the account context; Story 1.4 revision polling and refetch; Story 2.2 Today challenge list.
- api: no new endpoint, field or problem code; Today requests the single account-local day from account-today to the next day.
- scope: FR-038 (Today shows the day's events in the account timezone, including events crossing into or out of that day) with UX-DR8 (scan-friendly Today with events beside the challenge list) and UX-DR10 (Today and Calendar consistent after mutations), following AD-2 and AD-11. Creating or editing events from Today, reminders and countdowns are out of scope; Today links to the Calendar day instead.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** event giao account-day hôm nay **When** mở Today **Then** event xuất hiện theo thứ tự thời gian, gồm event qua ngày.
- AC-2: **Given** event được create/edit/delete **When** mutation thành công **Then** Today và Calendar hội tụ cùng dữ liệu.
- AC-3: **Given** device timezone khác account timezone **When** mở Today **Then** membership vẫn theo account timezone.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-3]: Add a "Sự kiện hôm nay" section to Today that requests account-today from the account context through the Story 5.1 day-range query and lists the events in starts_at order with their account-local times, labelling an event that started on an earlier day or ends on a later day with that date, with an empty state, a load error with retry and a link to the Calendar day; place it beside the challenge list when wide and below it when narrow, keeping the challenge list first.
- [ ] T-2 [AC-2]: Share one events query key between Today and Calendar so every successful event create, update or delete invalidates both, and refetch on an account revision change so another device's event change reaches Today.
- [ ] T-3 [AC-1, AC-2, AC-3]: Add Today events unit tests and a today-events e2e (an event crossing midnight shown on both days, a device timezone different from the account timezone, an event created, edited and deleted in Calendar reflected in Today); collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM for slice A (UI consumer of the Story 5.1 client with a new Today section and shared cache invalidation, no contract or backend change).
- invariant: Today's events are the server's account-local membership for account-today; the device date and timezone never decide which events appear.
- invariant: After any successful event mutation on any view, Today and Calendar show the same saved data without a manual reload.
- boundary: The events section never changes the challenge list order or Done behaviour and never infers Done from an event.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-54-xem-event-trong-hôm-nay
- product: docs/product/prd.md#fr-038
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-2--server-authoritative-account-clock-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-8--revision-polling-and-refetch-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-11--explicit-temporal-storage-types-proposed
- ux: docs/ux/ux-spec.md#52-challenge-và-hôm-nay
- ux: docs/ux/ux-spec.md#72-các-khu-vực-khác
- ux: docs/ux/ux-spec.md#85-cập-nhật-liên-màn-hình
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-5-4/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-5-4/A-verification.json (sha256:d80cf0624fa0cb6b6eec432568a7fd120611f4417363191ec8b4e7f4b3f4539a)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-5-4/A-verification.json (sha256:d80cf0624fa0cb6b6eec432568a7fd120611f4417363191ec8b4e7f4b3f4539a)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-5-4/A-verification.json (sha256:d80cf0624fa0cb6b6eec432568a7fd120611f4417363191ec8b4e7f4b3f4539a)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** event giao account-day hôm nay **When** mở Today **Then** event xuất hiện theo thứ tự thời gian, gồm event qua ngày.
- Evidenced behavior: **Given** event được create/edit/delete **When** mutation thành công **Then** Today và Calendar hội tụ cùng dữ liệu.
- Evidenced behavior: **Given** device timezone khác account timezone **When** mở Today **Then** membership vẫn theo account timezone.

### File List

- frontend/src/components/TodayEvents.vue
- frontend/src/components/__tests__/TodayEvents.spec.ts
- frontend/src/views/TodayView.vue
- frontend/src/views/__tests__/calendar.spec.ts
- frontend/src/views/__tests__/today.spec.ts
- tests/e2e/today-events.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

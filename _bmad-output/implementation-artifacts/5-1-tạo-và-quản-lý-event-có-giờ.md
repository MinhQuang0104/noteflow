---
story_id: "5.1"
title: Tạo và quản lý event có giờ
status: done
---

# Story 5.1: Tạo và quản lý event có giờ

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want CRUD event đơn lẻ, So that tôi theo dõi lịch trình cá nhân.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-11-28 with two slices (A Events module, day-range query, API, contract and typed client, HIGH, Lead; B Calendar day panel with the event form and delete confirmation, MEDIUM, AGY), event times entered as account-local date and time and stored as UTC instants, and the day-range query owned here so Stories 5.2 and 5.4 reuse it. The owner also confirmed minute-precision account-local input with the timezone shown, a nonexistent local time rejected and an ambiguous one taking the earlier instant, a 200-character name, a 5000-character description, at most 42 days per range query, and a stale edit that keeps the input with the saved values shown.
- dependencies: Story 1.3 and Story 1.4, recorded done in sprint-status.yaml and implemented on main.
- prerequisites: Story 1.3 AccountTimeContext, AccountTimeContextFactory and the stored IANA account timezone; Story 1.4 revision polling and refetch; Story 2.1 account revision, data epoch, write state and command ledger; the /calendar route that today renders PrivatePlaceholderView.
- api: GET /v1/events?from=&to= (account-local dates, from inclusive and to exclusive, at most 42 days) returns the owner's events whose half-open interval intersects that span, each with the account-local dates it covers inside the span; GET /v1/events/{id}; POST /v1/events; PATCH /v1/events/{id} and DELETE /v1/events/{id} with base_version; mutations carry command_id and data_epoch in the JSON body; every event carries starts_at and ends_at as UTC instants, start_local and end_local in the account timezone, name, description and row_version.
- scope: FR-031 (single events with name, start, end and optional description; delete with confirmation and no restore) and FR-032 (timed events that may cross midnight, end after start, no all-day type) with UX-DR12 (labelled form with field validation; an event never implies Done), following AD-2 and AD-11. The month grid, day selection by keyboard and touch and responsive month layout stay in Story 5.2; challenge Done icons in Story 5.3; events in Today in Story 5.4; all-day, recurrence, reminders and drag and drop are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** tên/start/end hợp lệ **When** tạo/sửa event **Then** lưu instant UTC từ account timezone và hiển thị lại đúng local time.
- AC-2: **Given** end không sau start **When** submit **Then** từ chối tại field liên quan, không mutate.
- AC-3: **Given** event qua ngày **When** save **Then** được chấp nhận; không có all-day/recurrence/reminder.
- AC-4: **Given** delete **When** chưa/sau confirm **Then** giữ nguyên hoặc hard-delete tương ứng.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2, AC-3]: Add the events table (UUID, owner, name, optional description, starts_at and ends_at as timestamptz, row_version, timestamps) with a PostgreSQL check that ends_at is after starts_at and owner-scoped indexes on starts_at and ends_at; add a pure Events domain rule that turns account-local start and end date-times into UTC instants with the account timezone, rejects a local time that does not exist in that timezone, takes the earlier instant for an ambiguous one, and requires end after start.
- [ ] T-2 [AC-1, AC-2, AC-3, AC-4]: Add the Events module create, update and delete use cases under the account lock, open write state, data epoch, command ledger and, for update and delete, base_version: name is required after trimming and at most 200 characters, description optional and at most 5000 characters, end not after start is rejected on the end field with no mutation, an event may cross midnight, a stale base_version returns the current snapshot, delete is a hard delete, and each real change advances account_revision once.
- [ ] T-3 [AC-1, AC-3]: Add the owner-scoped event read and day-range query: one event by ID, and the events whose half-open [starts_at, ends_at) intersects the UTC interval of the account-local days from inclusive to exclusive, at most 42 days, ordered by starts_at then id, each with UTC instants, account-local start and end, and the account-local dates it covers inside the span, computed on the server so no client converts instants to days.
- [ ] T-4 [AC-1, AC-2, AC-3, AC-4]: Expose GET /v1/events, GET /v1/events/{id}, POST /v1/events, PATCH /v1/events/{id} and DELETE /v1/events/{id} through the versioned OpenAPI contract with problem details for field validation, stale version with the current snapshot, stale epoch, write fence, idempotency reuse and not found; regenerate frontend types and add the typed events client with API and contract tests.
- [ ] T-5 [AC-1, AC-2, AC-3, AC-4]: Replace the /calendar placeholder with a Calendar view whose day panel shows the selected account-local day (previous, next and "Hôm nay"), that day's events in time order with both dates for an event crossing midnight, and "Tạo sự kiện"; add the event form with labelled name, start date and time, end date and time and description, the account timezone stated, field errors next to their field keeping the entered values, Lưu and Hủy, and a stale-version notice that keeps the input; add a delete confirmation naming the event that focuses "Hủy" and says there is no restore; add unit tests and an events e2e and collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (a migration, owner-scoped versioned concurrent writes including a hard delete, a public API/OpenAPI contract and time-zone conversion invariants); MEDIUM for slice B (UI consumer of the slice A client with a new view, form and dialog, no contract change).
- invariant: Event instants are stored in UTC and derived from account-local input with the account timezone on the server; the device timezone never decides a stored instant or a displayed time.
- invariant: Every stored event has ends_at strictly after starts_at; the check holds in PostgreSQL as well as in the use case.
- invariant: Event ranges are half-open [starts_at, ends_at): an event that ends exactly at a day boundary does not belong to the next day.
- invariant: Every event mutation keeps the account lock, write-state fence, data epoch and command ledger; each real change advances account_revision exactly once and a replay does not.
- invariant: An event never creates, changes or implies a challenge completion.
- boundary: All reads and writes are owner-scoped; another owner's event is not found. Delete happens only after confirmation and leaves no trash or restore state.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-51-tạo-và-quản-lý-event-có-giờ
- product: docs/product/prd.md#fr-031
- product: docs/product/prd.md#fr-032
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-2--server-authoritative-account-clock-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-4--modules-own-data-and-mutations-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-11--explicit-temporal-storage-types-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-13--relational-invariants-and-target-timeline-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-15--phptypescript-api-contract-ownership-adopted
- ux: docs/ux/ux-spec.md#pf-08-quản-lý-lịch-cá-nhân
- ux: docs/ux/ux-spec.md#84-challenge-biểu-mẫu-và-hành-động-có-hậu-quả
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-5-1/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-5-1/A-verification-attempt-2.json (sha256:4f1bfbe8e75f8d1e68aaae19b572a0d4b1eb5fc7b8b4abf60494dc5de8303f4f); _bmad-output/implementation-artifacts/receipts/story-5-1/B-verification.json (sha256:351598416543610c94a5ceb34f95d3613c0a55f7daed3838f056257e3f793830)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-5-1/A-verification-attempt-2.json (sha256:4f1bfbe8e75f8d1e68aaae19b572a0d4b1eb5fc7b8b4abf60494dc5de8303f4f); _bmad-output/implementation-artifacts/receipts/story-5-1/B-verification.json (sha256:351598416543610c94a5ceb34f95d3613c0a55f7daed3838f056257e3f793830)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-5-1/A-verification-attempt-2.json (sha256:4f1bfbe8e75f8d1e68aaae19b572a0d4b1eb5fc7b8b4abf60494dc5de8303f4f); _bmad-output/implementation-artifacts/receipts/story-5-1/B-verification.json (sha256:351598416543610c94a5ceb34f95d3613c0a55f7daed3838f056257e3f793830)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-5-1/A-verification-attempt-2.json (sha256:4f1bfbe8e75f8d1e68aaae19b572a0d4b1eb5fc7b8b4abf60494dc5de8303f4f); _bmad-output/implementation-artifacts/receipts/story-5-1/B-verification.json (sha256:351598416543610c94a5ceb34f95d3613c0a55f7daed3838f056257e3f793830)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** tên/start/end hợp lệ **When** tạo/sửa event **Then** lưu instant UTC từ account timezone và hiển thị lại đúng local time.
- Evidenced behavior: **Given** end không sau start **When** submit **Then** từ chối tại field liên quan, không mutate.
- Evidenced behavior: **Given** event qua ngày **When** save **Then** được chấp nhận; không có all-day/recurrence/reminder.
- Evidenced behavior: **Given** delete **When** chưa/sau confirm **Then** giữ nguyên hoặc hard-delete tương ứng.

### File List

- backend/app/Http/Controllers/EventController.php
- backend/app/Modules/Events/Application/Commands/CreateEventCommand.php
- backend/app/Modules/Events/Application/Commands/DeleteEventCommand.php
- backend/app/Modules/Events/Application/Commands/UpdateEventCommand.php
- backend/app/Modules/Events/Application/UseCases/CreateEventUseCase.php
- backend/app/Modules/Events/Application/UseCases/DeleteEventUseCase.php
- backend/app/Modules/Events/Application/UseCases/GetEventQuery.php
- backend/app/Modules/Events/Application/UseCases/GetEventsInRangeQuery.php
- backend/app/Modules/Events/Application/UseCases/UpdateEventUseCase.php
- backend/app/Modules/Events/Domain/EventInterval.php
- backend/app/Modules/Events/Domain/Exceptions/InvalidEventException.php
- backend/database/migrations/2026_11_28_030000_create_events_table.php
- backend/routes/api.php
- backend/tests/Contract/EventContractTest.php
- backend/tests/Feature/EventApiTest.php
- backend/tests/Feature/EventConcurrencyTest.php
- backend/tests/Feature/EventPersistenceTest.php
- backend/tests/Feature/EventRangeQueryTest.php
- backend/tests/Feature/EventUseCasesTest.php
- backend/tests/Unit/EventIntervalTest.php
- contracts/openapi.yaml
- frontend/src/api/__tests__/events.spec.ts
- frontend/src/api/events.ts
- frontend/src/api/schema.generated.ts
- frontend/src/components/EventDeleteDialog.vue
- frontend/src/components/EventFormDialog.vue
- frontend/src/components/__tests__/EventDeleteDialog.spec.ts
- frontend/src/components/__tests__/EventFormDialog.spec.ts
- frontend/src/router/__tests__/router.spec.ts
- frontend/src/router/index.ts
- frontend/src/views/CalendarView.vue
- frontend/src/views/__tests__/calendar.spec.ts
- tests/e2e/events.spec.ts
- tests/e2e/helpers/db-helper.php

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

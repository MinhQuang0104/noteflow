---
story_id: "5.3"
title: Hiển thị challenge Done trên lịch
status: done
---

# Story 5.3: Hiển thị challenge Done trên lịch

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want thấy challenge đã Done ở đúng ngày, So that lịch phản ánh hoạt động thực tế.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-21 with two slices (A owner-scoped Done-in-range query, endpoint, contract and typed client, HIGH, Lead; B Done badges, +N and the day panel Done list in the Calendar view, MEDIUM, Claude worker). The owner chose a badge with the challenge's first letter and a colour fixed by its ID, so no challenge field or migration is added.
- dependencies: Story 3.6 and Story 5.2, recorded done in sprint-status.yaml and implemented on develop.
- prerequisites: Story 2.2 and 2.4 Done and backfill records in challenge_daily_records (is_done per challenge and account-local date); Story 2.5 and 3.6 archived_on with history kept up to the archive date; Story 5.2 six-week Monday-first month grid with one focusable day and the day panel; Story 1.4 revision polling, which refetches every query under the ["challenges"] key prefix, and the completion ACK, which invalidates that prefix.
- api: GET /v1/challenge-completions?from=&to= (account-local dates, from inclusive and to exclusive, at most 42 days) returns the owner's Done records in that span, active and archived challenges alike, each with local_date, challenge_id and challenge_name, ordered by local_date, then challenge name, then challenge_id; a span over 42 days or to not after from is a field problem.
- scope: FR-034 (Done icons on the right day, backfill included, name by hover, focus or touch), FR-035 (limited icons with +N opening the full list), FR-036 (events and Done stay independent) and the calendar part of FR-023 (corrections update the calendar) with UX-DR10 and UX-DR11, following AD-2, AD-3 and AD-8. Done in Today stays as Story 2.2 built it; a chosen icon or colour per challenge, week views and Done from the calendar are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** completion Done/backfill **When** xem ngày **Then** hiển thị icon và tên qua hover/focus/touch.
- AC-2: **Given** số icon vượt capacity responsive **When** render cell **Then** hiển thị đúng +N và mở full accessible list.
- AC-3: **Given** undo/history correction **When** lưu **Then** icon/+N cập nhật đúng.
- AC-4: **Given** event kết thúc hoặc challenge chưa Done **When** xem lịch **Then** không tự tạo Done/icon.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-3, AC-4]: Add an owner-scoped Challenges query that returns the Done records whose account-local date lies in from (inclusive) to to (exclusive), at most 42 days, for active and archived challenges, each with local_date, challenge_id and challenge_name, ordered by local_date, then challenge name, then challenge_id; a record with is_done false, a day without a record and every event are never returned.
- [ ] T-2 [AC-1, AC-3, AC-4]: Expose GET /v1/challenge-completions?from=&to= through the versioned OpenAPI contract with a field problem for a bad span; regenerate frontend types and add a typed client whose query key sits under the ["challenges"] prefix, so revision polling and the completion ACK refresh it with no sync change; add API and contract tests.
- [ ] T-3 [AC-1, AC-2, AC-4]: In the month grid load the completions of the six weeks shown with one request and show per day cell up to 3 badges on a viewport at least 640 px wide and 2 below it, each badge the challenge's first letter on a colour fixed by its ID, then "+N" for exactly the hidden count; hovering a badge shows that challenge's name, the focused cell shows the names of its Done challenges, and the cell's accessible name states the Done challenges; the day cell stays the only interactive element of the cell.
- [ ] T-4 [AC-1, AC-2, AC-3, AC-4]: Add a "Challenge đã Done" section to the day panel that lists every Done challenge of the selected day with its badge and full name, which is the full accessible list a cell's +N, a tap or Enter opens; it says when no challenge is Done; add unit tests and a calendar Done e2e (backfill shows a badge, undo removes it, four challenges show +N on a narrow viewport, an ended event or an undone challenge shows no badge, an archived challenge keeps its Done days).
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (a new public API/OpenAPI contract and account-local date-range invariants); MEDIUM for slice B (UI consumer of the slice A client in the existing Calendar view, no contract change).
- invariant: Only a stored Done record (is_done true) puts a challenge on a calendar day; events, an undone record and days without a record never do.
- invariant: Calendar days are account-local dates from the server; the device timezone never moves a Done record to another day.
- invariant: A correction (backfill, undo, conflict choice) changes the calendar through the same ["challenges"] query prefix as Today and the challenge detail, so all three converge.
- invariant: The number of badges plus N always equals the number of Done challenges of that day, at every viewport width.
- boundary: The query is owner-scoped and read-only; another owner's records never appear.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-53-hiển-thị-challenge-done-trên-lịch
- product: docs/product/prd.md#fr-034
- product: docs/product/prd.md#fr-035
- product: docs/product/prd.md#fr-036
- product: docs/product/prd.md#fr-023
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-2--server-authoritative-account-clock-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-3--facts-are-authoritative-streaks-are-projections-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-8--revision-polling-and-refetch-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-15--phptypescript-api-contract-ownership-adopted
- ux: docs/ux/ux-spec.md#pf-08-quản-lý-lịch-cá-nhân
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-5-3/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-5-3/A-verification.json (sha256:dcd514fe5df7800755225dec43d49a174b33672d8f9b4bbb82594e0d38f18a06); _bmad-output/implementation-artifacts/receipts/story-5-3/B-verification.json (sha256:85bbe86d2433ae46f234b0dffdaf9d0471b1c4699521892df2ac38703c461597)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required; NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-5-3/B-verification.json (sha256:85bbe86d2433ae46f234b0dffdaf9d0471b1c4699521892df2ac38703c461597)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-5-3/A-verification.json (sha256:dcd514fe5df7800755225dec43d49a174b33672d8f9b4bbb82594e0d38f18a06); _bmad-output/implementation-artifacts/receipts/story-5-3/B-verification.json (sha256:85bbe86d2433ae46f234b0dffdaf9d0471b1c4699521892df2ac38703c461597)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required; NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-5-3/A-verification.json (sha256:dcd514fe5df7800755225dec43d49a174b33672d8f9b4bbb82594e0d38f18a06); _bmad-output/implementation-artifacts/receipts/story-5-3/B-verification.json (sha256:85bbe86d2433ae46f234b0dffdaf9d0471b1c4699521892df2ac38703c461597)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required; NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** completion Done/backfill **When** xem ngày **Then** hiển thị icon và tên qua hover/focus/touch.
- Evidenced behavior: **Given** số icon vượt capacity responsive **When** render cell **Then** hiển thị đúng +N và mở full accessible list.
- Evidenced behavior: **Given** undo/history correction **When** lưu **Then** icon/+N cập nhật đúng.
- Evidenced behavior: **Given** event kết thúc hoặc challenge chưa Done **When** xem lịch **Then** không tự tạo Done/icon.

### File List

- backend/app/Http/Controllers/ChallengeCompletionRangeController.php
- backend/app/Modules/Challenges/Application/UseCases/GetCompletionsInRangeQuery.php
- backend/routes/api.php
- backend/tests/Contract/CompletionRangeContractTest.php
- backend/tests/Feature/CompletionRangeApiTest.php
- backend/tests/Feature/CompletionRangeQueryTest.php
- contracts/openapi.yaml
- frontend/src/api/__tests__/challenges.spec.ts
- frontend/src/api/challenges.ts
- frontend/src/api/schema.generated.ts
- frontend/src/components/CalendarMonthGrid.vue
- frontend/src/components/ChallengeDoneBadge.vue
- frontend/src/components/__tests__/CalendarMonthGrid.spec.ts
- frontend/src/components/__tests__/ChallengeDoneBadge.spec.ts
- frontend/src/views/CalendarView.vue
- frontend/src/views/__tests__/calendar.spec.ts
- tests/e2e/calendar-done.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

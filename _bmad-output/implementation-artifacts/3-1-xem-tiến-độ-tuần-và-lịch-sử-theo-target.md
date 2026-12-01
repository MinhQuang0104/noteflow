---
story_id: "3.1"
title: Xem tiến độ tuần và lịch sử theo target
status: done
---

# Story 3.1: Xem tiến độ tuần và lịch sử theo target

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want xem Done/target và kết quả lịch sử, So that tôi biết mức hoàn thành theo từng tuần.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-11-28, including the Lead decisions recorded in the Plan, with two slices (A pure progress engine with the target timeline and weekly evaluation, reused by Today and the week day history, HIGH, Lead; B weekly result in the history and distinct loading, error and empty states, MEDIUM, AGY), and Story 2.5 as an added dependency because the evaluation bounds counted days by the archive date.
- dependencies: Story 2.4, recorded done in sprint-status.yaml and implemented on main; Story 2.5, ready-for-dev, which must be done before this Story starts.
- prerequisites: Story 2.2 GetCurrentWeekProgressQuery used by Today and the challenge list; Story 2.4 week day history query and GET /v1/challenges/{id}/weeks/{week_start}/days, ChallengeDayWindow and the history UI; Story 2.5 archived_on; the challenge_target_periods table with the initial period effective on the start date.
- api: GET /v1/challenges/{id}/weeks/{week_start}/days adds an evaluation with done_days, target_days and a status of in_progress, met or not_met; GET /v1/challenges keeps its week_progress shape, now computed by the same engine.
- scope: FR-014 (done days over the week's target, continuing past the target up to seven) and FR-015 (daily history and weekly result, each week evaluated with the target in effect for it) with NFR-010, following AD-2, AD-3 and AD-11. The warm-up week is Story 3.2, streaks and records Stories 3.3 and 3.4, target changes Story 3.5, archive freeze Story 3.6; seeded target periods stand in for Story 3.5 in tests.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** challenge 3/7 có 2–7 ngày Done **When** xem tuần **Then** cùng projection engine dùng cho Hôm nay lần lượt trả 2/3 đến 7/3 **And** phần mở rộng history hiển thị đúng từng ngày.
- AC-2: **Given** target thay đổi theo giai đoạn **When** xem tuần cũ **Then** tuần được đánh giá bằng target có hiệu lực của tuần đó.
- AC-3: **Given** đang tải/lỗi/không dữ liệu **When** mở history **Then** các state phân biệt rõ và không dùng empty thay lỗi.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2]: Add a pure Challenges domain progress engine (no database, clock or framework) with a target timeline built from the challenge's target periods that returns the target in effect for a Monday-to-Sunday week, and a weekly evaluation that counts Done days from the start date up to the earliest of the week end, account-today and archived_on, allows more Done days than the target up to seven, and returns in_progress while the week has not ended and is not yet met, met once the count reaches the target, and not_met for an ended week below it.
- [ ] T-2 [AC-1, AC-2]: Make GetCurrentWeekProgressQuery and the week day history query load the facts once and use the engine, so Today, the challenge list and the history return the same done_days and target_days for the same week; add the evaluation to the week day history response.
- [ ] T-3 [AC-1, AC-2]: Extend the OpenAPI contract with the week evaluation, regenerate frontend types and extend the typed challenges client with API and contract tests.
- [ ] T-4 [AC-1, AC-2, AC-3]: Show the week result in the challenge history ("2/3 ngày", "Đạt mục tiêu", "Chưa đạt" or "Đang diễn ra", with the week's target) next to the seven days, and give the history distinct loading, error with retry and no-data states so a failed load never shows the empty state; add unit tests and a history e2e and collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (the shared progress engine that every challenge view will depend on, time invariants of weeks, account-today and archive, and a public API/OpenAPI contract); MEDIUM for slice B (UI consumer of the slice A client, no contract change).
- invariant: Progress is derived only from persisted facts (start date, archived_on, target periods and daily records) through one domain engine; no view or table stores a progress count.
- invariant: A week is evaluated with the target in effect for that week; a later target never reinterprets an older week.
- invariant: Only Done days from the start date to the earliest of the week end, account-today and archived_on count; more Done days than the target are shown, up to seven.
- invariant: Today, the challenge list and the history return the same done_days and target_days for the same week.
- boundary: The history shows loading, error and no-data as different states; an error never renders as empty.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-31-xem-tiến-độ-tuần-và-lịch-sử-theo-target
- product: docs/product/prd.md#fr-014
- product: docs/product/prd.md#fr-015
- product: docs/product/prd.md#nfr-010
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-2--server-authoritative-account-clock-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-3--facts-are-authoritative-streaks-are-projections-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-13--relational-invariants-and-target-timeline-proposed
- ux: docs/ux/ux-spec.md#52-challenge-và-hôm-nay
- ux: docs/ux/ux-spec.md#10-loading-states
- ux: docs/ux/ux-spec.md#11-error-states
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-3-1/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-1/A-verification.json (sha256:c6c7bac9cfad099ee830602344a7e0a32a1f2da21a3e8659d5d31c3f34bc3f11); _bmad-output/implementation-artifacts/receipts/story-3-1/B-verification-attempt-2.json (sha256:c19112679ec9eea336a29fb9570c55526a2ed0af046c3d6992e72925804f7a52)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-1/A-verification.json (sha256:c6c7bac9cfad099ee830602344a7e0a32a1f2da21a3e8659d5d31c3f34bc3f11); _bmad-output/implementation-artifacts/receipts/story-3-1/B-verification-attempt-2.json (sha256:c19112679ec9eea336a29fb9570c55526a2ed0af046c3d6992e72925804f7a52)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-1/B-verification-attempt-2.json (sha256:c19112679ec9eea336a29fb9570c55526a2ed0af046c3d6992e72925804f7a52)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** challenge 3/7 có 2–7 ngày Done **When** xem tuần **Then** cùng projection engine dùng cho Hôm nay lần lượt trả 2/3 đến 7/3 **And** phần mở rộng history hiển thị đúng từng ngày.
- Evidenced behavior: **Given** target thay đổi theo giai đoạn **When** xem tuần cũ **Then** tuần được đánh giá bằng target có hiệu lực của tuần đó.
- Evidenced behavior: **Given** đang tải/lỗi/không dữ liệu **When** mở history **Then** các state phân biệt rõ và không dùng empty thay lỗi.

### File List

- backend/app/Modules/Challenges/Application/UseCases/GetChallengeWeekDaysQuery.php
- backend/app/Modules/Challenges/Application/UseCases/GetCurrentWeekProgressQuery.php
- backend/app/Modules/Challenges/Domain/Progress/ProgressEngine.php
- backend/app/Modules/Challenges/Domain/Progress/TargetTimeline.php
- backend/app/Modules/Challenges/Domain/Progress/WeekEvaluation.php
- backend/tests/Contract/ChallengeContractTest.php
- backend/tests/Feature/ChallengeWeekDaysApiTest.php
- backend/tests/Feature/ChallengeWeekDaysTest.php
- backend/tests/Feature/ChallengeWeekProgressTest.php
- backend/tests/Unit/ProgressEngineTest.php
- backend/tests/Unit/TargetTimelineTest.php
- contracts/openapi.yaml
- frontend/src/api/__tests__/challenges.spec.ts
- frontend/src/api/challenges.ts
- frontend/src/api/schema.generated.ts
- frontend/src/components/ChallengeWeekHistory.vue
- frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts
- frontend/src/views/__tests__/challenges.spec.ts
- tests/e2e/challenge-progress.spec.ts
- tests/e2e/helpers/db-helper.php

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

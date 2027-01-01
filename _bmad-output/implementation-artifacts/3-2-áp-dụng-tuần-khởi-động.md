---
story_id: "3.2"
title: Áp dụng tuần khởi động
status: done
---

# Story 3.2: Áp dụng tuần khởi động

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want biết khi nào streak bắt đầu tính, So that tuần bắt đầu giữa chừng không bị coi là thất bại.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-11-28, including the Lead decisions recorded in the Plan, with two slices (A streak anchor in the progress engine, the challenge progress summary query, API, contract and typed client, HIGH, Lead; B progress summary in the challenge detail and the warm-up label in the history, MEDIUM, AGY), and one progress summary endpoint that Stories 3.3 to 3.6 extend.
- dependencies: Story 3.1, which must be done before this Story starts.
- prerequisites: Story 3.1 progress engine, target timeline and weekly evaluation; Story 2.4 week day history; Story 2.5 archived_on; Story 1.3 AccountTimeContext.
- api: GET /v1/challenges/{id}/progress returns the owner's challenge progress summary with counting_from (the date streaks start counting) and warm_up_active; the week day history marks the warm-up week.
- scope: FR-016 (a start date in mid-week makes that week a warm-up week whose facts are kept but neither add to nor break a streak, counting from the next Monday; a Monday start counts at once; the same anchor for 1–6/7 and 7/7) with NFR-003, NFR-010 and UX-DR9, following AD-3. Streak counts and records are Stories 3.3 and 3.4; a target change never adds a new warm-up (Story 3.5).
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** start date giữa tuần **When** có hoặc thiếu Done trong tuần đầu **Then** facts được lưu nhưng không cộng/ngắt streak và UI nêu ngày bắt đầu tính kế tiếp.
- AC-2: **Given** start date Thứ Hai **When** đánh giá streak **Then** tính ngay từ ngày đó.
- AC-3: **Given** target 1–6/7 hoặc 7/7 **When** áp dụng warm-up **Then** cùng một mốc được dùng cho cả hai nhóm.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2, AC-3]: Add the streak anchor to the progress engine: counting_from is the start date when it is a Monday and the next Monday otherwise, for every target; the weekly evaluation marks a week before counting_from as warm_up while keeping its done days and result visible.
- [ ] T-2 [AC-1, AC-2, AC-3]: Add the owner-scoped challenge progress summary query and GET /v1/challenges/{id}/progress returning counting_from and warm_up_active (account-today before counting_from) from the account time context, add warm_up to the week evaluation, extend the OpenAPI contract, regenerate types and extend the typed challenges client with API and contract tests.
- [ ] T-3 [AC-1, AC-2]: Add a progress summary block to the challenge detail that, during the warm-up week, says it is a warm-up week whose Done days are kept and that the streak starts counting from the stated Monday, and label the warm-up week in the history as "Tuần khởi động"; add unit tests and a warm-up e2e and collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (the streak anchor every streak rule will depend on, account-time invariants and a public API/OpenAPI contract); MEDIUM for slice B (UI consumer of the slice A client, no contract change).
- invariant: counting_from is derived from start_date only: the start date itself when it is a Monday, otherwise the next Monday; it is the same for every target and never moves when a target changes.
- invariant: Done facts in the warm-up week are stored and shown but never count toward or break a streak.
- invariant: warm_up_active compares counting_from with the server account-today, never the device date.
- boundary: The progress summary is owner-scoped and read-only; another owner's challenge is not found.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-32-áp-dụng-tuần-khởi-động
- product: docs/product/prd.md#fr-016
- product: docs/product/prd.md#nfr-003
- product: docs/product/prd.md#nfr-010
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-3--facts-are-authoritative-streaks-are-projections-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-15--phptypescript-api-contract-ownership-adopted
- ux: docs/ux/ux-spec.md#52-challenge-và-hôm-nay
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-3-2/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-2/A-verification.json (sha256:88f1c3c76c444ff6cee4c1ddc8c97a71a2b7cd0b7c9fe28c08ffc1d48f084cad); _bmad-output/implementation-artifacts/receipts/story-3-2/B-verification.json (sha256:5e099430a990b65bc0b4831d6a64d2f7d8ee065f62e6b93b2b43fb322321c825)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-2/A-verification.json (sha256:88f1c3c76c444ff6cee4c1ddc8c97a71a2b7cd0b7c9fe28c08ffc1d48f084cad); _bmad-output/implementation-artifacts/receipts/story-3-2/B-verification.json (sha256:5e099430a990b65bc0b4831d6a64d2f7d8ee065f62e6b93b2b43fb322321c825)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-2/A-verification.json (sha256:88f1c3c76c444ff6cee4c1ddc8c97a71a2b7cd0b7c9fe28c08ffc1d48f084cad)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** start date giữa tuần **When** có hoặc thiếu Done trong tuần đầu **Then** facts được lưu nhưng không cộng/ngắt streak và UI nêu ngày bắt đầu tính kế tiếp.
- Evidenced behavior: **Given** start date Thứ Hai **When** đánh giá streak **Then** tính ngay từ ngày đó.
- Evidenced behavior: **Given** target 1–6/7 hoặc 7/7 **When** áp dụng warm-up **Then** cùng một mốc được dùng cho cả hai nhóm.

### File List

- backend/app/Http/Controllers/ChallengeProgressController.php
- backend/app/Modules/Challenges/Application/UseCases/GetChallengeProgressSummaryQuery.php
- backend/app/Modules/Challenges/Application/UseCases/GetChallengeWeekDaysQuery.php
- backend/app/Modules/Challenges/Domain/Progress/ProgressEngine.php
- backend/app/Modules/Challenges/Domain/Progress/StreakAnchor.php
- backend/app/Modules/Challenges/Domain/Progress/WeekEvaluation.php
- backend/routes/api.php
- backend/tests/Contract/ChallengeContractTest.php
- backend/tests/Feature/ChallengeProgressSummaryApiTest.php
- backend/tests/Feature/ChallengeProgressSummaryTest.php
- backend/tests/Feature/ChallengeWeekDaysApiTest.php
- backend/tests/Feature/ChallengeWeekDaysTest.php
- backend/tests/Unit/ProgressEngineTest.php
- backend/tests/Unit/StreakAnchorTest.php
- contracts/openapi.yaml
- frontend/src/api/__tests__/challenges.spec.ts
- frontend/src/api/challenges.ts
- frontend/src/api/schema.generated.ts
- frontend/src/components/ChallengeProgressSummary.vue
- frontend/src/components/ChallengeWeekHistory.vue
- frontend/src/components/__tests__/ChallengeProgressSummary.spec.ts
- frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts
- frontend/src/views/ChallengesView.vue
- frontend/src/views/__tests__/challenges.spec.ts
- tests/e2e/challenge-streak.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

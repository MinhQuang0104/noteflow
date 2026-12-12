---
story_id: "3.3"
title: Tính streak theo tuần cho target 1–6/7
status: done
---

# Story 3.3: Tính streak theo tuần cho target 1–6/7

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want xem streak tuần, So that tôi biết số tuần liên tiếp đạt target.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-11-28, including the Lead decisions recorded in the Plan, with two slices (A weekly streak in the progress engine and the progress summary, HIGH, Lead; B current streak and record in the challenge detail, MEDIUM, AGY), run before Story 3.4 because both extend the same engine and summary.
- dependencies: Story 3.2, which must be done before this Story starts.
- prerequisites: Story 3.1 weekly evaluation with the target in effect per week; Story 3.2 counting_from, warm-up and GET /v1/challenges/{id}/progress.
- api: the progress summary adds streak_unit (week for a 1–6/7 target), current_streak and longest_streak with its unit.
- scope: FR-017 (consecutive weeks meeting the target; the current week in progress does not break the streak and adds one week once met; an ended week below the target breaks it; extra Done days add nothing) and FR-019 for the week unit (current and longest with the unit "tuần"), following AD-3. The day unit is Story 3.4; target changes and per-unit records across a unit switch are Story 3.5; archive freeze and "Chuỗi khi kết thúc theo dõi" are Story 3.6.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** các tuần hoàn tất liên tiếp đạt target **When** xem challenge **Then** current/longest streak tăng đúng một lần mỗi tuần và có đơn vị “tuần”.
- AC-2: **Given** tuần hiện tại chưa đạt nhưng chưa kết thúc **When** xem streak **Then** streak trước đó chưa bị ngắt.
- AC-3: **Given** một tuần đã kết thúc không đạt **When** tính streak **Then** current streak ngắt; Done vượt target không cộng thêm tuần.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2, AC-3]: Add the weekly streak to the progress engine for a 1–6/7 target: walk the weeks from counting_from to the week of account-today, add one week for each met week (the current week only once met), reset the current streak to zero after an ended week that is not met, never break on the current week in progress, never add more than one week for extra Done days, and keep the longest weekly streak over the whole history.
- [ ] T-2 [AC-1, AC-2, AC-3]: Add streak_unit, current_streak and longest_streak to the progress summary query and response for 1–6/7 challenges, extend the OpenAPI contract, regenerate types and extend the typed challenges client with API and contract tests.
- [ ] T-3 [AC-1, AC-2, AC-3]: Show "Chuỗi hiện tại: N tuần" and "Kỷ lục: N tuần" in the challenge detail summary, separate from the "x/y ngày tuần này" progress, refreshed after any Done, backfill or undo; add unit tests and a weekly streak e2e and collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (streak correctness across week boundaries, account-today and history edits in the shared engine, and a public API/OpenAPI contract); MEDIUM for slice B (UI consumer of the slice A client, no contract change).
- invariant: Each met week adds exactly one week to the streak regardless of how many days above the target were Done.
- invariant: The current week only adds once met and never breaks the streak while it has not ended; an ended week below its target resets the current streak to zero.
- invariant: Streaks are derived on read from facts, so a backfill or undo in any past week changes the result on the next read without stored counters.
- invariant: Weeks before counting_from never add to or break the streak.
- boundary: The weekly streak is always labelled in weeks and never mixed with the done days of the week.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-33-tính-streak-theo-tuần-cho-target-167
- product: docs/product/prd.md#fr-017
- product: docs/product/prd.md#fr-019
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-3--facts-are-authoritative-streaks-are-projections-proposed
- ux: docs/ux/ux-spec.md#52-challenge-và-hôm-nay
- ux: docs/ux/ux-spec.md#14-accessibility-considerations
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-3-3/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-3/A-verification.json (sha256:38c73130eef39ad3ea27eaff7bd5748a19f0aba97f631b0b0d0278530ac9dd43); _bmad-output/implementation-artifacts/receipts/story-3-3/B-verification.json (sha256:764cf97c2b76be4f821133c3c5645336b1d9424820c7fb95a27884c9176cbb29)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-3/A-verification.json (sha256:38c73130eef39ad3ea27eaff7bd5748a19f0aba97f631b0b0d0278530ac9dd43); _bmad-output/implementation-artifacts/receipts/story-3-3/B-verification.json (sha256:764cf97c2b76be4f821133c3c5645336b1d9424820c7fb95a27884c9176cbb29)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-3/A-verification.json (sha256:38c73130eef39ad3ea27eaff7bd5748a19f0aba97f631b0b0d0278530ac9dd43); _bmad-output/implementation-artifacts/receipts/story-3-3/B-verification.json (sha256:764cf97c2b76be4f821133c3c5645336b1d9424820c7fb95a27884c9176cbb29)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** các tuần hoàn tất liên tiếp đạt target **When** xem challenge **Then** current/longest streak tăng đúng một lần mỗi tuần và có đơn vị “tuần”.
- Evidenced behavior: **Given** tuần hiện tại chưa đạt nhưng chưa kết thúc **When** xem streak **Then** streak trước đó chưa bị ngắt.
- Evidenced behavior: **Given** một tuần đã kết thúc không đạt **When** tính streak **Then** current streak ngắt; Done vượt target không cộng thêm tuần.

### File List

- backend/app/Modules/Challenges/Application/UseCases/GetChallengeProgressSummaryQuery.php
- backend/app/Modules/Challenges/Domain/Progress/ProgressEngine.php
- backend/app/Modules/Challenges/Domain/Progress/WeeklyStreak.php
- backend/tests/Contract/ChallengeContractTest.php
- backend/tests/Feature/ChallengeProgressSummaryApiTest.php
- backend/tests/Feature/ChallengeProgressSummaryTest.php
- backend/tests/Unit/ProgressEngineTest.php
- backend/tests/Unit/WeeklyStreakTest.php
- contracts/openapi.yaml
- frontend/src/api/__tests__/challenges.spec.ts
- frontend/src/api/challenges.ts
- frontend/src/api/schema.generated.ts
- frontend/src/components/ChallengeProgressSummary.vue
- frontend/src/components/__tests__/ChallengeProgressSummary.spec.ts
- frontend/src/views/__tests__/challenges.spec.ts
- tests/e2e/challenge-streak.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

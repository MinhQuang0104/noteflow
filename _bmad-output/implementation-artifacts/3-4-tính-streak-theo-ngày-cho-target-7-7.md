---
story_id: "3.4"
title: Tính streak theo ngày cho target 7/7
status: done
---

# Story 3.4: Tính streak theo ngày cho target 7/7

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want xem streak ngày cho challenge 7/7, So that chuỗi liên tục phản ánh đúng từng ngày.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-11-28, including the Lead decisions recorded in the Plan, with two slices (A daily streak in the progress engine and the progress summary, HIGH, Lead; B day-unit streak in the challenge detail, MEDIUM, AGY), Story 3.3 as an added dependency because both extend the same engine, summary and detail block.
- dependencies: Story 3.2 and Story 3.3, which must be done before this Story starts.
- prerequisites: Story 3.2 counting_from and the progress summary; Story 3.3 streak_unit, current_streak and longest_streak; Story 3.1 weekly evaluation.
- api: for a 7/7 target the progress summary returns streak_unit day with current_streak and longest_streak in days; the week progress stays as Story 3.1 returns it.
- scope: FR-018 (consecutive Done days from counting_from, not reset at a week boundary; today not yet Done keeps the streak up to yesterday until today ends; a fully missed day breaks it; weekly progress and results still shown) and FR-019 for the day unit, following AD-3. Target changes between groups are Story 3.5 and archive freeze Story 3.6.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** các ngày Done liên tiếp **When** xem challenge **Then** current/longest streak có số đúng và đơn vị “ngày”, không reset ở ranh giới tuần.
- AC-2: **Given** hôm nay chưa kết thúc và chưa Done **When** xem streak **Then** giữ chuỗi đến hôm qua.
- AC-3: **Given** bỏ lỡ trọn một ngày **When** sang ngày tiếp theo **Then** current streak ngắt nhưng weekly progress vẫn đúng.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2, AC-3]: Add the daily streak to the progress engine for a 7/7 target: count consecutive Done days from counting_from through account-today, include today only when it is Done, keep the run up to yesterday while today is not Done, reset to zero after any fully missed day before today, ignore week boundaries, and keep the longest daily streak over the whole history.
- [ ] T-2 [AC-1, AC-2, AC-3]: Return streak_unit day, current_streak and longest_streak for 7/7 challenges from the progress summary query, keep the weekly evaluation unchanged, extend the OpenAPI contract and typed client with API and contract tests.
- [ ] T-3 [AC-1, AC-2, AC-3]: Show "Chuỗi hiện tại: N ngày" and "Kỷ lục: N ngày" for 7/7 challenges in the challenge detail summary while keeping the "x/7 ngày tuần này" progress; add unit tests and a daily streak e2e and collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (streak correctness across day and week boundaries and account-today in the shared engine, and a public API/OpenAPI contract); MEDIUM for slice B (UI consumer of the slice A client, no contract change).
- invariant: A 7/7 streak counts consecutive Done days and never resets at a Monday.
- invariant: Today not yet Done keeps the streak up to yesterday; only a fully ended day without Done breaks it.
- invariant: Days before counting_from never add to or break the streak.
- invariant: The day streak and the weekly progress are computed from the same facts and shown with different units.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-34-tính-streak-theo-ngày-cho-target-77
- product: docs/product/prd.md#fr-018
- product: docs/product/prd.md#fr-019
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-3--facts-are-authoritative-streaks-are-projections-proposed
- ux: docs/ux/ux-spec.md#52-challenge-và-hôm-nay
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-3-4/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-4/A-verification.json (sha256:203b4ee4c847faa46ba5a8b7042bcaaf948651ec62432804e55d4936891571db); _bmad-output/implementation-artifacts/receipts/story-3-4/B-verification.json (sha256:1307192ee9458d238b1753a136572538def6f1809414ddb45914b3811c428b3e)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-4/A-verification.json (sha256:203b4ee4c847faa46ba5a8b7042bcaaf948651ec62432804e55d4936891571db); _bmad-output/implementation-artifacts/receipts/story-3-4/B-verification.json (sha256:1307192ee9458d238b1753a136572538def6f1809414ddb45914b3811c428b3e)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-4/A-verification.json (sha256:203b4ee4c847faa46ba5a8b7042bcaaf948651ec62432804e55d4936891571db); _bmad-output/implementation-artifacts/receipts/story-3-4/B-verification.json (sha256:1307192ee9458d238b1753a136572538def6f1809414ddb45914b3811c428b3e)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** các ngày Done liên tiếp **When** xem challenge **Then** current/longest streak có số đúng và đơn vị “ngày”, không reset ở ranh giới tuần.
- Evidenced behavior: **Given** hôm nay chưa kết thúc và chưa Done **When** xem streak **Then** giữ chuỗi đến hôm qua.
- Evidenced behavior: **Given** bỏ lỡ trọn một ngày **When** sang ngày tiếp theo **Then** current streak ngắt nhưng weekly progress vẫn đúng.

### File List

- backend/app/Modules/Challenges/Application/UseCases/GetChallengeProgressSummaryQuery.php
- backend/app/Modules/Challenges/Domain/Progress/DailyStreak.php
- backend/app/Modules/Challenges/Domain/Progress/ProgressEngine.php
- backend/tests/Contract/ChallengeContractTest.php
- backend/tests/Feature/ChallengeProgressSummaryApiTest.php
- backend/tests/Feature/ChallengeProgressSummaryTest.php
- backend/tests/Unit/DailyStreakTest.php
- backend/tests/Unit/ProgressEngineTest.php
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

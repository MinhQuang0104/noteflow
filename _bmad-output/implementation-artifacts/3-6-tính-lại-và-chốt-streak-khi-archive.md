---
story_id: "3.6"
title: Tính lại và chốt streak khi archive
status: done
---

# Story 3.6: Tính lại và chốt streak khi archive

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want kết quả được tính lại sau sửa history và chốt đúng khi archive, So that streak/record luôn phản ánh facts.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-11-28, including the Lead decisions recorded in the Plan, with two slices (A archive freeze in the progress engine and recalculation evidence, HIGH, Lead; B archived streak labels and refresh after history edits, MEDIUM, AGY), with the calendar projection deferred to Story 5.3, which is not planned yet.
- dependencies: Story 3.5, which must be done before this Story starts.
- prerequisites: Story 2.5 archived_on and archived history edits within the start–archive range; Story 2.6 conflict resolution; Stories 3.1 to 3.5 progress engine, weekly and daily streaks, unit segments and the progress summary.
- api: the progress summary adds final (true for an archived challenge) and, for the archive week of a 1–6/7 challenge, a final_week_status of met or tracking_ended; the week evaluation marks that week the same way.
- scope: FR-042 (streaks frozen at the archive date: a 1–6/7 archive week that met its target counts one week, otherwise "Kết thúc theo dõi" with no add and no break; weeks ended before it are judged normally; a 7/7 archive day that is Done counts, otherwise the streak is kept up to the day before, and earlier missed days still break it; archive in the warm-up week gives 0; "Chuỗi khi kết thúc theo dõi" never decays with time but is recalculated after a valid history edit), FR-019 for the archived label and FR-023 for the views that exist now, with NFR-003, NFR-010, UX-DR9 and UX-DR10, following AD-3. Calendar icons are Story 5.3.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** backfill/undo/resolve conflict **When** lưu thành công **Then** progress/history/current streak/longest record/calendar projection được derive lại từ target timeline.
- AC-2: **Given** archive challenge 1–6/7 giữa tuần **When** tuần đã đạt target **Then** tính một tuần; nếu chưa đạt thì “Kết thúc theo dõi” không cộng/ngắt chuỗi trước.
- AC-3: **Given** archive challenge 7/7 **When** archive day Done/chưa Done **Then** tính hoặc giữ chuỗi đến hôm qua theo rule và các missed day trước đó vẫn có hiệu lực.
- AC-4: **Given** sửa history archived trong range **When** lưu **Then** “Chuỗi khi kết thúc theo dõi” và record được tính lại, không trôi theo thời gian.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-2, AC-3, AC-4]: Evaluate an archived challenge in the progress engine as of archived_on instead of account-today: for 1–6/7 the archive week counts one week when met and is tracking_ended otherwise, adding nothing and breaking nothing, while weeks ended before it are judged normally; for 7/7 a Done archive day counts and an archive day not Done keeps the streak up to the day before, with earlier missed days still breaking it; an archive inside the warm-up week gives 0; the result never changes as account-today moves on.
- [ ] T-2 [AC-1, AC-2, AC-3, AC-4]: Add final and final_week_status to the progress summary and the archive week evaluation, extend the OpenAPI contract and typed client with API and contract tests, and prove with feature tests that a backfill, undo or conflict resolution on an active or archived challenge changes progress, history, current streak and longest record on the next read from the target timeline alone.
- [ ] T-3 [AC-1, AC-2, AC-3, AC-4]: In the challenge detail of an archived challenge label the streak "Chuỗi khi kết thúc theo dõi" with its unit and keep the record, label an unmet archive week "Kết thúc theo dõi" in the history, and refetch the summary, Today and history after every successful Done, backfill, undo or conflict resolution; add unit tests and an archive streak e2e and collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (streak freeze rules at the archive boundary, recalculation from facts in the shared engine and a public API/OpenAPI contract); MEDIUM for slice B (UI consumer of the slice A client, no contract change).
- invariant: An archived challenge is evaluated as of archived_on; its streak and record never decay or grow as time passes.
- invariant: An unmet 1–6/7 archive week neither adds to nor breaks the earlier streak; a met one adds exactly one week.
- invariant: A 7/7 archive day not Done keeps the streak up to the day before; missed days before the archive day still break it.
- invariant: Every projection is recalculated from start date, archived_on, the target timeline and daily records on read; a valid history edit changes the result on the next read with no stored counter to repair.
- boundary: The calendar projection is not part of this Story; Story 5.3 will read the same engine.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-36-tính-lại-và-chốt-streak-khi-archive
- product: docs/product/prd.md#fr-042
- product: docs/product/prd.md#fr-019
- product: docs/product/prd.md#fr-023
- product: docs/product/prd.md#nfr-003
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-3--facts-are-authoritative-streaks-are-projections-proposed
- ux: docs/ux/ux-spec.md#pf-07-sửa-lịch-sử-mục-tiêu-và-lưu-trữ-challenge
- ux: docs/ux/ux-spec.md#85-cập-nhật-liên-màn-hình
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-3-6/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-6/A-verification.json (sha256:678f477f3aa726c5cdbe3f6f74ddb53780933ec34b18e43a0c59760ee6fa6a63); _bmad-output/implementation-artifacts/receipts/story-3-6/B-verification.json (sha256:b3c5202e85ccbb6d001df0c7f2e003ef88f93dd097736a2c51a4354f167b8a7b)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-6/A-verification.json (sha256:678f477f3aa726c5cdbe3f6f74ddb53780933ec34b18e43a0c59760ee6fa6a63); _bmad-output/implementation-artifacts/receipts/story-3-6/B-verification.json (sha256:b3c5202e85ccbb6d001df0c7f2e003ef88f93dd097736a2c51a4354f167b8a7b)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-6/A-verification.json (sha256:678f477f3aa726c5cdbe3f6f74ddb53780933ec34b18e43a0c59760ee6fa6a63); _bmad-output/implementation-artifacts/receipts/story-3-6/B-verification.json (sha256:b3c5202e85ccbb6d001df0c7f2e003ef88f93dd097736a2c51a4354f167b8a7b)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-6/A-verification.json (sha256:678f477f3aa726c5cdbe3f6f74ddb53780933ec34b18e43a0c59760ee6fa6a63); _bmad-output/implementation-artifacts/receipts/story-3-6/B-verification.json (sha256:b3c5202e85ccbb6d001df0c7f2e003ef88f93dd097736a2c51a4354f167b8a7b)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** backfill/undo/resolve conflict **When** lưu thành công **Then** progress/history/current streak/longest record/calendar projection được derive lại từ target timeline.
- Evidenced behavior: **Given** archive challenge 1–6/7 giữa tuần **When** tuần đã đạt target **Then** tính một tuần; nếu chưa đạt thì “Kết thúc theo dõi” không cộng/ngắt chuỗi trước.
- Evidenced behavior: **Given** archive challenge 7/7 **When** archive day Done/chưa Done **Then** tính hoặc giữ chuỗi đến hôm qua theo rule và các missed day trước đó vẫn có hiệu lực.
- Evidenced behavior: **Given** sửa history archived trong range **When** lưu **Then** “Chuỗi khi kết thúc theo dõi” và record được tính lại, không trôi theo thời gian.

### File List

- backend/app/Modules/Challenges/Application/UseCases/GetChallengeProgressSummaryQuery.php
- backend/app/Modules/Challenges/Domain/Progress/ProgressEngine.php
- backend/app/Modules/Challenges/Domain/Progress/WeekEvaluation.php
- backend/app/Modules/Challenges/Domain/Progress/WeeklyStreak.php
- backend/tests/Contract/ChallengeContractTest.php
- backend/tests/Feature/ChallengeProgressRecalculationTest.php
- backend/tests/Feature/ChallengeProgressSummaryApiTest.php
- backend/tests/Feature/ChallengeProgressSummaryTest.php
- backend/tests/Feature/ChallengeWeekDaysTest.php
- backend/tests/Unit/ArchiveFreezeTest.php
- backend/tests/Unit/ProgressEngineTest.php
- contracts/openapi.yaml
- frontend/src/api/__tests__/challenges.spec.ts
- frontend/src/api/challenges.ts
- frontend/src/api/schema.generated.ts
- frontend/src/components/ChallengeProgressSummary.vue
- frontend/src/components/ChallengeWeekHistory.vue
- frontend/src/components/__tests__/ChallengeProgressSummary.spec.ts
- frontend/src/components/__tests__/ChallengeTargetEditor.spec.ts
- frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts
- frontend/src/views/__tests__/challenges.spec.ts
- tests/e2e/challenge-archive-streak.spec.ts
- tests/e2e/challenge-streak.spec.ts
- tests/e2e/helpers/db-helper.php

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

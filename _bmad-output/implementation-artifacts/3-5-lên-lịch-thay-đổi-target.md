---
story_id: "3.5"
title: Lên lịch thay đổi target
status: done
---

# Story 3.5: Lên lịch thay đổi target

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want thay đổi target từ tuần sau, So that history cũ và streak không bị diễn giải lại.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-11-28, including the Lead decisions recorded in the Plan, with two slices (A pending target commands, unit segments and per-unit records in the progress engine, API, contract and typed client, HIGH, Lead; B target editor in the challenge detail, MEDIUM, AGY), with the challenge row_version as the base version of a pending target change.
- dependencies: Story 2.5, Story 3.3 and Story 3.4, which must be done before this Story starts.
- prerequisites: Story 2.5 archive removing target periods effective after the archive date in its transaction; Story 3.1 target timeline; Stories 3.3 and 3.4 weekly and daily streaks and the progress summary; Story 2.1 challenge row_version, account revision, data epoch, write state and command ledger.
- api: PUT /v1/challenges/{id}/pending-target with command_id, data_epoch, base_version and target_days sets or replaces the one pending target effective next Monday; DELETE /v1/challenges/{id}/pending-target with command_id, data_epoch and base_version cancels it; the progress summary adds current_target, pending_target with its effective_from, and longest_streak per unit.
- scope: FR-020 (a change takes effect next Monday, one pending target that a later change replaces and that can be cancelled before it applies, current, pending and effective date shown), FR-021 (a change within 1–6/7 continues the weekly streak and never re-evaluates older weeks), FR-022 (a switch between 1–6/7 and 7/7 starts the current streak at 0 in the new unit with no new warm-up and no joining with an earlier run of that unit) and FR-013 for the pending target cancelled by archive, with UX-DR9, following AD-3 and AD-13. The archive freeze is Story 3.6.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** challenge active **When** đặt target mới **Then** chỉ một pending target có hiệu lực Thứ Hai kế tiếp và UI hiển thị current/pending/effective date.
- AC-2: **Given** pending target tồn tại **When** sửa hoặc hủy **Then** thay thế hoặc xóa đúng pending period, không đổi target hiện hành.
- AC-3: **Given** pending target tồn tại **When** owner archive challenge **Then** pending target bị hủy trong cùng transaction với archive.
- AC-4: **Given** đổi trong 1–6/7 **When** target có hiệu lực **Then** weekly streak tiếp tục theo kết quả và history cũ giữ target cũ.
- AC-5: **Given** đổi giữa 1–6/7 và 7/7 **When** có hiệu lực **Then** current streak bắt đầu từ 0 theo đơn vị mới, không có warm-up mới và records theo từng đơn vị được giữ riêng.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2]: Add the set and cancel pending target use cases under the account lock, open write state, data epoch, command ledger and the challenge base_version: target_days 1 to 7, effective_from is the Monday after the account-today of the use case, at most one period effective after account-today exists, setting again replaces it, cancelling removes only it, the period in effect is never changed, an archived challenge is rejected, and each real change advances the challenge row_version and account_revision once.
- [ ] T-2 [AC-3]: Prove that archive removes a pending period in the same transaction, with no pending period left after a committed archive and none removed by a failed one.
- [ ] T-3 [AC-4, AC-5]: Split the target timeline into unit segments in the progress engine (week for 1–6/7, day for 7/7): consecutive periods of the same unit form one segment so a change within 1–6/7 continues the weekly streak with each week judged by its own target; a switch to the other unit starts a new segment whose current streak starts at 0 from its effective Monday with no warm-up; a return to an earlier unit never joins an older segment; the longest streak is kept per unit over all segments of that unit.
- [ ] T-4 [AC-1, AC-2, AC-4, AC-5]: Expose the pending target endpoints and add current_target, pending_target and per-unit longest_streak to the progress summary through the versioned OpenAPI contract with problem details for validation, stale version with the current snapshot, archived challenge, stale epoch, write fence and idempotency reuse; regenerate types and extend the typed challenges client with API and contract tests.
- [ ] T-5 [AC-1, AC-2, AC-5]: Add a target editor to the challenge detail showing the current target, the pending target with its effective Monday and actions to set, change or cancel it, with a field error for a target outside 1 to 7; show each unit's record ("Kỷ lục: N tuần", "Kỷ lục: N ngày") once both exist; hide target changes for an archived challenge; add unit tests and a target change e2e and collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (owner-scoped versioned writes to the target timeline, streak correctness across target and unit changes in the shared engine, and a public API/OpenAPI contract); MEDIUM for slice B (UI consumer of the slice A client with a new editor, no contract change).
- invariant: At most one target period is effective after account-today, always on the next Monday; the period in effect for the current week never changes.
- invariant: Older weeks are always judged with the target in effect for them; a pending or new target never reinterprets history.
- invariant: A unit switch starts a new current streak at 0 with no new warm-up and never joins an older run of that unit; longest records are kept per unit and never converted or added across units.
- invariant: Archive and pending target removal commit together or not at all.
- invariant: Every pending target change keeps the account lock, write-state fence, data epoch and command ledger; each real change advances row_version and account_revision exactly once.
- boundary: All reads and writes are owner-scoped; another owner's challenge is not found.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-35-lên-lịch-thay-đổi-target
- product: docs/product/prd.md#fr-013
- product: docs/product/prd.md#fr-020
- product: docs/product/prd.md#fr-021
- product: docs/product/prd.md#fr-022
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-3--facts-are-authoritative-streaks-are-projections-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-13--relational-invariants-and-target-timeline-proposed
- ux: docs/ux/ux-spec.md#pf-07-sửa-lịch-sử-mục-tiêu-và-lưu-trữ-challenge
- ux: docs/ux/ux-spec.md#52-challenge-và-hôm-nay
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-3-5/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-5/A-verification.json (sha256:7c606b98427efbf605e0937e3a7e742e6f56021edff8befcd80f54af3bbe09c6); _bmad-output/implementation-artifacts/receipts/story-3-5/B-verification.json (sha256:f2f72b95ef2ef2669e013927016e4d731dbd5ba80b8e532394694b648fb69c27)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-5/A-verification.json (sha256:7c606b98427efbf605e0937e3a7e742e6f56021edff8befcd80f54af3bbe09c6); _bmad-output/implementation-artifacts/receipts/story-3-5/B-verification.json (sha256:f2f72b95ef2ef2669e013927016e4d731dbd5ba80b8e532394694b648fb69c27)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-5/A-verification.json (sha256:7c606b98427efbf605e0937e3a7e742e6f56021edff8befcd80f54af3bbe09c6)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-5/A-verification.json (sha256:7c606b98427efbf605e0937e3a7e742e6f56021edff8befcd80f54af3bbe09c6)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-5: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-3-5/A-verification.json (sha256:7c606b98427efbf605e0937e3a7e742e6f56021edff8befcd80f54af3bbe09c6); _bmad-output/implementation-artifacts/receipts/story-3-5/B-verification.json (sha256:f2f72b95ef2ef2669e013927016e4d731dbd5ba80b8e532394694b648fb69c27)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** challenge active **When** đặt target mới **Then** chỉ một pending target có hiệu lực Thứ Hai kế tiếp và UI hiển thị current/pending/effective date.
- Evidenced behavior: **Given** pending target tồn tại **When** sửa hoặc hủy **Then** thay thế hoặc xóa đúng pending period, không đổi target hiện hành.
- Evidenced behavior: **Given** pending target tồn tại **When** owner archive challenge **Then** pending target bị hủy trong cùng transaction với archive.
- Evidenced behavior: **Given** đổi trong 1–6/7 **When** target có hiệu lực **Then** weekly streak tiếp tục theo kết quả và history cũ giữ target cũ.
- Evidenced behavior: **Given** đổi giữa 1–6/7 và 7/7 **When** có hiệu lực **Then** current streak bắt đầu từ 0 theo đơn vị mới, không có warm-up mới và records theo từng đơn vị được giữ riêng.

### File List

- backend/app/Http/Controllers/ChallengeTargetController.php
- backend/app/Modules/Challenges/Application/Commands/CancelPendingTargetCommand.php
- backend/app/Modules/Challenges/Application/Commands/SetPendingTargetCommand.php
- backend/app/Modules/Challenges/Application/UseCases/ArchiveChallengeUseCase.php
- backend/app/Modules/Challenges/Application/UseCases/CancelPendingTargetUseCase.php
- backend/app/Modules/Challenges/Application/UseCases/GetChallengeDetailQuery.php
- backend/app/Modules/Challenges/Application/UseCases/GetChallengeListQuery.php
- backend/app/Modules/Challenges/Application/UseCases/GetChallengeProgressSummaryQuery.php
- backend/app/Modules/Challenges/Application/UseCases/SetPendingTargetUseCase.php
- backend/app/Modules/Challenges/Application/UseCases/UpdateChallengeMetadataUseCase.php
- backend/app/Modules/Challenges/Domain/Progress/ProgressEngine.php
- backend/app/Modules/Challenges/Domain/Progress/TargetTimeline.php
- backend/routes/api.php
- backend/tests/Contract/ChallengeContractTest.php
- backend/tests/Feature/ChallengeArchiveTest.php
- backend/tests/Feature/ChallengePendingTargetApiTest.php
- backend/tests/Feature/ChallengePendingTargetTest.php
- backend/tests/Feature/ChallengeProgressSummaryApiTest.php
- backend/tests/Feature/ChallengeProgressSummaryTest.php
- backend/tests/Unit/ProgressEngineTest.php
- backend/tests/Unit/TargetTimelineTest.php
- contracts/openapi.yaml
- frontend/src/api/__tests__/challenges.spec.ts
- frontend/src/api/challenges.ts
- frontend/src/api/schema.generated.ts
- frontend/src/components/ChallengeProgressSummary.vue
- frontend/src/components/ChallengeTargetEditor.vue
- frontend/src/components/__tests__/ChallengeProgressSummary.spec.ts
- frontend/src/components/__tests__/ChallengeTargetEditor.spec.ts
- frontend/src/views/ChallengesView.vue
- frontend/src/views/__tests__/challenges.spec.ts
- tests/e2e/challenge-streak.spec.ts
- tests/e2e/challenge-target.spec.ts
- tests/e2e/helpers/db-helper.php

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

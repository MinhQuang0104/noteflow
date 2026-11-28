---
story_id: "2.6"
title: Hội tụ và giải quyết xung đột Done
status: done
---

# Story 2.6: Hội tụ và giải quyết xung đột Done

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want Done/undo đồng thời được xử lý an toàn, So that hai thiết bị không tạo kết quả sai.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-11-28 with two slices (A in-session completion conflict store and server convergence evidence, HIGH, Lead; B conflict choice dialog in Today and the challenge history, MEDIUM, AGY), no backend or contract change because Story 2.4 already converges identical Done or undo and rejects a stale opposite change with the current snapshot. The owner also confirmed that only the choice that differs from the saved state sends a request, so Today never sends an undo, that a refetch showing the intended state clears the conflict, and that conflicts live only in the session.
- dependencies: Story 2.4, recorded done in sprint-status.yaml and implemented on main.
- prerequisites: Story 2.4 PUT /v1/challenges/{id}/completions/{date} with is_done and base_completion_version, the 409 version_conflict carrying the current CompletionSnapshot, the mutation result with week_progress, the week day history and the Today and history conflict notices; Story 2.1 data epoch, write state and command ledger; Story 1.4 revision polling and refetch.
- api: no new endpoint, field or problem code; resolving sends a normal completion command with a new command_id, the chosen is_done, the snapshot's completion_version as base_completion_version and the current data_epoch.
- scope: FR-043 (concurrent Done and undo converge; a stale opposite change asks for the final state) and FR-023 for the views that exist now (Today, the challenge list week progress and the week day history), with NFR-003, NFR-006, UX-DR9, UX-DR10 and UX-DR16. Story 2.4 owns the server rules; this Story owns the choice dialog ("Đã hoàn thành" or "Chưa hoàn thành"), keeping the unapplied-conflict warning until the owner chooses, and the two-device evidence. Today still has no undo control: choosing "Chưa hoàn thành" from Today only keeps the saved state. Streaks and records stay in Epic 3 and calendar icons in Epic 5.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** hai request cùng desired Done hoặc cùng undo **When** xử lý đồng thời **Then** hội tụ cùng kết quả, không đếm trùng/không conflict và undo giữ journal.
- AC-2: **Given** request Done và undo đối nghịch từ stale state **When** request sau tới **Then** không mutate và yêu cầu chọn trạng thái cuối.
- AC-3: **Given** chưa resolve **When** render views **Then** giữ trạng thái saved gần nhất và báo conflict chưa áp dụng.
- AC-4: **Given** owner resolve với current version/epoch **When** lưu **Then** thiết bị hội tụ và các projection được tính lại.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-4]: Keep the Story 2.4 concurrency tests that prove two concurrent identical Done or identical undo commands from the same base leave one completion_version step, one account_revision step and no conflict and that undo keeps the journal and journal_version, and extend the completion concurrency and use-case tests to prove that after a concurrent opposite change loses with a version_conflict, a resolution command based on the conflict snapshot's completion_version and the current epoch applies once and returns the recomputed week_progress, and that a resolution whose base was overtaken by another change is a new version_conflict without mutation.
- [ ] T-2 [AC-2, AC-3, AC-4]: Add an in-session Pinia completion conflict store keyed by owner, challenge and local date that records the intended is_done and the server's saved snapshot from a 409 version_conflict, stays until the owner chooses, clears itself when a refetch shows the saved state already equals the intended state, takes a newer saved snapshot from a refetch that still differs from the intended state so a resolution uses the latest completion_version, is discarded on logout or a data epoch change, and resolves a choice: the option equal to the saved state closes the conflict with no request, the other sends one completion command from the snapshot's completion_version with the current epoch, and a new 409 replaces the snapshot with the newer one.
- [ ] T-3 [AC-2, AC-3, AC-4]: Add a completion conflict dialog naming the challenge and the day, showing the latest saved state, offering "Đã hoàn thành" and "Chưa hoàn thành" with no default choice, saying the journal is kept, trapping focus and closing on Escape without a change; in Today and the challenge history keep the latest saved state with the warning that the action was not applied and a "Chọn trạng thái" action that opens the dialog, and after a resolution update the row, week progress and history from the result and refetch.
- [ ] T-4 [AC-1, AC-2, AC-3, AC-4]: Add unit tests for the store and the dialog, update the Today and history tests, and add a two-device e2e (both devices Done the same day and converge with one count; a stale Done after an undo on the other device shows the warning and the choice, each choice saves or keeps the final state and both devices converge after refetch); collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (client-side conflict state for concurrent completion writes, its epoch and session fencing and the server convergence evidence); MEDIUM for slice B (UI consumer of the slice A store with a new dialog and notices, no contract or backend change).
- invariant: Identical concurrent Done or undo commands converge to one state with one completion_version and account_revision step; undo never removes or changes the journal.
- invariant: A stale opposite change never mutates; until the owner chooses, every view shows the latest saved state and the warning, never the unapplied intent.
- invariant: A resolution is a new command from the snapshot's completion_version with the current data epoch; a choice equal to the saved state sends nothing, and a server change after the choice leads to a new conflict instead of an overwrite.
- invariant: Week progress shown after a resolution comes from the server result or a refetch, never from a client-side count.
- boundary: Today never offers an undo request; only the challenge history can send undo, as Story 2.4 decided.
- boundary: Conflicts live only in browser memory for the session and are cleared on logout or a data epoch change.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-26-hội-tụ-và-giải-quyết-xung-đột-done
- product: docs/product/prd.md#fr-043
- product: docs/product/prd.md#fr-023
- product: docs/product/prd.md#nfr-003
- product: docs/product/prd.md#nfr-006
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-8--revision-polling-and-refetch-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-PROPOSAL.md#5-api-architecture-đề-xuất
- architecture: docs/architecture/daily-record-field-ownership.md#ma-trận-field
- ux: docs/ux/ux-spec.md#pf-09-tiếp-tục-trên-thiết-bị-khác-và-xử-lý-xung-đột
- ux: docs/ux/ux-spec.md#52-challenge-và-hôm-nay
- ux: docs/ux/ux-spec.md#85-cập-nhật-liên-màn-hình
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-2-6/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-2-6/A-verification.json (sha256:505c2d2aeeefcd0d6382ff517496264b3c3b5ada5b66f35c284565cba69f504b); _bmad-output/implementation-artifacts/receipts/story-2-6/B-verification-attempt-2.json (sha256:42f49e90c153cc79442cf819802830c5b3eec849ce1dafe06d40c5ff6470050c)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-2-6/A-verification.json (sha256:505c2d2aeeefcd0d6382ff517496264b3c3b5ada5b66f35c284565cba69f504b); _bmad-output/implementation-artifacts/receipts/story-2-6/B-verification-attempt-2.json (sha256:42f49e90c153cc79442cf819802830c5b3eec849ce1dafe06d40c5ff6470050c)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-2-6/A-verification.json (sha256:505c2d2aeeefcd0d6382ff517496264b3c3b5ada5b66f35c284565cba69f504b); _bmad-output/implementation-artifacts/receipts/story-2-6/B-verification-attempt-2.json (sha256:42f49e90c153cc79442cf819802830c5b3eec849ce1dafe06d40c5ff6470050c)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-2-6/A-verification.json (sha256:505c2d2aeeefcd0d6382ff517496264b3c3b5ada5b66f35c284565cba69f504b); _bmad-output/implementation-artifacts/receipts/story-2-6/B-verification-attempt-2.json (sha256:42f49e90c153cc79442cf819802830c5b3eec849ce1dafe06d40c5ff6470050c)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** hai request cùng desired Done hoặc cùng undo **When** xử lý đồng thời **Then** hội tụ cùng kết quả, không đếm trùng/không conflict và undo giữ journal.
- Evidenced behavior: **Given** request Done và undo đối nghịch từ stale state **When** request sau tới **Then** không mutate và yêu cầu chọn trạng thái cuối.
- Evidenced behavior: **Given** chưa resolve **When** render views **Then** giữ trạng thái saved gần nhất và báo conflict chưa áp dụng.
- Evidenced behavior: **Given** owner resolve với current version/epoch **When** lưu **Then** thiết bị hội tụ và các projection được tính lại.

### File List

- backend/tests/Feature/ChallengeCompletionConcurrencyTest.php
- backend/tests/Feature/ChallengeCompletionTest.php
- frontend/src/components/ChallengeWeekHistory.vue
- frontend/src/components/CompletionConflictDialog.vue
- frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts
- frontend/src/components/__tests__/CompletionConflictDialog.spec.ts
- frontend/src/stores/__tests__/completionConflicts.spec.ts
- frontend/src/stores/completionConflicts.ts
- frontend/src/views/ChallengesView.vue
- frontend/src/views/TodayView.vue
- frontend/src/views/__tests__/challenges.spec.ts
- frontend/src/views/__tests__/today.spec.ts
- tests/e2e/done-conflict.spec.ts
- tests/e2e/helpers/db-helper.php

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

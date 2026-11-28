---
story_id: "2.4"
title: Ghi bù và sửa lần Done sai
status: done
---

# Story 2.4: Ghi bù và sửa lần Done sai

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want backfill hoặc undo một ngày hợp lệ, So that history phản ánh đúng thực tế.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; on 2026-11-22 the owner approved the Epic 2 cross-story review: stale opposite Done/undo is detected on the server in this Story through a required base_completion_version, a week-based day history read model is owned here and extended by Story 3.1, completion and journal writers share one ChallengeDayWindow rule, undo lives only in the challenge detail history behind a confirmation, and the Epic 2 order is 2.4, 2.6, 2.5; two slices (A backend, contract, typed client and Today, HIGH, Lead; B challenge detail history UI, MEDIUM, Lead).
- dependencies: Story 2.2 and Story 2.3, recorded done in sprint-status.yaml and implemented on main.
- prerequisites: Story 2.1 account revision, data epoch, write state and command ledger; Story 1.3 server-derived account-local day and Monday to Sunday week; Story 1.4 revision polling and refetch; the challenge_daily_records field ownership matrix from finding A-03.
- api: PUT /v1/challenges/{id}/completions/{date} accepts is_done true or false for any day in the challenge day window and requires base_completion_version in the JSON body next to command_id and data_epoch; GET /v1/challenges/{id}/weeks/{week_start}/days returns the seven days of one Monday to Sunday week.
- scope: FR-011 for an active challenge (backfill from the start date to account-today), FR-012 (undo keeping the journal), FR-023 limited to the read views that exist now (Today week progress, challenge list week progress and the new week day history), UX-DR9 for backfill, undo and the journal of a selected day, and UX-DR10. Story 2.6 owns the conflict choice dialog ("Đã hoàn thành" or "Chưa hoàn thành"), keeping the unapplied-conflict warning until the owner chooses, and the two-device concurrency evidence; in this Story a stale opposite change is rejected without mutation and the UI shows the latest saved state with a notice. Story 2.5 owns archive and the after_archive bound. Story 3.1 extends the week day history with target periods and weekly evaluation. Streaks and records stay in Epic 3 and calendar icons in Epic 5. Today keeps one-tap Done and gets no undo control.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** challenge active **When** Done ngày từ start date đến account-today **Then** lưu đúng ngày và cập nhật các read view.
- AC-2: **Given** ngày trước start date hoặc tương lai **When** Done **Then** từ chối không đổi history.
- AC-3: **Given** ngày Done có journal **When** xác nhận undo **Then** chuyển chưa Done và giữ journal.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2]: Add a pure ChallengeDayWindow domain rule built from the challenge start date and the server account-today, with an optional archive date reserved for Story 2.5, that accepts a well-formed calendar date inside the window and otherwise names the reason before_start, future or after_archive; use it in the completion writer and in SaveJournalUseCase without changing the journal validation response.
- [ ] T-2 [AC-1, AC-2, AC-3]: Extend MarkCompletionUseCase to Done or undo any day in the window with a required base_completion_version: a desired state equal to the current state converges with no completion_version, row_version or account_revision step; otherwise a base_completion_version different from the current completion_version raises a version conflict carrying the current completion snapshot without mutation; otherwise the change is applied, advancing completion_version, row_version and account_revision exactly once and never writing journal or journal_version; undo of a day without a record converges without creating one and reports completion_version 0; the request hash includes base_completion_version; update the challenge_daily_records field ownership matrix.
- [ ] T-3 [AC-1, AC-3]: Add the owner-scoped week day history query and GET /v1/challenges/{id}/weeks/{week_start}/days for a Monday week_start, returning the week start and end dates, has_previous and has_next, and seven days each with local_date, is_done, completion_version, has_journal, editable and not_editable_reason derived from ChallengeDayWindow; a malformed or non-Monday week_start is a field error and another owner's challenge is not found.
- [ ] T-4 [AC-1, AC-2, AC-3]: Update the versioned OpenAPI contract (MarkCompletionRequest with is_done true or false and a required base_completion_version, CompletionSnapshot completion_version minimum 0, a completion version_conflict problem with the current snapshot, the week day history schema and endpoint), regenerate frontend types, extend the typed challenges client, and make Today send the current completion_version and, on a version conflict, refetch and show the latest saved state with a notice that the action was not applied; cover the boundary with API and contract tests.
- [ ] T-5 [AC-1, AC-2, AC-3]: Add the week history to challenge detail: previous and next week navigation, a labelled button per day that distinguishes today, Done, journal and not editable with a readable reason, and a selected-day panel with "Đánh dấu Done" for a valid day that is not Done (one action, no confirmation), "Bỏ Done" for a Done day behind a confirmation dialog that names the challenge and the day and says the journal is kept, and the journal editor for the selected day; focus returns to the triggering control after the dialog, Today, the list and the history refresh after each acknowledged change, and a failed or conflicting change keeps the latest saved state with a retry; collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (owner security, versioned concurrent writes, account-day time invariants, a shared day rule used by the journal writer, and a public API/OpenAPI change of an existing request); MEDIUM for slice B (UI consumer of the slice A client with new view state, no contract change).
- invariant: The server alone decides the day window from the challenge start date and server account-today; a date before the start date, after account-today or malformed is rejected without changing history, and the client never decides editability.
- invariant: A completion change equal to the current state converges without a conflict even from a stale base; an opposite change from a stale base_completion_version is rejected with the current snapshot and no mutation; each real change advances completion_version, row_version and account_revision exactly once.
- invariant: Completion writes never write journal or journal_version, and journal writes never write is_done or completion_version; undo keeps the journal text and journal_version.
- invariant: Every completion mutation keeps the account lock, write-state fence, data epoch and command ledger; an identical retry replays the stored acknowledgement and a reused command ID with another payload is rejected.
- boundary: All reads and writes are owner-scoped; another owner's challenge is not found. Week progress and the day history are derived from stored records and never recalculated in the UI.
- boundary: The UI never shows a Done or undo as saved before the acknowledgement of that change, and keeps the latest saved state with a retry on an error or conflict.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-24-ghi-bù-và-sửa-lần-done-sai
- product: docs/product/prd.md#fr-011
- product: docs/product/prd.md#fr-012
- product: docs/product/prd.md#fr-023
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-2--server-authoritative-account-clock-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-3--facts-are-authoritative-streaks-are-projections-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-8--revision-polling-and-refetch-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-15--phptypescript-api-contract-ownership-adopted
- architecture: docs/architecture/daily-record-field-ownership.md#ma-trận-field
- ux: docs/ux/ux-spec.md#52-challenge-và-hôm-nay
- ux: docs/ux/ux-spec.md#pf-07-sửa-lịch-sử-mục-tiêu-và-lưu-trữ-challenge
- ux: docs/ux/ux-spec.md#84-challenge-biểu-mẫu-và-hành-động-có-hậu-quả
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-2-4/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-2-4/A-verification.json (sha256:3289e55e5517f9c317098b6a39b9a0915d0d9ea571bb91176cc112b92faa990a); _bmad-output/implementation-artifacts/receipts/story-2-4/B-verification.json (sha256:acf37397daa6c6374f2bfc3f0fc6cfafb3b7460d6be43d05005e757820e8d829)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-2-4/A-verification.json (sha256:3289e55e5517f9c317098b6a39b9a0915d0d9ea571bb91176cc112b92faa990a); _bmad-output/implementation-artifacts/receipts/story-2-4/B-verification.json (sha256:acf37397daa6c6374f2bfc3f0fc6cfafb3b7460d6be43d05005e757820e8d829)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-2-4/A-verification.json (sha256:3289e55e5517f9c317098b6a39b9a0915d0d9ea571bb91176cc112b92faa990a); _bmad-output/implementation-artifacts/receipts/story-2-4/B-verification.json (sha256:acf37397daa6c6374f2bfc3f0fc6cfafb3b7460d6be43d05005e757820e8d829)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** challenge active **When** Done ngày từ start date đến account-today **Then** lưu đúng ngày và cập nhật các read view.
- Evidenced behavior: **Given** ngày trước start date hoặc tương lai **When** Done **Then** từ chối không đổi history.
- Evidenced behavior: **Given** ngày Done có journal **When** xác nhận undo **Then** chuyển chưa Done và giữ journal.

### File List

- backend/app/Http/Controllers/ChallengeCompletionController.php
- backend/app/Http/Controllers/ChallengeWeekDaysController.php
- backend/app/Modules/Challenges/Application/Commands/MarkCompletionCommand.php
- backend/app/Modules/Challenges/Application/UseCases/GetChallengeWeekDaysQuery.php
- backend/app/Modules/Challenges/Application/UseCases/MarkCompletionUseCase.php
- backend/app/Modules/Challenges/Application/UseCases/SaveJournalUseCase.php
- backend/app/Modules/Challenges/Domain/ChallengeDayWindow.php
- backend/routes/api.php
- backend/tests/Contract/ChallengeContractTest.php
- backend/tests/Feature/ChallengeCompletionApiTest.php
- backend/tests/Feature/ChallengeCompletionConcurrencyTest.php
- backend/tests/Feature/ChallengeCompletionTest.php
- backend/tests/Feature/ChallengeWeekDaysApiTest.php
- backend/tests/Feature/ChallengeWeekDaysTest.php
- backend/tests/Unit/ChallengeDayWindowTest.php
- contracts/openapi.yaml
- docs/architecture/daily-record-field-ownership.md
- frontend/src/api/__tests__/challenges.spec.ts
- frontend/src/api/challenges.ts
- frontend/src/api/schema.generated.ts
- frontend/src/components/ChallengeJournalEditor.vue
- frontend/src/components/ChallengeWeekHistory.vue
- frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts
- frontend/src/views/ChallengesView.vue
- frontend/src/views/TodayView.vue
- frontend/src/views/__tests__/challenges.spec.ts
- frontend/src/views/__tests__/journal.spec.ts
- frontend/src/views/__tests__/today.spec.ts
- tests/e2e/challenge-history.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

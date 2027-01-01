---
story_id: "2.5"
title: Lưu trữ challenge
status: done
---

# Story 2.5: Lưu trữ challenge

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want archive challenge, So that danh sách active gọn mà history được giữ.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-11-28 with two slices (A archive command, archived_on, the archive bound in every completion and journal writer, list filter, API, contract and typed client, HIGH, Lead; B archive confirmation, archived list and archived detail, MEDIUM, AGY), archive dated account-today, and an archived challenge whose name and description become read-only. The owner also confirmed an active-only default challenge list with archived ones under status=archived, and removal of target periods effective after the archive date.
- dependencies: Story 2.4, recorded done in sprint-status.yaml and implemented on main; Story 2.6 is planned to run first and is not a dependency.
- prerequisites: Story 2.4 ChallengeDayWindow with its after_archive bound, the completion and journal writers and the week day history; Story 2.1 challenge metadata, row_version, account revision, data epoch, write state and command ledger; Story 1.3 account-today from AccountTimeContext; the challenge_target_periods table.
- api: POST /v1/challenges/{id}/archive with command_id, data_epoch and base_version; GET /v1/challenges returns active challenges by default and archived ones with status=archived; every challenge snapshot adds archived_on (null while active); a completion or journal write after archived_on, a metadata edit or a second archive of an archived challenge is rejected without mutation.
- scope: FR-013 (archive takes effect at once, leaves the active list, keeps history, journals, effective targets and records, cancels a pending target, allows edits from the start date to the archive date only, no reopen) with UX-DR9 and UX-DR10, following AD-2, AD-11 and AD-13. Freezing streaks at archive (FR-042) and the "Chuỗi khi kết thúc theo dõi" label stay in Story 3.6, target changes in Story 3.5, calendar icons in Epic 5. Reopen and delete of a challenge are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** challenge active **When** xác nhận archive **Then** archive date là account-today và challenge rời active list ngay.
- AC-2: **Given** challenge archived **When** xem/sửa ngày hợp lệ **Then** giữ history/journal/target/record và cho sửa trong start–archive range.
- AC-3: **Given** ngày sau archive **When** ghi completion **Then** từ chối **And** không có Reopen trong MVP.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-3]: Add a nullable archived_on date to challenges with a PostgreSQL check that it is not before start_date; add the archive use case under the account lock, open write state, data epoch, command ledger and base_version: archived_on is the account-today of the use case's AccountTimeContext, target periods effective after it are removed, completions, journals and earlier target periods stay, an already archived challenge is rejected, and a real archive advances row_version and account_revision once.
- [ ] T-2 [AC-2, AC-3]: Pass archived_on into ChallengeDayWindow in the completion writer, the journal writer and the week day history so a day after archived_on is rejected as after_archive without mutation and shown as not editable with that reason, while every day from the start date to archived_on stays editable; reject a metadata edit of an archived challenge without mutation.
- [ ] T-3 [AC-1, AC-2]: Make the challenge list return active challenges by default and archived ones (archived_on descending) with status=archived, keep the detail readable for archived challenges with archived_on, and keep Today and the active week progress free of archived challenges.
- [ ] T-4 [AC-1, AC-2, AC-3]: Expose POST /v1/challenges/{id}/archive and the status filter through the versioned OpenAPI contract with archived_on on every challenge snapshot and problem details for stale version with the current snapshot, already archived, archived metadata edit, after_archive, stale epoch, write fence and idempotency reuse; regenerate frontend types and extend the typed challenges client with API and contract tests.
- [ ] T-5 [AC-1, AC-2, AC-3]: In the challenge detail add "Lưu trữ" behind a confirmation that names the challenge, states the archive date as account-today, that it cannot be reopened, that a pending target is cancelled and that history and journals are kept, focusing "Hủy" by default; on success remove it from the active list at once and open its archived detail; add an "Đã lưu trữ" list entry with its empty state, an archived label with the archive date in the detail, no edit, archive or reopen action, and history days after the archive date shown as not editable with a reason; add unit tests and an archive e2e and collect UI acceptance evidence.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (a migration, owner-scoped versioned writes that end a challenge irreversibly, a time bound shared by every completion and journal writer, and a public API/OpenAPI contract); MEDIUM for slice B (UI consumer of the slice A client with a new dialog, list entry and detail state, no contract change).
- invariant: archived_on is the server account-today at the moment of archive and never before start_date; it never changes after archive and there is no reopen.
- invariant: Every completion and journal writer rejects a day after archived_on through the same ChallengeDayWindow, and every day from start_date to archived_on stays editable.
- invariant: Archive keeps every completion, journal and effective target period and removes only target periods effective after archived_on.
- invariant: Every archive keeps the account lock, write-state fence, data epoch and command ledger; a real archive advances row_version and account_revision exactly once and a replay does not.
- boundary: Archived challenges never appear in the active list, Today or active week progress; they are readable only through the archived list and detail.
- boundary: All reads and writes are owner-scoped; another owner's challenge is not found.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-25-lưu-trữ-challenge
- product: docs/product/prd.md#fr-013
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-2--server-authoritative-account-clock-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-11--explicit-temporal-storage-types-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-13--relational-invariants-and-target-timeline-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-15--phptypescript-api-contract-ownership-adopted
- architecture: docs/architecture/daily-record-field-ownership.md#ma-trận-field
- ux: docs/ux/ux-spec.md#pf-07-sửa-lịch-sử-mục-tiêu-và-lưu-trữ-challenge
- ux: docs/ux/ux-spec.md#84-challenge-biểu-mẫu-và-hành-động-có-hậu-quả
- ux: docs/ux/ux-spec.md#9-empty-states
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-2-5/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-2-5/A-verification.json (sha256:dfa262bb21055b7e10b55a47c95eee8d131fae27c56b2bc18788f19813b5e3c6); _bmad-output/implementation-artifacts/receipts/story-2-5/B-verification-attempt-2.json (sha256:c80173c8c7f15fe56dac9346b51d1bf5d4310c8d1a682462a4626480740c4041)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-2-5/A-verification.json (sha256:dfa262bb21055b7e10b55a47c95eee8d131fae27c56b2bc18788f19813b5e3c6); _bmad-output/implementation-artifacts/receipts/story-2-5/B-verification-attempt-2.json (sha256:c80173c8c7f15fe56dac9346b51d1bf5d4310c8d1a682462a4626480740c4041)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-2-5/A-verification.json (sha256:dfa262bb21055b7e10b55a47c95eee8d131fae27c56b2bc18788f19813b5e3c6); _bmad-output/implementation-artifacts/receipts/story-2-5/B-verification-attempt-2.json (sha256:c80173c8c7f15fe56dac9346b51d1bf5d4310c8d1a682462a4626480740c4041)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required; APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** challenge active **When** xác nhận archive **Then** archive date là account-today và challenge rời active list ngay.
- Evidenced behavior: **Given** challenge archived **When** xem/sửa ngày hợp lệ **Then** giữ history/journal/target/record và cho sửa trong start–archive range.
- Evidenced behavior: **Given** ngày sau archive **When** ghi completion **Then** từ chối **And** không có Reopen trong MVP.

### File List

- backend/app/Http/Controllers/ChallengeController.php
- backend/app/Modules/Challenges/Application/Commands/ArchiveChallengeCommand.php
- backend/app/Modules/Challenges/Application/UseCases/ArchiveChallengeUseCase.php
- backend/app/Modules/Challenges/Application/UseCases/GetChallengeDetailQuery.php
- backend/app/Modules/Challenges/Application/UseCases/GetChallengeListQuery.php
- backend/app/Modules/Challenges/Application/UseCases/GetChallengeWeekDaysQuery.php
- backend/app/Modules/Challenges/Application/UseCases/MarkCompletionUseCase.php
- backend/app/Modules/Challenges/Application/UseCases/SaveJournalUseCase.php
- backend/app/Modules/Challenges/Application/UseCases/UpdateChallengeMetadataUseCase.php
- backend/app/Modules/Challenges/Domain/Exceptions/ChallengeArchivedException.php
- backend/database/migrations/2026_11_28_040000_add_archive_to_challenges_table.php
- backend/routes/api.php
- backend/tests/Contract/ChallengeContractTest.php
- backend/tests/Feature/ChallengeApiTest.php
- backend/tests/Feature/ChallengeArchiveApiTest.php
- backend/tests/Feature/ChallengeArchiveTest.php
- backend/tests/Feature/ChallengeCompletionTest.php
- backend/tests/Feature/ChallengeJournalTest.php
- backend/tests/Feature/ChallengePersistenceTest.php
- backend/tests/Feature/ChallengeUseCasesTest.php
- backend/tests/Feature/ChallengeWeekDaysTest.php
- contracts/openapi.yaml
- frontend/src/api/__tests__/challenges.spec.ts
- frontend/src/api/challenges.ts
- frontend/src/api/schema.generated.ts
- frontend/src/components/ChallengeArchiveDialog.vue
- frontend/src/components/__tests__/ChallengeArchiveDialog.spec.ts
- frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts
- frontend/src/views/ChallengesView.vue
- frontend/src/views/__tests__/challenges.spec.ts
- tests/e2e/challenge-archive.spec.ts
- tests/e2e/helpers/db-helper.php

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

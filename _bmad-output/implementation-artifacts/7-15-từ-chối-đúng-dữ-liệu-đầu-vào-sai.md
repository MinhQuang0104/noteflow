---
story_id: "7.15"
title: Từ chối đúng dữ liệu đầu vào sai
status: done
---

# Story 7.15: Từ chối đúng dữ liệu đầu vào sai

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want server từ chối dữ liệu sai bằng lý do rõ ràng và không ghi nội dung riêng tư vào log, So that tôi không gặp lỗi khó hiểu và nội dung của tôi không lộ ra.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-25 with one slice (A input rules, backup rules and log content, HIGH, Lead).
- dependencies: Stories 7.10 and 7.12, recorded done or provisionally done on the same chain; they edit the import dialog, EventFormDialog and ChallengesView.
- prerequisites: Epic 5 events, Epic 6 backup and the contract tests, on develop 1e7027b1. Owner decisions 8 and 11 of the audit (2026-12-25).
- api: openapi.yaml gains a maxLength of 5000 on the challenge description of create and update and the existing limits of the event requests. No new endpoint, field or problem code.
- scope: audit 2026-12-23 findings K-01, K-02, AR-11, CA-07, SE-05, BK-05, BK-06, SE-02, AR-10 and SY-14. The document changes of AR-15 and AR-19 are in Story 7.18. A limit for journals, a snapshot for other reads and cleaning mutation_commands (decision 7, open) are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** yêu cầu có ngày năm 0000, mã challenge viết hoa, tên tham số không phải UTF-8 hoặc mã có ký tự xuống dòng **When** server nhận yêu cầu **Then** server trả lỗi 4xx đúng contract, hoặc xử lý đúng mã viết hoa, và không trả lỗi 500.
- AC-2: **Given** người dùng nhập sự kiện có năm trước 1900 **When** người dùng lưu **Then** sự kiện bị từ chối và lỗi hiện ở ô ngày giờ tương ứng.
- AC-3: **Given** người dùng nhập mô tả challenge dài hơn 5.000 ký tự **When** người dùng lưu **Then** yêu cầu bị từ chối và lỗi hiện ở ô mô tả.
- AC-4: **Given** bản sao lưu có múi giờ tài khoản không hỗ trợ, sự kiện có hai mốc trùng nhau khi làm tròn đến giây, hoặc ghi nhận sau ngày xuất **When** người dùng kiểm tra tệp **Then** tệp bị từ chối trước khi xác nhận với lý do rõ.
- AC-5: **Given** một câu lệnh cơ sở dữ liệu thất bại khi lưu nội dung **When** server ghi log **Then** log có mã lỗi và đường dẫn, không có tiêu đề, nội dung ghi chú, nhật ký hay sự kiện.
- AC-6: **Given** dữ liệu được khôi phục trong lúc danh sách challenge đang được đọc **When** server trả lời **Then** danh sách là một trạng thái nhất quán, không lỗi 500.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1]: Add the D modifier to the four patterns of BackupValidator, to EventInterval and to ReconcileImportOperation and StartRestoreUseCase. In ChallengeDayWindow refuse year 0000. Lower the challenge ID of a route once before it is compared or stored. Build the 422 for an unknown parameter name through one helper that cleans invalid UTF-8, in the four controllers that echo names.
- [ ] T-2 [AC-2]: In EventInterval require the year 1900 or later for the start, the end and the dates of a range, with the error on the field. Set the same minimum on the date fields of EventFormDialog.
- [ ] T-3 [AC-3]: Limit the challenge description to 5,000 characters on create and update, count code points, state it in the OpenAPI schemas and show the error at the field in ChallengesView.
- [ ] T-4 [AC-1]: Use one strict integer rule for data_epoch, the base versions and target_days in every write controller, as the contract says. Give the event request schemas the limits that the server already has, and validate request bodies in the contract tests.
- [ ] T-5 [AC-4]: In BackupValidator refuse a timezone that account_states cannot hold, an event whose bounds are equal after rounding to the stored precision, and a daily record after the account date of exported_at. Do not refuse a blank journal or a description over 5,000 characters, because export runs the same rules on older data.
- [ ] T-6 [AC-5]: Mask bindings on the pgsql connection and report a QueryException with its SQLSTATE and route only, without the driver message and the previous exception.
- [ ] T-7 [AC-6]: Read the challenge list and its week progress in one REPEATABLE READ, READ ONLY transaction. Inside an open transaction use that one.
- [ ] T-8 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6]: Write the tests first and see them fail on the old code. BackupRestoreFailureTest needs another way to cause a constraint violation, because preflight now refuses its file.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH (wire contract, backup acceptance and what the log may hold).
- invariant: Every backup that this version can export passes its own validator, also with data stored before this Story.
- invariant: Stored events and descriptions outside the new limits stay readable and exportable; only new input is refused.
- invariant: No log line holds a title, body, journal, description or bound value.
- invariant: A request that the web client sends today is accepted as before.
- boundary: No migration and no change to stored data.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-715-từ-chối-đúng-dữ-liệu-đầu-vào-sai
- product: docs/product/prd.md#fr-007
- product: docs/product/prd.md#fr-031
- product: docs/product/prd.md#fr-044
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-4--modules-own-data-and-mutations-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-11--explicit-temporal-storage-types-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-13--relational-invariants-and-target-timeline-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-15--phptypescript-api-contract-ownership-adopted
- ux: docs/ux/ux-spec.md#84-challenge-biểu-mẫu-và-hành-động-có-hậu-quả
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-15/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-15/A-verification.json (sha256:8f227e3e8de1a816bc5e1df0ed6c38a3d1a187a9228f691e438cdf8e12d22739)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-15/A-verification.json (sha256:8f227e3e8de1a816bc5e1df0ed6c38a3d1a187a9228f691e438cdf8e12d22739)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-15/A-verification.json (sha256:8f227e3e8de1a816bc5e1df0ed6c38a3d1a187a9228f691e438cdf8e12d22739)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-15/A-verification.json (sha256:8f227e3e8de1a816bc5e1df0ed6c38a3d1a187a9228f691e438cdf8e12d22739)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-5: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-15/A-verification.json (sha256:8f227e3e8de1a816bc5e1df0ed6c38a3d1a187a9228f691e438cdf8e12d22739)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-6: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-15/A-verification.json (sha256:8f227e3e8de1a816bc5e1df0ed6c38a3d1a187a9228f691e438cdf8e12d22739)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** yêu cầu có ngày năm 0000, mã challenge viết hoa, tên tham số không phải UTF-8 hoặc mã có ký tự xuống dòng **When** server nhận yêu cầu **Then** server trả lỗi 4xx đúng contract, hoặc xử lý đúng mã viết hoa, và không trả lỗi 500.
- Evidenced behavior: **Given** người dùng nhập sự kiện có năm trước 1900 **When** người dùng lưu **Then** sự kiện bị từ chối và lỗi hiện ở ô ngày giờ tương ứng.
- Evidenced behavior: **Given** người dùng nhập mô tả challenge dài hơn 5.000 ký tự **When** người dùng lưu **Then** yêu cầu bị từ chối và lỗi hiện ở ô mô tả.
- Evidenced behavior: **Given** bản sao lưu có múi giờ tài khoản không hỗ trợ, sự kiện có hai mốc trùng nhau khi làm tròn đến giây, hoặc ghi nhận sau ngày xuất **When** người dùng kiểm tra tệp **Then** tệp bị từ chối trước khi xác nhận với lý do rõ.
- Evidenced behavior: **Given** một câu lệnh cơ sở dữ liệu thất bại khi lưu nội dung **When** server ghi log **Then** log có mã lỗi và đường dẫn, không có tiêu đề, nội dung ghi chú, nhật ký hay sự kiện.
- Evidenced behavior: **Given** dữ liệu được khôi phục trong lúc danh sách challenge đang được đọc **When** server trả lời **Then** danh sách là một trạng thái nhất quán, không lỗi 500.

### File List

- backend/app/Http/Controllers/BackupImportController.php
- backend/app/Http/Controllers/ChallengeCompletionController.php
- backend/app/Http/Controllers/ChallengeCompletionRangeController.php
- backend/app/Http/Controllers/ChallengeController.php
- backend/app/Http/Controllers/ChallengeJournalController.php
- backend/app/Http/Controllers/ChallengeProgressController.php
- backend/app/Http/Controllers/ChallengeTargetController.php
- backend/app/Http/Controllers/ChallengeWeekDaysController.php
- backend/app/Http/Controllers/Controller.php
- backend/app/Http/Controllers/EventController.php
- backend/app/Http/Controllers/NoteController.php
- backend/app/Http/Controllers/NotebookController.php
- backend/app/Modules/Backup/Application/ReconcileImportOperation.php
- backend/app/Modules/Backup/Application/StartRestoreUseCase.php
- backend/app/Modules/Backup/Domain/BackupValidator.php
- backend/app/Modules/Backup/Domain/Exceptions/InvalidBackupException.php
- backend/app/Modules/Challenges/Application/UseCases/GetChallengeListQuery.php
- backend/app/Modules/Challenges/Domain/ChallengeDayWindow.php
- backend/app/Modules/Events/Application/UseCases/GetEventsInRangeQuery.php
- backend/app/Modules/Events/Domain/EventInterval.php
- backend/bootstrap/app.php
- backend/tests/Contract/ChallengeContractTest.php
- backend/tests/Contract/EventContractTest.php
- backend/tests/Contract/NoteContractTest.php
- backend/tests/Contract/NotebookContractTest.php
- backend/tests/Contract/OpenApiResponseValidator.php
- backend/tests/Feature/BackupImportApiTest.php
- backend/tests/Feature/BackupRestoreConcurrencyTest.php
- backend/tests/Feature/BackupRestoreFailureTest.php
- backend/tests/Feature/BackupRoundTripTest.php
- backend/tests/Feature/ChallengeApiTest.php
- backend/tests/Feature/ChallengeCompletionApiTest.php
- backend/tests/Feature/ChallengeJournalApiTest.php
- backend/tests/Feature/CompletionRangeApiTest.php
- backend/tests/Feature/EventApiTest.php
- backend/tests/Feature/NoteApiTest.php
- backend/tests/Feature/NotebookApiTest.php
- backend/tests/Feature/QueryErrorLogTest.php
- backend/tests/Unit/BackupValidatorTest.php
- backend/tests/Unit/ChallengeDayWindowTest.php
- backend/tests/Unit/EventIntervalTest.php
- contracts/openapi.yaml
- frontend/src/components/EventFormDialog.vue
- frontend/src/components/__tests__/EventFormDialog.spec.ts
- frontend/src/views/ChallengesView.vue
- frontend/src/views/__tests__/challenges.spec.ts
- tests/e2e/challenges.spec.ts
- tests/e2e/events.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

---
story_id: "6.1"
title: Xuất backup đầy đủ và nhất quán
status: done
---

# Story 6.1: Xuất backup đầy đủ và nhất quán

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want tải backup toàn bộ dữ liệu đã lưu, So that tôi chủ động giữ bản sao.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-21 with two slices (A backup schema v1, the shared backup validator, the REPEATABLE READ export, the download endpoint, contract and typed client, HIGH, Lead; B the export panel in Cài đặt, MEDIUM, Claude worker). The owner chose to move backup files directly through the API (the export response is the file), not through private object storage with presigned URLs, which is a recorded deviation from the AD-9 transport in ARCHITECTURE-PROPOSAL.
- dependencies: Story 5.3, recorded done or provisionally done in the chain before this Story starts; Epics 1 to 4 and Stories 5.1, 5.2 and 5.4 are done on develop.
- prerequisites: every product table of Epics 1 to 5 (account_states.timezone, notebooks, notes, challenges with archived_on, challenge_target_periods, challenge_daily_records, events) with their PostgreSQL constraints; AccountTimeContextFactory for one time context; the Cài đặt view at /settings.
- api: GET /v1/backup/export returns the validated snapshot as application/json with Content-Disposition attachment noteflow-backup-<account-local date>.json and Cache-Control private, no-store, or a backup_export_failed problem with no partial file; the file is format "noteflow-backup", schema_version 1, exported_at (UTC), timezone, counts per fact type, payload_sha256 over the canonical JSON of data, and data with notebooks, notes, challenges, challenge_target_periods, challenge_daily_records and events.
- scope: FR-040 (export every product fact and what recomputes history, records and the archived streak) and NFR-008 (the export a later restore can return exactly), following AD-3, AD-9 (snapshot) and AD-15. Preflight of a chosen file stays in Story 6.2, restore in Story 6.3, client write lock and recovery in Story 6.4; scheduled, partial, encrypted or cloud backups are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** dataset hợp lệ **When** export **Then** snapshot schemaVersion 1 chứa đúng facts FR-040 từ một REPEATABLE READ snapshot/time context.
- AC-2: **Given** export **When** kiểm tra manifest **Then** không chứa credentials/session/draft/lock/ledger/operation hoặc nội dung chưa ACK.
- AC-3: **Given** export lỗi/timeout **When** operation kết thúc chưa thành công **Then** không cung cấp file thiếu như backup hợp lệ và có status/retry rõ.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2]: Define backup schema v1 in contracts/backup/backup-v1.schema.json and a PHP backup validator in a new Backup module that checks the format marker, a supported schema_version, the exact field set of every record, counts, payload_sha256 over the canonical JSON of data, a valid IANA timezone and every rule PostgreSQL and the domain enforce on restore (unique IDs, exactly one default notebook, every note in an existing notebook, records and targets of an existing challenge, target 1 to 7, one record per challenge and date, one target per challenge and effective date, the first target effective on start_date, at most one later target on a Monday, archived_on not before start_date, records between start_date and archived_on, events ending after they start, the existing length limits); Stories 6.2 and 6.3 reuse this validator.
- [ ] T-2 [AC-1, AC-2]: Add the export query that reads every fact table of the owner in one read-only REPEATABLE READ transaction with one time context, writes records in a stable order (created_at then id), keeps created_at and updated_at where the product orders by them, leaves out users, sessions, tokens, account_revision, data_epoch, write_state, mutation_commands, import operations and every row_version or component version, and validates the assembled snapshot with the T-1 validator before it is offered.
- [ ] T-3 [AC-1, AC-2, AC-3]: Expose GET /v1/backup/export through the versioned OpenAPI contract: the response is the whole validated file as an attachment named noteflow-backup-<account-local date>.json with Cache-Control private, no-store, or a backup_export_failed problem with no partial body when reading, validation or serialisation fails; the backup payload is never logged; regenerate frontend types and add a typed client that hands over a file only after the full body arrived, parsed and carries format "noteflow-backup" and schema_version 1.
- [ ] T-4 [AC-1, AC-3]: Add a "Sao lưu dữ liệu" section to Cài đặt with "Xuất bản sao lưu": a running state that blocks a second click, the saved file name and time on success, a clear reason and "Thử lại" on failure without saving any file, and, when a note or journal draft is not saved yet, a notice that the backup holds only saved data; add unit tests and a backup export e2e.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (a public API/OpenAPI contract and a new versioned backup schema that carries every private product fact, so a leak of credentials or operational state is a security issue); MEDIUM for slice B (UI consumer of the slice A client, no contract change).
- invariant: One export reads every fact in one REPEATABLE READ snapshot with one time context; facts read at different moments are never combined into one file.
- invariant: The file holds FR-040 facts only: no password hash, session, token, draft, lock, command ledger, import operation, revision, epoch or write state.
- invariant: A file is offered only after the validator that restore uses accepts it; a failed or timed-out export never produces a file that looks valid.
- invariant: payload_sha256 is the SHA-256 of the canonical JSON of data (keys sorted, no insignificant whitespace, UTF-8), so preflight and restore can detect any change.
- boundary: Export is read-only, owner-scoped and authenticated; it never changes account_revision and never logs the payload.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-61-xuất-backup-đầy-đủ-và-nhất-quán
- product: docs/product/prd.md#fr-040
- product: docs/product/prd.md#nfr-008
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-3--facts-are-authoritative-streaks-are-projections-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-9--atomic-backup-restore-with-a-dataset-epoch-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-13--relational-invariants-and-target-timeline-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-15--phptypescript-api-contract-ownership-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-PROPOSAL.md#backup-transaction
- ux: docs/ux/ux-spec.md#pf-10-xuất-và-nhập-bản-sao-lưu
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-6-1/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-1/A-verification.json (sha256:1a9d0b7509317e817ef7d83fd715394a628dc97ddf62c2ecc654fd4a075c2de3); _bmad-output/implementation-artifacts/receipts/story-6-1/B-verification-attempt-2.json (sha256:755430c95e2e762c7437c1235034ecd8250fe0b98292b0b3cf9dcfcc9c5fb2c3)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-1/A-verification.json (sha256:1a9d0b7509317e817ef7d83fd715394a628dc97ddf62c2ecc654fd4a075c2de3)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-1/A-verification.json (sha256:1a9d0b7509317e817ef7d83fd715394a628dc97ddf62c2ecc654fd4a075c2de3); _bmad-output/implementation-artifacts/receipts/story-6-1/B-verification-attempt-2.json (sha256:755430c95e2e762c7437c1235034ecd8250fe0b98292b0b3cf9dcfcc9c5fb2c3)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** dataset hợp lệ **When** export **Then** snapshot schemaVersion 1 chứa đúng facts FR-040 từ một REPEATABLE READ snapshot/time context.
- Evidenced behavior: **Given** export **When** kiểm tra manifest **Then** không chứa credentials/session/draft/lock/ledger/operation hoặc nội dung chưa ACK.
- Evidenced behavior: **Given** export lỗi/timeout **When** operation kết thúc chưa thành công **Then** không cung cấp file thiếu như backup hợp lệ và có status/retry rõ.

### File List

- backend/app/Http/Controllers/BackupExportController.php
- backend/app/Modules/Backup/Application/ExportBackupQuery.php
- backend/app/Modules/Backup/Domain/BackupValidator.php
- backend/app/Modules/Backup/Domain/CanonicalJson.php
- backend/app/Modules/Backup/Domain/Exceptions/InvalidBackupException.php
- backend/routes/api.php
- backend/tests/Contract/BackupExportContractTest.php
- backend/tests/Feature/BackupExportApiTest.php
- backend/tests/Feature/BackupExportTest.php
- backend/tests/Unit/BackupValidatorTest.php
- backend/tests/Unit/CanonicalJsonTest.php
- contracts/backup/backup-v1.schema.json
- contracts/openapi.yaml
- frontend/src/api/__tests__/backup.spec.ts
- frontend/src/api/backup.ts
- frontend/src/api/schema.generated.ts
- frontend/src/components/BackupExportPanel.vue
- frontend/src/components/__tests__/BackupExportPanel.spec.ts
- frontend/src/views/AccountSettingsView.vue
- frontend/src/views/__tests__/account-time.spec.ts
- tests/e2e/backup-export.spec.ts
- tests/e2e/challenge-target.spec.ts
- tests/e2e/helpers/db-helper.php

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

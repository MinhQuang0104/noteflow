---
story_id: "6.2"
title: Kiểm tra backup trước xác nhận import
status: done
---

# Story 6.2: Kiểm tra backup trước xác nhận import

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want xem backup hợp lệ và hậu quả trước import, So that tôi không vô tình thay dữ liệu bằng file lỗi.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-21 with two slices (A stateless preflight endpoint with a size limit, contract and typed client, HIGH, Lead; B the import panel and inspect dialog in Cài đặt, MEDIUM, Claude worker), the file uploaded directly to the API, and preflight storing nothing on the server, so Story 6.3 receives the file again with the fingerprint the owner confirmed.
- dependencies: Story 6.1, recorded done or provisionally done in the chain before this Story starts.
- prerequisites: Story 6.1 backup schema v1, canonical JSON, payload_sha256 and the shared BackupValidator; the typed backup client; the "Sao lưu dữ liệu" section of Cài đặt.
- api: POST /v1/backup/imports/preflight takes the file bytes as an application/json body of at most 5 MB and returns 200 with schema_version, exported_at, timezone, counts per fact type and fingerprint (SHA-256 of the file bytes), or 422 backup_invalid with a reason code (unreadable, not_a_backup, unsupported_version, incomplete, hash_mismatch, count_mismatch, invalid_record with the JSON path) and a Vietnamese message, or 413 backup_too_large; it never writes to the database.
- scope: FR-044 (readable, complete and supported before confirmation; clear reasons; cancel keeps data) and the inspect part of FR-041 (replace-all warning, no merge) with UX-DR13 (separate import with inspect, warning and safe default), following AD-9 (validate before confirmation) and AD-15. Confirmation and restore stay in Stories 6.3 and 6.4; merge or partial import is out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** file đọc được, đầy đủ, hash/schema v1 hợp lệ **When** preflight **Then** hiển thị metadata/tóm tắt và cảnh báo replace-all; chưa đổi live data.
- AC-2: **Given** corrupt/incomplete/unsupported file **When** preflight **Then** từ chối với lý do rõ và live data không đổi.
- AC-3: **Given** preflight hợp lệ **When** owner cancel trước confirm **Then** live data không đổi và không bắt đầu restore.
- AC-4: **Given** import UI **When** dùng keyboard/screen reader/mobile **Then** action an toàn được ưu tiên, labels/focus/scroll hoạt động.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2]: Add a stateless preflight in the Backup module that reads the uploaded bytes (at most 5 MB), parses them, runs the Story 6.1 BackupValidator and returns the summary (schema_version, exported_at, timezone, counts per fact type) with the fingerprint of the file bytes, or a typed rejection whose reason code separates unreadable JSON, a file that is not a NoteFlow backup, an unsupported schema_version, missing data, a hash or count mismatch and an invalid record with its JSON path; preflight writes nothing to the database, keeps no copy of the file and never logs its content.
- [ ] T-2 [AC-1, AC-2]: Expose POST /v1/backup/imports/preflight through the versioned OpenAPI contract with 200, 413 backup_too_large and 422 backup_invalid; raise the nginx request body limit for that route to fit 5 MB; regenerate frontend types and extend the typed backup client with preflight and a client-side size check before upload.
- [ ] T-3 [AC-1, AC-2, AC-3, AC-4]: Add "Nhập bản sao lưu" to the "Sao lưu dữ liệu" section: a labelled file chooser for .json, a checking state, an invalid result with its reason and no way to continue, and for a valid file an inspect dialog with the export time in the account timezone, the timezone, the counts of notebooks, notes, challenges, Done days, journals and events, a replace-all warning that says current data is replaced and not merged, and "Hủy" focused by default; Hủy, Escape or closing sends nothing and changes nothing; the dialog traps focus, returns it to the chooser, scrolls on a phone and announces results; add unit tests and a preflight e2e.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (an endpoint that parses an untrusted uploaded file with private data, a size limit and a public API/OpenAPI contract); MEDIUM for slice B (UI consumer of the slice A client, no contract change).
- invariant: Preflight never changes live data, account_revision, data_epoch or write_state, and stores no file, so cancelling needs no cleanup.
- invariant: Preflight and restore use the same BackupValidator; a file preflight accepts is the file restore revalidates by its fingerprint.
- invariant: An invalid, oversized or unsupported file is rejected with a reason and never reaches a confirm step.
- boundary: The endpoint is authenticated and owner-scoped; the uploaded content is never logged, echoed in errors beyond the offending JSON path, or kept after the response.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-62-kiểm-tra-backup-trước-xác-nhận-import
- product: docs/product/prd.md#fr-041
- product: docs/product/prd.md#fr-044
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-9--atomic-backup-restore-with-a-dataset-epoch-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-15--phptypescript-api-contract-ownership-adopted
- ux: docs/ux/ux-spec.md#pf-10-xuất-và-nhập-bản-sao-lưu
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-6-2/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-2/A-verification-attempt-2.json (sha256:424502304c7d28940d824b4902102de0f38c3f8c415dbc731159d64544c81361); _bmad-output/implementation-artifacts/receipts/story-6-2/B-verification.json (sha256:a4bdb03e210059d792572eaebb5ebaaa3a5c94c11e13cb72a983627c96113bc4)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-2/A-verification-attempt-2.json (sha256:424502304c7d28940d824b4902102de0f38c3f8c415dbc731159d64544c81361); _bmad-output/implementation-artifacts/receipts/story-6-2/B-verification.json (sha256:a4bdb03e210059d792572eaebb5ebaaa3a5c94c11e13cb72a983627c96113bc4)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-2/B-verification.json (sha256:a4bdb03e210059d792572eaebb5ebaaa3a5c94c11e13cb72a983627c96113bc4)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-2/B-verification.json (sha256:a4bdb03e210059d792572eaebb5ebaaa3a5c94c11e13cb72a983627c96113bc4)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** file đọc được, đầy đủ, hash/schema v1 hợp lệ **When** preflight **Then** hiển thị metadata/tóm tắt và cảnh báo replace-all; chưa đổi live data.
- Evidenced behavior: **Given** corrupt/incomplete/unsupported file **When** preflight **Then** từ chối với lý do rõ và live data không đổi.
- Evidenced behavior: **Given** preflight hợp lệ **When** owner cancel trước confirm **Then** live data không đổi và không bắt đầu restore.
- Evidenced behavior: **Given** import UI **When** dùng keyboard/screen reader/mobile **Then** action an toàn được ưu tiên, labels/focus/scroll hoạt động.

### File List

- backend/app/Http/Controllers/BackupImportController.php
- backend/app/Modules/Backup/Application/PreflightBackupQuery.php
- backend/app/Modules/Backup/Domain/BackupValidator.php
- backend/app/Modules/Backup/Domain/Exceptions/InvalidBackupException.php
- backend/config/backup.php
- backend/routes/api.php
- backend/tests/Contract/BackupPreflightContractTest.php
- backend/tests/Feature/BackupPreflightApiTest.php
- backend/tests/Feature/BackupPreflightTest.php
- backend/tests/Unit/BackupValidatorTest.php
- contracts/openapi.yaml
- deploy/nginx/noteflow.conf
- frontend/src/api/__tests__/backup.spec.ts
- frontend/src/api/backup.ts
- frontend/src/api/schema.generated.ts
- frontend/src/components/BackupImportDialog.vue
- frontend/src/components/BackupImportPanel.vue
- frontend/src/components/__tests__/BackupImportDialog.spec.ts
- frontend/src/components/__tests__/BackupImportPanel.spec.ts
- frontend/src/views/AccountSettingsView.vue
- frontend/src/views/__tests__/account-time.spec.ts
- tests/e2e/account-time.spec.ts
- tests/e2e/backup-preflight.spec.ts
- tests/e2e/fixtures/backup-invalid.json

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

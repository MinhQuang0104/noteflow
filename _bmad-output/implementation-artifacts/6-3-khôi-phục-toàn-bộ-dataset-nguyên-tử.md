---
story_id: "6.3"
title: Khôi phục toàn bộ dataset nguyên tử
status: done
---

# Story 6.3: Khôi phục toàn bộ dataset nguyên tử

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want restore toàn bộ hoặc giữ nguyên dữ liệu cũ, So that import không để dataset dở dang.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-21 with two Lead slices (A the import operation table, the durable write fence, the atomic replacement transaction, known-failure rollback and interrupted-operation reconciliation, HIGH; B the import and status endpoints, the account context field, the cross-module fence proof, contract and typed client, HIGH). The owner chose a synchronous restore inside the confirm request (fence and operation committed first, then the replacement transaction), with no queue worker, and the file sent again with the fingerprint from Story 6.2.
- dependencies: Story 6.2, recorded done or provisionally done in the chain before this Story starts.
- prerequisites: Story 6.1 BackupValidator, canonical JSON and the export used by the round-trip proof; Story 6.2 preflight fingerprint; Story 2.1 account_states row lock, data_epoch, account_revision, write_state and the epoch-keyed command ledger; every product use case already refusing a write_state other than open with 423 write_fence_active.
- api: POST /v1/backup/imports with operation_id (client UUID), data_epoch, fingerprint and backup returns the operation (operation_id, status succeeded or failed, error_code, data_epoch, account_revision, finished_at); the same operation_id with the same fingerprint replays its operation, a different fingerprint under that ID is idempotency_key_reused, a stale data_epoch is stale_data_epoch, an active import is 423 import_in_progress; GET /v1/backup/imports/{operationId} returns the operation status and reconciles an interrupted one; GET /v1/account adds active_import_operation_id (null when open).
- scope: FR-041 (replace all after confirmation, no merge), FR-045 (all or nothing, data kept on failure, retry possible, unknown is not failure) and the server part of FR-046 (writes blocked during import on every device) with NFR-006 and NFR-008, following AD-6, AD-9 and AD-13. The client lock, the unknown-result screen, the epoch refresh and draft quarantine stay in Story 6.4; queue workers, merge and partial restore are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** preflight hợp lệ và owner confirm **When** restore được bắt đầu **Then** server tạo durable import operation và bật account write fence trước khi replacement bắt đầu **And** operation status có thể được query bằng operation ID.
- AC-2: **Given** import operation đang active **When** có product mutation từ bất kỳ thiết bị nào **Then** server chặn mutation bằng trạng thái lỗi typed phù hợp và không cho write đi xuyên qua fence.
- AC-3: **Given** restore thành công **When** transaction commit **Then** mọi module facts được replace nguyên tử, constraints giữ đúng, epoch/revision tăng, operation chuyển sang succeeded và fence được mở theo cùng quy tắc commit của AD-9.
- AC-4: **Given** lỗi được inject giữa restore **When** transaction fail **Then** rollback toàn bộ, dataset/epoch cũ còn nguyên, operation chuyển sang failed và fence chỉ được mở lại theo recovery/locking rule của AD-9.
- AC-5: **Given** thiết bị khởi tạo import mất response **When** kết nối lại **Then** kết quả operation vẫn query được bằng operation ID **And** server không yêu cầu suy đoán thành công hay thất bại từ trạng thái kết nối.
- AC-6: **Given** snapshot restored **When** kiểm chứng round trip **Then** notebooks/notes/challenges/daily records/targets/events/timezone và derived results khớp backup.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-4, AC-5]: Add the backup_import_operations table (operation ID from the client, owner, status pending, succeeded or failed, fingerprint, schema_version, from_epoch, to_epoch, safe error_code, lease_expires_at, created_at, finished_at) with an owner-compatible key, a check on status and at most one pending operation per owner, and add account_states.active_import_operation_id with a check that write_state is open or importing and that importing has an active operation.
- [ ] T-2 [AC-1, AC-3, AC-4, AC-6]: Add the restore use case: first, under the account_states lock, require write_state open and the request's data_epoch, revalidate the file with BackupValidator and require its fingerprint to equal the confirmed one, insert the pending operation with a lease and set write_state importing with the active operation, and commit, so the fence is durable before any replacement; then, in one transaction under the same lock, re-read the operation (still pending, same owner, lease valid), delete every owner fact, insert the snapshot with every constraint enabled and every version at 1, set the timezone, increment data_epoch and account_revision once, mark the operation succeeded with to_epoch, clear the active operation and set write_state open, and commit together; on a known failure roll back, then under the lock mark the operation failed with a safe error code and reopen the fence; a test-only fault port can fail the replacement after the deletes.
- [ ] T-3 [AC-4, AC-5]: Add operation reconciliation: reading a pending operation whose lease has expired takes the account_states lock, re-reads it, and only if it is still pending marks it failed (restore_interrupted) and reopens the fence; a replacement holding the lock makes reconciliation wait, and a late executor that finds its operation no longer pending or its lease gone under the lock stops without writing.
- [ ] T-4 [AC-1, AC-2, AC-5]: Expose POST /v1/backup/imports and GET /v1/backup/imports/{operationId} through the versioned OpenAPI contract with the replay, idempotency_key_reused, stale_data_epoch, import_in_progress, backup_invalid, backup_too_large and not found problems; add active_import_operation_id to GET /v1/account as a nullable field the schema does not require; prove that every product mutation of Challenges, Notes and Events returns 423 write_fence_active while importing and leaves the data unchanged; regenerate frontend types and extend the typed backup client with import and status; reset import operations in the e2e db helper.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for both slices (a migration, a destructive replace-all of every product table, account-wide locking and lease concurrency, idempotent operation replay, a public API/OpenAPI contract and the account context every client reads).
- invariant: The fence (write_state importing with the active operation) is committed before the replacement starts; no product write is admitted while it is set, because every write checks write_state under the same account_states lock.
- invariant: Facts, the new data_epoch and account_revision, the succeeded status and the reopened fence commit in one transaction; there is no committed state with part of the snapshot.
- invariant: A failed replacement leaves the previous facts, data_epoch and account_revision exactly as they were; only the operation status and the reopened fence change after it.
- invariant: Time alone never proves failure: an expired lease leads to failed only after the account_states lock is held and the operation is re-read as pending.
- invariant: The file's epoch, revision, write state, operations, credentials and versions are never installed; the restored dataset gets data_epoch + 1 so every command, draft and ACK of the old epoch is stale.
- invariant: Every PostgreSQL constraint stays enabled during restore and the default notebook is restored exactly once.
- boundary: Import is authenticated and owner-scoped, never changes users, sessions or tokens, and never logs the backup content.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-63-khôi-phục-toàn-bộ-dataset-nguyên-tử
- product: docs/product/prd.md#fr-041
- product: docs/product/prd.md#fr-045
- product: docs/product/prd.md#fr-046
- product: docs/product/prd.md#nfr-008
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-9--atomic-backup-restore-with-a-dataset-epoch-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-13--relational-invariants-and-target-timeline-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-15--phptypescript-api-contract-ownership-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-PROPOSAL.md#backup-transaction
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-6-3/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-3/A-verification.json (sha256:0082fe47ae423172800f78b76542177af44f57e264489c3fa741e1d255dcf3ae); _bmad-output/implementation-artifacts/receipts/story-6-3/B-verification.json (sha256:b2f54f1c7fa4fa8bc3098cb0c7cc77bedb1b8181058e4ce6d37a06a3f06cfb6b)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-3/B-verification.json (sha256:b2f54f1c7fa4fa8bc3098cb0c7cc77bedb1b8181058e4ce6d37a06a3f06cfb6b)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-3/A-verification.json (sha256:0082fe47ae423172800f78b76542177af44f57e264489c3fa741e1d255dcf3ae)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-3/A-verification.json (sha256:0082fe47ae423172800f78b76542177af44f57e264489c3fa741e1d255dcf3ae)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-5: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-3/A-verification.json (sha256:0082fe47ae423172800f78b76542177af44f57e264489c3fa741e1d255dcf3ae); _bmad-output/implementation-artifacts/receipts/story-6-3/B-verification.json (sha256:b2f54f1c7fa4fa8bc3098cb0c7cc77bedb1b8181058e4ce6d37a06a3f06cfb6b)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-6: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-3/A-verification.json (sha256:0082fe47ae423172800f78b76542177af44f57e264489c3fa741e1d255dcf3ae)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** preflight hợp lệ và owner confirm **When** restore được bắt đầu **Then** server tạo durable import operation và bật account write fence trước khi replacement bắt đầu **And** operation status có thể được query bằng operation ID.
- Evidenced behavior: **Given** import operation đang active **When** có product mutation từ bất kỳ thiết bị nào **Then** server chặn mutation bằng trạng thái lỗi typed phù hợp và không cho write đi xuyên qua fence.
- Evidenced behavior: **Given** restore thành công **When** transaction commit **Then** mọi module facts được replace nguyên tử, constraints giữ đúng, epoch/revision tăng, operation chuyển sang succeeded và fence được mở theo cùng quy tắc commit của AD-9.
- Evidenced behavior: **Given** lỗi được inject giữa restore **When** transaction fail **Then** rollback toàn bộ, dataset/epoch cũ còn nguyên, operation chuyển sang failed và fence chỉ được mở lại theo recovery/locking rule của AD-9.
- Evidenced behavior: **Given** thiết bị khởi tạo import mất response **When** kết nối lại **Then** kết quả operation vẫn query được bằng operation ID **And** server không yêu cầu suy đoán thành công hay thất bại từ trạng thái kết nối.
- Evidenced behavior: **Given** snapshot restored **When** kiểm chứng round trip **Then** notebooks/notes/challenges/daily records/targets/events/timezone và derived results khớp backup.

### File List

- backend/app/Http/Controllers/AccountContextController.php
- backend/app/Http/Controllers/BackupImportController.php
- backend/app/Modules/Backup/Application/ReconcileImportOperation.php
- backend/app/Modules/Backup/Application/ReplaceDatasetUseCase.php
- backend/app/Modules/Backup/Application/StartRestoreUseCase.php
- backend/app/Modules/Backup/Contracts/RestoreFaultInjector.php
- backend/app/Modules/Backup/Domain/Exceptions/ImportRejectedException.php
- backend/app/Modules/Backup/Domain/ImportOperation.php
- backend/app/Modules/Backup/Infrastructure/NoRestoreFault.php
- backend/app/Providers/AppServiceProvider.php
- backend/config/backup.php
- backend/database/migrations/2026_12_21_010000_create_backup_import_operations_table.php
- backend/routes/api.php
- backend/tests/Contract/BackupImportContractTest.php
- backend/tests/Feature/AccountContextTest.php
- backend/tests/Feature/BackupImportApiTest.php
- backend/tests/Feature/BackupImportOperationPersistenceTest.php
- backend/tests/Feature/BackupImportReconciliationTest.php
- backend/tests/Feature/BackupRestoreConcurrencyTest.php
- backend/tests/Feature/BackupRestoreFailureTest.php
- backend/tests/Feature/BackupRestoreTest.php
- backend/tests/Feature/BackupRoundTripTest.php
- backend/tests/Feature/WriteFenceTest.php
- contracts/openapi.yaml
- frontend/src/api/__tests__/account.spec.ts
- frontend/src/api/__tests__/backup.spec.ts
- frontend/src/api/backup.ts
- frontend/src/api/schema.generated.ts
- tests/e2e/helpers/db-helper.php

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

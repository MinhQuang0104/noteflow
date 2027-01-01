---
story_id: "7.10"
title: Nhập và xuất bản sao lưu báo đúng kết quả
status: done
---

# Story 7.10: Nhập và xuất bản sao lưu báo đúng kết quả

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want màn hình sao lưu luôn nói đúng về đúng tệp tôi vừa chọn, So that tôi không khôi phục nhầm hoặc giữ một bản sao không dùng được.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-25 with one slice (A import and export panels, MEDIUM, Lead).
- dependencies: Story 7.9, recorded done or provisionally done on the same chain.
- prerequisites: Epic 6 import operation, unknown outcome state and write fence, on develop 1e7027b1.
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 findings X5-01, BK-01 and BK-02 and the dialog part of BK-05. Raising the 5 MB limit, drafts after a restore (Story 7.11), validator rules (Story 7.15) and contract changes are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** một lần khôi phục đã có kết quả và người dùng rời màn hình **When** người dùng quay lại và chọn tệp khác **Then** dialog hiện thông tin và cảnh báo của tệp mới, không phải kết quả cũ.
- AC-2: **Given** một lần khôi phục đang chạy hoặc chưa rõ kết quả **When** người dùng mở lại màn hình **Then** client hiện trạng thái đó và không cho chọn tệp khác.
- AC-3: **Given** tệp đang tải lên quá thời gian chờ **When** client ngừng chờ **Then** yêu cầu tải lên bị hủy thật, để server không nhận nó sau khi client đã báo không thay đổi.
- AC-4: **Given** bản sao vừa xuất lớn hơn giới hạn nhập 5 MB **When** tệp được lưu **Then** client vẫn giao tệp và cảnh báo rõ rằng NoteFlow hiện không nhập lại được tệp này.
- AC-5: **Given** tệp sao lưu có múi giờ của nó **When** dialog xác nhận hiện thông tin **Then** múi giờ hiện ra là của tệp.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2]: In BackupImportPanel return a settled import (succeeded, failed or refused) to idle before a new file is checked, and disable the file choice while an import is sending, running or unknown. The dialog takes its phase from the store only for the file it was opened with.
- [ ] T-2 [AC-3]: Give importBackup an AbortSignal and abort it when the wait of 120 seconds ends. Keep the unknown state and the check that follows; only the late upload is stopped.
- [ ] T-3 [AC-4]: In BackupExportPanel compare the size of the received file with BACKUP_IMPORT_MAX_BYTES and show a warning that stays next to the success message.
- [ ] T-4 [AC-5]: Show the timezone of the file summary in BackupImportDialog. Keep the account timezone only for formatting the export time.
- [ ] T-5 [AC-1, AC-2, AC-3, AC-4, AC-5]: Write the regression tests first and see them fail on the old code.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (the text the owner relies on before all data is replaced).
- invariant: No import is sent without the summary and warning of the same file on screen.
- invariant: An unknown outcome keeps writes blocked until the server gives an answer.
- invariant: The export warning never withholds the file.
- boundary: The import operation, its reconcile request and the server stay unchanged.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-710-nhập-và-xuất-bản-sao-lưu-báo-đúng-kết-quả
- product: docs/product/prd.md#fr-041
- product: docs/product/prd.md#fr-044
- product: docs/product/prd.md#fr-046
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-9--atomic-backup-restore-with-a-dataset-epoch-proposed
- ux: docs/ux/ux-spec.md#pf-10-xuất-và-nhập-bản-sao-lưu
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-10/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-10/A-verification-attempt-2.json (sha256:8994e42c3740d045ad4b483600d43f5432bc2f40fcfce5045f8b5f36e844ea33)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-10/A-verification-attempt-2.json (sha256:8994e42c3740d045ad4b483600d43f5432bc2f40fcfce5045f8b5f36e844ea33)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-10/A-verification-attempt-2.json (sha256:8994e42c3740d045ad4b483600d43f5432bc2f40fcfce5045f8b5f36e844ea33)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-10/A-verification-attempt-2.json (sha256:8994e42c3740d045ad4b483600d43f5432bc2f40fcfce5045f8b5f36e844ea33)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-5: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-10/A-verification-attempt-2.json (sha256:8994e42c3740d045ad4b483600d43f5432bc2f40fcfce5045f8b5f36e844ea33)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** một lần khôi phục đã có kết quả và người dùng rời màn hình **When** người dùng quay lại và chọn tệp khác **Then** dialog hiện thông tin và cảnh báo của tệp mới, không phải kết quả cũ.
- Evidenced behavior: **Given** một lần khôi phục đang chạy hoặc chưa rõ kết quả **When** người dùng mở lại màn hình **Then** client hiện trạng thái đó và không cho chọn tệp khác.
- Evidenced behavior: **Given** tệp đang tải lên quá thời gian chờ **When** client ngừng chờ **Then** yêu cầu tải lên bị hủy thật, để server không nhận nó sau khi client đã báo không thay đổi.
- Evidenced behavior: **Given** bản sao vừa xuất lớn hơn giới hạn nhập 5 MB **When** tệp được lưu **Then** client vẫn giao tệp và cảnh báo rõ rằng NoteFlow hiện không nhập lại được tệp này.
- Evidenced behavior: **Given** tệp sao lưu có múi giờ của nó **When** dialog xác nhận hiện thông tin **Then** múi giờ hiện ra là của tệp.

### File List

- frontend/src/api/__tests__/backup.spec.ts
- frontend/src/api/backup.ts
- frontend/src/components/BackupExportPanel.vue
- frontend/src/components/BackupImportDialog.vue
- frontend/src/components/BackupImportPanel.vue
- frontend/src/components/__tests__/BackupExportPanel.spec.ts
- frontend/src/components/__tests__/BackupImportDialog.spec.ts
- frontend/src/components/__tests__/BackupImportPanel.spec.ts
- frontend/src/stores/__tests__/backupImport.spec.ts
- frontend/src/stores/backupImport.ts
- tests/e2e/backup-restore.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

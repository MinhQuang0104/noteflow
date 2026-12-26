---
story_id: "7.11"
title: Bản nháp nhật ký và form đang mở an toàn sau khôi phục
status: done
---

# Story 7.11: Bản nháp nhật ký và form đang mở an toàn sau khôi phục

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want nhật ký chưa lưu và form đang mở không ghi đè dữ liệu vừa khôi phục, và luôn đọc hoặc bỏ được, So that tôi không mất dữ liệu khôi phục và không bị kẹt bản nháp.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-25 with one slice (A journal drafts, open forms and the epoch reset, HIGH, Lead).
- dependencies: Story 7.10, recorded done or provisionally done on the same chain.
- prerequisites: Story 6.4 epoch reset and quarantine, Story 7.5 quarantine notice for notes and Story 7.8 sync refetch. Owner decision 5 of the audit (2026-12-24) replaces the explicit rebase of Story 1.5 for a journal draft of an older data epoch.
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 findings CA-06 (same as BK-07), BK-03, BK-04, CH-06, X7-04, X7-05, X7-09 and X3-04. Session answers 408, 419 and 429 (Story 7.13), note drafts and backend changes are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** thiết bị giữ nháp nhật ký của dữ liệu trước khôi phục, kể cả khi phải đăng nhập lại **When** người dùng mở lại ngày đó **Then** client hiện nhật ký đã khôi phục, và nháp cũ chỉ đọc, sao chép hoặc bỏ được.
- AC-2: **Given** nháp nhật ký bị cách ly thuộc challenge không còn trong dữ liệu **When** người dùng mở trang Challenge **Then** client liệt kê nháp đó để đọc, sao chép hoặc bỏ.
- AC-3: **Given** form tạo, sửa hoặc xóa sự kiện hay cuốn vở đang mở khi dữ liệu được khôi phục **When** người dùng gửi form **Then** client không gửi yêu cầu và báo dữ liệu đã được khôi phục.
- AC-4: **Given** màn hình đang mở một challenge hoặc cuốn vở không còn trong dữ liệu khôi phục **When** client tải lại **Then** client rời mục đó và cho ghi lại ngay, không kẹt ở lỗi đồng bộ.
- AC-5: **Given** nháp nhật ký có nội dung giống bản đã lưu **When** client kiểm tra nháp chưa lưu **Then** nháp đó không bị tính là chưa lưu và không chặn khôi phục.
- AC-6: **Given** người dùng đã chọn một phía của xung đột nhật ký nhưng server từ chối vì khóa ghi hoặc chưa rõ kết quả **When** người dùng mở lại dialog **Then** client cho chọn lại sau khi bị khóa ghi, hoặc nói rõ vì sao chưa chọn được phía khác.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1]: In journalDrafts.reconcileExisting move a draft with unsaved work from another data epoch into the quarantined drafts and start a new draft from the restored journal. Key quarantined drafts by an own ID so that a second restore does not replace an older one.
- [ ] T-2 [AC-2]: List quarantinedJournals in ChallengesView with the date, the text, copy and discard, using QuarantinedDraftNotice. Keep the notice in the editor of an existing day.
- [ ] T-3 [AC-3]: In EventFormDialog, EventDeleteDialog and the notebook create, rename and delete forms remember the data epoch at opening. After the preflight refuse with EPOCH_CHANGED_MESSAGE when it changed. Typed text stays readable.
- [ ] T-4 [AC-4]: Clear lastArchivedChallenge on a data epoch change. In the epoch reset of sync.ts treat a 404 of a detail query as a final answer that does not fail the reset; every other error still keeps the write lock.
- [ ] T-5 [AC-4]: In NotesView select the note that was open before the restore again when the restored list holds it, before the notice about a missing note is decided.
- [ ] T-6 [AC-5]: Treat a journal draft whose text equals the acknowledged text and that has no pending command as clean. Add a button that drops unsaved changes to the journal editor, and show a draft of a day that no longer accepts writes as read-only text with copy and discard.
- [ ] T-7 [AC-6]: Drop the pending resolution command on 423, so either side can be chosen again. While the outcome is unknown, disable the other choice and say why.
- [ ] T-8 [AC-1]: In journalDrafts.hydrate ignore a snapshot of the same data epoch with a lower journal_version.
- [ ] T-9 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6]: Write the regression tests first and see them fail on the old code. Change the existing test that pins the rebase of a journal draft of an old epoch.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH (old text could overwrite data that was just restored).
- invariant: No text or form content from an older data epoch is ever sent into the new one.
- invariant: Every retained draft can be read, copied and discarded for as long as the session lives.
- invariant: Only a 404 of a detail query is a final answer in the epoch reset; any other failure keeps writes blocked.
- invariant: A resolution with an unknown outcome is repeated unchanged and never replaced by the other choice.
- boundary: Drafts stay in memory only, and drafts of another owner stay hidden.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-711-bản-nháp-nhật-ký-và-form-đang-mở-an-toàn-sau-khôi-phục
- product: docs/product/prd.md#fr-004
- product: docs/product/prd.md#fr-005
- product: docs/product/prd.md#fr-010
- product: docs/product/prd.md#fr-046
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-9--atomic-backup-restore-with-a-dataset-epoch-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-14--client-navigation-and-private-cache-lifecycle-proposed
- ux: docs/ux/ux-spec.md#pf-10-xuất-và-nhập-bản-sao-lưu
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-11/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-11/A-verification-attempt-2.json (sha256:f3be9066a2c6b0159f630b72247b4350061bad28ae9fa251e47e8ec3e5be8eba)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-11/A-verification-attempt-2.json (sha256:f3be9066a2c6b0159f630b72247b4350061bad28ae9fa251e47e8ec3e5be8eba)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-11/A-verification-attempt-2.json (sha256:f3be9066a2c6b0159f630b72247b4350061bad28ae9fa251e47e8ec3e5be8eba)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-11/A-verification-attempt-2.json (sha256:f3be9066a2c6b0159f630b72247b4350061bad28ae9fa251e47e8ec3e5be8eba)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-5: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-11/A-verification-attempt-2.json (sha256:f3be9066a2c6b0159f630b72247b4350061bad28ae9fa251e47e8ec3e5be8eba)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-6: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-11/A-verification-attempt-2.json (sha256:f3be9066a2c6b0159f630b72247b4350061bad28ae9fa251e47e8ec3e5be8eba)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** thiết bị giữ nháp nhật ký của dữ liệu trước khôi phục, kể cả khi phải đăng nhập lại **When** người dùng mở lại ngày đó **Then** client hiện nhật ký đã khôi phục, và nháp cũ chỉ đọc, sao chép hoặc bỏ được.
- Evidenced behavior: **Given** nháp nhật ký bị cách ly thuộc challenge không còn trong dữ liệu **When** người dùng mở trang Challenge **Then** client liệt kê nháp đó để đọc, sao chép hoặc bỏ.
- Evidenced behavior: **Given** form tạo, sửa hoặc xóa sự kiện hay cuốn vở đang mở khi dữ liệu được khôi phục **When** người dùng gửi form **Then** client không gửi yêu cầu và báo dữ liệu đã được khôi phục.
- Evidenced behavior: **Given** màn hình đang mở một challenge hoặc cuốn vở không còn trong dữ liệu khôi phục **When** client tải lại **Then** client rời mục đó và cho ghi lại ngay, không kẹt ở lỗi đồng bộ.
- Evidenced behavior: **Given** nháp nhật ký có nội dung giống bản đã lưu **When** client kiểm tra nháp chưa lưu **Then** nháp đó không bị tính là chưa lưu và không chặn khôi phục.
- Evidenced behavior: **Given** người dùng đã chọn một phía của xung đột nhật ký nhưng server từ chối vì khóa ghi hoặc chưa rõ kết quả **When** người dùng mở lại dialog **Then** client cho chọn lại sau khi bị khóa ghi, hoặc nói rõ vì sao chưa chọn được phía khác

### File List

- frontend/src/components/BackupImportDialog.vue
- frontend/src/components/ChallengeJournalEditor.vue
- frontend/src/components/ChallengeWeekHistory.vue
- frontend/src/components/ContentConflictDialog.vue
- frontend/src/components/EventDeleteDialog.vue
- frontend/src/components/EventFormDialog.vue
- frontend/src/components/QuarantinedDraftNotice.vue
- frontend/src/components/__tests__/BackupImportDialog.spec.ts
- frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts
- frontend/src/components/__tests__/ContentConflictDialog.spec.ts
- frontend/src/components/__tests__/EventDeleteDialog.spec.ts
- frontend/src/components/__tests__/EventFormDialog.spec.ts
- frontend/src/components/__tests__/QuarantinedDraftNotice.spec.ts
- frontend/src/stores/__tests__/journalDrafts.spec.ts
- frontend/src/stores/__tests__/sync.spec.ts
- frontend/src/stores/journalDrafts.ts
- frontend/src/stores/sync.ts
- frontend/src/views/ChallengesView.vue
- frontend/src/views/NotesView.vue
- frontend/src/views/__tests__/challenges.spec.ts
- frontend/src/views/__tests__/journal-draft-lifecycle.spec.ts
- frontend/src/views/__tests__/journal.spec.ts
- frontend/src/views/__tests__/notes.spec.ts
- tests/e2e/backup-restore.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

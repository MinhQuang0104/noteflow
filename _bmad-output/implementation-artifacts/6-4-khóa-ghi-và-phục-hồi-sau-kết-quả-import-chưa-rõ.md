---
story_id: "6.4"
title: Khóa ghi và phục hồi sau kết quả import chưa rõ
status: done
---

# Story 6.4: Khóa ghi và phục hồi sau kết quả import chưa rõ

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want mọi thiết bị dừng ghi và xác minh kết quả import, So that draft cũ không ghi đè dataset phục hồi.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-21 with two slices (A the client restore state machine, fence observation, operation reconciliation and the epoch reset of every owner cache and draft store, HIGH, Lead; B the confirm action with its unsaved-draft guard, the restore, unknown, success and failure screens, the app-wide lock banner, quarantined-draft recovery and navigation cleanup, MEDIUM, Claude worker). The owner earlier placed recovery of epoch-quarantined note drafts in this Story: a quarantined draft can be read, copied and discarded, and is never sent again.
- dependencies: Story 6.3, recorded done or provisionally done in the chain before this Story starts.
- prerequisites: Story 6.3 POST /v1/backup/imports, GET /v1/backup/imports/{operationId}, active_import_operation_id in the account context and the typed import and status client; Story 6.2 import panel and inspect dialog; Story 1.4 sync coordinator and revision polling; Stories 2.3, 4.3 and 4.5 note and journal draft stores that already quarantine a draft of another data epoch; Story 1.6 and 2.6 conflict stores that already drop conflicts of another epoch; the AppShell write-state banner.
- api: no new endpoint, field or problem code.
- scope: the client part of FR-046 (pause writes on every device, unknown result reconciled before any import or write, refresh after success before writing) and FR-041 confirmation with UX-DR13 (confirm, write lock, reconcile) and UX-DR18 (no private draft persisted; old drafts quarantined after restore), following AD-7, AD-8, AD-9 and AD-14. Restore cancel or undo after confirmation, merge and offline import are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** account state báo `write_state` khác open **When** client quan sát operation đang active **Then** client pause draft saves và product mutations, giữ bản đang nhập trong phiên và không báo thao tác đã được lưu.
- AC-2: **Given** thiết bị import mất kết nối trước response **When** reconnect **Then** client hiển thị kết quả chưa rõ, query operation ID và không cho import/write lại trước reconcile.
- AC-3: **Given** restore succeeded **When** thiết bị khác nhận epoch mới **Then** dừng retry cũ, clear server cache, quarantine old drafts và refetch trước enable writes.
- AC-4: **Given** restore failed chắc chắn **When** client reconcile operation status và account state **Then** client chỉ mở lại mutation/draft save sau khi `write_state` trở về open và owner có thể retry.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-3, AC-4]: Extend the sync coordinator: while write_state is not open, block every product mutation and draft save (drafts stay in memory and are never shown as saved) and read the active operation's status on each poll, which also lets the server reconcile an interrupted operation; on a new data epoch stop old retries, reset every owner query (challenges, journals, notebooks, notes, note search, events, challenge completions), quarantine every note and journal draft of the old epoch, refetch, and only then allow writes; after a failed operation allow writes again only once the account context says open.
- [ ] T-2 [AC-2, AC-4]: Add a session-only restore store for the initiating device: confirm generates the operation ID and sends the import once; a succeeded or failed response settles it; a network error, timeout or lost response makes the state unknown, blocks import and every write, and reconciles by reading the operation status on reconnect, focus or "Kiểm tra kết quả" until it is succeeded or failed; the import is never sent again while unknown, and the store dies with logout.
- [ ] T-3 [AC-1, AC-2, AC-3, AC-4]: Add the confirm action to the Story 6.2 inspect dialog behind an unsaved-draft guard (save, resolve or explicitly discard every dirty, failed or conflicting draft first), then show "Đang khôi phục dữ liệu…" with no cancel; on every device show an app-wide lock banner while importing; show "Chưa xác định được kết quả nhập" with "Kiểm tra kết quả" for an unknown outcome; on success show the result and leave any note, notebook, challenge or event the restored data no longer has; on failure say the previous data is kept and offer "Thử lại"; show a quarantined note or journal draft read-only with "Sao chép nội dung" and "Bỏ bản nháp", never sending it.
- [ ] T-4 [AC-1, AC-2, AC-3, AC-4]: Add unit tests and a two-device restore e2e: device B with an unsaved note sees the lock and its draft is never saved over the restored data, device A restores, both see the restored data, B's old draft is quarantined and can be copied and discarded; a lost import response shows the unknown state and resolves to the real result; a failed restore keeps the data and allows retry.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH for slice A (cross-device write fencing, epoch change and retry cancellation across every client store and cache: concurrency and state invariants); MEDIUM for slice B (UI over the slice A stores with no contract change).
- invariant: While write_state is not open or the local restore outcome is unknown, the client sends no product mutation, draft save, retry or import, and never marks input as saved.
- invariant: After a data epoch change no old-epoch retry, ACK or draft reaches the server or the editor, every owner query is refetched before writes resume, and an old draft is only ever quarantined, never replayed.
- invariant: An unknown import outcome is resolved only from the operation status by its ID and the account context, never from the connection state; the import is not resent while unknown.
- invariant: A failed restore reopens writes only when the server reports write_state open, with the previous data shown.
- boundary: The restore store, quarantined drafts and the operation ID live in memory for the session only and are cleared by logout; nothing private is persisted.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-64-khóa-ghi-và-phục-hồi-sau-kết-quả-import-chưa-rõ
- product: docs/product/prd.md#fr-041
- product: docs/product/prd.md#fr-046
- product: docs/product/prd.md#nfr-006
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-7--per-note-in-session-draft-state-machine-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-8--revision-polling-and-refetch-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-9--atomic-backup-restore-with-a-dataset-epoch-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-14--client-navigation-and-private-cache-lifecycle-proposed
- ux: docs/ux/ux-spec.md#pf-10-xuất-và-nhập-bản-sao-lưu
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-6-4/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-4/A-verification-attempt-4.json (sha256:069265d975a3e8416cc3f522acdc2e2f95b0fa97d6400a9999f219f35104f569); _bmad-output/implementation-artifacts/receipts/story-6-4/B-verification-attempt-3.json (sha256:fa0c31996d73f1ea9169eacd95e16d0974de38650073ced26cd7d58ba52bef58)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required; NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-4/A-verification-attempt-4.json (sha256:069265d975a3e8416cc3f522acdc2e2f95b0fa97d6400a9999f219f35104f569); _bmad-output/implementation-artifacts/receipts/story-6-4/B-verification-attempt-3.json (sha256:fa0c31996d73f1ea9169eacd95e16d0974de38650073ced26cd7d58ba52bef58)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required; NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-4/A-verification-attempt-4.json (sha256:069265d975a3e8416cc3f522acdc2e2f95b0fa97d6400a9999f219f35104f569); _bmad-output/implementation-artifacts/receipts/story-6-4/B-verification-attempt-3.json (sha256:fa0c31996d73f1ea9169eacd95e16d0974de38650073ced26cd7d58ba52bef58)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required; NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-6-4/A-verification-attempt-4.json (sha256:069265d975a3e8416cc3f522acdc2e2f95b0fa97d6400a9999f219f35104f569); _bmad-output/implementation-artifacts/receipts/story-6-4/B-verification-attempt-3.json (sha256:fa0c31996d73f1ea9169eacd95e16d0974de38650073ced26cd7d58ba52bef58)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required; NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** account state báo `write_state` khác open **When** client quan sát operation đang active **Then** client pause draft saves và product mutations, giữ bản đang nhập trong phiên và không báo thao tác đã được lưu.
- Evidenced behavior: **Given** thiết bị import mất kết nối trước response **When** reconnect **Then** client hiển thị kết quả chưa rõ, query operation ID và không cho import/write lại trước reconcile.
- Evidenced behavior: **Given** restore succeeded **When** thiết bị khác nhận epoch mới **Then** dừng retry cũ, clear server cache, quarantine old drafts và refetch trước enable writes.
- Evidenced behavior: **Given** restore failed chắc chắn **When** client reconcile operation status và account state **Then** client chỉ mở lại mutation/draft save sau khi `write_state` trở về open và owner có thể retry.

### File List

- frontend/src/components/AppShell.vue
- frontend/src/components/BackupImportDialog.vue
- frontend/src/components/BackupImportPanel.vue
- frontend/src/components/ChallengeArchiveDialog.vue
- frontend/src/components/ChallengeJournalEditor.vue
- frontend/src/components/ChallengeWeekHistory.vue
- frontend/src/components/EventDeleteDialog.vue
- frontend/src/components/EventFormDialog.vue
- frontend/src/components/NoteSearchOverlay.vue
- frontend/src/components/QuarantinedDraftNotice.vue
- frontend/src/components/RestoreStatusBanner.vue
- frontend/src/components/__tests__/AppShell.spec.ts
- frontend/src/components/__tests__/BackupImportDialog.spec.ts
- frontend/src/components/__tests__/BackupImportPanel.spec.ts
- frontend/src/components/__tests__/ChallengeArchiveDialog.spec.ts
- frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts
- frontend/src/components/__tests__/EventDeleteDialog.spec.ts
- frontend/src/components/__tests__/EventFormDialog.spec.ts
- frontend/src/components/__tests__/NoteSearchOverlay.spec.ts
- frontend/src/components/__tests__/QuarantinedDraftNotice.spec.ts
- frontend/src/components/__tests__/RestoreStatusBanner.spec.ts
- frontend/src/stores/__tests__/backupImport.spec.ts
- frontend/src/stores/__tests__/completionConflicts.spec.ts
- frontend/src/stores/__tests__/journalDrafts.spec.ts
- frontend/src/stores/__tests__/noteDrafts.spec.ts
- frontend/src/stores/__tests__/sync.spec.ts
- frontend/src/stores/backupImport.ts
- frontend/src/stores/completionConflicts.ts
- frontend/src/stores/journalDrafts.ts
- frontend/src/stores/noteDrafts.ts
- frontend/src/stores/sync.ts
- frontend/src/views/CalendarView.vue
- frontend/src/views/ChallengesView.vue
- frontend/src/views/NotesView.vue
- frontend/src/views/TodayView.vue
- frontend/src/views/__tests__/journal.spec.ts
- frontend/src/views/__tests__/notes.spec.ts
- frontend/src/views/__tests__/today.spec.ts
- tests/e2e/backup-preflight.spec.ts
- tests/e2e/backup-restore.spec.ts
- tests/e2e/challenge-progress.spec.ts
- tests/e2e/done-conflict.spec.ts
- tests/e2e/helpers/db-helper.php

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

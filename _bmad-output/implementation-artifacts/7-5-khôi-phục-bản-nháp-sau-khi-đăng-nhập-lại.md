---
story_id: "7.5"
title: Khôi phục bản nháp sau khi đăng nhập lại
status: done
---

# Story 7.5: Khôi phục bản nháp sau khi đăng nhập lại

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want chữ chưa lưu còn dùng được sau khi phiên hết hạn và tôi đăng nhập lại, So that tôi không mất chữ chỉ vì để ứng dụng quá lâu.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-24 with one slice (A session recovery of note drafts, HIGH, Lead).
- dependencies: Story 7.4, recorded done or provisionally done on the same chain.
- prerequisites: Story 7.4 notebook follow and remote-delete rule, Story 6.4 epoch quarantine and read-only copies. Owner decision 1 of the audit (2026-12-24) replaces the Story 4.5 rule that a draft of another auth generation stays quarantined.
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 findings NT-01 and NT-04. Saves refused in a running session (Story 7.6), journal drafts of an old data epoch (X7-05), the text of the sign-in screen (SE-04) and backend changes are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** ghi chú mới chưa có trên server còn chữ khi phiên hết hạn **When** cùng chủ tài khoản đăng nhập lại **Then** chữ hiện dưới dạng bản chỉ đọc để sao chép hoặc bỏ, có nêu lý do hết phiên, và không tự gửi.
- AC-2: **Given** ghi chú có sẵn còn thay đổi chưa lưu khi phiên hết hạn **When** cùng chủ tài khoản đăng nhập lại trong cùng chu kỳ dữ liệu **Then** thay đổi được lưu nếu server chưa đổi, hoặc hiện xung đột với đủ hai bản nếu server đã đổi.
- AC-3: **Given** một lần lưu chưa rõ kết quả hoặc đang gửi khi phiên hết hạn **When** cùng chủ tài khoản đăng nhập lại **Then** client gửi lại đúng yêu cầu cũ trước mọi lần lưu mới và phản hồi đến muộn không khóa ghi chú.
- AC-4: **Given** chủ tài khoản khác đăng nhập, hoặc chu kỳ dữ liệu đã đổi **When** bản nháp của phiên trước còn trong bộ nhớ **Then** chủ khác không thấy gì, chu kỳ khác chỉ cho đọc và sao chép, và không yêu cầu nào được gửi.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1]: On a session expiry move a draft without a server ID that holds text into quarantinedDrafts and keep its pendingCommand and status on the record. Do the same for a remote-deleted draft. Drop blank new drafts. quarantinedNotes already returns nothing until the same owner is back.
- [ ] T-2 [AC-1]: Give QuarantinedDraftNotice a reason, restore or session, with the restore text as default so that journals and Story 6.4 keep their message. For a session say that the login ended before the note was saved and that a note whose save had no answer may already be in the list. Record the reason on the draft.
- [ ] T-3 [AC-2, AC-3, AC-4]: When the same owner is authenticated and the account context of the new session is ready, reconcile each draft of an earlier session as journalDrafts reconcileExisting does. A clean draft is dropped, another data epoch moves the draft to the read-only copies, a pending command keeps its request byte for byte and only gets the new auth generation, and any other unsaved draft keeps its old base and becomes dirty. Then send each of them once through the normal save path, so that the server version check decides between saved and conflict.
- [ ] T-4 [AC-2]: Let a listed note with a newer content_version turn a reconciled dirty draft without a pending command into a conflict with that note as snapshot, without a request.
- [ ] T-5 [AC-3]: Let a late answer of the earlier session neither quarantine nor change a draft that is already reconciled; the replay of the same command settles it.
- [ ] T-6 [AC-1, AC-2, AC-3, AC-4]: Write the regression tests first and see them fail on the old code. Change the existing test for a draft quarantined for another auth generation, and add an e2e that ends the session on the server while a note holds unsaved text.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH (private text across a login boundary and replay of commands with an unknown outcome).
- invariant: A draft is shown and sent only to the owner who wrote it, and only after the account context of the new session is loaded.
- invariant: Nothing of another data epoch is ever sent; it stays readable and can be copied or discarded.
- invariant: A command with an unknown outcome is sent again with the same command ID and payload, before any newer save of that note.
- invariant: A new note without a server ID is never sent again after a session expiry, so it cannot be created twice.
- boundary: Explicit logout still drops every draft; journal drafts and the restore flow keep their rules and message.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-75-khôi-phục-bản-nháp-sau-khi-đăng-nhập-lại
- product: docs/product/prd.md#fr-003
- product: docs/product/prd.md#fr-004
- product: docs/product/prd.md#fr-005
- product: docs/product/prd.md#nfr-005
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-7--per-note-in-session-draft-state-machine-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-14--client-navigation-and-private-cache-lifecycle-proposed
- ux: docs/ux/ux-spec.md#81-tự-lưu-và-bản-đang-nhập
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-5/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-5/A-verification-attempt-2.json (sha256:43a4ae6ed4e8773cb718246c01806cdbf4f14f77c2c37b57e790dbb1f74045a2)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-5/A-verification-attempt-2.json (sha256:43a4ae6ed4e8773cb718246c01806cdbf4f14f77c2c37b57e790dbb1f74045a2)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-5/A-verification-attempt-2.json (sha256:43a4ae6ed4e8773cb718246c01806cdbf4f14f77c2c37b57e790dbb1f74045a2)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-5/A-verification-attempt-2.json (sha256:43a4ae6ed4e8773cb718246c01806cdbf4f14f77c2c37b57e790dbb1f74045a2)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** ghi chú mới chưa có trên server còn chữ khi phiên hết hạn **When** cùng chủ tài khoản đăng nhập lại **Then** chữ hiện dưới dạng bản chỉ đọc để sao chép hoặc bỏ, có nêu lý do hết phiên, và không tự gửi.
- Evidenced behavior: **Given** ghi chú có sẵn còn thay đổi chưa lưu khi phiên hết hạn **When** cùng chủ tài khoản đăng nhập lại trong cùng chu kỳ dữ liệu **Then** thay đổi được lưu nếu server chưa đổi, hoặc hiện xung đột với đủ hai bản nếu server đã đổi.
- Evidenced behavior: **Given** một lần lưu chưa rõ kết quả hoặc đang gửi khi phiên hết hạn **When** cùng chủ tài khoản đăng nhập lại **Then** client gửi lại đúng yêu cầu cũ trước mọi lần lưu mới và phản hồi đến muộn không khóa ghi chú.
- Evidenced behavior: **Given** chủ tài khoản khác đăng nhập, hoặc chu kỳ dữ liệu đã đổi **When** bản nháp của phiên trước còn trong bộ nhớ **Then** chủ khác không thấy gì, chu kỳ khác chỉ cho đọc và sao chép, và không yêu cầu nào được gửi.

### File List

- frontend/src/components/QuarantinedDraftNotice.vue
- frontend/src/components/__tests__/QuarantinedDraftNotice.spec.ts
- frontend/src/stores/__tests__/noteDrafts.spec.ts
- frontend/src/stores/noteDrafts.ts
- frontend/src/views/NotesView.vue
- frontend/src/views/__tests__/notes.spec.ts
- tests/e2e/backup-restore.spec.ts
- tests/e2e/note-autosave.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

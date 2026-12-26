---
story_id: "7.9"
title: Hủy và Back không làm sai ý người dùng
status: done
---

# Story 7.9: Hủy và Back không làm sai ý người dùng

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want nút Hủy, phím Esc và nút Back dừng đúng thao tác đang chờ, So that không có gì được lưu trữ, tạo hoặc sửa sau khi tôi đã hủy.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-25 with one slice (A cancel and close behaviour of dialogs and forms, MEDIUM, Lead).
- dependencies: Story 7.8, recorded done or provisionally done on the same chain. In behaviour only Story 7.1 is needed; the order avoids two Stories editing NotesView.vue at once.
- prerequisites: Story 7.1 captured Done date, Story 2.6 archive and Story 1.6 conflict dialogs, on develop 1e7027b1. Owner decision 6 of the audit (2026-12-24).
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 findings X7-01, X3-02, CH-03, Y7-01, X7-06, X7-07, X3-08, X3-11, X2-02, X2-04 and CH-07. A shared dialog component (AR-17), event dialogs (Stories 7.11 and 7.16) and backend changes are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** người dùng đã xác nhận lưu trữ, tạo hoặc đổi challenge và client còn đang kiểm tra trước khi ghi **When** người dùng bấm Hủy hoặc rời màn hình **Then** client không gửi yêu cầu ghi nào.
- AC-2: **Given** yêu cầu ghi đã được gửi **When** người dùng cố đóng dialog **Then** dialog ở lại cho đến khi có kết quả, và kết quả luôn thuộc đúng thao tác đã mở nó.
- AC-3: **Given** một dialog đang mở trên điện thoại **When** người dùng bấm Back của hệ thống một hoặc nhiều lần **Then** trạng thái dialog và màn hình luôn khớp, và dialog mở lại được.
- AC-4: **Given** challenge đã bị thiết bị khác thay đổi sau khi dialog lưu trữ mở **When** người dùng xác nhận lưu trữ **Then** client báo xung đột và không lưu trữ bằng phiên bản mới hơn.
- AC-5: **Given** form sửa challenge đang có thay đổi **When** người dùng chuyển sang challenge khác bằng Back hoặc đường dẫn **Then** nội dung đang sửa không bao giờ được lưu vào challenge khác.
- AC-6: **Given** yêu cầu lưu trữ mất phản hồi **When** người dùng thử lại **Then** client gửi lại đúng yêu cầu cũ và báo thành công nếu server đã thực hiện.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2, AC-4, AC-6]: In ChallengeArchiveDialog fix the challenge ID and base version when the dialog opens. Check after the preflight that the dialog is still open for that attempt before sending. Refuse to close while the request is in flight. Keep the command and its ID after an unknown outcome and send them unchanged on retry.
- [ ] T-2 [AC-3]: In the four native dialogs handle the native close event. When the browser closes one that may close, tell the parent; when a request is in flight, open it again. The handler may run twice without harm and never closes during an IME composition.
- [ ] T-3 [AC-1, AC-5]: In ChallengesView build the create payload before the preflight, and stop after it when the form was cancelled or left. Bind an edit to the challenge ID it started with and send that ID. When the route names another challenge, leave the edit form.
- [ ] T-4 [AC-2]: In TodayView write the busy state and error of a Done conflict only when the dialog is still open for the same challenge and date. Do not let CompletionConflictDialog be cancelled while it is busy, and do the same for the note delete dialog in NotesView.
- [ ] T-5 [AC-2]: In ChallengeTargetEditor.send, tell the caller when the send was refused because the editor is gone, and never leave the button waiting.
- [ ] T-6 [AC-3]: In AppShell do not run the search shortcut while a dialog with role alertdialog is open.
- [ ] T-7 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6]: Write the regression tests first and see them fail on the old code. Use a deferred preflight for every cancel case.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (an archive cannot be undone and must not run after a cancel).
- invariant: After a cancel that the view accepted, no write of that action is sent.
- invariant: An archive is never sent with a version newer than the one the owner saw in the dialog.
- invariant: An edit is sent only to the challenge it was started for.
- invariant: A command with an unknown outcome is repeated unchanged.
- boundary: The confirmation texts, the choice rules of the conflict dialogs and the API stay as they are.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-79-hủy-và-back-không-làm-sai-ý-người-dùng
- product: docs/product/prd.md#fr-004
- product: docs/product/prd.md#fr-013
- product: docs/product/prd.md#fr-043
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- ux: docs/ux/ux-spec.md#84-challenge-biểu-mẫu-và-hành-động-có-hậu-quả
- ux: docs/ux/ux-spec.md#pf-07-sửa-lịch-sử-mục-tiêu-và-lưu-trữ-challenge
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-9/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-9/A-verification-attempt-4.json (sha256:42ff8811d9ddcb4b5ab5b54bbd82c32c6c3e505764f49d17a11effe451a64661)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-9/A-verification-attempt-4.json (sha256:42ff8811d9ddcb4b5ab5b54bbd82c32c6c3e505764f49d17a11effe451a64661)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-9/A-verification-attempt-4.json (sha256:42ff8811d9ddcb4b5ab5b54bbd82c32c6c3e505764f49d17a11effe451a64661)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-9/A-verification-attempt-4.json (sha256:42ff8811d9ddcb4b5ab5b54bbd82c32c6c3e505764f49d17a11effe451a64661)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-5: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-9/A-verification-attempt-4.json (sha256:42ff8811d9ddcb4b5ab5b54bbd82c32c6c3e505764f49d17a11effe451a64661)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-6: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-9/A-verification-attempt-4.json (sha256:42ff8811d9ddcb4b5ab5b54bbd82c32c6c3e505764f49d17a11effe451a64661)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** người dùng đã xác nhận lưu trữ, tạo hoặc đổi challenge và client còn đang kiểm tra trước khi ghi **When** người dùng bấm Hủy hoặc rời màn hình **Then** client không gửi yêu cầu ghi nào.
- Evidenced behavior: **Given** yêu cầu ghi đã được gửi **When** người dùng cố đóng dialog **Then** dialog ở lại cho đến khi có kết quả, và kết quả luôn thuộc đúng thao tác đã mở nó.
- Evidenced behavior: **Given** một dialog đang mở trên điện thoại **When** người dùng bấm Back của hệ thống một hoặc nhiều lần **Then** trạng thái dialog và màn hình luôn khớp, và dialog mở lại được.
- Evidenced behavior: **Given** challenge đã bị thiết bị khác thay đổi sau khi dialog lưu trữ mở **When** người dùng xác nhận lưu trữ **Then** client báo xung đột và không lưu trữ bằng phiên bản mới hơn.
- Evidenced behavior: **Given** form sửa challenge đang có thay đổi **When** người dùng chuyển sang challenge khác bằng Back hoặc đường dẫn **Then** nội dung đang sửa không bao giờ được lưu vào challenge khác.
- Evidenced behavior: **Given** yêu cầu lưu trữ mất phản hồi **When** người dùng thử lại **Then** client gửi lại đúng yêu cầu cũ và báo thành công nếu server đã thực hiện.

### File List

- frontend/src/components/AppShell.vue
- frontend/src/components/ChallengeArchiveDialog.vue
- frontend/src/components/ChallengeTargetEditor.vue
- frontend/src/components/ChallengeWeekHistory.vue
- frontend/src/components/CompletionConflictDialog.vue
- frontend/src/components/ContentConflictDialog.vue
- frontend/src/components/NoteConflictDialog.vue
- frontend/src/components/__tests__/AppShell.spec.ts
- frontend/src/components/__tests__/ChallengeArchiveDialog.spec.ts
- frontend/src/components/__tests__/ChallengeTargetEditor.spec.ts
- frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts
- frontend/src/components/__tests__/CompletionConflictDialog.spec.ts
- frontend/src/components/__tests__/ContentConflictDialog.spec.ts
- frontend/src/components/__tests__/NoteConflictDialog.spec.ts
- frontend/src/views/ChallengesView.vue
- frontend/src/views/NotesView.vue
- frontend/src/views/TodayView.vue
- frontend/src/views/__tests__/challenges.spec.ts
- frontend/src/views/__tests__/notes.spec.ts
- frontend/src/views/__tests__/today.spec.ts
- tests/e2e/challenge-archive.spec.ts
- tests/e2e/challenges.spec.ts
- tests/e2e/content-conflict.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

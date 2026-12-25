---
story_id: "7.6"
title: Lưu lại bản nháp bị từ chối
status: done
---

# Story 7.6: Lưu lại bản nháp bị từ chối

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want lần lưu bị từ chối được gửi lại khi có thể, và có cách xử lý khi cuốn vở không còn, So that ghi chú không nằm mãi ở trạng thái lỗi.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-24 with one slice (A retry of refused saves, HIGH, Lead).
- dependencies: Story 7.5, recorded done or provisionally done on the same chain.
- prerequisites: Story 7.4 rows for drafts whose notebook is gone, Story 7.5 session recovery and Story 6.4 write fence. Owner decisions 2 and 3 of the audit (2026-12-24); decision 3 extends decision F-3 of Story 4.3.
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 findings NT-05, NT-12, Y5-02, Y3-02 and Y3-03. A lost answer of the delete itself (NT-13), sync start-up (Story 7.7), journal saves and backend changes are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** lần lưu bị từ chối vì ứng dụng đang ẩn hoặc vì một lần đồng bộ hỏng **When** ứng dụng đồng bộ lại được **Then** thay đổi được gửi đúng một lần mà người dùng không phải gõ thêm.
- AC-2: **Given** ghi chú đang hiện lỗi lưu có thể thử lại **When** người dùng bấm Thử lại **Then** client gửi lại đúng yêu cầu chưa rõ kết quả, hoặc lưu nội dung mới nhất nếu chưa có yêu cầu nào.
- AC-3: **Given** ghi chú mới thuộc một cuốn vở đã bị xóa **When** server từ chối tạo **Then** client báo bằng tiếng Việt, không tự gửi lại, và cho lưu vào vở mặc định khi người dùng bấm nút.
- AC-4: **Given** lần lưu bị khóa ghi từ chối rồi việc khôi phục thất bại nhanh **When** client đọc thấy tài khoản đã mở ghi trong cùng chu kỳ dữ liệu **Then** yêu cầu cũ được gửi lại đúng một lần.
- AC-5: **Given** một lần lưu mất phản hồi, hoặc phản hồi về trong lúc phiên đang được kiểm tra **When** người dùng xóa hoặc sửa tiếp ghi chú **Then** client dùng phiên bản server đã xác nhận, không báo sai là đã thay đổi ở nơi khác và không khóa ghi chú.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1]: In AppShell remember that syncStatus became paused or error and call noteDrafts.flushAll once when it is synced again. The status passes through syncing, so a watcher for a direct change from paused to synced never fires. Keep the online and write-state trigger.
- [ ] T-2 [AC-2]: Add a "Thử lại" button to the save error of NoteEditor for a blocked draft and for a network or server error. It flushes the draft. Do not show it for a conflict, a validation error, a remote-deleted or a quarantined draft.
- [ ] T-3 [AC-3]: For a create answered with 404 drop the command, set an own error kind with the message "Cuốn vở của ghi chú này đã bị xóa." and send no further create on edits, flushes or flushAll. Offer the button "Lưu vào vở mặc định", which sets the notebook to the default one and saves with a new command ID. List such a draft in the default notebook when its own notebook is gone, and refuse to delete a notebook that holds new notes this device has not saved yet, with a message that names the reason.
- [ ] T-4 [AC-4]: Treat a save answered with 423 or write_fence_active as a held draft through holdForFence, keep its command, and resume held drafts on the first successful reconcile that finds the account open in the same data epoch, also when this client never saw the lock.
- [ ] T-5 [AC-5]: In performDelete send a pending save with an unknown outcome once more before the versions are read. If its outcome is still unknown, refuse the delete with a message that says so. In recordMutationAck accept an answer while the session is loading when the owner is set and the generation is the one of the request.
- [ ] T-6 [AC-1, AC-2, AC-3, AC-4, AC-5]: Write the regression tests first and see them fail on the old code. Run the session check case with the real sync store and a fake fetch, because the existing D-2 test replaces the part that fails. Add an e2e that hides the page before the autosave and shows it again.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH (automatic resend of saves and a delete that depends on an unknown save).
- invariant: Each recovery event sends at most one request per draft; there is no timer that repeats a refused save.
- invariant: A command with an unknown outcome is repeated unchanged; a new command ID is used only after a final refusal.
- invariant: A new note goes to another notebook only when the owner presses the button.
- invariant: A delete never uses a version older than the last save the server accepted from this device, and never hides a real remote change.
- boundary: Nothing is sent while a restore is running, after a data epoch change, or for a quarantined or remote-deleted draft.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-76-lưu-lại-bản-nháp-bị-từ-chối
- product: docs/product/prd.md#fr-002
- product: docs/product/prd.md#fr-003
- product: docs/product/prd.md#fr-005
- product: docs/product/prd.md#nfr-005
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-7--per-note-in-session-draft-state-machine-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-8--revision-polling-and-refetch-adopted
- ux: docs/ux/ux-spec.md#81-tự-lưu-và-bản-đang-nhập
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-6/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-6/A-verification.json (sha256:43acba3415592336a93f8be9709a1d498fe5bda06382d64bdaee340c40b070b5)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-6/A-verification.json (sha256:43acba3415592336a93f8be9709a1d498fe5bda06382d64bdaee340c40b070b5)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-6/A-verification.json (sha256:43acba3415592336a93f8be9709a1d498fe5bda06382d64bdaee340c40b070b5)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-6/A-verification.json (sha256:43acba3415592336a93f8be9709a1d498fe5bda06382d64bdaee340c40b070b5)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-5: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-6/A-verification.json (sha256:43acba3415592336a93f8be9709a1d498fe5bda06382d64bdaee340c40b070b5)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** lần lưu bị từ chối vì ứng dụng đang ẩn hoặc vì một lần đồng bộ hỏng **When** ứng dụng đồng bộ lại được **Then** thay đổi được gửi đúng một lần mà người dùng không phải gõ thêm.
- Evidenced behavior: **Given** ghi chú đang hiện lỗi lưu có thể thử lại **When** người dùng bấm Thử lại **Then** client gửi lại đúng yêu cầu chưa rõ kết quả, hoặc lưu nội dung mới nhất nếu chưa có yêu cầu nào.
- Evidenced behavior: **Given** ghi chú mới thuộc một cuốn vở đã bị xóa **When** server từ chối tạo **Then** client báo bằng tiếng Việt, không tự gửi lại, và cho lưu vào vở mặc định khi người dùng bấm nút.
- Evidenced behavior: **Given** lần lưu bị khóa ghi từ chối rồi việc khôi phục thất bại nhanh **When** client đọc thấy tài khoản đã mở ghi trong cùng chu kỳ dữ liệu **Then** yêu cầu cũ được gửi lại đúng một lần.
- Evidenced behavior: **Given** một lần lưu mất phản hồi, hoặc phản hồi về trong lúc phiên đang được kiểm tra **When** người dùng xóa hoặc sửa tiếp ghi chú **Then** client dùng phiên bản server đã xác nhận, không báo sai là đã thay đổi ở nơi khác và không khóa g

### File List

- frontend/src/components/AppShell.vue
- frontend/src/components/NoteEditor.vue
- frontend/src/components/__tests__/AppShell.spec.ts
- frontend/src/stores/__tests__/noteDrafts.spec.ts
- frontend/src/stores/__tests__/sync.spec.ts
- frontend/src/stores/noteDrafts.ts
- frontend/src/stores/sync.ts
- frontend/src/views/NotesView.vue
- frontend/src/views/__tests__/notes.spec.ts
- tests/e2e/note-autosave.spec.ts
- tests/e2e/note-move-delete.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

---
story_id: "7.8"
title: Thấy thay đổi của thiết bị khác mà không tải lại trang
status: done
---

# Story 7.8: Thấy thay đổi của thiết bị khác mà không tải lại trang

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want ghi chú, cuốn vở, sự kiện và challenge đã lưu trữ tự cập nhật khi thiết bị khác thay đổi, So that hai thiết bị luôn hiện cùng dữ liệu và tôi không gõ nhầm chỗ.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-25 with one slice (A sync refetch, note list races and the open note, HIGH, Lead).
- dependencies: Story 7.7, recorded done.
- prerequisites: Story 7.1 day convergence, Story 7.4 rules for drafts of moved and deleted notes and Story 7.7 sync start-up, on develop 1e7027b1.
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 findings NT-06, CA-02, AR-01, CH-05, AR-12, Y7-02, AR-09, X3-05, NT-10 and Y3-01, plus one hazard found while planning (typing continues in another note). Paging of the note list (AR-08), offline states (Story 7.12) and backend changes are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** hai thiết bị cùng mở ứng dụng **When** một thiết bị thay đổi ghi chú, cuốn vở, sự kiện hoặc lưu trữ challenge **Then** thiết bị kia hiện dữ liệu mới sau lần đồng bộ kế tiếp mà không cần tải lại trang.
- AC-2: **Given** dữ liệu tài khoản không đổi **When** client đồng bộ định kỳ **Then** client không tải lại lịch, sự kiện hay ghi chú.
- AC-3: **Given** việc tải lại ghi chú, cuốn vở hoặc sự kiện thất bại **When** lần đồng bộ sau thành công **Then** client tải lại phần còn thiếu, và lỗi đó không chặn thao tác ghi.
- AC-4: **Given** một thao tác của thiết bị này được xác nhận và server đã có thêm thay đổi của thiết bị khác **When** client nhận xác nhận **Then** client tải lại dữ liệu của cả hai thay đổi.
- AC-5: **Given** ghi chú đang mở không có thay đổi chưa lưu và vừa bị thiết bị khác xóa hoặc chuyển vở **When** danh sách mới về **Then** client báo ghi chú không còn ở đây và không tự mở ghi chú khác, nên chữ gõ tiếp không vào ghi chú khác.
- AC-6: **Given** một danh sách ghi chú đang tải khi người dùng tạo, chuyển hoặc xóa ghi chú **When** phản hồi cũ về sau **Then** danh sách và số ghi chú của vở vẫn đúng với thao tác vừa xong.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-3]: In sync.ts, on a higher revision in the same data epoch, invalidate notebooks, notes, events and archived-challenges outside the blocking group of challenges and challenge-journal. Remember that these lists are still owed when a refetch fails and read only the failed active ones again after a later successful reconcile. A failure here never sets the sync error and never refuses a write.
- [ ] T-2 [AC-1]: For challenges and challenge-journal, mark every query stale and refetch only the active ones, so an unmounted view reads fresh data when it opens and no inactive query can fail the reconcile.
- [ ] T-3 [AC-2]: Remove the three watchers on the account revision in TodayEvents, CalendarMonthGrid and CalendarView in the same change as T-1. Move the three component tests that pin them to sync.spec.ts.
- [ ] T-4 [AC-4]: In recordMutationAck, when the acknowledged revision is more than one above the last known one in the same data epoch, refresh the lists of T-1 too. An acknowledgement without a gap does not refetch notes.
- [ ] T-5 [AC-5]: In NotesView, when a loaded list no longer holds the open clean note, clear the open note instead of falling back to the first one, show a notice that it was moved or deleted on another device, and move the focus from the editor to the note list. Do the same when the open notebook is gone. A delete or move by this device keeps its present neighbour rule, and a first load still opens the newest note.
- [ ] T-6 [AC-6]: In noteDrafts.ts, after a create, move or delete changes a cached list, send a list request that is still running again, also when that list had no data yet. Move the cache and note count update of an acknowledged create from NotesView into the store and invalidate notebooks there, so it also happens when Notes is not mounted.
- [ ] T-7 [AC-1, AC-5]: Write the regression tests first and see them fail on the old code. Replace the reload calls in note-conflict.spec.ts with waiting for the poll, and make responsive.spec.ts wait for its content and use a complete account context before it measures.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH (the refetch rule of every feature, and which note receives the next key press).
- invariant: Text typed after a remote delete or move never reaches a note that the owner did not open.
- invariant: A draft with unsaved work keeps the rules of Story 7.4 when lists refresh more often.
- invariant: A failed refetch of notes, notebooks, events or archived challenges never blocks a write.
- invariant: An unchanged account causes no list request, and an acknowledgement without a gap causes no notes request.
- boundary: No change to the poll interval, the backoff, the epoch reset or the write preflight.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-78-thấy-thay-đổi-của-thiết-bị-khác-mà-không-tải-lại-trang
- product: docs/product/prd.md#fr-002
- product: docs/product/prd.md#fr-004
- product: docs/product/prd.md#nfr-006
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-7--per-note-in-session-draft-state-machine-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-8--revision-polling-and-refetch-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-14--client-navigation-and-private-cache-lifecycle-proposed
- ux: docs/ux/ux-spec.md#85-cập-nhật-liên-màn-hình
- ux: docs/ux/ux-spec.md#pf-09-tiếp-tục-trên-thiết-bị-khác-và-xử-lý-xung-đột
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-8/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-8/A-verification-attempt-3.json (sha256:a1cfc7dfe7c4448322e0d566a5cb8a7f5e3c909bf3e29feb915ce8565ef6ef60)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-8/A-verification-attempt-3.json (sha256:a1cfc7dfe7c4448322e0d566a5cb8a7f5e3c909bf3e29feb915ce8565ef6ef60)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-8/A-verification-attempt-3.json (sha256:a1cfc7dfe7c4448322e0d566a5cb8a7f5e3c909bf3e29feb915ce8565ef6ef60)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-8/A-verification-attempt-3.json (sha256:a1cfc7dfe7c4448322e0d566a5cb8a7f5e3c909bf3e29feb915ce8565ef6ef60)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-5: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-8/A-verification-attempt-3.json (sha256:a1cfc7dfe7c4448322e0d566a5cb8a7f5e3c909bf3e29feb915ce8565ef6ef60)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-6: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-8/A-verification-attempt-3.json (sha256:a1cfc7dfe7c4448322e0d566a5cb8a7f5e3c909bf3e29feb915ce8565ef6ef60)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** hai thiết bị cùng mở ứng dụng **When** một thiết bị thay đổi ghi chú, cuốn vở, sự kiện hoặc lưu trữ challenge **Then** thiết bị kia hiện dữ liệu mới sau lần đồng bộ kế tiếp mà không cần tải lại trang.
- Evidenced behavior: **Given** dữ liệu tài khoản không đổi **When** client đồng bộ định kỳ **Then** client không tải lại lịch, sự kiện hay ghi chú.
- Evidenced behavior: **Given** việc tải lại ghi chú, cuốn vở hoặc sự kiện thất bại **When** lần đồng bộ sau thành công **Then** client tải lại phần còn thiếu, và lỗi đó không chặn thao tác ghi.
- Evidenced behavior: **Given** một thao tác của thiết bị này được xác nhận và server đã có thêm thay đổi của thiết bị khác **When** client nhận xác nhận **Then** client tải lại dữ liệu của cả hai thay đổi.
- Evidenced behavior: **Given** ghi chú đang mở không có thay đổi chưa lưu và vừa bị thiết bị khác xóa hoặc chuyển vở **When** danh sách mới về **Then** client báo ghi chú không còn ở đây và không tự mở ghi chú khác, nên chữ gõ tiếp không vào ghi chú khác.
- Evidenced behavior: **Given** một danh sách ghi chú đang tải khi người dùng tạo, chuyển hoặc xóa ghi chú **When** phản hồi cũ về sau **Then** danh sách và số ghi chú của vở vẫn đúng với thao tác vừa xong.

### File List

- frontend/src/components/CalendarMonthGrid.vue
- frontend/src/components/TodayEvents.vue
- frontend/src/components/__tests__/CalendarMonthGrid.spec.ts
- frontend/src/components/__tests__/TodayEvents.spec.ts
- frontend/src/stores/__tests__/noteDrafts.spec.ts
- frontend/src/stores/__tests__/sync.spec.ts
- frontend/src/stores/noteDrafts.ts
- frontend/src/stores/sync.ts
- frontend/src/views/CalendarView.vue
- frontend/src/views/NotesView.vue
- frontend/src/views/__tests__/calendar.spec.ts
- frontend/src/views/__tests__/notes.spec.ts
- frontend/src/views/__tests__/today.spec.ts
- tests/e2e/calendar-done.spec.ts
- tests/e2e/cross-device-sync.spec.ts
- tests/e2e/note-conflict.spec.ts
- tests/e2e/responsive.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

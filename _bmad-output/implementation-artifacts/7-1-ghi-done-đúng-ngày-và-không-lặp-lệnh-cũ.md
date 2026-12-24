---
story_id: "7.1"
title: Ghi Done đúng ngày và không lặp lệnh cũ
status: done
---

# Story 7.1: Ghi Done đúng ngày và không lặp lệnh cũ

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want Done được ghi đúng ngày đang hiển thị, kể cả khi trang mở qua nửa đêm hoặc thiết bị khác vừa đổi dữ liệu, So that lịch sử và streak không sai mà tôi không biết.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-24 with one slice (A the day change, command identity, query parameters and acknowledgement order, HIGH, Lead).
- dependencies: Story 6.4, recorded done. Stories 7.1, 7.2 and 7.3 do not need each other; the chain runs them in that order because they share view specs.
- prerequisites: Story 1.4 sync coordinator, Story 2.2 Today, Story 2.4 week history, Story 2.6 completion conflicts, Story 5.3 calendar Done and Story 6.4 epoch reset, all done on develop cd36f481.
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 findings PR-01, PR-02, CA-01, CH-04, X2-01, Y5-01 and X7-08. Notes convergence, event polling (AR-01, CA-02), archive and dialog defects, notebook command replay (NT-14) and backend changes are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** trang Hôm nay đang mở và ngày tài khoản đổi trong khi revision không đổi **When** client đọc lại account context **Then** danh sách challenge được tải lại cho ngày mới và Done ghi vào ngày mới.
- AC-2: **Given** người dùng bấm Done khi trang còn dữ liệu của ngày cũ **When** kiểm tra trước khi ghi cho biết ngày đã đổi **Then** client không gửi Done nào cho ngày cũ và báo rõ đã sang ngày mới.
- AC-3: **Given** Done đã lưu rồi bị thiết bị khác bỏ, hoặc một thay đổi bị khóa ghi từ chối trước khi gửi **When** người dùng Done hoặc thử lại **Then** client dùng command ID mới nếu nội dung lệnh khác, và chỉ dùng lại ID cũ khi thử lại đúng lệnh chưa rõ kết quả.
- AC-4: **Given** lịch, lịch sử tuần, nhật ký hoặc danh sách sự kiện đã xem nhiều ngày **When** dữ liệu được tải lại khi đang xem ngày khác **Then** mỗi ngày, tuần và tháng luôn hiện đúng dữ liệu của chính nó.
- AC-5: **Given** thao tác đã có kết quả cuối ở server **When** danh sách mới về hoặc phản hồi của chu kỳ dữ liệu cũ đến muộn **Then** UI không giữ lỗi, cảnh báo xung đột hay nhãn đã lưu trái với trạng thái đang hiển thị.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2]: In the sync coordinator, compare the account_date of the stored account context with the new one before the context is replaced and let a changed date require the same convergence as a higher revision, including its retry after a failed refetch. In TodayView, after the write preflight, read the row again from the query cache and send nothing when the clicked day differs from the account day or from that row; show "Đã sang ngày mới nên Done chưa được ghi. Hãy kiểm tra danh sách rồi bấm lại." and keep no command ID for it.
- [ ] T-2 [AC-3, AC-5]: In TodayView, store the local date and base version with each command and reuse its ID only when the row state is failed and data epoch, local date and base version are all equal. Clear a failed state once its row is Done. After a day change, a failed Done of the old day is shown as "Chưa xác nhận được Done của ngày <ngày cũ>. Mở chi tiết challenge để kiểm tra." beside the normal Done button of the new day, never with a retry button that would write the new day.
- [ ] T-3 [AC-3, AC-5]: In ChallengeWeekHistory, a change the write fence refuses before sending gets a new command ID unless it is a retry of a failed command, and the not-applied text is shown only while the conflict store holds a conflict for that day.
- [ ] T-4 [AC-4]: Take the query parameters from queryKey, not from the current selection, in the completions queries of CalendarView and CalendarMonthGrid, the week query of ChallengeWeekHistory, the journal query of ChallengeJournalEditor and the three event queries of CalendarView, CalendarMonthGrid and TodayEvents.
- [ ] T-5 [AC-5]: For Done in TodayView and ChallengeWeekHistory and for notebook create, rename and delete in NotesView, call recordMutationAck before any cache write and stop when it returns false: write no cache, change no selection, show no saved state and leave nothing in a saving state. When the session is unchanged, show "Dữ liệu tài khoản vừa được thay thế nên kết quả của thao tác này không còn áp dụng. Hãy kiểm tra dữ liệu mới rồi thử lại." A late refusal of an old data epoch records no conflict and writes no cache either.
- [ ] T-6 [AC-1, AC-2, AC-3, AC-4, AC-5]: Write the regression test of each defect first and see it fail on the old code, then fix it. Add e2e for a page kept open across the day change, for Done again after another device undid it, and for the calendar day list after a refetch while another day is shown.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH (which day a Done is written to, command idempotency and late responses in the shared sync coordinator: time, concurrency and idempotency invariants).
- invariant: Done from Today is only ever sent for the account day the row shows at the moment of sending; a click that crosses the day change sends nothing.
- invariant: One command ID belongs to one payload (challenge, local date, desired state, base version, data epoch); an unknown outcome is still retried with the identical command.
- invariant: A cached query answer always belongs to the parameters in its own key.
- invariant: A refused or old-epoch acknowledgement never changes a cache, a selection or a saved label.
- boundary: No API, contract, backend or schema change. The week history keeps the day the user selected when the account day changes, so a journal being typed is never moved to another day.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-71-ghi-done-đúng-ngày-và-không-lặp-lệnh-cũ
- product: docs/product/prd.md#fr-006
- product: docs/product/prd.md#fr-009
- product: docs/product/prd.md#fr-037
- product: docs/product/prd.md#nfr-003
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-8--revision-polling-and-refetch-adopted
- ux: docs/ux/ux-spec.md#84-challenge-biểu-mẫu-và-hành-động-có-hậu-quả
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-1/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-1/A-verification-attempt-2.json (sha256:2c866c30b85be74bf5918de0d0e5340e53bf41dcfda1d8f4f16eb0685e4b5ed3)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-1/A-verification-attempt-2.json (sha256:2c866c30b85be74bf5918de0d0e5340e53bf41dcfda1d8f4f16eb0685e4b5ed3)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-1/A-verification-attempt-2.json (sha256:2c866c30b85be74bf5918de0d0e5340e53bf41dcfda1d8f4f16eb0685e4b5ed3)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-1/A-verification-attempt-2.json (sha256:2c866c30b85be74bf5918de0d0e5340e53bf41dcfda1d8f4f16eb0685e4b5ed3)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-5: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-1/A-verification-attempt-2.json (sha256:2c866c30b85be74bf5918de0d0e5340e53bf41dcfda1d8f4f16eb0685e4b5ed3)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** trang Hôm nay đang mở và ngày tài khoản đổi trong khi revision không đổi **When** client đọc lại account context **Then** danh sách challenge được tải lại cho ngày mới và Done ghi vào ngày mới.
- Evidenced behavior: **Given** người dùng bấm Done khi trang còn dữ liệu của ngày cũ **When** kiểm tra trước khi ghi cho biết ngày đã đổi **Then** client không gửi Done nào cho ngày cũ và báo rõ đã sang ngày mới.
- Evidenced behavior: **Given** Done đã lưu rồi bị thiết bị khác bỏ, hoặc một thay đổi bị khóa ghi từ chối trước khi gửi **When** người dùng Done hoặc thử lại **Then** client dùng command ID mới nếu nội dung lệnh khác, và chỉ dùng lại ID cũ khi thử lại đúng lệnh
- Evidenced behavior: **Given** lịch, lịch sử tuần, nhật ký hoặc danh sách sự kiện đã xem nhiều ngày **When** dữ liệu được tải lại khi đang xem ngày khác **Then** mỗi ngày, tuần và tháng luôn hiện đúng dữ liệu của chính nó.
- Evidenced behavior: **Given** thao tác đã có kết quả cuối ở server **When** danh sách mới về hoặc phản hồi của chu kỳ dữ liệu cũ đến muộn **Then** UI không giữ lỗi, cảnh báo xung đột hay nhãn đã lưu trái với trạng thái đang hiển thị.

### File List

- frontend/src/components/CalendarMonthGrid.vue
- frontend/src/components/ChallengeJournalEditor.vue
- frontend/src/components/ChallengeWeekHistory.vue
- frontend/src/components/TodayEvents.vue
- frontend/src/components/__tests__/CalendarMonthGrid.spec.ts
- frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts
- frontend/src/components/__tests__/TodayEvents.spec.ts
- frontend/src/stores/__tests__/sync.spec.ts
- frontend/src/stores/sync.ts
- frontend/src/views/CalendarView.vue
- frontend/src/views/NotesView.vue
- frontend/src/views/TodayView.vue
- frontend/src/views/__tests__/calendar.spec.ts
- frontend/src/views/__tests__/journal.spec.ts
- frontend/src/views/__tests__/notes.spec.ts
- frontend/src/views/__tests__/today.spec.ts
- tests/e2e/calendar-done.spec.ts
- tests/e2e/done-conflict.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

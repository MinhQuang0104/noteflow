---
story_id: "8.2"
title: Hôm nay với dải ngày liền mạch
status: ready-for-dev
---

# Story 8.2: Hôm nay với dải ngày liền mạch

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want thấy cả tuần của mỗi challenge thành dải liền và Done ngay trên đó, So that tôi biết hôm nay còn gì và muốn giữ chuỗi.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2027-01-01 with one slice (A, MEDIUM, Lead).
- dependencies: Story 8.1, in the same night chain.
- prerequisites: docs/ux/redesign/README.md with its pictures in docs/ux/redesign/screens.
- api: no new or changed endpoint, field or problem code.
- scope: The week history of the challenge page is Story 8.4. No new endpoint: the week comes from the completions range and the streak from the progress summary.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** có challenge đang theo dõi **When** mở Hôm nay **Then** mỗi challenge là một hàng có bảy ngày của tuần, các ngày Done liền nhau nối thành một dải, kèm số ngày trên mục tiêu và số ngày còn lại.
- AC-2: **Given** challenge chưa Done hôm nay **When** người dùng bấm vòng tròn hôm nay **Then** một lần bấm là đủ, dải chỉ kéo tới hôm nay sau khi server xác nhận, và bấm lặp không bỏ Done.
- AC-3: **Given** vừa Done xong **When** người dùng bấm Hoàn tác trong dải báo **Then** Done của đúng ngày đó được bỏ, nhật ký được giữ, và nếu kết quả chưa rõ thì ứng dụng nói như vậy.
- AC-4: **Given** lưu hỏng, chưa rõ kết quả, xung đột, khóa ghi hoặc vừa sang ngày mới **When** người dùng nhìn hàng đó **Then** hàng nói rõ tình trạng với câu chữ như trước và có đúng nút để xử lý.
- AC-5: **Given** không tải được các ngày trước trong tuần hoặc chuỗi hiện tại **When** mở Hôm nay **Then** danh sách và Done vẫn dùng được, phần thiếu được báo và cho thử lại.
- AC-6: **Given** cùng một challenge **When** xem ở Hôm nay, Challenge, Lịch hoặc thiết bị khác **Then** nó luôn có cùng màu, và tám challenge tạo liền nhau không trùng màu.
- AC-7: **Given** thiết bị bật giảm chuyển động **When** người dùng thao tác ở các màn hình này **Then** không có chuyển động nào chạy và kết quả cuối vẫn như nhau.
- AC-8: **Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-5, AC-6]: Add a composable useSideRead for reads that only add something to a screen: the week on Today and in the challenge list, the streaks, the twelve weeks and the lists that only give colours. The sync store reads every active query under the key challenges again after each change and reports a sync error for the whole application when one fails, and after a restore every active owner query that fails keeps the write lock. So useSideRead holds no active observer: it reads with the existing query key and function, follows the cache, and reads again when the entry was invalidated, reset or removed. The sync store also cancels a running read that nobody observes; a cancelled read is no failure and is simply read again. A real failure is returned to its own place with a retry. Test each of these, with the sync status and the write lock unchanged.
- [ ] T-2 [AC-6]: Add a composable useChallengeColours with the palette and the rule of section 3: the rank by created_at and id over the active and the archived list, with the query keys that exist, and the neutral colour while a list is missing. It reads a list that the screen does not read itself through useSideRead; ChallengesView reads the archived list only on demand today. Test the order, equal times, an archived challenge, more than eight challenges and the contrast of deep on from, to and panel.
- [ ] T-3 [AC-1, AC-7]: Add one component WeekRibbon that draws seven days as runs of Done days with the states done, open, today, future and before the start date, and the motion of section 6. Story 8.4 reuses it. A day that is only shown has a text for screen readers.
- [ ] T-4 [AC-1, AC-4, AC-5]: Redraw TodayView.vue as section 5.1. Read the week once with getCompletionsInRange and completionRangeQueryKey through useSideRead; the state of today comes only from the challenge list. Read the streaks with the key and function of ChallengeProgressSummary through useSideRead, for at most the first twelve challenges, and leave the line out while it is missing. Keep the row states, submitDay, the unknown request store, the conflict dialog and the day change as they are.
- [ ] T-5 [AC-2]: The circle of today is the Done button with the test id challenge-done-button. While the request runs it says so; the run grows after the acknowledgement. After Done the button is not active.
- [ ] T-6 [AC-3]: Show the short notice with Hoàn tác after an acknowledged Done. It calls changeToday with is_done false and the version of the acknowledged Done. Until now that path only repeated an undo lost in the week history, so correct the comment of unknownMessage; the texts for a failed, refused, conflicting or unknown undo exist and are told in the row. The notice goes away by itself after eight seconds, not while it has the focus or the pointer, and at once when the account day or the data epoch changes. An undo that meets a new day in the preflight says “Đã sang ngày mới nên Done chưa được bỏ. Mở challenge để sửa ngày đó.” and not the text for a Done.
- [ ] T-7 [AC-1]: Redraw TodayEvents.vue as the sheet of section 5.1 and CompletionConflictDialog.vue as section 5.6.
- [ ] T-8 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8]: Show every state of this Story that has no picture as the table in section 5.7 of docs/ux/redesign/README.md says, with the text it has now.
- [ ] T-9 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8]: Keep every data-testid, id, role, accessible name, error text, API call and route parameter that docs/ux/redesign/README.md does not name as changed. An existing test may change only the selector, text or layout value that this Story redraws; no assertion about behaviour is removed or made weaker, and the test of a removed element moves to the element that replaces it. Delete no file.
- [ ] T-10 [AC-8]: Add the screens of this Story to tests/e2e/design-screens.spec.ts, run it alone with local.ps1 e2e -Spec design-screens.spec.ts, open every new picture and the matching picture of docs/ux/redesign/screens with the Read tool, and fix what differs in hierarchy, spacing, elevation, corners, cut or overlapping text. Record in the Plan text which pictures were compared and which differences stay and why.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (a redraw of screens that hold drafts, retries and conflicts).
- invariant: Every product rule, API call, draft, unknown request, conflict flow, write lock and route stays as it is; only form and layout change.
- invariant: Nothing is shown as saved or Done before the server has answered.
- invariant: No status is told by colour alone, and the focus stays visible.
- invariant: Today is the account date of the server, never the date of the device.
- boundary: The week history of the challenge page is Story 8.4. No new endpoint: the week comes from the completions range and the streak from the progress summary.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-82-hôm-nay-với-dải-ngày-liền-mạch
- product: docs/product/prd.md#fr-009
- product: docs/product/prd.md#fr-037
- product: docs/product/prd.md#fr-038
- ux: docs/ux/redesign/README.md#51-hôm-nay
- ux: docs/ux/redesign/README.md#3-màu-của-challenge
- ux: docs/ux/redesign/README.md#6-chuyển-động
<!-- v4:references:end -->

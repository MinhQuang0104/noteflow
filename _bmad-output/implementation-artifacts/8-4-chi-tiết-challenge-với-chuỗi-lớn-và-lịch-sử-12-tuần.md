---
story_id: "8.4"
title: Chi tiết challenge với chuỗi lớn và lịch sử 12 tuần
status: ready-for-dev
---

# Story 8.4: Chi tiết challenge với chuỗi lớn và lịch sử 12 tuần

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want chi tiết challenge nói ngay chuỗi của tôi và cho xem lại 12 tuần, So that tôi thấy công sức của mình và sửa được ngày ghi sai.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2027-01-01 with one slice (A, MEDIUM, Lead).
- dependencies: Story 8.3, in the same night chain.
- prerequisites: docs/ux/redesign/README.md with its pictures in docs/ux/redesign/screens.
- api: no new or changed endpoint, field or problem code.
- scope: No new endpoint. At most twelve week reads for one open challenge, shared with the week history through the cache.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** một challenge **When** mở chi tiết **Then** khung màu của nó hiện chuỗi hiện tại thật lớn kèm đơn vị tuần hoặc ngày, tiến độ tuần tách riêng, và kỷ lục đúng đơn vị.
- AC-2: **Given** tuần khởi động, mục tiêu chờ hoặc challenge đã lưu trữ **When** xem chi tiết **Then** các câu giải thích và nhãn kết thúc theo dõi vẫn đủ như trước.
- AC-3: **Given** người dùng chọn một ngày trong tuần **When** Done, bỏ Done, ghi bù hoặc viết nhật ký **Then** kết quả, lỗi, xung đột và trạng thái chưa rõ hiện đúng ngày đó như trước, và ngày không sửa được nói lý do.
- AC-4: **Given** challenge đã có lịch sử **When** xem 12 tuần gần nhất **Then** mỗi tuần là một cột có đúng các ngày Done và số ngày, tuần đạt mục tiêu theo kết quả của server được đánh dấu cả bằng hình lẫn chữ cho trình đọc màn hình, và chọn cột thì mở tuần đó.
- AC-5: **Given** một phần của 12 tuần chưa tải hoặc tải hỏng **When** xem chi tiết **Then** tuần đang xem vẫn dùng được, cột thiếu không bị vẽ thành tuần trống, và có cách thử lại.
- AC-6: **Given** mở challenge từ Hôm nay **When** màn hình chuyển **Then** khung chi tiết mở ra từ hàng vừa bấm và dùng được ngay, không phải chờ chuyển động.
- AC-7: **Given** thiết bị bật giảm chuyển động **When** người dùng thao tác ở các màn hình này **Then** không có chuyển động nào chạy và kết quả cuối vẫn như nhau.
- AC-8: **Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2]: ChallengeHero.vue is the coloured panel of section 5.2. It holds what stands in the detail block of ChallengesView.vue today: the name, the archived label, the description, the line with target and start date and the menu of Story 8.3, with the ids challenge-detail-name, -archived-label, -description, -target and -start-date. ChallengeProgressSummary.vue is drawn inside it, so a summary that is loading or failed never hides the name or the menu. Redraw the summary with the large number, its unit in words, the week progress, both records, the warm-up, the counting day and the final labels. All values come from the progress summary of the server.
- [ ] T-2 [AC-3]: Redraw ChallengeWeekHistory.vue with the interactive form of WeekRibbon, the week choice and the day sheet. Keep the undo question, the conflict dialog, the kept unknown request, the journal slot and all test ids.
- [ ] T-3 [AC-3]: Redraw ChallengeJournalEditor.vue inside the day sheet. Keep the explicit save, its states, the conflict flow and the drafts.
- [ ] T-4 [AC-4, AC-5]: Add ChallengeTwelveWeeks.vue. It reads the weeks with getChallengeWeekDays and the key that ChallengeWeekHistory uses; move weekQueryKey from that component to challengeWeekQuery.ts. So each week comes with its evaluation and is shared in the cache. Read it through useSideRead, never with an active observer of a shared key. It also reads a week again after the Done of that week changed. It starts after the shown week has loaded, reads at most three weeks at a time, goes from the week of the account date, or of the archive date, back to the start date and at most twelve weeks. A week that is not loaded is drawn as missing, never as empty. Hide the sheet when only one week exists.
- [ ] T-5 [AC-6]: Open the panel from the place of the row in Today with element.animate. The place is handed over in memory only; without it, or with reduced motion, the panel is simply there.
- [ ] T-6 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8]: Show every state of this Story that has no picture as the table in section 5.7 of docs/ux/redesign/README.md says, with the text it has now.
- [ ] T-7 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8]: Keep every data-testid, id, role, accessible name, error text, API call and route parameter that docs/ux/redesign/README.md does not name as changed. An existing test may change only the selector, text or layout value that this Story redraws; no assertion about behaviour is removed or made weaker, and the test of a removed element moves to the element that replaces it. Delete no file.
- [ ] T-8 [AC-8]: Add the screens of this Story to tests/e2e/design-screens.spec.ts, run it alone with local.ps1 e2e -Spec design-screens.spec.ts, open every new picture and the matching picture of docs/ux/redesign/screens with the Read tool, and fix what differs in hierarchy, spacing, elevation, corners, cut or overlapping text. Record in the Plan text which pictures were compared and which differences stay and why.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (a redraw of screens that hold drafts, retries and conflicts).
- invariant: Every product rule, API call, draft, unknown request, conflict flow, write lock and route stays as it is; only form and layout change.
- invariant: Nothing is shown as saved or Done before the server has answered.
- invariant: No status is told by colour alone, and the focus stays visible.
- invariant: Streak, record, week result and target come from the server; the client never derives them.
- invariant: A week that could not be read is never shown as a week without Done.
- boundary: No new endpoint. At most twelve week reads for one open challenge, shared with the week history through the cache.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-84-chi-tiết-challenge-với-chuỗi-lớn-và-lịch-sử-12-tuần
- product: docs/product/prd.md#fr-012
- product: docs/product/prd.md#fr-015
- product: docs/product/prd.md#fr-017
- product: docs/product/prd.md#nfr-010
- ux: docs/ux/redesign/README.md#52-challenge
- ux: docs/ux/redesign/README.md#6-chuyển-động
<!-- v4:references:end -->

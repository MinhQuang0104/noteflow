---
story_id: "7.19"
title: Nhớ yêu cầu chưa rõ kết quả ở mọi màn hình
status: done
---

# Story 7.19: Nhớ yêu cầu chưa rõ kết quả ở mọi màn hình

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want ứng dụng nhớ mọi yêu cầu ghi chưa rõ kết quả dù tôi đóng hộp thoại, đổi màn hình hay sửa nội dung, So that tôi không tạo trùng dữ liệu và không bị báo sai là chưa lưu.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-27 with two slices (A shared store, events and notebooks, MEDIUM, Lead; B challenges and Done, MEDIUM, Lead).
- dependencies: Story 7.16, done.
- prerequisites: Story 7.16 for the texts and rules of an unknown outcome in errorMessage.ts.
- api: no new endpoint, field or problem code. Every write already answers a repeated command with its stored result before it checks the resource or its version.
- scope: findings F-1, F-2 and F-3 of the last review of Story 7.16, its three disclosed gaps (challenge create with changed content, notebook rename, cancelled event form), and the same gap found by reading in ChallengeArchiveDialog and in the delete of a notebook. Notes, journals, conflict choices and the backup import keep their own stores. A request that must survive a reload of the page is out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** yêu cầu xóa, sửa, đổi mục tiêu, lưu trữ, Done hoặc đổi tên cho một mục mất phản hồi **When** người dùng đóng hộp thoại hoặc sang màn hình khác rồi quay lại làm tiếp việc đó **Then** client vẫn nói chưa xác định được kết quả, và lần thử lại gửi đúng yêu cầu cũ.
- AC-2: **Given** yêu cầu trước cho một mục chưa rõ kết quả **When** người dùng gửi nội dung khác cho cùng việc đó **Then** client gửi lại yêu cầu cũ để biết kết quả rồi mới gửi nội dung mới, và không báo xung đột do chính thay đổi trước của người dùng.
- AC-3: **Given** yêu cầu tạo challenge hoặc sự kiện mất phản hồi **When** người dùng gửi lại từ form đang mở, có hoặc không sửa nội dung, kể cả sau một lần bị từ chối **Then** chỉ có một challenge hoặc sự kiện được tạo và nó mang tên, thời gian và mô tả vừa sửa; nếu mục tiêu của challenge đã được sửa, client nói challenge được tạo với mục tiêu nào và cách đổi mục tiêu.
- AC-4: **Given** form tạo đã bị hủy sau khi mất phản hồi **When** người dùng mở form mới **Then** gửi đúng nội dung cũ không tạo thêm mục nào, còn gửi nội dung khác tạo một mục mới.
- AC-5: **Given** Done hoặc bỏ Done của một ngày mất phản hồi ở Hôm nay hoặc ở lịch sử tuần **When** người dùng bấm lại ở một trong hai nơi, hoặc lần thử lại bị từ chối vì quá nhiều yêu cầu **Then** ngày đó vẫn được báo là chưa rõ kết quả cho tới khi server trả lời yêu cầu cũ, và chỉ được ghi một lần.
- AC-6: **Given** dữ liệu được khôi phục từ bản sao lưu, hoặc người dùng đăng xuất **When** người dùng ghi tiếp **Then** yêu cầu cũ không được gửi vào dữ liệu mới, và sau khi đăng xuất nội dung của nó không còn trong ứng dụng.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2, AC-6]: Add one Pinia store, unknownCommands, that keeps the frozen request of a write with an unknown outcome under a key of the item and the operation, for example event:<id>:delete, with its data epoch. It offers one send function with one rule for every caller: an unknown request of the key is repeated unchanged first; an acknowledgement, a 404, a 409 or a 422 as in settlesEarlierTry settles it; every other refusal keeps it; then the new request follows on the returned version. The base version of the caller is never lowered. A request of another data epoch is never sent and is dropped once the new epoch has loaded. Keep the requests through an expired session of the same owner and clear them on logout or for another owner, as noteDrafts does.
- [ ] T-2 [AC-1, AC-2, AC-3, AC-4]: Use it in EventDeleteDialog and EventFormDialog. Both say on opening that an earlier request of this event has no known outcome. An open create form belongs to its lost create; in a new form only the same content repeats it, and other content is a new event.
- [ ] T-3 [AC-1, AC-2, AC-4]: Use it in NotesView for the create, rename and delete of a notebook, and remove the maps that the create keeps in the component.
- [ ] T-4 [AC-1, AC-2, AC-3, AC-4]: Use it in ChallengesView for the create and the edit, in ChallengeTargetEditor for set and cancel, and in ChallengeArchiveDialog. After a repeated create whose form was edited, send the name and the description as one edit of the returned challenge. Never set a target by itself: open the challenge and say with which target it was created and that another one can be set for the next week.
- [ ] T-5 [AC-5]: Use one key for a day of a challenge in TodayView and in ChallengeWeekHistory, for Done and undo, so that the main button, Retry and the other screen repeat the same request. A refusal by the rate limit keeps the unknown state. An answer for a day that was refetched as already changed still settles the request.
- [ ] T-6 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6]: Write the tests first and see them fail on the old code. Each write of T-2 to T-5 runs the same table of cases: lost then closed and reopened; lost, other content, first content again; lost, 429, again; lost, then a new data epoch. After the change a recorded search shows that no component keeps an unknown request by itself.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (retry rules of every write outside notes and journals).
- invariant: An unknown outcome is never reported as done or as not done.
- invariant: For one operation on one item nothing new is sent while an earlier request without a known outcome is not settled.
- invariant: A request is never sent into another data epoch.
- invariant: After logout no content of a kept request stays in memory.
- boundary: Two different operations on one item, for example an edit and then a delete, stay protected by the version check of the server. The API and the conflict rules do not change.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-719-nhớ-yêu-cầu-chưa-rõ-kết-quả-ở-mọi-màn-hình
- product: docs/product/prd.md#fr-003
- product: docs/product/prd.md#fr-020
- product: docs/product/prd.md#fr-031
- product: docs/product/prd.md#nfr-005
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- ux: docs/ux/ux-spec.md#11-error-states
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-19/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-19/A-verification-attempt-2.json (sha256:a5c2979921f51359f48af263619d4975fef8e441d13cce9026a714337636f65f); _bmad-output/implementation-artifacts/receipts/story-7-19/B-verification-attempt-2.json (sha256:5c5571eefa9be39261862e1ec6256b039bb71341cc549ee45ef41c4c50188afe)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-19/A-verification-attempt-2.json (sha256:a5c2979921f51359f48af263619d4975fef8e441d13cce9026a714337636f65f); _bmad-output/implementation-artifacts/receipts/story-7-19/B-verification-attempt-2.json (sha256:5c5571eefa9be39261862e1ec6256b039bb71341cc549ee45ef41c4c50188afe)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-19/A-verification-attempt-2.json (sha256:a5c2979921f51359f48af263619d4975fef8e441d13cce9026a714337636f65f); _bmad-output/implementation-artifacts/receipts/story-7-19/B-verification-attempt-2.json (sha256:5c5571eefa9be39261862e1ec6256b039bb71341cc549ee45ef41c4c50188afe)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-19/A-verification-attempt-2.json (sha256:a5c2979921f51359f48af263619d4975fef8e441d13cce9026a714337636f65f); _bmad-output/implementation-artifacts/receipts/story-7-19/B-verification-attempt-2.json (sha256:5c5571eefa9be39261862e1ec6256b039bb71341cc549ee45ef41c4c50188afe)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-5: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-19/A-verification-attempt-2.json (sha256:a5c2979921f51359f48af263619d4975fef8e441d13cce9026a714337636f65f); _bmad-output/implementation-artifacts/receipts/story-7-19/B-verification-attempt-2.json (sha256:5c5571eefa9be39261862e1ec6256b039bb71341cc549ee45ef41c4c50188afe)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-6: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-19/A-verification-attempt-2.json (sha256:a5c2979921f51359f48af263619d4975fef8e441d13cce9026a714337636f65f); _bmad-output/implementation-artifacts/receipts/story-7-19/B-verification-attempt-2.json (sha256:5c5571eefa9be39261862e1ec6256b039bb71341cc549ee45ef41c4c50188afe)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required; APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** yêu cầu xóa, sửa, đổi mục tiêu, lưu trữ, Done hoặc đổi tên cho một mục mất phản hồi **When** người dùng đóng hộp thoại hoặc sang màn hình khác rồi quay lại làm tiếp việc đó **Then** client vẫn nói chưa xác định được kết quả, và lầ
- Evidenced behavior: **Given** yêu cầu trước cho một mục chưa rõ kết quả **When** người dùng gửi nội dung khác cho cùng việc đó **Then** client gửi lại yêu cầu cũ để biết kết quả rồi mới gửi nội dung mới, và không báo xung đột do chính thay đổi trước của người 
- Evidenced behavior: **Given** yêu cầu tạo challenge hoặc sự kiện mất phản hồi **When** người dùng gửi lại từ form đang mở, có hoặc không sửa nội dung, kể cả sau một lần bị từ chối **Then** chỉ có một challenge hoặc sự kiện được tạo và nó mang tên, thời gian và
- Evidenced behavior: **Given** form tạo đã bị hủy sau khi mất phản hồi **When** người dùng mở form mới **Then** gửi đúng nội dung cũ không tạo thêm mục nào, còn gửi nội dung khác tạo một mục mới.
- Evidenced behavior: **Given** Done hoặc bỏ Done của một ngày mất phản hồi ở Hôm nay hoặc ở lịch sử tuần **When** người dùng bấm lại ở một trong hai nơi, hoặc lần thử lại bị từ chối vì quá nhiều yêu cầu **Then** ngày đó vẫn được báo là chưa rõ kết quả cho tới k
- Evidenced behavior: **Given** dữ liệu được khôi phục từ bản sao lưu, hoặc người dùng đăng xuất **When** người dùng ghi tiếp **Then** yêu cầu cũ không được gửi vào dữ liệu mới, và sau khi đăng xuất nội dung của nó không còn trong ứng dụng.

### File List

- frontend/src/components/ChallengeArchiveDialog.vue
- frontend/src/components/ChallengeTargetEditor.vue
- frontend/src/components/ChallengeWeekHistory.vue
- frontend/src/components/EventDeleteDialog.vue
- frontend/src/components/EventFormDialog.vue
- frontend/src/components/__tests__/ChallengeArchiveDialog.spec.ts
- frontend/src/components/__tests__/ChallengeTargetEditor.spec.ts
- frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts
- frontend/src/components/__tests__/EventDeleteDialog.spec.ts
- frontend/src/components/__tests__/EventFormDialog.spec.ts
- frontend/src/stores/__tests__/unknownCommands.spec.ts
- frontend/src/stores/unknownCommands.ts
- frontend/src/views/ChallengesView.vue
- frontend/src/views/NotesView.vue
- frontend/src/views/TodayView.vue
- frontend/src/views/__tests__/challenges.spec.ts
- frontend/src/views/__tests__/notes.spec.ts
- frontend/src/views/__tests__/today.spec.ts
- tests/e2e/challenges.spec.ts
- tests/e2e/events.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

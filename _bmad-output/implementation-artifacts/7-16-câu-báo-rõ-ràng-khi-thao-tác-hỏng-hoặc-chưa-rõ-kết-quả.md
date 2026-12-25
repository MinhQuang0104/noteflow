---
story_id: "7.16"
title: Câu báo rõ ràng khi thao tác hỏng hoặc chưa rõ kết quả
status: ready-for-dev
---

# Story 7.16: Câu báo rõ ràng khi thao tác hỏng hoặc chưa rõ kết quả

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want mọi lỗi được báo bằng tiếng Việt và kết quả chưa rõ được nói là chưa rõ, So that tôi biết phải làm gì và không tạo trùng dữ liệu.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-25 with one slice (A error texts and unknown outcomes, MEDIUM, Lead).
- dependencies: Story 7.15, recorded done or provisionally done on the same chain.
- prerequisites: Stories 7.9 and 7.11 for the dialogs and forms and Story 7.15 for the final field errors.
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 findings Y7-03, CA-04, CA-05, NT-13, NT-14, X3-07, X3-12 (its rename part was done in Story 7.4), PR-03 and X2-03. New server texts or problem codes and a translation of success texts are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** một thao tác ghi thất bại vì mạng, phiên, giới hạn hoặc lỗi server **When** client báo lỗi **Then** câu báo bằng tiếng Việt nói lý do và việc cần làm, không hiện câu tiếng Anh hay mã kỹ thuật.
- AC-2: **Given** yêu cầu xóa sự kiện hoặc ghi chú mất phản hồi **When** client báo kết quả **Then** client nói chưa xác định được kết quả, và lần thử lại gửi đúng yêu cầu cũ.
- AC-3: **Given** yêu cầu tạo sự kiện hoặc cuốn vở mất phản hồi **When** người dùng gửi lại, có hoặc không sửa nội dung **Then** chỉ có một sự kiện hoặc cuốn vở được tạo.
- AC-4: **Given** lựa chọn xung đột ghi chú bị từ chối vì quá dài hoặc chưa rõ kết quả **When** dialog hiện lỗi **Then** dialog nói đúng lý do và ở lại cho người dùng đọc.
- AC-5: **Given** mục tiêu chờ đã có hiệu lực trước khi người dùng bấm hủy **When** server xác nhận **Then** client hiện mục tiêu mới và nói mục tiêu đã có hiệu lực.
- AC-6: **Given** challenge được lưu trữ trước khi streak bắt đầu tính **When** người dùng xem chi tiết **Then** không có dòng nói streak bắt đầu vào một ngày sau ngày lưu trữ.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1]: Add one helper that turns an API error into a Vietnamese text by its status and problem code, after the model in noteDrafts, and use it at the places listed in Y7-03. Never print write_state.
- [ ] T-2 [AC-2]: In EventDeleteDialog and EventFormDialog say that the outcome is unknown after a lost answer or a 5xx, and refresh the events. For a note delete keep the frozen command after an unknown outcome and repeat it; an acknowledgement or a 404 of the repeated command removes the note.
- [ ] T-3 [AC-3]: After an unknown event create keep the sent payload, repeat it first on the next save, and then send the edits as an update of the returned event. For a notebook create keep the command ID while the name and the data epoch are unchanged.
- [ ] T-4 [AC-4]: Show the validation reason of a refused local choice in the note conflict dialog, keep the dialog open after an unknown outcome with its text, count notebook names in code points, and translate the notebook conflict and not-found texts.
- [ ] T-5 [AC-5]: In ChallengeTargetEditor show the current target of the acknowledgement and say that the target already took effect when it differs from the one shown before.
- [ ] T-6 [AC-6]: Hide the start line of the streak in a final summary.
- [ ] T-7 [AC-1, AC-2, AC-3, AC-4, AC-5, AC-6]: Write the regression tests first and see them fail on the old code.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (retry rules of creates and deletes).
- invariant: An unknown outcome is never reported as done or as not done.
- invariant: A command with an unknown outcome is repeated unchanged before anything new is sent for the same item.
- invariant: A retry is never sent into another data epoch.
- boundary: The choice rules of conflicts, the API and the autosave of notes stay as they are.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-716-câu-báo-rõ-ràng-khi-thao-tác-hỏng-hoặc-chưa-rõ-kết-quả
- product: docs/product/prd.md#fr-003
- product: docs/product/prd.md#fr-005
- product: docs/product/prd.md#fr-031
- product: docs/product/prd.md#nfr-005
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- ux: docs/ux/ux-spec.md#11-error-states
<!-- v4:references:end -->

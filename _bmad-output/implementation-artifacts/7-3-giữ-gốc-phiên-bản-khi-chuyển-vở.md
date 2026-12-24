---
story_id: "7.3"
title: Giữ gốc phiên bản khi chuyển vở
status: done
---

# Story 7.3: Giữ gốc phiên bản khi chuyển vở

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want chuyển vở không làm mất bản sửa từ thiết bị khác, So that tôi luôn được chọn khi hai thiết bị sửa cùng một ghi chú.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-24 with one slice (A the note draft store, its spec and the two-device e2e, HIGH, Lead).
- dependencies: Story 6.4, recorded done. Stories 7.1, 7.2 and 7.3 do not need each other; the chain runs them in that order because they share view specs.
- prerequisites: Story 4.4 component versions and move, Story 4.5 whole-note conflict choice and Story 6.4 write fence, all done on develop cd36f481.
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 findings NT-03 and X3-06. A note moved or deleted on another device (NT-07 to NT-09), list races (X3-05), Notes polling (NT-06) and backend changes are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** thiết bị này còn thay đổi chưa lưu và thiết bị khác đã sửa cùng ghi chú **When** chuyển ghi chú sang vở khác rồi lưu **Then** client gửi gốc phiên bản cũ, hiện lựa chọn xung đột và giữ bản sửa từ thiết bị khác.
- AC-2: **Given** bản nháp không có thay đổi và thiết bị khác đã sửa ghi chú **When** chuyển ghi chú sang vở khác **Then** editor hiện nội dung mới nhất từ server và lần sửa tiếp theo dựa trên nội dung đó.
- AC-3: **Given** server đã nhận lần lưu của thiết bị này trước khi chuyển vở nhưng phản hồi chuyển vở đến trước **When** người dùng sửa tiếp và lưu **Then** lần lưu được chấp nhận, không có xung đột giả.
- AC-4: **Given** lần lưu bị từ chối vì xung đột nhưng phản hồi chuyển vở đến trước **When** người dùng chọn một trong hai bản **Then** lựa chọn được áp dụng đúng một lần và ghi chú ở lại vở mới.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2]: In applyMoveAcknowledgement, when the content_version of the move answer differs from the acknowledged one, keep the title, body, label and content_version of the old base for a draft that needs attention, has a timer or has a save in flight, and let a clean draft take the title and body of the answer. Notebook, membership_version and row_version always follow the answer.
- [ ] T-2 [AC-3]: In applyAcknowledgement, when a save answer is older than the acknowledged row_version but carries a newer content_version, advance only the content part of the base and leave notebook, membership_version and row_version as the move set them.
- [ ] T-3 [AC-4]: When a refused save returns a snapshot with an older row_version than the acknowledged note, keep the title, body and content_version of that snapshot and take notebook, membership_version and row_version from the acknowledged note, so that both choices can be applied.
- [ ] T-4 [AC-1, AC-2, AC-3, AC-4]: Write the regression tests first and see them fail on the old code, extend the existing test of a save acknowledged after the move with one more edit, and add a two-device e2e for a note moved while its unsaved edit is behind a remote edit.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH (base version of note saves with answers in any order: a concurrency invariant whose failure silently loses saved text).
- invariant: The base_version of a content save is always the content_version of the text the draft was edited from; a move never raises it over text the owner has not seen.
- invariant: A clean draft shows the text of the content_version it holds.
- invariant: An acknowledged save of this device never causes a conflict with itself, in either order of the save and move answers.
- invariant: An open conflict can always be settled by either choice, and the choice sends at most one content save.
- boundary: No API, contract, backend or UI change; quarantined and remote-deleted drafts keep their rules.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-73-giữ-gốc-phiên-bản-khi-chuyển-vở
- product: docs/product/prd.md#fr-004
- product: docs/product/prd.md#fr-028
- product: docs/product/prd.md#nfr-006
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-6--versioned-idempotent-mutations-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-7--per-note-in-session-draft-state-machine-proposed
- ux: docs/ux/ux-spec.md#pf-09-tiếp-tục-trên-thiết-bị-khác-và-xử-lý-xung-đột
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-3/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-3/A-verification.json (sha256:c3a4fdbe6c5a17c0e2aa64c671cc4d60cc0e28b7e0acb0aa75e73e8dc5b3fa86)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-3/A-verification.json (sha256:c3a4fdbe6c5a17c0e2aa64c671cc4d60cc0e28b7e0acb0aa75e73e8dc5b3fa86)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-3/A-verification.json (sha256:c3a4fdbe6c5a17c0e2aa64c671cc4d60cc0e28b7e0acb0aa75e73e8dc5b3fa86)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-3/A-verification.json (sha256:c3a4fdbe6c5a17c0e2aa64c671cc4d60cc0e28b7e0acb0aa75e73e8dc5b3fa86)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** thiết bị này còn thay đổi chưa lưu và thiết bị khác đã sửa cùng ghi chú **When** chuyển ghi chú sang vở khác rồi lưu **Then** client gửi gốc phiên bản cũ, hiện lựa chọn xung đột và giữ bản sửa từ thiết bị khác.
- Evidenced behavior: **Given** bản nháp không có thay đổi và thiết bị khác đã sửa ghi chú **When** chuyển ghi chú sang vở khác **Then** editor hiện nội dung mới nhất từ server và lần sửa tiếp theo dựa trên nội dung đó.
- Evidenced behavior: **Given** server đã nhận lần lưu của thiết bị này trước khi chuyển vở nhưng phản hồi chuyển vở đến trước **When** người dùng sửa tiếp và lưu **Then** lần lưu được chấp nhận, không có xung đột giả.
- Evidenced behavior: **Given** lần lưu bị từ chối vì xung đột nhưng phản hồi chuyển vở đến trước **When** người dùng chọn một trong hai bản **Then** lựa chọn được áp dụng đúng một lần và ghi chú ở lại vở mới.

### File List

- frontend/src/stores/__tests__/noteDrafts.spec.ts
- frontend/src/stores/noteDrafts.ts
- frontend/src/views/__tests__/notes.spec.ts
- tests/e2e/note-conflict.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

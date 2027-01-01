---
story_id: "7.2"
title: Giữ chữ đang gõ và hiện đúng trạng thái chưa lưu
status: done
---

# Story 7.2: Giữ chữ đang gõ và hiện đúng trạng thái chưa lưu

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want chữ đang ghép dở được giữ trong bản nháp và thấy rõ khi nội dung chưa lưu, So that tôi không mất chữ vì tin nhầm vào nhãn đã lưu.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-24 with one slice (A the two editors, their specs and e2e, MEDIUM, Claude worker with independent Lead review).
- dependencies: Story 6.4, recorded done. Stories 7.1, 7.2 and 7.3 do not need each other; the chain runs them in that order because they share view specs.
- prerequisites: Story 4.3 note draft store, Story 2.3 and 1.5 journal draft store, Story 4.5 and 1.6 conflict choice and Story 6.4 write fence, all done on develop cd36f481.
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 findings NT-02, X7-03, N-01, X7-02 and Y3-05. The draft stores, autosave timing, retry of refused saves (NT-05) and Notes polling (NT-06) are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** người dùng đang ghép từ bằng bàn phím IME trong ghi chú hoặc nhật ký **When** nội dung ô nhập đổi mà từ chưa kết thúc **Then** bản nháp có đủ chữ đang thấy và không báo đã lưu cho chữ chưa được server xác nhận.
- AC-2: **Given** người dùng đang ghép từ trên bản nháp sạch **When** bản sửa từ thiết bị khác về trước khi từ kết thúc **Then** bản nháp giữ gốc phiên bản cũ và lần lưu cho chọn xung đột thay vì ghi đè bản từ xa.
- AC-3: **Given** ghi chú có thay đổi chưa gửi hoặc đang bị khóa ghi giữ lại **When** người dùng nhìn editor **Then** editor hiện Chưa lưu và lý do đang giữ nếu có.
- AC-4: **Given** nhật ký có thay đổi chưa lưu, kể cả sau khi rời đi rồi quay lại **When** người dùng nhìn editor nhật ký **Then** editor hiện Chưa lưu thay đổi, không dùng màu của trạng thái thành công.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2]: In NoteEditor.vue, keep v-model on title and body and also pass the field value to the draft on every input event, so text being composed reaches the draft at once. Do not replace v-model with a :value binding: that loses the guard of Vue against rewriting a field during composition.
- [ ] T-2 [AC-1, AC-2]: Do the same for the journal textarea in ChallengeJournalEditor.vue.
- [ ] T-3 [AC-3]: In NoteEditor.vue, show "Chưa lưu" in the note-save-status element while the draft is dirty, in a neutral or amber colour and without a live region, and show the reason the draft store holds when a dirty draft has one. A new blank note and a note in conflict, quarantined or deleted elsewhere keep what they show today.
- [ ] T-4 [AC-4]: In ChallengeJournalEditor.vue, show "Chưa lưu thay đổi." whenever the journal draft is dirty, also before the first save and after leaving and returning, and use the green colour only for "Đã lưu nhật ký."
- [ ] T-5 [AC-1, AC-2, AC-3, AC-4]: Write each regression test first with composition events, then fix. Change the assertions that state the opposite: two in notes.spec.ts, one in journal.spec.ts and one in backup-restore.spec.ts. Add an e2e that composes a word through the Chrome DevTools Input.imeSetComposition command without ending the composition.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (two editor components over unchanged draft stores, with consumer tests in the views and e2e; no store, contract or backend change).
- invariant: "Đã lưu" is shown only when the server acknowledged exactly the text the field shows, also during composition.
- invariant: The first composed letter makes the draft unsaved on its current base version, so a remote edit that arrives meanwhile ends in a conflict choice and never in a silent overwrite.
- invariant: The field is never rewritten while a word is being composed; caret, focus and scroll stay as they are today.
- boundary: Real phone keyboards are checked by the owner at the Human Gate; automated evidence uses composition events in jsdom and a real Chromium composition.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-72-giữ-chữ-đang-gõ-và-hiện-đúng-trạng-thái-chưa-lưu
- product: docs/product/prd.md#fr-003
- product: docs/product/prd.md#fr-004
- product: docs/product/prd.md#nfr-005
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-7--per-note-in-session-draft-state-machine-proposed
- ux: docs/ux/ux-spec.md#81-tự-lưu-và-bản-đang-nhập
- ux: docs/ux/ux-spec.md#10-loading-states
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-2/finalization.json
- Done Gate disposition: SATISFIED

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-2/A-verification.json (sha256:9597d7ecafb8d73bab65ef4d82cc9c18aca0599ef6c729bc99784e4a535bde2e)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-2/A-verification.json (sha256:9597d7ecafb8d73bab65ef4d82cc9c18aca0599ef6c729bc99784e4a535bde2e)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-2/A-verification.json (sha256:9597d7ecafb8d73bab65ef4d82cc9c18aca0599ef6c729bc99784e4a535bde2e)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-2/A-verification.json (sha256:9597d7ecafb8d73bab65ef4d82cc9c18aca0599ef6c729bc99784e4a535bde2e)
  Canonical disposition: APPLICABLE/PASS; complete=true; disclosure=not-required

### Completion Notes

- Evidenced behavior: **Given** người dùng đang ghép từ bằng bàn phím IME trong ghi chú hoặc nhật ký **When** nội dung ô nhập đổi mà từ chưa kết thúc **Then** bản nháp có đủ chữ đang thấy và không báo đã lưu cho chữ chưa được server xác nhận.
- Evidenced behavior: **Given** người dùng đang ghép từ trên bản nháp sạch **When** bản sửa từ thiết bị khác về trước khi từ kết thúc **Then** bản nháp giữ gốc phiên bản cũ và lần lưu cho chọn xung đột thay vì ghi đè bản từ xa.
- Evidenced behavior: **Given** ghi chú có thay đổi chưa gửi hoặc đang bị khóa ghi giữ lại **When** người dùng nhìn editor **Then** editor hiện Chưa lưu và lý do đang giữ nếu có.
- Evidenced behavior: **Given** nhật ký có thay đổi chưa lưu, kể cả sau khi rời đi rồi quay lại **When** người dùng nhìn editor nhật ký **Then** editor hiện Chưa lưu thay đổi, không dùng màu của trạng thái thành công.

### File List

- frontend/src/components/ChallengeJournalEditor.vue
- frontend/src/components/NoteEditor.vue
- frontend/src/views/__tests__/journal.spec.ts
- frontend/src/views/__tests__/notes.spec.ts
- tests/e2e/backup-restore.spec.ts
- tests/e2e/note-autosave.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

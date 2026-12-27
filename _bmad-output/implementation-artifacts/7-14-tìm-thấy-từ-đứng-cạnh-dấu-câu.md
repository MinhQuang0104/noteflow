---
story_id: "7.14"
title: Tìm thấy từ đứng cạnh dấu câu
status: done
---

# Story 7.14: Tìm thấy từ đứng cạnh dấu câu

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want tìm được từ dính với dấu gạch chéo, dấu chấm, email hoặc địa chỉ web, So that tôi không tưởng ghi chú đã mất.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-25 with one slice (A search normalizer v2 and its index, MEDIUM, Lead).
- dependencies: Stories 4.6 and 7.7, recorded done.
- prerequisites: Story 4.6 search with the v1 normalizer and PostgreSQL 17, on develop 1e7027b1.
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 finding NT-11. Search by a part of a word, highlighting, search in journals and the cost of ranking long notes (AR-20) are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** ghi chú có “Hiệp ước Anh/Pháp”, “Đã xong.Tiếp theo” hoặc “họp 24/12” **When** người dùng tìm “pháp”, “tiếp” hoặc “24” **Then** ghi chú đó có trong kết quả.
- AC-2: **Given** ghi chú có email hoặc địa chỉ web **When** người dùng tìm một phần của nó hoặc toàn bộ **Then** ghi chú đó có trong kết quả.
- AC-3: **Given** những lượt tìm đang đúng, gồm chữ hoa, dấu tiếng Việt và nhiều từ **When** người dùng tìm lại **Then** kết quả và thứ tự ưu tiên tiêu đề vẫn như trước, và một phần của từ vẫn không khớp.
- AC-4: **Given** từ khóa chỉ gồm dấu câu **When** người dùng tìm **Then** client nhận danh sách trống, không phải lỗi.
- AC-5: **Given** dữ liệu có 5.000 ghi chú **When** người dùng tìm **Then** kết quả vẫn dùng index và nằm trong giới hạn thời gian đang được test.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1, AC-2, AC-4]: Add a migration with the immutable function noteflow_search_normalize_v2. It is v1 followed by a translation of the 32 ASCII punctuation characters to spaces. Do not change v1 or the migration that made it.
- [ ] T-2 [AC-5]: In the same migration create the GIN index notes_search_vector_v2_gin on the v2 expression and drop notes_search_vector_gin. The down migration restores the old index and drops v2.
- [ ] T-3 [AC-1, AC-2, AC-3]: Point SearchNotesQuery at v2. The indexed expression, the query and the ranking use the same function.
- [ ] T-4 [AC-1, AC-2, AC-3, AC-4, AC-5]: Write the search cases first and see them fail on the old code. Keep the present tests for accents, ranking, owner scope and index use unchanged except for the index name.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (a migration that replaces the index of the notes table).
- invariant: No note is changed; the migration touches only a function and an index.
- invariant: The function stays immutable and never changes after its release, because an index depends on it.
- invariant: The index expression and the query expression are identical, or the search reads the whole table.
- boundary: Creating the index blocks note writes for a short time during the deployment.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-714-tìm-thấy-từ-đứng-cạnh-dấu-câu
- product: docs/product/prd.md#fr-030
- product: docs/product/prd.md#nfr-009
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-10--database-native-saved-note-search-proposed
- ux: docs/ux/ux-spec.md#83-tìm-kiếm
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-14/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-14/A-verification.json (sha256:c7bdc65ba4ccf235b75675373d110a37e923ba3bae5d1a8ae4261963407fb127)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-14/A-verification.json (sha256:c7bdc65ba4ccf235b75675373d110a37e923ba3bae5d1a8ae4261963407fb127)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-14/A-verification.json (sha256:c7bdc65ba4ccf235b75675373d110a37e923ba3bae5d1a8ae4261963407fb127)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-14/A-verification.json (sha256:c7bdc65ba4ccf235b75675373d110a37e923ba3bae5d1a8ae4261963407fb127)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-5: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-14/A-verification.json (sha256:c7bdc65ba4ccf235b75675373d110a37e923ba3bae5d1a8ae4261963407fb127)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** ghi chú có “Hiệp ước Anh/Pháp”, “Đã xong.Tiếp theo” hoặc “họp 24/12” **When** người dùng tìm “pháp”, “tiếp” hoặc “24” **Then** ghi chú đó có trong kết quả.
- Evidenced behavior: **Given** ghi chú có email hoặc địa chỉ web **When** người dùng tìm một phần của nó hoặc toàn bộ **Then** ghi chú đó có trong kết quả.
- Evidenced behavior: **Given** những lượt tìm đang đúng, gồm chữ hoa, dấu tiếng Việt và nhiều từ **When** người dùng tìm lại **Then** kết quả và thứ tự ưu tiên tiêu đề vẫn như trước, và một phần của từ vẫn không khớp.
- Evidenced behavior: **Given** từ khóa chỉ gồm dấu câu **When** người dùng tìm **Then** client nhận danh sách trống, không phải lỗi.
- Evidenced behavior: **Given** dữ liệu có 5.000 ghi chú **When** người dùng tìm **Then** kết quả vẫn dùng index và nằm trong giới hạn thời gian đang được test.

### File List

- backend/app/Modules/Notes/Application/UseCases/SearchNotesQuery.php
- backend/database/migrations/2026_12_25_010000_add_search_normalizer_v2.php
- backend/tests/Feature/NoteSearchApiTest.php
- backend/tests/Feature/NoteSearchTest.php
- tests/e2e/note-search.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

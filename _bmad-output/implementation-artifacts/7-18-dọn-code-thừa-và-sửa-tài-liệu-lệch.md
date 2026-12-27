---
story_id: "7.18"
title: Dọn code thừa và sửa tài liệu lệch
status: done
---

# Story 7.18: Dọn code thừa và sửa tài liệu lệch

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want code không còn phần thừa và tài liệu mô tả đúng hệ thống đang chạy, So that các thay đổi sau dựa trên thông tin đúng.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-25 with one slice (A unused code and documents, MEDIUM, Lead).
- dependencies: Story 7.17, recorded done or provisionally done on the same chain. In behaviour it depends on no other Story; it is last because it closes epics.md.
- prerequisites: Owner decision 11 of the audit (2026-12-25), change the documents and do not build the missing shortcuts.
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 findings AR-18, AR-19, AR-15, F-12 and two parts of AR-20 (the streak loop and the reset callback). The indexes and the ranking cost of AR-20 are out of scope because no slow query was measured.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** quy tắc streak thay đổi về sau **When** test streak chạy **Then** test kiểm tra đúng hàm mà ứng dụng dùng, và kết quả streak hiện tại không đổi.
- AC-2: **Given** trang Hôm nay được mở nhiều lần **When** chu kỳ dữ liệu đổi **Then** chỉ một lần dọn trạng thái chạy cho trang đang mở.
- AC-3: **Given** màn hình và hàm không còn đường dẫn nào dùng **When** ứng dụng được build **Then** chúng không còn trong mã nguồn và mọi đường dẫn đang có vẫn mở được.
- AC-4: **Given** một người đọc tài liệu UX hoặc kiến trúc **When** người đó so với ứng dụng **Then** tài liệu nói rõ phím tắt nào có, và mô tả đúng module, truy cập dữ liệu và cách tải tệp sao lưu.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1]: Point DailyStreakTest and WeeklyStreakTest at ProgressEngine streaks and remove weeklyStreak and dailyStreak. In streaks group the Done days by week once instead of testing each week against the whole list.
- [ ] T-2 [AC-2]: In TodayView remove the reset callback on unmount, as ChallengeWeekHistory does.
- [ ] T-3 [AC-3]: Remove FoundationView, DeepLinkView, PrivatePlaceholderView, api/http.ts with its spec, and getChallenge, after a search proves that nothing else uses them. Keep the health endpoint and its e2e test.
- [ ] T-4 [AC-4]: In the UX specification mark Ctrl or Cmd with K as the only global shortcut that exists, and the other shortcuts, the last open area and the collapsed sidebar as not built, by owner decision 11. In the architecture document describe the module names, the use cases that call the database directly, the direct upload of at most 5 MB and the response rendered by ChallengeArchivedException as they are. Keep every heading, because Story files link to them.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: MEDIUM (the streak engine is touched, although its results must not change).
- invariant: Every streak result is the same as before, for each present test case.
- invariant: Document headings keep their text, so that links from Story files stay valid.
- boundary: No behaviour, contract or data change.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-718-dọn-code-thừa-và-sửa-tài-liệu-lệch
- product: docs/product/prd.md#fr-019
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-3--facts-are-authoritative-streaks-are-projections-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-4--modules-own-data-and-mutations-proposed
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-9--atomic-backup-restore-with-a-dataset-epoch-proposed
- ux: docs/ux/ux-spec.md#131-ánh-xạ-ux-10-đã-được-duyệt
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-18/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-18/A-verification-attempt-2.json (sha256:db56bce6873068da4f96709dd09c97c16ef6aafb7e20e03e821247430a8f429a)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-18/A-verification-attempt-2.json (sha256:db56bce6873068da4f96709dd09c97c16ef6aafb7e20e03e821247430a8f429a)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-18/A-verification-attempt-2.json (sha256:db56bce6873068da4f96709dd09c97c16ef6aafb7e20e03e821247430a8f429a)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-18/A-verification-attempt-2.json (sha256:db56bce6873068da4f96709dd09c97c16ef6aafb7e20e03e821247430a8f429a)
  Canonical disposition: NOT_APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** quy tắc streak thay đổi về sau **When** test streak chạy **Then** test kiểm tra đúng hàm mà ứng dụng dùng, và kết quả streak hiện tại không đổi.
- Evidenced behavior: **Given** trang Hôm nay được mở nhiều lần **When** chu kỳ dữ liệu đổi **Then** chỉ một lần dọn trạng thái chạy cho trang đang mở.
- Evidenced behavior: **Given** màn hình và hàm không còn đường dẫn nào dùng **When** ứng dụng được build **Then** chúng không còn trong mã nguồn và mọi đường dẫn đang có vẫn mở được.
- Evidenced behavior: **Given** một người đọc tài liệu UX hoặc kiến trúc **When** người đó so với ứng dụng **Then** tài liệu nói rõ phím tắt nào có, và mô tả đúng module, truy cập dữ liệu và cách tải tệp sao lưu.

### File List

- backend/app/Modules/Challenges/Domain/Progress/ProgressEngine.php
- backend/tests/Unit/DailyStreakTest.php
- backend/tests/Unit/ProgressEngineTest.php
- backend/tests/Unit/WeeklyStreakTest.php
- docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md
- docs/ux/ux-spec.md
- frontend/src/__tests__/asBuiltDocuments.spec.ts
- frontend/src/api/__tests__/challenges.spec.ts
- frontend/src/api/__tests__/http.spec.ts
- frontend/src/api/challenges.ts
- frontend/src/api/http.ts
- frontend/src/views/DeepLinkView.vue
- frontend/src/views/FoundationView.vue
- frontend/src/views/PrivatePlaceholderView.vue
- frontend/src/views/TodayView.vue
- frontend/src/views/__tests__/today.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

---
story_id: "7.7"
title: Đồng bộ đúng ngay khi mở ứng dụng
status: done
---

# Story 7.7: Đồng bộ đúng ngay khi mở ứng dụng

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want ứng dụng đồng bộ đúng ngay từ lần đầu sau khi mở hoặc đăng nhập và không bị kẹt khi mạng treo, So that tôi không xem dữ liệu cũ hoặc bị chặn lưu mà không rõ lý do.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-24 with one slice (A sync start-up and the account read, HIGH, Lead).
- dependencies: Stories 7.1 and 7.6, recorded done or provisionally done on the same chain. Story 7.7 needs only 7.1 in behaviour; it runs last because it shares sync.ts and AppShell with 7.6.
- prerequisites: Story 7.1 account date convergence and Story 6.4 epoch reset, on develop 7c5d8c26; Story 7.6 recovery flush in AppShell.
- api: no new endpoint, field or problem code.
- scope: audit 2026-12-23 findings SY-08, SY-09, SY-11, SY-12, SY-13 and F-14. Refetching notes and notebooks on a remote change (NT-06, package P7), time limits for other requests and backend changes are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** trạng thái ẩn hoặc mất mạng đổi khi bộ đồng bộ đang dừng **When** bộ đồng bộ khởi động lại **Then** client dùng trạng thái hiện tại của trình duyệt và đồng bộ ngay nếu đang hiện và có mạng.
- AC-2: **Given** dữ liệu đổi ở thiết bị khác giữa lúc tải ngữ cảnh tài khoản và lần đối chiếu đầu tiên **When** lần đối chiếu đầu tiên chạy **Then** client tải lại dữ liệu bị ảnh hưởng, và xử lý chu kỳ dữ liệu mới đúng một lần.
- AC-3: **Given** một thao tác khác được xác nhận trong lúc kiểm tra trước khi ghi đang tải lại dữ liệu **When** kiểm tra kết thúc **Then** client đối chiếu lại một lần rồi cho ghi, không từ chối nhầm.
- AC-4: **Given** yêu cầu đọc tài khoản bị treo **When** quá 15 giây **Then** client báo lỗi đồng bộ, cho thử lại và không giữ mọi lần lưu chờ mãi.
- AC-5: **Given** đăng xuất thất bại vì mất phản hồi **When** người dùng vẫn ở trong ứng dụng **Then** client tiếp tục đồng bộ và phát hiện phiên đã kết thúc.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1]: At the start of sync.start, before the listeners are attached, set isOnline from navigator.onLine and isVisible from document.visibilityState when the coordinator was stopped. Register visibilitychange on document only and remove it from there, so one change is handled once.
- [ ] T-2 [AC-2]: In the first reconcile, when lastRevision and lastEpoch are not set, compare with the revision and data epoch of the ready account context of the same session. An unchanged account causes no refetch.
- [ ] T-3 [AC-3]: Record when a convergence ended only because a newer acknowledgement overtook it, with the same session, request and data epoch. In reconcileBeforeWrite run one fresh reconcile in that case. Keep the result of polls and of start as it is, and refuse the write when the second one fails too.
- [ ] T-4 [AC-4]: Abort GET /api/v1/account after 15 seconds, including the time to read the body, and let the abort follow the existing path of a failed reconcile with its backoff. No other request gets a time limit.
- [ ] T-5 [AC-5]: In AppShell call sync.start after a logout that failed, so that a coordinator stopped by a 401 during the logout polls again.
- [ ] T-6 [AC-1, AC-2, AC-3, AC-4, AC-5]: Write the regression tests first and see them fail on the old code. For AC-5 use the real auth and sync stores with a 401 poll during the pending logout; if the old code does not stop polling there, drop T-5 and record it in the review.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH (the coordinator decides for every feature whether a write may be sent).
- invariant: A write is allowed only after a reconcile that ended in the current session, data epoch and visible online state.
- invariant: The second reconcile of a preflight runs at most once and only when an acknowledgement of this session was the reason.
- invariant: A new data epoch found at start-up quarantines and resets exactly once, before any write.
- invariant: Account reads never overlap, also after a time-out.
- boundary: No change to the poll interval, the backoff, the refetched query roots or the restore flow.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-77-đồng-bộ-đúng-ngay-khi-mở-ứng-dụng
- product: docs/product/prd.md#fr-005
- product: docs/product/prd.md#nfr-005
- product: docs/product/prd.md#nfr-006
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-8--revision-polling-and-refetch-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-14--client-navigation-and-private-cache-lifecycle-proposed
- ux: docs/ux/ux-spec.md#pf-09-tiếp-tục-trên-thiết-bị-khác-và-xử-lý-xung-đột
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-7/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-7/A-verification.json (sha256:16c6e06ceb7728e3c26407da4f0d70a13c36465c8fa3ba1649538d97dd0e6ebb)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-7/A-verification.json (sha256:16c6e06ceb7728e3c26407da4f0d70a13c36465c8fa3ba1649538d97dd0e6ebb)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-7/A-verification.json (sha256:16c6e06ceb7728e3c26407da4f0d70a13c36465c8fa3ba1649538d97dd0e6ebb)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-7/A-verification.json (sha256:16c6e06ceb7728e3c26407da4f0d70a13c36465c8fa3ba1649538d97dd0e6ebb)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-5: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-7/A-verification.json (sha256:16c6e06ceb7728e3c26407da4f0d70a13c36465c8fa3ba1649538d97dd0e6ebb)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** trạng thái ẩn hoặc mất mạng đổi khi bộ đồng bộ đang dừng **When** bộ đồng bộ khởi động lại **Then** client dùng trạng thái hiện tại của trình duyệt và đồng bộ ngay nếu đang hiện và có mạng.
- Evidenced behavior: **Given** dữ liệu đổi ở thiết bị khác giữa lúc tải ngữ cảnh tài khoản và lần đối chiếu đầu tiên **When** lần đối chiếu đầu tiên chạy **Then** client tải lại dữ liệu bị ảnh hưởng, và xử lý chu kỳ dữ liệu mới đúng một lần.
- Evidenced behavior: **Given** một thao tác khác được xác nhận trong lúc kiểm tra trước khi ghi đang tải lại dữ liệu **When** kiểm tra kết thúc **Then** client đối chiếu lại một lần rồi cho ghi, không từ chối nhầm.
- Evidenced behavior: **Given** yêu cầu đọc tài khoản bị treo **When** quá 15 giây **Then** client báo lỗi đồng bộ, cho thử lại và không giữ mọi lần lưu chờ mãi.
- Evidenced behavior: **Given** đăng xuất thất bại vì mất phản hồi **When** người dùng vẫn ở trong ứng dụng **Then** client tiếp tục đồng bộ và phát hiện phiên đã kết thúc.

### File List

- frontend/src/api/__tests__/account.spec.ts
- frontend/src/api/account.ts
- frontend/src/components/AppShell.vue
- frontend/src/components/__tests__/AppShell.spec.ts
- frontend/src/stores/__tests__/sync.spec.ts
- frontend/src/stores/sync.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

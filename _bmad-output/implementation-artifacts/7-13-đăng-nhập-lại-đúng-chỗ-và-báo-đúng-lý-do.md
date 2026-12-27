---
story_id: "7.13"
title: Đăng nhập lại đúng chỗ và báo đúng lý do
status: done
---

# Story 7.13: Đăng nhập lại đúng chỗ và báo đúng lý do

## Story

<!-- v4:story:start -->
As a chủ tài khoản, I want đăng nhập lại được ở mọi tab, quay về đúng màn hình và biết lý do khi không vào được, So that tôi không mất bản nháp và không tưởng mình quên mật khẩu.
<!-- v4:story:end -->

## Dependencies and Readiness

<!-- v4:readiness:start -->
- result: READY; owner approved the plan on 2026-12-25 with one slice (A login, redirect and retained drafts after an expiry, HIGH, Lead).
- dependencies: Stories 7.5 and 7.11, recorded done or provisionally done on the same chain.
- prerequisites: Story 1.2 authentication and Story 7.5 reconcile after a new login. Owner decision 9 of the audit (2026-12-25), the gate may say that unsaved changes remain without revealing content.
- api: POST /login keeps its contract; the undocumented 302 for a signed-in session is gone. No new endpoint, field or problem code.
- scope: audit 2026-12-23 findings SE-01, SE-03, SE-04, SE-06, X7-10 with F-02, and Y1-01. Production hardening (F-16, F-17), the login throttle limits and a change of the server list of redirect paths are out of scope.
<!-- v4:readiness:end -->

## Acceptance Criteria

<!-- v4:ac:start -->
- AC-1: **Given** phiên hết hạn ở hai tab và người dùng đã đăng nhập lại ở một tab **When** người dùng đăng nhập ở tab kia **Then** đăng nhập thành công mà không cần tải lại trang, và bản nháp trong tab còn nguyên.
- AC-2: **Given** đăng nhập bị giới hạn số lần, hoặc server lỗi **When** client nhận phản hồi **Then** client nói phải chờ hoặc server đang lỗi, và chỉ báo sai email hoặc mật khẩu khi server từ chối thông tin đăng nhập.
- AC-3: **Given** người dùng đang ở một ghi chú, ngày hoặc challenge khi phiên hết hạn hoặc khi mở liên kết **When** đăng nhập xong **Then** client mở đúng màn hình đó; địa chỉ ngoài ứng dụng bị bỏ qua và về Hôm nay.
- AC-4: **Given** phiên đã hết hạn và còn bản nháp chưa lưu **When** màn hình hết phiên hiện **Then** màn hình nói còn thay đổi chưa lưu mà không lộ tên hay nội dung, và trình duyệt hỏi trước khi tải lại hoặc đóng trang.
- AC-5: **Given** lưu nhật ký hoặc ghi chú bị từ chối tạm thời vì token hết hạn hoặc quá nhiều yêu cầu **When** người dùng bấm lưu lại **Then** client gửi lại và không yêu cầu sửa nội dung.
<!-- v4:ac:end -->

## Tasks / Subtasks

<!-- v4:tasks:start -->
- [ ] T-1 [AC-1]: Remove the guest middleware from POST /login, so that a signed-in session may sign in again and gets the same JSON answer. Keep private.no-store, the CSRF check, the login throttle and the session regeneration.
- [ ] T-2 [AC-2]: In api/auth.ts map 422 to the wrong credentials text, 429 to a text that says to wait, using Retry-After when it is present, and other failures to a server error text. Keep the 419 text.
- [ ] T-3 [AC-3]: After a login use the redirect query of the sign-in route when it is a path of this application whose route needs a session. Accept only a value that starts with one slash, has no backslash or control character and resolves to a known private route. Otherwise use redirect_to of the server, whose list of five paths stays. Do the same in the router guard for a user who is already signed in.
- [ ] T-4 [AC-3, AC-4]: In the expired gate of AppShell link to the sign-in page with the current path. Add a function to both draft stores that says whether retained drafts of the expired session need attention, without giving their content, and use it for one line in the gate and for beforeunload.
- [ ] T-5 [AC-5]: In journalDrafts and noteDrafts treat 408, 419 and 429 as temporary. Keep the text and allow a new save at once without an edit; a refused request is final for its command, so 419 and 429 use a new command, and 408 repeats the same one because its outcome is unknown.
- [ ] T-6 [AC-1]: In the edge security checklist state that Referrer-Policy must keep same-origin referrers, for example same-origin or strict-origin-when-cross-origin, and add a signed-in account read through the public edge to the check.
- [ ] T-7 [AC-1, AC-2, AC-3, AC-4, AC-5]: Write the regression tests first and see them fail on the old code. Add a spec for LoginView, change the gate link in App.spec.ts, and test the redirect with hostile values.
<!-- v4:tasks:end -->

## Dev Notes / Implementation Notes

<!-- v4:risk:start -->
- classification: HIGH (authentication boundary and redirect after login).
- invariant: A login never leads outside the application, whatever the redirect value holds.
- invariant: Login attempts stay limited, need a CSRF token and regenerate the session ID.
- invariant: The expired screen shows no name, title, text or count that comes from private data.
- invariant: Drafts of one owner are never shown or sent for another owner.
- boundary: No new way to sign in, no longer session and no storage of drafts outside memory.
<!-- v4:risk:end -->

## References

<!-- v4:references:start -->
- product: docs/product/epics.md#story-713-đăng-nhập-lại-đúng-chỗ-và-báo-đúng-lý-do
- product: docs/product/prd.md#fr-001
- product: docs/product/prd.md#fr-005
- product: docs/product/prd.md#nfr-005
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-5--authenticated-api-is-the-only-product-write-boundary-adopted
- architecture: docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md#ad-14--client-navigation-and-private-cache-lifecycle-proposed
- ux: docs/ux/ux-spec.md#11-error-states
<!-- v4:references:end -->

## Dev Agent Record

<!-- v4:completion:start -->
### Dev Agent Record

- Finalization receipt: _bmad-output/implementation-artifacts/receipts/story-7-13/finalization.json
- Done Gate disposition: SATISFIED_WITH_DISCLOSURES

### AC Evidence / Results

- AC-1: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-13/A-verification.json (sha256:57ed84a9c73a81f07fbb1d8baf799c986eb54185b7a282cf63da19ea41f4bc0c)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-2: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-13/A-verification.json (sha256:57ed84a9c73a81f07fbb1d8baf799c986eb54185b7a282cf63da19ea41f4bc0c)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-3: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-13/A-verification.json (sha256:57ed84a9c73a81f07fbb1d8baf799c986eb54185b7a282cf63da19ea41f4bc0c)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-4: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-13/A-verification.json (sha256:57ed84a9c73a81f07fbb1d8baf799c986eb54185b7a282cf63da19ea41f4bc0c)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required
- AC-5: evidence=COVERED; mode=fallback; fallback: receipt-level PASS evidence
  Receipts: _bmad-output/implementation-artifacts/receipts/story-7-13/A-verification.json (sha256:57ed84a9c73a81f07fbb1d8baf799c986eb54185b7a282cf63da19ea41f4bc0c)
  Canonical disposition: APPLICABLE/INCOMPLETE; complete=false; disclosure=required

### Completion Notes

- Evidenced behavior: **Given** phiên hết hạn ở hai tab và người dùng đã đăng nhập lại ở một tab **When** người dùng đăng nhập ở tab kia **Then** đăng nhập thành công mà không cần tải lại trang, và bản nháp trong tab còn nguyên.
- Evidenced behavior: **Given** đăng nhập bị giới hạn số lần, hoặc server lỗi **When** client nhận phản hồi **Then** client nói phải chờ hoặc server đang lỗi, và chỉ báo sai email hoặc mật khẩu khi server từ chối thông tin đăng nhập.
- Evidenced behavior: **Given** người dùng đang ở một ghi chú, ngày hoặc challenge khi phiên hết hạn hoặc khi mở liên kết **When** đăng nhập xong **Then** client mở đúng màn hình đó; địa chỉ ngoài ứng dụng bị bỏ qua và về Hôm nay.
- Evidenced behavior: **Given** phiên đã hết hạn và còn bản nháp chưa lưu **When** màn hình hết phiên hiện **Then** màn hình nói còn thay đổi chưa lưu mà không lộ tên hay nội dung, và trình duyệt hỏi trước khi tải lại hoặc đóng trang.
- Evidenced behavior: **Given** lưu nhật ký hoặc ghi chú bị từ chối tạm thời vì token hết hạn hoặc quá nhiều yêu cầu **When** người dùng bấm lưu lại **Then** client gửi lại và không yêu cầu sửa nội dung.

### File List

- backend/routes/web.php
- backend/tests/Contract/AuthResponseContractTest.php
- backend/tests/Feature/OwnerAuthenticationTest.php
- docs/deployment/edge-security-checklist.md
- frontend/src/__tests__/App.spec.ts
- frontend/src/api/__tests__/auth.spec.ts
- frontend/src/api/auth.ts
- frontend/src/components/AppShell.vue
- frontend/src/components/ChallengeJournalEditor.vue
- frontend/src/components/NoteEditor.vue
- frontend/src/components/__tests__/AppShell.spec.ts
- frontend/src/router/__tests__/router.spec.ts
- frontend/src/router/index.ts
- frontend/src/stores/__tests__/journalDrafts.spec.ts
- frontend/src/stores/__tests__/noteDrafts.spec.ts
- frontend/src/stores/auth.ts
- frontend/src/stores/journalDrafts.ts
- frontend/src/stores/noteDrafts.ts
- frontend/src/views/LoginView.vue
- frontend/src/views/__tests__/journal.spec.ts
- frontend/src/views/__tests__/login.spec.ts
- frontend/src/views/__tests__/notes.spec.ts
- tests/e2e/note-autosave.spec.ts
- tests/e2e/routing.spec.ts

### Change Log

- Finalization recorded for Human Gate: in-progress -> review; next action complete_story.
- Human approval recorded for the exact review scope: review -> done; next action terminal.
<!-- v4:completion:end -->

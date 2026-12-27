---
schema_version: 2
story_id: "7.13"
story:
  path: _bmad-output/implementation-artifacts/7-13-đăng-nhập-lại-đúng-chỗ-và-báo-đúng-lý-do.md
  normative_digest: sha256:e070144370ed1365bdfb412784adb06aa5b084edb2ab8f84e02e34840c508f20
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:63648c4599da6f3eb5d7f437314cfd63aaf11334db02ef723cdac85b5de7d40c
sprint_key: 7-13-đăng-nhập-lại-đúng-chỗ-và-báo-đúng-lý-do
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:e070144370ed1365bdfb412784adb06aa5b084edb2ab8f84e02e34840c508f20
  approved_at: 2026-12-25
readiness:
  status: READY
  story_normative_digest: sha256:e070144370ed1365bdfb412784adb06aa5b084edb2ab8f84e02e34840c508f20
  dependency_sprint_keys: [7-5-khôi-phục-bản-nháp-sau-khi-đăng-nhập-lại, 7-11-bản-nháp-nhật-ký-và-form-đang-mở-an-toàn-sau-khôi-phục]
current_slice: A
risk:
  level: HIGH
  flags: [security, concurrency]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4, T-5, T-6, T-7]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [security, concurrency]
    scope:
      paths: [backend/routes/web.php, backend/tests/Feature/OwnerAuthenticationTest.php, backend/tests/Contract/AuthResponseContractTest.php, frontend/src/api/auth.ts, frontend/src/api/__tests__/auth.spec.ts, frontend/src/stores/auth.ts, frontend/src/stores/__tests__/auth.spec.ts, frontend/src/router/index.ts, frontend/src/router/__tests__/router.spec.ts, frontend/src/views/LoginView.vue, frontend/src/views/__tests__/login.spec.ts, frontend/src/__tests__/App.spec.ts, frontend/src/components/AppShell.vue, frontend/src/components/__tests__/AppShell.spec.ts, frontend/src/stores/journalDrafts.ts, frontend/src/stores/__tests__/journalDrafts.spec.ts, frontend/src/stores/noteDrafts.ts, frontend/src/stores/__tests__/noteDrafts.spec.ts, docs/deployment/edge-security-checklist.md, tests/e2e/routing.spec.ts, tests/e2e/note-autosave.spec.ts, frontend/src/components/ChallengeJournalEditor.vue, frontend/src/components/NoteEditor.vue, frontend/src/views/__tests__/journal.spec.ts, frontend/src/views/__tests__/journal-draft-lifecycle.spec.ts, frontend/src/views/__tests__/notes.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - OwnerAuthenticationTest proves a login with a valid session returns the JSON answer with a new session ID, a wrong password there returns 422 and leaves the present session signed in, the sixth attempt in a minute returns 429, and a hostile redirect_to still gives /today
      - auth.spec.ts proves the texts for 419, 422, 429 with and without Retry-After, 500 and a network failure
      - login.spec.ts and router.spec.ts prove a deep link with its query survives the login on wide and narrow screens, and that an absolute address, a double slash, a slash with a backslash, a control character, an encoded form, an unknown path and the sign-in page itself all lead to Hôm nay
      - AppShell.spec.ts and App.spec.ts prove the gate link carries the current path, the line about unsaved changes appears only with a retained draft and contains no content, and beforeunload is prevented in that case
      - journalDrafts.spec.ts and noteDrafts.spec.ts prove a save after 419 and after 429 sends again without an edit and with a new command, and after 408 with the same command
      - journal.spec.ts and notes.spec.ts prove the save button of the journal and the retry button of the note send again after a 419 and a 429 without an edit
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including two tabs of one browser whose session ends, a login in the first and then in the second, where the draft of the second tab is saved
    baseline_commit: 2be9c65c2199f0238b57a9f9513666bc891014b4
    checkpoint_commit: b41f230a4eb16e81f73a73a410f2defdf433f6dc
    subject_digest: sha256:f3d16aec6200bd62873851151e1697039c2be03044c2b9f01065122a9c7a3c64
    changed_paths_sha256: sha256:d6595035a920056eff9e3e71522a9f34ed9d9a6b23f0b2e5a2b41c2679ef46a8
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-13/A-implementation.json
        digest: sha256:298f148652b5d5e5d31ad7a08f4170661577b6a0f348437c5a287b37987730b7
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-13/A-verification.json
        digest: sha256:57ed84a9c73a81f07fbb1d8baf799c986eb54185b7a282cf63da19ea41f4bc0c
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-13/A-review.json
        digest: sha256:efbd8ea49fabb9a4d961529cc05cd25edb3d0e8a523caabb7e523dbbbb610113
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 24 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: b41f230a4eb16e81f73a73a410f2defdf433f6dc
      risk_context_digest: sha256:9e2e8cac04ea167ce031c6d179f4aadd65b8b80dc216ea08680c1a759ec7f5d9
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-13/finalization.json
  receipt_digest: sha256:cba298b264a00b8cdf0fb31b4c21086454789d2dc73172d4b9469cae79f53185
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:90c2d5d31db7989dae1098dca1d233be09466972ea3b3670ea7004e25eee49ba
  implementation_commit_set_digest: sha256:c54c94b8c39662d5be22954974d213a9a229833da9ec136c2aee9a18509123ff
  final_scoped_tree_digest: sha256:6d2bcfc8d7a0a370b688a2856f0509a7c5c4c3a8190c4279987dd06416c67cd3
  prepared_from_head: bbb50a22e9a700e97eaabf7b3c33cd7b23fa6cb2
human_approval:
  schema_version: 1
  story_id: "7.13"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-27T02:38:56.875Z"
  story_normative_digest: "sha256:e070144370ed1365bdfb412784adb06aa5b084edb2ab8f84e02e34840c508f20"
  finalization_receipt_digest: "sha256:cba298b264a00b8cdf0fb31b4c21086454789d2dc73172d4b9469cae79f53185"
  done_gate_summary_digest: "sha256:ca899bbc3b0d1c523d1dc763c393419419498866b36569776143c78b586b59bb"
  scope_paths_digest: "sha256:90c2d5d31db7989dae1098dca1d233be09466972ea3b3670ea7004e25eee49ba"
  implementation_commit_set_digest: "sha256:c54c94b8c39662d5be22954974d213a9a229833da9ec136c2aee9a18509123ff"
  final_scope_digest: "sha256:6d2bcfc8d7a0a370b688a2856f0509a7c5c4c3a8190c4279987dd06416c67cd3"
  final_scoped_tree_digest: "sha256:6d2bcfc8d7a0a370b688a2856f0509a7c5c4c3a8190c4279987dd06416c67cd3"
  approved_review_head: "5cf870c4f4b7c84fd9231cecb935392c15327dc4"
  approved_commit: "5cf870c4f4b7c84fd9231cecb935392c15327dc4"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.13 execution plan

One Lead slice, package P11 of the audit fix plan. It changes the authentication
boundary, so the review includes the security checks named in the obligations. The causes
were confirmed by reading the code at 1e7027b1; the audit reproduced SE-01.

T-1 removes a middleware instead of adding a JSON branch for signed-in users. The
controller already regenerates the session on every successful login, and there is only
one owner. A failed attempt does not end the session that is already valid.

The server list of five redirect paths stays as the fallback, so the contract does not
change (Y1-01).

Scope review of 2026-12-26 at 77481bd2: the two editors decide by the kind of the error whether
a retry button shows (isRetryable in ChallengeJournalEditor, canRetry in NoteEditor), so AC-5
needs them and their view specs besides the two stores.

---
schema_version: 2
story_id: "7.1"
story:
  path: _bmad-output/implementation-artifacts/7-1-ghi-done-đúng-ngày-và-không-lặp-lệnh-cũ.md
  normative_digest: sha256:e68d4e0763370f87c2a98c8da6349f0460d2134113b07a94c89d577475e080db
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:b762b413afd3bf0d355e9f6f06b0e5bd5fff5022c4ec76057ed45577ec178111
sprint_key: 7-1-ghi-done-đúng-ngày-và-không-lặp-lệnh-cũ
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:e68d4e0763370f87c2a98c8da6349f0460d2134113b07a94c89d577475e080db
  approved_at: 2026-12-24
readiness:
  status: READY
  story_normative_digest: sha256:e68d4e0763370f87c2a98c8da6349f0460d2134113b07a94c89d577475e080db
  dependency_sprint_keys: [6-4-khóa-ghi-và-phục-hồi-sau-kết-quả-import-chưa-rõ]
current_slice: A
risk:
  level: HIGH
  flags: [concurrency, idempotency]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4, T-5, T-6]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [concurrency, idempotency]
    scope:
      paths: [frontend/src/stores/sync.ts, frontend/src/stores/__tests__/sync.spec.ts, frontend/src/views/TodayView.vue, frontend/src/views/__tests__/today.spec.ts, frontend/src/views/__tests__/account-time.spec.ts, frontend/src/views/CalendarView.vue, frontend/src/views/__tests__/calendar.spec.ts, frontend/src/components/CalendarMonthGrid.vue, frontend/src/components/__tests__/CalendarMonthGrid.spec.ts, frontend/src/components/TodayEvents.vue, frontend/src/components/__tests__/TodayEvents.spec.ts, frontend/src/components/ChallengeWeekHistory.vue, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, frontend/src/components/ChallengeJournalEditor.vue, frontend/src/views/__tests__/journal.spec.ts, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, tests/e2e/done-conflict.spec.ts, tests/e2e/challenge-history.spec.ts, tests/e2e/calendar-done.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - sync.spec.ts proves a poll with the same revision and a new account_date refetches the challenges queries, an unchanged date does not, and a failed refetch after a day change is retried on the next poll and refuses writes until it succeeds
      - today.spec.ts proves the rows move to the new day and Done writes the new day, a day change found during the preflight sends no completion request and shows the new-day message, the next click sends the new day with a new command ID, and a failed Done of the old day names that day without a retry button
      - today.spec.ts proves Done after a saved Done that another device undid sends a new command ID with the new base version, a retry after a network failure with the same epoch, date and base version resends the identical command, a changed base version gets a new ID, and a failed Done whose row is refetched as Done shows neither the error nor the retry button
      - ChallengeWeekHistory.spec.ts proves a saved Done followed by an undo refused by the write fence is retried with a new command ID, a retry after an unknown outcome keeps its ID and base version, and the not-applied text disappears when the store closes the conflict
      - calendar.spec.ts, CalendarMonthGrid.spec.ts and ChallengeWeekHistory.spec.ts prove with a real QueryClient that after viewing one day, month or week, moving to another and refetching all challenges queries, returning shows the data of the first one and the next-week button still works
      - journal.spec.ts, TodayEvents.spec.ts, calendar.spec.ts and CalendarMonthGrid.spec.ts prove a refetch of an inactive journal or event key requests the date in that key
      - today.spec.ts, ChallengeWeekHistory.spec.ts and notes.spec.ts prove a success answer of an old data epoch that arrives after the epoch changed leaves the challenge lists, the notebook list and the selection as the new epoch shows them, with no saved label and nothing left saving, and a late conflict of the old epoch records no conflict
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including done-conflict.spec.ts (Today opened with the account and challenge reads answered as yesterday, then released, shows the new day without a reload and Done is stored for the real account day; Done, undone on the other device, then Done again is saved) and calendar-done.spec.ts (the Done list of a day is still right after another device changed data while the next day was shown)
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: fdba14a439b8f9eac9f4720c867a873be8404d41
        checkpoint_commit: 9bc80871223584e43faf05126c2ced525b9e50dd
        subject_digest: sha256:598abd1b9b38ec1d596e193e5aafff60816323c8d438a43fdc52f85472a7d8d4
        changed_paths_sha256: sha256:885c4c13853cf9f2cd964f79f65a41166332ac82478b69e67b8008198cd604d3
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-7-1/A-implementation.json
            digest: sha256:c99fd44e11013799572a06a2aaddab2d128d2444f7a2e07f8e3b5b67f45446de
    current_attempt:
      attempt_id: 2
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-7-1/A-implementation-attempt-2.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-7-1/A-verification-attempt-2.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-7-1/A-review-attempt-2.json
    baseline_commit: cf5e8b11f366e867f26ac9ebfbf122ac452cbb88
    checkpoint_commit: e39ddf10f3df92bff968e9d2171d86784eaf6096
    subject_digest: sha256:598abd1b9b38ec1d596e193e5aafff60816323c8d438a43fdc52f85472a7d8d4
    changed_paths_sha256: sha256:89e062a7cb6712e3cea9f5c335a51d168f1dcc3b5e0ecf0ab6514e8fa500e78a
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-1/A-implementation-attempt-2.json
        digest: sha256:acab51026c66c71c500577a50ea0167af59f71eb105658a197a7c3a78e56c8da
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-1/A-verification-attempt-2.json
        digest: sha256:2c866c30b85be74bf5918de0d0e5340e53bf41dcfda1d8f4f16eb0685e4b5ed3
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-1/A-review-attempt-2.json
        digest: sha256:6dd5105ce0db2baa634ff572516168aa1608986c2146aebf25e25ae640ca3410
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 2 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: e39ddf10f3df92bff968e9d2171d86784eaf6096
      risk_context_digest: sha256:83a08356adc3ab73147744342d0f86a264320a9f9dcf0b095133eb2f770ce196
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-1/finalization.json
  receipt_digest: sha256:157e2dad940040a516b795aae2ebf0e495b457b9b546e8d2a738c7c8ee9877a1
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:2484d6348dcc530160f13cdb61b036afe733fa588ce757732aa845c633f4877b
  implementation_commit_set_digest: sha256:9e54fca200b0ce9fa9167d9cb59362f310183994ac345f269dd059fc8cb0e1df
  final_scoped_tree_digest: sha256:e5df786f252cba8cdcc287e2ad72e94266ded3c17f032970f33451174ece7beb
  prepared_from_head: 55f48940a23091a6d8500904cb5fab59ec6b18ae
human_approval:
  schema_version: 1
  story_id: "7.1"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-24T04:50:58.310Z"
  story_normative_digest: "sha256:e68d4e0763370f87c2a98c8da6349f0460d2134113b07a94c89d577475e080db"
  finalization_receipt_digest: "sha256:157e2dad940040a516b795aae2ebf0e495b457b9b546e8d2a738c7c8ee9877a1"
  done_gate_summary_digest: "sha256:bd30e3ea849a0fcdf87e31380c777aa3db45e77991b680fa7083001447f13fef"
  scope_paths_digest: "sha256:2484d6348dcc530160f13cdb61b036afe733fa588ce757732aa845c633f4877b"
  implementation_commit_set_digest: "sha256:9e54fca200b0ce9fa9167d9cb59362f310183994ac345f269dd059fc8cb0e1df"
  final_scope_digest: "sha256:e5df786f252cba8cdcc287e2ad72e94266ded3c17f032970f33451174ece7beb"
  final_scoped_tree_digest: "sha256:e5df786f252cba8cdcc287e2ad72e94266ded3c17f032970f33451174ece7beb"
  approved_review_head: "b1a57942968017c8cf41b09bc8589847828dbb83"
  approved_commit: "b1a57942968017c8cf41b09bc8589847828dbb83"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.1 execution plan

One Lead slice fixes seven audit findings that belong together: the PR-01 fix adds a
refetch of the challenges queries at midnight, and that refetch is exactly what
triggers CA-01, so they cannot ship apart.

Why one slice and not a store slice plus a UI slice: ChallengeJournalEditor.vue is
covered by the journal-frontend map, which anchors sync.ts. With sync.ts changed in
an earlier slice of the same Story, the later slice's verification would stop with
UNEXPLAINED_DRIFT (known kernel gap, seen in Story 6.4 slice B). The changes are
small, so one slice is also cheaper.

The concurrency and idempotency flags turn soft test scope off, so every spec that
may need an edit is listed. A trial of the fixes on a scratch copy of cd36f481
passed the unit suite with no existing test of this Story changed.

Lead decisions for the owner to confirm with planning approval:
1. After midnight a failed Done of the old day is shown with that date and a pointer
   to the challenge detail, without "Thử lại". A retry there would mark the new day.
2. The week history does not jump to the new day by itself, so a journal being typed
   stays on its day.
3. The two new messages in T-1 and T-5.
4. A late conflict answer of an old data epoch is dropped as well. The audit only
   named late success answers (Y5-01).

Not fixed here, on purpose: the event watchers (AR-01) that hide CA-02 stay until
package P7, where both change together.

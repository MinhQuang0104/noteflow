---
schema_version: 2
story_id: "7.12"
story:
  path: _bmad-output/implementation-artifacts/7-12-trạng-thái-trống-focus-và-màn-hình-nhỏ.md
  normative_digest: sha256:58c3841d234c9b06b2d1da32833feb9b3eb96651cb693b121a14df30c3f5ba6f
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:09ba4956b0107bf7084f948689ec2322137f34d4e5da380840a8afd68b945bdc
sprint_key: 7-12-trạng-thái-trống-focus-và-màn-hình-nhỏ
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:58c3841d234c9b06b2d1da32833feb9b3eb96651cb693b121a14df30c3f5ba6f
  approved_at: 2026-12-25
readiness:
  status: READY
  story_normative_digest: sha256:58c3841d234c9b06b2d1da32833feb9b3eb96651cb693b121a14df30c3f5ba6f
  dependency_sprint_keys: [7-11-bản-nháp-nhật-ký-và-form-đang-mở-an-toàn-sau-khôi-phục]
current_slice: A
risk:
  level: MEDIUM
  flags: []
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4, T-5, T-6, T-7, T-8, T-9]
    depends_on: []
    executor: lead
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, frontend/src/views/TodayView.vue, frontend/src/views/__tests__/today.spec.ts, frontend/src/views/CalendarView.vue, frontend/src/views/__tests__/calendar.spec.ts, frontend/src/views/ChallengesView.vue, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/components/NoteEditor.vue, frontend/src/components/NoteMoveDialog.vue, frontend/src/components/__tests__/NoteMoveDialog.spec.ts, frontend/src/components/EventFormDialog.vue, frontend/src/components/__tests__/EventFormDialog.spec.ts, frontend/src/components/TodayEvents.vue, frontend/src/components/__tests__/TodayEvents.spec.ts, frontend/src/components/CalendarMonthGrid.vue, frontend/src/components/__tests__/CalendarMonthGrid.spec.ts, frontend/src/components/ChallengeWeekHistory.vue, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, frontend/src/components/ChallengeProgressSummary.vue, frontend/src/components/__tests__/ChallengeProgressSummary.spec.ts, frontend/src/components/ChallengeJournalEditor.vue, frontend/src/views/__tests__/journal.spec.ts, tests/e2e/responsive.spec.ts, tests/e2e/quick-note.spec.ts, tests/e2e/calendar-month.spec.ts, tests/e2e/today-events.spec.ts, tests/e2e/challenges.spec.ts, tests/e2e/notebooks.spec.ts, tests/e2e/note-move-delete.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - the specs of CalendarView, TodayEvents, CalendarMonthGrid, TodayView and NotesView prove with onlineManager offline, with a pending and with a failed first load that no empty text appears, and that it does appear after an empty success
      - the same specs prove rows and Done buttons stay after a failed refetch, together with a message and a retry
      - challenges.spec.ts proves the loading, error and not-found texts for a selected ID
      - notes.spec.ts proves a notebook delete leaves the focus on the notebook above also when that notebook has notes, with a cached and with a late list, that a new note still gets the focus, and that a client ID in the location is replaced on the first render
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including in the phone project a move dialog with 20 notebooks whose confirm button is in the viewport, an event form at 740 by 360 whose title and submit button can be scrolled to, and a challenge chosen from a long list whose heading is visible and focused
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: 3f98a076620268bc9366900bde7d3d0472e05144
        checkpoint_commit: 6f189ace1b1497c7909b2fb94c06e1de654fbd02
        subject_digest: sha256:aad1cbb6070f15b247feed92ba129685783cd3fa4a3e810c50c3582bfff73760
        changed_paths_sha256: sha256:bba5fd028491ceee57f63112e0ef4721c2566c6d027f1e8e84eae7541c68ffa9
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-7-12/A-implementation.json
            digest: sha256:ff35ebbf1ca2c23c9519cbe1b404565514e022463a9dcefb9227d90c0f87eb6c
      - attempt_id: 2
        status: checkpointed
        baseline_commit: 71d74258a5ef7fc6e7d46f476de79839dbdc29b4
        checkpoint_commit: 3624b782560c2fd1f681600ce06a4b78e699772f
        subject_digest: sha256:aad1cbb6070f15b247feed92ba129685783cd3fa4a3e810c50c3582bfff73760
        changed_paths_sha256: sha256:f5a7b02104b8a4db920eeec3bac9c2164a979647b2bbeec8976954484c9f4f99
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-7-12/A-implementation-attempt-2.json
            digest: sha256:d50f9fefceeb2351c6f021ff603d8c328e28a04fc1727a997b4be370804d96da
    current_attempt:
      attempt_id: 3
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-7-12/A-implementation-attempt-3.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-7-12/A-verification-attempt-3.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-7-12/A-review-attempt-3.json
    baseline_commit: 73654919592b85f319c5a35154d4579de7834fae
    checkpoint_commit: 18f6515c46fc78397d15081110c2a8a214ddcd5a
    subject_digest: sha256:aad1cbb6070f15b247feed92ba129685783cd3fa4a3e810c50c3582bfff73760
    changed_paths_sha256: sha256:d9391b75cf31595ffc9cdc11dc935ee2590afb15120f207e76e83f076080fc0a
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-12/A-implementation-attempt-3.json
        digest: sha256:01222cc3e797a4be7100175c0d1f3597da9464762073e25dfd892cf8b5478569
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-12/A-verification-attempt-3.json
        digest: sha256:3542918da320e117c848b6442eb05e3f89d5c34225b557ca1cf6674a594d3c71
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-12/A-review-attempt-3.json
        digest: sha256:8cae203630d821ce60b885b9583760e0fa6516e4543d4e1e1df1b4a642ffb9ab
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the MEDIUM slice, 6 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 18f6515c46fc78397d15081110c2a8a214ddcd5a
      risk_context_digest: sha256:4b4419c42dd10eae898e250b40debc96c02fdbc1a2b4a5f18002d15aed628385
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-12/finalization.json
  receipt_digest: sha256:6f2cec40a61b7415de1e8dd50d72c1f1190b3e6a65f78417ffb30c3bf9652300
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:1a9ca6a76788090548249f1e6a8ce6943e34fa6347a489c951cae1a5f1c17417
  implementation_commit_set_digest: sha256:08e77afa6590c315f4201f9c734551218929425863fa2a73bb26d6f7781361f5
  final_scoped_tree_digest: sha256:59077e8efca1677d517b137b19a68412a7c143b328c8c1da794e5b36decde296
  prepared_from_head: 13e45f36ab651d08bfe28a043db346420025868e
human_approval:
  schema_version: 1
  story_id: "7.12"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-26T04:03:53.966Z"
  story_normative_digest: "sha256:58c3841d234c9b06b2d1da32833feb9b3eb96651cb693b121a14df30c3f5ba6f"
  finalization_receipt_digest: "sha256:6f2cec40a61b7415de1e8dd50d72c1f1190b3e6a65f78417ffb30c3bf9652300"
  done_gate_summary_digest: "sha256:4e926adc36eb0f77700d0e357b030f91effccda57e4976eb8319c23b9885053e"
  scope_paths_digest: "sha256:1a9ca6a76788090548249f1e6a8ce6943e34fa6347a489c951cae1a5f1c17417"
  implementation_commit_set_digest: "sha256:08e77afa6590c315f4201f9c734551218929425863fa2a73bb26d6f7781361f5"
  final_scope_digest: "sha256:59077e8efca1677d517b137b19a68412a7c143b328c8c1da794e5b36decde296"
  final_scoped_tree_digest: "sha256:59077e8efca1677d517b137b19a68412a7c143b328c8c1da794e5b36decde296"
  approved_review_head: "952a30d59414c10f273b9098d951eacd1f931c22"
  approved_commit: "952a30d59414c10f273b9098d951eacd1f931c22"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.12 execution plan

One Lead slice, package P10 of the audit fix plan. The causes were confirmed by reading
the code at 1e7027b1; the audit reproduced X3-01 and X3-03. No trial was made.

The heading of the detail gets the focus only after an action of the owner. A link or a
reload on a phone keeps the page at its top, so that a screen reader starts there.

Plan maintenance 1 (2026-12-26) adds ChallengeWeekHistory.vue, ChallengeProgressSummary.vue,
ChallengeJournalEditor.vue and their specs, for F-1 and F-2 of the second AI review. AC-1 and
AC-2 name challenge data, and these panels show it. This replaces the resolution of F-2 in the
first review, which kept them out. Without data they show an offline text while the query is
paused, and the journal only when there is no draft record either. After a failed refetch the
week history and the progress summary keep their data below a message with a retry.

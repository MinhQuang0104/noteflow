---
schema_version: 2
story_id: "7.8"
story:
  path: _bmad-output/implementation-artifacts/7-8-thấy-thay-đổi-của-thiết-bị-khác-mà-không-tải-lại-trang.md
  normative_digest: sha256:04872aa8544cb9949f6388199d99938e4454665738e3482c232f308a284750fe
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:a7338127aad0254bc9f6f64ca1bdab7359ab1bf20f318340b838baf8c171e3d6
sprint_key: 7-8-thấy-thay-đổi-của-thiết-bị-khác-mà-không-tải-lại-trang
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:04872aa8544cb9949f6388199d99938e4454665738e3482c232f308a284750fe
  approved_at: 2026-12-25
readiness:
  status: READY
  story_normative_digest: sha256:04872aa8544cb9949f6388199d99938e4454665738e3482c232f308a284750fe
  dependency_sprint_keys: [7-7-đồng-bộ-đúng-ngay-khi-mở-ứng-dụng]
current_slice: A
risk:
  level: HIGH
  flags: [concurrency, shared_boundary]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4, T-5, T-6, T-7]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [concurrency, shared_boundary]
    scope:
      paths: [frontend/src/stores/sync.ts, frontend/src/stores/__tests__/sync.spec.ts, frontend/src/stores/noteDrafts.ts, frontend/src/stores/__tests__/noteDrafts.spec.ts, frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, frontend/src/views/CalendarView.vue, frontend/src/views/__tests__/calendar.spec.ts, frontend/src/views/__tests__/today.spec.ts, frontend/src/components/TodayEvents.vue, frontend/src/components/__tests__/TodayEvents.spec.ts, frontend/src/components/CalendarMonthGrid.vue, frontend/src/components/__tests__/CalendarMonthGrid.spec.ts, tests/e2e/note-conflict.spec.ts, tests/e2e/calendar-done.spec.ts, tests/e2e/note-move-delete.spec.ts, tests/e2e/cross-device-sync.spec.ts, tests/e2e/responsive.spec.ts, tests/e2e/events.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - sync.spec.ts proves a higher revision invalidates the four lists, an equal one requests nothing, a failed list refetch leaves the sync state synced and writes allowed, and only the failed list is read again after the next reconcile
      - sync.spec.ts proves an acknowledgement two revisions ahead refreshes the four lists and one that is one ahead requests none of them, and that inactive challenge queries are stale but not fetched
      - the specs of TodayEvents, CalendarMonthGrid and CalendarView prove a new account context with the same revision requests nothing
      - notes.spec.ts proves with the focus in the editor that a refetch without the open clean note, or without its notebook, opens no other note, shows the notice, moves the focus out of the editor, and that further key events change no draft, on wide and narrow screens
      - notes.spec.ts proves a delete by this device still opens the neighbour and that a first load still opens the newest note
      - noteDrafts.spec.ts proves a list answer requested before a delete, move or create does not bring back or drop the note, also for the first load of a list, and that a create acknowledged while NotesView is not mounted updates the list and the note count
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including two devices without any reload for a note edit, a note delete, a notebook rename, an event and an archived challenge
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: aa2c2dd6c5a81dc8b1968d8ec082ab966ad4f528
        checkpoint_commit: 3628048b2e85fa45b01d69397627beab989b374f
        subject_digest: sha256:5998fdd9fef138b486ef63c5bd4704b467d3858e9db13f6804726040bb37e707
        changed_paths_sha256: sha256:1f622ed2b8335778a98f1cf360a0a2035360553fae9dbd0235a8bae441feed4a
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-7-8/A-implementation.json
            digest: sha256:f20198b9cb73ba287335c0c0c46bfd3695341470f69b7701196f069ed009839d
      - attempt_id: 2
        status: checkpointed
        baseline_commit: 65c3173dd523bd84e56357d78ae86115e2fcda50
        checkpoint_commit: 0220ef5daea386ff181f2954af61013dfd0992b9
        subject_digest: sha256:5998fdd9fef138b486ef63c5bd4704b467d3858e9db13f6804726040bb37e707
        changed_paths_sha256: sha256:f62a5ab24e0c304ed2957c156ee39c237657eeb13c4ea6a75fbd3bdbf3524686
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-7-8/A-implementation-attempt-2.json
            digest: sha256:3fde06120270b1934129077e69521868719e4a53ecfd682462c3ede563a89332
    current_attempt:
      attempt_id: 3
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-7-8/A-implementation-attempt-3.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-7-8/A-verification-attempt-3.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-7-8/A-review-attempt-3.json
    baseline_commit: 8ec322e84f949ed327edfdf4a71c3a799f23b5ce
    checkpoint_commit: 879f253cdbbaa58bba72e12981d4a68eb2c1de99
    subject_digest: sha256:5998fdd9fef138b486ef63c5bd4704b467d3858e9db13f6804726040bb37e707
    changed_paths_sha256: sha256:fd29e52500f4cb026d79ce31de90fdce07f07cd24cedc22e9eb6664ff87e00f0
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-8/A-implementation-attempt-3.json
        digest: sha256:fa13860fa134f89b62a10cc43215c7de523d56e2f88a0df16282cf695c07a673
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-8/A-verification-attempt-3.json
        digest: sha256:a1cfc7dfe7c4448322e0d566a5cb8a7f5e3c909bf3e29feb915ce8565ef6ef60
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-8/A-review-attempt-3.json
        digest: sha256:44dbb47578aaf88e109a2f8338f91b40e0f0b24ccd56d1180e9f5b6a967a782d
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the HIGH slice, 2 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 879f253cdbbaa58bba72e12981d4a68eb2c1de99
      risk_context_digest: sha256:40eac4661d27441b51baa2867b8925b5448d0524bd490af96035f32ee676559e
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-8/finalization.json
  receipt_digest: sha256:d9eb4306dc3b07090bd7b03c53e3a4178f20751780ef11fcf94b614602e40347
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:58a862524f9760f6e5cf59e01821bffc963c10447a434ccadbd79ae187de5f88
  implementation_commit_set_digest: sha256:ffb8b340dedd125c350845be51231bb80c48a390367d4e7cee8f66cc12fb624a
  final_scoped_tree_digest: sha256:0af39b2b1bf4eb5e012e384119768e734f22c4162e4a9a7c73304e17be57d2ca
  prepared_from_head: db6a81bdbd95a638163c647dbdf7aa29db46c30f
human_approval:
  schema_version: 1
  story_id: "7.8"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-26T04:02:31.509Z"
  story_normative_digest: "sha256:04872aa8544cb9949f6388199d99938e4454665738e3482c232f308a284750fe"
  finalization_receipt_digest: "sha256:d9eb4306dc3b07090bd7b03c53e3a4178f20751780ef11fcf94b614602e40347"
  done_gate_summary_digest: "sha256:11ceb87fb4e99162cc4448db9c301f276a279a70b42d0075e6c9974bfcb09e27"
  scope_paths_digest: "sha256:58a862524f9760f6e5cf59e01821bffc963c10447a434ccadbd79ae187de5f88"
  implementation_commit_set_digest: "sha256:ffb8b340dedd125c350845be51231bb80c48a390367d4e7cee8f66cc12fb624a"
  final_scope_digest: "sha256:0af39b2b1bf4eb5e012e384119768e734f22c4162e4a9a7c73304e17be57d2ca"
  final_scoped_tree_digest: "sha256:0af39b2b1bf4eb5e012e384119768e734f22c4162e4a9a7c73304e17be57d2ca"
  approved_review_head: "5a7ddc437cb05bb806f377f9823f6996312bb5a7"
  approved_commit: "5a7ddc437cb05bb806f377f9823f6996312bb5a7"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.8 execution plan

One Lead slice, package P7 of the audit fix plan.

A trial on a scratch copy of 1e7027b1 covered T-1 to T-5 and the restart of a running
list request. It confirmed a hazard that the audit did not list. When another device
deletes the open note, the view opens the first note of the list in the same text area,
which keeps the focus, and the next keys were written into that other note. NT-06 would
make this common, because lists then refresh by themselves. That is why T-5 is part of
this Story and must not be split off.

In the trial eight existing tests changed their result for a reason that this Story
intends. Four in sync.spec.ts name the exact refetch calls ("detects higher revision",
S14-F02, S14-F04 and "ignores a lower same-epoch ACK"). Three pin the removed watchers.
One in notes.spec.ts ("drops the draft silently") expects the first note to open. Two
more sync tests failed only as a consequence of those and passed when run alone. The
retry of a failed list, the narrow screen, T-6 for creates and all e2e cases were not
part of the trial.

Lead decision, confirmed by the owner on 2026-12-25: when the open note is
deleted or moved on another device, no other note opens by itself. A notice says why.

Plan maintenance 2 (2026-12-25) adds tests/e2e/calendar-done.spec.ts. Its Story 7.1 AC-4
test waits for a poll to reload a day that is not shown, which T-2 ends on purpose. Only the
moment of the reload may change in that test. It must still prove that both days list exactly
their own Done challenges after the owner goes back to the first day.

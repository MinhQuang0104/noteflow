---
schema_version: 2
story_id: "7.17"
story:
  path: _bmad-output/implementation-artifacts/7-17-danh-sách-ghi-chú-và-giao-diện-dễ-tiếp-cận.md
  normative_digest: sha256:b1b03da942b34da1e5b2a96a227199487a1de89b28b92e2f3dd0a35315565612
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:14348e89ff33d63dc3e39d4aaf5ea2f7dc9ffc43d8f4bf3c25019bc29c5771f2
sprint_key: 7-17-danh-sách-ghi-chú-và-giao-diện-dễ-tiếp-cận
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:b1b03da942b34da1e5b2a96a227199487a1de89b28b92e2f3dd0a35315565612
  approved_at: 2026-12-25
readiness:
  status: READY
  story_normative_digest: sha256:b1b03da942b34da1e5b2a96a227199487a1de89b28b92e2f3dd0a35315565612
  dependency_sprint_keys: [7-16-câu-báo-rõ-ràng-khi-thao-tác-hỏng-hoặc-chưa-rõ-kết-quả]
current_slice: A
risk:
  level: MEDIUM
  flags: []
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4, T-5, T-6, T-7]
    depends_on: []
    executor: lead
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/views/NotesView.vue, frontend/src/views/__tests__/notes.spec.ts, frontend/src/stores/noteDrafts.ts, frontend/src/stores/__tests__/noteDrafts.spec.ts, frontend/src/components/AppShell.vue, frontend/src/components/__tests__/AppShell.spec.ts, frontend/src/views/ChallengesView.vue, frontend/src/views/__tests__/challenges.spec.ts, frontend/src/components/NoteEditor.vue, frontend/src/components/ChallengeJournalEditor.vue, frontend/src/components/ChallengeWeekHistory.vue, frontend/src/components/__tests__/ChallengeWeekHistory.spec.ts, frontend/src/components/CalendarMonthGrid.vue, frontend/src/components/__tests__/CalendarMonthGrid.spec.ts, frontend/src/router/index.ts, frontend/src/router/__tests__/router.spec.ts, tests/e2e/notebooks.spec.ts, tests/e2e/quick-note.spec.ts, tests/e2e/responsive.spec.ts, tests/e2e/routing.spec.ts, frontend/src/views/TodayView.vue, frontend/src/views/__tests__/today.spec.ts, frontend/src/views/__tests__/journal.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - notes.spec.ts proves the last note of a notebook opens again, a link to a missing note shows the notice and opens none, the arrow keys stop at both ends, a moved row keeps the focus, and a notebook create after a failed list asks for the list
      - noteDrafts.spec.ts proves the same table of blank characters as NoteLabelTest in the backend
      - AppShell.spec.ts proves a normal poll leaves the live region unchanged, offline and error are announced, and the open section has aria-current on a detail page too
      - challenges.spec.ts and notes.spec.ts prove an empty name focuses the field, which is marked invalid and described by its error
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including the size of the notebook buttons at 320 px and the computed contrast of the changed texts
    baseline_commit: ece403d0dea2f43094137b661878562a19eee719
    checkpoint_commit: a2c8a5640b2dcd8953e78806612ff0505a354695
    subject_digest: sha256:13597fa472d080a54f6b0e3408d13a1d389ca7683208c96083adf0aa2ee616c1
    changed_paths_sha256: sha256:b298a8a819270d3c3d2e53f7c5f7950e93456cadd0c852c3d8a1cb0ea2e1f153
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-17/A-implementation.json
        digest: sha256:17ae769e590323628c32db1d92a6aa0d5fe1e196b4837b527ff7061128a4d912
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-17/A-verification.json
        digest: sha256:8d5a8b88afa68774702e97c2c7db525b2e098a118bc0400b62c4fc62e017eea7
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-17/A-review.json
        digest: sha256:c66184d595f78869f82f96bbf9a58110af7cab4390c92192f1eceff19c7c67b9
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the MEDIUM slice, 20 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: a2c8a5640b2dcd8953e78806612ff0505a354695
      risk_context_digest: sha256:4b4419c42dd10eae898e250b40debc96c02fdbc1a2b4a5f18002d15aed628385
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-17/finalization.json
  receipt_digest: sha256:75ff4fc6dc0c3868a6bc9c4b3aa540c9456312590be348a6d45614571b8a51f1
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:0e82f18cbaeffcf4f757d31bdf8125e9d8dd52fba254f62110444bc60752aca5
  implementation_commit_set_digest: sha256:57c10d71111bfa629fc9ffb5df98efc3386d7db77c1e9c216f8789aae8d38508
  final_scoped_tree_digest: sha256:05a82ef46b676b8553a9ba005db26c389a4f85a568c4b33abf1887da063b6c66
  prepared_from_head: d6aa31edca1a3c1dc9fd9a2eb8f1465ed98b8181
human_approval:
  schema_version: 1
  story_id: "7.17"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-27T02:40:13.148Z"
  story_normative_digest: "sha256:b1b03da942b34da1e5b2a96a227199487a1de89b28b92e2f3dd0a35315565612"
  finalization_receipt_digest: "sha256:75ff4fc6dc0c3868a6bc9c4b3aa540c9456312590be348a6d45614571b8a51f1"
  done_gate_summary_digest: "sha256:625b883935899526bf599643e5af5f22d01c27b6d3525cb9add1a6949bc88e9b"
  scope_paths_digest: "sha256:0e82f18cbaeffcf4f757d31bdf8125e9d8dd52fba254f62110444bc60752aca5"
  implementation_commit_set_digest: "sha256:57c10d71111bfa629fc9ffb5df98efc3386d7db77c1e9c216f8789aae8d38508"
  final_scope_digest: "sha256:05a82ef46b676b8553a9ba005db26c389a4f85a568c4b33abf1887da063b6c66"
  final_scoped_tree_digest: "sha256:05a82ef46b676b8553a9ba005db26c389a4f85a568c4b33abf1887da063b6c66"
  approved_review_head: "0c85a6312a72e54ef4732d2700b67f63d68a31bc"
  approved_commit: "0c85a6312a72e54ef4732d2700b67f63d68a31bc"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.17 execution plan

One Lead slice, the second part of package P14 of the audit fix plan. All findings have
the severity LOW except AR-04 and AR-08. The causes were taken from the audit and checked
by reading at 1e7027b1; no trial was made.

Scope review of 2026-12-26 at 77481bd2: these texts are below 4.5:1 today. text-slate-400 in
CalendarMonthGrid, ChallengeJournalEditor, ChallengeWeekHistory, ChallengesView, NotesView and
TodayView, and text-emerald-600 in NoteEditor and TodayView. Decorative signs may stay.
Two parts exist since Stories 7.8 and 7.12 and need at most a test: handleCreateSubmit in
NotesView loads the notebook list again when none is loaded (T-3), and the challenge lists
have aria-current (T-4).

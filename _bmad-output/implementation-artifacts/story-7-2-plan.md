---
schema_version: 2
story_id: "7.2"
story:
  path: _bmad-output/implementation-artifacts/7-2-giữ-chữ-đang-gõ-và-hiện-đúng-trạng-thái-chưa-lưu.md
  normative_digest: sha256:fb954574b111c53dcb0d449cbd5e3881ed01e21980c11f07fc0cc5eb3a11424e
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:4d290824f540661498a565e8affd6ee14d58751c42addc9f7863e3f34fc4ace0
sprint_key: 7-2-giữ-chữ-đang-gõ-và-hiện-đúng-trạng-thái-chưa-lưu
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:fb954574b111c53dcb0d449cbd5e3881ed01e21980c11f07fc0cc5eb3a11424e
  approved_at: 2026-12-24
readiness:
  status: READY
  story_normative_digest: sha256:fb954574b111c53dcb0d449cbd5e3881ed01e21980c11f07fc0cc5eb3a11424e
  dependency_sprint_keys: [6-4-khóa-ghi-và-phục-hồi-sau-kết-quả-import-chưa-rõ]
current_slice: A
risk:
  level: MEDIUM
  flags: []
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4, T-5]
    depends_on: []
    executor: claude
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/components/NoteEditor.vue, frontend/src/components/ChallengeJournalEditor.vue, frontend/src/views/__tests__/notes.spec.ts, frontend/src/views/__tests__/journal.spec.ts, frontend/src/views/__tests__/journal-draft-lifecycle.spec.ts, tests/e2e/note-autosave.spec.ts, tests/e2e/backup-restore.spec.ts]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run in frontend - the full unit suite passes
      - notes.spec.ts proves that after compositionstart and input without compositionend the draft holds the full title and body, "Đã lưu" is not shown, the autosave sends the full text, and compositionend with the same text sends nothing more
      - notes.spec.ts proves that a newer saved version hydrated while a word is composed on a clean draft does not replace the text, the save sends the old base version and a 409 opens the conflict choice with the remote text kept
      - journal.spec.ts proves the same two cases for the journal, where the save sends the old base_version
      - notes.spec.ts proves "Chưa lưu" is shown from the first edit until the save starts, "Đang lưu…" and "Đã lưu" still follow, a dirty draft held by the write fence shows its reason, and a new blank note shows no status
      - journal.spec.ts proves "Chưa lưu thay đổi." for a first journal typed and not saved, for a saved journal edited again, and after leaving the day and returning, that it does not use the success colour, and that an acknowledgement for one challenge leaves the label of another alone
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including note-autosave.spec.ts (a word composed with Input.imeSetComposition and never committed is stored in full on the server before "Đã lưu" appears) and backup-restore.spec.ts (the note typed under the restore lock shows "Chưa lưu")
    baseline_commit: 78b54d58b3fbd7b40cae4d4c71a4f9a006a4f710
    checkpoint_commit: 230d3c5425e6637aaf9d013f75769be436f19c39
    subject_digest: sha256:3938d5f62bb037e0ba6cccbad655c3b38a762307593d10a5a20fb2970535da25
    changed_paths_sha256: sha256:0b8a1807614a8886586d31ffa44229760279ab8e929005caa07f3b851762f3bd
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-2/A-implementation.json
        digest: sha256:01d6855671c3d13ba3079566006bd035708023203f5f8a7dc338f2c62c12b620
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-2/A-verification.json
        digest: sha256:9597d7ecafb8d73bab65ef4d82cc9c18aca0599ef6c729bc99784e4a535bde2e
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-2/A-review.json
        digest: sha256:d29edf26174d73e71f0031ca46c0a2d08dedc1ae593b41f54453378aee937925
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the Claude worker-authored MEDIUM slice, 6 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 230d3c5425e6637aaf9d013f75769be436f19c39
      risk_context_digest: sha256:4b4419c42dd10eae898e250b40debc96c02fdbc1a2b4a5f18002d15aed628385
      reviewer:
        type: lead
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-2/finalization.json
  receipt_digest: sha256:c311ac21b7cc13fc25e5a7705a7b188f15a35832d8c48ab7af92325c7a1482fe
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:1002595ba3a77d5a6ac69e4195209fdc70f9ec417840283db73265e6af96ebf3
  implementation_commit_set_digest: sha256:6e94990669a91802257d07136d0ecdea33e2105421c0557f0adc60c66ae7bdea
  final_scoped_tree_digest: sha256:3f884b5a67588d1f9366f823dda28c57550af6c8b5fafbff7486058cf5b384ba
  prepared_from_head: e7468e177453f2b0be21dad4b3fd7626a6add23e
human_approval:
  schema_version: 1
  story_id: "7.2"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-24T04:51:14.754Z"
  story_normative_digest: "sha256:fb954574b111c53dcb0d449cbd5e3881ed01e21980c11f07fc0cc5eb3a11424e"
  finalization_receipt_digest: "sha256:c311ac21b7cc13fc25e5a7705a7b188f15a35832d8c48ab7af92325c7a1482fe"
  done_gate_summary_digest: "sha256:eaa861eefa18b8753d6adca2f249a70c89fd753db88d83573911a3513bfc84e9"
  scope_paths_digest: "sha256:1002595ba3a77d5a6ac69e4195209fdc70f9ec417840283db73265e6af96ebf3"
  implementation_commit_set_digest: "sha256:6e94990669a91802257d07136d0ecdea33e2105421c0557f0adc60c66ae7bdea"
  final_scope_digest: "sha256:3f884b5a67588d1f9366f823dda28c57550af6c8b5fafbff7486058cf5b384ba"
  final_scoped_tree_digest: "sha256:3f884b5a67588d1f9366f823dda28c57550af6c8b5fafbff7486058cf5b384ba"
  approved_review_head: "9ee4f2bfe179fd13426101730e77967ff2b4dbbc"
  approved_commit: "9ee4f2bfe179fd13426101730e77967ff2b4dbbc"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.2 execution plan

One Claude worker slice changes two editor components. The draft stores already
ignore an edit with equal text, so passing every input event to them is safe and the
event that ends the composition adds no extra save.

A trial on a scratch copy of cd36f481 changed exactly the unit tests the audit named:
one test in notes.spec.ts (two assertions, lines 601 and 649) and one in
journal.spec.ts (line 441). A search of the e2e specs found one more the audit did not
name: backup-restore.spec.ts line 107 expects no note-save-status element while a
draft is held by the restore lock. It must expect "Chưa lưu" instead, so the file is
in scope.

A separate trial confirmed that Input.imeSetComposition in the installed Chromium
fires compositionstart and input with isComposing true and no compositionend, so the
e2e reproduces the real defect and not a synthetic event.

The worker cannot run the full e2e suite itself. The Lead runs it at verification;
the four assertions above are the known places where the new labels matter.

Lead decisions for the owner to confirm with planning approval:
1. The note label is "Chưa lưu" and the journal label stays "Chưa lưu thay đổi.",
   both not green. The note label is not announced by a screen reader on every edit.
2. This slice goes to the Claude worker, which also gives the first real cost figure
   for Sonnet 5.6 on a product slice.

At the Human Gate the owner checks a real phone: type a word without a space, wait two
seconds, then look at the note on the laptop.

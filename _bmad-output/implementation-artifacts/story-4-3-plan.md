---
schema_version: 2
story_id: "4.3"
story:
  path: _bmad-output/implementation-artifacts/4-3-chỉnh-sửa-tự-lưu-và-chuyển-note-không-gián-đoạn.md
  normative_digest: sha256:9a0cde776f8626d2adc233c7feedcafc72d219a03d6e776fbaead5bb61f4b47e
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:44580d72cbadd01a1cc6ad222d9d62a596ee74193158405286db40a84b6cc0f5
sprint_key: 4-3-chỉnh-sửa-tự-lưu-và-chuyển-note-không-gián-đoạn
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:9a0cde776f8626d2adc233c7feedcafc72d219a03d6e776fbaead5bb61f4b47e
  approved_at: 2026-11-28
readiness:
  status: READY
  story_normative_digest: sha256:9a0cde776f8626d2adc233c7feedcafc72d219a03d6e776fbaead5bb61f4b47e
  dependency_sprint_keys: [4-2-tạo-quick-note-với-title-tùy-chọn]
current_slice: C
risk:
  level: HIGH
  flags: [concurrency, shared_boundary]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [concurrency, shared_boundary]
    scope:
      paths: [frontend/src/stores/noteDrafts.ts, frontend/src/stores/__tests__/noteDrafts.spec.ts]
    verification_obligations:
      - npm run type-check, npm run lint and npm run test:unit -- --run src/stores/__tests__/noteDrafts.spec.ts in frontend
      - noteDrafts.spec.ts uses fake timers and proves an edit marks the note unsaved at once and bumps its client revision, a save is sent 800 ms after the last edit and not before, continued typing restarts the wait, and the request carries the note ID, the acknowledged row_version as base_version, the captured data epoch and a fresh command_id
      - noteDrafts.spec.ts proves an edit made while a save is in flight keeps the note unsaved after that acknowledgement and sends exactly one follow-up save from the acknowledged version, only an acknowledgement for the latest client revision marks the note saved, and an older acknowledgement arriving after a newer one changes nothing
      - noteDrafts.spec.ts proves flush sends a pending change at once without waiting for the timer, returns without blocking the caller, and a brand-new draft flushed, switched away from and edited again before its create returns sends one create followed by updates on the new note ID
      - noteDrafts.spec.ts proves two notes save concurrently and each acknowledgement, error or conflict changes only its own draft, a network failure keeps the draft and retries the identical command ID and payload before any newer save, a 409 version_conflict keeps the draft with the current snapshot as conflict and never marks it saved, and a list refetch or hydrate never replaces a dirty draft
      - noteDrafts.spec.ts proves a response from another auth generation or data epoch is discarded and the draft quarantined, a closed write state or failed preflight blocks the save with the draft kept, logout clears drafts and hasUnsavedNotes reports dirty, saving, error and conflict drafts of the current owner
    baseline_commit: 6a934ee73d74a0332c7fac5c6db8b7f6f5aa7bb4
    checkpoint_commit: 0a9f60a9378e5ad0b50c98fc88c3face6dc74449
    subject_digest: sha256:3818af6aa16b457afe1246db0a98eb3be20c8ccfab5f061bc03553ce28417d27
    changed_paths_sha256: sha256:83b716896643caf8b298faf3a418be096fcbd030b43f13e2b5543f3cbf09956b
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-4-3/A-implementation.json
        digest: sha256:442b406a1e4d6d4b11f649de81477a4e9e46a813e5e5d10904d18ba3aaf6bee2
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-4-3/A-verification.json
        digest: sha256:64e53ce2cf85572f9062818d759a64429d3a7dde9086d3d3e5ecd1efe978764d
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-4-3/A-review.json
        digest: sha256:388b48c937e190084aa86216cade60e156f99ffaafb3f2c769b71b802859f59a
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
      reviewed_commit: 0a9f60a9378e5ad0b50c98fc88c3face6dc74449
      risk_context_digest: sha256:40eac4661d27441b51baa2867b8925b5448d0524bd490af96035f32ee676559e
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
  - id: B
    status: reviewed
    task_refs: [T-3, T-4, T-5]
    depends_on: [A]
    executor: claude
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/views/NotesView.vue, frontend/src/components/NoteEditor.vue, frontend/src/components/AppShell.vue, frontend/src/views/__tests__/notes.spec.ts, frontend/src/components/__tests__/AppShell.spec.ts, tests/e2e/note-autosave.spec.ts, tests/e2e/quick-note.spec.ts, tests/e2e/notebooks.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/views/__tests__/notes.spec.ts src/components/__tests__/AppShell.spec.ts src/stores/__tests__/noteDrafts.spec.ts in frontend
      - notes.spec.ts proves selecting B while A has a pending or in-flight save opens B at once without waiting, A's acknowledgement then updates A's list row and leaves B's text, focus and caret unchanged, returning to A shows A's latest text, an unsaved, error or conflict note is marked in the list, a failed save of a note that is not open is announced in a live region, and creating a note, changing notebook and leaving the route also never wait for a save
      - notes.spec.ts proves the /notes query carries the notebook, the open note and the narrow-viewport pane, back and forward move between panes without remounting the editor, a viewport change keeps the same editor instance with its text, caret and scroll, a reopened note restores its caret, selection and scroll clamped to the text, the note list scroll is kept when returning from the editor, an unknown or foreign note ID falls back to the list, and the Today "Ghi chú mới" entry (?new=1) still opens a new editor in the default notebook
      - AppShell.spec.ts proves beforeunload warns and logout asks for confirmation when a note draft or a journal draft is unsaved, and neither warns when all drafts are saved
      - AppShell.spec.ts proves that when the browser comes back online or the write state reopens, every unsaved note draft that is not in conflict, remote-deleted or quarantined is flushed once without waiting, and nothing is sent while offline or while the write state is closed
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including note-autosave.spec.ts (type in A, switch to B before A's save returns, A becomes saved while B keeps focus and text, reload shows A's saved text, a narrow-viewport drill-down with browser back and forward keeps the draft) and the updated quick-note.spec.ts and notebooks.spec.ts
    baseline_commit: b428c7f9200b6b625e1bee55533e788eecd2ff52
    checkpoint_commit: 9826e321699f5a6e9486d80da41171e2b3614808
    subject_digest: sha256:3818af6aa16b457afe1246db0a98eb3be20c8ccfab5f061bc03553ce28417d27
    changed_paths_sha256: sha256:657f7cbdaf76e82b5fa9062c8eadc398c121d497addafc6c2836f08c07ceba28
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-4-3/B-implementation.json
        digest: sha256:a1c28ebfb982e291470d818a08e3af85453b0eed40d4789f22d54881fc4340e6
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-4-3/B-verification.json
        digest: sha256:1c50bf011fc9ac0842411d8fdc0d7339ce297778c66cebfb052f19d1f56f849e
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-4-3/B-review.json
        digest: sha256:ef904a9ad2feab088f7d18037f8b611561ca2881cd25aafe1e4a87b9412c3efa
    verification:
      status: PASS
      canonical:
        status: PASS
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the Claude worker-authored MEDIUM slice, 9 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 9826e321699f5a6e9486d80da41171e2b3614808
      risk_context_digest: sha256:40eac4661d27441b51baa2867b8925b5448d0524bd490af96035f32ee676559e
      reviewer:
        type: lead
        vendor: claude
        independent: true
  - id: C
    task_refs: [T-2]
    depends_on: [B]
    executor: lead
    risk:
      level: HIGH
      flags: [concurrency, shared_boundary]
    scope:
      paths: [frontend/src/stores/noteDrafts.ts, frontend/src/stores/__tests__/noteDrafts.spec.ts]
    verification_obligations:
      - npm run type-check, npm run lint and npm run test:unit -- --run src/stores/__tests__/noteDrafts.spec.ts src/views/__tests__/notes.spec.ts in frontend
      - noteDrafts.spec.ts proves defect D-1 is fixed, a list refetch or hydrate while a brand-new draft is unacknowledged, in flight or failed resolves the note ID to that draft and never creates a second draft for the note, and the create acknowledgement never overwrites, drops or orphans edits, timer or in-flight save of a draft already under the note key
      - noteDrafts.spec.ts proves defect D-2 is fixed, edits made while auth.refreshSession() has auth.status loading with the same owner and generation are kept and not dropped, and a successful acknowledgement from that same generation marks the draft saved and does not set requiresReconciliation or quarantine it, while a response from another owner or generation is still discarded and quarantined
      - the slice B AppShell.spec.ts and notes.spec.ts regression specs still pass unchanged (npm run test:unit -- --run src/components/__tests__/AppShell.spec.ts src/views/__tests__/notes.spec.ts in frontend)
    status: reviewed
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: 3bf89e68c3bb5b9826905ee5fe4d483e37228dbf
        checkpoint_commit: 918d18ab2e52aacee88b990934ecf8e2186a3724
        subject_digest: sha256:3818af6aa16b457afe1246db0a98eb3be20c8ccfab5f061bc03553ce28417d27
        changed_paths_sha256: sha256:83b716896643caf8b298faf3a418be096fcbd030b43f13e2b5543f3cbf09956b
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-4-3/C-implementation.json
            digest: sha256:d8ebbf504f442016fed0b183e50ff075799d76232fa9b0e237dddd8d44f338ac
    current_attempt:
      attempt_id: 2
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-4-3/C-implementation-attempt-2.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-4-3/C-verification-attempt-2.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-4-3/C-review-attempt-2.json
    baseline_commit: 18f4c2621843d2a1846d00b1a46828baa286b1f0
    checkpoint_commit: fbe7b7739c17fd53e7a466dbc9b09a08afeb382f
    subject_digest: sha256:3818af6aa16b457afe1246db0a98eb3be20c8ccfab5f061bc03553ce28417d27
    changed_paths_sha256: sha256:83b716896643caf8b298faf3a418be096fcbd030b43f13e2b5543f3cbf09956b
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-4-3/C-implementation-attempt-2.json
        digest: sha256:54cd16735a3c610901da2d6d0a430d8431201eaacc758b38ffbf9184a33f30c7
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-4-3/C-verification-attempt-2.json
        digest: sha256:c93f9afb9305a080fd9da50a73b29582330566230969bc63764863d35f364010
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-4-3/C-review-attempt-2.json
        digest: sha256:902222526223c549de5dbe7a96a301049ead5d3e722b3141584e463fc4946774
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
      reviewed_commit: fbe7b7739c17fd53e7a466dbc9b09a08afeb382f
      risk_context_digest: sha256:40eac4661d27441b51baa2867b8925b5448d0524bd490af96035f32ee676559e
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-4-3/finalization.json
  receipt_digest: sha256:beaa44f0baa82f76f1ff3b0f9d4316f363f89e80f113b7bf19e386cc1b469d27
  done_gate_disposition: SATISFIED
  scope_paths_digest: sha256:706a4f2b0ec6437f8ecb0eeefc36f780c95159a7e7cf4085fd2c3a85f05c8d11
  implementation_commit_set_digest: sha256:42db05c767b4bc90b1a2c7e083fa8c49723d4e8b993bc84f0a9bcf362db63d73
  final_scoped_tree_digest: sha256:622c32492a6be8f63a5952708fcb41a24914c0e8844c11a58463e69456ceab1b
  prepared_from_head: a1bc7fb667d13b3f2b6bd941c4bed76189b55a23
human_approval:
  schema_version: 1
  story_id: "4.3"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-14T14:16:43.486Z"
  story_normative_digest: "sha256:9a0cde776f8626d2adc233c7feedcafc72d219a03d6e776fbaead5bb61f4b47e"
  finalization_receipt_digest: "sha256:beaa44f0baa82f76f1ff3b0f9d4316f363f89e80f113b7bf19e386cc1b469d27"
  done_gate_summary_digest: "sha256:aec6de0a783dc34d9aac5b0fa366c1396bc20fca5967a728613f6e0b898a0770"
  scope_paths_digest: "sha256:706a4f2b0ec6437f8ecb0eeefc36f780c95159a7e7cf4085fd2c3a85f05c8d11"
  implementation_commit_set_digest: "sha256:42db05c767b4bc90b1a2c7e083fa8c49723d4e8b993bc84f0a9bcf362db63d73"
  final_scope_digest: "sha256:622c32492a6be8f63a5952708fcb41a24914c0e8844c11a58463e69456ceab1b"
  final_scoped_tree_digest: "sha256:622c32492a6be8f63a5952708fcb41a24914c0e8844c11a58463e69456ceab1b"
  approved_review_head: "023d02c85e925e1bb5e1c773ce575f653222ecbf"
  approved_commit: "023d02c85e925e1bb5e1c773ce575f653222ecbf"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
autopilot:
  schema_version: 1
  authorized_at: "2026-12-13T10:15:31.923Z"
  authorized_plan_digest: sha256:c9fa49e07bdad3150aadb8cd01242acabc1e638bb4f6f2d675eb364757b9c72b
  authorized_head: e41b6ad1a6dc1802d6662c12516195c5bb43db50
  budgets:
    max_slices: 3
    max_rework_per_slice: 3
    max_minutes_per_slice: 120
  lead_vendor: claude
  revoked: false
---

# Story 4.3 execution plan

Slice A (Lead) adds the noteDrafts Pinia store that AD-7 prescribes: per-note
draft, client revision, acknowledged version, pending command and error or
conflict in browser memory, a save 800 ms after the last edit, a non-blocking
flush, one save per note in flight with coalescing, unknown-outcome retry with
the identical command and session and epoch fencing, following the
journalDrafts precedent. It changes no UI, backend or contract, so it can be
proven by store unit tests alone. Slice A is HIGH (client-side concurrency on
note writes), so its review stops for the owner.

Slice B (Claude worker) moves NoteEditor and NotesView onto the store: switching note,
notebook or route flushes without waiting, acknowledgements touch only their
own note, list rows mark unsaved, error and conflict notes, and the AppShell
guard covers unsaved notes. It adds the narrow-viewport drill-down with the
notebook, note and pane in the /notes query so browser back and forward move
between panes, keeps the editor mounted across viewport changes and restores
each note's caret, selection and scroll. Slice B is MEDIUM with a Claude worker
executor, so it takes the independent Lead review path.

Decision (owner, 2026-12-13, finding F-3 of the slice A AI review): after a
network failure, a failed preflight or a closed write state the store does not
retry on a timer. Recovery is a flush of every unsaved note draft when the
browser comes back online or the write state reopens, wired by slice B in
AppShell; an edit or a note switch still flushes as before. Recovering a draft
quarantined for a changed data epoch is out of scope here and belongs to
Story 4.5 (conflict and remote delete).

Lead decisions confirmed by the owner with planning approval on 2026-11-28: no backend or
contract change (the client revision stays in memory); a version conflict only
keeps the draft with retry disabled, because Story 4.5 owns the choice; the
AppShell beforeunload and logout guard is extended to notes in this Story;
selection and pane go in the /notes query rather than new routes, so
router/index.ts and TodayView.vue are untouched.

Every path in each slice scope is anchored by the note-drafts or notes-view
recipe; anchors of files that do not exist yet use the empty-blob placeholder,
so the slice must create every listed path. A path that turns out to be
unnecessary is a Plan maintenance, not an omission. Slice A paths are never
anchored in the slice B map. No path overlaps Story 2.4.

Slice C (Lead, HIGH) fixes two defects in the slice A store that earlier AI reviews found and a later review approved without. Decision (owner, 2026-12-13): fix both before finalize. D-1: applyAcknowledgement for a create replaces the client-ID key and sets drafts[noteKey] without checking for an existing record there, and hydrate looks drafts up only by note ID, so a list refetch after a create with an unknown outcome makes a second draft for the same note, and the later create acknowledgement overwrites its edits and orphans its timer or in-flight save; hydrate must resolve a note ID to an in-flight or failed brand-new draft and leave it alone, and the create acknowledgement must merge with or refuse a draft already under the note key. D-2: during auth.refreshSession() auth.status is loading while auth.generation is unchanged, so lookup and getDraft return undefined, editDraft drops keystrokes, and a successful same-generation response fails sessionMatches, which quarantines a draft the server committed; the store must fence on owner ID and generation instead of status authenticated and keep accepting edits while status is loading for the same owner and generation. journalDrafts.ts has the same pattern and is out of scope here.

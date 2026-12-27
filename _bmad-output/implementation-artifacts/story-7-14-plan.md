---
schema_version: 2
story_id: "7.14"
story:
  path: _bmad-output/implementation-artifacts/7-14-tìm-thấy-từ-đứng-cạnh-dấu-câu.md
  normative_digest: sha256:50f6920e3f101fc324b7c977f678831a88ea26d9b8070f03465b62abd7cdad62
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:62c01bf864247b460600cdf6e6df26af7b57bbfebd630f8c82646b0ea9a76e50
sprint_key: 7-14-tìm-thấy-từ-đứng-cạnh-dấu-câu
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:50f6920e3f101fc324b7c977f678831a88ea26d9b8070f03465b62abd7cdad62
  approved_at: 2026-12-25
readiness:
  status: READY
  story_normative_digest: sha256:50f6920e3f101fc324b7c977f678831a88ea26d9b8070f03465b62abd7cdad62
  dependency_sprint_keys: [4-6-tìm-và-mở-note-đã-lưu, 7-7-đồng-bộ-đúng-ngay-khi-mở-ứng-dụng]
current_slice: A
risk:
  level: MEDIUM
  flags: [migration]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4]
    depends_on: []
    executor: lead
    risk:
      level: MEDIUM
      flags: [migration]
    scope:
      paths: [backend/database/migrations/2026_12_25_010000_add_search_normalizer_v2.php, backend/app/Modules/Notes/Application/UseCases/SearchNotesQuery.php, backend/tests/Feature/NoteSearchTest.php, backend/tests/Feature/NoteSearchApiTest.php, tests/e2e/note-search.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - NoteSearchTest proves the words around a slash, a full stop without a space, a date, an email address, a web address, a hyphenated word and a number with a decimal point are found, both by a part and by the whole text
      - NoteSearchTest proves the present cases for accents, upper case, several words, title ranking and owner scope pass unchanged, that a part of a word does not match, and that a query of punctuation only returns an empty list
      - NoteSearchTest proves with EXPLAIN that the query uses notes_search_vector_v2_gin and that the existing time limit with 5,000 notes holds
      - a migration test or recorded run proves up, down and up again on PostgreSQL 17 with notes present
      - powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including note-search.spec.ts with a word after a slash
    baseline_commit: 613b98cdefc20472fa117e4c4c8722220d080434
    checkpoint_commit: db710168995c446b86e1c40f498587c0ea61a5c5
    subject_digest: sha256:7258260b8da107aa53aea5fed2c59ff116016ecf348e3ab61996de8bc7fc7768
    changed_paths_sha256: sha256:04fbbea440e94371b8567428c24f6b25e868eed54fec8b8ba75ed2e2084e0426
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-7-14/A-implementation.json
        digest: sha256:aec1a175079f140b0146ef760ebf2240f45fa587d1cb89f55597e5436a7f005f
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-7-14/A-verification.json
        digest: sha256:c7bdc65ba4ccf235b75675373d110a37e923ba3bae5d1a8ae4261963407fb127
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-7-14/A-review.json
        digest: sha256:4be3bb6f0ea92ba6fe93d0005ed521e89647129d80988d4e87ade6d68b16045b
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent AI review of the MEDIUM slice, 5 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: db710168995c446b86e1c40f498587c0ea61a5c5
      risk_context_digest: sha256:3c96278dd52e35fb3a3a340c6787db34340c3b364037030c6f645466cddc429c
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-7-14/finalization.json
  receipt_digest: sha256:03e9c8160257b591386883617976cb67c1d7b3eb9f8836d62b87993bf3a00602
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:2b728c7c27712489df9e98d99d1c93286d8fa03bf309a1b83886c89446164fa2
  implementation_commit_set_digest: sha256:f3a772ed81826b8152fa8defa0ecd4c2f2301727694eb02c4d644b33abf22c28
  final_scoped_tree_digest: sha256:066f26207bfcd56b5560b60f06f27ce0cdb81637a86b004d99a73a3087cbd875
  prepared_from_head: 7299ebf589e91acc3105d48f5ce4dcbd605602f9
human_approval:
  schema_version: 1
  story_id: "7.14"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-27T02:39:12.239Z"
  story_normative_digest: "sha256:50f6920e3f101fc324b7c977f678831a88ea26d9b8070f03465b62abd7cdad62"
  finalization_receipt_digest: "sha256:03e9c8160257b591386883617976cb67c1d7b3eb9f8836d62b87993bf3a00602"
  done_gate_summary_digest: "sha256:43b7167e17218a33c94f66c68857a352afddc7bd1c17142a8240e51ece707b6e"
  scope_paths_digest: "sha256:2b728c7c27712489df9e98d99d1c93286d8fa03bf309a1b83886c89446164fa2"
  implementation_commit_set_digest: "sha256:f3a772ed81826b8152fa8defa0ecd4c2f2301727694eb02c4d644b33abf22c28"
  final_scope_digest: "sha256:066f26207bfcd56b5560b60f06f27ce0cdb81637a86b004d99a73a3087cbd875"
  final_scoped_tree_digest: "sha256:066f26207bfcd56b5560b60f06f27ce0cdb81637a86b004d99a73a3087cbd875"
  approved_review_head: "ae8be221739a329f9799e031842dc09da0d56ad1"
  approved_commit: "ae8be221739a329f9799e031842dc09da0d56ad1"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 7.14 execution plan

One Lead slice, package P12 of the audit fix plan.

A trial on a temporary PostgreSQL 17 container compared v1 and v2 on 29 text and query
pairs. All cases of the audit failed with v1 and passed with v2, and no pair that v1
found was lost, including whole email addresses, web addresses and 3.14. Building the
index on 5,000 synthetic notes of about 100 short lines each took 4.8 seconds.

Typographic quotes, dashes and bullets already separate words in PostgreSQL, so the
function translates only ASCII punctuation. One limit follows from the design. The query
"3.14" now also finds a note that holds 3 and 14 in different places.

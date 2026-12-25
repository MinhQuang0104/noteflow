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
lifecycle_snapshot: ready-for-dev
execution_status: ready-for-dev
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
    status: pending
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
blockers: []
unresolved_questions: []
next_action:
  kind: start_story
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

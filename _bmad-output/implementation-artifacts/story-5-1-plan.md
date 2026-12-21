---
schema_version: 2
story_id: "5.1"
story:
  path: _bmad-output/implementation-artifacts/5-1-tạo-và-quản-lý-event-có-giờ.md
  normative_digest: sha256:8eeb185f1a9f45e3f683b5dce746c3c1d26d74822f3d99bced5fa3006656c975
upstream_epic:
  path: docs/product/epics.md
  section_digest: sha256:a17705cfd0b7eb92073c63af7d43efec124471356744eb3436dd3abb9dec59b1
sprint_key: 5-1-tạo-và-quản-lý-event-có-giờ
lifecycle_snapshot: review
execution_status: complete
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:8eeb185f1a9f45e3f683b5dce746c3c1d26d74822f3d99bced5fa3006656c975
  approved_at: 2026-11-28
readiness:
  status: READY
  story_normative_digest: sha256:8eeb185f1a9f45e3f683b5dce746c3c1d26d74822f3d99bced5fa3006656c975
  dependency_sprint_keys: [1-3-dùng-một-ngày-và-tuần-thống-nhất-trên-mọi-thiết-bị, 1-4-nhận-dữ-liệu-mới-giữa-hai-thiết-bị]
current_slice: B
risk:
  level: HIGH
  flags: [security, concurrency, migration, public_contract, destructive, time_invariant]
slices:
  - id: A
    status: reviewed
    task_refs: [T-1, T-2, T-3, T-4]
    depends_on: []
    executor: lead
    risk:
      level: HIGH
      flags: [security, concurrency, migration, public_contract, destructive, time_invariant]
    scope:
      paths: [backend/database/migrations/2026_11_28_030000_create_events_table.php, backend/app/Modules/Events/Domain/EventInterval.php, backend/app/Modules/Events/Domain/Exceptions/InvalidEventException.php, backend/app/Modules/Events/Application/Commands/CreateEventCommand.php, backend/app/Modules/Events/Application/Commands/UpdateEventCommand.php, backend/app/Modules/Events/Application/Commands/DeleteEventCommand.php, backend/app/Modules/Events/Application/UseCases/CreateEventUseCase.php, backend/app/Modules/Events/Application/UseCases/UpdateEventUseCase.php, backend/app/Modules/Events/Application/UseCases/DeleteEventUseCase.php, backend/app/Modules/Events/Application/UseCases/GetEventQuery.php, backend/app/Modules/Events/Application/UseCases/GetEventsInRangeQuery.php, backend/app/Http/Controllers/EventController.php, backend/routes/api.php, contracts/openapi.yaml, backend/tests/Unit/EventIntervalTest.php, backend/tests/Feature/EventPersistenceTest.php, backend/tests/Feature/EventUseCasesTest.php, backend/tests/Feature/EventRangeQueryTest.php, backend/tests/Feature/EventConcurrencyTest.php, backend/tests/Feature/EventApiTest.php, backend/tests/Contract/EventContractTest.php, frontend/src/api/schema.generated.ts, frontend/src/api/events.ts, frontend/src/api/__tests__/events.spec.ts]
    verification_obligations:
      - powershell.exe -File scripts/local.ps1 test from the Story worktree - full backend suite passes with no warnings
      - vendor/bin/pint --test and composer analyse inside the worktree backend-test container
      - npm run contract:validate and npm run contract:check in frontend
      - npm run type-check, npm run lint and npm run test:unit -- --run src/api/__tests__/events.spec.ts in frontend
      - EventIntervalTest proves account-local start and end in Asia/Ho_Chi_Minh become the right UTC instants, an end equal to or before the start is rejected on the end field, an interval crossing midnight is accepted, a local time that does not exist in a DST timezone (America/New_York spring gap) is rejected, an ambiguous local time (America/New_York autumn overlap) takes the earlier instant, and malformed date-times are rejected
      - EventPersistenceTest proves PostgreSQL rejects an event whose ends_at is not after starts_at and an event without an owner, and that starts_at and ends_at are stored as timestamptz
      - EventUseCasesTest covers create, update with a real change, update without a real change keeping account_revision and row_version, delete as a hard delete, name trimming and the 200 and 5000 character limits, end not after start rejected with no mutation, an event crossing midnight, replay, reused command ID, stale base_version with the current snapshot, stale data epoch, closed write fence, another owner's event as not found and one account_revision step per real change
      - EventRangeQueryTest proves the day range uses the account timezone and not the server or device timezone, an event appears on every account-local day its half-open interval intersects, an event ending exactly at midnight does not appear on the next day, each event lists exactly the account-local dates it covers inside the span, an event starting before the range and ending inside it appears, the order is starts_at then id, more than 42 days or to not after from is rejected, and another owner's events never appear
      - EventConcurrencyTest proves two concurrent identical creates leave one event and one account_revision step, and two concurrent updates on the same base_version leave one winner and one version conflict
      - EventApiTest and EventContractTest cover guest 401, another owner's event 404, unknown fields 422, field errors for name, start_local, end_local and description, every problem code and every success and problem response against the OpenAPI schemas
    attempt_history:
      - attempt_id: 1
        status: checkpointed
        baseline_commit: 57ba646b196077c1f8d311e9500973bc798fee85
        checkpoint_commit: c0597f8c446d3238da7bf091dbd740d2a658c642
        subject_digest: sha256:cfe079c5f4c371b83b6c8087af78826b56246b2322f943ebbe4509ed1c4a74a1
        changed_paths_sha256: sha256:5f283ccbd4fce772135a4f2534359a008bd38f692b0aff6254fd1d265040a89b
        receipt_refs:
          implementation:
            path: _bmad-output/implementation-artifacts/receipts/story-5-1/A-implementation.json
            digest: sha256:27df9666c0902cf461c80ea016d772dfd35e5324726cbf424e1f9e81bf9ff628
    current_attempt:
      attempt_id: 2
      receipt_refs:
        implementation:
          path: _bmad-output/implementation-artifacts/receipts/story-5-1/A-implementation-attempt-2.json
        verification:
          path: _bmad-output/implementation-artifacts/receipts/story-5-1/A-verification-attempt-2.json
        review:
          path: _bmad-output/implementation-artifacts/receipts/story-5-1/A-review-attempt-2.json
    baseline_commit: 97a93eb977ace3b3cab2722b2f85a932451ad0c9
    checkpoint_commit: 4b9397aa59360e5bf2ee642dd51e62868aece9bb
    subject_digest: sha256:cfe079c5f4c371b83b6c8087af78826b56246b2322f943ebbe4509ed1c4a74a1
    changed_paths_sha256: sha256:91d6fdc027000b142865c001823a214c24ec49475bb7473ad504ff0748fc128b
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-5-1/A-implementation-attempt-2.json
        digest: sha256:503f31b1cd52d2a2486c08059c4113e49a47ec5edad8896bbe0509970e9c664f
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-5-1/A-verification-attempt-2.json
        digest: sha256:4f1bfbe8e75f8d1e68aaae19b572a0d4b1eb5fc7b8b4abf60494dc5de8303f4f
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-5-1/A-review-attempt-2.json
        digest: sha256:eef8d6904212f0c0ecfce6b1ad0b881c25f24b7cfa94dd1de0bf150c5403e34e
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
      reviewed_commit: 4b9397aa59360e5bf2ee642dd51e62868aece9bb
      risk_context_digest: sha256:4b2eff5dc9533abf443bcbf3124dc596d0195acf945fc69ad232b0f48cb37b88
      reviewer:
        type: ai_reviewer
        vendor: claude
        independent: true
  - id: B
    status: reviewed
    task_refs: [T-5]
    depends_on: [A]
    executor: claude
    risk:
      level: MEDIUM
      flags: []
    scope:
      paths: [frontend/src/views/CalendarView.vue, frontend/src/components/EventFormDialog.vue, frontend/src/components/EventDeleteDialog.vue, frontend/src/router/index.ts, frontend/src/views/__tests__/calendar.spec.ts, frontend/src/components/__tests__/EventFormDialog.spec.ts, frontend/src/components/__tests__/EventDeleteDialog.spec.ts, frontend/src/router/__tests__/router.spec.ts, tests/e2e/events.spec.ts, tests/e2e/helpers/db-helper.php]
    verification_obligations:
      - npm run type-check in frontend
      - npm run lint in frontend
      - npm run test:unit -- --run src/views/__tests__/calendar.spec.ts src/components/__tests__/EventFormDialog.spec.ts src/components/__tests__/EventDeleteDialog.spec.ts src/router/__tests__/router.spec.ts in frontend
      - calendar.spec.ts proves /calendar renders the Calendar view, the day panel starts on account-today from the account context and not the device date, previous, next and "Hôm nay" change the day, the day's events are listed in time order with both dates for an event crossing midnight, a list load error shows retry instead of the empty state, and an account revision change refetches the day
      - EventFormDialog.spec.ts proves labelled name, start date, start time, end date, end time and description fields, the account timezone shown, Lưu sends one create or update with the latest base_version, a successful create or update invalidates every query under the ["events"] key prefix, a field error from the server appears next to its field and keeps every entered value, an end not after the start is flagged on the end field before submit, Hủy closes without a request, a stale-version response keeps the input with a notice showing the saved values, and focus is trapped and returns to the trigger on close
      - EventDeleteDialog.spec.ts proves the dialog names the event, says there is no restore, focuses "Hủy" by default, cancelling or Escape sends nothing and changes nothing, and confirming sends one delete and on success invalidates every query under the ["events"] key prefix
      - router.spec.ts proves /calendar resolves to the Calendar view and still requires authentication
      - powershell.exe -File scripts/local.ps1 e2e from the Story worktree after the slice checkpoint - full e2e suite passes, including events.spec.ts (create an event, reload and see the same local times; create an event crossing midnight and see it on both days; an end before the start shows the error and saves nothing; edit an event; cancel a delete and see no change; confirm a delete and see it gone after reload)
    baseline_commit: 416ed54d0db3872264a45a136bcc204a107f3e10
    checkpoint_commit: 17e0d5890f7ccdbac5148a227c0416a13720422b
    subject_digest: sha256:cfe079c5f4c371b83b6c8087af78826b56246b2322f943ebbe4509ed1c4a74a1
    changed_paths_sha256: sha256:1ec9e394d840d7395ac53eae7d6e2f2d0c3622e64aed9cbcd2fe8f98150e7b53
    receipt_refs:
      implementation:
        path: _bmad-output/implementation-artifacts/receipts/story-5-1/B-implementation.json
        digest: sha256:a704c1c1d83f3ad2796ddb1e08fbd7891e3a1f81335bc5141545e140f626d0df
      verification:
        path: _bmad-output/implementation-artifacts/receipts/story-5-1/B-verification.json
        digest: sha256:351598416543610c94a5ceb34f95d3613c0a55f7daed3838f056257e3f793830
      review:
        path: _bmad-output/implementation-artifacts/receipts/story-5-1/B-review.json
        digest: sha256:3202fdae204311a42bb9135a4010917edfe5e367caeb006efccb16de46b27f70
    verification:
      status: INCOMPLETE
      canonical:
        status: INCOMPLETE
      escalation:
        decision: REVIEW_REQUIRED
      progression_eligible: true
      review_disclosure: "independent Lead review of the Claude worker-authored MEDIUM slice, 10 changed paths"
    review:
      freshness: FRESH_CANDIDATE
      judgment: APPROVE
      reviewed_commit: 17e0d5890f7ccdbac5148a227c0416a13720422b
      risk_context_digest: sha256:4b2eff5dc9533abf443bcbf3124dc596d0195acf945fc69ad232b0f48cb37b88
      reviewer:
        type: lead
        vendor: claude
        independent: true
blockers: []
unresolved_questions: []
finalization:
  receipt_ref: _bmad-output/implementation-artifacts/receipts/story-5-1/finalization.json
  receipt_digest: sha256:d987f45d4ab42c0c999c5cc85c560320ed16b317962c3a557a690c3085fcf33e
  done_gate_disposition: SATISFIED_WITH_DISCLOSURES
  scope_paths_digest: sha256:28749d4f3ddb278f7cfbfc85dd1d1ec0ce2b60c51a12193a38d20078de61de7c
  implementation_commit_set_digest: sha256:7695088bfa78a81f0a415b54bf4c9a44569a23084a4590699e6df40b408bbfce
  final_scoped_tree_digest: sha256:a41bf4558a75386bd7a3c9d08d6072c39c266ea4eae03417d781ef62bf5d1de5
  prepared_from_head: 172a691f3c819668e135928cd322148b1df66029
human_approval:
  schema_version: 1
  story_id: "5.1"
  approver_type: "human"
  decision: "APPROVED"
  approved_at: "2026-12-21T12:22:55.766Z"
  story_normative_digest: "sha256:8eeb185f1a9f45e3f683b5dce746c3c1d26d74822f3d99bced5fa3006656c975"
  finalization_receipt_digest: "sha256:d987f45d4ab42c0c999c5cc85c560320ed16b317962c3a557a690c3085fcf33e"
  done_gate_summary_digest: "sha256:3be64bdbf4cba6780d475ed6fd0bf3e6bcc004751f6bfcf571f5d6d7100b16ba"
  scope_paths_digest: "sha256:28749d4f3ddb278f7cfbfc85dd1d1ec0ce2b60c51a12193a38d20078de61de7c"
  implementation_commit_set_digest: "sha256:7695088bfa78a81f0a415b54bf4c9a44569a23084a4590699e6df40b408bbfce"
  final_scope_digest: "sha256:a41bf4558a75386bd7a3c9d08d6072c39c266ea4eae03417d781ef62bf5d1de5"
  final_scoped_tree_digest: "sha256:a41bf4558a75386bd7a3c9d08d6072c39c266ea4eae03417d781ef62bf5d1de5"
  approved_review_head: "dc215b6491cd45950511d485527699eaddf688cc"
  approved_commit: "dc215b6491cd45950511d485527699eaddf688cc"
  approved_action: "complete_story"
  disclosures_acknowledged: true
next_action:
  kind: complete_story
  target: story
---

# Story 5.1 execution plan

Slice A (Lead) adds the Events module: the events table with a PostgreSQL
end-after-start check, a pure interval rule that turns account-local input into
UTC instants with the account timezone (AD-2, AD-11), the create, update and
delete use cases under the AD-6 mutation protocol, the event read and the
half-open day-range query, GET, POST, PATCH and DELETE endpoints with the
OpenAPI contract, regenerated types and a typed events client. The day-range
query is owned here so Stories 5.2 and 5.4 reuse it. Slice A is HIGH, so its
review stops for the owner.

Slice B (Claude worker) replaces the /calendar placeholder with a Calendar view whose
day panel lists the selected day's events, and adds the event form and the
delete confirmation. Story 5.2 adds the month grid next to this panel.
Slice B is MEDIUM with a Claude worker executor, so it takes the independent Lead
review path.

Lead decisions confirmed by the owner with planning approval on 2026-11-28: event times
are entered as account-local date and time with minute precision and the
account timezone is shown in the form; a local time that does not exist in the
account timezone is rejected and an ambiguous one takes the earlier instant;
name is required, trimmed and at most 200 characters, description at most 5000
characters; the day-range query accepts at most 42 days, enough for a
six-week month grid; a stale edit keeps the input with a notice showing the
saved values and the owner saves again from them.

Sequencing: slice A edits contracts/openapi.yaml, backend/routes/api.php and
frontend/src/api/schema.generated.ts, which Stories 2.4 and 4.3 to 4.6 also
edit, so this Story starts from a main where the running Story is integrated.

Every path in each slice scope is anchored by the events-backend,
events-client or calendar-view recipe; anchors of files that do not exist yet
use the empty-blob placeholder, so the slice must create every listed path. A
path that turns out to be unnecessary is a Plan maintenance, not an omission.
Slice A paths are never anchored in the slice B map.

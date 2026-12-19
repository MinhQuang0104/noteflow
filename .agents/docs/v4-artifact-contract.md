# V4 Story artifact contract (schema v2)

This contract is implemented by [`check-artifact-contract.mjs`](../scripts/check-artifact-contract.mjs) and its [fixtures](../scripts/fixtures/artifact-contract). Read-only helpers accept schema-v1 Plans and separated schema-v2 Plans. Schema v1 remains supported during migration, while schema v2 carries the V4 Lite finalization/Human-Gate state. A Plan uses one schema only.

## Authority

| Artifact | Authority |
|---|---|
| Canonical BMAD Story Markdown | Product and planning intent: narrative, AC, Tasks/Subtasks, Task-to-AC links, readiness/dependencies, normative product/architecture/UX references and invariants; later, human-readable AC evidence, Completion Notes, File List, Change Log. |
| V4 Plan | Machine-facing execution projection: Story path and normative digest, slices, task refs and dependencies, statuses, checkpoint and changed-path identity, compact dispositions, blockers/questions, next action. |
| Evidence receipt | Detailed checkpoint-bound command, tool, environment, verification, or review evidence. It cannot define product intent. |
| Git | Actual implementation commits and diffs. |
| `sprint-status.yaml` | Lifecycle truth. |
| Superpowers | Selective implementation techniques, with no artifact authority. |

## Canonical Story syntax and validity

The Story remains Markdown. Future Stories using this contract have bounded `story_id`, `title`, and `status` frontmatter and exactly one marked block for each required category: `story`, `ac`, `tasks`, `readiness`. The marker syntax is `<!-- v4:<category>:start -->` and `<!-- v4:<category>:end -->`. `references` and `risk` blocks are optional; include them when applicable. Section headings outside the markers can follow project conventions and are not parsed. Requirement content must be inside the marked blocks. The parser does not infer requirements from unmarked prose.

The `story` block contains nonempty narrative prose. Each AC is a single line `- AC-1: text`. Each Task/Subtask is a single line `- [ ] T-1 [AC-1, AC-2]: text` or `- [x] T-1.1 [AC-1]: text`; IDs are stable and unique. Every Task references one or more existing AC IDs. The `readiness` block includes `- result: ...` and `- dependencies: ...`; other lines in that block are normative. Reference lines use `- product: path#anchor`, `- architecture: path#anchor`, or `- ux: path#anchor`. The optional `risk` block records execution-relevant risk and invariants. The helper validates form and identity; human readiness assessment and applicability of references remain BMAD decisions.

Status is outside the normative blocks. If completion-only material is present, enclose it in an optional `completion` marker pair. Dev Agent Record, AC evidence/results, Completion Notes, File List, and Change Log may be absent while ready or in progress. They do not affect readiness validation or the normative digest. Outside marked blocks, only Markdown headings and blank lines are permitted, so new requirement prose cannot silently escape the digest.

## Normative digest

`story.normative_digest` is SHA-256 over UTF-8 bytes of `JSON.stringify` of the fixed-order object produced by `normativeDigest`: `story_id`, `title`, `narrative`, `ac` (ordered ID/text pairs), `tasks` (ordered ID/AC-reference/text triples), `readiness`, `references` (ordered kind/ref pairs), and `risk`. This includes narrative, AC/Task semantics and mapping, readiness/dependencies, normative product/architecture/UX references, and execution-relevant risk/invariants.

Parsing converts CRLF to LF, removes trailing whitespace per line, and removes blank lines at the edges of marked blocks. Meaningful indentation is preserved. Task checkbox state is discarded. Status and the marked completion block are excluded. Internal wording, punctuation, case, item order, and reference strings are preserved; no LLM or semantic equivalence is attempted. Changes outside marked blocks are limited to headings and are not normative under this bounded convention.

## Task-to-slice projection

A slice may optionally declare `risk: {level, flags}`. The level is `LOW`, `MEDIUM`, or `HIGH` and cannot exceed `plan.risk.level`; flags, when present, are a subset of the Story risk flags. Invalid shapes produce `SLICE_RISK_INVALID`; an exceeded level or flag set produces `SLICE_RISK_EXCEEDS_STORY`. Verification uses the maximum of requested risk and the slice level (falling back to Story risk when omitted); a request cannot lower that level. Explicit slice risk supplies its own mandatory judgment flags and is projected as `requirements.slice_risk` with Plan provenance. Omitting it preserves the existing projection and receipt digests. Once committed, slice risk is immutable across checkpoint, verification, and rework metadata (`SLICE_EXECUTION_CONTRACT_CHANGED`).

The Story owns Tasks/Subtasks; the Plan only maps them to implementation slices. A schema-v2 Plan binds `story.path` and `story.normative_digest` and has nonempty `slices`. Every slice has one or more `task_refs`, all pointing to real Task IDs. Every Story Task is covered by at least one slice. One Task may span slices and one slice may cover Tasks. `depends_on` references real slice IDs and is acyclic. Slices cannot add ACs, Tasks, or product semantics. Plan status/checkpoint/next-action fields are execution state; this helper does not yet replace the schema-v1 runtime validators.

A slice may declare `executor: lead`, `executor: claude` or `executor: agy`; omission means `lead`. A worker slice (`claude` or `agy`) must declare a non-empty normalized `scope.paths` allowlist containing no authority paths (`AGENTS.md`, `CLAUDE.md`, `.agents/`, `.agent-state/`, `.orca-contract/`, or `_bmad-output/implementation-artifacts/`) and a non-empty `verification_obligations` list. In schema v2, `scope` on any slice is only `{paths: [...]}`; another shape is `MIXED_SCHEMA_PLAN`, and a lead slice's entries must be non-empty and normalized (`SLICE_SCOPE_INVALID`) but are not subject to the AGY authority-path or verification checks. A file entry is an authority path only when it is, or lies inside, one of those paths.

When planning `scope.paths`, search the existing tests for assertions on what the slice changes (a table's exact column list, a response shape, a UI selector or text) and add each such test to the slice that changes it. An unscoped test that must change stops the slice at implementation (Story 4.2 run 1: `NotebookPersistenceTest` asserted the exact `notes` columns).

## Receipt binding and implementation checkpoint durability

Receipt kinds are `implementation`, `verification`, and `review`. A receipt is UTF-8 JSON with `schema_version: 1`, `story_id`, `slice_id`, `kind`, `checkpoint_commit`, `baseline_commit`, `subject_digest`, `created_from_head`, `changed_paths_sha256`, and nonempty `commands` records (`command`, integer `exit_code`, `tool`, `environment`). `created_from_head` equals the implementation checkpoint. The Plan slice supplies the expected checkpoint, baseline, subject digest, changed-path digest, and `receipt_refs.<kind>: {path, digest}`. A checkpointed slice requires its implementation receipt; verified and reviewed slices additionally require the corresponding receipts. Verification receipts may carry structured `focused_checks` for reuse. The validator checks identity and SHA-256 over compact JSON with object keys sorted recursively (array order preserved); indentation, key order, and Git line-ending conversion do not change the digest. The path must remain relative to the supplied root. Read-only Plan validation inspects receipt content for the current slice and its dependency chain; unrelated historical slices receive safe-path and existence checks. Receipts of a history attempt (`attempt_history`) keep only the structural checks (history order, status, checkpoint metadata shape, ancestry, receipt path/digest shape, file present): their bytes are not re-hashed, so edited history bytes no longer invalidate a Plan (loosening P5a); the bytes stay in git at the attempt's checkpoint, which is the audit trail. Only the current attempt's receipts are fully validated. `check-story-finalization.mjs` still reads history receipts, because the Human Gate evidence embeds them. Slice helpers load relevant receipt detail when needed. Once a durable Plan references a receipt, its parsed content is immutable; a policy-authorized replacement must use a new digest/reference. Receipt detail never changes the Story digest.

A worker implementation receipt additionally carries `worker`, including `executor` equal to the slice's executor and a `scope_gate` whose status is `PASS`, whose base is the receipt baseline commit, and whose allowed paths equal the current slice's validated `scope.paths`; missing or mismatched worker evidence is invalid. Lead implementation receipts must not carry `worker`. `scope_gate.admitted` lists the changed test files outside the slice scope that the soft-scope policy (`.agents/config/scope-policy.json`) admitted; it is informational, recorded for the reviewer, and the binding above ignores it (`allowed` stays the declared scope, a subset of the current `scope.paths`).

Review receipts written by the action kernel use `schema_version: 2` and carry `judgment`, ordered `evidence_refs` and `scope_digest`. Schema-1 review receipts that carry the `scope_digest` key are read with the same binding rules. A schema-1 review receipt without that key (`verdict` plus declared `freshness`) is legacy: it is admissible only when the exact blob already existed at the binding-contract commit `f58969aadad06163d35169ed8cbfb58264103122`, and it still must match approval, reviewed checkpoint and risk context digest. The Plan review projection may name its decision `judgment` or `verdict`; MEDIUM/HIGH slices and any slice binding a review receipt require that receipt at finalization. A slice is final-ready when it is `reviewed` with its review receipt, or `verified` with a verification receipt whose escalation is `NO_REVIEW` at `LOW` and a Plan that adds no review requirement (`review.required: true` or a review receipt ref); anything else blocks finalization.

The reviewer may remain a legacy string, stored unchanged, or be `{type: 'lead'|'human', vendor: 'codex'|'claude'|null, independent: boolean}` in schema-2 receipts. The kernel computes independence as `type === 'lead'` with a worker slice executor (`claude` or `agy`); a conflicting caller value is rejected with `REVIEWER_INDEPENDENCE_MISMATCH`. Structured reviewer projections use a YAML mapping in the Plan. Optional `findings` contain unique nonempty `id`, `class` (`VALID`, `FALSE_POSITIVE`, `SPEC_AMBIGUITY`, or `NEEDS_HUMAN_DECISION`), nonempty `summary`, and an array of safe relative `paths`. `APPROVE` rejects any finding other than `FALSE_POSITIVE` with `REVIEW_FINDINGS_OPEN`; absent findings add no receipt key and preserve legacy receipt digests. Malformed reviewer or finding shapes are rejected with `REVIEWER_INVALID` or `REVIEW_FINDINGS_INVALID`.

For a terminal Story whose HEAD has moved past the completion commit (an integration merge or later Stories), `check-story-completion.mjs` evaluates the full Done/Human Gate contract against the completion commit in a temporary shared clone and additionally requires the Story's Plan, Story file and referenced receipts to be unchanged from that commit to HEAD (`STORY_METADATA_DRIFT_AFTER_COMPLETION`, `STORY_METADATA_DIRTY_AFTER_COMPLETION`). Product files may change afterwards; that is later work, not drift of the approved snapshot. Before integration, `integrate-story.mjs propose` closes the gap this leaves on the Story branch itself: a commit there after the completion commit, absent from the integration base, needs the owner's `--accept-post-completion <sha>`.

For an authorized `implement_slice`, the checkpoint transaction has exactly two
durable commits. Commit 1 contains the non-empty exact implementation
files/tests/contracts of the current slice and excludes the Plan, receipts,
Story, sprint/lifecycle files, control-plane files, and unrelated noise. The
schema-v2 receipt is created only after commit 1, because it binds the actual
checkpoint SHA and changed-path digest; commit 2 therefore contains exactly the
Plan and that new implementation receipt. Schema v1 keeps the historical
Plan-only metadata commit. No receipt belonging to another slice, Story
lifecycle mutation, or Human-Gate field belongs in commit 2.

The transaction binds expected HEAD, Plan/Story/policy/recipe bytes, working
file bytes and modes, exact staged sets, and commit-tree scope. It records a
common-directory journal before mutation and preserves partial files, index,
lock, and journal on failure. Recovery requires explicit human authorization
and an observable journal/explicit checkpoint; it may finish metadata only and
never replays implementation from a chat transcript or commit subject. A
completed transaction is idempotent and returns `NOOP` without a third commit.

### Canonical Git identity and explicit staged recovery

Working snapshots retain raw SHA-256 and file mode for freshness. New snapshots
also bind Git's canonical blob OID and the effective Git config/attribute
context. Index/commit checks compare canonical blobs, not raw CRLF working
bytes. LF, CRLF, mixed text EOL and binary paths use Git's own non-writing
`hash-object --path` conversion. External filters, working-tree encoding and
ident expansion are unsupported and rejected before conversion. This does not
change Git config, attributes or working bytes. Legacy raw-only previews remain
immutable; they are upgraded only inside a separately authorized recovery
preview, never silently re-signed.

An implementation transaction at `RECOVERY_REQUIRED` with no checkpoint and
the complete exact implementation set already staged may use only the explicit
operations `prepare-staged-recovery` and `apply-staged-recovery`, with
`maintenance_authorization: V4_LITE_STAGED_RECOVERY`. Ordinary `checkpoint`,
`recovery_authorized` or an empty checkpoint are not authorization for this
operation. A missing/foreign lock, partial/extra index, existing metadata write,
stale original HEAD/preview/Plan/Story/policy/recipe, raw working drift, mode or
blob mismatch, failed fresh checks, or changed Git context rejects read-only.

The executor is the actually imported runtime in a separate clean committed
maintenance checkout. `executor_commit` must match its HEAD. Its tracked script
and recovery-contract bytes, fresh focused command records, original preview
fingerprint, target repository/worktree, raw journal/lock, full index, working
snapshots, metadata baseline, existing receipts, sprint and hooks are bound in
the read-only recovery preview. The caller supplies the untouched
`original_preview`, fresh passing `fresh_checks` records, explicit baseline
`expected_head`, Story/slice identity and exact old template/scope. Apply also
supplies `recovery_preview`. Checks must actually be rerun by the Lead; command
records are evidence, not permission to claim an unrun check passed.

Apply consumes the existing implementation index without unstage/restage or
product replay. It archives the original journal/lock bytes in an append-only
`staged_recovery` record and retains the original transaction fingerprint. It
creates exactly one implementation commit and one Plan/new-receipt commit,
adding fresh checks to the receipt. Lifecycle, prior attempts/receipts,
canonical verification dispositions and Human Gate are unchanged. The only
successor is `verify_slice` for the same slice, never executed by recovery.

Before mutation all guards are rechecked. Rejection preserves HEAD, index,
files, lock and journal. Once recovery starts, its sealed journal binds resume
phases and the same recovery preview must be reused: retry may finish only the
exact recorded metadata projection. Commit-before-journal interruptions are
recognized using parent, exact path set, blob/mode identities and the bound
recovery token together; a subject alone never establishes ownership. Foreign
or ambiguous candidates stop. `COMPLETE` retry validates durable state and is
`NOOP`; interruption before owned-lock release may release only that exact
owned lock after validation, without another commit. Post-checkpoint recovery
and verification-only abort contracts remain separate.

## Fresh Story start (V4 Lite)

Schema v2 recognizes `next_action: {kind: start_story, target: story}`. Two optional start-only projections are required by the start gate:

```yaml
planning_approval:
  decision: APPROVED
  scope: planning
  story_normative_digest: sha256:<current-story-digest>
  approved_at: "<date of the human planning decision, ISO 8601>"
readiness:
  status: READY
  story_normative_digest: sha256:<current-story-digest>
  dependency_sprint_keys: [<exact-prerequisite-sprint-key>]
```

The Lead records the actual planning decision and maps all Story dependencies; an empty dependency list is valid only when the Story has none. These fields project Story intent and human planning approval, not completion authority. A digest mismatch blocks start. The helper checks the upstream Epic section digest and that every declared dependency is uniquely present and done in sprint status. Metadata remains valid after start because lifecycle status does not affect the Story normative digest. Schema-v1 behavior is unchanged.

`start-story.mjs check <id> --expected-head <sha>` is read-only. `apply` additionally requires its `--fingerprint <sha256:digest>`. It accepts matching backlog/ready-for-dev Story/Plan/sprint projections with execution ready-for-dev, fresh pending slices and no execution/completion evidence; no blockers/questions; committed artifacts, complete inventory and canonical IDLE. Exact unrelated untracked files may be passed with repeated `--exclude-unrelated`; tracked changes and lifecycle artifact exclusions fail closed.

An exclusive `v4-start-story.lock` in the Git common directory serializes start transactions. It is a transaction identity, never V3 ownership/runtime state. Successful apply commits only Story, Plan and sprint, sets all lifecycle projections and execution to in-progress, and persists `implement_slice:<current>`. It may activate the parent Epic in that same sprint file. It returns `STARTED` without executing the successor. Multi-file writes are recoverable, not filesystem-atomic as a set: interrupted writes/staging/commit retain the lock and partial state and return `RECOVERY_REQUIRED`; no automatic rollback or lock deletion occurs after mutation failure. A leftover lock blocks a new start pending explicit recovery. Existing reconciliation and Human Gate contracts are unchanged.

## Finalization readiness (V4 Lite)

`.agents/scripts/check-story-finalization.mjs check <story-id> --expected-head <sha>` is a read-only pre-finalization gate. It validates the schema-v2 Story/Plan binding, reviewed slice set, receipt identities and freshness, task-to-slice coverage, canonical AC evidence, upstream Epic section, lifecycle projections, and the exact union of implementation paths from slice baseline/checkpoint diffs. It never edits the Story, Plan, sprint status, receipts, or Human Gate state, and it never enables `finalize_story` or infers approval.

The helper uses the existing top-level statuses `READY`, `RECONCILIATION_REQUIRED`, `STALE`, `BLOCKED`, `INVALID`, and `ERROR`. A `READY` result may carry `done_gate_disposition: READY_WITH_DISCLOSURES` when any canonical verification remains `INCOMPLETE` or `NOT_APPLICABLE`; those dispositions remain verbatim and are not relabeled as `PASS`.

The final implementation scope is bound by three stable SHA-256 digests: the sorted path set, the canonical slice checkpoint set, and the sorted final path-to-blob identities. Plan, Story completion metadata, sprint status, receipts, `.agents/**`, verification metadata, and explicitly known unrelated noise are excluded from product scope. A blob change after the latest legitimate Story checkpoint is stale, including a working-tree/index change on a scoped path.

`human_gate_required: true` and `human_approval_present: false` are normal for a pre-finalization `READY` result. Approval is a later explicit lifecycle authority bound to the Story normative digest, approved HEAD, implementation checkpoint set, scoped paths, and scoped tree; any binding change invalidates that approval.

## Finalization and Human Gate

The V4 Runner may execute `finalize_story` only from a validated schema-v2 Plan whose next action targets the Story, whose lifecycle and execution status are both `in-progress`, and whose finalization helper is `READY` with either `READY` or `READY_WITH_DISCLOSURES`. Finalization writes only completion metadata, an immutable `story_finalization` receipt, the Story status, the Plan lifecycle projection, and the sprint Story entry. These four paths are staged exactly and committed together.

The transaction ends at `review`: Plan execution becomes `complete`, `next_action.kind` becomes `complete_story`, and Human approval remains absent/null. The completion receipt binds the Story normative digest, upstream Epic digest, reviewed slice/receipt set, AC coverage, canonical disclosures, final implementation scope, and source HEAD. A committed review projection without approval is healthy `HUMAN_GATE_PENDING`. `complete_story` is a recognized Human-Gate successor and is executable only after a separate explicit structured approval; generic continuation cannot authorize it, and no automatic `review → done` edge is enabled.

## Explicit Human approval and terminal state

The Plan may carry a separate owner-granted `autopilot` record. The Runner accepts only
`--authorize-autopilot <json>` with `{action:"authorize_autopilot", story_id,
budgets, lead_vendor}` and writes a single Plan metadata commit. The record has
`schema_version: 1`, an ISO UTC `authorized_at`, the SHA-256 digest of the Plan
blob at `authorized_head`, the exact pre-authorization HEAD, resolved `budgets`,
`lead_vendor` (`codex` or `claude`), and `revoked: false`. Budgets are integer
`max_slices` (at least 1), `max_rework_per_slice` (0–3), and
`max_minutes_per_slice` (5–240), and optional `max_extension_minutes_per_slice` (0–480, absent means none); omitted entries default respectively to the
Plan's slice count, 0, and 60. Out-of-range input is invalid. The owner may use
`--revoke-autopilot` to set `revoked: true` in another Plan-only commit.
`--extend-autopilot '{"action":"extend_autopilot","story_id":"<id>","slice_id":"<current slice>","minutes":<5-240>}'`
appends `{slice_id, minutes, granted_at}` to the optional `time_extensions`
list in another Plan-only commit; the latest extension for the current slice
replaces its time window, measured from `granted_at` instead of the slice's
first commit. It requires an unrevoked authorization and the current slice.
Action metadata projections preserve the record exactly. It grants no Human
approval or completion authority; finalization and completion continue to use
their own gates.

The authorization transaction stages the exact Plan bytes, checks the index
blob and one-path tree, and advances HEAD only to that tree with an expected-HEAD
compare-and-swap. It checks the committed blob before returning success. A
conflicting or retained `v4-autopilot-authority.lock` returns
`RECOVERY_REQUIRED` with the lock, Plan, and index paths. After a post-write
failure the lock and partial files remain. The owner inspects the reported
lock plus HEAD, Plan worktree, and index blobs; preserves any divergent
evidence; reconciles Plan and index to the intended committed state or the
unchanged prior HEAD; then removes that exact lock and retries with the current
HEAD. The Runner never clears an unknown lock or retries a partial write.

The Plan's optional `human_approval` object is the machine-readable authority. It contains `schema_version: 1`, `story_id`, `approver_type: human`, `decision: APPROVED`, `approved_at`, `story_normative_digest`, `finalization_receipt_digest`, `done_gate_summary_digest`, `scope_paths_digest`, `implementation_commit_set_digest`, `final_scope_digest`, `final_scoped_tree_digest`, `approved_review_head`, `approved_commit`, `approved_action: complete_story`, and `disclosures_acknowledged: true`. It contains no account identity or transcript. `approved_review_head` and `approved_commit` identify the exact reviewed HEAD; all receipt, Done Gate, implementation scope, and Story bindings must match the recomputed preview. Any product blob, checkpoint/scope, receipt, disclosure, review-head, or normative-digest drift makes the record stale. The only accepted approval input is the structured action `{ action: approve_exact_scope, disclosures_acknowledged: true }`; strings such as `continue`, `next`, `go on`, `proceed`, and `ok` have no authority.

The read-only `.agents/scripts/check-story-completion.mjs` helper emits `READY`, `RECONCILIATION_REQUIRED`, `STALE`, `BLOCKED`, `INVALID`, or `ERROR` and never writes or infers approval. It presents the exact Story/review snapshot, including AC coverage, canonical disclosures, Done Gate summary, path count, scope/path/tree digests, implementation commit-set digest, and approved review HEAD. Completion requires `lifecycle_snapshot: done`, `execution_status: complete`, `next_action: null`, Story and sprint lifecycle `done`, the same durable approval, and the unchanged finalization receipt. Completion writes only the Story status/completion note, Plan lifecycle/terminal action, and sprint lifecycle; it does not alter normative Story content, evidence, slice receipts, or the finalization receipt.

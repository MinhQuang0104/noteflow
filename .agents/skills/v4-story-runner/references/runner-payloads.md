# V4 Runner payload recipes

Compact, field-tested recipes (Story 2.2, 2026-11-08) for building Runner
payload files. They are not an authority source. The action contracts, the
validated Plan and the kernel stay authoritative, and a kernel refusal always
wins over this page. Load this page only when you are about to build a Runner
payload, or when a Runner call fails on payload shape.

## Builder

Build the three Lead payloads with `lead-payload.mjs` from the Story worktree
instead of a per-Story script; it reads HEAD, the dirty set, the Plan and the
verify handoff, makes the Plan template and change evidence, and prints the next
Runner command. It never runs the Runner and never builds an owner operation. Under a valid autopilot or chain authorization it also builds `rework` (`--input {findingsBy, findings, reviewer}`, needs `--lead-generation`) and `extend` (`--minutes N`); both print the next Runner/registry commands including the `record-action` that logs the Lead action.

```
node .agents/scripts/lead-payload.mjs <implement|verify|review> <story-id> --input <lead.json> [--out <file>] [--lead-generation <n>] [--preview-from <prepare-result.json>]
```

- `implement` input: `commands` (an optional `environment` prefixes each
  command's own), `tasks`, `acceptanceCriteria`, `redGreen`, and `worker` for a
  worker slice.
- `verify` input: `environmentIdentity`, `checks` (`{ id, classification,
  argv | npm, referencedPaths?, timeoutMs? }`; `npm: [...]` becomes the
  `cmd.exe /d /s /c npm …` argv; `classification` is one of `behavioral`
  (unit, feature and e2e tests), `static` (type-check, lint), `contract`,
  `map`), `tasks`, `acceptanceCriteria`,
  `canonicalSelector?`. It writes the owner handoff path below; save the verify
  result to the printed `resultFile`.
- `review` input: `judgment`, `vendor`, `answers` (one string or `{ id: answer }`),
  `commands`, `findings?`, `obligationEvidence` (one evidence list per
  obligation, in order), `disclosure?`.
- After `prepare`, rerun the builder with `--preview-from <prepare result>`: a
  preview is kept only while the rest of the payload is unchanged.

## Two-step operations

Every `implement_slice` and `verify_slice` write goes through two Runner calls
that carry the same JSON file:

1. `--operation prepare --input <file>` returns `READY` and a `preview`.
2. Add that `preview` object to the same file as `preview`, then run
   `--operation checkpoint` (implement) or `--operation verify` (verify).

Skipping step 1 fails with `PREVIEW_REQUIRED`. Keep payload files outside the
Story worktree (scratch directory). A dirty worktree fails the scope gates.

## Plan templates

Writes that persist Plan metadata take `plan_template`: the current Plan text
with the changed fields replaced by `{{TOKENS}}` that the kernel fills. A missing
template fails with `PLAN_TEMPLATE_REQUIRED`, and an unfilled token fails with
`PLAN_TEMPLATE_UNRESOLVED`. Keep the Plan's own line endings, and change only
the current slice block, `current_slice` and `next_action`.

- **implement checkpoint.** Set the slice `status: checkpointed` and add:
  - `baseline_commit: {{BASELINE_COMMIT}}`, `checkpoint_commit: {{CHECKPOINT_COMMIT}}`,
    `subject_digest: {{SUBJECT_DIGEST}}`, `changed_paths_sha256: {{CHANGED_PATHS_SHA256}}`;
  - `receipt_refs.implementation` with the literal path
    `_bmad-output/implementation-artifacts/receipts/story-<e>-<s>/<slice>-implementation.json`
    and `digest: {{RECEIPT_DIGEST}}`.

  Set `next_action` to `verify_slice` for the same slice. Never write
  `complete_story`, `finalize_story`, `human_approval` or `finalization`.
- **review record.** Follow `verificationTemplate` in
  `.agents/scripts/v4-verification-fixture.mjs`:
  - `current_slice: {{CURRENT_SLICE}}` and slice `status: {{TARGET_STATUS}}`;
  - `receipt_refs.verification` and `receipt_refs.review`, each with
    `{{…_RECEIPT_PATH}}` / `{{…_RECEIPT_DIGEST}}`;
  - a `verification:` block with `{{VERIFICATION_STATUS}}`,
    `canonical.status: {{CANONICAL_STATUS}}`, `escalation.decision:
    {{ESCALATION_DECISION}}`, `progression_eligible: {{PROGRESSION_ELIGIBLE}}`
    and an optional `review_disclosure` text;
  - a `review:` block with `freshness: FRESH_CANDIDATE`, `judgment:
    {{REVIEW_JUDGMENT}}`, `reviewed_commit: {{REVIEWED_COMMIT}}`,
    `risk_context_digest: {{RISK_CONTEXT_DIGEST}}` and `reviewer: {{REVIEWER}}`
    (the kernel expands the reviewer object);
  - `next_action` as `{{NEXT_ACTION_KIND}}` / `{{NEXT_ACTION_TARGET}}`.

  Dry-render the template with sample values and parse it with
  `frontmatter()` from `check-story-plan.mjs` before sending.

## implement_slice payload

```json
{ "story_id": "2.2", "slice_id": "B", "action": "implement_slice", "expected_head": "<HEAD>",
  "owned_paths": ["<exactly the dirty paths, tracked and untracked, sorted>"],
  "commands": [{ "command": "npm run type-check", "exit_code": 0, "tool": "vue-tsc", "environment": "<checkout, OS, runtime, result>" }],
  "semantic_coverage": { "decision": "COVERED", "task_refs": ["T-3"], "acceptance_criteria": ["AC-1"], "evidence_refs": ["<command strings>"] },
  "selected_tasks": ["T-3"], "selected_acceptance_criteria": ["AC-1"],
  "red_green": { "red": "<failing run before the change>", "green": "<passing run after>" },
  "plan_template": "<see above>" }
```

- `owned_paths` must equal the dirty set exactly (`IMPLEMENTATION_SCOPE_NOT_DIRTY`
  / `DIRTY_SCOPE_MISMATCH` otherwise). Nothing may be staged.
- **AGY slices** also need `worker`:
  `{ executor: "agy", orca: { run_id, task_id, dispatch_ids: ["ctx_…"] },
  attempt, contract_sha256, worker_report_sha256, lead_vendor }`. Use
  lowercase hex digests without the `sha256:` prefix. Move the contract out of
  the worktree first (`worker-executor.md` step 6).
- `check-slice-implementation.mjs --resume-path` must list **all** dirty paths in
  one call, or it returns `RESUME_SCOPE_MUST_EXACTLY_MATCH_RELEVANT_DIRTY_PATHS`.

## verify_slice payload

```json
{ "story_id": "2.2", "slice_id": "B", "action": "verify_slice", "expected_head": "<HEAD>",
  "check_specs": [{ "id": "type-check", "argv": ["cmd.exe", "/d", "/s", "/c", "npm", "--prefix", "frontend", "run", "type-check"],
    "classification": "static", "required": true,
    "source": { "kind": "focused-manifest", "path": "<Plan path>" },
    "timeout_ms": 120000, "environment_identity": { "checkout": "…", "os": "…" },
    "referenced_paths": ["<optional test files>"] }],
  "semantic_coverage": { "decision": "COVERED", "task_refs": ["T-3"], "acceptance_criteria": ["AC-1"], "evidence_refs": ["type-check"] } }
```

- `timeout_ms` may not exceed 120000. A longer check, such as the full E2E
  suite at about 3 minutes, is run by the Lead after the checkpoint and recorded
  as a review `commands` entry, never as a check spec.
- `REVIEW_REQUIRED` is an in-step outcome. MEDIUM/HIGH always stop there.
- **Obligation ledger.** `pending.verification_obligations` repeats the slice's
  Plan `verification_obligations`. A LOW NO_REVIEW verify sends
  `obligation_evidence` (below) citing only `{ "check": "<check spec id>" }`;
  an obligation no check spec holds cannot pass NO_REVIEW.

## record-review payload

Use the verify payload plus `preview`, the returned `pending`, `review` and a
review `plan_template`:

- `review.judgment`, `review.reviewer: { type: 'lead', vendor, independent }`,
  and `review.answers` with one `{ id, answer }` for each
  `pending.review_questions` entry. `type` is required (a missing or other
  value is `REVIEWER_INVALID`); `vendor` is `codex` or `claude`; `independent`
  is `true` exactly when the slice executor is a worker (`claude` or `agy`), otherwise
  `REVIEWER_INDEPENDENCE_MISMATCH`;
- `review.commands` (`{ command, exit_code, tool, environment }`),
  `review.findings` (`[]` when none), and `review.scope_paths` (exactly
  `pending.changed_paths`);
- `review.pending_fingerprint` (exactly `pending.fingerprint`);
- `review.obligation_evidence` for `APPROVE` (owner review too): one
  `{ obligation, evidence }` per `pending.verification_obligations` entry, in
  order and with the exact text; `evidence` lists at least one
  `{ "check": "<id of a PASS focused check>" }` or
  `{ "command": <index of an exit-0 review.commands entry> }`. Missing,
  reordered, reworded or failing entries return `PLAN_OBLIGATION_UNEVIDENCED`;
  a malformed ledger returns `PLAN_OBLIGATION_EVIDENCE_INVALID`. Run each
  obligation no check holds (such as the full e2e suite) and record it in
  `review.commands` before citing it;
- `review.change_evidence`: the `.changeEvidence` object printed by
  `prepare-change-evidence.mjs --comparison explicit-pair --base <pending.baseline_commit>
  --head <pending.checkpoint_commit> --path <each changed path>`;
- `review.scope_digest`: `digestValue({ paths, source })` from
  `finalization-contract.mjs`, where `paths` are the evidence set paths in
  order and `source` is `evidenceSet.sourceDigest`.
- **More than 16 changed paths** (`SPLIT_REQUIRED`): split
  `pending.changed_paths` in order into 2–8 consecutive chunks of at most 16
  paths and more than 4 paths each (smaller chunks come back in the inline
  `paths` form), run `prepare-change-evidence.mjs` once per chunk, and send
  `change_evidence: { evidenceSets: [<each .changeEvidence.evidenceSet>] }`.
  Then `scope_digest` is `digestValue({ paths, sources })` with `paths` all
  chunk paths in order and `sources` each set's `sourceDigest`.

`CHANGES_REQUIRED` persists nothing by itself. Record it with `prepare-rework`
/ `apply-rework`: pass the review `findings` and the same structured
`reviewer` (`REWORK_REVIEWER_INVALID` otherwise); the metadata commit adds
`receipts/story-<id>/<slice>-rework-attempt-<n>.json` with them.

The driver-launched AI reviewer (night chain, `v4-ai-reviewer.mjs`) records with
`reviewer: { type: 'ai_reviewer', vendor: 'claude', independent: true, model,
session_id, prompt_digest }`; only the kernel accepts it, and only under a
covering chain authorization (`AI_REVIEW_NOT_AUTHORIZED` otherwise). A Lead
payload never carries it. Under a covered chain a `SPEC_AMBIGUITY` finding the
Lead resolves carries `resolution: { decision, rationale }` (exactly those two
non-empty strings); the resolution is reported to the owner in the morning.

Owner decision on an AI finding. Only the owner closes a `NEEDS_HUMAN_DECISION`
finding, by the owner's own rework (`owner-payload.mjs rework`, input
`{ "findingsBy": "owner", "findings": [...] }`). The finding keeps the id the AI
history gave it (`R<seq>-<id>`, e.g. `R1-F-2`) and adds
`owner_decision: { decision, rationale }` (exactly those two non-empty strings).
It is valid only on `NEEDS_HUMAN_DECISION` under the `human` reviewer
(`REVIEW_OWNER_DECISION_INVALID` otherwise; `lead-payload.mjs rework` refuses the
key with `OWNER_DECISION_FORBIDDEN`). The policy then lets that rework proceed
(`REWORK`, reason `OWNER_DECISIONS_APPLIED`) when VALID findings remain, and a
`SPEC_AMBIGUITY` finding with the owner's `resolution` counts as resolved. The
decision is committed in `<slice>-rework-attempt-<n>.json`. Example for Story
4.5 slice A:
`{"findingsBy":"owner","findings":[{"id":"R1-F-1","class":"VALID",...},{"id":"R1-F-2","class":"NEEDS_HUMAN_DECISION","summary":"...","paths":["frontend/src/stores/noteDrafts.ts"],"owner_decision":{"decision":"keep the rule for Story 4.5","rationale":"move versus delete is planned as a later Story"}},{"id":"R1-F-3","class":"SPEC_AMBIGUITY","summary":"...","paths":["..."],"resolution":{"decision":"...","rationale":"..."}}]}`

Review-prep child (chain driver, `AI_REVIEW_REQUIRED`): the child does only the
verify half. It leaves the exact verify payload and the unchanged verify result at
the paths `handoffPaths` gives (`.agent-state/v4-scratch/<story>-<slice>-verify.json`
and `-verify-result.json`; run verify with `--result-out <the result path>`, which
writes the full result there and prints only a compact summary, never copy stdout
with the Write tool and never Read a whole result JSON: Grep or Read with offset/limit) and the commands it ran for the Plan verification
obligations as `.agent-state/v4-scratch/<story>-<slice>-review-commands.json`
(`[{ command, exit_code, tool, environment }]`). It never records a review and
never runs `autopilot-status` itself.

A Lead uses `record-review` and may not claim `reviewer.type: human`. A HIGH
slice, or a MEDIUM slice the Lead implemented, waits for the owner's
`record-owner-review`, whose payload `owner-payload.mjs` builds from the verify
handoff (`autopilot.md`, "The verify step"). With autopilot off, a `policy: BLOCKED` field in a
successful result is advisory only.

## Environment pitfalls (Windows)

- `npm`, `npx` and `claude` are `.cmd` shims. Call them through
  `cmd.exe /d /s /c …` in argv. `orca.exe` runs directly.
- In Git Bash, set `MSYS_NO_PATHCONV=1` before
  `docker exec -w /workspace/backend …`, or the path is rewritten.
- `scripts/local.ps1 test` and `e2e`, Playwright and `npm run test:v4` wait for
  their turn in the machine-wide heavy test queue; run them in the background,
  then end the turn until the completion notice. Polling the log or re-arming a
  watch re-reads the whole session context on every call.
  A focused Playwright run is `npm --prefix tests/e2e test -- <args>`.
- `scripts/local.ps1 test` takes no filter. For a focused backend run, use
  `docker exec -w /workspace/backend <worktree backend-test container> php artisan test --filter=<Name>`.
- A fresh Story worktree needs `npm ci` in `frontend/` (and `tests/e2e/` for
  E2E). The first `local.ps1 test` also builds and starts the per-worktree test
  runtime, so warm it before a 120 s check.
- Kernel scripts run from the canonical integration-branch checkout by absolute path
  (`node <kernel>/<script>.mjs`, the spelling the child brief and `lead-payload.mjs` print), with cwd = the
  Story worktree. The Story's own copy of `.agents/scripts` never executes.

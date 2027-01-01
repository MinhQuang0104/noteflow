# `verify_slice` action

Consume a fresh checkpoint and produce bounded verification/review evidence. Never change product code, fix a check, execute a future action, or change the Human Gate.

## Operations and projection

`verify` runs `prepareAction` → `verifySlice` with the canonical recipe, focused `CheckSpec`s, and escalation. LOW complete PASS/no flags may persist one metadata commit; MEDIUM/HIGH and every escalation stop at `REVIEW_REQUIRED`. `record-review` accepts only immutable fingerprint, ordered evidence, complete answers, and exact scope: `APPROVE` persists fresh Plan/receipt metadata, `NEED_MORE_EVIDENCE` has one bounded round, and `CHANGES_REQUIRED` never authorizes a fix. Every `APPROVE` (owner review included) and every LOW NO_REVIEW pass must account for each Plan `verification_obligations` entry in an `obligation_evidence` ledger that cites a PASS check or an exit-0 review command, or it stops with `PLAN_OBLIGATION_UNEVIDENCED` (`references/runner-payloads.md`).

Both operations revalidate canonical `IDLE`, checkpoint/Plan/Story/policy/recipe digests, product/index drift, exact scope, and receipt identity. Partial metadata is `RECOVERY_REQUIRED`; recovery names the checkpoint and authorization; completed work is `NOOP`.

```text
node .agents/scripts/compile-v4-context.mjs check <story-id> --action verify_slice --slice <slice-id> --expected-head <head>
```

Continue only on `READY`; preserve projected tasks/AC/risk/dependencies. Unknown scope/checks stays unknown and never becomes an empty allowlist.

The CLI form uses the same exact payload contract for verification operations:

```text
node .agents/scripts/v4-story-runner.mjs run <story-id> \
  --expected-head <head> --operation verify --input <payload.json>
node .agents/scripts/v4-story-runner.mjs run <story-id> \
  --expected-head <head> --operation record-review --input <payload.json>
```

`--operation` and `--input` must be supplied together. The Runner validates
the Plan and binds Story/action/slice/head before reading the payload into the
kernel; a missing or malformed file is `INVALID`, never a successful review.

`record-owner-review` uses the same payload and forces a structured human reviewer, with authority from the owner's explicit structured input like `approve_exact_scope`; a Lead must never call it on its own initiative. Ordinary `record-review` (including `record_review`) rejects `reviewer.type: human` with `INVALID` / `OWNER_REVIEW_OPERATION_REQUIRED`.

## Evidence flow

```text
node .agents/scripts/check-slice-verification.mjs check <story-id> <slice-id>
```

Stop on `STALE`, `BLOCKED`, `INVALID`, or `ERROR`; `RERUN_REQUIRED` means execute checks freshly. Pass every manifest path explicitly to `check-verification.mjs`; preserve raw `PASS`, `FAIL`, `INCOMPLETE`, or `ERROR` and forward unchanged to escalation. Aggregates retain raw results, changed paths, coverage, and status; `PASS` requires complete mapped coverage; an in-scope path no map covers is mapped in memory to the nearest recipe and listed as `derived_coverage` (list it in the reviewer handoff; no map is written). Unknown, stale, missing authority, or behavioral failure blocks progression.

LOW complete PASS/no flags may avoid review; MEDIUM/HIGH always review. Review returns immutable pending refs, exact questions/scope/fingerprint and complete bounded coverage; reject stale, missing/duplicate/reordered, incomplete, or cross-scope evidence. Persist only current Plan freshness and one successor; do not rewrite Story, sprint, old receipts, or product code. The final slice selects `finalize_story` and stops at Human Gate.

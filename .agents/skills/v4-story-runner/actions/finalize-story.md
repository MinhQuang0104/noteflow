# `finalize_story` action

Use only when the validated Plan requests `finalize_story` for the Story, both
lifecycle and execution are `in-progress`, and no Human approval exists.

Run the read-only finalization gate:

```text
node .agents/scripts/check-story-finalization.mjs check <story-id> --expected-head <sha>
```

Require `READY` with `done_gate_disposition` of `READY` or
`READY_WITH_DISCLOSURES`. It must validate Story/Plan binding, reviewed slice
set, receipt identities/freshness, task-to-slice and AC coverage, upstream Epic,
lifecycle projections, and the exact final implementation path/tree digests.
Canonical `INCOMPLETE` or `NOT_APPLICABLE` disclosures remain unchanged.

Run exactly `node .agents/scripts/finalize-story.mjs finalize <epic.story> --expected-head <sha>`
once, with no other flag (the verb `finalize` is required; the night-chain allowlist
admits only this form). It stages and commits exactly
the Story completion metadata, immutable `story_finalization` receipt, Plan
lifecycle projection, and sprint Story entry. The transaction ends at
`review`, sets Plan execution to `complete`, persists
`next_action: complete_story`, and returns `HUMAN_GATE_REQUIRED`.

The Runner and this direct helper use the same lifecycle transaction contract:
before any write, admit only an IDLE canonical runtime pointer, the Story-owned
checkout, the expected HEAD, and a clean scope. They acquire the shared
common-Git-directory Story/action lock and append an on-disk lifecycle journal
before mutating files. A foreign lock returns `BLOCKED` and is never removed.
The journal and owned lock remain available for explicitly authorized recovery
when a write, stage, or commit fails; a later invocation must revalidate the
admission and journal rather than bypassing the transaction.

Do not write approval, execute `complete_story`, infer a done transition, alter
normative Story content, rewrite slice receipts, or change product files. A
partial write/commit preserves the snapshot and must be handled through the
existing recovery contract; never clean or reset it.

Git add failure is `GIT_ADD_FAILED`, distinct from a successful add with
`STAGED_SCOPE_MISMATCH`. Git failure evidence preserves command, status, signal,
error, stdout/stderr, timeout and timeout phase. Staged paths use NUL-delimited
Git output rather than newline/quoted-path parsing.

For an existing four-file `UNCOMMITTED_FINALIZATION` candidate, run this finalizer
again. It commits the candidate only if it is byte-identical (CRLF-normalized) to the
projection recomputed from committed inputs at HEAD, and otherwise refuses without
touching the files (see "Uncommitted finalization candidate" in the recovery reference).

# V4 observation contract

This contract defines the durable, derived-only observation ledger used by the
V4 Lite control plane. It records what the kernel actually did; it never grants
lifecycle, approval, implementation, review, or recovery authority. The runtime
pointer, leases, worker state, Story/Plan truth, and receipts remain separate.

## Storage and idempotency

Observation events are individual UTF-8 JSON files under the repository's
`.agent-state/v4-observations/events/` directory. The writer creates the event
file with an exclusive create, writes and flushes one complete envelope, and
never performs read-modify-write on a shared JSON array. Event IDs are safe file
names. The same ID and stable payload returns `NOOP`; the same ID with a
different payload returns `CONFLICT`; neither case overwrites an existing
event. A storage failure returns an `ERROR` with `coverage: UNKNOWN` and a
warning; it cannot change `active-run.json` or relax any gate.

Runtime observations are disposable derived data. They may be lost or
reconstructed without changing product truth, Story lifecycle, or Human Gate.

## Hook boundary

The real action, check, and context paths use the small adapters exported by
`v4-observations.mjs`: `recordActionStarted`, `recordActionFinished`,
`recordCheckFinished`, `recordContextDelivered`, `recordStoryReviewSnapshot`,
and `recordStoryCompleted`. These adapters bind events to the action,
invocation, session, and attempt supplied by the caller.

The adapters never throw: every write error is caught and returned as an
`ERROR` result. Hook failures are coverage warnings only. They never bypass a
gate, authorize a retry, rerun a completed action, or mutate the lifecycle
pointer. Repeated delivery of one hook event is idempotent; a changed payload
with the same event identity is a conflict. Final review snapshots require a
durable `HUMAN_GATE_REQUIRED` result, and Story completion events require both
present and fresh human approval.

## EventEnvelope v1

Every envelope contains:

| Field | Meaning |
| --- | --- |
| `schema_version` | `1` |
| `event_id`, `observed_at` | Stable event identity and ISO timestamp |
| `source_kind`, `source_id` | Source identity; no path traversal |
| `story_id`, `slice_id`, `action`, `invocation_id`, `session_id` | Nullable correlation fields; never inferred from a branch name |
| `repository_id`, `worktree_id` | Hashes of the Git common directory and resolved worktree root |
| `source_head` | Observed Git HEAD, not an ownership claim |
| `architecture_fingerprint` | Digest of the architecture inputs known to the observer |
| `event_type` | One of `action_started`, `action_finished`, `check_finished`, `context_delivered`, `story_review_snapshot`, `story_completed`, `diagnostic` |
| `coverage` | `MEASURED`, `PARTIAL`, or `UNKNOWN` |
| `payload` | Sanitized structured data only |
| `provenance` | Structured source and limitation metadata |

The writer rejects malformed identity, event type, coverage, repository or
worktree bindings, oversized envelopes over 64 KiB, path traversal, and
secret-bearing keys. It does not store secrets, credentials, raw prompts or
responses, chain-of-thought, full transcripts, or product text.

## API

The module exports the hook adapters above plus `createObservation(root, input)`
(adds repository/worktree identity; does not write), `recordObservation(root,
event)` (returns `RECORDED`, `NOOP`, `CONFLICT`, or `ERROR`) and
`readObservationEvents(root, selection)` (raw event files, no lifecycle
interpretation). There is no CLI, usage import, or summary reader: the
experience, evolution and benchmark consumers were removed.

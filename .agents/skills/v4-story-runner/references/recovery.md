# V4 action recovery reference

## Interrupted work

Before anything below, after any interruption (usage limit, crash, closed session, a worker that stopped), run `node .agents/scripts/v4-reconcile.mjs <story-id> --json`. Uncommitted work inside the slice scope is continued, never deleted; out-of-scope work stops with the path list; a worker that died is redispatched on the same Task (`autopilot.md`, "Resume and reconcile"). The rest of this file covers transactions that are partial, locked or marked `RECOVERY_REQUIRED`.

Load the rest of this reference only when a directly observed transaction is partial,
locked, stale, or marked `RECOVERY_REQUIRED`. Recovery is an explicit bounded
action, not a background reconciler and not a continuation inferred from chat.

| Observable state | Required response |
| --- | --- |
| Before mutation | Require the current read-only gate and preserve its HEAD/fingerprint. |
| Dirty implementation worktree | Require exact authorized `--resume-path` values; preserve every file. |
| Focused checks passed before commit | Rerun fresh completion and exact-diff gates before checkpointing. |
| Implementation commit before Plan update | Require an explicit exact checkpoint candidate; never infer ownership from the commit subject. |
| Plan metadata uncommitted | Require `PLAN_UPDATE_PENDING`; commit only the guarded Plan/receipt metadata. |
| Both commits durable | Return `COMPLETE` and the persisted verification successor; do not reimplement or verify automatically. |
| Lock owned by another transaction | Stop and report the identity; never delete or overwrite it. |
| Legacy verification template failure before any metadata write | With explicit recovery authorization, prepare `prepare-recovery-abort` and apply `abort-unwritten-metadata` through Runner using its exact preview/checkpoint. Preserve original journal and owned lock in the recovery archive; mark the transaction ABORTED, then require fresh verification under a new transaction ID. Never rebind or fabricate the missing review. |

Unwritten-metadata retirement is restricted to `verify_slice`, the current
Story/slice, `SUCCESSOR_PROJECTION_MISMATCH`, unchanged metadata and HEAD, an
empty index, and canonical IDLE. Explicit `maintenance_paths` may name only V4
scripts, this recovery reference, and a recovery plan; their bytes are bound to
the preview. It changes no worktree file or Git commit. The owned lock is moved
to the archive after the terminal journal is written; an interrupted archive
step is resumable with the same preview. Foreign locks and partial metadata
are never retired by this operation. A retired transaction ID is terminal.

New metadata transactions validate their candidate before acquiring a lock.
Interrupted metadata writes retain their last phase and candidate file hashes;
recovery consumes matching existing files rather than rebuilding checks from a
missing outcome. Partial or changed files remain RECOVERY_REQUIRED.

## Uncommitted finalization candidate

A `finalize` that wrote the four finalization files (Story, Plan, sprint status,
`finalization.json`) but did not commit them is finished by running
`node .agents/scripts/finalize-story.mjs finalize <id> --expected-head <sha>`
again. There is no separate recovery tool, preview file, fingerprint or owner
authorization.

The finalizer recomputes the projection from the committed Plan, Story and sprint
text at HEAD plus the gate result, and compares each of the four files byte for
byte (LF/CRLF-only differences are ignored). Equal: it runs the normal checks and
commits exactly those four paths as `docs(story-X): finalize for Human Gate`,
returning `HUMAN_GATE_REQUIRED` with `adopted_candidate: true`. Anything else is
refused and left on disk untouched: `FINALIZATION_CANDIDATE_DIVERGED` (a file
differs or is missing, or the gate does not agree), `FINALIZATION_CANDIDATE_EXTRA_PATHS`
(any other path is dirty or staged), `HUMAN_APPROVAL_FORBIDDEN` (the candidate Plan
has `human_approval`). Never fix a diverged candidate by hand-editing it to match;
inspect the diff, then restore the files with the owner's approval and finalize anew.

The lifecycle lock a failed commit keeps (`UNCOMMITTED_FINALIZATION`) is taken over
only when its journal is `finalize_story` for this Story and HEAD with that result,
and only after the byte-equal check passed. A refused candidate leaves the lock in
place. Other kept locks (`RECOVERY_REQUIRED`, a crashed `RUNNING` transaction) are
not taken over.

## Explicit pre-checkpoint staged implementation recovery

When the observed implementation journal is `RECOVERY_REQUIRED`, its
`checkpoint_commit` is absent/null, and the whole exact implementation scope
is staged, do not retry ordinary checkpoint or invent a checkpoint SHA.
Only a Human-authorized `V4_LITE_STAGED_RECOVERY` may use the bounded Runner
operations `prepare-staged-recovery` / `apply-staged-recovery` described in
`.agents/docs/v4-artifact-contract.md`. This is not the metadata-only abort.

Use the committed maintenance checkout's imported Runner against the explicit
Story worktree. Bind `executor_commit` to that checkout's HEAD, and provide the
unchanged `original_preview`, baseline `expected_head`, Story/slice identity,
original exact scope/template and fresh passing `fresh_checks` command records.
First rerun the applicable focused completion/exact-diff gates without editing
product, index, authority or lock. Read-only prepare returns a separately bound
`recovery_preview`; apply requires that exact preview and the explicit Human
authorization. Never copy/cherry-pick runtime code into a blocked Story index,
alter Git config, relax original freshness/hash guards or re-sign the original
preview to make it match.

Before apply, recheck canonical IDLE and current HEAD. Runner `expectedHead`
is the current observable HEAD, while input `expected_head` remains the
original transaction baseline. The recovery kernel alone permits a partial
Plan projection when its sealed journal and exact original/generated bytes
prove a legitimate interrupted metadata write. Other Runner actions still
require the ordinary current validated Plan.

Reject any drift/foreign lock read-only. Apply preserves original journal/lock
bytes in its recovery audit, consumes the staged implementation once, commits
only implementation then Plan/new receipt, and stops at same-slice verification.
Reuse the same preview after interruption; never prepare an unrelated preview,
replay implementation or infer a checkpoint from its subject. Both commits
durable means validated `NOOP`, including an owned-lock release interruption.
Keep existing receipts and every original/rework attempt in finalization.
Recovery never approves verification, executes a successor or completes Story.

## Lead recovery under authorization

Under a valid autopilot or chain authorization the Lead recovers without the owner: a rework within `max_rework_per_slice` (`lead-payload.mjs rework`), a claim scope re-derived from the committed Plan (`refresh-scope --derive`) and a time extension within `max_extension_minutes_per_slice` (`lead-payload.mjs extend`). Each is recorded with `story-registry.mjs record-action`. See `autopilot.md`, "Lead recovery actions".

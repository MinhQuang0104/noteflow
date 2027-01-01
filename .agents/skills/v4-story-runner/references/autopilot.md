# V4 Story autopilot

Load this reference when preparing an owner-requested autopilot authorization
or when the Plan carries one.

1. Run `node .agents/scripts/v4-story-runner.mjs autopilot-status <story-id> --expected-head <sha> --session <id> --lead-generation <n>` using the generation returned by this session's claim, resume or owner-approved takeover. `--session` is this session's registry Lead session; Claude passes `"$CLAUDE_CODE_SESSION_ID"`.
2. If the result is `STOP`, report its reason and the exact owner decision needed, then end the turn. `BUDGET_TIME` counts the Story's *active* minutes for the current slice (the registry `activity` ledger fed by driver heartbeats), not wall-clock time, so idle hours between nights never burn it; the Lead may extend within the owner ceiling `max_extension_minutes_per_slice` (see Lead recovery actions below). The extension is `run <id> --expected-head <sha> --extend-autopilot '{"action":"extend_autopilot","story_id":"<id>","slice_id":"<current slice>","minutes":<5-240>}'`, which opens a fresh window for that slice from now (active minutes recorded before the grant no longer count). For `PHASE_BOUNDARY`, see Phase boundaries below.
3. For `CONTINUE`, load only the one action contract named by the durable Plan.
4. Run that action to its next durable state, then repeat from `autopilot-status`. The loop never crosses a phase boundary: `PHASE_BOUNDARY` ends this session's work.

## Phase boundaries

One session works one Story phase (owner decisions PB-1..PB-3, 2026-12-12).
A boundary opens at `implement_slice` of an `executor: lead` slice
(`implement_slice:<slice>`), at `verify_slice` of a worker slice
(`verify_slice:<slice>`), and at `finalize_story`. A Lead slice's own verify and
rework, and a worker slice's dispatch and rework, stay inside the phase.

The registry binds the Lead session to the boundary it started at: a claim
binds to none (the start phase), a resume or takeover to the current boundary.
`autopilot-status` stops with `SESSION_REQUIRED` without `--session`,
`SESSION_NOT_LEAD` when the flag is not the registry's Lead session, and
`PHASE_BOUNDARY` (with `boundary`) when the next action opens a boundary the
session is not bound to. Inside Claude Code a `--session` that differs from
`CLAUDE_CODE_SESSION_ID` is `INVALID` `SESSION_ENV_MISMATCH`. These checks
guard against mistakes; they are not a security boundary.

On `PHASE_BOUNDARY`, report it and end the turn; propose a fresh session even
when the owner said "continue". In the fresh session (a new window, or `/clear`,
which gives Claude Code a new session id) the same Lead vendor rebinds the
claim, keeping the generation, and resumes from `autopilot-status`:

```text
node .agents/scripts/story-registry.mjs resume <story-id> --generation <n> --session <new-session-id>
```

Resume is accepted only at a boundary (`RESUME_NOT_AT_BOUNDARY`) and only for a
session id that never led the Story (`RESUME_SESSION_NOT_FRESH`). A vendor
switch, crash or context threshold stays an owner takeover, which also starts
fresh at the current boundary.

Only the owner waives a boundary for the current session, never the Lead:

```text
node .agents/scripts/story-registry.mjs allow-same-session <story-id> --waiver '{"action":"allow_same_session","story_id":"<id>","boundary":"implement_slice:A"}'
```

The waiver names the current boundary (`WAIVER_BOUNDARY_NOT_CURRENT` otherwise)
and is used up when the session reaches the next one. `"boundary":"story"`
waives every boundary for this session, only for a Story whose Plan risk is
`LOW` (`WAIVER_STORY_REQUIRES_LOW_RISK`); MEDIUM and HIGH Stories need one
waiver per boundary. The registry keeps `resumes` and `waivers` as a log.

The overnight driver starts a fresh Claude process per action, so it runs
`resume` with a new driver session itself at each boundary.

Each action re-reads the Plan, Git state, and receipts before acting. Chat
memory is never evidence, including after a context compaction or vendor change.

## Night chain

A committed owner chain authorization (`chain-authorization.json` on `chain`,
written only by `v4-chain.mjs authorize`) is the autopilot authorization of
every Story listed in it that was claimed in chain mode (`claim --chain`). Trust
rests on the commit the Story started from, so editing the file in a worktree
grants nothing. Budgets come from its entry (defaults: all slices, 3 reworks, 120
minutes per slice) and count from that base commit; an owner autopilot record in
the Plan wins.

- **AI_REVIEW_REQUIRED.** Under that coverage, `autopilot-status` stops at a
  checkpointed HIGH slice, or a MEDIUM slice the Lead itself implemented, with
  `AI_REVIEW_REQUIRED`. The driver, not the Lead, launches `v4-ai-reviewer.mjs`;
  a `forbidden_review_flags` finding parks the Story for the owner. A Lead never
  records an `ai_reviewer` review.
- **Phase boundaries.** The chain driver passes `--session` and resumes a fresh
  driver session at `PHASE_BOUNDARY`; it never uses the owner waiver.
- **Lead generation.** `--lead-generation` is required for every chain Story, as
  elsewhere; a stale generation is fenced.
- **Human evidence.** During a run `approver_type: 'human'` anywhere (receipt,
  Plan, claim) is forged evidence and stops the whole run.
- **Completion (morning).** `PROVISIONAL_DONE` stays `review` in sprint status.
  The owner gives the existing Human Gate approval on the Story branch, the Lead
  runs `complete_story` there, then `node .agents/scripts/v4-chain.mjs
  record-complete <id>` merges that commit into `chain` (`--no-ff`) and marks the
  record `COMPLETED`. The owner-payload steps `scope-form`, `approve-scope` and
  `complete` need no claim: they read the `PROVISIONAL_DONE` record. Do not
  re-claim before `record-complete`.
  After a manual `finalize-story.mjs finalize` outside the chain driver,
  `record-complete` refuses `NO_PROVISIONAL_RECORD`, because only the driver merges
  the Story into `chain` and marks it `PROVISIONAL_DONE`. Rerun the chain
  (`node .agents/scripts/v4-overnight.mjs run --chain`) so the driver does that
  BEFORE the owner runs the Human Gate.
- **Promote.** `node .agents/scripts/v4-chain.mjs promote --through <id>` (Lead or
  driver) needs every Story up to `<id>` done and no merely `PROVISIONAL_DONE`
  Story below that commit; it pushes only `promote/<id>` and opens the pull
  request into `develop`. The owner merges it.
- **Reject and revoke (owner only, denied to the Lead and children).**
  `v4-chain.mjs reject <id> [--reason]` reverts the Story's chain merge, marks
  dependents `NEEDS_REDO` and reverts them too (all or nothing). `v4-chain.mjs
  revoke [<id>]` commits `chain-revocations.json` on `chain`: with a Story, its
  coverage becomes `CHAIN_REVOKED` and `autopilot-status` stops it with
  `REVOKED`; without, the driver stops the run (`CHAIN_REVOKED`) at its next
  check. The coverage loader reads revocations from the `chain` tip, not from the
  Story worktree. A new `authorize` supersedes older revocations.
- **Kernel fixes during a chain (owner decision 2026-12-19).** Chain children run
  the kernel of the `chain` worktree, which the driver syncs from `develop` at the
  start of each run, so a kernel fix merged only into `develop` waits for the
  owner. The Lead may instead merge a fix straight into `chain`:
  - Only a fix that does not touch authority: scripts under `.agents/scripts/`,
    child briefs, docs and tests. These always go through an owner-merged pull
    request instead: `.claude/settings*.json`, `.agents/config/overnight-settings.json`,
    the worker allowlists in `v4-worker-executors.mjs`, any deny rule,
    `owner-payload.mjs`, `v4-chain.mjs` `authorize`/`reject`/`revoke`,
    `chain-authorization.json`, `chain-revocations.json`, `v4-review-policy.mjs`,
    and anything about the Human Gate.
  - Only while no chain run is active. Creating a worktree or branch, merging or
    writing git config during a run stops it (`RUN_STOP GITCONFIG`).
  - Before the merge: the focused tests of the changed files and
    `node .agents/scripts/v4-test-inventory.mjs --check`.
  - Afterwards the Lead still opens a pull request into `develop` with the same
    fix, noting "ran on chain from commit <sha>", runs the full `npm run test:v4`
    once for it, and the owner merges it.

## Claim and generation

Before the owner records `authorize_autopilot`, claim the Story from its owning
worktree. The canonical V3 pointer must be `IDLE`, the Story checkout must be
READY, and its Plan must validate:

```text
node .agents/scripts/story-registry.mjs claim <story-id> --worktree <absolute-path> --lead-vendor codex|claude --session <session-id>
```

The result records the Lead and returns `record.generation`. Keep that value
for this session; an existing claim returns `STORY_ALREADY_CLAIMED` with its
holder. The owner then uses the Runner's `--authorize-autopilot <owner-json>`
operation with the current `--expected-head` and approved budgets. Authorization
is an owner operation and does not require a generation.

Pass `--lead-generation <n>` to Runner calls for `checkpoint`, `verify`,
`record-review`, `prepare-rework` / `apply-rework`, and `finalize_story` under
autopilot. Direct kernel requests carry the same value as `lead_generation`.
These Lead writes check the claim before acting and again immediately after
acquiring their transaction lock. Missing claim or generation stops with
`REGISTRY_CLAIM_REQUIRED`; a superseded generation stops with
`GENERATION_FENCED`. Report and stop; never adopt a new generation without the
owner's takeover decision.

Owner operations are never fenced: `--approve-exact-scope`, `complete_story`,
`record-owner-review`, `--authorize-autopilot` / `--revoke-autopilot` /
`--extend-autopilot` (the Lead's own extension within the ceiling goes through `lead-payload.mjs extend`), `story-registry.mjs allow-same-session`, and owner
or maintenance recovery. Read-only `prepare` and `autopilot-status` are not
fenced; status still reports claim or generation failures as STOP reasons.
`complete_story`, owner review and Human Gate remain manual (D-P5-a).

## Heartbeat, release and takeover

On each state change, update the registry with this session's generation:

```text
node .agents/scripts/story-registry.mjs heartbeat <story-id> --generation <n> --state <STATE>
node .agents/scripts/story-registry.mjs status --json
```

`heartbeat` also takes `--slice <id>` and `--active-ms <n>`: the driver passes the measured duration of a child or review session (capped at 4 h) and the registry appends `{at, slice, ms}` to `record.activity` (last 200). Without `--active-ms` a gap since the previous *working* heartbeat counts, capped at 15 minutes; `BLOCKED`, `WAITING_HUMAN` and `PR_OPEN` add nothing. A Story with no activity yet counts 0.

States are `IMPLEMENTING`, `WAITING_WORKER`, `REVIEWING`, `WAITING_HUMAN`,
`BLOCKED` and `INTEGRATING`. The dashboard derives `STALE?`, `ORPHANED` and
`WAITING_OWNER`; heartbeat age never grants authority or triggers takeover.

### Resume and reconcile

After any pause (usage limit, crash, closed session, a dead worker) run `node .agents/scripts/v4-reconcile.mjs <story-id> --json` before the next action. It is read-only and returns `{ state, wip: { paths, inScope, outOfScope, digest }, worker: { taskId, liveness }, next }`:

| State | Meaning | Response |
| --- | --- | --- |
| `CLEAN` | nothing uncommitted, no worker to supervise | run the next action |
| `WIP_IN_SCOPE` | uncommitted work inside the slice scope (soft globs and tolerated metadata count) | continue from it; never delete, overwrite or commit it by hand |
| `WIP_OUT_OF_SCOPE` | a HARD path outside the scope is uncommitted | stop with the path list; nothing is deleted |
| `WORKER_LIVE` | a worker may still run, or Orca cannot say | keep supervising; never start a second worker |
| `WORKER_DEAD` | Task without `worker_done`, latest Dispatch not `live`, its terminal absent from `orca terminal list` (15 min grace only if a timestamp exists) | redispatch the same Task with `--resume-wip`; at most 2 restarts per attempt, then `NEEDS_HUMAN` |

The night chain driver runs the same check before every child (`RECONCILE` events); changed WIP counts as progress. A usage-limit pause does not count against the run deadline (cap 8 h per run); when the reset lies past the deadline the run stops with `USAGE_LIMIT_SUSPENDED` and saves `limit-pause.json`, which the next run waits for and clears.

After merge, release the record with
`node .agents/scripts/story-registry.mjs release <story-id> --generation <n> --merged`.
For an explicit abort, `--abort` archives the record in `aborted/` and keeps the
worktree. Only the owner uses `--orphaned`, and only after the worktree is gone.
The integration command below releases the claim after a successful merge.

`CONFLICT` `REGISTRY_MUTATION_LOCKED` means another registry write for that
Story holds `<git-common-dir>/noteflow-v4-runs/story-<story-id>.lock`. Report
it and stop; never delete the lock yourself. Only the owner removes it, after
confirming no registry command for that Story is still running and that
`stories/<story-id>.json` still parses.

`<git-common-dir>/noteflow-v4-runs/scope.lock` protects the claim critical
section across all Stories. A held lock yields `REGISTRY_MUTATION_LOCKED`;
the Lead reports it and stops, and never removes the lock. Only the owner
removes it after confirming no claim is running.

Only the owner may replace a Lead:

```text
node .agents/scripts/story-registry.mjs claim <story-id> --takeover --lead-vendor codex|claude --session <replacement-session-id>
```

Takeover increments the generation and records the previous vendor, session
and generation. It preserves the Story's worktree. The new
session uses the returned generation, reloads the Plan and current Git state,
and resumes from `autopilot-status`; the previous session's writes are refused.

By the owner's standing decision (Story Canvas SC-6, 2026-11-29) the companion
tool may run that takeover for a Lead session it opened itself, only when the
session's context passed the owner's threshold or the session was compacted.
A Lead never runs it, and the tool never does it for another reason.

When a control-plane detour blocks the Story, the Lead that opens the detour PR
links it, from the canonical integration branch checkout:

```text
node .agents/scripts/story-registry.mjs link-detour <story-id> --generation <n> --branch <work-branch> --pr <number>
```

The link is append-only and idempotent, refuses Story and integration branches
(`DETOUR_BRANCH_NOT_ALLOWED`), keeps the generation, and stores no PR state.
`status --json` returns it in `detours`.

Plan maintenance that only adds scope paths (no removed path, executor change or other slice edit, same normative digest and AC) is a Lead action under an active Plan `autopilot` block (`revoked: false`) as well as under a chain: `v4-plan-maintenance.mjs record` writes the record against the autopilot's `authorized_head`, and a product-intent change is still refused. Consumer test files outside a slice scope need no maintenance: the soft-scope policy admits them (see `worker-executor.md`).

The claim's `declaredScope` is fixed at claim time. After an owner-approved Plan
maintenance commit adds scope paths, AGY dispatch reports `SCOPE_UNDECLARED`
until only the owner runs, from the canonical integration branch checkout:

```text
node .agents/scripts/story-registry.mjs refresh-scope <story-id> --generation <n>
```

It re-derives scope and resources from the committed Plan, only adds (otherwise
`SCOPE_REFRESH_NOT_ADDITIVE`), refuses an uncommitted Plan or a path another
claim holds, keeps the generation, and appends `scopeRefreshes`. The Lead never
runs it; takeover does not refresh scope.

## Integration after complete_story

After the owner manually runs `complete_story`, require the Plan's
`lifecycle_snapshot: done` and a READY completion check. The old `integrate`
verb returns `INTEGRATE_RETIRED`. Integration proceeds in two steps: `propose`
and `land`.

From the owning Story worktree, use the held claim's generation to propose:

```text
node .agents/scripts/integrate-story.mjs propose <story-id> --generation <n> --canonical <absolute-integration-checkout>
```

The canonical checkout must be clean and on the integration branch (`develop`).
Every commit the Story branch adds after its completion commit (the last commit of
its Plan) and that `origin/develop` lacks is outside the Human-approved scope:
propose stops with `POST_COMPLETION_COMMITS_UNACCEPTED` and lists them. Only the
owner may accept them, one exact SHA each:
`--accept-post-completion <sha>` (repeat per commit). An accepted SHA that is not such a
commit stops with `ACCEPTED_COMMIT_NOT_POST_COMPLETION`. The PR body lists the
accepted commits. The Lead never passes this flag on its own.
The command takes `<git-common-dir>/noteflow-v4-runs/integration.lock`, fetches
`origin/develop`, creates a scratch worktree at the current integration base,
and runs a preflight merge with `--no-ff` and message `merge(story-<id>): integrate`.
It never rebases the Story: approval and checkpoint SHAs remain intact. The
owner-maintained `.agents/config/integration-checks.json` runs full `npm run test:v4`
and the Story completion check on that preflight merge. Logs stay under
`<git-common-dir>/noteflow-v4-runs/integration/`.

Only after all checks pass and generation and Story head still match does the command
push the Story branch (without force) and open a pull request into the integration
branch (`gh pr create --base develop`). An existing open PR for the same head is reused.
The registry records heartbeat state `PR_OPEN`. Integration is a first-come retry
queue, without a daemon; a held lock yields `INTEGRATION_BUSY` and must not be deleted
by the Lead.

The repository owner reviews and merges the pull request on GitHub using a merge
commit (`--no-ff`).

After the owner merges the PR, finalize the integration with `land`:

```text
node .agents/scripts/integrate-story.mjs land <story-id> --generation <n> --canonical <absolute-integration-checkout>
```

`land` verifies the merged PR via `gh pr view`. Refusals include `PR_NOT_MERGED`,
`PR_CLOSED_UNMERGED`, `PR_HEAD_MISMATCH`, `MERGE_METHOD_INVALID`, and
`CANONICAL_NOT_FAST_FORWARD`. On success, it fast-forwards the canonical
integration branch to `origin/develop`, releases the registry claim (`--merged`),
and keeps the integration marker, rewriting it with status `MERGED` and
`mergeCommit` so a rerun returns `READY`.

`MERGE_CONFLICT` reports paths, aborts the scratch merge and stops for the
owner; never resolve conflicts automatically, including lifecycle conflicts.
Failing checks retain logs and leave the integration branch unchanged. Report
the failure and stop. The dashboard shows `INTEGRATING`, `PR_OPEN`,
`MERGE_CONFLICT` or `READY_TO_INTEGRATE` (done with completion READY), together
with held hot paths and resources.

`start_story` and `complete_story` write only the Story's own lifecycle entry
on its branch; integration merges those entries into the integration branch.
`complete_story`, owner review and the Human Gate stay manual.

## Canonical kernel

A Story always runs the canonical integration-branch kernel by absolute path with cwd = the Story
worktree; its branch copy of `.agents/scripts` never executes. The commands a child or Lead copies
name that kernel (`node <kernel>/<script>.mjs`): the driver writes them into the child brief and
writes `<runDir>/settings.json` with the same absolute paths, so the relative `node .agents/scripts/`
spelling is denied for a child. An interactive Lead may use either spelling. The registry
`controlPlaneCommit` is informational only. Report stale policy (`AGENTS.md`, router, Runner skill)
against the canonical integration branch as information; it does not stop the Story. A Plan whose
`schema_version` the kernel does not read stops with `PLAN_SCHEMA_UNSUPPORTED`.

## The verify step

One `verify_slice` step covers verification, review and `record-review`, and
the P2 policy rework path through its next durable state. If the step is
interrupted before that state, rerun it from the start; checks and pending
evidence are regenerated. `HUMAN_REVIEW_REQUIRED` and `HUMAN_REQUIRED` are
in-step outcomes: report them and stop rather than treating them as status
reasons.

After compaction, the context threshold, a crash, or a vendor switch, the
owner opens a fresh session and explicitly performs the takeover above. The
fresh session resumes from `autopilot-status` with its new generation. A
compacted session is replaced, never continued, also when the compaction
happened while it was idle: it reports and stops.

When the outcome is an owner decision (owner review or owner-authorized
rework), the Lead leaves the exact verify payload (with its `preview`) and the
verify result (written by the verify command's `--result-out <path>`, byte-identical
to the old stdout; stdout then carries only a compact summary) in the Story worktree's ignored scratch directory as
`.agent-state/v4-scratch/<e>-<s>-<slice>-verify.json` and `…-verify-result.json`,
and reports its proposed obligation evidence and any extra review commands. The
owner's operation payload is built by `owner-payload.mjs` for the owner; a Lead
never builds or runs it. The deny rules below stop the direct command; they are a
guard against mistakes, not a security boundary.

Claude reaches the runner by its file path. Both vendors need the allowlists
below: Orca orchestration and terminal commands, the repository scripts, the
slice checks, and read-only git.

## Vendor allowlists

The repository's `.claude/settings.json` carries the Claude Code entries (owner
decision, 2026-10-08), so every Story worktree has them; a test keeps that file
equal to the block below. The owner applies the Codex entries once in Codex's
user configuration.

Claude Code `.claude/settings.json` (`permissions.allow`):

```json
{
  "permissions": {
    "allow": [
      "Bash(orca orchestration *)",
      "Bash(orca terminal *)",
      "Bash(node .agents/scripts/*)",
      "Bash(node --test *)",
      "Bash(git status *)",
      "Bash(git diff *)",
      "Bash(git log *)",
      "Bash(git show *)",
      "Bash(git rev-parse *)",
      "Bash(git ls-files *)",
      "Bash(git merge-base *)",
      "Bash(git worktree list *)",
      "Bash(gh pr create *)",
      "Bash(gh pr view *)",
      "Bash(gh pr list *)",
      "Bash(gh pr checks *)",
      "Bash(git push origin feature/*)",
      "Bash(git push origin docs/*)",
      "Bash(git push origin chore/*)",
      "Bash(git push origin arch/*)",
      "Bash(git push origin fix/*)",
      "PowerShell(node .agents/scripts/*)",
      "PowerShell(node */.agents/scripts/*)",
      "PowerShell(orca terminal *)"
    ],
    "deny": [
      "Bash(gh pr merge*)",
      "Bash(git push * develop*)",
      "Bash(git push * main*)",
      "Bash(git push * prod*)",
      "Bash(git push --force*)",
      "Bash(git push -f*)",
      "Bash(git push * --force*)",
      "Bash(git push *:*)",
      "Bash(git push *+*)",
      "Bash(git push *--all*)",
      "Bash(git push *--mirror*)",
      "Bash(git push *--delete*)",
      "Bash(git push * -d *)",
      "Bash(git push *--tags*)",
      "Bash(git push * -f*)",
      "Bash(node *owner-payload.mjs*)",
      "PowerShell(node *owner-payload.mjs*)",
      "Bash(node *v4-chain.mjs authorize*)",
      "PowerShell(node *v4-chain.mjs authorize*)",
      "Bash(node *v4-chain.mjs reject*)",
      "PowerShell(node *v4-chain.mjs reject*)",
      "Bash(node *v4-chain.mjs revoke*)",
      "PowerShell(node *v4-chain.mjs revoke*)",
      "Bash(node *v4-ai-reviewer.mjs*)",
      "PowerShell(node *v4-ai-reviewer.mjs*)",
      "Bash(node *story-registry.mjs allow-same-session*)",
      "PowerShell(node *story-registry.mjs allow-same-session*)",
      "PowerShell(gh pr merge*)",
      "Bash(git push)",
      "PowerShell(git push)",
      "Bash(git push origin)",
      "PowerShell(git push origin)",
      "PowerShell(git push * develop*)",
      "PowerShell(git push * main*)",
      "PowerShell(git push * prod*)",
      "PowerShell(git push --force*)",
      "PowerShell(git push -f*)",
      "PowerShell(git push * --force*)",
      "PowerShell(git push * -f*)",
      "Bash(git push *:**)",
      "PowerShell(git push *:**)",
      "PowerShell(git push *+*)",
      "PowerShell(git push *--all*)",
      "PowerShell(git push *--mirror*)",
      "PowerShell(git push *--delete*)",
      "Bash(git push -d *)",
      "PowerShell(git push -d *)",
      "PowerShell(git push * -d *)",
      "PowerShell(git push *--tags*)"
    ]
  }
}
```

Codex (checked on codex-cli 0.161.0): append to the user-level rules file
`~/.codex/rules/default.rules`, once for every worktree. Rules match whole
leading argv tokens, so scripts are listed one by one instead of a wildcard:

```python
prefix_rule(pattern=["orca", "orchestration"], decision="allow")
prefix_rule(pattern=["orca", "terminal"], decision="allow")
prefix_rule(pattern=["node", "--test"], decision="allow")
prefix_rule(pattern=["node", ".agents/scripts/v4-story-runner.mjs"], decision="allow")
prefix_rule(pattern=["node", ".agents/scripts/check-story-plan.mjs"], decision="allow")
prefix_rule(pattern=["node", ".agents/scripts/compile-v4-context.mjs"], decision="allow")
prefix_rule(pattern=["node", ".agents/scripts/check-slice-implementation.mjs"], decision="allow")
prefix_rule(pattern=["node", ".agents/scripts/check-slice-verification.mjs"], decision="allow")
prefix_rule(pattern=["node", ".agents/scripts/build-worker-contract.mjs"], decision="allow")
prefix_rule(pattern=["node", ".agents/scripts/check-worker-scope.mjs"], decision="allow")
prefix_rule(pattern=["node", ".agents/scripts/move-worker-contract.mjs"], decision="allow")
prefix_rule(pattern=["node", ".agents/scripts/check-story-finalization.mjs"], decision="allow")
prefix_rule(pattern=["node", ".agents/scripts/check-story-completion.mjs"], decision="allow")
prefix_rule(pattern=["node", ".agents/scripts/start-story.mjs"], decision="allow")
prefix_rule(pattern=["node", ".agents/scripts/story-registry.mjs"], decision="allow")
prefix_rule(pattern=["node", ".agents/scripts/story-scope.mjs"], decision="allow")
prefix_rule(pattern=["node", ".agents/scripts/integrate-story.mjs"], decision="allow")
prefix_rule(pattern=["git", "status"], decision="allow")
prefix_rule(pattern=["git", "diff"], decision="allow")
prefix_rule(pattern=["git", "log"], decision="allow")
prefix_rule(pattern=["git", "show"], decision="allow")
prefix_rule(pattern=["git", "rev-parse"], decision="allow")
prefix_rule(pattern=["git", "ls-files"], decision="allow")
prefix_rule(pattern=["git", "merge-base"], decision="allow")
prefix_rule(pattern=["git", "worktree", "list"], decision="allow")
prefix_rule(pattern=["gh", "pr", "create"], decision="allow")
prefix_rule(pattern=["gh", "pr", "view"], decision="allow")
prefix_rule(pattern=["gh", "pr", "list"], decision="allow")
prefix_rule(pattern=["gh", "pr", "checks"], decision="allow")
```

A command written with backslashes (`.agents\scripts\...`) or through `node -e`
does not match and still prompts.

Git stays read-only except for pushing work branches: the kernel scripts make every commit, and `AGENTS.md`
forbids reset, clean and stash, so `git add|commit|push|reset|clean|stash|
checkout|rebase|branch -D` keep prompting. Pushes to `develop`/`main`/`prod` and `gh pr merge`
must never be allowed. Add a Story's own declared
verification commands (for example its `npm`/`php artisan test` lines) per
Story rather than broad `npm *` or `php *` entries.

## Lead recovery actions

Under a valid Plan `autopilot` authorization or chain coverage the Lead (or the chain driver) may do three recoveries without the owner. Each is recorded as a `leadActions` entry in the registry record and listed in the chain report ("Lead actions"):

- **Rework** within `max_rework_per_slice`: `lead-payload.mjs rework <id> --input <json> --lead-generation <n>` builds the `prepare-rework`/`apply-rework` payload (one shared builder with the driver and `owner-payload.mjs`) and a `record-action REWORK` command. The findings must come from an independent review (AI reviewer or human); the Lead's own review of a Lead-authored slice is refused (`REWORK_SELF_REVIEW_FORBIDDEN`), a spent budget is `BUDGET_REWORK`, and the kernel policy must still decide `REWORK`.
- **Claim scope** derived from the committed Plan: `story-registry.mjs refresh-scope <id> --generation <n> --derive` accepts additions and removals, needs the authorization (`DERIVE_NOT_AUTHORIZED`) and a committed Plan (`PLAN_UNCOMMITTED`), keeps conflict checks against other claims, and needs no maintenance record. `checkSlice` no longer compares against a frozen `declaredScope`.
- **Time extension** up to the owner ceiling `max_extension_minutes_per_slice` (0–480; absent or 0 means none; `authorize-chain` and `owner-payload.mjs authorize` default to 120): `lead-payload.mjs extend <id> --minutes <5-240> --lead-generation <n>`, then `story-registry.mjs record-action <id> --generation <n> --kind EXTEND --detail '{...}'`. Past the ceiling is `EXTENSION_CEILING_EXCEEDED`. The chain driver extends once before parking on `BUDGET_TIME`.

The owner keeps `owner-payload.mjs`, authorize/revoke, the ceiling itself and the Human Gate; `.claude/settings.json` and the overnight deny rules are unchanged.

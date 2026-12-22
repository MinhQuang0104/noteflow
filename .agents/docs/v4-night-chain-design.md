# V4 night chain: design proposal

## Status

**BUILT (phases C1-C5 on `arch/night-chain`: C1 9ff8ac4a, C2 068b9735, C3 be3ab240, C4a 928df020, C4b d131a47b, C5 see git log; develop merged at 16e26b56). Pilot 4.3 → 4.6 run 2026-12-13, both Stories promoted into `develop` via PR #50 (2026-12-14); lessons in §16.** This record is a design
rationale. It is not loaded by the router or by any Runner action, and it grants
no authority. Root `AGENTS.md`, the router and the Runner contracts stay
authoritative. Each build phase (§12) goes through the V4 Lite migration lane
and needs the full `npm run test:v4` suite on its exact commit.

When accepted, this design replaces `v4-auto-lane-stage2-deferred.md` as the
next step after the overnight MVP (`v4-overnight-runner-design.md`). It reuses
the MVP driver, the deny rules and the night baseline, and it takes over three
stage 2 ideas in simpler form: a long-lived branch the Stories stack on, a
driver-spawned reviewer, and moving the Human Gate out of the run. It drops the
overlay `O`, the owner proxy and the decision tiers.

## Objective

Run an ordered chain of Stories unattended, in one go, including Stories that
depend on each other. No Story waits for the owner inside the run:

- HIGH slices are reviewed by an independent AI reviewer, not by the owner;
- the per-Story Human Gate is taken later, from a report, while the chain goes
  on;
- a Story that needs a human is parked, and only the Stories that depend on it
  are skipped.

The owner approves the chain before it runs and approves each Story's Human
Gate afterwards. Approved Stories reach `develop` one by one, in chain order,
through ordinary pull requests that the owner merges.

## Why the MVP cannot do this

- `start-story.mjs` refuses a Story whose `dependency_sprint_keys` are not
  `done` in `sprint-status.yaml` (`DEPENDENCIES_NOT_DONE`). `done` needs the
  Human Gate and integration into `develop`, so a dependent Story waits for the
  owner.
- `v4-review-policy.mjs` answers `HUMAN_REVIEW_REQUIRED`
  (`HIGH_RISK_REQUIRES_HUMAN_REVIEW`) for every HIGH slice. With most remaining
  Stories HIGH, a night run advances about one slice per Story (MVP §10.4).
- Each Story is started and authorized one by one by the owner (`prepare`), and
  feature-map anchors are refreshed by a separate pull request after each
  Story.

## Owner decisions (2026-12-12)

| # | Decision |
|---|---|
| NC-1 | One long-lived, rolling branch `chain`. Stories run in queue order, each created from the current tip of `chain`, and each finished Story is merged into `chain`. The chain keeps running Stories; approved Stories are promoted into `develop` sequentially and flexibly, one or several at a time (§7). |
| NC-2 | HIGH slices are approved by an independent AI reviewer, not by the owner (§4). |
| NC-3 | The per-Story Human Gate leaves the run. A Story ends the run as `PROVISIONAL_DONE` on `chain`; it becomes `done` only with the existing human approval (§2, §7). |
| NC-4 | The Lead gets broad Plan maintenance authority on the chain: scope, slices, executors, verification and tests, without asking. Every change is recorded and listed in the report (§5). |
| NC-5 | No limit on the number of Stories in one run. |
| NC-6 | The cost of a rejected Story (everything stacked on it is redone) is accepted while the lane is an experiment; the owner currently approves every Story. |
| NC-7 | Hitting the Claude usage limit is a pause, not a stop: the run resumes when the limit resets (§8). |
| NC-8 | Same-OS-account risk accepted, as for Story Canvas (SC decisions). Anchors in §9 still hold. |
| NC-9 | `forbidden_review_flags` defaults to empty: the AI reviewer may approve every HIGH slice, including `SECURITY`, `AUTH`, `MIGRATION` and `DESTRUCTIVE` flags. Every such approval is listed in the report. |
| NC-10 | A `SPEC_AMBIGUITY` finding is resolved by the Lead, recorded and listed in the report. Only a change to an acceptance criterion parks the Story. |

Unchanged:

- agents never push or merge `develop`, `main` or `prod`, and never merge a
  pull request;
- no agent ever records `human` evidence (review, approval, authorization);
- `done` still needs `HUMAN_GATE` approval of the exact scope (AGENTS.md
  Deterministic Done Gate);
- product intent stays owned by BMAD (`docs/product/epics.md` and the Story
  files' acceptance criteria).

## 1. Topology and flow

```text
canonical checkout   D:/.../New_Project_My_Note   stays clean on develop; pointer lives here
chain worktree       .../chain   (branch chain)   driver home, merge target of Stories
story worktrees      .../story-<id>               one per Story, created from the chain tip

develop ──●──────────●─────────────●──────────────▶   owner merges promote PRs
           \ sync     ▲ promote 4.3 ▲ promote 4.6,4.4
chain ──────●── 4.3 ─a─┴── 4.6 ─a── 4.4 ─a── 4.5 ─a──▶   (a = anchor refresh commit)
               ▲          ▲         ▲         ▲
            story/4.3  story/4.6  story/4.4  story/4.5
```

**Evening, owner present (once per chain, not per Story).**

1. The owner reviews the queue: Story order, budgets, forbidden review flags
   (§4), and confirms the Plans.
2. The owner runs one owner operation, `authorize-chain`, which commits the
   chain authorization on `chain` (§6). It replaces the per-Story `prepare`
   start plus `--authorize-autopilot` of the MVP.

**Run, unattended.**

```text
preflight: pointer IDLE · canonical clean on develop · chain worktree clean
           · sync develop → chain (§6) · Docker/test DB ready · record baseline (§9)
for each queued Story, in order:
  dependencies all done or PROVISIONAL_DONE on this chain?  no → SKIPPED (lists the blocker)
  story worktree from chain tip → claim → start-story (chain readiness, §3)
  loop autopilot-status:
    CONTINUE implement/verify → one child per action (as MVP)
    review needed (MEDIUM same-Lead, HIGH)  → driver spawns AI reviewer (§4)
    Plan gap found by the Lead              → Lead Plan maintenance (§5), continue
    usage limit                             → wait for reset, rerun the action (§8)
    human needed (§4 forbidden flag, NEEDS_HUMAN_DECISION, product AC change,
                  rework exhausted, merge conflict, env failure) → PARKED
  all slices approved → finalize → PROVISIONAL_DONE
  driver merges story branch into chain · anchor refresh commit · release claim
write report (§10)
```

**Later, owner (whenever convenient, while the chain may still be running).**

Read the report, approve Human Gates in chain order, open or let the tool open
the promote pull request, merge it on GitHub (§7).

## 2. Lifecycle: `PROVISIONAL_DONE`

- New registry and lifecycle state between "all slices approved and Story
  finalized" and `done`. It means: every AC evidenced, deterministic checks
  green, every slice approved by an allowed reviewer, Story branch merged into
  `chain`, Human Gate not yet given.
- `sprint-status.yaml` on `chain` marks such a Story `review` (existing value;
  no new sprint status). The registry record carries `PROVISIONAL_DONE`, the
  chain merge commit and the Story's final commit.
- `check-story-completion.mjs` is unchanged: `done` still needs
  `approver_type: 'human'`. Completion runs later, on the Story branch, after
  the owner's approval (§7).
- The claim and its resources (`e2e-db`) are released at `PROVISIONAL_DONE`, so
  the next Story can claim them.

## 3. Readiness on the chain

`start-story` gains a chain mode, enabled only by a valid chain authorization
that lists the Story:

- the Story worktree is created from the chain tip, and the readiness check
  accepts `chain` as base instead of `develop` (`CANONICAL_NOT_ON_INTEGRATION`
  and policy drift checks compare against the chain commit);
- a dependency in `dependency_sprint_keys` is satisfied by `done`, **or** by
  `review` when the registry says `PROVISIONAL_DONE` on this chain and the
  dependency's chain merge commit is an ancestor of `HEAD`;
- `controlPlaneCommit` records the chain commit the Story starts from. It is informational (P4): a Story always
  runs the canonical kernel, the chain worktree's `.agents/scripts` after the sync (§6), by absolute path.

## 4. AI reviewer

- **Who launches it.** The driver, not the Lead, so the Lead cannot pick its
  reviewer or its verdict. This is the stage 2 §14 gap 1 fix: the driver runs
  `verify` itself for a slice that needs review, keeps the pending review in
  memory, and passes it to the reviewer.
- **Who it is.** A fresh `claude -p` session, model Opus, read-only tools, no
  memory of the implementation session. Input: the verify handoff (pending
  review, checkpoint, exact diff, Plan obligations, check logs). Output: a
  structured verdict (`APPROVE`, `CHANGES_REQUIRED` with classified findings).
  The model and effort come from the table in `v4-model-tiers.mjs`; the launcher
  passes both explicitly (`--model`, `--effort`). Claude Code can switch models
  by itself, so after a parsed result the launcher compares the models in
  `modelUsage` (`canonicalModel`, else the key) with the requested one. If
  `modelUsage` is missing or empty, or any other model ran, it stops with
  `MODEL_MISMATCH` (requested and actual models in the reason): nothing is
  recorded, no verdict is returned, no rework starts, and the driver parks the
  Story for the owner as `AI_REVIEW_MODEL_MISMATCH` without a retry.
  Its prompt is adversarial: for every acceptance criterion it must name a test
  that asserts the outcome, not only that a check ran (the 4.1 run 6 and
  F-42B-3 misses).
- **What it may approve.** New reviewer type `ai_reviewer` (vendor, model,
  session id, transcript path, prompt digest recorded in the receipt). The
  review policy allows `APPROVE_ALLOWED` for HIGH, and for MEDIUM same-Lead
  slices, only when a valid chain authorization covers the Story and the
  slice's flags are not in the authorization's `forbidden_review_flags`.
  Default: empty (NC-9); the owner may list flags that still need a human.
- **Findings.** `VALID` → existing rework loop (attempts 1–3, rework receipts).
  `FALSE_POSITIVE` → recorded. `SPEC_AMBIGUITY` → the Lead resolves it (NC-10),
  recorded for the report; a change to an acceptance criterion → `PARKED`. `NEEDS_HUMAN_DECISION` → `PARKED`.
- **Independence.** A worker-executed slice keeps the existing independent Lead
  review; the AI reviewer is added only where the policy today requires the
  owner. A Claude worker slice still takes a Lead review because the worker and
  the Lead differ; an Opus-Lead slice takes a fresh Opus reviewer session.

## 5. Lead Plan maintenance on the chain (NC-4)

Today Plan maintenance after start is owner-approved in chat, and the claim's
`declaredScope` can only be widened by the owner-only `refresh-scope`. On a
chain-authorized Story:

- The Lead may commit Plan maintenance without asking: add or move scope paths,
  split or reorder slices, change executors (for example `agy` → `claude`),
  change verification commands and test obligations, adjust design notes.
- Each maintenance commit carries a structured record (reason, before/after
  Plan digest, paths added) under the Story's artifacts; the report lists all
  of them.
- The driver, not the Lead, runs the scope refresh for the claim after a
  maintenance commit, so `check-slice` keeps working for worker slices.
- Limit: a change to an acceptance criterion, to `docs/product/epics.md` or to
  the Story file's ACs is product intent (BMAD) → `PARKED` with the proposed
  change in the report.
- Plans written before their dependencies existed (4.4, 4.5 on 4.3's store) are
  re-checked by the Lead against the chain at start, as part of this authority,
  instead of by the owner.

## 6. Chain branch, authorization, sync and anchors

- **Branch.** `chain` is a new branch kind in `branching.json` /
  `branching.md`. Agents may commit to `chain` and merge Story branches into it
  locally; they may push it (backup and pull request source); they never force
  push it.
- **Authorization.** `authorize-chain` (owner operation, denied to the Lead and
  to children like the other owner operations) commits
  `_bmad-output/implementation-artifacts/chain-authorization.json` on `chain`:
  queue order with each Plan's normative digest, budgets per Story,
  `forbidden_review_flags`, a chain id, an expiry. The driver reads its digest
  at preflight and re-checks it after every child (§9). Adding Stories later is
  a new `authorize-chain` commit.
- **Sync.** At every run start the driver merges `develop` into `chain`. A
  conflict stops the run for the owner (never resolved automatically), as
  `MERGE_CONFLICT` today.
- **Anchors.** (Loosening P2/P5b: no pre-Story anchoring of new Plan paths; claim scope is derived from the committed Plan by `refresh-scope --derive`; the report has a "Lead actions" section.) After each Story merge the driver commits a feature-map anchor
  refresh on `chain` (`chore(chain): refresh anchors after <id>`). This replaces
  the separate anchor pull request per Story. The same refresh also runs once
  right after the sync, before the first Story (`chore(chain): refresh anchors
  after sync of develop`, event `ANCHORS` with no Story): a Story finished
  outside the chain leaves its anchors stale on `develop`, and the chain slices
  touching those maps would otherwise block at verify with `UNEXPLAINED_DRIFT`
  (Epic 5 run 1, Story 4.5 finalized by hand).

## 7. Promotion into `develop` and rejection

- **Approve.** In the morning, for each `PROVISIONAL_DONE` Story in chain
  order, the owner gives the existing Human Gate approval of the exact scope.
  The Lead then runs `complete_story` on the Story branch and the driver merges
  that completion commit into `chain` again. No claim is needed for these
  steps, so the Lead does not re-claim the Story.
- **Promote.** `promote-chain --through <story>` creates branch
  `promote/<story>` at the chain commit right after that Story's completion
  merge and opens a pull request into `develop`. It is allowed only when every
  Story up to that point on `chain` is `done`. The owner merges it on GitHub;
  then the Stories are integrated. Several Stories can be promoted at once, or
  one at a time.
- **Reject.** `reject-story <id>` (owner operation) reverts the Story's merge on
  `chain`, marks Stories that depend on it `NEEDS_REDO` and re-queues them for
  the next run. Independent Stories stacked after it stay valid but are promoted
  only after the revert (chain order). Accepted cost (NC-6).

## 8. Usage limit (NC-7)

Headless children end when the account hits its usage limit. In chain mode the
driver (`withUsageLimit`) recognizes the limit result, waits until the reset time
it reports (or backs off 15/30/60 min when none is given), and reruns the same
action with a fresh child. The pause is not run time: after each sleep the run
deadline moves by the time slept (cap 8 h of pauses per run). When the reset lies
past the deadline, or the pauses would pass the cap, the run stops with
`USAGE_LIMIT_SUSPENDED` (a run stop, not a Story park) and writes
`<git-common-dir>/noteflow-v4-runs/limit-pause.json` (`resetAt`, `story`, `label`);
a later `run --chain` waits until `resetAt` before its first child and clears the
file. Partial uncommitted work from the ended child is kept: before every child the
driver reconciles (`v4-reconcile.mjs`): in-scope WIP is continued by the next
child, changed WIP counts as progress, WIP outside the scope parks the Story with
the path list, and a dead worker is redispatched on its Task (≤ 2 restarts per
attempt). The slice time budget counts active minutes from the registry ledger, so
pauses and idle nights never burn it.

## 9. Safety model

The driver and all children run under one OS account (NC-8). What is anchored:

- refs `develop`, `main`, `prod` unchanged during the run (MVP baseline);
- no new `human` evidence anywhere during the run (MVP baseline; any is forged);
- chain authorization digest unchanged (new tripwire);
- registry, settings, hooks hashes unchanged (MVP baseline);
- `chain` only moves through driver merges and anchor commits, checked by the
  driver after each child (each child works only in its Story worktree);
- reviewer verdicts come from the driver-spawned session, recorded by the
  driver.

Any violation stops the whole run, as in the MVP.

## 10. Report

```text
# Chain <id> run <date> — N Stories: x PROVISIONAL_DONE, y PARKED, z SKIPPED
## Ready for your Human Gate   per Story in chain order: AC evidence, diff link, AI-approved slices
## Decisions the agents made   AI reviews (verdict, findings), Plan maintenance commits, resolved SPEC_AMBIGUITY
## Needs you                    PARKED Stories with reason and the exact owner action; SKIPPED dependents
## Run events                   usage-limit pauses, sync result, baseline stops
## Stats                        per Story: slices, rework rounds, review sessions, minutes, cost
```

Story Canvas reads the same `report.json`.

Monitor a run with `node .agents/scripts/v4-overnight.mjs summary [--run <id>]` (about 15 lines: outcome, stop, owner action, cost per session). Cost is split by kind: child and reviewer sessions are real `total_cost_usd` values; worker (Orca) sessions are recorded as `UNKNOWN` because the driver never receives their claude JSON.

### Lead token rules for running a chain

- Monitor with the `summary` command; never read the full `report.md`/`report.json`, run logs or `child-*.json`.
- One fresh Lead session per phase (design, build, pilot); do not carry one session across phases.
- Delegate every code fix to a Sonnet subagent; the Lead does not edit code.
- Read big files with grep plus offset/limit (at most ~80 lines); take only summary lines from test output.
- Review diffs with `--stat` first, then selected hunks.
- Stop at a commit boundary and hand off when the context exceeds ~150K tokens.

## 11. Impact on existing components

| Component | Change | Size |
|---|---|---|
| `v4-review-policy.mjs` | `ai_reviewer` branch for HIGH and MEDIUM same-Lead, gated by chain authorization and forbidden flags | Medium |
| `check-artifact-contract.mjs`, receipts | Reviewer type `ai_reviewer` with session evidence; new receipt schema version, old receipts stay valid | Medium |
| `v4-action-kernel.mjs`, `v4-story-runner.mjs` | `autopilot-status` returns a review step instead of `HUMAN_REVIEW_REQUIRED` under a chain; `record-review` accepts driver-recorded AI verdicts; `PROVISIONAL_DONE` | Large |
| `start-story.mjs`, readiness | Chain mode: chain base, provisional dependencies, pin to chain | Medium |
| `story-registry.mjs` | `PROVISIONAL_DONE`, chain merge commit, driver scope refresh | Medium |
| `v4-overnight.mjs` | Chain mode: authorization, sync, per-Story start, reviewer spawn, merge, anchors, park/skip graph, usage-limit wait, report | Large |
| New owner operations | `authorize-chain`, `reject-story`; `promote-chain` (driver or Lead, opens a pull request only) | Medium |
| `branching.json`, `.agents/context/branching.md` | `chain` and `promote/*` branch kinds and push rules | Small |
| `AGENTS.md`, `references/autopilot.md`, `v4-artifact-contract.md` | Chain lane rules: AI review, provisional completion, Lead Plan maintenance; "automatic approval stays disabled" becomes "outside a chain authorization" | Required |
| `overnight-settings.json` | Deny `authorize-chain`, `reject-story`, merges into `develop`/`main`/`prod` | Small |
| Story Canvas (tool repo) | Chain view, `PROVISIONAL_DONE` / `PARKED` / `SKIPPED` states | Small |
| Feature-map anchor pull requests | Replaced by chain anchor commits | Removed |

## 12. Build phases

Each phase lands on `develop` through the migration lane with full `test:v4` on
its exact commit (new tests need `v4-test-inventory.mjs --write`).

| Phase | Content |
|---|---|
| C1 | AI reviewer: policy table, reviewer type and receipt, driver reviewer spawn, `record-review` path. Testable alone on a normal Story under autopilot with a new authorization flag. |
| C2 | `PROVISIONAL_DONE`, chain readiness in `start-story`, branching config. |
| C3 | Lead Plan maintenance records and driver scope refresh. |
| C4 | Driver chain mode: `authorize-chain`, sync, sequencing, merge, anchors, park/skip, usage-limit wait, report. |
| C5 | `promote-chain`, `reject-story`. |
| Pilot | A two-Story chain with a real dependency (4.3 → 4.6), then the remaining Epic 4 and Epic 5 Plans. |

The seven approved Plans that still declare `executor: agy` (4.3, 4.4, 4.5,
4.6, 5.1, 5.2, 5.4) are switched by the Lead under NC-4 at chain start; no
separate owner-approved maintenance commit is needed. Story 3.6 finishes on the
current rules.

## 13. Open items

1. ~~`forbidden_review_flags` default~~: decided, empty (NC-9).
2. ~~`SPEC_AMBIGUITY` handling~~: decided, Lead resolves and reports (NC-10).
3. Reviewer model for Claude worker slices: the existing independent Lead
   review only, or an AI reviewer in addition for HIGH?
4. Does stage 2 §14 gap 1 still hold on the current kernel (`REVIEW_REQUIRED`
   not persisted; `record-review` trusting the caller's `pending`)? Check at C1.
5. A feature-map anchor refresh helper: reuse what produced PR #34, or add a
   script.

## 14. Relation to the stage 2 design

| Stage 2 | Night chain |
|---|---|
| `auto` branch + overlay `O` restored on every sync | `chain` branch; authority is a committed authorization file plus kernel capabilities on `develop`, no overlay |
| Owner proxy records approvals as `owner-proxy` | No proxy; the Human Gate stays human and is taken later |
| One promote of the whole branch | Promotion Story by Story, in chain order |
| Only independent Stories | Dependent Stories allowed through `PROVISIONAL_DONE` |
| Decision tiers 1–3 | Park / skip, plus recorded Lead decisions |
| §14 gap 2 (AGY recording `human` evidence) | AGY retired; baseline forbids new `human` evidence during a run |

## 15. As built (C1-C5)

Deviations from the sections above, as built:

- Operations live in one script, `v4-chain.mjs`: `authorize` (was `authorize-chain`), `reject` (was `reject-story`), `promote --through`
  (was `promote-chain`), plus `revoke [<id>]` (kill switch) and `record-complete <id>` (morning completion merge). The chain driver is
  `v4-overnight-chain.mjs`, started as `v4-overnight.mjs run --chain`; anchors are `v4-chain-anchors.mjs`, Plan maintenance is
  `v4-plan-maintenance.mjs`.
- The authorization is trusted at the commit a Story started from in chain mode (`claim --chain` records `chainBaseCommit`), and the
  worktree copy must stay byte-identical to it. Revocations are the exception: `chain-revocations.json` is read from the `chain` tip,
  so a revocation made later still stops a running Story (`CHAIN_REVOKED`, `autopilot-status` `REVOKED`); a newer `authorize`
  supersedes older revocations.
- Control-file guard: before merging a finished Story the driver diffs it against its chain base, and a branch that adds, edits or deletes
  `chain-authorization.json` or `chain-revocations.json` is parked as `CHAIN_CONTROL_FILE_TOUCHED` and not merged; after every merge and
  anchor commit the `chain-revocations.json` blob at the chain tip must be unchanged, else the run stops (`CHAIN_REVOCATIONS_CHANGED`).
- `PROVISIONAL_DONE` records live in `<git-common-dir>/noteflow-v4-runs/provisional/<id>.json` (not committed) and keep a `history`;
  states are `PROVISIONAL_DONE`, `COMPLETED`, `REJECTED`, `NEEDS_REDO`.
- `promote --through <id>` branches at the latest completion merge among the Stories up to `<id>` (completions can land out of chain
  order: Epic 5 completed 5.2 and 5.4 before 5.1) and refuses while any Story that is only `PROVISIONAL_DONE` sits below it on the
  linear chain. Later Stories already `COMPLETED` below that commit ride along; the pull request names them and its title lists every
  Story. One-at-a-time promotion therefore works only when completion merges come in chain order before later Stories are merged, or
  all earlier Stories are completed.
- `record-complete` merges `--no-ff`; when the only conflict is `sprint-status.yaml` (in a chain it almost always is: the Story moves
  its own key to `done` next to keys the chain moved for later Stories), it merges that file by line, each side keeping the key lines
  it changed, and commits with the plain message. Same-line conflicts, changed structure and any other conflicted file still abort
  with `CHAIN_MERGE_CONFLICT`. The merge commit must show the Story `done`, else it is rolled back (`CHAIN_MERGE_NOT_DONE`).
- `reject` is all or nothing and refuses a Story that is already `COMPLETED`; it leaves the old Story worktrees and branches in place
  and lists them (`cleanup`), because the driver parks a Story whose worktree still exists.
- Phase boundaries (PR #36) apply to chain Stories: the driver passes `--session` and resumes a fresh driver session at
  `PHASE_BOUNDARY`; it never uses the owner waiver.
- Children may finalize: the overnight child settings allow exactly `node .agents/scripts/finalize-story.mjs finalize <epic.story> --expected-head <sha>` (pilot 2026-12-13 denied it). `complete_story`, Human Gate approval and every other owner operation stay denied.
- AI review memory: the driver appends every parsed AI verdict (any verdict) to `<git-common-dir>/noteflow-v4-runs/ai-reviews/<story-id>.json` as `{seq, run_id, at, slice, verdict, reviewed_commit, findings[], prior_findings[]}` (atomic temp+rename, append-only; an unreadable file stops the review, never overwritten). Findings get a unique id `R<seq>-<id>`. `v4-ai-reviewer.mjs --history-file` feeds the still-open earlier findings (VALID or NEEDS_HUMAN_DECISION, not later FIXED, same slice or paths intersecting the slice scope) in an "Earlier findings" prompt section and requires `prior_findings: [{id, status: FIXED|STILL_PRESENT|NOT_APPLICABLE, evidence}]` for each; a missing status is `VERDICT_PRIOR_FINDINGS_MISSING`, a bad one `VERDICT_PRIOR_FINDINGS_INVALID` (FIXED evidence must name the code location and the test). Any STILL_PRESENT turns an APPROVE into CHANGES_REQUIRED and is carried as a VALID finding, so the rework request includes it.
- Owner decisions: a `NEEDS_HUMAN_DECISION` finding is open until a later review marks it FIXED or the owner decides it. The owner's rework (`owner-payload.mjs rework`, reviewer `human`) puts `owner_decision: {decision, rationale}` on the finding, using its history uid (`R<seq>-<id>`); the decision is committed in the rework receipt, never in the history file. `readOwnerDecisions` (v4-ai-review-history.mjs) reads those receipts (human reviewer, valid findings, matching digest; others decide nothing). A decided finding is no longer open: it is not sent as an earlier finding, and the prompt lists it under "Owner decisions (binding: do not raise these again; check only that the code still follows them)". A new finding that only repeats a decided issue is detected by id: the prompt tells the reviewer to give it `"reraises":"<decision id>"`; such a finding is set aside (reported as `reraised_owner_decisions`) and cannot force CHANGES_REQUIRED (an unknown id is `VERDICT_RERAISE_INVALID`). Code that breaks the decision is a normal new finding. The chain report lists each decision under "Decisions the agents made" as "Owner decision on ...".
- AI review stability (token lever 7): the previous review of a slice is its latest history entry with a `reviewed_commit`. The reviewer prompt lists the scope files unchanged since that commit (`git diff --name-only`; if git fails nothing is required) and asks every NEW VALID or NEEDS_HUMAN_DECISION finding on only unchanged files to carry `missed_reason` (why the previous review missed it). A finding without it is *unexplained*: the verdict stays valid, the result lists `unexplained_new_findings`, and the history entry keeps `missed_reason` and `unexplained: true`. If every VALID finding of a CHANGES_REQUIRED is unexplained, the driver does not rework: it parks the slice for the owner with `AI_REVIEW_UNEXPLAINED_NEW_FINDING` (human). With other VALID findings the rework proceeds and the unexplained ids are shown in the slice flags of the report as `UNEXPLAINED_NEW_FINDING:<id>`.
- Review-prep for AI review is a restricted child that only runs the verify half and leaves the handoff plus a `...-review-commands.json`.
- Maintenance refresh skips records that need no scope change: a record with empty `paths_added` and `paths_removed` is logged `NO_SCOPE_CHANGE`, and one whose paths the claim's `declaredScope` already reflects is logged `ALREADY_APPLIED`; neither calls `refresh-scope`, so an old record no longer parks a later run with `MAINTENANCE_RECORD_NOT_CURRENT` after the Plan moved. Only a record that still changes the scope is sent, and a stale one still parks.
- Slice time window (pilot 2026-12-13): a slice with a `baseline_commit` descending from the authorized head measures `elapsed_minutes` from its own first commit after that baseline (scope-path filter, else the first commit after it), so a later slice sharing scope paths with an earlier one no longer inherits the earlier slice's start. Budget-stop owner text now says a new `authorize` only reaches Stories started after it.
- Canonical kernel (P4, replaces the pilot 2026-12-13 pin rule): every kernel command (`story-registry`, `v4-story-runner`, `start-story`, `check-*`) runs `<kernelDir>/<script>` by absolute path with cwd = the Story worktree. `kernelDir` is the chain worktree's `.agents/scripts` once the sync has merged the integration branch, else the canonical checkout's. The AI reviewer (`driverNode`) runs the driver's own copy. A Story's branch copy of `.agents/scripts` never executes. The child settings are generated per run (`<run dir>/settings.json`) from `overnight-settings.json` with the same absolute paths and no relative `.agents/scripts` allow.
- Claim-free morning gate: the `PROVISIONAL_DONE` record also stores `worktree` and `controlPlaneCommit`. With no claim, `owner-payload.mjs` `scope-form`, `approve-scope` and `complete` take the Story worktree and pin from that record (an older record: the worktree checked out on its `branch`, and `chainBaseCommit` as pin). The payload has no `generation` and is marked provisional. A claim, when one exists, is used as before; every other owner-payload operation still needs one.
- Report: "AI-approved slices" also reads first-attempt receipts (`<slice>-review.json`), not only `<slice>-review-attempt-<n>.json`. For a Story finished in an earlier run of the same chain, the stats say so and show chain totals from that chain's earlier `report.json` files (rework rounds, review sessions, minutes, known cost).
- Live view: the children and the AI reviewer stream to `<run dir>/*.stream.jsonl` and `v4-child-stream.mjs view <file>` shows the latest one in an Orca terminal tab (`child-*.json` keeps the final result line). `run --no-view` turns it off. If the tab cannot be opened the run adds `CHILD_VIEW_UNAVAILABLE` once and goes on headless. A child's view stays open until the driver writes that `child-*.json` (or the run's `report.json`), not at the first result line and not after 10 quiet minutes: a child waiting on a background e2e run prints a result and goes on later, and e2e queues and usage limit pauses are long (12 h without output still closes it). AI review views end at their result line as before.

Pilot (two Stories with a real dependency) ran 2026-12-13; see §16. The rest of Epic 4 and 5 is not yet run.

## 16. Pilot 2026-12-13/14: results and lessons

Chain `epic4-pilot` (4.3 → 4.6). 15 driver runs over about two days, about USD 47.5 API-equivalent for the
runs (about USD 92.7 including the Lead session). Both Stories reached `PROVISIONAL_DONE`, passed the
morning Human Gate (4.3 `b5a5928e`, 4.6 `9b88e0c6`), were merged into `chain` by `record-complete` and
promoted into `develop` by PR #50. Most runs stopped on driver or kernel defects, not on product code.
What worked: usage-limit pause and resume (waits of 155 and 166 minutes), `--base-branch chain` worktrees,
the Claude worker slice, AI review finding real defects (draft overwrite on create ack, edits lost in the
`refreshSession` window, no retry after a network failure).

Lessons, with their state:

- **Plan paths need no anchor commit.** `RECIPE_COVERAGE_MISSING` used to stop Stories at start; the driver then anchored them (`PLAN_PATHS_ANCHORED`). Loosening P5b removed both: coverage is derived and the driver no longer commits anchors before a Story (it still refreshes anchors after each merge).
- **A started Story used to keep its pinned kernel** (`BUDGET_TIME`, reviewer `USAGE`). Fixed by P4: every command
  runs the canonical kernel, so a kernel fix merged to `develop` reaches a running Story at the next chain sync.
  The `PINNED_KERNEL_STALE` warning is gone.
- **Owner decisions that move scope go into the target Plan at once.** The 4.3 split moved epoch-quarantine
  recovery to Story 4.5; the owner then placed it in Story 6.4 (restore), and the 4.5 Plan records that (PR #52).
- **Child and worker prompts name exact commands.** A child refused undocumented Orca commands. Fixed (PR #44).
- **Never write git config while a chain run is live** (`git push -u`, `branch --set-upstream`,
  `orca worktree create`): the run stops with `GITCONFIG`. Push without `-u`, create worktrees after the run.
- **Fix and continue works, but check the PR head before merging.** PR #44 merged at an older commit and two
  fixes needed PR #45.
- **One heavy suite at a time.** Queue `test:v4` after the chain run.
- **Worker escalations reach the interactive Lead terminal** (the child inherits `ORCA_TERMINAL_HANDLE`);
  do not acknowledge them there.
- **AI review is useful but not stable.** Three runs on unchanged code gave three different verdicts; one
  approved while known defects were present. Mitigated by review memory (PR #39) and `missed_reason`
  (lever 7). The Human Gate stays the authority: read the AI review history, not only the final verdict.
- **Morning gate needs the claim back.** In the pilot, `owner-payload` refused `scope-form`, `approve-scope`
  and `complete` after the claim was released (`REGISTRY_CLAIM_REQUIRED`), so the Lead had to re-claim each
  Story. Fixed: the morning gate is claim-free (§15), and Stories awaiting approval no longer conflict on
  `e2e-db`.
- **Report gaps.** 4.6 showed "AI-approved slices: none" although slice A was AI-reviewed; stats showed `n/a`
  for Stories finished in an earlier run. Fixed (§15).
- **AC evidence is fallback only** (receipt-level PASS: 10 of 10 for 4.3, 7 of 7 for 4.6, none structured).
  Weak for a Story with a migration and a contract change; consider requiring structured evidence for
  HIGH-risk ACs.
- **Cost came mostly from failed runs and a long Lead session.** Token levers 1–8 are merged; on the next
  run measure Sonnet verify quality, context at a child's first action (target under 40K) and runs per
  Story (target 1–2).

Checklist before the next chain run: claim and report gaps (done); open Plan notes written (4.5, done);
every kernel fix merged and `chain` synced with `develop`; fresh usage quota, Docker up, no other heavy
suite; during the run no git config writes; in the morning read the report and AI review history, then
approve Stories one by one in chain order.

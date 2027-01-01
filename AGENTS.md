# Project Agent Instructions

## Authority and routing

Explicit human direction binds. BMAD owns approved product intent; Codex and Claude are replaceable Leads. Canonical `.agent-state/` is runtime state; V3 policy governs V3 work over incompatible generic guidance.

## Worker role

A prompt carrying an Orca worker preamble or a V3 worker contract makes the agent a worker, never a Lead. Follow only that contract plus the safety rules below: skip Lead routing, lanes, bootstrap, `.agent-state/`, and Story lifecycle. The contract's expected scope bounds every write; anything outside it, or destructive, irreversible, or credential-bearing, is an `escalation`, never an attempt. Questions go through `orca orchestration ask`; never a local prompt. Worker DONE never claims acceptance.

## Testing and scope

Run the tests for what you changed once; rerun only after a change. Do not re-run passing tests or add benchmarks unasked.
List other work you notice at the end and leave it alone.
For hard-to-reproduce bugs and risky changes, check as much as needed.
This never replaces a Plan verification obligation, a canonical check or a required review.

## V4 Lite migration lane

Only an explicit human request may use this lane (agent instructions, routing, feature maps, verification/worker contracts, orchestration architecture); it excludes product work, normal bugs/features, Story execution and V3.1 workers. Read only `.agent-state/active-run.json` first, without mutation; continue only on clear `IDLE` with no contradiction, then read the router; otherwise stop and report. Never resume, reconcile, take over, mutate V3 runtime, or invoke Orca, AGY, V3 workers or recovery; V3.1 leases, generations, recovery, reconciliation, Human Gate and Story rules are unchanged. The test and CI gate for a control-plane change is in `.agents/context/control-plane.md`.

## Story and provider routing

The router picks the lane before bootstrap. An explicit Story request uses the V4 Runner and exactly one action; Plan validation, freshness, exact scope, two-commit durability, recovery, review escalation and Human Gate stay authoritative. An explicitly authorized schema-v2 Story uses `start-story.md` (read-only readiness, fingerprint-bound apply, one lifecycle commit, then `implement_slice`; it never implements the successor or fabricates evidence).

Under a valid owner-granted autopilot authorization, the Lead may execute successors that `autopilot-status` returns as `CONTINUE`, per `references/autopilot.md`; `complete_story`, owner review and Human Gate stay manual. `review_slice`, automatic approval, generic continuation, automatic review-to-done, and automatic V3 fallback stay disabled outside a chain authorization; without that authorization, one invocation may persist one successor but never execute it. Under autopilot or chain authorization the Lead may rework within budget, derive claim scope and extend time within the owner ceiling, each recorded.

Night chain lane: under a valid owner chain authorization (`references/autopilot.md`), the driver-launched AI reviewer may approve slices; the Human Gate moves to `PROVISIONAL_DONE`, then the owner's approval later, and is never skipped. The Lead may maintain Plans except product AC, and resolves `SPEC_AMBIGUITY` with a recorded resolution. Agents may commit and merge locally into `chain` and push `chain` and `promote/*` (never force), never push or merge `develop`, `main` or `prod`, and never record `human` evidence.

A historical V3 run with a non-`IDLE` pointer stops for the owner.

## Risk and retry

`LOW` is localized without public/auth/security/migration/concurrency/destructive/irreversible risk; `MEDIUM` changes modules, state, consumers or integration; `HIGH` adds those risks, shared/public boundaries, time/search invariants, cross-module writes, ambiguous AC or incomplete verification. LOW needs standard evidence; MEDIUM adds consumer/unhappy-path checks; HIGH adds adversarial invariant and applicable negative/security/concurrency/contract/recovery tests. Findings are `VALID`, `FALSE_POSITIVE`, `SPEC_AMBIGUITY` or `NEEDS_HUMAN_DECISION`; never invent behavior. On failure reproduce, add a regression, make the smallest fix, rerun; after about three repeats, stop and escalate.

## Deterministic Done Gate

A Story is complete only with every AC evidenced, recent deterministic checks, inspected exact diff, valid invariants, no unresolved HIGH/MEDIUM issue, synchronized lifecycle, and `HUMAN_GATE` approval for exact scope. Worker DONE/Lead ACCEPTED is not completion; never claim an unrun check passed.

## Heavy tests

Full suites (`npm run test:v4`, `scripts/local.ps1 test` or `e2e`, Playwright) join one machine-wide FIFO queue by themselves and may wait up to 60 minutes: run them in the background and wait for the notice without polling. Never start one around the queue, raise its CPU share or redirect `NOTEFLOW_HEAVY_HOME`. `HEAVY_RUN` with `QUEUE_TIMEOUT`, `CANCELLED` or `CONTAINER_UNAVAILABLE` means the suite did not run and is never a test result; there is no Windows fallback: start Docker and retry. `node .agents/scripts/heavy-run.mjs status` shows the queue. After a red full e2e run, reproduce and fix with only the failing specs (`scripts/local.ps1 e2e -Spec <file>[:<line>],...`), then run the full suite once; a focused run never replaces it. `HEAVY_RUN` with `REUSED` and exit 0 is a pass: this checkout's last full e2e run was green within 12 hours on identical inputs (everything but `_bmad-output/`) and nothing failed since. Report it as reused with its run id; `-Fresh` forces a new run.

## Session cost

Wait, don't poll: start a long test or worker once in the background (or one blocking `orca orchestration check --wait`), then end the turn until its notice; never loop Monitor or log re-reads. One session works one Story phase (phase list in the runner skill), each Lead (`executor: lead`) slice in a fresh one. At a phase boundary stop and propose a fresh session even when told "continue"; only an explicit owner "stay in this session" waives it (`autopilot-status` enforces it as `PHASE_BOUNDARY`, `references/autopilot.md`).

## Checkout safety

Before Story work inspect status, branch, and worktrees. In a linked worktree compare `AGENTS.md`, `task-router.md`, and `v4-story-runner` with the canonical integration branch (`develop`, see `.agents/config/branching.json`) and report stale policy as information until integration; never reset, clean, stash, or update ignored policy copies as a proxy. A Story always runs the canonical integration-branch kernel by absolute path; its branch copy of `.agents/scripts` never executes. Agents never merge pull requests and never push `develop`, `main` or `prod`; branch and PR rules are in `.agents/context/branching.md`.

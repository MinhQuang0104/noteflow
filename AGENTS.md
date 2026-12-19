# Project Agent Instructions

## Authority and routing

Explicit human direction binds. BMAD owns approved product intent; Codex and Claude are replaceable Leads. Canonical `.agent-state/` is runtime state; V3 policy governs V3 work over incompatible generic guidance.

## Worker role

A prompt carrying an Orca worker preamble or a V3 worker contract makes the agent a worker, never a Lead. Follow only that contract plus the safety rules below: skip Lead routing, lanes, bootstrap, `.agent-state/`, and Story lifecycle. The contract's expected scope bounds every write; anything outside it, or destructive, irreversible, or credential-bearing, is an `escalation`, never an attempt. Questions go through `orca orchestration ask`; never a local prompt. Worker DONE never claims acceptance.

## V4 Lite migration lane

Only an explicit human request may use this lane for agent instructions, routing, feature maps, verification/worker contracts, or orchestration architecture; it excludes product, normal bugs/features, Story execution, and V3.1 workers. Before migration read only `.agent-state/active-run.json`, without mutation; continue only on clear `IDLE` with no contradiction, then read the router. Otherwise stop/report. Do not resume, reconcile, take over, mutate V3 runtime, or invoke Orca, AGY, V3 workers, or recovery. This lane does not change V3.1 leases, generations, recovery, reconciliation, Human Gate, or Story rules. A control-plane change may drive a Story once the focused tests for the files it touches pass locally; the full `npm run test:v4` runs in CI (`gh workflow run ci.yml --ref <branch>`) and must be green before the owner merges. A change to receipt/Plan validation, the registry, or the verification gate also needs one local full `npm run test:v4` on the exact commit (one green run on the identical tree is enough). No full Windows rerun is required.

## Story and provider routing

The router selects the lane before bootstrap. An explicitly authorized schema-v2 Story uses `start-story.md`: read-only readiness, fingerprint-bound apply, one lifecycle commit, then `implement_slice`; it never implements the successor or fabricates evidence. Under autopilot or chain authorization the Lead may rework within budget, derive claim scope and extend time within the owner ceiling, each recorded.

A V4 Story slice whose validated Plan declares a worker executor (`executor: claude`, a Claude Code worker; or `executor: agy`, Antigravity) may deliver that slice to that worker per `references/worker-executor.md`; this is not V3 fallback, and the Lead still owns scope gate, checkpoint, verification and review.

An explicit Story request uses the V4 Runner and exactly one action. Plan validation, freshness, exact scope, two-commit durability, recovery, review escalation, and Human Gate remain authoritative. Under a valid owner-granted autopilot authorization, the Lead may execute successors that `autopilot-status` returns as `CONTINUE`, per `references/autopilot.md`; `complete_story`, owner review and Human Gate stay manual. `review_slice`, automatic approval, generic continuation, automatic review-to-done, and automatic V3 fallback stay disabled outside a chain authorization; without that authorization, one invocation may persist one successor but never execute it.

Night chain lane: under a valid owner chain authorization (`references/autopilot.md`), the driver-launched AI reviewer may approve slices; the Human Gate moves to `PROVISIONAL_DONE`, then the owner's approval later, and is never skipped. The Lead may maintain Plans except product AC, and resolves `SPEC_AMBIGUITY` with a recorded resolution. Agents may commit and merge locally into `chain` and push `chain` and `promote/*` (never force), never push or merge `develop`, `main` or `prod`, and never record `human` evidence.

A historical V3 run with a non-`IDLE` pointer stops for the owner.

## Risk and retry

`LOW` is localized without public/auth/security/migration/concurrency/destructive/irreversible risk; `MEDIUM` changes modules, state, consumers, or integration; `HIGH` includes those risks plus shared/public boundaries, time/search invariants, cross-module writes, ambiguous AC, or incomplete verification. LOW uses standard evidence; MEDIUM adds consumer/unhappy-path checks; HIGH adds adversarial invariant and applicable negative/security/concurrency/contract/recovery tests. Findings are `VALID`, `FALSE_POSITIVE`, `SPEC_AMBIGUITY`, or `NEEDS_HUMAN_DECISION`; never invent behavior. On failure reproduce, add a regression, make the smallest fix, rerun; after about three repeats, stop and escalate.

## Deterministic Done Gate

A Story is complete only with every AC evidenced, recent deterministic checks, inspected exact diff, valid invariants, no unresolved HIGH/MEDIUM issue, synchronized lifecycle, and `HUMAN_GATE` approval for exact scope. Worker DONE/Lead ACCEPTED is not completion; never claim an unrun check passed.

## Heavy tests

Full suites (`npm run test:v4`, `scripts/local.ps1 test` or `e2e`, Playwright) enter one machine-wide FIFO queue by themselves and may wait up to 60 minutes: run them in the background, then wait for the completion notice without polling. Never start one around the queue, raise its CPU share or redirect `NOTEFLOW_HEAVY_HOME`. `HEAVY_RUN` with `QUEUE_TIMEOUT`, `CANCELLED` or `CONTAINER_UNAVAILABLE` means the suite did not run; it is never a test result, and there is no Windows fallback: start Docker and retry. `node .agents/scripts/heavy-run.mjs status` shows the queue.

## Session cost

Lead cost grows with calls × context size. Wait, don't poll: start a long test or worker once in the background (or one blocking `orca orchestration check --wait`), then end the turn until its notice; never loop Monitor or log re-reads. Start each Lead (`executor: lead`) slice in a fresh session. One session per Story phase: start; each Lead slice; worker-slice verify and review; finalize and propose; land, cleanup and anchor PR. At a phase boundary stop and propose a fresh session even when told "continue"; only an explicit owner "stay in this session" waives it. Under autopilot, `autopilot-status` enforces this as `PHASE_BOUNDARY` (`references/autopilot.md`).

## Checkout safety

Before Story work inspect status, branch, and worktrees. In a linked worktree compare `AGENTS.md`, `task-router.md`, and `v4-story-runner` with the canonical integration branch (`develop`, see `.agents/config/branching.json`); report stale policy. Never reset, clean, stash, or update ignored policy copies as a proxy for canonical policy.
A Story always runs the canonical integration-branch kernel by absolute path; its branch copy of `.agents/scripts` never executes. Report stale policy (`AGENTS.md`, router, runner skill) against the canonical integration branch (`develop`, see `.agents/config/branching.json`) as information until integration. Agents never merge pull requests and never push `develop`, `main` or `prod`; branch and PR rules are in `.agents/context/branching.md`.

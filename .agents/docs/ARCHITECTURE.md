# Agent architecture — current-state map

**Purpose.** One place to understand the agent control plane as it runs today,
for comparing it with outside ideas, auditing it, or planning an upgrade,
without re-reading the repository. It is a map: each section points to the
authoritative file instead of restating it.

**Not runtime context.** No router, skill or action loads this file, and no
Story action should. Root `AGENTS.md`, `.agents/routing/task-router.md` and
the Runner contracts stay authoritative; if this file disagrees with them, they
win and this file is stale.

**Last verified:** 2026-12-23 against branch `arch/kit-decouple` (focused `node --test`
runs only; inventory: 1271 test names).

**Maintenance rule.** Any V4 Lite migration-lane change that adds, removes or
re-scopes a component, gate, state store or decision updates this file in the
same change, including the "Last verified" line.

---

## 1. One-page overview

| Name | Meaning here |
|---|---|
| V3 / V3.1 / V3.2 | Earlier Orca + worker orchestration with leases and generations. **Retired as a lane in P7**; its AGY transport survives as a V4 reference. Historical runs stay readable. |
| V4 Lite | Token-lean Story execution: router → bounded context → one action → deterministic checks → risk-based review. |
| V4 Auto | V4 plus worker executor (AGY, Claude worker since 2026-12-12), risk-tiered review policy, owner-granted autopilot, Story registry and merge queue (phases P1–P7, merged 2026-10-11). |

Roles:

| Role | Who | Owns |
|---|---|---|
| Owner | the human | Product intent (BMAD), autopilot authorization, Human Gate, `complete_story`, takeover, conflicts |
| Lead | Codex or Claude, mixable per Story, switchable mid-Story | Routing, context compile, scope gate, checkpoints, verification, review, integration command |
| Worker | Claude Code worker (`claude-sonnet-5-6`, effort medium) via Orca terminal, since 2026-12-12; Antigravity (AGY) kept for existing `executor: agy` Plans | Implementing one `executor: claude` (or `agy`) slice inside its contract; never commits, never accepts |
| Orca | desktop orchestrator | Worktrees, terminals, task/dispatch messaging to the worker |
| Overnight driver | `v4-overnight.mjs run --chain` plus one headless `claude -p` child per action | Replaces the owner typing "continue" between autopilot steps; heartbeat, night tripwire, morning report; never runs owner operations, never integrates, never pushes |

Principles that shape everything else:

1. **State lives in artifacts, not chat.** Plan, Git, receipts and sprint
   status are evidence; session memory and summaries never are.
2. **Deterministic gates before model judgment.** Scripts decide scope,
   escalation, verification and policy; the model reviews only what they flag.
3. **One writer per Story.** One Lead generation writes; AGY works in an
   isolated worktree under a mechanical scope gate.
4. **Human attention is the scarce resource.** The owner approves once per
   Story at the Human Gate, plus exceptions.
5. **Lazy context.** Always-loaded files stay small; everything else is a
   reference loaded only by the action that needs it.

## 2. Story flow

```text
owner opens Story worktree (story-<epic>-<story>) in Orca
  → story-registry claim (generation n; `controlPlaneCommit` is informational)
  → [optional] owner authorize_autopilot (budgets, bound to Plan digest + HEAD)
  → start_story            lifecycle commit, Plan becomes the work queue
  → per slice:
      implement_slice      executor lead | claude | agy
                           claude/agy: contract → Orca dispatch → worker_done
                                → check-worker-scope → Lead checkpoint
      verify_slice         deterministic checks → escalation → review policy
                           LOW clean → NO_REVIEW → verified
                           MEDIUM + independent Lead → APPROVE_ALLOWED
                           VALID findings → rework (≤3) → else HUMAN_REQUIRED
                           HIGH / ambiguity / failed checks → stop for owner
  → finalize_story         stops at review / Human Gate
  → owner approve_exact_scope + complete_story (manual, never autopilot)
  → integrate-story        propose (scratch preflight merge + push + PR develop, PR_OPEN)
                           → owner merge on GitHub → land (sync develop, release claim)
```

Without autopilot, each invocation runs one action and persists at most one
successor without executing it. With autopilot, the Lead loops on
`autopilot-status` while it returns `CONTINUE`.

If owner-approved Plan maintenance adds scope paths after the claim, the claim's
`declaredScope` stays frozen (AGY dispatch reports `SCOPE_UNDECLARED`) until the
owner runs the additive `story-registry refresh-scope`; takeover does not
refresh it.

Overnight queue mode (`prepare` / plain `run`, design in `v4-overnight-runner-design.md`) was removed in loosening P6b (owner decision Q2: only the night chain runs). The helpers the chain still uses (baseline, child launch, preflight, report summary) stay in `v4-overnight.mjs`; the night baseline tripwires (`INTEGRATION_BRANCH`, `CANONICAL_NOT_ON_INTEGRATION`) are unchanged. Every human stop, the Human Gate, `complete_story` and `integrate-story` stay with the owner in the morning.

Night chain (`v4-overnight.mjs run --chain`, design in
`v4-night-chain-design.md`): the owner commits one chain authorization
(`v4-chain.mjs authorize`); the driver then runs the listed Stories in order, each
from the `chain` tip, lets a fresh AI reviewer approve HIGH and same-Lead MEDIUM
slices, and merges each finished Story into `chain` as `PROVISIONAL_DONE`. The
Human Gate moves to the morning (`complete_story`, `record-complete`), and
`promote --through <id>` opens the pull request into `develop`. `reject` and
`revoke` are the owner's undo and kill switch.

Model tiers: the one table of model and effort per step is `MODEL_TIERS` in
`.agents/scripts/v4-model-tiers.mjs` (implement, rework and AI review on Opus 5.6; verify, finalize and
the Claude worker on Sonnet 5.6; every effort `medium`). Child sessions and the AI reviewer pass both
`--model` and `--effort` explicitly, because `claude -p --restricted` ignores user settings; the Claude
worker's launch command takes them from the same table. `ctx.childModels` overrides the model of a
known kind. Claude Code can switch models by itself, so the reports record the effort and the models
that really ran (`modelUsage`) per session; a child mismatch is only shown in the report, while the
AI reviewer stops with `MODEL_MISMATCH` (see `v4-night-chain-design.md` §4).

Child brief docs and soft scope: when the driver passes `kernel`, `v4-child-brief.mjs` reads the
control-plane docs (AGENTS.md, router, v4-story-runner skill, action files, runner-payloads, worker
docs) from the kernel checkout, not from a Story branch that may predate them; Plan, Story and receipts
still come from the Story worktree. The binding rules include `RULE_SOFT_SCOPE`, built from the kernel's
`scope-policy.json` (soft globs, flagged risks): a soft test path outside `scope.paths` is admitted by the
scope gate, so the child implements it instead of stopping for a Plan scope update; a flagged slice gets
"soft admission is off". `node v4-child-brief.mjs render --worktree <dir> --story <id> --kernel <scripts dir> --out <file>`
renders one brief read-only.

## 3. Components

### Entry and routing

| File | Role |
|---|---|
| `CLAUDE.md`, `AGENTS.md` | Always-loaded authority: roles, lanes, risk, Done Gate, checkout safety |
| `.agents/routing/task-router.md` | Picks the lane and the one module/action to load |
| `.agents/context/{control-plane,context-routing,verification-context}.md` | L1 modules for migration-lane work |
| `.agents/skills/v4-story-runner/SKILL.md` | Story entry: bootstrap, CLI contract, exit codes, shared invariants |
| `.agents/skills/v4-story-runner/actions/*.md` | One contract per action (`start`, `reconcile-lifecycle`, `implement`, `verify`, `finalize`, `complete`) |
| `.agents/skills/v4-story-runner/references/*.md` | Lazy: `autopilot`, `worker-executor` (worker executors; `executor: agy` Plans are still read), `claude-worker-transport` (the Antigravity transport is archived in `docs/agent-architecture/archive/agy-transport.md`), `recovery`, `implementation-techniques`, `runner-payloads` (payload recipes for `implement_slice` / `verify_slice`, also named by the overnight child prompt; not authority) |

### Files managed by agent-kit

The shared agent files (kernel scripts, runner skill, heavy queue, GitFlow scripts) are installed from the
separate `agent-kit` repository. `.agents/kit.lock.json` lists each managed file with its hash, and the
`overrides` this repository keeps with a reason. `node .agents/kit/kit-check.mjs` reports drift (exit 3).
Project commands stay here: `.agents/config/project-checks.json`, `project.json` and `heavy-tests.json`
(`entryCommands` names the commands that enter the heavy queue by themselves). A fix to a managed file
goes to agent-kit too, then comes back with its `update` command; until then `kit-check` shows the drift.

### Execution kernel (`.agents/scripts/`)

| Script | Role |
|---|---|
| `v4-story-runner.mjs` | CLI over the kernel: named operations, plan binding, `autopilot-status`, owner operations |
| `v4-action-kernel.mjs`, `v4-slice-transaction.mjs` | Prepare/checkpoint with Git-common transaction locks, two-commit durability; the next `verify_slice` retires an abandoned unwritten metadata transaction |
| `story-lifecycle.mjs` | Per-Story admission and one-writer lock/journal for finalize/complete/reconcile; `reconcile` projects the Plan lifecycle onto sprint-status in one commit (never to `done`, never writes `human_approval`) |
| `v4-check-executor.mjs` | Runs a slice's check specs against a captured worktree subject and validates the check evidence (used by the kernel) |
| `check-story-plan.mjs`, `v4-separated-plan.mjs` | Plan validation and freshness |
| `check-artifact-contract.mjs` | Plan/receipt contract per `v4-artifact-contract.md`: normative digest, receipt digests, receipt reads per attempt (worker binding taken from the slice, F-41-2), the Plan-obligation evidence ledger (`validateObligationEvidence`) and versioned rework-receipt reads (`readReworkReceipt`) |
| `finalization-contract.mjs` | Finalization receipt validation and completion-block rendering for finalize / completion checks; also the shared review contract merged from `v4-finalization-contract.mjs` (P6b): review decisions, evidence-ref order and `scope_digest` freshness (one evidence set or consecutive split sets, F-41-1), canonical-verification applicability (incl. multi-recipe aggregates), `digestValue`, `canonicalPaths` |
| `start-story.mjs`, `finalize-story.mjs`, `complete-story.mjs` (reconcile is `story-lifecycle.mjs check|apply`) | Lifecycle actions (`finalize-story.mjs` also adopts an uncommitted four-file candidate that equals the projection at HEAD) |
| `compile-v4-context.mjs` | Per-action compiled projection (the main token saving) |

### Gates and policy

| Script / file | Decides |
|---|---|
| `check-slice-implementation.mjs`, `check-slice-verification.mjs` | Readiness and verification of a slice |
| `check-verification.mjs` + `.agents/verification/*.json` + `registry.json` | Recipe routing; `PASS` / `FAIL` / `INCOMPLETE` / `ERROR`. Loosening P5a: with `options.sliceScope`, an uncovered in-scope path gets in-memory `derived_coverage` (nearest recipe by directory, shared `v4-recipe-coverage.mjs`, also used by `v4-chain-anchors.mjs`) and an in-scope missing anchor is `map.scopeMissingAnchors`, not `MISSING_ANCHOR`; `v4-separated-plan.mjs` no longer re-hashes history-attempt receipts |
| `check-feature-map.mjs` + `.agents/features/*.json` | Feature map anchors (self-invalidating on file change) |
| `check-escalation.mjs` | `NO_REVIEW` vs `REVIEW_REQUIRED` |
| `prepare-change-evidence.mjs` | Bounded diff evidence for review (≤4 inline paths; an evidence set holds ≤16 paths, units ≤240 lines). A larger review carries 2–8 consecutive sets (≤128 paths, F-41-1) |
| `v4-review-policy.mjs` | Risk-tiered outcome (`PROGRESS`, `APPROVE_ALLOWED`, `REWORK`, `HUMAN_*`, `BLOCKED`); under the owner's own rework (reviewer `human`) a `NEEDS_HUMAN_DECISION` finding with `owner_decision` and a `SPEC_AMBIGUITY` finding with `resolution` count as closed |
| `.agents/review/targeted-reviewer-contract.md` | How the Lead reviews (same Lead, supplied delta only) |
| `check-story-finalization.mjs`, `check-story-completion.mjs` | Finalization and Done Gate checks |
| `story-git.mjs` | Shared git, path, atomic-write and `stableDigest` helpers of the finalization/completion stack, plus `commitExact` (stage exactly the given paths, refuse a different staged set, commit `--only`); the finalization/completion scripts import it instead of keeping copies |

### Worker (AGY) path

| File | Role |
|---|---|
| `build-worker-contract.mjs` + `.agents/templates/worker-contract.md` | Contract from the compiled projection; scope = slice `scope.paths` |
| `v4-model-tiers.mjs` | The single model and effort table per step (children, AI reviewer, Claude worker), `modelFor`, `effortFor`, and `modelsThatRan` (the models in a `claude -p` result's `modelUsage`) |
| `v4-worker-executors.mjs` | Worker executors (`claude`, `agy`), the Claude worker model and effort (derived from the table), its per-attempt `dontAsk` permission settings and launch command (the builder returns them as `launch` for a `claude` slice) |
| `.agents/skills/v4-story-runner/references/worker-executor.md`, `claude-worker-transport.md` | Orca terminal delivery, liveness, block routing, ≤3 corrections |
| `check-worker-scope.mjs --forbid-commits` | Mechanical scope gate after `worker_done`; an unallowed test-file add or modify that `scope-policy.mjs` classifies SOFT goes to `admitted` instead of a violation (a delete still fails) |
| `scope-policy.mjs` + `.agents/config/scope-policy.json` | Soft scope (loosening P3): `classifyPath` → IN_SCOPE / SOFT / HARD. Soft globs are test files (`**/*.spec.ts`, `**/__tests__/**`, `tests/**`, `backend/tests/**`); hard are migrations, `contracts/`, `.agents/`, `.claude/`, `deploy/`, auth paths, every `hot-paths.json` entry and the authority paths, and a hard rule beats a soft glob. A slice flagged auth, security, migration, destructive or concurrency admits nothing. Used by the scope gate, `v4-action-kernel.mjs` (`scope_gate.admitted`, owned-path check, recheck), `check-story-finalization.mjs` (`UNRELATED_WORKTREE_DRIFT`) and `check-verification.mjs` (`UNMAPPED_CHANGED_PATH`) |
| `project-checks.mjs` | Loader (strict, `PROJECT_CHECKS_INVALID`) for the product commands the kernel needs, read from the kernel's own checkout when a value is needed; the kernel holds none of them. Used by `v4-child-brief.mjs` (check, heavy-suite and obligation rules), `v4-worker-executors.mjs` (extra worker deny rules), `v4-overnight.mjs` (`npm ci` directories), `v4-action-kernel.mjs` (the project's default verification recipe files), `story-scope.mjs` (inferred test resources) and `check-story-finalization.mjs` (known worktree noise) |
| `.agents/config/project-checks.json` | Schema `project-checks-v1`: `childRules`, `dependencyDirs`, `recipePaths`, `workerDeny`, `resourceRules` (names from `hot-paths.json`), `knownNoise`. The project's pitfalls and payload examples are in `.agents/context/project-environment.md`, which the child brief reproduces |
| `move-worker-contract.mjs` | K7 helper: after the scope gate passes, moves the delivered `.orca-contract/contract.md` to `.agent-state/v4-auto/workers/<task-id>/contract-attempt-<n>.md`; refuses to overwrite attempt evidence. Replaces the inline `node -e` move (`worker-executor.md` step 6) so overnight children need no `node -e` |
| `.agents/schemas/worker-*.schema.json` | Worker report/state shapes |

### Parallel Stories and integration

| File | Role |
|---|---|
| `branching.mjs` + `.agents/config/branching.json` | Branch model configuration, validation, branch kinds, and allowed PR target validation |
| `story-registry.mjs` | claim / takeover / heartbeat / status / release / `refresh-scope` (owner: additive re-derive of `declaredScope` and resources from the committed Plan; `--derive`: Lead action under autopilot/chain authorization, additions and removals, no maintenance record; keeps the generation, appends `scopeRefreshes`) / `record-action` (append a `leadActions` entry REWORK/SCOPE_DERIVE/EXTEND/RESTART; a chain EXTEND is the grant, bounded by `max_extension_minutes_per_slice`) / `link-detour` (append-only, fenced: the work-branch PR that unblocks a Story, in `detours`); heartbeat states include `PR_OPEN`; heartbeat `--slice`/`--active-ms` feeds the `activity` ledger that the slice time budget (`BUDGET_TIME`, active minutes) reads |
| `owner-payload.mjs` | Builds the exact payload and command of an owner operation (claim, start, authorize, extend, takeover, refresh-scope, owner review, rework, exact-scope approval, complete) from the owner's structured choice; refuses a Story checkout whose `.agents/scripts` or `.agents/config` is not owner-accepted code; never runs the operation or writes evidence |
| `lead-payload.mjs` + `v4-plan-template.mjs` | Builds the Lead's own Runner payload files (`implement`, `verify`, `record-review`) from the Story checkout and a small evidence file: dirty set, checkpoint/review Plan templates, change evidence and scope digest; writes only the payload file and prints the next Runner command; never runs the Runner or builds an owner operation. `v4-plan-template.mjs` holds the Plan-template and change-evidence helpers both builders share |
| `story-scope.mjs` + `.agents/config/hot-paths.json` | Scope overlap and hot-path refusal, test-resource locks (`scripts/local.ps1 test` no longer infers `backend-test-db`; raw backend runners and `e2e-db` still do) |
| `integrate-story.mjs` + `.agents/config/integration-checks.json` | PR-based `propose` (preflight scratch merge, push, PR into develop) and `land` (verify merged PR, fast-forward develop, release claim) |
| `release.mjs` | Release lifecycle: `promote` (develop → main PR), `tag-rc`, `release` (main → prod PR), `publish` (GitHub release) |

### Night driver (`.agents/scripts/`)

| File | Role |
|---|---|
| `v4-overnight.mjs` | Driver entry and shared helpers (loosening P6b removed the non-chain queue mode: `prepare`, plain `run`, `runStory`). CLI: `run --chain` and `summary [--run <id>]`. Helpers the chain uses: `preflight` (`.agent-state/active-run.json` must be `IDLE`, canonical checkout on the integration branch and clean), `captureBaseline` / `baselineViolations` (night tripwire), `launchChild` and `childPrompt` (one restricted `claude -p` child per action, model from `MODEL_TIERS`), `createStoryWorktree`, `dirtyInventory`, `renderRunSummary` |
| `v4-reconcile.mjs` | Read-only (loosening P1): `classifyStory(worktree, storyId, {exec})` / `v4-reconcile.mjs <story-id> --json` → `CLEAN`, `WIP_IN_SCOPE`, `WIP_OUT_OF_SCOPE` (via `scope-policy.mjs` `classifyPath`), `WORKER_LIVE`, `WORKER_DEAD` (Orca Task without `worker_done`, latest Dispatch not `live` and its terminal absent from `orca terminal list`; 15 min grace only if a timestamp exists; a failing Orca call is never dead) with the WIP digest. Used by the chain driver before every child and by an interactive Lead's resume |
| `v4-overnight-chain.mjs` | Chain driver (`run --chain`): preflight and sync of `develop` into `chain`, sequential Stories from the chain tip, a reconcile before every child (in-scope WIP continued, a dead worker redispatched at most 2×), AI review steps, usage-limit pauses that move the deadline (cap 8 h; past the deadline `USAGE_LIMIT_SUSPENDED` + `limit-pause.json`), merge into `chain`, anchor refresh, PARKED/SKIPPED graph, whole-chain revocation stop, report. Passes `--session` to `autopilot-status` and resumes a fresh session at `PHASE_BOUNDARY` |
| `v4-chain.mjs` | Chain operations: `authorize`, `reject`, `revoke` (owner only, denied to the Lead and children) and `record-complete`, `promote --through` (Lead or driver; promote only creates `promote/<id>` and the pull request) |
| `v4-chain-authorization.mjs` | Validates and reads the committed chain authorization (trusted at the Story's chain base), revocations from the chain tip, and the provisional records |
| `v4-ai-reviewer.mjs` | Launches the fresh read-only AI reviewer session and records its verdict through `record-review` as `ai_reviewer`; settings in `.agents/config/ai-reviewer-settings.json`; its prompt lists owner decisions (read from the committed rework receipts by `v4-ai-review-history.mjs`) as binding and not as earlier findings, and sets aside a finding with `reraises` of such a decision |
| `.agents/config/ai-reviewer-settings.json` | Read-only permission allowlist of the AI reviewer session |
| `v4-plan-maintenance.mjs` | Lead Plan maintenance records (NC-4) and the report of maintenance, SPEC_AMBIGUITY resolutions and AI reviews; a scope-only change (paths added) is also recordable for a Story with an active Plan `autopilot` block, against its `authorized_head` |
| `v4-chain-anchors.mjs` | Feature-map anchor refresh commit on `chain` after each Story merge |
| `.agents/config/overnight-settings.json` | Child permission allowlist and deny list (owner operations incl. `--extend-autopilot`, `refresh-scope`, destructive git, `node -e`, network installs, `.env` reads, Edit of `.agents/**`, `.claude/**`, `_bmad-output/**`). Used with `claude -p --restricted --permission-prompts none`; its hash is part of the night baseline |
| `move-worker-contract.mjs` | K7, the only kernel addition for the runner (see Worker path) |

### Measurement and advisory data

| File | Status |
|---|---|
| `v4-observations.mjs` | Write-only observation ledger the kernel, runner, check executor and context compiler call (`v4-observation-contract.md`); write failures never fail an action. The benchmark, instruction-measurement, corpus-runner, experience and evolution scripts and contracts were deleted (loosening P6a) |
| `heavy-run.mjs`, `heavy-container.mjs`, `heavy-reuse.mjs`, `.agents/config/heavy-tests.json` | Machine-wide heavy test queue: one full suite at a time across all worktrees (named-pipe lock, FIFO tickets in `%LOCALAPPDATA%/noteflow-heavy`), below-normal priority, half of the CPU threads (host processes only; the Docker test services of `compose.local.yaml` carry their own `cpus` limits); bypassed in GitHub Actions. Used by `test:v4`, `local.ps1 test`/`e2e` and Playwright; `test:v4` runs through `heavy-container.mjs`: a tree snapshot taken before queueing, piped into a digest-pinned Node container (4 CPUs, no mount, no network, in-memory disk), no Windows fallback; suites of worktrees older than it are only detected, not queued. A profile with `reuse` (only the full `e2e`) answers `REUSED` with exit 0 from the same checkout's last green run while its input digest is unchanged (git tree without `_bmad-output`, listed ignored files, listed variables), it is at most 12 hours old and no suite failed there since; `--fresh` skips this (owner decision 2026-12-26) |
| `v4-test-inventory.mjs`, `.agents/scripts/v4-test-names.json` | `test:v4` name-inventory guard (committed list of top-level test names) |

Test fixtures (`*-fixture.mjs`, `story-fixture.mjs` for the finalization/finalize/completion/lifecycle Story repos, `v4-test-helpers.mjs`, `v4-test-seed-cache.mjs`)
are test support, not components. `v4-verification-fixture.mjs` is one of them
(it imports `node:assert`), but `references/runner-payloads.md` cites its
`verificationTemplate` as the model `plan_template` for a review record.

### Companion tool outside this repo: Agent Desk

**Agent Desk** is a separate repository, [`UI_Tool_Agent_Architecture`](https://github.com/MinhQuang0104/UI_Tool_Agent_Architecture)
(`agent-desk`, Node ≥ 20, Vue without a build step). It gives the owner a local
web UI on `http://127.0.0.1:4777` for Human Gate and owner-review work. The
control plane does not load, call or depend on it, and nothing in this repo
references it except this section, the Story Canvas design
(`v4-story-canvas-design.md`) and the takeover rule in `references/autopilot.md`. This entry was added on 2026-11-15 and
refreshed on 2026-11-28 from the tool's `main` at `ba4db8a`; per-feature tasks
and result reports are in its `docs/tasks/`.

| Aspect | What it does |
|---|---|
| Attachment | Its `config.json` sets `projectPath` to this repo's main worktree and `baseBranch: main`; it lists every worktree from `git` |
| Diff review | Working, base-branch, unpushed and commit-range diffs (diff2html); the browser's `localStorage` keeps a per-file "viewed" mark |
| Inbox | Reads Story Plans and receipts under `_bmad-output/implementation-artifacts/` and `.agent-state/overnight/*/report.json` to list owner stops: owner review, Human Gate, BLOCKED, ready-to-complete, overnight stops |
| Owner-review detection | A slice counts as waiting for owner review when the slice needs an owner review, is `checkpointed` with baseline and checkpoint commits, and the Plan's `next_action` is `verify_slice` for it, **plus** one signal that verify finished: an overnight `report.json` stop `HUMAN_REVIEW_REQUIRED` (or `HUMAN_STOP` with that reason) for the same slice, or a review payload already in scratch. Without a signal it is only "awaiting verify". The kernel writes `verification` only together with `review`, so the Plan alone never shows this state |
| Owner commands (copy only) | For Human Gate (read-only `check-story-completion` preview, then `--approve-exact-scope`), ready-to-complete and `record-owner-review`, it prints Runner commands locked to the Story worktree's full HEAD SHA and rechecks HEAD before each copy. **It never runs them.** For `record-owner-review` it looks for a Lead-prepared payload in `<worktree>/.agent-state/v4-scratch/` and checks it statically (expected head, sorted scope paths against the slice diff, judgment, one answer per question, required fields, draft answers flagged); with no payload it offers a Lead prompt to copy instead |
| Deterministic hints | Recomputes risk, verification status, out-of-scope paths, unevidenced obligations and sensitive or untested areas from those artifacts |
| Line comments → findings | Exports comments as kernel-shaped findings JSON (`HIGH/MEDIUM/LOW`, `VALID/FALSE_POSITIVE/SPEC_AMBIGUITY/NEEDS_HUMAN_DECISION`) or Markdown for a Lead prompt; stores them in the tool's own `data/reviews/` |
| AGY analysis (on click only) | Launches a fresh AGY session through `orca agent launch`, **in the tool repo, not a project worktree**, using the tool's own skill `agent-desk-diff-analysis`. The server first builds a diff bundle (manifest and diff packs) in the tool's `data/analyses/<id>/bundle/`, so AGY needs few tool calls; it reads the project with `git -C` and warns if the project's `git status` changes during the run |
| Agent status | Shows working / waiting for you / turn done / background / offline per agent from Orca's hook state (`orca agent list`), with the rendered screen (`orca terminal read --screen`) as fallback; browser notifications on transitions. Read-only: it sends nothing to terminals |
| Progress tab ("Tiến độ") | Derives each Story's status from `epics.md`, `sprint-status.yaml` in every worktree, Story files, Plans and the Inbox, with sprint status as the lifecycle truth and the rest as sub-states. It runs **exactly one script of this repo**: the read-only `node .agents/scripts/story-registry.mjs status --json`, only the main worktree's copy, never a Story branch's. It flags sources that disagree (for example sprint status `done` with an open Plan, or an epic not `done` when all its Stories are) |
| Architecture tab | Draws the Story flow from this file, mapped by heading text in its `maps/architecture.json`. It reads only the committed `main` (`git show` / `cat-file` / `log`), never the working tree, and reports commits under `.agents` since **Last verified** and changed scripts that §3 does not name. It opens only `.md` files under `.agents/docs/`, `.agents/skills/v4-story-runner/`, `.agents/review/`, `.agents/templates/`, `docs/agent-research/`, plus `AGENTS.md` and `CLAUDE.md`. **Research map:** reads the Index table of `docs/agent-research/README.md` and each note (its Status line, Takeaways, links), checks `adopted` notes against §6 Decision log, and ties notes to flow steps through the tool's `maps/research.json`. **Overview view ("Tổng quan"):** a layer frame and a catalog of 14 patterns in the tool's `maps/overview.json` and `maps/patterns.json` (the owner's reading, not authority); it shows ⚠ when a file, §3 subsection, §7 sentence, §6 row or a code evidence sentence (read with `git show main:<file>`) that a map points to disappears |
| Terminals | Streams `orca terminal read` over SSE and can send prompts to Orca terminals |

Boundaries:

- **Read-only on this repo until Story Canvas P4.** Today its only write path
  into the agent world is typing into an Orca terminal. The owner decided
  (SC-4) that it will run owner operations on the owner's click, only with a
  payload from `owner-payload.mjs` and only through the canonical
  Runner (absolute path). Requests that send input need `Host` set to
  `127.0.0.1`/`localhost`, an `X-Agent-Desk: 1` header and a matching `Origin`.
- **Advisory, never evidence.** Its hints, AGY points and comments do not
  replace Plan, receipts, `check-*` gates or the Human Gate. A finding becomes
  real only after a Lead records it through the Runner.
- **Not pinned.** The tool parses Plan frontmatter, receipts, overnight
  reports and scratch payloads directly. A change to `v4-artifact-contract.md`,
  the overnight report shape or the `record-owner-review` payload can break its
  Inbox, hints or owner commands silently; no test here covers that.
- **Coupled to this file's shape.** The architecture tab matches the headings
  `## 2. Story flow`, `### Gates and policy`, `### Worker (AGY) path`,
  `### Parallel Stories and integration`, reads §3 from `## 3. Components` to
  `## 4. State`, skips the subsection whose title starts with "Companion tool",
  takes backticked paths from the first column of §3 tables (a bare name
  resolves against the directory in the subsection title), and parses the
  **Last verified** line. Renaming any of these needs the matching change in
  its `maps/architecture.json` or parser. The research map and overview view
  also read the numbered list after "Principles that shape everything else"
  and the `Role | Who | Owns` table in §1; the `###` subsection names of §3
  (matched by name, the directory in parentheses dropped); the
  `Store | Location | Authority` table in §4 (matched by the Store column,
  parentheses dropped); the `Date | Decision | Source` table in §6; the
  `- **Label:** …` bullets and their sub-bullets in §7; and the numbered
  headings `## 1.`, `## 3.`, `## 4.`, `## 6.`, `## 7.`. Changing these breaks
  nothing here; the tool shows ⚠ so the owner updates its maps.

## 4. State and sources of truth

| Store | Location | Authority |
|---|---|---|
| Story, AC, product intent | `_bmad-output/` (BMAD) | Product truth |
| Plan (slices, scope, risk, executor, next action, autopilot) | Story Plan artifact | Work queue and durable decisions |
| Code and checkpoints | Git (implementation + metadata commits per checkpoint) | Implementation truth |
| Receipts | Plan/metadata receipts (implementation, verification, review, approval, and `<slice>-rework-attempt-<n>.json` with the CHANGES_REQUIRED findings, committed by `apply-rework`) | Evidence; immutable |
| Lifecycle | `_bmad-output/implementation-artifacts/sprint-status.yaml` | Story status; written on the Story branch, merged at integration |
| Registry | `<git-common-dir>/noteflow-v4-runs/stories/<id>.json` (+ `aborted/`, locks, `integration/` logs); a record keeps `declaredScope`, resources and any owner `scopeRefreshes` | Coordination only; contradiction → `RECONCILIATION_REQUIRED` |
| Transaction locks | `<git-common-dir>/noteflow-v4-transactions/` | Mutual exclusion |
| V3 pointer | `.agent-state/active-run.json` (canonical checkout) | Must be `IDLE` for Story work and migration lane |
| Worker runtime | `.agent-state/v4-auto/workers/…` (incl. moved `contract-attempt-<n>.md`), Orca task/dispatch | Ephemeral, gitignored |
| Overnight runtime | Canonical checkout `.agent-state/overnight/`: per run `<run-id>/report.md`, `report.json` (for tooling) and `child-*.json` | Gitignored. The report is a summary for the owner, not evidence; a child's `OVERNIGHT_RESULT` line is untrusted and only ever stops a Story |
| Lead payload scratch | Story worktree `.agent-state/v4-scratch/` (payload files; the overnight child prompt falls back to `rework-<e>-<s>-<slice>.json` here only for a rework applied before rework receipts existed) | Gitignored working files; never evidence until the Runner accepts them |
| Session memory | Claude/Codex chat, Claude auto memory | Never evidence |

## 5. Invariants and gates

- **Plan validation and freshness** before any action; `STALE` / `INVALID` stop.
- **Exact scope:** only declared paths are staged; AGY scope gate rejects
  anything else (`INVALID` / `ERROR` are never `PASS`).
- **Two-commit durability** with transaction locks; recovery preserves
  partial work.
- **Fencing:** Lead writes under autopilot check `generation` before acting and
  after taking the lock; owner operations are never fenced.
- **Risk tiers** (`AGENTS.md`): LOW / MEDIUM / HIGH decide evidence depth and
  review; slice risk can only be lower-or-equal to the Story's and is immutable.
- **Done Gate:** every AC evidenced, fresh deterministic checks, exact diff,
  no open HIGH/MEDIUM issue, synced lifecycle, Human Gate for exact scope.
- **Plan obligations are evidenced:** every `APPROVE` (Lead or owner review)
  and every LOW `NO_REVIEW` pass carries an `obligation_evidence` ledger, one
  entry per Plan verification obligation, citing a PASS check or an exit-0
  review command; otherwise `PLAN_OBLIGATION_UNEVIDENCED` and nothing is
  written. It stops an omitted obligation, not a falsified command result.
- **Rework is recorded:** `apply-rework` commits the CHANGES_REQUIRED findings
  in a rework receipt with the Plan; `CHANGES_REQUIRED` alone persists nothing.
- **Claim scope follows the committed Plan.** The owner's additive
  `refresh-scope`, or the Lead's `refresh-scope --derive` under autopilot/chain
  authorization, re-derives it; `checkSlice` only checks conflicts with other claims.
- **Always manual:** `complete_story`, owner review, Human Gate, takeover,
  owner `refresh-scope`, autopilot authorize / revoke / owner `--extend-autopilot`
  (Lead rework, scope derive and extension within the owner ceiling are recorded Lead actions),
  merge-conflict resolution, push.
- **Overnight tripwire:** `run` records `refs/heads/main` and canonical status,
  human evidence in each prepared Story's Plan and receipts, registry
  generation and holder, and settings and hook hashes; any change after a child
  action stops the whole run. Children never get `--dangerously-skip-permissions`.
- **Always disabled:** automatic approval, automatic review-to-done,
  `review_slice`, generic continuation, automatic V3 fallback, automatic
  takeover.
- **Canonical kernel:** a Story always runs the canonical integration-branch kernel by absolute path; its
  branch copy of `.agents/scripts` never executes (P4). Policy drift from `develop` is information.
- **Merge, never rebase** at integration, so approval SHAs stay valid.

## 6. Decision log

| Date | Decision | Source |
|---|---|---|
| 2026-09 | V4 Lite replaces eager V3 context with router + lazy modules; deterministic verification and escalation | `v4-lite-migration.md` |
| 2026-10-07 | D1 upgrade of V4 ("V4 Auto"), not V5 | `v4-auto-design.md` |
| 2026-10-07 | D2 AGY implements, Codex/Claude Lead reviews; AGY stays on Gemini 3.8 Flash | same |
| 2026-10-07 | D3 one Lead session per Story; Plan/Git stay authority | same |
| 2026-10-07 | D4 Lead vendor mixable and switchable | same |
| 2026-10-07 | D5 owner opens parallel Stories manually; no master Lead | same |
| 2026-10-07 | D6 scope overlap is a hard refusal (explicit override only) | same |
| 2026-10-07 | D7 architecture work runs in its own worktree in parallel | same |
| 2026-10-08 | D-P2.1-a/b review-table completion; LOW `NO_REVIEW` slices are final-ready | `v4-auto/p2-1-policy-completion.md`, `p2-2-no-review-finalization.md` |
| 2026-10-08 | Claude allowlist lives in `.claude/settings.json`; Codex rules in user config | `references/autopilot.md` |
| 2026-10-09 | D-P5-a Lead-only fencing; owner and recovery exempt | `v4-auto/p5-story-registry.md` |
| 2026-10-10 | Shared test DB serialized by resource locks; per-worktree DB via Story 1-7 | `v4-auto/p6-parallel-integration.md` |
| 2026-10-11 | P7 retires the V3 lane; AGY transport kept as reference | `v4-auto-design.md` §8 |
| 2026-10-24 | `test:v4` split + `--test-concurrency=8`; name-inventory guard; T2.3–T2.7 deferred | `v4-auto/README.md` status |
| 2026-10-25 | Do not add long-term agent memory; experience store stays dormant | owner discussion (not recorded elsewhere) |
| 2026-11-08 | Build the overnight queue runner MVP (every human stop kept); the fully automatic `auto` branch lane is deferred to stage 2, revisited only with MVP run data | `v4-overnight-runner-design.md` Status, `v4-auto-lane-stage2-deferred.md` |
| 2026-11-08 | M0-1 backend verification recipes are written on demand at Story planning time on `main`, before `start_story`; `prepare` refuses uncovered slice paths | `v4-overnight-runner-design.md` §7 |
| 2026-11-08 | M0-2 after a concurrency smoke, `scripts/local.ps1 test` no longer infers `backend-test-db`; `e2e-db` stays | same §7; `references/worker-executor.md` |
| 2026-11-08 | M0-3 `prepare` creates Story worktrees through Orca | same §7 |
| 2026-11-14 | Claims widen only through the owner-only, additive `refresh-scope`; the Lead never runs it | `references/autopilot.md` |
| 2026-11-21 | Approval needs evidence for every Plan verification obligation (kernel, not prompt), closing the M3 run 6 gap | `v4-overnight-runner-design.md` §10.5; `references/runner-payloads.md` |
| 2026-11-21 | A rework is a recorded decision: `apply-rework` commits a rework receipt with the findings | same §11.4; `references/worker-executor.md` |
| 2026-11-28 | GitFlow Lite: prod ← main (rc) ← develop ← feature/docs/chore/arch/fix via GitHub PRs, merge commits only, owner merges | .agents/docs/gitflow/README.md |
| 2026-12-01 | Heavy test queue after the CPU overload incident: one full suite at a time, 6 of 12 threads; a Linux run on the exact commit is the `test:v4` gate, no full Windows rerun. Local `test:v4` runs in a capped Linux container (measured 932/932 in 105 s, host CPU 42% average, against 664-912 s on Windows); green-tree receipts are the approved next phase, not built | owner decision; `AGENTS.md` Heavy tests |
| 2026-11-29 | D2 amended: AGY model Gemini 3.8 Flash → Gemini 4 Hydrogen (Medium, Orchestrator off); Story 2.5 finishes on 3.8 Flash, later Stories use Hydrogen | `v4-auto-design.md` D2 amendment |
| 2026-12-12 | D2 amended: the AGY subscription ended; new worker executor `claude` (Claude Code, `claude-sonnet-5-5`, effort medium, pinned in `v4-worker-executors.mjs`, launched with per-attempt `dontAsk` permission settings); `agy` stays valid for existing Plans; a Lead review of a Claude worker's diff counts as independent | `v4-auto-design.md` D2 amendment; `references/claude-worker-transport.md` |
| 2026-11-30 | Story Canvas: the companion tool runs owner operations on the owner's click (SC-4), takes over its own Lead sessions at the context threshold or after a compaction (SC-6), and payloads come from `owner-payload.mjs` in this repo (SC-8); a compacted Lead session is replaced, never continued | `v4-story-canvas-design.md` |
| 2026-12-12 | Night chain proposed (not built): Stories stack on a rolling `chain` branch; HIGH slices approved by a driver-spawned AI reviewer; the Human Gate is taken later from a report (`PROVISIONAL_DONE`); approved Stories are promoted into `develop` in chain order; broad Lead Plan maintenance on the chain; replaces stage 2 as the next step | `v4-night-chain-design.md` |
| 2026-12-19 | Loosening P4: a Story always runs the canonical integration-branch kernel by absolute path with cwd = the Story worktree; its branch copy of `.agents/scripts` never executes. The pin enforcement is removed (`pinStatus`, `CONTROL_PLANE_DRIFT`, `policy-drift`, `PINNED_KERNEL_STALE`; `controlPlaneCommit` is informational) and the child settings are generated per run with absolute kernel paths. A Plan whose schema the kernel does not read stops with `PLAN_SCHEMA_UNSUPPORTED` | `v4-loosen-design.md` P4 |
| 2026-12-19 | Loosening P6c (design only, no code change): shrink the finalization/recovery stack (4,713 LOC in 11 files) to about 2,850 by deriving state from git and the committed Plan instead of replaying journals; six steps, hard lines unchanged | `v4-loosen-p6c-design.md` |
| 2026-12-19 | Child brief reads control-plane docs from the kernel checkout when `kernel` is given; new `RULE_SOFT_SCOPE` (soft globs and flagged risks from the kernel policy; flagged slice: soft admission off); `render` CLI command | chain brief fix |
| 2026-12-19 | Loosening P6b: queue mode of `v4-overnight.mjs` removed (owner Q2); `v4-finalization-contract.mjs` merged into `finalization-contract.mjs`, `v4-child-view.mjs` into `v4-child-stream.mjs` (`node v4-child-stream.mjs view <file>`), `v4-model-tiers.mjs` into `v4-child-brief.mjs` (split out again as the model and effort table, 2026-12-22); `agy-executor.md` is now `worker-executor.md`, `agy-transport.md` archived, `AgyScopeGateError`/`inspectAgyScope` renamed to worker names (emitted `AGY_SCOPE_*` reasons kept for old receipts); `executor: agy` Plans are still read | `v4-loosen-design.md` §P6 |
| 2026-12-22 | D2 amended: children, the AI reviewer and the Claude worker move from Opus/Sonnet 5.5 to Opus 5.6 (`claude-opus-5-6`) and Sonnet 5.6 (`claude-sonnet-5-6`), effort `medium`; prices unchanged; one table in `v4-model-tiers.mjs`; the implement step is measured on the next real Story and a step returns to 5.5 if it misses defects, needs more rework or costs over 25% more | `v4-auto-design.md` D2 amendment (2026-12-22) |

## 7. Current state and known gaps

- **Delivered:** P1–P3, P2.1, P2.2, P5–P7, owner gates G1/G3/G5, perf campaign;
  Story 1-7 (per-worktree test runtime) done; overnight runner M0–M2b built and
  M3 pilot done (Story 4.1). Product (`sprint-status.yaml`): Stories 1-1…1-7,
  2.1–2.3, 4.1 and 4.2 done; the rest backlog.
- **Overnight M4 open:** Story 4.2 gave six runs (`v4-overnight-runner-design.md`
  §11). The owner has not decided whether that completes the roughly five M4
  runs or a LOW / AGY-heavy Story is still needed; the stage 2 decision waits
  on it. Of the candidate improvements in §10.5 and §11.4, the obligation
  ledger, rework receipts (both 2026-11-21) and the `reviewer.type` docs fix
  are built; the rest are not decided.
- **Optional, not built:** P4 stateless driver (re-invoke Lead per event).
- **Removed (loosening P6a):** the experience / evolution stores (zero entries
  produced), benchmark and corpus tooling were deleted; observations are a
  write-only ledger.
- **Open items** (`v4-auto-design.md` §9): exact autopilot budgets; whether HIGH
  needs cross-vendor review; Orca `worker-start` still blocked
  (`agent_prompt_blocked`), so compat-terminal stays the default.
- **Known weak points:**
  - Orca launches AGY with `--dangerously-skip-permissions`; containment is the
    worktree, contract scope, scope gate and Lead review, not a sandbox.
  - Review is same-Lead (no clean-context reviewer subagent yet).
  - Human Gate means reading the diff; there is no decision bundle or
    Playwright screenshot evidence for frontend Stories.
  - Hot paths (`openapi.yaml`, `routes/api.php`, migrations) limit real
    parallelism; contract changes should land in a first slice and merge early.
  - Unattended review missed a defect twice (M3 run 6, M4 F-42B-3); owner or
    independent Lead review caught both. The kernel now refuses an approval
    with a Plan obligation unevidenced (2026-11-21), but it cannot detect a
    review that simply misses a defect.
  - Overnight: the slice time budget (`BUDGET_TIME`) counts active minutes from
    the registry `activity` ledger, so idle nights do not count; the owner can
    open a fresh window for one slice with `--extend-autopilot`.
    A child that ends abnormally stops its Story with `CHILD_ENDED:<reason>`;
    children share the owner's usage limit; owner work on `main` during a run
    stops it.
  - Control plane (~30.5k lines of `.agents/scripts/*.mjs`, tests included) is
    larger than the product it serves; new layers must justify their
    maintenance cost.
- **Historical:** `.agents/policies/orchestration-v3.md` and
  `v3-telemetry.md` remain for reading old runs only.

## 8. Where to read deeper

| Question | Read |
|---|---|
| Why V4 Auto looks like this | `.agents/docs/v4-auto-design.md` |
| Overnight queue runner MVP (built; queue mode removed in P6b, the night chain replaced it; M3 pilot in §10, M4 Story 4.2 data in §11) | `.agents/docs/v4-overnight-runner-design.md`; driver `.agents/scripts/v4-overnight.mjs`, child settings `.agents/config/overnight-settings.json` |
| How to build Runner payloads (Lead and overnight children) | `.agents/skills/v4-story-runner/references/runner-payloads.md` (not authority) |
| Story Canvas: the Story process on a web board (this repo's part P1 built; the board is in the tool repo) | `.agents/docs/v4-story-canvas-design.md` |
| Deferred fully-automatic `auto` branch lane (stage 2) | `.agents/docs/v4-auto-lane-stage2-deferred.md` |
| How a phase was built and gated | `.agents/docs/v4-auto/README.md`, `p*.md`, `g*-runbook.md` |
| Kernel interface | `.agents/docs/v4-action-kernel.md` |
| Plan / receipt schema | `.agents/docs/v4-artifact-contract.md` |
| Observation ledger | `.agents/docs/v4-observation-contract.md` |
| V4 Lite origin and acceptance | `.agents/docs/v4-lite-migration.md`, `docs/agent-architecture/` |
| Test-suite performance | `.agents/docs/v4-auto/perf-*.md` |
| External ideas evaluated against this architecture | `docs/agent-research/README.md` (not authority) |
| Owner review UI (Agent Desk, separate repo) | [`UI_Tool_Agent_Architecture`](https://github.com/MinhQuang0104/UI_Tool_Agent_Architecture): `README.md`, `DESIGN-BRIEF.md`, `docs/tasks/` |

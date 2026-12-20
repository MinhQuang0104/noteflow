# V4 loosening — design with concrete change lists

Status: design, 2026-12-19. Owner decisions (2026-12-19): P0–P6 approved in full, all "yes". Base for line numbers:
`fe1c96e3` (`arch/v4-loosen-design`); P0 is already built at `2b78adc0` (branch `v4-loosen-p0`, not yet merged).
Each phase section below is written so a Sonnet worker can implement it without re-exploring. Line numbers are at
the base commit and drift as phases land: re-grep the function name first.

## 1. Problem and principles

Since 2026-12-12, 20 `arch/*` PRs were merged against 6 Story PRs. Story 4.4 needed 8 night-chain runs over 4 days and
is still stuck. The control plane (`.agents/scripts`, 63 non-fixture scripts, 21.9K LOC, plus 3.1K fixture LOC and
18.8K test LOC) is rigid in six ways:

- **A. Exact-equality evidence and a pinned kernel.** Plan digest, HEAD, fingerprints and scope must match exactly.
  `check-artifact-contract.mjs:132` `validateWorkerReceiptBinding` required `gate.allowed == slice.scope.paths`, and
  `v4-separated-plan.mjs:50` `validateAttemptRef` re-validated history attempts against the *current* scope, so a worker
  slice's scope could never grow after its first checkpoint (`WORKER_EVIDENCE_MISMATCH` /
  `ATTEMPT_WORKER_EVIDENCE_MISMATCH`). A started Story runs its own pinned copy of `.agents/scripts`
  (`story-registry.mjs:225` `controlPlaneCommit`, `owner-payload.mjs:61` `pinStatus`, `v4-overnight-chain.mjs:649`
  `PINNED_KERNEL_STALE`), so kernel fixes never reach it.
- **B. No reconcile-from-reality.** Dirty worktree → child stops BLOCKED (`v4-child-brief.mjs:31` `RULE_DIRTY_FRESH`).
  Dead worker → `WORKER_FAILED`, no redispatch over WIP. Usage limit past the deadline → `USAGE_LIMIT_DEADLINE` /
  UNFINISHED. The slice time budget is wall-clock from the slice's first commit, idle hours included
  (`v4-story-runner.mjs:580` `firstSliceCommit`, `:627` `autopilotBudgetSnapshot`, `BUDGET_TIME` at `:756`).
- **C. Owner authority as the universal unlock.** Routine recovery needs owner-only operations (`owner-payload.mjs`
  `rework`/`extend`, `story-registry.mjs refresh-scope`, `--extend-autopilot`, re-authorize). The block is real:
  `.claude/settings.json` denies `node *owner-payload.mjs*`; the headless child allowlist
  (`.agents/config/overnight-settings.json`) denies `refresh-scope` and `--extend-autopilot`
  (`overnight-settings.test.mjs:27-60`).
- **D. Scope is a hard path gate declared up front.** A changed type breaks consumer tests outside the slice (Story 4.4
  hit it twice); each time it needs Plan maintenance + `refresh-scope` + rework.
- **E. Too many side artifacts to keep in sync.** Feature maps (`.agents/features/*.json`), recipes
  (`.agents/verification/*.json`), driver-anchored placeholders (`v4-chain-anchors.mjs:117` `anchorPlanPaths`,
  `PLAN_PATHS_ANCHORED`), per-attempt receipts, claim `declaredScope`, sprint-status. Seen errors:
  `RECIPE_COVERAGE_MISSING`, `MISSING_ANCHOR`, a transient red in `verification-recipes.test`.
- **F. Every kernel change needs a full local `npm run test:v4`** (about 1,216 tests; AGENTS.md "V4 Lite migration lane").

Principles for the change:

1. Reality wins over recorded intent: derive from the committed Plan, the git tree and live Orca state instead of
   comparing against a value frozen at claim time.
2. Subset, not equality: later growth of scope or evidence never invalidates earlier evidence.
3. One kernel: a Story runs the canonical integration-branch kernel, always.
4. Under a valid autopilot or chain authorization the Lead (interactive Lead or the chain driver) performs routine
   recovery itself; every such action is recorded and shown in the morning report.
5. Delete before adding: each phase removes more code than it adds, except P1/P3 which add one small module each.

Hard lines that stay (each phase's "Risks" says how): Human Gate before completion; product AC owned by BMAD; agents
never push or merge `develop`, `main` or `prod` and never force push; WIP is never deleted; checks must really run (no
fabricated evidence); review independence (worker-authored code is reviewed by the Lead or the AI reviewer); one writer
per Story. Owner gates left after this work: start/authorize a Story or chain, Human Gate (`approve-exact-scope` +
`complete_story`), `revoke`, `allow-same-session`.

Terms: **driver** = `v4-overnight.mjs run --chain` (`v4-overnight-chain.mjs`), which launches headless Claude children;
**child** = a headless Lead session restricted by `overnight-settings.json`; **interactive Lead** = a human-attended
Claude Code session; **kernel** = `.agents/scripts/*.mjs`.

## 2. Phases

### P0 — worker scope evidence is a subset check (DONE at `2b78adc0`, unmerged)

**Changes (as built).** `check-artifact-contract.mjs:126` `equalPathList` → `pathListWithin(allowed, scope)` (every
`gate.allowed` entry is a member of `slice.scope.paths`); `:143` uses it. `readReceiptForAttempt` (`:266-273`) already
binds history attempts to the *current* slice scope (F-41-2), so scope growth no longer yields
`ATTEMPT_WORKER_EVIDENCE_MISMATCH`. Reason codes unchanged. Verified on a clone of Story 4.4 at `efe89c3a` with
`tests/e2e/quick-note.spec.ts` added to slice B scope: old kernel INVALID, new kernel READY.

**Tests.** `check-artifact-contract.test.mjs:123-160` (the `scope-gate allowlist` case still fails: `['lib/']` is not a
member of the scope list); 3 new tests + `v4-test-names.json` entries are in the commit.

**Docs.** `v4-artifact-contract.md:44` still says the gate "allowed" equals the scope: reword to "lies within". Fold it
into the P0 PR or P3's doc pass.

**Risks / hard lines.** A gate allowing a path outside the scope still fails, so the review/scope independence holds.
Known residue: a scope *shrink* (`paths_removed`) still fails old gates; P5a removes history receipt re-validation, which
also fixes this.

**Size.** ~12 LOC changed. Independent; merge first.

### P1 — reconcile and resume

Goal: one reconcile path, used by `run --chain` before every child and by an interactive Lead's "resume".

**Changes.**

1. **New `v4-reconcile.mjs`** (~220 LOC, read-only CLI + exported `classifyStory(worktree, storyId, {exec})`).
   `node .agents/scripts/v4-reconcile.mjs <story-id> [--json]` returns
   `{ state, wip: { paths, inScope, outOfScope, digest }, worker: { taskId, liveness }, next }` with `state` one of
   `CLEAN`, `WIP_IN_SCOPE`, `WIP_OUT_OF_SCOPE`, `WORKER_LIVE`, `WORKER_DEAD`. In scope = current slice `scope.paths`
   plus P3 soft globs plus metadata paths already tolerated by `check-story-finalization.mjs:438-448`
   (`allowedMetadata`, `receipts/`, `.agent-state/v4-observations/`). Worker liveness comes from
   `orca orchestration task-list --json` (task titled `<executor>-worker <id>-<slice>`) and `worker-show --dispatch`;
   an unreachable Orca yields `liveness: UNKNOWN`, treated as dead only after the grace period below. Add it to
   `overnight-settings.json` allow (read-only) and to `.agents/config` docs.
2. **`v4-child-brief.mjs`**: `:31` `RULE_DIRTY_FRESH` and `:30` `RULE_DIRTY_RESUME` merge into one
   `RULE_DIRTY_RECONCILE`: "run `v4-reconcile.mjs` first; WIP_IN_SCOPE → continue from it, never delete, overwrite or
   commit it by hand; stop BLOCKED only for WIP_OUT_OF_SCOPE". Update `CHILD_SAFETY_RULES` (`:40`) and
   `childSafetyRules` (`:43-46`). `:26` `RULE_WORKER_LIVE` gains the dead-worker branch: task exists, no `worker_done`,
   terminal gone → redispatch the same Task with the WIP kept (at most 2 restarts per attempt, then NEEDS_HUMAN).
3. **`build-worker-contract.mjs`** (option parser near `:295`): new `--resume-wip` flag adds a contract section "uncommitted
   changes already in this worktree are your earlier work: continue, do not redo, stay in scope". The scope gate
   (`inspectScope` against the dispatch base) is unchanged. Update `agy-transport.md:40-50` (liveness table:
   crash/exit without `worker_done` is `WORKER_DEAD` → redispatch) and `claude-worker-transport.md` ("A correction attempt"
   paragraph gets a "stopped worker" paragraph).
4. **`v4-overnight-chain.mjs`**:
   - `storyLoop` (`:529`): call `classifyStory` before each child; log `RECONCILE` events; pass `resume: true` to the
     prompt for `WIP_IN_SCOPE`/`WORKER_DEAD`. The no-progress marker (`:553`, `:566`) includes `wip.digest`, so changed
     WIP is progress. `WIP_OUT_OF_SCOPE` still parks (`human: true`) with the path list.
   - `withUsageLimit` (`:236-252`): a pause no longer counts against the run deadline: after each sleep,
     `ctx.deadline += pausedMs` (cap `MAX_PAUSE_MS` = 8 h per run). The `wait >= timeLeft` branch (`:241-244`,
     `USAGE_LIMIT_DEADLINE`) becomes: persist `{ resetAt, story, label }` to
     `<git-common-dir>/noteflow-v4-runs/limit-pause.json` and stop with `USAGE_LIMIT_SUSPENDED` (a run stop, not a Story
     park). A later `run --chain` (or reconcile) waits until `resetAt` before the first child and clears the file.
   - Remove the `PINNED_KERNEL_STALE` call (P4 owns that; do not touch here if P4 lands first).
5. **Active-time budget.** `story-registry.mjs:435` `heartbeatStory(root, id, gen, state, {activeMs, slice})` appends
   `{at, slice, ms}` to `record.activity` (keep last 200; `:63-68` validity check must tolerate the new optional field).
   `ms` = `activeMs` when given (the driver passes the measured child duration, capped 4 h), else
   `min(now − heartbeatAt, 15 min)` when the previous state was IMPLEMENTING/WAITING_WORKER/REVIEWING/INTEGRATING;
   BLOCKED/WAITING_HUMAN/PR_OPEN add nothing. CLI (`:549-552`): heartbeat accepts `--slice` and `--active-ms`.
   `v4-story-runner.mjs:627` `autopilotBudgetSnapshot` computes `elapsed_minutes` from `record.activity` for the current
   slice (since the latest extension grant when `sliceTimeWindow` `:147` returns one). **A Story with no `activity` yet
   counts 0, not wall-clock**: this is what lets Story 4.4 resume without an owner extension (§6). `firstSliceCommit`
   (`:580`) stays only for the informational `first_commit`; `BUDGET_TIME` (`:756`) keeps its name, meaning active minutes.
   The driver calls heartbeat with `--active-ms` after every child/review session (`:568`, `:557`, and in
   `withUsageLimit` instead of the `BLOCKED` heartbeats at `:248`, which no longer need to keep the claim alive).
6. `v4-overnight.mjs:417` `runStory` and `:546` `run` (non-chain queue mode) are not changed; P6 removes them.

**Reason codes.** Remove `RULE_DIRTY_FRESH` stop text, `USAGE_LIMIT_DEADLINE` (event; replaced by `USAGE_LIMIT_SUSPENDED`),
`CHILD_ENDED:*` for a usage-limit end. Add `RECONCILE`, `WORKER_DEAD`, `WIP_OUT_OF_SCOPE`. `WORKER_FAILED` keeps meaning
"restarts exhausted".

**Owner-only operations that become Lead/driver-allowed.** Continuing over dirty WIP and redispatching a dead worker
(previously "the owner decides whether to resume or discard").

**Tests.**
- Change: `v4-overnight-chain.test.mjs:300` (usage limit wait), `:316` (backoff), `:327` (reviewer limit), `:338` (limit past
  deadline → now suspend + deadline extension), `:350` (deadline), `:318`-style dirty cases in `v4-overnight.test.mjs:318`
  (legacy path, delete with P6), `v4-child-brief.test.mjs` (rule strings), `story-registry.test.mjs` heartbeat cases,
  `v4-story-runner.autopilot-extend.test.mjs:25,52,126,150` (window now counts active minutes; the `:126`/`:150` tests assert
  `firstSliceCommit`, which stays but no longer drives the budget), `v4-story-runner.autopilot-status.test.mjs` (BUDGET_TIME cases).
- New: `v4-reconcile.test.mjs` (CLEAN, WIP in scope, out of scope, soft-glob path, dead/live worker via a fake exec),
  chain test "WIP in scope is continued, same HEAD, WIP digest changed = progress", "limit pause extends the deadline and
  survives a restart through limit-pause.json", registry test "activity ledger from heartbeat deltas, BLOCKED adds
  nothing, idle gap capped". Run `node .agents/scripts/v4-test-inventory.mjs --write` and commit `v4-test-names.json`.

**Docs/contracts.**
- `AGENTS.md`: no change in P1 (Session cost paragraph unchanged).
- `autopilot.md:7` (`BUDGET_TIME` owner decision text) → "active minutes; the Lead may extend within the ceiling (P2)";
  add a "Resume and reconcile" subsection under "Heartbeat, release and takeover" (`:133`).
- `recovery.md`: new top section "Interrupted work" pointing to `v4-reconcile.mjs`.
- `claude-worker-transport.md`, `agy-transport.md:40-50`, `agy-executor.md:51-59` (stop list: a crash is no longer an owner stop).
- `v4-child-brief.mjs` rule strings (above); `.agents/skills/v4-story-runner/SKILL.md` "Shared bootstrap" (`:16`) gains the
  one-line "after any pause run v4-reconcile first".
- `ARCHITECTURE.md` script table (+ `v4-reconcile.mjs`), `v4-night-chain-design.md` §usage-limit (`withUsageLimit`).

**Risks / hard lines.** WIP never deleted: reconcile only reads, children are told never to discard. One writer: the driver
reconciles before launching, never while a child runs. Review independence untouched. Risk: `WORKER_LIVE` misjudged as
dead → two workers in one worktree. Mitigation: dead only when the Task has no live Dispatch *and* the terminal handle is
gone *and* 15 minutes passed since the last heartbeat message; otherwise keep waiting. Orca unreachable → never redispatch.

**Size.** ~+420 LOC (module 220, registry 60, runner 40, chain 70, brief 30), −60 removed; tests ~+350. Overlaps (same
files) with P2, P4, P5b: `v4-overnight-chain.mjs`, `story-registry.mjs`, `v4-story-runner.mjs`. Serialize.

### P2 — fewer owner round-trips

Goal: under a valid Plan `autopilot` authorization or a covering chain authorization the Lead performs routine recovery.

**Changes.**

1. **Lead rework.** New operation `rework` in `lead-payload.mjs` (`buildLeadPayload` `:223`, CLI `:255`), built from the same
   request the driver already builds: move `buildReworkRequest` (`v4-overnight-chain.mjs:358`) and `buildReworkPlanTemplate`
   (`:129`) into `v4-plan-template.mjs` (it already exports `reworkPlanTemplate`, imported by `owner-payload.mjs`), so the
   driver, `lead-payload.mjs` and `owner-payload.mjs` share one builder (`reworkWith` `:366` calls it). Preconditions the
   builder enforces (refuse with `BLOCKED`): (i) `plan.autopilot.revoked === false` or `storyChainCoverage(...).covered`;
   (ii) `autopilotBudgetSnapshot` shows `rework.remaining > 0` (`max_rework_per_slice` ≤ 3, `v4-story-runner.mjs:124`);
   (iii) findings are non-empty `VALID` findings from an independent review: a `record-review` CHANGES_REQUIRED receipt by
   `ai_reviewer` or `human`, or the Lead's own review of a *worker* slice (never the Lead's review of a Lead-authored slice:
   new reason `REWORK_SELF_REVIEW_FORBIDDEN`); (iv) `reviewPolicy` decision is `REWORK` (`v4-review-policy.mjs`). The kernel keeps
   `REWORK_AUTHORIZATION = 'V4_LITE_REWORK'` (`v4-action-kernel.mjs:716`, `v4-story-runner.mjs:446`) and the fence
   (`FENCED_OPERATIONS` `:93`). `owner-payload.mjs:380-397` `rework` stays for the owner (outside autopilot).
2. **Claim scope derived, not frozen.**
   - `story-scope.mjs:128-145` `checkSlice` drops the `loaded.record.declaredScope` containment test (`SCOPE_UNDECLARED` at
     `:136`): scope comes from the committed Plan (`declaredScope(plan)` `:31`) and is only checked for conflicts with other
     active claims (`scopeConflicts` `:95`).
   - `story-registry.mjs:255` `refreshStoryScope`: new `options.derive` (CLI `refresh-scope --derive`) accepts additions *and*
     removals, requires only a committed, valid Plan and an authorization (autopilot or chain), no maintenance record and no
     owner. Still refuses scope held by another claim (`scopeConflicts` `:310`) and `HOT_PATH_NON_OVERRIDABLE`.
     `SCOPE_REFRESH_NOT_ADDITIVE` (`:294-295`) stays only for the legacy non-derive call. The `scopeRefreshes` entry gets `by`.
   - `v4-overnight-chain.mjs:314-336` `refreshMaintenance` becomes `deriveScope(ctx, story, log)`: one
     `refresh-scope --derive` per child; delete `listMaintenance` (`:299`), `maintenancePaths` (`:305`), `story.maintenanceDone`
     (`:628`, `:836`) and the `ALREADY_APPLIED`/`NO_SCOPE_CHANGE` bookkeeping (about −45 LOC). `v4-plan-maintenance.mjs record`
     still writes the audit record.
   - `claim` (`story-registry.mjs:225-228`) keeps `declaredScope` because *other* claims read it (`story-scope.mjs:106`).
3. **Time extension within a ceiling.** New budget key `max_extension_minutes_per_slice` (0–480, default 0 = none), owner-set
   in the authorization: `v4-story-runner.mjs:111` `autopilotInput` (key allow-list `:117`), `check-story-plan.mjs:122-148`
   `validateAutopilot` (`budgetKeys` `:125`, key count `:128`; optional key), `v4-chain-authorization.mjs:70-76`
   `normalizeChainBudgets`, `v4-chain.mjs:112` defaults, `owner-payload.mjs:38` `DEFAULT_BUDGETS` and the authorize
   builder (`:286`). `v4-story-runner.mjs:129` `extensionInput` adds `EXTENSION_CEILING_EXCEEDED` when the sum of grants for
   the slice exceeds the ceiling. Interactive Lead: new `lead-payload.mjs extend <story> --minutes N` builds the
   `--extend-autopilot` command (as `owner-payload.mjs:288-300` does) and refuses past the ceiling; the owner's
   `owner-payload.mjs extend` stays unbounded. Chain Stories have no Plan `autopilot` block, so the driver records the grant
   as `record.timeExtensions` in the registry (`sliceTimeWindow` `:147` reads Plan or registry) and does so automatically
   when `autopilot-status` returns `BUDGET_TIME` and ceiling remains (`v4-overnight-chain.mjs:563`, before parking).
   Rewrite `ownerAction` (`:203`, the "wait for a kernel extend path" text).
4. **Recording and report.** New `story-registry.mjs record-action <story> --generation g --kind REWORK|SCOPE_DERIVE|EXTEND|RESTART
   --detail <json>` appends to `record.leadActions` (the driver and the new payload builders call it). `renderChainReport`
   (`v4-overnight-chain.mjs:742-786`) gets a "Lead actions" section; `v4-chain.mjs` morning-gate output lists the same.
5. Re-authorize is not needed for any of the above (`validateAutopilot` binds only the Plan at `authorized_head`, `:146-149`).

**Reason codes.** Remove `SCOPE_REFRESH_NOT_ADDITIVE` and `MAINTENANCE_SCOPE_REFRESH_FAILED` from the chain path;
`SCOPE_UNDECLARED` no longer comes from `checkSlice`. Add `REWORK_SELF_REVIEW_FORBIDDEN`, `EXTENSION_CEILING_EXCEEDED`.

**Owner-only operations that become Lead-allowed** (under authorization only): rework (≤ `max_rework_per_slice`), scope refresh,
time extension (≤ ceiling). Headless children stay denied: `overnight-settings.json` and `overnight-settings.test.mjs`
(`:27`, `:35`, `:60`) do not change; the driver performs these, not the child.

**Tests.**
- Change: `owner-payload.test.mjs:164,193` (shared builder), `story-registry.test.mjs:201,225,238` (refresh-scope cases +
  derive), `story-scope.test.mjs` / `story-scope-registry.test.mjs` (`checkSlice` without frozen scope),
  `v4-overnight-chain.test.mjs:408,421,750,761,775` (maintenance refresh → derive), `:68` and `:666` (rework builder moved),
  `check-story-plan.test.mjs` (autopilot validation with the optional key), `v4-chain-authorization.test.mjs`,
  `v4-story-runner.autopilot-extend.test.mjs:69,91`, `lead-payload.test.mjs`.
- New: Lead rework refuses without authorization / past budget / with self-review findings; derive refresh with a removal;
  extension ceiling; driver auto-extension once; `leadActions` rendered in the chain report. Inventory rule applies.

**Docs/contracts.** `autopilot.md:7` (BUDGET_TIME), `:118-128` (owner-only list: remove rework, refresh-scope, extend within
ceiling), `:197` (refresh-scope text), new "Lead recovery actions" subsection; `runner-payloads.md` (+ `lead-payload.mjs
rework|extend`); `AGENTS.md:21` ("`review_slice`, automatic approval … stay disabled outside a chain authorization" stays;
add "Under autopilot or chain authorization the Lead may rework within budget, derive claim scope and extend time within the
owner ceiling, each recorded"); `recovery.md`; `agy-executor.md:53` ("Under explicit maintenance authorization…" → also
under autopilot/chain authorization); `v4-child-brief.mjs` `correctionRule` (`:37`) unchanged; `v4-night-chain-design.md` NC-4;
`.claude/settings.json` needs no change (`owner-payload.mjs` stays denied).

**Risks / hard lines.** Review independence: the `REWORK_SELF_REVIEW_FORBIDDEN` check plus the existing reviewer-shape
validation (`check-artifact-contract.mjs:165-191`) keep it. Bounded loops: budgets are validated at authorization time
(≤ 3 reworks, ≤ 240 min, ceiling ≤ 480) and re-checked in `autopilot-status`. No push/merge touched. Human Gate untouched.
Residual risk: derive-refresh widening a claim into another Story's files → conflict check stays; it refuses.

**Size.** ~+300 LOC, −120; tests ~+250. Overlaps P1/P4/P5b in `v4-overnight-chain.mjs`, `story-registry.mjs`,
`v4-story-runner.mjs`, `owner-payload.mjs`. Serialize after P1.

### P3 — soft scope

Goal: consumer-test files changed outside the slice scope are admitted and recorded; a hard list still blocks.

**Changes.**

1. **New `.agents/config/scope-policy.json`** and **`scope-policy.mjs`** (~90 LOC): `loadScopePolicy(root)`, `matchGlob`
   (supports `**`, `*`, trailing `/`), `classifyPath(path, { sliceScope, sliceFlags }) → IN_SCOPE | SOFT | HARD`.
   Soft globs: `**/*.spec.ts`, `**/__tests__/**`, `tests/**`, `backend/tests/**`. Hard: `backend/database/migrations/`,
   `contracts/`, `.agents/`, `.claude/`, `deploy/`, auth paths (`backend/app/Auth/`, `**/auth/**`, auth middleware), every
   entry of `.agents/config/hot-paths.json` (`story-scope.mjs:heldHotPaths`), and `AUTHORITY_PATHS`
   (`check-story-plan.mjs:153`, `authorityScopePath` `:162`). When the slice's `risk.flags` contain a flagged category
   (`RISK_FLAG_ALIASES` `check-story-plan.mjs:175`: auth, security, migration, destructive, concurrency), soft admission is
   off for that slice. A path matching a hard rule is HARD even if it matches a soft glob.
2. **`check-worker-scope.mjs:77` `inspectScope`**: new `options.soft` (a classify function). In the loop at `:104-109`, an
   unallowed SOFT add or modify goes to `result.admitted` (sorted) instead of `violations`; a SOFT delete stays
   `OUT_OF_SCOPE_DELETE`. `status` stays PASS. CLI passes the policy.
3. **`v4-action-kernel.mjs`**: `compactScopeGate` (`:279-287`) adds `admitted`; `inspectAgyScope` (`:293`) passes `soft`;
   `:478` (`AGY_OWNED_PATH_OUT_OF_SCOPE`) accepts SOFT owned paths; `:618-621` recomputes with the same policy so
   `sameJson(compactScopeGate(current), preview.scope_gate)` stays deterministic. The receipt's `worker.scope_gate.admitted`
   is informational: `validateWorkerReceiptBinding` (`check-artifact-contract.mjs:132`) ignores it, and `allowed` stays the
   declared scope (P0 subset rule).
4. **Lead slices.** `check-story-finalization.mjs:438-448` `inspectWorkingTree`: `unexpected` (→ `UNRELATED_WORKTREE_DRIFT`) skips
   SOFT paths. The implementation commit already contains them, so `expectedPaths` (`:597`) and the final scope digest include
   them.
5. **Verification.** `check-verification.mjs:239-243` and `:334`: SOFT-admitted changed paths are excluded from `unmatchedPaths`
   (no `UNMAPPED_CHANGED_PATH`); `check-slice-verification.mjs:130-132` `CHANGED_PATH_SCOPE_*` compares against scope ∪ admitted.
6. **Plan maintenance for scope only.** `v4-plan-maintenance.mjs:95` `recordPlanMaintenance`: a record whose only changes are
   `paths_added` (no `slices_changed` beyond scope, no executor change, same digest/AC) is a Lead-only action. It must also be
   allowed for a Story with an active Plan `autopilot` block, not only chain-covered Stories (its coverage check uses
   `storyChainCoverage`/`storyChainStart`; accept `plan.autopilot.revoked === false`). With P2's derive refresh no owner step
   remains. Product-intent changes are still refused.
7. `build-worker-contract.mjs` (`:234-252` allowed-paths text): add "test files matching the soft globs outside your scope are
   admitted and recorded; everything else outside scope fails the gate".
8. Chain report decisions (`decisionsFor` `v4-overnight-chain.mjs:679`) list `admitted` per slice from the receipt.

**Reason codes.** `OUT_OF_SCOPE_CHANGE` is no longer emitted for SOFT adds/modifies; `UNMAPPED_CHANGED_PATH`,
`UNRELATED_WORKTREE_DRIFT`, `AGY_OWNED_PATH_OUT_OF_SCOPE` are not emitted for SOFT paths. New: `scope_gate.admitted`.

**Follow-up (Story 4.5 B, 2026-12-19).** `sliceSoft` is false for paths named in `scope.paths` (`classifyPath` returns `IN_SCOPE`), and derived coverage
ties when several recipes cover `tests/e2e/*` (`nearestByDirectory` returns null), so an in-scope new e2e spec stayed `UNMAPPED_CHANGED_PATH`. `check-verification.mjs`
now also treats an in-scope path matching a soft glob as soft (`testPathClassifier`), unless the slice carries a flagged risk (`sliceFlags`, passed by `runVerificationBundle`).

**Tests.**
- Change: `check-worker-scope.test.mjs`, `v4-action-kernel.agy.test.mjs` (scope gate cases), `check-story-finalization.test.mjs`
  (UNRELATED_WORKTREE_DRIFT), `check-verification.test.mjs`, `check-slice-verification.test.mjs`, `v4-plan-maintenance.test.mjs`,
  `build-worker-contract.test.mjs`, `check-artifact-contract.test.mjs` (admitted ignored).
- New: `scope-policy.test.mjs` (glob matching; hard beats soft; flagged slice turns soft off), worker slice admits
  `tests/e2e/quick-note.spec.ts`, rejects `backend/database/migrations/x.php` and `.agents/x`, soft delete rejected,
  additive maintenance for an autopilot Story. Inventory rule applies.

**Docs/contracts.** `v4-artifact-contract.md:36,44` (scope gate, `admitted`), `agy-executor.md:5-25` (bounded delivery:
scope gate text), `autopilot.md` (Plan maintenance paragraph), `AGENTS.md` Risk paragraph unchanged; `ARCHITECTURE.md`
(scope-policy row). Policy file itself documented in `.agents/context/control-plane.md`.

**Risks / hard lines.** The hard list protects migrations/auth/contracts/control plane/deploy; soft admission covers only
test files and is always recorded in the receipt (checks still must really run: verification still runs the recipe checks and
the Plan obligations). Review independence: the reviewer sees admitted paths because they are in `changed_paths`. Risk: a
test file that weakens an assertion slips in unflagged. Mitigation: the reviewer prompt/handoff lists `admitted` paths; AI
reviewer HIGH slices turn soft off through the risk flag rule. Open question Q1 (flag set).

**Size.** ~+200 LOC, −20; tests ~+200. Files: `check-worker-scope.mjs`, `v4-action-kernel.mjs`, `check-story-finalization.mjs`,
`check-verification.mjs`, `check-slice-verification.mjs`, `v4-plan-maintenance.mjs`, `build-worker-contract.mjs`, new files.
No overlap with P1/P2/P4 files except the small `decisionsFor` hunk in `v4-overnight-chain.mjs` (defer it to P2's report work).
Overlaps P5 in `check-verification.mjs`: P3 first.

### P4 — unpin the kernel

**Recommendation: option (a).** See §4 for the comparison. Summary of the design:

**Changes.**

1. `v4-overnight.mjs:80-87`: `node(ctx, cwd, script, args)` runs `<kernelDir>/<script>` by absolute path with cwd = Story
   worktree (what `driverNode` does today for the AI reviewer since PR #42). `kernelDir` = `<ctx.chain.root>/.agents/scripts`
   in chain mode (after the SYNC at `v4-overnight-chain.mjs:841`, so it already contains the newest `develop`), else
   `<ctx.root>/.agents/scripts`. `driverNode` stays as an alias for non-kernel tools. Delete the "driver tools come from the
   driver, kernel from the Story pin" comment (`:76-79`) and `:429` "Driver tool" comment (`v4-overnight-chain.mjs`).
2. Commands printed for the child and the Lead are absolute: `lead-payload.mjs:23` `RUNNER`, `owner-payload.mjs:30-31`
   `RUNNER`/`REGISTRY` become `path.join(path.dirname(fileURLToPath(import.meta.url)), …)`, slash-normalized. The child
   settings are generated per run from `overnight-settings.json`: `v4-overnight.mjs:363` (`--settings`) writes
   `<runDir>/settings.json` replacing `node .agents/scripts/` with `node <kernelDir>/` and **removing** the relative form, so a
   child cannot run the Story's branch copy. `overnight-settings.test.mjs` is rewritten for the template + generated file.
   `.claude/settings.json:6` gets `Bash(node */.agents/scripts/*)` for interactive Leads (wildcard prefix; the `deny` list
   stays: owner-payload etc. are still matched by `*owner-payload.mjs*`).
3. Remove pin enforcement: `owner-payload.mjs:34` `PINNED_PATHS`, `:61-88` `pinStatus`, `:90-95` `CONTROL_PLANE_DRIFT`, and the
   `controlPlaneCommit` plumbing (`:90`, `:106`, `:124`, `claimedContext`). `story-registry.mjs`: `controlPlaneCommit` becomes
   optional informational (`:63` validity, `:225-228` claim keeps writing it as `claimedAtCommit`-style info, no checks);
   delete `POLICY_PATHS` (`:21`), `policyDrift` (`:520-541`) and the `policy-drift` CLI command (`:549`, allowlist line
   `overnight-settings.json:26`). `v4-overnight-chain.mjs:647-656` `warnPinnedKernel` and its call (`:872`) are deleted; the
   `PINNED_KERNEL_STALE` event and its report line go too.
4. `v4-action-kernel.mjs:2112` `EXECUTOR_ROOT` and `finalization-recovery.mjs:10` `EXECUTOR` keep meaning "the kernel that is
   running"; `STALE_MAINTENANCE_EXECUTOR` (`:2116`) now compares against the canonical kernel commit: re-read these two
   recovery paths (they assert `HEAD == executor_commit` and a clean executor tree) and make the check use the kernel dir's
   own git root.
5. Plan compatibility: Plans carry only `schema_version`. Add `PLAN_SCHEMA_UNSUPPORTED` in `check-story-plan.mjs` (kernel
   supports versions 1 and 2 today, see `v4-schema-compatibility.architecture.test.mjs` and `dual-schema.test.mjs`): a Plan
   newer than the kernel stops cleanly instead of being misread. No per-Story kernel digest anywhere.
6. Script path assumptions to verify with a grep before building: `branching.mjs:8` (`DEFAULT_ROOT` = kernel root: fine,
   reads the canonical `branching.json`), `heavy-run.mjs:16` (`ROOT`), `v4-child-stream.mjs:8` (viewer path). Everything else
   resolves the repo from `process.cwd()` (`git rev-parse --show-toplevel`), which is the Story worktree: good.

**Reason codes.** Remove `CONTROL_PLANE_DRIFT`, `PINNED_KERNEL_STALE`, `INFO_DRIFT`/`policy-drift` output. Add
`PLAN_SCHEMA_UNSUPPORTED`.

**Tests.** Change: `owner-payload.test.mjs:211-247` (pin cases → deleted; keep "feature-map commit does not block"),
`:446-460` (the claim-free gate "still detects drift from the control plane commit" → "ignores branch kernel changes"),
`:454`; `v4-overnight-chain.test.mjs:142` (driver vs pin: now every command uses the kernel dir), `:558-587`
(`PINNED_KERNEL_STALE` → delete), `story-registry.test.mjs` (`policy-drift` cases, claim without `controlPlaneCommit`),
`overnight-settings.test.mjs`, `v4-context-invariants.architecture.test.mjs:46` (asserts the AGENTS.md text
"compare against its pinned `controlPlaneCommit` instead"), `lead-payload.test.mjs` / `runner-payloads.test.mjs` (absolute
command strings). New: Story worktree with an old `.agents/scripts` copy runs the canonical kernel (a marker file only in the
canonical copy is executed); child settings contain no relative `.agents/scripts` allow. Inventory rule applies.

**Docs/contracts.** `AGENTS.md:46` → "A Story always runs the canonical integration-branch kernel by absolute path; its
branch copy of `.agents/scripts` never executes. Compare `AGENTS.md`, router and runner skill only to report stale policy";
`autopilot.md:268-275` ("Pinned policy" section → "Canonical kernel"), `:170,180,193` (pinned mentions), `SKILL.md:16`
bootstrap, `ARCHITECTURE.md:57,233,239,309` and the D-log row, `agy-executor.md`/`runner-payloads.md` command spellings,
`v4-night-chain-design.md` (§ pinned kernel), `.agents/context/control-plane.md`.

**Risks / hard lines.** The kernel must read old Plans: guarded by the schema-compat tests plus `PLAN_SCHEMA_UNSUPPORTED`.
A broken kernel on `develop` breaks every Story at once (before, only new Stories). Mitigation: CI full `test:v4` stays
mandatory before the owner merges (P6 only drops the *local* full-suite precondition); a Story's own branch can no longer be
used to smuggle control-plane code (strictly safer: today a drifted copy only fails closed at owner payloads). Agents still
never merge `develop`.

**Size.** ~+60 LOC, −220; tests −150/+60. Overlaps P1/P2 in `v4-overnight-chain.mjs`, `v4-overnight.mjs`, `story-registry.mjs`,
`owner-payload.mjs`, `lead-payload.mjs`. Serialize before P1.

### P5 — artifact diet

**Changes.**

- **P5a — derived coverage and receipt validation (verification side).**
  - `check-verification.mjs:359` `verifyChangedPaths`: a changed path inside any slice scope of the Plan but in no feature map
    is mapped in memory to the nearest recipe by directory (reuse the `commonDirectoryDepth`/`recipeMaps` logic from
    `v4-chain-anchors.mjs:78-148`) and reported as `derived_coverage: [{ path, recipe }]` in the evidence. No file is written.
  - `check-verification.mjs:271` `MISSING_ANCHOR`: an anchor that belongs to the current slice scope and does not exist yet is
    not an error.
  - `v4-separated-plan.mjs:70-132` `validateAttemptMetadata`: for history attempts (`:98`) keep the structural checks
    (`INVALID_ATTEMPT_HISTORY`, ancestry `:89-93`, receipt path/digest shape) but stop calling `validateAttemptRef` →
    `readReceiptForAttempt` (content re-validation, `:50-68`); only the *current* attempt's receipts are fully validated.
    The history receipt bytes stay in git at the attempt's checkpoint, which is the audit trail.
- **P5b — driver side (after P1/P2).**
  - Delete the driver anchoring: `v4-chain-anchors.mjs:117-170` (`anchorPlanPaths`, `commitPlanPathAnchors`, `revertMaps`, about
    −85 LOC; keep `refreshChainAnchors` `:172` and `refreshAnchors` `:42`), `v4-overnight-chain.mjs:604-621` (the anchor block
    in `startStory`) and its `PLAN_PATHS_ANCHORED` event, `v4-overnight.mjs:122-139` `coveredPaths`/`uncoveredSlicePaths` and the
    `RECIPE_COVERAGE_MISSING` refusal (`:186`). Imports at `v4-overnight-chain.mjs:20,24`.
  - Fewer metadata commits: the `chore(chain): anchor Story … new Plan paths` commit disappears; the two-commit durability
    of checkpoint + record stays (hard line: durable evidence).
- **P5c — one receipt per slice (OPTIONAL, decision gate).** Today `attemptReceiptPath` (`check-artifact-contract.mjs:120`)
  writes `<slice>-<kind>-attempt-N.json` for N > 1. Proposal: always write the latest attempt at `<slice>-<kind>.json`
  (overwritten per attempt) and keep only `{attempt_id, checkpoint_commit, receipt digest}` in `attempt_history`. Touches
  `v4-slice-transaction.mjs` (writes, recovery), `v4-action-kernel.mjs` rework, `v4-plan-template.mjs`,
  `v4-overnight-chain.mjs:122` `SLICE_ATTEMPT_KEYS`, `owner-payload.mjs` `reworkPlanTemplate`, the `correctionRule`
  (`v4-child-brief.mjs:37` references the attempt path). **Assessment: moderately risky** (transaction recovery and finalization
  read these paths). Do P5a first; do P5c only if the receipt count is still a pain afterwards (Q5).

**Reason codes.** Remove `RECIPE_COVERAGE_MISSING`, `ATTEMPT_*_MISMATCH` for history receipts, `PLAN_PATHS_ANCHORED`
(event). `MISSING_ANCHOR` narrowed.

**Tests.** Change: `check-verification.test.mjs`, `verification-recipes.test.mjs` (the transient red came from anchor edits on
the maps; add an assertion that no check writes a map), `v4-chain-anchors.test.mjs` (drop the plan-path tests),
`v4-overnight.test.mjs:120` (`RECIPE_COVERAGE_MISSING` refusal → derived), `v4-overnight-chain.test.mjs:649`,
`check-artifact-contract.test.mjs` / `reviewed-slice-drift.test.mjs` / `v4-rework*.test.mjs` (history receipts). New: Plan with a
new path under an existing feature directory verifies with `derived_coverage` and zero file writes; tampered history receipt
bytes no longer invalidate a Plan, a tampered *current* receipt still does. Inventory rule applies.

**Docs/contracts.** `v4-artifact-contract.md` (receipts section), `.agents/context/verification-context.md`,
`verify-slice.md`, `runner-payloads.md`, `v4-night-chain-design.md` (§anchors, token lever 3), `ARCHITECTURE.md`.

**Risks / hard lines.** "Checks must really run": derived coverage only changes *which recipe* a path maps to; recipe checks
and Plan obligations still run and are recorded. History receipts are still committed (no fabricated or deleted evidence); we
only stop re-hashing them on every status call. Risk: a wrongly derived recipe runs weaker checks than a hand-curated map.
Mitigation: derived mapping uses the same directory-depth rule as the anchoring it replaces, reports it in evidence, and the
reviewer handoff lists `derived_coverage`.

**Size.** P5a ~+90/−40 LOC; P5b ~−160; P5c (optional) ±200. Overlaps: P5a with P3 in `check-verification.mjs` (P3 first);
P5b with P1/P2/P4 in `v4-overnight*.mjs`.

### P6 — kernel diet and tiered test gate

**Changes.**

- **P6-rule (do first, doc-only).** `AGENTS.md:13`: replace the sentence "A control-plane change may drive a Story only after the
  full `npm run test:v4` suite passes on its exact commit; focused subsets are not enough." and the following evidence
  sentence with:
  "A control-plane change may drive a Story once the focused tests for the files it touches pass locally; the full
  `npm run test:v4` runs in CI (`gh workflow run ci.yml --ref <branch>`) and must be green before the owner merges. A change
  to receipt/Plan validation, the registry, or the verification gate also needs one local full `npm run test:v4` on the exact
  commit (one green run on the identical tree is enough)." The "Heavy tests" paragraph (`:37`) is unchanged. Check
  `v4-context-invariants.architecture.test.mjs` and `v4-architecture-baseline.test.mjs` for assertions on that text (grep found
  none on the changed sentence). `CLAUDE.md` is untouched.
- **P6a — delete unused code.** Delete: `benchmark-v4.mjs` (45), `benchmark-v4-v2.mjs` (466), `v4-evolution.mjs` (400),
  `v4-experience.mjs` (460), `run-v4-architecture-corpus.mjs` (345), `measure-v4-instruction-context.mjs` (179), their tests
  (`benchmark-v4.test.mjs` 358, `v4-evolution.test.mjs` 191, `v4-experience.test.mjs` 180, `measure-v4-instruction-context.test.mjs`
  135, `run-v4-architecture-corpus.test.mjs` 89), `fixtures/v4-architecture/{corpus.json,instruction-basis.json}`, and the docs
  `v4-benchmark-contract.md`, `v4-evolution-contract.md`, `v4-experience-contract.md`. In `compile-v4-context.mjs`: remove the
  `selectExperience` import and call (`:11`, `:416-436`) and the `experience_advice` projection field (`:357`; check
  `build-worker-contract.mjs` for readers). Nothing on the Story path uses these (importers: only each other, docs and tests).
  Update `v4-test-names.json` via `v4-test-inventory.mjs --write`.
- **P6a2 — shrink observations.** `v4-observations.mjs` (512): keep only what `v4-action-kernel.mjs:14`, `v4-story-runner.mjs:15`,
  `v4-check-executor.mjs:12` and `compile-v4-context.mjs:10` call (`recordActionStarted/Finished`, `recordCheckFinished`,
  `recordStoryCompleted`, `recordStoryReviewSnapshot`, `recordContextDelivered`); delete the query/summary readers that only
  experience/evolution used. Target ~150 LOC. Keep `v4-observation-hooks.test.mjs`; shrink `v4-observations.test.mjs` and
  `v4-observation-contract.md`. Observation writes must never fail an action (verify the wrappers swallow errors).
- **P6b — merges and removals (after P1–P5).**
  - Remove the non-chain queue mode: `v4-overnight.mjs` `prepareStory` (`:180`), `prepare` (`:210`), `runStory` (`:417`),
    `run` (`:546`), `renderReport`/`summary` paths used only there (~−250 LOC); keep the shared helpers the chain imports
    (`node`, `launchChild`, `preflight`, `captureBaseline`, `childPrompt`, …; consider renaming the file `v4-driver.mjs`).
    Needs owner confirmation that queue mode is not used any more (Q2); `overnight-settings.test.mjs`, `v4-overnight.test.mjs`
    shrink.
  - Merge `v4-finalization-contract.mjs` (180) into `finalization-contract.mjs` (164): 8+6 importers (inventory), ~−60 LOC.
  - Merge `v4-child-view.mjs` (81) into `v4-child-stream.mjs` (77); fold `v4-model-tiers.mjs` (21) into `v4-child-brief.mjs`.
  - `v4-chain-anchors.mjs`: P5b already removed ~85 LOC.
  - AGY-only: keep reading `executor: agy` Plans (`SLICE_EXECUTORS` in `v4-worker-executors.mjs`, `check-story-plan.mjs`), delete the
    AGY *launch* guidance: archive `agy-transport.md` (85 lines) and trim `agy-executor.md` to the shared worker contract (rename
    to `worker-executor.md`; update the 5 references: `v4-child-brief.mjs:24,37`, `AGENTS.md:19`, `SKILL.md`, `claude-worker-transport.md`).
    Rename `AgyScopeGateError`/`inspectAgyScope` (`v4-action-kernel.mjs:239,293`) to worker names; keep the emitted reason strings
    `AGY_SCOPE_*` for old receipts (rename only with a compat alias).
  - V3 remnants in code (about 15 mentions each in `v4-action-kernel.mjs`, `check-story-finalization.mjs`,
    `check-slice-verification.mjs`; `V3_KEYS`/`forbidden` `v4-separated-plan.mjs:14,23`, `MIXED_SCHEMA_PLAN` `:193`,
    `pointerIdle` callers): only after the owner confirms no schema-1 Plan and no non-`IDLE` V3 pointer is still needed (Q3).
    `.agents/policies/orchestration-v3.md` (622) and `v3-telemetry.md` (104): archive under `docs/agent-architecture/` once
    `story-registry.mjs` `POLICY_PATHS` is gone (P4); `AGENTS.md:5,25` wording changes with it.
- **P6c — NOT in the approved plan (decision Q4).** The remaining big blocks are the finalization/recovery stack
  (`check-story-finalization` 936, `finalize-story` 525, `finalization-recovery` 394, `check-story-completion` 487,
  `complete-story` 328, `v4-lifecycle-transaction` 217, `v4-metadata-recovery` 160, `reconcile-story-lifecycle` 223 ≈ 3.3K) and
  `v4-slice-transaction` 1,094. They implement the Human Gate and durable-evidence hard lines, so a diet needs its own design.

**LOC estimate (honest).** P6a −1,895 script LOC and −953 test LOC; P6a2 ≈ −350; P6b ≈ −250 (queue) −60 −10 −300 (AGY/V3 branches,
estimate) ≈ −620; plus P4 (−220), P5 (−160), P2 (−120) deletions. Total ≈ −3.4K of 21.9K non-fixture script LOC ≈ **−15%**,
and ≈ −2K test LOC. **The −40% target is not reachable from dead code alone**; it needs P6c. Recommend deciding Q4 after P0–P5
land and the real LOC is measured.

**Reason codes.** None added. Removed with their scripts: everything specific to benchmark/evolution/experience.

**Tests.** Delete the five test files above; update `v4-test-names.json` (`node .agents/scripts/v4-test-inventory.mjs --write`,
inventory rule: any new/renamed/removed top-level V4 test). `v4-test-inventory.test.mjs` and `ci-workflow.architecture.test.mjs`
must stay green. For the AGENTS.md rule: no test asserts the replaced sentence; keep the sentence order for
`v4-context-invariants.architecture.test.mjs:36-46`.

**Docs/contracts.** `AGENTS.md:13`; `ARCHITECTURE.md` (script table, rows for deleted scripts, the D-log); `.agents/docs/*`
contracts removed above; `v4-lite-migration.md`; `.agents/context/control-plane.md`.

**Risks / hard lines.** Deleting a script something still calls: mitigated by the §5 importer table (re-run
`grep -l <name>` before each delete) and CI's full suite. The test-gate relaxation is the only change that lowers a safety
net: it keeps CI's full `test:v4` as a merge gate and still requires one local full run for validation/registry/verification
changes. WIP and evidence untouched.

**Size.** P6-rule ~10 lines. P6a ~−2.8K LOC incl. tests; P6a2 ~−360; P6b ~−620 + doc moves. P6-rule and P6a touch no
file that P1–P5 edit, except `compile-v4-context.mjs` (not edited by others) and `AGENTS.md:13` (P4/P2 edit other lines of
AGENTS.md: trivial rebase). P6b overlaps everything: last.

## 3. Execution order and parallel groups

Overlap map (the files that decide the order): `v4-overnight-chain.mjs` and `v4-overnight.mjs` (P1, P2, P4, P5b, P6b),
`story-registry.mjs` (P1, P2, P4), `v4-story-runner.mjs` (P1, P2), `owner-payload.mjs`/`lead-payload.mjs` (P2, P4),
`check-verification.mjs` (P3, P5a), `AGENTS.md` (P2, P4, P6). Everything else is disjoint.

- **Group 1 (parallel, separate worktrees):** P0 (built, merge first) ‖ P3 (worker scope/kernel/finalization/verification/plan
  maintenance, new `scope-policy.mjs`) ‖ P6-rule + P6a + P6a2 (pure deletions and one AGENTS.md sentence).
  P0 + P3 alone unblock Story 4.4's scope problem (§6).
- **Group 2 (parallel):** P4 (driver/registry/payload builders/AGENTS.md pin text) ‖ P5a (`check-verification.mjs`,
  `v4-separated-plan.mjs`; after P3 merged). No shared files.
- **Group 3 (serial):** P1 (reconcile/resume/active time). Needs P4's `node()` change merged first because both edit
  `v4-overnight.mjs:80-87` and the `storyLoop`.
- **Group 4 (serial):** P2 (Lead recovery actions), then P5b (driver anchoring removal) in the same worktree or right after:
  P2 and P5b both edit `startStory`/`refreshMaintenance` neighbourhood of `v4-overnight-chain.mjs`.
- **Group 5:** P6b (queue-mode removal, merges, AGY/V3 cleanup, doc archive) after everything else; P5c only if Q5 says yes.

Minimum path to unblock Story 4.4: P0 + P3 + P4 + P1 (P2 is nice-to-have; §6 lists what each step replaces). Estimated
parallel waves: G1 → G2 → G3 → G4 → G5.

## 4. P4 recommendation: (a) call the canonical kernel by absolute path

| | (a) absolute canonical kernel, cwd = Story worktree | (b) merge `develop` into the Story branch at each run start |
|---|---|---|
| Story git history | untouched | merge/sync commits land between a slice's `baseline_commit` and `checkpoint_commit`; `git diff baseline..checkpoint` (`check-story-finalization.mjs:597`, `changed_paths_sha256`, `implementation_commit_set_digest`) then includes kernel and unrelated product files, polluting subject digests and scope gates |
| Conflicts | none (never merges) | a Story touching files `develop` also changed can conflict at run start; needs owner |
| Pin check | `pinStatus` simply deleted | `pinStatus` (`owner-payload.mjs:61`) would see the merged `.agents/scripts` as DRIFT, so the pin code must be deleted anyway |
| Rework / mid-slice | safe at any point | a sync during rework attempt 2 (Story 4.4 case) lands inside the new attempt's range |
| Allowlist / commands | needs absolute paths: generated child settings (`v4-overnight.mjs:363`), `RUNNER` constants, `.claude/settings.json` wildcard | unchanged (relative paths keep working) |
| Existing code | already how `driverNode` runs the AI reviewer (`v4-overnight.mjs:84`) and how the chain merges `develop` → `chain` | reuses chain SYNC (`v4-overnight-chain.mjs:841`), but for every Story |
| Failure mode | a broken kernel breaks all Stories at once | a broken kernel breaks only the Stories that synced |

(a) wins on correctness (no evidence-range pollution, nothing to resolve) and on size (it deletes more than it adds). Its only
cost is the absolute-path plumbing, bounded to three places (driver `node()`, payload builders, generated child settings). The
shared hazard (kernel reading old Plans) is covered by the schema-compat guard in P4 item 5.

## 5. P6 inventory: every script in `.agents/scripts` (non-test)

`LOC` from `wc -l` at the base commit. "Callers" = other non-test `.mjs` importers, then `tests:` = test files mentioning the name,
then other references (package.json, workflow, skills/docs/settings). Verdicts: **keep**, **trim** (keep, remove parts named),
**merge** (into the named file), **delete**. Fixtures/helpers support tests only.

| Script | LOC | Callers (src → tests → other) | Verdict |
|---|---:|---|---|
| v4-action-kernel.mjs | 2190 | lead-payload, owner-payload, story-runner, overnight-chain, fixtures → 26 tests → ARCHITECTURE, contracts | trim (AGY/V3 branches, P3/P6b) |
| v4-slice-transaction.mjs | 1094 | action-kernel, metadata-recovery, fixtures → 11 tests | keep (P5c only if approved) |
| v4-story-runner.mjs | 995 | lead/owner-payload, registry, kernel, overnight, ai-reviewer → 19 tests → SKILL, autopilot | trim (budget P1/P2) |
| check-story-finalization.mjs | 936 | completion, recovery, finalize, registry, overnight-chain, runner → 8 tests | keep (P3 hunk) |
| v4-overnight-chain.mjs | 900 | overnight, chain fixture → 6 tests → night-chain-design | keep (P1/P2/P4/P5b rework) |
| v4-overnight.mjs | 631 | ai-reviewer, overnight-chain → 6 tests | trim: remove queue mode `prepare`/`run`/`runStory` (P6b, Q2) |
| story-registry.mjs | 610 | contract builder, integrate, owner-payload, kernel, runner, overnight → 20 tests → settings, autopilot | trim (policyDrift P4; derive P2) |
| finalize-story.mjs | 525 | recovery, runner → 4 tests → finalize-story.md | keep |
| v4-observations.mjs | 512 | compile-context, kernel, check-executor, experience, runner → 4 tests → observation-contract | trim to ~150 (P6a2) |
| compile-v4-context.mjs | 493 | build-worker-contract → 6 tests → skills | trim (drop experience, P6a) |
| check-story-completion.mjs | 487 | complete-story, integrate, owner-payload, registry, runner → 10 tests → ci.yml | keep |
| release.mjs | 482 | worker-executors (reference) → 1 test → ARCHITECTURE | keep (GitFlow tool, not kernel; outside the kernel LOC target) |
| owner-payload.mjs | 478 | lead-payload, plan-template, worker-executors → 3 tests → settings, skills | trim (pin P4; shared rework P2) |
| benchmark-v4-v2.mjs | 466 | benchmark-v4 → 0 tests → benchmark-contract | **delete** (P6a) |
| v4-experience.mjs | 460 | compile-v4-context → 1 test → ARCHITECTURE | **delete** (P6a) |
| check-slice-implementation.mjs | 448 | — (CLI) → 3 tests → skills, settings | keep |
| check-story-plan.mjs | 434 | 29 importers → 34 tests | keep (autopilot key P2, schema P4) |
| v4-chain.mjs | 428 | chain-authorization → 4 tests → settings, autopilot | keep (defaults P2) |
| check-verification.mjs | 427 | kernel, check-executor, benchmark-v2 → 1 test | keep (P3, P5a) |
| prepare-change-evidence.mjs | 402 | kernel, plan-template → 2 tests | keep |
| v4-evolution.mjs | 400 | — → 2 tests → ARCHITECTURE | **delete** (P6a) |
| finalization-recovery.mjs | 394 | — (CLI) → 7 tests → recovery.md | keep |
| v4-check-executor.mjs | 393 | kernel → 3 tests | keep |
| build-worker-contract.mjs | 364 | worker-executors → 2 tests → agy-executor, autopilot | keep (P1 flag, P3 text) |
| check-slice-verification.mjs | 348 | kernel, fixtures → 3 tests | keep (P3) |
| v4-separated-plan.mjs | 345 | check-story-plan, check-slice-verification, compile → 0 direct tests | trim (history receipts P5a; V3 keys Q3) |
| run-v4-architecture-corpus.mjs | 345 | — → 1 test → benchmark-contract | **delete** (P6a) |
| heavy-run.mjs | 336 | check-verification, integrate, check-executor → 2 tests → package.json (`test:v4`), AGENTS.md | keep |
| complete-story.mjs | 328 | runner, fixtures → 5 tests | keep |
| check-story-finalization-fixture.mjs | 316 | — → 3 tests | keep (test support) |
| check-artifact-contract.mjs | 307 | 24 importers → 24 tests | keep (P0, P3) |
| lead-payload.mjs | 291 | ai-reviewer, child-brief, plan-template → 4 tests | keep (+rework/extend P2) |
| v4-verification-fixture.mjs | 290 | — → 14 tests | keep (test support) |
| v4-child-brief.mjs | 289 | overnight, overnight-chain → 2 tests | keep (rules P1; absorbs model-tiers) |
| integrate-story.mjs | 288 | worker-executors → 9 tests → autopilot | keep |
| v4-architecture-fixture.mjs | 286 | registry-test-fixture, corpus runner → 16 tests | keep (used by registry tests) |
| v4-no-review-finalization-fixture.mjs | 275 | — → 4 tests | keep (test support) |
| v4-ai-reviewer.mjs | 270 | lead-payload, overnight-chain → 6 tests | keep |
| completion-fixture.mjs | 264 | other fixtures → 15 tests | keep (test support) |
| v4-plan-template.mjs | 255 | lead/owner-payload, ai-reviewer, overnight-chain → 3 tests | keep (+shared rework builder P2) |
| start-story.mjs | 253 | owner-payload, overnight(-chain), runner → 5 tests → start-story.md | keep |
| finalize-story-fixture.mjs | 252 | — → 7 tests | keep (test support) |
| reconcile-story-lifecycle.mjs | 223 | fixture only → 1 test → settings, reconcile-lifecycle.md | keep, review in Q3 (lifecycle recovery action) |
| v4-lifecycle-transaction.mjs | 217 | complete, finalize, reconcile, registry, runner → 4 tests | keep |
| v4-plan-maintenance.mjs | 211 | registry, overnight-chain → 3 tests | keep (P3 item 6) |
| v4-chain-authorization.mjs | 207 | owner-payload, start-story, registry, kernel, runner, … → 10 tests | keep (budget key P2) |
| v4-chain-anchors.mjs | 198 | overnight-chain → 4 tests | trim −85 (P5b) |
| v4-kernel-fixture.mjs | 191 | — → 5 tests | keep (test support) |
| v4-finalization-contract.mjs | 180 | check-artifact-contract, finalization, kernel, overnight-chain, separated-plan → 5 tests | **merge** into finalization-contract.mjs (P6b) |
| measure-v4-instruction-context.mjs | 179 | — → 1 test → benchmark-contract | **delete** (P6a) |
| story-scope.mjs | 173 | contract builder, check-story-plan, registry, plan-maintenance → 3 tests | keep (`checkSlice` P2) |
| v4-rework-fixture.mjs | 172 | — → 5 tests | keep (test support) |
| v4-overnight-chain.fixture.mjs | 165 | — → 3 tests | keep (test support) |
| check-worker-scope.mjs | 165 | contract builder, check-story-plan, scope, kernel, separated-plan → 2 tests | keep (P3) |
| finalization-contract.mjs | 164 | artifact-contract, completion, finalization, finalize, kernel, overnight-chain, separated-plan → 8 tests | keep (absorbs v4-finalization-contract) |
| v4-metadata-recovery.mjs | 160 | runner → 0 tests → ARCHITECTURE | keep (metadata commit recovery), tests gap noted |
| check-feature-map.mjs | 107 | chain-anchors; used as each recipe's map check → 0 direct tests | keep |
| branching.mjs | 106 | integrate, owner-payload, release, start-story, registry, chain, overnight → 2 tests → ci.yml | keep |
| v4-worker-executors.mjs | 104 | contract builder, artifact-contract, check-story-plan, lead/owner-payload, kernel, runner → 1 test | keep (still reads `agy`) |
| run-worker-check.mjs | 101 | contract builder, worker-executors → 2 tests → claude-worker-transport | keep |
| check-escalation.mjs | 92 | check-story-plan, kernel → 1 test | keep |
| v4-ai-review-history.mjs | 88 | ai-reviewer, overnight-chain → 1 test | keep |
| v4-transaction-fixture.mjs | 82 | — → 4 tests | keep (test support) |
| v4-child-view.mjs | 81 | child-stream → 1 test → night-chain-design | **merge** into v4-child-stream.mjs (P6b) |
| v4-child-stream.mjs | 77 | ai-reviewer, overnight(-chain) → 1 test | keep (absorbs child-view) |
| heavy-container.mjs | 77 | heavy-run → 1 test | keep |
| v4-review-policy.mjs | 71 | owner-payload, kernel → 2 tests | keep |
| check-story-completion-fixture.mjs | 68 | — → 7 tests | keep (test support) |
| v4-story-runner-fixture.mjs | 59 | — → 7 tests | keep (test support) |
| start-story-fixture.mjs | 58 | — → 3 tests | keep (test support) |
| move-worker-contract.mjs | 58 | worker-executors → 2 tests → skills | keep |
| reconcile-story-lifecycle-fixture.mjs | 56 | — → 2 tests | keep with its script |
| benchmark-v4.mjs | 45 | — → 1 test → benchmark-contract | **delete** (P6a) |
| v4-model-tiers.mjs | 21 | ai-reviewer, child-brief, overnight(-chain) → 1 test | **merge** into v4-child-brief.mjs (P6b) |
| integration-test-fixture.mjs | 148 | — → 8 tests | keep (test support; not in the Lead's LOC list) |
| release-test-fixture.mjs | 179 | — → 1 test | keep (test support) |
| registry-test-fixture.mjs | 27 | — → 9 tests | keep (test support) |
| v4-test-helpers.mjs | 21 | fixtures → 33 tests | keep (test support) |
| v4-test-inventory.mjs | 90 | — → 1 test → ARCHITECTURE | keep (inventory rule) |
| v4-test-seed-cache.mjs | 65 | fixtures → 0 tests | keep (test support) |
| **new:** v4-reconcile.mjs | ~220 | driver, Lead | **add** (P1) |
| **new:** scope-policy.mjs | ~90 | scope/kernel/finalization/verification | **add** (P3) |

Net of verdicts: delete 1,895 LOC (six scripts) + 953 test LOC; trim ≈ 1,300; merge ≈ 80; add ≈ 310. See P6 for why this is ≈ −15%.

## 6. Unblocking Story 4.4 after the work lands

Current state (read at base, `story-4-4` worktree): branch `feature/story-4-4` at `efe89c3a` (`chore(story-4.4): prepare B
rework`), worktree `C:/Users/ACER/orca/workspaces/New_Project_My_Note/story-4-4`, clean tree. Plan: `current_slice: B`,
slice B `executor: claude`, `status: pending`, `attempt_history` = attempt 1 (checkpoint `051f7a3b`), `current_attempt` 2,
`next_action: implement_slice B`. The Plan holds both an owner `autopilot` block (authorized 2026-12-15) and chain coverage; the
owner autopilot record wins for budgets (`v4-story-runner.mjs:714-722`). Registry claim generation 1, chain `epic4-pilot`, queue
4.4 then 4.5. B needs `tests/e2e/quick-note.spec.ts` outside its scope because its Note mocks lack `content_version` and
`membership_version`. A previous scope maintenance exists (`story-4-4-plan-maintenance-1.json`, slice A).

Steps once P0–P4 are merged (P1 assumed; notes say what changes if only P0–P3/P4 landed). The owner merges PRs; agents never push or
merge `develop`/`main`/`prod`.

1. **Merge and sync.** Owner merges the P0, P3, P4, P1 PRs into `develop`; confirm CI green on `develop`. Update the
   canonical `develop` checkout (it must be clean and on `develop`: `preflight` `v4-overnight.mjs:405`).
2. **Chain authorization still valid?** Read the chain authorization file on the `chain` branch (`v4-chain-authorization.mjs`
   `loadChainAuthorization`; `v4-chain.mjs` has no status command, its commands are `authorize`, `record-complete`, `promote`,
   `reject`, `revoke`): `runChain` stops with `CHAIN_AUTHORIZATION_EXPIRED` (`v4-overnight-chain.mjs:827`) when `expires_at` has passed. If expired,
   the owner re-runs `v4-chain.mjs authorize --queue <json> [--expires <iso>]` (an owner operation that stays). Nothing else is
   owner-only below.
3. **Do not run any Plan or registry command by hand.** With P4 the run uses the canonical kernel for Story 4.4 even though its
   worktree holds an old `.agents/scripts` copy: no `CONTROL_PLANE_DRIFT`, no `PINNED_KERNEL_STALE`, no restart of the Story.
4. **Scope.** With P3, `tests/e2e/quick-note.spec.ts` matches `tests/**` / `**/*.spec.ts` and is admitted and recorded by the
   worker scope gate: no Plan maintenance, no `refresh-scope`, no rework just for scope. If P3 is *not* merged: the Lead
   runs `node .agents/scripts/v4-plan-maintenance.mjs record` after adding the path to slice B `scope.paths` (valid with P0:
   old gates are subsets); with P2 the driver derives the claim scope itself, without P2 the owner runs
   `refresh-scope --generation 1 --chain-maintenance <record>` (the current chain driver already does this after a child).
   Any mock fix to a non-test path outside B scope (for example a type under `frontend/src/`) still needs the maintenance
   record: add it to B scope in the same maintenance commit.
5. **Budget.** With P1 the slice clock counts active minutes and a Story with no activity ledger counts 0, so
   `autopilot-status` no longer returns `BUDGET_TIME` from the 2026-12-15 first commit. Without P1 the owner extension
   (`owner-payload.mjs extend`) would still be needed.
6. **Resume.** From the canonical checkout: `node .agents/scripts/v4-overnight.mjs run --chain [--deadline <iso>]`
   (default deadline +8 h). The run: SYNC merges `develop` into `chain` (`:841`) → `v4-reconcile` classifies the Story (clean) →
   `autopilot-status` → `implement_slice B` with the correction contract (`--correction-of` attempt 1 report) → worker
   dispatched → scope gate (admits the spec) → verify → AI review → rework (≤ 3, Lead-driven under P2) → finalize →
   `PROVISIONAL_DONE` merge into `chain`, then Story 4.5 from the new chain tip.
7. **Morning.** Read the run report (`report.md` in the run dir; `node .agents/scripts/v4-overnight.mjs summary`). Section "Lead
   actions" lists any rework/scope derive/extension the Lead performed. The owner then does the Human Gate for 4.4 and 4.5
   (`approve-exact-scope`, `complete_story`) and `v4-chain.mjs promote --through 4.5`; no kernel fix or owner scope operation is
   expected.

If step 6 stops anyway, the report names the first reason; the matching phase item above is the place to fix it. Do not
discard `.agent-state/` or the worktree WIP.

## 7. Open questions for the owner

- **Q1 (P3).** Which risk flags turn soft admission off for a slice (assumed: auth, security, migration, destructive,
  concurrency from `RISK_FLAG_ALIASES`)? And the exact auth path globs for the hard list.
- **Q2 (P6b).** Is the non-chain queue mode of `v4-overnight.mjs` (`prepare`, `run` without `--chain`) still used? If not, ~250 LOC
  go.
- **Q3 (P6b).** May V3 remnants go (schema-1 Plans, `V3_KEYS`, `pointerIdle`, `orchestration-v3.md`)? AGENTS.md routing still says
  "a historical V3 run with a non-`IDLE` pointer stops for the owner".
- **Q4 (P6).** P6 as approved gives about −15% kernel LOC, not −40%. Do you want a P6c design for the finalization/recovery stack
  (≈ 3.3K LOC) after P0–P5 land?
- **Q5 (P5c).** One receipt per slice: do it, or stop at P5a (cut history re-validation) and keep per-attempt files?
- **Q6 (P2).** Default for `max_extension_minutes_per_slice` when the owner authorizes: 0 (none) or 120?

## 8. Decisions (Lead, under the owner's full delegation, 2026-12-19)

- **Q1:** yes to the assumed flag set (auth, security, migration, destructive, concurrency). P3 derives the auth globs from
  the real repo layout (grep `backend/app` and `frontend/src` for auth modules and middleware) and lists them in the policy file.
- **Q2:** queue mode is no longer used (only `run --chain` runs since the night chain); remove it in P6b.
- **Q3:** V3 code paths may go in P6b, provided a grep shows no Plan under `_bmad-output/` that a current command still
  validates with schema 1. Keep the `.agent-state/active-run.json` `IDLE` check that the entry docs use.
- **Q4:** yes, write a P6c design after P0–P5 land and the LOC has been measured again.
- **Q5:** stop at P5a; no P5c.
- **Q6:** default `max_extension_minutes_per_slice` = 120.

Integration: every phase branch starts from `arch/v4-loosen` and is merged back into it after Lead review; one local full
`npm run test:v4` on the integrated tree, then one PR `arch/v4-loosen` → `develop` that the owner merges.

# V4 loosening P6c — shrink the finalization/recovery stack

Status: design only, 2026-12-19. No code is changed by this document. Answers Decision Q4 in `v4-loosen-design.md` §8 ("yes, write a P6c
design after P0–P5 land and the LOC has been measured again"). Base: branch `arch/v4-loosen` at `84e47103` (P0–P2, P4, P5b merged).
Line numbers and LOC are read at that commit; re-grep a function name before editing. It assumes P6b has merged
`v4-finalization-contract.mjs` into `finalization-contract.mjs`.

## 0. Summary

The stack that takes a Story from "all slices reviewed" to `done` is 11 files and **4,713 LOC** (`wc -l`), with **1,313 LOC of fixtures** and
about **3,000 LOC of tests** around it. It was built in September–October 2026 around a rule that is now too strict for what
actually happens: *every interruption is replayed through a journal and an owner-authorized, fingerprint-bound recovery script.*
In the repo history that machinery has fired **twice** (Story 1.6: metadata abort on 2026-10-03, finalization recovery on
2026-10-04, `84140b38`), and `reconcile-story-lifecycle.mjs` has never produced a commit (`git log --all --grep 'chore(lifecycle)'` = 0).

Target: **4,713 → about 2,850 LOC (−1,860, −40%)**, fixtures **1,313 → about 800**, tests **about 3,000 → about 1,900**, in six
independently shippable steps. The key move is the one P1 made for worktrees: *derive the state from git and the committed Plan, then
finish or refuse; do not replay a journal.* The hard lines are not weakened; §4 shows where each one is enforced after the change.

## 1. Map of the stack

### 1.1 The state machine it guards

```
 slice reviewed ... in-progress / next_action finalize_story
        │  finalize apply:  Story+Plan+sprint+finalization.json  → ONE commit "docs(story-X): finalize for Human Gate"
        ▼
 review / complete_story    (HUMAN_GATE_PENDING)
        │  approve (owner, approve_exact_scope):  Plan human_approval → ONE commit "record Human approval for completion"
        ▼
 review + approval          (APPROVAL_DURABLE_PENDING_COMPLETION)
        │  complete (owner):  Story+Plan+sprint → ONE commit "complete with Human approval"
        ▼
 done / next_action null    (TERMINAL_HEALTHY)
```

Slices are written by `v4-slice-transaction.mjs` with a **checkpoint commit** (implementation) and a **record commit** (receipts + Plan),
under a lock and a journal. `reconcile-story-lifecycle.mjs` moves the sprint/Plan lifecycle on the edges `backlog → ready-for-dev →
in-progress → review`; it refuses `review → done`.

### 1.2 Files

| File | LOC | Responsibility | Main exports | Callers (src) | Tests (lines) |
|---|---:|---|---|---|---|
| `check-story-finalization.mjs` | 940 | "Is the Story ready to finalize?" Re-validates Story contract, Plan, every slice receipt (implementation, verification, review, history attempts), AC evidence, upstream epic digest, derives the implementation scope and its three digests, checks the working tree, classifies recovery state | `inspectFinalization`, `classifyFinalizationRecovery`, `deriveScope`, `stableDigest`, `pathListDigest` | finalize-story, finalization-recovery, check-story-completion, story-registry, v4-overnight-chain, v4-story-runner, 3 fixtures | 446 + `finalization-plan-state` 264 + no-review e2e 136 |
| `finalize-story.mjs` | 525 | Pure projection of the four finalization files (`projectFinalization`), `prepare` (admission + recovery class + inspect + dirty check + preview), `apply` (prepare twice, compare fingerprints, write 4 files by temp+rename, re-validate Plan, stage, exact-set check, commit) | `applyFinalization`, `prepareFinalization`, `projectFinalization`, `buildFinalizationPreview`, git helpers | v4-story-runner, finalization-recovery, finalize-story-fixture | 586 |
| `finalization-recovery.mjs` | 395 | Adopt an already written, uncommitted four-file candidate: prepare returns a preview bound to HEAD, canonical pointer, executor source digest of every `.agents/scripts/*.mjs`, raw index digest, candidate blob ids; apply runs a journal `LOCKED→STAGING→STAGED→COMMITTING→COMMITTED→COMPLETE` and one commit with fingerprint trailers | `prepareFinalizationRecovery`, `applyFinalizationRecovery` (CLI only) | none in src (CLI documented in `references/recovery.md`) | 274 + 6 `finalize-story.recovery*` files 378 |
| `check-story-completion.mjs` | 487 | Done Gate: re-runs `inspectFinalization` and compares its digests with the receipt; validates `human_approval` field by field; approval commit/review-head ancestry; for a terminal Story clones the repo at the completion commit and re-inspects there | `inspectCompletion`, `approvalRecordForSnapshot`, `explicitApprovalInput`, `doneGateSummaryDigest` | complete-story, integrate-story, owner-payload (CLI), story-registry, v4-story-runner | 321 |
| `complete-story.mjs` | 328 | `approve` (writes `human_approval`, one commit) and `complete` (prepare twice, 3 files review→done, one commit) | `recordHumanApproval`, `applyCompletion`, `prepareCompletion` | v4-story-runner, integration-test-fixture | 147 |
| `v4-lifecycle-transaction.mjs` | 217 | Admission shared by finalize / complete / reconcile (HEAD matches, V3 pointer IDLE, `WRONG_CHECKOUT`), a per-Story `O_EXCL` lock, a journal `ADMITTED→RUNNING→COMPLETE\|RECOVERY_REQUIRED`; the lock is kept on `ERROR`/`RECOVERY_REQUIRED`/`UNCOMMITTED_*` | `lifecycleAdmission`, `runLifecycleTransaction`, `pointerIdle`, `storyCheckoutState` | finalize, complete, reconcile, story-registry, v4-story-runner | none of its own (via the above) |
| `reconcile-story-lifecycle.mjs` | 223 | Hash-guarded edit of sprint-status + Plan `lifecycle_snapshot` along allowed edges; cleans `lifecycle-backlog-conflict` blocker; CLI `check`/`apply` with `--expected-plan-sha256`, `--expected-sprint-sha256` | `inspectLifecycle`, `applyLifecycle` | none in src (CLI; **denied** to the headless child by `overnight-settings.json:65`) | 183 + fixture 56 |
| `v4-metadata-recovery.mjs` | 160 | Retire (archive journal + lock, mark `ABORTED`) a `verify_slice` transaction that died with `SUCCESSOR_PROJECTION_MISMATCH` before writing any metadata | `prepareMetadataAbort`, `applyMetadataAbort` | v4-story-runner (`prepare-recovery-abort`, `abort-unwritten-metadata`) | `v4-verification-flow.retirement.test` only |
| `finalization-contract.mjs` | 164 | Finalization receipt schema, `validateFinalizationReceipt`, completion-block rendering | `validateFinalizationReceipt`, `stableFinalizationDigest`, `finalizationDisposition`, `renderCompletionBlock` | artifact-contract, completion, finalization, finalize, kernel, overnight-chain, separated-plan | 142 |
| `v4-finalization-contract.mjs` | 180 | Review decision, evidence freshness, legacy schema-1 review dialect, canonical applicability (merged into the one above by P6b) | `reviewDecision`, `noReviewFinalReady`, `reviewEvidenceFreshness`, `digestValue`, … | artifact-contract, finalization, kernel, overnight-chain, separated-plan | 102 |
| `v4-slice-transaction.mjs` | 1094 | Slice durability: `runTransaction` (lock, journal `LOCK_ACQUIRED→PREPARED→IMPLEMENTATION_STAGED→CHECKPOINT_COMMITTED→METADATA_*→COMMIT2_ATTEMPTED→COMPLETE`), `runMetadataTransaction` (verify/review: one metadata commit), staged-recovery with sealed journal (`prepare/executeStagedRecoveryTransaction`), inventory and snapshot helpers | `executeSliceTransaction`, `executeMetadataTransaction`, `prepareStagedRecoveryTransaction`, `executeStagedRecoveryTransaction`, snapshot helpers | v4-action-kernel, v4-metadata-recovery, 3 fixtures | 262 + `v4-action-kernel.recovery`/`staged-recovery` 128 |
| **Total** | **4,713** | | | | |

Fixtures: `check-story-finalization-fixture` 316, `finalize-story-fixture` 252, `completion-fixture` 264, `check-story-completion-fixture` 68,
`v4-no-review-finalization-fixture` 275, `reconcile-story-lifecycle-fixture` 56, `v4-transaction-fixture` 82 = **1,313**.

### 1.3 Recovery paths and the real failure each one handles

| # | Path | Where | Failure it was built for | Evidence it was needed |
|---|---|---|---|---|
| R1 | Lifecycle lock + journal kept on `ERROR` / `RECOVERY_REQUIRED` / `UNCOMMITTED_*` | `v4-lifecycle-transaction.mjs:142,156-217` | Crash or failed `git commit` between writing the four/three files and committing them: a second writer must not start | audit H-03 (`5ef7b8b1`, 2026-10-07): "route lifecycle helpers through shared admission transactions". The lock is the *one writer per Story* line |
| R2 | `classifyFinalizationRecovery`, 16 outcomes | `check-story-finalization.mjs:244-329` | Story/Plan/sprint projections disagree after a partial write; tampered receipt; approval present on a different head | Only `HUMAN_GATE_PENDING` and `CLEAN_BASE` are consumed for decisions: `story-registry.mjs:413`, `v4-overnight-chain.mjs:461`, `finalize-story.mjs:353` |
| R3 | Finalization candidate adoption | `finalization-recovery.mjs` (whole file) | `finalize` wrote the four files but `git commit` failed (hook) and the process ended | **Once**: Story 1.6, `84140b38 docs(story-1.6): recover finalization for Human Gate`, built in `70424b93` (2026-10-04) |
| R4 | Metadata abort | `v4-metadata-recovery.mjs` | `verify_slice` metadata template error leaves a lock with no metadata written (plan `2026-10-01-story-1-6-v4-recovery-plan.md`, F1–F4) | **Once**: Story 1.6 slice D, `0221bfc5` (2026-10-03). The cause (template projected the wrong successor) was fixed in the same change: validation now runs before the lock |
| R5 | Staged-checkpoint recovery with sealed journal | `v4-slice-transaction.mjs:609-865` | Implementation staged, checkpoint commit not made | `51ee479f` (2026-10-04, Story 1.6). Today P1 `v4-reconcile.mjs` classifies this worktree as `WIP_IN_SCOPE` (continue from it) |
| R6 | Resume from `RECOVERY_REQUIRED` with `recovery_checkpoint` in the normal transactions | `v4-slice-transaction.mjs:471-600, 877-1085` | Crash between commit 1 and commit 2, or after metadata write | Story 1.6 D (above); kernel tests `v4-action-kernel.recovery.test.mjs` |
| R7 | `inspectTerminalAtCompletion` (shared clone at the completion commit) | `check-story-completion.mjs:268-309` | A Done Story must stay verifiable after an integration merge moved HEAD | `98def535` (2026-10-06), `integrate-story.mjs:91,151` |
| R8 | `reconcile-story-lifecycle` | whole file | Plan/sprint lifecycle drift (`lifecycle-backlog-conflict` blocker); next action `reconcile_lifecycle` | No commit with its subject in any ref (`git log --all --grep 'chore(lifecycle)'`), only fixtures and docs |

Finalize and complete themselves ran 17 and 18 times in history (`--grep 'finalize for Human Gate'`, `'complete with Human approval'`),
every time through the normal path.

## 2. Duplication and over-engineering

**2.1 The same predicate written four times.** "Is this `human_approval` valid for this receipt?" is implemented in
`classifyFinalizationRecovery` (`check-story-finalization.mjs:291-304`), `checkHumanApproval` (`:741-766`), `approvalFieldErrors`
(`check-story-completion.mjs:118-145`) and the Plan validator (`HUMAN_APPROVAL_*` reasons in `check-story-plan.mjs`). They disagree on field
names (`approved_head` vs `approved_commit` vs `approved_review_head`) and on decision strings (`APPROVE` vs `APPROVED`), which is why
`checkHumanApproval` early-returns for any review/done Plan.

**2.2 The same evidence digested many times per command.** One `finalize` apply runs `inspectFinalization` **4 times** (prepare →
`inspectFinalization` + `buildFinalizationPreview`, then the "fresh" prepare does both again), plus `lifecycleAdmission` **4 times**
(`applyFinalization`, `runLifecycleTransaction`, each prepare) and the Runner calls `inspectFinalization` once more before it
(`v4-story-runner.mjs:548`). Each inspection re-reads every receipt, runs `validateStoryPlan`, and runs `git diff` per attempt. `complete` is the
same: `prepareCompletion` ×2, each `inspectCompletion` calls `inspectFinalization` again (`statusAndScope`). The fresh-vs-prepared fingerprint
compare happens *inside the lifecycle lock*, so it only guards against a human editing files mid-command; a HEAD + index-clean check at
write time guards the same thing for one read instead of two.

**2.3 Helpers copied per file.** 45 declarations of `git`, `gitOutput`, `gitPaths`, `safePath`, `planRelative`, `writeTempThenRename`,
`exactStagedPaths`, `atomicJson`, `stableValue`, `stableDigest`, `readLifecycle`, `dirtyPaths` across the 11 files (Grep count). `stableValue`
alone exists in 5 of them plus `digestValue` in the contract file. Rough size: 45 × 6–12 lines ≈ 350 LOC.

**2.4 Receipt fields stored twice.** `receiptFor` (`finalize-story.mjs:237-263`) writes `scope_paths_digest` and `paths_digest`,
`implementation_commit_set_digest` and `commit_set_digest`, `final_scoped_tree_digest` and `scoped_tree_digest`; the validator then checks
the alias equals the original. Nobody reads the aliases (validator tolerates their absence).

**2.5 Recovery that replays a journal when git already says where we are.**
- R3 is 395 LOC, of which ~250 bind the candidate to the *executor's source tree* (hash of every script, committed-vs-working compare), the
  raw index digest, a 6-phase journal and an owner lock. The thing that actually protects evidence is one comparison: the dirty files are
  byte-equal to `projectFinalization(HEAD)`, which is a **pure function** of committed inputs (`finalize-story.mjs:283`). If they are equal,
  nothing needs trusting; if not, nothing is adopted. With P4 the executor is always the canonical kernel, so the executor binding guards a
  case P4 removed.
- R5/R6 keep `resume_phase`, `recovery_state_digest` seals and `STALE_*` checks (≈ 400 LOC in the slice transaction) to resume the exact phase.
  The phases are observable in git: nothing committed, checkpoint commit present (`HEAD^ == expected_head`, subject matches), record
  commit present.
- R4 retires a transaction that never wrote anything. A transaction with no committed and no written effects can be abandoned by the next
  action without a dedicated 160-LOC command.
- R8: 223 LOC of hash-guarded CLI for an edit that is a pure projection of the Plan's `lifecycle_snapshot` onto sprint-status and Story status.

**2.6 Terminal re-verification by clone.** `inspectTerminalAtCompletion` clones the repo to a temp dir and re-runs the whole Done Gate at the completion
commit, then also diffs Story/Plan/receipts from that commit to HEAD. The second check (immutability since completion) already proves the first
re-derivation would give the same answer, because every input of `inspectFinalization` is either one of those files or a git object at a
fixed commit.

**2.7 Four hand-built Story repositories in fixtures.** `check-story-finalization-fixture`, `finalize-story-fixture`, `completion-fixture`,
`v4-no-review-finalization-fixture` each build their own Story 9.1 text, Plan, receipts, epic section and sprint file (`storyText` appears in
two with different fields). `check-story-completion-fixture` is built on `completion-fixture`; `reconcile-story-lifecycle-fixture` is a fifth
unrelated builder.

**2.8 Statuses nobody uses.** `finalize-story.mjs` returns `ready`, `valid`, `status`, `reasons`, `recovery`, `git_failure`; only `status` and
`reasons` are branched on by the Runner. The two `CODES` tables and per-file exit-code maps encode the same 4 outcomes.

## 3. Target design

### 3.1 Principle

Same as P1: **read the state from git and the committed Plan, then do the one deterministic next step or stop with a reason.** A journal is
an audit log (kept under the git common dir, never deleted), not the recovery driver. Every write is a pure projection that can be recomputed
and compared; every commit is for an exact path set.

### 3.2 Modules

| Target module | Replaces | Verbs | Est. LOC |
|---|---|---|---:|
| `story-git.mjs` (new) | 45 helper copies | `git`, `gitOutput`, `gitPaths`, `safePath`, `planRelative`, `writeAtomic`, `commitExact(paths, message)` (stage, exact-set check, commit `--only`), `stableDigest` (single copy), `dirtyPaths` | 140 |
| `story-finalize.mjs` | `check-story-finalization`, `finalize-story`, `finalization-recovery`, finalization half of `v4-lifecycle-transaction` | `check <id> --expected-head`, `apply <id> --expected-head` (also adopts a byte-identical uncommitted candidate, see 3.3), exported `finalizationState(root, id)` | 1,000 |
| `story-complete.mjs` | `check-story-completion`, `complete-story` | `check`, `approve`, `complete`; one `validateApproval` | 520 |
| `story-lifecycle.mjs` | rest of `v4-lifecycle-transaction`, `reconcile-story-lifecycle`, `v4-metadata-recovery` | `withStoryLock`, `admission`, `reconcile <id>` (project Plan lifecycle onto sprint + Story, one commit, never to `done`) | 220 |
| `finalization-contract.mjs` (after P6b) | + `v4-finalization-contract` | receipt schema, review contract, completion block, shared `validateApproval` | 270 |
| `v4-slice-transaction.mjs` | trimmed in place | `executeSliceTransaction`, `executeMetadataTransaction`; staged recovery and sealed journal removed | 700 |
| **Total** | **4,713** | | **2,850** (−1,863, −40%) |

Fixtures: one `story-fixture.mjs` (Story repo builder with options: slices, risk, approval state, finalized, done) replacing the four
Story builders plus the thin `check-story-completion-fixture`; keeps `v4-transaction-fixture` and the lifecycle one is deleted with its
script. ≈ 1,313 → 800. Tests: the recovery suites (`finalize-story.recovery*` 378 + `finalization-recovery.test` 274) become ≈ 200 for the
adopt-or-refuse cases; `reconcile-story-lifecycle*` 183 becomes ≈ 60; completion terminal tests shrink with the clone. ≈ 3,000 → 1,900.

CLI entry points keep their old file names as 5-line shims for one release (`check-story-finalization.mjs check …` still works), since the
Runner, owner payloads, `overnight-settings.json` and `references/*.md` call them by name. The shims go with step 6.

### 3.3 Which recovery paths collapse into "reconcile from git"

One function, `finalizationState(root, id)`, returns `{ state, reasons }` from the Plan, Story, sprint, receipt and `git`, in the style of P1:

| `state` | Meaning | Next step |
|---|---|---|
| `READY_TO_FINALIZE` | in-progress, no candidate (old `CLEAN_BASE`) | `apply` |
| `CANDIDATE_UNCOMMITTED` | dirty files are only the four protected paths | `apply` adopts if byte-equal to `projectFinalization(HEAD)` (R3); else `DIVERGED` |
| `HUMAN_GATE_PENDING` | review, receipt valid, no approval | owner: `approve` |
| `APPROVAL_PENDING_COMPLETION` | approval commit is HEAD or its parent, valid | owner: `complete` |
| `TERMINAL` | done, receipt + approval valid, metadata unchanged since completion | none |
| `DIVERGED` + reason | everything else; the 6 `PARTIAL_*`/`CONFLICTING`/`TAMPERED`/`STALE_APPROVAL`/`ORPHAN` outcomes become reasons | `reconcile` (3.3.1) or stop for a human |

Callers that read a classification today only compare with `HUMAN_GATE_PENDING` (registry, chain), so the enum shrinks without touching them
(the name is kept).

| Old path | Becomes |
|---|---|
| R1 lock + journal keep | `withStoryLock`: `O_EXCL` lock file holding `{pid, host, started_at, action, expected_head}`; released in `finally`; a lock whose pid is dead on this host is reclaimed only after `finalizationState` shows no partial write. The journal stays as an append-only log file for the morning report |
| R2 16 classes | `finalizationState` above (≈ 60 LOC instead of 86 + the extra reasons in `inspectFinalization`) |
| R3 candidate adoption | `apply` on `CANDIDATE_UNCOMMITTED`: compute the projection at HEAD, compare the four files byte for byte (CRLF-normalized, as today), re-run `inspectFinalization`, then `commitExact`. No preview file, fingerprint, executor binding or owner authorization step: nothing is trusted that was not recomputed. ≈ 70 LOC in place of 395 |
| R4 metadata abort | The slice transaction treats a journal at `LOCK_ACQUIRED`/`METADATA_PREPARED` with no commit, no staged path and no metadata file as **abandoned**: archive journal + lock to `retired-<id>` (what `applyMetadataAbort` does), then start the new transaction. Same effect, no owner-only command |
| R5/R6 staged and phase resume | Decide the resume point from git (3.4), not from `resume_phase` and sealed digests |
| R7 terminal clone | Terminal check = `validateApproval` + receipt valid + `git diff --quiet <completion>..HEAD -- <Story, Plan, receipts>` + sprint is `done`. No clone |
| R8 reconcile lifecycle | `story-lifecycle reconcile`: the Plan's `lifecycle_snapshot` is authoritative; rewrite sprint-status and Story `status:` to match, one commit; refuses `review → done`, never writes `human_approval` |

#### 3.3.1 What must not be collapsed

- Anything that writes `human_approval` or moves a Story to `done` stays owner-triggered (`approve`, `complete`). `reconcile` never reaches `done`.
- The slice transaction keeps its two commits, in that order, with exact path sets. Only the *resume* logic changes.
- `inspectFinalization` keeps re-validating every receipt. Fewer calls, not fewer checks.

### 3.4 Slice-transaction resume from git

For a journal found in a non-terminal phase, with `E = journal.expected_head` and `H = HEAD`:

1. `H == E`, index clean, no metadata file for this slice → nothing happened. Archive the journal, redo.
2. `H == E`, implementation paths staged → continue to `commitExact(checkpoint)` after the exact-set check (this is R5 today; `v4-reconcile` already reports it as `WIP_IN_SCOPE`).
3. `H^ == E` and `H`'s trailer/subject names the transaction (checkpoint commit exists) → write metadata, commit 2.
4. `H^^ == E` or the record commit's trailer matches → already done; mark `COMPLETE`.
5. Anything else → `RECOVERY_REQUIRED` with the observed facts; WIP is never deleted.

Today the checkpoint commit has no trailer. Step 5 of the migration adds `V4-Transaction: <id>` to both commit messages (additive).

## 4. Migration plan

Each step is its own `arch/*` branch from `arch/v4-loosen`, ships green, and can be stopped after. Order is by risk, lowest first. A Sonnet
worker builds each step, an Opus session reviews, the Lead runs `test:v4` once on the tree. New/renamed/removed top-level tests need
`node .agents/scripts/v4-test-inventory.mjs --write` in the same change, and `ARCHITECTURE.md` rows for the stack (§ "Scripts" table and
"Last verified") are updated with each step.

| Step | Change | Files | Tests | Est. LOC delta | Risk and how the hard lines hold |
|---|---|---|---|---:|---|
| **1. Shared helpers and one digest** | Add `story-git.mjs`; replace the 45 copies; one `stableDigest`; stop writing receipt alias fields; drop `ready`/`valid` duplication in results | the 11 files + `story-git.mjs` | no new tests; existing suite is the guard; add one for `commitExact` (exact-set mismatch refuses) | −220 | Mechanical. Receipts already committed keep validating (aliases optional). *Checks really run, durable evidence*: unchanged logic |
| **2. One approval validator** | `validateApproval(approval, receipt, plan, headFacts)` in `finalization-contract.mjs`; replace the four copies; align field names (`approved_commit`/`approved_review_head`) | contract, completion, finalization, `check-story-plan.mjs` (only the approval reasons) | `check-story-completion.*`, `finalization-contract.test`, `finalization-plan-state.test`: keep every reason code asserted today | −220 | Medium: the four copies disagree today (§2.1). First write a table test that records each copy's verdict on the same 20 approval variants, make the new function pass all that were *rejections*, and review each variant that one copy accepted and another rejected. *Human Gate*: no approval previously rejected becomes accepted |
| **3. Inspect once per command** | Remove the "fresh prepare" re-compare in `applyFinalizationMutation`/`applyCompletionMutation`; `buildFinalizationPreview` takes the helper result; admission once; replace the terminal clone with the git-diff immutability check | finalize-story, complete-story, completion, lifecycle tx | `finalize-story.test`, `complete-story.test`, `check-story-completion.terminal*`; add: HEAD moves between check and write → `STALE`; Story file edited mid-command → write refuses | −200 | Medium. Under the lock the re-compare guards only external edits, so keep a single `HEAD == expected && index clean && protected paths unchanged since read` check immediately before write. *One writer*: lock unchanged. *Checks must run*: `validateStoryPlan` post-write stays. For the terminal check the removed re-derivation is covered by "inputs byte-identical since the completion commit" (see §6 Q2) |
| **4. Candidate adoption replaces `finalization-recovery`** | `apply` adopts a byte-equal uncommitted candidate; delete `finalization-recovery.mjs`, its CLI docs in `references/recovery.md`, 6 recovery test files, `finalize-story-fixture` journal helpers | finalize-story (→ story-finalize), delete finalization-recovery, recovery.md, SKILL.md | new: candidate equal → one commit with the same four paths; one byte differs → `DIVERGED`, nothing written; extra dirty path → refuse; CRLF candidate (existing `candidate(f, crlf)` helper) → adopted | −400 code, −450 tests | Medium. *Never lose or fabricate evidence*: a candidate is committed only if it equals a value recomputed from committed inputs; anything else is left on disk untouched. *Review independence / Human Gate*: the candidate never contains `human_approval` (`validateFinalizationReceipt` rejects it, `HUMAN_APPROVAL_FORBIDDEN`). The old `maintenance_authorization: V4_LITE_FINALIZATION_RECOVERY` and Human authorization step go away because nothing unverified is accepted; see Q1 |
| **5. Lifecycle module and reconcile by projection** | Merge lock/admission + `reconcile`; delete `reconcile-story-lifecycle.mjs` and its fixture; keep the shims so the deny rules at `overnight-settings.json:61,65` still match until 4.2 is done; add `V4-Transaction` trailer to slice commits; resume from git (3.4); delete `v4-metadata-recovery.mjs`, staged-recovery, `resume_phase` seals | lifecycle-transaction, reconcile (→ story-lifecycle), metadata-recovery (deleted), slice-transaction, v4-action-kernel (drop two operations), v4-story-runner (`explicitKernelOperation` list), recovery.md, SKILL.md | slice transaction suites rewritten around the five cases in 3.4 (crash injected at each phase with the existing `fail_at` hook); `v4-action-kernel.recovery`, `staged-recovery`, `v4-verification-flow.retirement` re-pointed; reconcile tests reduced to "projection, refuses done, idempotent" | −760 code, −350 tests | **Highest.** This is the two-commit durability line. Ship only after step 1–4 are on `arch/v4-loosen`. Each crash point from the current journal phases gets a test, and the test asserts git state after the retry (checkpoint + record commits present once, receipts committed, no duplicate commit). Old journals on disk (`recovery_state_digest`) are read-only: a Story caught mid-recovery under the old code must be finished before this step lands (check `.git/noteflow-v4-transactions` is empty in every live Story worktree) |
| **6. Fixtures, shims, docs** | One `story-fixture.mjs`; remove CLI shims; update ARCHITECTURE.md scripts table, `references/recovery.md`, `actions/finalize-story.md`, `complete-story.md`, `overnight-settings.json` rules (see 4.2) | fixtures and tests that import them; docs; `.agents/config/overnight-settings.json` | inventory `--write` | −500 fixtures/tests, −60 shims | Low. Fixture merge is test-only; do last so each earlier step lands against the old fixtures |

Totals: code −220 −220 −200 −400 −760 −60 = −1,860, fixtures −510, tests −1,100 (estimates, to be re-measured when each step lands). Step 2 includes about −70 from trimming the merged contract file (aliases, one digest, one set of path helpers); step 4 includes collapsing the 16-outcome classifier into `finalizationState` (about −75).

### 4.1 How each hard line is enforced afterwards

| Hard line | Enforced by |
|---|---|
| Human Gate on the exact scope | `approve` requires `{action: 'approve_exact_scope', disclosures_acknowledged: true}` (`explicitApprovalInput`, kept); `validateApproval` binds story, receipt, scope-paths, commit-set and scoped-tree digests; `complete` requires a durable approval commit and moves review→done only through `story-complete`; `reconcile` and adoption refuse any `human_approval`; the deny rules that keep `complete-story.mjs`, `complete_story`, `--approve-exact-scope` and `reconcile-story-lifecycle.mjs` away from the headless child (`overnight-settings.json:55-65`) are re-pointed at the new names in the same step as each rename (4.2) |
| Durable evidence, two commits, receipts committed | Slice: checkpoint then record commit via `commitExact`; resume only from git facts (3.4); finalize: receipts already committed by slices, `finalization.json` committed in the same commit as Plan/Story/sprint |
| Checks must really run | `inspectFinalization` still re-validates every receipt, review freshness, AC coverage and scope drift; `validateStoryPlan` runs after each write; nothing adopts evidence without recomputing it. Step 3 removes repeats, not the one run that counts |
| Review independence | Untouched: `reviewDecision`, `noReviewFinalReady`, `reviewEvidenceFreshness` move to the merged contract file unchanged; `inspectFinalization` still blocks `SLICE_NOT_REVIEWED` |
| One writer per Story | `withStoryLock` (O_EXCL, per Story and worktree) around finalize, complete, reconcile; `WRONG_CHECKOUT` kept in `admission`; slice lock unchanged |
| Crash recovery never loses or fabricates | Journals are never deleted or rewritten, only archived; WIP files are never removed; every adopt/continue step compares to a recomputed value and refuses on any difference |

### 4.2 Trap: renames bypass deny rules

The child allowlist works by file name: `finalize-story.mjs finalize *` is **allowed** (`overnight-settings.json:18`) while `*complete-story.mjs*`,
`*complete_story*`, `*--approve-exact-scope*` and `*reconcile-story-lifecycle.mjs*` are **denied** (lines 55-65), and
`overnight-settings.test.mjs:27-60` asserts the denies. Renaming to `story-complete.mjs` or `story-lifecycle.mjs` while the old pattern stays
would silently hand the Human Gate to the child. Rules: (a) a step that renames or merges a script adds the new name to the deny list **before**
the old name is removed (shims keep the old names matching until step 6); (b) `overnight-settings.test.mjs` gains one assertion per new deny
name and one that the allow list contains only `story-finalize.mjs` `check`/`apply`; (c) `story-complete.mjs` and `story-lifecycle.mjs` are
denied as whole files, not per verb, so a later verb cannot widen access.

## 5. What this does not do

- It does not touch `v4-action-kernel.mjs` beyond removing the two metadata-abort operations (P6b/P5 own the rest).
- It does not change `check-story-plan.mjs`, `check-artifact-contract.mjs` or the receipt formats on disk (only drops two optional alias keys on new receipts).
- It keeps the legacy schema-1 review dialect (`LEGACY_REVIEW_RECEIPT_CUTOFF`) in the merged contract; whether Stories 1.5/1.6 evidence still needs it depends on `integrate-story` re-checking old Stories, which is out of scope here.

## 6. Open questions for the owner

- **Q1. Drop the owner-authorization step for finalization recovery?** Today a stuck uncommitted finalization needs `maintenance_authorization`
  plus explicit Human authorization (`references/recovery.md`). The design replaces it with "adopt only if byte-identical to the recomputed
  projection", which never writes evidence a human has not seen already (the Human Gate comes after). *Recommended: yes.* If you want to keep a
  human in the loop, keep only a `--confirm` flag on `apply`, not a second script.
- **Q2. Terminal Done check without the clone re-derivation?** Step 3 replaces re-running the Done Gate at the completion commit with
  "approval valid + Story, Plan and receipts byte-identical since that commit". *Recommended: yes*; it is equivalent for every input the
  Gate reads and removes about 80 LOC and a temp clone per integrate. Say no and step 3 keeps `inspectTerminalAtCompletion` (cost: about 90 LOC of the saving).
- **Q3. Ship step 5 (slice-transaction resume from git)?** It is 40% of the saving and the only step that touches commit durability.
  *Recommended: yes, but last, and only with the crash-at-every-phase tests; steps 1–4 and 6 are worth about −1,100 LOC without it.* The
  fallback is to keep the slice transaction as is and delete only `v4-metadata-recovery.mjs` (R4, −160).

### 6.1 Owner decisions (2026-12-20)

- **Q1: yes.** Step 4 drops the owner-authorization step; `apply` adopts only a byte-identical candidate. No `--confirm` flag.
- **Q2: yes.** Step 3 replaces the terminal clone with the immutability check.
- **Q3: no.** The slice transaction keeps its resume logic (`resume_phase`, sealed journal, staged recovery) and gets no
  `V4-Transaction` trailer. Step 5 shrinks to the lifecycle module, reconcile by projection, and deleting `v4-metadata-recovery.mjs`
  (abandoned unwritten metadata transactions are retired by the next action, as R4 in §3.3; owner confirmed this replacement). Expected saving falls from about −1,860
  to about −1,100 to −1,300 code LOC; re-measured after each step.
- Measured again on `develop` `8205590d`: the stack is 4,703 LOC. Steps ship one pull request each into `develop`.

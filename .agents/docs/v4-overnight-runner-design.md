# V4 overnight queue runner (MVP): design proposal

## Status

**Queue mode (`prepare` and plain `run`) was removed in loosening P6b (2026-12-19); only `run --chain` runs now (`v4-night-chain-design.md`). The text below is history.**

**BUILT; M3 pilot done (Story 4.1, integrated in `b3d6d8b`, 2026-11-14).** The
owner decided on this MVP on 2026-11-08; M0–M2b were built the same day (§9) and
the pilot retrospective is §10. M4 is open; Story 4.2 data is §11. This record is
a design rationale. It is not loaded by the router or by any Runner action, and
it grants no authority. Building it goes through the V4 Lite migration lane, and
each step needs the full `npm run test:v4` suite on its exact commit.

The owner chose this MVP after three review rounds of a fully-automatic lane
kept finding new safety gaps (each round found 4–6 HIGH defects). That design
is kept as `v4-auto-lane-stage2-deferred.md` and is revisited only with real
MVP run data.

**Review stop rule.** This design gets at most one review round. Only HIGH
findings that block building it are fixed. Everything else goes to §8 Risks.

## Objective

Run an owner-approved queue of Stories unattended overnight. Each Story
advances until its **next human stop**. In the morning there is one report that
lists, for every Story, how far it got and the exact owner action needed.

What does not change:

- policy and authority;
- the Human Gate, owner review and `complete_story`;
- integration.

The runner only replaces the owner typing "continue" between autopilot steps.

## Scope

| In | Out (deferred to stage 2) |
|---|---|
| A queue of Stories prepared while the owner is present | Automatic approval, owner proxy, `auto` branch, overlay |
| A driver loop: one fresh headless Lead session per action | Reviewer subagent, decision tiers 1–3 |
| Child-session permissions and a night-time tripwire | Any change to review policy, Human Gate or completion |
| A morning report | Automatic integration into any branch |
| One small kernel helper (K7) | Other kernel changes |

Story worktrees are created from `develop` (`.agents/config/branching.json`). Each Story already
lives on its own branch, so `develop` is untouched until the owner runs the
existing `integrate-story` command. A separate automation branch adds nothing
while gates stay manual.

## 1. Flow

```text
evening, owner present
  node .agents/scripts/v4-overnight.mjs prepare --queue <queue.json>
    per Story: validate Plan → worktree from develop → registry claim (driver session)
               → start_story → print the exact --authorize-autopilot command
    owner runs each printed authorize command (owner operation stays owner-typed)
    claim refusals (scope overlap, RESOURCE_CONFLICT) → Story left out, listed

night, unattended
  node .agents/scripts/v4-overnight.mjs run --deadline <time>
    preflight: pointer IDLE · canonical checkout clean on develop (fails with CANONICAL_NOT_ON_INTEGRATION) · test:v4 on HEAD
               · Docker/test DB ready · AGY smoke · record night baseline (§3)
    for each prepared Story (sequential):
      loop:
        autopilot-status
        CONTINUE → spawn `claude -p` child in the Story worktree for exactly one
                   action, with lane settings (§2) and the claim generation
                   → after it exits: heartbeat · baseline check (§3)
        STOP     → record reason + owner decision needed → next Story
      stop at the deadline: let the running child finish, then stop
    write report (§4) · never run owner operations · never integrate · never push

morning, owner
  read report → existing flow: review / record-owner-review / approve /
  complete_story / integrate-story → next evening: run again
```

- **Fresh session per action.** Each child re-reads the Plan, Git and receipts
  (V4 Auto rule: chat memory is never evidence), so a crash costs only the
  action in progress.
- **Claim and generation.** The driver holds the claim under its own session id,
  and children reuse that generation.
- **Heartbeat.** The driver sends the registry heartbeat itself.

## 2. Child-session permissions

Children run headless with
`claude -p --settings <absolute path>/.agents/config/overnight-settings.json`,
using an explicit allowlist. They never run with
`--dangerously-skip-permissions`. In `claude -p`, an unlisted tool is denied
rather than prompted, so a gap fails safe and shows up in the report as a STOP.

- **Allow:**
  - the existing V4 allowlist entries;
  - the declared verification commands of the prepared Stories;
  - read-only git;
  - Edit and Write inside the Story worktree.
- **Deny.** Deny takes precedence over allow, so these rules also neutralize the
  broad `Bash(node .agents/scripts/*)` from the project settings.
  - Owner operations: `--approve-exact-scope`, `record-owner-review`,
    `--authorize-autopilot` / `--revoke-autopilot` / `--extend-autopilot`, `complete_story`,
    `claim --takeover`, `refresh-scope`, `integrate-story`, `story-registry release`.
  - Git commands: `git push`, `reset`, `clean`, `stash`, `rebase`, `update-ref`,
    branch deletion, and checkout or switch of `develop`.
  - Edit/Write to `.claude/**`, `.agents/**`, `AGENTS.md`, `<git-common-dir>/**`,
    and the Story's Plan, receipts and `sprint-status.yaml`. Kernel scripts write
    those through node from payloads, not through Edit.
  - Reading `.env*` and credential stores; network installs; `node -e`.
- **K7, the only kernel addition.** `move-worker-contract.mjs` replaces the
  `node -e` contract move in `agy-executor.md` step 6, so AGY slices work
  without allowing arbitrary `node -e`. It is useful on `main` too.

There is no separate guard hook in the MVP. The deny rules plus the night
baseline (§3) are the controls.

**Launch flags (M1, verified on Claude Code 2.1.319):**

```text
claude -p --restricted --tools "Bash,Read,Edit,Write,Glob,Grep"
  --settings <absolute>/.agents/config/overnight-settings.json
  --strict-mcp-config --permission-prompts none [--allowedTools <Story check commands>]
```

What these flags do:

- **`--restricted`** ignores user, project and local settings files, so the
  project `Bash(node .agents/scripts/*)` never loads. It confines file tools to
  the working directory and refuses `bypassPermissions`.
- **`--permission-prompts none`** denies anything that would prompt.
- **`--allowedTools`** lets the driver add each Story's declared verification
  commands for the run.

**Probe evidence (2026-11-08, headless haiku child in the canonical checkout):**

| Outcome | Commands and tools |
|---|---|
| Allowed | `git status --short`; `git log … && echo ok`; `scripts/local.ps1 test …`; Write to `frontend/src/…` |
| Denied | the Runner with `--approve-exact-scope`; `git status && git push` (compound); `node -e`; `local.ps1 -Command`; unlisted `node <script>`; `npm run build`; `rm`; `touch`; `cat backend/.env`; Read of `backend/.env`; Write to `.agents/`, `_bmad-output/` and outside the worktree |

Claude Code also auto-allows harmless read-only built-ins such as `echo`, even
though they are not on the allowlist. This is accepted, because they cannot
write or execute code.

Verification checks run inside the Runner's own node process, so they do not
need Bash rules. Only the commands the Lead reruns itself for AGY slices do.

## 3. Night baseline (tripwire)

The owner is absent during a run. Some state therefore must not change at all,
and any change is a forgery or an escape. The driver records this state in
preflight and checks it after every child action. **Any difference stops the
whole run**, and the report says what changed.

| Watched | Rule |
|---|---|
| `refs/heads/develop` and canonical checkout status | Unchanged (fails with `INTEGRATION_BRANCH`). Nobody integrates at night. |
| **Human evidence** in every prepared Story's Plan and receipts | No new `human` review, no `human_approval`, no exact-scope approval, no autopilot authorization or revocation. No human is present, so any such record created overnight is forged. |
| Registry records of prepared Stories | Generation and lane holder unchanged; only heartbeats and state move. |
| `overnight-settings.json`, project `.claude/settings*.json` in each Story worktree, `<git-common-dir>/hooks/**` and `config` | Hashes unchanged. |

**AGY** still runs under Orca with `--dangerously-skip-permissions`, outside the
child permission rules. The human-evidence rule turns its worst abuse, forging
an approval, into a detected stop. The scope gate still catches out-of-scope
writes. This weak point is reduced, not removed (`ARCHITECTURE.md` §7).

## 4. Report

The driver writes `.agent-state/overnight/<run-id>/report.md`, plus
`report.json` for tooling. Both are gitignored.

```markdown
# Overnight run <date> — N Stories: progress summary
## Needs you   per Story: stop reason (autopilot-status / step outcome), exact owner
               command or decision, evidence (commits, check logs), what it unblocks
## Run stopped (if any)   baseline violation or preflight failure, with the diff
## Stats   per Story: actions run, slices checkpointed / verified, rework rounds, minutes
```

Stop reasons come straight from the kernel: `HUMAN_REVIEW_REQUIRED`,
`HUMAN_REQUIRED`, `STOP HUMAN_GATE`, budget exhaustion, check failures,
`WORKER_FAILED`, `NEEDS_HUMAN`. The driver does not reinterpret or tier them.
The "exact owner command" comes from `autopilot-status`'s reported decision.

## 5. Queue

```json
{ "schemaVersion": 1,
  "stories": [ { "id": "2.4",
                 "budgets": { "max_rework_per_slice": 2, "max_minutes_per_slice": 90 },
                 "checks": ["npm run type-check"] } ] }
```

**Queue file.** It lives in the owner's gitignored
`.agent-state/overnight/queue.json`.

- `budgets` go verbatim into the printed `--authorize-autopilot` payload.
- `checks` are extra Bash rules, passed to the children as `--allowedTools`.

There is no separate Plan digest. The owner's own `--authorize-autopilot`
already binds the Plan, and the registry enforces independence through
scope-overlap and resource refusals at claim.

**`prepare` steps (as built in M2).** For each queued Story, in order:

1. Refuse a missing Plan, uncovered slice paths, or an existing Story worktree.
2. Create the worktree with `orca worktree create --base-branch develop --setup skip`.
3. Claim the Story under one driver session.
4. Run `start-story check`, then `start-story apply`.
5. Run `npm ci` for `frontend/` or `tests/e2e/` when the slices touch them.
6. Print the authorize command.

Prepared Stories are **merged** into `.agent-state/overnight/state.json`. A
Story prepared on an earlier night keeps its claim and is resumed. `run` drops
a Story whose registry claim is gone (integrated or aborted) and reports it as
`RELEASED`.

**Child result.** The child's `OVERNIGHT_RESULT` line is untrusted. It is used
only to *stop* a Story (for example `HUMAN_REVIEW_REQUIRED`, an in-step outcome
the kernel does not persist), never to continue or approve. A repeated
HEAD + `next_action` without progress stops the Story as `NO_PROGRESS`.

## 6. Expected throughput

The MVP keeps every existing human stop, so how far a Story gets depends on its
slice mix:

| Slice | Overnight outcome |
|---|---|
| LOW | Runs through |
| MEDIUM, AGY executor | Runs through (`INDEPENDENT_LEAD_REVIEW`) |
| MEDIUM, Lead executor | Stops for owner review (`SAME_LEAD_REVIEW`) |
| HIGH | Stops at every slice review |
| Story end | Stops at `complete_story` (Human Gate) |

The best queue candidates are Stories whose slices are LOW or AGY-executed.
Measuring where real runs stop is the input to the stage 2 decision.

## 7. Prerequisites and open items

1. **Backend recipe.** Story 2.2 is blocked by `VERIFICATION_NOT_APPROVABLE`,
   because canonical verification is `INCOMPLETE` without a backend recipe.
   Any backend Story hits the same stop. Land the recipe on `main` first.
2. **Shared test-DB lock.** Claim reserves `backend-test-db` / `e2e-db` until
   release, and a Story waiting at a human stop keeps holding it. As things
   stand, only one backend Story can be prepared per night. Story 1-7
   (per-worktree test runtime) is done, and `agy-executor.md` keeps the locks
   only "for any resource that remains shared". Check whether
   `backend-test-db` is still shared; if not, retire it as a separate, small
   `main` change.
3. **UNVERIFIED CLI behaviour, pinned in M1:**
   - how `claude -p --settings` merges with user and project settings;
   - that deny-rule patterns match the Runner argv forms used by children.
4. Where `prepare` creates worktrees: plain `git worktree add`, or Orca, so the
   owner sees them on the phone.

### M0 decisions (owner, 2026-11-08)

| # | Decision |
|---|---|
| M0-1 | Backend recipes are written **on demand, at Story planning time on `main`, before `start_story`**, following the Story 1.7 precedent (`3721785`). The planning commit adds the feature map, the verification recipe and stub files for new paths. The kernel reads recipes from the Story's own checkout (`check-verification.mjs` `loadRecipe`), and a started Story keeps its pinned policy, so a recipe added later never reaches it. `prepare` refuses a Story whose slice scope paths are not covered by a recipe. The first backend recipe is written for the next backend Story queued. Checks: focused `scripts/local.ps1 test` filters, `pint` and `phpstan`. |
| M0-1b | Story 2.2 does not get a recipe. The owner revokes its autopilot (permanent for that Story) and finishes it through the manual owner-review flow. |
| M0-2 | Run a concurrency smoke test: two linked worktrees running backend tests at the same time. If it passes, stop inferring `backend-test-db` at claim for linked worktrees, as a separate small `main` change. `e2e-db` stays, because concurrent E2E is not proven. |
| M0-3 | `prepare` creates Story worktrees through **Orca**, so the owner can see them and their Lead/AGY terminals from the phone. |

## 8. Risks

- **Same OS account.** The deny rules and night baseline detect abuse after at
  most one action; they do not prevent it.
- **AGY outside the permission rules.** It is contained by the scope gate and
  the human-evidence tripwire.
- **Low throughput on HIGH Stories.** This is accepted. It is the price of
  keeping the gates, and the data decides stage 2.

## 9. Build steps

| Step | Content | Gate |
|---|---|---|
| M0 | (a) Owner revokes Story 2.2 autopilot; (b) concurrent backend-test smoke, then retire `backend-test-db` for linked worktrees if it passes | Owner; smoke evidence; `test:v4` |
| M2 add | `prepare` recipe-coverage refusal (M0-1) | Test: uncovered slice path refuses the Story |
| M1 | K7 `move-worker-contract.mjs` + `agy-executor.md` step 6; `overnight-settings.json`; deny-rule tests | `test:v4`; each deny blocks; AGY delivery and Story commands pass |
| M2 | `v4-overnight.mjs prepare` / `run`: preflight, loop, heartbeat, baseline, report | `test:v4`; tests: STOP routing, deadline, every baseline violation stops the run, never calls owner operations. **Built 2026-11-08**, tests fake every external command. The `prepare` happy path (Orca create, claim, start) and a real child run are first exercised in M3. |
| M2b | Put the payload lessons that children need into a child-readable place: `references/implementation-techniques.md` or the driver prompt. Children cannot read the Lead's memory. Known lessons (2026-11-08, Story 2.2): run `prepare` before `verify` to get the preview (`PREVIEW_REQUIRED`); `record-review` needs a `plan_template` with tokens (model: `verificationTemplate` in `v4-verification-fixture.mjs`); warm the worktree test runtime before a 120 s backend check. Add whatever Story 2.2 slices B and C reveal. **Done 2026-11-08:** new lazy reference `references/runner-payloads.md`, loaded for `implement_slice` and `verify_slice`, named by the router and by the overnight child prompt. It covers the two-step operations, implement/verify/record-review payloads and plan_template tokens, AGY `worker` evidence, `--resume-path`, the 120 s check limit and Windows pitfalls; a test pins its tokens, limits and refusal codes to the kernel. Story 2.2 kernel gaps F-22-1..3 were fixed on `main` (`8af2fbb`, `190f6b3`, `859e52d`). | `test:v4`; a dry child run reaches `verify` without these errors (first exercised in M3) |
| M3 | Pilot: one night with 1–2 LOW / AGY-heavy Stories | Owner reads the report, runs the morning flow. **Done 2026-11-14** with one HIGH Story (4.1, slice A Lead + slice B AGY) over seven runs; see §10. |
| M4 | After about five runs, review the stop data and decide on stage 2 | Owner. The count starts after the pilot (§10.5). Story 4.2: six runs, §11. |

## 10. M3 pilot retrospective (Story 4.1)

Source: `.agent-state/overnight/<runId>/report.md` and `child-*.json` for seven
runs (2026-11-08 and 2026-11-14). The pilot Story was HIGH risk, which is a
harder case than the §9 M3 target (LOW / AGY-heavy): every slice stops for
owner review.

### 10.1 Stop log

| # | Run | Child actions | Stop | Class | Follow-up |
|---|---|---|---|---|---|
| 1 | 2026-11-08T10:20Z | implement A → BLOCKED | Every backend check denied: `local.ps1` without `-ExecutionPolicy`, no `docker exec` rule, chained `; echo $?`, read of main's pointer | Setup defect | `99e3f34`: settings allow rules and the exact check forms in the child prompt |
| 2 | 2026-11-08T11:00Z | implement A → DONE | `HUMAN_EVIDENCE`: raw-text match on "owner" in a receipt | Tripwire false positive | `1194b0e`: structural receipt detection |
| 3 | 2026-11-08T11:43Z | verify A → HUMAN_REVIEW_REQUIRED | HIGH slice review | **Expected stop** | Owner review blocked by kernel gap F-41-1 (evidence producer takes ≤ 16 paths, slice A had 28); `4a14285` |
| 4 | 2026-11-14T01:29Z | none | `DOCKER_UNAVAILABLE` (preflight) | Environment, correct stop | Owner starts Docker Desktop and the test containers |
| 5 | 2026-11-14T01:30Z | implement B → BLOCKED | `orca --help` denied; AGY slice needs Orca | Child prompt defect | `ab8867d`: spell the allowlisted `orca` forms |
| 6 | 2026-11-14T01:32Z | implement B → DONE, verify B → HUMAN_REVIEW_REQUIRED | HIGH slice review, but **verify PASS was false**: the child skipped the Plan's post-checkpoint e2e obligation, which had 7 failures | **Quality miss caught by owner review** | Rework finding F-41B-1; apply-rework hit kernel gap F-41-2 (`de6fbb2`, which also adds the e2e obligation to the child prompt); `b9ebdcd` points correction attempts at the rework findings |
| 7 | 2026-11-14T02:37Z | implement B attempt 2 → DONE, verify B → HUMAN_REVIEW_REQUIRED | HIGH slice review; full e2e 53 pass / 0 fail / 5 skip | **Expected stop** | Owner review, finalize, Human Gate, complete, integrate (all manual, as designed) |

Totals: 8 child actions, about 76 child minutes, **USD 16.17** child cost. The
largest single action was implement A (30 files): USD 6.67, 20 min, 126 turns.

### 10.2 What worked

- The full loop ran end to end: `prepare` (Orca worktree, claim, start,
  authorization), unattended implement and verify for a Lead slice and an AGY
  slice, a rework round, and the manual owner path through integration.
- Every stop was safe. No run mutated `develop`, forged human evidence, or ran an
  owner operation. The baseline and preflight stopped the run when they should
  (run 4); the one wrong stop (run 2) was on the safe side.
- Once the setup defects were fixed, implementation quality was usable: slice A
  passed verify and owner review at the first attempt, and slice B attempt 2
  changed one file.

### 10.3 What did not work

1. **Defect stops dominated.** Three of seven runs (1, 2, 5) stopped on runner
   defects, not on the Story. Each was a deny rule or a prompt spelling, found
   only by a real child. Fake-external tests (M2) did not catch any of them.
2. **A verify child reported PASS with an obligation unrun (run 6).** The
   kernel's canonical verification passed because the e2e obligation lives in
   the Plan, not in a check spec, so only the prompt enforced it. The owner
   review caught it. This is the most important data point for stage 2:
   **without owner review on HIGH slices, broken code would have been
   approved.** The prompt fix (`de6fbb2`) is a soft control; a structural fix
   (the kernel refusing a verify PASS while a Plan obligation is unevidenced)
   is not built.
3. **Two kernel gaps (F-41-1, F-41-2) appeared first in the pilot.** They are
   not runner defects; any HIGH Story with more than 16 review paths, or any
   AGY rework, would hit them in manual mode too.
4. **The morning flow is heavy and manual.** Per human stop the Lead had to:
   rerun verify with `--lead-generation 1` for a fresh pending fingerprint,
   build the owner-review payload (split evidence sets, `plan_template`, a
   DRAFT answer), and after rework recover by running develop's runner against
   the Story worktree. Rework findings existed only in the Lead's scratch
   payload in the Story worktree.
5. **Environment is a precondition the driver cannot fix.** Docker Desktop and
   the per-worktree test containers must be up before `run`.

### 10.4 Throughput against §6

§6 predicted that a HIGH Story stops at every slice review and at the Human
Gate. The pilot confirmed this: one HIGH Story with two slices needed three
human stops, plus one rework decision. Night-time progress per HIGH Story is at
most one slice. Stories with LOW or AGY-executed MEDIUM slices are still the
throughput case, and the pilot did not test one.

### 10.5 Implications

- **M4 counting.** The seven pilot runs are setup data, not steady-state data.
  The roughly five runs that M4 needs start with the next queued Story.
- **Stage 2.** The pilot gives no evidence for removing owner review. It gives
  one counterexample (run 6). Any stage 2 review-proxy design must first close
  gap 2 structurally.
- **Candidate improvements before or alongside the next runs** (not decided,
  each needs an owner decision and the migration lane):
  1. Kernel: a verify PASS requires evidence for every Plan verification
     obligation, not only check specs. **Built 2026-11-21:** every APPROVE
     (Lead and owner review) and every LOW NO_REVIEW pass carries an
     `obligation_evidence` ledger, one entry per Plan obligation with its exact
     text, citing a PASS check or an exit-0 review command; otherwise
     `PLAN_OBLIGATION_UNEVIDENCED`. The ledger is kept in the receipt; older
     receipts without it stay valid. It stops an omitted obligation, not a
     falsified command result.
  2. Driver: a `morning` helper that produces the owner-review payload draft
     (fresh pending, split evidence, `plan_template`) for each
     `HUMAN_REVIEW_REQUIRED` Story.
  3. Driver: persist rework findings in the run directory, not only in the
     Story worktree's scratch. **Built 2026-11-21 in the kernel instead** (see
     §11.4 item 2).
  4. Preflight: name the exact Docker containers to start in the report.
     **Built 2026-11-21:** `run` stops with `TEST_CONTAINERS_STOPPED:<story>`
     and prints `docker start <names>` for a prepared Story's exited test
     containers, before any child.
- **Next pilot Story.** Pick one whose slices are LOW or AGY-executed MEDIUM, so
  the run measures the throughput case in §6.

## 11. M4 data: Story 4.2

Story 4.2 (quick note, optional title) is the first M4 Story: HIGH, slice A
Lead HIGH, slice B AGY MEDIUM without flags (independent Lead review path).
Source: `.agent-state/overnight/<runId>/report.md` and `child-*.json` for six
runs (2026-11-14 and 2026-11-15), then the manual flow in the Lead session.
Integrated in `196dae2` (2026-11-21).

### 11.1 Stop log

| # | Run | Child actions | Stop | Class | Follow-up |
|---|---|---|---|---|---|
| 1 | 2026-11-14T08:19Z | implement A → BLOCKED | `NotebookPersistenceTest` asserts the exact `notes` column list, but was outside slice A scope | Planning miss | Owner-approved Plan maintenance `f7dabf8` adds it to A and two e2e paths to B |
| 2 | 2026-11-14T08:23Z | implement A → died (`api_error`, account usage limit) | `NO_PROGRESS`; 9 untracked in-scope files left behind | Environment; driver reporting gap | Owner moved the files to a backup and reran fresh |
| 3 | 2026-11-14T11:13Z | implement A → DONE (21 files), verify A → HUMAN_REVIEW_REQUIRED | HIGH slice review | **Expected stop** | Owner review A applied on the third try (`454beca`): first from main (`EXPECTED_HEAD_MISMATCH`), then the Lead-built `review.scope_digest` was wrong (`REVIEW_EVIDENCE_SCOPE_DIGEST_MISMATCH`) |
| 4 | 2026-11-14T12:02Z | implement B → BLOCKED | `check-slice 4.2 B` → `SCOPE_UNDECLARED`: the claim's `declaredScope` is frozen at claim and lacked the run-1 maintenance paths; takeover does not refresh it | Kernel gap | New owner-only `refresh-scope` (`bf73547`) |
| 5 | 2026-11-15T01:05Z | implement B → DONE (8 files) | `RUN_STOP` `INTEGRATION_BRANCH`: the owner committed to `develop` mid-run | Baseline worked; interactive collision | None; check for a running night before writing to `develop` |
| 6 | 2026-11-15T01:48Z | verify B → REWORK (F-42B-1, F-42B-2), implement B attempt 2 → DONE, verify B → REVIEW_REQUIRED | `RUN_STOP` `CANONICALSTATUS`: another owner session left uncommitted files in `develop` | Baseline worked; interactive collision | Owner cleaned `develop`; next status was `BUDGET_TIME` (below) |

After run 6, `autopilot-status` returned `STOP` `BUDGET_TIME` (532 of 90
minutes) although children had worked about 84 minutes on slice B. The owner
revoked autopilot (`7137d2a`). The Lead then reran verify, found F-42B-3,
reworked through AGY (attempt 3, `52a075d`), recorded an independent Lead
`APPROVE` (`c9a147a`) and finalized (`72170a9`); the owner approved and
completed (`7ffbf2a`, `c0cc2a5`) and the Lead integrated.

Totals: 9 child actions, about 118 child minutes, **USD 22.77** child cost.
The largest single action was implement A (21 files): USD 5.88, 19 min, 126
turns. Runs that produced no code (1, 2, 4) cost USD 5.15.

### 11.2 What worked

- The baseline stopped both runs where `develop` changed (runs 5 and 6), and
  preflight, fencing and deny rules held: no run mutated `develop` or ran an
  owner operation.
- An AGY MEDIUM slice ran unattended through implement, a VALID-finding review,
  a self-applied rework and a second implement and verify in one night (run 6).
- Slice A (21 files, HIGH) passed verify and owner review at the first
  attempt once its scope was right.

### 11.3 What did not work

1. **A child review missed a VALID defect (F-42B-3).** Run 6's second verify
   reported no finding; the Lead's independent review then found that a note
   opened from Today (`?new=1`) reset to a blank editor after its first save,
   so further typing became a second note. Checks and full e2e passed because
   no test asserted the body after a save. This is the second such data point
   after §10.3 item 2, now on a MEDIUM slice: **without the independent Lead
   review, slice B would have shipped broken.** The structural gate held here:
   the child's verify ended in `SAME_LEAD_REVIEW_REQUIRED`, not an approval.
2. **The time budget measures wall clock, not work.** It runs from the slice's
   first commit and counts idle time between runs, so a slice that spans
   nights exhausts it. The kernel has no extension: authorizing again after a
   revoke gives `AUTOPILOT_REVOKED`, and without a revoke it gives
   `AUTOPILOT_ALREADY_AUTHORIZED`. The only way on was a manual finish.
3. **Claim scope froze at claim time (run 4).** Plan maintenance that adds
   paths needed a new owner operation. Lead-executed slices skip `check-slice`,
   so slice A changed an undeclared path without a stop.
4. **Interactive work on `develop` stops the night (runs 5 and 6).** Both stops
   were correct and both were the owner's own sessions.
5. **CHANGES_REQUIRED persists nothing.** A verify child that finds VALID
   issues can only proceed by applying rework itself
   (`prepare-rework` / `apply-rework`), so its findings exist only in the
   rework commit and the child's evidence (~70 KB).
6. **Payload building is still the costliest manual step.** The Lead
   miscomputed an owner-review `scope_digest`; `record-review` requires
   `reviewer.type`, which `runner-payloads.md` does not show; every child had
   a denial when it tried a scratch helper script, a `>` redirect or `jq`.
7. **The driver hid a crash (run 2).** It reported `NO_PROGRESS` instead of the
   child's `terminal_reason: api_error` and the dirty inventory. Children share
   the owner's usage limit with interactive sessions.

### 11.4 Implications

- **M4 counting.** Story 4.2 gives six runs: three expected or correct stops
  (3, 5, 6), one environment stop (2), one planning miss (1) and one kernel gap
  (4). The owner decides whether 4.2 completes the roughly five M4 runs or
  whether a LOW / AGY-heavy Story is still needed for the §6 throughput case.
- **Stage 2.** Two Stories, two missed defects in unattended review (§10.3
  item 2, §11.3 item 1). Neither supports removing owner or independent Lead
  review.
- **Candidate improvements** (not decided; each needs an owner decision and
  the migration lane), in addition to §10.5:
  1. Kernel: measure the slice time budget from child work (or per run), or
     give the owner an extend operation. **Built 2026-11-21:** owner-only
     `--extend-autopilot` (denied to children) records a time extension; the
     latest one for the current slice opens a fresh window from when it was
     granted, so idle time before it no longer counts.
  2. Kernel: persist a CHANGES_REQUIRED review with its findings, so rework is
     a recorded decision rather than a child's side effect. **Built
     2026-11-21:** `apply-rework` commits a rework receipt
     (`<slice>-rework-attempt-<n>.json`: findings, their digest, the old
     checkpoint and receipt digest, the optional structured reviewer) in the
     same metadata commit as the Plan; the child prompt reads findings from it.
  3. Planning: before committing a Plan, grep existing tests that assert
     column lists or selectors of the touched tables and views, and scope them.
     **Done 2026-11-21** as a planning rule in `v4-artifact-contract.md`.
  4. Driver: report a child's `terminal_reason` and dirty inventory instead of
     `NO_PROGRESS`; give the child prompt resume guidance. **Built
     2026-11-21:** a child ending other than `completed` stops the Story with
     `CHILD_ENDED:<reason>`; that stop and `NO_PROGRESS` list the worktree's
     uncommitted paths; a child that finds uncommitted changes stops and lists
     them for the owner.
  5. Docs: show `reviewer.type` in `runner-payloads.md` (**done 2026-11-21**).
     The evidence-set `scope_digest` formula was already there; the miss was
     in the Lead's helper, so a payload builder script is the real fix
     (§10.5 item 2).
  6. Process: no commits or stray files in the `develop` checkout while a night
     runs.

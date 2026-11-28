# GitFlow Lite migration plan

Status: APPROVED by owner 2026-11-28 (D1–D5 decided). Not implemented. Base: `main` 3ef6618.
Worktree: `C:/Users/ACER/orca/workspaces/New_Project_My_Note/gitflow-migration`, branch `feature/gitflow-migration`.
Lane: V4 Lite migration (explicit owner request; pointer `IDLE` checked 2026-11-28).

## 1. Problem

Everything funnels through one local `main`: Story integration (`integrate-story.mjs`
fast-forwards the canonical `main` checkout), plan/doc work, and control-plane changes.
New ideas, docs and architecture fixes wait for the running Story or for the owner to
sequence merges by hand. The owner wants to run work in parallel, the way a company
team does: short-lived branches, pull requests on GitHub, CI as the gate.

## 2. Target model (owner chose option B, 2026-11-28)

| Branch | Role | Created from | Merges into | Who merges |
|---|---|---|---|---|
| `main` | Released code only; every merge is tagged `vX.Y.Z` | — | — | owner |
| `develop` | Integration branch; canonical checkout lives here | `main` | `main` (release PR) | owner |
| `feature/story-<e>-<s>` | One V4 Story | `develop` | `develop` | owner (= integration) |
| `docs/*`, `chore/*`, `arch/*`, `fix/*` | Plans, docs, control-plane, non-Story fixes | `develop` | `develop` | owner |
| `hotfix/<slug>` | Urgent fix of a release | `main` | `main`, then back-merge PR `main → develop` | owner |

No `release/*` branches yet (add when a production environment needs stabilisation).
All integration happens through GitHub pull requests (owner choice: "like a company").

Invariants that must survive the migration:

1. **Merge commits only.** `human_approval` binds commit SHAs, so a Story PR is never
   squashed or rebased. Repo merge methods: merge commit only.
2. **No commit after approval.** A Story PR's head must equal the Human-Gate-approved
   head; CI and `land` both check it. "Require branch up to date" stays off because
   updating the branch would change the approved head; CI tests GitHub's merge ref instead.
3. **Agents never merge and never push `develop`/`main`.** They may push their own
   `feature/*`/`docs/*`/`chore/*`/`arch/*` branch and open a PR.
4. Running Stories keep their pinned `controlPlaneCommit`; control-plane PRs into
   `develop` do not disturb them (existing rule).
5. Existing V4 gates unchanged: Plan validation, freshness, exact scope, two-commit
   durability, recovery, review escalation, Human Gate, full `npm run test:v4` on the
   exact commit before the new flow drives a Story.

## 3. Impact map

| Area | Today | Change |
|---|---|---|
| `integrate-story.mjs` | local scratch merge → checks → ff canonical `main`, never pushes | `propose` (preflight merge + push branch + open PR) and `land` (verify merged PR, sync `develop`, release claim) |
| `story-registry.mjs:351` | reads `refs/heads/main` | integration branch from config; new heartbeat `PR_OPEN` |
| `v4-overnight.mjs:134,243,322` | `--base-branch main`, `CANONICAL_NOT_ON_MAIN` | base `develop`, `--branch feature/story-x-y`, guard on integration branch |
| fixtures (`v4-*-fixture.mjs`, `integration-test-fixture.mjs`) | hard-coded `main` | read config / create `develop` in fixture repos |
| `.github/workflows/ci.yml` | every push + PR, no branch rules | PR into `develop`/`main` + push to `develop`/`main`; new `pr-policy` job |
| GitHub repo | default `main`, no protection, all merge methods | default `develop`, rulesets on `main`/`develop`, merge commit only, delete head branch on merge |
| Policy | "canonical main" in `AGENTS.md`, `autopilot.md`, `runner-payloads.md`, `ARCHITECTURE.md` | "canonical integration branch"; branching context module |
| Permissions | `.claude/settings.json`, Codex rules | allow push of own branch + `gh pr create/view/checks`; deny `gh pr merge`, push to `develop`/`main` |

Historical docs under `docs/` that mention `main` stay as they are (records, not policy).

## 4. Slices

Order: S1 → S2 → S3 → S4 → S5 → S6, then G1 (bootstrap) and G2 (dogfood). Each slice
ends with its own focused tests; one full `npm run test:v4` + Python architecture tests on
the final tree before the migration PR.

### S1 — Branching config (LOW)
- New `.agents/config/branching.json` (`schema: branching-v1`): `integrationBranch`,
  `releaseBranch`, `storyPrefix: "feature/story-"`, `workPrefixes`, `hotfixPrefix`,
  `legacyStoryPattern` (`<user>/story-<e>-<s>`, transition only, see G2).
- New `.agents/scripts/branching.mjs`: `loadBranching(root)`, `branchKind(name)`,
  `allowedTarget(head, base)`; CLI `check-pr <head> <base>` for CI.
- Tests: valid/invalid config, every head/base pair (e.g. `feature/* → main` refused,
  `main → develop` allowed only as back-merge, `hotfix/* → develop` refused).

### S2 — Parameterise the scripts (MEDIUM)
- `story-registry.mjs`, `v4-overnight.mjs`, fixtures read `branching.mjs`; overnight
  creates `feature/story-<e>-<s>` from `develop`.
- Negative tests: canonical checkout on `main` (not integration branch) → `CANONICAL_NOT_ON_INTEGRATION`.

### S3 — Integration through pull requests (HIGH: push, credentials, shared boundary)
- `integrate-story.mjs propose <story> --generation <n> --canonical <path>`:
  all current preconditions (claim fence, `done`, completion `READY`, branch = registry
  record) → `git fetch origin develop` → existing scratch merge + `integration-checks.json`
  as **preflight** against `origin/develop` → push only the Story branch (no force) →
  `gh pr create --base develop` titled `merge(story-<id>): integrate` with approval SHA,
  completion result and check logs in the body → registry heartbeat `PR_OPEN` + marker
  with PR number/URL. Idempotent: an existing open PR for the same head is reused.
- `integrate-story.mjs land <story> --generation <n> --canonical <path>`:
  `gh pr view` must say `MERGED`, base `develop`, `headRefOid` = approved Story head,
  merge commit second parent = Story head → fetch → fast-forward the clean canonical
  `develop` to `origin/develop` → release claim `--merged`.
- Retire the local fast-forward path (see D4).
- Tests use a local bare repo as `origin` and a stub `gh` executable (no network).
  Cases: open PR reused, PR closed unmerged, head moved after approval, merged with
  squash (SHA mismatch) → refused, `develop` dirty, push rejected.

### S4 — CI and PR policy (MEDIUM)
- `ci.yml` triggers: `pull_request` (branches `develop`, `main`), `push` (`develop`,
  `main`), `workflow_dispatch`; `concurrency` per ref.
- New job `pr-policy`: `node .agents/scripts/branching.mjs check-pr <head> <base>`; for a
  Story branch also check out `pull_request.head.sha` and run
  `check-story-completion.mjs check <id> --expected-head <head sha>`.
- Required checks (ruleset): `backend`, `frontend`, `v4-control-plane`,
  `browser-smoke`, `deployment-config`, `pr-policy`.

### S5 — Release and hotfix lanes (MEDIUM)
- `.agents/scripts/release.mjs prepare <vX.Y.Z>`: `develop` clean and equal to
  `origin/develop`, last `develop` CI green (`gh api` check runs), notes from Stories
  marked done since the last tag + merged PR titles → opens PR `develop → main`
  (no file commit; version lives in tags). `publish <vX.Y.Z>`: after the owner merged,
  verify and `gh release create vX.Y.Z --target <merge sha>` with the notes.
- Hotfix runbook: `hotfix/<slug>` from `main` → PR `main` → patch tag → PR `main → develop`.
  Hotfixes are normal bug work, not V4 Stories.

### S6 — Policy, docs, permissions (MEDIUM)
- New L1 module `.agents/context/branching.md` routed from `task-router.md`
  (branch table, who may push/merge, PR recipe). `AGENTS.md` checkout-safety line:
  "canonical main" → "canonical integration branch (`develop`)"; keep entry byte budget.
- Rewrite `autopilot.md` "Integration after complete_story" for `propose`/`land`;
  update `runner-payloads.md`, `ARCHITECTURE.md` (keep Agent Desk headings; registry
  status `PR_OPEN`).
- `.claude/settings.json`: allow `git push origin feature/*` (and other work prefixes),
  `gh pr create|view|checks`; deny `gh pr merge`, `git push * develop|main`,
  `git push --force*`. Codex prefix rules listed for the owner to apply.
- `.github/rulesets/develop.json`, `main.json` (source of truth for the settings) and a
  runbook with the `gh api` commands the owner runs.

### G1 — Bootstrap (owner-run, outward-facing)
1. Push `main` (currently 3ef6618, one commit ahead of `origin`).
2. Create `develop` from `main`, push it.
3. Open the migration PR `feature/gitflow-migration → develop`; CI green; owner merges.
4. Apply GitHub settings: default branch `develop`, merge commit only, delete head
   branch on merge, rulesets from S6.
5. Move the canonical checkout `D:/Workspace/Tu_Hoc/New_Project_My_Note` to `develop`.
6. First release `v0.1.0` (D3) with `release.mjs` → validates the release lane.

### G2 — Dogfood
- A docs-only PR (e.g. the pending `ARCHITECTURE.md` §7 "Delivered" fix) through `docs/*`.
- The next Story created by the new flow (`feature/story-*`) goes `propose → owner merge → land`.
- Story 2.6 (`MinhQuang0104/story-2-6`, in flight) is allowed by `legacyStoryPattern`;
  if it finishes before G1 it integrates the old way into `main` and `develop` is cut
  after it. Remove `legacyStoryPattern` once no legacy branch is claimed.

## 5. Owner decisions (decided 2026-11-28)

| ID | Question | Decision |
|---|---|---|
| D1 | Who clicks merge on a Story PR | Owner, on GitHub; the merge is the integration act |
| D2 | Required approvals | 0 + required checks: GitHub forbids self-approval and agent PRs are opened with the owner's account; revisit with a bot account later |
| D3 | First version | `v0.1.0` at G1 step 6 |
| D4 | Local `integrate` command | Retire the fast-forward path; keep its scratch merge + checks only as `propose` preflight |
| D5 | Ruleset bypass | Owner account may bypass the `main`/`develop` rulesets for emergencies (owner accepted, 2026-11-28); agents never use it, and the normal path stays PR + checks, `hotfix/*` for urgent fixes |

## 6. Risks

- Post-merge breakage on `develop` without "up to date" requirement → push CI on
  `develop` + fix-forward `fix/*` PR; user-owned repos have no merge queue.
- Agent Desk parses `ARCHITECTURE.md` and registry statuses; `PR_OPEN` is new.
- Owner bypass (D5) also applies to agents using the owner's token: the deny rules in S6 must block direct pushes to `develop`/`main` and `gh pr merge`, since GitHub would accept them.
- `gh` auth is the owner's token: agents act as the owner on GitHub. Mitigated by the
  deny rules and invariant 3, not by GitHub itself (see D2).
- Python `_bmad/scripts/tests/test_agent_architecture.py` asserts policy text; run it
  after S6.

# GitFlow Lite migration plan

Status: S1–S6 IMPLEMENTED (2026-11-28); G1 DONE (2026-11-29, `v0.1.0` released); G2 (dogfood) pending.
Base: `main` 3ef6618.
Worktree: `C:/Users/ACER/orca/workspaces/New_Project_My_Note/gitflow-migration`, branch `feature/gitflow-migration`.
Lane: V4 Lite migration (explicit owner request; pointer `IDLE` checked 2026-11-28).

## 1. Problem

Everything funnels through one local `main`: Story integration (`integrate-story.mjs`
fast-forwards the canonical `main` checkout), plan/doc work, and control-plane changes.
New ideas, docs and architecture fixes wait for the running Story or for the owner to
sequence merges by hand. The owner wants to run work in parallel, the way a company
team does: short-lived branches, pull requests on GitHub, CI as the gate.

## 2. Target model

Revision 1 (option B, 2026-11-28): `develop` integration, `main` release, PRs on GitHub.
Revision 2 (owner, 2026-11-28): add `prod` as the release branch; `main` becomes the
release candidate. There is no staging environment yet, so `main` is a branch state, not
a deployment. All docs go through `develop`; the idea of docs going straight to `main`
was considered and dropped (Story Plans, sprint status, feature maps and `.agents/**` are
Story inputs and must be on the branch Stories start from).

```
prod     released code, tag vX.Y.Z           <- main (release PR), hotfix/*
  ^
main     release candidate, tag vX.Y.Z-rc.N   <- develop (promotion PR), prod (back-merge)
  ^
develop  integration, canonical checkout      <- feature/story-*, feature/*, docs/*, chore/*, arch/*, fix/*, main (back-merge)
```

| Branch | Role | Created from | Merges into | Who merges |
|---|---|---|---|---|
| `prod` | Released code only; every merge is tagged `vX.Y.Z` | `main` (at G1) | — | owner |
| `main` | Release candidate; every promotion is tagged `vX.Y.Z-rc.N`; stays the GitHub default branch | — | `prod` (release PR) | owner |
| `develop` | Integration; canonical checkout lives here | `main` | `main` (promotion PR) | owner |
| `feature/story-<e>-<s>` | One V4 Story | `develop` | `develop` | owner (= integration) |
| `feature/*`, `docs/*`, `chore/*`, `arch/*`, `fix/*` | Non-Story features, all docs and plans, control-plane, non-Story fixes | `develop` | `develop` | owner |
| `hotfix/<slug>` | Urgent fix of a release | `prod` | `prod`, then back-merge PRs `prod → main` and `main → develop` | owner |

No `release/*` branches: `main` already plays the stabilisation role.

Invariants that must survive the migration:

1. **Merge commits only.** `human_approval` binds commit SHAs, so a Story PR is never
   squashed or rebased. Repo merge methods: merge commit only.
2. **No commit after approval.** A Story PR's head must equal the Human-Gate-approved
   head; CI and `land` both check it. "Require branch up to date" stays off because
   updating the branch would change the approved head; CI tests GitHub's merge ref instead.
3. **Agents never merge and never push `develop`/`main`/`prod`.** They may push their
   own `feature/*`/`docs/*`/`chore/*`/`arch/*`/`fix/*` branch and open a PR.
4. Running Stories keep their pinned `controlPlaneCommit`; control-plane PRs into
   `develop` do not disturb them (existing rule).
5. Existing V4 gates unchanged: Plan validation, freshness, exact scope, two-commit
   durability, recovery, review escalation, Human Gate, full `npm run test:v4` on the
   exact commit before the new flow drives a Story.

## 3. Impact map

| Area | Today | Change |
|---|---|---|
| `integrate-story.mjs` | local scratch merge → checks → ff canonical `main`, never pushes | `propose` (preflight merge + push branch + open PR into `develop`) and `land` (verify merged PR, sync `develop`, release claim) |
| `story-registry.mjs:351` | reads `refs/heads/main` | integration branch from config; new heartbeat `PR_OPEN` |
| `v4-overnight.mjs:134,243,322` | `--base-branch main`, `CANONICAL_NOT_ON_MAIN` | base `develop`, `--branch feature/story-x-y`, guard on integration branch |
| fixtures (`v4-*-fixture.mjs`, `integration-test-fixture.mjs`) | hard-coded `main` | read config / create `develop` in fixture repos |
| `.github/workflows/ci.yml` | every push + PR, no branch rules | PR into `develop`/`main`/`prod` + push to those three; new `pr-policy` job |
| GitHub repo | default `main`, no protection, all merge methods | default stays `main`; rulesets on `develop`/`main`/`prod`, merge commit only, automatic head-branch deletion off |
| Policy | "canonical main" in `AGENTS.md`, `autopilot.md`, `runner-payloads.md`, `ARCHITECTURE.md` | "canonical integration branch (`develop`)"; branching context module |
| Permissions | `.claude/settings.json`, Codex rules | allow push of own work branch + `gh pr create/view/checks`; deny `gh pr merge`, push to `develop`/`main`/`prod`, force push |

Because `main` stays the GitHub default branch, a PR opened in the web UI targets `main`
by default; `pr-policy` refuses every head other than `develop`/`prod` there, and
`propose` always passes `--base develop`.

Historical docs under `docs/` that mention `main` stay as they are (records, not policy).

## 4. Slices

Order: S1 → S2 → S3 → S4 → S5 → S6, then G1 (bootstrap) and G2 (dogfood). Each slice
ends with its own focused tests; one full `npm run test:v4` + Python architecture tests on
the final tree before the migration PR.

### S1 — Branching config (LOW) — done 6c770ca + e2b9b23
- `.agents/config/branching.json` (`schema: branching-v1`): `integrationBranch`
  (`develop`), `candidateBranch` (`main`), `releaseBranch` (`prod`), `storyPrefix`
  (`feature/story-`), `legacyStoryPrefixes` (transition, see G2), `workPrefixes`,
  `hotfixPrefix`.
- `.agents/scripts/branching.mjs`: `loadBranching(root)`, `branchKind(name)`,
  `allowedTarget(head, base)`; CLI `check-pr <head> <base>` for CI.
- Allowed pairs: into `develop` ← story, legacy story, work, `main`; into `main` ←
  `develop`, `prod`; into `prod` ← `main`, hotfix. Everything else is refused
  (e.g. `feature/* → main`, `docs/* → main`, `hotfix/* → main|develop`, `develop → prod`).

### S2 — Parameterise the scripts (MEDIUM) — done, merge 56a556a
- `story-registry.mjs`, `v4-overnight.mjs`, fixtures read `branching.mjs`; overnight
  creates `feature/story-<e>-<s>` from `develop`.
- Negative tests: canonical checkout not on the integration branch → `CANONICAL_NOT_ON_INTEGRATION`.

### S3 — Integration through pull requests (HIGH: push, credentials, shared boundary) — done, merge 6366d91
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
- The local fast-forward path is retired (D4).
- Tests use a local bare repo as `origin` and a stub `gh` executable (no network).
  Cases: open PR reused, PR closed unmerged, head moved after approval, merged with
  squash (SHA mismatch) → refused, `develop` dirty, push rejected.

### S4 — CI and PR policy (MEDIUM) — done, merge 71d1069
- `ci.yml` triggers: `pull_request` (branches `develop`, `main`, `prod`), `push`
  (`develop`, `main`, `prod`), `workflow_dispatch`; `concurrency` per ref.
- New job `pr-policy`: `node .agents/scripts/branching.mjs check-pr <head> <base>`; for a
  Story branch also check out `pull_request.head.sha` and run
  `check-story-completion.mjs check <id> --expected-head <head sha>`.
- Required checks (rulesets): `backend`, `frontend`, `v4-control-plane`,
  `browser-smoke`, `deployment-config`, `pr-policy`.
- Revision (owner, 2026-11-29, D8): `browser-smoke` moved to the opt-in workflow
  `.github/workflows/browser-smoke.yml`. It runs only for a PR labelled `run-browser-smoke` or a
  manual `workflow_dispatch`; otherwise the job is skipped, which GitHub reports as passing, so it
  stays a required check and an opted-in red run still blocks the merge.

### S5 — Promotion, release and hotfix lanes (MEDIUM) — done, merge 18f989e
Versions live in tags only; no file commit is needed for a release.
- `.agents/scripts/release.mjs promote <vX.Y.Z>`: `develop` clean and equal to
  `origin/develop`, last `develop` CI green (`gh api` check runs) → opens PR
  `develop → main` with notes (Stories marked done since the last tag + merged PR titles).
  `tag-rc <vX.Y.Z>`: after the owner merged, tag the merge commit `vX.Y.Z-rc.N`
  (next free N) and push the tag.
- `release.mjs release <vX.Y.Z>`: `main` CI green and tagged `vX.Y.Z-rc.N` at its head
  → opens PR `main → prod`. `publish <vX.Y.Z>`: after the owner merged, verify and
  `gh release create vX.Y.Z --target <merge sha>` with the notes, then opens the back-merge PR
  `prod → main`. `backmerge <vX.Y.Z>`: opens `main → develop` once `prod → main` merged
  (added after G1, see §7).
- Hotfix runbook: `hotfix/<slug>` from `prod` → PR `prod` → patch release `vX.Y.Z+1`
  → back-merge PRs `prod → main`, then `main → develop`. Hotfixes are normal bug work,
  not V4 Stories.
- Tests with a local bare `origin` and stub `gh`: promotion refused when `develop` is
  dirty/behind/red, rc numbering, release refused without an rc tag at `main` head,
  publish refused when the PR is not merged.

### S6 — Policy, docs, permissions (MEDIUM) — done, merge 559dcd1
- New L1 module `.agents/context/branching.md` routed from `task-router.md`
  (branch table, who may push/merge, PR recipe, promotion/release/hotfix order).
  `AGENTS.md` checkout-safety line: "canonical main" → "canonical integration branch
  (`develop`)"; keep the entry byte budget.
- Rewrite `autopilot.md` "Integration after complete_story" for `propose`/`land`;
  update `runner-payloads.md`, `ARCHITECTURE.md` (keep Agent Desk headings; registry
  status `PR_OPEN`).
- `.claude/settings.json`: allow `git push origin <work prefix>*`, `gh pr create|view|checks`;
  deny `gh pr merge`, `git push * develop|main|prod`, `git push --force*`, tag pushes
  except through `release.mjs`. Codex prefix rules listed for the owner to apply.
- `.github/rulesets/develop.json`, `main.json`, `prod.json` (source of truth for the
  settings, owner bypass per D5) and a runbook with the `gh api` commands the owner runs.

### G1 — Bootstrap (owner-run, outward-facing) — commands in `github-settings.md`
1. Push `main` (currently 3ef6618, one commit ahead of `origin`).
2. Create `develop` and `prod` from `main`, push both.
3. Open the migration PR `feature/gitflow-migration → develop`; CI green; owner merges.
4. Apply GitHub settings: default branch stays `main`, merge commit only, delete head
   branch on merge, rulesets from S6.
5. Move the canonical checkout `D:/Workspace/Tu_Hoc/New_Project_My_Note` to `develop`.
6. First release (D3): `promote v0.1.0` → `v0.1.0-rc.1` on `main` → `release v0.1.0`
   → `v0.1.0` on `prod`. This validates every lane once.

### G2 — Dogfood
- A docs-only PR (e.g. the pending `ARCHITECTURE.md` §7 "Delivered" fix) through `docs/* → develop`.
- The next Story created by the new flow (`feature/story-*`) goes `propose → owner merge → land`.
- Story 2.6 (`MinhQuang0104/story-2-6`, in flight) is allowed by `legacyStoryPrefixes`;
  if it finishes before G1 it integrates the old way into `main` and `develop`/`prod`
  are cut after it. Remove the legacy prefix once no legacy branch is claimed.

## 5. Owner decisions (decided 2026-11-28)

| ID | Question | Decision |
|---|---|---|
| D1 | Who clicks merge on a Story PR | Owner, on GitHub; the merge is the integration act |
| D2 | Required approvals | 0 + required checks: GitHub forbids self-approval and agent PRs are opened with the owner's account; revisit with a bot account later |
| D3 | First version | `v0.1.0` at G1 step 6 (`v0.1.0-rc.1` on `main`, `v0.1.0` on `prod`) |
| D4 | Local `integrate` command | Retire the fast-forward path; keep its scratch merge + checks only as `propose` preflight |
| D5 | Ruleset bypass | Owner account (repository admin) bypasses the `develop`/`main`/`prod` rulesets in `pull_request` mode only (owner, 2026-11-29): an emergency PR merge may skip required checks, but direct pushes are refused for everyone, including agents using the owner's token; normal path stays PR + checks, `hotfix/*` for urgent fixes |
| D7 | Automatic head-branch deletion | Off (owner, 2026-11-29): merging `develop → main` or `main → prod` must never delete the head branch; merged work branches are deleted by hand |
| D8 | Browser smoke in CI | Opt-in (owner, 2026-11-29): label `run-browser-smoke` or manual dispatch; the owner runs the smoke locally |
| D6 | Branch tiers (revision 2) | `prod` release, `main` release candidate (no staging environment), `develop` integration; all docs into `develop` |

## 6. Risks

- Post-merge breakage on `develop` without "up to date" requirement → push CI on
  `develop` + fix-forward `fix/*` PR; user-owned repos have no merge queue.
- Three tiers mean drift if back-merges are skipped after a release or hotfix; `release.mjs` and the
  runbook check that `prod` is an ancestor of `main` and `main` of `develop` before promoting.
- Agent Desk parses `ARCHITECTURE.md` and registry statuses; `PR_OPEN` is new.
- Owner bypass (D5, `pull_request` mode) also applies to agents using the owner's token: GitHub refuses
  their direct pushes, but would accept `gh pr merge` on a red PR, so the S6 deny rules must keep blocking it.
- `gh` auth is the owner's token: agents act as the owner on GitHub. Mitigated by the
  deny rules and invariant 3, not by GitHub itself (see D2).
- Python `_bmad/scripts/tests/test_agent_architecture.py` asserts policy text; run it
  after S6.

## 7. Implementation record (2026-11-28)

S2–S6 were implemented by Antigravity workers (Gemini 3.8 Flash) in child Orca worktrees, Run
`run_86ec94e7d328`, and reviewed and merged one at a time by the Lead (Claude). Waves: S2, S4, S5 in
parallel; then S3; then S6. Every attempt passed `check-worker-scope.mjs`; the Lead reran each slice's
focused tests before merging.

| Slice | Task | Branch | Lead findings |
|---|---|---|---|
| S2 | task_c8dc6c4fdda5 | `arch/gitflow-s2-scripts` | F-S2-1 LOW (policyDrift read the inspected root's config) → fixed in S3 |
| S4 | task_8fe416ae05f2 | `arch/gitflow-s4-ci` | none; workflow not yet run on GitHub |
| S5 | task_f70bb5d82d3c | `arch/gitflow-s5-release` | F-S5-1 LOW (open PR reused regardless of version) → fixed in S6 |
| S3 | task_24bec64cc31c | `arch/gitflow-s3-integrate` | F-S3-1 LOW (gh failure after push left registry `INTEGRATING`) → fixed in S6 |
| S6 | task_b46bb1993956 | `arch/gitflow-s6-policy` | F-S6-1 VALID (push deny list missed refspec/`+`/`--all`/`--mirror`/`--delete`/`--tags`/trailing `-f`), F-S6-2 VALID (doc said `land` removes the marker) → correction attempt 2 |

Resolved 2026-11-29: D5 bypass mode `pull_request`, D7 automatic head-branch deletion off.

G1 record (2026-11-29): migration PR #2 and pint fix PR #3 merged into `develop` (7c60f77);
rulesets active (develop 28320087, main 28320089, prod 28320090); canonical checkout on `develop`.
Release v0.1.0: promotion PR #4 → `main` 5c8bb66, tag `v0.1.0-rc.1`; release PR #5 → `prod`
5df7373, tag `v0.1.0` + GitHub Release. Finding: every release leaves `prod`/`main` merge commits
outside the lower branch, so back-merge PRs `prod → main` (#6) and `main → develop` are required
after each release, not only after hotfixes (runbook §2 step 4). Follow-up `chore/release-auto-backmerge`:
`publish` opens `prod → main` itself and `release.mjs backmerge` opens `main → develop`. The Lead's `gh pr merge` was
refused by the deny rule as designed; the owner merged every PR.

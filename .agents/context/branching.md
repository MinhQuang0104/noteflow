# Branching, Pull Request, and Release Context

GitFlow Lite branch model (`.agents/config/branching.json`):

| Branch | Role | Created from | Merges into | Who merges |
|---|---|---|---|---|
| `prod` | Released code only; every merge is tagged `vX.Y.Z` | `main` (at G1) | — | owner |
| `main` | Release candidate; every promotion is tagged `vX.Y.Z-rc.N`; stays the GitHub default branch | — | `prod` (release PR) | owner |
| `develop` | Integration; canonical checkout lives here | `main` | `main` (promotion PR) | owner |
| `feature/story-<e>-<s>` | One V4 Story | `develop` | `develop` | owner (= integration) |
| `feature/*`, `docs/*`, `chore/*`, `arch/*`, `fix/*` | Non-Story features, all docs and plans, control-plane, non-Story fixes | `develop` | `develop` | owner |
| `chain` | Night chain: long-lived rolling branch the chained Stories stack on (V4 night chain lane) | `develop` (synced by merging `develop` into it) | never directly; reaches `develop` only through `promote/*` | agents (local merges of Story branches) |
| `promote/<story>` | Pull request source that carries approved chain commits into `develop` | `chain` | `develop` | owner |
| `hotfix/<slug>` | Urgent fix of a release | `prod` | `prod`, then back-merge PRs `prod → main` and `main → develop` | owner |

## Push and Merge Authority

- **Who may push what:** Agents may only push their own `feature/*`, `docs/*`, `chore/*`, `arch/*`, `fix/*` work branch, the `chain` branch and `promote/*` branches. Agents never push `develop`, `main` or `prod`, and never force push (`chain` included).
- **Chain branch:** Agents may commit to `chain`, merge Story branches into it locally and push it without force (backup and pull request source). `promote/*` branches are pull request sources into `develop` that the owner merges; agents never merge them, nor `develop`, `main` or `prod`.
- **Promote flow:** After the owner's Human Gate approval and `complete_story` on the Story branch, `v4-chain.mjs record-complete <id>` merges it into `chain`. `v4-chain.mjs promote --through <id>` (Lead or driver) creates `promote/<id>` at that completion merge, pushes only that branch (never force) and opens a pull request into `develop` (`chain: promote through <id>`). It is allowed only when every Story up to `<id>` is `done` on `chain`. The owner merges the pull request; agents never do.
- **Who merges:** Repository owner only, merge commit only (`--no-ff`). Squash and rebase merges are strictly forbidden.
- **Destination:** Every doc, plan and BMAD artifact goes to `develop`.
- **Browser smoke:** CI skips it by default. Add the label `run-browser-smoke` to a PR (or run `gh workflow run browser-smoke.yml --ref <branch>`) when the change needs it.

## Recipes

- **Story integration:**
  1. Preflight + PR: `node .agents/scripts/integrate-story.mjs propose <story-id> --generation <n> --canonical <canonical-path>`. A Story branch commit after the completion commit stops it (`POST_COMPLETION_COMMITS_UNACCEPTED`) until the owner accepts each one with `--accept-post-completion <sha>`.
  2. Owner reviews and merges the PR on GitHub with a merge commit.
  3. Finalize: `node .agents/scripts/integrate-story.mjs land <story-id> --generation <n> --canonical <canonical-path>`
- **Docs / Plans / Control-plane:**
  Branch from `develop`, commit scoped changes, push the branch (`git push origin <branch>`), then open PR with `gh pr create --base develop`. Owner reviews and merges. When the PR unblocks a claimed Story, link it with `story-registry.mjs link-detour` (`references/autopilot.md`).
- **Release promotion:**
  Follow `.agents/docs/gitflow/release-runbook.md`. Run `node .agents/scripts/release.mjs promote vX.Y.Z --canonical <path>`, owner merges on GitHub, tag RC with `node .agents/scripts/release.mjs tag-rc vX.Y.Z --canonical <path>`, release to prod with `node .agents/scripts/release.mjs release vX.Y.Z --canonical <path>`, owner merges, publish with `node .agents/scripts/release.mjs publish vX.Y.Z --canonical <path>`, which also opens the back-merge PR `prod → main`; after the owner merges it, `node .agents/scripts/release.mjs backmerge vX.Y.Z --canonical <path>` opens `main → develop` (runbook §2 step 4).
- **Hotfix:**
  Follow `.agents/docs/gitflow/release-runbook.md` §3. Branch `hotfix/<slug>` from `prod`, commit urgent fix, open PR `hotfix/<slug> → prod`, owner merges with a merge commit, publish patch release `gh release create vX.Y.(Z+1)`, then the mandatory back-merges via `release.mjs backmerge vX.Y.(Z+1)` (`prod → main`, then `main → develop`).

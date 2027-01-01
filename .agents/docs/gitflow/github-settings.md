# GitHub Repository Settings & Bootstrap Runbook

This runbook documents the one-time GitHub repository configuration commands for the GitFlow Lite model and the G1 bootstrap deployment sequence. These commands are executed by the repository owner (agents never call GitHub API directly).

## 1. Repository Merge Settings

The owner configures repository merge options so that only merge commits (`--no-ff`) are permitted, squash and rebase merges are disabled, and head branches are **not** deleted automatically (owner decision 2026-11-29: a promotion PR `develop → main` must never delete `develop`; delete merged `feature/*` branches by hand). The default branch remains `main`.

```bash
# Set repository merge methods; keep automatic head-branch deletion off
gh api --method PATCH repos/{owner}/{repo} \
  -F allow_merge_commit=true \
  -F allow_squash_merge=false \
  -F allow_rebase_merge=false \
  -F delete_branch_on_merge=false

# Verify default branch stays main
gh api repos/{owner}/{repo} -q .default_branch
```

## 2. Opt-in browser smoke label

Create the label once; add it to a pull request when that change needs the Playwright smoke in CI (the owner already runs it locally with `scripts/local.ps1 e2e`):

```bash
gh label create run-browser-smoke --color 0E8A16 --description "Run the Playwright browser smoke in CI for this PR"
# Run it for one PR:      gh pr edit <number> --add-label run-browser-smoke
# Run it on any branch:   gh workflow run browser-smoke.yml --ref <branch>
```

## 3. Branch Protection Rulesets

Create the three branch protection rulesets from the committed ruleset configuration files (`.github/rulesets/develop.json`, `main.json`, `prod.json`).

```bash
# Create develop ruleset
gh api --method POST repos/{owner}/{repo}/rulesets --input .github/rulesets/develop.json

# Create main ruleset
gh api --method POST repos/{owner}/{repo}/rulesets --input .github/rulesets/main.json

# Create prod ruleset
gh api --method POST repos/{owner}/{repo}/rulesets --input .github/rulesets/prod.json
```

### Verification

Verify the rulesets are created and active:

```bash
# List repository rulesets
gh api repos/{owner}/{repo}/rulesets

# Inspect a specific ruleset by ID
gh api repos/{owner}/{repo}/rulesets/{ruleset_id}
```

Each ruleset enforces:
- Target branch (`develop`, `main`, or `prod`)
- Enforcement: `active`
- Block branch deletion (`deletion`)
- Block force pushes (`non_fast_forward`)
- Pull request merge method restricted to `merge` commit only (`pull_request`)
- Required status checks (`backend`, `frontend`, `V4 control-plane regression`, `browser-smoke`, `deployment-config`, `pr-policy`). `browser-smoke` comes from the opt-in workflow `.github/workflows/browser-smoke.yml`: it is skipped (reported as passing) unless the PR has the `run-browser-smoke` label or the workflow is started by hand.
- Repository admin bypass (`RepositoryRole` actor ID 5, `bypass_mode: pull_request`) per Decision D5: the owner can merge a pull request without the required checks in an emergency, but nobody (including agents using the owner's token) can push directly

## 4. G1 Bootstrap Sequence

Follow this exact order from the GitFlow migration plan (§4 G1):

1. **Push `main`**: Push the local `main` branch to `origin` (at 3ef6618).
2. **Create `develop` and `prod`**: Cut both branches from `main` and push to `origin`:
   ```bash
   git checkout main
   git checkout -b develop && git push -u origin develop
   git checkout -b prod main && git push -u origin prod
   ```
3. **Open migration PR**: Open PR `feature/gitflow-migration → develop`; verify CI green; owner merges with a merge commit.
4. **Apply GitHub settings**: Execute the `gh api` commands above to enforce merge commits only, branch deletion on merge, and the three rulesets.
5. **Update canonical checkout**: Move the local canonical checkout (`D:/Workspace/Tu_Hoc/New_Project_My_Note`) to branch `develop`:
   ```bash
   git checkout develop && git pull origin develop
   ```
6. **First release (D3)**: Validate every lane once end-to-end:
   - `node .agents/scripts/release.mjs promote v0.1.0 --canonical <path>` → PR `develop → main`
   - Owner reviews and merges on GitHub
   - `node .agents/scripts/release.mjs tag-rc v0.1.0 --canonical <path>` → tags `v0.1.0-rc.1` on `main`
   - `node .agents/scripts/release.mjs release v0.1.0 --canonical <path>` → PR `main → prod`
   - Owner reviews and merges on GitHub
   - `node .agents/scripts/release.mjs publish v0.1.0 --canonical <path>` → tags `v0.1.0` on `prod`, creates GitHub release, opens back-merge PR `prod → main`
   - Owner merges; `node .agents/scripts/release.mjs backmerge v0.1.0 --canonical <path>` → PR `main → develop`; owner merges

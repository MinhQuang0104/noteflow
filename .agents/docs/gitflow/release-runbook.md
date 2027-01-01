# GitFlow Lite Release Runbook

This runbook describes how code moves across branches (`develop` → `main` → `prod`) through pull requests and tags in the GitFlow Lite model.

## Invariants and Ground Rules

1. **Agents never merge and never push to protected branches.** Agents may open pull requests and create/push tags, but the owner must review and merge every pull request on GitHub.
2. **Merge commits only.** All PR merges into `develop`, `main`, and `prod` must use merge commits (`--no-ff`). Squash merges and rebase merges are strictly forbidden.
3. **Versions live in tags only.** No version files or version bumps are committed to the codebase.
4. **Clean ancestry.** Release lines maintain strict ancestry: `origin/prod` ⊑ `origin/main` ⊑ `origin/develop`.

---

## 1. Promotion Lane (`develop` → `main`)

Moves tested integration work from `develop` to candidate branch `main`.

1. **Run promotion script:**
   ```bash
   node .agents/scripts/release.mjs promote vX.Y.Z --canonical <absolute-path-to-canonical>
   ```
   - Checks that canonical checkout is clean and on `develop`.
   - Validates that `vX.Y.Z` is strictly greater than all existing final tags.
   - Fetches tags and verifies `develop` equals `origin/develop`.
   - Verifies ancestry: `origin/prod` ⊑ `origin/main` ⊑ `origin/develop`.
   - Checks that CI is green on `origin/develop` head.
   - Collects notes from first-parent merge subjects in `origin/main..origin/develop`.
   - Opens (or reuses) PR `develop → main` titled `release: promote vX.Y.Z`.

2. **Owner Review and Merge:**
   - The repository owner reviews the PR on GitHub.
   - Owner merges the PR using a **merge commit**.

3. **Tag Release Candidate:**
   ```bash
   node .agents/scripts/release.mjs tag-rc vX.Y.Z --canonical <absolute-path-to-canonical>
   ```
   - Finds the newest merged PR titled `release: promote vX.Y.Z`.
   - Verifies the PR merge commit equals `origin/main` head.
   - Creates and pushes annotated tag `vX.Y.Z-rc.N` (where N = 1, 2, ...).

4. **Fix a candidate (only when `vX.Y.Z-rc.N` needs a change):**
   The promotion merge commit exists only on `main`, so the next `promote` is refused with `BACKMERGE_REQUIRED`.
   - Merge the fix into `develop` through its own PR.
   - Run `node .agents/scripts/release.mjs backmerge vX.Y.Z --canonical <absolute-path-to-canonical>`: with only a candidate tag it opens PR `main → develop`. Owner merges it with a merge commit.
   - Repeat steps 1–3 with the same version; `tag-rc` creates the next `-rc.N`.

---

## 2. Release Lane (`main` → `prod`)

Promotes a candidate from `main` to `prod` for production deployment.

1. **Run release script:**
   ```bash
   node .agents/scripts/release.mjs release vX.Y.Z --canonical <absolute-path-to-canonical>
   ```
   - Verifies `origin/main` head carries a `vX.Y.Z-rc.N` tag.
   - Verifies final tag `vX.Y.Z` is absent.
   - Verifies ancestry: `origin/prod` ⊑ `origin/main`.
   - Verifies CI is green on `origin/main` head.
   - Collects notes from first-parent merge subjects in `origin/prod..origin/main`.
   - Opens (or reuses) PR `main → prod` titled `release: vX.Y.Z`.

2. **Owner Review and Merge:**
   - The repository owner reviews the PR on GitHub.
   - Owner merges the PR using a **merge commit**.

3. **Publish Final Release:**
   ```bash
   node .agents/scripts/release.mjs publish vX.Y.Z --canonical <absolute-path-to-canonical>
   ```
   - Finds merged PR `main → prod` titled `release: vX.Y.Z`.
   - Verifies merge commit equals `origin/prod` head.
   - Creates GitHub release `gh release create vX.Y.Z --target <merge-sha> --title vX.Y.Z` with release notes.
   - Fetches tags to synchronize local tags.
   - Opens (or reuses any open) back-merge PR `prod → main` titled `release: back-merge vX.Y.Z into main`
     and reports it as `backmerge` in the result. If that PR cannot be opened, the result is
     `ERROR` / `BACKMERGE_PR_FAILED` with the tag already published; rerun `publish` (idempotent).

4. **Back-merges (Mandatory after every release):**
   The promotion and release merge commits exist only on `main` and `prod`, so after a release
   `origin/prod` is no longer an ancestor of `origin/main`, nor `origin/main` of `origin/develop`
   (the trees are identical; only ancestry differs). Until both back-merges are merged, the next
   `promote` and `release` are refused with `BACKMERGE_REQUIRED`.
   - Owner merges the `prod → main` PR opened by `publish` with a merge commit.
   - Then open the second PR:
     ```bash
     node .agents/scripts/release.mjs backmerge vX.Y.Z --canonical <absolute-path-to-canonical>
     ```
     It requires tag `vX.Y.Z` (or a `vX.Y.Z-rc.N` tag, §1 step 4) and walks the back-merges in order, `stage` in the result:
     `release-into-candidate` while `prod → main` is still needed (opens or reuses it),
     `candidate-into-integration` once it merged (opens or reuses PR `main → develop` titled
     `release: back-merge vX.Y.Z into develop`), `complete` when
     `origin/prod ⊑ origin/main ⊑ origin/develop` holds. `APPLIED` = a PR was opened,
     `READY` = a PR is already open or nothing is left.
   - Owner merges the `main → develop` PR with a merge commit; rerun `backmerge` to confirm `complete`.

---

## 3. Hotfix Lane (`hotfix/*`)

Used for urgent production fixes. `release.mjs` does not automate hotfixes; they are driven by the owner.

1. **Branch from `prod`:**
   ```bash
   git checkout -b hotfix/<slug> origin/prod
   ```
2. **Apply fix and test:**
   Commit the urgent fix on `hotfix/<slug>`.
3. **Open PR into `prod`:**
   Open PR `hotfix/<slug> → prod`. CI runs.
4. **Owner Merges:**
   Owner merges the PR into `prod` with a **merge commit**.
5. **Tag and Release Hotfix:**
   Owner publishes patch release:
   ```bash
   gh release create vX.Y.(Z+1) --target <prod-head-sha> --title vX.Y.(Z+1) --notes "Hotfix notes"
   ```
6. **Back-merges (Mandatory):**
   To prevent ancestry divergence and restore `origin/prod ⊑ origin/main ⊑ origin/develop`, run
   `node .agents/scripts/release.mjs backmerge vX.Y.(Z+1) --canonical <path>` (§2 step 4):
   - it opens PR `prod → main`; owner merges with a merge commit;
   - rerun it to open PR `main → develop`; owner merges with a merge commit.
   Until back-merges are merged, subsequent promotions and releases will be refused with `BACKMERGE_REQUIRED`.

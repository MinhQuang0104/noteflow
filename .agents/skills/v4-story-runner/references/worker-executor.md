# Worker executor reference

Load only when the validated current slice declares a worker executor: `executor: claude` (a Claude Code worker, `claude-sonnet-5-5` at effort `medium`, the default for new Plans since 2026-12-12). Existing Plans may still declare `executor: agy`: that value is read and validated, but the Antigravity launch guidance is retired (`docs/agent-architecture/archive/agy-transport.md`), so a Lead delivers such a slice the way step 4 describes for `claude`, or asks the owner to switch the executor. Reason codes keep their `AGY_` prefix for either executor, because old receipts carry them.

## Bounded delivery

1. Run the read-only implementation gate and stop unless it is `FRESH`:
   `node .agents/scripts/check-slice-implementation.mjs check <story-id> <slice-id>`.
2. Compile context and stop unless it is `READY` with known scope/checks:
   `node .agents/scripts/compile-v4-context.mjs check <story-id> --action implement_slice --slice <slice-id> --expected-head <sha>`.
3. Immediately before every worker dispatch, run `node .agents/scripts/story-scope.mjs check-slice <story-id> <slice-id>` in the claimed Story worktree and require `READY`; a conflict or unknown scope stops dispatch. Build the contract in the worker worktree:
   `node .agents/scripts/build-worker-contract.mjs build <story-id> <slice-id> --expected-head <sha> --attempt <n> --run-id <run-id> --task-id <task-id> --preamble-file <preamble-file> --out <worktree>/.orca-contract/contract.md`.
   Keep its `contract_sha256` and `report_path`; the report path is under gitignored `.agent-state/v4-auto/` and never enters the scope. For `executor: claude` the result also carries `launch`: the per-attempt permission settings it wrote under the same gitignored worker directory and the exact `command` that starts the worker. The contract lists only the slice's tasks, ACs, scope, risk and verification obligations, and the builder also writes `.orca-contract/checks.json` (the indexed runnable checks) beside it; `move-worker-contract.mjs` archives both.
4. Deliver through the loop operations in `references/claude-worker-transport.md`: create the terminal, wait for `tui-idle`, context-only dispatch with `--return-preamble`, then send one line instructing the worker to read the contract and wait with `orca orchestration check --wait --types worker_done,escalation,question`.
5. After `worker_done`, run the mechanical gate with the contract digest:
   `node .agents/scripts/check-worker-scope.mjs check --worktree <worktree> --base <sha> --allow <entry> --contract-sha256 <contract-sha256> --forbid-commits`, adding `--risk-flag <flag>` for every risk flag of the slice. Soft scope: an added or modified test file outside the slice scope that matches `.agents/config/scope-policy.json` (`**/*.spec.ts`, `**/__tests__/**`, `tests/**`, `backend/tests/**`) is listed in `admitted` and does not fail the gate; a delete, a hard path (migrations, `contracts/`, `.agents/`, `.claude/`, `deploy/`, auth, hot paths) or any path of a slice flagged auth, security, migration, destructive or concurrency still fails. Show the `admitted` paths to the reviewer.
6. Require `PASS`, then move the delivery-only contract out of the worktree scope before Runner prepare, keeping it as attempt evidence at `<worktree>/.agent-state/v4-auto/workers/<task-id>/contract-attempt-<n>.md` (works in any shell; refuses to overwrite existing evidence):
   `node .agents/scripts/move-worker-contract.mjs move <absolute worktree> <task-id> <n>`.
7. Rerun every declared verification command yourself in the worker worktree and retain fresh command, directory, and exit-code evidence.
8. Check each changed path for resume evidence:
   `node .agents/scripts/check-slice-implementation.mjs check <story-id> <slice-id> --resume-path <exact-changed-path>`.
9. Persist the existing two-commit checkpoint through the Runner using a JSON payload containing the validated `worker` object (`worker_report_sha256` is the SHA-256 of the file at `report_path`):
   `node .agents/scripts/v4-story-runner.mjs run <story-id> --expected-head <sha> --operation prepare --input <payload.json>`;
   then repeat with `--operation checkpoint`.

## Shared database resources

The Plan may declare top-level `resources: [backend-test-db, e2e-db]`, using
only names in `.agents/config/hot-paths.json`. Claim reserves that list plus
resources inferred from all slice checks: raw backend test runners (Artisan,
PHPUnit, Pest, or other backend test commands) add `backend-test-db`;
`scripts/local.ps1 test` does not, because it uses a per-checkout test project.
E2E checks (Playwright or `scripts/local.ps1 e2e`) add `e2e-db` automatically.
The contract builder includes the current slice's resources and refuses to
build unless the Story holds them without another active holder. The
pre-dispatch `check-slice` repeats the resource check. `RESOURCE_CONFLICT` or
`RESOURCE_UNDECLARED` stops dispatch; an owner scope-overlap override cannot
bypass a resource lock. Reservations last until registry release.

Story 1-7 gave each checkout its own Compose test project. A concurrency smoke
(2026-11-08: two linked worktrees ran `scripts/local.ps1 test` at the same time
in separate projects, 102/102 passing in each) retired the inferred
`backend-test-db` lock for that wrapper. `e2e-db` stays inferred because
concurrent E2E is unproven. Raw runners keep the lock, and a Plan may still
declare either resource explicitly.

## Heavy test queue

The worker's full suites wait in the machine-wide queue (root `AGENTS.md`, Heavy tests). Before treating a silent worker as stalled, run `node .agents/scripts/heavy-run.mjs status`: a worker whose ticket is queued or running is alive. The same applies to the Lead's reruns in step 7; run them in the background.

## Corrections and stops

The correction loop starts from a `REWORK` policy decision with only open `VALID` findings. P2 policy is advisory: it grants no automatic correction, successor execution, or removal of a human stop, and `CHANGES_REQUIRED` alone never authorizes a fix.

Under explicit maintenance authorization, or under autopilot or chain authorization within the rework budget (recorded as a Lead action; the findings must not be the Lead's own review of a Lead-authored slice), use Runner `prepare-rework` and then `apply-rework` with the fingerprint-bound preview, `action: rework_slice`, and `maintenance_authorization: V4_LITE_REWORK`. Pass the CHANGES_REQUIRED `findings` and, when known, the structured `reviewer`; the metadata commit adds a rework receipt `<slice>-rework-attempt-<n>.json` holding them, which the correction attempt reads. This preserves the prior attempt and reserves new receipt identities, routing the same slice back to `implement_slice` for a separate invocation; it does not perform implementation.

After that durable transition, reopen the same Orca Task with `orca orchestration task-update --status ready --result "<VALID finding IDs>"` and include only `VALID` findings in the correction contract. Allow at most three corrections after initial attempt 1 (attempts 2–4); open VALID findings at attempt 4 yield `HUMAN_REQUIRED`, not another correction. Build each replacement with `--correction-of <prior-report-path> --finding <id>` and preserve prior reports/contracts as evidence, repeating scope, Lead verification, checkpoint, and review for each attempt.

A worker that crashed or exited without `worker_done` is no longer an owner stop: reconcile (`v4-reconcile.mjs`) and redispatch the same Task with its work kept (`claude-worker-transport.md`, liveness; at most 2 restarts per attempt).

Stop and escalate to the owner when the scope gate is not `PASS`, the contract is modified or missing, a local permission/trust/sign-in prompt appears, scope or AC intent is ambiguous, a finding is not `VALID`, or the same failure repeats without progress. Worker `DONE` is evidence only; the Lead still owns scope, checkpoint, verification, review, and the Human Gate.

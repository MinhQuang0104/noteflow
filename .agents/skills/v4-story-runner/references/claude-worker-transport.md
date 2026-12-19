### Claude worker loop operations

Load only for a slice that declares `executor: claude`, from step 4 of
`agy-executor.md`. The bounded delivery, scope gate, corrections and stops in
that file apply unchanged; this file replaces only the Antigravity transport.

The worker is a Claude Code session on `claude-sonnet-5-5` at effort `medium`
(D2 amendment 2026-12-12), pinned in `.agents/scripts/v4-worker-executors.mjs`.
A Story keeps the worker model it started with; a model change is an owner
decision recorded as a D2 amendment, not a per-slice choice.

Observed 2026-12-12 (Story 3.3 slice B, Claude Code v2.1.346, one attempt):
the worker started in `dontAsk` mode with no trust or permission prompt, read
the contract from the one-line send, sent one `escalation` and, after the
Lead's reply, exactly one `worker_done` with matching Task and Dispatch IDs.
The scope gate passed (4 paths, no commits), Lead reruns were green and the
independent review found nothing, so no correction attempt was needed. One
defect: the settings allowed each Plan check verbatim, prose included
(`npm run type-check in frontend`), so the worker could run none of the real
check commands and escalated. The settings now allow only the command inside
each check (below); the Lead still reruns every check in step 7 of
`agy-executor.md`.

The Lead builds the contract once before creating the worker terminal only to
learn `launch.command`, then rebuilds it with the real preamble returned by the
dispatch: the settings file is the same both times, and the second build's
`contract_sha256` is the one recorded.

Delivery recipe, one attempt:

1. Dry-run every verification command once in the worker worktree at the
   dispatch base, as for AGY (`agy-transport.md`, step 2), and create the Orca
   Run and Task if absent, with exactly these commands:
   - `orca orchestration run-create --objective "Story <id> slice <slice>: <one-line slice goal> (Claude worker)" --json`
     returns the Run ID (`run_…`) and binds it to this Lead session;
   - `orca orchestration task-create --run <run-id> --task-title "claude-worker <id>-<slice>" --spec "Story <id> slice <slice>: follow .orca-contract/contract.md in the Story worktree" --json`
     returns the Task ID (`task_…`).
   A correction attempt reuses both IDs (`orca orchestration task-list --json`
   finds the Task by its title). The worktree selector for every `orca`
   command below is `path:<absolute Story worktree path>`.
2. Build the contract (`agy-executor.md`, step 3). Its result carries
   `launch.command`, for example
   `claude --model claude-sonnet-5-5 --effort medium --permission-mode dontAsk --setting-sources user --settings .agent-state/v4-auto/workers/<task-id>/claude-settings-attempt-<n>.json`.
   Use that command verbatim; never add flags or edit the settings file.
3. Start the worker in the worktree (selector `path:<absolute Story worktree path>`):
   `orca terminal create --worktree <explicit selector> --title claude-worker-<task-id> --command "<launch.command>" --json`,
   then `orca terminal wait --for tui-idle`.
4. `orca orchestration dispatch --task <id> --to <handle> --return-preamble`
   without `--inject`, and record the context-only Dispatch ID.
5. The contract file and its SHA-256 are written by the builder at
   `.orca-contract/contract.md`; send exactly one line with
   `orca terminal send --enter`: read and follow that file. Confirm delivery
   through the first structured message or one bounded screen read; never resend
   blindly.
6. Loop `orca orchestration check --wait --types worker_done,escalation,question`;
   process every message, reply, then acknowledge.

Permissions: the session runs in `dontAsk` mode with only the project-independent
user settings plus the per-attempt settings file. Allowed: read tools, Edit and
Write (Claude Code keeps them inside the worktree), `orca orchestration`, the
heavy-queue status, read-only git, and exactly the slice's declared check
commands. A check is prose around a command: `checkCommand` in
`v4-worker-executors.mjs` keeps the leading `npm`, `npx`, `node`, `pwsh`,
`powershell.exe` or `Invoke-Pester` command, drops a trailing `in <dir>`,
`from the Story worktree …` or ` - …` description, and ignores behaviour
statements (`x.spec.ts proves …`). Each command is allowed as written and, with
a directory, as `cd <dir> && <command>`. Also allowed: `node .agents/scripts/run-worker-check.mjs <index> [--tail <n>]`, which runs only the indexed check from `.orca-contract/checks.json`, writes the full output to `.agent-state/v4-auto/workers/<task-id>/logs/attempt-<n>/check-<index>.log` and prints the exit code, up to 20 failure lines and the last 40 lines. The contract tells the worker to use it, and on failure to read the log with Grep or Read offset/limit. The direct check permissions stay as a fallback. The contract is narrow on purpose (slice tasks/ACs, scope, slice risk, obligations) to keep the worker's per-turn context small. Denied: commits, pushes, history and branch changes, `gh`, installs,
other `orca` commands, lifecycle scripts, and web tools. A denied call is not a
prompt: the worker must send an `escalation`. As with AGY, the guardrails that
decide acceptance are the isolated worktree, the contract scope, the mechanical
scope gate and Lead review, not the permission list.

Liveness, the signal table, the mechanical scope gate and the bounded
implement/review loop are those of `agy-transport.md`; read "Antigravity
session" there as "Claude worker session". A correction attempt rebuilds the
contract and settings for the new attempt number; restart the worker with the
new `launch.command` when the settings changed, otherwise send one line into
the same session.

`orca orchestration task-list` and `worker-list` show only the Run bound to the calling terminal: when `.orca-contract/contract.md` exists, `v4-reconcile.mjs` reads `Task ID` and `Run ID` from it and queries `--run <run-id>`; a Task not found that way, or unreadable ids, is `UNKNOWN` (treated as live, never redispatched), never "no worker".

A stopped worker: the Task exists, no `worker_done` arrived and `v4-reconcile.mjs` reports `WORKER_DEAD` (the Task has no `worker_done`, its latest Dispatch (`orca orchestration worker-list --json`, by `taskId`) is not `live` and its terminal handle is absent from `orca terminal list --worktree path:<Story worktree> --json`; `unverifiable` liveness alone does not matter, because a terminal that is gone cannot come back, so no timestamp is needed, and if one exists the 15 minute grace applies; a failing or unparseable Orca call is never dead). Do not discard the worktree. Reopen the same Task, rebuild the contract with `--resume-wip` (it adds a section telling the new session that the uncommitted changes are its earlier work), start a new terminal and Dispatch and supervise as usual. At most 2 restarts per attempt; a third death is `NEEDS_HUMAN`. The scope gate still compares against the original dispatch base.

Worker evidence for the Runner payload is the AGY shape with
`executor: "claude"`; the Runner rejects a `worker.executor` that differs from
the slice's executor.

Review independence: a Lead reviewing a Claude worker's diff counts as an
independent review, as for AGY, because the worker session authored it. The
owner may still ask for a different-vendor Lead (D4) on MEDIUM slices.

### Claude worker loop operations

Load only for a slice that declares a worker executor, from step 4 of
`worker-executor.md`. The bounded delivery, scope gate, corrections and stops in
that file apply; this file holds the transport: terminal delivery, liveness, the
signal table and the correction loop. An `executor: agy` Plan slice is delivered
the same way (the Antigravity transport is archived in
`docs/agent-architecture/archive/agy-transport.md`).

The worker is a Claude Code session on `claude-sonnet-5-6` at effort `medium`
(D2 amendments 2026-12-12 and 2026-12-22), pinned in `.agents/scripts/v4-model-tiers.mjs`.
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
`worker-executor.md`.

The Lead builds the contract once before creating the worker terminal only to
learn `launch.command`, then rebuilds it with the real preamble returned by the
dispatch: the settings file is the same both times, and the second build's
`contract_sha256` is the one recorded.

Delivery recipe, one attempt:

1. Dry-run every verification command once in the worker worktree at the
   dispatch base (record command, directory and exit code; failing assertions are
   acceptable at base, a usage or load error is a contract defect to fix first),
   and create the Orca
   Run and Task if absent, with exactly these commands:
   - `orca orchestration run-create --objective "Story <id> slice <slice>: <one-line slice goal> (Claude worker)" --json`
     returns the Run ID (`run_…`) and binds it to this Lead session;
   - `orca orchestration task-create --run <run-id> --task-title "claude-worker <id>-<slice>" --spec "Story <id> slice <slice>: follow .orca-contract/contract.md in the Story worktree" --json`
     returns the Task ID (`task_…`).
   A correction attempt reuses both IDs (`orca orchestration task-list --json`
   finds the Task by its title). The worktree selector for every `orca`
   command below is `path:<absolute Story worktree path>`.
2. Build the contract (`worker-executor.md`, step 3). Its result carries
   `launch.command`, for example
   `claude --model claude-sonnet-5-6 --effort medium --permission-mode dontAsk --setting-sources user --settings .agent-state/v4-auto/workers/<task-id>/claude-settings-attempt-<n>.json`.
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
Write (Claude Code keeps them inside the worktree), `orca orchestration` (from the Bash or the PowerShell tool; Windows workers often pick PowerShell for `worker_done`), the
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

Liveness: a context-only Dispatch has no Orca liveness projection. The contract
requires the preamble heartbeat cadence. After three consecutive empty waits or
15 minutes without a heartbeat or message, read one bounded screen. Visible
progress means keep waiting; a local prompt means NEEDS_HUMAN. Screen output is
diagnosis, never completion. A crashed or exited worker without `worker_done` is
`WORKER_DEAD` (below).

| Signal | Owner | Action |
|---|---|---|
| Operational question answerable from the contract, BMAD, code or tests without changing AC/scope | Lead | Reply with the cited source |
| Product/AC ambiguity, BMAD conflict, or an answer that would change scope | Human | Reply "stop and report blocked"; classify SPEC_AMBIGUITY or NEEDS_HUMAN_DECISION |
| Technical failure (`escalation`, `worker_done --outcome failed`, failing checks) | Lead | Diagnose from report, diff and rerun checks; correction attempt on the same Task |
| Security, destructive, irreversible, credential, network-install or out-of-scope write need | Human | NEEDS_HUMAN; no correction attempt |
| Crash/exit without `worker_done` (`WORKER_DEAD`) | Lead | Redispatch the same Task with `--resume-wip`, WIP kept; at most 2 restarts per attempt |
| Local permission, trust or sign-in prompt | Human | NEEDS_HUMAN |
| Message for a stale or non-current Dispatch | Lead | Ignore for lifecycle; duplicates follow DUPLICATE_WORKERS |

Bounded implement/review loop: worker attempt -> mechanical scope gate (step 5 of
`worker-executor.md`) -> Lead review -> correction contract on the same Task with
an incremented attempt and a new context-only Dispatch. A `worker_done` sets the
Orca Task `completed`, which only records the worker's claim, and Orca refuses to
dispatch a completed Task (`task_not_startable`); after the review decision the
Lead reopens it with `orca orchestration task-update --status ready --result
"<review finding IDs>"`. Correction contracts carry only VALID findings;
SPEC_AMBIGUITY and NEEDS_HUMAN_DECISION findings go to the human and are named
to the worker only as out of bounds. At most three corrections per Task;
exhaustion is NEEDS_HUMAN. A passing review ends the loop at the existing
finalization/Human Gate; the loop never approves, merges, integrates or marks a
Story done, and worker reports never substitute for Lead review. A correction
attempt rebuilds the contract and settings for the new attempt number; restart
the worker with the new `launch.command` when the settings changed, otherwise
send one line into the same session.

`orca orchestration task-list` and `worker-list` show only the Run bound to the calling terminal: when `.orca-contract/contract.md` exists, `v4-reconcile.mjs` reads `Task ID` and `Run ID` from it and queries `--run <run-id>`; a Task not found that way, or unreadable ids, is `UNKNOWN` (treated as live, never redispatched), never "no worker".

A stopped worker: the Task exists, no `worker_done` arrived and `v4-reconcile.mjs` reports `WORKER_DEAD` (the Task has no `worker_done`, its latest Dispatch (`orca orchestration worker-list --json`, by `taskId`) is not `live` and its terminal handle is absent from `orca terminal list --worktree path:<Story worktree> --json`; `unverifiable` liveness alone does not matter, because a terminal that is gone cannot come back, so no timestamp is needed, and if one exists the 15 minute grace applies; a failing or unparseable Orca call is never dead). Do not discard the worktree. Reopen the same Task, rebuild the contract with `--resume-wip` (it adds a section telling the new session that the uncommitted changes are its earlier work), start a new terminal and Dispatch and supervise as usual. At most 2 restarts per attempt; a third death is `NEEDS_HUMAN`. The scope gate still compares against the original dispatch base.

Worker evidence for the Runner payload has the shape
`executor: "claude"` (or `"agy"` for an old Plan); the Runner rejects a `worker.executor` that differs from
the slice's executor.

Review independence: a Lead reviewing a Claude worker's diff counts as an
independent review, because the worker session authored it. The
owner may still ask for a different-vendor Lead (D4) on MEDIUM slices.

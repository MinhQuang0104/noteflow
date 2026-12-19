---
name: delegate-workers
description: >-
  In a chat session of this project, hand sizable work to cheaper Claude
  workers (Sonnet or Haiku) that run as visible Orca tabs, while the Opus
  session only briefs, waits and reviews. Use by default when a chat task
  needs many tool calls of searching, reading, editing, writing docs or tests,
  or running checks and can be briefed in one self-contained spec; also when
  the owner says "spam agent", "spawn agent", "giao cho agent", "chia việc cho
  agent", "cho Sonnet/Haiku làm", or "chạy song song". Do not use for V4 Story
  slices (the Plan's executor and the V4 Runner decide those), owner
  operations, push/merge/release, or a quick answer or one small edit.
---

# Delegate to visible workers

The owner wants quota saved: the Opus session coordinates and reviews, cheaper
Claude workers do the bulk of the tool calls, and every worker runs where the
owner can watch it.

## Hard rules

- **Visible CLI workers only.** Every worker is a Claude Code CLI session in its
  own Orca terminal tab: launch the terminal first (`orca worktree create ...
  --surface terminal` or `orca agent launch ... --surface terminal`), then run
  `orca orchestration worker-start --terminal <handle>` on it (step 3). Never
  use a plain `worker-start` without `--terminal`, which opens the chat UI, and
  never use the Agent / Task tool (background subagents) to delegate, unless
  the owner asks for it in that conversation.
- **Wait, don't poll.** After starting workers, end the turn. Orca wakes this
  session with `worker_done`, `question` or `escalation`. Never loop
  `check`, `terminal read` or `worker-read` while a worker runs.
- **Workers never** commit, push, merge, open PRs, run owner operations, touch
  `.agent-state/`, or start a full heavy suite (`npm run test:v4`,
  `scripts/local.ps1 test|e2e`, Playwright). The Lead runs at most one heavy
  suite after review, as AGENTS.md "Heavy tests" says.
- **Writes happen in a worker's own worktree**, never in the canonical
  `develop` checkout. Read-only work may reuse an existing worktree
  (`orca agent launch ... --worktree path:<wt>`).
- At most about 4 workers at once.

## When to delegate

Delegate when the task is clear enough to brief in one spec and would cost the
Lead roughly 8+ tool calls: codebase searches and inventories, reading logs or
long files and summarizing, writing or updating tests and docs, mechanical
refactors, a well-specified fix, a second-opinion review of a diff.

Keep it inline when it is a short answer, a single small edit, a decision for
the owner, a security-sensitive or control-plane judgment, or when briefing
would take about as long as doing it. Split independent parts into parallel
workers; keep dependent steps in one worker.

## Model per task

| Work | Model | Flags |
|---|---|---|
| Search, inventory, read and summarize, log triage | Haiku | `--model claude-haiku-5-5` |
| Code, tests, docs, refactors, small-diff review | Sonnet | `--model claude-sonnet-5-5 --effort medium` |
| Hard design or a tricky bug | stay with the Opus Lead, or an Opus worker only if the owner asks | — |

## Procedure

1. **Check state.** Read `.agent-state/active-run.json` (only `IDLE` proceeds
   for control-plane work) and `git status` of the checkout the worker will
   start from. Code work branches from `develop` per `.agents/context/branching.md`.
2. **Write one spec file per worker** in this session's scratchpad (never in
   the repo), from the template below. Make it self-contained: exact paths,
   what is already known, so the worker does not re-explore.
3. **Start** (always a CLI terminal, two stages). First create the worker's
   terminal. For a write task create the worktree with its terminal:

   ```text
   orca worktree create --repo path:<canonical> --name <slug> --base-branch <base> --branch arch/<slug> --setup skip --agent claude --model <id> [--effort medium] --surface terminal --json
   ```

   or, for an existing worktree:

   ```text
   orca agent launch --agent claude --worktree path:<wt> --model <id> --effort medium --surface terminal --json
   ```

   Then find the terminal handle with `orca terminal list --worktree path:<wt>`
   and bind the worker to it:

   ```text
   orca orchestration worker-start --environment local --terminal <handle> --spec-file <spec.md> --task-title "<short title>" --json
   ```

   Do not pass `--model` with `--terminal`: the model was fixed at launch. For
   2–4 workers repeat both stages per worker. If a start fails, do not rerun
   it; follow the receipt (`failedStage`, `next`).
4. **Tell the owner** in one or two lines which workers started (title, model,
   worktree), then end the turn.
5. **On wake.** Answer a `question` with `orca orchestration reply` when the
   spec or the owner's instructions settle it, else ask the owner. For an
   `escalation`, follow the orchestration skill. For `worker_done`, review:
   read the worker's summary, inspect `git -C <worktree> diff --stat` and the
   diff of the files that matter, and rerun the focused checks once yourself.
   Send fixes back with `orca orchestration send --to dispatch:<id>` instead
   of redoing the work. A worker that stops at a usage limit resumes on its own
   after the reset, so do not restart it. If a worker ends its turn without
   `worker_done`, answer it with `orca orchestration send --to dispatch:<id>`.
6. **Report** per worker: outcome, evidence (commands and exit codes), what
   you changed or rejected, open items. Commit, push and the PR stay with the
   Lead under the normal branching rules, after the owner's go-ahead where
   those rules need it.

## Spec template

```markdown
# <title>

Goal: <one sentence: what done looks like>

Context (already known, do not re-derive):
- <facts, paths, line numbers, decisions>

Scope: you may edit only <files or dirs>. Read anything else you need.
Do not: commit, push, open PRs, edit `.agent-state/`, `.agents/`, `.claude/`
or `_bmad-output/` unless listed in Scope, or run full suites (`npm run test:v4`,
`scripts/local.ps1 test|e2e`, Playwright).

Checks to run: <focused commands, or "none">

When done, send worker_done with at most 15 lines: files changed, each check
command with its exit code, anything unfinished or uncertain. Ask with
`orca orchestration ask` instead of guessing when the spec is ambiguous.
```

## Cleanup

Finished workers close their own tabs. A worker worktree stays until its
branch is merged or dropped; remove it (with `orca worktree rm`) only after
the owner agrees.

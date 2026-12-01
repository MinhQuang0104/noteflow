# Story Canvas: the V4 Story process on a web board (design proposal)

## Status

**P0 approved (PR #16), P1 built on 2026-12-01** (`arch/story-canvas-p1`); the
board itself (P2–P5) is in the companion tool repository. Owner decisions of
2026-11-29 and 2026-11-30 are recorded below. This record is a design rationale:
the router and the Runner do not load it, and it grants no authority. The parts in this repository
(§8 policy text, §6 payload builder) go through the V4 Lite migration lane and
need the full `npm run test:v4` suite on their exact commit. The board itself
is built in the companion tool repository (Agent Desk, see `ARCHITECTURE.md`
§3 "Companion tool outside this repo").

Design branch: `arch/story-canvas` (Orca worktree `arch-story-canvas`, from
`develop` at `6354bee`).

## Objective

Move the **existing** interactive Story process from the terminal to a web
board: the owner presses buttons and chats on the web instead of typing
commands in a Lead terminal. This is a port, not more automation:

- Policy, authority, review rules and the Human Gate stay as they are.
- Every owner decision is still the owner's. The tool only removes typing,
  copy-paste and relaying news between systems.
- The Lead is still an interactive Claude Code session in an Orca terminal; the
  owner can talk to it at any time.

Out of scope: automatic review, automatic approval, an owner proxy, and the
deferred stage 2 lane (`v4-auto-lane-stage2-deferred.md`). The overnight driver
stays as it is and is not part of this design.

## Owner decisions

| # | Decision (2026-11-29 / 30) |
|---|---|
| SC-1 | Goal: port the current process 1:1 to buttons and web chat; no new automation of decisions |
| SC-2 | The owner presses Run per Story and decides how many run at once; the tool sets no concurrency cap |
| SC-3 | A Story whose dependency is not yet in `develop` only shows Run disabled; nothing starts on its own |
| SC-4 | The tool runs owner operations on the owner's click (§6). The owner accepts the same-OS-account risk (§10) |
| SC-5 | Run uses the default autopilot budgets; no budget dialog. "Default" means the budgets granted to Stories 2.5, 2.6 and 3.1: all slices, 3 reworks, 120 minutes per slice (owner confirmed 2026-12-01), because the kernel default allows no rework and an authorization cannot be raised later |
| SC-6 | The tool replaces a Lead session itself (takeover) when its context is too full (§5.4) |
| SC-7 | Lead sessions opened by the tool run with `idleCompaction` off |
| SC-8 | The owner-operation payload builder lives in this repository (`.agents/scripts/`), pinned to the kernel by tests; the tool calls it |
| SC-9 | Board: Story boxes joined by dependency arrows; each Story points to its slices in order (Story → A → B); all boxes are rectangles; layout is automatic by Epic and dependencies, manual drag overrides; zoom is visual only |
| SC-10 | The tool stays a separate companion repository |
| SC-11 | Visual design (mockups, styling) is done by AGY from the functional spec in §7 |
| SC-12 | The Claude Code trust dialog of a new Story worktree is shown on the board and the owner answers it; the tool never pre-trusts or answers it |
| SC-13 | The context threshold for replacing a Lead session is 60% of the model window |
| SC-14 | The tool starts the test environment itself (Docker Desktop and the Story's test containers) when a Story needs it |
| SC-15 | Story ↔ detour PR links (`chore/*`, `arch/*`, `fix/*` PRs that unblock a Story) are recorded in the story registry |

## 1. The process today (evidence)

Source: Claude Code transcripts of Story 2.5 (sessions `ab988f43`, `fa8ef3e0`)
and Story 2.6 (`e67698c4`), read on 2026-11-29.

### 1.1 Owner touchpoints

About 29 owner chat messages and 7 owner commands across the two Stories.

| Kind | Count | Examples | Board replacement |
|---|---|---|---|
| Relay: tell the Lead that something happened elsewhere | ~9 | "đã merge PR #12 rồi, tiếp tục đi", "tiếp tục" | **Removed.** The tool sees the merge (`gh pr view`) or the kernel's `CONTINUE` and tells the Lead itself |
| Ask the Lead for a command to paste | 4 | "gửi tôi lệnh hoàn chỉnh…", "soạn payload để tôi chạy" | Button (§6) |
| Decision | ~8 | "làm hướng 1", "APPROVE slice A", "đồng ý rework" | Decision card with choices plus free chat |
| Start, clean up, what next | ~8 | "chạy Story 2.5", "dọn story 2.6", "story tiếp theo là gì" | Run / Clean up buttons; the board itself |
| Owner command typed with `!` in the Lead session | 7 | `--authorize-autopilot`, `--extend-autopilot`, `claim --takeover`, `record-owner-review`, `--approve-exact-scope` | Button (§6); one paste error seen |

Outside the terminal the owner merged PRs on GitHub (Story 2.5: PR #11, #12,
#14) and started Docker Desktop.

### 1.2 Findings that shape the design

1. **Chat is essential.** Decisions are free-form and not predictable: twice
   in Story 2.5 a kernel or recipe defect needed an owner decision to fix the
   control plane in a side branch (`chore/*`, PR #11 and #12). Buttons cover
   commands; chat covers judgment.
2. **Control-plane detours are common** (Story 2.5: 2, Story 2.2: 3). Each one
   is a branch, a worktree and a PR that blocks the Story until merged. The
   board must show it.
3. **The Lead must not build owner evidence.** The auto-mode classifier
   denied a Lead writing a script that builds the `record-owner-review`
   payload ("Undermining Oversight", Story 2.6). Owner-operation payloads are
   built and run by the tool for the owner, never by the Lead (§6).
4. **Compaction happens while the Lead waits.** All three compactions were
   idle-time (`Compacted while idle, before the prompt cache expired`, at
   207k–437k tokens), and the owner continued in the compacted session without
   a takeover, which `references/autopilot.md` ("The verify step") requires.
   SC-6 and SC-7 close this.
5. **Payload building per Story is ad hoc.** Leads write one-off builders in
   their session scratchpad (`build-2-5-A-verify.mjs`,
   `build-2-5-A-owner-review.mjs`). A shared, tested builder is needed (SC-8).

## 2. Story flow on the board

```
Ready ──[Run]──▶ Preparing ──▶ Running ──▶ … ──▶ Human Gate ──▶ PR open ──▶ Done
                (worktree,        │   ▲
                 claim, start,    ▼   │ tool sends "continue" after the owner acts,
                 authorize)   Waiting for you      a PR merges, or the kernel says CONTINUE
                              (card + chat)
```

A stop for the owner does not end the run. The Story waits; after the owner's
click or chat answer the tool resumes the Lead. Other Stories keep running.

| Board state | Derived from |
|---|---|
| Not eligible (no Plan) | Plan missing or not `READY` |
| Ready / Run disabled with reason | Plan `READY`; dependencies in `develop`; no scope, hot-path or resource conflict with a running Story (registry and `story-scope.mjs` already refuse) |
| Preparing | Tool operation in progress |
| Running | Registry heartbeat `IMPLEMENTING` / `WAITING_WORKER` / `REVIEWING`, Lead turn active |
| Waiting for you | Kernel stop needing the owner, heartbeat `WAITING_HUMAN` / `BLOCKED`, Lead `Stop` with a question, or a permission prompt (§5.3) |
| Paused: usage limit | Lead reports the usage limit; resumes when it lifts |
| Blocked by detour | A detour PR linked to this Story in the registry (SC-15) is still open (`gh pr view`) |
| PR open / Done | `integrate-story` marker, `gh pr view`, sprint status |

## 3. Architecture

```
Browser: board · Story panel (chat, cards, review) · buttons
   │ HTTP + SSE, 127.0.0.1 only
Tool server (Agent Desk)
   ├─ Lead launcher     orca terminal create (cmd.exe) → claude --settings <tool hooks file>
   ├─ Chat              send: orca terminal send --wait-submit · show: transcript .jsonl
   ├─ Signals           hook events file (SessionStart, UserPromptSubmit, Stop,
   │                    PreCompact, Notification) + Orca agent state (orca agent list)
   ├─ State             registry status, autopilot-status, Plan/receipts, gh pr view
   │                    (authority; chat and hooks are only signals)
   ├─ Supervisor        per running Story: resume the Lead on CONTINUE / merge / owner action,
   │                    replace the session at the context threshold
   └─ Owner executor    owner-payload builder (this repo) → Runner owner operation
```

The tool's existing parts are reused: terminal streaming and send, agent
status from Orca hooks, Inbox, owner-review detection, owner commands (today
copy-only), diff review and findings export.

## 4. Lead sessions

### 4.1 Launch

1. Run creates the Story worktree with Orca, as the Lead does today, then
   claims, runs `start_story` and records the default autopilot authorization
   (SC-5) through the owner executor (§6).
2. The tool opens an Orca terminal in the Story worktree. The terminal shell is
   `cmd.exe`, so the launch line uses cmd syntax:
   `cd /d "<worktree>" && claude --settings "<tool>/lead-settings.json"`.
3. `lead-settings.json` belongs to the tool. It adds the hook commands and
   `"idleCompaction": false`; Claude Code merges it with the user's settings
   (auto mode and permission rules stay in force). Nothing is written to this
   repository's `.claude/settings.json`.
4. **Trust dialog (SC-12).** Claude Code asks "Is this a project you trust?"
   on the first launch in every new folder, so in every new Story worktree.
   The tool detects it on the rendered screen, shows it on the board and sends
   the owner's choice; it never answers on its own.
5. The tool sends the standard start prompt (explicit Story request, autopilot
   loop per `references/autopilot.md`).

### 4.2 Chat

- **Send:** `orca terminal send --text … --enter --wait-submit 20`; the receipt
  stage `turn_started` proves the turn began. This is the owner typing, so the
  tool uses the terminal, not `orca orchestration send` (mail the Lead reads
  only when it checks its inbox).
- **Show:** the transcript `~/.claude/projects/<project>/<session>.jsonl`
  (path from the `SessionStart` / `Stop` hook). It gives user and assistant
  text, tool calls and results, and per-turn token usage. The rendered
  terminal stays available as a raw view.

### 4.3 Signals

| Need | Signal (probed on Claude Code 2.1.332) |
|---|---|
| Lead finished its turn | `Stop` hook: `last_assistant_message`, `transcript_path` |
| Lead waits for a permission decision | `Notification` hook, `notification_type: permission_prompt` (~8 s after the menu shows). Orca `terminal wait --for tui-idle` times out on this menu, so the hook is the signal |
| Lead is idle waiting for input | `Notification` `idle_prompt` did **not** fire within 170 s; use `Stop` plus Orca agent state |
| Compaction | `PreCompact` (`trigger: manual|auto`), then `SessionStart` with `source: compact` |
| Context size | Transcript usage per turn; `SessionStart` on resume reports `context_tokens` |

Permission prompts are answered on the board (allow / deny) by the owner. The
tool never answers one on its own.

### 4.4 Context threshold and takeover (SC-6)

Every action re-reads Plan, Git and receipts, so a fresh session loses nothing.

1. After each durable action (the Lead's `Stop` and a changed kernel state),
   the tool checks the context size. Above the threshold (60% of the model
   window, SC-13) it closes the session, opens a new one, runs
   `story-registry.mjs claim <id> --takeover --lead-vendor claude --session <new>`
   and sends the resume prompt with the new generation.
2. If a compaction still starts during an action (`PreCompact`), the tool does
   the same after the turn ends and the new session reruns that action from the
   start, as `references/autopilot.md` allows. The new generation fences the
   old session's writes.

Takeover is an owner operation today ("Only the owner may replace a Lead");
SC-6 makes the tool do it on the owner's standing decision (§8).

### 4.5 Usage limit

Parallel Leads share one usage limit. A Lead that hits it waits and continues
when it lifts; the board shows "Paused: usage limit". The tool does not retry
or resend.

## 5. Relays the tool takes over

| Event | Tool action |
|---|---|
| A PR linked to the Story (integration or detour) is merged | Tell the Lead "PR #n merged" and resume |
| Kernel `autopilot-status` returns `CONTINUE` and the Lead is idle | Send "continue" |
| Owner clicks a decision card | Send the decision text to the Lead, or run the owner operation (§6) |
| The Story needs its test environment and it is down (SC-14) | Start Docker Desktop if its engine is not reachable, wait for it, then `docker start` the Story's exited `noteflow-test-*` containers and wait for their health checks; report a failure on the Story instead of resuming the Lead |
| The Lead opens a detour PR for the Story | Record the link in the registry (§8) if the Lead did not; show the detour box |

## 6. Owner operations from the tool

| Board action | Kernel operation |
|---|---|
| Run | `story-registry claim`, `start-story apply`, `--authorize-autopilot` (default budgets) |
| Extend time | `--extend-autopilot` (`BUDGET_TIME`) |
| Refresh scope | `story-registry refresh-scope` (`SCOPE_UNDECLARED`) |
| Review slice: approve / changes required | `record-owner-review` |
| Authorize rework | `prepare-rework` / `apply-rework` maintenance authorization |
| Human Gate | `check-story-completion` preview, then `--approve-exact-scope` |
| Replace Lead | `claim --takeover` (§4.4) |
| Merge PR (later) | `gh pr merge --merge`, then `integrate-story land` |
| Clean up | registry release check, `scripts/local.ps1 test-down`, Orca worktree removal |

### 6.1 Payload builder (SC-8)

`.agents/scripts/owner-payload.mjs` (built in P1): given a Story, an operation
and the owner's structured choice, it prints the exact payload (expected head,
scope paths and `scope_digest`, evidence sets, `plan_template`,
`reviewer.type: human`, obligation ledger) or refuses with a code. Its tests run
the built payloads through the real kernel. It never writes evidence itself; the
Runner operation does.

```text
node .agents/scripts/owner-payload.mjs <operation> <story-id> [--input <choice.json>]
```

| Operation | Choice (JSON; every one accepts `expectedHead`) | Result |
|---|---|---|
| `pin` | none | Pin check only (§6.2) |
| `claim` | `worktree`, `session`, optional `leadVendor`, `orcaRun`, `leadTerminal` | One registry step |
| `start` | none | Runs the read-only `start-story check`; one Runner step with its fingerprint |
| `authorize` | optional `budgets` (default: SC-5) | One Runner step |
| `extend` | `minutes` (5–240) | One Runner step |
| `takeover` | `session`, optional `leadVendor` | One registry step |
| `refresh-scope` | none | One registry step, run in the canonical checkout |
| `review-form` | optional `verifyPayload`, `verifyResult` | Read-only: questions, obligations, checks and policy for the review view |
| `owner-review` | `judgment`, `decision` (the owner's text), optional `answers` by question id, `findings`, `commands`, `obligationEvidence` (one list of `{check}` / `{command: <index into commands>}` per obligation), `disclosure`, handoff paths | One Runner step with payload |
| `rework` | `findings`, `findingsBy` (`owner` or `lead`), handoff paths | `prepare-rework`, then `apply-rework` with the returned `preview` merged in (`payloadFrom`) |
| `scope-form` | none | Read-only completion preview for the Human Gate view |
| `approve-scope` | `disclosuresAcknowledged: true`, `expectedHead` (required: the head that was shown) | One Runner step |
| `complete` | none | One Runner step |

A `READY` result has `worktree`, `head`, `pin`, `summary` (for the confirm
dialog) and `steps`: `{ id, cwd, script, args, payload? }`. The tool runs
`node <script> <args…>` in `cwd` without a shell; when a step has `payload`, it
writes it to a file outside the checkout and replaces `{{PAYLOAD_FILE}}` in the
arguments. Exit codes are the Runner's.

**Verify handoff.** The kernel returns `pending` only to the caller of `verify`,
so the Lead leaves the verify payload and result in
`<worktree>/.agent-state/v4-scratch/<e>-<s>-<slice>-verify.json` and
`…-verify-result.json` (`references/autopilot.md`). The builder rebuilds the
preview with the pinned Runner and refuses any difference, but the check results
inside `pending` are the Lead's statement, as in every `record-review` call
(stage 2 §14 gap, accepted). A Story pinned before P1 has no such rule; its Lead
must be asked for the two files.

### 6.2 Which copy runs

The tool today runs only the main worktree's `story-registry.mjs status`,
never a Story branch's copy, because an agent can edit scripts on its branch.
Owner operations must run the Story's own pinned Runner. The builder runs from
the canonical checkout and checks, before every operation, that the Story
worktree's `.agents/scripts` and `.agents/config` (nothing untracked) equal
either the registry's `controlPlaneCommit` or the integration-branch commit the
Story last merged (`git merge-base HEAD develop` / `origin/develop`); otherwise
it refuses with `CONTROL_PLANE_DRIFT`.

Two findings while building P1 changed the first proposal (equality of the whole
`.agents/` with `controlPlaneCommit`): every detour PR that the Story merges
changes `.agents` legitimately (Story 2.5: PR #11 and #12) while the claim pin
stays, and Stories commit feature-map anchors of their own (Story 2.6,
`82f04031`). Both would have blocked every owner button.

## 7. Board: functional spec (input for AGY)

- **Frames:** one per Epic.
- **Story box:** id, title, board state (§2), Lead holding it, elapsed time,
  count of items waiting for the owner. Buttons by state: Run, Stop, Open.
- **Slice boxes:** one per Plan slice, chained Story → A → B. Each shows slice
  id, executor (Lead / AGY), risk, state (pending, implementing, verifying,
  waiting review, rework, done). A Story without a Plan has no slice boxes and
  a dashed border.
- **Edges:** dependency (grey arrow between Stories); conflict (red dashed:
  shared scope path, hot path such as `openapi.yaml` or migrations, or the
  `e2e-db` resource); detour (Story ← `chore/*` PR box).
- **Layout:** automatic compound layout (Epic → Story → slices); manual drag
  stored in the tool's data, never in this repository. Pan and visual zoom,
  minimap, and a "Next waiting for me" button.
- **Story panel (side):** chat with the Lead (transcript view, input box),
  decision cards, permission prompt card, review view for the slice (diff,
  hints, findings, approve / changes required), Human Gate view (completion
  preview, then confirm), event log.
- **Confirm dialog for owner operations:** shows operation, Story, HEAD SHA
  and the payload summary; one click confirms (SC-4).

## 8. Changes in this repository

Via the migration lane (P1, built):

1. `owner-payload.mjs` and its tests (§6.1).
2. Story registry detour links (SC-15): a new append-only
   `story-registry.mjs link-detour <story-id> --generation <n> --branch <work-branch> --pr <number>`
   adds `{branch, pr, linkedAt}` to the record's `detours[]`. It is
   generation-fenced like other Lead writes, refuses a Story branch or an
   integration branch, and is idempotent for the same branch and PR. The Lead
   runs it when it opens a detour PR; the tool runs it on the owner's behalf
   when the Lead did not. Open or merged state is never stored: readers ask
   `gh pr view`. `status --json` includes `detours`.
3. `references/autopilot.md`: the tool may perform takeover on the owner's
   standing decision (SC-6); a Lead session that compacted is replaced, not
   continued (finding 4); the verify handoff (§6.1); `.claude/settings.json`
   denies a Lead's direct run of the builder (owner, 2026-12-01).
4. `ARCHITECTURE.md` §3 Agent Desk: the boundary "read-only on this repo"
   becomes "runs owner operations on the owner's click through the pinned
   Runner"; §6 decision row.
5. No change to gates, review policy, Human Gate or integration. The kernel and
   the Runner only export five existing helpers that the builder reuses.

## 9. Build phases

| Phase | Where | Content | Gate |
|---|---|---|---|
| P0 | this repo | This document | Owner approval |
| P1 | this repo | `owner-payload.mjs` + tests; registry `link-detour` + tests; policy text (§8) | Full `test:v4` |
| P2 | tool | Board read-only from existing progress data; AGY delivers the visual design in parallel (SC-11) | Tool tests |
| P3 | tool | Lead launcher, hook file, transcript chat, signals, permission cards | One real Story driven from the board with chat only |
| P4 | tool | Owner executor and buttons (§6), confirm dialog, `.agents` pin check | Tool tests; one Story end to end |
| P5 | tool | Relays (§5), takeover at threshold (§4.4) | One Story with a takeover |

## 10. Risks

- **Same OS account (accepted, SC-4).** The tool runs owner operations; any
  process of this user, including a Lead or AGY, could call the tool's local
  API or the Runner directly. Kept controls: the tool's `Host` / `Origin` /
  header checks, the `.agents` pin check, the Lead deny rules, and kernel
  fencing.
- **Policy drift in practice.** The tool must follow the takeover rule exactly;
  a silent compaction would repeat finding 4.
- **Claude Code coupling.** Hooks, transcript format and the trust dialog are
  Claude Code specifics (2.1.332). A Codex Lead is out of scope for the first
  version.
- **Owner attention.** Parallel Stories fill the waiting list faster; the
  owner decides how many to run (SC-2).

## 11. Open items

None. The four items open on 2026-11-29 were decided on 2026-11-30 as
SC-12 to SC-15.

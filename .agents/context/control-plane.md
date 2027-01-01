# V4 Lite control-plane context

Use only for authorized agent/control-plane, orchestration, or worker-contract migration. Define the boundary/responsibilities before changing instructions/contracts; keep runtime state in `.agent-state/`.

Do not alter worker ownership, isolation, dispatch, review, integration, or Human Gate. The Runner is routing glue: one validated action, existing freshness/exact-scope/receipt/recovery/one-action guards, and existing owners for coding, evidence, review, and human approval. A common entry never executes; recovery and implementation recipes are lazy subordinate references.

A kernel change reaches a Story only through the integration branch (`node <kernel>/<script>.mjs`, cwd = the Story worktree; root `AGENTS.md`, Checkout safety).

A control-plane change may drive a Story once the focused tests for the files it touches pass locally; the full `npm run test:v4` runs in CI (`gh workflow run ci.yml --ref <branch>`) and must be green before the owner merges. A change to receipt/Plan validation, the registry, or the verification gate also needs one local full `npm run test:v4` on the exact commit (one green run on the identical tree is enough). No full Windows rerun is required.

Files listed in `.agents/kit.lock.json` are managed by agent-kit: change them there and bring them in with `update`. CI runs `kit-check` and fails on drift; for an urgent local fix, record the file and the reason under `overrides` in the lock, then take the fix back to agent-kit.

Open V3 policy only for affected boundaries; load recovery/failover when observed or authorized.

## Scope policy

`.agents/config/scope-policy.json` (schema `scope-policy-v1`) is the soft-scope policy read by `scope-policy.mjs` from the kernel checkout, never from the worktree being judged. `soft` lists globs for test files that a worker slice may change outside its declared scope (recorded as `scope_gate.admitted`); `hard`, `auth` and every entry of `hot-paths.json` always fail the scope gate; `flaggedRisk` names the canonical Plan risk flags (SECURITY_AUTH, MIGRATION_DESTRUCTIVE, CONCURRENCY_STATE) that turn soft admission off for a slice. A hard rule beats a soft glob. Change the policy only with owner authorization for control-plane work.

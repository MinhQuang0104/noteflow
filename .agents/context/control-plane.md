# V4 Lite control-plane context

Use only for authorized agent/control-plane, orchestration, or worker-contract migration. Define the boundary/responsibilities before changing instructions/contracts; keep runtime state in `.agent-state/`.

Do not alter worker ownership, isolation, dispatch, review, integration, or Human Gate. The Runner is routing glue: one validated action, existing freshness/exact-scope/receipt/recovery/one-action guards, and existing owners for coding, evidence, review, and human approval. A common entry never executes; recovery and implementation recipes are lazy subordinate references.

A Story runs the canonical integration-branch kernel by absolute path (`node <kernel>/<script>.mjs`, cwd = the Story worktree); its branch copy of `.agents/scripts` never executes, so a kernel change reaches a Story only through the integration branch.

Open V3 policy only for affected boundaries; load recovery/failover when observed or authorized.

## Scope policy

`.agents/config/scope-policy.json` (schema `scope-policy-v1`) is the soft-scope policy read by `scope-policy.mjs` from the kernel checkout, never from the worktree being judged. `soft` lists globs for test files that a worker slice may change outside its declared scope (recorded as `scope_gate.admitted`); `hard`, `auth` and every entry of `hot-paths.json` always fail the scope gate; `flaggedRisk` names the canonical Plan risk flags (SECURITY_AUTH, MIGRATION_DESTRUCTIVE, CONCURRENCY_STATE) that turn soft admission off for a slice. A hard rule beats a soft glob. Change the policy only with owner authorization for control-plane work.

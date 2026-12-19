# V4 Lite control-plane context

Use only for authorized agent/control-plane, orchestration, or worker-contract migration. Define the boundary/responsibilities before changing instructions/contracts; keep runtime state in `.agent-state/`.

Do not alter worker ownership, isolation, dispatch, review, integration, or Human Gate. The Runner is routing glue: one validated action, existing freshness/exact-scope/receipt/recovery/one-action guards, and existing owners for coding, evidence, review, and human approval. A common entry never executes; recovery and implementation recipes are lazy subordinate references.

A Story runs the canonical integration-branch kernel by absolute path (`node <kernel>/<script>.mjs`, cwd = the Story worktree); its branch copy of `.agents/scripts` never executes, so a kernel change reaches a Story only through the integration branch.

Open V3 policy only for affected boundaries; load recovery/failover when observed or authorized.

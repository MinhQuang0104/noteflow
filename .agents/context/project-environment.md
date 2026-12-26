# Project environment (NoteFlow)

The commands, pitfalls and examples of this project that the generic V4
references point to. Not an authority source. The commands the kernel itself
reads (child rules, worker deny rules, resource patterns, known noise) are in
`.agents/config/project-checks.json`.

## NoteFlow environment pitfalls

- In Git Bash, set `MSYS_NO_PATHCONV=1` before
  `docker exec -w /workspace/backend …`, or the path is rewritten.
- `scripts/local.ps1 test` and `e2e`, Playwright and `npm run test:v4` wait for
  their turn in the machine-wide heavy test queue.
  A focused e2e run is `scripts/local.ps1 e2e -Spec <file>.spec.ts[:<line>],...`;
  it never counts as the full suite.
- `scripts/local.ps1 test` takes no filter. For a focused backend run, use
  `docker exec -w /workspace/backend <worktree backend-test container> php artisan test --filter=<Name>`.
- A fresh Story worktree needs `npm ci` in `frontend/` (and `tests/e2e/` for
  E2E). The first `local.ps1 test` also builds and starts the per-worktree test
  runtime, so warm it before a 120 s check.

## Payload examples

- `implement_slice` `commands` entry:
  `{ "command": "npm run type-check", "exit_code": 0, "tool": "vue-tsc", "environment": "<checkout, OS, runtime, result>" }`.
- `verify_slice` check spec `argv`:
  `["cmd.exe", "/d", "/s", "/c", "npm", "--prefix", "frontend", "run", "type-check"]`
  (`classification: "static"`, `id: "type-check"`).
- A check longer than the check-spec limit: the full E2E suite, about 16 minutes.
- Owner decision on an AI finding, from Story 4.5 slice A:
  `{"findingsBy":"owner","findings":[{"id":"R1-F-1","class":"VALID",...},{"id":"R1-F-2","class":"NEEDS_HUMAN_DECISION","summary":"...","paths":["frontend/src/stores/noteDrafts.ts"],"owner_decision":{"decision":"keep the rule for Story 4.5","rationale":"move versus delete is planned as a later Story"}},{"id":"R1-F-3","class":"SPEC_AMBIGUITY","summary":"...","paths":["..."],"resolution":{"decision":"...","rationale":"..."}}]}`

## Shared database resources

The resource names are `backend-test-db` and `e2e-db`. Raw backend test runners
(Artisan, PHPUnit, Pest, or other backend test commands) add `backend-test-db`;
`scripts/local.ps1 test` does not, because it uses a per-checkout test project.
E2E checks (Playwright or `scripts/local.ps1 e2e`) add `e2e-db` automatically.

Story 1-7 gave each checkout its own Compose test project. A concurrency smoke
(2026-11-08: two linked worktrees ran `scripts/local.ps1 test` at the same time
in separate projects, 102/102 passing in each) retired the inferred
`backend-test-db` lock for that wrapper. `e2e-db` stays inferred because
concurrent E2E is unproven. Raw runners keep the lock, and a Plan may still
declare either resource explicitly.

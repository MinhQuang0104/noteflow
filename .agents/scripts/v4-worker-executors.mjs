// Worker executors a validated schema-v2 slice may declare besides `lead`.
// `agy` (Antigravity) stays valid for historical Plans and receipts; `claude`
// is a Claude Code worker session (D2 amendment 2026-12-12). Both share the
// same bounded delivery: contract, Orca context-only dispatch, mechanical
// scope gate, Lead verification and review. Reason codes keep their `AGY_`
// prefix for compatibility with recorded evidence.

import { loadProjectChecks } from './project-checks.mjs'
import { MODEL_TIERS } from './v4-model-tiers.mjs'

export const WORKER_EXECUTORS = Object.freeze(['agy', 'claude'])
export const SLICE_EXECUTORS = Object.freeze(['lead', ...WORKER_EXECUTORS])

export function isWorkerExecutor(executor) {
  return WORKER_EXECUTORS.includes(executor)
}

// The Claude worker's model and effort are pinned here, not chosen in an app,
// so the launch command and the contract name the same model.
export const CLAUDE_WORKER = Object.freeze({
  model: MODEL_TIERS.claude_worker.model,
  effort: MODEL_TIERS.claude_worker.effort,
})

export function workerRuntimeLabel(executor) {
  if (executor === 'claude') return `Claude Code worker (${CLAUDE_WORKER.model}, effort ${CLAUDE_WORKER.effort})`
  return 'V3.2 Antigravity loop'
}

export function workerDisplayName(executor) {
  return executor === 'claude' ? 'Claude worker' : 'AGY'
}

// Permission settings for one Claude worker attempt. The session runs with
// `--permission-mode dontAsk`, so anything not allowed here is denied instead
// of prompting: a denial is an `escalation`, never a keystroke from the Lead.
// Deny rules win over every allow, including user settings. The project's own
// rules (`workerDeny` in project-checks.json) sit between the two kernel lists.
const CLAUDE_WORKER_DENY = Object.freeze([
  'Bash(git commit*)', 'Bash(git push*)', 'Bash(git reset*)', 'Bash(git checkout*)', 'Bash(git switch*)',
  'Bash(git stash*)', 'Bash(git clean*)', 'Bash(git rebase*)', 'Bash(git merge*)', 'Bash(git restore*)',
  'Bash(git rm*)', 'Bash(git mv*)', 'Bash(git tag*)', 'Bash(git branch*)', 'Bash(git worktree*)', 'Bash(git config*)',
  'Bash(gh *)', 'Bash(rm -rf*)', 'Bash(npm install*)',
])
const CLAUDE_WORKER_DENY_AFTER_PROJECT = Object.freeze([
  'Bash(orca terminal *)', 'Bash(orca worktree *)', 'Bash(orca agent *)',
  'Bash(node .agents/scripts/v4-story-runner.mjs*)', 'Bash(node .agents/scripts/story-registry.mjs*)',
  'Bash(node .agents/scripts/integrate-story.mjs*)', 'Bash(node .agents/scripts/release.mjs*)',
  'Bash(node *owner-payload.mjs*)', 'Bash(node .agents/scripts/move-worker-contract.mjs*)',
  'Bash(node .agents/scripts/build-worker-contract.mjs*)', 'Bash(node .agents/scripts/lead-payload.mjs*)',
  'PowerShell(git commit*)', 'PowerShell(git push*)', 'PowerShell(git reset*)', 'PowerShell(git checkout*)',
  'PowerShell(git stash*)', 'PowerShell(git clean*)', 'PowerShell(gh *)', 'PowerShell(Remove-Item*)',
  'PowerShell(node *owner-payload.mjs*)',
  'WebFetch', 'WebSearch',
])

// A Plan check is written as prose around a command: "npm run lint in
// <dir>", "npm test from the Story worktree after the slice checkpoint - the
// full suite passes ...", or a behaviour statement such as "a.spec.ts proves
// ...". Only the command is
// a permission: allowing the prose verbatim matched nothing the worker could
// run (Story 3.3 slice B pilot, 2026-12-12). Returns { command, cwd } or null.
const CHECK_COMMAND_HEAD = /^(npm|npx|node|pwsh|powershell\.exe|Invoke-Pester)\s/
const CHECK_COMMAND_CWD = / in ((?:[\w.-]+\/)*[\w.-]+)$/

export function checkCommand(check) {
  if (typeof check !== 'string' || /[\r\n]/.test(check)) return null
  let text = check.trim()
  const prose = text.indexOf(' - ')
  if (prose !== -1) text = text.slice(0, prose)
  text = text.replace(/ from the Story worktree\b.*$/, '')
  let cwd = null
  const inDir = CHECK_COMMAND_CWD.exec(text)
  if (inDir) {
    cwd = inDir[1]
    text = text.slice(0, inDir.index)
  }
  text = text.trim()
  if (!CHECK_COMMAND_HEAD.test(text) || / and /.test(text) || cwd?.split('/').includes('..')) return null
  return { command: text, cwd }
}

function checkPermissions({ command, cwd }) {
  const rules = [`Bash(${command})`, `PowerShell(${command})`]
  if (cwd) rules.push(`Bash(cd ${cwd} && ${command})`, `PowerShell(cd ${cwd}; ${command})`)
  return rules
}

export function claudeWorkerSettings(checks) {
  const commands = checks.map(checkCommand).filter(Boolean)
  return {
    permissions: {
      defaultMode: 'dontAsk',
      allow: [...new Set([
        'Read', 'Glob', 'Grep', 'Edit', 'Write',
        'Bash(orca orchestration *)', 'PowerShell(orca orchestration *)',
        'Bash(node .agents/scripts/heavy-run.mjs status*)',
        'Bash(node .agents/scripts/run-worker-check.mjs*)', 'PowerShell(node .agents/scripts/run-worker-check.mjs*)',
        'Bash(git status*)', 'Bash(git diff*)', 'Bash(git log*)', 'Bash(git show*)',
        ...commands.flatMap(checkPermissions),
      ])],
      deny: [...CLAUDE_WORKER_DENY, ...loadProjectChecks().workerDeny, ...CLAUDE_WORKER_DENY_AFTER_PROJECT],
    },
  }
}

// One shell line, no quoting: the settings path is repo-relative and has no spaces.
export function claudeWorkerCommand(settingsPath) {
  return `claude --model ${CLAUDE_WORKER.model} --effort ${CLAUDE_WORKER.effort} --permission-mode dontAsk --setting-sources user --settings ${settingsPath}`
}

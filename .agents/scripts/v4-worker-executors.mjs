// Worker executors a validated schema-v2 slice may declare besides `lead`.
// `agy` (Antigravity) stays valid for historical Plans and receipts; `claude`
// is a Claude Code worker session (D2 amendment 2026-12-12). Both share the
// same bounded delivery: contract, Orca context-only dispatch, mechanical
// scope gate, Lead verification and review. Reason codes keep their `AGY_`
// prefix for compatibility with recorded evidence.

export const WORKER_EXECUTORS = Object.freeze(['agy', 'claude'])
export const SLICE_EXECUTORS = Object.freeze(['lead', ...WORKER_EXECUTORS])

export function isWorkerExecutor(executor) {
  return WORKER_EXECUTORS.includes(executor)
}

// The Claude worker's model and effort are pinned here, not chosen in an app,
// so the launch command and the contract name the same model.
export const CLAUDE_WORKER = Object.freeze({
  model: 'claude-sonnet-5-5',
  effort: 'medium',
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
// Deny rules win over every allow, including user settings.
const CLAUDE_WORKER_DENY = Object.freeze([
  'Bash(git commit*)', 'Bash(git push*)', 'Bash(git reset*)', 'Bash(git checkout*)', 'Bash(git switch*)',
  'Bash(git stash*)', 'Bash(git clean*)', 'Bash(git rebase*)', 'Bash(git merge*)', 'Bash(git restore*)',
  'Bash(git rm*)', 'Bash(git mv*)', 'Bash(git tag*)', 'Bash(git branch*)', 'Bash(git worktree*)', 'Bash(git config*)',
  'Bash(gh *)', 'Bash(rm -rf*)', 'Bash(npm install*)', 'Bash(composer require*)', 'Bash(composer install*)',
  'Bash(orca terminal *)', 'Bash(orca worktree *)', 'Bash(orca agent *)',
  'Bash(node .agents/scripts/v4-story-runner.mjs*)', 'Bash(node .agents/scripts/story-registry.mjs*)',
  'Bash(node .agents/scripts/integrate-story.mjs*)', 'Bash(node .agents/scripts/release.mjs*)',
  'Bash(node *owner-payload.mjs*)', 'Bash(node .agents/scripts/move-worker-contract.mjs*)',
  'Bash(node .agents/scripts/build-worker-contract.mjs*)',
  'PowerShell(git commit*)', 'PowerShell(git push*)', 'PowerShell(git reset*)', 'PowerShell(git checkout*)',
  'PowerShell(git stash*)', 'PowerShell(git clean*)', 'PowerShell(gh *)', 'PowerShell(Remove-Item*)',
  'PowerShell(node *owner-payload.mjs*)',
  'WebFetch', 'WebSearch',
])

export function claudeWorkerSettings(checks) {
  const commands = [...new Set(checks.filter(item => typeof item === 'string' && item.trim() && !/[\r\n]/.test(item)))]
  return {
    permissions: {
      defaultMode: 'dontAsk',
      allow: [
        'Read', 'Glob', 'Grep', 'Edit', 'Write',
        'Bash(orca orchestration *)',
        'Bash(node .agents/scripts/heavy-run.mjs status*)',
        'Bash(git status*)', 'Bash(git diff*)', 'Bash(git log*)', 'Bash(git show*)',
        ...commands.flatMap(command => [`Bash(${command})`, `PowerShell(${command})`]),
      ],
      deny: [...CLAUDE_WORKER_DENY],
    },
  }
}

// One shell line, no quoting: the settings path is repo-relative and has no spaces.
export function claudeWorkerCommand(settingsPath) {
  return `claude --model ${CLAUDE_WORKER.model} --effort ${CLAUDE_WORKER.effort} --permission-mode dontAsk --setting-sources user --settings ${settingsPath}`
}

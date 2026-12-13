import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = relative => readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8').replace(/\s+/g, ' ')

test('authority keeps the one-successor rule outside autopilot', () => {
  // P3 once replaced this sentence instead of qualifying it, leaving AGENTS.md
  // silent about successor execution when no autopilot authorization exists.
  const agents = read('AGENTS.md')
  assert.match(agents, /without that authorization, one invocation may persist one successor but never execute it/)
  assert.match(agents, /`complete_story`, owner review and Human Gate stay manual/)
  const router = read('.agents/routing/task-router.md')
  assert.match(router, /must stop before executing it unless `autopilot-status` returns `CONTINUE`/)
})

test('autopilot allowlist keeps git read-only except for work branch pushes', () => {
  const reference = read('.agents/skills/v4-story-runner/references/autopilot.md')
  assert.doesNotMatch(reference, /"Bash\(git \*\)"/)
  for (const command of ['reset', 'clean', 'stash', 'commit']) {
    assert.doesNotMatch(reference, new RegExp(`"Bash\\(git ${command}`), command)
  }
  assert.match(reference, /"Bash\(git push origin feature\/\*\)"/)
  assert.match(reference, /"Bash\(orca terminal \*\)"/)
  const codexGit = [...reference.matchAll(/prefix_rule\(pattern=\["git", ([^\]]*)\]/g)].map(match => match[1])
  assert.ok(codexGit.length > 0)
  for (const tail of codexGit) {
    assert.match(tail, /^"(status|diff|log|show|rev-parse|ls-files|merge-base)"$|^"worktree", "list"$/, tail)
  }
  assert.match(reference, /prefix_rule\(pattern=\["orca", "terminal"\], decision="allow"\)/)
  assert.match(reference, /prefix_rule\(pattern=\["node", "\.agents\/scripts\/story-registry\.mjs"\], decision="allow"\)/)
})

test('a held registry mutation lock is reported, never deleted by a Lead', () => {
  const reference = read('.agents/skills/v4-story-runner/references/autopilot.md')
  assert.match(reference, /`REGISTRY_MUTATION_LOCKED`[\s\S]{0,200}never delete the lock yourself/)
  assert.match(reference, /Only the owner removes it/)
})

test('the shared claim lock is adjacent to the Story lock and remains owner-only', () => {
  const reference = read('.agents/skills/v4-story-runner/references/autopilot.md')
  const storyLock = reference.indexOf('<git-common-dir>/noteflow-v4-runs/story-<story-id>.lock')
  const scopeLock = reference.indexOf('<git-common-dir>/noteflow-v4-runs/scope.lock')
  assert.ok(storyLock >= 0 && scopeLock > storyLock && scopeLock - storyLock < 700)
  const paragraph = reference.slice(scopeLock, reference.indexOf('Only the owner may replace a Lead:', scopeLock))
  assert.match(paragraph, /claim critical section/)
  assert.match(paragraph, /held lock yields `REGISTRY_MUTATION_LOCKED`/)
  assert.match(paragraph, /the Lead reports it and stops/)
  assert.match(paragraph, /never removes the lock/)
  assert.match(paragraph, /Only the owner removes it after confirming no claim is running/)
})

test('committed Claude settings equal the documented autopilot allowlist', () => {
  const raw = relative => readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8')
  const documented = JSON.parse(/Claude Code `\.claude\/settings\.json`[\s\S]*?```json\s*([\s\S]*?)```/
    .exec(raw('.agents/skills/v4-story-runner/references/autopilot.md'))[1])
  const settings = JSON.parse(raw('.claude/settings.json'))
  assert.deepEqual(settings, documented)
  for (const entry of settings.permissions.allow) {
    if (entry.startsWith('Bash(git push origin ')) {
      assert.match(entry, /^Bash\(git push origin (feature|docs|chore|arch|fix)\/\*\)$/, entry)
    } else if (entry.startsWith('Bash(git ')) {
      assert.match(entry, /^Bash\(git (status|diff|log|show|rev-parse|ls-files|merge-base|worktree list) \*\)$/, entry)
    }
  }
  const expectedDeny = [
    'Bash(gh pr merge*)',
    'Bash(git push * develop*)',
    'Bash(git push * main*)',
    'Bash(git push * prod*)',
    'Bash(git push --force*)',
    'Bash(git push -f*)',
    'Bash(git push * --force*)',
    'Bash(git push *:*)',
    'Bash(git push *+*)',
    'Bash(git push *--all*)',
    'Bash(git push *--mirror*)',
    'Bash(git push *--delete*)',
    'Bash(git push * -d *)',
    'Bash(git push *--tags*)',
    'Bash(git push * -f*)',
    'Bash(node *owner-payload.mjs*)',
    'PowerShell(node *owner-payload.mjs*)',
    'Bash(node *v4-chain.mjs*)',
    'PowerShell(node *v4-chain.mjs*)',
    'Bash(node *v4-ai-reviewer.mjs*)',
    'PowerShell(node *v4-ai-reviewer.mjs*)',
    // PB-3 (2026-12-12): the phase-boundary waiver is an owner operation.
    'Bash(node *story-registry.mjs allow-same-session*)',
    'PowerShell(node *story-registry.mjs allow-same-session*)'
  ]
  assert.deepEqual(settings.permissions.deny, expectedDeny)
})

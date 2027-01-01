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
  // P4: the one extra allow is the absolute canonical-kernel form of the documented relative `node .agents/scripts/*` rule.
  const kernelRule = 'Bash(node */.agents/scripts/*)'
  assert.equal(settings.permissions.allow.filter(entry => entry === kernelRule).length, 1)
  assert.deepEqual({ ...settings, permissions: { ...settings.permissions, allow: settings.permissions.allow.filter(entry => entry !== kernelRule) } }, documented)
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
    'Bash(node *v4-chain.mjs authorize*)',
    'PowerShell(node *v4-chain.mjs authorize*)',
    'Bash(node *v4-chain.mjs reject*)',
    'PowerShell(node *v4-chain.mjs reject*)',
    'Bash(node *v4-chain.mjs revoke*)',
    'PowerShell(node *v4-chain.mjs revoke*)',
    'Bash(node *v4-ai-reviewer.mjs*)',
    'PowerShell(node *v4-ai-reviewer.mjs*)',
    // PB-3 (2026-12-12): the phase-boundary waiver is an owner operation.
    'Bash(node *story-registry.mjs allow-same-session*)',
    'PowerShell(node *story-registry.mjs allow-same-session*)',
    'PowerShell(gh pr merge*)',
    'Bash(git push)',
    'PowerShell(git push)',
    'Bash(git push origin)',
    'PowerShell(git push origin)',
    'PowerShell(git push * develop*)',
    'PowerShell(git push * main*)',
    'PowerShell(git push * prod*)',
    'PowerShell(git push --force*)',
    'PowerShell(git push -f*)',
    'PowerShell(git push * --force*)',
    'PowerShell(git push * -f*)',
    'Bash(git push *:**)',
    'PowerShell(git push *:**)',
    'PowerShell(git push *+*)',
    'PowerShell(git push *--all*)',
    'PowerShell(git push *--mirror*)',
    'PowerShell(git push *--delete*)',
    'Bash(git push -d *)',
    'PowerShell(git push -d *)',
    'PowerShell(git push * -d *)',
    'PowerShell(git push *--tags*)'
  ]
  assert.deepEqual(settings.permissions.deny, expectedDeny)
})

// Night chain C5: the chain lane prose that the kernel and the settings rely on.
test('AGENTS.md and the references state the night chain lane without weakening the Human Gate', () => {
  const agents = read('AGENTS.md')
  assert.match(agents, /automatic approval, generic continuation, automatic review-to-done, and automatic V3 fallback stay disabled outside a chain authorization/)
  assert.match(agents, /Night chain lane: under a valid owner chain authorization/)
  assert.match(agents, /the Human Gate moves to `PROVISIONAL_DONE`, then the owner's approval later, and is never skipped/)
  assert.match(agents, /never push or merge `develop`, `main` or `prod`, and never record `human` evidence/)
  const autopilot = read('.agents/skills/v4-story-runner/references/autopilot.md')
  for (const pattern of [/## Night chain/, /`AI_REVIEW_REQUIRED`/, /v4-chain\.mjs\s+record-complete <id>/, /promote --through <id>/, /`REVOKED`/, /`approver_type: 'human'` anywhere/, /never uses the owner waiver/]) assert.match(autopilot, pattern)
  const payloads = read('.agents/skills/v4-story-runner/references/runner-payloads.md')
  for (const pattern of [/type: 'ai_reviewer'/, /resolution: \{ decision, rationale \}/, /review-commands\.json/]) assert.match(payloads, pattern)
  assert.match(read('.agents/context/branching.md'), /Promote flow/)
  const architecture = read('.agents/docs/ARCHITECTURE.md')
  for (const file of ['v4-chain.mjs', 'v4-chain-authorization.mjs', 'v4-ai-reviewer.mjs', 'v4-plan-maintenance.mjs', 'v4-chain-anchors.mjs', 'v4-overnight-chain.mjs', 'ai-reviewer-settings.json']) assert.ok(architecture.includes(file), file)
})

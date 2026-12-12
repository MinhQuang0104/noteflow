import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createCompletionFixture } from './completion-fixture.mjs'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { frontmatter } from './check-story-plan.mjs'
import { allowSameSession, claimStory } from './story-registry.mjs'
import { phaseBoundary } from './v4-story-runner.mjs'

export const RUNNER = fileURLToPath(new URL('./v4-story-runner.mjs', import.meta.url))

export function runCli(root, args) {
  if (args[0] === 'autopilot-status' && !args.includes('--lead-generation')) args = [...args, '--lead-generation', '1']
  if (args[0] === 'autopilot-status' && !args.includes('--session')) args = [...args, '--session', FIXTURE_SESSION]
  return spawnSync(process.execPath, [RUNNER, ...args], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    env: fixtureEnv()
  })
}

// The Lead session fixtures bind at the current phase boundary.
export const FIXTURE_SESSION = 'fixture'

// Tests may run inside Claude Code; its session id must not reach the CLI.
export function fixtureEnv(extra = {}) {
  const env = { ...process.env, ...extra }
  if (!Object.hasOwn(extra, 'CLAUDE_CODE_SESSION_ID')) delete env.CLAUDE_CODE_SESSION_ID
  return env
}

// Claim, then bind the claiming session to the current phase boundary with
// the owner's one-boundary waiver (PB-3), so status tests reach CONTINUE.
export function claimAtBoundary(root, storyId = '9.1', worktree = root) {
  const claimed = claimStory(root, storyId, { worktree, leadVendor: 'codex', session: FIXTURE_SESSION })
  assert.equal(claimed.status, 'APPLIED', JSON.stringify(claimed))
  const boundary = phaseBoundary(frontmatter(readFileSync(path.join(worktree, `_bmad-output/implementation-artifacts/story-${storyId.replace('.', '-')}-plan.md`), 'utf8')))
  if (!boundary) return claimed
  const waived = allowSameSession(root, storyId, { action: 'allow_same_session', story_id: storyId, boundary })
  assert.equal(waived.status, 'APPLIED', JSON.stringify(waived))
  return waived
}

export const PLAN = '_bmad-output/implementation-artifacts/story-9-1-plan.md'

export const autopilotInput = (budgets = { max_slices: 2, max_rework_per_slice: 1, max_minutes_per_slice: 30 }) =>
  ({ action: 'authorize_autopilot', story_id: '9.1', budgets, lead_vendor: 'codex' })

export function prepareFinalizeAutopilotFixture() {
  const f = createCompletionFixture()
  f.write(PLAN, f.readPlan().replace('kind: "complete_story"', 'kind: "finalize_story"'))
  f.git('add', PLAN)
  f.git('commit', '-qm', 'prepare autopilot status fixture')
  f.refreshHead()
  claimAtBoundary(f.root)
  return f
}

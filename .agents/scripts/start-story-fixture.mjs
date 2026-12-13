import { chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { inspectStory, normativeDigest } from './check-artifact-contract.mjs'

export const STORY = 'docs/story.md'
export const PLAN = '_bmad-output/implementation-artifacts/story-9-1-plan.md'
export const SPRINT = '_bmad-output/implementation-artifacts/sprint-status.yaml'
export const EPIC = 'docs/product/epics.md'
export const POINTER = '.agent-state/active-run.json'
export const digest = value => 'sha256:' + createHash('sha256').update(value).digest('hex')
export const git = (root, ...args) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.trim()
}
function yaml(value, indent = 0) {
  const pad = ' '.repeat(indent)
  if (Array.isArray(value)) return value.length ? '\n' + value.map(item => `${pad}- ${yaml(item, indent + 2).trimStart()}`).join('\n') : '[]'
  if (value && typeof value === 'object') return (indent ? '\n' : '') + Object.entries(value).map(([k, v]) => {
    const item = yaml(v, indent + 2)
    return `${pad}${k}:${item.startsWith('\n') ? item : ' ' + item}`
  }).join('\n')
  return JSON.stringify(value)
}
export function fixture(t, status = 'backlog') {
  const root = mkdtempSync(path.join(tmpdir(), 'v4-start-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const write = (file, text) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text) }
  const hook = text => { write('.git/hooks/pre-commit', text); chmodSync(path.join(root, '.git/hooks/pre-commit'), 0o755) }
  const read = file => readFileSync(path.join(root, file), 'utf8')
  git(root, 'init', '-q')
  git(root, 'config', 'user.name', 'Test')
  git(root, 'config', 'user.email', 'test@example.com')
  git(root, 'config', 'core.autocrlf', 'false')
  write('.gitignore', '.agent-state/\n')
  write(POINTER, JSON.stringify({ schemaVersion: 1, status: 'IDLE', activeRunId: null, storyId: null }))
  write(STORY, `---\nstory_id: "9.1"\ntitle: Fresh story\nstatus: ${status}\n---\n# Story 9.1\n<!-- v4:story:start -->\nKeep a draft.\n<!-- v4:story:end -->\n<!-- v4:ac:start -->\n- AC-1: Keep the draft on retry.\n<!-- v4:ac:end -->\n<!-- v4:tasks:start -->\n- [ ] T-1 [AC-1]: Implement drafts.\n- [ ] T-2 [AC-1]: Verify retry.\n<!-- v4:tasks:end -->\n<!-- v4:readiness:start -->\n- result: READY\n- dependencies: Story 8.1\n<!-- v4:readiness:end -->\n`)
  write(SPRINT, `development_status:\n  epic-9: backlog\n  8-1-prerequisite: done\n  9-1-fresh: ${status}\n`)
  write(EPIC, '### Story 9.1: Fresh story\n\nKeep the draft.\n\n### Story 9.2: Later\n')
  const storyDigest = normativeDigest(inspectStory(read(STORY)))
  const plan = { schema_version: 2, story_id: '9.1', story: { path: STORY, normative_digest: storyDigest },
    upstream_epic: { path: EPIC, section_digest: digest(read(EPIC).split('### Story 9.2:')[0]) },
    sprint_key: '9-1-fresh', lifecycle_snapshot: status, execution_status: 'ready-for-dev', current_slice: 'A',
    slices: [{ id: 'A', status: 'pending', task_refs: ['T-1'], depends_on: [] }, { id: 'B', status: 'pending', task_refs: ['T-2'], depends_on: ['A'] }],
    blockers: [], unresolved_questions: [],
    planning_approval: { decision: 'APPROVED', scope: 'planning', story_normative_digest: storyDigest, approved_at: '2026-09-26T12:00:00Z' },
    readiness: { status: 'READY', story_normative_digest: storyDigest, dependency_sprint_keys: ['8-1-prerequisite'] },
    next_action: { kind: 'start_story', target: 'story' } }
  const save = () => write(PLAN, '---\n' + yaml(plan) + '\n---\n')
  const commit = () => { git(root, 'add', '.'); git(root, 'commit', '--allow-empty', '-qm', 'fixture'); return git(root, 'rev-parse', 'HEAD') }
  save()
  return { root, plan, write, hook, read, save, commit, head: commit() }
}


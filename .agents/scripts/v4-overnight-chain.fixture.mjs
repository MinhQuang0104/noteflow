import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { loadBranching } from './branching.mjs'
import { CHAIN_AUTHORIZATION_PATH } from './v4-chain-authorization.mjs'
import { runChain } from './v4-overnight-chain.mjs'

// Night chain test fixture: the chain driver with real git and every external (claude, orca, docker, the registry, the Runner and
// the AI reviewer) replaced by a scripted double. Shared by v4-overnight-chain.test.mjs and v4-overnight-chain.e2e.test.mjs.


export const PLAN = id => `_bmad-output/implementation-artifacts/story-${id.replace('.', '-')}-plan.md`
export const NOW = new Date('2026-12-13T01:00:00Z')
export const ok = (stdout, status = 0) => ({ status, stdout: `${stdout}\n`, stderr: '', error: null })

export function sh(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true })
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`)
  return result.stdout.trim()
}

// `slices` (optional) lists the Plan slices as { id, executor, paths, dependsOn }; without it the Plan has the one lead slice A over `file`.
export function planText(id, key, { dependsOn = [], file, slices }) {
  const body = (slices ?? [{ id: 'A', paths: [file] }]).map(slice => `  - id: ${slice.id}\n    status: pending\n${slice.executor ? `    executor: ${slice.executor}\n` : ''}${slice.dependsOn?.length ? `    depends_on: [${slice.dependsOn.join(', ')}]\n` : ''}    scope:\n      paths: [${slice.paths.join(', ')}]\n`).join('')
  return `---\nschema_version: 2\nstory_id: "${id}"\nsprint_key: ${key}\nreadiness:\n  status: READY\n  dependency_sprint_keys: [${dependsOn.join(', ')}]\nrisk:\n  level: HIGH\n  flags: [SECURITY]\ncurrent_slice: A\nslices:\n${body}next_action:\n  kind: implement_slice\n  target: A\n---\n# Plan ${id}\n`
}

export const DEFAULT_STORIES = [{ id: '9.1', key: '9-1-one', file: 'backend/app/F1.php' }, { id: '9.2', key: '9-2-two', file: 'backend/app/F2.php', dependsOn: ['9-1-one'] }]

// `maps` (optional) replaces the single feature map `f` covering every Story file: [{ id, covered_paths }], one enabled recipe each.
export function world(t, { stories = DEFAULT_STORIES, develop = {}, deadlineHours = 7, maps } = {}) {
  const base = mkdtempSync(path.join(tmpdir(), 'chain-run-'))
  const root = path.join(base, 'canon'), chainRoot = path.join(base, 'chain'), wtDir = path.join(base, 'wt')
  mkdirSync(root, { recursive: true }); mkdirSync(wtDir, { recursive: true })
  const write = (cwd, relative, text) => { mkdirSync(path.dirname(path.join(cwd, relative)), { recursive: true }); writeFileSync(path.join(cwd, relative), text) }
  sh(root, 'init', '-q', '-b', 'develop')
  for (const [key, value] of [['user.name', 'Chain Test'], ['user.email', 'chain@example.invalid'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) sh(root, 'config', key, value)
  write(root, '.gitignore', '.agent-state/\n')
  write(root, '.agents/config/overnight-settings.json', '{"permissions":{"allow":[],"deny":[]}}')
  const featureMaps = maps ?? [{ id: 'f', covered_paths: stories.map(story => story.file) }]
  write(root, '.agents/verification/registry.json', JSON.stringify({ schema_version: 1, recipes: featureMaps.map(item => ({ featureId: item.id, path: `.agents/verification/${item.id}.json`, enabled: true })) }))
  for (const item of featureMaps) {
    write(root, `.agents/verification/${item.id}.json`, JSON.stringify({ featureId: item.id, featureMap: `.agents/features/${item.id}.json`, checks: [] }))
    const map = { schema_version: 2, id: item.id, covered_paths: item.covered_paths, anchor_blobs: Object.fromEntries(item.covered_paths.map(file => [file, 'a'.repeat(40)])) }
    write(root, `.agents/features/${item.id}.json`, `${JSON.stringify(map, null, 2)}\n`)
  }
  write(root, 'shared.txt', 'base\n')
  write(root, '_bmad-output/implementation-artifacts/sprint-status.yaml', `development_status:\n  epic-9: in-progress\n${stories.map(story => `  ${story.key}: ready-for-dev\n`).join('')}`)
  for (const story of stories) write(root, PLAN(story.id), planText(story.id, story.key, story))
  sh(root, 'add', '-A'); sh(root, 'commit', '-qm', 'develop base')
  sh(root, 'worktree', 'add', '-q', '-b', 'chain', chainRoot, 'develop')
  const authorization = { schema_version: 1, chain_id: 'c1', approver_type: 'human', approved_at: '2026-12-12T00:00:00Z', expires_at: '2999-01-01T00:00:00Z',
    forbidden_review_flags: [], stories: stories.map(story => ({ id: story.id, sprint_key: story.key, plan_normative_digest: `sha256:${story.id}` })) }
  write(chainRoot, CHAIN_AUTHORIZATION_PATH, JSON.stringify(authorization, null, 2))
  sh(chainRoot, 'add', '-A'); sh(chainRoot, 'commit', '-qm', 'authorize chain')
  write(root, '.agent-state/active-run.json', '{"status":"IDLE"}')
  develop.after?.({ root, chainRoot, write, sh })

  const w = { base, root, chainRoot, write, sh, calls: [], registry: new Map(), runner: [], reviewerCalls: [], actions: [], clock: { now: NOW.getTime(), sleeps: [] },
    script: { status: {}, children: [], reviewers: [], runner: {}, registry: {}, classify: 'HUMAN_GATE_PENDING' }, generation: 1 }
  w.cleanup = () => { spawnSync('git', ['worktree', 'prune'], { cwd: root }); rmSync(base, { recursive: true, force: true }) }
  t.after(w.cleanup)
  w.commit = (cwd, file, text, message = `edit ${file}`) => { write(cwd, file, text); sh(cwd, 'add', '-A'); sh(cwd, 'commit', '-qm', message); return sh(cwd, 'rev-parse', 'HEAD') }
  w.wt = id => path.join(wtDir, `story-${id.replace('.', '-')}`)
  w.chainCommits = () => sh(root, 'log', '--format=%s', 'chain').split(/\r?\n/)
  w.statuses = (id, ...items) => { w.script.status[id] = [...(w.script.status[id] ?? []), ...items] }

  const exec = (command, args, options = {}) => {
    w.calls.push({ command, args, cwd: options.cwd, input: options.input })
    if (command === 'git') {
      const result = spawnSync('git', args, { cwd: options.cwd ?? root, encoding: 'utf8', windowsHide: true })
      return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: null }
    }
    if (command === 'docker') return ok('27.0')
    if (command === 'orca') {
      if (args[0] === 'terminal') return w.script.terminal?.(args) ?? ok(`{"handle":"term_${w.calls.length}"}`)
      // `w.script.orca(args)` answers `orca orchestration ...` with a JSON body; unscripted, Orca is unreachable.
      if (args[0] === 'orchestration') { const body = w.script.orca?.(args); return body ? ok(JSON.stringify(body)) : { status: 1, stdout: '', stderr: 'orca unreachable', error: null } }
      const get = flag => args[args.indexOf(flag) + 1]
      const id = get('--name').replace('story-', '').replace('-', '.')
      const made = spawnSync('git', ['worktree', 'add', '-q', '-b', get('--branch'), w.wt(id), get('--base-branch')], { cwd: root, encoding: 'utf8', windowsHide: true })
      return { status: made.status, stdout: ok('{}').stdout, stderr: made.stderr, error: null }
    }
    if (command === 'claude') {
      const child = w.script.children.shift() ?? { status: 'DONE' }
      w.lastChildPrompt = options.input
      child.effect?.(w, options.cwd)
      if (child.raw !== undefined) return child.raw
      return ok(JSON.stringify({ result: `work\nOVERNIGHT_RESULT ${child.status ?? 'DONE'} ${child.reason ?? 'ok'}`, permission_denials: [], terminal_reason: child.terminal_reason ?? 'completed',
        total_cost_usd: child.cost ?? 0.5, session_id: 's',
        ...(child.modelUsage === null ? {} : { modelUsage: child.modelUsage ?? { [args[args.indexOf('--model') + 1]]: { canonicalModel: args[args.indexOf('--model') + 1] } } }) }))
    }
    if (command === process.execPath) {
      const [scriptPath, ...rest] = args
      const name = path.basename(scriptPath)
      const scripted = w.script.registry[`${name}:${rest[0]}`]
      if (scripted) { const out = scripted(w, rest, options); if (out) return ok(JSON.stringify(out)) }
      if (name === 'v4-story-runner.mjs' && rest[0] === 'autopilot-status') {
        const queue = w.script.status[rest[1]] ?? []
        return ok(JSON.stringify(queue.shift() ?? { status: 'STOP', reasons: ['SCRIPT_EXHAUSTED'] }))
      }
      if (name === 'v4-story-runner.mjs' && rest[0] === 'run') {
        const operation = rest[rest.indexOf('--operation') + 1]
        const input = JSON.parse(readFileSync(rest[rest.indexOf('--input') + 1], 'utf8'))
        w.runner.push({ operation, input, args: rest })
        const handler = w.script.runner[operation]
        return ok(JSON.stringify(handler ? handler(w, input) : operation === 'prepare-rework' ? { status: 'READY', preview: { fingerprint: 'fp' } } : { status: 'APPLIED' }))
      }
      if (name === 'v4-ai-reviewer.mjs') {
        w.reviewerCalls.push({ args: rest, cwd: options.cwd, scriptPath })
        return ok(JSON.stringify(w.script.reviewers.shift() ?? { status: 'RECORDED', reasons: [] }))
      }
      if (name === 'story-registry.mjs') {
        if (rest[0] === 'status') return ok(JSON.stringify({ status: 'READY', records: [...w.registry.values()] }))
        if (rest[0] === 'heartbeat') return ok('{"status":"APPLIED"}')
        if (rest[0] === 'claim') {
          const id = rest[1], worktree = rest[rest.indexOf('--worktree') + 1]
          const record = { storyId: id, generation: w.generation, worktree, lead: { sessionId: rest[rest.indexOf('--session') + 1] }, scopeRefreshes: [], ...(rest.includes('--chain') ? { chain: { chainId: 'c1', chainBaseCommit: sh(worktree, 'rev-parse', 'HEAD') } } : {}) }
          w.registry.set(id, record)
          if (record.chain) { const dir = path.join(root, '.git/noteflow-v4-runs/stories'); mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(record)) }
          return ok(JSON.stringify({ status: 'APPLIED', record }))
        }
        // The driver derives the claim scope from the committed Plan (V4 loosening P2); unscripted, nothing changed.
        if (rest[0] === 'refresh-scope') return ok('{"status":"NONE","reasons":["SCOPE_CURRENT"]}')
        if (rest[0] === 'record-action') {
          const action = { kind: rest[rest.indexOf('--kind') + 1], detail: JSON.parse(rest[rest.indexOf('--detail') + 1]), generation: Number(rest[rest.indexOf('--generation') + 1]) }
          w.actions.push(action)
          return ok('{"status":"APPLIED"}')
        }
        if (rest[0] === 'mark-provisional-done') {
          const id = rest[1], record = w.registry.get(id)
          const dir = path.join(root, '.git/noteflow-v4-runs/provisional')
          mkdirSync(dir, { recursive: true })
          writeFileSync(path.join(dir, `${id}.json`), JSON.stringify({ schemaVersion: 1, storyId: id, state: 'PROVISIONAL_DONE', chain_id: record.chain.chainId, chain_merge_commit: rest[rest.indexOf('--chain-merge-commit') + 1], story_final_commit: sh(record.worktree, 'rev-parse', 'HEAD') }))
          w.registry.delete(id)
          return ok('{"status":"APPLIED"}')
        }
      }
      if (name === 'start-story.mjs') return ok(JSON.stringify(rest[0] === 'check' ? { status: 'READY', fingerprint: 'fp' } : { status: 'APPLIED' }))
    }
    return { status: 1, stdout: '', stderr: `unexpected ${command} ${args.join(' ')}`, error: null }
  }
  w.ctx = {
    root, exec, now: () => new Date(w.clock.now), sleep: ms => { w.clock.sleeps.push(ms); w.clock.now += ms }, claude: 'claude', orca: 'orca', npm: ['npm'],
    deadline: new Date(NOW.getTime() + deadlineHours * 3600 * 1000), maxActions: 20, childTimeoutMs: 1000, branching: loadBranching(),
    classify: () => ({ classification: w.script.classify }),
  }
  w.run = () => {
    const result = runChain(w.ctx)
    w.result = result
    w.dir = path.dirname(result.report)
    w.report = JSON.parse(readFileSync(path.join(w.dir, 'report.json'), 'utf8'))
    return result
  }
  w.story = id => w.report.stories.find(item => item.id === id)
  return w
}

export const cont = (kind = 'implement_slice', target = 'A') => ({ status: 'CONTINUE', reasons: [], next_action: { kind, target } })
export const gate = { status: 'STOP', reasons: ['HUMAN_GATE'], next_action: { kind: 'complete_story', target: 'story' } }
// `rework` is the rework budget the kernel reports with the stop (used of max).
export const review = (target = 'A', rework = { used: 0, max: 3 }) => ({ status: 'STOP', reasons: ['AI_REVIEW_REQUIRED'], next_action: { kind: 'verify_slice', target },
  budgets_remaining: { rework: { ...rework, remaining: Math.max(0, rework.max - rework.used) } } })
// BUDGET_TIME with `ceiling` minutes of owner ceiling and `granted` of it already used.
export const timeStop = (target = 'A', { ceiling = 120, granted = 0, elapsed = 130, max = 120 } = {}) => ({ status: 'STOP', reasons: ['BUDGET_TIME'], next_action: { kind: 'implement_slice', target },
  budgets_remaining: { time: { elapsed_minutes: elapsed, max_minutes: max, remaining_minutes: 0, extension: { ceiling, granted, remaining: Math.max(0, ceiling - granted) } } } })
// A child that leaves uncommitted work (a usage-limit or crash leftover) instead of committing it.
export const leaveWip = (file, text = 'wip\n') => ({ effect: (w, cwd) => w.write(cwd, file, text) })
export const implement = (file, text = 'x\n') => ({ effect: (w, cwd) => w.commit(cwd, file, text, `implement ${file}`) })
export const writeHandoff = (id, slice) => (w, cwd) => {
  const dir = path.join(cwd, '.agent-state/v4-scratch')
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, `${id.replace('.', '-')}-${slice}-verify-result.json`), JSON.stringify({ status: 'REVIEW_REQUIRED', pending: {} }))
}

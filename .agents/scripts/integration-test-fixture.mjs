import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createCompletionFixture } from './completion-fixture.mjs'
import { recordHumanApproval, applyCompletion } from './complete-story.mjs'
import { claimStory, registryPaths } from './story-registry.mjs'

export function assertTemporary(root) {
  const relative = path.relative(realpathSync(tmpdir()), realpathSync(root))
  assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative), `temporary repository required: ${root}`)
}

export function fakeGh(table = {}) {
  const calls = []
  const gh = (args, options = {}) => {
    calls.push([...args])
    if (typeof table === 'function') {
      const res = table(args, options)
      if (res !== undefined) return typeof res === 'string' ? { status: 0, stdout: res, stderr: '' } : { status: 0, stdout: '', stderr: '', ...res }
    }
    const full = args.join(' ')
    const sub2 = args.slice(0, 2).join(' ')
    let match = table[full] ?? table[sub2]
    if (match === undefined && typeof table === 'object') {
      for (const [key, val] of Object.entries(table)) {
        if (full.startsWith(key) || key === sub2) {
          match = val
          break
        }
      }
    }
    if (match === undefined && args[0] === 'pr' && args[1] === 'view') {
      match = table['pr view']
    }
    if (typeof match === 'function') match = match(args, options)
    if (match !== undefined) {
      if (typeof match === 'string') return { status: 0, stdout: match, stderr: '' }
      if (typeof match === 'object' && !('status' in match) && !('stdout' in match) && !('stderr' in match)) {
        return { status: 0, stdout: JSON.stringify(match), stderr: '' }
      }
      return { status: 0, stdout: '', stderr: '', ...match }
    }
    if (args[0] === 'pr' && args[1] === 'list') return { status: 0, stdout: '[]', stderr: '' }
    if (args[0] === 'pr' && args[1] === 'create') return { status: 0, stdout: 'https://github.com/example/repo/pull/1\n', stderr: '' }
    if (args[0] === 'pr' && args[1] === 'view') return { status: 0, stdout: JSON.stringify({ number: 1, url: 'https://github.com/example/repo/pull/1' }), stderr: '' }
    return { status: 0, stdout: '', stderr: '' }
  }
  gh.calls = calls
  return gh
}

export function createIntegrationFixture() {
  const f = createCompletionFixture(), base = mkdtempSync(path.join(tmpdir(), 'p6-integration-fixture-'))
  assertTemporary(f.root); assertTemporary(base)
  const origin = path.join(base, 'origin.git')
  mkdirSync(origin, { recursive: true })
  const initRes = spawnSync('git', ['init', '--bare'], { cwd: origin, encoding: 'utf8', windowsHide: true })
  assert.equal(initRes.status, 0, initRes.stderr)
  assertTemporary(origin)

  f.git('config', 'core.autocrlf', 'false')
  f.git('config', 'commit.gpgsign', 'false')
  f.git('remote', 'add', 'origin', origin)
  const rootCommit = f.git('rev-list', '--max-parents=0', 'HEAD')
  f.git('branch', 'develop', rootCommit)
  f.git('push', '-u', 'origin', 'develop')

  const canonical = path.join(base, 'canonical')
  f.git('worktree', 'add', canonical, 'develop')
  assertTemporary(canonical)

  f.git('checkout', '-b', 'feature/story-9-1')

  const git = (...args) => {
    assertTemporary(canonical)
    const result = spawnSync('git', args, { cwd: canonical, encoding: 'utf8', windowsHide: true })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  git('config', 'user.name', 'Test Runner')
  git('config', 'user.email', 'test@example.com')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'core.autocrlf', 'false')
  git('checkout', '--', '.')

  const write = (relative, value) => {
    assertTemporary(canonical)
    const file = path.join(canonical, relative)
    mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, value)
  }
  const setChecks = checks => {
    write('.agents/config/integration-checks.json', JSON.stringify({ schema: 'integration-checks-v1', checks }))
    git('add', '.agents/config/integration-checks.json'); git('commit', '-qm', 'fixture integration checks')
    git('push', 'origin', 'develop')
  }
  setChecks([{ id: 'completion', argv: [process.execPath,
    fileURLToPath(new URL('./check-story-completion.mjs', import.meta.url)), 'check', '<story-id>', '--expected-head', '<merge-head>'] }])
  assert.equal(recordHumanApproval(f.root, '9.1', f.head,
    { action: 'approve_exact_scope', disclosures_acknowledged: true }).status, 'APPROVAL_DURABLE_PENDING_COMPLETION')
  f.refreshHead()
  assert.equal(applyCompletion(f.root, '9.1', f.head).status, 'DONE')
  f.refreshHead()
  const claim = claimStory(f.root, '9.1', { worktree: f.root, leadVendor: 'codex', session: 'integration-fixture' })
  assert.equal(claim.status, 'APPLIED', JSON.stringify(claim))

  const simulateMerge = (options = {}) => {
    const cloneDir = mkdtempSync(path.join(tmpdir(), 'simulate-merge-'))
    assertTemporary(cloneDir)
    try {
      const cloneRes = spawnSync('git', ['clone', origin, cloneDir], { encoding: 'utf8', windowsHide: true })
      assert.equal(cloneRes.status, 0, cloneRes.stderr)
      const run = (...args) => {
        const res = spawnSync('git', args, { cwd: cloneDir, encoding: 'utf8', windowsHide: true })
        assert.equal(res.status, 0, `simulateMerge git ${args.join(' ')} failed: ${res.stderr}`)
        return res.stdout.trim()
      }
      run('config', 'user.name', 'Test Runner')
      run('config', 'user.email', 'test@example.com')
      run('config', 'commit.gpgsign', 'false')
      run('config', 'core.autocrlf', 'false')
      run('checkout', 'develop')
      const branchName = options.branch ?? 'feature/story-9-1'
      run('fetch', 'origin', branchName)
      const fetchHead = run('rev-parse', 'FETCH_HEAD')
      if (options.squash) {
        run('merge', '--squash', 'FETCH_HEAD')
        run('commit', '-m', options.message ?? 'squash(story-9.1): integrate')
      } else {
        run('merge', '--no-ff', '-m', options.message ?? 'merge(story-9.1): integrate', 'FETCH_HEAD')
      }
      const mergeSha = run('rev-parse', 'HEAD')
      run('push', 'origin', 'develop')
      return { mergeCommit: mergeSha, storyHead: fetchHead }
    } finally {
      rmSync(cloneDir, { recursive: true, force: true })
    }
  }

  return { f, canonical, origin, git, write, setChecks, simulateMerge, locations: registryPaths(f.root, '9.1'),
    cleanup() {
      assertTemporary(f.root); assertTemporary(base)
      try { f.git('worktree', 'remove', '--force', canonical) } catch { /* ignore */ }
      f.cleanup(); rmSync(base, { recursive: true, force: true })
    } }
}

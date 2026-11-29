import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

export function assertTemporary(dir) {
  const relative = path.relative(realpathSync(tmpdir()), realpathSync(dir))
  assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative), `temporary directory required: ${dir}`)
}

export function createStubGh() {
  const calls = []
  let checkRuns = [
    { id: 1, name: 'ci', status: 'completed', conclusion: 'success' }
  ]
  let openPrs = []
  let mergedPrs = []
  let prCreateUrl = 'https://github.com/example/repo/pull/1'
  let prCreateHandler = null
  let releaseCreateHandler = null
  let customHandler = null

  const gh = (args) => {
    calls.push([...args])
    if (customHandler) {
      const handled = customHandler(args)
      if (handled !== undefined) return handled
    }
    if (args[0] === 'api' && args[1]?.includes('check-runs')) {
      return {
        status: 0,
        stdout: JSON.stringify({ total_count: checkRuns.length, check_runs: checkRuns }),
        stderr: ''
      }
    }
    if (args[0] === 'pr' && args[1] === 'list') {
      const stateIdx = args.indexOf('--state')
      const state = stateIdx !== -1 ? args[stateIdx + 1] : 'open'
      const prs = state === 'merged' ? mergedPrs : openPrs
      return {
        status: 0,
        stdout: JSON.stringify(prs),
        stderr: ''
      }
    }
    if (args[0] === 'pr' && args[1] === 'create') {
      if (prCreateHandler) return prCreateHandler(args)
      return {
        status: 0,
        stdout: `${prCreateUrl}\n`,
        stderr: ''
      }
    }
    if (args[0] === 'release' && args[1] === 'create') {
      if (releaseCreateHandler) return releaseCreateHandler(args)
      return {
        status: 0,
        stdout: 'https://github.com/example/repo/releases/tag/v0.1.0\n',
        stderr: ''
      }
    }
    return { status: 0, stdout: '', stderr: '' }
  }

  return {
    gh,
    calls,
    setCheckRuns: (runs) => { checkRuns = runs },
    setOpenPrs: (prs) => { openPrs = prs },
    setMergedPrs: (prs) => { mergedPrs = prs },
    setPrCreateUrl: (url) => { prCreateUrl = url },
    setPrCreateHandler: (fn) => { prCreateHandler = fn },
    setReleaseCreateHandler: (fn) => { releaseCreateHandler = fn },
    setCustomHandler: (fn) => { customHandler = fn }
  }
}

export function createReleaseFixture() {
  const baseDir = mkdtempSync(path.join(tmpdir(), 'release-fixture-'))
  assertTemporary(baseDir)
  const originDir = path.join(baseDir, 'origin.git')
  mkdirSync(originDir, { recursive: true })
  const initRes = spawnSync('git', ['init', '--bare'], { cwd: originDir, encoding: 'utf8', windowsHide: true })
  assert.equal(initRes.status, 0, initRes.stderr)

  const canonicalDir = path.join(baseDir, 'canonical')
  const cloneRes = spawnSync('git', ['clone', originDir, canonicalDir], { encoding: 'utf8', windowsHide: true })
  assert.equal(cloneRes.status, 0, cloneRes.stderr)
  assertTemporary(canonicalDir)

  const git = (...args) => {
    assertTemporary(canonicalDir)
    const res = spawnSync('git', args, { cwd: canonicalDir, encoding: 'utf8', windowsHide: true })
    assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stderr}`)
    return res.stdout.trim()
  }

  const gitOrigin = (...args) => {
    assertTemporary(originDir)
    const res = spawnSync('git', args, { cwd: originDir, encoding: 'utf8', windowsHide: true })
    assert.equal(res.status, 0, `git origin ${args.join(' ')} failed: ${res.stderr}`)
    return res.stdout.trim()
  }

  // Pin identity and signing in both repositories: CI runners have no global git
  // identity, and the stubbed `gh release create` tags inside the bare origin.
  for (const run of [git, gitOrigin]) {
    run('config', 'user.name', 'Test Runner')
    run('config', 'user.email', 'test@example.com')
    run('config', 'commit.gpgsign', 'false')
    run('config', 'tag.gpgSign', 'false')
    run('config', 'core.autocrlf', 'false')
  }

  const branchingConfig = {
    schema: 'branching-v1',
    integrationBranch: 'develop',
    candidateBranch: 'main',
    releaseBranch: 'prod',
    storyPrefix: 'feature/story-',
    legacyStoryPrefixes: ['MinhQuang0104/story-'],
    workPrefixes: ['feature/', 'docs/', 'chore/', 'arch/', 'fix/'],
    hotfixPrefix: 'hotfix/'
  }
  mkdirSync(path.join(canonicalDir, '.agents/config'), { recursive: true })
  writeFileSync(path.join(canonicalDir, '.agents/config/branching.json'), JSON.stringify(branchingConfig, null, 2))
  writeFileSync(path.join(canonicalDir, 'README.md'), '# Test Repository\n')

  git('checkout', '-b', 'main')
  git('add', '.')
  git('commit', '-m', 'chore: initial repository structure')
  git('push', '-u', 'origin', 'main')

  git('checkout', '-b', 'prod')
  git('push', '-u', 'origin', 'prod')

  git('checkout', '-b', 'develop')
  git('push', '-u', 'origin', 'develop')

  const stubGh = createStubGh()

  return {
    baseDir,
    originDir,
    canonical: canonicalDir,
    git,
    gitOrigin,
    stubGh,
    addCommit(branch, message, filename, content) {
      assertTemporary(canonicalDir)
      const current = git('branch', '--show-current')
      git('checkout', branch)
      const targetFile = path.join(canonicalDir, filename || `file-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`)
      mkdirSync(path.dirname(targetFile), { recursive: true })
      writeFileSync(targetFile, content || `content at ${Date.now()}\n`)
      git('add', '.')
      git('commit', '-m', message || 'test commit')
      git('push', 'origin', branch)
      git('checkout', current)
      return git('rev-parse', `refs/heads/${branch}`)
    },
    mergePr(baseBranch, headBranch, title) {
      assertTemporary(canonicalDir)
      const current = git('branch', '--show-current')
      git('checkout', baseBranch)
      git('merge', '--no-ff', headBranch, '-m', title)
      const mergeCommit = git('rev-parse', 'HEAD')
      git('push', 'origin', baseBranch)
      git('checkout', current)
      return mergeCommit
    },
    cleanup() {
      assertTemporary(canonicalDir)
      assertTemporary(baseDir)
      rmSync(baseDir, { recursive: true, force: true })
    }
  }
}

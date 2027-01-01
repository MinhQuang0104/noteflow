import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runRelease } from './release.mjs'
import { createReleaseFixture } from './release-test-fixture.mjs'

const SCRIPT_PATH = fileURLToPath(new URL('./release.mjs', import.meta.url))

test('promote: happy path opens PR develop -> main and asserts gh pr create argv', () => {
  const f = createReleaseFixture()
  try {
    f.addCommit('develop', 'feat: add exciting feature', 'feature.txt', 'cool stuff\n')
    let capturedBody = ''
    f.stubGh.setPrCreateHandler((args) => {
      const bodyFileIdx = args.indexOf('--body-file')
      if (bodyFileIdx !== -1 && args[bodyFileIdx + 1]) {
        capturedBody = readFileSync(args[bodyFileIdx + 1], 'utf8')
      }
      return { status: 0, stdout: 'https://github.com/example/repo/pull/101\n', stderr: '' }
    })

    const res = runRelease('promote', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res.status, 'APPLIED')
    assert.equal(res.url, 'https://github.com/example/repo/pull/101')
    assert.deepEqual(res.reasons, [])

    const prCreateCall = f.stubGh.calls.find(call => call[0] === 'pr' && call[1] === 'create')
    assert.ok(prCreateCall, 'gh pr create must be called')
    assert.equal(prCreateCall[2], '--base')
    assert.equal(prCreateCall[3], 'main')
    assert.equal(prCreateCall[4], '--head')
    assert.equal(prCreateCall[5], 'develop')
    assert.equal(prCreateCall[6], '--title')
    assert.equal(prCreateCall[7], 'release: promote v0.1.0')
    assert.equal(prCreateCall[8], '--body-file')
    assert.ok(capturedBody.includes('feat: add exciting feature'))
  } finally {
    f.cleanup()
  }
})

test('promote: reuses open PR if one already exists', () => {
  const f = createReleaseFixture()
  try {
    f.stubGh.setOpenPrs([
      { number: 42, url: 'https://github.com/example/repo/pull/42', title: 'release: promote v0.1.0' }
    ])
    const res = runRelease('promote', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res.status, 'READY')
    assert.equal(res.url, 'https://github.com/example/repo/pull/42')
    assert.equal(res.prNumber, 42)
    assert.deepEqual(res.reasons, [])

    const prCreateCall = f.stubGh.calls.find(call => call[0] === 'pr' && call[1] === 'create')
    assert.equal(prCreateCall, undefined, 'gh pr create must not be called when PR exists')
  } finally {
    f.cleanup()
  }
})

test('promote: refused when canonical develop is dirty, on wrong branch, or unsynced', () => {
  const f = createReleaseFixture()
  try {
    // Dirty develop
    writeFileSync(path.join(f.canonical, 'dirty.txt'), 'uncommitted changes')
    const resDirty = runRelease('promote', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(resDirty.status, 'BLOCKED')
    assert.deepEqual(resDirty.reasons, ['CANONICAL_NOT_READY'])
    f.git('checkout', '--', '.')
    f.git('clean', '-fd')

    // Wrong branch
    f.git('checkout', 'main')
    const resBranch = runRelease('promote', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(resBranch.status, 'BLOCKED')
    assert.deepEqual(resBranch.reasons, ['CANONICAL_NOT_READY'])
    f.git('checkout', 'develop')

    // Unsynced develop (local ahead of origin)
    writeFileSync(path.join(f.canonical, 'local.txt'), 'local commit')
    f.git('add', 'local.txt')
    f.git('commit', '-m', 'local commit')
    const resUnsynced = runRelease('promote', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(resUnsynced.status, 'BLOCKED')
    assert.deepEqual(resUnsynced.reasons, ['INTEGRATION_NOT_SYNCED'])
  } finally {
    f.cleanup()
  }
})

test('promote: blocked when CI is empty or red', () => {
  const f = createReleaseFixture()
  try {
    // Empty CI
    f.stubGh.setCheckRuns([])
    const resEmpty = runRelease('promote', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(resEmpty.status, 'BLOCKED')
    assert.deepEqual(resEmpty.reasons, ['CI_NOT_GREEN'])

    // Red CI
    f.stubGh.setCheckRuns([
      { id: 1, name: 'unit', status: 'completed', conclusion: 'failure' }
    ])
    const resRed = runRelease('promote', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(resRed.status, 'BLOCKED')
    assert.deepEqual(resRed.reasons, ['CI_NOT_GREEN'])

    // In-progress CI
    f.stubGh.setCheckRuns([
      { id: 1, name: 'unit', status: 'in_progress', conclusion: null }
    ])
    const resProgress = runRelease('promote', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(resProgress.status, 'BLOCKED')
    assert.deepEqual(resProgress.reasons, ['CI_NOT_GREEN'])
  } finally {
    f.cleanup()
  }
})

test('promote: refused with BACKMERGE_REQUIRED when prod has a hotfix commit not in main', () => {
  const f = createReleaseFixture()
  try {
    f.addCommit('prod', 'fix: urgent security patch', 'hotfix.txt', 'patch\n')
    const res = runRelease('promote', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res.status, 'REFUSED')
    assert.deepEqual(res.reasons, ['BACKMERGE_REQUIRED'])
    assert.deepEqual(res.pair, ['origin/prod', 'origin/main'])
  } finally {
    f.cleanup()
  }
})

test('promote: refused with VERSION_NOT_GREATER when version is not greater than existing final tag', () => {
  const f = createReleaseFixture()
  try {
    f.git('tag', '-a', 'v0.2.0', 'main', '-m', 'v0.2.0')
    f.git('push', 'origin', 'refs/tags/v0.2.0')

    const resLesser = runRelease('promote', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(resLesser.status, 'REFUSED')
    assert.deepEqual(resLesser.reasons, ['VERSION_NOT_GREATER'])

    const resEqual = runRelease('promote', 'v0.2.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(resEqual.status, 'REFUSED')
    assert.deepEqual(resEqual.reasons, ['VERSION_NOT_GREATER'])
  } finally {
    f.cleanup()
  }
})

test('tag-rc: numbers rc tags monotonically and handles second promotion', () => {
  const f = createReleaseFixture()
  try {
    // Merge first promotion
    const merge1 = f.mergePr('main', 'develop', 'release: promote v0.1.0')
    f.stubGh.setMergedPrs([
      { number: 1, title: 'release: promote v0.1.0', mergeCommit: merge1 }
    ])

    const res1 = runRelease('tag-rc', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res1.status, 'APPLIED')
    assert.equal(res1.tag, 'v0.1.0-rc.1')
    assert.equal(res1.commit, merge1)

    // Make another change on develop and merge second promotion
    f.addCommit('develop', 'fix: edge case before rc2', 'fix.txt', 'rc2 fix\n')
    const merge2 = f.mergePr('main', 'develop', 'release: promote v0.1.0')
    f.stubGh.setMergedPrs([
      { number: 2, title: 'release: promote v0.1.0', mergeCommit: merge2 },
      { number: 1, title: 'release: promote v0.1.0', mergeCommit: merge1 }
    ])

    const res2 = runRelease('tag-rc', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res2.status, 'APPLIED')
    assert.equal(res2.tag, 'v0.1.0-rc.2')
    assert.equal(res2.commit, merge2)
  } finally {
    f.cleanup()
  }
})

test('tag-rc: idempotent rerun returns READY when commit already carries rc tag', () => {
  const f = createReleaseFixture()
  try {
    const merge = f.mergePr('main', 'develop', 'release: promote v0.1.0')
    f.stubGh.setMergedPrs([
      { number: 1, title: 'release: promote v0.1.0', mergeCommit: merge }
    ])

    const res1 = runRelease('tag-rc', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res1.status, 'APPLIED')
    assert.equal(res1.tag, 'v0.1.0-rc.1')

    const res2 = runRelease('tag-rc', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res2.status, 'READY')
    assert.equal(res2.tag, 'v0.1.0-rc.1')
    assert.deepEqual(res2.reasons, [])
  } finally {
    f.cleanup()
  }
})

test('tag-rc: refused with CANDIDATE_MOVED when candidate branch moved past PR merge commit', () => {
  const f = createReleaseFixture()
  try {
    const merge = f.mergePr('main', 'develop', 'release: promote v0.1.0')
    // Add another commit to main so candidate moves past the PR merge commit
    f.addCommit('main', 'chore: separate commit on main', 'other.txt', 'drift\n')
    f.stubGh.setMergedPrs([
      { number: 1, title: 'release: promote v0.1.0', mergeCommit: merge }
    ])

    const res = runRelease('tag-rc', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res.status, 'REFUSED')
    assert.deepEqual(res.reasons, ['CANDIDATE_MOVED'])
  } finally {
    f.cleanup()
  }
})

test('release: refused when rc tag is missing from origin/main head', () => {
  const f = createReleaseFixture()
  try {
    const res = runRelease('release', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res.status, 'REFUSED')
    assert.deepEqual(res.reasons, ['RC_TAG_MISSING'])
  } finally {
    f.cleanup()
  }
})

test('release: happy path opens PR main -> prod when rc tag exists and CI is green', () => {
  const f = createReleaseFixture()
  try {
    f.git('tag', '-a', 'v0.1.0-rc.1', 'main', '-m', 'v0.1.0-rc.1')
    f.git('push', 'origin', 'refs/tags/v0.1.0-rc.1')

    const res = runRelease('release', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res.status, 'APPLIED')
    assert.deepEqual(res.reasons, [])

    const prCreateCall = f.stubGh.calls.find(call => call[0] === 'pr' && call[1] === 'create')
    assert.ok(prCreateCall)
    assert.equal(prCreateCall[2], '--base')
    assert.equal(prCreateCall[3], 'prod')
    assert.equal(prCreateCall[4], '--head')
    assert.equal(prCreateCall[5], 'main')
    assert.equal(prCreateCall[7], 'release: v0.1.0')
  } finally {
    f.cleanup()
  }
})

test('publish: refused with RELEASE_NOT_MERGED when merged release PR does not exist', () => {
  const f = createReleaseFixture()
  try {
    f.stubGh.setMergedPrs([])
    const res = runRelease('publish', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res.status, 'REFUSED')
    assert.deepEqual(res.reasons, ['RELEASE_NOT_MERGED'])
  } finally {
    f.cleanup()
  }
})

test('publish: idempotent when tag already exists at merge commit', () => {
  const f = createReleaseFixture()
  try {
    const merge = f.mergePr('prod', 'main', 'release: v0.1.0')
    f.stubGh.setMergedPrs([
      { number: 10, title: 'release: v0.1.0', mergeCommit: merge }
    ])

    // Happy path publish creates tag
    f.stubGh.setReleaseCreateHandler((args) => {
      // simulate gh release create creating tag at origin
      f.gitOrigin('tag', '-a', 'v0.1.0', merge, '-m', 'v0.1.0')
      return { status: 0, stdout: 'https://github.com/example/repo/releases/tag/v0.1.0\n', stderr: '' }
    })
    const res1 = runRelease('publish', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res1.status, 'APPLIED')
    assert.equal(res1.tag, 'v0.1.0')

    // Idempotent rerun: tag exists at mergeCommit
    const res2 = runRelease('publish', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res2.status, 'READY')
    assert.equal(res2.tag, 'v0.1.0')
    assert.deepEqual(res2.reasons, [])
  } finally {
    f.cleanup()
  }
})

test('publish: refused with VERSION_EXISTS when tag already exists elsewhere', () => {
  const f = createReleaseFixture()
  try {
    const oldCommit = f.git('rev-list', '--max-parents=0', 'HEAD')
    f.git('tag', '-a', 'v0.1.0', oldCommit, '-m', 'v0.1.0 at root')
    f.git('push', 'origin', 'refs/tags/v0.1.0')

    f.addCommit('develop', 'feat: work for v0.1.0', 'w.txt', '1')
    f.mergePr('main', 'develop', 'release: promote v0.1.0')
    const merge = f.mergePr('prod', 'main', 'release: v0.1.0')
    f.stubGh.setMergedPrs([
      { number: 10, title: 'release: v0.1.0', mergeCommit: merge }
    ])

    const res = runRelease('publish', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res.status, 'REFUSED')
    assert.deepEqual(res.reasons, ['VERSION_EXISTS'])
  } finally {
    f.cleanup()
  }
})

test('release: handles invalid version strings and usage errors', () => {
  const f = createReleaseFixture()
  try {
    for (const badVer of ['0.1.0', 'v01.0.0', 'v1.0', 'v1.0.0-rc.1', 'beta', '', null, 123]) {
      const res = runRelease('promote', badVer, { canonical: f.canonical }, { gh: f.stubGh.gh })
      assert.equal(res.status, 'INVALID', `version ${badVer} should be INVALID`)
      assert.deepEqual(res.reasons, ['VERSION_INVALID'], `version ${badVer} should have VERSION_INVALID`)
    }

    // Invalid command
    const resCmd = runRelease('unknown-cmd', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(resCmd.status, 'INVALID')
    assert.deepEqual(resCmd.reasons, ['RELEASE_USAGE'])

    // Missing or invalid canonical
    const resNoCanonical = runRelease('promote', 'v0.1.0', {}, { gh: f.stubGh.gh })
    assert.equal(resNoCanonical.status, 'INVALID')
    assert.deepEqual(resNoCanonical.reasons, ['RELEASE_USAGE'])

    const resRelCanonical = runRelease('promote', 'v0.1.0', { canonical: './relative' }, { gh: f.stubGh.gh })
    assert.equal(resRelCanonical.status, 'INVALID')
    assert.deepEqual(resRelCanonical.reasons, ['RELEASE_USAGE'])
  } finally {
    f.cleanup()
  }
})

test('release: CLI invocation outputs JSON line and sets correct process exit codes', () => {
  const f = createReleaseFixture()
  try {
    // Valid promote call via CLI
    const ok = spawnSync(process.execPath, [SCRIPT_PATH, 'promote', 'v0.1.0', '--canonical', f.canonical], {
      encoding: 'utf8', windowsHide: true
    })
    // Since real gh is called without mock in standalone CLI, gh api check-runs fails -> BLOCKED (exit 3) or CI_NOT_GREEN
    const parsed = JSON.parse(ok.stdout.trim())
    assert.ok(['APPLIED', 'READY', 'BLOCKED', 'ERROR'].includes(parsed.status))
    const expectedExit = { APPLIED: 0, READY: 0, BLOCKED: 3, ERROR: 5 }[parsed.status]
    assert.equal(ok.status, expectedExit)

    // Usage error via CLI (exit code 4)
    const usageErr = spawnSync(process.execPath, [SCRIPT_PATH], {
      encoding: 'utf8', windowsHide: true
    })
    const usageParsed = JSON.parse(usageErr.stdout.trim())
    assert.equal(usageParsed.status, 'INVALID')
    assert.equal(usageErr.status, 4)
  } finally {
    f.cleanup()
  }
})

test('promote: open PR with another title yields BLOCKED OPEN_PR_OTHER_VERSION', () => {
  const f = createReleaseFixture()
  try {
    f.stubGh.setOpenPrs([
      { number: 42, url: 'https://github.com/example/repo/pull/42', title: 'release: promote v0.0.9' }
    ])
    const res = runRelease('promote', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res.status, 'BLOCKED')
    assert.deepEqual(res.reasons, ['OPEN_PR_OTHER_VERSION'])
    assert.equal(res.url, 'https://github.com/example/repo/pull/42')
  } finally {
    f.cleanup()
  }
})

test('release: open PR with another title yields BLOCKED OPEN_PR_OTHER_VERSION and matching title is reused', () => {
  const f = createReleaseFixture()
  try {
    f.git('tag', '-a', 'v0.1.0-rc.1', 'main', '-m', 'v0.1.0-rc.1')
    f.git('push', 'origin', 'refs/tags/v0.1.0-rc.1')
    f.stubGh.setCheckRuns([
      { id: 1, name: 'unit', status: 'completed', conclusion: 'success' }
    ])
    // Another title
    f.stubGh.setOpenPrs([
      { number: 50, url: 'https://github.com/example/repo/pull/50', title: 'release: v0.0.9' }
    ])
    const resBlocked = runRelease('release', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(resBlocked.status, 'BLOCKED')
    assert.deepEqual(resBlocked.reasons, ['OPEN_PR_OTHER_VERSION'])
    assert.equal(resBlocked.url, 'https://github.com/example/repo/pull/50')

    // Matching title
    f.stubGh.setOpenPrs([
      { number: 50, url: 'https://github.com/example/repo/pull/50', title: 'release: v0.1.0' }
    ])
    const resReady = runRelease('release', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(resReady.status, 'READY')
    assert.equal(resReady.url, 'https://github.com/example/repo/pull/50')
    assert.equal(resReady.prNumber, 50)
  } finally {
    f.cleanup()
  }
})

// A full v0.1.0 cycle in the fixture: promotion and release merge commits leave
// prod and main outside the lower branch, as on GitHub.
function releaseCycle(f) {
  f.addCommit('develop', 'feat: work for v0.1.0', 'w.txt', '1\n')
  f.mergePr('main', 'develop', 'release: promote v0.1.0')
  const merge = f.mergePr('prod', 'main', 'release: v0.1.0')
  f.stubGh.setMergedPrs([{ number: 10, title: 'release: v0.1.0', mergeCommit: merge }])
  f.stubGh.setReleaseCreateHandler(() => {
    f.gitOrigin('tag', '-a', 'v0.1.0', merge, '-m', 'v0.1.0')
    return { status: 0, stdout: 'https://github.com/example/repo/releases/tag/v0.1.0\n', stderr: '' }
  })
  return merge
}

function prCreateCalls(stubGh) {
  return stubGh.calls.filter(c => c[0] === 'pr' && c[1] === 'create')
}

function argAfter(argv, flag) {
  return argv[argv.indexOf(flag) + 1]
}

test('publish: opens the prod -> main back-merge PR after the release and reuses it on rerun', () => {
  const f = createReleaseFixture()
  try {
    const merge = releaseCycle(f)
    f.stubGh.setPrCreateUrl('https://github.com/example/repo/pull/11')
    const res = runRelease('publish', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res.status, 'APPLIED')
    assert.equal(res.commit, merge)
    assert.equal(res.backmerge.status, 'CREATED')
    assert.deepEqual(res.backmerge.pair, ['origin/prod', 'origin/main'])
    assert.equal(res.backmerge.url, 'https://github.com/example/repo/pull/11')
    const creates = prCreateCalls(f.stubGh)
    assert.equal(creates.length, 1)
    assert.equal(argAfter(creates[0], '--base'), 'main')
    assert.equal(argAfter(creates[0], '--head'), 'prod')
    assert.equal(argAfter(creates[0], '--title'), 'release: back-merge v0.1.0 into main')

    f.stubGh.setOpenPrs([{ number: 11, url: 'https://github.com/example/repo/pull/11', title: 'release: back-merge v0.1.0 into main' }])
    const rerun = runRelease('publish', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(rerun.status, 'READY')
    assert.equal(rerun.backmerge.status, 'OPEN')
    assert.equal(rerun.backmerge.prNumber, 11)
    assert.equal(prCreateCalls(f.stubGh).length, 1)
  } finally {
    f.cleanup()
  }
})

test('publish: a failed back-merge PR keeps the tag, reports BACKMERGE_PR_FAILED, and a rerun retries it', () => {
  const f = createReleaseFixture()
  try {
    releaseCycle(f)
    f.stubGh.setPrCreateHandler(() => ({ status: 1, stdout: '', stderr: 'boom' }))
    const res = runRelease('publish', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res.status, 'ERROR')
    assert.deepEqual(res.reasons, ['BACKMERGE_PR_FAILED'])
    assert.equal(res.tag, 'v0.1.0')
    assert.equal(res.backmerge.reason, 'boom')

    f.stubGh.setPrCreateHandler(null)
    const rerun = runRelease('publish', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(rerun.status, 'READY')
    assert.equal(rerun.backmerge.status, 'CREATED')
    assert.equal(f.stubGh.calls.filter(c => c[0] === 'release' && c[1] === 'create').length, 1)
  } finally {
    f.cleanup()
  }
})

test('backmerge: refused with VERSION_NOT_RELEASED when the version has neither a final nor a candidate tag', () => {
  const f = createReleaseFixture()
  try {
    const res = runRelease('backmerge', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res.status, 'REFUSED')
    assert.deepEqual(res.reasons, ['VERSION_NOT_RELEASED'])
    assert.equal(prCreateCalls(f.stubGh).length, 0)
  } finally {
    f.cleanup()
  }
})

test('backmerge: a release candidate that needs a fix goes back to develop, and the same version is promoted again', () => {
  const f = createReleaseFixture()
  try {
    f.addCommit('develop', 'feat: work for v0.1.0', 'w.txt', '1\n')
    const first = f.mergePr('main', 'develop', 'release: promote v0.1.0')
    const rc = () => runRelease('tag-rc', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    f.stubGh.setMergedPrs([{ number: 10, title: 'release: promote v0.1.0', mergeCommit: first }])
    assert.equal(rc().tag, 'v0.1.0-rc.1')
    f.addCommit('develop', 'fix: defect found in rc.1', 'w.txt', '2\n')
    const promote = () => runRelease('promote', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    f.git('checkout', 'develop')
    assert.deepEqual(promote().reasons, ['BACKMERGE_REQUIRED'])

    const res = runRelease('backmerge', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(res.status, 'APPLIED')
    assert.equal(res.stage, 'candidate-into-integration')
    assert.deepEqual(res.backmerge.pair, ['origin/main', 'origin/develop'])
    assert.equal(argAfter(prCreateCalls(f.stubGh)[0], '--title'), 'release: back-merge v0.1.0 into develop')

    f.mergePr('develop', 'main', 'release: back-merge v0.1.0 into develop')
    assert.equal(promote().status, 'APPLIED')
    const second = f.mergePr('main', 'develop', 'release: promote v0.1.0')
    f.stubGh.setMergedPrs([{ number: 12, title: 'release: promote v0.1.0', mergeCommit: second }, { number: 10, title: 'release: promote v0.1.0', mergeCommit: first }])
    assert.equal(rc().tag, 'v0.1.0-rc.2')
  } finally {
    f.cleanup()
  }
})

test('a git or gh process that gave no exit status is a failure, never a success', () => {
  const f = createReleaseFixture()
  try {
    const killed = () => ({ status: null, signal: 'SIGTERM', stdout: '', stderr: '' })
    const git = runRelease('backmerge', 'v0.1.0', { canonical: f.canonical }, { git: killed, gh: f.stubGh.gh })
    assert.equal(git.status, 'ERROR')
    assert.deepEqual(git.reasons, ['FETCH_FAILED'])

    f.addCommit('develop', 'feat: work', 'w.txt', '1\n')
    f.stubGh.setPrCreateHandler(killed)
    const gh = runRelease('promote', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(gh.status, 'ERROR')
    assert.deepEqual(gh.reasons, ['PR_CREATE_FAILED'])
  } finally {
    f.cleanup()
  }
})

test('backmerge: walks prod -> main, then main -> develop, and unblocks the next promotion', () => {
  const f = createReleaseFixture()
  try {
    releaseCycle(f)
    assert.equal(runRelease('publish', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh }).status, 'APPLIED')
    assert.deepEqual(runRelease('promote', 'v0.2.0', { canonical: f.canonical }, { gh: f.stubGh.gh }).reasons, ['BACKMERGE_REQUIRED'])

    // First back-merge still open: main -> develop is not opened yet.
    f.stubGh.setOpenPrs([{ number: 11, url: 'https://github.com/example/repo/pull/11', title: 'release: back-merge v0.1.0 into main' }])
    const waiting = runRelease('backmerge', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(waiting.status, 'READY')
    assert.equal(waiting.stage, 'release-into-candidate')
    assert.equal(waiting.backmerge.status, 'OPEN')
    assert.equal(prCreateCalls(f.stubGh).length, 1)

    f.stubGh.setOpenPrs([])
    f.mergePr('main', 'prod', 'release: back-merge v0.1.0 into main')
    const second = runRelease('backmerge', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(second.status, 'APPLIED')
    assert.equal(second.stage, 'candidate-into-integration')
    assert.deepEqual(second.backmerge.pair, ['origin/main', 'origin/develop'])
    const creates = prCreateCalls(f.stubGh)
    assert.equal(creates.length, 2)
    assert.equal(argAfter(creates[1], '--base'), 'develop')
    assert.equal(argAfter(creates[1], '--head'), 'main')
    assert.equal(argAfter(creates[1], '--title'), 'release: back-merge v0.1.0 into develop')

    f.mergePr('develop', 'main', 'release: back-merge v0.1.0 into develop')
    const done = runRelease('backmerge', 'v0.1.0', { canonical: f.canonical }, { gh: f.stubGh.gh })
    assert.equal(done.status, 'READY')
    assert.equal(done.stage, 'complete')
    assert.equal(prCreateCalls(f.stubGh).length, 2)

    f.addCommit('develop', 'feat: work for v0.2.0', 'w2.txt', '2\n')
    assert.equal(runRelease('promote', 'v0.2.0', { canonical: f.canonical }, { gh: f.stubGh.gh }).status, 'APPLIED')
  } finally {
    f.cleanup()
  }
})

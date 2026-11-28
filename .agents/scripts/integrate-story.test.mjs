import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createIntegrationFixture, assertTemporary, fakeGh } from './integration-test-fixture.mjs'
import { proposeStory, integrateStory } from './integrate-story.mjs'
import { readRegistryRecord } from './story-registry.mjs'

const CLI = fileURLToPath(new URL('./integrate-story.mjs', import.meta.url))

function cleanScratch(fixture) {
  assert.equal(fixture.f.git('worktree', 'list', '--porcelain').split('\n').filter(line => line.startsWith('worktree ')).length, 2)
  assert.equal(existsSync(path.join(fixture.locations.directory, 'integration.lock')), false)
}

test('integrate verb is retired and returns INVALID with INTEGRATE_RETIRED', () => {
  const fixture = createIntegrationFixture()
  try {
    const res = integrateStory()
    assert.equal(res.status, 'INVALID')
    assert.deepEqual(res.reasons, ['INTEGRATE_RETIRED'])

    const child = spawnSync(process.execPath, [CLI, 'integrate', '9.1', '--generation', '1', '--canonical', fixture.canonical],
      { cwd: fixture.f.root, encoding: 'utf8', windowsHide: true })
    assert.ok(child.stdout.trim(), child.stderr)
    const result = JSON.parse(child.stdout)
    assert.equal(child.status, 4)
    assert.equal(result.status, 'INVALID')
    assert.deepEqual(result.reasons, ['INTEGRATE_RETIRED'])
  } finally { fixture.cleanup() }
})

test('propose happy path pushes branch, creates PR, heartbeats PR_OPEN, leaves develop untouched', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const branchHead = fixture.f.head
    const developHead = fixture.git('rev-parse', 'HEAD')
    let capturedBody = ''
    const gh = fakeGh({
      'pr list': '[]',
      'pr create': (args) => {
        const bodyFileIdx = args.indexOf('--body-file')
        if (bodyFileIdx !== -1 && args[bodyFileIdx + 1]) {
          capturedBody = readFileSync(args[bodyFileIdx + 1], 'utf8')
        }
        return { status: 0, stdout: 'https://github.com/example/repo/pull/101\n', stderr: '' }
      },
      'pr view': JSON.stringify({ number: 101, url: 'https://github.com/example/repo/pull/101' })
    })

    const result = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh })
    assert.equal(result.status, 'APPLIED', JSON.stringify(result))
    assert.equal(result.prNumber, 101)
    assert.equal(result.prUrl, 'https://github.com/example/repo/pull/101')
    assert.equal(result.storyHead, branchHead)
    assert.equal(result.base, developHead)
    assert.ok(result.preflightMerge)

    // Check origin bare repo has the branch pushed to Story head
    const originBranchHead = spawnSync('git', ['rev-parse', 'refs/heads/feature/story-9-1'],
      { cwd: fixture.origin, encoding: 'utf8', windowsHide: true }).stdout.trim()
    assert.equal(originBranchHead, branchHead)

    // Check origin develop and canonical develop are unchanged
    const originDevelopHead = spawnSync('git', ['rev-parse', 'refs/heads/develop'],
      { cwd: fixture.origin, encoding: 'utf8', windowsHide: true }).stdout.trim()
    assert.equal(originDevelopHead, developHead)
    assert.equal(fixture.git('rev-parse', 'HEAD'), developHead)

    // Check gh pr create was called with correct arguments
    const prCreateCall = gh.calls.find(call => call[0] === 'pr' && call[1] === 'create')
    assert.ok(prCreateCall, 'gh pr create must be called')
    assert.equal(prCreateCall[2], '--base')
    assert.equal(prCreateCall[3], 'develop')
    assert.equal(prCreateCall[4], '--head')
    assert.equal(prCreateCall[5], 'feature/story-9-1')
    assert.equal(prCreateCall[6], '--title')
    assert.equal(prCreateCall[7], 'merge(story-9.1): integrate')
    assert.equal(prCreateCall[8], '--body-file')

    // Check body content
    assert.ok(capturedBody.includes(branchHead))
    assert.ok(capturedBody.includes(developHead))
    assert.ok(capturedBody.includes(result.preflightMerge))
    assert.ok(capturedBody.includes('completion: exit 0'))

    // Check marker file
    const markerPath = path.join(fixture.locations.directory, 'integration/9.1.json')
    assert.ok(existsSync(markerPath))
    const marker = JSON.parse(readFileSync(markerPath, 'utf8'))
    assert.equal(marker.status, 'PR_OPEN')
    assert.equal(marker.prNumber, 101)
    assert.equal(marker.prUrl, 'https://github.com/example/repo/pull/101')
    assert.equal(marker.storyHead, branchHead)

    // Check heartbeat state
    const record = readRegistryRecord(fixture.f.root, '9.1').record
    assert.equal(record.state, 'PR_OPEN')

    cleanScratch(fixture)
  } finally { fixture.cleanup() }
})

test('propose reuses open PR if head matches', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const branchHead = fixture.f.head
    const gh = fakeGh({
      'pr list': JSON.stringify([{ number: 42, url: 'https://github.com/example/repo/pull/42', headRefOid: branchHead }])
    })

    const result = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh })
    assert.equal(result.status, 'READY', JSON.stringify(result))
    assert.equal(result.prNumber, 42)
    assert.equal(result.prUrl, 'https://github.com/example/repo/pull/42')

    // gh pr create must NOT be called
    const prCreateCall = gh.calls.find(call => call[0] === 'pr' && call[1] === 'create')
    assert.equal(prCreateCall, undefined)

    // Marker and heartbeat still updated to PR_OPEN
    const record = readRegistryRecord(fixture.f.root, '9.1').record
    assert.equal(record.state, 'PR_OPEN')

    cleanScratch(fixture)
  } finally { fixture.cleanup() }
})

test('propose refuses with PR_HEAD_MISMATCH when open PR head differs', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const gh = fakeGh({
      'pr list': JSON.stringify([{ number: 42, url: 'https://github.com/example/repo/pull/42', headRefOid: 'other-sha-00000000000000000000000000000000' }])
    })

    const result = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh })
    assert.equal(result.status, 'BLOCKED', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['PR_HEAD_MISMATCH'])

    cleanScratch(fixture)
  } finally { fixture.cleanup() }
})

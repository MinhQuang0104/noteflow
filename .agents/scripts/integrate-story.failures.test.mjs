import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { createIntegrationFixture, assertTemporary, fakeGh } from './integration-test-fixture.mjs'
import { proposeStory } from './integrate-story.mjs'

function cleanScratch(fixture) {
  assert.equal(fixture.f.git('worktree', 'list', '--porcelain').split('\n').filter(line => line.startsWith('worktree ')).length, 2)
  assert.equal(existsSync(path.join(fixture.locations.directory, 'integration.lock')), false)
}

test('merge conflicts report paths and preserve develop and claim without pushing', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    fixture.write('src/implementation.txt', 'conflicting develop implementation\n')
    fixture.git('add', 'src/implementation.txt'); fixture.git('commit', '-qm', 'develop conflict')
    fixture.git('push', 'origin', 'develop')
    const base = fixture.git('rev-parse', 'HEAD')
    const gh = fakeGh()
    const result = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh })
    assert.equal(result.status, 'BLOCKED', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['MERGE_CONFLICT'])
    assert.deepEqual(result.paths, ['src/implementation.txt'])
    assert.equal(fixture.git('rev-parse', 'HEAD'), base)
    assert.ok(existsSync(fixture.locations.record))

    // Origin must not have received any push of the Story branch
    const originStoryRef = spawnSync('git', ['rev-parse', '--verify', 'refs/heads/feature/story-9-1'],
      { cwd: fixture.origin, encoding: 'utf8', windowsHide: true })
    assert.notEqual(originStoryRef.status, 0)

    // gh was not called
    assert.equal(gh.calls.length, 0)
    cleanScratch(fixture)
  } finally { fixture.cleanup() }
})

test('an integration check that never left the heavy test queue is reported as such, not as a failed check', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    fixture.setChecks([{ id: 'queued', argv: [process.execPath, '-e',
      "console.error('HEAVY_RUN ' + JSON.stringify({ status: 'QUEUE_TIMEOUT' }));process.exitCode = 75"] }])
    const gh = fakeGh()
    const result = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh })
    assert.equal(result.status, 'BLOCKED', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['INTEGRATION_CHECK_QUEUE_TIMEOUT'])
    assert.equal(gh.calls.length, 0)
    cleanScratch(fixture)
  } finally { fixture.cleanup() }
})

test('failing integration check retains logs and leaves develop unchanged without pushing', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    fixture.setChecks([{ id: 'failure', argv: [process.execPath, '-e', "console.log('fixture failure');process.exit(17)"] }])
    const base = fixture.git('rev-parse', 'HEAD')
    const gh = fakeGh()
    const result = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh })
    assert.equal(result.status, 'BLOCKED', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['INTEGRATION_CHECK_FAILED'])
    assert.match(readFileSync(result.logs[0].path, 'utf8'), /fixture failure/)
    assert.equal(result.logs[0].exitCode, 17)
    assert.equal(fixture.git('rev-parse', 'HEAD'), base)

    // Origin must not have received any push
    const originStoryRef = spawnSync('git', ['rev-parse', '--verify', 'refs/heads/feature/story-9-1'],
      { cwd: fixture.origin, encoding: 'utf8', windowsHide: true })
    assert.notEqual(originStoryRef.status, 0)

    assert.equal(gh.calls.length, 0)
    cleanScratch(fixture)
  } finally { fixture.cleanup() }
})

test('failing gh pr create sets registry state to BLOCKED and rerun with working stub ends PR_OPEN', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const failingGh = fakeGh({
      'pr create': { status: 1, stderr: 'gh pr create network failure' }
    })
    const failedResult = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: failingGh })
    assert.equal(failedResult.status, 'ERROR')
    assert.match(failedResult.reasons[0], /GH_FAILED:pr_create/)

    // Registry record and marker must end BLOCKED
    const record = JSON.parse(readFileSync(fixture.locations.record, 'utf8'))
    assert.equal(record.state, 'BLOCKED')
    const marker = JSON.parse(readFileSync(path.join(fixture.locations.directory, 'integration', '9.1.json'), 'utf8'))
    assert.equal(marker.status, 'BLOCKED')

    // Rerun with working gh stub
    const workingGh = fakeGh()
    const rerunResult = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: workingGh })
    assert.equal(rerunResult.status, 'APPLIED')
    assert.deepEqual(rerunResult.reasons, [])

    const recordAfter = JSON.parse(readFileSync(fixture.locations.record, 'utf8'))
    assert.equal(recordAfter.state, 'PR_OPEN')
    const markerAfter = JSON.parse(readFileSync(path.join(fixture.locations.directory, 'integration', '9.1.json'), 'utf8'))
    assert.equal(markerAfter.status, 'PR_OPEN')
    cleanScratch(fixture)
  } finally {
    fixture.cleanup()
  }
})

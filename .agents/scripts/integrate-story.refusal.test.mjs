import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { createIntegrationFixture, assertTemporary, fakeGh } from './integration-test-fixture.mjs'
import { createV4Fixture } from './v4-architecture-fixture.mjs'
import { proposeStory } from './integrate-story.mjs'

function cleanScratch(fixture) {
  assert.equal(fixture.f.git('worktree', 'list', '--porcelain').split('\n').filter(line => line.startsWith('worktree ')).length, 2)
  assert.equal(existsSync(path.join(fixture.locations.directory, 'integration.lock')), false)
}

test('foreign canonical repository and a non-integration checkout are refused without ref changes', () => {
  const fixture = createIntegrationFixture(), other = createV4Fixture()
  try {
    assertTemporary(other.root); assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const base = fixture.git('rev-parse', 'HEAD'), otherHead = other.git(['rev-parse', 'HEAD'])
    assert.deepEqual(proposeStory(fixture.f.root, '9.1', 1, other.root, { gh: fakeGh() }).reasons, ['WRONG_REPOSITORY'])
    assert.equal(other.git(['rev-parse', 'HEAD']), otherHead)
    fixture.git('checkout', '-b', 'owner-branch')
    assert.deepEqual(proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: fakeGh() }).reasons, ['CANONICAL_NOT_ON_INTEGRATION'])
    assert.equal(fixture.git('rev-parse', 'develop'), base)
    cleanScratch(fixture)
  } finally { fixture.cleanup(); other.cleanup() }
})

test('not-done Story and invalid integration checks fail before develop or registry changes', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const planPath = '_bmad-output/implementation-artifacts/story-9-1-plan.md'
    const original = fixture.f.readPlan(), record = readFileSync(fixture.locations.record, 'utf8')
    fixture.f.write(planPath, original.replace('lifecycle_snapshot: done', 'lifecycle_snapshot: review'))
    assert.deepEqual(proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: fakeGh() }).reasons, ['STORY_NOT_DONE'])
    fixture.f.write(planPath, original)
    fixture.write('.agents/config/integration-checks.json', '{"schema":"integration-checks-v1","checks":[]}')
    fixture.git('add', '.agents/config/integration-checks.json'); fixture.git('commit', '-qm', 'invalid check config')
    fixture.git('push', 'origin', 'develop')
    const base = fixture.git('rev-parse', 'HEAD'), result = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: fakeGh() })
    assert.deepEqual(result.reasons, ['INTEGRATION_CHECKS_INVALID'])
    assert.equal(fixture.git('rev-parse', 'HEAD'), base)
    assert.equal(readFileSync(fixture.locations.record, 'utf8'), record)
    cleanScratch(fixture)
  } finally { fixture.cleanup() }
})

test('Story branch kind must be story or legacy-story and never integration branch', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    fixture.f.git('checkout', '-b', 'feature/custom-feature')
    const recordPath = fixture.locations.record
    const record = JSON.parse(readFileSync(recordPath, 'utf8'))
    record.branch = 'feature/custom-feature'
    fixture.f.write(recordPath.slice(fixture.f.root.length + 1), JSON.stringify(record))

    const result = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: fakeGh() })
    assert.equal(result.status, 'BLOCKED')
    assert.deepEqual(result.reasons, ['STORY_BRANCH_KIND'])
  } finally { fixture.cleanup() }
})

test('push rejected by origin blocks before PR creation', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const tree = fixture.git('rev-parse', 'HEAD^{tree}')
    const dummy = fixture.git('commit-tree', tree, '-m', 'conflicting remote branch')
    fixture.git('push', 'origin', `${dummy}:refs/heads/feature/story-9-1`)

    const gh = fakeGh()
    const result = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh })
    assert.equal(result.status, 'BLOCKED', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['PUSH_REJECTED'])
    assert.equal(gh.calls.length, 0)
    cleanScratch(fixture)
  } finally { fixture.cleanup() }
})

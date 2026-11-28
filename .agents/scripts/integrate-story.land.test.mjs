import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createIntegrationFixture, assertTemporary, fakeGh } from './integration-test-fixture.mjs'
import { proposeStory, landStory } from './integrate-story.mjs'

test('land happy path verifies owner merge, fast-forwards canonical develop, releases claim', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const ghPropose = fakeGh({
      'pr list': '[]',
      'pr create': '',
      'pr view': JSON.stringify({ number: 55, url: 'https://github.com/example/repo/pull/55' })
    })
    const propRes = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghPropose })
    assert.equal(propRes.status, 'APPLIED')

    const { mergeCommit, storyHead } = fixture.simulateMerge()

    const ghLand = fakeGh({
      'pr view': JSON.stringify({
        state: 'MERGED',
        baseRefName: 'develop',
        headRefOid: storyHead,
        mergeCommit: { oid: mergeCommit }
      })
    })

    const result = landStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghLand })
    assert.equal(result.status, 'APPLIED', JSON.stringify(result))
    assert.equal(result.mergeCommit, mergeCommit)

    // Canonical develop is now at mergeCommit
    assert.equal(fixture.git('rev-parse', 'HEAD'), mergeCommit)
    assert.equal(fixture.git('show', '-s', '--format=%s', 'HEAD'), 'merge(story-9.1): integrate')

    // Claim is released
    assert.equal(existsSync(fixture.locations.record), false)

    // Marker is MERGED
    const marker = JSON.parse(readFileSync(path.join(fixture.locations.directory, 'integration/9.1.json'), 'utf8'))
    assert.equal(marker.status, 'MERGED')
    assert.equal(marker.mergeCommit, mergeCommit)

    // Idempotent rerun returns READY
    const rerun = landStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghLand })
    assert.equal(rerun.status, 'READY')
    assert.deepEqual(rerun.reasons, [])
    assert.equal(rerun.mergeCommit, mergeCommit)
  } finally { fixture.cleanup() }
})

test('land refused when not proposed', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const result = landStory(fixture.f.root, '9.1', 1, fixture.canonical)
    assert.equal(result.status, 'BLOCKED')
    assert.deepEqual(result.reasons, ['NOT_PROPOSED'])
  } finally { fixture.cleanup() }
})

test('land refused when PR is still open', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const ghPropose = fakeGh({
      'pr list': '[]',
      'pr create': '',
      'pr view': JSON.stringify({ number: 55, url: 'https://github.com/example/repo/pull/55' })
    })
    proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghPropose })

    const ghLand = fakeGh({
      'pr view': JSON.stringify({
        state: 'OPEN',
        baseRefName: 'develop',
        headRefOid: fixture.f.head,
        mergeCommit: null
      })
    })

    const result = landStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghLand })
    assert.equal(result.status, 'BLOCKED')
    assert.deepEqual(result.reasons, ['PR_NOT_MERGED'])
    assert.ok(existsSync(fixture.locations.record))
  } finally { fixture.cleanup() }
})

test('land refused when PR is closed unmerged', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const ghPropose = fakeGh({
      'pr list': '[]',
      'pr create': '',
      'pr view': JSON.stringify({ number: 55, url: 'https://github.com/example/repo/pull/55' })
    })
    proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghPropose })

    const ghLand = fakeGh({
      'pr view': JSON.stringify({
        state: 'CLOSED',
        baseRefName: 'develop',
        headRefOid: fixture.f.head,
        mergeCommit: null
      })
    })

    const result = landStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghLand })
    assert.equal(result.status, 'BLOCKED')
    assert.deepEqual(result.reasons, ['PR_CLOSED_UNMERGED'])
    assert.ok(existsSync(fixture.locations.record))
  } finally { fixture.cleanup() }
})

test('land refused when PR base differs from integration branch', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const ghPropose = fakeGh({
      'pr list': '[]',
      'pr create': '',
      'pr view': JSON.stringify({ number: 55, url: 'https://github.com/example/repo/pull/55' })
    })
    proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghPropose })

    const ghLand = fakeGh({
      'pr view': JSON.stringify({
        state: 'MERGED',
        baseRefName: 'main',
        headRefOid: fixture.f.head,
        mergeCommit: { oid: '0000000000000000000000000000000000000000' }
      })
    })

    const result = landStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghLand })
    assert.equal(result.status, 'BLOCKED')
    assert.deepEqual(result.reasons, ['PR_BASE_MISMATCH'])
  } finally { fixture.cleanup() }
})

test('land refused when PR head moved after approval', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const ghPropose = fakeGh({
      'pr list': '[]',
      'pr create': '',
      'pr view': JSON.stringify({ number: 55, url: 'https://github.com/example/repo/pull/55' })
    })
    proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghPropose })

    const ghLand = fakeGh({
      'pr view': JSON.stringify({
        state: 'MERGED',
        baseRefName: 'develop',
        headRefOid: 'different-head-0000000000000000000000000',
        mergeCommit: { oid: '0000000000000000000000000000000000000000' }
      })
    })

    const result = landStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghLand })
    assert.equal(result.status, 'BLOCKED')
    assert.deepEqual(result.reasons, ['PR_HEAD_MISMATCH'])
  } finally { fixture.cleanup() }
})

test('land refused when squash-merged instead of merge commit', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const ghPropose = fakeGh({
      'pr list': '[]',
      'pr create': '',
      'pr view': JSON.stringify({ number: 55, url: 'https://github.com/example/repo/pull/55' })
    })
    proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghPropose })

    const { mergeCommit, storyHead } = fixture.simulateMerge({ squash: true })

    const ghLand = fakeGh({
      'pr view': JSON.stringify({
        state: 'MERGED',
        baseRefName: 'develop',
        headRefOid: storyHead,
        mergeCommit: { oid: mergeCommit }
      })
    })

    const result = landStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghLand })
    assert.equal(result.status, 'BLOCKED')
    assert.deepEqual(result.reasons, ['MERGE_METHOD_INVALID'])
    assert.ok(existsSync(fixture.locations.record))
  } finally { fixture.cleanup() }
})

test('land refused when canonical checkout is dirty', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const ghPropose = fakeGh({
      'pr list': '[]',
      'pr create': '',
      'pr view': JSON.stringify({ number: 55, url: 'https://github.com/example/repo/pull/55' })
    })
    proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghPropose })

    const { mergeCommit, storyHead } = fixture.simulateMerge()

    const ghLand = fakeGh({
      'pr view': JSON.stringify({
        state: 'MERGED',
        baseRefName: 'develop',
        headRefOid: storyHead,
        mergeCommit: { oid: mergeCommit }
      })
    })

    fixture.write('dirty-canonical.txt', 'uncommitted changes\n')
    const result = landStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghLand })
    assert.equal(result.status, 'BLOCKED')
    assert.deepEqual(result.reasons, ['CANONICAL_NOT_CLEAN'])
    assert.ok(existsSync(fixture.locations.record))
  } finally { fixture.cleanup() }
})

test('land refused when canonical checkout is not on integration branch', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const ghPropose = fakeGh({
      'pr list': '[]',
      'pr create': '',
      'pr view': JSON.stringify({ number: 55, url: 'https://github.com/example/repo/pull/55' })
    })
    proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghPropose })

    const { mergeCommit, storyHead } = fixture.simulateMerge()

    const ghLand = fakeGh({
      'pr view': JSON.stringify({
        state: 'MERGED',
        baseRefName: 'develop',
        headRefOid: storyHead,
        mergeCommit: { oid: mergeCommit }
      })
    })

    fixture.git('checkout', '-b', 'some-other-branch')
    const result = landStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghLand })
    assert.equal(result.status, 'BLOCKED')
    assert.deepEqual(result.reasons, ['CANONICAL_NOT_ON_INTEGRATION'])
    assert.ok(existsSync(fixture.locations.record))
  } finally { fixture.cleanup() }
})

test('land returns STALE when canonical develop cannot be fast-forwarded', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const ghPropose = fakeGh({
      'pr list': '[]',
      'pr create': '',
      'pr view': JSON.stringify({ number: 55, url: 'https://github.com/example/repo/pull/55' })
    })
    proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghPropose })

    const { mergeCommit, storyHead } = fixture.simulateMerge()

    // Add unpushed diverged commit in canonical develop
    fixture.write('diverged.txt', 'diverged commit on canonical\n')
    fixture.git('add', 'diverged.txt')
    fixture.git('commit', '-m', 'diverged local commit')

    const ghLand = fakeGh({
      'pr view': JSON.stringify({
        state: 'MERGED',
        baseRefName: 'develop',
        headRefOid: storyHead,
        mergeCommit: { oid: mergeCommit }
      })
    })

    const result = landStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: ghLand })
    assert.equal(result.status, 'STALE')
    assert.deepEqual(result.reasons, ['CANONICAL_NOT_FAST_FORWARD'])
    assert.ok(existsSync(fixture.locations.record))
  } finally { fixture.cleanup() }
})

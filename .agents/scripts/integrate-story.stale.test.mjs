import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { createIntegrationFixture, assertTemporary, fakeGh } from './integration-test-fixture.mjs'
import { proposeStory } from './integrate-story.mjs'

function cleanScratch(fixture) {
  assert.equal(fixture.f.git('worktree', 'list', '--porcelain').split('\n').filter(line => line.startsWith('worktree ')).length, 2)
  assert.equal(existsSync(path.join(fixture.locations.directory, 'integration.lock')), false)
}

test('story branch moved during checks is stale and refuses propose', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const code = `const p=require('path'),c=require('child_process'),r=${JSON.stringify(fixture.f.root)};for(const a of [['commit','--allow-empty','-qm','moved story branch']])c.execFileSync('git',a,{cwd:r});`
    fixture.setChecks([{ id: 'story-move', argv: [process.execPath, '-e', code] }])
    const result = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: fakeGh() })
    assert.equal(result.status, 'STALE', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['STORY_BRANCH_MOVED'])
    cleanScratch(fixture)
  } finally { fixture.cleanup() }
})

test('dirty canonical checkout and stale generation refuse propose before mutation', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const base = fixture.git('rev-parse', 'HEAD')
    assert.deepEqual(proposeStory(fixture.f.root, '9.1', 2, fixture.canonical, { gh: fakeGh() }).reasons, ['GENERATION_FENCED'])
    fixture.write('owner-work.txt', 'uncommitted work\n')
    assert.deepEqual(proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: fakeGh() }).reasons, ['CANONICAL_NOT_CLEAN'])
    assert.equal(fixture.git('rev-parse', 'HEAD'), base)
    cleanScratch(fixture)
  } finally { fixture.cleanup() }
})

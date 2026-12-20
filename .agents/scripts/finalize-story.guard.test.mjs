import { STORY, PLAN, reviewedFixture as fixture } from './story-fixture.mjs'
import { git, write } from './v4-test-helpers.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

import { applyFinalization, prepareFinalization } from './finalize-story.mjs'

const RECEIPT = '_bmad-output/implementation-artifacts/receipts/story-9-1/finalization.json'

test('finalize: HEAD moving after prepare is STALE and writes nothing', () => {
  const f = fixture()
  try {
    const result = applyFinalization(f.root, '9.1', f.head, {
      beforeWrite: () => git(f.root, 'commit', '--allow-empty', '-qm', 'moved head')
    })
    assert.equal(result.status, 'STALE', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['FINALIZATION_GUARD_CHANGED'])
    assert.equal(existsSync(`${f.root}/${RECEIPT}`), false)
    assert.equal(git(f.root, 'status', '--porcelain'), '')
  } finally {
    f.cleanup()
  }
})

test('finalize: Story edited after prepare is refused and nothing is written', () => {
  const f = fixture()
  try {
    const edited = readFileSync(`${f.root}/${STORY}`, 'utf8') + '\nedited mid-command\n'
    const result = applyFinalization(f.root, '9.1', f.head, { beforeWrite: () => write(f.root, STORY, edited) })
    assert.equal(result.status, 'STALE', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['FINALIZATION_GUARD_CHANGED'])
    assert.equal(readFileSync(`${f.root}/${STORY}`, 'utf8'), edited)
    assert.equal(existsSync(`${f.root}/${RECEIPT}`), false)
    assert.equal(git(f.root, 'rev-parse', 'HEAD'), f.head)
  } finally {
    f.cleanup()
  }
})

test('prepare with a Story path pointing at a missing file reports what the inspection reports, not a read error', () => {
  const f = fixture()
  try {
    const plan = readFileSync(`${f.root}/${PLAN}`, 'utf8')
    assert.match(plan, /path: [^\n]*story[^\n]*/)
    write(f.root, PLAN, plan.replace(/(\n  path: )[^\n]+/, '$1_bmad-output/implementation-artifacts/missing-story.md'))
    git(f.root, 'add', '-A'); git(f.root, 'commit', '-qm', 'story path points nowhere')
    const head = git(f.root, 'rev-parse', 'HEAD')
    const result = prepareFinalization(f.root, '9.1', head)
    // Baseline (step-2 code): the same call returned INVALID with these reasons.
    assert.equal(result.status, 'INVALID', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['INVALID', 'STORY_MISSING'])
  } finally {
    f.cleanup()
  }
})

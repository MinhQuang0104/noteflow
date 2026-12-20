import { createCompletionFixture, COMPLETION_STORY as STORY } from './story-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { applyCompletion, recordHumanApproval } from './complete-story.mjs'

function approved(f) {
  return recordHumanApproval(f.root, '9.1', f.head, { action: 'approve_exact_scope', disclosures_acknowledged: true }).commit
}

test('complete: HEAD moving after prepare is STALE and writes nothing', () => {
  const f = createCompletionFixture()
  try {
    const head = approved(f)
    const result = applyCompletion(f.root, '9.1', head, {
      beforeWrite: () => f.git('commit', '--allow-empty', '-qm', 'moved head')
    })
    assert.equal(result.status, 'STALE', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['COMPLETION_GUARD_CHANGED'])
    assert.match(readFileSync(`${f.root}/${STORY}`, 'utf8'), /status: review/)
  } finally {
    f.cleanup()
  }
})

test('complete: Story edited after prepare is refused and not overwritten', () => {
  const f = createCompletionFixture()
  try {
    const head = approved(f)
    const edited = readFileSync(`${f.root}/${STORY}`, 'utf8') + '\nedited mid-command\n'
    const result = applyCompletion(f.root, '9.1', head, { beforeWrite: () => f.write(STORY, edited) })
    assert.equal(result.status, 'STALE', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['COMPLETION_GUARD_CHANGED'])
    assert.equal(readFileSync(`${f.root}/${STORY}`, 'utf8'), edited)
    assert.equal(f.git('rev-parse', 'HEAD'), head)
  } finally {
    f.cleanup()
  }
})

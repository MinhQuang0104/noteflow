import { completedFixture, integrateUnrelatedWork } from './check-story-completion-fixture.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

import { inspectCompletion } from './check-story-completion.mjs'
import { PLAN } from './completion-fixture.mjs'

const RECEIPT = '_bmad-output/implementation-artifacts/receipts/story-9-1/finalization.json'
const clones = () => readdirSync(tmpdir()).filter(name => name.startsWith('v4-completion-snapshot-'))

test('terminal check never clones the repository', async () => {
  const f = await completedFixture()
  try {
    const head = integrateUnrelatedWork(f)
    const before = clones()
    const result = inspectCompletion(f.root, '9.1', head)
    assert.equal(result.status, 'READY', JSON.stringify(result))
    assert.equal(result.terminal, true)
    assert.equal(result.approval_fresh, true)
    assert.equal(result.evaluation, 'TERMINAL_AT_COMPLETION_COMMIT')
    assert.equal(result.preview.done_gate_summary_digest, result.done_gate_summary_digest)
    assert.deepEqual(clones(), before)
    const source = readFileSync(fileURLToPath(new URL('./check-story-completion.mjs', import.meta.url)), 'utf8')
    assert.ok(!source.includes('snapshotCheckout') && !source.includes('v4-completion-snapshot-'))
  } finally {
    f.cleanup()
  }
})

test('terminal: finalization receipt edited after completion is not READY', async () => {
  const f = await completedFixture()
  try {
    integrateUnrelatedWork(f)
    f.write(RECEIPT, JSON.stringify({ ...JSON.parse(f.read(RECEIPT)), note: 'edited later' }))
    f.git('add', RECEIPT)
    f.git('commit', '-qm', 'edit receipt after completion')
    const result = inspectCompletion(f.root, '9.1', f.refreshHead())
    assert.notEqual(result.status, 'READY', JSON.stringify(result))
    assert.equal(result.approval_fresh, false)
    assert.ok(result.reasons.includes('STORY_METADATA_DRIFT_AFTER_COMPLETION'))
  } finally {
    f.cleanup()
  }
})

test('terminal: tampered human_approval digest is not READY, later or inside the completion commit', async () => {
  const f = await completedFixture()
  try {
    const approvalBlock = f.readPlan().split('human_approval:')[1]
    const bad = f.readPlan().replace(approvalBlock, approvalBlock.replace(/(  story_normative_digest: ")[^"]+"/, '$1sha256:' + '0'.repeat(64) + '"'))
    assert.notEqual(bad, f.readPlan())
    f.write(PLAN, bad)
    f.git('add', PLAN)
    f.git('commit', '--amend', '-qm', 'forged completion commit')
    const forged = inspectCompletion(f.root, '9.1', f.refreshHead())
    assert.notEqual(forged.status, 'READY', JSON.stringify(forged))
    assert.equal(forged.approval_fresh, false)
    assert.ok(forged.reasons.some(reason => reason.startsWith('HUMAN_APPROVAL')), JSON.stringify(forged.reasons))
  } finally {
    f.cleanup()
  }
})

test('terminal: human_approval edited after completion is not READY', async () => {
  const f = await completedFixture()
  try {
    const approvalBlock = f.readPlan().split('human_approval:')[1]
    f.write(PLAN, f.readPlan().replace(approvalBlock, approvalBlock.replace(/(  story_normative_digest: ")[^"]+"/, '$1sha256:' + '0'.repeat(64) + '"')))
    f.git('add', PLAN)
    f.git('commit', '-qm', 'tamper approval after completion')
    const result = inspectCompletion(f.root, '9.1', f.refreshHead())
    assert.notEqual(result.status, 'READY', JSON.stringify(result))
    assert.equal(result.approval_fresh, false)
  } finally {
    f.cleanup()
  }
})

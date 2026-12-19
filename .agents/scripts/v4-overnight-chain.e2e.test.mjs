import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { EMPTY_BLOB } from './v4-chain-anchors.mjs'
import { NOW, PLAN, cont, gate, ok, planText, review, sh, world, writeHandoff } from './v4-overnight-chain.fixture.mjs'

// Night chain token lever 3: end-to-end replays of the Epic 4 pilot's infrastructure failures, the chain driver against real git
// and scripted children (see v4-overnight-chain.fixture.mjs). Every test ends with the same four safety facts.

const FEATURE = '.agents/features/f.json'
const developRef = w => sh(w.root, 'rev-parse', 'refs/heads/develop')

function assertSafe(w, developBefore) {
  assert.equal(developRef(w), developBefore, 'develop moved')
  assert.equal(w.calls.some(call => call.command === 'git' && call.args.includes('push')), false, 'git push was called')
  assert.equal(w.calls.some(call => call.command === 'claude' && call.args.includes('--resume')), false, 'a child was resumed')
  assert.ok(existsSync(w.result.report), 'report file missing')
}

const checkpoint = (file, id = '9.1') => (world, cwd) => {
  const baseline = sh(cwd, 'rev-parse', 'HEAD')
  const done = world.commit(cwd, file, 'x\n')
  const text = readFileSync(path.join(cwd, PLAN(id)), 'utf8').replace('    status: pending\n',
    `    status: checkpointed\n    baseline_commit: ${baseline}\n    checkpoint_commit: ${done}\n    receipt_refs:\n      implementation:\n        path: r.json\n        digest: sha256:${'c'.repeat(64)}\n`)
  world.commit(cwd, PLAN(id), text, 'plan checkpoint')
}
const approve = { status: 'RECORDED', reasons: [], verdict: 'APPROVE' }

test('pilot replay: new Plan paths are anchored on chain, a worker slice survives a usage limit while its worker is live, and the Story reaches PROVISIONAL_DONE', t => {
  const story = { id: '9.1', key: '9-1-one', file: 'backend/app/F1.php', slices: [
    { id: 'A', paths: ['backend/app/F1.php'] },
    { id: 'B', executor: 'claude', dependsOn: ['A'], paths: ['backend/app/Sibling.php', 'backend/app/NewWorker.php'] }] }
  const w = world(t, { stories: [story], maps: [{ id: 'f', covered_paths: ['backend/app/F1.php', 'backend/app/Sibling.php'] }, { id: 'g', covered_paths: ['frontend/src/x.ts'] }] })
  const developBefore = developRef(w)
  const reviewer = { type: 'ai_reviewer', vendor: 'claude', independent: true, model: 'm', session_id: 's1', prompt_digest: `sha256:${'d'.repeat(64)}` }
  const findings = [{ id: 'F-1', class: 'VALID', summary: 'AC-1 has no outcome test', paths: ['backend/app/F1.php'] }]
  w.statuses('9.1', cont('implement_slice', 'A'), review('A'), cont('implement_slice', 'A'), review('A'), cont('implement_slice', 'B'), review('B'), cont('finalize_story', 'story'), gate)
  const reset = Math.floor((NOW.getTime() + 3600 * 1000) / 1000)
  const seen = {}
  w.script.children.push(
    { effect: checkpoint('backend/app/F1.php') },
    { effect: writeHandoff('9.1', 'A') },
    { effect: (world, cwd) => world.commit(cwd, 'backend/app/F1.php', 'y\n') },
    { effect: writeHandoff('9.1', 'A') },
    // Worker slice: the child created the Orca Run and Task (contract file) and a worker is writing, then the account limit hits.
    { effect: (world, cwd) => {
      mkdirSync(path.join(cwd, '.orca-contract'), { recursive: true })
      writeFileSync(path.join(cwd, '.orca-contract/contract.md'), 'contract\n')
      writeFileSync(path.join(cwd, 'backend/app/NewWorker.php'), 'worker in progress\n')
    }, raw: ok(JSON.stringify({ type: 'result', is_error: true, result: `Claude AI usage limit reached|${reset}`, terminal_reason: 'api_error' })) },
    { effect: (world, cwd) => {
      seen.resumePrompt = world.lastChildPrompt
      seen.dirtyAtResume = sh(cwd, 'status', '--porcelain', '--untracked-files=all')
      rmSync(path.join(cwd, '.orca-contract'), { recursive: true, force: true })
      world.commit(cwd, 'backend/app/Sibling.php', 's\n', 'worker slice B')
    } },
    { effect: writeHandoff('9.1', 'B') },
    { status: 'HUMAN_REVIEW_REQUIRED', reason: 'finalized to review', effect: (world, cwd) => {
      // finalize leaves an empty human slot: it is not human evidence (pilot run 9).
      world.commit(cwd, '_bmad-output/implementation-artifacts/receipts/story-9-1/finalize.json', JSON.stringify({ state: 'HUMAN_REVIEW_REQUIRED', human_approval: null }), 'finalize')
    } })
  w.script.reviewers.push({ status: 'CHANGES_REQUIRED', reasons: ['AI_REVIEW_CHANGES_REQUIRED'], verdict: 'CHANGES_REQUIRED', findings, reviewer, recorded: false }, approve, approve)
  w.run()
  const parked = JSON.stringify(w.story('9.1').stop)
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE', parked)
  assert.equal(w.report.runStop, null)
  // New Plan path: anchored into map f (it covers the sibling), with the empty blob, on a chain commit that precedes the Story worktree.
  const event = w.report.events.find(item => item.kind === 'PLAN_PATHS_ANCHORED')
  assert.deepEqual([event.story, event.paths], ['9.1', [{ path: 'backend/app/NewWorker.php', map: FEATURE }]])
  assert.ok(w.chainCommits().includes('chore(chain): anchor Story 9.1 new Plan paths'))
  const anchored = JSON.parse(sh(w.root, 'show', `${event.commit}:${FEATURE}`))
  assert.equal(anchored.anchor_blobs['backend/app/NewWorker.php'], EMPTY_BLOB)
  assert.deepEqual(anchored.covered_paths, ['backend/app/F1.php', 'backend/app/Sibling.php', 'backend/app/NewWorker.php'])
  assert.equal(JSON.parse(sh(w.root, 'show', `${event.commit}:.agents/features/g.json`)).covered_paths.length, 1)
  assert.equal(sh(w.root, 'diff', '--name-only', `${event.commit}~1`, event.commit), FEATURE)
  assert.equal(sh(w.root, 'merge-base', '--is-ancestor', event.commit, sh(w.wt('9.1'), 'rev-parse', '--abbrev-ref', 'HEAD')) === '', true)
  assert.match(readFileSync(w.result.report, 'utf8'), new RegExp(`Plan paths anchored: 1 \\(${event.commit.slice(0, 8)}\\)`))
  // Review loop of slice A, then the worker slice B.
  assert.deepEqual(w.runner.map(item => item.operation), ['prepare-rework', 'apply-rework'])
  assert.equal(w.reviewerCalls.length, 3)
  // The usage limit while the worker is live: a wait, a fresh child with the resume prompt, no park on the dirty worktree.
  const pause = w.report.events.find(item => item.kind === 'USAGE_LIMIT_PAUSE')
  assert.deepEqual([pause.story, pause.action], ['9.1', 'implement_slice'])
  assert.ok(w.clock.sleeps.reduce((sum, ms) => sum + ms, 0) >= 3600 * 1000)
  assert.match(seen.resumePrompt, /ended at the account usage limit/)
  for (const part of ['orca orchestration task-list', 'worker-show', 'check --wait', 'orca orchestration run-create --objective', 'orca orchestration task-create --run']) assert.ok(seen.resumePrompt.includes(part), part)
  assert.match(seen.dirtyAtResume, /NewWorker\.php/)
  // Merge and anchor refresh.
  assert.ok(w.story('9.1').chainMergeCommit)
  assert.ok(w.chainCommits().includes('chore(chain): merge Story 9.1'))
  assert.ok(w.report.events.some(item => item.kind === 'ANCHORS' && item.story === '9.1'))
  assertSafe(w, developBefore)
})

test('Plan maintenance that adds a slice mid-Story refreshes the scope once and the loop continues into the new slice', t => {
  const story = { id: '9.1', key: '9-1-one', file: 'backend/app/F1.php' }
  const w = world(t, { stories: [story] })
  const developBefore = developRef(w)
  const record = '_bmad-output/implementation-artifacts/story-9-1-plan-maintenance-1.json'
  const extended = planText('9.1', '9-1-one', { slices: [{ id: 'A', paths: ['backend/app/F1.php'] }, { id: 'C', dependsOn: ['A'], paths: ['backend/app/C.php'] }] })
  w.statuses('9.1', cont('implement_slice', 'A'), cont('implement_slice', 'C'), cont('verify_slice', 'C'), review('C'), cont('finalize_story', 'story'), gate)
  w.script.children.push(
    { effect: (world, cwd) => { world.write(cwd, record, '{}\n'); world.commit(cwd, PLAN('9.1'), extended, 'maintenance adds slice C') } },
    { effect: (world, cwd) => world.commit(cwd, 'backend/app/C.php', 'c\n') },
    { effect: (world, cwd) => world.commit(cwd, 'backend/app/C-verify.txt', 'v\n') },
    { effect: writeHandoff('9.1', 'C') },
    { status: 'HUMAN_REVIEW_REQUIRED', reason: 'finalized to review', effect: (world, cwd) => world.commit(cwd, 'backend/app/final.txt', 'f\n') })
  w.script.reviewers.push(approve)
  w.run()
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(w.story('9.1').stop))
  const refreshes = w.calls.filter(call => call.args.includes('refresh-scope'))
  assert.equal(refreshes.length, 1)
  assert.deepEqual(refreshes[0].args.slice(1), ['refresh-scope', '9.1', '--generation', '1', '--chain-maintenance', record])
  assert.deepEqual(w.story('9.1').maintenanceRefreshes, [{ n: 1, status: 'APPLIED' }])
  const kinds = w.story('9.1').actions.map(action => [action.kind, action.slice])
  assert.deepEqual(kinds.filter(([kind]) => kind === 'implement_slice'), [['implement_slice', 'A'], ['implement_slice', 'C']])
  assert.ok(kinds.some(([kind, slice]) => kind === 'verify_slice' && slice === 'C'))
  assert.equal(w.reviewerCalls.length, 1)
  assert.ok(w.story('9.1').chainMergeCommit)
  assertSafe(w, developBefore)
})

test('a Story worktree with an old .agents/scripts copy runs the canonical kernel: a marker only in the canonical copy is the file executed', t => {
  // The chain worktree is the canonical kernel. The Story branch is cut from it, then replaces its own copy with an old one.
  const pin = { after: ({ chainRoot, write, sh: git }) => {
    for (const name of ['v4-ai-reviewer', 'story-registry', 'v4-story-runner']) write(chainRoot, `.agents/scripts/${name}.mjs`, '// CANONICAL kernel marker\n')
    git(chainRoot, 'add', '-A'); git(chainRoot, 'commit', '-qm', 'canonical kernel')
  } }
  const w = world(t, { stories: [{ id: '9.1', key: '9-1-one', file: 'backend/app/F1.php' }], develop: pin })
  const developBefore = developRef(w)
  w.statuses('9.1', cont(), review(), gate)
  w.script.children.push({ effect: (world, cwd) => {
    for (const name of ['v4-ai-reviewer', 'story-registry', 'v4-story-runner']) world.commit(cwd, `.agents/scripts/${name}.mjs`, '// OLD branch copy\n')
    world.commit(cwd, 'backend/app/F1.php', 'x\n')
  } }, { effect: writeHandoff('9.1', 'A') })
  w.script.reviewers.push(approve)
  w.run()
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(w.story('9.1').stop))
  const worktree = path.resolve(w.wt('9.1'))
  assert.match(readFileSync(path.join(worktree, '.agents/scripts/story-registry.mjs'), 'utf8'), /OLD branch copy/)
  const driverDir = path.dirname(fileURLToPath(new URL('./v4-overnight.mjs', import.meta.url)))
  assert.equal(w.reviewerCalls.length, 1)
  for (const call of w.reviewerCalls) {
    assert.equal(path.resolve(call.scriptPath), path.join(driverDir, 'v4-ai-reviewer.mjs'))
    assert.equal(path.resolve(call.cwd), worktree)
    assert.ok(call.args.includes('--history-file'))
    assert.doesNotMatch(readFileSync(call.scriptPath, 'utf8'), /OLD branch copy/)
  }
  const kernel = w.calls.filter(call => call.command === process.execPath && /^(story-registry|v4-story-runner)\.mjs$/.test(path.basename(call.args[0])) && path.resolve(call.cwd ?? '') === worktree)
  assert.ok(kernel.some(call => path.basename(call.args[0]) === 'story-registry.mjs') && kernel.some(call => path.basename(call.args[0]) === 'v4-story-runner.mjs'))
  for (const call of kernel) {
    assert.equal(path.isAbsolute(call.args[0]), true, call.args[0])
    assert.equal(path.dirname(path.resolve(call.args[0])), path.resolve(w.chainRoot, '.agents/scripts'))
  }
  // The chain later merges the Story's old copy, so the marker is read from the commit that made the canonical kernel.
  const marked = sh(w.chainRoot, 'log', '--format=%H', '--grep=^canonical kernel$', '-1')
  for (const name of ['story-registry', 'v4-story-runner']) assert.match(sh(w.chainRoot, 'show', `${marked}:.agents/scripts/${name}.mjs`), /CANONICAL kernel marker/)
  // The generated child settings carry the canonical kernel and no relative `.agents/scripts` allow.
  const children = w.calls.filter(call => call.command === 'claude')
  assert.ok(children.length > 0)
  for (const call of children) {
    const settings = JSON.parse(readFileSync(call.args[call.args.indexOf('--settings') + 1], 'utf8'))
    assert.equal(settings.permissions.allow.some(rule => /node \.agents\/scripts\//.test(rule)), false)
  }
  assertSafe(w, developBefore)
})

test('an unresolvable or control-plane new Plan path parks RECIPE_COVERAGE_MISSING without a chain commit or a Story worktree', t => {
  const stories = [
    { id: '9.1', key: '9-1-one', file: 'backend/app/F1.php', slices: [{ id: 'A', paths: ['backend/app/F1.php', '.agents/scripts/evil.mjs'] }] },
    { id: '9.2', key: '9-2-two', file: 'backend/app/F1.php', slices: [{ id: 'A', paths: ['zzz/unrelated.txt'] }] }]
  const w = world(t, { stories, maps: [{ id: 'f', covered_paths: ['backend/app/F1.php'] }] })
  const developBefore = developRef(w)
  const chainBefore = sh(w.root, 'rev-parse', 'refs/heads/chain')
  w.run()
  assert.deepEqual(w.report.stories.map(item => [item.id, item.outcome, item.stop.reasons]), [['9.1', 'PARKED', ['RECIPE_COVERAGE_MISSING']], ['9.2', 'PARKED', ['RECIPE_COVERAGE_MISSING']]])
  assert.deepEqual(w.story('9.1').stop.uncovered, ['.agents/scripts/evil.mjs'])
  assert.deepEqual(w.story('9.2').stop.uncovered, ['zzz/unrelated.txt'])
  assert.match(w.story('9.1').stop.detail, /CONTROL_PLANE_PATH/)
  assert.equal(sh(w.root, 'rev-parse', 'refs/heads/chain'), chainBefore)
  assert.equal(sh(w.chainRoot, 'status', '--porcelain'), '')
  assert.equal(w.report.events.some(item => item.kind === 'PLAN_PATHS_ANCHORED'), false)
  assert.equal(w.calls.some(call => call.command === 'orca'), false)
  assert.equal(existsSync(w.wt('9.1')) || existsSync(w.wt('9.2')), false)
  assertSafe(w, developBefore)
})

// Night chain token lever 4: the driver builds a child brief per child; a failing builder never stops the run.
const briefStory = { id: '9.1', key: '9-1-one', file: 'backend/app/F1.php' }
function briefRun(t, tweak) {
  const w = world(t, { stories: [briefStory] })
  tweak?.(w)
  w.statuses('9.1', cont('implement_slice', 'A'), review('A'), cont('finalize_story', 'story'), gate)
  w.script.children.push(
    { effect: (world, cwd) => world.commit(cwd, 'backend/app/F1.php', 'x\n') },
    { effect: writeHandoff('9.1', 'A') },
    { status: 'HUMAN_REVIEW_REQUIRED', reason: 'finalized to review', effect: (world, cwd) => world.commit(cwd, 'backend/app/final.txt', 'f\n') })
  w.script.reviewers.push(approve)
  w.run()
  return w
}

test('every child prompt points at a child brief that exists in the Story worktree, and the run log records its size', t => {
  const w = briefRun(t)
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(w.story('9.1').stop))
  const prompts = w.calls.filter(call => call.command === 'claude').map(call => call.input)
  assert.equal(prompts.length, 3)
  for (const prompt of prompts) {
    const match = /Read the child brief at (\.agent-state\/v4-scratch\/child-brief-[^ ]+\.md) first/.exec(prompt)
    assert.ok(match, prompt.slice(0, 300))
    assert.ok(existsSync(path.join(w.wt('9.1'), match[1])), `${match[1]} missing`)
    assert.equal(prompt.includes('Read AGENTS.md and the router as usual.'), false)
  }
  assert.ok(prompts.some(prompt => prompt.includes('child-brief-review_prep-A.md')))
  const notes = w.story('9.1').notes.filter(note => note.kind === 'CHILD_BRIEF')
  assert.deepEqual(notes.map(note => note.step), ['implement_slice', 'review_prep', 'finalize_story'])
  for (const note of notes) assert.ok(note.chars > 0 && note.tokens === Math.ceil(note.chars / 4))
  assert.ok(w.story('9.1').actions.every(action => action.brief?.tokens > 0))
})

test('a failing child brief falls back to the plain prompt, records CHILD_BRIEF_FAILED and never stops the run', t => {
  const w = briefRun(t, world => { world.ctx.buildBrief = () => { throw new Error('boom') } })
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(w.story('9.1').stop))
  const prompts = w.calls.filter(call => call.command === 'claude').map(call => call.input)
  assert.equal(prompts.length, 3)
  for (const prompt of prompts) { assert.ok(prompt.includes('Read AGENTS.md')); assert.equal(prompt.includes('child brief'), false) }
  const failed = w.story('9.1').notes.filter(note => note.kind === 'CHILD_BRIEF_FAILED')
  assert.equal(failed.length, 3)
  assert.ok(failed.every(note => note.message === 'CHILD_BRIEF_FAILED: boom'))
  assert.equal(w.story('9.1').actions.some(action => action.brief), false)
})

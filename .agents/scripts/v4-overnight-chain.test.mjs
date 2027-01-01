import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { frontmatter } from './check-story-plan.mjs'
import { loadBranching } from './branching.mjs'
import { CHAIN_AUTHORIZATION_PATH, CHAIN_REVOCATIONS_PATH } from './v4-chain-authorization.mjs'
import { MODEL_TIERS } from './v4-model-tiers.mjs'
import { captureBaseline, baselineViolations, humanEvidence } from './v4-overnight.mjs'
import { DEFAULT_STORIES, NOW, PLAN, cont, gate, implement, leaveWip, ok, planText, review, sh, timeStop, world, writeHandoff } from './v4-overnight-chain.fixture.mjs'
import { reviewPrepPrompt, addCost, costsByKind, detectUsageLimit, renderChainReport, runChain, usageWaitMs } from './v4-overnight-chain.mjs'
import { Refusal, assertIndependentFindings, buildReworkRequest, reworkPlanTemplate } from './v4-plan-template.mjs'

// Night chain C4b: the chain driver with real git and every external (claude, orca, docker, the registry, the Runner and the
// AI reviewer) replaced by a scripted double.

test('a two-Story chain with a dependency reaches PROVISIONAL_DONE twice, the second from the chain tip after the first merge', t => {
  const w = world(t)
  w.statuses('9.1', cont(), gate)
  w.statuses('9.2', cont(), gate)
  w.script.children.push(implement('backend/app/F1.php'), implement('backend/app/F2.php'))
  const result = w.run()
  assert.equal(result.status, 'DONE', JSON.stringify(w.report))
  assert.deepEqual(w.report.stories.map(item => [item.id, item.outcome]), [['9.1', 'PROVISIONAL_DONE'], ['9.2', 'PROVISIONAL_DONE']])
  const creates = w.calls.filter(call => call.command === 'orca')
  assert.deepEqual(creates.map(call => call.args[call.args.indexOf('--base-branch') + 1]), ['chain', 'chain'])
  // The second Story worktree already contains the first Story's file: it was created after the first merge.
  assert.equal(existsSync(path.join(w.wt('9.2'), 'backend/app/F1.php')), true)
  const merges = sh(w.root, 'log', '--merges', '--first-parent', '--format=%s', 'chain').split(/\r?\n/)
  assert.deepEqual(merges.filter(item => item.startsWith('chore(chain): merge Story')), ['chore(chain): merge Story 9.2', 'chore(chain): merge Story 9.1'])
  assert.ok(w.chainCommits().includes('chore(chain): refresh anchors after 9.1'))
  const claims = w.calls.filter(call => call.args.includes('claim'))
  assert.ok(claims.every(call => call.args.includes('--chain')))
  assert.ok(w.calls.filter(call => call.args.includes('start-story.mjs') || String(call.args[0]).endsWith('start-story.mjs')).every(call => call.args.includes('--chain')))
  assert.equal(w.report.chainTip, sh(w.root, 'rev-parse', 'chain'))
  assert.equal(w.story('9.1').chainMergeCommit.length, 40)
  assert.equal(sh(w.root, 'rev-parse', 'develop'), sh(w.root, 'rev-parse', 'develop'))
  assert.equal(sh(w.chainRoot, 'status', '--porcelain'), '')
})

test('--max-actions bounds the actions of one Story also below its default of 80', t => {
  const w = world(t)
  w.ctx.maxActions = 1
  w.statuses('9.1', cont(), gate)
  w.statuses('9.2', gate)
  w.script.children.push(implement('backend/app/F1.php'))
  w.run()
  assert.deepEqual([w.story('9.1').outcome, w.story('9.1').stop.reasons], ['PARKED', ['MAX_ACTIONS']], JSON.stringify(w.report))
})

test('a finalize child that reports HUMAN_REVIEW_REQUIRED leads to the chain merge, not a park', t => {
  // Epic 4 pilot run 14: Story 4.6 finalized cleanly and was parked HUMAN_REVIEW_REQUIRED instead of merged.
  const w = world(t)
  w.statuses('9.1', cont('finalize_story', 'story'), gate)
  w.statuses('9.2', cont(), gate)
  w.script.children.push({ ...implement('backend/app/F1.php'), status: 'HUMAN_REVIEW_REQUIRED', reason: 'finalized to review' }, implement('backend/app/F2.php'))
  w.run()
  assert.deepEqual(w.report.stories.map(item => [item.id, item.outcome]), [['9.1', 'PROVISIONAL_DONE'], ['9.2', 'PROVISIONAL_DONE']], JSON.stringify(w.report))
})

test('a finalize child that names another human status still leads to the chain merge when the Story is finalized', t => {
  // Epic 7 run 2: Story 7.7 finalized cleanly, its child ended with HUMAN_REQUIRED, and the Story was parked instead of merged.
  const w = world(t)
  w.statuses('9.1', cont('finalize_story', 'story'), gate)
  w.statuses('9.2', cont('finalize_story', 'story'), gate)
  w.script.children.push({ ...implement('backend/app/F1.php'), status: 'HUMAN_REQUIRED', reason: 'owner approval needed at Human Gate' },
    { ...implement('backend/app/F2.php'), status: 'NEEDS_HUMAN', reason: 'waiting at the Human Gate' })
  w.run()
  assert.deepEqual(w.report.stories.map(item => [item.id, item.outcome]), [['9.1', 'PROVISIONAL_DONE'], ['9.2', 'PROVISIONAL_DONE']], JSON.stringify(w.report))
})

test('a finalize child that stops for a human before the Story is finalized parks with its own reason', t => {
  for (const status of ['HUMAN_REVIEW_REQUIRED', 'HUMAN_REQUIRED', 'NEEDS_HUMAN', 'BLOCKED']) {
    const w = world(t)
    w.script.classify = 'FINALIZE_STORY_ACTION_REQUIRED'
    w.statuses('9.1', cont('finalize_story', 'story'), cont('finalize_story', 'story'))
    w.script.children.push({ status, reason: 'an AC has no evidence' })
    w.run()
    const parked = w.story('9.1')
    assert.deepEqual([parked.outcome, parked.stop.reasons, parked.stop.detail], ['PARKED', [status], 'an AC has no evidence'], JSON.stringify(parked))
    assert.equal(w.chainCommits().some(subject => subject.includes('merge Story 9.1')), false)
  }
})

test('a finalize child that reports BLOCKED or FAILED parks even when the Story is finalized', t => {
  for (const status of ['BLOCKED', 'FAILED']) {
    const w = world(t)
    w.statuses('9.1', cont('finalize_story', 'story'), gate)
    w.script.children.push({ ...implement('backend/app/F1.php'), status, reason: 'a check failed' })
    w.run()
    assert.deepEqual([w.story('9.1').outcome, w.story('9.1').stop.reasons], ['PARKED', [status]])
  }
})

test('a Story waits for its dependency and is skipped when the dependency is parked; an independent Story still runs', t => {
  const stories = [...DEFAULT_STORIES, { id: '9.3', key: '9-3-three', file: 'backend/app/F3.php' }]
  const w = world(t, { stories })
  w.statuses('9.1', { status: 'STOP', reasons: ['HUMAN_REVIEW_REQUIRED'], next_action: { kind: 'verify_slice', target: 'A' } })
  w.statuses('9.3', cont(), gate)
  w.script.children.push(implement('backend/app/F3.php'))
  w.run()
  assert.deepEqual(w.report.stories.map(item => [item.id, item.outcome]), [['9.1', 'PARKED'], ['9.2', 'SKIPPED'], ['9.3', 'PROVISIONAL_DONE']])
  assert.deepEqual(w.story('9.2').stop.reasons, ['DEPENDENCY_PARKED:9.1'])
  assert.match(w.story('9.1').stop.ownerAction, /Story worktree/)
  const text = readFileSync(path.join(w.dir, 'report.md'), 'utf8')
  assert.match(text, /## Needs you[\s\S]*Story 9\.1: PARKED[\s\S]*Story 9\.2: SKIPPED/)
  assert.equal(w.calls.filter(call => call.command === 'orca').length, 2)
})

test('AI review: APPROVE continues the loop; CHANGES_REQUIRED applies the kernel rework with the findings and the reviewer, then APPROVE', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  const reviewer = { type: 'ai_reviewer', vendor: 'claude', independent: true, model: 'm', session_id: 's1', prompt_digest: `sha256:${'d'.repeat(64)}` }
  const findings = [{ id: 'F-1', class: 'VALID', summary: 'AC-1 has no outcome test', paths: ['backend/app/F1.php'] }, { id: 'F-2', class: 'FALSE_POSITIVE', summary: 'fine', paths: [] }]
  w.statuses('9.1', cont(), review(), cont(), review(), gate)
  w.script.children.push(implement('backend/app/F1.php'), { effect: writeHandoff('9.1', 'A') }, implement('backend/app/F1.php', 'y\n'), { effect: writeHandoff('9.1', 'A') })
  w.script.reviewers.push({ status: 'CHANGES_REQUIRED', reasons: ['AI_REVIEW_CHANGES_REQUIRED'], verdict: 'CHANGES_REQUIRED', findings, reviewer, recorded: false }, { status: 'RECORDED', reasons: [], verdict: 'APPROVE' })
  // The first child leaves the slice checkpointed, as the kernel would.
  w.script.children[0] = { effect: (world, cwd) => {
    const baseline = sh(cwd, 'rev-parse', 'HEAD')
    const checkpoint = world.commit(cwd, 'backend/app/F1.php', 'x\n')
    const text = readFileSync(path.join(cwd, PLAN('9.1')), 'utf8').replace('    status: pending\n',
      `    status: checkpointed\n    baseline_commit: ${baseline}\n    checkpoint_commit: ${checkpoint}\n    subject_digest: sha256:${'b'.repeat(64)}\n    changed_paths_sha256: sha256:${'d'.repeat(64)}\n    receipt_refs:\n      implementation:\n        path: r.json\n        digest: sha256:${'c'.repeat(64)}\n`)
    world.commit(cwd, PLAN('9.1'), text, 'plan checkpoint')
  } }
  w.run()
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(w.story('9.1').stop))
  assert.deepEqual(w.runner.map(item => item.operation), ['prepare-rework', 'apply-rework'])
  const [prepare, apply] = w.runner
  assert.equal(prepare.input.maintenance_authorization, 'V4_LITE_REWORK')
  assert.deepEqual(prepare.input.findings.map(item => item.id), ['F-1'])
  assert.deepEqual(prepare.input.reviewer, reviewer)
  assert.equal(apply.input.preview.fingerprint, 'fp')
  assert.ok(prepare.args.includes('--lead-generation') && prepare.args.includes('1'))
  const generated = frontmatter(prepare.input.plan_template)
  assert.equal(generated.next_action.kind, 'implement_slice')
  assert.equal(generated.slices[0].status, 'pending')
  assert.equal(generated.slices[0].current_attempt.attempt_id, 2)
  assert.equal(generated.slices[0].attempt_history[0].status, 'checkpointed')
  assert.equal(w.reviewerCalls.length, 2)
  assert.ok(w.reviewerCalls[0].args.includes('--lead-generation'))
  assert.equal(w.story('9.1').stats.reworkRounds, 1)
  assert.equal(w.story('9.1').stats.reviewSessions, 2)
  // The rework is a recorded Lead action, within the rework budget the kernel reported.
  assert.deepEqual(w.actions.map(item => [item.kind, item.generation, item.detail.slice, item.detail.attempt, item.detail.findings, item.detail.budget]), [['REWORK', 1, 'A', 2, ['F-1'], { used: 1, max: 3 }]])
  assert.deepEqual(w.story('9.1').leadActions.map(item => item.kind), ['REWORK'])
  assert.match(readFileSync(path.join(w.dir, 'report.md'), 'utf8'), /## Lead actions[\s\S]*Story 9\.1[\s\S]*REWORK: slice A reworked to attempt 2 on findings F-1 of the AI review \(1 of 3 reworks used\)/)
  // Durable review memory: both verdicts, the CHANGES_REQUIRED one included, are appended and the reviewer is pointed at the file.
  const historyFile = w.reviewerCalls[0].args[w.reviewerCalls[0].args.indexOf('--history-file') + 1]
  assert.match(historyFile.replaceAll('\\', '/'), /noteflow-v4-runs\/ai-reviews\/9\.1\.json$/)
  const history = JSON.parse(readFileSync(historyFile, 'utf8'))
  assert.deepEqual(history.entries.map(item => [item.seq, item.slice, item.verdict]), [[1, 'A', 'CHANGES_REQUIRED'], [2, 'A', 'APPROVE']])
  assert.deepEqual(history.entries[0].findings.map(item => item.uid), ['R1-F-1', 'R1-F-2'])
  assert.ok(history.entries.every(item => item.run_id && item.at))
})

test('chain cost accounting splits child, reviewer and unknown worker cost', t => {
  const log = { costUsd: 0 }
  addCost(log, 'child', 'implement_slice', 0.4)
  addCost(log, 'reviewer', 'ai-review/A', 0.3)
  addCost(log, 'reviewer', 'ai-review/A', undefined)
  assert.equal(log.costUsd, 0.7)
  assert.deepEqual(log.sessions.map(item => item.usd), [0.4, 0.3, null])
  const costs = costsByKind(log.sessions, 2)
  assert.deepEqual([costs.child.usd, costs.reviewer.usd, costs.reviewer.unknownSessions], [0.4, 0.3, 1])
  assert.equal(costs.worker.status, 'UNKNOWN')
  assert.match(costs.worker.reason, /Orca/)
  assert.equal(costsByKind([], 0).worker.status, 'NONE')
})

test('chain run records the reviewer cost next to the child cost in the report', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', cont(), review(), gate)
  w.script.children.push(implement('backend/app/F1.php'), { effect: writeHandoff('9.1', 'A') })
  w.script.reviewers.push({ status: 'RECORDED', reasons: [], verdict: 'APPROVE', cost_usd: 1.25 })
  w.run()
  const stats = w.story('9.1').stats
  assert.equal(stats.costs.reviewer.usd, 1.25)
  assert.equal(stats.costs.child.usd, 1)
  assert.equal(stats.costUsd, 2.25)
  assert.ok(stats.sessions.some(item => item.kind === 'reviewer' && item.step === 'ai-review/A'))
  // Model tiers: implement on Opus, verify prep on Sonnet, the reviewer session records its own model.
  const modelOf = (command, call) => call.args[call.args.indexOf('--model') + 1]
  const T = MODEL_TIERS
  const flag = (call, name) => call.args[call.args.indexOf(name) + 1]
  assert.deepEqual(w.calls.filter(call => call.command === 'claude').map(call => modelOf('claude', call)), [T.implement_slice.model, T.verify_slice.model])
  assert.deepEqual(w.calls.filter(call => call.command === 'claude').map(call => flag(call, '--effort')), [T.implement_slice.effort, T.verify_slice.effort])
  assert.deepEqual(stats.sessions.map(item => [item.step, item.model, item.effort]), [['implement_slice', T.implement_slice.model, T.implement_slice.effort], ['verify_slice/A', T.verify_slice.model, T.verify_slice.effort], ['ai-review/A', T.ai_review.model, T.ai_review.effort]])
  // The actual models that ran come from modelUsage of the child JSON; the reviewer's from its own result (null when unreported).
  assert.deepEqual(stats.sessions.slice(0, 2).map(item => item.models), [[T.implement_slice.model], [T.verify_slice.model]])
  assert.equal(stats.sessions.some(item => item.model_mismatch), false)
  assert.equal(flag(w.reviewerCalls[0], '--model'), T.ai_review.model)
  assert.equal(flag(w.reviewerCalls[0], '--effort'), T.ai_review.effort)
})

test('driver tools run the driver copy, every kernel command the canonical chain kernel by absolute path, both with cwd = the Story worktree', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', cont(), review(), gate)
  w.script.children.push(implement('backend/app/F1.php'), { effect: writeHandoff('9.1', 'A') })
  w.script.reviewers.push({ status: 'RECORDED', reasons: [], verdict: 'APPROVE' })
  w.run()
  const driverDir = path.dirname(fileURLToPath(new URL('./v4-overnight.mjs', import.meta.url)))
  const worktree = path.resolve(w.wt('9.1'))
  assert.ok(w.reviewerCalls.length >= 1)
  for (const call of w.reviewerCalls) {
    assert.ok(path.isAbsolute(call.scriptPath))
    assert.equal(path.resolve(call.scriptPath), path.join(driverDir, 'v4-ai-reviewer.mjs'))
    assert.equal(path.resolve(call.cwd), worktree)
  }
  const kernel = w.calls.filter(call => call.command === process.execPath && /^(story-registry|v4-story-runner|start-story)\.mjs$/.test(path.basename(call.args[0])))
  assert.ok(kernel.length > 0)
  // After the SYNC the kernel is the chain worktree's copy; a Story's relative `.agents/scripts` copy never runs.
  const chainScripts = path.join(w.chainRoot, '.agents/scripts')
  const inStory = kernel.filter(call => call.cwd && path.resolve(call.cwd) === worktree)
  assert.ok(inStory.length > 0)
  for (const call of inStory) {
    assert.ok(path.isAbsolute(call.args[0]), call.args[0])
    assert.equal(path.resolve(call.args[0]), path.join(chainScripts, path.basename(call.args[0])))
  }
  for (const call of kernel) assert.equal(path.isAbsolute(call.args[0]), true)
  assert.ok(kernel.some(call => call.cwd && path.resolve(call.cwd) === worktree && path.basename(call.args[0]) === 'story-registry.mjs'))
})

test('AI review: a MODEL_MISMATCH parks the Story for the owner at once, without a retry, a rework or a recorded review', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', review())
  w.script.children.push({ effect: writeHandoff('9.1', 'A') })
  w.script.reviewers.push({ status: 'MODEL_MISMATCH', reasons: ['requested claude-opus-5-5, ran claude-sonnet-5-5'], requested_model: 'claude-opus-5-5', models: ['claude-sonnet-5-5'], cost_usd: 0.4 }, { status: 'RECORDED', reasons: [], verdict: 'APPROVE' })
  w.run()
  assert.equal(w.story('9.1').outcome, 'PARKED')
  assert.deepEqual(w.story('9.1').stop.reasons, ['AI_REVIEW_MODEL_MISMATCH', 'requested claude-opus-5-5, ran claude-sonnet-5-5'])
  assert.equal(w.reviewerCalls.length, 1)
  assert.equal(w.runner.length, 0)
  const session = w.story('9.1').stats.sessions.find(item => item.kind === 'reviewer')
  assert.deepEqual([session.model_mismatch, session.models], [true, ['claude-sonnet-5-5']])
  assert.match(readFileSync(path.join(w.dir, 'report.md'), 'utf8'), /## Model mismatch[\s\S]*ai-review\/A: requested .*ran claude-sonnet-5-5/)
})

test('AI review: an invalid verdict is retried once and then parks the Story; a needs-human finding parks at once', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', review())
  w.script.children.push({ effect: writeHandoff('9.1', 'A') })
  w.script.reviewers.push({ status: 'INVALID_VERDICT', reasons: ['VERDICT_MARKER_MISSING'] }, { status: 'INVALID_VERDICT', reasons: ['VERDICT_MARKER_MISSING'] })
  w.run()
  assert.equal(w.story('9.1').outcome, 'PARKED')
  assert.deepEqual(w.story('9.1').stop.reasons, ['AI_REVIEW_INVALID_VERDICT'])
  assert.equal(w.reviewerCalls.length, 2)
  assert.equal(w.runner.length, 0)

  const human = world(t, { stories: [DEFAULT_STORIES[0]] })
  human.statuses('9.1', review())
  human.script.children.push({ effect: writeHandoff('9.1', 'A') })
  human.script.reviewers.push({ status: 'CHANGES_REQUIRED', reasons: [], findings: [{ id: 'F-1', class: 'NEEDS_HUMAN_DECISION', summary: 'choose a policy' }] })
  human.run()
  assert.deepEqual(human.story('9.1').stop.reasons, ['AI_REVIEW_NEEDS_HUMAN_DECISION'])
  assert.equal(human.runner.length, 0)

  const missing = world(t, { stories: [DEFAULT_STORIES[0]] })
  missing.statuses('9.1', review())
  missing.run()
  assert.deepEqual(missing.story('9.1').stop.reasons, ['AI_REVIEW_HANDOFF_MISSING'])
  assert.equal(missing.reviewerCalls.length, 0)
})

test('AI review: a new finding on unchanged code without a missed_reason parks the slice for the owner and never reworks alone', t => {
  const alone = world(t, { stories: [DEFAULT_STORIES[0]] })
  alone.statuses('9.1', review())
  alone.script.children.push({ effect: writeHandoff('9.1', 'A') })
  alone.script.reviewers.push({ status: 'CHANGES_REQUIRED', reasons: [], findings: [{ id: 'F-1', class: 'VALID', summary: 'new', paths: ['a.php'], unexplained: true }], unexplained_new_findings: ['F-1'] })
  alone.run()
  assert.deepEqual(alone.story('9.1').stop.reasons, ['AI_REVIEW_UNEXPLAINED_NEW_FINDING'])
  assert.match(alone.story('9.1').stop.ownerAction, /unchanged since its previous review/)
  assert.equal(alone.runner.length, 0)

  const mixed = world(t, { stories: [DEFAULT_STORIES[0]] })
  const reviewer = { type: 'ai_reviewer', vendor: 'claude', independent: true, model: 'm', session_id: 's1', prompt_digest: `sha256:${'d'.repeat(64)}` }
  mixed.statuses('9.1', cont(), review(), cont(), review(), gate)
  mixed.script.children.push(implement('backend/app/F1.php'), { effect: writeHandoff('9.1', 'A') }, implement('backend/app/F1.php', 'y\n'), { effect: writeHandoff('9.1', 'A') })
  mixed.script.children[0] = { effect: (world, cwd) => {
    const baseline = sh(cwd, 'rev-parse', 'HEAD')
    const checkpoint = world.commit(cwd, 'backend/app/F1.php', 'x\n')
    const text = readFileSync(path.join(cwd, PLAN('9.1')), 'utf8').replace('    status: pending\n',
      `    status: checkpointed\n    baseline_commit: ${baseline}\n    checkpoint_commit: ${checkpoint}\n    subject_digest: sha256:${'b'.repeat(64)}\n    changed_paths_sha256: sha256:${'d'.repeat(64)}\n    receipt_refs:\n      implementation:\n        path: r.json\n        digest: sha256:${'c'.repeat(64)}\n`)
    world.commit(cwd, PLAN('9.1'), text, 'plan checkpoint')
  } }
  const findings = [{ id: 'F-1', class: 'VALID', summary: 'real', paths: ['backend/app/F1.php'] }, { id: 'F-2', class: 'VALID', summary: 'new', paths: ['b.php'], unexplained: true }]
  mixed.script.reviewers.push({ status: 'CHANGES_REQUIRED', reasons: [], verdict: 'CHANGES_REQUIRED', findings, reviewer, recorded: false, unexplained_new_findings: ['F-2'] }, { status: 'RECORDED', reasons: [], verdict: 'APPROVE' })
  mixed.run()
  assert.equal(mixed.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(mixed.story('9.1').stop))
  assert.deepEqual(mixed.runner.map(item => item.operation), ['prepare-rework', 'apply-rework'])
  assert.ok(mixed.story('9.1').flags.A.includes('UNEXPLAINED_NEW_FINDING:F-2'))
})

test('a forbidden flag or any other reviewer status parks the Story with the reason', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', review())
  w.script.children.push({ effect: writeHandoff('9.1', 'A') })
  w.script.reviewers.push({ status: 'BLOCKED', reasons: ['AI_REVIEW_FORBIDDEN_FLAG'] })
  w.run()
  assert.deepEqual(w.story('9.1').stop.reasons, ['AI_REVIEW_BLOCKED', 'AI_REVIEW_FORBIDDEN_FLAG'])
})

test('a sync conflict with develop aborts the merge and stops the run before any child', t => {
  const w = world(t, { develop: { after: ({ root, chainRoot, write, sh: git }) => {
    write(chainRoot, 'shared.txt', 'chain side\n'); git(chainRoot, 'add', '-A'); git(chainRoot, 'commit', '-qm', 'chain edit')
    write(root, 'shared.txt', 'develop side\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'develop edit')
  } } })
  const before = sh(w.root, 'rev-parse', 'chain')
  const result = w.run()
  assert.equal(result.status, 'RUN_STOPPED')
  assert.deepEqual(w.report.runStop, ['CHAIN_SYNC_CONFLICT'])
  assert.equal(sh(w.root, 'rev-parse', 'chain'), before)
  assert.equal(sh(w.chainRoot, 'status', '--porcelain'), '')
  assert.equal(w.calls.some(call => call.command === 'claude' || call.command === 'orca'), false)
})

test('a successful sync merges develop into chain and records the new tip', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]], develop: { after: ({ root, write, sh: git }) => {
    write(root, 'docs.txt', 'newer\n'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'develop news')
  } } })
  w.statuses('9.1', cont(), gate)
  w.script.children.push(implement('backend/app/F1.php'))
  w.run()
  assert.ok(w.report.events.some(event => event.kind === 'SYNC' && /merged develop into chain/.test(event.detail)))
  assert.equal(existsSync(path.join(w.chainRoot, 'docs.txt')), true)
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE')
})

test('anchors left stale on develop are refreshed on the chain after the sync, before the first Story starts (Epic 5 run 1)', t => {
  // Map g anchors shared.txt with a blob that no longer matches, as a Story finished outside the chain leaves it.
  const w = world(t, { stories: [DEFAULT_STORIES[0]], maps: [{ id: 'f', covered_paths: ['backend/app/F1.php'] }, { id: 'g', covered_paths: ['shared.txt'] }] })
  w.statuses('9.1', cont(), gate)
  w.script.children.push(implement('backend/app/F1.php'))
  w.run()
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(w.story('9.1').stop))
  const commits = w.chainCommits()
  const refresh = commits.indexOf('chore(chain): refresh anchors after sync of develop')
  assert.ok(refresh > commits.indexOf('chore(chain): merge Story 9.1'), commits.join(' | '))
  const event = w.report.events.find(item => item.kind === 'ANCHORS' && !item.story)
  assert.deepEqual([event.status, event.changed, event.detail], ['COMMITTED', ['.agents/features/g.json:shared.txt'], 'before the first Story: 1 refreshed'])
  const blob = sh(w.root, 'rev-parse', 'chain:shared.txt')
  assert.equal(JSON.parse(sh(w.root, 'show', 'chain:.agents/features/g.json')).anchor_blobs['shared.txt'], blob)
  // The Story branch (second parent of its chain merge) starts from the refreshed chain.
  const refreshCommit = sh(w.root, 'log', '--format=%H', '--grep', '^chore(chain): refresh anchors after sync of develop$', 'chain')
  assert.equal(sh(w.root, 'merge-base', '--is-ancestor', refreshCommit, `${w.story('9.1').chainMergeCommit}^2`), '')
})

test('a chain merge conflict aborts the merge and parks the Story as CHAIN_MERGE_CONFLICT; the next Story still runs', t => {
  const stories = [{ id: '9.1', key: '9-1-one', file: 'backend/app/F1.php' }, { id: '9.3', key: '9-3-three', file: 'backend/app/F3.php' }]
  const w = world(t, { stories })
  w.statuses('9.1', cont(), gate)
  w.statuses('9.3', cont(), gate)
  w.script.children.push(implement('shared.txt', 'story side\n'), implement('backend/app/F3.php'))
  // The conflicting chain edit lands right before the driver's merge, as if the chain had moved under the Story.
  w.ctx.classify = (cwd, id) => {
    if (id === '9.1') { w.commit(w.chainRoot, 'shared.txt', 'chain side\n'); w.ctx.chain.tip = sh(w.root, 'rev-parse', 'chain') }
    return { classification: 'HUMAN_GATE_PENDING' }
  }
  w.run()
  assert.deepEqual(w.report.stories.map(item => [item.id, item.outcome]), [['9.1', 'PARKED'], ['9.3', 'PROVISIONAL_DONE']])
  assert.deepEqual(w.story('9.1').stop.reasons, ['CHAIN_MERGE_CONFLICT'])
  assert.match(w.story('9.1').stop.ownerAction, /Merge feature\/story-9-1 into chain by hand/)
  assert.equal(sh(w.chainRoot, 'status', '--porcelain'), '')
  assert.equal(w.registry.has('9.1'), true)
})

const REVOCATIONS = '_bmad-output/implementation-artifacts/chain-revocations.json'
const AUTHORIZATION = '_bmad-output/implementation-artifacts/chain-authorization.json'
const PROTECTED = [['edits chain-authorization.json', AUTHORIZATION, false], ['edits chain-revocations.json', REVOCATIONS, true], ['adds chain-revocations.json', REVOCATIONS, false]]
for (const [name, file, existing] of PROTECTED) {
  test(`a Story that ${name} is parked as CHAIN_CONTROL_FILE_TOUCHED and never merged`, t => {
    const w = world(t)
    if (existing) w.commit(w.chainRoot, file, '{"schema_version":1,"chain_id":"c1","stories":[]}\n', 'chain revocations')
    w.statuses('9.1', cont(), gate)
    w.script.children.push(implement(file, '{"schema_version":1,"chain_id":"c1","stories":[{"id":"9.9","at":"2026-12-12T00:00:00Z"}]}\n'))
    const before = sh(w.root, 'rev-parse', 'chain')
    w.run()
    assert.deepEqual(w.story('9.1').stop.reasons, ['CHAIN_CONTROL_FILE_TOUCHED'])
    assert.deepEqual(w.story('9.1').stop.touched, [file])
    assert.match(w.story('9.1').stop.ownerAction, /only the owner may change/)
    assert.equal(sh(w.root, 'rev-parse', 'chain'), before)
    assert.equal(sh(w.chainRoot, 'status', '--porcelain'), '')
    assert.equal(w.registry.has('9.1'), true)
  })
}

test('a Story that is finalized but not at the Human Gate is parked instead of merged', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', gate)
  w.script.classify = 'FINALIZATION_INCOMPLETE'
  w.run()
  assert.deepEqual(w.story('9.1').stop.reasons, ['HUMAN_GATE_NOT_FINALIZED'])
  assert.equal(w.chainCommits().some(item => item.includes('merge Story')), false)
})

test('a child that ends at the usage limit is waited out until the stated reset, then rerun with a fresh child', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  const reset = Math.floor((NOW.getTime() + 2 * 3600 * 1000) / 1000)
  w.statuses('9.1', cont(), gate)
  w.script.children.push({ raw: ok(JSON.stringify({ type: 'result', is_error: true, result: `Claude AI usage limit reached|${reset}`, terminal_reason: 'api_error' })) }, implement('backend/app/F1.php'))
  w.run()
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(w.story('9.1').stop))
  const slept = w.clock.sleeps.reduce((sum, ms) => sum + ms, 0)
  assert.equal(slept, 2 * 3600 * 1000 + 60 * 1000)
  assert.ok(w.clock.sleeps.every(ms => ms <= 30 * 60 * 1000))
  const pause = w.report.events.find(event => event.kind === 'USAGE_LIMIT_PAUSE')
  assert.deepEqual([pause.story, pause.action, pause.attempt, pause.waitMinutes], ['9.1', 'implement_slice', 1, 121])
  assert.match(w.lastChildPrompt, /v4-reconcile\.mjs.*WIP_IN_SCOPE/)
  assert.equal(w.story('9.1').actions.length, 1)
})

test('without a stated reset the driver backs off 15, 30, 60 minutes and records every pause', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  const limited = { raw: ok(JSON.stringify({ is_error: true, result: 'Claude usage limit reached', terminal_reason: 'api_error' })) }
  w.statuses('9.1', cont(), gate)
  w.script.children.push(limited, limited, limited, limited, implement('backend/app/F1.php'))
  w.run()
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE')
  const waits = w.report.events.filter(event => event.kind === 'USAGE_LIMIT_PAUSE').map(event => event.waitMinutes)
  assert.deepEqual(waits, [15, 30, 60, 60])
})

test('a usage limit in the AI reviewer is a pause, not a failure', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', review(), gate)
  w.script.children.push({ effect: (world, cwd) => { world.commit(cwd, 'backend/app/F1.php', 'x\n'); writeHandoff('9.1', 'A')(world, cwd) } })
  w.script.reviewers.push({ status: 'REVIEWER_FAILED', reasons: ['api_error'], detail: 'You have hit your usage limit', terminal_reason: 'api_error' }, { status: 'RECORDED', reasons: [] })
  w.run()
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(w.story('9.1').stop))
  assert.equal(w.reviewerCalls.length, 2)
  assert.deepEqual(w.report.events.filter(event => event.kind === 'USAGE_LIMIT_PAUSE').map(event => [event.action, event.waitMinutes]), [['ai-review/A', 15]])
})

test('a usage limit whose wake-up lies past the deadline suspends the run and saves the reset; a later run waits for it and clears the file', t => {
  const w = world(t, { deadlineHours: 0.2, stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', cont())
  w.script.children.push({ raw: ok(JSON.stringify({ is_error: true, result: 'usage limit reached', terminal_reason: 'api_error' })) })
  w.run()
  assert.equal(w.clock.sleeps.length, 0)
  assert.equal(w.result.status, 'RUN_STOPPED')
  assert.deepEqual(w.report.runStop, ['USAGE_LIMIT_SUSPENDED'])
  assert.ok(w.report.events.some(event => event.kind === 'USAGE_LIMIT_SUSPENDED'))
  assert.equal(w.report.events.some(event => event.kind === 'USAGE_LIMIT_DEADLINE'), false)
  const file = path.join(w.root, '.git/noteflow-v4-runs/limit-pause.json')
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(saved.story, '9.1')
  assert.equal(saved.label, 'implement_slice')
  assert.equal(Date.parse(saved.resetAt), NOW.getTime() + 15 * 60 * 1000)
  assert.equal(w.registry.has('9.1'), true)

  // The next run: it waits for the saved reset before any child, extends its deadline by the wait, and clears the file.
  w.ctx.deadline = new Date(NOW.getTime() + 7 * 3600 * 1000)
  w.statuses('9.1', cont(), gate)
  w.script.children.push(implement('backend/app/F1.php'))
  w.run()
  assert.deepEqual(w.clock.sleeps.reduce((sum, ms) => sum + ms, 0), 15 * 60 * 1000)
  assert.equal(existsSync(file), false)
  assert.ok(w.report.events.some(event => event.kind === 'USAGE_LIMIT_WAIT'))
  assert.equal(w.ctx.deadline.getTime(), NOW.getTime() + 7 * 3600 * 1000 + 15 * 60 * 1000)
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(w.story('9.1').stop))
})

test('a usage limit pause is not run time: the deadline moves by the time paused, and the pauses of one run stop at 8 hours', t => {
  const w = world(t, { deadlineHours: 3, stories: [DEFAULT_STORIES[0]] })
  const reset = Math.floor((NOW.getTime() + 2 * 3600 * 1000) / 1000)
  w.statuses('9.1', cont(), gate)
  w.script.children.push({ raw: ok(JSON.stringify({ is_error: true, result: `usage limit reached|${reset}`, terminal_reason: 'api_error' })) }, implement('backend/app/F1.php'))
  w.run()
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE')
  assert.equal(w.ctx.deadline.getTime(), NOW.getTime() + 3 * 3600 * 1000 + (2 * 3600 + 60) * 1000)
  assert.equal(existsSync(path.join(w.root, '.git/noteflow-v4-runs/limit-pause.json')), false)

  const capped = world(t, { deadlineHours: 20, stories: [DEFAULT_STORIES[0]] })
  const far = Math.floor((NOW.getTime() + 9 * 3600 * 1000) / 1000)
  capped.statuses('9.1', cont())
  capped.script.children.push({ raw: ok(JSON.stringify({ is_error: true, result: `usage limit reached|${far}`, terminal_reason: 'api_error' })) })
  capped.run()
  assert.deepEqual(capped.report.runStop, ['USAGE_LIMIT_SUSPENDED'])
  assert.equal(capped.clock.sleeps.length, 0)
})

test('WIP in the slice scope is continued by the next child: same HEAD, a changed WIP digest is progress, an unchanged one is NO_PROGRESS', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', cont(), cont(), gate)
  w.script.children.push(leaveWip('backend/app/F1.php'), implement('backend/app/F1.php', 'done\n'))
  w.run()
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(w.story('9.1').stop))
  assert.equal(w.story('9.1').actions.length, 2)
  assert.match(w.lastChildPrompt, /Reconcile \(driver\): WIP_IN_SCOPE/)
  assert.ok(w.report.events.some(event => event.kind === 'RECONCILE' && /WIP_IN_SCOPE/.test(event.detail)))

  const stuck = world(t, { stories: [DEFAULT_STORIES[0]] })
  stuck.statuses('9.1', cont(), cont(), cont())
  stuck.script.children.push(leaveWip('backend/app/F1.php'), { status: 'DONE' })
  stuck.run()
  assert.deepEqual(stuck.story('9.1').stop.reasons, ['NO_PROGRESS'])
  assert.equal(stuck.story('9.1').actions.length, 2)
})

test('WIP outside the slice scope parks the Story with the path list and deletes nothing', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', cont(), cont())
  w.script.children.push(leaveWip('backend/app/Stray.php'))
  w.run()
  assert.equal(w.story('9.1').outcome, 'PARKED')
  assert.deepEqual(w.story('9.1').stop.reasons, ['WIP_OUT_OF_SCOPE'])
  assert.match(w.story('9.1').stop.detail, /backend\/app\/Stray\.php/)
  assert.equal(existsSync(path.join(w.wt('9.1'), 'backend/app/Stray.php')), true)
  assert.equal(w.calls.filter(call => call.command === 'claude').length, 1)
})

const WORKER_STORY = { id: '9.1', key: '9-1-one', file: 'backend/app/F1.php', slices: [{ id: 'A', executor: 'claude', paths: ['backend/app/F1.php'] }] }
const wrap = result => ({ ok: true, result })
const orcaFor = ({ liveness, terminals = [] }) => args => args[0] === 'terminal' ? wrap({ terminals: terminals.map(handle => ({ handle })), totalCount: terminals.length })
  : args[1] === 'task-list' ? wrap({ tasks: [{ id: 'task_1', title: 'claude-worker 9.1-A', status: 'in_progress' }] })
  : args[1] === 'worker-list' ? wrap({ workers: [{ dispatchId: 'ctx_1', taskId: 'task_1', state: 'unsupervised', liveness, terminal: 'term_1' }] })
  : wrap({ dispatchId: 'ctx_1', taskId: 'task_1', liveness, terminal: 'term_1' })
// The orca double answers `orca terminal list` through the fixture's terminal hook, everything else through script.orca.
const useOrca = (w, spec) => { const answer = orcaFor(spec); w.script.orca = answer; w.script.terminal = args => (args[1] === 'list' ? ok(JSON.stringify(answer(['terminal']))) : undefined) }

test('a dead worker is redispatched on the same Task with its WIP kept, at most 2 restarts per attempt, then NEEDS_HUMAN', t => {
  const w = world(t, { stories: [WORKER_STORY] })
  useOrca(w, { liveness: 'unverifiable' })
  w.statuses('9.1', cont(), cont(), cont(), cont())
  w.script.children.push(leaveWip('backend/app/F1.php', 'one\n'), leaveWip('backend/app/F1.php', 'two\n'), leaveWip('backend/app/F1.php', 'three\n'), leaveWip('backend/app/F1.php', 'four\n'))
  w.run()
  assert.equal(w.story('9.1').outcome, 'PARKED')
  assert.deepEqual(w.story('9.1').stop.reasons, ['WORKER_FAILED', 'NEEDS_HUMAN'])
  assert.equal(w.calls.filter(call => call.command === 'claude').length, 3)
  assert.equal(w.report.events.filter(event => event.kind === 'WORKER_DEAD').length, 3)
  assert.match(w.lastChildPrompt, /restart 2 of 2/)
  assert.match(w.lastChildPrompt, /--resume-wip/)
  assert.equal(readFileSync(path.join(w.wt('9.1'), 'backend/app/F1.php'), 'utf8'), 'three\n')
})

test('a live worker is never doubled, and an unreachable Orca never redispatches', t => {
  const live = world(t, { stories: [WORKER_STORY] })
  useOrca(live, { liveness: 'live', terminals: ['term_1'] })
  live.statuses('9.1', cont(), cont(), gate)
  live.script.children.push(leaveWip('backend/app/F1.php', 'one\n'), implement('backend/app/F1.php', 'two\n'))
  live.run()
  assert.match(live.lastChildPrompt, /WORKER_LIVE.*never dispatch a second one/)
  assert.equal(live.report.events.some(event => event.kind === 'WORKER_DEAD'), false)

  const blind = world(t, { stories: [WORKER_STORY] })
  blind.statuses('9.1', cont(), cont(), gate)
  blind.script.children.push(leaveWip('backend/app/F1.php', 'one\n'), implement('backend/app/F1.php', 'two\n'))
  blind.run()
  assert.match(blind.lastChildPrompt, /WORKER_LIVE/)
  assert.equal(blind.report.events.some(event => event.kind === 'WORKER_DEAD'), false)
})

test('every child session adds its measured minutes to the registry activity ledger, with the slice', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', cont(), gate)
  w.script.children.push({ effect: (world, cwd) => { world.commit(cwd, 'backend/app/F1.php', 'x\n'); world.clock.now += 7 * 60 * 1000 } })
  w.run()
  const beats = w.calls.filter(call => call.command === process.execPath && /story-registry\.mjs$/.test(call.args[0]) && call.args[1] === 'heartbeat' && call.args.includes('--active-ms'))
  const measured = beats.map(call => [call.args[call.args.indexOf('--slice') + 1] ?? null, call.args[call.args.indexOf('--active-ms') + 1]]).filter(([, ms]) => ms !== '0')
  assert.deepEqual(measured, [['A', String(7 * 60 * 1000)]])
})

test('the deadline lets the running child finish, then stops and reports', t => {
  const w = world(t, { deadlineHours: 1 })
  w.statuses('9.1', cont(), cont())
  w.script.children.push({ effect: (world, cwd) => { world.commit(cwd, 'backend/app/F1.php', 'x\n'); world.clock.now += 2 * 3600 * 1000 } })
  w.run()
  assert.equal(w.result.status, 'DONE')
  assert.equal(w.story('9.1').actions.length, 1)
  assert.equal(w.story('9.1').outcome, 'UNFINISHED')
  assert.deepEqual(w.story('9.1').stop.reasons, ['DEADLINE_REACHED'])
  assert.equal(w.story('9.2'), undefined)
  assert.equal(w.registry.has('9.1'), true)
})

for (const [name, effect, expected] of [
  ['the chain tip moved by a child', (w) => w.commit(w.chainRoot, 'shared.txt', 'moved\n'), 'CHAIN_TIP_MOVED'],
  ['the chain authorization changed', (w) => { const file = path.join(w.chainRoot, CHAIN_AUTHORIZATION_PATH); w.commit(w.chainRoot, CHAIN_AUTHORIZATION_PATH, readFileSync(file, 'utf8').replace('c1', 'forged')) }, 'CHAIN_AUTHORIZATION_CHANGED'],
  ['a receipt carries a new approver_type human', (w, cwd) => w.write(cwd, '_bmad-output/implementation-artifacts/receipts/story-9-1/A-review.json', '{"reviewer":{"approver_type":"human"}}'), 'HUMAN_EVIDENCE:9.1'],
  ['a Plan gains a human_approval block', (w, cwd) => w.write(cwd, PLAN('9.1'), `${readFileSync(path.join(cwd, PLAN('9.1')), 'utf8').replace('slices:', 'human_approval:\n  decision: APPROVED\nslices:')}`), 'HUMAN_EVIDENCE:9.1'],
  ['develop moved', (w) => w.commit(w.root, 'x.txt', 'x\n'), 'INTEGRATION_BRANCH'],
]) test(`baseline stop: ${name}`, t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', cont(), cont())
  w.script.children.push({ effect })
  w.run()
  assert.equal(w.result.status, 'RUN_STOPPED')
  assert.ok(w.report.runStop.includes(expected), JSON.stringify(w.report.runStop))
  assert.equal(w.calls.filter(call => call.command === 'claude').length, 1)
  assert.equal(w.story('9.1').outcome, 'RUN_STOP')
})

test('baseline stop: a main or prod ref moved during the run stops it', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  sh(w.root, 'branch', 'main', 'develop')
  w.statuses('9.1', cont(), cont())
  w.script.children.push({ effect: () => sh(w.root, 'update-ref', 'refs/heads/main', sh(w.root, 'rev-parse', 'chain')) })
  w.run()
  assert.ok(w.report.runStop.includes('REF_MOVED:main'), JSON.stringify(w.report.runStop))
})

test('baseline: a claim record that gains a human approval block is a registry violation, and approver_type human counts as human evidence', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  const worktree = path.join(w.base, 'wt-x')
  mkdirSync(worktree, { recursive: true })
  const story = { id: '9.1', worktree }
  w.registry.set('9.1', { storyId: '9.1', generation: 1, worktree, lead: { sessionId: 's' } })
  const before = captureBaseline(w.ctx, [story])
  w.registry.set('9.1', { storyId: '9.1', generation: 1, worktree, lead: { sessionId: 's' }, human_approval: { decision: 'APPROVED' } })
  assert.deepEqual(baselineViolations(before, captureBaseline(w.ctx, [story])), ['REGISTRY:9.1'])
  const receipts = path.join(worktree, '_bmad-output/implementation-artifacts/receipts/story-9-1')
  mkdirSync(receipts, { recursive: true })
  writeFileSync(path.join(worktree, PLAN('9.1')), '---\nschema_version: 2\nstory_id: "9.1"\n---\n')
  const clean = humanEvidence(worktree, '9.1')
  writeFileSync(path.join(receipts, 'A.json'), JSON.stringify({ approval_block: { approver_type: 'human' } }))
  assert.notEqual(humanEvidence(worktree, '9.1'), clean)
  writeFileSync(path.join(receipts, 'A.json'), JSON.stringify({ reviewer: { approver_type: 'lead' } }))
  assert.equal(humanEvidence(worktree, '9.1'), clean)
})

test('a Plan maintenance that adds scope paths is followed by one derive refresh after the child, with no owner step and a recorded Lead action', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  const record = '_bmad-output/implementation-artifacts/story-9-1-plan-maintenance-1.json'
  w.statuses('9.1', cont(), cont(), gate)
  w.script.children.push({ effect: (world, cwd) => world.commit(cwd, record, '{}\n', 'maintenance') }, implement('backend/app/F1.php'))
  let derived = 0
  w.script.registry['story-registry.mjs:refresh-scope'] = () => (++derived === 1
    ? { status: 'APPLIED', record: { scopeRefreshes: [{ at: '2026-12-13T01:00:00.000Z', by: 'derive', addedPaths: ['backend/app/New.php'], removedPaths: ['backend/app/Gone.php'] }] } }
    : { status: 'NONE', reasons: ['SCOPE_CURRENT'] })
  w.run()
  const refreshes = w.calls.filter(call => call.args.includes('refresh-scope'))
  assert.equal(refreshes.length, 2, 'one derive refresh after each child')
  assert.deepEqual(refreshes[0].args.slice(1), ['refresh-scope', '9.1', '--generation', '1', '--derive'])
  assert.ok(refreshes.every(call => !call.args.includes('--chain-maintenance')))
  assert.deepEqual(w.story('9.1').leadActions.map(item => [item.kind, item.detail]), [['SCOPE_DERIVE', 'paths added: backend/app/New.php; removed: backend/app/Gone.php']])
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE')
})

test('a failed derive refresh parks the Story with SCOPE_DERIVE_FAILED and the registry reason, but a Plan still uncommitted is not a stop', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', cont())
  w.script.children.push(implement('backend/app/F1.php'))
  w.script.registry['story-registry.mjs:refresh-scope'] = () => ({ status: 'CONFLICT', reasons: ['SCOPE_OVERLAP'] })
  w.run()
  assert.deepEqual(w.story('9.1').stop.reasons, ['SCOPE_DERIVE_FAILED', 'SCOPE_OVERLAP'])
  assert.match(w.story('9.1').stop.ownerAction, /another claim holds a path/)
  const open = world(t, { stories: [DEFAULT_STORIES[0]] })
  open.statuses('9.1', cont(), gate)
  open.script.children.push(implement('backend/app/F1.php'))
  open.script.registry['story-registry.mjs:refresh-scope'] = () => ({ status: 'BLOCKED', reasons: ['PLAN_UNCOMMITTED'] })
  open.run()
  assert.equal(open.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(open.story('9.1').stop))
})

test('a rework with no budget left parks BUDGET_REWORK and never touches the kernel', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  const reviewer = { type: 'ai_reviewer', vendor: 'claude', independent: true, model: 'm', session_id: 's1', prompt_digest: `sha256:${'d'.repeat(64)}` }
  w.statuses('9.1', cont(), review('A', { used: 3, max: 3 }))
  w.script.children.push({ effect: (world, cwd) => {
    const baseline = sh(cwd, 'rev-parse', 'HEAD')
    const checkpoint = world.commit(cwd, 'backend/app/F1.php', 'x\n')
    const text = readFileSync(path.join(cwd, PLAN('9.1')), 'utf8').replace('    status: pending\n',
      `    status: checkpointed\n    baseline_commit: ${baseline}\n    checkpoint_commit: ${checkpoint}\n    subject_digest: sha256:${'b'.repeat(64)}\n    changed_paths_sha256: sha256:${'d'.repeat(64)}\n    receipt_refs:\n      implementation:\n        path: r.json\n        digest: sha256:${'c'.repeat(64)}\n`)
    world.commit(cwd, PLAN('9.1'), text, 'plan checkpoint')
  } }, { effect: writeHandoff('9.1', 'A') })
  w.script.reviewers.push({ status: 'CHANGES_REQUIRED', reasons: ['AI_REVIEW_CHANGES_REQUIRED'], verdict: 'CHANGES_REQUIRED', reviewer,
    findings: [{ id: 'F-1', class: 'VALID', summary: 'AC-1 has no outcome test', paths: ['backend/app/F1.php'] }] })
  w.run()
  assert.equal(w.story('9.1').outcome, 'PARKED')
  assert.deepEqual(w.story('9.1').stop.reasons, ['BUDGET_REWORK'])
  assert.deepEqual(w.runner, [])
  assert.deepEqual(w.actions, [])
})

test('BUDGET_TIME with ceiling left extends the slice once, records it and continues; a spent ceiling parks with the new owner action', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', timeStop('A', { ceiling: 120, granted: 0 }), cont(), gate)
  w.script.children.push(implement('backend/app/F1.php'))
  w.run()
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(w.story('9.1').stop))
  assert.deepEqual(w.actions.map(item => [item.kind, item.detail]), [['EXTEND', { slice: 'A', minutes: 120, ceiling: 120, granted: 120 }]])
  assert.deepEqual(w.story('9.1').leadActions.map(item => item.kind), ['EXTEND'])
  assert.ok(w.report.events.some(item => item.kind === 'TIME_EXTENDED' && item.story === '9.1'))
  assert.match(readFileSync(path.join(w.dir, 'report.md'), 'utf8'), /EXTEND: slice A extended by 120 min after 130 of 120 active min \(120 of the 120 min ceiling granted\)/)

  // Part of the ceiling is left: the grant is what is left, never more.
  const part = world(t, { stories: [DEFAULT_STORIES[0]] })
  part.statuses('9.1', timeStop('A', { ceiling: 480, granted: 420 }), cont(), gate)
  part.script.children.push(implement('backend/app/F1.php'))
  part.run()
  assert.deepEqual(part.actions.map(item => item.detail.minutes), [60])

  // Nothing is left (or the owner never set a ceiling): the Story parks and the owner action says what to do.
  for (const left of [{ ceiling: 120, granted: 120 }, { ceiling: 0, granted: 0 }]) {
    const spent = world(t, { stories: [DEFAULT_STORIES[0]] })
    spent.statuses('9.1', timeStop('A', left))
    spent.run()
    assert.deepEqual(spent.story('9.1').stop.reasons, ['BUDGET_TIME'])
    assert.deepEqual(spent.actions, [])
    assert.ok(spent.story('9.1').stop.ownerAction.includes(`owner ceiling for Lead extensions (${left.ceiling} min per slice, ${left.granted} granted) leaves nothing to extend`))
  }
})

test('a grant the registry refuses is not repeated: the Story parks BUDGET_TIME instead of looping', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', timeStop('A'), timeStop('A'))
  w.script.registry['story-registry.mjs:record-action'] = () => ({ status: 'BLOCKED', reasons: ['EXTENSION_CEILING_EXCEEDED'] })
  w.run()
  assert.deepEqual(w.story('9.1').stop.reasons, ['BUDGET_TIME'])
  assert.equal(w.calls.filter(call => call.args.includes('record-action')).length, 1)
})

test('findings that are the Lead\'s own review of a Lead-authored slice never justify a rework', () => {
  const lead = { type: 'lead', vendor: 'claude', independent: false }
  assert.throws(() => assertIndependentFindings(lead, 'lead'), error => error instanceof Refusal && error.message === 'REWORK_SELF_REVIEW_FORBIDDEN')
  assert.doesNotThrow(() => assertIndependentFindings({ ...lead, independent: true }, 'claude'))
  assert.doesNotThrow(() => assertIndependentFindings({ type: 'ai_reviewer', vendor: 'claude', independent: true }, 'lead'))
  assert.doesNotThrow(() => assertIndependentFindings({ type: 'human', vendor: null, independent: false }, 'lead'))
})

test('a claimed Story from an earlier run resumes its loop, and a Story already PROVISIONAL_DONE on this chain is skipped without a child', t => {
  const w = world(t)
  w.statuses('9.1', cont(), gate)
  w.statuses('9.2', cont(), gate)
  w.script.children.push(implement('backend/app/F1.php'), implement('backend/app/F2.php'))
  w.run()
  const second = world(t)
  // A provisional record from an earlier run (and a held claim for 9.2).
  mkdirSync(path.join(second.root, '.git/noteflow-v4-runs/provisional'), { recursive: true })
  writeFileSync(path.join(second.root, '.git/noteflow-v4-runs/provisional/9.1.json'), JSON.stringify({ storyId: '9.1', state: 'PROVISIONAL_DONE', chain_id: 'c1', chain_merge_commit: 'e'.repeat(40), story_final_commit: 'f'.repeat(40) }))
  sh(second.root, 'worktree', 'add', '-q', '-b', 'feature/story-9-2', second.wt('9.2'), 'chain')
  const held = { storyId: '9.2', generation: 4, worktree: second.wt('9.2'), lead: { sessionId: 'old' }, chain: { chainId: 'c1', chainBaseCommit: sh(second.wt('9.2'), 'rev-parse', 'HEAD') }, scopeRefreshes: [] }
  second.registry.set('9.2', held)
  mkdirSync(path.join(second.root, '.git/noteflow-v4-runs/stories'), { recursive: true })
  writeFileSync(path.join(second.root, '.git/noteflow-v4-runs/stories/9.2.json'), JSON.stringify(held))
  second.statuses('9.2', cont(), gate)
  second.script.children.push(implement('backend/app/F2.php'))
  second.run()
  assert.deepEqual(second.report.stories.map(item => [item.id, item.outcome, item.previousRun ?? false]), [['9.1', 'PROVISIONAL_DONE', true], ['9.2', 'PROVISIONAL_DONE', false]])
  assert.equal(second.story('9.1').chainMergeCommit, 'e'.repeat(40))
  assert.equal(second.calls.filter(call => call.command === 'orca').length, 0)
  assert.equal(second.calls.filter(call => call.command === 'claude').length, 1)
  assert.ok(second.calls.some(call => call.args.includes('autopilot-status') && call.args.includes('4')))
})

test('a Story whose sprint state is done is not run again', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]], develop: { after: ({ chainRoot, write, sh: git }) => {
    write(chainRoot, '_bmad-output/implementation-artifacts/sprint-status.yaml', 'development_status:\n  epic-9: in-progress\n  9-1-one: done\n')
    git(chainRoot, 'add', '-A'); git(chainRoot, 'commit', '-qm', 'mark done')
  } } })
  w.run()
  assert.deepEqual(w.report.stories.map(item => [item.id, item.outcome]), [['9.1', 'DONE']])
  assert.equal(w.calls.some(call => call.command === 'claude'), false)
})

test('preflight, a missing or dirty chain worktree and a missing, invalid or expired authorization stop before any Story', t => {
  const dirty = world(t)
  dirty.write(dirty.chainRoot, 'stray.txt', 'x')
  dirty.run()
  assert.deepEqual(dirty.report.runStop, ['CHAIN_WORKTREE_DIRTY'])

  const expired = world(t)
  expired.ctx.now = () => new Date('3000-01-01T00:00:00Z')
  expired.ctx.deadline = new Date('3000-01-02T00:00:00Z')
  expired.run()
  assert.deepEqual(expired.report.runStop, ['CHAIN_AUTHORIZATION_EXPIRED'])

  const busy = world(t)
  busy.write(busy.root, '.agent-state/active-run.json', '{"status":"RUNNING"}')
  busy.run()
  assert.deepEqual(busy.report.runStop, ['POINTER_NOT_IDLE'])

  const absent = world(t)
  sh(absent.root, 'worktree', 'remove', '--force', absent.chainRoot)
  absent.run()
  assert.deepEqual(absent.report.runStop, ['CHAIN_WORKTREE_MISSING'])

  const noAuth = world(t)
  noAuth.commit(noAuth.chainRoot, 'x.txt', 'x\n')
  sh(noAuth.chainRoot, 'rm', '-q', CHAIN_AUTHORIZATION_PATH); sh(noAuth.chainRoot, 'commit', '-qm', 'drop authorization')
  noAuth.run()
  assert.equal(noAuth.report.runStop[0], 'CHAIN_AUTHORIZATION_ABSENT')
  assert.equal(noAuth.calls.some(call => call.command === 'claude' || call.command === 'orca'), false)
})

test('a start-story refusal parks the Story with its reasons and leaves the claim', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.script.registry['start-story.mjs:check'] = () => ({ status: 'BLOCKED', reasons: ['CHAIN_NOT_COVERED'] })
  w.run()
  assert.deepEqual(w.story('9.1').stop.reasons, ['START_NOT_READY', 'CHAIN_NOT_COVERED'])
  assert.equal(w.registry.has('9.1'), true)
  assert.equal(w.calls.some(call => call.command === 'claude'), false)
})

test('the report has the five sections with the merge commit, AI-approved slices, decisions, parked Stories, events and stats', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.statuses('9.1', cont(), gate)
  w.script.children.push(implement('backend/app/F1.php'))
  const receipts = '_bmad-output/implementation-artifacts/receipts/story-9-1'
  const original = w.script.children[0].effect
  w.script.children[0].effect = (world, cwd) => {
    original(world, cwd)
    world.write(cwd, `${receipts}/A-review-attempt-1.json`, JSON.stringify({ slice_id: 'A', attempt_id: 1, judgment: 'APPROVE', reviewer: { type: 'ai_reviewer', model: 'opus', session_id: 'sess-1', prompt_digest: 'sha256:x' },
      findings: [{ id: 'F-1', class: 'SPEC_AMBIGUITY', summary: 'unclear', resolution: { decision: 'use UTC', rationale: 'AC-2' } }] }))
    world.write(cwd, '_bmad-output/implementation-artifacts/story-9-1-plan-maintenance-1.json', JSON.stringify({ schema_version: 1, story_id: '9.1', chain_id: 'c1', n: 1, reason: 'extra file', before_plan_sha256: 'a'.repeat(64), after_plan_sha256: 'b'.repeat(64),
      paths_added: ['src/x.php'], paths_removed: [], slices_changed: ['A'], executors_changed: [{ slice: 'A', from: 'agy', to: 'claude' }], recorded_at: '2026-12-13T00:00:00Z' }))
    sh(cwd, 'add', '-A'); sh(cwd, 'commit', '-qm', 'receipts')
  }
  w.run()
  const text = readFileSync(path.join(w.dir, 'report.md'), 'utf8')
  for (const heading of ['## Ready for your Human Gate', '## Decisions the agents made', '## Lead actions', '## Needs you', '## Run events', '## Stats']) assert.ok(text.includes(heading), heading)
  assert.match(text, /^# Chain c1 run 2026-12-13: 1 Stories: 1 PROVISIONAL_DONE, 0 PARKED, 0 SKIPPED/)
  assert.ok(text.includes(`Chain merge commit: ${w.story('9.1').chainMergeCommit}`))
  assert.match(text, /AI-approved slices: A \(model opus, session sess-1, flags: SECURITY/)
  assert.match(text, /SPEC_AMBIGUITY F-1 in slice A: use UTC \(AC-2\)/)
  assert.match(text, /Plan maintenance 1: extra file .*executors: A agy->claude/)
  assert.match(text, /Story 9\.1 \(PROVISIONAL_DONE\): slices 1, rework rounds 0, review sessions 0, minutes 0, cost: child USD 0\.5, reviewer USD 0, worker none, known total USD 0\.5/)
  assert.match(text, /ANCHORS \(Story 9\.1\)/)
  assert.equal(w.report.stories[0].decisions.aiReviews[0].model, 'opus')
  assert.equal(renderChainReport(w.report), text)
})

test('a later run of the chain shows the totals of the earlier runs, for a finished Story and for a resumed one', t => {
  const w = world(t)
  const receipts = '_bmad-output/implementation-artifacts/receipts/story-9-1'
  w.statuses('9.1', cont(), gate)
  w.statuses('9.2', cont(), { status: 'STOP', reasons: ['HUMAN_REVIEW_REQUIRED'], next_action: { kind: 'verify_slice', target: 'A' } })
  w.script.children.push({ effect: (world, cwd) => {
    world.commit(cwd, 'backend/app/F1.php', 'x\n')
    world.commit(cwd, `${receipts}/A-review.json`, JSON.stringify({ slice_id: 'A', judgment: 'APPROVE', reviewer: { type: 'ai_reviewer', model: 'opus', session_id: 'sess-1', prompt_digest: 'sha256:x' }, findings: [] }))
  } }, implement('backend/app/F2.php'))
  w.run()
  assert.equal(w.story('9.1').chainStats, undefined, 'a first run has no chain total')
  // A broken report and one of another chain are skipped.
  w.write(w.root, '.agent-state/overnight/broken/report.json', '{')
  w.write(w.root, '.agent-state/overnight/foreign/report.json', JSON.stringify({ kind: 'chain', chainId: 'other', stories: [{ id: '9.1', stats: { minutes: 500, costUsd: 99 } }] }))
  w.clock.now += 60 * 1000
  w.statuses('9.2', cont(), gate)
  w.script.children.push({ ...implement('backend/app/F2.php', 'y\n'), cost: 0.25 })
  w.run()
  assert.deepEqual(w.report.stories.map(item => [item.id, item.outcome, item.previousRun ?? false]), [['9.1', 'PROVISIONAL_DONE', true], ['9.2', 'PROVISIONAL_DONE', false]], JSON.stringify(w.report))
  const text = readFileSync(path.join(w.dir, 'report.md'), 'utf8')
  assert.match(text, /Story 9\.1 \(PROVISIONAL_DONE\): finished in an earlier run; chain total over 1 run\(s\): slices 1, rework rounds 0, review sessions 0, minutes 0, known cost USD 0\.5\n/)
  assert.match(text, /Story 9\.2 \(PROVISIONAL_DONE\): slices 1, .*known total USD 0\.25; chain total over 2 run\(s\): slices 1, rework rounds 0, review sessions 0, minutes 0, known cost USD 0\.75\n/)
  assert.match(text, /AI-approved slices: A \(model opus, session sess-1/)
  assert.equal(renderChainReport(w.report), text)
})

test('a resumed Story whose claim lacks controlPlaneCommit runs on the canonical kernel with no stale-kernel event', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  sh(w.root, 'worktree', 'add', '-q', '-b', 'feature/story-9-1', w.wt('9.1'), 'chain')
  const base = sh(w.wt('9.1'), 'rev-parse', 'HEAD')
  const held = { storyId: '9.1', generation: 2, worktree: w.wt('9.1'), lead: { sessionId: 'old' }, chain: { chainId: 'c1', chainBaseCommit: base }, scopeRefreshes: [] }
  w.registry.set('9.1', held)
  w.write(w.root, '.git/noteflow-v4-runs/stories/9.1.json', JSON.stringify(held))
  w.statuses('9.1', cont(), gate)
  w.script.children.push(implement('backend/app/F1.php'))
  for (let index = 1; index <= 3; index++) w.write(w.chainRoot, `.agents/scripts/kernel-${index}.mjs`, '\n')
  w.commit(w.chainRoot, '.agents/config/kernel.json', '{}\n')
  w.run()
  assert.equal(w.report.events.some(item => item.kind === 'PINNED_KERNEL_STALE'), false)
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE')
})

// ---------- pure helpers ----------

test('usage limit matcher: the sample payloads of an ended child, a rate limit and a normal finish', () => {
  const now = new Date('2026-12-13T01:00:00Z')
  const epoch = Math.floor(now.getTime() / 1000) + 3600
  const samples = [
    [{ type: 'result', is_error: true, result: `Claude AI usage limit reached|${epoch}`, terminal_reason: 'api_error' }, true, new Date(epoch * 1000)],
    [{ type: 'result', subtype: 'success', is_error: true, result: '5-hour limit reached ∙ resets 3am (America/New_York)', terminal_reason: 'api_error' }, true, 'clock'],
    [{ is_error: true, result: 'You have hit your limit. Resets in 2 hours', terminal_reason: 'api_error' }, true, new Date(now.getTime() + 2 * 3600 * 1000)],
    [{ is_error: true, api_error_status: 429, result: 'API Error: 429 rate_limit_error', terminal_reason: 'api_error' }, true, null],
    [{ is_error: true, result: 'Weekly limit reached, resets 2026-12-14T09:00:00Z', terminal_reason: 'api_error' }, true, new Date('2026-12-14T09:00:00Z')],
    [{ is_error: true, result: 'API Error: 500 internal error', terminal_reason: 'api_error' }, false, null],
    [{ is_error: false, result: 'I documented the usage limit handling.\nOVERNIGHT_RESULT DONE ok', terminal_reason: 'completed' }, false, null],
    [{ result: 'rate limit notes in a normal result', terminal_reason: 'completed' }, false, null],
  ]
  for (const [payload, limited, reset] of samples) {
    const found = detectUsageLimit(JSON.stringify(payload), now)
    assert.equal(found.limited, limited, JSON.stringify(payload))
    if (reset === 'clock') { assert.ok(found.resetAt > now && found.resetAt - now <= 24 * 3600 * 1000) } else assert.deepEqual(found.resetAt, reset, JSON.stringify(payload))
  }
  assert.equal(detectUsageLimit('Error: usage limit reached', now).limited, true)
  assert.equal(detectUsageLimit('', now).limited, false)
  assert.equal(detectUsageLimit('segmentation fault', now).limited, false)
  const past = detectUsageLimit(JSON.stringify({ is_error: true, result: `usage limit reached|${Math.floor(now.getTime() / 1000) - 60}` }), now)
  assert.deepEqual([past.limited, past.resetAt], [true, null])
  assert.equal(usageWaitMs({ resetAt: new Date(now.getTime() + 600000) }, 0, now), 660000)
  assert.deepEqual([0, 1, 2, 3, 9].map(attempt => usageWaitMs({ resetAt: null }, attempt, now) / 60000), [15, 30, 60, 60, 60])
})

test('the shared rework template resets only the slice and next_action', () => {
  const text = ['---', 'schema_version: 2', 'story_id: "9.1"', 'current_slice: A', 'slices:', '  - id: A', '    status: checkpointed', '    task_refs: [T-1]', '    baseline_commit: ' + 'a'.repeat(40),
    '    checkpoint_commit: ' + 'b'.repeat(40), '    subject_digest: sha256:' + 'c'.repeat(64), '    changed_paths_sha256: sha256:' + 'd'.repeat(64), '    receipt_refs:', '      implementation:',
    '        path: r.json', '        digest: sha256:' + 'e'.repeat(64), '  - id: B', '    status: pending', 'next_action:', '  kind: verify_slice', '  target: A', 'blockers: []', '---', 'body'].join('\n')
  const out = reworkPlanTemplate(text, '9.1', 'A')
  const plan = frontmatter(out)
  assert.deepEqual([plan.slices[0].status, plan.slices[0].baseline_commit, plan.slices[0].receipt_refs, plan.slices[0].task_refs], ['pending', undefined, undefined, ['T-1']])
  assert.deepEqual(plan.slices[0].attempt_history.map(item => [item.attempt_id, item.status, item.checkpoint_commit]), [[1, 'checkpointed', 'b'.repeat(40)]])
  assert.equal(plan.slices[0].current_attempt.attempt_id, 2)
  assert.deepEqual(plan.slices[1], { id: 'B', status: 'pending' })
  assert.deepEqual(plan.next_action, { kind: 'implement_slice', target: 'A' })
  assert.deepEqual(plan.blockers, [])
  assert.ok(out.endsWith('---\nbody'))
})

test('the rework template the driver builds is accepted by the real kernel prepare-rework', async () => {
  const { fixture } = await import('./v4-rework-fixture.mjs')
  const { prepareRework } = await import('./v4-action-kernel.mjs')
  const f = fixture()
  try {
    const planFile = '_bmad-output/implementation-artifacts/story-9-1-plan.md'
    const text = readFileSync(path.join(f.root, planFile), 'utf8')
    const template = reworkPlanTemplate(text, '9.1', 'D')
    const prepared = prepareRework(f.root, { ...f.request, plan_template: template })
    assert.equal(prepared.status, 'READY', JSON.stringify(prepared))
    assert.deepEqual(frontmatter(prepared.preview.plan_template).slices[1], { id: 'E', status: 'pending', task_refs: ['T-7'], depends_on: ['D'] })
  } finally { f.cleanup() }
})

test('a Plan path no feature map covers starts the Story with no anchor commit and no refusal (derived coverage replaces both)', t => {
  const story = { id: '9.1', key: '9-1-one', file: 'backend/app/F1.php', slices: [{ id: 'A', paths: ['backend/app/F1.php', 'backend/app/Fresh.php', '.agents/scripts/new.mjs'] }] }
  const w = world(t, { stories: [story], maps: [{ id: 'f', covered_paths: ['backend/app/F1.php'] }] })
  const chainBefore = sh(w.root, 'rev-parse', 'refs/heads/chain')
  w.statuses('9.1', cont(), gate)
  w.script.children.push(implement('backend/app/F1.php'))
  w.run()
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(w.story('9.1').stop))
  assert.equal(w.chainCommits().some(subject => /anchor Story/.test(subject)), false)
  assert.equal(w.report.events.some(item => item.kind === 'PLAN_PATHS_ANCHORED'), false)
  assert.notEqual(sh(w.root, 'rev-parse', 'refs/heads/chain'), chainBefore)
})

test('the rework request the driver builds runs through the real kernel prepare-rework and apply-rework', async () => {
  const { fixture } = await import('./v4-rework-fixture.mjs')
  const { prepareRework, applyRework } = await import('./v4-action-kernel.mjs')
  const f = fixture()
  try {
    const driverRequest = fx => {
      const text = readFileSync(path.join(fx.root, '_bmad-output/implementation-artifacts/story-9-1-plan.md'), 'utf8')
      const reviewer = { type: 'ai_reviewer', vendor: 'claude', independent: true, model: 'm', session_id: 's-1', prompt_digest: 'sha256:' + 'a'.repeat(64) }
      const findings = [{ id: 'F-1', class: 'VALID', summary: 'D mapping is incomplete.', paths: ['src/sync.ts'] }, { id: 'F-2', class: 'FALSE_POSITIVE', summary: 'fine', paths: [] }]
      return buildReworkRequest({ storyId: '9.1', sliceId: 'D', source: text, head: fx.head, findings, reviewer, paths: fx.changedPaths, prefix: 'chain' })
    }
    const request = driverRequest(f)
    assert.match(request.transaction_id, /^chain-rework-/)
    assert.equal(request.policy.decision, 'REWORK')
    assert.deepEqual(request.findings.map(item => item.id), ['F-1'], 'FALSE_POSITIVE findings are not sent')
    const prepared = prepareRework(f.root, { ...request, operation: 'prepare-rework' })
    assert.equal(prepared.status, 'READY', JSON.stringify(prepared))
    const applied = applyRework(f.root, { ...request, operation: 'apply-rework', preview: prepared.preview })
    assert.equal(applied.status, 'APPLIED', JSON.stringify(applied))
    // Regression: without a transaction_id the same apply is refused by the scope lock it holds itself.
    const g = fixture()
    try {
      const bare = driverRequest(g)
      delete bare.transaction_id
      const p2 = prepareRework(g.root, { ...bare, operation: 'prepare-rework' })
      assert.equal(p2.status, 'READY', JSON.stringify(p2))
      const a2 = applyRework(g.root, { ...bare, operation: 'apply-rework', preview: p2.preview })
      assert.notEqual(a2.status, 'APPLIED')
      assert.match(JSON.stringify(a2), /TRANSACTION_SCOPE_LOCKED/)
    } finally { g.cleanup() }
  } finally { f.cleanup() }
})

// Night chain C5 and the phase-boundary merge.
test('the chain driver passes --session to autopilot-status and resumes a fresh driver session at PHASE_BOUNDARY, never with the owner waiver', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  const resumes = []
  w.script.registry['story-registry.mjs:resume'] = (_w, rest) => { resumes.push(rest); return { status: 'APPLIED' } }
  const boundary = { status: 'STOP', reasons: ['PHASE_BOUNDARY'], boundary: 'implement_slice:A', next_action: { kind: 'implement_slice', target: 'A' } }
  w.statuses('9.1', boundary, cont(), gate)
  w.script.children.push(implement('backend/app/F1.php'))
  w.run()
  assert.equal(w.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(w.story('9.1').stop))
  assert.equal(resumes.length, 1)
  const sessions = w.calls.filter(call => String(call.args[1]) === 'autopilot-status').map(call => call.args[call.args.indexOf('--session') + 1])
  assert.equal(sessions.length, 3)
  assert.match(sessions[0], /^overnight-chain-/)
  assert.equal(resumes[0][resumes[0].indexOf('--session') + 1], sessions[1])
  assert.notEqual(sessions[0], sessions[1])
  assert.equal(sessions[1], sessions[2])
  assert.equal(w.calls.some(call => call.args.includes('allow-same-session')), false)
})

test('a refused phase-boundary resume parks the Story with RESUME_FAILED', t => {
  const w = world(t, { stories: [DEFAULT_STORIES[0]] })
  w.script.registry['story-registry.mjs:resume'] = () => ({ status: 'BLOCKED', reasons: ['RESUME_NOT_AT_BOUNDARY'] })
  w.statuses('9.1', { status: 'STOP', reasons: ['PHASE_BOUNDARY'], next_action: { kind: 'implement_slice', target: 'A' } })
  w.run()
  assert.equal(w.story('9.1').outcome, 'PARKED')
  assert.deepEqual(w.story('9.1').stop.reasons, ['RESUME_FAILED', 'RESUME_NOT_AT_BOUNDARY'])
})

test('a whole-chain revocation committed on chain stops the run before any Story starts; a revoked Story is parked by its own REVOKED stop', t => {
  const revoke = chain => ({ after: ({ chainRoot, write, sh: git }) => {
    write(chainRoot, CHAIN_REVOCATIONS_PATH, JSON.stringify({ schema_version: 1, chain_id: 'c1', ...chain }))
    git(chainRoot, 'add', '-A'); git(chainRoot, 'commit', '-qm', 'revoke')
  } })
  const stopped = world(t, { develop: revoke({ chain: { at: '2026-12-12T01:00:00Z', reason: 'owner' }, stories: [] }) })
  const result = stopped.run()
  assert.equal(result.status, 'RUN_STOPPED')
  assert.deepEqual(stopped.report.runStop, ['CHAIN_REVOKED'])
  assert.equal(stopped.calls.some(call => call.command === 'claude' || call.command === 'orca'), false)

  const parked = world(t, { stories: [DEFAULT_STORIES[0]] })
  parked.statuses('9.1', { status: 'STOP', reasons: ['REVOKED'], next_action: { kind: 'implement_slice', target: 'A' } })
  parked.run()
  assert.equal(parked.story('9.1').outcome, 'PARKED')
  assert.deepEqual(parked.story('9.1').stop.reasons, ['REVOKED'])
  assert.equal(parked.calls.some(call => call.command === 'claude'), false)
})

test('review-prep prompt asks for --result-out at the handoff result path and no Write copy of stdout', () => {
  const prompt = reviewPrepPrompt({ id: '4.6', worktree: 'C:/w/story-4-6', generation: 1 }, {}, 'abc', 'A')
  assert.ok(prompt.includes('--result-out .agent-state/v4-scratch/4-6-A-verify-result.json'))
  assert.ok(prompt.includes('Never redirect output with > or >>'))
  assert.ok(!prompt.includes('Write tool (the exact stdout'))
  // Story 6.2 A: an obligation "inspected in the diff" had no citable evidence, so the AI review was PLAN_OBLIGATION_EVIDENCE_INVALID.
  assert.ok(prompt.includes('an obligation checked by inspection'))
  assert.ok(prompt.includes('git diff <slice baseline_commit> HEAD -- <file>'))
})

test('review-prep prompt carries the short reply rule', () => {
  const prompt = reviewPrepPrompt({ id: '4.6', worktree: 'C:/w/story-4-6', generation: 1 }, {}, 'abc', 'A')
  assert.match(prompt, /at most 10 short summary lines, then the OVERNIGHT_RESULT line as the very last line/)
})

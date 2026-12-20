import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { CHILD_SAFETY_RULES, RULE_DIRTY_RECONCILE, RULE_WORKER_REVIEW, buildChildBrief, childSafetyRules, measure, renderChildBrief, section, sectionNames } from './v4-child-brief.mjs'
import { childPrompt } from './v4-overnight.mjs'
import { reviewPrepPrompt } from './v4-overnight-chain.mjs'

// Night chain token lever 4: the driver-built child brief.

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const BODY_SENTENCE = 'UNIQUE-PLAN-BODY-SENTENCE the zebra audit trail must survive a restart.'
const RECEIPT_CONTENT = 'UNIQUE-RECEIPT-CONTENT-7731'
const KINDS = ['implement_slice', 'rework_slice', 'verify_slice', 'review_prep', 'finalize_story', 'complete_story']

const slice = (id, extra = {}) => `  - id: ${id}\n    status: pending\n    task_refs: [T-${id}]\n    depends_on: []\n    executor: ${extra.executor ?? 'lead'}\n    risk:\n      level: ${extra.risk ?? 'MEDIUM'}\n      flags: []\n    scope:\n      paths: [backend/app/${id}.php, backend/tests/${id}Test.php]\n    verification_obligations:\n      - run php artisan test --filter=${id}Test\n      - ${id} proves the acceptance criterion in full\n${extra.more ?? ''}`
const PLAN = `---\nschema_version: 2\nstory_id: "9.1"\nrisk:\n  level: HIGH\n  flags: []\nslices:\n${slice('A')}${slice('B', { executor: 'claude', more: '    current_attempt:\n      attempt_id: 2\n      executor: claude\n    receipt_refs:\n      implementation:\n        path: r.json\n        digest: sha256:aaaa\n' })}${slice('C', { executor: 'agy' })}next_action:\n  kind: implement_slice\n  target: A\n---\n# Plan 9.1\n\n${BODY_SENTENCE}\n`

const story = { id: '9.1', worktree: REPO, generation: 3 }
const statusFor = (kind, target) => ({ status: 'CONTINUE', reasons: [], next_action: { kind: kind === 'review_prep' ? 'verify_slice' : kind, target } })
const render = (kind, target, resume = false) => renderChildBrief({ worktree: REPO, story, status: statusFor(kind, target), head: 'abc123', kind, slice: target, resume, planText: PLAN, dirty: [' M backend/app/A.php'] })

test('every kind carries every child safety rule and the one reconcile rule, in the brief and the prompt', () => {
  for (const kind of KINDS) for (const target of ['A', 'B', 'C']) for (const resume of [false, true]) {
    const brief = render(kind, target, resume)
    const rules = childSafetyRules(story, { resume })
    for (const rule of CHILD_SAFETY_RULES) assert.ok(brief.includes(rule), `${kind}/${target} brief misses a rule: ${rule.slice(0, 50)}`)
    for (const rule of rules) assert.ok(brief.includes(rule), `${kind}/${target}/${resume} brief misses ${rule.slice(0, 50)}`)
    assert.ok(brief.includes(RULE_DIRTY_RECONCILE))
    assert.match(RULE_DIRTY_RECONCILE, /v4-reconcile\.mjs.*WIP_IN_SCOPE.*never delete.*WIP_OUT_OF_SCOPE/)
    assert.doesNotMatch(RULE_DIRTY_RECONCILE, /the owner decides whether to resume or discard/)
    const prompt = childPrompt(story, statusFor(kind, target), 'abc123', { resume, brief: { relative: '.agent-state/v4-scratch/child-brief-x.md' } })
    for (const rule of rules) assert.ok(prompt.includes(rule), `prompt misses ${rule.slice(0, 50)}`)
  }
})

test('verify of a worker slice makes the child its independent Lead reviewer; a Lead slice and other kinds do not get the rule', () => {
  for (const target of ['B', 'C']) for (const kind of ['verify_slice']) {
    const brief = render(kind, target)
    assert.ok(brief.includes(RULE_WORKER_REVIEW), `${kind}/${target}`)
    for (const text of ['independent Lead reviewer', 'baseline..checkpoint', 'lead-payload.mjs review', 'lead-payload.mjs rework', 'record-review', 'OVERNIGHT_RESULT DONE', 'HIGH_RISK_REQUIRES_HUMAN_REVIEW', 'AI_REVIEW_FORBIDDEN_FLAG'])
      assert.ok(RULE_WORKER_REVIEW.includes(text), text)
  }
  assert.equal(render('verify_slice', 'A').includes(RULE_WORKER_REVIEW), false)
  for (const kind of ['implement_slice', 'rework_slice']) assert.equal(render(kind, 'B').includes(RULE_WORKER_REVIEW), false, kind)
  assert.equal(CHILD_SAFETY_RULES.includes(RULE_WORKER_REVIEW), false)
})

test('a prompt with a brief points at it and drops the startup reading lines; without a brief it is unchanged', () => {
  const status = statusFor('implement_slice', 'A')
  const brief = { relative: '.agent-state/v4-scratch/child-brief-implement_slice-A.md' }
  const withBrief = childPrompt(story, status, 'abc123', { brief })
  assert.ok(withBrief.includes(`Read the child brief at ${brief.relative} first, in one Read`))
  assert.equal(withBrief.includes('Read AGENTS.md and the router as usual.'), false)
  assert.equal(withBrief.includes('Before building any Runner payload, read'), false)
  const plain = childPrompt(story, status, 'abc123')
  assert.ok(plain.includes('Read AGENTS.md and the router as usual.'))
  assert.ok(plain.includes('Before building any Runner payload, read .agents/skills/v4-story-runner/references/runner-payloads.md in this worktree if it exists'))
  assert.equal(plain.includes('child brief'), false)
  assert.equal(childPrompt(story, status, 'abc123', { brief: null }), plain)
  const prep = reviewPrepPrompt(story, status, 'abc123', 'A', { brief })
  assert.ok(prep.includes(`Read the child brief at ${brief.relative}`))
  assert.ok(reviewPrepPrompt(story, status, 'abc123', 'A').includes('Read AGENTS.md, the router and'))
})

test('section() takes a heading through the next heading of the same or higher level and ignores fenced headings', () => {
  const text = '# T\n## One\nbody one\n```\n## not a heading\n```\n### Sub\nsub body\n## Two\nbody two\n'
  assert.equal(section(text, 'One'), '## One\nbody one\n```\n## not a heading\n```\n### Sub\nsub body')
  assert.equal(section(text, 'Two'), '## Two\nbody two')
  assert.equal(section(text, 'Missing'), null)
})

test('sections are chosen by kind', () => {
  const names = (kind, target) => sectionNames(render(kind, target)).join('\n')
  const body = (kind, target) => render(kind, target)
  assert.match(body('verify_slice', 'A'), /## verify_slice payload/)
  assert.match(body('verify_slice', 'A'), /## record-review payload/)
  assert.doesNotMatch(body('verify_slice', 'A'), /## implement_slice payload/)
  assert.match(body('implement_slice', 'A'), /## implement_slice payload/)
  assert.doesNotMatch(body('implement_slice', 'A'), /## record-review payload/)
  assert.match(body('review_prep', 'A'), /## Builder/)
  assert.match(body('review_prep', 'A'), /## record-review payload/)
  assert.doesNotMatch(body('review_prep', 'A'), /## Plan templates/)
  assert.doesNotMatch(body('finalize_story', 'A'), /## Builder/)
  assert.match(body('finalize_story', 'A'), /## Environment pitfalls/)
  assert.match(names('implement_slice', 'A'), /actions\/implement-slice\.md/)
  assert.match(names('rework_slice', 'A'), /actions\/implement-slice\.md/)
  assert.match(names('verify_slice', 'A'), /actions\/verify-slice\.md/)
  assert.match(names('review_prep', 'A'), /actions\/verify-slice\.md/)
  assert.match(names('finalize_story', 'A'), /actions\/finalize-story\.md/)
  assert.match(names('complete_story', 'A'), /actions\/complete-story\.md/)
  assert.doesNotMatch(names('implement_slice', 'A'), /transport/)
  assert.match(names('implement_slice', 'B'), /worker-executor\.md/)
  assert.match(names('implement_slice', 'B'), /claude-worker-transport\.md/)
  assert.doesNotMatch(names('implement_slice', 'B'), /agy-transport\.md/)
  assert.match(names('verify_slice', 'C'), /claude-worker-transport\.md/)
  assert.doesNotMatch(names('verify_slice', 'C'), /agy-transport\.md/)
  assert.doesNotMatch(names('review_prep', 'B'), /transport/)
  assert.doesNotMatch(names('finalize_story', 'B'), /transport/)
  for (const kind of KINDS) {
    const text = render(kind, 'A')
    assert.match(text, /## AGENTS\.md/)
    assert.match(text, /## \.agents\/routing\/task-router\.md/)
    assert.match(text, /## Step state \(what prepare reads\)/)
    assert.match(text, /### CLI contract|CLI contract/)
    assert.match(text, /Shared invariants/)
    assert.match(text, /Lazy context and stop/)
  }
})

test('the step state names the plan slice, dirty paths and commands, but never the Plan body or receipt content', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brief-'))
  try {
    const wt = path.join(dir, 'wt')
    mkdirSync(path.join(wt, '_bmad-output/implementation-artifacts/receipts/story-9-1'), { recursive: true })
    mkdirSync(path.join(wt, '.agent-state/v4-scratch'), { recursive: true })
    mkdirSync(path.join(wt, '.orca-contract'), { recursive: true })
    writeFileSync(path.join(wt, '_bmad-output/implementation-artifacts/story-9-1-plan.md'), PLAN)
    writeFileSync(path.join(wt, '_bmad-output/implementation-artifacts/receipts/story-9-1/B-rework-attempt-2.json'), JSON.stringify({ findings: [{ id: RECEIPT_CONTENT }] }))
    writeFileSync(path.join(wt, '.agent-state/v4-scratch/9-1-B-verify-result.json'), RECEIPT_CONTENT)
    writeFileSync(path.join(wt, '.orca-contract/contract.md'), RECEIPT_CONTENT)
    const calls = []
    const exec = (command, args) => { calls.push([command, ...args]); return { status: 0, stdout: ' M backend/app/B.php\n?? new.txt\n' } }
    const info = buildChildBrief({ worktree: wt, story: { id: '9.1', worktree: wt, generation: 3 }, status: statusFor('implement_slice', 'B'), head: 'abc123', kind: 'implement_slice', slice: 'B', resume: false, exec })
    assert.equal(info.relative, '.agent-state/v4-scratch/child-brief-implement_slice-B.md')
    assert.ok(existsSync(info.path))
    const text = readFileSync(info.path, 'utf8')
    assert.equal(info.chars, text.length)
    assert.equal(info.tokens, Math.ceil(text.length / 4))
    assert.ok(info.sections.includes('Step state (what prepare reads)'))
    assert.ok(calls.some(call => call[0] === 'git' && call.includes('status')))
    assert.ok(text.includes('M backend/app/B.php'))
    assert.ok(text.includes('| B | claude | MEDIUM | pending |'))
    assert.ok(text.includes('attempt_id: 2'))
    assert.ok(text.includes('run php artisan test --filter=BTest'))
    assert.ok(text.includes('B-rework-attempt-2.json'))
    assert.ok(text.includes('.agent-state/v4-scratch/9-1-B-verify-result.json'))
    assert.ok(text.includes('.orca-contract/contract.md'))
    assert.ok(text.includes('node .agents/scripts/lead-payload.mjs implement 9.1 --input .agent-state/v4-scratch/lead-implement-B.json --lead-generation 3'))
    assert.ok(text.includes('--operation prepare --input'))
    assert.ok(text.includes('--result-out .agent-state/v4-scratch/'))
    assert.equal(text.includes(BODY_SENTENCE), false)
    assert.equal(text.includes(RECEIPT_CONTENT), false)
    assert.equal(text.includes('sha256:aaaa'), false)
    assert.ok(text.includes('is not present in this worktree'), 'missing docs are noted, not fatal')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('with the real docs every kind stays well under the 40K token goal', () => {
  for (const kind of KINDS) for (const target of ['A', 'B', 'C']) {
    const text = render(kind, target)
    assert.ok(text.length / 4 < 20000, `${kind}/${target} is ${Math.ceil(text.length / 4)} tokens`)
    assert.equal(text.includes(BODY_SENTENCE), false)
  }
})

test('measure() renders every kind in memory for a Plan file', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'brief-plan-'))
  try {
    const file = path.join(dir, 'plan.md')
    writeFileSync(file, PLAN)
    const rows = measure({ worktree: REPO, story: '9.1', planFile: file, slice: 'B' })
    assert.deepEqual(rows.map(row => row.kind), ['implement_slice', 'rework_slice', 'verify_slice', 'review_prep', 'finalize_story'])
    for (const row of rows) { assert.ok(row.chars > 1000); assert.equal(row.tokens, Math.ceil(row.chars / 4)) }
    assert.ok(rows[0].sections.some(name => name.includes('claude-worker-transport.md')))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

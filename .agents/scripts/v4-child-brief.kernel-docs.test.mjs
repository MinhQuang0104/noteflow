import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { CHILD_SAFETY_RULES, RULE_SOFT_SCOPE, childSafetyRules, renderChildBrief } from './v4-child-brief.mjs'

// The child brief reads control-plane docs from the kernel checkout and states the soft-scope rule (V4 loosening P3).

const SKILL = '.agents/skills/v4-story-runner'
const slice = (id, flags, executor = 'claude') => `  - id: ${id}\n    status: pending\n    task_refs: [T-${id}]\n    depends_on: []\n    executor: ${executor}\n    risk:\n      level: MEDIUM\n      flags: [${flags}]\n    scope:\n      paths: [backend/app/${id}.php]\n    verification_obligations:\n      - run ${id}\n`
const PLAN = `---\nschema_version: 2\nstory_id: "9.1"\nrisk:\n  level: MEDIUM\n  flags: []\nslices:\n${slice('A', '')}${slice('B', 'SECURITY_AUTH')}---\n# Plan\n`
const story = { id: '9.1', worktree: null, generation: 1 }
const status = target => ({ status: 'CONTINUE', reasons: [], next_action: { kind: 'implement_slice', target } })

const put = (root, relative, text) => { mkdirSync(path.dirname(path.join(root, relative)), { recursive: true }); writeFileSync(path.join(root, relative), text) }
const SOFT_POLICY = { schema: 'scope-policy-v1', soft: ['tests/**', '**/*.spec.ts'], hard: ['.agents/'], auth: [], flaggedRisk: ['SECURITY_AUTH'] }

function fixture() {
  const dir = mkdtempSync(path.join(tmpdir(), 'brief-kernel-'))
  const kernelRoot = path.join(dir, 'kernel')
  const wt = path.join(dir, 'wt')
  for (const [name, body] of [['AGENTS.md', 'KERNEL-AGENTS'], ['.agents/routing/task-router.md', 'KERNEL-ROUTER'], [`${SKILL}/SKILL.md`, '# S\n\n## CLI contract\n\nKERNEL-CLI\n\n## Shared invariants\n\nx\n\n## Lazy context and stop\n\ny\n'],
    [`${SKILL}/actions/implement-slice.md`, '# implement\n\nKERNEL-ACTION'], [`${SKILL}/references/runner-payloads.md`, '# P\n\n## Builder\n\nKERNEL-BUILDER'],
    [`${SKILL}/references/worker-executor.md`, '# Worker executor\n\nKERNEL-WORKER-EXECUTOR-TEXT'], [`${SKILL}/references/claude-worker-transport.md`, '# Transport\n\nKERNEL-TRANSPORT']]) put(kernelRoot, name, body)
  put(kernelRoot, '.agents/config/scope-policy.json', JSON.stringify(SOFT_POLICY))
  put(wt, 'AGENTS.md', 'WORKTREE-AGENTS')
  put(wt, `${SKILL}/references/agy-executor.md`, '# Old agy executor\n\nOLD-AGY-TEXT')
  return { dir, wt, kernel: path.join(kernelRoot, '.agents', 'scripts').replace(/\\/g, '/') }
}
const render = (wt, target, kernel) => renderChildBrief({ worktree: wt, story: { ...story, worktree: wt }, status: status(target), head: 'abc', kind: 'implement_slice', slice: target, planText: PLAN, dirty: [], kernel })

test('with a kernel the control-plane docs come from the kernel checkout, not the older Story worktree', () => {
  const f = fixture()
  try {
    const brief = render(f.wt, 'A', f.kernel)
    assert.ok(brief.includes('KERNEL-WORKER-EXECUTOR-TEXT'))
    assert.ok(brief.includes('KERNEL-TRANSPORT'))
    assert.ok(brief.includes('KERNEL-AGENTS') && brief.includes('KERNEL-ROUTER') && brief.includes('KERNEL-ACTION') && brief.includes('KERNEL-BUILDER'))
    assert.equal(brief.includes('WORKTREE-AGENTS'), false)
    assert.equal(brief.includes('OLD-AGY-TEXT'), false)
    assert.equal(brief.includes('is not present in this worktree'), false)
    assert.ok(brief.includes(`${path.resolve(f.kernel, '..', '..').replace(/\\/g, '/')}/${SKILL}/references/worker-executor.md`), 'worker rule names the kernel copy')
    rmSync(path.join(f.dir, 'kernel', '.agents/routing/task-router.md'))
    assert.match(render(f.wt, 'A', f.kernel), /task-router\.md is not present in the kernel checkout \(/)
  } finally { rmSync(f.dir, { recursive: true, force: true }) }
})

test('the soft-scope rule lists the kernel policy globs for an unflagged slice', () => {
  const f = fixture()
  try {
    const brief = render(f.wt, 'A', f.kernel)
    const rule = childSafetyRules(story, { kernel: f.kernel }).find(item => item.startsWith('Soft scope:'))
    assert.ok(rule.includes('tests/**, **/*.spec.ts'))
    assert.ok(rule.includes('flagged risk (SECURITY_AUTH)'))
    assert.ok(brief.includes(rule))
    assert.match(rule, /never stop for a Plan scope update/)
    assert.equal(brief.includes('soft admission is off'), false)
  } finally { rmSync(f.dir, { recursive: true, force: true }) }
})

test('a SECURITY_AUTH slice gets the soft admission off wording', () => {
  const f = fixture()
  try {
    const brief = render(f.wt, 'B', f.kernel)
    assert.ok(brief.includes('soft admission is off for this slice'))
    assert.ok(brief.includes(childSafetyRules(story, { kernel: f.kernel, flagged: true }).find(item => item.startsWith('Soft scope:'))))
  } finally { rmSync(f.dir, { recursive: true, force: true }) }
})

test('Plan-level risk flags alone keep soft admission on, as the kernel scope gate reads only the slice flags', () => {
  const f = fixture()
  try {
    const flaggedPlan = PLAN.replace('risk:\n  level: MEDIUM\n  flags: []', 'risk:\n  level: HIGH\n  flags: [SECURITY_AUTH]')
    assert.notEqual(flaggedPlan, PLAN)
    const brief = renderChildBrief({ worktree: f.wt, story: { ...story, worktree: f.wt }, status: status('A'), head: 'abc', kind: 'implement_slice', slice: 'A', planText: flaggedPlan, dirty: [], kernel: f.kernel })
    assert.equal(brief.includes('soft admission is off'), false)
  } finally { rmSync(f.dir, { recursive: true, force: true }) }
})

test('without a kernel the docs and rules are as before and the default soft rule is the story-independent one', () => {
  const f = fixture()
  try {
    put(f.wt, `${SKILL}/references/worker-executor.md`, '# Worker executor\n\nWORKTREE-WORKER-TEXT')
    const brief = render(f.wt, 'A', null)
    assert.ok(brief.includes('WORKTREE-WORKER-TEXT'))
    assert.ok(brief.includes('WORKTREE-AGENTS'))
    assert.ok(brief.includes('is not present in this worktree'))
    assert.ok(brief.includes('follow references/worker-executor.md and references/claude-worker-transport.md'))
    assert.ok(brief.includes(RULE_SOFT_SCOPE))
    assert.ok(CHILD_SAFETY_RULES.includes(RULE_SOFT_SCOPE))
    assert.deepEqual(CHILD_SAFETY_RULES.filter(rule => childSafetyRules(story).includes(rule)), [...CHILD_SAFETY_RULES])
    const order = CHILD_SAFETY_RULES.map(rule => childSafetyRules(story).indexOf(rule))
    assert.deepEqual(order, [...order].sort((a, b) => a - b))
    const rules = childSafetyRules(story)
    assert.ok(rules.indexOf(RULE_SOFT_SCOPE) === rules.findIndex(rule => rule.startsWith('A slice whose current_attempt')) + 1, 'soft rule follows the correction rule')
  } finally { rmSync(f.dir, { recursive: true, force: true }) }
})

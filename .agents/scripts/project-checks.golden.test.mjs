import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import * as brief from './v4-child-brief.mjs'
import { childPrompt, installDependencies } from './v4-overnight.mjs'
import { prepareAction } from './v4-action-kernel.mjs'
import { fixture } from './v4-verification-fixture.mjs'
import { claudeWorkerSettings } from './v4-worker-executors.mjs'
import { inferredResources } from './story-scope.mjs'

// Golden output captured before the product commands moved to .agents/config/project-checks.json.
// Re-capture only on a deliberate change: PROJECT_CHECKS_GOLDEN_WRITE=1 node --test <this file>.
const GOLDEN = new URL('./fixtures/project-checks-golden.json', import.meta.url)
// Absolute on every platform (a drive path on Windows), so one replacement makes the output portable.
const KERNEL = path.resolve('/kit/.agents/scripts').replace(/\\/g, '/')
// A rule export may be a constant or a zero-argument function (the lazy form).
const rule = (constant, lazy) => brief[constant] ?? brief[lazy]()

const COMMANDS = [
  'php artisan test', 'php artisan test --filter=Notes', './vendor/bin/phpunit', 'vendor/bin/pest', 'PHP ARTISAN TEST',
  { command: './vendor/bin/phpunit', cwd: 'backend' }, { argv: ['vendor/bin/pest'], cwd: 'backend' },
  'pwsh -File scripts/local.ps1 test', 'powershell.exe -File scripts\\local.ps1 test from the Story worktree',
  'powershell.exe -File "scripts/local.ps1" test', { argv: ['powershell.exe', '-File', 'scripts/local.ps1', 'test'], cwd: 'backend' },
  'scripts/local.ps1 test && php artisan test', 'powershell -File scripts/local.ps1 e2e',
  { command: 'composer test', cwd: 'backend' }, { command: 'composer test', directory: 'repo\\backend' },
  { command: 'composer analyse', cwd: 'backend' }, 'cd backend/ && composer tests', 'composer test\nin backend/',
  'backend/ lint', 'npm run test:e2e', 'npx playwright test', 'npx playwright show-report', 'npm --prefix tests/e2e run test',
  'npm run test:v4', { command: 'npm test', cwd: 'frontend' }, { command: 'npm test', cwd: 'backend-tools' }, 'npm run lint', '',
]

function rulesSection(executor) {
  const story = { id: '9.1', worktree: 'W', generation: 1 }
  const planText = `---\nschema_version: 2\nslices:\n  - id: A\n    executor: ${executor}\n---\n`
  return Object.fromEntries(['implement_slice', 'verify_slice'].map(kind => {
    const text = brief.renderChildBrief({ worktree: 'does-not-exist', story, head: 'HEAD0000', kind, slice: 'A', planText, dirty: [],
      exec: () => ({ status: 1, stdout: '' }), status: { status: 'CONTINUE', reasons: [], next_action: { kind, target: 'A' } } })
    return [kind, brief.section(text, 'Safety rules (binding)')]
  }))
}

function capture() {
  const story = { id: '9.1', worktree: 'W', generation: 1 }
  const status = { next_action: { kind: 'implement_slice' } }
  const root = path.resolve(KERNEL, '..', '..').replace(/\\/g, '/')
  const portable = value => JSON.parse(JSON.stringify(value).replaceAll(root, '<kernel-root>'))
  return portable({
    constants: {
      checks: rule('RULE_CHECKS', 'ruleChecks'), heavy: rule('RULE_HEAVY', 'ruleHeavy'), verify: rule('RULE_VERIFY', 'ruleVerify'),
      all: rule('CHILD_SAFETY_RULES', 'childStaticRules'),
    },
    rules: {
      plain: brief.childSafetyRules(story),
      workerVerify: brief.childSafetyRules(story, { workerVerify: true }),
      kernelFlagged: brief.childSafetyRules(story, { kernel: KERNEL, flagged: true, resume: true }),
    },
    prompt: childPrompt(story, status, 'a'.repeat(40)),
    briefRules: { lead: rulesSection('lead'), worker: rulesSection('claude') },
    settings: claudeWorkerSettings(['npm run lint in frontend', 'powershell.exe -File scripts/local.ps1 e2e from the Story worktree', 'a prose check']),
    resources: COMMANDS.map(check => ({ check, expected: inferredResources([check]) })),
  })
}

test('project commands give the same child rules, worker settings and inferred resources as before the move', () => {
  if (process.env.PROJECT_CHECKS_GOLDEN_WRITE === '1') writeFileSync(GOLDEN, `${JSON.stringify(capture(), null, 2)}\n`)
  assert.deepEqual(capture(), JSON.parse(readFileSync(GOLDEN, 'utf8')))
})

// Second set, captured from 3d84545a: default verification recipes, dependency directories and the soft-scope rule.
const GOLDEN_PATHS = new URL('./fixtures/project-checks-golden-paths.json', import.meta.url)
const RECIPE_FILES = ['verification', 'features'].flatMap(kind =>
  ['challenge-list', 'journal-frontend', 'today-view'].map(name => `.agents/${kind}/${name}.json`))

function defaultRecipes() {
  const f = fixture('LOW')
  try {
    // Ignored through info/exclude so the checkpointed tree stays clean.
    appendFileSync(path.join(f.root, '.git/info/exclude'), `\n${RECIPE_FILES.join('\n')}\n`)
    for (const file of RECIPE_FILES) {
      mkdirSync(path.dirname(path.join(f.root, file)), { recursive: true })
      writeFileSync(path.join(f.root, file), `{"recipe":"${file}"}\n`)
    }
    const { recipe_paths: ignored, ...request } = f.verifyRequest
    const result = prepareAction(f.root, request)
    assert.equal(result.status, 'READY', JSON.stringify(result))
    return result.preview.recipes
  } finally { f.cleanup() }
}

function dependencyInstalls() {
  const worktree = mkdtempSync(path.join(tmpdir(), 'project-checks-deps-'))
  try {
    for (const dir of ['frontend', 'tests/e2e', 'backend']) {
      mkdirSync(path.join(worktree, dir), { recursive: true })
      writeFileSync(path.join(worktree, dir, 'package-lock.json'), '{}')
    }
    const run = (paths, failing) => {
      const calls = []
      const ctx = { npm: ['npm'], exec: (command, args, options) => {
        const dir = path.relative(worktree, options.cwd).replace(/\\/g, '/')
        calls.push([command, ...args, dir, options.timeoutMs])
        return { status: dir === failing ? 1 : 0 }
      } }
      return { result: installDependencies(ctx, worktree, { slices: [{ scope: { paths } }] }), calls }
    }
    const all = ['tests/e2e/a.spec.ts', 'backend/app/A.php', 'frontend/src/a.ts']
    return [run(all), run(all, 'frontend'), run(all, 'tests/e2e'), run(['backend/app/A.php', 'frontend-tools/a.ts']), run([])]
  } finally { rmSync(worktree, { recursive: true, force: true }) }
}

function capturePaths() {
  const root = path.resolve(KERNEL, '..', '..').replace(/\\/g, '/')
  const soft = [brief.softScopeRule(), brief.softScopeRule({ flagged: true }), brief.softScopeRule({ kernel: KERNEL })]
  return JSON.parse(JSON.stringify({ recipes: defaultRecipes(), dependencies: dependencyInstalls(), soft }).replaceAll(root, '<kernel-root>'))
}

test('default verification recipes, dependency installs and the soft-scope rule are the same as before the move', () => {
  if (process.env.PROJECT_CHECKS_GOLDEN_WRITE === '1') writeFileSync(GOLDEN_PATHS, `${JSON.stringify(capturePaths(), null, 2)}\n`)
  assert.deepEqual(capturePaths(), JSON.parse(readFileSync(GOLDEN_PATHS, 'utf8')))
})

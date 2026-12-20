import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { generateChildSettings } from './v4-overnight.mjs'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const read = relative => readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8')
const settings = JSON.parse(read('.agents/config/overnight-settings.json'))
const { allow, deny } = settings.permissions

test('overnight child settings allow only listed kernel scripts and no broad runners', () => {
  assert.deepEqual(Object.keys(settings), ['permissions'])
  assert.equal(new Set(allow).size, allow.length)
  assert.equal(new Set(deny).size, deny.length)
  for (const broad of ['Bash(node .agents/scripts/*)', 'Bash(node --test *)', 'Bash(node *)', 'Bash(npm *)', 'Bash(git *)', 'Bash(*)']) {
    assert.equal(allow.includes(broad), false, broad)
  }
  for (const rule of allow) {
    const script = /^Bash\(node (\.agents\/scripts\/[a-z0-9-]+\.mjs) /.exec(rule)?.[1]
    if (script) assert.equal(existsSync(`${repo}${script}`), true, script)
  }
  assert.equal(allow.some(rule => /story-registry\.mjs (claim|release)/.test(rule)), false)
  assert.equal(allow.some(rule => /policy-drift/.test(rule)), false)
})

// P4: the template keeps the relative spelling; the driver writes <runDir>/settings.json with the canonical kernel's absolute path.
test('generated child settings contain no relative .agents/scripts allow and keep every deny rule', () => {
  const kernel = `${repo.replace(/\\/g, '/').replace(/\/$/, '')}/.agents/scripts`
  const generated = generateChildSettings(settings, kernel).permissions
  assert.equal(generated.allow.some(rule => /node \.agents\/scripts\//.test(rule)), false)
  assert.deepEqual(generated.deny, deny)
  assert.equal(generated.allow.length, allow.length)
  const scripts = generated.allow.map(rule => new RegExp(`^Bash\\(node (${kernel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[a-z0-9-]+\\.mjs) `).exec(rule)?.[1]).filter(Boolean)
  assert.ok(scripts.length > 10)
  for (const script of scripts) assert.equal(existsSync(script), true, script)
  for (const rule of ['Bash(*v4-chain.mjs*)', 'Bash(*v4-ai-reviewer.mjs*)', 'Bash(*story-registry.mjs claim*)', 'Bash(*integrate-story.mjs*)']) assert.ok(generated.deny.includes(rule), rule)
  // Deny patterns start with `*`, so an absolute kernel path is matched exactly like the relative one was.
  assert.equal(generated.allow.some(rule => /v4-chain|v4-ai-reviewer|mark-provisional-done|refresh-scope/.test(rule)), false)
})

test('overnight child settings deny every owner operation, history rewrite, eval and secret read', () => {
  const runnerUsage = /const CLI_USAGE = '([^']+)'/.exec(read('.agents/scripts/v4-story-runner.mjs'))[1]
  for (const ownerFlag of ['--approve-exact-scope', '--authorize-autopilot', '--revoke-autopilot', '--extend-autopilot']) {
    assert.match(runnerUsage, new RegExp(ownerFlag))
    assert.ok(deny.includes(`Bash(*${ownerFlag}*)`), ownerFlag)
  }
  for (const rule of [
    'Bash(*record-owner-review*)', 'Bash(*complete_story*)', 'Bash(*complete-story.mjs*)', 'Bash(*--takeover*)',
    'Bash(*reconcile-story-lifecycle.mjs*)', 'Bash(*story-lifecycle.mjs*)',
    'Bash(*integrate-story.mjs*)', 'Bash(*start-story.mjs*)', 'Bash(*story-registry.mjs claim*)', 'Bash(*story-registry.mjs release*)',
    'Bash(*story-registry.mjs resume*)', 'Bash(*story-registry.mjs allow-same-session*)',
    'Bash(*refresh-scope*)', 'Bash(*git push*)', 'Bash(*git reset*)', 'Bash(*git update-ref*)', 'Bash(*git checkout*)', 'Bash(*git commit*)',
    'Bash(*node -e*)', 'Bash(*node --eval*)', 'Bash(*-Command*)', 'Bash(*npm install*)',
    'Read(**/.env)', 'Edit(.agents/**)', 'Edit(.claude/**)', 'Edit(AGENTS.md)',
  ]) assert.ok(deny.includes(rule), rule)
})

// Night chain C4a. Deny beats allow, so the Plan files must not sit under a broader deny: the blanket
// `Edit(_bmad-output/**)` is gone and every protected artifact is denied by name instead.
test('overnight child settings let the Lead maintain Plans but deny chain owner operations and protected artifacts', () => {
  for (const rule of [
    'Bash(node .agents/scripts/v4-plan-maintenance.mjs record *)',
    'Edit(_bmad-output/implementation-artifacts/story-*-plan.md)', 'Write(_bmad-output/implementation-artifacts/story-*-plan.md)',
    'Edit(_bmad-output/implementation-artifacts/story-*-plan-maintenance-*.json)', 'Write(_bmad-output/implementation-artifacts/story-*-plan-maintenance-*.json)',
  ]) assert.ok(allow.includes(rule), rule)
  for (const rule of [
    'Bash(*v4-chain.mjs*)', 'Bash(*v4-chain-anchors.mjs*)', 'Bash(*v4-overnight*.mjs*)', 'Bash(*v4-ai-reviewer.mjs*)', 'Bash(*aiReviewer*)', 'Bash(*mark-provisional-done*)', 'Bash(*refresh-scope*)',
    'Bash(*git merge *)', 'Bash(*git push*)', 'Bash(*git checkout*)', 'Bash(*git switch*)', 'Bash(*git branch -f*)', 'Bash(*git branch --force*)', 'Bash(*git update-ref*)',
  ]) assert.ok(deny.includes(rule), rule)
  for (const target of ['_bmad-output/implementation-artifacts/chain-authorization.json', '_bmad-output/implementation-artifacts/chain-revocations.json', '_bmad-output/implementation-artifacts/sprint-status.yaml',
    '_bmad-output/implementation-artifacts/[0-9]*.md', '_bmad-output/implementation-artifacts/receipts/**', '_bmad-output/planning-artifacts/**', 'docs/product/**']) {
    for (const tool of ['Edit', 'Write']) assert.ok(deny.includes(`${tool}(${target})`), `${tool}(${target})`)
  }
  // A deny that covered the Plan or maintenance files would silently override the allow rules above.
  assert.equal(deny.some(rule => /^(Edit|Write)\(_bmad-output\/(\*\*|implementation-artifacts\/(\*\*|\*[^)]*))\)$/.test(rule)), false)
  assert.equal(deny.some(rule => /^(Edit|Write)\(.*story-.*plan/.test(rule)), false)
  assert.equal(allow.some(rule => /v4-chain|v4-ai-reviewer|mark-provisional-done|refresh-scope/.test(rule)), false)
})

test('interactive Lead settings deny the chain owner operations and the AI reviewer but may run promote and record-complete', () => {
  const lead = JSON.parse(read('.claude/settings.json')).permissions
  for (const op of ['authorize', 'reject', 'revoke']) {
    for (const rule of [`Bash(node *v4-chain.mjs ${op}*)`, `PowerShell(node *v4-chain.mjs ${op}*)`]) assert.ok(lead.deny.includes(rule), rule)
  }
  for (const rule of ['Bash(node *v4-ai-reviewer.mjs*)', 'PowerShell(node *v4-ai-reviewer.mjs*)', 'Bash(node *owner-payload.mjs*)']) assert.ok(lead.deny.includes(rule), rule)
  // The blanket v4-chain deny is gone, so promote and record-complete fall under the Lead's `node .agents/scripts/*` allow.
  assert.equal(lead.deny.some(rule => /v4-chain\.mjs\*\)$/.test(rule)), false)
  assert.ok(lead.allow.includes('Bash(node .agents/scripts/*)'))
  assert.ok(lead.allow.includes('Bash(node */.agents/scripts/*)'), 'a Lead runs the canonical kernel by absolute path')
  const covered = command => lead.deny.some(rule => { const m = /^Bash\(node \*(.+)\*\)$/.exec(rule); return m && command.includes(m[1].replace(/\*/g, '')) })
  assert.equal(covered('node .agents/scripts/v4-chain.mjs promote --through 4.3'), false)
  assert.equal(covered('node .agents/scripts/v4-chain.mjs record-complete 4.3'), false)
  for (const op of ['authorize --queue q.json', 'reject 4.3', 'revoke', 'revoke 4.3']) assert.equal(covered(`node .agents/scripts/v4-chain.mjs ${op}`), true, op)
  assert.equal(lead.allow.some(rule => /v4-ai-reviewer/.test(rule)), false)
})

// Pilot 2026-12-13: children were denied lead-payload.mjs and a `>` redirect of the prepare result.
test('overnight child settings allow lead-payload implement|verify|review, keep the aiReviewer deny, and offer no redirect allowance', () => {
  for (const op of ['implement', 'verify', 'review']) assert.ok(allow.includes(`Bash(node .agents/scripts/lead-payload.mjs ${op} *)`), op)
  assert.equal(allow.includes('Bash(node .agents/scripts/lead-payload.mjs *)'), false)
  assert.ok(deny.includes('Bash(*aiReviewer*)'))
  assert.equal(allow.some(rule => />/.test(rule)), false)
  for (const file of ['v4-child-brief.mjs', 'v4-overnight-chain.mjs']) assert.match(read(`.agents/scripts/${file}`), /Never redirect output with > or >>/, file)
})

// Pilot 2026-12-13: a child running finalize_story was denied finalize-story.mjs. Allow exactly the Lead command; owner operations stay denied.
test('overnight child settings allow exactly the finalize helper command and still deny completion and approval', () => {
  assert.ok(allow.includes('Bash(node .agents/scripts/finalize-story.mjs finalize *)'))
  assert.equal(allow.some(rule => /finalize-story\.mjs/.test(rule) && rule !== 'Bash(node .agents/scripts/finalize-story.mjs finalize *)'), false)
  const covered = command => deny.some(rule => { const m = /^Bash\(\*(.+)\*\)$/.exec(rule); return m && command.includes(m[1].replace(/\*/g, '')) })
  const finalize = 'node .agents/scripts/finalize-story.mjs finalize 4.3 --expected-head ' + 'a'.repeat(40)
  assert.equal(covered(finalize), false)
  for (const rule of ['Bash(*complete_story*)', 'Bash(*complete-story.mjs*)', 'Bash(*--approve-exact-scope*)', 'Bash(*record-owner-review*)']) assert.ok(deny.includes(rule), rule)
  assert.equal(covered('node .agents/scripts/complete-story.mjs complete 4.3'), true)
  assert.equal(covered('node .agents/scripts/v4-story-runner.mjs run 4.3 --approve-exact-scope'), true)
  // The helper's own usage is the command a Lead runs.
  assert.match(read('.agents/scripts/finalize-story.mjs'), /USAGE: finalize <epic\.story> --expected-head <sha>/)
})

test('AGY contract move uses the K7 helper instead of inline node eval', () => {
  const executor = read('.agents/skills/v4-story-runner/references/worker-executor.md')
  assert.match(executor, /node \.agents\/scripts\/move-worker-contract\.mjs move <absolute worktree> <task-id> <n>/)
  assert.doesNotMatch(executor, /node -e/)
  assert.ok(allow.includes('Bash(node .agents/scripts/move-worker-contract.mjs *)'))
})

// M3 pilot 2026-11-08: the first child could not run any backend check.
test('overnight child settings allow the spelled check commands and docker exec only into test containers', () => {
  for (const rule of [
    'Bash(powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 test)',
    'Bash(powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e)',
    'Bash(MSYS_NO_PATHCONV=1 docker exec -w /workspace/backend noteflow-test-* php artisan test *)',
    'Bash(npm --prefix frontend run *)',
  ]) assert.ok(allow.includes(rule), rule)
  for (const rule of allow.filter(item => item.includes('docker exec'))) {
    assert.match(rule, /^Bash\(MSYS_NO_PATHCONV=1 docker exec -w \/workspace\/backend noteflow-test-\* (php artisan test|vendor\/bin\/pint|composer analyse)/, rule)
  }
  assert.equal(allow.some(rule => /^Bash\((MSYS_NO_PATHCONV=1 )?docker (exec|run) \*/.test(rule)), false)
})

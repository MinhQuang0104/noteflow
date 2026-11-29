import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))
const CI_URL = path.join(ROOT, '.github/workflows/ci.yml')
const SMOKE_URL = path.join(ROOT, '.github/workflows/browser-smoke.yml')
const RULESETS_DIR = path.join(ROOT, '.github/rulesets')

function extractJobDisplayNames(ciContent) {
  const jobsSection = ciContent.slice(ciContent.indexOf('jobs:'))
  const jobMatches = [...jobsSection.matchAll(/^ {2}([a-z0-9_-]+):\s*(?:#.*)?$/gm)]
  const names = []
  for (let i = 0; i < jobMatches.length; i++) {
    const jobId = jobMatches[i][1]
    const start = jobMatches[i].index
    const end = i + 1 < jobMatches.length ? jobMatches[i + 1].index : jobsSection.length
    const block = jobsSection.slice(start, end)
    const nameMatch = block.match(/^ {4}name:\s*(.+)$/m)
    names.push(nameMatch ? nameMatch[1].trim() : jobId)
  }
  return names
}

test('github rulesets parse, target the right branches, enforce merge-only, have owner bypass, and match ci.yml required checks', () => {
  assert.ok(existsSync(CI_URL), 'ci.yml exists')
  const ciContent = readFileSync(CI_URL, 'utf8')
  // The opt-in browser smoke reports `browser-smoke` even when skipped, so it stays required.
  const expectedContexts = [...extractJobDisplayNames(ciContent), ...extractJobDisplayNames(readFileSync(SMOKE_URL, 'utf8'))].sort()
  assert.equal(expectedContexts.length, 6, 'ci.yml and browser-smoke.yml define 6 job display names')

  for (const branch of ['develop', 'main', 'prod']) {
    const filePath = path.join(RULESETS_DIR, `${branch}.json`)
    assert.ok(existsSync(filePath), `${branch}.json exists`)
    const raw = readFileSync(filePath, 'utf8')
    let ruleset
    assert.doesNotThrow(() => { ruleset = JSON.parse(raw) }, `${branch}.json parses as valid JSON`)

    assert.equal(ruleset.name, branch, `ruleset name matches branch ${branch}`)
    assert.equal(ruleset.target, 'branch', 'ruleset targets branch')
    assert.equal(ruleset.enforcement, 'active', 'ruleset enforcement is active')

    // Branch condition
    assert.ok(ruleset.conditions?.ref_name?.include?.includes(`refs/heads/${branch}`), `includes refs/heads/${branch}`)

    // Owner bypass (actor_id: 5, RepositoryRole, bypass_mode: pull_request): emergency PR merges only, no direct pushes
    const ownerBypass = ruleset.bypass_actors?.find(a => a.actor_id === 5 && a.actor_type === 'RepositoryRole' && a.bypass_mode === 'pull_request')
    assert.ok(ownerBypass, 'owner bypass actor is present per Decision D5')

    // Rules
    assert.ok(Array.isArray(ruleset.rules), 'rules array is present')
    const deletionRule = ruleset.rules.find(r => r.type === 'deletion')
    assert.ok(deletionRule, 'deletion rule is present')

    const nonFastForwardRule = ruleset.rules.find(r => r.type === 'non_fast_forward')
    assert.ok(nonFastForwardRule, 'non_fast_forward rule is present')

    const prRule = ruleset.rules.find(r => r.type === 'pull_request')
    assert.ok(prRule, 'pull_request rule is present')
    assert.deepEqual(prRule.parameters?.allowed_merge_methods, ['merge'], 'allowed_merge_methods is only merge')
    assert.equal(prRule.parameters?.required_approving_review_count, 0, 'required_approving_review_count is 0 per D2')
    assert.equal(prRule.parameters?.required_review_thread_resolution, true, 'required_review_thread_resolution is true')

    const checksRule = ruleset.rules.find(r => r.type === 'required_status_checks')
    assert.ok(checksRule, 'required_status_checks rule is present')
    assert.equal(checksRule.parameters?.strict_required_status_checks_policy, false, 'strict_required_status_checks_policy is false')
    const contexts = (checksRule.parameters?.required_status_checks ?? []).map(c => c.context).sort()
    assert.deepEqual(contexts, expectedContexts, `required contexts match ci.yml job display names for ${branch}`)
  }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const WORKFLOW_URL = new URL('../../.github/workflows/ci.yml', import.meta.url)

function workflowContent() {
  return readFileSync(WORKFLOW_URL, 'utf8')
}

function extractSection(content, startHeader, endHeader) {
  const startIndex = content.indexOf(startHeader)
  assert.ok(startIndex >= 0, `section ${startHeader} found`)
  if (!endHeader) return content.slice(startIndex)
  const endIndex = content.indexOf(endHeader, startIndex + startHeader.length)
  assert.ok(endIndex >= 0, `section ${endHeader} found`)
  return content.slice(startIndex, endIndex)
}

test('ci workflow triggers on develop, main, and prod for pull_request and push, plus workflow_dispatch', () => {
  const content = workflowContent()
  const onSection = extractSection(content, 'on:', 'concurrency:')

  const parseBranches = block => {
    const match = block.match(/branches:\s*\[(.*?)\]/)
    assert.ok(match, 'branches list found')
    return match[1].split(',').map(s => s.trim())
  }

  const prIndex = onSection.indexOf('pull_request:')
  const pushIndex = onSection.indexOf('push:')
  const dispatchIndex = onSection.indexOf('workflow_dispatch:')

  assert.ok(prIndex >= 0, 'pull_request trigger present')
  assert.ok(pushIndex >= 0, 'push trigger present')
  assert.ok(dispatchIndex >= 0, 'workflow_dispatch trigger present')

  const prBlock = onSection.slice(prIndex, pushIndex)
  const pushBlock = onSection.slice(pushIndex, dispatchIndex)

  assert.deepEqual(parseBranches(prBlock), ['develop', 'main', 'prod'])
  assert.deepEqual(parseBranches(pushBlock), ['develop', 'main', 'prod'])
})

test('ci workflow defines top-level concurrency cancelling in-progress runs on pull requests', () => {
  const content = workflowContent()
  const concurrencySection = extractSection(content, 'concurrency:', 'jobs:')
  assert.match(concurrencySection, /group:\s*ci-\$\{\{\s*github\.event\.pull_request\.number\s*\|\|\s*github\.ref\s*\}\}/)
  assert.match(concurrencySection, /cancel-in-progress:\s*\$\{\{\s*github\.event_name\s*==\s*'pull_request'\s*\}\}/)
})

test('ci workflow defines its five job ids and leaves browser-smoke to its opt-in workflow', () => {
  const content = workflowContent()
  const jobsSection = extractSection(content, 'jobs:')
  const jobIds = [...jobsSection.matchAll(/^ {2}([a-z0-9_-]+):/gm)].map(m => m[1])
  const expectedJobs = ['backend', 'frontend', 'v4-control-plane', 'deployment-config', 'pr-policy']
  assert.deepEqual(jobIds.sort(), expectedJobs.sort())
})

test('pr-policy checks out base into policy and head into head with fetch-depth 0', () => {
  const content = workflowContent()
  const prPolicy = extractSection(content, 'pr-policy:')
  assert.match(prPolicy, /uses:\s*actions\/checkout@v7\s*\n\s*with:\s*\n\s*ref:\s*\$\{\{\s*github\.event\.pull_request\.base\.sha\s*\}\}\s*\n\s*path:\s*policy\s*\n\s*fetch-depth:\s*0/)
  assert.match(prPolicy, /uses:\s*actions\/checkout@v7\s*\n\s*with:\s*\n\s*ref:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}\s*\n\s*path:\s*head\s*\n\s*fetch-depth:\s*0/)
})

test('no run block in pr-policy contains user-controlled ref interpolations', () => {
  const content = workflowContent()
  const prPolicy = extractSection(content, 'pr-policy:')
  const lines = prPolicy.split(/\r?\n/)
  const runLines = []
  let inRun = false
  let runIndent = 0

  for (const line of lines) {
    const runMatch = line.match(/^(\s+)run:\s*(.*)$/)
    if (runMatch) {
      inRun = true
      runIndent = runMatch[1].length
      if (runMatch[2].trim().length > 0 && runMatch[2].trim() !== '|' && runMatch[2].trim() !== '>-') {
        runLines.push(runMatch[2])
        inRun = false
      }
      continue
    }
    if (inRun) {
      const indentMatch = line.match(/^(\s*)(.*)$/)
      if (line.trim().length === 0) {
        runLines.push('')
      } else if (indentMatch[1].length > runIndent) {
        runLines.push(indentMatch[2])
      } else {
        inRun = false
      }
    }
  }

  const combinedRun = runLines.join('\n')
  assert.ok(combinedRun.length > 0, 'extracted run blocks')
  assert.doesNotMatch(combinedRun, /\$\{\{\s*github\.head_ref/)
  assert.doesNotMatch(combinedRun, /\$\{\{\s*github\.base_ref/)
  assert.doesNotMatch(combinedRun, /\$\{\{\s*github\.event\.pull_request\.head\.ref/)

  assert.match(prPolicy, /HEAD_REF:\s*\$\{\{\s*github\.head_ref\s*\}\}/)
  assert.match(prPolicy, /BASE_REF:\s*\$\{\{\s*github\.base_ref\s*\}\}/)
})

test('pr-policy completion step references check-story-completion.mjs check', () => {
  const content = workflowContent()
  const prPolicy = extractSection(content, 'pr-policy:')
  assert.match(prPolicy, /check-story-completion\.mjs check/)
  assert.match(prPolicy, /working-directory:\s*head/)
  assert.match(prPolicy, /HEAD_SHA:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/)
})

test('browser smoke is an opt-in workflow: label or manual dispatch only', () => {
  const smoke = readFileSync(new URL('../../.github/workflows/browser-smoke.yml', import.meta.url), 'utf8')
  const onSection = extractSection(smoke, 'on:', 'concurrency:')
  assert.match(onSection, /pull_request:\s*\n\s*branches:\s*\[develop, main, prod\]\s*\n\s*types:\s*\[opened, synchronize, reopened, labeled\]/)
  assert.match(onSection, /workflow_dispatch:/)
  assert.doesNotMatch(onSection, /^\s*push:/m)
  const jobs = extractSection(smoke, 'jobs:')
  assert.deepEqual([...jobs.matchAll(/^ {2}([a-z0-9_-]+):/gm)].map(m => m[1]), ['browser-smoke'])
  assert.match(jobs, /^ {4}name: browser-smoke\r?$/m)
  assert.match(jobs, /^ {4}if: github\.event_name == 'workflow_dispatch' \|\| contains\(github\.event\.pull_request\.labels\.\*\.name, 'run-browser-smoke'\)\r?$/m)
  assert.match(jobs, /npx playwright install --with-deps chromium/)
})

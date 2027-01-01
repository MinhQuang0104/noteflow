import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const SCRIPT = path.resolve('.agents/scripts/run-worker-check.mjs')

function pin(root, manifest) {
  const text = JSON.stringify(manifest)
  writeFileSync(path.join(root, '.orca-contract', 'checks.json'), text)
  writeFileSync(path.join(root, '.orca-contract', 'contract.md'), `Checks manifest sha256: ${createHash('sha256').update(text).digest('hex')}\n`)
}

function workspace(manifest) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'run-worker-check-'))
  spawnSync('git', ['init', '-q'], { cwd: root, windowsHide: true })
  mkdirSync(path.join(root, '.orca-contract'))
  pin(root, manifest)
  return root
}

function run(root, args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: root, encoding: 'utf8', windowsHide: true })
}

const LOG_DIR = '.agent-state/v4-auto/workers/t/logs/attempt-1'
const NOISY = 'node -e "for (let i = 1; i <= 100; i++) console.log(\'line \' + i); console.error(\'ERROR boom\'); process.exit(3)"'

test('runs the indexed check, logs everything, prints tail and failure lines, propagates the exit code', () => {
  const root = workspace({ log_dir: LOG_DIR, checks: [{ index: 2, command: NOISY, cwd: null }] })
  try {
    const result = run(root, ['2', '--tail', '5'])
    assert.equal(result.status, 3, result.stdout + result.stderr)
    assert.match(result.stdout, /^FAIL exit=3/)
    assert.match(result.stdout, /ERROR boom/)
    assert.match(result.stdout, /line 100/)
    assert.doesNotMatch(result.stdout, /line 50\b/)
    assert.match(result.stdout, /full log: \.agent-state\/v4-auto\/workers\/t\/logs\/attempt-1\/check-2\.log/)
    const log = readFileSync(path.join(root, LOG_DIR, 'check-2.log'), 'utf8')
    assert.match(log, /line 1\b/)
    assert.match(log, /line 100/)
    assert.match(log, /ERROR boom/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('a passing check exits 0 and runs in its cwd', () => {
  const root = workspace({ log_dir: LOG_DIR, checks: [{ index: 1, command: 'node -e "console.log(require(\'path\').basename(process.cwd()))"', cwd: 'sub' }] })
  try {
    mkdirSync(path.join(root, 'sub'))
    const result = run(root, ['1'])
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stdout, /^PASS exit=0/)
    assert.match(result.stdout, /\n {2}sub\n/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('rejects an unknown index, a log dir outside .agent-state and a missing manifest', () => {
  const root = workspace({ log_dir: LOG_DIR, checks: [{ index: 1, command: 'node -e "0"', cwd: null }] })
  try {
    const unknown = run(root, ['7'])
    assert.equal(unknown.status, 4)
    assert.match(unknown.stdout, /CHECK_INDEX_UNKNOWN/)
    assert.equal(run(root, ['--x']).status, 4)
    writeFileSync(path.join(root, '.orca-contract', 'checks.json'), '{}')
    assert.match(run(root, ['1']).stdout, /CHECKS_MANIFEST_MISMATCH/)
    pin(root, { log_dir: 'outside-logs', checks: [{ index: 1, command: 'node -e "0"', cwd: null }] })
    const outside = run(root, ['1'])
    assert.equal(outside.status, 4)
    assert.match(outside.stdout, /LOG_DIR_OUTSIDE_SCRATCH/)
    assert.equal(existsSync(path.join(root, 'outside-logs')), false)
    rmSync(path.join(root, '.orca-contract'), { recursive: true })
    assert.match(run(root, ['1']).stdout, /CHECKS_MANIFEST_MISSING/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

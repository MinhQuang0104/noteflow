// Runs ONE check from .orca-contract/checks.json for a Claude worker. The full
// combined output goes to a log file under the gitignored .agent-state/; stdout
// carries only a compact summary, so a long check never floods the worker's
// context. Only an indexed check from the manifest runs, never a free command.
import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const MANIFEST = '.orca-contract/checks.json'
const CONTRACT = '.orca-contract/contract.md'
const SCRATCH = '.agent-state'
const FAILURE_PATTERN = /fail|error|✖|✗|exception/i
const DEFAULT_TAIL = 40
const MAX_FAILURE_LINES = 20
const MAX_LINE = 300

function insideScratch(root, target) {
  const relative = path.relative(path.resolve(root, SCRATCH), target)
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative)
}

function clip(line) {
  return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)}...` : line
}

export function summarize(text, tail = DEFAULT_TAIL) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines.at(-1) === '') lines.pop()
  const failures = [...new Set(lines.filter(line => FAILURE_PATTERN.test(line)).map(line => clip(line.trim())))]
  return { failures: failures.slice(0, MAX_FAILURE_LINES), tail: lines.slice(-tail).map(clip) }
}

export function parseArguments(argv) {
  const index = Number(argv[0])
  if (!Number.isInteger(index) || index < 1) return { error: 'USAGE: <check-index> [--tail <n>]' }
  let tail = DEFAULT_TAIL
  if (argv.length > 1) {
    if (argv.length !== 3 || argv[1] !== '--tail' || !/^[1-9][0-9]{0,3}$/.test(argv[2])) return { error: 'USAGE: <check-index> [--tail <n>]' }
    tail = Number(argv[2])
  }
  return { index, tail }
}

export function runWorkerCheck(root, argv) {
  const parsed = parseArguments(argv)
  if (parsed.error) return { status: 'INVALID', reasons: [parsed.error], exit: 4 }
  const manifestPath = path.join(root, MANIFEST)
  if (!existsSync(manifestPath)) return { status: 'INVALID', reasons: ['CHECKS_MANIFEST_MISSING'], exit: 4 }
  // The contract (digest-checked by the scope gate) pins the manifest bytes, so
  // a worker cannot edit checks.json to make the runner execute another command.
  let manifest
  try {
    const bytes = readFileSync(manifestPath)
    const pinned = /^Checks manifest sha256: ([0-9a-f]{64})$/m.exec(readFileSync(path.join(root, CONTRACT), 'utf8'))?.[1]
    if (pinned !== createHash('sha256').update(bytes).digest('hex')) return { status: 'INVALID', reasons: ['CHECKS_MANIFEST_MISMATCH'], exit: 4 }
    manifest = JSON.parse(bytes.toString('utf8'))
  } catch { return { status: 'INVALID', reasons: ['CHECKS_MANIFEST_UNREADABLE'], exit: 4 } }
  const check = Array.isArray(manifest?.checks) ? manifest.checks.find(item => item?.index === parsed.index) : null
  if (!check || typeof check.command !== 'string' || !check.command) return { status: 'INVALID', reasons: ['CHECK_INDEX_UNKNOWN'], exit: 4 }
  const logDir = typeof manifest.log_dir === 'string' ? path.resolve(root, manifest.log_dir) : null
  if (!logDir || !insideScratch(root, logDir)) return { status: 'INVALID', reasons: ['LOG_DIR_OUTSIDE_SCRATCH'], exit: 4 }
  const cwd = path.resolve(root, check.cwd ?? '.')
  const fromRoot = path.relative(root, cwd)
  if (fromRoot.startsWith('..') || path.isAbsolute(fromRoot)) return { status: 'INVALID', reasons: ['CHECK_CWD_OUTSIDE_WORKTREE'], exit: 4 }

  mkdirSync(logDir, { recursive: true })
  const logPath = path.join(logDir, `check-${parsed.index}.log`)
  const fd = openSync(logPath, 'w')
  const started = Date.now()
  let result
  try {
    result = spawnSync(check.command, { cwd, shell: true, stdio: ['ignore', fd, fd], windowsHide: true, timeout: 1_800_000 })
  } finally { closeSync(fd) }
  const exit = result.error ? 1 : (result.status ?? 1)
  const summary = summarize(readFileSync(logPath, 'utf8'), parsed.tail)
  return {
    status: exit === 0 ? 'PASS' : 'FAIL', exit, command: check.command, cwd: check.cwd ?? '.',
    seconds: Math.round((Date.now() - started) / 100) / 10, log: path.relative(root, logPath).replaceAll('\\', '/'),
    ...(result.error ? { reasons: [result.error.code ?? 'SPAWN_ERROR'] } : {}), ...summary,
  }
}

export function formatResult(result) {
  if (result.status === 'INVALID') return `INVALID: ${result.reasons.join(', ')}`
  const lines = [`${result.status} exit=${result.exit} seconds=${result.seconds}`, `command: ${result.command}${result.cwd === '.' ? '' : ` (in ${result.cwd})`}`]
  if (result.reasons) lines.push(`spawn error: ${result.reasons.join(', ')}`)
  if (result.failures.length) lines.push('failure lines:', ...result.failures.map(line => `  ${line}`))
  lines.push(`last ${result.tail.length} lines:`, ...result.tail.map(line => `  ${line}`))
  lines.push(`full log: ${result.log} (read with Grep or Read offset/limit; do not print it whole)`)
  return lines.join('\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const gitRoot = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true })
  const root = gitRoot.status === 0 ? path.resolve(gitRoot.stdout.trim()) : process.cwd()
  const result = runWorkerCheck(root, process.argv.slice(2))
  process.stdout.write(`${formatResult(result)}\n`)
  process.exitCode = result.exit
}

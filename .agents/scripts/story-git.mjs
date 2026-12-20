// Shared git, path, atomic-write and digest helpers of the Story finalization/completion stack.
// One copy of each; behaviour variants that really differ are explicit options, never silent merges.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

export const SPRINT_STATUS = '_bmad-output/implementation-artifacts/sprint-status.yaml'
const NOISE = new Set(['_bmad/scripts/tests/__pycache__/test_agent_architecture.cpython-314.pyc'])
const QUOTEPATH = ['-c', 'core.quotepath=false']
const STAGED_ARGS = ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACDMRTUXB', 'HEAD', '--']

// Digests are persisted in committed receipts: the bytes this produces must never change.
export function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]))
  }
  return value
}

export function stableDigest(value) {
  return `sha256:${createHash('sha256').update(JSON.stringify(stableValue(value)), 'utf8').digest('hex')}`
}

export function planRelative(storyId) {
  return `_bmad-output/implementation-artifacts/story-${storyId.replace('.', '-')}-plan.md`
}

export function safePath(root, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\0') || relative.includes('\\') ||
      path.isAbsolute(relative) || path.win32.isAbsolute(relative) || relative.split('/').some(part => !part || part === '.' || part === '..')) return null
  const absolute = path.resolve(root, relative)
  return absolute.startsWith(`${root}${path.sep}`) ? absolute : null
}

// Sprint-status lifecycle of one key. `sectionMissing` is the reason when development_status is absent.
export function readLifecycle(root, sprintKey, { sectionMissing = 'SPRINT_STATUS_INVALID' } = {}) {
  const file = safePath(root, SPRINT_STATUS)
  if (!file || !existsSync(file)) throw new Error('SPRINT_STATUS_MISSING')
  const section = readFileSync(file, 'utf8').replaceAll('\r\n', '\n').split(/^development_status:\s*$/m)[1]
  if (!section) throw new Error(sectionMissing)
  const matches = [...section.matchAll(/^  ([^\s:#]+):\s*([^\s#]+)\s*$/gm)].filter(match => match[1] === sprintKey)
  if (matches.length !== 1) throw new Error('SPRINT_KEY_MISSING')
  return matches[0][2]
}

// Raw git run, always with path quoting off (git-unquoted-paths.test.mjs reads this spawn line). `extra` goes
// before the subcommand. The result carries `command` and `timeout_ms` so gitFailure() can describe it.
export function runGit(root, args, extra = []) {
  const result = spawnSync('git', ['-c', 'core.quotepath=false', ...extra, ...args], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10000 })
  return { ...result, command: ['git', ...QUOTEPATH, ...extra, ...args], timeout_ms: 10000 }
}

// Finalization reads paths with -z, so quoting never applied there; it adds --no-optional-locks.
export function runFinalizationGit(root, args) {
  return runGit(root, args, ['--no-optional-locks'])
}

export function gitFailure(result, phase) {
  return {
    phase, command: result.command, status: result.status, signal: result.signal,
    error: result.error ? { ...result.error, name: result.error.name, code: result.error.code ?? null, message: result.error.message } : null,
    stdout: result.stdout ?? null, stderr: result.stderr ?? null, timeout_ms: result.timeout_ms,
    timeout_phase: result.error?.code === 'ETIMEDOUT' ? phase : null
  }
}

export function parseGitPaths(output) {
  return output.split('\0').filter(Boolean).sort()
}

export function git(root, args) {
  const result = runGit(root, args)
  if (result.error || result.status === null) throw new Error('GIT_UNAVAILABLE')
  return result
}

export function gitOutput(root, args, failure) {
  const result = git(root, args)
  if (result.status !== 0) throw new Error(failure)
  return result.stdout.trim()
}

export function gitPaths(root, args, failure) {
  const result = git(root, args)
  if (result.status !== 0) throw new Error(failure)
  return result.stdout.split(/\r?\n/).map(item => item.replaceAll('\\', '/')).filter(Boolean).sort()
}

export function dirtyPaths(root) {
  return [...new Set([
    ...gitPaths(root, ['diff', '--cached', '--name-only', '--diff-filter=ACDMRTUXB', 'HEAD', '--'], 'GIT_STAGED_PATHS_FAILED'),
    ...gitPaths(root, ['diff', '--name-only', '--diff-filter=ACDMRTUXB', 'HEAD', '--'], 'GIT_UNSTAGED_PATHS_FAILED'),
    ...gitPaths(root, ['ls-files', '--others', '--exclude-standard', '--'], 'GIT_UNTRACKED_PATHS_FAILED')
  ])].filter(item => !NOISE.has(item) && !item.startsWith('.agent-state/v4-observations/')).sort()
}

export function atomicJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' })
    renameSync(temporary, file)
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary)
  }
}

export function readJsonOrNull(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
}

export function writeTempThenRename(root, relative, bytes) {
  const file = safePath(root, relative)
  if (!file) throw new Error('INVALID_WRITE_PATH:' + relative)
  mkdirSync(path.dirname(file), { recursive: true })
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temp, bytes, { flag: 'wx' })
    renameSync(temp, file)
  } catch (error) {
    if (existsSync(temp)) unlinkSync(temp)
    throw error
  }
}

function failed(code, result, phase) {
  const error = new Error(code)
  error.git_failure = gitFailure(result, phase)
  return error
}

// True when the index differs from HEAD in exactly `expected`.
export function exactStagedPaths(root, expected, run = runGit) {
  const result = run(root, STAGED_ARGS)
  if (result.error || result.status === null) throw failed('GIT_UNAVAILABLE', result, 'read')
  if (result.status !== 0) throw failed('GIT_STAGED_PATHS_FAILED', result, 'read')
  return JSON.stringify(parseGitPaths(result.stdout)) === JSON.stringify([...expected].sort())
}

// Stage exactly `paths`, refuse if the staged set differs, then commit them with --only.
// `run` is the git runner; `scopeMismatch` / `addFailed` are the reason codes of the caller.
// `spawnFailed`, when set, is the reason for add/commit that could not be spawned (error or null status).
export function commitExact(root, paths, message, { run = runGit, scopeMismatch = 'STAGED_SCOPE_MISMATCH', addFailed = scopeMismatch, spawnFailed } = {}) {
  const add = run(root, ['add', '--', ...paths])
  if (spawnFailed && (add.error || add.status === null)) throw failed(spawnFailed, add, 'stage')
  if (add.status !== 0 || add.error) throw failed(addFailed, add, 'stage')
  if (!exactStagedPaths(root, paths, run)) throw new Error(scopeMismatch)
  const commit = run(root, ['commit', '-m', message, '--only', '--', ...paths])
  if (spawnFailed && (commit.error || commit.status === null)) throw failed(spawnFailed, commit, 'commit')
  if (commit.status !== 0 || commit.error) throw failed('COMMIT_FAILED', commit, 'commit')
}

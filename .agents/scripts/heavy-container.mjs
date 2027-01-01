import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync, utimesSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Runs a suite in a capped Linux container on a snapshot of a checkout. The container gets no
// mount and no network: the snapshot arrives on stdin and lives in memory, so nothing outside the
// container can change during the run and the run can change nothing outside it.

// The container could not be prepared. The suite never ran, so this is never a test result.
export const CONTAINER_EXIT = 77
const SETUP_EXIT = 97
const SETUP = `{ cd /work && tar x && git init -q && git config user.name snapshot && git config user.email snapshot@localhost &&
git add -A && git commit -qm snapshot; } || exit ${SETUP_EXIT}
exec "$@"`

export function validContainer(value) {
  return value && typeof value === 'object' && /^\S+@sha256:[0-9a-f]{64}$/.test(value.image ?? '') && value.cpus > 0 && /^\d+[mg]$/.test(value.memory ?? '')
}

function git(root, args, env = process.env) {
  const result = spawnSync('git', args, { cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.error || result.status !== 0) throw new Error(`HEAVY_SNAPSHOT_FAILED: git ${args[0]}: ${(result.error?.message ?? result.stderr).trim()}`)
  return result.stdout.trim()
}

// The tree a commit of everything in the checkout would have: tracked, changed and new files, not
// ignored ones. A private index keeps the checkout's own index untouched. `without` leaves paths out.
export function snapshotTree(root, without = []) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'heavy-snapshot-'))
  try {
    const index = path.join(directory, 'index'), source = path.resolve(root, git(root, ['rev-parse', '--git-path', 'index']))
    if (existsSync(source)) {
      // Git rereads a file that is not older than the index. A newer time on the copy would hide an
      // edit of the same size made right after the index was written, so the copy gets the old time.
      const second = Math.floor(statSync(source).mtimeMs / 1000)
      copyFileSync(source, index)
      utimesSync(index, second, second)
    }
    const env = { ...process.env, GIT_INDEX_FILE: index }
    git(root, ['-c', 'core.safecrlf=false', 'add', '-A'], env)
    if (without.length) git(root, ['--literal-pathspecs', 'rm', '-r', '-q', '-f', '--cached', '--ignore-unmatch', '--', ...without], env)
    return git(root, ['write-tree'], env)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

export function containerArgv({ image, cpus, memory }, name, argv) {
  return ['run', '--rm', '-i', '--init', '--name', name, '--cpus', String(cpus), '--memory', memory, '--network', 'none',
    '--tmpfs', '/work:exec,size=1g', '--tmpfs', '/tmp:exec,size=2g', image, 'sh', '-c', SETUP, 'sh', ...argv]
}

// Only the lock holder calls this, so a container of this name is left over from a killed run.
export function removeLeftover(name, docker = ['docker']) {
  // Docker exits 0 for a missing container too; it prints the name only when it removed one.
  return spawnSync(docker[0], [...docker.slice(1), 'rm', '-f', name], { encoding: 'utf8', windowsHide: true, timeout: 60_000 }).stdout?.trim() === name
}

export async function runInContainer({ root, tree, container, name, argv, timeoutMs = null, docker = ['docker'] }) {
  const archive = spawn('git', ['-c', 'core.autocrlf=false', 'archive', '--format=tar', tree], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true })
  const archived = new Promise(resolve => { archive.once('error', () => resolve(1)); archive.once('close', resolve) })
  const client = spawn(docker[0], [...docker.slice(1), ...containerArgv(container, name, argv)], { stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true })
  // A client that ends early closes its stdin; the exit code below reports why.
  client.stdin.on('error', () => {})
  archive.stdout.pipe(client.stdin)
  let timedOut = false, interrupted = false
  // Ending the client does not end the container.
  const stop = () => { removeLeftover(name, docker); client.kill() }
  const timer = timeoutMs ? setTimeout(() => { timedOut = true; stop() }, timeoutMs) : null
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { interrupted = true; stop() })
  const code = await new Promise(resolve => {
    client.once('error', error => { process.stderr.write(`heavy-run: ${error.message}\n`); resolve(127) })
    client.once('close', value => resolve(value ?? 1))
  })
  clearTimeout(timer)
  archive.stdout.destroy()
  const archiveCode = await archived
  if (interrupted) return { exitCode: 130, timedOut: false }
  if (timedOut) return { exitCode: 1, timedOut: true }
  // 125-127: Docker could not start the container or its command.
  const unavailable = [SETUP_EXIT, 125, 126, 127].includes(code) || (code === 0 && archiveCode !== 0)
  return unavailable ? { exitCode: CONTAINER_EXIT, timedOut: false, unavailable: true } : { exitCode: code, timedOut: false }
}

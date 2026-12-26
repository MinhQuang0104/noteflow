import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CONTAINER_EXIT, removeLeftover, runInContainer, snapshotTree, validContainer } from './heavy-container.mjs'
import { fingerprint, reusableRun, validReuse } from './heavy-reuse.mjs'

// Machine-wide queue for heavy test suites: one suite at a time across every worktree and
// repository, in FIFO order, below normal priority and on a share of the CPU threads.
//
// The lock is an OS endpoint (Windows named pipe, Linux abstract socket), not a file, so the OS
// drops it when its holder dies and no stale lock can remain after a crash or a reboot. Ticket
// files only order the queue; each one is live only while its own endpoint answers.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const POLL_MS = 1000
const TOKEN = 'NOTEFLOW_HEAVY_TOKEN'
const EXEC_TIMEOUT = 'NOTEFLOW_HEAVY_EXEC_TIMEOUT_MS'
export const EXIT = { QUEUE_TIMEOUT: 75, CANCELLED: 76, CONTAINER_UNAVAILABLE: CONTAINER_EXIT, EXEC_TIMEOUT: 124 }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export function loadConfig(root = ROOT) {
  const config = JSON.parse(readFileSync(path.join(root, '.agents/config/heavy-tests.json'), 'utf8'))
  const profiles = Object.values(config.profiles ?? {})
  if (config.schema !== 'heavy-tests-v1' || !(config.cpuShare > 0 && config.cpuShare <= 1) ||
      !(config.queueTimeoutMinutes > 0) || !profiles.length || profiles.some(profile => typeof profile?.cwd !== 'string' ||
        !Array.isArray(profile.argv) || !profile.argv.length || profile.argv.some(arg => typeof arg !== 'string' || !arg) ||
        (profile.container !== undefined && !validContainer(profile.container)) ||
        (profile.reuse !== undefined && !validReuse(profile.reuse))) ||
      !validUnmanaged(config.unmanaged) || !validPatterns(config.entryCommands)) {
    throw new Error('HEAVY_CONFIG_INVALID')
  }
  return config
}

function validPattern(value) {
  if (typeof value !== 'string' || !value) return false
  try { new RegExp(value); return true } catch { return false }
}
const validPatterns = list => list === undefined || (Array.isArray(list) && list.every(validPattern))
const validUnmanaged = list => list === undefined ||
  (Array.isArray(list) && list.every(item => validPattern(item?.name) && validPattern(item?.command)))

// The project's own patterns. A project without the config file adds none; a broken one is an error.
function projectConfig(root = ROOT) {
  return existsSync(path.join(root, '.agents/config/heavy-tests.json')) ? loadConfig(root) : {}
}

const compileUnmanaged = list => (list ?? []).map(item => [new RegExp(item.name, 'i'), new RegExp(item.command)])

// Hosted CI runs one suite per machine, so it needs neither the queue nor the cap.
export function bypassed(env = process.env) {
  return env.GITHUB_ACTIONS === 'true'
}

export function locations(env = process.env) {
  const home = env.NOTEFLOW_HEAVY_HOME
  const base = home || (process.platform === 'win32'
    ? path.join(env.LOCALAPPDATA || path.join(os.homedir(), 'AppData/Local'), 'noteflow-heavy')
    : path.join(os.tmpdir(), 'noteflow-heavy'))
  // The default name is shared by every account; an explicit home is an isolated queue for tests.
  const scope = home ? `noteflow-heavy-${createHash('sha256').update(path.resolve(home).toLowerCase()).digest('hex').slice(0, 12)}` : 'noteflow-heavy'
  return { base, scope, tickets: path.join(base, 'tickets'), current: path.join(base, 'current.json'), history: path.join(base, 'history.jsonl') }
}

function endpoint(name) {
  if (process.platform === 'win32') return String.raw`\\.\pipe` + '\\' + name
  if (process.platform === 'linux') return `\0${name}`
  throw new Error('HEAVY_PLATFORM_UNSUPPORTED')
}

function listen(name, reply) {
  return new Promise((resolve, reject) => {
    const server = net.createServer(socket => {
      socket.on('error', () => {})
      socket.end(JSON.stringify(reply))
    })
    server.once('error', error => ['EADDRINUSE', 'EACCES'].includes(error.code) ? resolve(null) : reject(error))
    server.listen(endpoint(name), () => resolve(server))
  })
}

// null means no process holds the endpoint. A holder that does not answer in time is still alive.
function query(name, timeoutMs = 2000) {
  return new Promise(resolve => {
    let text = ''
    const socket = net.connect(endpoint(name))
    const done = value => { clearTimeout(timer); socket.destroy(); resolve(value) }
    const timer = setTimeout(() => done({}), timeoutMs)
    socket.on('data', chunk => { text += chunk })
    socket.on('end', () => { try { done(JSON.parse(text)) } catch { done({}) } })
    socket.on('error', error => done(['ENOENT', 'ECONNREFUSED'].includes(error.code) ? null : {}))
  })
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
}

function ticketIds(where) {
  return existsSync(where.tickets) ? readdirSync(where.tickets).filter(name => name.endsWith('.json')).map(name => name.slice(0, -5)).sort() : []
}

// Live tickets in arrival order; tickets of dead processes are removed.
async function liveTickets(where, ownId = null) {
  const live = []
  for (const id of ticketIds(where)) {
    if (id === ownId || await query(`${where.scope}-${id}`)) live.push(id)
    else rmSync(path.join(where.tickets, `${id}.json`), { force: true })
  }
  return live
}

// Suites started without this queue (older worktrees) or left behind by a killed wrapper. These
// built-in patterns stay in every project: the queue is shared, so the suites of other projects on
// this machine must be recognised too. A project's `unmanaged` config only adds patterns.
const UNMANAGED = [
  [/^node(\.exe)?$/i, /\s--test\s.*\*\.test\.mjs/],
  [/^node(\.exe)?$/i, /playwright[\\/](?:test[\\/])?cli\.js"?\s+test(\s|$)/],
  [/^docker(-compose)?(\.exe)?$/i, /\bartisan\s+test\b(?!.*--filter)/],
]

export function unmanagedSuites(processes, extra = projectConfig().unmanaged) {
  const patterns = [...UNMANAGED, ...compileUnmanaged(extra)]
  return processes.filter(item => item && typeof item.CommandLine === 'string' && !/heavy-run\.mjs|npm-cli\.js/.test(item.CommandLine) &&
    patterns.some(([name, command]) => name.test(item.Name ?? '') && command.test(item.CommandLine)))
    .map(item => ({ pid: item.ProcessId, command: item.CommandLine.slice(0, 160) }))
}

// null when the process list is unavailable; the lock still holds, only this extra check is lost.
export function scanUnmanaged(extra = projectConfig().unmanaged) {
  if (process.platform !== 'win32') return []
  // A configured name is a regex that WQL cannot express, so it needs the whole process list.
  const filter = extra?.length ? '' : ` -Filter "Name='node.exe' OR Name LIKE 'docker%'"`
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `Get-CimInstance Win32_Process${filter} | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress`],
  { encoding: 'utf8', windowsHide: true, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.error || result.status !== 0) return null
  try { return unmanagedSuites([JSON.parse(result.stdout.trim() || '[]')].flat(), extra) } catch { return null }
}

export function affinityMask(threads, share) {
  const allowed = BigInt(Math.max(1, Math.floor(threads * share)))
  return ((1n << allowed) - 1n) << (BigInt(threads) - allowed)
}

// Both settings are inherited by every process the suite starts.
function capCpu(share, log) {
  const degraded = []
  try { os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL) } catch { degraded.push('PRIORITY') }
  const threads = os.cpus().length
  if (process.platform === 'win32' && threads <= 63) {
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `(Get-Process -Id ${process.pid}).ProcessorAffinity = [IntPtr]::new([long]${affinityMask(threads, share)})`],
    { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
    if (result.error || result.status !== 0 || result.stderr.trim()) degraded.push('AFFINITY')
  } else degraded.push('AFFINITY')
  if (degraded.length) log(`CPU cap degraded: ${degraded.join(', ')}`)
  return degraded
}

function alive(pid) {
  try { process.kill(pid, 0); return true } catch (error) { return error.code === 'EPERM' }
}

// Resolves to { status: 'ACQUIRED', release } once this process holds the machine lock, or to
// { status } when it never will.
export async function acquire({ profile, cwd = process.cwd(), timeoutMs, where = locations(), log = () => {}, scan = scanUnmanaged, parent = process.ppid }) {
  const id = `${String(Date.now()).padStart(15, '0')}-${process.pid}-${randomBytes(4).toString('hex')}`
  const file = path.join(where.tickets, `${id}.json`)
  const queuedAt = Date.now(), deadline = queuedAt + timeoutMs
  mkdirSync(where.tickets, { recursive: true })
  const own = await listen(`${where.scope}-${id}`, { id })
  if (!own) throw new Error('HEAVY_TICKET_UNAVAILABLE')
  const info = { id, pid: process.pid, profile, cwd, queuedAt: new Date(queuedAt).toISOString() }
  writeFileSync(file, `${JSON.stringify(info)}\n`)
  let main = null, last = '', lastAt = 0
  const report = text => {
    if (text === last && Date.now() - lastAt < 60_000) return
    last = text; lastAt = Date.now(); log(text)
  }
  const leave = status => {
    own.close(); main?.close()
    rmSync(file, { force: true })
    return { status, id }
  }
  try {
    for (;;) {
      // A removed ticket is a cancel; a dead parent means nobody reads this run any more.
      if (!existsSync(file) || (parent && !alive(parent))) return leave('CANCELLED')
      if (!main) {
        const live = await liveTickets(where, id), position = live.indexOf(id)
        if (position === 0) main = await listen(where.scope, info)
        if (!main) {
          const running = readJson(where.current)
          report(`queued at position ${Math.max(position, 0) + 1}; running: ${running ? `${running.profile} in ${running.cwd} (pid ${running.pid})` : 'unknown'}`)
        }
      }
      if (main) {
        const others = scan()
        if (others === null) log('process scan unavailable; suites started outside the queue are not detected')
        if (!others?.length) break
        report(`holding the lock, waiting for a suite outside the queue: ${others.map(item => `pid ${item.pid} ${item.command}`).join('; ')}`)
      }
      if (Date.now() >= deadline) return leave('QUEUE_TIMEOUT')
      await sleep(main ? POLL_MS * 5 : POLL_MS)
    }
  } catch (error) {
    leave('ERROR')
    throw error
  }
  const startedAt = Date.now()
  try {
    rmSync(file, { force: true })
    writeFileSync(where.current, `${JSON.stringify({ ...info, startedAt: new Date(startedAt).toISOString() })}\n`)
  } catch (error) { log(`queue record not written: ${error.message}`) }
  return {
    status: 'ACQUIRED', id,
    // Bookkeeping must never keep the lock.
    release(result = {}) {
      try {
        rmSync(where.current, { force: true })
        appendFileSync(where.history, `${JSON.stringify({ ...info, waitedMs: startedAt - queuedAt, ranMs: Date.now() - startedAt, ...result })}\n`)
      } catch (error) { log(`queue record not written: ${error.message}`) }
      main.close(); own.close()
    },
  }
}

export async function holdsLock(token, where = locations()) {
  return Boolean(token) && (await query(where.scope))?.id === token
}

export async function status(where = locations(), scan = scanUnmanaged) {
  const holder = await query(where.scope)
  const queue = (await liveTickets(where)).filter(id => id !== holder?.id).map(id => readJson(path.join(where.tickets, `${id}.json`))).filter(Boolean)
  return { running: holder ? readJson(where.current) ?? holder : null, queue, unmanaged: scan() }
}

// A waiter notices that its ticket is gone and leaves the queue. A running suite is never killed.
export function cancel(id, where = locations()) {
  if (!/^\d{15}-\d+-[0-9a-f]{8}$/.test(id ?? '') || !existsSync(path.join(where.tickets, `${id}.json`))) return { status: 'NOT_QUEUED', id }
  rmSync(path.join(where.tickets, `${id}.json`), { force: true })
  return { status: 'CANCELLED', id }
}

// True for a command that enters this queue, so its caller must not count waiting as run time.
export function entersQueue(argv, env = process.env) {
  if (bypassed(env) || !Array.isArray(argv)) return false
  const command = argv.join(' ').replaceAll('\\', '/')
  return /\bheavy-run\.mjs["']?\s+run\s+\S/.test(command) ||
    (projectConfig().entryCommands ?? []).some(pattern => new RegExp(pattern).test(command))
}

// How a synchronous caller runs such a command: the run limit moves into the queue, which starts
// counting only when the suite starts, and the outer limit also covers the wait.
export function queuedSpawnOptions(argv, options, env = process.env) {
  if (!entersQueue(argv, env)) return options
  return { ...options, timeout: options.timeout + loadConfig().queueTimeoutMinutes * 60_000 + 120_000,
    env: { ...(options.env ?? env), [EXEC_TIMEOUT]: String(options.timeout) } }
}

// Why a queued command never ran or was stopped; null when the suite itself decided the exit code.
export function queueStop(exitCode, output) {
  const name = Object.keys(EXIT).find(key => EXIT[key] === exitCode)
  return name && String(output).split(/\r?\n/).some(line => line.trim() === `HEAVY_RUN ${JSON.stringify({ status: name })}`) ? name : null
}

function stopTree(child) {
  if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
  else try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
}

function execute(argv, cwd, env, timeoutMs) {
  return new Promise(resolve => {
    const child = spawn(argv[0] === 'node' ? process.execPath : argv[0], argv.slice(1),
      { cwd, env, stdio: 'inherit', windowsHide: true, detached: process.platform !== 'win32' })
    let timedOut = false, interrupted = false
    const timer = timeoutMs ? setTimeout(() => { timedOut = true; stopTree(child) }, timeoutMs) : null
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { interrupted = true; stopTree(child) })
    child.once('error', error => { clearTimeout(timer); process.stderr.write(`heavy-run: ${error.message}\n`); resolve({ exitCode: 127, timedOut: false }) })
    child.once('exit', code => { clearTimeout(timer); resolve({ exitCode: interrupted ? 130 : code ?? 1, timedOut }) })
  })
}

export function profileCommand(config, name, extra = []) {
  const profile = Object.hasOwn(config.profiles, name) ? config.profiles[name] : null
  if (!profile) throw new Error('HEAVY_PROFILE_UNKNOWN')
  if (extra.length && !profile.argv.includes('{args}')) throw new Error('HEAVY_PROFILE_TAKES_NO_ARGUMENTS')
  return { cwd: profile.cwd, argv: profile.argv.flatMap(arg => arg === '{args}' ? extra : [arg]), ...(profile.container ? { container: profile.container } : {}), ...(profile.reuse ? { reuse: profile.reuse } : {}) }
}

// `command` is injectable so a test can run a probe instead of a real suite.
export async function runQueued({ profile, command, config = loadConfig(), env: outer = process.env, scan = scanUnmanaged, root = ROOT, docker = ['docker'], fresh = false }) {
  const where = locations(outer), cwd = path.resolve(root, command.cwd), log = text => process.stderr.write(`heavy-run: ${text}\n`)
  const { [EXEC_TIMEOUT]: execTimeout, ...env } = outer
  const timeoutMs = /^[1-9]\d*$/.test(execTimeout ?? '') ? Number(execTimeout) : null
  const finish = outcome => {
    const stopped = outcome.timedOut ? 'EXEC_TIMEOUT' : outcome.unavailable ? 'CONTAINER_UNAVAILABLE' : null
    if (!stopped) return outcome.exitCode
    process.stderr.write(`HEAVY_RUN ${JSON.stringify({ status: stopped })}\n`)
    return EXIT[stopped]
  }
  if (bypassed(outer)) return finish(await execute(command.argv, cwd, env, timeoutMs))
  // Taken before waiting: edits made while the run is queued must not change what it tests.
  let tree = null
  try { if (command.container) tree = snapshotTree(root) } catch (error) {
    log(error.message)
    return finish({ unavailable: true })
  }
  const name = `${where.scope}-suite`
  const start = runEnv => command.container
    ? runInContainer({ root, tree, container: command.container, name, argv: command.argv, timeoutMs, docker })
    : execute(command.argv, cwd, runEnv, timeoutMs)
  if (await holdsLock(env[TOKEN], where)) return finish(await start(env))
  // null turns reuse off for this run; the suite then runs as if the profile had none.
  const readInputs = () => {
    if (!command.reuse) return null
    try { return fingerprint(root, command.reuse, env) } catch (error) { log(`inputs not readable, reuse is off: ${error.message}`); return null }
  }
  const wanted = fresh ? null : readInputs()
  const prior = wanted && reusableRun(where.history, { profile, cwd: root, inputs: wanted, maxAgeHours: command.reuse.maxAgeHours })
  if (prior) {
    log(`${profile} not run again: it passed here at ${prior.finishedAt} on identical inputs, and nothing failed since. This counts as a pass; report it as reused run ${prior.id}`)
    process.stderr.write(`HEAVY_RUN ${JSON.stringify({ status: 'REUSED', run: prior.id, finishedAt: prior.finishedAt })}\n`)
    try {
      appendFileSync(where.history, `${JSON.stringify({ pid: process.pid, profile, cwd: root, queuedAt: new Date().toISOString(), waitedMs: 0, ranMs: 0, exitCode: 0, reused: prior.id })}\n`)
    } catch (error) { log(`queue record not written: ${error.message}`) }
    return 0
  }
  const lock = await acquire({ profile, cwd: root, timeoutMs: config.queueTimeoutMinutes * 60_000, where, log, scan })
  if (lock.status !== 'ACQUIRED') {
    process.stderr.write(`HEAVY_RUN ${JSON.stringify({ status: lock.status })}\n`)
    return EXIT[lock.status]
  }
  try {
    if (removeLeftover(name, docker)) log(`removed the container of a killed run: ${name}`)
    // A container has its own CPU limit.
    const degraded = command.container ? [] : capCpu(config.cpuShare, log)
    log(tree ? `running ${profile} on tree ${tree} in a ${command.container.cpus}-CPU Linux container` : `running ${profile} in ${cwd}`)
    // Read again after waiting. Files edited during the run leave it without a reusable record.
    const before = readInputs()
    const outcome = await start({ ...env, [TOKEN]: lock.id })
    const inputs = before && outcome.exitCode === 0 && !outcome.timedOut && !outcome.unavailable && readInputs() === before ? before : null
    lock.release({ exitCode: outcome.exitCode, timedOut: outcome.timedOut, degraded, ...(tree ? { tree } : {}), ...(inputs ? { inputs } : {}) })
    return finish(outcome)
  } catch (error) {
    lock.release({ error: error.message })
    throw error
  }
}

async function main([command, ...args]) {
  const fresh = command === 'run' && args[0] === '--fresh'
  if (fresh) args.shift()
  if (command === 'run' && args[0]) {
    const config = loadConfig()
    return runQueued({ profile: args[0], command: profileCommand(config, args[0], args.slice(args[1] === '--' ? 2 : 1)), config, fresh })
  }
  if (command === 'status' && !args.length) { process.stdout.write(`${JSON.stringify(await status(), null, 2)}\n`); return 0 }
  if (command === 'cancel' && args.length === 1) {
    const result = cancel(args[0])
    process.stdout.write(`${JSON.stringify(result)}\n`)
    return result.status === 'CANCELLED' ? 0 : 1
  }
  // Exit 0 only inside a run that holds the lock (or in hosted CI); entry points use it to avoid queueing twice.
  if (command === 'inside' && !args.length) return bypassed() || await holdsLock(process.env[TOKEN]) ? 0 : 1
  process.stderr.write('usage: heavy-run.mjs run [--fresh] <profile> [-- args] | status | cancel <ticket-id> | inside\n')
  return 2
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).then(code => process.exit(code), error => {
    process.stderr.write(`heavy-run: ${error.message}\n`)
    process.exit(3)
  })
}

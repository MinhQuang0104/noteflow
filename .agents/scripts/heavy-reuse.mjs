import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { snapshotTree } from './heavy-container.mjs'

// Lets a profile answer from this checkout's last green run while nothing the suite reads has
// changed. Only the queue writes the records, and only for a run whose inputs were the same before
// and after it. When anything is unknown, the suite runs.

const paths = list => list === undefined || (Array.isArray(list) && list.every(item => typeof item === 'string' && item &&
  !path.isAbsolute(item) && !item.split(/[\\/]/).includes('..')))

export function validReuse(value) {
  if (!value || typeof value !== 'object' || !(value.maxAgeHours > 0) || !paths(value.ignore) || !paths(value.files)) return false
  if (value.env === undefined) return true
  try { return typeof value.env === 'string' && Boolean(value.env) && Boolean(new RegExp(value.env)) } catch { return false }
}

// Everything git would commit except `ignore`, plus the ignored `files` and the variables matching
// `env`. Those two can hold secrets, so only the digest leaves this function.
export function fingerprint(root, { ignore = [], files = [], env: pattern }, env = process.env) {
  const digest = file => existsSync(path.join(root, file)) ? createHash('sha256').update(readFileSync(path.join(root, file))).digest('hex') : null
  return createHash('sha256').update(JSON.stringify({
    tree: snapshotTree(root, ignore),
    files: files.map(file => [file, digest(file)]),
    env: pattern ? Object.entries(env).filter(([name]) => new RegExp(pattern).test(name)).sort(([a], [b]) => a < b ? -1 : 1) : [],
  })).digest('hex')
}

// The green run to answer from, or null. A red run of any suite in this checkout after it cancels
// it: a failure seen on the same code must never be hidden by an older pass.
export function reusableRun(historyFile, { profile, cwd, inputs, maxAgeHours, now = Date.now() }) {
  if (!existsSync(historyFile)) return null
  const place = value => String(value).replaceAll('\\', '/').toLowerCase()
  for (const line of readFileSync(historyFile, 'utf8').split('\n').reverse()) {
    let item
    try { item = JSON.parse(line) } catch { continue }
    if (!item || place(item.cwd) !== place(cwd) || item.reused) continue
    if (item.exitCode !== 0) return null
    if (item.profile !== profile || item.inputs !== inputs) continue
    const finished = Date.parse(item.queuedAt) + item.waitedMs + item.ranMs, age = now - finished
    return age >= 0 && age <= maxAgeHours * 3_600_000 ? { id: item.id, finishedAt: new Date(finished).toISOString() } : null
  }
  return null
}

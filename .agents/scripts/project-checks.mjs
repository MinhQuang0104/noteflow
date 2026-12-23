import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// The commands and paths of the project this kernel serves: child rule text, worker deny rules, test resource patterns,
// dependency directories, verification recipe files and known worktree noise. The kernel scripts hold none of their own. Like scope-policy.mjs, the file is read from the kernel's own
// checkout (never from the worktree being judged), so a worker cannot loosen it by editing the file.
// Every caller loads it only when it needs a value; a missing or invalid file is PROJECT_CHECKS_INVALID, never a guess.
//
// resourceRules: a check claims `resource` when every given `command` / `cwd` regex matches and `unless` does not match
// the command. Both texts are matched lower-cased with `/` separators.

const CONFIG_FILE = fileURLToPath(new URL('../config/project-checks.json', import.meta.url))
const cache = new Map()

const invalid = () => { throw new Error('PROJECT_CHECKS_INVALID') }
const isText = value => typeof value === 'string' && value.trim() !== ''
const textList = value => (Array.isArray(value) && value.every(isText) ? Object.freeze([...value]) : invalid())
const onlyKeys = (value, keys) => (value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(key => keys.includes(key)) ? value : invalid())
// Repo-relative with `/` separators: no drive or root, no `.` or `..` segment, no backslash.
const isRepoPath = value => isText(value) && !value.includes('\\') && !/^([A-Za-z]:|\/)/.test(value) &&
  !value.split('/').some(part => part === '..' || part === '.' || part === '')
const pathList = value => {
  const list = textList(value)
  return list.every(isRepoPath) && new Set(list).size === list.length ? list : invalid()
}
const regex = value => {
  if (value === undefined) return null
  if (!isText(value)) invalid()
  try { return new RegExp(value) } catch { return invalid() }
}

function parse(file) {
  const readJson = target => { try { return JSON.parse(readFileSync(target, 'utf8')) } catch { return invalid() } }
  const raw = onlyKeys(readJson(file), ['schema', 'childRules', 'dependencyDirs', 'recipePaths', 'workerDeny', 'resourceRules', 'knownNoise'])
  if (raw.schema !== 'project-checks-v1') invalid()
  const rules = onlyKeys(raw.childRules, ['checks', 'heavySuites', 'obligationExample', 'softTestExample'])
  if (![rules.checks, rules.obligationExample, rules.softTestExample].every(isText)) invalid()
  const heavySuites = textList(rules.heavySuites)
  if (!heavySuites.length || !Array.isArray(raw.resourceRules)) invalid()
  // Resource names are the lock names of hot-paths.json, read from the same config directory.
  const known = readJson(path.join(path.dirname(file), 'hot-paths.json'))?.resources
  const resourceRules = raw.resourceRules.map(item => {
    onlyKeys(item, ['resource', 'command', 'cwd', 'unless'])
    if (!Array.isArray(known) || !known.includes(item.resource)) invalid()
    if (item.command === undefined && item.cwd === undefined) invalid()
    return Object.freeze({ resource: item.resource, command: regex(item.command), cwd: regex(item.cwd), unless: regex(item.unless) })
  })
  return Object.freeze({
    childRules: Object.freeze({ checks: rules.checks, heavySuites, obligationExample: rules.obligationExample, softTestExample: rules.softTestExample }),
    dependencyDirs: pathList(raw.dependencyDirs),
    recipePaths: pathList(raw.recipePaths),
    workerDeny: textList(raw.workerDeny),
    resourceRules: Object.freeze(resourceRules),
    knownNoise: textList(raw.knownNoise),
  })
}

/** The validated project checks. Cached per file after the first successful read. */
export function loadProjectChecks(file = CONFIG_FILE) {
  if (!cache.has(file)) cache.set(file, parse(file))
  return cache.get(file)
}

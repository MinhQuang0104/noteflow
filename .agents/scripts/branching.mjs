import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// GitFlow Lite branch model (.agents/docs/gitflow/README.md): which branch kinds exist and
// which head -> base pull requests are allowed. Pure functions; the CLI is used by CI.
export const CONFIG_PATH = '.agents/config/branching.json'
const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/
const SUFFIX = '(?:-[a-z0-9]+)*'

export function validBranchName(name) {
  return typeof name === 'string' && name.length <= 200 && NAME.test(name) && !name.includes('..') &&
    !name.includes('//') && !name.endsWith('/') && !name.endsWith('.') && !name.endsWith('.lock') && !name.includes('/.')
}

const plainBranch = value => validBranchName(value) && !value.includes('/')
const prefix = (value, end) => typeof value === 'string' && value.endsWith(end) && validBranchName(value.slice(0, -1))

export function validateBranching(config) {
  const fail = () => { throw new Error('BRANCHING_INVALID') }
  if (!config || typeof config !== 'object' || Array.isArray(config) || config.schema !== 'branching-v1') fail()
  const keys = ['schema', 'integrationBranch', 'candidateBranch', 'releaseBranch', 'storyPrefix', 'legacyStoryPrefixes', 'workPrefixes', 'hotfixPrefix']
  // Night chain: `chainBranch` and `promotePrefix` are optional so older configs stay valid, but come as a pair.
  const optional = ['chainBranch', 'promotePrefix']
  if (Object.keys(config).some(key => !keys.includes(key) && !optional.includes(key)) || keys.some(key => config[key] === undefined)) fail()
  const { integrationBranch, candidateBranch, releaseBranch, storyPrefix, legacyStoryPrefixes, workPrefixes, hotfixPrefix } = config
  const { chainBranch, promotePrefix } = config
  if ((chainBranch === undefined) !== (promotePrefix === undefined)) fail()
  const tiers = [integrationBranch, candidateBranch, releaseBranch, ...(chainBranch === undefined ? [] : [chainBranch])]
  if (tiers.some(value => !plainBranch(value)) || new Set(tiers).size !== tiers.length) fail()
  if (!prefix(storyPrefix, '-') || !storyPrefix.includes('/') || !prefix(hotfixPrefix, '/')) fail()
  if (!Array.isArray(legacyStoryPrefixes) || legacyStoryPrefixes.some(value => !prefix(value, '-') || !value.includes('/'))) fail()
  if (!Array.isArray(workPrefixes) || !workPrefixes.length || workPrefixes.some(value => !prefix(value, '/'))) fail()
  if (promotePrefix !== undefined && !prefix(promotePrefix, '/')) fail()
  const all = [storyPrefix, ...legacyStoryPrefixes, ...workPrefixes, hotfixPrefix, ...(promotePrefix === undefined ? [] : [promotePrefix])]
  if (new Set(all).size !== all.length) fail()
  if (workPrefixes.some(value => hotfixPrefix.startsWith(value) || value.startsWith(hotfixPrefix))) fail()
  if (promotePrefix !== undefined && [...workPrefixes, hotfixPrefix].some(value => promotePrefix.startsWith(value) || value.startsWith(promotePrefix))) fail()
  if (legacyStoryPrefixes.some(value => workPrefixes.some(work => value.startsWith(work)) || value.startsWith(hotfixPrefix))) fail()
  return config
}

export function loadBranching(root = DEFAULT_ROOT) {
  let config
  try { config = JSON.parse(readFileSync(path.join(root, CONFIG_PATH), 'utf8')) }
  catch { throw new Error('BRANCHING_INVALID') }
  return validateBranching(config)
}

const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function storyMatch(storyPrefix, name) {
  const match = new RegExp(`^${escape(storyPrefix)}([1-9]\\d*)-([1-9]\\d*)${SUFFIX}$`).exec(name)
  return match ? `${match[1]}.${match[2]}` : null
}

export function branchKind(config, name) {
  if (!validBranchName(name)) return { kind: 'invalid' }
  if (name === config.releaseBranch) return { kind: 'release' }
  if (name === config.candidateBranch) return { kind: 'candidate' }
  if (name === config.integrationBranch) return { kind: 'integration' }
  if (config.chainBranch !== undefined && name === config.chainBranch) return { kind: 'chain' }
  const storyId = storyMatch(config.storyPrefix, name)
  if (storyId) return { kind: 'story', storyId }
  if (name.startsWith(config.storyPrefix)) return { kind: 'malformed-story' }
  for (const legacy of config.legacyStoryPrefixes) {
    const legacyId = storyMatch(legacy, name)
    if (legacyId) return { kind: 'legacy-story', storyId: legacyId }
  }
  if (config.promotePrefix !== undefined && name.startsWith(config.promotePrefix) && name.length > config.promotePrefix.length) return { kind: 'promote' }
  if (name.startsWith(config.hotfixPrefix) && name.length > config.hotfixPrefix.length) return { kind: 'hotfix' }
  if (config.workPrefixes.some(work => name.startsWith(work) && name.length > work.length)) return { kind: 'work' }
  return { kind: 'unknown' }
}

// develop <- Story/work branches and the main back-merge; main <- develop promotion and the
// prod back-merge after a hotfix; prod <- main release and hotfix branches.
const INTO = {
  integration: [new Set(['story', 'legacy-story', 'work', 'candidate', 'promote']), 'HEAD_NOT_ALLOWED_INTO_INTEGRATION'],
  candidate: [new Set(['integration', 'release']), 'HEAD_NOT_ALLOWED_INTO_CANDIDATE'],
  release: [new Set(['candidate', 'hotfix']), 'HEAD_NOT_ALLOWED_INTO_RELEASE']
}

export function allowedTarget(config, head, base) {
  const headKind = branchKind(config, head), baseKind = branchKind(config, base)
  const result = (status, reason) => ({ status, reasons: reason ? [reason] : [], head, base, headKind: headKind.kind,
    baseKind: baseKind.kind, ...(headKind.storyId ? { storyId: headKind.storyId } : {}) })
  if (headKind.kind === 'invalid' || baseKind.kind === 'invalid') return result('INVALID', 'BRANCH_NAME_INVALID')
  if (headKind.kind === 'malformed-story') return result('REFUSED', 'STORY_BRANCH_MALFORMED')
  if (headKind.kind === 'unknown') return result('REFUSED', 'HEAD_BRANCH_UNKNOWN')
  const rule = INTO[baseKind.kind]
  if (!rule) return result('REFUSED', 'BASE_UNSUPPORTED')
  return rule[0].has(headKind.kind) ? result('ALLOWED') : result('REFUSED', rule[1])
}

function main(argv, root) {
  if (argv[0] !== 'check-pr' || argv.length !== 3) return { status: 'INVALID', reasons: ['BRANCHING_USAGE'] }
  return allowedTarget(loadBranching(root), argv[1], argv[2])
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let result
  try { result = main(process.argv.slice(2), DEFAULT_ROOT) } catch (error) { result = { status: 'ERROR', reasons: [error.message] } }
  process.stdout.write(JSON.stringify(result) + '\n')
  process.exitCode = { ALLOWED: 0, REFUSED: 3, INVALID: 4, ERROR: 5 }[result.status] ?? 5
}

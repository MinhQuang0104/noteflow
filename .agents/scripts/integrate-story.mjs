import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { frontmatter } from './check-story-plan.mjs'
import { queuedSpawnOptions, queueStop } from './heavy-run.mjs'
import { inspectCompletion } from './check-story-completion.mjs'
import { checkLeadGeneration, comparableWorktree, heartbeatStory, registryPaths, releaseStory } from './story-registry.mjs'
import { branchKind, loadBranching } from './branching.mjs'

const failure = (status, reason, extra = {}) => ({ status, reasons: [reason], ...extra })

function git(root, args, required = true) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 64 * 1024 * 1024 })
  if (required && (result.error || result.status !== 0)) throw new Error(`GIT_FAILED:${args[0]}`)
  return result
}

const output = (root, args) => git(root, args).stdout.trim()

function invokeGh(root, ctx, args, options = {}) {
  const fn = typeof ctx === 'function' ? ctx : (ctx?.gh ?? ((a, opts) => spawnSync('gh', a, { cwd: root, encoding: 'utf8', windowsHide: true, ...opts })))
  return fn(args, options)
}

export function loadIntegrationChecks(root) {
  let config
  try { config = JSON.parse(readFileSync(path.join(root, '.agents/config/integration-checks.json'), 'utf8')) }
  catch { throw new Error('INTEGRATION_CHECKS_INVALID') }
  const ids = new Set()
  if (config?.schema !== 'integration-checks-v1' || !Array.isArray(config.checks) || !config.checks.length) throw new Error('INTEGRATION_CHECKS_INVALID')
  for (const check of config.checks) {
    if (typeof check.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(check.id) || ids.has(check.id) ||
        !Array.isArray(check.argv) || !check.argv.length || check.argv.some(arg => typeof arg !== 'string' || !arg || /[\r\n\0]/.test(arg))) {
      throw new Error('INTEGRATION_CHECKS_INVALID')
    }
    ids.add(check.id)
  }
  return config.checks
}

export function integrateStory() {
  return failure('INVALID', 'INTEGRATE_RETIRED')
}

const SHA = /^[0-9a-f]{40}$/

function validAcceptedCommits(value) {
  return Array.isArray(value) && value.every(sha => typeof sha === 'string' && SHA.test(sha)) && new Set(value).size === value.length
}

// The completion check accepts product changes after the completion commit
// (later work on develop). On the Story branch, before integration, such a
// commit is outside the Human-approved scope: every commit the Story branch
// adds after its completion commit, and that the integration base does not
// already contain, needs the owner's explicit acceptance by exact SHA.
function postCompletionCommits(root, storyId, storyHead, base) {
  const planPath = `_bmad-output/implementation-artifacts/story-${storyId.replace('.', '-')}-plan.md`
  const completion = output(root, ['log', '-1', '--format=%H', storyHead, '--', planPath])
  if (!SHA.test(completion)) throw new Error('COMPLETION_COMMIT_UNAVAILABLE')
  return output(root, ['rev-list', '--reverse', storyHead, `^${completion}`, `^${base}`]).split(/\s+/).filter(Boolean)
}

export function proposeStory(root, storyId, generation, canonicalInput, ctx = {}, options = {}) {
  let locations, lock, token, scratchParent, scratch, logs = [], owned = false, blocked = null
  try {
    const accepted = options.acceptPostCompletion ?? []
    if (!/^\d+\.\d+$/.test(storyId ?? '') || !Number.isSafeInteger(generation) || generation < 1 ||
        typeof canonicalInput !== 'string' || !canonicalInput || !validAcceptedCommits(accepted)) return failure('INVALID', 'INTEGRATION_USAGE')
    root = path.resolve(root)
    const canonical = path.resolve(canonicalInput)
    const loaded = checkLeadGeneration(root, storyId, generation)
    if (loaded.status !== 'READY') return loaded
    locations = registryPaths(root, storyId)
    if (comparableWorktree(registryPaths(canonical).common) !== comparableWorktree(locations.common)) return failure('BLOCKED', 'WRONG_REPOSITORY')
    const branching = loadBranching()
    const integration = branching.integrationBranch
    if (output(canonical, ['branch', '--show-current']) !== integration) return failure('BLOCKED', 'CANONICAL_NOT_ON_INTEGRATION')
    if (output(canonical, ['status', '--porcelain']) !== '') return failure('BLOCKED', 'CANONICAL_NOT_CLEAN')
    const branch = output(root, ['branch', '--show-current'])
    const storyHead = output(root, ['rev-parse', 'HEAD'])
    if (!branch || branch !== loaded.record.branch) return failure('STALE', 'STORY_BRANCH_MOVED')
    const kind = branchKind(branching, branch).kind
    if ((kind !== 'story' && kind !== 'legacy-story') || [integration, branching.candidateBranch, branching.releaseBranch].includes(branch)) {
      return failure('BLOCKED', 'STORY_BRANCH_KIND')
    }
    const plan = frontmatter(readFileSync(path.join(root, `_bmad-output/implementation-artifacts/story-${storyId.replace('.', '-')}-plan.md`), 'utf8'))
    if (plan.lifecycle_snapshot !== 'done') return failure('BLOCKED', 'STORY_NOT_DONE')
    const completion = inspectCompletion(root, storyId, storyHead)
    if (completion.status !== 'READY') return { status: completion.status, reasons: completion.reasons }
    const checks = loadIntegrationChecks(canonical)
    mkdirSync(locations.directory, { recursive: true })
    lock = path.join(locations.directory, 'integration.lock')
    token = JSON.stringify({ storyId, generation, token: randomUUID() }) + '\n'
    try { writeFileSync(lock, token, { flag: 'wx' }); owned = true }
    catch (error) { if (error.code === 'EEXIST') return failure('CONFLICT', 'INTEGRATION_BUSY'); throw error }
    const attempts = path.join(locations.directory, 'integration')
    const logDirectory = path.join(attempts, `${storyId}-${randomUUID()}`)
    mkdirSync(logDirectory, { recursive: true })
    const marker = path.join(attempts, `${storyId}.json`)
    let base = ''
    const mark = (status, extra = {}) => {
      const temporary = `${marker}.${randomUUID()}.tmp`
      writeFileSync(temporary, JSON.stringify({ storyId, generation, status, base, logs, ...extra }) + '\n', { flag: 'wx' })
      renameSync(temporary, marker)
    }
    blocked = result => {
      mark(result.reasons?.[0] === 'MERGE_CONFLICT' ? 'MERGE_CONFLICT' : 'BLOCKED', { reasons: result.reasons ?? [], paths: result.paths ?? [], logs: result.logs ?? logs })
      const heartbeat = heartbeatStory(root, storyId, generation, 'BLOCKED')
      return heartbeat.status === 'APPLIED' ? result : { ...heartbeat, integrationResult: result }
    }
    const heartbeat = heartbeatStory(root, storyId, generation, 'INTEGRATING')
    if (heartbeat.status !== 'APPLIED') return heartbeat
    mark('INTEGRATING')
    const fetchRes = git(canonical, ['fetch', 'origin', integration], false)
    if (fetchRes.error || fetchRes.status !== 0) return blocked(failure('ERROR', 'FETCH_FAILED'))
    base = output(canonical, ['rev-parse', `refs/remotes/origin/${integration}`])
    const postCompletion = postCompletionCommits(root, storyId, storyHead, base)
    const unaccepted = postCompletion.filter(sha => !accepted.includes(sha))
    if (unaccepted.length) return blocked(failure('BLOCKED', 'POST_COMPLETION_COMMITS_UNACCEPTED', { commits: unaccepted }))
    const foreign = accepted.filter(sha => !postCompletion.includes(sha))
    if (foreign.length) return blocked(failure('BLOCKED', 'ACCEPTED_COMMIT_NOT_POST_COMPLETION', { commits: foreign }))
    scratchParent = mkdtempSync(path.join(tmpdir(), 'integrate-story-'))
    scratch = path.join(scratchParent, 'scratch')
    git(root, ['worktree', 'add', '--detach', scratch, base])
    const merge = git(scratch, ['merge', '--no-ff', branch, '-m', `merge(story-${storyId}): integrate`], false)
    writeFileSync(path.join(logDirectory, 'merge.log'), (merge.stdout ?? '') + (merge.stderr ?? ''))
    if (merge.error || merge.status !== 0) {
      const paths = output(scratch, ['diff', '--name-only', '--diff-filter=U', '-z']).split('\0').filter(Boolean).sort()
      if (existsSync(path.join(output(scratch, ['rev-parse', '--absolute-git-dir']), 'MERGE_HEAD'))) git(scratch, ['merge', '--abort'])
      return blocked(failure('BLOCKED', 'MERGE_CONFLICT', { paths, logDirectory }))
    }
    const preflightMerge = output(scratch, ['rev-parse', 'HEAD'])
    for (const check of checks) {
      const argv = check.argv.map(arg => arg.replaceAll('<story-id>', storyId).replaceAll('<merge-head>', preflightMerge))
      const executable = argv[0] === 'node' ? process.execPath : argv[0]
      const result = spawnSync(executable, argv.slice(1), queuedSpawnOptions(argv, { cwd: scratch, encoding: 'utf8', windowsHide: true,
        shell: process.platform === 'win32' && executable === 'npm', timeout: 1800000, maxBuffer: 64 * 1024 * 1024 }))
      const logPath = path.join(logDirectory, `${check.id}.log`)
      writeFileSync(logPath, (result.stdout ?? '') + (result.stderr ?? '') + (result.error ? `\n${result.error.message}` : ''))
      logs.push({ id: check.id, argv, exitCode: result.status, path: logPath })
      const stopped = queueStop(result.status, result.stderr)
      if (stopped) return blocked(failure('BLOCKED', `INTEGRATION_CHECK_${stopped}`, { logs }))
      if (result.error || result.status !== 0) return blocked(failure('BLOCKED', 'INTEGRATION_CHECK_FAILED', { logs }))
    }
    if (output(scratch, ['rev-parse', 'HEAD']) !== preflightMerge || output(scratch, ['status', '--porcelain']) !== '') {
      return blocked(failure('BLOCKED', 'INTEGRATION_CHECK_DIRTY', { logs }))
    }
    const mergedCompletion = inspectCompletion(scratch, storyId, preflightMerge)
    if (mergedCompletion.status !== 'READY') return blocked({ status: mergedCompletion.status, reasons: mergedCompletion.reasons, logs })
    const fence = checkLeadGeneration(root, storyId, generation)
    if (fence.status !== 'READY') return blocked(fence)
    if (output(root, ['rev-parse', 'HEAD']) !== storyHead || output(root, ['branch', '--show-current']) !== branch) {
      return blocked(failure('STALE', 'STORY_BRANCH_MOVED', { logs }))
    }
    if (output(canonical, ['branch', '--show-current']) !== integration) return blocked(failure('BLOCKED', 'CANONICAL_NOT_ON_INTEGRATION', { logs }))
    if (output(canonical, ['status', '--porcelain']) !== '') return blocked(failure('BLOCKED', 'CANONICAL_NOT_CLEAN', { logs }))
    const pushRes = git(root, ['push', 'origin', `${storyHead}:refs/heads/${branch}`], false)
    if (pushRes.error || pushRes.status !== 0) return blocked(failure('BLOCKED', 'PUSH_REJECTED', { logs }))
    const listRes = invokeGh(root, ctx, ['pr', 'list', '--head', branch, '--base', integration, '--state', 'open', '--json', 'number,url,headRefOid'])
    if (listRes.error || listRes.status !== 0) return blocked(failure('ERROR', `GH_FAILED:pr_list:${listRes.stderr || listRes.error?.message || ''}`, { logs }))
    let openPrs
    try { openPrs = JSON.parse(listRes.stdout || '[]') } catch { return blocked(failure('ERROR', 'GH_OUTPUT_INVALID', { logs })) }
    let prNumber, prUrl, isReused = false
    if (openPrs.length > 0) {
      if (openPrs[0].headRefOid !== storyHead) return blocked(failure('BLOCKED', 'PR_HEAD_MISMATCH', { logs }))
      prNumber = openPrs[0].number
      prUrl = openPrs[0].url
      isReused = true
    } else {
      const bodyPath = path.join(logDirectory, 'pr-body.md')
      const bodyContent = [
        `Story: ${storyId}`,
        `Approved Story Head: ${storyHead}`,
        `Preflight Base: ${base}`,
        `Preflight Merge: ${preflightMerge}`,
        ...(postCompletion.length ? ['', 'Owner-accepted commits after completion (outside the Human-approved scope):',
          ...postCompletion.map(sha => `- ${sha} ${output(root, ['log', '-1', '--format=%s', sha])}`)] : []),
        '',
        'Checks:',
        ...logs.map(log => `- ${log.id}: exit ${log.exitCode}`)
      ].join('\n') + '\n'
      writeFileSync(bodyPath, bodyContent)
      const createRes = invokeGh(root, ctx, ['pr', 'create', '--base', integration, '--head', branch, '--title', `merge(story-${storyId}): integrate`, '--body-file', bodyPath])
      if (createRes.error || createRes.status !== 0) return blocked(failure('ERROR', `GH_FAILED:pr_create:${createRes.stderr || createRes.error?.message || ''}`, { logs }))
      const viewRes = invokeGh(root, ctx, ['pr', 'view', branch, '--json', 'number,url'])
      if (viewRes.error || viewRes.status !== 0) return blocked(failure('ERROR', `GH_FAILED:pr_view:${viewRes.stderr || viewRes.error?.message || ''}`, { logs }))
      let viewData
      try { viewData = JSON.parse(viewRes.stdout) } catch { return blocked(failure('ERROR', 'GH_OUTPUT_INVALID', { logs })) }
      prNumber = viewData.number
      prUrl = viewData.url
    }
    const hb = heartbeatStory(root, storyId, generation, 'PR_OPEN')
    if (hb.status !== 'APPLIED') return blocked(hb)
    mark('PR_OPEN', { prNumber, prUrl, storyHead, preflightMerge, logs })
    return { status: isReused ? 'READY' : 'APPLIED', reasons: [], storyId, generation, prNumber, prUrl, storyHead, base, preflightMerge, postCompletion, logs }
  } catch (error) { return blocked ? blocked(failure('ERROR', error.message, { logs })) : failure('ERROR', error.message, { logs }) }
  finally {
    try {
      if (scratch && existsSync(scratch)) git(root, ['worktree', 'remove', '--force', scratch])
      if (scratchParent) rmSync(scratchParent, { recursive: true, force: true })
    } finally { if (owned && existsSync(lock) && readFileSync(lock, 'utf8') === token) unlinkSync(lock) }
  }
}

export function landStory(root, storyId, generation, canonicalInput, ctx = {}) {
  try {
    if (!/^\d+\.\d+$/.test(storyId ?? '') || !Number.isSafeInteger(generation) || generation < 1 ||
        typeof canonicalInput !== 'string' || !canonicalInput) return failure('INVALID', 'INTEGRATION_USAGE')
    root = path.resolve(root)
    const canonical = path.resolve(canonicalInput)
    const locations = registryPaths(root, storyId)
    if (comparableWorktree(registryPaths(canonical).common) !== comparableWorktree(locations.common)) return failure('BLOCKED', 'WRONG_REPOSITORY')
    const attempts = path.join(locations.directory, 'integration')
    const marker = path.join(attempts, `${storyId}.json`)
    let markerData = null
    if (existsSync(marker)) {
      try { markerData = JSON.parse(readFileSync(marker, 'utf8')) } catch { /* ignore */ }
    }
    if (markerData?.storyId === storyId && markerData?.generation === generation && markerData?.status === 'MERGED') {
      return { status: 'READY', reasons: [], storyId, generation, mergeCommit: markerData.mergeCommit }
    }
    const loaded = checkLeadGeneration(root, storyId, generation)
    if (loaded.status !== 'READY') return loaded
    if (!markerData || markerData.storyId !== storyId || markerData.generation !== generation ||
        markerData.status !== 'PR_OPEN' || !markerData.prNumber) {
      return failure('BLOCKED', 'NOT_PROPOSED')
    }
    const { prNumber, storyHead } = markerData
    if (!storyHead) return failure('BLOCKED', 'NOT_PROPOSED')
    const branching = loadBranching()
    const integration = branching.integrationBranch
    const viewRes = invokeGh(root, ctx, ['pr', 'view', String(prNumber), '--json', 'state,baseRefName,headRefOid,mergeCommit'])
    if (viewRes.error || viewRes.status !== 0) return failure('ERROR', `GH_FAILED:pr_view:${viewRes.stderr || viewRes.error?.message || ''}`)
    let prData
    try { prData = JSON.parse(viewRes.stdout) } catch { return failure('ERROR', 'GH_OUTPUT_INVALID') }
    if (prData.state === 'OPEN') return failure('BLOCKED', 'PR_NOT_MERGED')
    if (prData.state === 'CLOSED') return failure('BLOCKED', 'PR_CLOSED_UNMERGED')
    if (prData.baseRefName !== integration) return failure('BLOCKED', 'PR_BASE_MISMATCH')
    if (prData.headRefOid !== storyHead) return failure('BLOCKED', 'PR_HEAD_MISMATCH')
    const fetchRes = git(canonical, ['fetch', 'origin', integration], false)
    if (fetchRes.error || fetchRes.status !== 0) return failure('ERROR', 'FETCH_FAILED')
    const mergeCommitSha = prData.mergeCommit?.oid ?? (typeof prData.mergeCommit === 'string' ? prData.mergeCommit : null)
    if (!mergeCommitSha) return failure('BLOCKED', 'MERGE_METHOD_INVALID')
    const catRes = git(canonical, ['cat-file', '-e', `${mergeCommitSha}^{commit}`], false)
    if (catRes.error || catRes.status !== 0) return failure('BLOCKED', 'MERGE_METHOD_INVALID')
    const parents = output(canonical, ['rev-list', '--parents', '-n', '1', mergeCommitSha]).split(/\s+/).filter(Boolean).slice(1)
    if (parents.length !== 2 || parents[1] !== storyHead) return failure('BLOCKED', 'MERGE_METHOD_INVALID')
    const ancestorRes = git(canonical, ['merge-base', '--is-ancestor', mergeCommitSha, `refs/remotes/origin/${integration}`], false)
    if (ancestorRes.error || ancestorRes.status !== 0) return failure('BLOCKED', 'MERGE_METHOD_INVALID')
    if (output(canonical, ['branch', '--show-current']) !== integration) return failure('BLOCKED', 'CANONICAL_NOT_ON_INTEGRATION')
    if (output(canonical, ['status', '--porcelain']) !== '') return failure('BLOCKED', 'CANONICAL_NOT_CLEAN')
    const ffRes = git(canonical, ['merge', '--ff-only', `refs/remotes/origin/${integration}`], false)
    if (ffRes.error || ffRes.status !== 0) return failure('STALE', 'CANONICAL_NOT_FAST_FORWARD')
    const temporary = `${marker}.${randomUUID()}.tmp`
    writeFileSync(temporary, JSON.stringify({ ...markerData, status: 'MERGED', mergeCommit: mergeCommitSha }) + '\n', { flag: 'wx' })
    renameSync(temporary, marker)
    const released = releaseStory(root, storyId, generation, 'merged')
    if (released.status !== 'APPLIED') return { ...released, mergeCommit: mergeCommitSha }
    return { status: 'APPLIED', reasons: [], storyId, generation, mergeCommit: mergeCommitSha }
  } catch (error) { return failure('ERROR', error.message) }
}

function main(argv) {
  const [command, storyId, ...tail] = argv, options = {}, accepted = []
  if (command === 'integrate') return failure('INVALID', 'INTEGRATE_RETIRED')
  if (!['propose', 'land'].includes(command) || tail.length % 2 !== 0) return failure('INVALID', 'INTEGRATION_USAGE')
  for (let i = 0; i < tail.length; i += 2) {
    if (command === 'propose' && tail[i] === '--accept-post-completion' && tail[i + 1]) { accepted.push(tail[i + 1]); continue }
    if (!['--generation', '--canonical'].includes(tail[i]) || options[tail[i]] !== undefined || !tail[i + 1]) return failure('INVALID', 'INTEGRATION_USAGE')
    options[tail[i]] = tail[i + 1]
  }
  if (!/^[1-9]\d*$/.test(options['--generation'] ?? '') || options['--canonical'] === undefined) return failure('INVALID', 'INTEGRATION_USAGE')
  const root = path.resolve(output(process.cwd(), ['rev-parse', '--show-toplevel']))
  if (command === 'propose') {
    return proposeStory(root, storyId, Number(options['--generation']), options['--canonical'], {}, { acceptPostCompletion: accepted })
  }
  return landStory(root, storyId, Number(options['--generation']), options['--canonical'])
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let result
  try { result = main(process.argv.slice(2)) } catch (error) { result = failure('ERROR', error.message) }
  process.stdout.write(JSON.stringify(result) + '\n')
  process.exitCode = { APPLIED: 0, READY: 0, STALE: 2, BLOCKED: 3, CONFLICT: 3, INVALID: 4, ERROR: 5 }[result.status] ?? 5
}

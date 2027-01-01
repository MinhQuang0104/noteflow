import { existsSync, unlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadBranching } from './branching.mjs'

export const SEMVER_CORE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const VALID_COMMANDS = new Set(['promote', 'tag-rc', 'release', 'publish', 'backmerge'])
const ALLOWED_CONCLUSIONS = new Set(['success', 'skipped', 'neutral'])

export function parseSemver(v) {
  const match = SEMVER_CORE.exec(v)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function compareSemver(v1, v2) {
  const p1 = parseSemver(v1), p2 = parseSemver(v2)
  if (!p1 || !p2) return 0
  for (let i = 0; i < 3; i++) {
    if (p1[i] > p2[i]) return 1
    if (p1[i] < p2[i]) return -1
  }
  return 0
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// A process that could not start or was killed has no exit status: that is a failure.
function runGit(git, args) {
  const res = git(args)
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    error: res.error ?? null
  }
}

function runGh(gh, args) {
  const res = gh(args)
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    error: res.error ?? null
  }
}

function getRefSha(git, ref) {
  const res = runGit(git, ['rev-parse', ref])
  if (res.status === 0 && res.stdout.trim().length > 0) return res.stdout.trim()
  return ''
}

function getNotes(git, base, head) {
  const range = `${base}..${head}`
  const merges = runGit(git, ['log', '--first-parent', '--merges', '--format=%s', range])
  if (merges.status === 0 && merges.stdout.trim().length > 0) {
    return merges.stdout.trim()
  }
  const firstParent = runGit(git, ['log', '--first-parent', '--format=%s', range])
  if (firstParent.status === 0 && firstParent.stdout.trim().length > 0) {
    return firstParent.stdout.trim()
  }
  return ''
}

function isCiGreen(gh, sha) {
  const ghRes = runGh(gh, ['api', `repos/{owner}/{repo}/commits/${sha}/check-runs`])
  if (ghRes.status !== 0) return false
  let data
  try { data = JSON.parse(ghRes.stdout) } catch { return false }
  const runs = data.check_runs ?? (Array.isArray(data) ? data : [])
  if (!Array.isArray(runs) || runs.length === 0) return false
  return runs.every(run => run.status === 'completed' && ALLOWED_CONCLUSIONS.has(run.conclusion))
}

function checkVersionGreater(git, version) {
  const tagsRes = runGit(git, ['tag', '-l'])
  const allTags = tagsRes.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  const finalTags = allTags.filter(t => SEMVER_CORE.test(t))
  for (const t of finalTags) {
    if (compareSemver(version, t) <= 0) {
      return { ok: false, tag: t }
    }
  }
  return { ok: true }
}

export function backmergeTitle(version, base) {
  return `release: back-merge ${version} into ${base}`
}

// Every promotion and release leaves a merge commit on the upper branch only, so
// `origin/<head>` stops being an ancestor of `origin/<base>`. Opens (or reuses) the
// PR head -> base that restores the ancestry; NOT_NEEDED when it already holds.
function ensureBackmergePr(git, gh, version, head, base) {
  const pair = [`origin/${head}`, `origin/${base}`]
  if (runGit(git, ['merge-base', '--is-ancestor', ...pair]).status === 0) {
    return { status: 'NOT_NEEDED', pair }
  }

  const listRes = runGh(gh, ['pr', 'list', '--base', base, '--head', head, '--state', 'open', '--json', 'number,url,title'])
  let openPrs = null
  try { openPrs = JSON.parse(listRes.stdout) } catch {}
  if (listRes.status !== 0 || !Array.isArray(openPrs)) {
    return { status: 'ERROR', pair, reason: listRes.stderr || 'PR_LIST_FAILED' }
  }
  if (openPrs.length > 0) {
    // Any open head -> base PR restores the same ancestry, whatever its title.
    return { status: 'OPEN', pair, url: openPrs[0].url, prNumber: openPrs[0].number, title: openPrs[0].title }
  }

  const title = backmergeTitle(version, base)
  const body = `Back-merge after ${version}: \`${head}\` carries merge commits that \`${base}\` lacks, ` +
    'so the next promotion or release is refused with `BACKMERGE_REQUIRED` until this PR merges. ' +
    'No content change is expected. Merge with a merge commit.\n'
  const tempFile = path.join(tmpdir(), `release-backmerge-${randomUUID()}.txt`)
  try {
    writeFileSync(tempFile, body)
    const createRes = runGh(gh, ['pr', 'create', '--base', base, '--head', head, '--title', title, '--body-file', tempFile])
    if (createRes.status !== 0) {
      return { status: 'ERROR', pair, reason: createRes.stderr || 'PR_CREATE_FAILED' }
    }
    return { status: 'CREATED', pair, url: createRes.stdout.trim(), title }
  } finally {
    if (existsSync(tempFile)) unlinkSync(tempFile)
  }
}

function handlePromote(canonical, version, branching, git, gh) {
  const { integrationBranch, candidateBranch, releaseBranch } = branching
  const currentBranch = runGit(git, ['branch', '--show-current']).stdout.trim()
  const statusPorcelain = runGit(git, ['status', '--porcelain']).stdout.trim()
  if (currentBranch !== integrationBranch || statusPorcelain !== '') {
    return { status: 'BLOCKED', reasons: ['CANONICAL_NOT_READY'], command: 'promote', version }
  }

  const vCheck = checkVersionGreater(git, version)
  if (!vCheck.ok) {
    return { status: 'REFUSED', reasons: ['VERSION_NOT_GREATER'], command: 'promote', version }
  }

  const fetchRes = runGit(git, ['fetch', 'origin', '--tags'])
  if (fetchRes.status !== 0) {
    return { status: 'ERROR', reasons: [fetchRes.stderr || 'FETCH_FAILED'], command: 'promote', version }
  }

  const vCheckAfterFetch = checkVersionGreater(git, version)
  if (!vCheckAfterFetch.ok) {
    return { status: 'REFUSED', reasons: ['VERSION_NOT_GREATER'], command: 'promote', version }
  }

  const localSha = getRefSha(git, `refs/heads/${integrationBranch}`) || getRefSha(git, integrationBranch)
  const originSha = getRefSha(git, `refs/remotes/origin/${integrationBranch}`) || getRefSha(git, `origin/${integrationBranch}`)
  if (!localSha || !originSha || localSha !== originSha) {
    return { status: 'BLOCKED', reasons: ['INTEGRATION_NOT_SYNCED'], command: 'promote', version }
  }

  const prodAncestry = runGit(git, ['merge-base', '--is-ancestor', `origin/${releaseBranch}`, `origin/${candidateBranch}`])
  if (prodAncestry.status !== 0) {
    return { status: 'REFUSED', reasons: ['BACKMERGE_REQUIRED'], command: 'promote', version, pair: [`origin/${releaseBranch}`, `origin/${candidateBranch}`] }
  }

  const candAncestry = runGit(git, ['merge-base', '--is-ancestor', `origin/${candidateBranch}`, `origin/${integrationBranch}`])
  if (candAncestry.status !== 0) {
    return { status: 'REFUSED', reasons: ['BACKMERGE_REQUIRED'], command: 'promote', version, pair: [`origin/${candidateBranch}`, `origin/${integrationBranch}`] }
  }

  if (!isCiGreen(gh, originSha)) {
    return { status: 'BLOCKED', reasons: ['CI_NOT_GREEN'], command: 'promote', version }
  }

  const listRes = runGh(gh, ['pr', 'list', '--base', candidateBranch, '--head', integrationBranch, '--state', 'open', '--json', 'number,url,title'])
  let openPrs = []
  try { openPrs = JSON.parse(listRes.stdout) } catch {}
  if (Array.isArray(openPrs) && openPrs.length > 0) {
    const pr = openPrs[0]
    const expectedTitle = `release: promote ${version}`
    if (pr.title === expectedTitle) {
      return { status: 'READY', reasons: [], command: 'promote', version, url: pr.url, prNumber: pr.number, title: pr.title }
    }
    return { status: 'BLOCKED', reasons: ['OPEN_PR_OTHER_VERSION'], command: 'promote', version, url: pr.url }
  }

  const notes = getNotes(git, `origin/${candidateBranch}`, `origin/${integrationBranch}`)
  const tempFile = path.join(tmpdir(), `release-notes-${randomUUID()}.txt`)
  try {
    writeFileSync(tempFile, notes ? notes + '\n' : '')
    const createRes = runGh(gh, ['pr', 'create', '--base', candidateBranch, '--head', integrationBranch, '--title', `release: promote ${version}`, '--body-file', tempFile])
    if (createRes.status !== 0) {
      return { status: 'ERROR', reasons: [createRes.stderr || 'PR_CREATE_FAILED'], command: 'promote', version }
    }
    const url = createRes.stdout.trim()
    return { status: 'APPLIED', reasons: [], command: 'promote', version, url }
  } finally {
    if (existsSync(tempFile)) unlinkSync(tempFile)
  }
}

function handleTagRc(canonical, version, branching, git, gh) {
  const { integrationBranch, candidateBranch } = branching
  const fetchRes = runGit(git, ['fetch', 'origin', '--tags'])
  if (fetchRes.status !== 0) {
    return { status: 'ERROR', reasons: [fetchRes.stderr || 'FETCH_FAILED'], command: 'tag-rc', version }
  }

  const listRes = runGh(gh, ['pr', 'list', '--base', candidateBranch, '--head', integrationBranch, '--state', 'merged', '--json', 'number,title,mergeCommit', '--limit', '20'])
  let mergedPrs = []
  try { mergedPrs = JSON.parse(listRes.stdout) } catch {}
  const targetTitle = `release: promote ${version}`
  const pr = Array.isArray(mergedPrs) ? mergedPrs.find(p => p.title === targetTitle) : null
  if (!pr) {
    return { status: 'REFUSED', reasons: ['PROMOTION_NOT_MERGED'], command: 'tag-rc', version }
  }

  const mergeCommit = typeof pr.mergeCommit === 'string' ? pr.mergeCommit : (pr.mergeCommit?.oid || pr.mergeCommit?.sha || '')
  const originCandHead = getRefSha(git, `refs/remotes/origin/${candidateBranch}`) || getRefSha(git, `origin/${candidateBranch}`)
  if (!mergeCommit || mergeCommit !== originCandHead) {
    return { status: 'REFUSED', reasons: ['CANDIDATE_MOVED'], command: 'tag-rc', version, mergeCommit, candidateHead: originCandHead }
  }

  const pointsAt = runGit(git, ['tag', '--points-at', mergeCommit]).stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  const rcRegex = new RegExp(`^${escapeRegex(version)}-rc\\.([1-9]\\d*)$`)
  const existingTag = pointsAt.find(t => rcRegex.test(t))
  if (existingTag) {
    return { status: 'READY', reasons: [], command: 'tag-rc', version, tag: existingTag, commit: mergeCommit }
  }

  const allTags = runGit(git, ['tag', '-l']).stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  let maxRc = 0
  for (const t of allTags) {
    const match = rcRegex.exec(t)
    if (match) {
      const num = Number(match[1])
      if (num > maxRc) maxRc = num
    }
  }

  const nextTag = `${version}-rc.${maxRc + 1}`
  const tagRes = runGit(git, ['tag', '-a', nextTag, mergeCommit, '-m', nextTag])
  if (tagRes.status !== 0) {
    return { status: 'ERROR', reasons: [tagRes.stderr || 'TAG_FAILED'], command: 'tag-rc', version }
  }

  const pushRes = runGit(git, ['push', 'origin', `refs/tags/${nextTag}`])
  if (pushRes.status !== 0) {
    return { status: 'ERROR', reasons: [pushRes.stderr || 'PUSH_FAILED'], command: 'tag-rc', version }
  }

  return { status: 'APPLIED', reasons: [], command: 'tag-rc', version, tag: nextTag, commit: mergeCommit }
}

function handleRelease(canonical, version, branching, git, gh) {
  const { candidateBranch, releaseBranch } = branching
  const fetchRes = runGit(git, ['fetch', 'origin', '--tags'])
  if (fetchRes.status !== 0) {
    return { status: 'ERROR', reasons: [fetchRes.stderr || 'FETCH_FAILED'], command: 'release', version }
  }

  const originCandHead = getRefSha(git, `refs/remotes/origin/${candidateBranch}`) || getRefSha(git, `origin/${candidateBranch}`)
  const pointsAt = runGit(git, ['tag', '--points-at', originCandHead]).stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  const rcRegex = new RegExp(`^${escapeRegex(version)}-rc\\.[1-9]\\d*$`)
  if (!pointsAt.some(t => rcRegex.test(t))) {
    return { status: 'REFUSED', reasons: ['RC_TAG_MISSING'], command: 'release', version }
  }

  const allTags = runGit(git, ['tag', '-l', version]).stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  if (allTags.includes(version)) {
    return { status: 'REFUSED', reasons: ['VERSION_EXISTS'], command: 'release', version }
  }

  const prodAncestry = runGit(git, ['merge-base', '--is-ancestor', `origin/${releaseBranch}`, `origin/${candidateBranch}`])
  if (prodAncestry.status !== 0) {
    return { status: 'REFUSED', reasons: ['BACKMERGE_REQUIRED'], command: 'release', version, pair: [`origin/${releaseBranch}`, `origin/${candidateBranch}`] }
  }

  if (!isCiGreen(gh, originCandHead)) {
    return { status: 'BLOCKED', reasons: ['CI_NOT_GREEN'], command: 'release', version }
  }

  const listRes = runGh(gh, ['pr', 'list', '--base', releaseBranch, '--head', candidateBranch, '--state', 'open', '--json', 'number,url,title'])
  let openPrs = []
  try { openPrs = JSON.parse(listRes.stdout) } catch {}
  if (Array.isArray(openPrs) && openPrs.length > 0) {
    const pr = openPrs[0]
    const expectedTitle = `release: ${version}`
    if (pr.title === expectedTitle) {
      return { status: 'READY', reasons: [], command: 'release', version, url: pr.url, prNumber: pr.number, title: pr.title }
    }
    return { status: 'BLOCKED', reasons: ['OPEN_PR_OTHER_VERSION'], command: 'release', version, url: pr.url }
  }

  const notes = getNotes(git, `origin/${releaseBranch}`, `origin/${candidateBranch}`)
  const tempFile = path.join(tmpdir(), `release-notes-${randomUUID()}.txt`)
  try {
    writeFileSync(tempFile, notes ? notes + '\n' : '')
    const createRes = runGh(gh, ['pr', 'create', '--base', releaseBranch, '--head', candidateBranch, '--title', `release: ${version}`, '--body-file', tempFile])
    if (createRes.status !== 0) {
      return { status: 'ERROR', reasons: [createRes.stderr || 'PR_CREATE_FAILED'], command: 'release', version }
    }
    const url = createRes.stdout.trim()
    return { status: 'APPLIED', reasons: [], command: 'release', version, url }
  } finally {
    if (existsSync(tempFile)) unlinkSync(tempFile)
  }
}

// After the GitHub Release exists (new or already published), open the first
// back-merge PR release -> candidate. A failure here keeps the tag and is retried
// by rerunning `publish`, which is idempotent.
function handlePublish(canonical, version, branching, git, gh) {
  const result = publishRelease(version, branching, git, gh)
  if (result.status !== 'APPLIED' && result.status !== 'READY') return result
  const backmerge = ensureBackmergePr(git, gh, version, branching.releaseBranch, branching.candidateBranch)
  if (backmerge.status === 'ERROR') {
    return { ...result, status: 'ERROR', reasons: ['BACKMERGE_PR_FAILED'], backmerge }
  }
  return { ...result, backmerge }
}

// Walks the back-merges in order: release -> candidate first, then candidate ->
// integration once the first one has merged. Also used after a hotfix release.
// The version needs its final tag, or a candidate tag: a fix of vX.Y.Z-rc.N goes through develop,
// and the next promotion needs the merge commit of the first one there.
function handleBackmerge(canonical, version, branching, git, gh) {
  const { integrationBranch, candidateBranch, releaseBranch } = branching
  const fetchRes = runGit(git, ['fetch', 'origin', '--tags'])
  if (fetchRes.status !== 0) {
    return { status: 'ERROR', reasons: [fetchRes.stderr || 'FETCH_FAILED'], command: 'backmerge', version }
  }
  const rcRegex = new RegExp(`^${escapeRegex(version)}-rc\\.[1-9]\\d*$`)
  const tags = runGit(git, ['tag', '-l', `${version}*`]).stdout.split(/\r?\n/).map(s => s.trim())
  if (!tags.some(tag => tag === version || rcRegex.test(tag))) {
    return { status: 'REFUSED', reasons: ['VERSION_NOT_RELEASED'], command: 'backmerge', version }
  }

  const stages = [
    ['release-into-candidate', releaseBranch, candidateBranch],
    ['candidate-into-integration', candidateBranch, integrationBranch]
  ]
  for (const [stage, head, base] of stages) {
    const backmerge = ensureBackmergePr(git, gh, version, head, base)
    if (backmerge.status === 'NOT_NEEDED') continue
    if (backmerge.status === 'ERROR') {
      return { status: 'ERROR', reasons: ['BACKMERGE_PR_FAILED'], command: 'backmerge', version, stage, backmerge }
    }
    const status = backmerge.status === 'CREATED' ? 'APPLIED' : 'READY'
    return { status, reasons: [], command: 'backmerge', version, stage, backmerge }
  }
  return { status: 'READY', reasons: [], command: 'backmerge', version, stage: 'complete' }
}

function publishRelease(version, branching, git, gh) {
  const { candidateBranch, releaseBranch } = branching
  const fetchRes = runGit(git, ['fetch', 'origin', '--tags'])
  if (fetchRes.status !== 0) {
    return { status: 'ERROR', reasons: [fetchRes.stderr || 'FETCH_FAILED'], command: 'publish', version }
  }

  const listRes = runGh(gh, ['pr', 'list', '--base', releaseBranch, '--head', candidateBranch, '--state', 'merged', '--json', 'number,title,mergeCommit', '--limit', '20'])
  let mergedPrs = []
  try { mergedPrs = JSON.parse(listRes.stdout) } catch {}
  const targetTitle = `release: ${version}`
  const pr = Array.isArray(mergedPrs) ? mergedPrs.find(p => p.title === targetTitle) : null
  if (!pr) {
    return { status: 'REFUSED', reasons: ['RELEASE_NOT_MERGED'], command: 'publish', version }
  }

  const mergeCommit = typeof pr.mergeCommit === 'string' ? pr.mergeCommit : (pr.mergeCommit?.oid || pr.mergeCommit?.sha || '')
  const originRelHead = getRefSha(git, `refs/remotes/origin/${releaseBranch}`) || getRefSha(git, `origin/${releaseBranch}`)
  if (!mergeCommit || mergeCommit !== originRelHead) {
    return { status: 'REFUSED', reasons: ['RELEASE_MOVED'], command: 'publish', version, mergeCommit, releaseHead: originRelHead }
  }

  const tagVerify = runGit(git, ['rev-parse', '-q', '--verify', `refs/tags/${version}`])
  if (tagVerify.status === 0) {
    const tagCommit = runGit(git, ['rev-parse', `refs/tags/${version}^{commit}`]).stdout.trim()
    if (tagCommit === mergeCommit) {
      return { status: 'READY', reasons: [], command: 'publish', version, tag: version, commit: mergeCommit }
    } else {
      return { status: 'REFUSED', reasons: ['VERSION_EXISTS'], command: 'publish', version }
    }
  }

  let notes = ''
  const hasP1 = runGit(git, ['rev-parse', '--quiet', '--verify', `${mergeCommit}^1`]).status === 0
  const hasP2 = runGit(git, ['rev-parse', '--quiet', '--verify', `${mergeCommit}^2`]).status === 0
  if (hasP1 && hasP2) {
    notes = getNotes(git, `${mergeCommit}^1`, `${mergeCommit}^2`)
  } else if (hasP1) {
    notes = getNotes(git, `${mergeCommit}^1`, mergeCommit)
  } else {
    notes = runGit(git, ['log', '-1', '--format=%s', mergeCommit]).stdout.trim()
  }

  const tempFile = path.join(tmpdir(), `release-notes-${randomUUID()}.txt`)
  try {
    writeFileSync(tempFile, notes ? notes + '\n' : '')
    const relRes = runGh(gh, ['release', 'create', version, '--target', mergeCommit, '--title', version, '--notes-file', tempFile])
    if (relRes.status !== 0) {
      return { status: 'ERROR', reasons: [relRes.stderr || 'RELEASE_CREATE_FAILED'], command: 'publish', version }
    }
    runGit(git, ['fetch', 'origin', '--tags'])
    return { status: 'APPLIED', reasons: [], command: 'publish', version, tag: version, commit: mergeCommit }
  } finally {
    if (existsSync(tempFile)) unlinkSync(tempFile)
  }
}

export function runRelease(command, version, options = {}, ctx = {}) {
  const canonicalInput = options.canonical ?? options['--canonical']
  if (typeof canonicalInput !== 'string' || !canonicalInput) {
    return { status: 'INVALID', reasons: ['RELEASE_USAGE'], command, version }
  }
  const canonical = path.resolve(canonicalInput)
  if (!path.isAbsolute(canonical) || !existsSync(canonical)) {
    return { status: 'INVALID', reasons: ['RELEASE_USAGE'], command, version }
  }

  if (typeof command !== 'string' || !VALID_COMMANDS.has(command)) {
    return { status: 'INVALID', reasons: ['RELEASE_USAGE'], command, version }
  }

  if (typeof version !== 'string' || !SEMVER_CORE.test(version)) {
    return { status: 'INVALID', reasons: ['VERSION_INVALID'], command, version }
  }

  let branching
  try {
    branching = loadBranching(canonical)
  } catch (err) {
    return { status: 'ERROR', reasons: ['BRANCHING_INVALID'], command, version }
  }

  const git = ctx.git ?? ((args, opts = {}) => spawnSync('git', args, { cwd: canonical, encoding: 'utf8', windowsHide: true, ...opts }))
  const gh = ctx.gh ?? ((args, opts = {}) => spawnSync('gh', args, { cwd: canonical, encoding: 'utf8', windowsHide: true, ...opts }))

  try {
    switch (command) {
      case 'promote':
        return handlePromote(canonical, version, branching, git, gh)
      case 'tag-rc':
        return handleTagRc(canonical, version, branching, git, gh)
      case 'release':
        return handleRelease(canonical, version, branching, git, gh)
      case 'publish':
        return handlePublish(canonical, version, branching, git, gh)
      case 'backmerge':
        return handleBackmerge(canonical, version, branching, git, gh)
    }
  } catch (error) {
    return { status: 'ERROR', reasons: [error.message], command, version }
  }
}

function main(argv) {
  const [command, version, ...tail] = argv
  const options = {}
  for (let i = 0; i < tail.length; i += 2) {
    if (tail[i] === '--canonical' && tail[i + 1]) {
      options.canonical = tail[i + 1]
    } else {
      return { status: 'INVALID', reasons: ['RELEASE_USAGE'], command, version }
    }
  }
  if (!options.canonical || !command || !version) {
    return { status: 'INVALID', reasons: ['RELEASE_USAGE'], command, version }
  }
  return runRelease(command, version, options)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let result
  try {
    result = main(process.argv.slice(2))
  } catch (error) {
    result = { status: 'ERROR', reasons: [error.message] }
  }
  process.stdout.write(JSON.stringify(result) + '\n')
  process.exitCode = { APPLIED: 0, READY: 0, ALLOWED: 0, STALE: 2, BLOCKED: 3, REFUSED: 3, CONFLICT: 3, INVALID: 4, ERROR: 5 }[result.status] ?? 5
}

import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Night chain anchor refresh (design: .agents/docs/v4-night-chain-design.md §6, C4b). After a Story is merged into the chain
// the driver refreshes every feature-map anchor whose file changed, in one commit on the chain, replacing the separate
// anchor pull request of earlier Stories. Only `anchor_blobs` values are rewritten, in place, so a map keeps its layout.
// A missing file is never dropped or invented: it stays stale and is reported, as `check-feature-map.mjs` reports it.

export const FEATURES_DIRECTORY = '.agents/features'
const SHA = /^[0-9a-fA-F]{40}$/

function git(root, args) {
  const result = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 16 * 1024 * 1024 })
  return { status: result.status ?? 1, stdout: (result.stdout ?? '').trim(), stderr: (result.stderr ?? '').trim() }
}

function safeAnchor(anchor) {
  return typeof anchor === 'string' && anchor.trim() && !/[\u0000-\u001f]/.test(anchor) && !anchor.includes('\\') && !path.isAbsolute(anchor) &&
    !path.win32.isAbsolute(anchor) && !/^[A-Za-z]:/.test(anchor) && !anchor.split('/').includes('..')
}

/** Current blob id of a working-tree file, the way `check-feature-map.mjs` hashes it; null when it is not a file. */
export function currentBlob(root, anchor) {
  const file = path.join(root, anchor)
  if (!existsSync(file) || !statSync(file).isFile()) return null
  const result = git(root, ['hash-object', '--', file])
  return result.status === 0 && SHA.test(result.stdout) ? result.stdout.toLowerCase() : null
}

/** Feature-map files (repo-relative, sorted) under `.agents/features`. */
export function featureMaps(root) {
  const directory = path.join(root, FEATURES_DIRECTORY)
  return existsSync(directory) ? readdirSync(directory).filter(name => name.endsWith('.json')).sort().map(name => `${FEATURES_DIRECTORY}/${name}`) : []
}

/**
 * Rewrites the stale `anchor_blobs` values of every feature map under `root` (no commit). Returns the maps and anchors
 * that changed, and the anchors that stay stale because their file is missing or the map is not refreshable.
 */
export function refreshAnchors(root) {
  const changed = [], missing = [], skipped = []
  for (const relative of featureMaps(root)) {
    const file = path.join(root, relative)
    let text, map
    try { text = readFileSync(file, 'utf8'); map = JSON.parse(text) } catch { skipped.push(relative); continue }
    const anchors = map?.anchor_blobs
    if (anchors === null || typeof anchors !== 'object' || Array.isArray(anchors)) { skipped.push(relative); continue }
    let next = text, touched = false
    for (const [anchor, expected] of Object.entries(anchors)) {
      if (!safeAnchor(anchor) || !SHA.test(expected)) { skipped.push(`${relative}:${anchor}`); continue }
      const blob = currentBlob(root, anchor)
      if (blob === null) { missing.push(`${relative}:${anchor}`); continue }
      if (blob === expected.toLowerCase()) continue
      const pattern = new RegExp(`("${JSON.stringify(anchor).slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s*:\\s*")${expected}(")`)
      if (!pattern.test(next)) { skipped.push(`${relative}:${anchor}`); continue }
      next = next.replace(pattern, `$1${blob}$2`)
      changed.push(`${relative}:${anchor}`)
      touched = true
    }
    if (touched) writeFileSync(file, next)
  }
  return { changed, missing, skipped }
}

// ---------- anchoring the new paths of a Plan (token lever 3) ----------
// A Plan may list a path its slice creates later. Until a feature map covers it the Story cannot start (RECIPE_COVERAGE_MISSING),
// and the pilot's Lead appended every such path by hand. The empty blob is the anchor of a file that does not exist yet.

export const EMPTY_BLOB = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391'
const CONTROL_PREFIXES = ['.agents/', '.claude/', '_bmad-output/', '.github/']

function planSlices(plan) { return Array.isArray(plan?.slices) ? plan.slices : [] }
const slicePaths = slice => (Array.isArray(slice?.scope?.paths) ? slice.scope.paths : []).filter(item => typeof item === 'string')

function directoryOf(file) { return file.split('/').slice(0, -1) }
function commonDirectoryDepth(a, b) {
  const left = directoryOf(a), right = directoryOf(b)
  let depth = 0
  while (depth < left.length && depth < right.length && left[depth] === right[depth]) depth++
  return depth
}

// Feature maps the enabled recipes point at (the ones `coveredPaths` counts); every map when there is no readable registry.
function recipeMaps(root) {
  const all = featureMaps(root)
  try {
    const registry = JSON.parse(readFileSync(path.join(root, '.agents/verification/registry.json'), 'utf8'))
    const used = new Set()
    for (const entry of registry.recipes ?? []) {
      if (entry?.enabled === false) continue
      used.add(String(JSON.parse(readFileSync(path.join(root, entry.path), 'utf8')).featureMap).replaceAll('\\', '/'))
    }
    return all.filter(item => used.has(item))
  } catch { return all }
}

function loadMap(root, relative) {
  const file = path.join(root, relative)
  let text, map
  try { text = readFileSync(file, 'utf8'); map = JSON.parse(text) } catch { return null }
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const normalized = text.replace(/\r\n/g, '\n')
  const editable = map?.schema_version === 2 && Array.isArray(map.covered_paths) && map.anchor_blobs && typeof map.anchor_blobs === 'object' &&
    !Array.isArray(map.anchor_blobs) && `${JSON.stringify(map, null, 2)}\n` === normalized
  const covered = new Set(map?.schema_version === 2 ? map.covered_paths ?? [] : Object.keys(map?.anchor_blobs ?? {}))
  return { relative, file, map, eol, editable, covered }
}

/**
 * Appends each uncovered Plan path to the feature map that already covers its sibling scope paths and anchors it (the file's blob
 * when it exists, else EMPTY_BLOB). No commit. `uncovered` is what `uncoveredSlicePaths` returns (`<slice>:<path>`) or bare paths.
 * Choice: most sibling paths of the slice(s) listing the path already covered; tie or none: the longest shared directory with any
 * covered path; still tied or no shared directory: unresolved. Control-plane paths and unsafe paths are never anchored.
 */
export function anchorPlanPaths(root, plan, uncovered) {
  const anchored = [], unresolved = []
  const maps = recipeMaps(root).map(item => loadMap(root, item)).filter(Boolean)
  const wanted = [...new Set((uncovered ?? []).map(item => { const text = String(item); const slice = planSlices(plan).find(candidate => text.startsWith(`${candidate?.id}:`)); return slice ? text.slice(String(slice.id).length + 1) : text }))]
  const touched = new Set()
  for (const wantedPath of wanted) {
    if (!safeAnchor(wantedPath) || wantedPath.startsWith('/') || wantedPath.split('/').includes('.') || wantedPath.endsWith('/')) { unresolved.push({ path: wantedPath, reason: 'UNSAFE_PATH' }); continue }
    if (CONTROL_PREFIXES.some(prefix => wantedPath.startsWith(prefix))) { unresolved.push({ path: wantedPath, reason: 'CONTROL_PLANE_PATH' }); continue }
    if (maps.some(item => item.covered.has(wantedPath))) continue
    const siblings = new Set(planSlices(plan).filter(slice => slicePaths(slice).includes(wantedPath)).flatMap(slicePaths).filter(item => item !== wantedPath))
    const scored = maps.map(item => ({ item, score: [...siblings].filter(sibling => item.covered.has(sibling)).length }))
    let pool = scored.filter(entry => entry.score === Math.max(...scored.map(other => other.score), 0))
    let chosen = pool.length === 1 && pool[0].score > 0 ? pool[0].item : null
    if (!chosen) {
      const depths = pool.map(entry => ({ item: entry.item, depth: Math.max(0, ...[...entry.item.covered].map(other => commonDirectoryDepth(wantedPath, other))) }))
      const best = Math.max(0, ...depths.map(entry => entry.depth))
      const top = depths.filter(entry => entry.depth === best)
      if (best > 0 && top.length === 1) chosen = top[0].item
    }
    if (!chosen) { unresolved.push({ path: wantedPath, reason: 'NO_UNIQUE_FEATURE_MAP' }); continue }
    if (!chosen.editable) { unresolved.push({ path: wantedPath, reason: `MAP_NOT_EDITABLE:${chosen.relative}` }); continue }
    const blob = currentBlob(root, wantedPath) ?? EMPTY_BLOB
    chosen.map.covered_paths.push(wantedPath)
    chosen.map.anchor_blobs[wantedPath] = blob
    chosen.covered.add(wantedPath)
    touched.add(chosen)
    anchored.push({ path: wantedPath, map: chosen.relative, blob })
  }
  for (const item of touched) writeFileSync(item.file, `${JSON.stringify(item.map, null, 2)}\n`.replace(/\n/g, item.eol))
  return { anchored, unresolved }
}

/** Commits only the maps `anchorPlanPaths` changed, as `chore(chain): anchor Story <id> new Plan paths`. Returns the commit or the failure. */
export function commitPlanPathAnchors(chainRoot, storyId, anchored) {
  const files = [...new Set(anchored.map(item => item.map))]
  const body = anchored.map(item => `${item.path} -> ${item.map}`).join('\n')
  const added = git(chainRoot, ['add', '--', ...files])
  const committed = added.status === 0 ? git(chainRoot, ['commit', '-q', '-m', `chore(chain): anchor Story ${storyId} new Plan paths`, '-m', body, '--', ...files]) : added
  if (committed.status !== 0) {
    git(chainRoot, ['reset', '-q', 'HEAD', '--', ...files]); git(chainRoot, ['checkout', '--', ...files])
    return { status: 'ERROR', reasons: ['PLAN_PATH_ANCHOR_COMMIT_FAILED'], detail: committed.stderr.split(/\r?\n/)[0] }
  }
  return { status: 'COMMITTED', commit: git(chainRoot, ['rev-parse', 'HEAD']).stdout }
}

/** Puts the maps back to the committed text after a partly unresolved anchoring. */
export function revertMaps(chainRoot, files) {
  if (files.length) git(chainRoot, ['checkout', '--', ...files])
}

/**
 * Refreshes the anchors at the chain HEAD and commits `chore(chain): refresh anchors after <id>` only when something
 * changed. A dirty worktree is refused, so the commit holds only feature maps.
 * `staleAfter` lists what `check-feature-map.mjs` would still report.
 */
export function refreshChainAnchors(chainRoot, storyId) {
  try {
    if (git(chainRoot, ['status', '--porcelain', '--untracked-files=all']).stdout) return { status: 'BLOCKED', reasons: ['CHAIN_WORKTREE_DIRTY'] }
    const refreshed = refreshAnchors(chainRoot)
    const files = [...new Set(refreshed.changed.map(item => item.slice(0, item.indexOf(':'))))]
    const staleAfter = refreshed.missing
    if (!files.length) return { status: 'NONE', reasons: [], changed: [], staleAfter, skipped: refreshed.skipped }
    const added = git(chainRoot, ['add', '--', ...files])
    const message = `chore(chain): refresh anchors after ${storyId}`
    const committed = added.status === 0 ? git(chainRoot, ['commit', '-q', '-m', message, '--', ...files]) : added
    if (committed.status !== 0) {
      git(chainRoot, ['reset', '-q', 'HEAD', '--', ...files]); git(chainRoot, ['checkout', '--', ...files])
      return { status: 'ERROR', reasons: ['ANCHOR_COMMIT_FAILED'], detail: committed.stderr.split(/\r?\n/)[0] }
    }
    return { status: 'COMMITTED', reasons: [], commit: git(chainRoot, ['rev-parse', 'HEAD']).stdout, changed: refreshed.changed, staleAfter, skipped: refreshed.skipped }
  } catch (error) { return { status: 'ERROR', reasons: [error.message] } }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, storyId, ...rest] = process.argv.slice(2)
  let result
  if (command === 'refresh' && /^\d+\.\d+$/.test(storyId ?? '') && !rest.length) {
    result = refreshChainAnchors(path.resolve(git(process.cwd(), ['rev-parse', '--show-toplevel']).stdout), storyId)
  } else result = { status: 'INVALID', reasons: ['USAGE: v4-chain-anchors refresh <epic.story>'] }
  process.stdout.write(`${JSON.stringify(result)}\n`)
  process.exitCode = ['COMMITTED', 'NONE'].includes(result.status) ? 0 : 1
}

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

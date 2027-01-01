import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

// Shared by the verifier (derived coverage, loosening P5a) and the night-chain anchoring (`v4-chain-anchors.mjs`): which feature
// maps the enabled recipes use, and which of them is nearest to a path by directory.

export const FEATURES_DIRECTORY = '.agents/features'

/** Feature-map files (repo-relative, sorted) under `.agents/features`. */
export function featureMaps(root) {
  const directory = path.join(root, FEATURES_DIRECTORY)
  return existsSync(directory) ? readdirSync(directory).filter(name => name.endsWith('.json')).sort().map(name => `${FEATURES_DIRECTORY}/${name}`) : []
}

function directoryOf(file) { return file.split('/').slice(0, -1) }

export function commonDirectoryDepth(a, b) {
  const left = directoryOf(a), right = directoryOf(b)
  let depth = 0
  while (depth < left.length && depth < right.length && left[depth] === right[depth]) depth++
  return depth
}

// Feature maps the enabled recipes point at (the ones `coveredPaths` counts); every map when there is no readable registry.
export function recipeMaps(root) {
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

/**
 * Nearest candidate by directory: the one whose covered paths share the longest directory prefix with `file`. `candidates` is
 * `[{ id, covered: Iterable<string> }]`. Returns the id, or null when no directory is shared or two candidates tie.
 */
export function nearestByDirectory(file, candidates) {
  const depths = candidates.map(item => ({ id: item.id, depth: Math.max(0, ...[...item.covered].map(other => commonDirectoryDepth(file, other))) }))
  const best = Math.max(0, ...depths.map(item => item.depth))
  const top = depths.filter(item => item.depth === best)
  return best > 0 && top.length === 1 ? top[0].id : null
}

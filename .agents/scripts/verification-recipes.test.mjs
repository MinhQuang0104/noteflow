import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const TEST_FILE = /\.(spec|test)\.[cm]?[jt]sx?$|Test\.php$/

const readJson = (relative) => JSON.parse(readFileSync(path.join(repoRoot, relative), 'utf8'))

// A recipe check that names only test files that do not exist yet can never pass
// (vitest exits 1 with "No test files found"), so any slice whose changed paths
// select that recipe fails verification for a reason unrelated to the slice.
// A Story that creates a recipe's first spec adds the check back with it.
test('every registered recipe check that names test files names at least one existing file', () => {
  const registry = readJson('.agents/verification/registry.json')
  const unrunnable = []
  for (const entry of registry.recipes) {
    const recipe = readJson(entry.path)
    for (const check of recipe.checks ?? []) {
      const files = (check.argv ?? []).filter((arg) => TEST_FILE.test(arg))
      if (files.length === 0) continue
      const cwd = check.cwd ?? recipe.cwd ?? '.'
      if (!files.some((file) => existsSync(path.join(repoRoot, cwd, file)))) {
        unrunnable.push(`${recipe.featureId}:${check.id} -> ${files.join(', ')}`)
      }
    }
  }
  assert.deepEqual(unrunnable, [])
})

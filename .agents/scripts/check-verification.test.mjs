import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { verifyChangedPaths } from './check-verification.mjs'

const PASS_COMMAND = ['node', '-e', 'process.stdout.write("PASS\\n")']
const VALID_MAP_COMMAND = ['node', '-e', 'process.stdout.write("VALID\\n")']
const FAIL_COMMAND = ['node', '-e', 'process.exit(7)']

function writeJson(root, relative, value) {
  const file = path.join(root, relative)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

function createRegistryFixture({ failure = false, environmentUnavailable = false, invalidRegistry = false } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'v4-verification-'))
  const checkCommand = environmentUnavailable
    ? ['node', '-e', 'process.stderr.write("ERR_MODULE_NOT_FOUND\\n"); process.exit(1)']
    : failure ? FAIL_COMMAND : PASS_COMMAND
  const makeRecipe = featureId => ({
    schema_version: 1,
    featureId,
    featureMap: `.agents/features/${featureId}.json`,
    cwd: '.',
    checks: [
      { id: 'map', cwd: '.', argv: VALID_MAP_COMMAND },
      { id: 'shared', argv: checkCommand },
    ],
  })
  const makeMap = (featureId, covered, dependency) => ({
    schema_version: 2,
    id: featureId,
    covered_paths: [covered],
    anchor_blobs: {
      [covered]: '0000000000000000000000000000000000000000',
      [dependency]: '1111111111111111111111111111111111111111',
    },
  })
  writeJson(root, '.agents/features/alpha.json', makeMap('alpha', 'src/a.ts', 'src/shared.ts'))
  writeJson(root, '.agents/features/beta.json', makeMap('beta', 'src/b.ts', 'src/shared.ts'))
  writeJson(root, '.agents/verification/alpha.json', makeRecipe('alpha'))
  writeJson(root, '.agents/verification/beta.json', makeRecipe('beta'))
  writeJson(root, '.agents/verification/registry.json', {
    schema_version: 1,
    recipes: invalidRegistry
      ? [
          { featureId: 'alpha', path: '.agents/verification/alpha.json', enabled: true },
          { featureId: 'alpha', path: '.agents/verification/missing.json', enabled: true },
        ]
      : [
          { featureId: 'alpha', path: '.agents/verification/alpha.json', enabled: true },
          { featureId: 'beta', path: '.agents/verification/beta.json', enabled: true },
        ],
  })
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

test('routes mapped-only, unmapped-only, and mixed scope without dropping changed paths', () => {
  const fixture = createRegistryFixture()
  try {
    const mapped = verifyChangedPaths(fixture.root, 'auto', ['src/a.ts'], { subject: 'fixture' })
    assert.equal(mapped.status, 'PASS')
    assert.deepEqual(mapped.changedPaths, ['src/a.ts'])
    assert.deepEqual(mapped.matchedPaths, ['src/a.ts'])
    assert.deepEqual(mapped.unmatchedPaths, [])
    assert.equal(mapped.recipes, undefined)

    const unmapped = verifyChangedPaths(fixture.root, 'auto', ['src/unknown.ts'], { subject: 'fixture' })
    assert.equal(unmapped.status, 'INCOMPLETE')
    assert.deepEqual(unmapped.changedPaths, ['src/unknown.ts'])
    assert.deepEqual(unmapped.matchedPaths, [])
    assert.deepEqual(unmapped.unmatchedPaths, ['src/unknown.ts'])
    assert.deepEqual(unmapped.escalationReasons, ['NO_APPLICABLE_RECIPE'])

    const mixed = verifyChangedPaths(fixture.root, 'auto', ['src/unknown.ts', 'src/a.ts'], { subject: 'fixture' })
    assert.equal(mixed.status, 'INCOMPLETE')
    assert.deepEqual(mixed.changedPaths, ['src/a.ts', 'src/unknown.ts'])
    assert.deepEqual(mixed.matchedPaths, ['src/a.ts'])
    assert.deepEqual(mixed.unmatchedPaths, ['src/unknown.ts'])
    assert.ok(mixed.escalationReasons.includes('UNMAPPED_CHANGED_PATH'))
    assert.equal(mixed.featureId, 'alpha')
  } finally {
    fixture.cleanup()
  }
})

// V4 loosening P3: a soft-admitted test file needs no recipe coverage; other unmapped paths still do.
test('soft-admitted changed paths are not UNMAPPED_CHANGED_PATH', () => {
  const fixture = createRegistryFixture()
  try {
    const soft = file => file === 'tests/e2e/quick-note.spec.ts'
    const admitted = verifyChangedPaths(fixture.root, 'auto', ['src/a.ts', 'tests/e2e/quick-note.spec.ts'], { subject: 'fixture', soft })
    assert.equal(admitted.status, 'PASS')
    assert.deepEqual(admitted.changedPaths, ['src/a.ts', 'tests/e2e/quick-note.spec.ts'])
    assert.deepEqual(admitted.unmatchedPaths, [])
    assert.equal(admitted.escalationReasons.includes('UNMAPPED_CHANGED_PATH'), false)

    const other = verifyChangedPaths(fixture.root, 'auto', ['src/a.ts', 'src/unknown.ts'], { subject: 'fixture', soft })
    assert.deepEqual(other.unmatchedPaths, ['src/unknown.ts'])
    assert.ok(other.escalationReasons.includes('UNMAPPED_CHANGED_PATH'))

    const without = verifyChangedPaths(fixture.root, 'auto', ['src/a.ts', 'tests/e2e/quick-note.spec.ts'], { subject: 'fixture' })
    assert.ok(without.escalationReasons.includes('UNMAPPED_CHANGED_PATH'))
  } finally {
    fixture.cleanup()
  }
})

// An in-scope e2e spec that no recipe covers uniquely is a test file, not an unmapped path; a flagged slice stays strict.
test('in-scope test spec is not UNMAPPED_CHANGED_PATH unless the slice is flagged', () => {
  const fixture = createRegistryFixture()
  try {
    const spec = 'tests/e2e/note-conflict.spec.ts'
    const paths = ['src/a.ts', spec]
    const base = { subject: 'fixture', soft: () => false, sliceScope: ['src/a.ts', spec] }
    const open = verifyChangedPaths(fixture.root, 'auto', paths, { ...base, sliceFlags: [] })
    assert.equal(open.status, 'PASS')
    assert.deepEqual(open.unmatchedPaths, [])
    const flagged = verifyChangedPaths(fixture.root, 'auto', paths, { ...base, sliceFlags: ['SECURITY_AUTH'] })
    assert.deepEqual(flagged.unmatchedPaths, [spec])
    assert.ok(flagged.escalationReasons.includes('UNMAPPED_CHANGED_PATH'))
    const outside = verifyChangedPaths(fixture.root, 'auto', ['src/a.ts', 'src/unknown.ts'], { ...base, sliceFlags: [] })
    assert.deepEqual(outside.unmatchedPaths, ['src/unknown.ts'])
  } finally {
    fixture.cleanup()
  }
})

test('aggregates multiple recipes, preserves raw recipe output, and deduplicates shared checks', () => {
  const fixture = createRegistryFixture()
  try {
    const aggregate = verifyChangedPaths(fixture.root, 'auto', ['src/a.ts', 'src/b.ts'], { subject: 'fixture' })
    assert.equal(aggregate.schema_version, 2)
    assert.equal(aggregate.status, 'PASS')
    assert.equal(aggregate.complete, true)
    assert.deepEqual(aggregate.matchedPaths, ['src/a.ts', 'src/b.ts'])
    assert.deepEqual(aggregate.unmatchedPaths, [])
    assert.equal(aggregate.recipes.length, 2)
    assert.equal(aggregate.recipes[0].checks.length, 2)
    assert.equal(aggregate.recipes[1].checks.length, 2)
    assert.equal(aggregate.checks.length, 2)
    assert.equal(aggregate.recipes[0].checks[1].evidence_ref, aggregate.recipes[1].checks[1].evidence_ref)
    assert.equal(aggregate.checks[1].status, 'PASS')
  } finally {
    fixture.cleanup()
  }
})

test('dependency-only changes trigger affected recipes but never count as covered', () => {
  const fixture = createRegistryFixture()
  try {
    const result = verifyChangedPaths(fixture.root, 'auto', ['src/shared.ts'], { subject: 'fixture' })
    assert.equal(result.schema_version, 2)
    assert.equal(result.status, 'INCOMPLETE')
    assert.deepEqual(result.matchedPaths, ['src/shared.ts'])
    assert.deepEqual(result.unmatchedPaths, ['src/shared.ts'])
    assert.deepEqual(result.recipes.map(recipe => recipe.dependencyOnlyPaths), [['src/shared.ts'], ['src/shared.ts']])
    assert.ok(result.escalationReasons.includes('UNMAPPED_CHANGED_PATH'))
  } finally {
    fixture.cleanup()
  }
})

test('invalid registry and execution failures remain errors or failures', () => {
  const invalid = createRegistryFixture({ invalidRegistry: true })
  const failing = createRegistryFixture({ failure: true })
  const unavailable = createRegistryFixture({ environmentUnavailable: true })
  try {
    const invalidResult = verifyChangedPaths(invalid.root, 'auto', ['src/a.ts'], { subject: 'fixture' })
    assert.equal(invalidResult.status, 'ERROR')
    assert.ok(invalidResult.escalationReasons.includes('INVALID_REGISTRY'))

    const failed = verifyChangedPaths(failing.root, 'alpha', ['src/a.ts'], { subject: 'fixture' })
    assert.equal(failed.status, 'FAIL')
    assert.equal(failed.complete, true)
    assert.equal(failed.checks.find(check => check.id === 'shared').status, 'FAIL')
    assert.equal(failed.status === 'PASS', false)

    const unavailableResult = verifyChangedPaths(unavailable.root, 'alpha', ['src/a.ts'], { subject: 'fixture' })
    assert.equal(unavailableResult.status, 'ERROR')
    assert.ok(unavailableResult.escalationReasons.includes('CHECK_ENVIRONMENT_UNAVAILABLE'))
  } finally {
    invalid.cleanup()
    failing.cleanup()
    unavailable.cleanup()
  }
})

test('legacy challenge-list selection remains available through the registry contract', () => {
  const fixture = createRegistryFixture()
  try {
    const registry = JSON.parse(readFileSync(path.join(fixture.root, '.agents/verification/registry.json'), 'utf8'))
    registry.recipes.push({ featureId: 'legacy', path: '.agents/verification/alpha.json', enabled: false })
    writeJson(fixture.root, '.agents/verification/registry.json', registry)
    const result = verifyChangedPaths(fixture.root, 'alpha', ['src/a.ts'], { subject: 'fixture' })
    assert.equal(result.featureId, 'alpha')
    assert.equal(result.status, 'PASS')
  } finally {
    fixture.cleanup()
  }
})

test('anchors changed by an earlier attempt of the slice are expected drift, not unexplained (Story 1.7 F-17-6)', () => {
  const fixture = createRegistryFixture()
  try {
    const staleMap = ['node', '-e', 'process.stdout.write(["STALE", "MISMATCH src/a.ts", "MISMATCH src/c.ts"].join(String.fromCharCode(10))); process.exit(1)']
    writeJson(fixture.root, '.agents/features/alpha.json', {
      schema_version: 2,
      id: 'alpha',
      covered_paths: ['src/a.ts', 'src/c.ts'],
      anchor_blobs: {
        'src/a.ts': '0000000000000000000000000000000000000000',
        'src/c.ts': '2222222222222222222222222222222222222222',
      },
    })
    writeJson(fixture.root, '.agents/verification/alpha.json', {
      schema_version: 1,
      featureId: 'alpha',
      featureMap: '.agents/features/alpha.json',
      checks: [{ id: 'map', cwd: '.', argv: staleMap }, { id: 'shared', argv: PASS_COMMAND }],
    })
    const reworkOnly = verifyChangedPaths(fixture.root, 'alpha', ['src/a.ts'], { subject: 'fixture' })
    assert.deepEqual(reworkOnly.map.unexplainedDrift, ['src/c.ts'])
    assert.notEqual(reworkOnly.status, 'PASS')

    const withPrior = verifyChangedPaths(fixture.root, 'alpha', ['src/a.ts'], { subject: 'fixture', priorChangedPaths: ['src/c.ts'] })
    assert.deepEqual(withPrior.map.unexplainedDrift, [])
    assert.deepEqual(withPrior.map.expectedChangedAnchors, ['src/a.ts', 'src/c.ts'])
    assert.deepEqual(withPrior.changedPaths, ['src/a.ts'])
    assert.equal(withPrior.status, 'PASS')
  } finally {
    fixture.cleanup()
  }
})

// V4 loosening P5a: a path inside the slice scope that no map covers maps in memory to the nearest recipe; nothing is written.
test('derived coverage maps a new in-scope path to the nearest recipe and writes no file', () => {
  const fixture = createRegistryFixture()
  try {
    writeJson(fixture.root, '.agents/features/alpha.json', {
      schema_version: 2, id: 'alpha', covered_paths: ['src/alpha/a.ts'],
      anchor_blobs: { 'src/alpha/a.ts': '0000000000000000000000000000000000000000' },
    })
    writeJson(fixture.root, '.agents/features/beta.json', {
      schema_version: 2, id: 'beta', covered_paths: ['src/beta/b.ts'],
      anchor_blobs: { 'src/beta/b.ts': '1111111111111111111111111111111111111111' },
    })
    const read = name => readFileSync(path.join(fixture.root, '.agents/features', name), 'utf8')
    const before = [read('alpha.json'), read('beta.json')]
    const options = { subject: 'fixture', sliceScope: ['src/alpha/a.ts', 'src/alpha/new.ts', 'src/gamma/'] }

    const derived = verifyChangedPaths(fixture.root, 'auto', ['src/alpha/a.ts', 'src/alpha/new.ts'], options)
    assert.equal(derived.status, 'PASS')
    assert.deepEqual(derived.derived_coverage, [{ path: 'src/alpha/new.ts', recipe: 'alpha' }])
    assert.deepEqual(derived.unmatchedPaths, [])
    assert.deepEqual([read('alpha.json'), read('beta.json')], before)

    const outside = verifyChangedPaths(fixture.root, 'auto', ['src/alpha/a.ts', 'src/alpha/other.ts'], options)
    assert.deepEqual(outside.unmatchedPaths, ['src/alpha/other.ts'])
    assert.deepEqual(outside.derived_coverage, [])
    const noShared = verifyChangedPaths(fixture.root, 'auto', ['src/alpha/a.ts', 'src/gamma/x.ts'], options)
    assert.deepEqual(noShared.unmatchedPaths, ['src/gamma/x.ts'])
    const noScope = verifyChangedPaths(fixture.root, 'auto', ['src/alpha/a.ts', 'src/alpha/new.ts'], { subject: 'fixture' })
    assert.deepEqual(noScope.unmatchedPaths, ['src/alpha/new.ts'])
  } finally {
    fixture.cleanup()
  }
})

test('a missing anchor inside the current slice scope is not MISSING_ANCHOR', () => {
  const fixture = createRegistryFixture()
  try {
    const staleMap = ['node', '-e', 'process.stdout.write(["STALE", "MISSING src/a.ts", "MISSING src/c.ts"].join(String.fromCharCode(10))); process.exit(1)']
    writeJson(fixture.root, '.agents/features/alpha.json', {
      schema_version: 2, id: 'alpha', covered_paths: ['src/a.ts', 'src/c.ts'],
      anchor_blobs: { 'src/a.ts': '0000000000000000000000000000000000000000', 'src/c.ts': '2222222222222222222222222222222222222222' },
    })
    writeJson(fixture.root, '.agents/verification/alpha.json', {
      schema_version: 1, featureId: 'alpha', featureMap: '.agents/features/alpha.json',
      checks: [{ id: 'map', cwd: '.', argv: staleMap }, { id: 'shared', argv: PASS_COMMAND }],
    })
    const inScope = verifyChangedPaths(fixture.root, 'alpha', ['src/a.ts'], { subject: 'fixture', sliceScope: ['src/a.ts', 'src/c.ts'] })
    assert.equal(inScope.escalationReasons.includes('MISSING_ANCHOR'), false)
    assert.deepEqual(inScope.map.scopeMissingAnchors, ['src/a.ts', 'src/c.ts'])
    assert.equal(inScope.status, 'PASS')
    const partly = verifyChangedPaths(fixture.root, 'alpha', ['src/a.ts'], { subject: 'fixture', sliceScope: ['src/a.ts'] })
    assert.ok(partly.escalationReasons.includes('MISSING_ANCHOR'))
    const none = verifyChangedPaths(fixture.root, 'alpha', ['src/a.ts'], { subject: 'fixture' })
    assert.ok(none.escalationReasons.includes('MISSING_ANCHOR'))
  } finally {
    fixture.cleanup()
  }
})

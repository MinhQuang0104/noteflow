import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

import { createV4Fixture } from './v4-architecture-fixture.mjs'
import { createObservation, readObservationEvents, recordObservation } from './v4-observations.mjs'

function withFixture(callback) {
  const fixture = createV4Fixture({ schemaVersion: 2, state: 'pending' })
  try { return callback(fixture) } finally { fixture.cleanup() }
}

function event(fixture, overrides = {}) {
  return createObservation(fixture.root, {
    event_id: overrides.event_id ?? 'evt-1',
    event_type: overrides.event_type ?? 'diagnostic',
    source_kind: overrides.source_kind ?? 'test',
    source_id: overrides.source_id ?? 'fixture-test',
    story_id: overrides.story_id ?? fixture.storyId,
    payload: overrides.payload ?? { note: 'bounded synthetic evidence' },
    ...overrides,
  })
}

test('records one immutable event, repeats are NOOP, and conflicting payloads are rejected', () => withFixture(fixture => {
  const original = event(fixture)
  const first = recordObservation(fixture.root, original)
  const repeat = recordObservation(fixture.root, original)
  const conflict = recordObservation(fixture.root, event(fixture, { payload: { note: 'changed' } }))

  assert.equal(first.status, 'RECORDED')
  assert.equal(repeat.status, 'NOOP')
  assert.equal(conflict.status, 'CONFLICT')
  assert.equal(readObservationEvents(fixture.root).length, 1)
  assert.equal(JSON.parse(readFileSync(first.path, 'utf8')).event_id, 'evt-1')
}))

test('rejects traversal, foreign repository, secrets, and oversized payloads', () => withFixture(fixture => {
  const cases = [
    [event(fixture, { event_id: '../escape' }), 'INVALID_EVENT_ID'],
    [event(fixture, { event_id: 'foreign', repository_id: 'sha256:' + 'f'.repeat(64) }), 'REPOSITORY_ID_MISMATCH'],
    [event(fixture, { event_id: 'secret', payload: { authorization: 'Bearer hidden' } }), 'SECRET_FIELD'],
    [event(fixture, { event_id: 'oversized', payload: { text: 'x'.repeat(64 * 1024) } }), 'EVENT_TOO_LARGE'],
  ]
  for (const [candidate, reason] of cases) {
    const result = recordObservation(fixture.root, candidate)
    assert.equal(result.status, 'ERROR')
    assert.equal(result.reason, reason)
  }
}))

test('write failures report a coverage gap and never mutate the runtime pointer', () => withFixture(fixture => {
  const observationDirectory = path.join(fixture.root, '.agent-state/v4-observations')
  writeFileSync(observationDirectory, 'not-a-directory')
  const result = recordObservation(fixture.root, event(fixture, { event_id: 'write-failure' }))

  assert.equal(result.status, 'ERROR')
  assert.equal(result.reason, 'OBSERVATION_WRITE_FAILED')
  assert.equal(result.coverage, 'UNKNOWN')
  assert.equal(JSON.parse(readFileSync(fixture.paths.activeRun, 'utf8')).status, 'IDLE')
}))

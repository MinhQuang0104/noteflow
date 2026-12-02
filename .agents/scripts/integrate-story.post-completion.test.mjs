import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createIntegrationFixture, assertTemporary, fakeGh } from './integration-test-fixture.mjs'
import { proposeStory } from './integrate-story.mjs'

const CLI = fileURLToPath(new URL('./integrate-story.mjs', import.meta.url))

function commitAfterCompletion(fixture, file = 'tests/e2e/helpers/db-helper.php') {
  fixture.f.write(file, "<?php echo 'fixed';\n")
  fixture.f.git('add', file)
  fixture.f.git('commit', '-qm', 'fix after completion')
  return fixture.f.git('rev-parse', 'HEAD')
}

function originHas(fixture, ref) {
  return spawnSync('git', ['rev-parse', '--verify', '--quiet', ref], { cwd: fixture.origin, encoding: 'utf8', windowsHide: true }).status === 0
}

function capturingGh() {
  const captured = { body: '' }
  const gh = fakeGh({
    'pr list': '[]',
    'pr create': args => {
      captured.body = readFileSync(args[args.indexOf('--body-file') + 1], 'utf8')
      return { status: 0, stdout: 'https://github.com/example/repo/pull/7\n', stderr: '' }
    },
    'pr view': JSON.stringify({ number: 7, url: 'https://github.com/example/repo/pull/7' })
  })
  return { gh, captured }
}

test('a product commit after completion blocks propose before push or PR', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const extra = commitAfterCompletion(fixture)
    const gh = fakeGh()
    const result = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh })
    assert.equal(result.status, 'BLOCKED', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['POST_COMPLETION_COMMITS_UNACCEPTED'])
    assert.deepEqual(result.commits, [extra])
    assert.equal(gh.calls.length, 0)
    assert.equal(originHas(fixture, 'refs/heads/feature/story-9-1'), false)
  } finally { fixture.cleanup() }
})

test('owner acceptance of the exact commit lets propose open a PR that discloses it', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const extra = commitAfterCompletion(fixture)
    const { gh, captured } = capturingGh()
    const result = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh }, { acceptPostCompletion: [extra] })
    assert.equal(result.status, 'APPLIED', JSON.stringify(result))
    assert.deepEqual(result.postCompletion, [extra])
    assert.match(captured.body, /Owner-accepted commits after completion/)
    assert.ok(captured.body.includes(`- ${extra} fix after completion`), captured.body)
  } finally { fixture.cleanup() }
})

test('acceptance must match the post-completion commits exactly', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const completion = fixture.f.head
    const result = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: fakeGh() }, { acceptPostCompletion: [completion] })
    assert.equal(result.status, 'BLOCKED', JSON.stringify(result))
    assert.deepEqual(result.reasons, ['ACCEPTED_COMMIT_NOT_POST_COMPLETION'])
    assert.deepEqual(result.commits, [completion])

    const first = commitAfterCompletion(fixture, 'src/one.txt'), second = commitAfterCompletion(fixture, 'src/two.txt')
    const partial = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: fakeGh() }, { acceptPostCompletion: [first] })
    assert.deepEqual(partial.reasons, ['POST_COMPLETION_COMMITS_UNACCEPTED'])
    assert.deepEqual(partial.commits, [second])
  } finally { fixture.cleanup() }
})

test('develop commits merged into the Story branch are not listed, the merge commit is', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    fixture.write('docs/later.md', 'later develop work\n')
    fixture.git('add', 'docs/later.md'); fixture.git('commit', '-qm', 'later develop work'); fixture.git('push', 'origin', 'develop')
    fixture.f.git('merge', '--no-ff', '-qm', 'merge develop into story', 'develop')
    const merge = fixture.f.git('rev-parse', 'HEAD')
    const result = proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: fakeGh() })
    assert.deepEqual(result.reasons, ['POST_COMPLETION_COMMITS_UNACCEPTED'], JSON.stringify(result))
    assert.deepEqual(result.commits, [merge])
  } finally { fixture.cleanup() }
})

test('malformed acceptance is a usage error in the API and the CLI', () => {
  const fixture = createIntegrationFixture()
  try {
    assertTemporary(fixture.f.root); assertTemporary(fixture.canonical)
    const extra = commitAfterCompletion(fixture)
    for (const accepted of [['abc'], [extra, extra], [extra.toUpperCase()]]) {
      assert.deepEqual(proposeStory(fixture.f.root, '9.1', 1, fixture.canonical, { gh: fakeGh() }, { acceptPostCompletion: accepted }).reasons, ['INTEGRATION_USAGE'])
    }
    const run = args => spawnSync(process.execPath, [CLI, ...args], { cwd: fixture.f.root, encoding: 'utf8', windowsHide: true })
    const bad = run(['propose', '9.1', '--generation', '1', '--canonical', fixture.canonical, '--accept-post-completion', 'abc'])
    assert.equal(bad.status, 4, bad.stdout + bad.stderr)
    assert.deepEqual(JSON.parse(bad.stdout).reasons, ['INTEGRATION_USAGE'])
    const landFlag = run(['land', '9.1', '--generation', '1', '--canonical', fixture.canonical, '--accept-post-completion', extra])
    assert.deepEqual(JSON.parse(landFlag.stdout).reasons, ['INTEGRATION_USAGE'])
    const missingCanonical = run(['propose', '9.1', '--generation', '1'])
    assert.deepEqual(JSON.parse(missingCanonical.stdout).reasons, ['INTEGRATION_USAGE'])
  } finally { fixture.cleanup() }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { childEnded, followStream, runStreamed, streamArgs } from './v4-child-stream.mjs'
import { defaultExec, launchChild } from './v4-overnight.mjs'
import { detectUsageLimit } from './v4-overnight-chain.mjs'
import { DEFAULT_STORIES, cont, gate, implement, ok, review, world, writeHandoff } from './v4-overnight-chain.fixture.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const VIEWER = path.join(HERE, 'v4-child-stream.mjs')

const lines = (...events) => `${events.map(event => typeof event === 'string' ? event : JSON.stringify(event)).join('\n')}\n`
const RESULT = { type: 'result', subtype: 'success', is_error: false, result: 'did work\nOVERNIGHT_RESULT DONE ok', terminal_reason: 'completed', total_cost_usd: 0.25, permission_denials: [] }
const TOOL = { type: 'assistant', message: { content: [{ type: 'text', text: 'Reading the router' }, { type: 'tool_use', name: 'Bash', input: { command: 'git status' } }] } }
const STREAM = lines({ type: 'system', subtype: 'init', session_id: 's' }, TOOL, RESULT)

function temp(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'child-stream-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('child stream args ask for stream-json with verbose output', () => {
  assert.deepEqual(streamArgs(['-p', '--output-format', 'json', '--x']), ['-p', '--output-format', 'stream-json', '--verbose', '--x'])
})

test('a streamed child returns the result line as stdout and keeps the full stream in the file', t => {
  const streamFile = path.join(temp(t), 'child.stream.jsonl')
  const writes = (command, args, options) => { writeFileSync(options.stdoutFile, STREAM); return { status: 0, stdout: '', stderr: '', error: null } }
  const returns = () => ({ status: 0, stdout: STREAM, stderr: '', error: null })
  for (const exec of [writes, returns]) {
    const result = runStreamed(exec, 'claude', ['-p'], { streamFile })
    assert.deepEqual(JSON.parse(result.stdout), RESULT)
    assert.equal(result.stream, STREAM)
    assert.equal(readFileSync(streamFile, 'utf8'), STREAM)
  }
  // The real exec writes the process stdout straight into the file.
  const real = runStreamed((command, args, options) => defaultExec(process.execPath, ['-e', `process.stdout.write(${JSON.stringify(STREAM)})`], options), 'claude', [], { streamFile })
  assert.deepEqual(JSON.parse(real.stdout), RESULT)
  assert.equal(readFileSync(streamFile, 'utf8'), STREAM)
})

test('a stream without a result line keeps error text for the usage limit matcher and drops the transcript', t => {
  const streamFile = path.join(temp(t), 'child.stream.jsonl')
  const run = text => runStreamed(() => ({ status: 1, stdout: text, stderr: '', error: null }), 'claude', ['-p'], { streamFile })
  const limited = run('Claude usage limit reached\n')
  assert.equal(limited.stdout, 'Claude usage limit reached\n')
  assert.equal(detectUsageLimit(limited.stdout).limited, true)
  // A killed child leaves events only: code that mentions a limit is not a limit, and an init event is not a result.
  const killed = run(lines({ type: 'system', subtype: 'init' }, { type: 'user', message: { content: [{ type: 'tool_result', content: '429 rate limit' }] } }))
  assert.equal(killed.stdout, '')
  assert.equal(detectUsageLimit(killed.stdout).limited, false)
})

function childContext(dir, { view, terminal } = {}) {
  // launchChild generates the child settings from this template.
  mkdirSync(path.join(dir, '.agents/config'), { recursive: true })
  writeFileSync(path.join(dir, '.agents/config/overnight-settings.json'), '{"permissions":{"allow":[],"deny":[]}}')
  const calls = []
  let handles = 0
  const exec = (command, args, options = {}) => {
    calls.push({ command, args })
    if (command === 'orca') return args[1] === 'create' ? terminal?.() ?? ok(`{"ok":true,"result":{"terminal":{"handle":"term_${++handles}"}}}`) : ok('{}')
    return ok(options.stdoutFile ? STREAM.trim() : JSON.stringify(RESULT))
  }
  const ctx = { root: dir, exec, claude: 'claude', orca: 'orca', view, viewEvents: [], childTimeoutMs: 1000, now: () => new Date('2026-12-15T00:00:00Z') }
  return { ctx, calls, story: { id: '4.4', worktree: dir } }
}

test('a viewed child opens an Orca tab on its stream file and closes the previous one', t => {
  const dir = temp(t)
  const { ctx, calls, story } = childContext(dir, { view: true })
  const first = launchChild(ctx, dir, story, 'p', 1, 'implement_slice/A')
  assert.equal(first.summary.status, 'DONE')
  assert.equal(first.parsed.total_cost_usd, 0.25)
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'child-1-4.4.json'), 'utf8')), RESULT)
  const streamFile = path.join(dir, 'child-1-4.4.stream.jsonl')
  const [create, claude] = calls
  assert.deepEqual(create.args.slice(0, 6), ['terminal', 'create', '--worktree', `path:${dir}`, '--title', '4.4 implement A #1'])
  assert.equal(create.args[create.args.indexOf('--command') + 1], `node "${VIEWER}" view "${streamFile}"`)
  assert.equal(claude.args[claude.args.indexOf('--output-format') + 1], 'stream-json')
  launchChild(ctx, dir, story, 'p', 2, 'implement_slice/B')
  const close = calls.filter(call => call.args[1] === 'close')
  assert.deepEqual(close.map(call => call.args[call.args.indexOf('--terminal') + 1]), ['term_1'])
})

test('a child without view makes no Orca call and asks for json output', t => {
  const dir = temp(t)
  const { ctx, calls, story } = childContext(dir, { view: false })
  launchChild(ctx, dir, story, 'p', 1, 'implement_slice/A')
  assert.deepEqual(calls.map(call => call.command), ['claude'])
  assert.equal(calls[0].args[calls[0].args.indexOf('--output-format') + 1], 'json')
})

test('a failing Orca tab leaves the child running and records CHILD_VIEW_UNAVAILABLE once', t => {
  const dir = temp(t)
  const { ctx, calls, story } = childContext(dir, { view: true, terminal: () => ok('', 1) })
  assert.equal(launchChild(ctx, dir, story, 'p', 1, 'implement_slice/A').summary.status, 'DONE')
  assert.equal(launchChild(ctx, dir, story, 'p', 2, 'implement_slice/B').summary.status, 'DONE')
  assert.deepEqual(ctx.viewEvents.map(event => event.kind), ['CHILD_VIEW_UNAVAILABLE'])
  assert.equal(calls.filter(call => call.command === 'orca').length, 1)
})

test('a viewed chain run tabs the children and the AI reviewer and reports one unavailable view', t => {
  const open = world(t, { stories: [DEFAULT_STORIES[0]] })
  open.ctx.view = true
  open.statuses('9.1', cont(), review(), gate)
  open.script.children.push(implement('backend/app/F1.php'), { effect: writeHandoff('9.1', 'A') })
  open.run()
  assert.equal(open.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(open.story('9.1').stop))
  const titles = open.calls.filter(call => call.args[1] === 'create' && call.args[0] === 'terminal').map(call => call.args[call.args.indexOf('--title') + 1])
  assert.deepEqual(titles, ['9.1 implement A #1', '9.1 verify A #2', '9.1 review A #1'])
  const [{ args }] = open.reviewerCalls
  assert.equal(args[args.indexOf('--stream-file') + 1], path.join(open.dir, 'review-1-9.1-A.stream.jsonl'))
  assert.equal(open.calls.filter(call => call.args[1] === 'close').length, 2)

  const broken = world(t, { stories: [DEFAULT_STORIES[0]] })
  broken.ctx.view = true
  broken.script.terminal = () => ok('', 1)
  broken.statuses('9.1', cont(), gate)
  broken.script.children.push(implement('backend/app/F1.php'))
  broken.run()
  assert.equal(broken.story('9.1').outcome, 'PROVISIONAL_DONE', JSON.stringify(broken.story('9.1').stop))
  assert.equal(broken.report.events.filter(event => event.kind === 'CHILD_VIEW_UNAVAILABLE').length, 1)
})

test('the child viewer prints tool calls and the result line, then exits', t => {
  const file = path.join(temp(t), 'child.stream.jsonl')
  writeFileSync(file, STREAM)
  const result = spawnSync(process.execPath, [VIEWER, 'view', file], { encoding: 'utf8', windowsHide: true, timeout: 20000 })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^> Bash git status$/m)
  assert.match(result.stdout, /^== result: success cost USD 0\.25 ==$/m)
})

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
function follow(t, file, options = {}) {
  const logs = []
  t.mock.method(console, 'log', (...args) => { logs.push(args.join(' ')) })
  let ended = false
  const done = new Promise(resolve => followStream(file, { pollMs: 10, ...options, onEnd: () => { ended = true; resolve() } }))
  return { logs, done, ended: () => ended }
}

test('a driver child stream is followed past a result line until the driver writes the child json (Story 5.2 background e2e)', async t => {
  const dir = temp(t)
  const file = path.join(dir, 'child-3-5.2.stream.jsonl')
  writeFileSync(file, STREAM)
  const view = follow(t, file)
  await pause(150)
  assert.equal(view.ended(), false)
  assert.equal(view.logs.filter(line => /^== result: success/.test(line)).length, 1)
  // The child goes on when its background run finishes and prints a second result.
  appendFileSync(file, lines(TOOL, { ...RESULT, result: 'OVERNIGHT_RESULT DONE e2e passed', total_cost_usd: 0.5 }))
  await pause(150)
  assert.equal(view.ended(), false)
  writeFileSync(path.join(dir, 'child-3-5.2.json'), '{}')
  await view.done
  assert.equal(view.logs.filter(line => /^== result: success/.test(line)).length, 2)
  assert.ok(view.logs.includes('OVERNIGHT_RESULT DONE e2e passed'))
  assert.equal(view.logs.at(-1), '== child finished; view closed ==')
})

test('a driver child stream also ends with the run report, prints what is left first, and has its own idle limit', async t => {
  const dir = temp(t)
  const file = path.join(dir, 'child-1-9.1.stream.jsonl')
  writeFileSync(file, lines(TOOL))
  writeFileSync(path.join(dir, 'report.json'), '{}')
  const view = follow(t, file)
  await view.done
  assert.ok(view.logs.includes('> Bash git status'))
  assert.equal(view.logs.at(-1), '== child finished; view closed ==')
  const quiet = path.join(temp(t), 'child-2-9.1.stream.jsonl')
  writeFileSync(quiet, '')
  const idle = follow(t, quiet, { idleMs: 60 })
  await idle.done
  assert.equal(idle.logs.at(-1), '== no new output for 0 minutes; view closed ==')
})

test('only driver child streams wait for the child to end', () => {
  assert.equal(childEnded(path.join(tmpdir(), 'review-1-9.1-A.stream.jsonl')), null)
  assert.equal(childEnded(path.join(tmpdir(), 'child.stream.jsonl')), null)
  assert.equal(typeof childEnded(path.join(tmpdir(), 'child-12-9.1.stream.jsonl')), 'function')
})

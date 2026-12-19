// Live view of headless `claude -p` children (night chain design §15). The child streams `stream-json` into a file that
// `node v4-child-stream.mjs view <streamFile>` (the viewer at the end of this file) follows in an Orca terminal tab. Callers still parse `stdout`: it is the final `result` line, which
// carries the same fields as `--output-format json`. The view is best effort and never stops a run.
import { closeSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const VIEWER = fileURLToPath(import.meta.url)
const ORCA_TIMEOUT_MS = 30000

export function streamArgs(args) {
  const at = args.indexOf('--output-format')
  if (at < 0) return [...args, '--output-format', 'stream-json', '--verbose']
  return [...args.slice(0, at), '--output-format', 'stream-json', '--verbose', ...args.slice(at + 2)]
}

function resultLine(stream) {
  const lines = stream.split(/\r?\n/)
  for (let index = lines.length - 1; index >= 0; index--) {
    try { if (JSON.parse(lines[index])?.type === 'result') return lines[index] } catch {}
  }
  return null
}

// Transcript events of a stream that ended without a result line. They hold source code and tool output ("429", "rate
// limit"), which must not reach the usage limit matcher or be read as the child's result.
const TRANSCRIPT = new Set(['system', 'assistant', 'user', 'stream_event', 'rate_limit_event'])
function errorText(stream) {
  return stream.split('\n').filter(line => {
    try { return !TRANSCRIPT.has(JSON.parse(line)?.type) } catch { return true }
  }).join('\n')
}

// `exec` writes stdout straight into `streamFile` (options.stdoutFile). An exec that only returns stdout (a test fake) is
// copied into the file afterwards. With no result line `stdout` is the remaining non-transcript text, so error messages
// still reach the usage limit matcher.
export function runStreamed(exec, command, args, { cwd, input, timeoutMs, streamFile }) {
  writeFileSync(streamFile, '')
  const result = exec(command, streamArgs(args), { cwd, input, timeoutMs, stdoutFile: streamFile })
  let stream = readFileSync(streamFile, 'utf8')
  if (!stream && result.stdout) {
    stream = result.stdout
    writeFileSync(streamFile, stream)
  }
  return { ...result, stdout: resultLine(stream) ?? errorText(stream), stream }
}

/** Opens an Orca terminal tab that follows `streamFile`. Returns its handle, or null on any failure. */
export function openChildView(ctx, worktree, streamFile, title) {
  try {
    const command = `node "${VIEWER}" view "${streamFile}"`
    const result = ctx.exec(ctx.orca, ['terminal', 'create', '--worktree', `path:${worktree}`, '--title', title, '--command', command, '--json'], { timeoutMs: ORCA_TIMEOUT_MS })
    if (result.status !== 0) return null
    return /"handle"\s*:\s*"([^"]+)"/.exec(result.stdout)?.[1] ?? null
  } catch { return null }
}

export function closeChildView(ctx, handle) {
  if (!handle) return
  try { ctx.exec(ctx.orca, ['terminal', 'close', '--terminal', handle, '--json'], { timeoutMs: ORCA_TIMEOUT_MS }) } catch {}
}

/**
 * Opens the view of the next child of this driver run and closes the previous one, so only the latest tab stays open. A first
 * failure is recorded once as CHILD_VIEW_UNAVAILABLE in `ctx.viewEvents`; the run goes on headless.
 */
export function showChild(ctx, worktree, streamFile, title) {
  if (ctx.viewFailed) return
  const handle = openChildView(ctx, worktree, streamFile, title)
  if (handle) {
    closeChildView(ctx, ctx.viewHandle)
    ctx.viewHandle = handle
  } else {
    ctx.viewFailed = true
    ctx.viewEvents?.push({ at: ctx.now().toISOString(), kind: 'CHILD_VIEW_UNAVAILABLE', detail: 'orca terminal create failed; children keep running headless' })
  }
}

// ---------- viewer (merged from v4-child-view.mjs): follows the stream-json file and prints a readable transcript ----------
// Read-only. Exits after the result line, or after 10 minutes without new output.
const POLL_MS = 500
const IDLE_MS = 10 * 60 * 1000
const RESULT_LINES = 5
const LINE_CHARS = 200

const clip = text => text.length > LINE_CHARS ? `${text.slice(0, LINE_CHARS)}…` : text

function inputText(input = {}) {
  return clip(String(input.command ?? input.file_path ?? input.pattern ?? JSON.stringify(input)).replace(/\s+/g, ' '))
}

function resultText(content) {
  const text = Array.isArray(content) ? content.map(item => item?.text ?? '').join('\n') : String(content ?? '')
  const lines = text.split(/\r?\n/).filter(line => line.trim())
  const shown = lines.slice(0, RESULT_LINES).map(line => `  ${clip(line)}`)
  if (lines.length > RESULT_LINES) shown.push(`  … ${lines.length - RESULT_LINES} more lines`)
  return shown.join('\n')
}

// Returns true on the final result line.
function print(line) {
  if (!line.trim()) return false
  let event
  try { event = JSON.parse(line) } catch { console.log(line); return false }
  if (event?.type === 'result') {
    if (event.result) console.log(event.result)
    console.log(`== result: ${event.subtype ?? 'unknown'} cost USD ${event.total_cost_usd ?? '?'} ==`)
    return true
  }
  const content = event?.message?.content
  if (!Array.isArray(content)) return false
  for (const block of content) {
    if (event.type === 'assistant' && block?.type === 'text') console.log(block.text)
    else if (event.type === 'assistant' && block?.type === 'tool_use') console.log(`> ${block.name} ${inputText(block.input)}`)
    else if (event.type === 'user' && block?.type === 'tool_result') { const text = resultText(block.content); if (text) console.log(text) }
  }
  return false
}

export function followStream(file) {
  console.log(`Following ${file}`)
  const decoder = new StringDecoder('utf8')
  let offset = 0
  let partial = ''
  let lastGrowth = Date.now()

  function poll() {
    let size = 0
    try { size = statSync(file).size } catch {}
    if (size > offset) {
      const buffer = Buffer.alloc(size - offset)
      const fd = openSync(file, 'r')
      const read = readSync(fd, buffer, 0, buffer.length, offset)
      closeSync(fd)
      offset += read
      lastGrowth = Date.now()
      const lines = (partial + decoder.write(buffer.subarray(0, read))).split('\n')
      partial = lines.pop()
      for (const line of lines) if (print(line)) return
      // The result line may arrive without a trailing newline.
      let last = null
      try { last = JSON.parse(partial) } catch {}
      if (last?.type === 'result') { print(partial); return }
    } else if (Date.now() - lastGrowth >= IDLE_MS) {
      console.log('== no new output for 10 minutes; view closed ==')
      return
    }
    setTimeout(poll, POLL_MS)
  }

  poll()
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[2] === 'view') {
  if (!process.argv[3]) { console.error('USAGE: v4-child-stream.mjs view <streamFile>'); process.exit(1) }
  followStream(process.argv[3])
}

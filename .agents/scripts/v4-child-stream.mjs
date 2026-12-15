// Live view of headless `claude -p` children (night chain design §15). The child streams `stream-json` into a file that
// v4-child-view.mjs follows in an Orca terminal tab. Callers still parse `stdout`: it is the final `result` line, which
// carries the same fields as `--output-format json`. The view is best effort and never stops a run.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const VIEWER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'v4-child-view.mjs')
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
    const command = `node "${VIEWER}" "${streamFile}"`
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

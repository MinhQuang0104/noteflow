// Follows the stream-json file of a headless child and prints a readable transcript. Read-only; opened by the night driver
// in an Orca terminal tab. Exits after the result line, or after 10 minutes without new output.
import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'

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

const file = process.argv[2]
if (!file) {
  console.error('USAGE: v4-child-view <streamFile>')
  process.exit(1)
}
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

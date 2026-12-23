#!/usr/bin/env node
// What the Story kernel needs in a project besides its installed files.
//   story-setup.mjs check     reports what is missing and writes nothing
//   story-setup.mjs --apply   creates the IDLE runtime pointer and the .gitignore lines
// BMAD, its epics file and the git repository are only reported: this script creates none of them.
// Exit codes: 0 ready, 2 usage, 3 something is still missing.
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const POINTER = '.agent-state/active-run.json'
const IGNORED = ['.agent-state/', '.orca-contract/']
const BMAD = ['_bmad', '_bmad-output/implementation-artifacts']
// The kernel reads the approved epics from this fixed path, wherever BMAD wrote them.
const EPICS = 'docs/product/epics.md'

const at = file => path.join(ROOT, file)
const read = file => existsSync(at(file)) ? readFileSync(at(file), 'utf8') : ''
const isDirectory = file => statSync(at(file), { throwIfNoEntry: false })?.isDirectory() === true

function pointerState() {
  if (!existsSync(at(POINTER))) return 'MISSING'
  try {
    const value = JSON.parse(read(POINTER))
    return value.schemaVersion === 1 && value.status === 'IDLE' && value.activeRunId === null && value.storyId === null ? 'IDLE' : 'NOT_IDLE'
  } catch { return 'INVALID' }
}

const missingIgnores = () => {
  const lines = new Set(read('.gitignore').split(/\r?\n/).map(line => line.trim().replace(/^\//, '').replace(/\/$/, '')))
  return IGNORED.filter(line => !lines.has(line.replace(/\/$/, '')))
}

function apply() {
  const created = []
  if (pointerState() === 'MISSING') {
    mkdirSync(path.dirname(at(POINTER)), { recursive: true })
    writeFileSync(at(POINTER), `${JSON.stringify({ schemaVersion: 1, activeRunId: null, storyId: null, status: 'IDLE' })}\n`, { flag: 'wx' })
    created.push(POINTER)
  }
  const lines = missingIgnores()
  if (lines.length) {
    const text = read('.gitignore')
    const eol = text.includes('\r\n') ? '\r\n' : '\n'
    appendFileSync(at('.gitignore'), `${text && !text.endsWith('\n') ? eol : ''}${lines.join(eol)}${eol}`)
    created.push(...lines.map(line => `.gitignore: ${line}`))
  }
  return created
}

function report() {
  const missing = []
  if (!existsSync(at('.git'))) missing.push('GIT_REPOSITORY_MISSING')
  for (const directory of BMAD) if (!isDirectory(directory)) missing.push(`BMAD_MISSING: ${directory}/`)
  if (!existsSync(at(EPICS))) missing.push(`EPICS_MISSING: ${EPICS}`)
  const pointer = pointerState()
  if (pointer !== 'IDLE') missing.push(`POINTER_${pointer}: ${POINTER}`)
  for (const line of missingIgnores()) missing.push(`GITIGNORE_MISSING: ${line}`)
  return missing
}

const args = process.argv.slice(2)
if (args.length !== 1 || !['check', '--apply'].includes(args[0])) {
  process.stderr.write('usage: story-setup.mjs check | --apply\n')
  process.exitCode = 2
} else {
  const created = args[0] === '--apply' ? apply() : []
  const missing = report()
  process.stdout.write(`${JSON.stringify({ status: missing.length ? 'INCOMPLETE' : 'READY', created, missing }, null, 2)}\n`)
  process.exitCode = missing.length ? 3 : 0
}

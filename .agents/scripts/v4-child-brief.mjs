#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { frontmatter } from './check-story-plan.mjs'
import { flagsDisableSoft, loadScopePolicy } from './scope-policy.mjs'

// ---------- model tiers (token lever 2; merged from v4-model-tiers.mjs) ----------
// The one step -> model table for night-chain child sessions. Judgement steps (implement, rework, AI review) stay on Opus;
// mechanical steps (verify, finalize) run Sonnet.
export const OPUS_MODEL = 'claude-opus-5-5'
export const SONNET_MODEL = 'claude-sonnet-5-5'

export const MODEL_TIERS = Object.freeze({
  implement_slice: OPUS_MODEL,
  rework_slice: OPUS_MODEL,
  verify_slice: SONNET_MODEL,
  finalize_story: SONNET_MODEL,
  ai_review: OPUS_MODEL
})
export const DEFAULT_MODEL = OPUS_MODEL

// `kind` may be a label such as `verify_slice/A`. Overrides (ctx.childModels) only apply to known kinds with a non-empty string.
export function modelFor(kind, overrides) {
  const key = String(kind ?? '').split('/')[0]
  const override = overrides && Object.hasOwn(MODEL_TIERS, key) ? overrides[key] : undefined
  if (typeof override === 'string' && override.trim()) return override.trim()
  return Object.hasOwn(MODEL_TIERS, key) ? MODEL_TIERS[key] : DEFAULT_MODEL
}

// Night chain token lever 4: the driver builds one "child brief" per child so the child reads one file instead of orienting itself
// (AGENTS.md, the router, the skill, an action contract, runner-payloads.md, the Plan, a status run). Measured on 29 pilot children:
// 30K-57K tokens of reading before the first real action. The brief holds the control-plane documents (the kernel checkout's copy when a kernel is given, else the Story worktree's pinned copy) and the
// step state; it never holds the Plan body, receipts or source code.

// ---------- the child's binding rules (shared by the prompt and the brief) ----------

export const SHORT_REPLY_RULE = 'Reply with at most 10 short summary lines, then the OVERNIGHT_RESULT line as the very last line. No long reports, no restating diffs, logs, JSON or receipt contents; the driver reads the files itself.'

const SKILL = '.agents/skills/v4-story-runner'
/** The checkout the control-plane docs and the scope policy come from: the kernel's, `kernel` being its absolute .agents/scripts dir. */
const kernelDocRoot = kernel => path.resolve(kernel, '..', '..').replace(/\\/g, '/')
export const RULE_OWNER_OPERATIONS = 'Never run owner operations, never integrate, push, commit by hand, or edit control-plane or BMAD files. If the action reaches a human or blocked stop, report it and stop.'
export const RULE_PERMISSIONS = 'Permissions are a fixed allowlist with no prompts. Run exactly one command per Bash call: no ;, &&, || or pipes, and no echo $? (the exit code is reported to you). Use Read, Glob and Grep instead of cat, ls, find or head. Never redirect output with > or >>. The runner prints large JSON: for verify (and any runner command whose result you must keep) pass --result-out .agent-state/v4-scratch/<name>.json, which writes the full result there and prints only a compact summary. Never Read a whole result, receipt or report JSON or a tool-results file: use Grep, or Read with offset and limit, and read large source files in parts.'
export const RULE_WORKTREE = 'Stay inside this worktree. Do not read the canonical checkout: the driver already checked its .agent-state pointer, and this worktree has none.'
export const RULE_CHECKS = 'Checks, spelled exactly: powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 test (or e2e); focused backend runs as MSYS_NO_PATHCONV=1 docker exec -w /workspace/backend <container> php artisan test --filter=<Name>, and the same prefix with vendor/bin/pint --test or composer analyse, where <container> is the noteflow-test-*-backend-test-1 name from docker ps; frontend and e2e scripts as npm --prefix frontend run <script> and npm --prefix tests/e2e run <script>.'
export const RULE_HEAVY = 'Full suites (scripts/local.ps1 test or e2e, npm --prefix tests/e2e run test) may wait up to 60 minutes in the machine-wide heavy test queue: run them with run_in_background and wait for the result. Output with HEAVY_RUN QUEUE_TIMEOUT or CANCELLED means the suite never ran: stop with BLOCKED, do not record it as a failed check.'
export const RULE_WORKER = 'For a worker slice (executor: agy or claude), follow references/worker-executor.md and references/claude-worker-transport.md: Orca is allowed only as orca orchestration <subcommand> and orca terminal <subcommand>, spelled as those files spell them. Do not probe with orca --help or any other orca command; a denied probe is not a blocker.'
// Epic 4 pilot run 13: a child stopped on the uncommitted changes of a worker that was still running after a usage-limit pause.
export const RULE_WORKER_LIVE = 'In a worker slice, uncommitted changes in the Story worktree together with .orca-contract/contract.md are the work in progress of a worker an earlier child dispatched, not an unknown leftover: find its Task with orca orchestration task-list --json (title "<executor>-worker <id>-<slice>"), inspect its Dispatch with orca orchestration worker-show --dispatch <dispatch-id> --json, and if it is live keep supervising it (orca orchestration check --wait --types worker_done,escalation,question) instead of stopping; if its Task has no worker_done, its latest Dispatch (orca orchestration worker-list --json, by taskId) is not live and its terminal handle is absent from orca terminal list --worktree path:<Story worktree> --json (v4-reconcile.mjs reports WORKER_DEAD; a gone terminal cannot come back, so no waiting; if a timestamp exists, 15 minutes of grace), redispatch the same Task with those changes kept (build the contract with --resume-wip), at most 2 restarts per attempt, then stop with NEEDS_HUMAN. If any Orca call fails or cannot be parsed, never redispatch: stop with BLOCKED. Never discard or overwrite those changes yourself.'
// Epic 4 pilot run 11: a Story pinned before the transport doc spelled these out stopped as undocumented. The driver states them.
export const RULE_WORKER_RUN = 'Create the worker Run and Task when absent with exactly: orca orchestration run-create --objective "Story <id> slice <slice>: <one-line goal> (Claude worker)" --json (gives run_…), then orca orchestration task-create --run <run-id> --task-title "<executor>-worker <id>-<slice>" --spec "Story <id> slice <slice>: follow .orca-contract/contract.md in the Story worktree" --json (gives task_…). A correction reuses them (orca orchestration task-list --json, by title). The worktree selector for orca terminal create is path:<absolute Story worktree path>.'
export const RULE_VERIFY = 'For verify_slice, run every Plan verification obligation that no check spec holds, such as powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e, after verify and before stopping. If any fails, stop with FAILED and name the failing obligation and tests; never report HUMAN_REVIEW_REQUIRED while an obligation fails or was not run. A record-review APPROVE must add each such run to review.commands and cite every obligation in review.obligation_evidence, as references/runner-payloads.md shows.'
// Story 4.5 slice B: the verify child wrote the review-commands file and stopped with HUMAN_REVIEW_REQUIRED, so the chain parked on a MEDIUM worker slice the policy lets an independent Lead review.
export const RULE_WORKER_REVIEW = 'This slice was written by a worker (executor claude or agy), not by you, so you are its independent Lead reviewer. After verify and every Plan obligation pass, review the diff baseline..checkpoint yourself against the Plan slice and its ACs, then record it: build the payload with node .agents/scripts/lead-payload.mjs review <story-id> (APPROVE) or, for findings, node .agents/scripts/lead-payload.mjs rework <story-id> (CHANGES_REQUIRED with the findings), and run record-review with it. Review policy REVIEW_REQUIRED for MEDIUM risk is not a reason to stop: do not end with HUMAN_REVIEW_REQUIRED for it. After the review is recorded, end with OVERNIGHT_RESULT DONE <short reason>, for APPROVE and for CHANGES_REQUIRED alike: the chain driver then reads autopilot-status again and continues (finalize, or rework_slice after a recorded rework) instead of parking. Stop with HUMAN_REVIEW_REQUIRED only when the policy outcome is HIGH_RISK_REQUIRES_HUMAN_REVIEW or AI_REVIEW_FORBIDDEN_FLAG.'
export const RULE_DIRTY_RECONCILE = 'An earlier child may have been interrupted (usage limit, crash, pause), so this worktree may hold uncommitted changes. Run node .agents/scripts/v4-reconcile.mjs <story-id> --json first. WIP_IN_SCOPE: those changes are earlier work of this same action, so inspect them with git status and git diff and continue from them; never delete, overwrite, stage or commit them by hand, and stay inside the action\'s scope. WORKER_LIVE or WORKER_DEAD: follow the worker rule above. Stop with BLOCKED and list the paths only for WIP_OUT_OF_SCOPE (the owner decides); never stop merely because the worktree is dirty.'
export const RULE_DENIED = 'If a needed command is still denied, stop with BLOCKED and quote the exact denied command; do not try variants.'
export const RULE_LAST_LINE = 'Make the very last line of your reply exactly one line: OVERNIGHT_RESULT <DONE|HUMAN_REVIEW_REQUIRED|HUMAN_REQUIRED|NEEDS_HUMAN|BLOCKED|FAILED> <short reason>'

/** With a kernel, the worker docs are the kernel checkout's, already reproduced in the brief; the Story worktree's copy may be older. */
export const workerRule = (kernel = null) => (kernel
  ? RULE_WORKER.replace('references/worker-executor.md and references/claude-worker-transport.md', `${kernelDocRoot(kernel)}/${SKILL}/references/worker-executor.md and ${kernelDocRoot(kernel)}/${SKILL}/references/claude-worker-transport.md (the kernel checkout's copies, reproduced in this brief; the Story worktree's copies may be older, do not read them)`)
  : RULE_WORKER)

// V4 loosening P3: the scope gate admits soft paths (test files) outside scope.paths. The child must not stop for a Plan scope update on one.
export function softScopeRule({ kernel = null, flagged = false } = {}) {
  let policy
  try { policy = loadScopePolicy(kernel ? kernelDocRoot(kernel) : undefined) } catch { policy = loadScopePolicy() }
  const globs = policy.soft.length ? policy.soft.join(', ') : '(none)'
  const risks = [...policy.flaggedRisk].join(', ') || '(none)'
  return `Soft scope: a path outside the slice's scope.paths that matches a soft glob (${globs}) is admitted and recorded by the scope gate, not a violation, unless the slice's own risk.flags include a flagged risk (${risks}) or a hard rule (migrations, contracts, .agents/, auth paths) also matches. ${flagged ? 'This slice carries a flagged risk: soft admission is off for this slice, so every path outside scope.paths is a violation. ' : ''}A finding or change that needs such a test file (for example tests/e2e/<name>.spec.ts) is inside this action: implement it, or dispatch it to the worker, whose contract says the same; never stop for a Plan scope update. Only a non-soft path outside scope needs Plan maintenance, and for that case stop with BLOCKED as before.`
}
export const RULE_SOFT_SCOPE = softScopeRule()

const storyToken = id => String(id).replace('.', '-')

export const correctionRule = (story, kernel = null) => `A slice whose current_attempt.attempt_id is above 1 is a correction: its VALID findings are the findings array of the committed rework receipt _bmad-output/implementation-artifacts/receipts/story-${storyToken(story.id)}/<slice>-rework-attempt-<attempt_id>.json. A rework applied before that receipt existed has none; then use the Lead's prepare-rework payload at .agent-state/v4-scratch/rework-${storyToken(story.id)}-<slice>.json in this worktree. For a worker (agy or claude) slice, build the contract with --correction-of <the prior attempt's report-attempt-<n>.json under .agent-state/v4-auto/workers/<task-id>/> and one --finding "<id>: <summary>" per finding, and reopen the same Orca Task as ${kernel ? `${kernelDocRoot(kernel)}/${SKILL}/references/worker-executor.md (reproduced in this brief)` : 'worker-executor.md'} says. If that file is missing, stop with BLOCKED.`

/** The story-independent rules, in prompt order (the correction rule sits in childSafetyRules). */
export const CHILD_SAFETY_RULES = Object.freeze([RULE_OWNER_OPERATIONS, RULE_PERMISSIONS, RULE_WORKTREE, RULE_CHECKS, RULE_HEAVY, RULE_WORKER, RULE_WORKER_LIVE, RULE_WORKER_RUN, RULE_SOFT_SCOPE, RULE_VERIFY, RULE_DIRTY_RECONCILE, RULE_DENIED, RULE_LAST_LINE, SHORT_REPLY_RULE])

/** Every rule line of a child prompt, in prompt order, for one Story and the resume variant. */
/** Kernel scripts run by absolute path from the canonical checkout; a Story's branch copy of .agents/scripts never executes. */
export const ruleKernel = kernel => `Kernel scripts run from outside this worktree: write every kernel command as node ${kernel}/<script>.mjs. Wherever a document shows node .agents/scripts/<script>.mjs, use that absolute path instead; the relative form is denied.`
export const useKernelPaths = (text, kernel) => (kernel ? String(text).replaceAll('node .agents/scripts/', `node ${kernel}/`) : text)
export function childSafetyRules(story, { resume = false, kernel = null, flagged = false, workerVerify = false } = {}) {
  return [...(kernel ? [ruleKernel(kernel)] : []), RULE_OWNER_OPERATIONS, RULE_PERMISSIONS, RULE_WORKTREE, RULE_CHECKS, RULE_HEAVY, workerRule(kernel), RULE_WORKER_LIVE, RULE_WORKER_RUN,
    correctionRule(story, kernel), softScopeRule({ kernel, flagged }), RULE_VERIFY, ...(workerVerify ? [RULE_WORKER_REVIEW] : []), RULE_DIRTY_RECONCILE, RULE_DENIED, RULE_LAST_LINE, SHORT_REPLY_RULE]
}

/** The one prompt line that replaces the AGENTS.md / router / runner-payloads reading lines when a brief exists. */
export const briefPointer = brief => `Read the child brief at ${brief.relative} first, in one Read: it reproduces AGENTS.md, the router, the skill entry sections, the action contract, the reference sections for this step and the step state. Do not reread those files; read the Plan or other references only (with Grep or offset and limit) for something the brief does not hold.`

// ---------- markdown helpers ----------

/** The text of the heading `heading` through to the next heading of the same or a higher level (fenced code is never a heading). */
export function section(text, heading) {
  const lines = String(text).split(/\r?\n/)
  const wanted = heading.trim().toLowerCase()
  let fence = false, start = -1, level = 0
  for (let index = 0; index < lines.length; index += 1) {
    if (/^\s*(```|~~~)/.test(lines[index])) { fence = !fence; continue }
    if (fence) continue
    const match = /^(#{1,6})\s+(.*?)\s*$/.exec(lines[index])
    if (!match) continue
    if (start < 0) {
      if (match[2].toLowerCase() === wanted || match[2].toLowerCase().startsWith(wanted)) { start = index; level = match[1].length }
    } else if (match[1].length <= level) return lines.slice(start, index).join('\n').trimEnd()
  }
  return start < 0 ? null : lines.slice(start).join('\n').trimEnd()
}

/** Embedded documents keep their headings two levels deeper, so the brief's own `## ` headings stay the only top-level sections. */
function demote(text) {
  let open = false
  return String(text).split('\n').map(line => {
    if (/^\s*(```|~~~)/.test(line)) { open = !open; return line }
    return !open && /^#{1,4}\s/.test(line) ? `##${line}` : line
  }).join('\n')
}

const SKILL_SECTIONS = ['CLI contract', 'Shared invariants', 'Lazy context and stop']
const ACTION_FILES = { implement_slice: 'implement-slice.md', rework_slice: 'implement-slice.md', verify_slice: 'verify-slice.md', review_prep: 'verify-slice.md', finalize_story: 'finalize-story.md' }
const PAYLOAD_SECTIONS = {
  implement_slice: ['Builder', 'Two-step operations', 'Plan templates', 'implement_slice payload', 'Environment pitfalls (Windows)'],
  verify_slice: ['Builder', 'Two-step operations', 'Plan templates', 'verify_slice payload', 'record-review payload', 'Environment pitfalls (Windows)'],
  review_prep: ['Builder', 'record-review payload'],
  finalize_story: ['Environment pitfalls (Windows)']
}
PAYLOAD_SECTIONS.rework_slice = PAYLOAD_SECTIONS.implement_slice
const GENERIC_PAYLOAD_SECTIONS = ['Builder', 'Two-step operations', 'Environment pitfalls (Windows)']
const WORKER_KINDS = new Set(['implement_slice', 'rework_slice', 'verify_slice'])
const LEAD_PAYLOAD_MODE = { implement_slice: 'implement', rework_slice: 'implement', verify_slice: 'verify', review_prep: 'verify' }
// Plan slice keys that hold settled history or receipt data; the brief states paths of those, never their content.
const SLICE_OMIT = new Set(['subject_digest', 'changed_paths_sha256', 'receipt_refs', 'review', 'attempt_history', 'verification'])

function scalarText(value) {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  const text = String(value)
  return /^[A-Za-z0-9_./-][A-Za-z0-9_./:-]*$/.test(text) && !/^\d+$/.test(text) && !['true', 'false', 'null'].includes(text) ? text : JSON.stringify(text)
}

function yamlLines(value, indent) {
  const pad = ' '.repeat(indent)
  if (Array.isArray(value)) {
    return value.flatMap(item => {
      if (item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).length) {
        const [first, ...rest] = yamlLines(item, indent + 2)
        return [`${pad}- ${first.slice(indent + 2)}`, ...rest]
      }
      return [`${pad}- ${scalarText(item)}`]
    })
  }
  return Object.entries(value).flatMap(([key, child]) => {
    if (Array.isArray(child) && !child.length) return [`${pad}${key}: []`]
    if (child && typeof child === 'object' && Object.keys(child).length) return [`${pad}${key}:`, ...yamlLines(child, indent + 2)]
    return [`${pad}${key}: ${child && typeof child === 'object' ? 'null' : scalarText(child)}`]
  })
}

function defaultExec(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: options.cwd, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 16 * 1024 * 1024 })
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error ?? null }
}

const tryRead = (worktree, relative) => { try { return readFileSync(path.join(worktree, relative), 'utf8') } catch { return null } }
const fence = (lang, text) => `\`\`\`${lang}\n${text}\n\`\`\``

function listDir(worktree, relative) {
  try { return readdirSync(path.join(worktree, relative)) } catch { return [] }
}

// ---------- rendering ----------

/**
 * The brief text. Pure for given inputs: `planText` and `dirty` replace the Plan file and `git status` reads (the measuring CLI and
 * the tests pass them); `docs` reads from `worktree` (the Story's pinned copy of AGENTS.md, the router and the skill).
 */
export function renderChildBrief({ worktree, story, status, head, kind, slice, resume = false, exec = defaultExec, planText, dirty, modelOverrides, kernel = null }) {
  const sections = []
  const parts = []
  const add = (name, body) => { sections.push(name); parts.push(`## ${name}\n\n${demote(body)}`) }
  // Control-plane docs come from the kernel checkout when a kernel is given (a Story branch may predate the kernel's docs); Story, Plan and receipts always come from the worktree.
  const docRoot = kernel ? kernelDocRoot(kernel) : worktree
  const docSource = kernel ? `the kernel checkout (${docRoot})` : 'this worktree'
  const doc = (name, relative, pick) => {
    const text = tryRead(docRoot, relative)
    if (text === null) return add(name, `(${relative} is not present in ${docSource}.)`)
    add(name, pick ? pick(text) : text.trimEnd())
  }

  const kindName = kind ?? status?.next_action?.kind ?? 'unknown'
  const sliceId = slice ?? status?.next_action?.target ?? status?.next_action?.slice_id ?? null
  const plan = readPlan(worktree, story, planText)
  const sliceBlock = sliceId && plan ? (plan.slices ?? []).find(item => item?.id === sliceId) : null
  const executor = sliceBlock?.executor ?? 'lead'
  const worker = WORKER_KINDS.has(kindName) && (executor === 'claude' || executor === 'agy')
  const flagged = (() => { try { return flagsDisableSoft(sliceBlock?.risk?.flags ?? [], kernel ? loadScopePolicy(kernelDocRoot(kernel)) : undefined) } catch { return false } })()

  const model = (() => { try { return modelFor(kindName === 'review_prep' ? 'verify_slice' : kindName, modelOverrides) } catch { return null } })()
  add('Header', [
    `- Story: ${story.id}`, `- Worktree: ${story.worktree ?? worktree}`, `- Registry generation: ${story.generation}`, `- HEAD: ${head}`,
    `- next_action: ${kindName}${sliceId ? ` target ${sliceId}` : ''}${sliceId ? ` (executor ${executor}${worker ? ', worker slice' : ''})` : ''}`,
    ...(model ? [`- Model tier: ${model}`] : []), `- Resume of an earlier child for this action: ${resume ? 'yes' : 'no'}`,
    '', 'This brief was built by the driver for this one step. Read it once; it replaces your startup reading.'].join('\n'))

  add('Safety rules (binding)', childSafetyRules(story, { resume, kernel, flagged, workerVerify: worker && kindName === 'verify_slice' }).map(rule => `- ${rule}`).join('\n'))
  doc('AGENTS.md', 'AGENTS.md')
  doc('.agents/routing/task-router.md', '.agents/routing/task-router.md')

  const skillText = tryRead(docRoot, `${SKILL}/SKILL.md`)
  add(`${SKILL}/SKILL.md (CLI contract, Shared invariants, Lazy context and stop)`,
    skillText === null ? `(${SKILL}/SKILL.md is not present in ${docSource}.)`
      : SKILL_SECTIONS.map(name => section(skillText, name) ?? `(section "${name}" not found)`).join('\n\n'))

  const candidates = ACTION_FILES[kindName] ? [ACTION_FILES[kindName]] : [`${kindName}.md`, `${kindName.replace(/_/g, '-')}.md`]
  const actionFile = candidates.find(name => existsSync(path.join(docRoot, SKILL, 'actions', name)))
  if (actionFile) doc(`${SKILL}/actions/${actionFile}`, `${SKILL}/actions/${actionFile}`)

  const payloads = tryRead(docRoot, `${SKILL}/references/runner-payloads.md`)
  const wanted = PAYLOAD_SECTIONS[kindName] ?? GENERIC_PAYLOAD_SECTIONS
  add(`${SKILL}/references/runner-payloads.md (${wanted.join('; ')})`,
    payloads === null ? `(${SKILL}/references/runner-payloads.md is not present in ${docSource}.)`
      : wanted.map(name => section(payloads, name) ?? `(section "${name}" not found)`).join('\n\n'))

  if (worker) {
    doc(`${SKILL}/references/worker-executor.md`, `${SKILL}/references/worker-executor.md`)
    doc(`${SKILL}/references/claude-worker-transport.md`, `${SKILL}/references/claude-worker-transport.md`)
  }

  add('Step state (what prepare reads)', stepState({ worktree, story, status, head, kindName, sliceId, sliceBlock, plan, executor, resume, exec, dirty }))
  return useKernelPaths(`# Child brief: ${kindName}${sliceId ? ` ${sliceId}` : ''} of Story ${story.id}\n\n${parts.join('\n\n')}\n`.replace(/\n{3,}/g, '\n\n'), kernel)
}

function readPlan(worktree, story, planText) {
  try {
    const text = planText ?? readFileSync(path.join(worktree, `_bmad-output/implementation-artifacts/story-${storyToken(story.id)}-plan.md`), 'utf8')
    return frontmatter(text)
  } catch { return null }
}

function stepState({ worktree, story, status, head, kindName, sliceId, sliceBlock, plan, executor, exec, dirty }) {
  const out = []
  const token = storyToken(story.id)
  const scratch = '.agent-state/v4-scratch'
  out.push('The driver ran autopilot-status for this step (do not run it yourself):', '',
    fence('json', JSON.stringify({ status: status?.status ?? null, reasons: status?.reasons ?? [], next_action: status?.next_action ?? null }, null, 2)), '', `HEAD: ${head}`)

  const dirtyLines = dirty ?? (() => {
    const result = exec('git', ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=all'], { cwd: worktree })
    return result.status === 0 ? String(result.stdout).split(/\r?\n/).filter(line => line.trim()) : ['GIT_STATUS_FAILED']
  })()
  out.push('', `Dirty paths (git status --porcelain): ${dirtyLines.length ? '' : 'none'}`)
  if (dirtyLines.length) out.push(fence('text', dirtyLines.join('\n')))

  if (plan) {
    out.push('', 'Plan slice table (the Plan body is not copied here; Grep it for what you need):', '', '| id | executor | risk | status |', '|---|---|---|---|')
    for (const item of plan.slices ?? []) out.push(`| ${item?.id} | ${item?.executor ?? 'lead'} | ${item?.risk?.level ?? plan.risk?.level ?? ''} | ${item?.status ?? 'pending'} |`)
  } else out.push('', 'The Plan could not be read from this worktree.')

  if (sliceBlock) {
    const shown = Object.fromEntries(Object.entries(sliceBlock).filter(([key]) => !SLICE_OMIT.has(key)))
    out.push('', `Target slice ${sliceId} (Plan frontmatter, without receipt references, digests, review and attempt history):`, '', fence('yaml', yamlLines(shown, 0).join('\n')))
    const attempt = sliceBlock.current_attempt?.attempt_id
    if (Number(attempt) > 1) out.push('', `Attempt ${attempt} is a correction. Its rework receipt: _bmad-output/implementation-artifacts/receipts/story-${token}/${sliceId}-rework-attempt-${attempt}.json (Grep its findings array; never Read it whole).`)
  }

  const known = []
  const key = sliceId ?? ''
  for (const name of listDir(worktree, scratch)) if (name.includes(token) && (!key || name.includes(`-${key}`) || name.includes(`${key}-`) || name.includes(key))) known.push(`${scratch}/${name}`)
  for (const name of listDir(worktree, `_bmad-output/implementation-artifacts/receipts/story-${token}`)) if (!key || name.startsWith(`${key}-`)) known.push(`_bmad-output/implementation-artifacts/receipts/story-${token}/${name}`)
  if (existsSync(path.join(worktree, '.orca-contract/contract.md'))) known.push('.orca-contract/contract.md (the worker contract)')
  out.push('', 'Existing files for this step (paths only; their content is not copied):', known.length ? known.map(item => `- ${item}`).join('\n') : '- none')

  const mode = LEAD_PAYLOAD_MODE[kindName]
  const name = sliceId ?? 'story'
  out.push('', 'Commands this step uses (one per Bash call):')
  if (mode) {
    out.push(fence('text', `node .agents/scripts/lead-payload.mjs ${mode} ${story.id} --input ${scratch}/lead-${kindName === 'review_prep' ? 'verify' : mode}-${name}.json --lead-generation ${story.generation}`))
    out.push('', fence('text', [`node .agents/scripts/v4-story-runner.mjs run ${story.id} --expected-head ${head} --operation prepare --input <payload.json> --result-out ${scratch}/prepare-${name}.json`,
      `node .agents/scripts/v4-story-runner.mjs run ${story.id} --expected-head ${head} --operation ${mode === 'implement' ? 'checkpoint' : 'verify'} --input <payload.json> --result-out ${scratch}/${mode === 'implement' ? 'checkpoint' : 'verify'}-${name}.json`].join('\n')))
    out.push('', 'The runner `prepare` needs your payload (tasks, checks, acceptance criteria, commands), so you run it; the driver cannot. Build the payload with lead-payload.mjs, then prepare, then rerun the builder with --preview-from the prepare result, then checkpoint or verify.')
  } else out.push('The action contract above names the commands; pass --lead-generation ' + story.generation + ' to Lead writes and --result-out to any runner command whose result you keep.')
  return out.join('\n')
}

/**
 * Writes the brief to <worktree>/.agent-state/v4-scratch/child-brief-<kind>-<slice or story>.md (git-ignored) and returns its size.
 * Throws on any failure; the drivers catch it and fall back to the plain prompt.
 */
export function buildChildBrief(input) {
  const { worktree, kind, slice, story, status } = input
  const kindName = kind ?? status?.next_action?.kind ?? 'unknown'
  const text = renderChildBrief(input)
  const relative = `.agent-state/v4-scratch/child-brief-${kindName}-${slice ?? status?.next_action?.target ?? `story-${storyToken(story.id)}`}.md`.replace(/[^A-Za-z0-9_./-]/g, '_')
  const file = path.join(worktree, relative)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
  return { path: file, relative, chars: text.length, tokens: Math.ceil(text.length / 4), sections: sectionNames(text) }
}

export const sectionNames = text => [...String(text).matchAll(/^## (.+)$/gm)].map(match => match[1])

/** A log-friendly note for a brief, or the failure note. */
export const briefNote = brief => ({ chars: brief.chars, tokens: brief.tokens, relative: brief.relative })

// ---------- measuring CLI ----------

const MEASURE_KINDS = ['implement_slice', 'rework_slice', 'verify_slice', 'review_prep', 'finalize_story']

export function measure({ worktree, story, planFile, slice, generation = 1, head = 'HEAD0000', kernel = null, kinds = MEASURE_KINDS, full = false }) {
  const planText = planFile ? readFileSync(planFile, 'utf8') : undefined
  const plan = readPlan(worktree, { id: story }, planText)
  const target = slice ?? plan?.current_slice ?? plan?.next_action?.target ?? plan?.slices?.[0]?.id
  return kinds.map(kind => {
    const target_ = kind === 'finalize_story' ? 'story' : target
    const text = renderChildBrief({ worktree, story: { id: story, worktree, generation }, status: { status: 'CONTINUE', reasons: [], next_action: { kind: kind === 'review_prep' ? 'verify_slice' : kind, target: target_ } },
      head, kind, slice: target_, planText, dirty: [], exec: () => ({ status: 1, stdout: '' }), kernel })
    return { kind, slice: target_, ...(full ? { text } : {}), chars: text.length, tokens: Math.ceil(text.length / 4), sections: sectionNames(text) }
  })
}

function main(argv) {
  const [command, ...rest] = argv
  const args = {}
  for (let index = 0; index < rest.length; index += 2) args[rest[index].replace(/^--/, '')] = rest[index + 1]
  if (!['measure', 'render'].includes(command) || !args.worktree || !args.story) { console.error('usage: v4-child-brief.mjs measure|render --worktree <dir> --story <id> [--plan <file>] [--slice <id>] [--generation <n>] [--kernel <abs .agents/scripts dir>] [--kind <kind>] [--out <file>]'); return 2 }
  const render = command === 'render'
  const rows = measure({ worktree: path.resolve(args.worktree), story: args.story, planFile: args.plan, slice: args.slice, generation: Number(args.generation ?? 1),
    kernel: args.kernel ? path.resolve(args.kernel).replace(/\\/g, '/') : null, kinds: args.kind ? [args.kind] : render ? ['implement_slice'] : MEASURE_KINDS, full: render })
  // `render` writes the rendered brief of --kind (default implement_slice) to --out; it never writes into the worktree.
  if (render) {
    if (!args.out) { console.error('render needs --out <file>'); return 2 }
    writeFileSync(path.resolve(args.out), rows[0].text)
    console.log(`${rows[0].kind}/${rows[0].slice}: ${rows[0].chars} chars written to ${path.resolve(args.out)}`)
    return 0
  }
  for (const row of rows) console.log(`${row.kind}${row.slice ? `/${row.slice}` : ''}: ${row.chars} chars, ~${row.tokens} tokens, ${row.sections.length} sections [${row.sections.join(' | ')}]`)
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2))

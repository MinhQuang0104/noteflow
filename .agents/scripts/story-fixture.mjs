// One Story-repo builder for the V4 tests. Four families share the story text,
// repo bootstrap, receipt and plan helpers: `checkFixture` (finalization check,
// options: slices/risk/approval...), `reviewedSeed` (finalize), `createCompletionFixture`
// (finalized/done) and `lifecycleFixture` (reconcile). Names that two old fixtures used
// with different meanings are distinct exports; tests alias them on import.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { inspectStory, normativeDigest, receiptDigest } from './check-artifact-contract.mjs'
import { approvalRecordForSnapshot, doneGateSummaryDigest, inspectCompletion } from './check-story-completion.mjs'
import { inspectFinalization } from './check-story-finalization.mjs'
import { stableFinalizationDigest } from './finalization-contract.mjs'
import { buildFinalizationPreview } from './finalize-story.mjs'
import { git, write, digest } from './v4-test-helpers.mjs'
import { createPortableSeedCache } from './v4-test-seed-cache.mjs'

export { git, write, digest }
export const PLAN = '_bmad-output/implementation-artifacts/story-9-1-plan.md'
export const SPRINT = '_bmad-output/implementation-artifacts/sprint-status.yaml'
export const STORY = 'docs/story-9-1.md'
export const COMPLETION_STORY = 'docs/story.md'
export const EPIC = 'docs/product/epics.md'
export const FINALIZATION = '_bmad-output/implementation-artifacts/receipts/story-9-1/finalization.json'
const RECEIPTS = '_bmad-output/implementation-artifacts/receipts/story-9-1'
const IDLE = JSON.stringify({ schemaVersion: 1, activeRunId: null, storyId: null, status: 'IDLE' })
const stableValue = value => Array.isArray(value) ? value.map(stableValue) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])])) : value
export const stableDigest = value => digest(JSON.stringify(stableValue(value)))
export const pathDigest = paths => digest([...new Set(paths)].sort().map(item => item.replaceAll('\\', '/')).join('\n') + '\n')
const rmRoot = root => rmSync(root, { recursive: true, force: true })
const epicSectionOf = title => `### Story 9.1: ${title}\n\nDone.\n\n`
const evidenceRefs = (slice, tag = 'fixture:') => slice.changedPaths.map((file, hunk_index) => ({ path: file, hunk_index, body_digest: digest(tag + slice.id + ':' + file) }))

export function storyText({ title = 'Fixture finalization story', status = 'in-progress', acs = 2, refs = ['architecture: docs/architecture/fixture.md#ad-1', 'ux: docs/ux/fixture.md#screen-1'], risk = 'MEDIUM', completion = true } = {}) {
  const ids = ['AC-1', 'AC-2'].slice(0, acs)
  const block = (heading, name, ...lines) => [`## ${heading}`, '', `<!-- v4:${name}:start -->`, ...lines, `<!-- v4:${name}:end -->`, '']
  return [
    '---', 'story_id: "9.1"', `title: ${title}`, `status: ${status}`, '---', '', `# Story 9.1: ${title}`, '',
    ...block('Story', 'story', 'As a user, I want a bounded fixture story.'),
    ...block('Readiness', 'readiness', '- result: READY', '- dependencies: none'),
    ...block('Acceptance Criteria', 'ac', ...ids.map((id, i) => `- ${id}: the ${['first', 'second'][i]} behavior is evidenced.`)),
    ...block('Tasks', 'tasks', `- [x] T-1 [${ids.join(', ')}]: implement the fixture behavior.`),
    ...block('References', 'references', `- product: docs/product/epics.md#story-91-${title.toLowerCase().replaceAll(' ', '-')}`, ...refs.map(ref => '- ' + ref)),
    ...block('Risk', 'risk', `- classification: ${risk}`, '- invariant: fixture scope remains bounded.'),
    ...(completion ? block('Dev Agent Record', 'completion', '### AC Evidence / Results', '', '### Completion Notes', '', '### File List', '', '### Change Log') : [])
  ].join('\n')
}

// Common repo bootstrap: story, epic, idle pointer, sprint, seed file and one baseline commit.
function seedRepo(prefix, { storyPath = STORY, story, title, sprint, extra = {}, message = 'baseline' }) {
  const root = mkdtempSync(path.join(tmpdir(), prefix))
  write(root, storyPath, story)
  write(root, EPIC, '# Epic\n\n' + epicSectionOf(title) + '### Story 9.2: Next\n')
  write(root, '.agent-state/active-run.json', IDLE)
  write(root, SPRINT, sprint)
  write(root, 'seed.txt', 'seed\n')
  for (const [file, value] of Object.entries(extra)) write(root, file, value)
  git(root, 'init', '-q')
  git(root, 'config', 'user.email', 'test@example.com')
  git(root, 'config', 'user.name', 'Test')
  commitAll(root, message)
  return root
}
function commitAll(root, message) {
  git(root, 'add', '.')
  git(root, 'commit', '-qm', message)
  return git(root, 'rev-parse', 'HEAD')
}
function receiptBase(storyId, sliceId, kind, baseline, checkpoint, subjectDigest, changedPathsSha256, command = `fixture ${kind}`) {
  return {
    schema_version: 1, story_id: storyId, slice_id: sliceId, kind, checkpoint_commit: checkpoint, baseline_commit: baseline,
    subject_digest: subjectDigest, created_from_head: checkpoint, changed_paths_sha256: changedPathsSha256,
    commands: [{ command, exit_code: 0, tool: 'fixture', environment: 'node-test' }]
  }
}
function writeReceipt(root, slice, kind, receipt, dir = RECEIPTS) {
  const relative = `${dir}/${slice}-${kind}.json`
  write(root, relative, `${JSON.stringify(receipt, null, 2)}\n`)
  return { path: relative, digest: receiptDigest(receipt) }
}
// One v2 slice entry of a plan, in the shape the checker reads.
function sliceEntry(s) {
  const c = s.canonical
  return `  - id: ${s.id}
    status: ${s.status}
    depends_on: [${s.dependsOn ?? ''}]
    task_refs: [T-1]
    baseline_commit: ${s.baseline}
    checkpoint_commit: ${s.checkpoint}
    subject_digest: ${s.subjectDigest}
    changed_paths_sha256: ${s.changedPathsSha256}
    receipt_refs:
      implementation:
        path: ${s.refs.implementation.path}
        digest: ${s.refs.implementation.digest}
      verification:
        path: ${s.refs.verification.path}
        digest: ${s.refs.verification.digest}
${s.refs.review ? `      review:
        path: ${s.refs.review.path}
        digest: ${s.refs.review.digest}
` : ''}${s.risk ? `    risk:
      level: ${s.risk.level}
${s.risk.flags ? `      flags: [${s.risk.flags.join(', ')}]
` : ''}` : ''}    verification:
      ${c.applicability === undefined ? 'canonical_status: INCOMPLETE\n      ' : 'canonical_applicability: ' + c.applicability + '\n      canonical_status: ' + c.status + '\n      '}progression_eligible: ${s.progression}
      done_gate_disclosure_required: ${s.disclosure}${s.review}`
}
function planText(o) {
  return `---
schema_version: 2
story_id: "9.1"
story:
  path: ${STORY}
  normative_digest: ${o.storyDigest}
upstream_epic:
  path: ${EPIC}
  section_digest: ${o.epicDigest}
sprint_key: 9-1-fixture
lifecycle_snapshot: ${o.lifecycle ?? 'in-progress'}
execution_status: ${o.executionStatus ?? 'in-progress'}
current_slice: ${o.current}
risk:
  level: MEDIUM
slices:
${o.slices.join('\n')}
blockers: ${o.blockers ? '\n  - id: fixture-blocker\n    reason: fixture blocker' : '[]'}
unresolved_questions: ${o.question ? '\n  - id: fixture-question\n    question: fixture question' : '[]'}
next_action:
  kind: ${o.nextAction ?? 'finalize_story'}
  target: story
${o.approval ?? ''}---
`
}

// ---- finalization check family: options carry slices, risk, approval state ----
export function checkFixture(options = {}) {
  const story = storyText()
  const storyDigest = normativeDigest(inspectStory(story))
  const epicDigest = digest(epicSectionOf('Fixture finalization story'))
  const slices = options.slices ?? [{ id: 'A', path: 'src/a.txt', canonical: { applicability: 'APPLICABLE', status: 'PASS', complete: true } }]
  const root = seedRepo('story-finalization-', {
    story, title: 'Fixture finalization story', message: 'fixture baseline',
    sprint: 'development_status:\n  epic-9: in-progress\n  9-1-fixture: in-progress\n',
    extra: { 'docs/architecture/fixture.md': '# AD-1\n', 'docs/ux/fixture.md': '# Screen 1\n' }
  })
  const sliceCommits = []
  let previous = git(root, 'rev-parse', 'HEAD')
  for (const slice of slices) {
    write(root, slice.path, `${slice.id}\n`)
    git(root, 'add', slice.path)
    git(root, 'commit', '-qm', `fixture ${slice.id}`)
    const checkpoint = git(root, 'rev-parse', 'HEAD')
    const changedPaths = git(root, 'diff', '--name-only', '--diff-filter=ACDMRTUXB', `${previous}..${checkpoint}`).split(/\r?\n/).filter(Boolean)
    sliceCommits.push({ ...slice, baseline: previous, checkpoint, changedPaths })
    previous = checkpoint
  }

  const receiptEntries = []
  const sliceYaml = []
  for (const slice of sliceCommits) {
    const changedPathsSha256 = pathDigest(slice.changedPaths)
    const subjectDigest = options.subjectDigest ?? changedPathsSha256
    const make = kind => receiptBase('9.1', slice.id, kind, slice.baseline, slice.checkpoint, subjectDigest, changedPathsSha256)
    const implementation = { ...make('implementation'), changed_paths: slice.changedPaths }
    const verification = { ...make('verification'), changed_paths: slice.changedPaths }
    verification.focused_checks = [{ id: `${slice.id.toLowerCase()}-focused`, result: 'PASS', exit_code: 0, subject_digest: subjectDigest, changed_paths_sha256: changedPathsSha256 }]
    const canonical = slice.canonical ?? { applicability: 'NOT_APPLICABLE', status: 'PASS', complete: true }
    verification.canonical = options.canonicalProvenance ? {
      featureId: 'fixture-feature', changedPaths: slice.changedPaths, matchedPaths: slice.changedPaths.slice(0, 1),
      unmatchedPaths: slice.changedPaths.slice(1), dependencyOnlyPaths: [], status: 'INCOMPLETE', complete: false,
      escalationReasons: ['UNMAPPED_CHANGED_PATH']
    } : {
      applicability: canonical.applicability, status: canonical.status, complete: canonical.complete,
      escalationReasons: canonical.status === 'PASS' ? [] : ['FIXTURE_DISCLOSURE']
    }
    verification.progression_eligible = options.progressionEligible ?? true
    verification.done_gate_disclosure = {
      required: options.disclosureRequired ?? canonical.status !== 'PASS',
      canonical_disposition: canonical.status, coverage_authority: 'focused checks'
    }
    if (slice.risk) verification.escalation = slice.escalation === null ? undefined :
      (slice.escalation ?? { decision: 'NO_REVIEW', risk: slice.risk.level, reasons: [] })
    if (options.structuredAc !== false) {
      verification.ac_evidence = ['1', '2'].map(n => ({ id: `${slice.id.toLowerCase()}-ac-${n}`, ac: `AC-${n}`, result: 'PASS', summary: `fixture AC-${n}` }))
    }
    const review = make('review')
    review.required = true
    if (options.kernelReview) review.judgment = options.reviewVerdict ?? 'APPROVE'
    else {
      review.verdict = options.reviewVerdict ?? 'APPROVE'
      review.freshness = { status: options.reviewFreshness ?? 'FRESH_CANDIDATE', reasons: [] }
    }
    review.evidence_refs = evidenceRefs(slice)
    review.scope_digest = stableDigest({ paths: [...slice.changedPaths].sort(), refs: review.evidence_refs })
    review.risk_context_digest = slice.reviewRiskDigest ?? stableDigest({ level: 'MEDIUM' })
    review.findings_total = options.findingsTotal ?? 0
    review.findings_blocking = options.findingsBlocking ?? 0
    review.reviewed_commit = slice.checkpoint

    const refs = {}
    for (const [kind, receipt] of [['implementation', implementation], ['verification', verification], ...(slice.reviewReceipt === false ? [] : [['review', review]])]) {
      refs[kind] = writeReceipt(root, slice.id, kind, receipt)
      receiptEntries.push({ kind, relative: refs[kind].path })
    }
    sliceYaml.push(sliceEntry({
      ...slice, status: slice.status ?? options.sliceStatus ?? 'reviewed', subjectDigest, changedPathsSha256, refs, canonical,
      progression: verification.progression_eligible,
      disclosure: options.canonicalProvenance ? 'true' : canonical.status !== 'PASS',
      review: slice.reviewBlock === false ? '' : `
    review:
      required: ${slice.reviewRequired ?? true}
      verdict: ${review.verdict ?? 'APPROVE'}
      reviewed_commit: ${review.reviewed_commit}
      ${options.kernelReview ? '' : 'freshness: ' + (options.reviewFreshness ?? 'FRESH_CANDIDATE')}`
    }))
  }

  const last = sliceCommits.at(-1)
  const approval = !options.humanApproval ? '' : `human_approval:
  approved_by: Human
  approved_at: 2026-09-26T00:00:00Z
  approved_commit: ${options.humanApproval.approvedCommit ?? last.checkpoint}
  story_normative_digest: ${options.humanApproval.storyNormativeDigest ?? storyDigest}
  scope_paths_digest: ${options.humanApproval.scopePathsDigest ?? 'sha256:' + '0'.repeat(64)}
`
  const plan = planText({ ...options, storyDigest, epicDigest, slices: sliceYaml, current: last.id, lifecycle: options.lifecycle, nextAction: options.nextAction, approval })
  write(root, PLAN, plan)
  const head = commitAll(root, 'fixture metadata')
  return { root, head, storyDigest, sliceCommits, receiptEntries, plan }
}

const CHECKER = path.resolve('.agents/scripts/check-story-finalization.mjs')
export function runCheck(f, extra = []) {
  const result = spawnSync(process.execPath, [CHECKER, 'check', '9.1', '--expected-head', f.head, ...extra], { cwd: f.root, encoding: 'utf8', windowsHide: true })
  assert.ok(result.stdout, result.stderr)
  return { code: result.status, json: JSON.parse(result.stdout) }
}
export function withCheckFixture(options, callback) {
  const f = checkFixture(options)
  try { callback(f) } finally { rmRoot(f.root) }
}
export function expectStatus(result, status, code, reason) {
  assert.equal(result.code, code, JSON.stringify(result.json))
  assert.equal(result.json.status, status, JSON.stringify(result.json))
  if (reason) assert.ok(result.json.reasons.includes(reason), JSON.stringify(result.json))
}

// ---- finalize family: one reviewed slice, cached portable seed ----
function buildReviewedSeed() {
  const story = storyText({ refs: ['architecture: docs/architecture/fixture.md#ad-1'], completion: false })
  const storyDigest = normativeDigest(inspectStory(story))
  const root = seedRepo('finalize-story-', {
    story, title: 'Fixture finalization story', sprint: 'development_status:\n  9-1-fixture: in-progress\n',
    extra: { 'docs/architecture/fixture.md': '# AD-1\n', '.gitattributes': '* text=auto\n' }
  })
  const baseline = git(root, 'rev-parse', 'HEAD')
  write(root, 'src/implementation.txt', 'implementation\n')
  const checkpoint = commitAll(root, 'checkpoint')
  const slice = { id: 'A', changedPaths: ['src/implementation.txt'] }
  const changedPathsSha256 = pathDigest(slice.changedPaths)
  const subjectDigest = digest('fixture-subject')
  const make = kind => ({ ...receiptBase('9.1', 'A', kind, baseline, checkpoint, subjectDigest, changedPathsSha256, 'fixture check'), changed_paths: slice.changedPaths })
  const { changed_paths: _unused, ...reviewBase } = make('review')
  const evidence = [{ path: 'src/implementation.txt', hunk_index: 0, body_digest: digest('implementation hunk') }]
  const receipts = {
    implementation: make('implementation'),
    verification: {
      ...make('verification'),
      focused_checks: [{ id: 'focused', result: 'PASS', exit_code: 0, summary: 'fixture checks passed' }],
      canonical: { applicability: 'APPLICABLE', status: 'PASS', complete: true }, progression_eligible: true,
      ac_evidence: [{ id: 'ac-1', ac: 'AC-1', result: 'PASS', summary: 'first behavior evidenced' }, { id: 'ac-2', ac: 'AC-2', result: 'PASS', summary: 'second behavior evidenced' }],
      done_gate_disclosure: { required: false, coverage_authority: 'focused checks' }
    },
    review: {
      ...reviewBase, required: true, verdict: 'APPROVE', findings_total: 0, findings_blocking: 0, reviewed_commit: checkpoint,
      freshness: { status: 'FRESH_CANDIDATE', reasons: [] }, evidence_refs: evidence,
      scope_digest: stableDigest({ paths: ['src/implementation.txt'], refs: evidence }), risk_context_digest: stableDigest({ level: 'MEDIUM' })
    }
  }
  const refs = Object.fromEntries(Object.entries(receipts).map(([kind, receipt]) => [kind, writeReceipt(root, 'A', kind, receipt)]))
  write(root, PLAN, planText({
    storyDigest, epicDigest: digest(epicSectionOf('Fixture finalization story')), current: 'A',
    slices: [sliceEntry({
      id: 'A', status: 'reviewed', baseline, checkpoint, subjectDigest, changedPathsSha256, refs, progression: true, disclosure: false,
      canonical: { applicability: 'APPLICABLE', status: 'PASS' },
      review: `\n    review:\n      required: true\n      verdict: APPROVE\n      reviewed_commit: ${checkpoint}\n      freshness: FRESH_CANDIDATE`
    })]
  }))
  const head = commitAll(root, 'reviewed fixture')
  return { root, head, storyDigest, expectedPaths: [FINALIZATION, PLAN, SPRINT, STORY], cleanup: () => rmRoot(root) }
}

// Only the no-argument reviewed seed proved portable by T0 is admitted. The
// original builder ignores arguments; keep that behavior for unproven callers.
const cachedReviewedSeed = createPortableSeedCache({
  prefix: 'finalize-story-copy-',
  build: buildReviewedSeed,
  key: argumentCount => {
    if (argumentCount !== 0) return null
    if (Object.keys(process.env).some(key => /^(GIT_DIR|GIT_WORK_TREE|GIT_COMMON_DIR|GIT_INDEX_FILE|GIT_OBJECT_DIRECTORY|GIT_ALTERNATE_OBJECT_DIRECTORIES|GIT_TEMPLATE_DIR)$/i.test(key))) return null
    // Query outside a repository: local checkout config is not inherited by
    // git init in a temp repo. Custom hooks/templates/conditional config need
    // their own portability proof and therefore retain the original builder.
    const config = spawnSync('git', ['config', '--list', '--show-origin'], { cwd: tmpdir(), encoding: 'utf8', windowsHide: true })
    if (config.status !== 0 || /\t(?:init\.templatedir|core\.(?:hookspath|fsmonitor|worktree|bare)|include(?:if\.[^\t=]+)?\.path)=/i.test(config.stdout)) return null
    // Include all local module bytes, conservatively covering the transitive
    // digest/parser sources as well as this builder and the shared copy helper.
    const sourceRoot = new URL('./', import.meta.url)
    const sources = readdirSync(sourceRoot).filter(name => name.endsWith('.mjs')).sort().map(name => [name, digest(readFileSync(new URL(name, sourceRoot)))])
    return digest(JSON.stringify({
      variant: 'reviewed/default-no-arguments', sources, gitConfig: config.stdout,
      cwd: process.cwd(), temp: tmpdir(), node: [process.execPath, process.version, process.platform, process.arch],
      environment: Object.entries(process.env).sort(([a], [b]) => a.localeCompare(b))
    }))
  }
})
export function reviewedFixture() {
  return cachedReviewedSeed(arguments.length)
}
export function candidate(f, crlf = false) {
  const preview = buildFinalizationPreview(f.root, '9.1', f.head)
  for (const [relative, bytes] of [[STORY, preview.nextStoryBytes], [PLAN, preview.nextPlanBytes], [SPRINT, preview.nextSprintBytes], [FINALIZATION, JSON.stringify(preview.receipt, null, 2) + '\n']]) {
    write(f.root, relative, crlf ? bytes.replace(/\r?\n/g, '\r\n') : bytes)
  }
  return preview
}
export function preserved(f) {
  const lock = path.join(f.root, '.git/v4-finalize-story.lock'), indexLock = path.join(f.root, '.git/index.lock')
  const fileDigest = p => digest(readFileSync(path.join(f.root, p)))
  return {
    head: git(f.root, 'rev-parse', 'HEAD'),
    index: fileDigest('.git/index'),
    status: git(f.root, '--no-optional-locks', 'status', '--porcelain=v1', '-uall'),
    files: f.expectedPaths.map(fileDigest),
    worktree: git(f.root, 'ls-files', '-z').split('\0').filter(Boolean).sort().map(p => [p, fileDigest(p)]),
    index_lock: existsSync(indexLock) ? digest(readFileSync(indexLock)) : null,
    lock: existsSync(lock) ? readFileSync(lock, 'utf8') : null
  }
}

// ---- completion family: finalized (review) Story, optionally completed/done ----
const RISK = { level: 'LOW' }
const hunkBodies = (root, from, to, file) => git(root, 'diff', '--no-color', '-U0', from, to, '--', file).split(/^(?=@@ )/m).slice(1)
export function reviewEvidenceRefs(root, from, to, paths) {
  return paths.flatMap(file => hunkBodies(root, from, to, file).map((body, hunk_index) => ({ path: file, hunk_index, body_digest: digest(body) })))
}
export const reviewScopeDigest = (paths, refs) => stableDigest({ paths, refs })

function yaml(value, indent = 0) {
  const pad = ' '.repeat(indent)
  if (Array.isArray(value)) return value.length ? '\n' + value.map(item => `${pad}- ${yaml(item, indent + 2).trimStart()}`).join('\n') : '[]'
  if (value && typeof value === 'object') return (indent ? '\n' : '') + Object.entries(value).map(([key, item]) => `${pad}${key}:${yaml(item, indent + 2).startsWith('\n') ? yaml(item, indent + 2) : ` ${yaml(item, indent + 2)}`}`).join('\n')
  if (value === null) return 'null'
  return JSON.stringify(value)
}
function completionPlan({ storyDigest, epicDigest, baseline, checkpoint, refs, changedPathsDigest, finalization }) {
  return `---\n${yaml({
    schema_version: 2, story_id: '9.1', story: { path: COMPLETION_STORY, normative_digest: storyDigest },
    upstream_epic: { path: EPIC, section_digest: epicDigest }, sprint_key: '9-1-fixture',
    lifecycle_snapshot: 'review', execution_status: 'complete', current_slice: 'A', risk: RISK,
    slices: [{
      id: 'A', status: 'reviewed', depends_on: [], task_refs: ['T-1'], baseline_commit: baseline, checkpoint_commit: checkpoint,
      subject_digest: storyDigest, changed_paths_sha256: changedPathsDigest, receipt_refs: refs,
      verification: { canonical_applicability: 'APPLICABLE', canonical_status: 'PASS', progression_eligible: true },
      review: { required: true, verdict: 'APPROVE', reviewed_commit: checkpoint, freshness: 'FRESH' }
    }],
    blockers: [], unresolved_questions: [],
    finalization: {
      receipt_ref: FINALIZATION, receipt_digest: stableFinalizationDigest(finalization),
      done_gate_disposition: finalization.done_gate_disposition, scope_paths_digest: finalization.scope_paths_digest,
      implementation_commit_set_digest: finalization.implementation_commit_set_digest,
      final_scoped_tree_digest: finalization.final_scoped_tree_digest, prepared_from_head: finalization.prepared_from_head
    },
    next_action: { kind: 'complete_story', target: 'story' }, human_approval: null
  })}\n---\n`
}

export function createCompletionFixture({ implementationPaths = ['src/implementation.txt'], mutateReview = null } = {}) {
  const scopePaths = [...implementationPaths].sort()
  const text = status => storyText({ title: 'Fixture completion story', status, acs: 1, refs: [], risk: 'LOW' })
  const root = seedRepo('v4-completion-', { storyPath: COMPLETION_STORY, story: text('in-progress'), title: 'Fixture completion story', sprint: 'development_status:\n  9-1-fixture: in-progress\n' })
  const baseline = git(root, 'rev-parse', 'HEAD')
  for (const file of scopePaths) write(root, file, 'implementation\n')
  const checkpoint = commitAll(root, 'checkpoint')
  const storyDigest = normativeDigest(inspectStory(text('review')))
  const epicDigest = digest(epicSectionOf('Fixture completion story'))
  const changedPathsDigest = pathDigest(scopePaths)
  const base = kind => ({ ...receiptBase('9.1', 'A', kind, baseline, checkpoint, storyDigest, changedPathsDigest, 'fixture check'), changed_paths: scopePaths })
  const implementation = base('implementation')
  const verification = {
    ...base('verification'),
    focused_checks: [{ id: 'focused', result: 'PASS', exit_code: 0, command: 'fixture check' }],
    progression_eligible: true, canonical: { applicability: 'APPLICABLE', status: 'PASS', complete: true },
    ac_evidence: [{ id: 'ac-1', ac: 'AC-1', status: 'PASS', contribution: 'fixture behavior checked' }]
  }
  const evidence = reviewEvidenceRefs(root, baseline, checkpoint, scopePaths)
  const baseReview = {
    ...base('review'), verdict: 'APPROVE', findings_blocking: 0, reviewed_commit: checkpoint, freshness: 'FRESH',
    risk_context_digest: stableDigest(RISK), evidence_refs: evidence, scope_digest: reviewScopeDigest(scopePaths, evidence)
  }
  const review = mutateReview ? mutateReview(structuredClone(baseReview), { scopePaths, evidenceRefs: evidence }) : baseReview
  const refs = {}
  for (const [kind, receipt] of Object.entries({ implementation, verification, review })) {
    write(root, `receipts/${kind}.json`, JSON.stringify(receipt))
    refs[kind] = { path: `receipts/${kind}.json`, digest: receiptDigest(receipt) }
  }
  const placeholder = {
    schema_version: 1, kind: 'story_finalization', story_id: '9.1', story_normative_digest: storyDigest, upstream_epic_digest: epicDigest,
    prepared_from_head: checkpoint, slice_set_digest: stableFinalizationDigest([{ id: 'A' }]),
    receipt_set_digest: stableFinalizationDigest(Object.values(refs)), ac_coverage_digest: stableFinalizationDigest([]),
    canonical_disclosures_digest: stableFinalizationDigest([]), scope_path_count: scopePaths.length,
    scope_paths_digest: stableFinalizationDigest(scopePaths),
    implementation_commit_set_digest: stableFinalizationDigest([{ slice_id: 'A', checkpoint_commit: checkpoint }]),
    final_scoped_tree_digest: stableFinalizationDigest(scopePaths.map(file => ({ path: file, blob: git(root, 'rev-parse', checkpoint + ':' + file) }))),
    done_gate_disposition: 'SATISFIED', lifecycle_from: 'in-progress', lifecycle_target: 'review'
  }
  const plan = finalization => completionPlan({ storyDigest, epicDigest, baseline, checkpoint, refs, changedPathsDigest, finalization })
  write(root, FINALIZATION, JSON.stringify(placeholder))
  write(root, COMPLETION_STORY, text('review'))
  write(root, SPRINT, 'development_status:\n  9-1-fixture: review\n')
  write(root, PLAN, plan(placeholder))
  let head = commitAll(root, 'review fixture draft')
  const inspected = inspectFinalization(root, '9.1', head)
  const finalization = {
    ...placeholder, slice_set_digest: inspected.slice_set_digest, receipt_set_digest: inspected.receipt_set_digest,
    ac_coverage_digest: stableFinalizationDigest(inspected.ac_coverage),
    canonical_disclosures_digest: stableFinalizationDigest(inspected.canonical_disclosures),
    scope_path_count: inspected.scope.path_count, scope_paths_digest: inspected.scope_paths_digest,
    implementation_commit_set_digest: inspected.implementation_commit_set_digest, final_scoped_tree_digest: inspected.final_scoped_tree_digest
  }
  write(root, FINALIZATION, JSON.stringify(finalization))
  write(root, PLAN, plan(finalization))
  head = commitAll(root, 'review fixture')
  return {
    root, head, storyDigest, finalization, scopePaths,
    cleanup: () => rmRoot(root),
    refreshHead() { this.head = git(root, 'rev-parse', 'HEAD'); return this.head },
    readPlan() { return readFileSync(path.join(root, PLAN), 'utf8') },
    read(relative) { return readFileSync(path.join(root, relative), 'utf8') },
    write(relative, value) { write(root, relative, value) },
    git(...args) { return git(root, ...args) }
  }
}

export const letterDigest = letter => `sha256:${letter.repeat(64)}`
export const TWO_PATHS = ['src/a.txt', 'src/b.txt']
export function snapshot() {
  const value = {
    story_id: '9.1', story_title: 'Fixture completion story', lifecycle: 'review',
    story_normative_digest: letterDigest('a'), finalization_receipt_digest: letterDigest('b'),
    done_gate_disposition: 'SATISFIED_WITH_DISCLOSURES',
    ac_coverage: [{ id: 'AC-1', covered: true, evidence: [] }],
    canonical_disclosures: [{ slice_id: 'A', applicability: 'APPLICABLE', status: 'INCOMPLETE', complete: false }],
    implementation_path_count: 2, scope_paths_digest: letterDigest('c'), implementation_commit_set_digest: letterDigest('d'),
    final_scoped_tree_digest: letterDigest('e'), pending_action: { kind: 'complete_story', target: 'story' }, approved_review_head: 'f'.repeat(40)
  }
  return { ...value, done_gate_summary_digest: doneGateSummaryDigest(value) }
}
export function approvalYaml(record) {
  return ['human_approval:', ...Object.entries(record).map(([key, value]) => `  ${key}: ${typeof value === 'string' ? JSON.stringify(value) : value}`), ''].join('\n')
}
export function persistApproval(f, mutate = {}, commit = true) {
  const gate = inspectCompletion(f.root, '9.1', f.head)
  const approval = { ...approvalRecordForSnapshot(gate.preview, f.head, '2026-09-26T12:00:00.000Z'), ...mutate }
  f.write(PLAN, f.readPlan().replace('human_approval: null\n', approvalYaml(approval)))
  if (commit) {
    f.git('add', '.')
    f.git('commit', '-qm', 'fixture Human approval')
    f.refreshHead()
  }
  return approval
}
export async function completedFixture() {
  const { runAction } = await import('./v4-story-runner.mjs')
  const f = createCompletionFixture()
  const approval = runAction(f.root, '9.1', f.head, { approval: { action: 'approve_exact_scope', disclosures_acknowledged: true, approved_at: '2026-09-26T12:00:00.000Z' } })
  assert.equal(approval.status, 'APPROVAL_DURABLE_PENDING_COMPLETION', JSON.stringify(approval))
  const completed = runAction(f.root, '9.1', approval.commit)
  assert.equal(completed.status, 'DONE', JSON.stringify(completed))
  f.completion = f.refreshHead()
  return f
}
export function integrateUnrelatedWork(f) {
  f.git('checkout', '-q', '-b', 'integration', f.completion + '~3')
  f.write('docs/unrelated.md', 'work integrated alongside the Story\n')
  f.git('add', 'docs/unrelated.md')
  f.git('commit', '-qm', 'unrelated work')
  f.git('merge', '-q', '--no-ff', '-m', 'merge Story into integration', f.completion)
  return f.refreshHead()
}

// ---- lifecycle family: a plan whose lifecycle snapshot and sprint disagree ----
const LIFECYCLE = path.resolve('.agents/scripts/story-lifecycle.mjs')
export const hexDigest = bytes => createHash('sha256').update(bytes).digest('hex')
export const planRel = PLAN
export const sprintRel = SPRINT
export function lifecycleFixture({ storyId = '9.1', sprint = 'backlog', snapshot = sprint, execution = 'in-progress', parent = 'in-progress', blocker = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'lifecycle-'))
  const dash = storyId.replace('.', '-'), epicId = storyId.split('.')[0], sprintKey = `${dash}-fixture`
  const fixturePlanRel = `_bmad-output/implementation-artifacts/story-${dash}-plan.md`
  const section = `### Story ${storyId}: Fixture\n\nDone.\n\n`
  write(root, 'docs/product/epics.md', `# Epic\n\n${section}### Story ${epicId}.999: Next\n`)
  write(root, '.agent-state/active-run.json', IDLE)
  write(root, SPRINT, `development_status:\n  epic-${epicId}: ${parent}\n  ${sprintKey}: ${sprint}\n`)
  git(root, 'init', '-q')
  git(root, 'config', 'user.email', 'test@example.com')
  git(root, 'config', 'user.name', 'Test')
  write(root, 'seed.txt', 'seed')
  git(root, 'add', 'seed.txt')
  git(root, 'commit', '-qm', 'seed')
  const checkpoint = git(root, 'rev-parse', 'HEAD')
  const plan = `---\nschema_version: 1\nstory_id: "${storyId}"\nsource:\n  path: docs/product/epics.md\n  anchor: "#story-${storyId.replace('.', '')}-fixture"\n  section_digest: "sha256:${hexDigest(section)}"\nsprint_key: ${sprintKey}\nexecution_status: ${execution}\nlifecycle_snapshot: ${snapshot}\ncurrent_slice: A\nconsistency_note: lifecycle pending\nrisk:\n  level: LOW\nslices:\n  - id: A\n    status: in-progress\n    depends_on: []\n    checkpoint_commit: ${checkpoint}\n    verification:\n      gate_status: PASS\n    review:\n      required: true\n      verdict: APPROVE\n      reviewed_commit: ${checkpoint}\nblockers:${blocker ? '\n  - id: lifecycle-backlog-conflict\n    reason: Lifecycle pending.' : ' []'}\nunresolved_questions: []\ncheckpoints:\n  slice_a_commit: ${checkpoint}\nnext_action:\n  kind: reconcile_lifecycle\n  target: story\n${blocker ? '  reference: lifecycle-backlog-conflict\n' : ''}---\n`
  const canonicalPlan = plan.replace('\n    status: in-progress\n', '\n    status: checkpointed\n')
  write(root, fixturePlanRel, canonicalPlan)
  return { root, storyId, planRel: fixturePlanRel, sprintRel, head: commitAll(root, 'fixture'), plan: canonicalPlan, checkpoint }
}
export function runLifecycle(f, verb, from, to, extra = [], env = {}) {
  const args = [LIFECYCLE, verb, f.storyId, '--from', from, '--to', to, '--expected-head', f.head, ...extra]
  const p = spawnSync(process.execPath, args, { cwd: f.root, encoding: 'utf8', env: { ...process.env, ...env } })
  return { code: p.status, json: JSON.parse(p.stdout), stderr: p.stderr }
}
export function withLifecycleFixture(options, body) {
  const f = lifecycleFixture(options)
  try { body(f) } finally { rmRoot(f.root) }
}
export function edit(f, rel, from, to) {
  const file = path.join(f.root, rel), old = readFileSync(file, 'utf8')
  assert.ok(old.includes(from))
  writeFileSync(file, old.replace(from, to))
}
export function recommit(f) { f.head = commitAll(f.root, 'setup') }
export function applyLifecycle(f, from = 'backlog', to = 'in-progress', extra = [], env = {}, nextAction = 'verify_slice:A') {
  const sha = rel => hexDigest(readFileSync(path.join(f.root, rel)))
  return runLifecycle(f, 'apply', from, to, ['--expected-plan-sha256', sha(f.planRel), '--expected-sprint-sha256', sha(f.sprintRel), '--next-action', nextAction, ...extra], env)
}

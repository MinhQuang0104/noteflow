// P6c step 2 spec: the four copies of "is this human_approval valid?" must keep
// their per-site verdicts. Each variant is evaluated at every call site on one
// real review-state fixture repository; EXPECTED was recorded on the code before
// the shared validateApproval existed (regenerate only with owner review: it is the Human Gate spec). A site may never turn a recorded rejection
// into an acceptance (Human Gate).
import test, { after } from 'node:test'
import assert from 'node:assert/strict'

import { approvalRecordForSnapshot, inspectCompletion } from './check-story-completion.mjs'
import { classifyFinalizationRecovery, inspectFinalization } from './check-story-finalization.mjs'
import { validate as validateStoryPlan } from './check-story-plan.mjs'
import { approvalYaml } from './check-story-completion-fixture.mjs'
import { createCompletionFixture, PLAN } from './completion-fixture.mjs'

const OTHER = digest('9')
function digest(letter) { return `sha256:${letter.repeat(64)}` }
const drop = key => a => { delete a[key]; return a }
const set = (key, value) => a => ({ ...a, [key]: value })

const VARIANTS = [
  ['valid', a => a],
  ['missing schema_version', drop('schema_version')],
  ['missing story_id', drop('story_id')],
  ['missing approver_type', drop('approver_type')],
  ['missing decision', drop('decision')],
  ['missing approved_at', drop('approved_at')],
  ['missing story_normative_digest', drop('story_normative_digest')],
  ['missing finalization_receipt_digest', drop('finalization_receipt_digest')],
  ['missing done_gate_summary_digest', drop('done_gate_summary_digest')],
  ['missing final_scope_digest', drop('final_scope_digest')],
  ['missing approved_commit', drop('approved_commit')],
  ['missing approved_review_head', drop('approved_review_head')],
  ['missing approved_action', drop('approved_action')],
  ['wrong story id', set('story_id', '9.2')],
  ['wrong scope paths digest', set('scope_paths_digest', OTHER)],
  ['wrong commit set digest', set('implementation_commit_set_digest', OTHER)],
  ['wrong scoped tree digest', set('final_scoped_tree_digest', OTHER)],
  ['wrong final scope digest', set('final_scope_digest', OTHER)],
  ['wrong receipt digest', set('finalization_receipt_digest', OTHER)],
  ['wrong story digest', set('story_normative_digest', OTHER)],
  ['decision APPROVE', set('decision', 'APPROVE')],
  ['decision REJECTED', set('decision', 'REJECTED')],
  ['disclosures false', set('disclosures_acknowledged', false)],
  ['disclosures missing', drop('disclosures_acknowledged')],
  ['action not complete_story', set('approved_action', 'approve_exact_scope')],
  ['approver agent', set('approver_type', 'agent')],
  ['approved_commit on a different head', a => ({ ...a, approved_commit: '1'.repeat(40), approved_review_head: '1'.repeat(40) })],
  ['approved_commit differs from review head', set('approved_commit', '1'.repeat(40))],
  ['approved_review_head differs from commit', set('approved_review_head', '1'.repeat(40))],
  ['approved_head field only', a => { const { approved_commit: c, approved_review_head: r, ...rest } = a; return { ...rest, approved_head: c } }],
  ['extra unknown field', set('unexpected_field', 'x')],
  ['sensitive field email', set('email', 'someone@example.com')],
  ['bad timestamp', set('approved_at', 'not-a-date')],
  ['bad schema_version', set('schema_version', 2)],
  ['non-object string', () => 'approved'],
  ['array', () => ['approved']]
]

function writeApproval(f, value) {
  const text = value !== null && typeof value === 'object' && !Array.isArray(value)
    ? approvalYaml(value)
    : `human_approval: ${JSON.stringify(value)}\n`
  f.write(PLAN, f.readPlan().replace(/human_approval: null\r?\n/, text))
}

const APPROVAL_REASON = /APPROVAL|DISCLOSURES|APPROVER/

function evaluate(f, mutate) {
  const reviewHead = f.head
  const gate = inspectCompletion(f.root, '9.1', reviewHead)
  const base = approvalRecordForSnapshot(gate.preview, reviewHead, '2026-09-26T12:00:00.000Z')
  writeApproval(f, mutate(structuredClone(base)))
  f.git('add', '.')
  f.git('commit', '-qm', 'variant approval')
  const head = f.refreshHead()
  try {
    const completion = inspectCompletion(f.root, '9.1', head)
    const recovery = classifyFinalizationRecovery(f.root, '9.1', head)
    const planValidation = validateStoryPlan(f.root, '9.1')
    // checkHumanApproval skips review/done Plans: evaluate on an in-progress projection of the same Plan.
    f.write(PLAN, f.readPlan().replace(/lifecycle_snapshot: (['"]?)review\1/, 'lifecycle_snapshot: in-progress'))
    const preflight = inspectFinalization(f.root, '9.1', reviewHead)
    return {
      completion: { status: completion.status, reasons: completion.reasons.filter(r => APPROVAL_REASON.test(r)).sort() },
      recovery: recovery.classification,
      plan: planValidation.reasons.filter(r => APPROVAL_REASON.test(r)).sort(),
      preflight: preflight.reasons.includes('HUMAN_APPROVAL_STALE') ? 'STALE' : 'PASS'
    }
  } finally {
    f.git('reset', '-q', '--hard', reviewHead)
    f.refreshHead()
  }
}

const EXPECTED = {
  "valid": {
    "completion": {
      "status": "READY",
      "reasons": []
    },
    "recovery": "APPROVAL_DURABLE_PENDING_COMPLETION",
    "plan": [],
    "preflight": "STALE"
  },
  "missing schema_version": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "INVALID_HUMAN_APPROVAL_SCHEMA_VERSION"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "INVALID_HUMAN_APPROVAL_SCHEMA_VERSION"
    ],
    "preflight": "STALE"
  },
  "missing story_id": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "HUMAN_APPROVAL_STORY_ID_MISMATCH",
        "INVALID_HUMAN_APPROVAL_STORY_ID"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "INVALID_HUMAN_APPROVAL_STORY_ID"
    ],
    "preflight": "STALE"
  },
  "missing approver_type": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "INVALID_HUMAN_APPROVER_TYPE"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "INVALID_HUMAN_APPROVER_TYPE"
    ],
    "preflight": "STALE"
  },
  "missing decision": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "HUMAN_APPROVAL_DECISION_NOT_APPROVED"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "HUMAN_APPROVAL_DECISION_NOT_APPROVED"
    ],
    "preflight": "PASS"
  },
  "missing approved_at": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "INVALID_HUMAN_APPROVAL_TIMESTAMP"
      ]
    },
    "recovery": "APPROVAL_DURABLE_PENDING_COMPLETION",
    "plan": [
      "INVALID_HUMAN_APPROVAL_TIMESTAMP"
    ],
    "preflight": "STALE"
  },
  "missing story_normative_digest": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "INVALID_HUMAN_APPROVAL_STORY_NORMATIVE_DIGEST"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "INVALID_HUMAN_APPROVAL_STORY_NORMATIVE_DIGEST"
    ],
    "preflight": "STALE"
  },
  "missing finalization_receipt_digest": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "INVALID_HUMAN_APPROVAL_FINALIZATION_RECEIPT_DIGEST"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "INVALID_HUMAN_APPROVAL_FINALIZATION_RECEIPT_DIGEST"
    ],
    "preflight": "STALE"
  },
  "missing done_gate_summary_digest": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "INVALID_HUMAN_APPROVAL_DONE_GATE_SUMMARY_DIGEST"
      ]
    },
    "recovery": "APPROVAL_DURABLE_PENDING_COMPLETION",
    "plan": [
      "INVALID_HUMAN_APPROVAL_DONE_GATE_SUMMARY_DIGEST"
    ],
    "preflight": "STALE"
  },
  "missing final_scope_digest": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "INVALID_HUMAN_APPROVAL_FINAL_SCOPE_DIGEST"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "INVALID_HUMAN_APPROVAL_FINAL_SCOPE_DIGEST"
    ],
    "preflight": "STALE"
  },
  "missing approved_commit": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "HUMAN_APPROVAL_COMMIT_REVIEW_HEAD_MISMATCH",
        "INVALID_HUMAN_APPROVAL_COMMIT"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "HUMAN_APPROVAL_COMMIT_REVIEW_HEAD_MISMATCH",
      "INVALID_HUMAN_APPROVAL_COMMIT"
    ],
    "preflight": "STALE"
  },
  "missing approved_review_head": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "HUMAN_APPROVAL_COMMIT_REVIEW_HEAD_MISMATCH",
        "INVALID_HUMAN_APPROVAL_REVIEW_HEAD"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "INVALID_HUMAN_APPROVAL_REVIEW_HEAD"
    ],
    "preflight": "STALE"
  },
  "missing approved_action": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "HUMAN_APPROVAL_ACTION_MISMATCH"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "HUMAN_APPROVAL_ACTION_MISMATCH"
    ],
    "preflight": "STALE"
  },
  "wrong story id": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "HUMAN_APPROVAL_STORY_ID_MISMATCH",
        "INVALID_HUMAN_APPROVAL_STORY_ID"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "INVALID_HUMAN_APPROVAL_STORY_ID"
    ],
    "preflight": "STALE"
  },
  "wrong scope paths digest": {
    "completion": {
      "status": "STALE",
      "reasons": [
        "HUMAN_APPROVAL_SCOPE_DIGEST_MISMATCH",
        "HUMAN_APPROVAL_SCOPE_PATHS_DIGEST_MISMATCH"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "HUMAN_APPROVAL_SCOPE_DIGEST_MISMATCH"
    ],
    "preflight": "STALE"
  },
  "wrong commit set digest": {
    "completion": {
      "status": "STALE",
      "reasons": [
        "HUMAN_APPROVAL_COMMIT_SET_DIGEST_MISMATCH",
        "HUMAN_APPROVAL_IMPLEMENTATION_COMMIT_SET_DIGEST_MISMATCH"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "HUMAN_APPROVAL_COMMIT_SET_DIGEST_MISMATCH"
    ],
    "preflight": "STALE"
  },
  "wrong scoped tree digest": {
    "completion": {
      "status": "STALE",
      "reasons": [
        "HUMAN_APPROVAL_FINAL_SCOPED_TREE_DIGEST_MISMATCH",
        "HUMAN_APPROVAL_TREE_DIGEST_MISMATCH"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "HUMAN_APPROVAL_TREE_DIGEST_MISMATCH"
    ],
    "preflight": "STALE"
  },
  "wrong final scope digest": {
    "completion": {
      "status": "STALE",
      "reasons": [
        "HUMAN_APPROVAL_FINAL_SCOPE_DIGEST_MISMATCH"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "HUMAN_APPROVAL_FINAL_SCOPE_DIGEST_MISMATCH"
    ],
    "preflight": "STALE"
  },
  "wrong receipt digest": {
    "completion": {
      "status": "STALE",
      "reasons": [
        "HUMAN_APPROVAL_FINALIZATION_RECEIPT_DIGEST_MISMATCH",
        "HUMAN_APPROVAL_RECEIPT_DIGEST_MISMATCH"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "HUMAN_APPROVAL_RECEIPT_DIGEST_MISMATCH"
    ],
    "preflight": "STALE"
  },
  "wrong story digest": {
    "completion": {
      "status": "STALE",
      "reasons": [
        "HUMAN_APPROVAL_STORY_DIGEST_MISMATCH",
        "HUMAN_APPROVAL_STORY_NORMATIVE_DIGEST_MISMATCH"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "HUMAN_APPROVAL_STORY_DIGEST_MISMATCH"
    ],
    "preflight": "STALE"
  },
  "decision APPROVE": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "HUMAN_APPROVAL_DECISION_NOT_APPROVED"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "HUMAN_APPROVAL_DECISION_NOT_APPROVED"
    ],
    "preflight": "PASS"
  },
  "decision REJECTED": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "HUMAN_APPROVAL_DECISION_NOT_APPROVED"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "HUMAN_APPROVAL_DECISION_NOT_APPROVED"
    ],
    "preflight": "STALE"
  },
  "disclosures false": {
    "completion": {
      "status": "BLOCKED",
      "reasons": [
        "DISCLOSURES_NOT_ACKNOWLEDGED"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "DISCLOSURES_NOT_ACKNOWLEDGED"
    ],
    "preflight": "STALE"
  },
  "disclosures missing": {
    "completion": {
      "status": "BLOCKED",
      "reasons": [
        "DISCLOSURES_NOT_ACKNOWLEDGED"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "DISCLOSURES_NOT_ACKNOWLEDGED"
    ],
    "preflight": "STALE"
  },
  "action not complete_story": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "HUMAN_APPROVAL_ACTION_MISMATCH"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "HUMAN_APPROVAL_ACTION_MISMATCH"
    ],
    "preflight": "STALE"
  },
  "approver agent": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "INVALID_HUMAN_APPROVER_TYPE"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "INVALID_HUMAN_APPROVER_TYPE"
    ],
    "preflight": "STALE"
  },
  "approved_commit on a different head": {
    "completion": {
      "status": "STALE",
      "reasons": [
        "HUMAN_APPROVAL_COMMIT_STALE",
        "HUMAN_APPROVAL_REVIEW_HEAD_MISMATCH",
        "HUMAN_APPROVAL_REVIEW_HEAD_NOT_ANCESTOR"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "HUMAN_APPROVAL_COMMIT_STALE"
    ],
    "preflight": "STALE"
  },
  "approved_commit differs from review head": {
    "completion": {
      "status": "STALE",
      "reasons": [
        "HUMAN_APPROVAL_COMMIT_REVIEW_HEAD_MISMATCH",
        "HUMAN_APPROVAL_COMMIT_STALE",
        "HUMAN_APPROVAL_REVIEW_HEAD_MISMATCH",
        "HUMAN_APPROVAL_REVIEW_HEAD_NOT_ANCESTOR"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "HUMAN_APPROVAL_COMMIT_REVIEW_HEAD_MISMATCH",
      "HUMAN_APPROVAL_COMMIT_STALE"
    ],
    "preflight": "STALE"
  },
  "approved_review_head differs from commit": {
    "completion": {
      "status": "STALE",
      "reasons": [
        "HUMAN_APPROVAL_COMMIT_REVIEW_HEAD_MISMATCH",
        "HUMAN_APPROVAL_REVIEW_HEAD_MISMATCH"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "HUMAN_APPROVAL_COMMIT_REVIEW_HEAD_MISMATCH"
    ],
    "preflight": "STALE"
  },
  "approved_head field only": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "INVALID_HUMAN_APPROVAL_COMMIT",
        "INVALID_HUMAN_APPROVAL_REVIEW_HEAD"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "INVALID_HUMAN_APPROVAL_COMMIT",
      "INVALID_HUMAN_APPROVAL_REVIEW_HEAD"
    ],
    "preflight": "STALE"
  },
  "extra unknown field": {
    "completion": {
      "status": "READY",
      "reasons": []
    },
    "recovery": "APPROVAL_DURABLE_PENDING_COMPLETION",
    "plan": [],
    "preflight": "STALE"
  },
  "sensitive field email": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "HUMAN_APPROVAL_SENSITIVE_FIELD"
      ]
    },
    "recovery": "APPROVAL_DURABLE_PENDING_COMPLETION",
    "plan": [
      "HUMAN_APPROVAL_SENSITIVE_FIELD"
    ],
    "preflight": "STALE"
  },
  "bad timestamp": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "INVALID_HUMAN_APPROVAL_TIMESTAMP"
      ]
    },
    "recovery": "APPROVAL_DURABLE_PENDING_COMPLETION",
    "plan": [
      "INVALID_HUMAN_APPROVAL_TIMESTAMP"
    ],
    "preflight": "STALE"
  },
  "bad schema_version": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "INVALID_HUMAN_APPROVAL_SCHEMA_VERSION"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "INVALID_HUMAN_APPROVAL_SCHEMA_VERSION"
    ],
    "preflight": "STALE"
  },
  "non-object string": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "HUMAN_APPROVAL_REQUIRED",
        "INVALID_HUMAN_APPROVAL"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "INVALID_HUMAN_APPROVAL"
    ],
    "preflight": "PASS"
  },
  "array": {
    "completion": {
      "status": "INVALID",
      "reasons": [
        "HUMAN_APPROVAL_REQUIRED",
        "INVALID_HUMAN_APPROVAL"
      ]
    },
    "recovery": "STALE_APPROVAL",
    "plan": [
      "INVALID_HUMAN_APPROVAL"
    ],
    "preflight": "PASS"
  }
}

// One fixture for the whole table, created on first use (the test inventory imports this file without running it).
let fixture = null
after(() => fixture?.cleanup())

for (const [name, mutate] of VARIANTS) {
  test(`approval variant at every call site: ${name}`, () => {
    fixture ??= createCompletionFixture()
    assert.deepEqual(evaluate(fixture, mutate), EXPECTED[name])
  })
}

test('every variant has a recorded verdict', () => {
  assert.deepEqual(Object.keys(EXPECTED), VARIANTS.map(([name]) => name))
})

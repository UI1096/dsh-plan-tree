import test from 'node:test'
import assert from 'node:assert/strict'

import {
  PLAN_LIMITS,
  PLAN_OUTPUT_SCHEMA,
  PLAN_PARAMETERS_SCHEMA,
  PLAN_POLICY_TEXT,
  PLAN_TOOL_DESCRIPTION,
  PlanValidationError,
  countPlanStatuses,
  normalizePlan,
} from '../lib/plan.js'

test('normalizes a flat node list into canonical nodes without losing order', () => {
  const plan = normalizePlan({
    title: '  Build   the plan  ',
    nodes: [
      { id: ' root ', title: 'Root', status: 'completed', note: '  done\nnow ' },
      { id: 'child', title: 'Child', status: 'in_progress', parent: ' root ' },
      { id: 'empty-note', title: 'Leaf', status: 'pending', note: '   ' },
    ],
  })
  assert.deepEqual(plan, {
    title: 'Build the plan',
    approval: 'pending',
    nodes: [
      { id: 'root', title: 'Root', status: 'completed', note: 'done now' },
      { id: 'child', title: 'Child', status: 'in_progress', parent: 'root' },
      { id: 'empty-note', title: 'Leaf', status: 'pending' },
    ],
  })
  assert.deepEqual(countPlanStatuses(plan), { total: 3, completed: 1, inProgress: 1, pending: 1, blocked: 0 })
})

test('approval defaults to pending and only accepts pending or approved', () => {
  const nodes = [{ id: 'a', title: 'A', status: 'pending' }]
  assert.equal(normalizePlan({ title: 'Default', nodes }).approval, 'pending')
  assert.equal(normalizePlan({ title: 'Pending', approval: 'pending', nodes }).approval, 'pending')
  assert.equal(normalizePlan({ title: 'Approved', approval: 'approved', nodes }).approval, 'approved')
  rejects({ title: 'Bad', approval: 'yes', nodes }, /approval must be one of: pending, approved/)
  rejects({ title: 'Bad', approval: true, nodes }, /approval must be one of/)
  rejects({ title: 'Bad', approval: '', nodes }, /approval must be one of/)
})

test('counts every status, including blocked', () => {
  const plan = normalizePlan({
    title: 'Counts',
    nodes: [
      { id: 'a', title: 'A', status: 'completed' },
      { id: 'b', title: 'B', status: 'in_progress' },
      { id: 'c', title: 'C', status: 'blocked' },
      { id: 'd', title: 'D', status: 'pending' },
    ],
  })
  assert.deepEqual(countPlanStatuses(plan), { total: 4, completed: 1, inProgress: 1, pending: 1, blocked: 1 })
})

function rejects(raw, fragment) {
  assert.throws(() => normalizePlan(raw), (error) => {
    assert.ok(error instanceof PlanValidationError)
    assert.match(error.message, fragment)
    return true
  })
}

test('rejects malformed plans with actionable validation errors', () => {
  rejects(null, /expects an object/)
  rejects([], /expects an object/)
  rejects({ title: 'x', nodes: [], extra: true }, /unknown field "extra"/)
  rejects({ title: '   ', nodes: [{ id: 'a', title: 'A', status: 'pending' }] }, /title must not be empty/)
  rejects({ title: 'x', nodes: [] }, /at least one step/)
  rejects({ title: 'x', nodes: [{ id: 'a', title: 'A', status: 'done' }] }, /status must be one of/)
  rejects({ title: 'x', nodes: [{ id: 'a', title: 'A', status: 'pending', wat: 1 }] }, /unknown field "wat"/)
  rejects({ title: 'x', nodes: [{ id: 'a', title: 'A', status: 'pending' }, { id: 'a', title: 'B', status: 'pending' }] }, /duplicates/)
  rejects({ title: 'x', nodes: [{ id: 'a', title: 'A', status: 'pending', parent: 'a' }] }, /own parent/)
  rejects({ title: 'x', nodes: [{ id: 'a', title: 'A', status: 'pending', parent: 'missing' }] }, /missing parent/)
  rejects({ title: 'x', nodes: [
    { id: 'a', title: 'A', status: 'pending', parent: 'b' },
    { id: 'b', title: 'B', status: 'pending', parent: 'a' },
  ] }, /cycle/)
  rejects({ title: 'x', nodes: Array.from({ length: PLAN_LIMITS.maxNodes + 1 }, (_, i) => ({ id: `n${i}`, title: 'x', status: 'pending' })) }, /maximum is 80/)
  rejects({ title: 'x', nodes: [{ id: 'a', title: 'x'.repeat(PLAN_LIMITS.maxNodeTitle + 1), status: 'pending' }] }, /too long/)
  rejects({ title: 'x', nodes: [{ id: 'a', title: 'A', status: 'pending', parent: 7 }] }, /parent must be the id/)
  rejects({ title: 'x', nodes: [{ id: 'a', title: 'A', status: 'pending', note: 'n'.repeat(PLAN_LIMITS.maxNote + 1) }] }, /too long/)
})

test('accepts a maximum-sized tree with several levels', () => {
  const nodes = Array.from({ length: PLAN_LIMITS.maxNodes }, (_, i) => ({
    id: `n${i}`, title: `Step ${i}`, status: 'pending', ...(i === 0 ? {} : { parent: `n${i - 1}` }),
  }))
  assert.equal(normalizePlan({ title: 'Deep', nodes }).nodes.length, PLAN_LIMITS.maxNodes)
})

test('normalizes what a step does, the tools it needs, and its detailed substeps', () => {
  const plan = normalizePlan({
    title: 'Explainable steps',
    nodes: [
      {
        id: 'build',
        title: 'Build the expandable step',
        status: 'in_progress',
        detail: '  Update   the sidebar\nrendering and styles. ',
        tools: [' apply_patch ', 'read', 'read'],
        substeps: [
          { title: ' Read   the renderer ', tool: ' read ', detail: ' Find\n the tree row component. ' },
          { title: 'Patch styles', tool: 'apply_patch' },
          { title: 'Run the checks' },
        ],
      },
      { id: 'plain', title: 'Legacy step', status: 'pending', detail: '   ', tools: [], substeps: [] },
    ],
  })
  assert.deepEqual(plan.nodes, [
    {
      id: 'build',
      title: 'Build the expandable step',
      status: 'in_progress',
      detail: 'Update the sidebar rendering and styles.',
      tools: ['apply_patch', 'read'],
      substeps: [
        { title: 'Read the renderer', tool: 'read', detail: 'Find the tree row component.' },
        { title: 'Patch styles', tool: 'apply_patch' },
        { title: 'Run the checks' },
      ],
    },
    { id: 'plain', title: 'Legacy step', status: 'pending' },
  ])
})

test('validates step details, tool lists and substeps with actionable errors', () => {
  const base = { id: 'a', title: 'A', status: 'pending' }
  const withNode = (patch) => ({ title: 'x', nodes: [{ ...base, ...patch }] })
  rejects(withNode({ detail: 7 }), /detail must be a string/)
  rejects(withNode({ detail: 'd'.repeat(PLAN_LIMITS.maxDetail + 1) }), /too long/)
  rejects(withNode({ tools: 'read' }), /tools must be an array/)
  rejects(withNode({ tools: Array.from({ length: PLAN_LIMITS.maxTools + 1 }, (_, i) => `t${i}`) }), /maximum is 12/)
  rejects(withNode({ tools: ['read', 7] }), /tools\[1\] must be a string/)
  rejects(withNode({ tools: ['read', '   '] }), /must not be empty/)
  rejects(withNode({ tools: ['t'.repeat(PLAN_LIMITS.maxToolName + 1)] }), /too long/)
  rejects(withNode({ substeps: {} }), /substeps must be an array/)
  rejects(withNode({ substeps: Array.from({ length: PLAN_LIMITS.maxSubsteps + 1 }, () => ({ title: 'x' })) }), /maximum is 12/)
  rejects(withNode({ substeps: ['read the file'] }), /substeps\[0\] must be an object/)
  rejects(withNode({ substeps: [{ title: 'x', extra: true }] }), /unknown field "extra"/)
  rejects(withNode({ substeps: [{ title: '   ' }] }), /title must not be empty/)
  rejects(withNode({ substeps: [{ title: 'x', tool: 4 }] }), /tool must be a string/)
  rejects(withNode({ substeps: [{ title: 'x', detail: 'd'.repeat(PLAN_LIMITS.maxSubstepDetail + 1) }] }), /too long/)
})

test('the public schemas, tool description and policy ask the model to fill step details', () => {
  for (const schema of [PLAN_PARAMETERS_SCHEMA, PLAN_OUTPUT_SCHEMA]) {
    const props = schema.properties.nodes.items.properties
    assert.equal(props.detail.type, 'string')
    assert.equal(props.tools.type, 'array')
    assert.equal(props.tools.items.type, 'string')
    assert.equal(props.substeps.type, 'array')
    assert.equal(props.substeps.items.type, 'object')
    assert.equal(props.substeps.items.additionalProperties, false)
    assert.deepEqual(props.substeps.items.required, ['title'])
    assert.equal(props.substeps.items.properties.tool.type, 'string')
    assert.equal(props.substeps.items.properties.detail.type, 'string')
  }
  assert.deepEqual(PLAN_PARAMETERS_SCHEMA.properties.approval.enum, ['pending', 'approved'])
  assert.deepEqual(PLAN_OUTPUT_SCHEMA.properties.approval.enum, ['pending', 'approved'])
  assert.ok(PLAN_OUTPUT_SCHEMA.required.includes('approval'))
  assert.match(PLAN_TOOL_DESCRIPTION, /detail/)
  assert.match(PLAN_TOOL_DESCRIPTION, /substeps/)
  assert.match(PLAN_TOOL_DESCRIPTION, /obtain one approval before starting/)
  assert.match(PLAN_TOOL_DESCRIPTION, /approval:"pending"/)
  assert.match(PLAN_TOOL_DESCRIPTION, /only then/)
  assert.match(PLAN_TOOL_DESCRIPTION, /existing local tools\/environment/)
  assert.match(PLAN_TOOL_DESCRIPTION, /installed compiler/)
  assert.match(PLAN_TOOL_DESCRIPTION, /without asking again for routine commands/)
  assert.match(PLAN_TOOL_DESCRIPTION, /Before writing new code, a helper, a package, or a subsystem/)
  assert.match(PLAN_TOOL_DESCRIPTION, /Prefer reusing or extending what already fits/)
  assert.match(PLAN_TOOL_DESCRIPTION, /why the existing options do not fit/)
  assert.match(PLAN_TOOL_DESCRIPTION, /material deviation/)
  assert.match(PLAN_TOOL_DESCRIPTION, /prerequisite is missing/)
  assert.match(PLAN_TOOL_DESCRIPTION, /keep it blocked until the user responds and a revised plan is approved/)
  assert.match(PLAN_POLICY_TEXT, /substeps/)
  assert.match(PLAN_POLICY_TEXT, /Clicking a step expands/)
  assert.match(PLAN_POLICY_TEXT, /show intent, confirm once, then execute within scope/)
  assert.match(PLAN_POLICY_TEXT, /After saving a pending plan, do not start work tools/)
  assert.match(PLAN_POLICY_TEXT, /Never treat silence, the original request, or your own recommendation as the user's confirmation/)
  assert.match(PLAN_POLICY_TEXT, /never self-approve/)
  assert.match(PLAN_POLICY_TEXT, /After the user explicitly confirms, call `plan_tree` with the same confirmed approach/)
  assert.match(PLAN_POLICY_TEXT, /routine execution details/)
  assert.match(PLAN_POLICY_TEXT, /run the existing compiler\/build tool/)
  assert.match(PLAN_POLICY_TEXT, /without asking separately for each command/)
  assert.match(PLAN_POLICY_TEXT, /Do not reinvent wheels/)
  assert.match(PLAN_POLICY_TEXT, /search existing project implementations, dependencies, installed tools, and DSH capabilities/)
  assert.match(PLAN_POLICY_TEXT, /reuse or extend an existing helper, package, subsystem, or tool instead of creating a parallel one/)
  assert.match(PLAN_POLICY_TEXT, /record in the step's `note` or `detail` what you checked and why the existing options do not fit/)
  assert.match(PLAN_POLICY_TEXT, /not a separate approval gate, and the guard cannot automatically detect semantic duplication/)
  assert.match(PLAN_POLICY_TEXT, /For coding or implementation work, include an early read-only step to inventory the existing project code/)
  assert.match(PLAN_POLICY_TEXT, /Prefer extending what already exists over building a parallel implementation/)
  assert.match(PLAN_POLICY_TEXT, /material deviation or missing prerequisite/)
  assert.match(PLAN_POLICY_TEXT, /missing compiler, runtime, dependency, credential, file/)
  assert.match(PLAN_POLICY_TEXT, /Do not silently switch to another main approach/)
  assert.match(PLAN_POLICY_TEXT, /`plan_tree`, `ask_user_question`, and session context tools/)
  assert.match(PLAN_POLICY_TEXT, /`compress`, `decompress`, `search_context`, `acp_status`, `acp_cache`, `acp_read_original_image`, `todo_write`/)
  assert.match(PLAN_POLICY_TEXT, /use the allowed context\/discovery tool \(for example `compress` or `skill`\) first, then immediately ask the user to confirm/)
  assert.match(PLAN_POLICY_TEXT, /After three consecutive denials of the same closed gate, expect an escalated circuit-breaker message/)
  assert.match(PLAN_POLICY_TEXT, /read-only discovery\/metadata tools/)
  assert.match(PLAN_POLICY_TEXT, /Do not clear or complete a blocked step just to reopen the gate/)
  assert.match(PLAN_POLICY_TEXT, /always include the correct `approval` state/)
  assert.doesNotMatch(PLAN_POLICY_TEXT, /Progress Tree|progress_plan|progress_update/)
  assert.doesNotMatch(PLAN_TOOL_DESCRIPTION, /Progress Tree|progress_plan/)
  assert.doesNotMatch(PLAN_POLICY_TEXT, /Showing the initial plan is not a request to pause/)
})

test('a plan may include a rough time estimate and an optional factual overdue reason', () => {
  const plan = normalizePlan({
    title: 'Timed plan',
    approval: 'pending',
    nodes: [
      { id: 'build', title: 'Build', status: 'in_progress', estimateMinutes: 12.345, overdueReason: '  The first   compile\nfailed on a missing header. ' },
      { id: 'tiny', title: 'Quick fix', status: 'completed', estimateMinutes: 0.01 },
      { id: 'legacy', title: 'Older plan', status: 'pending' },
      { id: 'blank-reason', title: 'Blank reason', status: 'pending', estimateMinutes: 1440, overdueReason: '   ' },
    ],
  })
  assert.equal(plan.nodes[0].estimateMinutes, 12.35)
  assert.equal(plan.nodes[0].overdueReason, 'The first compile failed on a missing header.')
  assert.equal(plan.nodes[1].estimateMinutes, 0.01)
  assert.equal('estimateMinutes' in plan.nodes[2], false)
  assert.equal(plan.nodes[3].estimateMinutes, 1440)
  assert.equal('overdueReason' in plan.nodes[3], false)
})

test('invalid time estimates and overdue reasons are rejected without inventing values', () => {
  const withNode = (patch) => ({ title: 'Timed', nodes: [{ id: 'a', title: 'A', status: 'pending', ...patch }] })
  rejects(withNode({ estimateMinutes: 0 }), /between 0\.01 and 1440 minutes/)
  rejects(withNode({ estimateMinutes: -2 }), /between 0\.01 and 1440 minutes/)
  rejects(withNode({ estimateMinutes: 0.001 }), /between 0\.01 and 1440 minutes/)
  rejects(withNode({ estimateMinutes: 1440.01 }), /between 0\.01 and 1440 minutes/)
  rejects(withNode({ estimateMinutes: Number.NaN }), /positive number of minutes/)
  rejects(withNode({ estimateMinutes: Number.POSITIVE_INFINITY }), /positive number of minutes/)
  rejects(withNode({ estimateMinutes: '10' }), /positive number of minutes/)
  rejects(withNode({ overdueReason: 7 }), /overdueReason must be a string/)
  rejects(withNode({ overdueReason: 'r'.repeat(PLAN_LIMITS.maxOverdueReason + 1) }), /too long/)
})

test('timing guidance is explicit that an overrun is informational and never an approval gate', () => {
  assert.match(PLAN_TOOL_DESCRIPTION, /estimateMinutes/)
  assert.match(PLAN_TOOL_DESCRIPTION, /overdueReason/)
  assert.match(PLAN_TOOL_DESCRIPTION, /an overrun alone never needs user approval and never blocks work/)
  assert.match(PLAN_POLICY_TEXT, /Time is not a scope or approval gate/)
  assert.match(PLAN_POLICY_TEXT, /never stop or ask for confirmation merely because it is late/)
  assert.match(PLAN_POLICY_TEXT, /factual `overdueReason`/)
  assert.match(PLAN_POLICY_TEXT, /waiting for the user does not count/)
  for (const schema of [PLAN_PARAMETERS_SCHEMA, PLAN_OUTPUT_SCHEMA]) {
    const props = schema.properties.nodes.items.properties
    assert.equal(props.estimateMinutes.type, 'number')
    // The live tool registry accepts only a JSON Schema subset; bounds are
    // enforced by normalizePlan and must not be emitted as unsupported keywords.
    assert.equal('minimum' in props.estimateMinutes, false)
    assert.equal('maximum' in props.estimateMinutes, false)
    assert.equal(props.overdueReason.type, 'string')
  }
  const inputSchema = PLAN_PARAMETERS_SCHEMA.properties.nodes.items
  assert.deepEqual(inputSchema.required, ['id', 'title', 'status', 'estimateMinutes'])
  const outputSchema = PLAN_OUTPUT_SCHEMA.properties.nodes.items
  assert.equal(outputSchema.required.includes('estimateMinutes'), false, 'old saved plans stay valid')
})

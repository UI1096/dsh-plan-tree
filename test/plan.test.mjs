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
  assert.match(PLAN_POLICY_TEXT, /material deviation or missing prerequisite/)
  assert.match(PLAN_POLICY_TEXT, /missing compiler, runtime, dependency, credential, file/)
  assert.match(PLAN_POLICY_TEXT, /Do not silently switch to another main approach/)
  assert.match(PLAN_POLICY_TEXT, /Only `plan_tree` and `ask_user_question` remain available/)
  assert.match(PLAN_POLICY_TEXT, /Do not clear or complete a blocked step just to reopen the gate/)
  assert.match(PLAN_POLICY_TEXT, /always include the correct `approval` state/)
  assert.doesNotMatch(PLAN_POLICY_TEXT, /Progress Tree|progress_plan|progress_update/)
  assert.doesNotMatch(PLAN_TOOL_DESCRIPTION, /Progress Tree|progress_plan/)
  assert.doesNotMatch(PLAN_POLICY_TEXT, /Showing the initial plan is not a request to pause/)
})

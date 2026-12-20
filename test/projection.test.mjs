import test from 'node:test'
import assert from 'node:assert/strict'

import { PLAN_PROJECTION_KEY, PLAN_TOOL_NAME } from '../lib/plan.js'
import {
  applyPlanEvent,
  createPlanProjectionDefinition,
  createPlanState,
  planView,
} from '../lib/projection.js'
import { PLAN_APPROVAL_REASON, PLAN_BLOCKED_REASON, PLAN_GUARD_REASON, classifyPlanGuardRejection } from '../lib/guard.js'
import { callEvent, denialEvent, event, planArgs, resultEvent } from './helpers.mjs'

function fold(events, state = createPlanState()) {
  for (const item of events) state = applyPlanEvent(state, item)
  return state
}

test('the definition shape matches the session projection contract', () => {
  const definition = createPlanProjectionDefinition()
  assert.equal(definition.key, PLAN_PROJECTION_KEY)
  assert.equal(definition.stateVersion, 3)
  assert.deepEqual(definition.init(), createPlanState())
  assert.equal(definition.wire.summary, false)
  assert.equal(typeof definition.apply, 'function')
  assert.equal(typeof definition.wire.view, 'function')
  const state = fold([])
  const view = definition.wire.view(state)
  assert.equal(view.hasPlan, false)
  assert.equal(view.status, 'idle')
  assert.equal(view.active, null)
  assert.equal(view.version, 4)
  assert.deepEqual(view.guard, { consecutiveRejections: 0, tripped: false, lastKind: null })
  assert.deepEqual(view.timings, [])
  assert.equal(view.observedAt, null)
  assert.equal(definition.wire.viewSchema.parse(view), view)
})

test('a plan becomes current only after a successful tool result', () => {
  const started = event('turn/start', { turn: 1 }, 1_000)
  let state = fold([started])
  const planning = { ...planView(state), turnActive: true }
  assert.equal(planning.hasPlan, false)
  assert.equal(planning.status, 'idle')
  assert.equal(planView(state).approval, null)

  const args = planArgs()
  state = applyPlanEvent(state, callEvent(PLAN_TOOL_NAME, args, 'plan-1', 1_100))
  let view = planView(state)
  assert.equal(view.hasPlan, false)
  assert.equal(view.status, 'idle')
  assert.equal(view.active.name, PLAN_TOOL_NAME)
  assert.equal(view.active.target, '')
  assert.equal(state.pendingPlans.length, 1)

  state = applyPlanEvent(state, resultEvent('plan-1', false, 1_200))
  view = planView(state)
  assert.equal(view.hasPlan, true)
  assert.equal(view.approval, 'pending')
  assert.equal(view.planId, 'plan:plan-1')
  assert.equal(view.title, 'Ship the plan')
  assert.equal(view.nodes.length, 3)
  assert.equal(view.status, 'running')
  assert.equal(view.turnNumber, 1)
  assert.equal(view.turnActive, true)
  assert.equal(view.inProgressTitle, 'Ship the plan')
  assert.equal(view.nextPendingTitle, 'Inspect the code')
  assert.equal(view.active, null)
  assert.deepEqual(view.progress, { total: 3, completed: 0, inProgress: 1, pending: 2, blocked: 0, percent: 0 })
  assert.equal(view.updatedAt, 1_200)
})

test('approval state follows the latest successful plan and legacy plans remain readable', () => {
  let state = fold([
    event('turn/start', { turn: 1 }, 1_000),
    callEvent(PLAN_TOOL_NAME, planArgs(), 'proposal', 1_100),
    resultEvent('proposal', false, 1_200),
  ], createPlanState())
  assert.equal(planView(state).approval, 'pending')
  assert.equal(state.plan.approval, 'pending')

  state = fold([
    callEvent(PLAN_TOOL_NAME, planArgs({ approval: 'approved' }), 'confirmed', 1_300),
    resultEvent('confirmed', false, 1_400),
  ], state)
  assert.equal(planView(state).approval, 'approved')
  assert.equal(state.plan.approval, 'approved')

  const legacyPlan = { ...state.plan, approval: undefined }
  const legacyState = { ...state, plan: legacyPlan }
  assert.equal(planView(legacyState).approval, 'approved')

  state = fold([
    callEvent(PLAN_TOOL_NAME, planArgs({ approval: 'pending', title: 'A materially different approach' }), 'revision', 1_500),
    resultEvent('revision', false, 1_600),
  ], state)
  assert.equal(planView(state).approval, 'pending')
  assert.equal(state.plan.approval, 'pending')

  state = applyPlanEvent(state, event('turn/start', { turn: 2 }, 2_000))
  assert.equal(planView(state).approval, null)
})

test('failed or malformed plan attempts never replace the last good plan', () => {
  let state = fold([
    event('turn/start', { turn: 1 }, 1_000),
    callEvent(PLAN_TOOL_NAME, planArgs(), 'good', 1_100),
    resultEvent('good', false, 1_200),
  ], createPlanState())
  const before = planView(state)
  assert.equal(before.hasPlan, true)

  // Failed update with a different tree: the call is visible as activity, then discarded.
  const rejected = planArgs({ title: 'Should not land' })
  state = applyPlanEvent(state, callEvent(PLAN_TOOL_NAME, rejected, 'bad', 1_300))
  assert.equal(planView(state).active.name, PLAN_TOOL_NAME)
  state = applyPlanEvent(state, resultEvent('bad', true, 1_400))
  let view = planView(state)
  assert.equal(view.planId, before.planId)
  assert.equal(view.title, before.title)
  assert.equal(view.active, null)

  // Malformed arguments fail validation in the projection before commit.
  state = applyPlanEvent(state, callEvent(PLAN_TOOL_NAME, { title: 'Broken', nodes: [] }, 'malformed', 1_500))
  state = applyPlanEvent(state, resultEvent('malformed', true, 1_600))
  view = planView(state)
  assert.equal(view.planId, before.planId)
  assert.equal(view.title, before.title)

  // Failed non-plan activity never touches the plan.
  state = applyPlanEvent(state, callEvent('read', { file_path: '/tmp/a.txt' }, 'read-1', 1_700))
  assert.equal(planView(state).active.target, 'a.txt')
  state = applyPlanEvent(state, resultEvent('read-1', true, 1_800))
  assert.equal(planView(state).active, null)
  assert.equal(planView(state).planId, before.planId)
})

test('progress, active tool and lifecycle states track the session', () => {
  let state = fold([event('turn/start', { turn: 1 }, 1_000)])
  const running = planArgs({
    nodes: [
      { id: 'a', title: 'Inspect', status: 'completed' },
      { id: 'b', title: 'Build', status: 'in_progress' },
      { id: 'c', title: 'Verify', status: 'blocked', note: 'Needs credentials' },
    ],
  })
  state = fold([callEvent(PLAN_TOOL_NAME, running, 'p1', 1_100), resultEvent('p1', false, 1_200)], state)
  let view = planView(state)
  assert.equal(view.progress.percent, 33)
  assert.equal(view.progress.blocked, 1)
  assert.equal(view.inProgressTitle, 'Build')
  assert.equal(view.nextPendingTitle, null)

  // Tool call events from real logs carry arguments as a JSON string.
  state = applyPlanEvent(state, callEvent('read', { file_path: 'C:\\repo\\src\\index.js' }, 'r1', 1_300))
  view = planView(state)
  assert.deepEqual(view.active, { callId: 'r1', name: 'read', target: 'index.js', startedAt: 1_300 })
  assert.equal(view.status, 'running')
  state = applyPlanEvent(state, resultEvent('r1', false, 1_400))
  assert.equal(planView(state).active, null)

  const done = planArgs({ nodes: [{ id: 'a', title: 'Only', status: 'completed' }] })
  state = fold([callEvent(PLAN_TOOL_NAME, done, 'p2', 1_500), resultEvent('p2', false, 1_600)], state)
  view = planView(state)
  assert.equal(view.status, 'complete')
  assert.equal(view.progress.percent, 100)

  state = applyPlanEvent(state, event('turn/end', { turn: 1 }, 1_700))
  view = planView(state)
  assert.equal(view.status, 'complete')
  assert.equal(view.turnActive, false)
  assert.equal(view.hasPlan, true)

  // A new task starts with a clean tree and no activity.
  state = applyPlanEvent(state, event('turn/start', { turn: 2 }, 2_000))
  view = planView(state)
  assert.equal(view.hasPlan, false)
  assert.equal(view.turnNumber, 2)
  assert.equal(view.turnActive, true)
  assert.equal(view.nodes.length, 0)
  assert.equal(view.active, null)
})

test('an interrupted turn keeps an incomplete plan and reports it as stopped', () => {
  let state = fold([
    event('turn/start', { turn: 4 }, 1_000),
    callEvent(PLAN_TOOL_NAME, planArgs(), 'p', 1_100),
    resultEvent('p', false, 1_200),
    event('turn/end', { turn: 4 }, 1_300),
  ])
  const view = planView(state)
  assert.equal(view.status, 'stopped')
  assert.equal(view.hasPlan, true)
  assert.equal(view.turnActive, false)
  assert.equal(view.active, null)
})

test('view is cached per state and unchanged events preserve state reference', () => {
  const state = createPlanState()
  assert.equal(planView(state), planView(state))
  assert.equal(applyPlanEvent(state, { type: 'message/delta', data: {} }), state)
  assert.equal(applyPlanEvent(state, event('turn/end', { turn: 1 }, 1_000)), state)
  const next = applyPlanEvent(state, event('turn/start', { turn: 1 }, 1_000))
  assert.notEqual(next, state)
  assert.notEqual(planView(next), planView(state))
})

test('step detail, required tools and substeps survive the success commit into the view', () => {
  const detailed = planArgs({
    nodes: [{
      id: 'build',
      title: 'Build the expandable step',
      status: 'in_progress',
      detail: 'Render the detailed panel under each step.',
      tools: ['apply_patch', 'read'],
      substeps: [
        { title: 'Read the tree renderer', tool: 'read', detail: 'Locate PlanBranch and the CSS row selectors.' },
        { title: 'Patch the component and styles', tool: 'apply_patch' },
        { title: 'Run the test suite', tool: 'pwsh' },
      ],
    }],
  })
  let state = fold([
    event('turn/start', { turn: 1 }, 1_000),
    callEvent(PLAN_TOOL_NAME, detailed, 'details-1', 1_100),
  ])
  assert.equal(planView(state).hasPlan, false)
  state = applyPlanEvent(state, resultEvent('details-1', false, 1_200))
  const view = planView(state)
  assert.equal(view.hasPlan, true)
  assert.deepEqual(view.nodes[0], {
    id: 'build',
    title: 'Build the expandable step',
    status: 'in_progress',
    detail: 'Render the detailed panel under each step.',
    tools: ['apply_patch', 'read'],
    substeps: [
      { title: 'Read the tree renderer', tool: 'read', detail: 'Locate PlanBranch and the CSS row selectors.' },
      { title: 'Patch the component and styles', tool: 'apply_patch' },
      { title: 'Run the test suite', tool: 'pwsh' },
    ],
  })

  // A failed replacement keeps the detailed plan that was already committed.
  state = fold([
    callEvent(PLAN_TOOL_NAME, { title: 'Broken replacement', nodes: [{ id: 'x', title: 'X', status: 'pending', detail: 42 }] }, 'details-2', 1_300),
    resultEvent('details-2', true, 1_400),
  ], state)
  assert.equal(planView(state).planId, 'plan:details-1')
  assert.equal(planView(state).nodes[0].substeps.length, 3)
})

test('step timings start from committed activity, add live elapsed time, and freeze at turn end', () => {
  const timed = planArgs({
    title: 'Timed plan',
    nodes: [
      { id: 'root', title: 'Build', status: 'in_progress', estimateMinutes: 1.5 },
      { id: 'child', title: 'Verify', status: 'pending', parent: 'root', estimateMinutes: 2 },
    ],
  })
  let state = fold([
    event('turn/start', { turn: 1 }, 1_000),
    callEvent(PLAN_TOOL_NAME, timed, 'timed-1', 1_100),
    resultEvent('timed-1', false, 1_200),
  ])
  let view = planView(state)
  assert.deepEqual(view.timings.map(({ id, estimateMs, actualMs, active, overdue, overdueMs, overdueReason, startedAt, endedAt, observedAt }) => ({
    id, estimateMs, actualMs, active, overdue, overdueMs, overdueReason, startedAt, endedAt, observedAt,
  })), [
    { id: 'root', estimateMs: 90_000, actualMs: 0, active: true, overdue: false, overdueMs: 0, overdueReason: null, startedAt: 1_200, endedAt: null, observedAt: 1_200 },
    { id: 'child', estimateMs: 120_000, actualMs: null, active: false, overdue: false, overdueMs: 0, overdueReason: null, startedAt: null, endedAt: null, observedAt: 1_200 },
  ])

  state = applyPlanEvent(state, callEvent('read', { file_path: 'src/timing.js' }, 'read-timed', 1_300))
  view = planView(state)
  assert.equal(view.timings[0].actualMs, 100)
  assert.equal(view.timings[0].active, true)
  assert.equal(view.timings[0].observedAt, 1_300)
  state = applyPlanEvent(state, resultEvent('read-timed', false, 1_450))
  view = planView(state)
  assert.equal(view.timings[0].actualMs, 250)
  assert.equal(view.timings[0].observedAt, 1_450)

  state = applyPlanEvent(state, event('turn/end', { turn: 1 }, 1_700))
  view = planView(state)
  assert.equal(view.timings[0].actualMs, 500)
  assert.equal(view.timings[0].active, false)
  assert.equal(view.timings[0].endedAt, 1_700)
  assert.equal(view.status, 'stopped')
  const frozen = planView(state)
  assert.equal(planView(state), frozen)
})

test('a successful plan update keeps elapsed time and records only a supplied overdue reason', () => {
  const timed = planArgs({
    title: 'Timed updates',
    approval: 'approved',
    nodes: [{ id: 'root', title: 'Build', status: 'in_progress', estimateMinutes: 0.05 }],
  })
  let state = fold([
    event('turn/start', { turn: 1 }, 1_000),
    callEvent(PLAN_TOOL_NAME, timed, 'first', 1_100),
    resultEvent('first', false, 1_200),
  ])
  let view = planView(state)
  assert.equal(view.timings[0].active, true)
  assert.equal(view.timings[0].overdue, false)

  const noReasonYet = planArgs({
    title: 'Timed updates',
    approval: 'approved',
    nodes: [{ id: 'root', title: 'Build', status: 'in_progress', estimateMinutes: 0.05 }],
  })
  state = fold([
    callEvent(PLAN_TOOL_NAME, noReasonYet, 'second', 5_000),
    resultEvent('second', false, 5_200),
  ], state)
  view = planView(state)
  assert.equal(view.timings[0].actualMs, 4_000)
  assert.equal(view.timings[0].overdueMs, 1_000)
  assert.equal(view.timings[0].overdue, true)
  assert.equal(view.timings[0].overdueReason, null)
  assert.equal(view.timings[0].active, true)
  assert.equal(view.approval, 'approved')

  const explained = planArgs({
    title: 'Timed updates',
    approval: 'approved',
    nodes: [{ id: 'root', title: 'Build', status: 'in_progress', estimateMinutes: 0.05, overdueReason: 'Had to repair a generated file.' }],
  })
  state = fold([
    callEvent(PLAN_TOOL_NAME, explained, 'third', 6_000),
    resultEvent('third', false, 6_200),
  ], state)
  view = planView(state)
  assert.equal(view.timings[0].actualMs, 5_000)
  assert.equal(view.timings[0].overdueMs, 2_000)
  assert.equal(view.timings[0].overdueReason, 'Had to repair a generated file.')
  assert.equal(view.approval, 'approved')
})

test('a new turn clears timing state and legacy plans without estimates still produce a view', () => {
  const state = createPlanState()
  const legacyPlan = {
    id: 'plan:legacy', turn: 1, createdAt: 1_000, updatedAt: 1_200, title: 'Legacy',
    approval: 'approved', nodes: [{ id: 'a', title: 'Inspect', status: 'in_progress' }],
  }
  const legacy = planView({ ...state, turnNumber: 1, turnActive: true, plan: legacyPlan, timings: undefined, observedAt: 1_300 })
  assert.equal(legacy.hasPlan, true)
  assert.equal(legacy.timings.length, 1)
  assert.equal(legacy.timings[0].estimateMs, null)
  assert.equal(legacy.timings[0].actualMs, null)
  assert.equal(legacy.timings[0].active, false)
  assert.deepEqual(applyPlanEvent.apply(null, [state, event('turn/start', { turn: 2 }, 2_000)]).timings, [])
})

test('consecutive guard denials are counted from durable tool results and reset on resolution', () => {
  let state = applyPlanEvent(createPlanState(), event('turn/start', { turn: 1 }, 1_000))
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const callId = `denied-${attempt}`
    state = fold([
      callEvent('read', { path: 'notes.txt' }, callId, 1_100 + attempt * 10),
      denialEvent(callId, PLAN_GUARD_REASON, 1_200 + attempt * 10),
    ], state)
    assert.deepEqual(planView(state).guard, {
      consecutiveRejections: attempt,
      tripped: attempt >= 3,
      lastKind: 'no-plan',
    })
  }

  // An allowed context/discovery call is productive, but by itself it does
  // not resolve the gate or cool the breaker.
  state = fold([
    callEvent('compress', {}, 'context-1', 1_300),
    resultEvent('context-1', false, 1_310),
    callEvent('skill', { name: 'dsh-doc' }, 'discovery-1', 1_320),
    resultEvent('discovery-1', false, 1_330),
  ], state)
  assert.equal(planView(state).guard.consecutiveRejections, 3)
  assert.equal(planView(state).guard.tripped, true)

  // Asking the user is the resolution the breaker directs the model to take.
  state = fold([
    callEvent('ask_user_question', { questions: [] }, 'ask-1', 1_400),
    resultEvent('ask-1', false, 1_500),
  ], state)
  assert.deepEqual(planView(state).guard, { consecutiveRejections: 0, tripped: false, lastKind: null })

  // A pending-plan denial streak is also cleared by saving a plan.
  state = fold([
    callEvent(PLAN_TOOL_NAME, planArgs(), 'plan-1', 1_600),
    resultEvent('plan-1', false, 1_610),
  ], state)
  state = fold([
    callEvent('pwsh', { command: 'echo hi' }, 'denied-pending', 1_700),
    denialEvent('denied-pending', PLAN_APPROVAL_REASON, 1_710),
  ], state)
  assert.equal(planView(state).guard.lastKind, 'approval')
  assert.equal(planView(state).guard.consecutiveRejections, 1)
  state = fold([
    callEvent(PLAN_TOOL_NAME, planArgs({ approval: 'approved' }), 'plan-2', 1_800),
    resultEvent('plan-2', false, 1_810),
  ], state)
  assert.deepEqual(planView(state).guard, { consecutiveRejections: 0, tripped: false, lastKind: null })

  // A blocked denial is classified too, and turn end clears transient state.
  const blocked = planArgs({ approval: 'approved', nodes: [{ id: 'b', title: 'Blocked', status: 'blocked', note: 'Missing compiler' }] })
  state = fold([
    callEvent(PLAN_TOOL_NAME, blocked, 'plan-3', 1_900),
    resultEvent('plan-3', false, 1_910),
    callEvent('read', { path: 'notes.txt' }, 'denied-blocked', 1_920),
    denialEvent('denied-blocked', PLAN_BLOCKED_REASON, 1_930),
  ], state)
  assert.equal(planView(state).guard.lastKind, 'blocked')
  state = applyPlanEvent(state, event('turn/end', { turn: 1 }, 2_000))
  assert.deepEqual(planView(state).guard, { consecutiveRejections: 0, tripped: false, lastKind: null })
})

test('guard rejection messages are recognized without misclassifying ordinary tool errors', () => {
  const message = (text, isError = true) => ({ role: 'tool', isError, content: [{ type: 'text', text }] })
  assert.equal(classifyPlanGuardRejection(message(`Error: ${PLAN_GUARD_REASON}`)), 'no-plan')
  assert.equal(classifyPlanGuardRejection(message(`Error: Error: ${PLAN_APPROVAL_REASON}`)), 'approval')
  assert.equal(classifyPlanGuardRejection(message(PLAN_BLOCKED_REASON)), 'blocked')
  assert.equal(classifyPlanGuardRejection(message('Error: Plan guard circuit breaker [approval]: stop retrying')), 'approval')
  assert.equal(classifyPlanGuardRejection(message('Error: command exited with code 1')), null)
  assert.equal(classifyPlanGuardRejection(message(PLAN_GUARD_REASON, false)), null)
  assert.equal(classifyPlanGuardRejection({ role: 'tool', isError: true, content: 'Error: ' + PLAN_GUARD_REASON }), 'no-plan')
  assert.equal(classifyPlanGuardRejection(null), null)
})

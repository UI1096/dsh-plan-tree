import test from 'node:test'
import assert from 'node:assert/strict'

import {
  ALWAYS_ALLOWED_TOOLS,
  CONTEXT_TOOLS,
  DISCOVERY_TOOLS,
  GUARD_REJECTION_THRESHOLD,
  PLAN_APPROVAL_REASON,
  PLAN_BLOCKED_REASON,
  PLAN_GUARD_REASON,
  classifyPlanGuardRejection,
  evaluatePlanGuard,
  isSubagentHeader,
  planGuardCircuitReason,
  planHasBlockedStep,
} from '../lib/guard.js'
import { applyPlanEvent, createPlanState, planView } from '../lib/projection.js'
import { callEvent, denialEvent, event, planArgs, resultEvent } from './helpers.mjs'

const activeState = (turnStartedAt = 2_000) =>
  applyPlanEvent(createPlanState(), event('turn/start', { turn: 1 }, turnStartedAt))

const guard = (name, state, activatedAt = 1_000) =>
  evaluatePlanGuard({ name, state, header: { origin: 'main' }, activatedAt })

const savePlan = (state, args, callId, time = 2_100) =>
  applyPlanEvent(
    applyPlanEvent(state, callEvent('plan_tree', args, callId, time)),
    resultEvent(callId, false, time + 100),
  )

test('isSubagentHeader recognizes delegated sessions only', () => {
  assert.equal(isSubagentHeader({ origin: 'subagent' }), true)
  assert.equal(isSubagentHeader({ origin: 'main', delegationDepth: 1 }), true)
  assert.equal(isSubagentHeader({ origin: 'main', delegationDepth: 0 }), false)
  assert.equal(isSubagentHeader({ origin: 'main' }), false)
  assert.equal(isSubagentHeader(undefined), false)
})

test('allows plan_tree itself and status questions so a model can show a plan and confirm it', () => {
  assert.equal(guard('plan_tree', activeState()), undefined)
  assert.equal(guard('ask_user_question', activeState()), undefined)
  for (const name of ['progress_plan', 'progress_update', 'progress_note', 'progress_run']) {
    assert.equal(guard(name, activeState()), PLAN_GUARD_REASON)
  }
})

test('allows session context tools in every plan state without opening work tools', () => {
  assert.deepEqual(
    [...CONTEXT_TOOLS].sort(),
    ['acp_cache', 'acp_read_original_image', 'acp_status', 'compress', 'decompress', 'search_context', 'todo_write'],
  )
  const noPlan = activeState()
  const pending = savePlan(activeState(), planArgs(), 'p1', 2_100)
  const blocked = savePlan(activeState(4_000), planArgs({
    approval: 'approved',
    nodes: [
      { id: 'inspect', title: 'Inspect the project', status: 'in_progress' },
      { id: 'build', title: 'Build the project', status: 'blocked', note: 'Compiler is missing' },
    ],
  }), 'p2', 4_100)

  for (const name of CONTEXT_TOOLS) {
    assert.equal(guard(name, noPlan), undefined, `${name} must stay available before a plan`)
    assert.equal(guard(name, pending), undefined, `${name} must stay available while confirmation is pending`)
    assert.equal(guard(name, blocked), undefined, `${name} must stay available while a step is blocked`)
  }

  // Context maintenance never authorizes target-system work or clears the gate.
  assert.equal(guard('read', noPlan), PLAN_GUARD_REASON)
  assert.equal(guard('read', pending), PLAN_APPROVAL_REASON)
  assert.equal(guard('read', blocked), PLAN_BLOCKED_REASON)
  assert.equal(guard('progress_update', noPlan), PLAN_GUARD_REASON)
  assert.equal(guard('progress_update', pending), PLAN_APPROVAL_REASON)
  assert.equal(guard('progress_update', blocked), PLAN_BLOCKED_REASON)
})

test('instruction, discovery, and status tools stay available while target work stays gated', () => {
  const noPlan = activeState()
  const pending = savePlan(activeState(), planArgs(), 'p1', 2_100)
  const blocked = savePlan(activeState(4_000), planArgs({
    approval: 'approved',
    nodes: [
      { id: 'inspect', title: 'Inspect the project', status: 'in_progress' },
      { id: 'build', title: 'Build the project', status: 'blocked', note: 'Compiler is missing' },
    ],
  }), 'p2', 4_100)

  assert.deepEqual([...DISCOVERY_TOOLS].sort(), [
    'cordis_inspect', 'get_goal', 'job_list', 'job_output', 'list_agents', 'list_subagent_models',
    'load_workspace_dependencies', 'schedule_list', 'schedule_view', 'skill', 'wait_agent',
  ])
  for (const name of DISCOVERY_TOOLS) {
    assert.equal(ALWAYS_ALLOWED_TOOLS.has(name), true)
    assert.equal(guard(name, noPlan), undefined, `${name} must load instructions/metadata before a plan`)
    assert.equal(guard(name, pending), undefined, `${name} must remain available while confirmation is pending`)
    assert.equal(guard(name, blocked), undefined, `${name} must remain available while a step is blocked`)
  }

  // With full approval these tools still work; a closed gate does not
  // accidentally open target observation, mutation, network, or delegation.
  const workOnlyWhenClosed = [
    'read', 'read_image', 'glob', 'grep', 'write', 'edit', 'apply_patch', 'pwsh',
    'web_search', 'web_fetch', 'cua_run_code', 'subagent', 'subagent_fork', 'workflow',
    'send_message', 'create_goal', 'update_goal', 'job_kill', 'schedule_create',
    'schedule_edit', 'schedule_delete', 'present', 'future_unknown_tool',
  ]
  for (const name of workOnlyWhenClosed) {
    assert.equal(guard(name, noPlan), PLAN_GUARD_REASON, `${name} must stay gated before a plan`)
    assert.equal(guard(name, pending), PLAN_APPROVAL_REASON, `${name} must stay gated while pending`)
    assert.equal(guard(name, blocked), PLAN_BLOCKED_REASON, `${name} must stay gated while blocked`)
  }
})

test('repeated denials of the same closed gate escalate to a circuit breaker without granting approval', () => {
  assert.equal(GUARD_REJECTION_THRESHOLD, 3)
  for (const kind of ['no-plan', 'approval', 'blocked']) {
    assert.match(planGuardCircuitReason(kind), /Stop retrying work tools/)
    assert.match(planGuardCircuitReason(kind), /ask_user_question|end the turn/)
  }

  const initial = activeState()
  const cases = [
    { kind: 'no-plan', state: initial, expected: PLAN_GUARD_REASON },
    { kind: 'approval', state: savePlan(initial, planArgs(), 'p-step', 2_100), expected: PLAN_APPROVAL_REASON },
    {
      kind: 'blocked',
      state: savePlan(initial, planArgs({
        approval: 'approved',
        nodes: [
          { id: 'root', title: 'Build', status: 'in_progress' },
          { id: 'gate', title: 'Use compiler', status: 'blocked', note: 'Missing compiler' },
        ],
      }), 'p-block', 2_100),
      expected: PLAN_BLOCKED_REASON,
    },
  ]

  for (const { kind, expected, state: start } of cases) {
    let state = start
    // Two denials receive normal guidance. The third attempt is escalated.
    for (let attempt = 1; attempt <= GUARD_REJECTION_THRESHOLD; attempt += 1) {
      const reason = guard('read', state)
      if (attempt < GUARD_REJECTION_THRESHOLD) assert.equal(reason, expected)
      else assert.equal(reason, planGuardCircuitReason(kind))
      assert.equal(classifyPlanGuardRejection({ role: 'tool', isError: true, content: [{ type: 'text', text: `Error: ${reason}` }] }), kind)
      const callId = `${kind}-denied-${attempt}`
      state = applyPlanEvent(applyPlanEvent(state, callEvent('read', { path: 'target' }, callId, 2_500 + attempt)), denialEvent(callId, reason, 2_510 + attempt))
    }
    assert.equal(planView(state).guard.tripped, true)
    assert.equal(planView(state).guard.consecutiveRejections, GUARD_REJECTION_THRESHOLD)
    assert.equal(planView(state).guard.lastKind, kind)
    // Even when the breaker is open, allowed planning/communication tools
    // stay available and the plan is still not approved.
    for (const name of ['plan_tree', 'ask_user_question', ...CONTEXT_TOOLS, ...DISCOVERY_TOOLS]) {
      assert.equal(guard(name, state), undefined, `${name} stays available with the breaker open`)
    }
    if (kind === 'approval') assert.equal(state.plan?.approval, 'pending')
    if (kind === 'blocked') assert.equal(planHasBlockedStep(state.plan), true)
  }
})

test('circuit breaker counts prior rejections and resets only on a resolution or new turn', () => {
  let state = activeState()
  const reject = (stateBefore, id, time) => {
    const reason = guard('pwsh', stateBefore)
    return {
      reason,
      state: applyPlanEvent(applyPlanEvent(stateBefore, callEvent('pwsh', { command: 'echo hi' }, id, time)), denialEvent(id, reason, time + 10)),
    }
  }
  let step = reject(state, 'd1', 3_000)
  assert.equal(step.reason, PLAN_GUARD_REASON)
  state = step.state
  step = reject(state, 'd2', 3_100)
  assert.equal(step.reason, PLAN_GUARD_REASON)
  state = step.state
  assert.equal(state.guardRejections, 2)

  // An allowed context tool succeeds but does not cool the breaker.
  state = applyPlanEvent(state, callEvent('compress', {}, 'c1', 3_200))
  state = applyPlanEvent(state, resultEvent('c1', false, 3_210))
  step = reject(state, 'd3', 3_300)
  assert.equal(step.reason, planGuardCircuitReason('no-plan'))
  state = step.state
  assert.equal(planView(state).guard.consecutiveRejections, 3)

  // The directed action: ask the user. The answer/dismissal resets the streak.
  state = applyPlanEvent(state, callEvent('ask_user_question', { questions: [] }, 'ask1', 3_400))
  state = applyPlanEvent(state, resultEvent('ask1', false, 3_500))
  assert.deepEqual(planView(state).guard, { consecutiveRejections: 0, tripped: false, lastKind: null })
  assert.equal(guard('read', state), PLAN_GUARD_REASON)

  // Saving a proposal is a resolution too: new denials are against the
  // approval gate and start at one again.
  state = savePlan(state, planArgs(), 'proposal', 3_600)
  assert.equal(state.guardRejections, 0)
  step = reject(state, 'd4', 3_800)
  assert.equal(step.reason, PLAN_APPROVAL_REASON)
  state = step.state
  assert.equal(planView(state).guard.lastKind, 'approval')

  // A new user message can cool the streak inside the same turn.
  state = applyPlanEvent(state, event('user/message', { text: 'still here?' }, 3_900))
  assert.equal(state.guardRejections, 0)
  // turn/end also clears transient count; the next turn begins at zero.
  state = reject(state, 'd5', 4_000).state
  state = applyPlanEvent(state, event('turn/end', { turn: 1 }, 4_100))
  assert.deepEqual(planView(state).guard, { consecutiveRejections: 0, tripped: false, lastKind: null })
  state = applyPlanEvent(state, event('turn/start', { turn: 2 }, 4_200))
  assert.equal(guard('read', state), PLAN_GUARD_REASON)
})

test('new top-level turns need a saved proposal and explicit approval before work tools', () => {
  const state = activeState()
  const noPlan = guard('read', state)
  assert.equal(noPlan, PLAN_GUARD_REASON)
  assert.match(noPlan, /plan_tree/)
  assert.match(noPlan, /ask the user to confirm/)

  // A plan tool call in flight is not enough: its successful result must commit.
  let pending = applyPlanEvent(state, callEvent('plan_tree', planArgs(), 'p1', 2_100))
  assert.equal(guard('read', pending), PLAN_GUARD_REASON)
  pending = applyPlanEvent(pending, resultEvent('p1', false, 2_200))
  assert.equal(pending.plan.approval, 'pending')

  // Saving the proposal shows it in the sidebar, but does not authorize work.
  assert.equal(guard('read', pending), PLAN_APPROVAL_REASON)
  assert.equal(guard('pwsh', pending), PLAN_APPROVAL_REASON)
  assert.match(PLAN_APPROVAL_REASON, /explicit confirmation/)
  assert.match(PLAN_APPROVAL_REASON, /approval:"approved"/)
  assert.equal(guard('ask_user_question', pending), undefined)
  assert.equal(guard('plan_tree', pending), undefined)

  // Once the model records the user's explicit yes, work opens for the turn.
  const approved = savePlan(pending, planArgs({ approval: 'approved' }), 'p2', 2_300)
  assert.equal(approved.plan.approval, 'approved')
  for (const name of ['read', 'pwsh', 'apply_patch', 'web_search', 'cua_run_code', 'progress_update']) {
    assert.equal(guard(name, approved), undefined, `${name} should be allowed inside the approved approach`)
  }
})

test('approved scope allows routine updates without repeated prompts; a pending revision closes the gate again', () => {
  let state = savePlan(activeState(), planArgs({ approval: 'approved' }), 'p1', 2_100)
  const progressArgs = planArgs({
    approval: 'approved',
    nodes: [
      { id: 'root', title: 'Ship the plan', status: 'completed' },
      { id: 'a', title: 'Implement the routine step', status: 'in_progress' },
      { id: 'b', title: 'Verify it', status: 'pending' },
    ],
  })
  state = savePlan(state, progressArgs, 'p2', 2_400)
  assert.equal(guard('pwsh', state), undefined)
  assert.equal(guard('apply_patch', state), undefined)

  // A new approach is a proposal again, even if it carries no blocked step.
  const changed = planArgs({
    approval: 'pending',
    title: 'Switch to a different architecture',
    nodes: [
      { id: 'root', title: 'Ship the plan', status: 'completed' },
      { id: 'rewrite', title: 'Rewrite using another framework', status: 'pending' },
    ],
  })
  const revised = savePlan(state, changed, 'p3', 2_700)
  assert.equal(guard('apply_patch', revised), PLAN_APPROVAL_REASON)
  assert.equal(guard('read', revised), PLAN_APPROVAL_REASON)
  assert.equal(guard('plan_tree', revised), undefined)
  assert.equal(guard('ask_user_question', revised), undefined)
})

test('a blocked step stops even an approved plan until the user decides and a revised unblocked plan is approved', () => {
  const blockedArgs = planArgs({
    approval: 'approved',
    nodes: [
      { id: 'root', title: 'Build the project', status: 'in_progress' },
      { id: 'a', title: 'Use the planned compiler', status: 'blocked', note: 'Compiler is not installed; choose a way forward' },
      { id: 'b', title: 'Pending option: use another toolchain', status: 'pending', note: 'Awaiting the user decision' },
    ],
  })
  let state = savePlan(activeState(), blockedArgs, 'p1', 2_100)
  assert.equal(state.plan.approval, 'approved')
  assert.equal(planHasBlockedStep(state.plan), true)
  assert.equal(planHasBlockedStep(planArgs()), false)
  assert.equal(planHasBlockedStep(null), false)

  for (const name of ['read', 'pwsh', 'apply_patch', 'web_search', 'cua_run_code']) {
    assert.equal(guard(name, state), PLAN_BLOCKED_REASON)
  }
  assert.match(PLAN_BLOCKED_REASON, /Only plan_tree, ask_user_question, and session context tools/)
  assert.match(PLAN_BLOCKED_REASON, /compress/)
  assert.match(PLAN_BLOCKED_REASON, /revised unblocked plan with approval:"approved"/)
  // The model can record a change and ask the user, but cannot work while blocked.
  assert.equal(guard('plan_tree', state), undefined)
  assert.equal(guard('ask_user_question', state), undefined)
  // Delegated children are outside the top-level authorization gate.
  assert.equal(evaluatePlanGuard({ name: 'read', state, header: { origin: 'subagent' }, activatedAt: 1_000 }), undefined)

  // A fresh turn starts with no plan and requires a fresh proposal.
  state = applyPlanEvent(state, event('turn/end', { turn: 1 }, 2_300))
  state = applyPlanEvent(state, event('turn/start', { turn: 2 }, 2_400))
  assert.equal(guard('read', state), PLAN_GUARD_REASON)

  // Even after the user authorizes an alternative, the revised unblocked plan
  // must record approval:"approved" before work resumes.
  const pendingAlternative = planArgs({
    approval: 'pending',
    title: 'Use the available local toolchain',
    nodes: [{ id: 'migrate', title: 'Build with the available toolchain', status: 'pending' }],
  })
  state = savePlan(state, pendingAlternative, 'p2', 2_500)
  assert.equal(guard('read', state), PLAN_APPROVAL_REASON)
  const approvedAlternative = planArgs({
    approval: 'approved',
    title: 'Use the available local toolchain',
    nodes: [{ id: 'migrate', title: 'Build with the available toolchain', status: 'in_progress' }],
  })
  state = savePlan(state, approvedAlternative, 'p3', 2_700)
  assert.equal(guard('read', state), undefined)
  assert.equal(guard('pwsh', state), undefined)
})

test('a failed plan attempt leaves the guard closed; the next turn opens it again', () => {
  let state = activeState(2_000)
  state = applyPlanEvent(state, callEvent('plan_tree', planArgs(), 'p1', 2_100))
  state = applyPlanEvent(state, resultEvent('p1', true, 2_200))
  assert.equal(guard('read', state), PLAN_GUARD_REASON)

  state = applyPlanEvent(state, event('turn/end', { turn: 1 }, 2_300))
  assert.equal(guard('read', state), undefined)
  state = applyPlanEvent(state, event('turn/start', { turn: 2 }, 2_400))
  assert.equal(guard('read', state), PLAN_GUARD_REASON)
})

test('grandfathers only the in-flight turn and legacy plans without an approval field', () => {
  const oldTurn = activeState(1_000)
  assert.equal(guard('read', oldTurn, 1_500), undefined)
  const next = applyPlanEvent(oldTurn, event('turn/start', { turn: 2 }, 1_600))
  assert.equal(guard('read', next, 1_500), PLAN_GUARD_REASON)
  // Equal timestamps are not older than activation, so the guard stays on.
  assert.equal(guard('read', activeState(1_500), 1_500), PLAN_GUARD_REASON)

  // A plan stored by an older plugin version lacks `approval`. Its
  // grandfathered in-flight turn keeps working; a new turn does not inherit it.
  const saved = savePlan(oldTurn, planArgs({ approval: 'approved' }), 'legacy', 1_100)
  const legacy = { ...saved, plan: { ...saved.plan, approval: undefined } }
  assert.equal(guard('read', legacy, 1_500), undefined)
  assert.equal(guard('read', legacy, 1_000), PLAN_APPROVAL_REASON)
  const nextAfterLegacy = applyPlanEvent(legacy, event('turn/start', { turn: 2 }, 1_600))
  assert.equal(guard('read', nextAfterLegacy, 1_500), PLAN_GUARD_REASON)

  // A plan explicitly submitted as pending after reload is never grandfathered:
  // it is a fresh proposal and must be confirmed.
  const reloaded = savePlan(oldTurn, planArgs({ approval: 'pending' }), 'fresh-proposal', 1_200)
  assert.equal(reloaded.turnStartedAt < 1_500, true)
  assert.equal(guard('read', reloaded, 1_500), PLAN_APPROVAL_REASON)
})

test('never guards subagents, idle sessions, or missing projection state', () => {
  assert.equal(guard('read', activeState(), 1_000), PLAN_GUARD_REASON)
  assert.equal(evaluatePlanGuard({ name: 'read', state: activeState(), header: { origin: 'subagent' }, activatedAt: 1_000 }), undefined)
  assert.equal(evaluatePlanGuard({ name: 'read', state: activeState(), header: { delegationDepth: 2 }, activatedAt: 1_000 }), undefined)
  assert.equal(evaluatePlanGuard({ name: 'read', state: createPlanState(), header: {}, activatedAt: 1_000 }), undefined)
  assert.equal(evaluatePlanGuard({ name: 'read', state: null, header: {}, activatedAt: 1_000 }), undefined)
  assert.equal(evaluatePlanGuard({ name: 'read', state: { turnActive: true, turnNumber: null }, header: {}, activatedAt: 1_000 }), undefined)

  const ended = applyPlanEvent(activeState(), event('turn/end', { turn: 1 }, 3_000))
  assert.equal(evaluatePlanGuard({ name: 'read', state: ended, header: {}, activatedAt: 1_000 }), undefined)
})

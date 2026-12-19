import test from 'node:test'
import assert from 'node:assert/strict'

import {
  PLAN_APPROVAL_REASON,
  PLAN_BLOCKED_REASON,
  PLAN_GUARD_REASON,
  evaluatePlanGuard,
  isSubagentHeader,
  planHasBlockedStep,
} from '../lib/guard.js'
import { applyPlanEvent, createPlanState } from '../lib/projection.js'
import { callEvent, event, planArgs, resultEvent } from './helpers.mjs'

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
  assert.match(PLAN_BLOCKED_REASON, /Only plan_tree and ask_user_question/)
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

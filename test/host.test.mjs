import test from 'node:test'
import assert from 'node:assert/strict'

import * as host from '../index.js'
import { applyPlanEvent, createPlanState, planView } from '../lib/projection.js'
import { PLAN_TOOL_NAME } from '../lib/plan.js'
import { PLAN_APPROVAL_REASON, PLAN_BLOCKED_REASON, PLAN_GUARD_REASON } from '../lib/guard.js'
import { callEvent, event, planArgs, resultEvent } from './helpers.mjs'

function createHostHarness() {
  const registrations = { tools: [], guards: [], sections: [], definitions: [], cleanups: [] }
  const states = new Map()
  const tools = {
    register(definition) { registrations.tools.push(definition); return () => {} },
    guard(predicate) { registrations.guards.push(predicate); return () => {} },
  }
  const ctx = {
    tools,
    systemPrompt: { section(section) { registrations.sections.push(section); return () => {} } },
    sessionProjections: {
      async register(definition) {
        registrations.definitions.push(definition)
        return { stateOf(session) { return states.get(session) } }
      },
    },
    effect(fn) { const dispose = fn(); registrations.cleanups.push(dispose); return dispose },
  }
  return { ctx, registrations, states }
}

async function setup() {
  const harness = createHostHarness()
  await host.apply(harness.ctx)
  return harness
}

test('host plugin registers one tool, one policy prompt, one projection and one guard', async () => {
  const { registrations } = await setup()
  assert.equal(host.name, 'plan-tree')
  assert.deepEqual(host.inject, ['tools', 'systemPrompt', 'sessionProjections'])
  assert.equal(registrations.tools.length, 1)
  assert.equal(registrations.tools[0].name, PLAN_TOOL_NAME)
  assert.equal(registrations.tools[0].host, 'independent')
  assert.equal(registrations.tools[0].parameters.additionalProperties, false)
  assert.equal(registrations.tools[0].output.schema.type, 'object')
  assert.equal(registrations.sections.length, 1)
  assert.match(registrations.sections[0].text, /plan_tree/)
  assert.equal(registrations.sections[0].interpolate, false)
  assert.equal(registrations.sections[0].order, 510)
  assert.equal(registrations.definitions.length, 1)
  assert.equal(registrations.definitions[0].key, 'plan_tree')
  assert.equal(registrations.guards.length, 1)
  // tools.register and systemPrompt.section both return disposers wrapped by
  // ctx.effect; tools.guard registers itself inside the real runtime.
  assert.ok(registrations.cleanups.length >= 2)
})

test('registered tool normalizes input, reports counts and renders a compact result', async () => {
  const { registrations } = await setup()
  const tool = registrations.tools[0]
  const args = planArgs({
    nodes: [
      { id: 'a', title: 'Done', status: 'completed' },
      { id: 'b', title: 'Now', status: 'in_progress' },
      { id: 'c', title: 'Blocked', status: 'blocked' },
      { id: 'd', title: 'Later', status: 'pending' },
    ],
  })
  const value = tool.execute(args)
  assert.deepEqual(value.counts, { total: 4, completed: 1, inProgress: 1, pending: 1, blocked: 1 })
  assert.equal(value.title, args.title)
  assert.equal(value.approval, 'pending')
  assert.equal(value.nodes.length, 4)
  assert.throws(() => tool.execute({ title: 'Broken', nodes: [] }), /Invalid plan_tree input: nodes must contain at least one step/)
  assert.throws(() => tool.execute({ title: 'Broken', nodes: [{ id: 'a', title: 'A', status: 'nope' }] }), /Invalid plan_tree input/)
  const blocks = tool.output.render(args, value)
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].type, 'text')
  assert.match(blocks[0].text, /^Plan saved \(pending confirmation\): Ship the plan \(1\/4 completed, 1 in progress, 1 pending, 1 blocked\)/)
  assert.match(blocks[0].text, /A step is blocked, so stop before deviating or improvising/)
  assert.match(blocks[0].text, /explain what is missing or has changed, and present concrete options/)
  assert.match(blocks[0].text, /session context tools \(such as compress\) are allowed now/)
  assert.match(blocks[0].text, /revised unblocked plan with approval:"approved"/)
  assert.doesNotMatch(blocks[0].text, /Continue with the first unfinished step/)

  const normalArgs = planArgs()
  const normalValue = tool.execute(normalArgs)
  assert.equal(normalValue.approval, 'pending')
  const normalBlocks = tool.output.render(normalArgs, normalValue)
  assert.match(normalBlocks[0].text, /^Plan saved \(pending confirmation\): Ship the plan/)
  assert.match(normalBlocks[0].text, /waiting for the user's confirmation/)
  assert.match(normalBlocks[0].text, /Do not call work tools yet/)
  assert.match(normalBlocks[0].text, /ask the user to confirm/)
  assert.match(normalBlocks[0].text, /ask_user_question now/)
  assert.match(normalBlocks[0].text, /Session context tools such as compress remain available/)
  assert.match(normalBlocks[0].text, /Never retry a refused work tool/)
  assert.match(normalBlocks[0].text, /approval:"approved"/)
  assert.doesNotMatch(normalBlocks[0].text, /Continue with the first unfinished step/)

  const approvedArgs = planArgs({ approval: 'approved' })
  const approvedValue = tool.execute(approvedArgs)
  assert.equal(approvedValue.approval, 'approved')
  const approvedBlocks = tool.output.render(approvedArgs, approvedValue)
  assert.match(approvedBlocks[0].text, /^Plan saved \(approved\): Ship the plan/)
  assert.match(approvedBlocks[0].text, /The user has confirmed this approach\. Continue with the first unfinished step directly/)
  assert.match(approvedBlocks[0].text, /already-installed local tools such as the existing compiler/)
  assert.match(approvedBlocks[0].text, /needs no further confirmation/)
  assert.match(approvedBlocks[0].text, /material deviation is needed or a prerequisite is missing/)
  assert.match(approvedBlocks[0].text, /approval:"pending"/)
})

test('installed guard blocks work before a plan and opens after a successful plan result', async () => {
  const { registrations, states } = await setup()
  const guard = registrations.guards[0]
  const session = { header: { origin: 'main' }, id: 's1' }
  const future = Date.now() + 60_000
  let state = applyPlanEvent(createPlanState(), event('turn/start', { turn: 1 }, future))
  states.set(session, state)

  // The guard reads the projection state owned by the host.
  const denied = guard({ name: 'read', agent: { session } })
  assert.equal(denied, PLAN_GUARD_REASON)
  assert.match(denied, /Call plan_tree first with your proposed approach/)
  assert.equal(guard({ name: PLAN_TOOL_NAME, agent: { session } }), undefined)
  // Asking the user is communication, not work. Removed Progress Tree tools
  // have no special treatment.
  assert.equal(guard({ name: 'ask_user_question', agent: { session } }), undefined)
  assert.equal(guard({ name: 'compress', agent: { session } }), undefined)
  assert.equal(guard({ name: 'progress_plan', agent: { session } }), denied)
  assert.equal(guard({ name: 'progress_update', agent: { session } }), denied)
  assert.equal(guard({ name: 'read', agent: { session } }), denied)

  state = applyPlanEvent(state, callEvent(PLAN_TOOL_NAME, planArgs(), 'p1', future + 10))
  states.set(session, state)
  assert.equal(typeof guard({ name: 'read', agent: { session } }), 'string')
  state = applyPlanEvent(state, resultEvent('p1', false, future + 20))
  states.set(session, state)
  assert.equal(planView(state).approval, 'pending')
  assert.equal(guard({ name: 'read', agent: { session } }), PLAN_APPROVAL_REASON)
  assert.equal(guard({ name: 'pwsh', agent: { session } }), PLAN_APPROVAL_REASON)
  assert.equal(guard({ name: 'ask_user_question', agent: { session } }), undefined)
  assert.equal(guard({ name: 'compress', agent: { session } }), undefined)
  assert.equal(guard({ name: PLAN_TOOL_NAME, agent: { session } }), undefined)

  // Only recording the user's confirmation opens work tools.
  state = applyPlanEvent(state, callEvent(PLAN_TOOL_NAME, planArgs({ approval: 'approved' }), 'p1-approved', future + 25))
  state = applyPlanEvent(state, resultEvent('p1-approved', false, future + 28))
  states.set(session, state)
  assert.equal(guard({ name: 'read', agent: { session } }), undefined)
  assert.equal(planView(state).hasPlan, true)
  assert.equal(planView(state).approval, 'approved')

  // A blocked step in the approved plan closes the gate again, even though a
  // pending replacement later records the proposed fallback.
  const blockedArgs = planArgs({
    approval: 'approved',
    nodes: [
      { id: 'old', title: 'Old approach', status: 'blocked', note: 'Does not work' },
      { id: 'alt', title: 'Proposed alternative', status: 'pending', note: 'Awaiting authorization' },
    ],
  })
  state = applyPlanEvent(state, callEvent(PLAN_TOOL_NAME, blockedArgs, 'p2', future + 30))
  state = applyPlanEvent(state, resultEvent('p2', false, future + 40))
  states.set(session, state)
  assert.equal(guard({ name: 'read', agent: { session } }), PLAN_BLOCKED_REASON)
  assert.equal(guard({ name: 'pwsh', agent: { session } }), PLAN_BLOCKED_REASON)
  assert.equal(guard({ name: 'ask_user_question', agent: { session } }), undefined)
  assert.equal(guard({ name: 'compress', agent: { session } }), undefined)
  assert.equal(guard({ name: PLAN_TOOL_NAME, agent: { session } }), undefined)

  const revised = planArgs({ title: 'Authorized alternative', approval: 'pending', nodes: [{ id: 'alt', title: 'Use the available toolchain', status: 'pending' }] })
  state = applyPlanEvent(state, callEvent(PLAN_TOOL_NAME, revised, 'p3', future + 50))
  state = applyPlanEvent(state, resultEvent('p3', false, future + 60))
  states.set(session, state)
  assert.equal(guard({ name: 'read', agent: { session } }), PLAN_APPROVAL_REASON)

  const approvedRevised = planArgs({ title: 'Authorized alternative', approval: 'approved', nodes: [{ id: 'alt', title: 'Use the available toolchain', status: 'in_progress' }] })
  state = applyPlanEvent(state, callEvent(PLAN_TOOL_NAME, approvedRevised, 'p4', future + 70))
  state = applyPlanEvent(state, resultEvent('p4', false, future + 80))
  states.set(session, state)
  assert.equal(guard({ name: 'read', agent: { session } }), undefined)
})

test('installed guard fails open for missing execution context or foreign agents', async () => {
  const { registrations, states } = await setup()
  const guard = registrations.guards[0]
  assert.equal(guard({ name: 'read' }), undefined)
  assert.equal(guard({ name: 'read', agent: { session: { header: {}, id: 'unknown' } } }), undefined)

  const child = { header: { origin: 'subagent' }, id: 'child' }
  states.set(child, applyPlanEvent(createPlanState(), event('turn/start', { turn: 1 }, Date.now() + 60_000)))
  assert.equal(guard({ name: 'read', agent: { session: child } }), undefined)
})

test('a projection state that throws does not wedge tool execution', async () => {
  await setup()
  const throwing = {
    header: {},
    id: 'boom',
  }
  // Build a fresh harness whose projection handle throws on lookup.
  const fresh = createHostHarness()
  fresh.ctx.sessionProjections.register = async (definition) => {
    fresh.registrations.definitions.push(definition)
    return { stateOf() { throw new Error('projection not ready') } }
  }
  await host.apply(fresh.ctx)
  assert.equal(fresh.registrations.guards[0]({ name: 'read', agent: { session: throwing } }), undefined)
})

test('an overdue step adds a factual-reason reminder without gating work or changing approval', async () => {
  const { registrations, states } = await setup()
  const tool = registrations.tools[0]
  const now = Date.now()
  const timed = planArgs({
    title: 'Timed work',
    approval: 'approved',
    nodes: [{ id: 'build', title: 'Build the artifact', status: 'in_progress', estimateMinutes: 1 }],
  })
  const session = { header: {}, id: 'timed-session' }
  let state = applyPlanEvent(createPlanState(), event('turn/start', { turn: 1 }, now - 300_000))
  state = applyPlanEvent(state, callEvent(PLAN_TOOL_NAME, timed, 'timed', now - 280_000))
  state = applyPlanEvent(state, resultEvent('timed', false, now - 240_000))
  states.set(session, state)

  const withoutReason = tool.execute(timed, { agent: { session } })
  assert.equal(withoutReason.overdueReview.length, 1)
  assert.equal(withoutReason.overdueReview[0].id, 'build')
  assert.equal(withoutReason.overdueReview[0].title, 'Build the artifact')
  assert.ok(withoutReason.overdueReview[0].actualMinutes >= 4)
  assert.equal(withoutReason.overdueReview[0].estimateMinutes, 1)
  assert.equal(withoutReason.approval, 'approved')
  assert.equal(withoutReason.nodes[0].status, 'in_progress')

  const rendered = tool.output.render(timed, withoutReason)[0].text
  assert.match(rendered, /^Plan saved \(approved\)/)
  assert.match(rendered, /Time check: "Build the artifact" has run 4 min against a 1 min estimate \(3 min over\) and has no overdueReason yet\./)
  assert.match(rendered, /On your next plan_tree update, add a concise, factual overdueReason/)
  assert.match(rendered, /do not stop, do not ask for confirmation, and do not change approval or status just because of it/)
  assert.match(rendered, /Continue with the first unfinished step directly/)
  assert.doesNotMatch(rendered, /waiting for the user's confirmation|Only plan_tree and ask_user_question are allowed/)
})

test('a supplied overdue reason, a generous estimate, or missing telemetry produces no reminder', async () => {
  const { registrations, states } = await setup()
  const tool = registrations.tools[0]
  const now = Date.now()
  const timed = planArgs({
    title: 'Timed work',
    approval: 'approved',
    nodes: [{ id: 'build', title: 'Build the artifact', status: 'in_progress', estimateMinutes: 1 }],
  })
  const session = { header: {}, id: 'timed-session' }
  let state = applyPlanEvent(createPlanState(), event('turn/start', { turn: 1 }, now - 300_000))
  state = applyPlanEvent(state, callEvent(PLAN_TOOL_NAME, timed, 'timed', now - 280_000))
  state = applyPlanEvent(state, resultEvent('timed', false, now - 240_000))
  states.set(session, state)

  const explained = tool.execute(planArgs({
    title: 'Timed work', approval: 'approved',
    nodes: [{ id: 'build', title: 'Build the artifact', status: 'in_progress', estimateMinutes: 1, overdueReason: 'The first compile failed on a missing header; installed it locally and rebuilt.' }],
  }), { agent: { session } })
  assert.deepEqual(explained.overdueReview, [])
  const explainedText = tool.output.render({}, explained)[0].text
  assert.doesNotMatch(explainedText, /Time check:/)
  assert.match(explainedText, /Continue with the first unfinished step directly/)

  const generousSession = { header: {}, id: 'generous-session' }
  const generousArgs = planArgs({
    title: 'Timed work', approval: 'approved',
    nodes: [{ id: 'build', title: 'Build the artifact', status: 'in_progress', estimateMinutes: 10 }],
  })
  let generousState = applyPlanEvent(createPlanState(), event('turn/start', { turn: 1 }, now - 300_000))
  generousState = applyPlanEvent(generousState, callEvent(PLAN_TOOL_NAME, generousArgs, 'generous-timed', now - 280_000))
  generousState = applyPlanEvent(generousState, resultEvent('generous-timed', false, now - 240_000))
  states.set(generousSession, generousState)
  const generous = tool.execute(generousArgs, { agent: { session: generousSession } })
  assert.deepEqual(generous.overdueReview, [])
  assert.doesNotMatch(tool.output.render({}, generous)[0].text, /Time check:/)
  assert.deepEqual(tool.execute(timed).overdueReview, [], 'no execution session means no telemetry')
  assert.deepEqual(tool.execute(timed, { agent: { session: { id: 'unknown' } } }).overdueReview, [])
})

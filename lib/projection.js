/**
 * Pure session projection behind the plan-tree sidebar.
 *
 * Only events already in the session log are folded. A plan becomes current
 * after its tool result succeeds; failed attempts never replace the last good
 * plan. The wire view is cached per state object so unchanged events do not
 * publish a new client snapshot.
 */

import {
  PLAN_NODE_STATUSES,
  PLAN_PROJECTION_KEY,
  PLAN_TOOL_NAME,
  countPlanStatuses,
  normalizePlan,
} from './plan.js'
import { formatToolTarget, parseToolArguments } from './activity.js'
import { GUARD_REJECTION_THRESHOLD, classifyPlanGuardRejection } from './guard.js'
import { buildTimingView, settleTimings, snapshotTimings } from './timing.js'

export const PLAN_VIEW_SCHEMA_VERSION = 4

/** A fresh, JSON-serializable projection state. */
export function createPlanState() {
  return {
    turnNumber: null,
    turnActive: false,
    turnStartedAt: null,
    plan: null,
    pendingPlans: [],
    calls: [],
    timings: [],
    guardRejections: 0,
    lastGuardRejection: null,
    observedAt: null,
  }
}

function tryNormalize(args) {
  try {
    return normalizePlan(args)
  } catch {
    return undefined
  }
}

/**
 * Fold one committed session event.
 *
 * @param {ReturnType<typeof createPlanState>} state
 * @param {{ type: string, seq?: number, time?: number, data?: any }} event
 * @returns {ReturnType<typeof createPlanState>} The same reference when nothing relevant changed.
 */
export function applyPlanEvent(state, event) {
  const data = event?.data
  switch (event?.type) {
    case 'turn/start': {
      const turnNumber = typeof data?.turn === 'number' ? data.turn : null
      const startedAt = typeof event.time === 'number' ? event.time : null
      return {
        turnNumber,
        turnActive: true,
        turnStartedAt: startedAt,
        plan: null,
        pendingPlans: [],
        calls: [],
        timings: [],
        guardRejections: 0,
        lastGuardRejection: null,
        observedAt: startedAt,
      }
    }
    case 'turn/end': {
      if (!state.turnActive && state.calls.length === 0 && state.pendingPlans.length === 0 && !state.guardRejections) return state
      const endedAt = typeof event.time === 'number' ? event.time : null
      return {
        ...state,
        turnActive: false,
        calls: [],
        pendingPlans: [],
        guardRejections: 0,
        lastGuardRejection: null,
        timings: settleTimings(state.timings, state.plan, endedAt),
        observedAt: endedAt ?? state.observedAt,
      }
    }
    case 'user/message': {
      if (!state.guardRejections && state.lastGuardRejection === null) return state
      return { ...state, guardRejections: 0, lastGuardRejection: null }
    }
    case 'tool/call': {
      const name = typeof data?.name === 'string' ? data.name : 'unknown'
      const callId = typeof data?.callId === 'string' ? data.callId : undefined
      if (callId === undefined) return state
      const callTime = typeof event.time === 'number' ? event.time : null
      const args = parseToolArguments(data.arguments)
      const call = {
        callId,
        name,
        target: formatToolTarget(name, args),
        startedAt: typeof event.time === 'number' ? event.time : null,
      }
      const calls = [...state.calls.filter((existing) => existing.callId !== callId), call]
      const observedAt = callTime ?? state.observedAt
      if (name !== PLAN_TOOL_NAME) return { ...state, calls, observedAt }
      const pending = args === undefined ? undefined : tryNormalize(args)
      if (pending === undefined) return { ...state, calls, observedAt }
      return {
        ...state,
        calls,
        observedAt,
        pendingPlans: [
          ...state.pendingPlans.filter((entry) => entry.callId !== callId),
          { callId, plan: pending },
        ],
      }
    }
    case 'tool/result': {
      const message = data?.message
      const callId = typeof message?.toolCallId === 'string' ? message.toolCallId : undefined
      if (callId === undefined) return state
      const pendingEntry = state.pendingPlans.find((entry) => entry.callId === callId)
      const completedCall = state.calls.find((call) => call.callId === callId)
      const rejectionKind = classifyPlanGuardRejection(message)
      const calls = completedCall !== undefined
        ? state.calls.filter((call) => call.callId !== callId)
        : state.calls
      const pendingPlans = pendingEntry === undefined
        ? state.pendingPlans
        : state.pendingPlans.filter((entry) => entry.callId !== callId)
      if (completedCall === undefined && pendingEntry === undefined && rejectionKind === null) return state

      const resultTime = typeof event.time === 'number' ? event.time : null
      const observedAt = resultTime ?? state.observedAt
      let plan = state.plan
      let timings = state.timings
      let guardRejections = state.guardRejections ?? 0
      let lastGuardRejection = state.lastGuardRejection ?? null
      if (rejectionKind !== null) {
        guardRejections += 1
        lastGuardRejection = rejectionKind
      } else if (pendingEntry !== undefined || completedCall?.name === 'ask_user_question') {
        // A saved plan (including a newly approved one), a rejected plan
        // validation attempt, or an answered/dismissed question breaks the
        // denial streak. Allowed context/discovery calls do not: if the model
        // goes straight back to retrying a closed gate, the breaker stays hot.
        guardRejections = 0
        lastGuardRejection = null
      }
      if (pendingEntry !== undefined && message?.isError !== true) {
        const updatedAt = resultTime ?? state.plan?.updatedAt ?? null
        timings = snapshotTimings(state.timings, state.plan?.nodes ?? [], pendingEntry.plan.nodes, updatedAt)
        plan = {
          id: `plan:${callId}`,
          turn: state.turnNumber,
          createdAt: updatedAt,
          updatedAt,
          title: pendingEntry.plan.title,
          approval: pendingEntry.plan.approval,
          nodes: pendingEntry.plan.nodes,
        }
      }
      return { ...state, calls, pendingPlans, plan, timings, guardRejections, lastGuardRejection, observedAt }
    }
    default:
      return state
  }
}

const viewCache = new WeakMap()

/**
 * Build the public, JSON-serializable wire view. Repeated calls for the same
 * state return the same object reference (the projection runtime relies on it).
 */
export function planView(state) {
  const cached = viewCache.get(state)
  if (cached !== undefined) return cached

  const plan = state.plan
  const activeCall = state.calls.length > 0 ? state.calls[state.calls.length - 1] : null
  const observedAt = state.observedAt ?? plan?.updatedAt ?? null
  let view
  if (plan === null) {
    view = {
      version: PLAN_VIEW_SCHEMA_VERSION,
      hasPlan: false,
      planId: null,
      title: null,
      approval: null,
      nodes: [],
      timings: [],
      progress: { total: 0, completed: 0, inProgress: 0, pending: 0, blocked: 0, percent: 0 },
      status: 'idle',
      turnNumber: state.turnNumber,
      turnActive: state.turnActive,
      inProgressTitle: null,
      nextPendingTitle: null,
      active: activeCall,
      updatedAt: null,
      observedAt: null,
    }
  } else {
    const counts = countPlanStatuses(plan)
    const percent = counts.total === 0 ? 0 : Math.round((counts.completed / counts.total) * 100)
    const inProgress = plan.nodes.find((node) => node.status === 'in_progress')
    const pending = plan.nodes.find((node) => node.status === 'pending')
    const allDone = counts.completed === counts.total
    let status = 'stopped'
    if (allDone && activeCall === null) status = 'complete'
    else if (state.turnActive) status = 'running'
    view = {
      version: PLAN_VIEW_SCHEMA_VERSION,
      hasPlan: true,
      planId: plan.id,
      title: plan.title,
      // Plans persisted by older versions predate confirmation; treat an
      // in-flight legacy plan as approved rather than locking the live turn.
      approval: plan.approval === 'pending' ? 'pending' : 'approved',
      nodes: plan.nodes,
      timings: buildTimingView(plan.nodes, state.timings, observedAt),
      progress: { ...counts, percent },
      status,
      turnNumber: state.turnNumber,
      turnActive: state.turnActive,
      inProgressTitle: inProgress?.title ?? null,
      nextPendingTitle: pending?.title ?? null,
      active: activeCall,
      updatedAt: plan.updatedAt,
      observedAt,
    }
  }
  const rejections = Number.isFinite(state.guardRejections) && state.guardRejections > 0
    ? Math.floor(state.guardRejections)
    : 0
  view.guard = {
    consecutiveRejections: rejections,
    tripped: rejections >= GUARD_REJECTION_THRESHOLD,
    lastKind: state.lastGuardRejection ?? null,
  }
  viewCache.set(state, view)
  return view
}

/** Duck-typed validator for the projection runtime; state is our own JSON data. */
const unchecked = Object.freeze({ parse: (value) => value })

/** Definition passed to `ctx.sessionProjections.register`. */
export function createPlanProjectionDefinition() {
  return {
    key: PLAN_PROJECTION_KEY,
    stateVersion: 3,
    stateSchema: unchecked,
    init: () => createPlanState(),
    apply: applyPlanEvent,
    wire: {
      viewSchema: unchecked,
      view: planView,
      summary: false,
    },
  }
}

export { PLAN_NODE_STATUSES, PLAN_PROJECTION_KEY, PLAN_TOOL_NAME }

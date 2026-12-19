/**
 * Deterministic show-first, scope-authorization guard for top-level task turns.
 *
 * 1. A task turn needs a saved plan before any work tool.
 * 2. A newly shown plan is only a proposal. Work stays closed until the model
 *    records the user's explicit confirmation with approval: "approved".
 * 3. Once approved, routine execution inside that approach is allowed without
 *    another gate. Any blocked step closes work again until the user responds
 *    and a revised, unblocked plan is approved.
 *
 * A turn that was already in flight when the plugin loaded (or hot-reloaded)
 * is grandfathered only for legacy plans lacking an approval field, so
 * installing or reloading the plugin never bricks the turn that did so.
 */

import { PLAN_TOOL_NAME } from './plan.js'

export const PLAN_GUARD_REASON =
  'This task does not have a plan tree yet. Call plan_tree first with your proposed approach ' +
  '(title, nodes, and approval:"pending" or omitted). Do not execute work yet; after showing the plan, ask the user to confirm it.'

export const PLAN_APPROVAL_REASON =
  'The current plan is awaiting the user\'s explicit confirmation. Do not execute work tools yet. ' +
  'Explain the approach briefly and ask the user to confirm (prefer ask_user_question). ' +
  'Only after the user clearly says yes, call plan_tree with the same plan and approval:"approved", then retry this tool call.'

export const PLAN_BLOCKED_REASON =
  'At least one step in the current plan is blocked. Stop before deviating or improvising. ' +
  'Keep the blocked step in plan_tree with a short note saying what is missing or what has changed, and explain the situation and concrete options to the user. ' +
  'Only plan_tree and ask_user_question are allowed until the user responds. ' +
  'After the user supplies what is missing or authorizes a changed approach, submit the revised unblocked plan with approval:"approved", then retry this work call.'

/**
 * Communication tools that must stay available even before a plan exists or
 * while the plan is blocked. They ask the user for clarification or
 * authorization; they do not execute work.
 */
export const COMMUNICATION_TOOLS = new Set(['ask_user_question'])

/** Whether a plan contains a step that stopped progress. */
export function planHasBlockedStep(plan) {
  return Array.isArray(plan?.nodes) && plan.nodes.some((node) => node?.status === 'blocked')
}

/** Whether the session belongs to a delegated child agent. */
export function isSubagentHeader(header) {
  return header?.origin === 'subagent'
    || (typeof header?.delegationDepth === 'number' && header.delegationDepth > 0)
}

/**
 * Pure guard decision.
 *
 * @param {{ name: string, state: any, header?: any, activatedAt: number }} input
 * @returns {string | undefined} A denial reason, or undefined to allow the call.
 */
export function evaluatePlanGuard({ name, state, header, activatedAt }) {
  if (name === PLAN_TOOL_NAME) return undefined
  if (COMMUNICATION_TOOLS.has(name)) return undefined
  if (isSubagentHeader(header)) return undefined
  if (state === null || typeof state !== 'object') return undefined
  if (state.turnActive !== true || state.turnNumber === null || state.turnNumber === undefined) return undefined

  // Grandfather a turn that started before this plugin instance activated.
  const grandfathered =
    typeof state.turnStartedAt === 'number'
    && typeof activatedAt === 'number'
    && state.turnStartedAt < activatedAt

  if (state.plan !== null && state.plan !== undefined && state.plan.turn === state.turnNumber) {
    // A blocked step is an authorization gate, not a label to clear silently.
    if (planHasBlockedStep(state.plan)) return PLAN_BLOCKED_REASON
    if (state.plan.approval === 'approved') return undefined
    // Plans persisted by older versions have no approval field. Keep their
    // in-flight, grandfathered turn working; every new plan defaults to pending.
    if (state.plan.approval === undefined && grandfathered) return undefined
    return PLAN_APPROVAL_REASON
  }

  return grandfathered ? undefined : PLAN_GUARD_REASON
}

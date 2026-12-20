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

/**
 * Number of rejected calls to the same closed gate (including the current
 * call) at which the denial text switches to the circuit-breaker escalation.
 */
export const GUARD_REJECTION_THRESHOLD = 3

export const PLAN_GUARD_REJECTION_KINDS = Object.freeze(['no-plan', 'approval', 'blocked'])

const GATE_BREAKER_PREFIX = 'Plan guard circuit breaker'

export const PLAN_GUARD_REASON =
  'This task does not have a plan tree yet. Call plan_tree first with your proposed approach ' +
  '(title, nodes, and approval:"pending" or omitted). Do not execute work yet; after showing the plan, use ask_user_question to ask the user to confirm it. ' +
  'Session context tools (compress, decompress, search_context, acp_status, todo_write), skill, and read-only discovery tools remain available; never retry a rejected work tool.'

export const PLAN_APPROVAL_REASON =
  'The current plan is awaiting the user\'s explicit confirmation. Do not execute or retry work tools yet. ' +
  'Session context tools such as compress remain available; if you need one, use it and then immediately ask the user. ' +
  'Otherwise call ask_user_question now with a brief explanation of the approach and a confirmation request. ' +
  'Only after the user clearly says yes, call plan_tree with the same plan and approval:"approved", then retry this tool call.'

export const PLAN_BLOCKED_REASON =
  'At least one step in the current plan is blocked. Stop before deviating or improvising. ' +
  'Keep the blocked step in plan_tree with a short note saying what is missing or what has changed, and explain the situation and concrete options to the user. ' +
  'Only plan_tree, ask_user_question, and session context tools (compress, decompress, search_context, acp_status, todo_write), plus skill and read-only discovery tools, are allowed until the user responds. ' +
  'After the user supplies what is missing or authorizes a changed approach, submit the revised unblocked plan with approval:"approved", then retry this work call.'

/**
 * Communication tools that must stay available even before a plan exists or
 * while the plan is blocked. They ask the user for clarification or
 * authorization; they do not execute work.
 */
export const COMMUNICATION_TOOLS = new Set(['ask_user_question'])

/**
 * Session bookkeeping tools that must stay available in every plan state.
 * They compact or inspect the conversation, update the task list, or read
 * prompt-cache accounting; they never read or modify the user's target system.
 * Blocking these can trap a context-full model in a failed-tool retry loop
 * before it ever reaches ask_user_question.
 */
export const CONTEXT_TOOLS = new Set([
  'compress',
  'decompress',
  'search_context',
  'acp_status',
  'acp_cache',
  'acp_read_original_image',
  'todo_write',
])

/**
 * Tools that only load instructions, inspect harness/agent metadata, or read
 * status of already-running work. They do not start new work, run commands,
 * edit files, send messages, fetch the web, or read the user's target files.
 *
 * Keeping this capability tier separate from work tools prevents models from
 * looping on a denied `skill` (or similar bookkeeping call) while still
 * keeping every action that can observe/change the target behind the gate.
 */
export const DISCOVERY_TOOLS = new Set([
  'skill',
  'load_workspace_dependencies',
  'cordis_inspect',
  'list_agents',
  'wait_agent',
  'list_subagent_models',
  'job_list',
  'job_output',
  'schedule_list',
  'schedule_view',
  'get_goal',
])

/** Every tool category intentionally available in all plan states. */
export const ALWAYS_ALLOWED_TOOLS = new Set([
  ...COMMUNICATION_TOOLS,
  ...CONTEXT_TOOLS,
  ...DISCOVERY_TOOLS,
])

const BREAKER_GUIDANCE = {
  'no-plan':
    'Repeated work calls were denied because this task has no plan yet. Stop retrying work tools: retrying cannot create approval. ' +
    'Call plan_tree once with a pending proposal, then call ask_user_question to ask the user to confirm it.',
  approval:
    'Repeated work calls were denied while the plan is still awaiting the user\'s explicit confirmation. Stop retrying work tools: retrying cannot approve the plan. ' +
    'Call ask_user_question now with a brief explanation and a confirmation request. If the user already explicitly said yes, first save the same plan with approval:"approved".',
  blocked:
    'Repeated work calls were denied because a step is blocked. Stop retrying work tools: retrying cannot resolve the blocker. ' +
    'Call ask_user_question now, or end the turn with a brief explanation of what is missing and the concrete options for the user.',
}

/** Escalated denial returned after repeated attempts against the same gate. */
export function planGuardCircuitReason(kind) {
  const guidance = BREAKER_GUIDANCE[kind]
  if (guidance === undefined) throw new Error(`Unknown plan guard rejection kind: ${kind}`)
  return `${GATE_BREAKER_PREFIX} [${kind}]: ${guidance}`
}

function messageText(message) {
  const content = message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => {
      if (typeof part === 'string') return part
      return part?.type === 'text' && typeof part.text === 'string' ? part.text : ''
    })
    .join('\n')
}

/**
 * Recognize a tool-result message produced by this guard. Used by the session
 * projection to count consecutive denials from the durable event log and by
 * the in-memory breaker to stay compatible with older denial wording.
 *
 * @returns {'no-plan' | 'approval' | 'blocked' | null}
 */
export function classifyPlanGuardRejection(message) {
  if (message?.isError !== true) return null
  let text = messageText(message).trim()
  while (/^Error:\s*/i.test(text)) text = text.replace(/^Error:\s*/i, '')
  const escalated = /^Plan guard circuit breaker \[(no-plan|approval|blocked)\]:/.exec(text)
  if (escalated !== null) return escalated[1]
  if (text.startsWith('This task does not have a plan tree yet.')) return 'no-plan'
  if (text.startsWith('The current plan is awaiting the user\'s explicit confirmation.')) return 'approval'
  if (text.startsWith('At least one step in the current plan is blocked.')) return 'blocked'
  return null
}

function rejectionCount(state) {
  return Number.isFinite(state?.guardRejections) && state.guardRejections > 0
    ? Math.floor(state.guardRejections)
    : 0
}

function deny(kind, reason, state) {
  // The current attempt is another rejection even though its result event has
  // not been committed yet. The second denial still gets the normal guidance;
  // the third and every later one gets the escalation until an allowed
  // resolution (plan_tree/ask_user_question) or a user message resets the run.
  return rejectionCount(state) + 1 >= GUARD_REJECTION_THRESHOLD
    ? planGuardCircuitReason(kind)
    : reason
}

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
  if (ALWAYS_ALLOWED_TOOLS.has(name)) return undefined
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
    if (planHasBlockedStep(state.plan)) return deny('blocked', PLAN_BLOCKED_REASON, state)
    if (state.plan.approval === 'approved') return undefined
    // Plans persisted by older versions have no approval field. Keep their
    // in-flight, grandfathered turn working; every new plan defaults to pending.
    if (state.plan.approval === undefined && grandfathered) return undefined
    return deny('approval', PLAN_APPROVAL_REASON, state)
  }

  return grandfathered ? undefined : deny('no-plan', PLAN_GUARD_REASON, state)
}

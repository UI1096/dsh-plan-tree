/**
 * DSH plan-tree bundle (host entry).
 *
 * Three cooperating pieces share one source of truth:
 * - a `plan_tree` tool writes the canonical tree into the session log;
 * - a session projection derives what the sidebar shows (including concise
 *   live activity from tool/call and tool/result events);
 * - a system-prompt section and a small tool guard make showing the intended
 *   approach and getting one confirmation the start of every top-level task.
 *
 * After confirmation, routine work within the confirmed approach proceeds
 * without repeated gates. A material deviation or a blocker closes the gate
 * again until the user decides and a revised plan is approved.
 */

import {
  PLAN_NODE_STATUSES,
  PLAN_OUTPUT_SCHEMA,
  PLAN_PARAMETERS_SCHEMA,
  PLAN_POLICY_ORDER,
  PLAN_POLICY_SECTION,
  PLAN_POLICY_TEXT,
  PLAN_TOOL_DESCRIPTION,
  PLAN_TOOL_NAME,
  PlanValidationError,
  countPlanStatuses,
  normalizePlan,
} from './lib/plan.js'
import { createPlanProjectionDefinition } from './lib/projection.js'
import { evaluatePlanGuard } from './lib/guard.js'
import { overdueReview } from './lib/timing.js'

export const name = 'plan-tree'
export const inject = ['tools', 'systemPrompt', 'sessionProjections']

/**
 * @param {any} ctx - Plugin context (loosely typed so the bundle needs no build step).
 */
export async function apply(ctx) {
  // Turns that started before this instant are grandfathered by the guard.
  // This makes installing/reloading mid-turn safe while still enforcing the
  // next task that starts.
  const activatedAt = Date.now()
  const projection = await ctx.sessionProjections.register(createPlanProjectionDefinition())

  ctx.effect(() => ctx.tools.register({
    name: PLAN_TOOL_NAME,
    description: PLAN_TOOL_DESCRIPTION,
    parameters: PLAN_PARAMETERS_SCHEMA,
    host: 'independent',
    output: {
      schema: PLAN_OUTPUT_SCHEMA,
      render: (_args, value) => {
        const counts = value.counts
        const parts = [`${counts.completed}/${counts.total} completed`]
        if (counts.inProgress > 0) parts.push(`${counts.inProgress} in progress`)
        if (counts.pending > 0) parts.push(`${counts.pending} pending`)
        if (counts.blocked > 0) parts.push(`${counts.blocked} blocked`)
        const approved = value.approval === 'approved'
        const summary = `Plan saved (${approved ? 'approved' : 'pending confirmation'}): ${value.title} (${parts.join(', ')}).`
        let guidance
        if (counts.blocked > 0) {
          guidance = 'The sidebar now shows this tree. A step is blocked, so stop before deviating or improvising. ' +
            'Keep the blocked step with a short note, explain what is missing or has changed, and present concrete options to the user. ' +
            'Only plan_tree, ask_user_question, and session context tools (such as compress) are allowed now, together with skill and read-only discovery tools; if you need one, use it and then immediately ask the user with ask_user_question. ' +
            'Never retry a refused work call; repeated denials escalate to a circuit-breaker stop. ' +
            'Wait for the user\'s explicit response; ' +
            'after they supply what is missing or authorize a changed approach, submit the revised unblocked plan with approval:"approved", then continue.'
        } else if (!approved) {
          guidance = 'The sidebar shows this proposal and is waiting for the user\'s confirmation. Do not call work tools yet. ' +
            'Briefly explain the approach and ask the user to confirm with ask_user_question now, then wait. ' +
            'Session context tools such as compress remain available, as do skill and read-only discovery tools; if you need one, use it once and then immediately ask. ' +
            'Repeatedly calling a denied work tool escalates to a circuit-breaker stop and still never grants approval. ' +
            'Never retry a refused work tool. ' +
            'Only after the user explicitly says yes, call plan_tree again with the same plan and approval:"approved"; then continue.'
        } else {
          guidance = 'The user has confirmed this approach. Continue with the first unfinished step directly; ' +
            'routine execution within this confirmed approach, including using already-installed local tools such as the existing compiler, needs no further confirmation. ' +
            'Keep the full tree updated with approval:"approved" while progress stays within this scope. ' +
            'Confirm again only if a material deviation is needed or a prerequisite is missing: stop before deviating, ' +
            'submit the revised plan with approval:"pending" and the affected step blocked, explain the situation and options, and ask the user.'
        }
        const review = Array.isArray(value.overdueReview) ? value.overdueReview : []
        const formatting = (minutes) => (Math.round(minutes * 10) / 10).toString()
        let timingGuidance = ''
        if (review.length > 0) {
          const alerts = review.map((item) =>
            `"${item.title}" has run ${formatting(item.actualMinutes)} min against a ${formatting(item.estimateMinutes)} min estimate ` +
            `(${formatting(item.overdueMinutes)} min over) and has no overdueReason yet.`).join(' ')
          timingGuidance = ` Time check: ${alerts} On your next plan_tree update, add a concise, factual overdueReason ` +
            'to each such step explaining what actually caused the extra time. An overrun alone is informational: ' +
            'do not stop, do not ask for confirmation, and do not change approval or status just because of it.'
        }
        const text = `${summary} ${guidance}${timingGuidance}`
        return [{ type: 'text', text }]
      },
    },
    execute(args, exec) {
      let plan
      try {
        plan = normalizePlan(args)
      } catch (error) {
        if (error instanceof PlanValidationError) throw new Error(`Invalid plan_tree input: ${error.message}`)
        throw error
      }
      // The previous projection is still intact while this tool body runs, so
      // compare against it to remind the model when an overrun needs a cause.
      // Telemetry must never break a plan update; without a session we simply
      // return no timing reminders.
      let review = []
      try {
        const session = exec?.agent?.session
        if (session !== undefined) {
          const state = projection.stateOf(session)
          if (state?.plan && state.turnActive) {
            review = overdueReview(state.plan.nodes, state.timings, plan.nodes, Date.now())
          }
        }
      } catch {
        review = []
      }
      return { ...plan, counts: countPlanStatuses(plan), overdueReview: review }
    },
  }), 'plan-tree: tool')

  ctx.effect(() => ctx.systemPrompt.section({
    name: PLAN_POLICY_SECTION,
    order: PLAN_POLICY_ORDER,
    text: PLAN_POLICY_TEXT,
    interpolate: false,
  }), 'plan-tree: policy prompt')

  ctx.tools.guard((exec) => {
    const session = exec.agent?.session
    if (session === undefined) return undefined
    let state
    try {
      state = projection.stateOf(session)
    } catch {
      // Projection state may be temporarily unavailable for a brand-new or
      // foreign session. Never wedge the agent because telemetry failed.
      return undefined
    }
    return evaluatePlanGuard({
      name: exec.name,
      state,
      header: session.header,
      activatedAt,
    })
  })
}

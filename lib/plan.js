/**
 * Canonical plan schema shared by the tool and the session projection.
 *
 * The model sends a flat, ordered node list; `parent` turns it into a tree.
 * Keeping one validator for both entry points means a rejected tool call can
 * never become a committed plan, and a stored plan always has the shape the
 * sidebar expects.
 */

export const PLAN_TOOL_NAME = 'plan_tree'
export const PLAN_PROJECTION_KEY = 'plan_tree'
export const PLAN_NODE_STATUSES = Object.freeze(['pending', 'in_progress', 'completed', 'blocked'])
/**
 * Top-level approval state for the current plan.
 *
 * - `pending`: shown to the user; work tools stay closed until they confirm.
 * - `approved`: the user confirmed this approach; routine execution within it
 *   does not need repeated confirmations. A material deviation must submit a
 *   new `pending` plan and ask again.
 *
 * Omitting `approval` on a new plan means `pending`. The model may only send
 * `approved` after the user explicitly confirms the approach.
 */
export const PLAN_APPROVALS = Object.freeze(['pending', 'approved'])

export const PLAN_LIMITS = Object.freeze({
  maxNodes: 80,
  maxTitle: 160,
  maxNodeTitle: 160,
  maxId: 64,
  maxNote: 400,
  maxDetail: 1000,
  maxTools: 12,
  maxToolName: 64,
  maxSubsteps: 12,
  maxSubstepTitle: 160,
  maxSubstepDetail: 600,
  minEstimateMinutes: 0.01,
  maxEstimateMinutes: 1440,
  maxOverdueReason: 500,
})

export class PlanValidationError extends Error {
  constructor(message) {
    super(message)
    this.name = 'PlanValidationError'
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function fail(message) {
  throw new PlanValidationError(message)
}

function assertKnownKeys(value, allowed, where) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      fail(`${where} has unknown field ${JSON.stringify(key)} (allowed: ${allowed.join(', ')})`)
    }
  }
}

function readText(value, where, max, { required = true } = {}) {
  if (typeof value !== 'string') {
    if (!required && value === undefined) return undefined
    fail(`${where} must be a string`)
  }
  const text = value.replace(/\s+/g, ' ').trim()
  if (text.length === 0) {
    if (!required) return undefined
    fail(`${where} must not be empty`)
  }
  if (text.length > max) {
    fail(`${where} is too long (${text.length} characters, maximum ${max}); keep the plan concise`)
  }
  return text
}

/**
 * Validate and canonicalize a `plan_tree` argument.
 *
 * @param {unknown} raw - Untrusted parsed arguments.
 * @returns {{ title: string, approval: 'pending' | 'approved', nodes: Array<{ id: string, title: string, status: string, parent?: string, note?: string, estimateMinutes?: number, overdueReason?: string, detail?: string, tools?: string[], substeps?: Array<{ title: string, detail?: string, tool?: string }> }> }}
 * @throws {PlanValidationError} When the shape, references, or limits are invalid.
 */
export function normalizePlan(raw) {
  if (!isRecord(raw)) fail('plan_tree expects an object with title and nodes')
  assertKnownKeys(raw, ['title', 'nodes', 'approval'], 'plan')

  const title = readText(raw.title, 'title', PLAN_LIMITS.maxTitle)
  let approval = 'pending'
  if (raw.approval !== undefined) {
    if (typeof raw.approval !== 'string' || !PLAN_APPROVALS.includes(raw.approval)) {
      fail(`approval must be one of: ${PLAN_APPROVALS.join(', ')}`)
    }
    approval = raw.approval
  }
  if (!Array.isArray(raw.nodes)) fail('nodes must be an array')
  if (raw.nodes.length === 0) fail('nodes must contain at least one step')
  if (raw.nodes.length > PLAN_LIMITS.maxNodes) {
    fail(`nodes has ${raw.nodes.length} steps; maximum is ${PLAN_LIMITS.maxNodes}. Group related details under parent steps.`)
  }

  const ids = new Set()
  const nodes = []
  for (const [index, candidate] of raw.nodes.entries()) {
    const where = `nodes[${index}]`
    if (!isRecord(candidate)) fail(`${where} must be an object`)
    assertKnownKeys(candidate, ['id', 'title', 'status', 'parent', 'note', 'estimateMinutes', 'overdueReason', 'detail', 'tools', 'substeps'], where)

    const id = readText(candidate.id, `${where}.id`, PLAN_LIMITS.maxId)
    if (ids.has(id)) fail(`${where}.id duplicates ${JSON.stringify(id)}; every step needs a unique id`)
    ids.add(id)

    const nodeTitle = readText(candidate.title, `${where}.title`, PLAN_LIMITS.maxNodeTitle)
    if (!PLAN_NODE_STATUSES.includes(candidate.status)) {
      fail(`${where}.status must be one of: ${PLAN_NODE_STATUSES.join(', ')}`)
    }
    if (candidate.parent !== undefined && typeof candidate.parent !== 'string') {
      fail(`${where}.parent must be the id of another step`)
    }
    const parent = candidate.parent === undefined
      ? undefined
      : readText(candidate.parent, `${where}.parent`, PLAN_LIMITS.maxId)
    const note = candidate.note === undefined
      ? undefined
      : readText(candidate.note, `${where}.note`, PLAN_LIMITS.maxNote, { required: false })

    let estimateMinutes
    if (candidate.estimateMinutes !== undefined) {
      if (typeof candidate.estimateMinutes !== 'number' || !Number.isFinite(candidate.estimateMinutes)) {
        fail(`${where}.estimateMinutes must be a positive number of minutes`)
      }
      if (candidate.estimateMinutes < PLAN_LIMITS.minEstimateMinutes || candidate.estimateMinutes > PLAN_LIMITS.maxEstimateMinutes) {
        fail(`${where}.estimateMinutes must be between ${PLAN_LIMITS.minEstimateMinutes} and ${PLAN_LIMITS.maxEstimateMinutes} minutes`)
      }
      estimateMinutes = Math.round(candidate.estimateMinutes * 100) / 100
    }
    const overdueReason = candidate.overdueReason === undefined
      ? undefined
      : readText(candidate.overdueReason, `${where}.overdueReason`, PLAN_LIMITS.maxOverdueReason, { required: false })

    const detail = candidate.detail === undefined
      ? undefined
      : readText(candidate.detail, `${where}.detail`, PLAN_LIMITS.maxDetail, { required: false })

    let tools
    if (candidate.tools !== undefined) {
      if (!Array.isArray(candidate.tools)) fail(`${where}.tools must be an array of DSH tool names`)
      if (candidate.tools.length > PLAN_LIMITS.maxTools) {
        fail(`${where}.tools has ${candidate.tools.length} entries; maximum is ${PLAN_LIMITS.maxTools}`)
      }
      const unique = new Set()
      for (const [toolIndex, candidateTool] of candidate.tools.entries()) {
        unique.add(readText(candidateTool, `${where}.tools[${toolIndex}]`, PLAN_LIMITS.maxToolName))
      }
      if (unique.size > 0) tools = [...unique]
    }

    let substeps
    if (candidate.substeps !== undefined) {
      if (!Array.isArray(candidate.substeps)) fail(`${where}.substeps must be an array of detailed actions`)
      if (candidate.substeps.length > PLAN_LIMITS.maxSubsteps) {
        fail(`${where}.substeps has ${candidate.substeps.length} entries; maximum is ${PLAN_LIMITS.maxSubsteps}. Group related actions.`)
      }
      substeps = []
      for (const [stepIndex, candidateStep] of candidate.substeps.entries()) {
        const stepWhere = `${where}.substeps[${stepIndex}]`
        if (!isRecord(candidateStep)) fail(`${stepWhere} must be an object`)
        assertKnownKeys(candidateStep, ['title', 'detail', 'tool'], stepWhere)
        const stepTitle = readText(candidateStep.title, `${stepWhere}.title`, PLAN_LIMITS.maxSubstepTitle)
        const stepDetail = candidateStep.detail === undefined
          ? undefined
          : readText(candidateStep.detail, `${stepWhere}.detail`, PLAN_LIMITS.maxSubstepDetail, { required: false })
        const stepTool = candidateStep.tool === undefined
          ? undefined
          : readText(candidateStep.tool, `${stepWhere}.tool`, PLAN_LIMITS.maxToolName)
        const step = { title: stepTitle }
        if (stepTool !== undefined) step.tool = stepTool
        if (stepDetail !== undefined) step.detail = stepDetail
        substeps.push(step)
      }
      if (substeps.length === 0) substeps = undefined
    }

    const node = { id, title: nodeTitle, status: candidate.status }
    if (parent !== undefined) node.parent = parent
    if (note !== undefined) node.note = note
    if (estimateMinutes !== undefined) node.estimateMinutes = estimateMinutes
    if (overdueReason !== undefined) node.overdueReason = overdueReason
    if (detail !== undefined) node.detail = detail
    if (tools !== undefined) node.tools = tools
    if (substeps !== undefined) node.substeps = substeps
    nodes.push(node)
  }

  const byId = new Map(nodes.map((node) => [node.id, node]))
  for (const node of nodes) {
    if (node.parent === undefined) continue
    if (node.parent === node.id) fail(`step ${JSON.stringify(node.id)} cannot be its own parent`)
    if (!byId.has(node.parent)) {
      fail(`step ${JSON.stringify(node.id)} names missing parent ${JSON.stringify(node.parent)}`)
    }
  }

  // Every parent exists, so following parent links must terminate at a root.
  // A repeated id in one chain means a cycle; reject it instead of hanging the UI.
  for (const node of nodes) {
    const seen = new Set([node.id])
    let cursor = node.parent
    while (cursor !== undefined) {
      if (seen.has(cursor)) fail(`parent links form a cycle at step ${JSON.stringify(cursor)}`)
      seen.add(cursor)
      cursor = byId.get(cursor).parent
    }
  }

  return { title, approval, nodes }
}

/**
 * Count the statuses in a normalized plan.
 * @param {{ nodes: Array<{ status: string }> }} plan
 */
export function countPlanStatuses(plan) {
  const counts = { total: plan.nodes.length, completed: 0, inProgress: 0, pending: 0, blocked: 0 }
  for (const node of plan.nodes) {
    if (node.status === 'completed') counts.completed++
    else if (node.status === 'in_progress') counts.inProgress++
    else if (node.status === 'blocked') counts.blocked++
    else counts.pending++
  }
  return counts
}

const NODE_DETAIL_SCHEMA_PROPERTIES = {
  estimateMinutes: {
    type: 'number',
    description:
      'Best-effort active-work time estimate for this step, in minutes (0.01–1440, decimals allowed). ' +
      'It is a rough planning estimate measured from entering in_progress until leaving it; waiting for the user is not active work.',
  },
  overdueReason: {
    type: 'string',
    description:
      'Only when this step has exceeded estimateMinutes: a concise, factual explanation of what actually caused the extra time, ' +
      'based on real execution events. Do not invent precision or use a generic "took longer" placeholder.',
  },
  detail: {
    type: 'string',
    description: 'What this step actually does: the concrete action, target, and expected outcome. Shown when the user expands the step.',
  },
  tools: {
    type: 'array',
    items: { type: 'string' },
    description: 'DSH tool names this step needs (for example "read", "apply_patch", "pwsh"). List only tools you intend to call.',
  },
  substeps: {
    type: 'array',
    description: 'Optional fine-grained actions inside this step, in execution order. Shown when expanded; use child nodes for phases that need their own tracked status.',
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['title'],
      properties: {
        title: {
          type: 'string',
          description: 'One concrete action (for example "Read normalizePlan and the projection state machine").',
        },
        tool: {
          type: 'string',
          description: 'DSH tool used for this action, if any (for example "read").',
        },
        detail: {
          type: 'string',
          description: 'Optional specifics: what to inspect, change, or verify in this action.',
        },
      },
    },
  },
}

/** JSON Schema used as the model-facing parameters of `plan_tree`. */
export const PLAN_PARAMETERS_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['title', 'nodes'],
  properties: {
    title: {
      type: 'string',
      description: 'A short outcome-focused title for the whole task (for example, "Add sidebar task plan").',
    },
    approval: {
      type: 'string',
      enum: [...PLAN_APPROVALS],
      description:
        'Defaults to pending. pending = show this initial proposal or material revision and wait for the user\'s explicit confirmation; work tools stay locked. ' +
        'approved = the user explicitly confirmed this approach; use only after their yes, then execute routine steps within it directly. ' +
        'If a blocked step or a material deviation appears, submit the revised plan as pending and ask again before continuing.',
    },
    nodes: {
      type: 'array',
      description: 'The complete plan, in display order. Replaces every previous node.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'status', 'estimateMinutes'],
        properties: {
          id: {
            type: 'string',
            description: 'Short unique identifier, stable while this step is updated (for example, "inspect").',
          },
          title: {
            type: 'string',
            description: 'Concise action or outcome for this step, not a restatement of the task.',
          },
          status: {
            type: 'string',
            enum: [...PLAN_NODE_STATUSES],
            description: 'pending | in_progress | completed | blocked.',
          },
          parent: {
            type: 'string',
            description: 'Optional id of the parent step; omit for a top-level step.',
          },
          note: {
            type: 'string',
            description: 'Optional short note: what was found, what is next, or why the step is blocked.',
          },
          ...NODE_DETAIL_SCHEMA_PROPERTIES,
        },
      },
    },
  },
})

/** JSON Schema for the canonical value returned by the tool and committed to state. */
export const PLAN_OUTPUT_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['title', 'approval', 'nodes', 'counts', 'overdueReview'],
  properties: {
    title: { type: 'string' },
    approval: { type: 'string', enum: [...PLAN_APPROVALS] },
    nodes: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'status'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          status: { type: 'string', enum: [...PLAN_NODE_STATUSES] },
          parent: { type: 'string' },
          note: { type: 'string' },
          ...NODE_DETAIL_SCHEMA_PROPERTIES,
        },
      },
    },
    counts: {
      type: 'object',
      additionalProperties: false,
      required: ['total', 'completed', 'inProgress', 'pending', 'blocked'],
      properties: {
        total: { type: 'integer' },
        completed: { type: 'integer' },
        inProgress: { type: 'integer' },
        pending: { type: 'integer' },
        blocked: { type: 'integer' },
      },
    },
    overdueReview: {
      type: 'array',
      description: 'Steps that have exceeded their estimate but still need a factual overdueReason from the model.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'estimateMinutes', 'actualMinutes', 'overdueMinutes'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          estimateMinutes: { type: 'number' },
          actualMinutes: { type: 'number' },
          overdueMinutes: { type: 'number' },
        },
      },
    },
  },
})

export const PLAN_TOOL_DESCRIPTION =
  'Show the user how you intend to execute the task as a complete hierarchical plan tree, and obtain one approval before starting. ' +
  'Call this first, directly (not from code), before any other work tool in every task. ' +
  'A new plan, or any material change to an approved plan, MUST omit approval or set approval:"pending". ' +
  'It is only a proposal: ask the user to confirm (prefer ask_user_question) and wait for their explicit yes. ' +
  'After the user confirms, call plan_tree again with the same plan and approval:"approved"; a guard opens work tools only then. ' +
  'After approval, execute directly within the confirmed approach: use existing local tools/environment (for example the installed compiler) without asking again for routine commands or implementation choices. ' +
  'Before writing new code, a helper, a package, or a subsystem, check existing project implementations, dependencies, installed tools, and DSH capabilities first. Prefer reusing or extending what already fits; if a new implementation is genuinely necessary, state what you checked and why the existing options do not fit. ' +
  'Keep the tree updated with approval:"approved" while the work stays within that scope. ' +
  'Reconfirm only when a material deviation is needed or a prerequisite is missing and the user must decide, supplement resources, or authorize an alternative. ' +
  'Then stop, explain what changed or is missing and the options, and submit the revised plan with approval:"pending". ' +
  'If a step is blocked, keep it blocked until the user responds and a revised plan is approved. ' +
  'For each step give a realistic estimateMinutes, plus detail (what it does), tools (real DSH tool names needed), and substeps (ordered actions with tool and detail). ' +
  'If a step exceeds its estimate, the sidebar shows the actual time and any factual overdueReason you add on your next plan_tree update; an overrun alone never needs user approval and never blocks work. ' +
  'Nodes reference their parent by id; up to 80 nodes. Send the whole plan every time.'

export const PLAN_POLICY_SECTION = 'plan-tree:policy'
export const PLAN_POLICY_ORDER = 510

export const PLAN_POLICY_TEXT = `# Task plan tree: show intent, confirm once, then execute within scope
For every user task that requires work, first show the user how you intend to execute it by creating a plan tree. A greeting or purely social message needs no plan. Subagents may skip this policy.

Use \`plan_tree\` directly as your first tool call in the turn—never through code. It replaces the whole plan in one call and displays the approach in the sidebar. If it is rejected, fix the input and call it again before any other tool. A guard blocks work tools until the plan for this turn is approved. If the request is genuinely ambiguous, \`ask_user_question\` is allowed before planning. Session context tools (\`compress\`, \`decompress\`, \`search_context\`, \`acp_status\`, \`acp_cache\`, \`acp_read_original_image\`, \`todo_write\`), \`skill\`, and read-only discovery/metadata tools (for example \`load_workspace_dependencies\`, \`cordis_inspect\`, \`list_agents\`, \`wait_agent\`, \`job_list\`, \`job_output\`, \`schedule_list\`, \`schedule_view\`, \`get_goal\`) are also always allowed. They only maintain session context, load instructions, or inspect metadata/status; using them never executes work, clears the gate, or grants approval, and is never a reason to skip proposing or confirming the plan. Target-file reads (\`read\`, \`glob\`, \`grep\`, \`read_image\`), network calls, commands, edits, subagent launches, job mutation, scheduling changes, and goal mutation remain work tools.

## 1. Before starting: show how you will do it, then ask for confirmation
- A new plan is a proposal. Call \`plan_tree\` with \`approval:"pending"\` (or omit \`approval\`, which defaults to pending) and mark its steps \`pending\`: nothing is running yet. This makes no tool calls and changes no target system.
- After saving a pending plan, do not start work tools. Use \`ask_user_question\` with a concise confirmation request (recommended) or ask a clear question in your final reply, then wait. A confirmation prompt should restate the goal and approach briefly—not dump the whole plan again—and mention that only material changes will need another decision. Never treat silence, the original request, or your own recommendation as the user's confirmation. Only the user's explicit "yes/proceed" authorizes you to set \`approval:"approved"\`; never self-approve.
- If context maintenance or instruction loading is genuinely needed while work tools are closed, use the allowed context/discovery tool (for example \`compress\` or \`skill\`) first, then immediately ask the user to confirm with \`ask_user_question\`. Do not retry a rejected work tool or treat the guard error as a reason to loop; the confirmation prompt is what the user is waiting for. After three consecutive denials of the same closed gate, expect an escalated circuit-breaker message: stop calling tools, call \`ask_user_question\` once with the decision you need (or give a short final reply), and wait. If context is nearly full, compress first once and then ask; never let a denied tool turn into repeated retries.
- If the user wants changes, revise the tree and keep \`approval:"pending"\`; ask again.

## 2. After confirmation: execute within the confirmed approach without repeatedly asking
- After the user explicitly confirms, call \`plan_tree\` with the same confirmed approach, \`approval:"approved"\`, and the first step \`in_progress\`. The guard then opens work tools for this turn. Continue directly with the first step instead of restating the plan and stopping again.
- Approval covers the plan's approach and its routine execution details. Discover and directly use tools and resources already available locally—for example, run the existing compiler/build tool with normal command-line flags, locate files, read files, run tests, and retry transient failures—without asking separately for each command. Routine status changes, notes, file paths, command options, and small implementation choices that stay inside the confirmed approach do not need a new confirmation.
- Do not reinvent wheels. Before writing new code, search existing project implementations, dependencies, installed tools, and DSH capabilities for a fit; reuse or extend an existing helper, package, subsystem, or tool instead of creating a parallel one. If a new implementation is genuinely necessary, record in the step's \`note\` or \`detail\` what you checked and why the existing options do not fit. This guides your implementation choice; it is not a separate approval gate, and the guard cannot automatically detect semantic duplication.
- While executing within the confirmed approach, keep updating the tree with \`approval:"approved"\`. Mark a step \`completed\` only after its outcome is verified. If all work is finished within scope, finish the task normally.

## 3. Confirm again only for a material deviation or missing prerequisite
- A material deviation changes the user's goal, deliverables, main approach/technology, scope, cost, risk, data handling, or needs a new external account/permission/download/installation/user-provided resource. A missing compiler, runtime, dependency, credential, file, or other prerequisite that prevents carrying out the confirmed approach is also a stop-and-confirm situation. Do not silently switch to another main approach, install extra software, or improvise around a material blocker unless the user already authorized that specific fallback.
- Small routine choices using already-installed local equivalents within the same approach (choosing flags, locating a command, reading extra project files, fixing a typo, rerunning a test) are not material deviations; do them without bothering the user. If required tools or inputs are absent, that is not routine: stop and tell the user.
- Time is not a scope or approval gate. Estimates are rough, best-effort wall-clock minutes; normal variation is expected. If a step exceeds \`estimateMinutes\`, never stop or ask for confirmation merely because it is late—continue the approved work. On your next \`plan_tree\` update, add a concise, factual \`overdueReason\` to that step saying what actually caused the extra time (for example, \"第一次测试失败，修复了两处边界条件后重跑\"). Base it on real events, do not invent precision, and do not use a generic placeholder. Keep the step's status and \`approval\` unchanged unless a separate rule below requires a pause. If no reason has been recorded yet, the sidebar shows that the reason has not been provided; provide it at the next update.
- When a material deviation or missing prerequisite appears: pause before the deviating action. Call \`plan_tree\` with the complete revised tree, \`approval:"pending"\`, and the affected step \`blocked\` with a short \`note\` saying what is missing or why the current route cannot continue. Explain plainly what happened, what changed or is missing, and concrete options (for example: adjust approach, or provide/authorize the missing environment). Use \`ask_user_question\` with clear options or ask in your final reply, then wait for the user's explicit decision.
- While any step is \`blocked\`, a guard rejects work tools. \`plan_tree\`, \`ask_user_question\`, and session context tools (\`compress\`, \`decompress\`, \`search_context\`, \`acp_status\`, \`acp_cache\`, \`acp_read_original_image\`, \`todo_write\`) remain available. So do \`skill\` and read-only discovery/metadata tools. Do not clear or complete a blocked step just to reopen the gate. If the user supplies what was missing without changing the approach, resubmit the unblocked plan with \`approval:"approved"\`; if the user authorizes a different approach, submit the revised plan with \`approval:"approved"\` only after that authorization. If they decline, propose another option or stop as appropriate. Repeated work calls will hit the circuit breaker; stop and ask the user for a decision instead of retrying.

## Plan quality
- Make the plan specific to this task: a short outcome-focused title, then a hierarchical tree. A flat plan is fine for simple work; add child steps only where they clarify real sub-work. Aim for roughly 2–6 top-level steps, not a restatement of the request.
- For coding or implementation work, include an early read-only step to inventory the existing project code, dependencies, installed tools, and DSH capabilities relevant to the request. Prefer extending what already exists over building a parallel implementation, and explain why any new helper, package, or subsystem is necessary.
- Every node has a unique \`id\`, a short \`title\`, a \`status\` (\`pending\`, \`in_progress\`, \`completed\`, or \`blocked\`), and a positive \`estimateMinutes\` (a rough number of minutes of hands-on work from starting that step to finishing it, e.g. \`2\`, \`0.5\`, \`15\`; range 0.01–1440, waiting for the user does not count). Use best-effort estimates based on the work you already expect to do; do not spend extra tool calls just to measure them. Set \`parent\` to another node's id for a child; omit it at the top level. A short \`note\` can record an important finding or blocker. Include \`overdueReason\` only when the step has actually exceeded its estimate, and revise it if the cause changes.
- Make each step useful when the user clicks it. Fill \`detail\` with what the step actually does, where, and its expected outcome. List the real DSH tool names it needs in \`tools\` (for example \`read\`, \`apply_patch\`, \`pwsh\`, \`web_search\`). For work with several concrete actions, add ordered \`substeps\`: each has an action \`title\` and, when applicable, \`tool\` and \`detail\` (what to inspect, change, or verify). Keep them concise and specific, and update them when the plan changes. Use child nodes for phases that need their own tracked status; \`substeps\` are the finer actions inside a step.
- Keep exactly one step \`in_progress\` while working sequentially. After each meaningful tool result, check whether the tree still matches reality. Call \`plan_tree\` with the complete updated tree when starting or finishing a step. Send the whole plan every time, and always include the correct \`approval\` state.
- Always put \`approval\` on every \`plan_tree\` call after the first: \`"approved"\` only while executing a direction the user has explicitly confirmed and that has no pending material change; otherwise \`"pending"\`. Setting it to approved is a factual assertion that the user confirmed this plan—not a shortcut around waiting.
The sidebar shows the plan tree, an approval badge, each step's estimate and (once started) elapsed time, and a concise live summary of the current tool call. When a step runs over its estimate it also shows how long it is over and the factual \`overdueReason\`; that is informational only and never a request for approval. Clicking a step expands its detail, required tools, and detailed substeps.`

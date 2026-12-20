/**
 * Pure, replayable timing for plan steps.
 *
 * The session log is the source of truth: timers advance only when committed
 * events are folded, never when the browser happens to render. A timer starts
 * when a step first enters `in_progress`, accumulates across resumes, and
 * freezes when the step leaves `in_progress` (or the turn ends).
 *
 * An overrun is informational, never an approval state. The model records the
 * cause as prose on its next plan update; nothing here blocks execution.
 */

export const MS_PER_MINUTE = 60_000

function timestamp(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function validTimers(timers) {
  if (!Array.isArray(timers)) return []
  return timers.filter((timer) => timer && typeof timer === 'object' && typeof timer.id === 'string')
}

/**
 * Carry timers across one successful plan snapshot.
 *
 * @param {any[]} previousTimers
 * @param {any[]} previousNodes The committed plan before this update.
 * @param {any[]} nodes The new canonical plan nodes.
 * @param {number | null | undefined} at Commit timestamp.
 * @returns {any[]} Fresh serializable timer records, one per new node.
 */
export function snapshotTimings(previousTimers, previousNodes, nodes, at) {
  const now = timestamp(at)
  const old = new Map(validTimers(previousTimers).map((timer) => [timer.id, timer]))
  const next = []

  for (const node of Array.isArray(nodes) ? nodes : []) {
    const prior = old.get(node.id)
    let startedAt = timestamp(prior?.startedAt)
    let activeSince = timestamp(prior?.activeSince)
    let endedAt = timestamp(prior?.endedAt)
    let accumulatedMs = typeof prior?.accumulatedMs === 'number' && Number.isFinite(prior.accumulatedMs)
      ? Math.max(0, prior.accumulatedMs)
      : 0
    let overdueReason = typeof prior?.overdueReason === 'string' ? prior.overdueReason : null
    if (typeof node.overdueReason === 'string') overdueReason = node.overdueReason

    // Close the currently open interval, if any, at this snapshot's time.
    if (activeSince !== null && now !== null) {
      accumulatedMs += Math.max(0, now - activeSince)
      endedAt = now
    }
    if (activeSince !== null) activeSince = null

    if (node.status === 'in_progress') {
      if (startedAt === null) startedAt = now
      if (activeSince === null) activeSince = now
      endedAt = null
    } else if (startedAt !== null && endedAt === null && now !== null) {
      endedAt = now
    } else if (startedAt === null && endedAt === null && now !== null
      && (node.status === 'completed' || node.status === 'blocked')) {
      // Completed straight from pending: we know when it ended, but cannot
      // honestly claim an active duration because no start was observed.
      endedAt = now
    }

    next.push({ id: node.id, startedAt, activeSince, endedAt, accumulatedMs, overdueReason })
  }
  return next
}

/**
 * Freeze running timers when a turn ends before its plan was finalized.
 * The plan's step statuses are left untouched, so the UI still knows the turn
 * stopped and can show the saved plan as paused.
 */
export function settleTimings(timers, plan, at) {
  const now = timestamp(at)
  if (now === null || !Array.isArray(timers) || !plan || !Array.isArray(plan.nodes)) return timers
  const runningIds = new Set(plan.nodes.filter((node) => node?.status === 'in_progress').map((node) => node.id))
  let changed = false
  const next = timers.map((timer) => {
    if (!timer || !runningIds.has(timer.id) || timestamp(timer.activeSince) === null) return timer
    changed = true
    return {
      ...timer,
      accumulatedMs: Math.max(0, timer.accumulatedMs ?? 0) + Math.max(0, now - timer.activeSince),
      activeSince: null,
      endedAt: now,
    }
  })
  return changed ? next : timers
}

/**
 * Derive the display timing for each node as of `at`. Only an active interval
 * grows beyond `at`; the browser adds that live delta while an interval is open.
 */
export function buildTimingView(nodes, timers, at) {
  const reference = timestamp(at)
  const byId = new Map(validTimers(timers).map((timer) => [timer.id, timer]))
  return (Array.isArray(nodes) ? nodes : []).map((node) => {
    if (!node || typeof node !== 'object') return null
    const timer = byId.get(node.id)
    const estimateMs = typeof node.estimateMinutes === 'number'
      ? Math.round(node.estimateMinutes * MS_PER_MINUTE)
      : null
    let actualMs = null
    let active = false
    if (timer && timestamp(timer.startedAt) !== null) {
      actualMs = Math.max(0, Number.isFinite(timer.accumulatedMs) ? timer.accumulatedMs : 0)
      if (timestamp(timer.activeSince) !== null) {
        active = node.status === 'in_progress'
        if (reference !== null) actualMs += Math.max(0, reference - timer.activeSince)
      }
      actualMs = Math.round(actualMs)
    }
    const overdueMs = estimateMs !== null && actualMs !== null ? Math.max(0, actualMs - estimateMs) : 0
    return {
      id: node.id,
      estimateMs,
      actualMs,
      active,
      overdue: overdueMs > 0,
      overdueMs,
      overdueReason: typeof timer?.overdueReason === 'string' ? timer.overdueReason : null,
      startedAt: timestamp(timer?.startedAt),
      endedAt: timestamp(timer?.endedAt),
      observedAt: reference,
    }
  }).filter(Boolean)
}

/**
 * Report overruns that still lack an explanation so the model can add one on
 * its next plan_tree update. A reason on either the old timer or the submitted
 * replacement counts as supplied.
 */
export function overdueReview(previousNodes, timers, nextNodes, at) {
  const nextById = new Map((Array.isArray(nextNodes) ? nextNodes : []).map((node) => [node.id, node]))
  const view = buildTimingView(previousNodes, timers, at)
  const alerts = []
  for (const timing of view) {
    if (!timing.overdue || timing.overdueReason !== null) continue
    const next = nextById.get(timing.id)
    if (!next) continue
    if (typeof next.overdueReason === 'string' && next.overdueReason.length > 0) continue
    alerts.push({
      id: timing.id,
      title: next.title,
      estimateMinutes: Math.round((timing.estimateMs / MS_PER_MINUTE) * 100) / 100,
      actualMinutes: Math.round((timing.actualMs / MS_PER_MINUTE) * 100) / 100,
      overdueMinutes: Math.round((timing.overdueMs / MS_PER_MINUTE) * 100) / 100,
    })
  }
  return alerts
}

/**
 * Read-only smoke check for a live DSH session log.
 *
 * Usage:
 *   node scripts/verify-session.mjs <path-to-session.v4.jsonl.zstd>
 *
 * Replays the committed event log through the same pure projection that feeds
 * the sidebar. This checks that real `tool/call` and `tool/result` records
 * produce the expected plan view without touching the live session.
 */
import fs from 'node:fs'
import zlib from 'node:zlib'
import { applyPlanEvent, createPlanState, planView } from '../lib/projection.js'

const file = process.argv[2]
if (!file) {
  console.error('usage: node scripts/verify-session.mjs <session.v4.jsonl.zstd>')
  process.exit(2)
}

const raw = zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8')
const records = []
for (const line of raw.split(/\r?\n/)) {
  if (!line.trim()) continue
  try {
    records.push(JSON.parse(line))
  } catch {
    // The live log may end in a partially flushed line; ignore it in this check.
  }
}

let state = createPlanState()
const calls = []
const results = []
for (const event of records) {
  if (event.type === 'tool/call' && event.data?.name === 'plan_tree') {
    calls.push({ seq: event.seq, callId: event.data.callId, time: event.time })
  }
  if (event.type === 'tool/result' && calls.some((call) => call.callId === event.data?.message?.toolCallId)) {
    results.push({
      seq: event.seq,
      callId: event.data.message.toolCallId,
      isError: event.data.message.isError === true,
      text: event.data.message.content?.find((block) => block.type === 'text')?.text ?? '',
    })
  }
  state = applyPlanEvent(state, event)
}

console.log(`Replayed ${records.length} committed records from the session log.`)
console.log(`plan_tree calls: ${calls.length}; results: ${results.length}; failed results: ${results.filter((result) => result.isError).length}`)
for (const result of results) {
  console.log(`  ${result.isError ? 'FAILED' : 'OK'} seq=${result.seq} callId=${result.callId} result=${result.text}`)
}

const view = planView(state)
console.log(`Projection view: hasPlan=${view.hasPlan} approval=${view.approval ?? 'none'} title=${JSON.stringify(view.title)} status=${view.status} progress=${JSON.stringify(view.progress)}`)
console.log(`Sidebar activity: active=${view.active === null ? 'none' : `${view.active.name} · ${view.active.target || '(no target)'}`} current=${JSON.stringify(view.inProgressTitle)} next=${JSON.stringify(view.nextPendingTitle)}`)
if (view.hasPlan) {
  const nodes = view.nodes
  const readable = nodes.filter((node) => typeof node.detail === 'string' && node.detail.length > 0).length
  const tooled = nodes.filter((node) => Array.isArray(node.tools) && node.tools.length > 0).length
  const substeps = nodes.reduce((total, node) => total + (Array.isArray(node.substeps) ? node.substeps.length : 0), 0)
  console.log(`Step details: ${readable}/${nodes.length} nodes with detail, ${tooled} with required tools, ${substeps} substeps in total`)
  const timings = Array.isArray(view.timings) ? view.timings : []
  const estimated = timings.filter((timing) => timing.estimateMs !== null).length
  const running = timings.filter((timing) => timing.active)
  const overdue = timings.filter((timing) => timing.overdue)
  const unexplained = overdue.filter((timing) => timing.overdueReason === null)
  console.log(`Step timing: ${estimated}/${nodes.length} with estimates, ${running.length} running, ${overdue.length} overdue, ${unexplained.length} overdue without a reason`)
  for (const timing of running) console.log(`  running ${timing.id}: ${Math.round(timing.actualMs / 1000)}s actual, observedAt=${timing.observedAt}`)
  for (const timing of overdue) console.log(`  overdue ${timing.id}: ${Math.round(timing.overdueMs / 1000)}s over; reason=${JSON.stringify(timing.overdueReason)}`)
}

if (calls.length > 0) {
  // Historical failed attempts are normal when a model corrects its input.
  // What matters is that the last attempt succeeded and a plan is visible.
  const latest = results.at(-1)
  if (!latest || latest.isError) {
    console.error('Expected the latest plan_tree result to be successful.')
    process.exit(1)
  }
  if (!view.hasPlan) {
    console.error('Expected the replayed projection to contain a plan.')
    process.exit(1)
  }
  console.log('PASS: live session records produce a sidebar plan view.')
} else {
  console.log('No plan_tree call in this session yet (nothing to verify).')
}

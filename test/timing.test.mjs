import test from 'node:test'
import assert from 'node:assert/strict'

import {
  MS_PER_MINUTE,
  buildTimingView,
  overdueReview,
  settleTimings,
  snapshotTimings,
} from '../lib/timing.js'

const node = (id, status, estimateMinutes, extra = {}) => ({ id, title: id, status, estimateMinutes, ...extra })

test('a new plan starts timers only for in-progress steps and pending steps have no fake elapsed time', () => {
  const timers = snapshotTimings([], [], [
    node('build', 'in_progress', 2),
    node('verify', 'pending', 1),
    node('quick', 'completed', 0.5),
    node('blocked', 'blocked', 1, { overdueReason: 'Not started yet.' }),
  ], 1_000)
  assert.deepEqual(timers, [
    { id: 'build', startedAt: 1_000, activeSince: 1_000, endedAt: null, accumulatedMs: 0, overdueReason: null },
    { id: 'verify', startedAt: null, activeSince: null, endedAt: null, accumulatedMs: 0, overdueReason: null },
    { id: 'quick', startedAt: null, activeSince: null, endedAt: 1_000, accumulatedMs: 0, overdueReason: null },
    { id: 'blocked', startedAt: null, activeSince: null, endedAt: 1_000, accumulatedMs: 0, overdueReason: 'Not started yet.' },
  ])

  const view = buildTimingView([
    node('build', 'in_progress', 2),
    node('verify', 'pending', 1),
    node('quick', 'completed', 0.5),
    node('blocked', 'blocked', 1, { overdueReason: 'Not started yet.' }),
  ], timers, 1_750)
  assert.deepEqual(view.map(({ id, estimateMs, actualMs, active, overdue, overdueMs, overdueReason, startedAt, endedAt }) => ({
    id, estimateMs, actualMs, active, overdue, overdueMs, overdueReason, startedAt, endedAt,
  })), [
    { id: 'build', estimateMs: 120_000, actualMs: 750, active: true, overdue: false, overdueMs: 0, overdueReason: null, startedAt: 1_000, endedAt: null },
    { id: 'verify', estimateMs: 60_000, actualMs: null, active: false, overdue: false, overdueMs: 0, overdueReason: null, startedAt: null, endedAt: null },
    { id: 'quick', estimateMs: 30_000, actualMs: null, active: false, overdue: false, overdueMs: 0, overdueReason: null, startedAt: null, endedAt: 1_000 },
    { id: 'blocked', estimateMs: 60_000, actualMs: null, active: false, overdue: false, overdueMs: 0, overdueReason: 'Not started yet.', startedAt: null, endedAt: 1_000 },
  ])
})

test('elapsed time accumulates across pause and resume and never accrues for pending or completed steps', () => {
  const nodes = [
    node('a', 'in_progress', 0.05),
    node('b', 'pending', 1),
  ]
  let timers = snapshotTimings([], [], nodes, 1_000)
  timers = snapshotTimings(timers, nodes, [node('a', 'in_progress', 0.05), node('b', 'in_progress', 1)], 2_000)
  assert.equal(timers[0].accumulatedMs, 1_000)
  assert.equal(timers[0].activeSince, 2_000)
  assert.equal(timers[1].startedAt, 2_000)
  assert.equal(timers[1].activeSince, 2_000)

  timers = snapshotTimings(timers, [], [node('a', 'pending', 0.05), node('b', 'pending', 1)], 2_500)
  assert.equal(timers[0].accumulatedMs, 1_500)
  assert.equal(timers[0].activeSince, null)
  assert.equal(timers[0].endedAt, 2_500)
  assert.equal(timers[1].accumulatedMs, 500)
  assert.equal(buildTimingView([node('a', 'pending', 0.05), node('b', 'pending', 1)], timers, 99_000)[0].actualMs, 1_500)

  timers = snapshotTimings(timers, [], [node('a', 'in_progress', 0.05), node('b', 'pending', 1)], 4_000)
  assert.equal(timers[0].accumulatedMs, 1_500)
  assert.equal(timers[0].activeSince, 4_000)
  assert.equal(timers[0].endedAt, null)
  assert.equal(buildTimingView([node('a', 'in_progress', 0.05), node('b', 'pending', 1)], timers, 4_750)[0].actualMs, 2_250)

  timers = snapshotTimings(timers, [], [node('a', 'completed', 0.05), node('b', 'pending', 1)], 5_000)
  assert.equal(timers[0].accumulatedMs, 2_500)
  assert.equal(timers[0].activeSince, null)
  assert.equal(timers[0].endedAt, 5_000)
  const frozen = buildTimingView([node('a', 'completed', 0.05), node('b', 'pending', 1)], timers, 99_000)
  assert.equal(frozen[0].actualMs, 2_500)
  assert.equal(frozen[0].active, false)
  assert.equal(frozen[0].overdue, false, '50ms estimate is 3000ms; 2500ms is not overdue')
})

test('overdue time and the factual reason survive commits and new estimates never clear elapsed time', () => {
  const initial = [node('build', 'in_progress', 0.05)]
  let timers = snapshotTimings([], [], initial, 1_200)
  timers = snapshotTimings(timers, initial, initial, 5_200)
  let view = buildTimingView(initial, timers, 5_200)[0]
  assert.equal(view.actualMs, 4_000)
  assert.equal(view.estimateMs, 3_000)
  assert.equal(view.overdueMs, 1_000)
  assert.equal(view.overdue, true)
  assert.equal(view.overdueReason, null)

  const explained = [node('build', 'in_progress', 0.05, { overdueReason: 'Had to repair a generated file.' })]
  timers = snapshotTimings(timers, initial, explained, 6_200)
  view = buildTimingView(explained, timers, 6_200)[0]
  assert.equal(view.actualMs, 5_000)
  assert.equal(view.overdueMs, 2_000)
  assert.equal(view.overdueReason, 'Had to repair a generated file.')
  assert.equal(timers[0].overdueReason, 'Had to repair a generated file.')

  const withLargerEstimate = [node('build', 'in_progress', 2, { overdueReason: 'Had to repair a generated file.' })]
  timers = snapshotTimings(timers, explained, withLargerEstimate, 7_200)
  view = buildTimingView(withLargerEstimate, timers, 7_200)[0]
  assert.equal(view.actualMs, 6_000)
  assert.equal(view.estimateMs, 120_000)
  assert.equal(view.overdue, false)
  assert.equal(view.overdueReason, 'Had to repair a generated file.', 'a reason is retained even after changing the estimate')
})

test('ending a turn freezes only running in-progress timers and is idempotent', () => {
  const nodes = [node('a', 'in_progress', 1), node('b', 'pending', 1), node('c', 'completed', 1)]
  const timers = snapshotTimings([], [], nodes, 1_000)
  timers[1] = { ...timers[1], startedAt: 500, activeSince: null, endedAt: 800, accumulatedMs: 300 }
  const plan = { nodes }
  const settled = settleTimings(timers, plan, 2_000)
  assert.notEqual(settled, timers)
  assert.equal(settled[0].accumulatedMs, 1_000)
  assert.equal(settled[0].activeSince, null)
  assert.equal(settled[0].endedAt, 2_000)
  assert.equal(settled[1], timers[1], 'inactive timers keep their identity')
  assert.equal(settled[2], timers[2])
  assert.equal(settleTimings(settled, plan, 3_000), settled, 'nothing left to advance')
  assert.equal(settleTimings(timers, null, 3_000), timers)
  assert.equal(settleTimings(timers, plan, null), timers)
  assert.equal(buildTimingView(nodes, settled, 99_000)[0].actualMs, 1_000)
})

test('overdueReview asks only for missing reasons on steps that remain in the revised plan', () => {
  const previousNodes = [
    node('build', 'in_progress', 1),
    node('inspect', 'completed', 0.5),
    node('removed', 'in_progress', 0.5),
  ]
  let timers = snapshotTimings([], [], previousNodes, 0)
  timers = timers.map((timer) => timer.id === 'removed' ? { ...timer, startedAt: 0, activeSince: 0 } : timer)
  const at = 2.5 * MS_PER_MINUTE
  const missing = overdueReview(previousNodes, timers, [
    node('build', 'completed', 1),
    node('inspect', 'completed', 0.5),
    node('new', 'pending', 1),
  ], at)
  assert.deepEqual(missing, [
    { id: 'build', title: 'build', estimateMinutes: 1, actualMinutes: 2.5, overdueMinutes: 1.5 },
  ])
  const explained = overdueReview(previousNodes, timers, [
    node('build', 'completed', 1, { overdueReason: 'The cache was cold.' }),
    node('inspect', 'completed', 0.5),
    node('new', 'pending', 1),
  ], at)
  assert.deepEqual(explained, [], 'a supplied reason or dropped step needs no follow-up')
  assert.equal(buildTimingView(previousNodes, timers, at)[0].overdueReason, null)

  const alreadyExplained = timers.map((timer) => timer.id === 'build' ? { ...timer, overdueReason: 'Known cause.' } : timer)
  assert.deepEqual(overdueReview(previousNodes, alreadyExplained, [node('build', 'completed', 1)], at), [])
  assert.deepEqual(overdueReview(previousNodes, timers, [node('build', 'completed', 1)], 48_000), [])
})

test('timing view tolerates legacy nodes and malformed timers without inventing elapsed time', () => {
  const legacy = buildTimingView([{ id: 'old', title: 'Old', status: 'in_progress' }], [{ id: 'old', accumulatedMs: 500 }], 1_000)
  assert.deepEqual(legacy.map(({ id, estimateMs, actualMs, active }) => ({ id, estimateMs, actualMs, active })), [
    { id: 'old', estimateMs: null, actualMs: null, active: false },
  ])
  assert.deepEqual(buildTimingView(null, null, null), [])
  assert.deepEqual(snapshotTimings(null, null, null, null), [])
  assert.deepEqual(snapshotTimings([null, { id: 7 }, { id: 'ok' }], [], [], 100), [])
})

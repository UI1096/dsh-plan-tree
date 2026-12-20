/** Small builders shared by tests. No dependencies beyond Node's standard library. */

export function event(type, data, time = 1_000) {
  return { type, time, data }
}

export function planArgs(overrides = {}) {
  return {
    title: 'Ship the plan',
    nodes: [
      { id: 'root', title: 'Ship the plan', status: 'in_progress' },
      { id: 'a', title: 'Inspect the code', status: 'pending', parent: 'root' },
      { id: 'b', title: 'Build the panel', status: 'pending', parent: 'root' },
    ],
    ...overrides,
  }
}

export function callEvent(name, args, callId = 'call-1', time = 1_100) {
  return event('tool/call', {
    turn: 1,
    step: 0,
    callId,
    name,
    arguments: typeof args === 'string' ? args : JSON.stringify(args),
  }, time)
}

export function resultEvent(callId = 'call-1', isError = false, time = 1_200) {
  return event('tool/result', {
    turn: 1,
    step: 0,
    message: {
      role: 'tool',
      toolCallId: callId,
      isError,
      content: [{ type: 'text', text: isError ? 'failed' : 'ok' }],
    },
  }, time)
}

/** Mirrors the durable tool/result record written when the host guard denies a call. */
export function denialEvent(callId, reason, time = 1_200) {
  return event('tool/result', {
    turn: 1,
    step: 0,
    message: {
      role: 'tool',
      toolCallId: callId,
      isError: true,
      content: [{ type: 'text', text: `Error: ${reason}` }],
    },
  }, time)
}

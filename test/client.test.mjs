import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

function makeSource(value) {
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    set(next) { value = next; for (const listener of [...listeners]) listener() },
    get listenerCount() { return listeners.size },
  }
}

function fakeView(fields = {}) {
  return {
    version: 1,
    hasPlan: false,
    planId: null,
    title: null,
    approval: null,
    nodes: [],
    progress: { total: 0, completed: 0, inProgress: 0, pending: 0, blocked: 0, percent: 0 },
    status: 'idle',
    turnNumber: 1,
    turnActive: false,
    inProgressTitle: null,
    nextPendingTitle: null,
    active: null,
    updatedAt: null,
    ...fields,
  }
}

function plannedView(planId, fields = {}) {
  return fakeView({
    hasPlan: true,
    planId,
    title: 'Ship the plan',
    approval: 'approved',
    nodes: [
      { id: 'root', title: 'Ship the plan', status: 'in_progress' },
      { id: 'child', title: 'Verify panel', status: 'pending', parent: 'root' },
    ],
    status: 'running',
    turnActive: true,
    inProgressTitle: 'Ship the plan',
    nextPendingTitle: 'Verify panel',
    updatedAt: 1_200,
    ...fields,
  })
}

function translateZh(h) {
  const dictionary = h.locales.find((entry) => entry.namespace === 'planTree').dictionaries.zh
  return (key, vars) => {
    let value = dictionary[key] ?? key
    for (const [name, replacement] of Object.entries(vars ?? {})) value = value.replace(`{${name}}`, String(replacement))
    return value
  }
}

function createReact() {
  const React = {
    createElement(type, props, ...children) {
      if (typeof type === 'function') return type({ ...(props ?? {}), children })
      return { type, props: props ?? {}, children: children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false) }
    },
    useMemo(factory) { return factory() },
  }
  return React
}

function textOf(node) {
  if (node === null || node === undefined) return ''
  if (typeof node !== 'object') return String(node)
  return (node.children ?? []).map(textOf).join('')
}

function classesOf(node, className, found = []) {
  if (node === null || typeof node !== 'object') return found
  if (node.props?.className?.split(' ').includes(className)) found.push(node)
  for (const child of node.children ?? []) classesOf(child, className, found)
  return found
}

function setupClient() {
  let loaded
  const doc = {
    nodes: [],
    createElement() {
      const element = {
        id: '', textContent: '', attrs: {}, removed: false,
        setAttribute(name, value) { this.attrs[name] = value },
        remove() { this.removed = true },
      }
      return element
    },
    head: { appendChild(element) { doc.nodes.push(element); if (element.id) doc.byId.set(element.id, element) } },
    byId: new Map(),
    getElementById(id) { return doc.byId.get(id) ?? null },
  }
  const win = { __ModuleLoader__: { load(definition) { loaded = definition } } }
  new Function('window', 'document', source)(win, doc)
  const plugin = loaded.factory((id) => {
    assert.equal(id, 'react')
    return createReact()
  })

  const projections = new Map([
    ['s1', makeSource(fakeView({ turnNumber: 1 }))],
    ['s2', makeSource(plannedView('plan:old', { turnNumber: 3 }))],
  ])
  let mountedValue
  const mounted = makeSource(mountedValue)
  const opened = []
  let expanded = false
  let activeTab = null
  const sidebar = {
    mounted,
    isExpanded: () => expanded,
    active: () => activeTab,
    openTabIn(sessionId, kind) { opened.push({ sessionId, kind }) },
  }
  const sessions = {
    binding(sessionId) {
      const projection = projections.get(sessionId)
      if (projection === undefined) return undefined
      return { session: { projections: { faceOf(key) { return key === 'plan_tree' ? projection : undefined } } } }
    },
  }
  const tabs = []
  const slots = []
  const locales = []
  const cleanups = []
  const ctx = {
    sidebarRight: sidebar,
    sessions,
    slots: {
      inject(seat, callback) { return callback() },
      register(definition, component) { slots.push({ definition, component }); return () => {} },
    },
    sidebarRightTabs: { register(definition) { tabs.push(definition); return () => {} } },
    locale: {
      register(namespace, dictionaries) { locales.push({ namespace, dictionaries }); return () => {} },
      bind(namespace) {
        return (key, vars) => {
          let value = locales.find((entry) => entry.namespace === namespace)?.dictionaries.zh[key] ?? key
          for (const [name, replacement] of Object.entries(vars ?? {})) value = value.replace(`{${name}}`, String(replacement))
          return value
        }
      },
    },
    effect(effect) { const cleanup = effect(); cleanups.push(cleanup); return cleanup },
  }
  plugin.apply(ctx)
  return {
    plugin, loaded, doc, projections, mounted, sidebar, tabs, slots, locales, cleanups, opened,
    mount(sessionId) { mountedValue = sessionId; mounted.set(sessionId) },
    expand(kind) { expanded = true; activeTab = { kind } },
    collapse() { expanded = false; activeTab = null },
    dispose() { for (const cleanup of cleanups.reverse()) cleanup?.() },
  }
}

test('browser factory registers the right-sidebar page, slot and copy', () => {
  const h = setupClient()
  assert.equal(h.loaded.id, '@local/dsh-plan-tree')
  assert.deepEqual(h.plugin.inject, ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'sessions'])
  assert.equal(h.tabs.length, 1)
  assert.equal(h.tabs[0].id, '@local/dsh-plan-tree')
  assert.equal(h.tabs[0].kind, 'plan-tree')
  assert.equal(h.tabs[0].priority, 'extension')
  assert.equal(h.tabs[0].title(), '任务计划')
  assert.equal(h.tabs[0].guide[0].id, 'plan-tree')
  assert.equal(h.tabs[0].guide[0].title(), '任务计划')
  assert.equal(h.tabs[0].guide[0].icon().type, 'svg')
  assert.equal(h.slots.length, 1)
  assert.equal(h.slots[0].definition.name, 'sidebar.right.pane.tab')
  assert.equal(h.slots[0].definition.key, '@local/dsh-plan-tree')
  assert.equal(typeof h.slots[0].component, 'function')
  assert.equal(h.locales[0].namespace, 'planTree')
  assert.deepEqual(Object.keys(h.locales[0].dictionaries), ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'])
  assert.equal(h.locales[0].dictionaries.zh['now.idle'], '等待新任务')
  assert.equal(h.doc.nodes.length, 1)
  assert.equal(h.doc.nodes[0].id, 'dsh-plan-tree-style')
  assert.equal(h.doc.nodes[0].attrs['data-dsh-plan-tree'], '')
  assert.ok(h.doc.nodes[0].textContent.includes('.dsh-plan-tree'))
})

test('panel renders the compact live card and hierarchical plan tree', () => {
  const h = setupClient()
  h.mount('s1')
  h.projections.get('s1').set(plannedView('plan:p1', {
    active: { callId: 'r1', name: 'read', target: 'app.js', startedAt: 1_300 },
  }))
  const component = h.slots[0].component
  // Build a translator from the registered copy directly.
  const dictionary = h.locales.find((entry) => entry.namespace === 'planTree').dictionaries.zh
  const translate = (key, vars) => {
    let value = dictionary[key] ?? key
    for (const [name, replacement] of Object.entries(vars ?? {})) value = value.replace(`{${name}}`, String(replacement))
    return value
  }
  const tree = component({ useProjection: (key) => h.projections.get('s1').getSnapshot(), t: translate })
  const live = classesOf(tree, 'pt-live-title')
  assert.equal(live.length, 1)
  assert.equal(textOf(live[0]), '正在读取 app.js')
  assert.equal(classesOf(tree, 'pt-node-title').length, 2)
  assert.equal(textOf(classesOf(tree, 'pt-plan-title')[0]), 'Ship the plan')
  assert.equal(classesOf(tree, 'pt-progress-fill')[0].props.style.width, '0%')
  assert.equal(classesOf(tree, 'pt-percent').length, 1)

  // A saved plan without an in-flight tool falls back to the active step.
  const paused = component({ useProjection: () => plannedView('plan:p1', { active: null }), t: translate })
  assert.equal(textOf(classesOf(paused, 'pt-live-title')[0]), 'Ship the plan')
  assert.equal(textOf(classesOf(paused, 'pt-live-hint')[0]), '正在处理当前步骤')

  // A plan with only blocked steps reports the blocker instead of claiming it is wrapping up.
  const blocked = component({
    useProjection: () => plannedView('plan:p1', {
      active: null,
      inProgressTitle: null,
      nextPendingTitle: null,
      nodes: [{ id: 'gate', title: 'Approve desktop access', status: 'blocked', note: 'Permission pending' }],
    }),
    t: translate,
  })
  assert.equal(classesOf(blocked, 'pt-live')[0].props['data-tone'], 'blocked')
  assert.equal(textOf(classesOf(blocked, 'pt-live-title')[0]), '有步骤卡住了，需要你决定')
  assert.equal(textOf(classesOf(blocked, 'pt-live-hint')[0]), '1 个步骤受阻，展开查看原因与可选方案。')

  // The completed card interpolates a real count, never the countNodes object.
  const completed = component({
    useProjection: () => plannedView('plan:p1', {
      active: null,
      status: 'complete',
      turnActive: false,
      inProgressTitle: null,
      nextPendingTitle: null,
      nodes: [
        { id: 'one', title: 'Inspect', status: 'completed' },
        { id: 'two', title: 'Verify', status: 'completed' },
      ],
    }),
    t: translate,
  })
  assert.equal(textOf(classesOf(completed, 'pt-live-title')[0]), '本轮任务已完成')
  assert.equal(textOf(classesOf(completed, 'pt-live-hint')[0]), '全部 2 个步骤已完成。')
  assert.doesNotMatch(textOf(completed), /\[object Object\]/)

  // Existing Chinese copy renders while waiting for a plan.
  const idle = component({ useProjection: () => fakeView({ turnActive: true }), t: translate })
  assert.equal(textOf(classesOf(idle, 'pt-live-title')[0]), '正在规划任务')
  assert.equal(classesOf(idle, 'pt-empty').length, 1)
})

test('a pending proposal is shown clearly but never looks approved or executing', () => {
  const h = setupClient()
  const t = translateZh(h)
  const component = h.slots[0].component
  const pending = component({
    useProjection: () => plannedView('plan:proposal', {
      approval: 'pending',
      active: null,
      nodes: [
        { id: 'root', title: 'Ship the plan', status: 'pending' },
        { id: 'child', title: 'Verify panel', status: 'pending', parent: 'root' },
      ],
    }),
    t,
  })

  const live = classesOf(pending, 'pt-live')[0]
  assert.equal(live.props['data-tone'], 'awaiting')
  assert.equal(textOf(classesOf(pending, 'pt-live-eyebrow')[0]), '等你确认')
  assert.equal(textOf(classesOf(pending, 'pt-live-title')[0]), '方案已展示，确认后执行')
  assert.equal(textOf(classesOf(pending, 'pt-live-hint')[0]), '确认一次，范围内的常规步骤会直接推进。')
  assert.equal(textOf(pending).includes('正在推进'), false)
  assert.equal(classesOf(pending, 'pt-chip').some((chip) => chip.props['data-approval'] === 'approved'), false)

  const approvalChips = classesOf(pending, 'pt-chip').filter((chip) => chip.props['data-approval'] === 'pending')
  assert.equal(approvalChips.length, 1)
  assert.equal(textOf(approvalChips[0]), '待你确认')
  assert.equal(classesOf(pending, 'pt-chip').some((chip) => chip.props['data-status'] === 'in_progress'), false)
  assert.equal(textOf(pending).includes('进行中'), false)
  assert.equal(classesOf(pending, 'pt-node-title').length, 2)
})

test('approved work and a new blocker take precedence over the awaiting banner', () => {
  const h = setupClient()
  const t = translateZh(h)
  const component = h.slots[0].component
  const running = component({
    useProjection: () => plannedView('plan:confirmed', {
      approval: 'approved',
      active: { callId: 'r1', name: 'read', target: 'app.js', startedAt: 1_300 },
    }),
    t,
  })
  assert.equal(classesOf(running, 'pt-live')[0].props['data-tone'], 'running')
  const confirmedChip = classesOf(running, 'pt-chip').find((chip) => chip.props['data-approval'] === 'approved')
  assert.equal(textOf(confirmedChip), '已确认范围')
  const runningChips = classesOf(running, 'pt-chip')
  assert.ok(runningChips.some((chip) => chip.props['data-status'] === 'in_progress' && textOf(chip) === '1 项进行中'))
  assert.equal(classesOf(running, 'pt-live-title').length, 1)
  assert.equal(textOf(classesOf(running, 'pt-live-title')[0]), '正在读取 app.js')

  const blocked = component({
    useProjection: () => plannedView('plan:blocked', {
      approval: 'approved',
      active: null,
      inProgressTitle: 'Build with the planned compiler',
      nextPendingTitle: 'Verify',
      nodes: [
        { id: 'root', title: 'Build with the planned compiler', status: 'in_progress' },
        { id: 'gate', title: 'Use another toolchain', status: 'blocked', note: 'The compiler is missing; choose a replacement' },
        { id: 'next', title: 'Verify', status: 'pending' },
      ],
    }),
    t,
  })
  assert.equal(classesOf(blocked, 'pt-live')[0].props['data-tone'], 'blocked')
  assert.equal(textOf(classesOf(blocked, 'pt-live-title')[0]), '有步骤卡住了，需要你决定')
  assert.equal(textOf(classesOf(blocked, 'pt-live-hint')[0]), '1 个步骤受阻，展开查看原因与可选方案。')
  const blockedChips = classesOf(blocked, 'pt-chip')
  assert.ok(blockedChips.some((chip) => chip.props['data-status'] === 'blocked' && textOf(chip) === '1 项受阻'))
  assert.equal(blockedChips.some((chip) => chip.props['data-status'] === 'in_progress'), false)
  assert.match(textOf(blocked), /Build with the planned compiler/)

  // Wire compatibility: an older projection without approval is treated as
  // approved, so upgrading mid-task never freezes an already-running plan.
  const legacy = component({ useProjection: () => plannedView('plan:legacy', { approval: undefined }), t })
  assert.equal(classesOf(legacy, 'pt-live')[0].props['data-tone'], 'running')
  assert.equal(textOf(classesOf(legacy, 'pt-chip').find((chip) => chip.props['data-approval'] === 'approved')), '已确认范围')

  // The waiting and blocked tones have dedicated colour rules in the style.
  const css = h.doc.nodes[0].textContent
  assert.ok(css.includes('.pt-live[data-tone="awaiting"]'))
  assert.ok(css.includes('.pt-chip[data-approval="pending"]'))
  assert.ok(css.includes('.pt-chip[data-approval="approved"]'))
})

test('auto-opens once when the mounted session receives a new plan', () => {
  const h = setupClient()
  h.mount('s1')
  assert.equal(h.opened.length, 0)
  const projection = h.projections.get('s1')
  projection.set(plannedView('plan:p1'))
  assert.deepEqual(h.opened, [{ sessionId: 's1', kind: 'plan-tree' }])
  assert.equal(projection.listenerCount, 1)

  // Live tool updates keep the same plan id and never steal focus again.
  projection.set(plannedView('plan:p1', { active: { name: 'read', target: 'x.js', callId: 'c1' } }))
  assert.equal(h.opened.length, 1)

  // Next task turn clears the plan, then a fresh plan opens the panel again.
  projection.set(fakeView({ turnNumber: 2, turnActive: true }))
  assert.equal(h.opened.length, 1)
  projection.set(plannedView('plan:p2', { turnNumber: 2 }))
  assert.equal(h.opened.length, 2)
  assert.deepEqual(h.opened[1], { sessionId: 's1', kind: 'plan-tree' })
})

test('does not reopen when already viewing the plan or when switching to an old session', () => {
  const h = setupClient()
  h.mount('s2')
  assert.equal(h.opened.length, 0, 'baseline capture must not treat an existing plan as new')
  const s2 = h.projections.get('s2')
  s2.set(plannedView('plan:old', {
    turnNumber: 3,
    active: { name: 'read', target: 'lib.js', callId: 'c1' },
  }))
  assert.equal(h.opened.length, 0)
  s2.set(fakeView({ turnNumber: 4, turnActive: true }))
  s2.set(plannedView('plan:new', { turnNumber: 4 }))
  assert.deepEqual(h.opened, [{ sessionId: 's2', kind: 'plan-tree' }])

  // If the right sidebar already shows this page expanded, nothing changes.
  h.expand('plan-tree')
  s2.set(fakeView({ turnNumber: 5, turnActive: true }))
  s2.set(plannedView('plan:newer', { turnNumber: 5 }))
  assert.equal(h.opened.length, 1)
})

test('disposing effects unsubscribes from mounted and projection sources', () => {
  const h = setupClient()
  h.mount('s1')
  const projection = h.projections.get('s1')
  const mounted = h.mounted
  assert.equal(projection.listenerCount, 1)
  assert.equal(mounted.listenerCount, 1)
  h.dispose()
  assert.equal(projection.listenerCount, 0)
  assert.equal(mounted.listenerCount, 0)
  assert.equal(h.doc.nodes[0].removed, true)
  projection.set(plannedView('plan:late'))
  assert.equal(h.opened.length, 0)
})

test('every step is a native disclosure that expands into what it does, its tools and substeps', () => {
  const h = setupClient()
  h.mount('s1')
  const t = translateZh(h)
  const view = plannedView('plan:details', {
    nodes: [
      {
        id: 'build',
        title: 'Build the step UI',
        status: 'in_progress',
        detail: '  Render the expanded panel with dark-mode-safe styles. ',
        tools: ['apply_patch', 'read', 'apply_patch', '   ', 7],
        substeps: [
          { title: 'Read the renderer', tool: 'read', detail: 'Locate PlanBranch and its row selectors.' },
          { title: 'Patch the renderer', tool: 'apply_patch' },
          { title: '   ', tool: 'read' },
          { title: 'Run checks', tool: 'pwsh', detail: '  Run node --test. ' },
          null,
        ],
      },
      { id: 'child', title: 'Child phase', status: 'pending', parent: 'build' },
      {
        id: 'legacy',
        title: 'Older step without details',
        status: 'pending',
        detail: '   ',
        tools: ['   ', 7],
        substeps: [{ title: '   ' }],
      },
    ],
  })
  const tree = h.slots[0].component({ useProjection: () => view, t })
  const disclosures = classesOf(tree, 'pt-disclosure')
  assert.equal(disclosures.length, 3)
  assert.ok(disclosures.every((item) => item.type === 'details'))
  assert.ok(disclosures.every((item) => item.children[0].type === 'summary'))
  assert.ok(disclosures.every((item) => textOf(item.children[0]).length > 0))

  // The disclosure wraps only the row + panel; status-tracked child nodes stay in the subtree.
  const rootNode = classesOf(tree, 'pt-node').find((node) => node.props['data-depth'] === 0)
  assert.equal(rootNode.props['data-has-children'], 'true')
  assert.equal(rootNode.children[0].type, 'details')
  assert.equal(rootNode.children[1].type, 'ul')
  assert.equal(classesOf(rootNode.children[1], 'pt-node').length, 1)

  const first = disclosures[0]
  const summary = first.children[0]
  assert.equal(summary.props.className, 'pt-row')
  assert.equal(summary.props['data-status'], 'in_progress')
  assert.equal(classesOf(summary, 'pt-chevron').length, 1)
  assert.equal(classesOf(summary, 'pt-detail').length, 0, 'the detail panel must be outside the summary')

  const blocks = classesOf(first, 'pt-detail-block')
  assert.deepEqual(blocks.map((block) => block.props['data-kind']), ['what', 'tools', 'steps'])
  assert.equal(textOf(blocks[0]), '做什么Render the expanded panel with dark-mode-safe styles.')
  // Required tools are the deduplicated union of the node list and the substep tool names.
  assert.deepEqual(classesOf(blocks[1], 'pt-tool').map(textOf), ['apply_patch', 'read', 'pwsh'])
  assert.deepEqual(classesOf(first, 'pt-step-title').map(textOf), ['Read the renderer', 'Patch the renderer', 'Run checks'])
  assert.deepEqual(classesOf(first, 'pt-step-tool').map(textOf), ['read', 'apply_patch', 'pwsh'])
  assert.deepEqual(classesOf(first, 'pt-step-detail').map(textOf), [
    'Locate PlanBranch and its row selectors.',
    'Run node --test.',
  ])
  assert.equal(classesOf(first, 'pt-step').length, 3, 'blank and malformed substeps are not rendered')

  // Children and plans saved before this feature still expand, with a clear fallback.
  for (const disclosure of disclosures.slice(1)) {
    assert.equal(classesOf(disclosure, 'pt-detail-empty').length, 1)
    assert.equal(classesOf(disclosure, 'pt-detail-block').length, 0)
    assert.equal(textOf(classesOf(disclosure, 'pt-detail')[0]), '这一步还没有补充更详细的说明。')
  }

  // Expansion is native <details>/<summary> behavior plus CSS; no new React hooks are needed.
  const css = h.doc.nodes[0].textContent
  assert.ok(css.includes('summary.pt-row::-webkit-details-marker'))
  assert.ok(css.includes('.pt-disclosure[open] > summary.pt-row .pt-chevron'))
  assert.ok(css.includes('summary.pt-row:focus-visible'))
  assert.ok(css.includes('.pt-node[data-depth="0"] > .pt-disclosure > .pt-row'))
})

test('step detail copy is available in both shipped language dictionaries', () => {
  const h = setupClient()
  const dictionaries = h.locales.find((entry) => entry.namespace === 'planTree').dictionaries
  assert.equal(dictionaries.zh['detail.what'], '做什么')
  assert.equal(dictionaries.zh['detail.tools'], '需要调用')
  assert.equal(dictionaries.zh['detail.steps'], '详细步骤')
  assert.equal(dictionaries.en['detail.what'], 'What this step does')
  assert.equal(dictionaries.en['detail.tools'], 'Tools needed')
  assert.equal(dictionaries.en['detail.steps'], 'Detailed steps')
})

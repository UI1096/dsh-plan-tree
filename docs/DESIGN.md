# 设计说明 · dsh-plan-tree

面向 DSH `0.3.0-rc.4`（桌面 profile）。目标是让每个动手任务**先展示打算怎么执行、确认一次、获批后在范围内直接做、只在重大偏离或缺前置条件时再确认**，全程保持精简可见，同时不引入构建链、第三方依赖或额外数据库。

## 1. 架构总览

```
用户任务
   │
   ▼
plan_tree（phase: pending → 用户确认 → phase: approved）
   │ 成功的 tool/result
   ▼
session 事件日志 ──► sessionProjections(plan_tree) ──► wire view (version 2)
   tool/call、tool/result                               │
   turn/start、turn/end                                ▼
                                             右侧栏 <PlanPanel/>
系统提示（先展示思路、确认一次、范围内直接做）       ▲
       + tools.guard（方案/授权/受阻闸门）             │
                                              客户端自动打开新计划
```

- **唯一事实来源是 DSH 的会话日志。** 宿主不维护额外数据库；插件重载或页面刷新后，投影从日志重放出同样的计划、审批态与活动。
- **宿主入口** `index.js`：注册 session projection、`plan_tree` 工具、系统提示段和工具守卫。
- **投影** `lib/projection.js`：纯状态机，把日志事件折叠成适合侧栏消费的 JSON 视图。
- **浏览器入口** `client.js`：通过 DSH 客户端模块加载器注册右侧栏标签页，读取 `useProjection('plan_tree')`，并负责样式、文案、自动打开。
- **共享校验与摘要** `lib/plan.js`、`lib/activity.js`、`lib/guard.js` 都不依赖 DSH 运行时，可独立单测。

## 2. 主机端

`apply(ctx)` 的注册顺序：

1. 记录 `activatedAt = Date.now()`（用于在途回合的旧格式兼容）。
2. `await ctx.sessionProjections.register(createPlanProjectionDefinition())` 并持有返回的投影句柄。
3. `ctx.tools.register({ name: 'plan_tree', host: 'independent', ... })`：独立工具，可随时直接调用；参数、输出都有 JSON Schema。
4. `ctx.systemPrompt.section({ name: 'plan-tree:policy', order: 510, interpolate: false, text })`：告诉模型先展示、向用户确认、获批后直接做、只对重大偏离/缺条件再次确认。
5. `ctx.tools.guard(exec => ...)`：在执行工具前基于当前 session 状态判定。

`plan_tree.execute(args)` 同步返回规范化结果 `{ title, approval, nodes, counts }`；`PlanValidationError` 被转换成带 `Invalid plan_tree input:` 前缀的普通错误。输出的 `render` 根据审批态生成简短文本：

- 新保存的待确认方案：说明保存成功、步骤数、尚未执行；请向用户简要说明方案并等待明确确认，得到同意后再以同一方案 `approval:"approved"` 更新，期间不要执行工作工具。
- 已确认且无受阻：说明保存成功、完成计数；告诉模型用户已确认该思路，可在该范围内直接执行，常规命令和参数无需再次询问；仅重大偏离或缺少必要资源时才停下修订并再次确认。
- 含受阻步骤：说明方案已保存但尚有受阻步骤，工作工具保持锁定；向用户解释缺失/变化并给出可选办法，等待决定后再以无受阻的 `approval:"approved"` 修订继续。

### 节点、审批与步骤详情

- 顶层字段：必填 `title`、`nodes`；可选 `approval: "pending" | "approved"`，默认 `"pending"`。其他取值或未知顶层字段报错。规范化输出总是带显式 `approval`。
- **新方案必须从 `pending` 开始**：表示“这是打算怎么执行的方案，尚未获批”，所有步骤通常为 `pending`。展示计划本身是只读操作，不调用工作工具。
- **`approved` 是模型对“用户已明确同意此方案”的事实声明**：仅在用户明确确认后以同一方案写入；它只打开本轮已确认方向内的常规执行，不抹除后续受阻闸门，也不跨回合永久有效。
- 节点必填 `id`、`title`、`status`，可选 `parent`、`note`、`detail`、`tools`、`substeps`：
  - `detail`：做什么。最多 1000 字；
  - `tools`：执行该步骤所需的真实 DSH 工具名数组。最多 12 个，每个最多 64 字，规范化时去重并保持顺序；
  - `substeps`：怎么做。最多 12 个有序动作，每项为 `{ title, tool?, detail? }`；`title` 必填且最多 160 字，`tool` 最多 64 字，`detail` 最多 600 字。
- 子步骤和子节点职责不同：`substeps` 是只读的具体动作清单，不单独计入进度；需要独立状态、百分比或层级展示的阶段仍用带 `id` / `status` / `parent` 的节点。
- `detail`、`tools`、`substeps` 都是可选字段，旧计划和只填必填字段的调用保持兼容。字符串空白会归一化，空的可选值会被丢弃。节点、子步骤和顶层对象都拒绝未知字段；非法类型、过长文本或数量超限返回明确错误，不发布失败计划。
- 同一套属性定义同时放入 `PLAN_PARAMETERS_SCHEMA` 与 `PLAN_OUTPUT_SCHEMA`，工具描述与策略文本明确要求模型：给每个步骤写清做什么、列出真实 DSH 工具名、给多个具体动作的步骤添加有序 `substeps`。
- 这些字段随成功的 `tool/result` 进入计划快照，不新增事件类型。它们表达执行意图；真实执行了哪个工具仍由 `tool/call` / `tool/result` 生成的活动摘要体现。
- 工具返回成功只是必要条件，不是投影的触发条件：**投影只在日志中的 `tool/result` 成功提交后才采用该计划（含其审批状态）**。

### 投影状态机

内部状态（`createPlanState()`）：

```js
{
  turnNumber: null,        // 来自 turn/start.data.turn
  turnActive: false,
  turnStartedAt: null,     // turn/start 事件的 time
  plan: null,              // 当前已成功提交的计划，含 approval
  pendingPlans: [],        // 已发出调用、等待成功结果的候选计划 { callId, plan }
  calls: [],               // 尚未收到结果的活动调用 { callId, name, target, startedAt }
}
```

事件折叠规则（`applyPlanEvent(state, event)`，无变化时返回同一引用）：

| 事件 | 行为 |
| --- | --- |
| `turn/start` | 重置为新一轮：清空旧计划、待定计划、活动调用；`turnActive=true`，记录起始时间 |
| `turn/end` | 停止活动调用并清空候选；**保留最后一份 plan**，供界面显示“已暂停/已完成”及历史进度 |
| `tool/call` | 解析 JSON 参数字符串，生成活动调用（名称 + 一行目标摘要）；若是 `plan_tree`，额外校验并放入 `pendingPlans`（无效输入不放入） |
| `tool/result` | 根据 `message.toolCallId` 清除对应活动调用与候选；仅当候选存在且 `message.isError !== true` 时，用该候选替换当前计划（包括 `approval`），生成 `id: "plan:<callId>"` |

边界行为：

- 失败/被拒绝的 `plan_tree` 不会覆盖上一份好计划或上一个审批态；
- 同一 `callId` 的重复 call 记录按最新一条覆盖，重复 result 幂等；
- 未知或缺少 id 的事件不改变状态；
- 一个结束事件后不回退更新时间等纯呈现字段。

### 对外视图

`planView(state)` 输出可直接序列化的对象，并按 state 引用做 `WeakMap` 缓存，保证未变化时不发布新快照：

```js
{
  version: 2,
  hasPlan: true,
  approval: 'pending' | 'approved' | null,
  planId: 'plan:<callId>',
  title, nodes,
  progress: { total, completed, inProgress, pending, blocked, percent },
  status: 'running' | 'complete' | 'stopped' | 'idle',
  turnNumber, turnActive,
  inProgressTitle, nextPendingTitle,   // 首个对应状态的节点标题
  active: { callId, name, target, startedAt } | null,
  updatedAt
}
```

- 无计划：`approval=null`。
- 有显式 `pending` 的计划：`approval='pending'`。
- 已确认计划：`approval='approved'`。
- **旧日志兼容**：旧版插件保存的计划没有 `approval` 字段。投影把“有旧计划但缺字段”视作 `'approved'`，避免升级后用户当前会话被卡住；守卫只用这个回退处理在途旧回合。新调用一旦省略 `approval`，会在规范化时显式写入 `'pending'`，绝不会被当作已批准。

状态派生：

- 无计划：`idle`（即使 `turnActive`，百分比也为 0，UI 显示规划/待命态）；
- 有计划、全部完成且无活动调用：`complete`；
- 有计划且回合仍活跃：`running`；
- 有计划但回合结束且尚未全部完成：`stopped`。

百分比 = `round(completed / total * 100)`，只按节点数计算，与层级无关。审批态和受阻态独立于 `status`，避免把“等待确认/被阻塞但回合仍活跃”误显示为正在执行。

投影注册定义使用 `stateVersion: 1`、`viewSchema` 的 `version` 为 2，`wire.view = planView`，`wire.summary = false`。注册返回的句柄提供 `stateOf(session)`，供守卫读取内部状态。

## 3. “先展示、确认一次、范围内放行、偏离再确认”守卫

用户规则（2026-12-19 澄清）：**先把自己打算怎么执行展示出来，执行前向用户确认一次；获批后在原方案范围内直接做，例如用本机已有环境直接编译，缺少所需条件或出现很大偏离时才再通知用户、提出替代办法并取得授权。**

这句话拆成两个独立闸门和一条软契约：

1. **方案门（先展示）**：本轮尚无有效计划，除沟通工具与 `plan_tree` 外的工作工具一律被拒绝：

   > This task does not have a plan tree yet. Call plan_tree first with your proposed approach (title, nodes, and approval:"pending" or omitted). Do not execute work yet; after showing the plan, ask the user to confirm it.

2. **确认门（执行前只确认一次）**：本轮已有计划但 `approval !== 'approved'`（新方案默认显式 `pending`），工作工具仍被拒绝：

   > The current plan is awaiting the user's explicit confirmation. Do not execute work tools yet. Explain the approach briefly and ask the user to confirm (prefer ask_user_question). Only after the user clearly says yes, call plan_tree with the same plan and approval:"approved", then retry this tool call.

   用户明确同意后，模型用同一方案写入 `approval:"approved"`。守卫放行**所有**工作工具，不按命令白名单逐项卡：已有编译器/构建工具、读额外项目文件、改代码、运行测试、常规参数、临时文件位置与小范围实现选择都属于已确认方案内的执行细节。`PLAN_POLICY_TEXT` 还要求获批后直接接着做第一步，不要再把方案念一遍然后停下等批准。

3. **受阻/重大偏离门（才需要再确认）**：当前计划只要含有任何 `blocked` 节点，工作工具立即再次被一律拒绝，不论计划是否 `approved`、是否有进行中步骤、是否是旧格式在途计划：

   > At least one step in the current plan is blocked. Stop before deviating or improvising. Keep the blocked step in plan_tree with a short note saying what is missing or what has changed, and explain the situation and concrete options to the user. Only plan_tree and ask_user_question are allowed until the user responds. After the user supplies what is missing or authorizes a changed approach, submit the revised unblocked plan with approval:"approved", then retry this work call.

**何时算重大偏离（软契约，由模型按提示词判断）**：改变目标/交付物/范围/成本/风险/数据去向；更换主要方案、技术或新增外部权限/账户；缺少阻碍已确认路线的编译器、运行时、依赖、凭据、必要文件或其他前置条件。小的同类选择（比如已有多个编译器时选一个可用且合适的、常规 flags、读别的项目文件、修 typo、瞬时失败重试）不触发再次确认。模型若发现自己想“先换个方法试试/装个东西”，那已是重大偏离，必须停。

**受阻时模型的约定动作**：把完整修订树保存为 `approval:"pending"`，受影响步骤设为 `blocked`，在 `note` 写清缺什么/为何走不通，可保留已完成步骤与建议的替代 `pending` 步骤；用 `ask_user_question` 或回复平实解释情况与选项，然后等待。只有用户补充条件或明确选择替代方案后，模型才能提交修订的、无 `blocked` 的 `approval:"approved"` 计划。用户拒绝则另提选项或停止。

**Progress Tree 已彻底移除**：用户决定保留自制版本后，通过 `plugin_manager remove_bundle` 删除了 `@local/dsh-progress-tree`，并移除了所有 `progress_*` 兼容豁免与提示。右侧栏只保留自制「任务计划」页签。

判定条件（`evaluatePlanGuard`，实际顺序见 `lib/guard.js`）：

- `name === 'plan_tree'` → 放行（用于展示提案、记录受阻、写入用户确认后的无受阻修订）；
- `name` 在 `COMMUNICATION_TOOLS`（目前为 `ask_user_question`）→ 放行（用于澄清、确认或请求替代授权，本身不执行外部工作）；
- 子代理（`header.origin === 'subagent'` 或 `delegationDepth > 0`）→ 放行；
- 没有有效状态、非活跃回合或回合号缺失 → 放行；
- 计算 `grandfathered = turnStartedAt < activatedAt`（仅插件安装/重载时已在途的回合）；
- 本轮已有成功计划（`state.plan.turn === state.turnNumber`）：
  - 有 `blocked` 节点 → 拒绝，`PLAN_BLOCKED_REASON`（优先于审批检查）；
  - `plan.approval === 'approved'` → 放行；
  - 旧计划 `plan.approval === undefined` 且 `grandfathered` → 放行（只兼容未升级时已在进行的会话）；
  - 其他（显式 `pending`、或热重载后新的待确认方案、或缺少审批的旧格式但非在途）→ 拒绝，`PLAN_APPROVAL_REASON`；
- 本轮还没有成功计划：`grandfathered` → 放行，否则拒绝 `PLAN_GUARD_REASON`。

其他边界：

- `pending` 方案检查失败后再次提交 `pending` 仍不开闸；只有同轮 `approved` 且无受阻才能开。
- 获批后更新状态为 `completed`/`in_progress` 时省略 `approval` 会按新提案变回 `pending`，因此模型每次都要带正确审批态。这可以防“重发计划悄悄丢掉审批”，同时在守卫与单测中覆盖。
- 若已确认计划出现 `blocked`，即便同时有 `in_progress` 节点仍优先拦截。把阻塞节点直接删除/改完成来解除闸门是违反提示词的绕过，不是授权。
- 宿主读取投影状态包在 `try/catch` 中，取不到状态直接放行（fail-open）：守卫是体验保障，不应成为让代理永久瘫痪的单点。

**边界与信任模型**：

- 纯聊天若不调用任何工具，不会产生计划；守卫只在有工具执行时生效，不能强制模型在没有工具调用的场景下先说话再执行。
- **授权是语义契约，不是密码学认证**：守卫能强制“先有 pending 提案不能开工、未记录确认不能开工、有 blocked 就停、新提案必重确认”。它不能判断用户是否真的说了“好”，也不能验证 `approved` 是不是模型擅自填写；这依赖模型遵守系统提示，且每次调用都留在会话轨迹可供审计。模型若违背指令自行 `approved` 或把 `blocked` 改成别的状态就能绕过，但那是明确的违规行为，非权限系统的漏洞补丁。
- “是否重大偏离/是否已有本地编译器”是理解与工程判断，不是守卫可判定的谓词；提示词给清晰边界、工具要求模型写清 `detail/tools/note`，用户能从侧栏看到依据。真正的强制只在明确的计划状态上。
- 所有模型输出、文件写入与命令仍受 DSH 自身的权限、审批与沙箱约束；本插件不会授予额外系统权限。

## 4. 活动摘要

`formatToolTarget(name, args)` 只读取已保存的工具参数，提取一行最多 80 字符（按 Unicode 字符截断）的目标：

- 文件工具：取末级文件名/目录名；
- 命令类（`pwsh`/`bash`/`terminal` 等）：优先 `description`/`summary`，否则取命令行第一条非空行；
- `apply_patch`：先找路径字段，否则解析 `*** Update/Add/Delete File:` 或 `+++ b/...` 的第一个文件名；
- 搜索类：返回 pattern/query；
- 网页：只保留 `hostname + pathname`，不显示查询串；`web_search` 返回首个关键词；
- 子代理/工作流：返回其短描述或名称；
- `ask_user_question`：返回问题标题（等待用户回答的状态会直接显示在边栏）；
- 其他工具：从一组常见描述字段回退，否则只显示工具名。

摘要永不在面板里输出原始参数 JSON 或长命令正文。注意：工具名本身与经过控制的短目标属于会话过程元数据，仍会出现在界面中；若任务涉及敏感路径，可关闭该侧栏页签，但活动摘要仍由投影计算（仅本地，不发网络请求）。

## 5. 浏览器端

`client.js` 是普通脚本（无 ESM import、无 JSX、无打包步骤），通过 `window.__ModuleLoader__.load` 注册模块，工厂中 `require('react')` 使用主机提供的 React。它导出一个 Cordis 客户端插件：

```js
{
  inject: ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'sessions'],
  apply(ctx)
}
```

- **样式**：`ctx.effect` 注入带固定 id 的 `<style>`，卸载时移除；设计令牌映射到 DSH 的 CSS 变量，支持明暗主题，指定 `prefers-reduced-motion` 时关闭动画。
- **本地化**：`ctx.locale.register('planTree', {...})`，内置完整中文与英文；其它语言码暂时回退英文。`locale/*.json` 仅用于插件管理页的标题与介绍。
- **侧栏页签**：`sidebarRightTabs.register({ id: '@local/dsh-plan-tree', kind: 'plan-tree', priority: 'extension', title, guide })`，再通过 `ctx.slots.inject('sidebar.right.pane.tab', ...)` 注册 `PlanPanel`。
- **状态源**：`useProjection('plan_tree')`；未加载时为 `undefined`，显示骨架屏而不是空计划。
- **自动打开**：监听 `sidebarRight.mounted` 当前 session，并在其 `session.projections.faceOf('plan_tree')` 上订阅。挂载时先取基线：如果已有旧计划，不打开侧栏；若因新回合计划被清空，或 `planId` 改变且 `turnNumber` 前进，则视为新计划；且仅当当前挂载的 session 未变、右侧栏未显示本面板时才 `openTabIn(sessionId, TAB_KIND)`。用户手动关闭后不会重复弹出，直到出现下一份新计划。

### 渲染结构

- `Header`：标题、副标与状态徽标。**优先显示受阻/待确认**：有待确认提案 > 已确认范围 > 完成后显示已完成 > 正在推进等；避免 `approval='pending'` 时显示“进行中”或把状态表述成已获批。
- 审批徽标（plan chip）：`pending` 显示「待你确认」，`approved` 显示「已确认范围」；颜色/辅助文字随明暗主题可读。新方案被展示但尚未批准时绝不显示「进行中」。
- `LiveCard`：eyebrow（正在/即将/已完成/已暂停/有步骤卡住…）+ 一行主标题 + 说明。优先级：有活跃工具调用显示「此刻正在」+ 动作与目标；否则若有 `blocked` 节点显示受阻待决定，不要用“正在执行”；否则若审批 `pending` 显示「方案已展示，确认后执行」；否则已批准且有在途步骤显示即将/下一步；全部完成显示「本轮任务已完成」及正确的步骤计数；回合结束未完成显示已暂停。
- 无计划：实时卡片 + 空状态插画与引导。
- 有计划：实时卡片 + 审批徽标 + 计划标题 + 大号百分比 + 进度条（`role="progressbar"`，含 aria 数值）+ 完成计数/进行中/受阻 chip + 递归树。
- 状态图标：完成（绿勾）、进行中（旋转指示）、受阻（警告）、待开始（空心圆）；进行中行有强调背景和左侧色条。受阻节点有警示强调；待确认方案不能把任意行伪装成运行中。
- 树直接从扁平的 `nodes` 按 `parent` 建森林；防御性地忽略缺少 id 的脏数据与不可解析的父引用。
- 每个节点渲染为 `li > details.pt-disclosure > summary.pt-row + NodeDetail`（有子节点时 `ul.pt-children` 作为 `details` 的兄弟节点保留递归结构）：
  - 折叠标题行保留状态图标、步骤标题、简短 note，以及右侧随 `[open]` 旋转的箭头；使用浏览器原生 `details/summary`，所以鼠标点击、键盘聚焦后按 Enter/空格都能展开，无需自建键盘事件状态。
  - 展开区 `NodeDetail` 按顺序展示「做什么」「需要工具」「详细步骤」：正文为 `detail`；工具标签是 `node.tools` 与各子步骤 `tool` 的并集（去重）；子步骤是带序号的 `<ol>`，每项展示对应工具标签、标题与说明。
  - 若旧节点没有任何详情字段，展开区显示简短的“暂无补充详情”回退文案，不报错。
  - `open` 状态由原生元素管理，不改写计划视图；父节点折叠时不会卸载其子树，重新展开时保留子节点展开状态。

## 6. 打包与安装

- `package.json` 声明 `exports`（根、`./client`、locale、icon）、`dsh.bundle.patch` 和 `dsh.client`。`dsh.client.inject` 列出 conversation、sidebar-right、session、locale 四个客户端依赖。
- `cordis.patch.yml` 只有一个 `insert` 行：`id: plan-tree`，`name: '@local/dsh-plan-tree'`。
- 通过 DSH 插件管理 `install_bundle(target=包目录)` 安装，本机以 pnpm `link:` 进入桌面 profile；无 npm 下载依赖。
- 兼容性说明：使用了 DSH 内部的 projection、tools.guard、sidebarRightTabs 等扩展 API。升级 DSH 后应先重跑测试，并在真实界面确认；如果 API 变动，`verify-session.mjs` 与失败信息能快速定位宿主/客户端接线问题。
- 2026-12-19 本机配置：用户决定只保留自制版本后，已移除市集插件 `@local/dsh-progress-tree`；桌面 profile 的 `dependencies`、`node_modules` 与 bundle 列表均只剩 `@local/dsh-plan-tree`。重载自制插件用 `plugin_manager set_plugin enabled=false → true`（行 id `include:plan-tree`），然后新 `plan_tree` 才使用最新 schema/policy。

## 7. 测试策略与已做验证

- `test/plan.test.mjs`：规范化、去空白、限制边界、重复 id、缺失父、环、未知字段、输出计数、`approval` 默认值/允许值/非法值拒绝、步骤详情与子步骤、策略明文要求。
- `test/activity.test.mjs`：各工具类型目标摘要、长文本截断、畸形参数不抛错。
- `test/projection.test.mjs`：definition 契约、成功结果才替换计划、失败候选不发布、`approval` 随成功结果更新且旧日志缺字段兼容、生命周期状态、中断后 stopped、视图缓存。
- `test/guard.test.mjs`：无计划拒绝；新 `pending` 方案仍然拒绝工作工具；用户确认后以同方案写入 `approved` 放行 `read`/`pwsh`/`apply_patch`/`web_search`/`cua_run_code`；获批后常规进度更新无需确认；改回 `pending` 再关门；已批准方案出现 `blocked` 优先拒绝；用户补充或选择替代后无受阻 `approved` 才恢复；下一回合再需先提案确认；旧版缺审批字段仅在在途回合兼容；子代理、沟通工具、无状态 fail-open；不包含已移除 `progress_*`。
- `test/host.test.mjs`：注册四项、工具执行/错误/渲染、system prompt（含先展示、确认一次、范围内直接做、重大偏离/缺前置条件再确认契约）、guard 接线（安装入口拒绝、保存 pending 后仍拒绝、通讯放行、approved 后才放行、阻断保护）、权限拒绝路径。
- `test/client.test.mjs`：使用伪浏览器环境加载真实 `client.js`，验证模块注册、依赖注入、样式清理、locale、tab 与 slot、自动打开规则和清理；原生 `details/summary` 展开后的详情、工具并集、带序号子步骤、中英文文案、旧计划空详情回退、完成卡片正确数字；以及 pending 时显示待确认且不显示运行中、approved 时显示已确认范围、blocked 时显示警示不显示正在推进。
- Windows 上早期受限沙箱中 `node --test` 默认的隔离子进程曾被拦为 `spawn EPERM`，所以文档命令保留 `--test-isolation=none`（全部为纯函数/伪对象测试）。本次最终回归使用 DSH 自带 Node：`& "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" --test --test-isolation=none "test/*.test.mjs"`，**41/41 通过**。
- 安装后的详情版实测（2026-12-19 早前）：带 `detail`、`tools`、`substeps` 的真实 `plan_tree` 在重载后保存成功；在真实窗口展开步骤，看到「做什么」「需要调用」「详细步骤」与子步骤工具/说明。`scripts/verify-session.mjs` 列出历史失败但只把最后一次调用失败视为验证失败，并打印投影审批态。
- **本次确认流程改版实测**：更新代码后先跑自动化发现 7 个旧测试预期失败，调整/补齐测试并修一个新文案断言后 41/41 通过；通过 `plugin_manager` 停用再启用 `include:plan-tree` 重载，实时会话立即出现新版系统提示（先展示思路、确认一次后直接执行、重大偏离或缺前置条件才停、`blocked` 只允许 `plan_tree`/`ask_user_question`）。随后真实调用 `plan_tree` 提交 `approval:"approved"` 的 4 步方案成功，返回 `Plan saved (approved): …`；实际窗口 AX 显示「已确认范围」徽标、`已完成 2 / 4`、`1 项进行中`，且 tabs 只有「任务计划」，没有 Progress Tree。这是对真实 host 已接受新 schema、新 client UI 已热更新生效的验证。
- **真实界面截图**：[`plan-tree-expanded.png`](plan-tree-expanded.png) 是从 DSH 桌面窗口裁剪的右侧栏实际画面（369×978）。截图包含「已确认范围」、进度/步骤状态，展开后的「做什么」「需要调用」「详细步骤」及子步骤。最终测试与截图刷新后以该文件为准。
- **没有在真实会话中故意演示拒绝路径**：没有在用户正在使用的任务里人为留一个 `pending` 或 `blocked` 计划来演示卡住，以免中断当前工作；确定性拒绝/放行逻辑由真实插件入口的 `guard.test.mjs` 与 `host.test.mjs` 覆盖。真实运行只验证了提示已注入与获批路径能继续。

## 8. 已知取舍与后续可扩展点

- **确认一次 + 状态闸门，而不是逐步批准**：用户体验目标是不要每个常规编译/命令都打断；因此守卫只按 plan 的 `approval` 和 `blocked` 做粗粒度闸门，不按工具做 ask-per-command。代价是“偏离是否重大”依赖模型理解提示词，不能完全靠程序判定。提示词列举正反例并要求受阻/重大改道先提交 `pending` 来降低误判。
- **`pending` 与 `blocked` 分开**：pending 是“等你第一次确认或确认修订”；blocked 是某个步骤走不下去/需改变方向。一个已批准计划出现 blocked 会重新关门，即使同时留有进行中步骤；这样可以防止旧批准被当作无限许可。
- **旧的 in-flight 兼容是有限豁免**：只对安装/重载前已开始且计划缺 `approval` 的旧版回合放行；新规范化输出总是包含 `approval`，新调用/新 turn 都受守卫约束；显式 pending/blocked 对老回合同样生效。
- **授权语义不是密码学认证**：守卫信任模型写入的 `approval` 状态，不能验证用户真实答复；模型违背指令自行批准属于会被日志记录的行为违规，不是技术绕过。真正的权限仍由 DSH 自身访问控制与沙箱负责。
- **整树替换**：实现简单、幂等、便于模型恢复上下文；每次必须带正确 `approval`，漏带回到 pending 会触发确认门（这也是防静默丢失批准的安全失败方向）。成本是长计划每步需重发整棵树（上限 80 节点很小，可接受）。
- **守卫 fail-open**：投影异常时优先保证 DSH 可用，可能暂时放过未确认工具；比 fail-closed 卡死所有任务更合理。
- **活动只到工具粒度**：不会实时转述模型推理文本，也不解析工具输出中的进度百分比；这是隐私与“精简”的取舍。顶部实时卡片只读 `tool/call` 与 `tool/result` 的精简目标。
- **详情属于计划而不是执行日志**：`detail`、`tools`、`substeps` 是模型在写计划时声明的内容，随整棵树重发并消耗一定上下文；因此设置长度与条目上限并要求精简。它们不能证明某个工具已成功调用，实际动作只由会话工具事件显示；详情折叠默认关闭。
- **只由原生折叠管理详情**：不引入 React 状态或额外存储，刷新后由同一份计划快照重建。代价是整棵树一次渲染全部详情节点（上限 80 节点、每节点最多 12 子步骤，规模受控）。
- **保持单步 in_progress 是提示建议**：校验不强制唯一，因为并行/多根任务可能需要多个进行中；百分比仍按完成节点数计算。
- **没有独立存储/网络调用**：刷新后从 DSH 日志重建；无迁移负担，也意味着计划和活动历史依赖 DSH 日志本身。
- **非中英语言回退英文**：插件管理元数据已提供 9 种语言；面板内完整翻译目前只有 zh/en。可按同一结构在 `client.js` 的 locale 表里补齐。
- **可扩展点**：将来若 DSH 提供受内核验证的交互授权记录，可把 `approval` 从模型写入状态升级为基于真实用户交互的签名/回执；目前宿主 API 没有这种批准原语，因此诚实保留为提示词 + 可审计状态契约。

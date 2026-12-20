# 设计说明 · dsh-plan-tree

面向 DSH `0.3.0-rc.4`（桌面 profile）。目标是让每个动手任务**先展示打算怎么执行、确认一次、获批后在范围内直接做、只在重大偏离或缺前置条件时再确认**，全程保持精简可见。每个步骤还显示预估与已用/实际用时，超时只提示原因、绝不成为审批闸门。实现不引入构建链、第三方依赖或额外数据库。

## 1. 架构总览

```
用户任务
   │
   ▼
plan_tree（phase: pending → 用户确认 → phase: approved）
   │ 成功的 tool/result
   ▼
session 事件日志 ──► sessionProjections(plan_tree) ──► wire view (version 4)
   tool/call、tool/result                               │
   turn/start、turn/end                                ▼
                                             右侧栏 <PlanPanel/>
系统提示（先展示思路、确认一次、范围内直接做）       ▲
       + tools.guard（方案/授权/受阻闸门）             │
                                              客户端自动打开新计划
```

- **唯一事实来源是 DSH 的会话日志。** 宿主不维护额外数据库；插件重载或页面刷新后，投影从日志重放出同样的计划、审批态与活动。
- **宿主入口** `index.js`：注册 session projection、`plan_tree` 工具、系统提示段和工具守卫。
- **投影** `lib/projection.js`：纯状态机，把日志事件折叠成适合侧栏消费的 JSON 视图（含每步计时）。
- **计时** `lib/timing.js`：无副作用纯函数，负责累计/冻结/恢复计时、计算超时及提醒模型补原因。
- **浏览器入口** `client.js`：通过 DSH 客户端模块加载器注册右侧栏标签页，读取 `useProjection('plan_tree')`，并负责样式、文案、自动打开。
- **共享校验与摘要** `lib/plan.js`、`lib/activity.js`、`lib/timing.js`、`lib/guard.js` 都不依赖 DSH 运行时，可独立单测。

## 2. 主机端

`apply(ctx)` 的注册顺序：

1. 记录 `activatedAt = Date.now()`（用于在途回合的旧格式兼容）。
2. `await ctx.sessionProjections.register(createPlanProjectionDefinition())` 并持有返回的投影句柄。
3. `ctx.tools.register({ name: 'plan_tree', host: 'independent', ... })`：独立工具，可随时直接调用；参数、输出都有 JSON Schema。
4. `ctx.systemPrompt.section({ name: 'plan-tree:policy', order: 510, interpolate: false, text })`：告诉模型先展示、向用户确认、获批后直接做、只对重大偏离/缺条件再次确认。
5. `ctx.tools.guard(exec => ...)`：在执行工具前基于当前 session 状态判定。

`plan_tree.execute(args, exec)` 同步返回规范化结果 `{ title, approval, nodes, counts, overdueReview }`；`PlanValidationError` 被转换成带 `Invalid plan_tree input:` 前缀的普通错误。`overdueReview` 只包含“此前实际用时已超出预估、修订中仍未给原因且节点仍存在”的条目，用于下一次计划更新的软提醒；它不影响返回计划、审批状态或守卫。输出的 `render` 根据审批态生成简短文本，并可能附上 `Time check: ...`：

- 新保存的待确认方案：说明保存成功、步骤数、尚未执行；请向用户简要说明方案并等待明确确认，得到同意后再以同一方案 `approval:"approved"` 更新，期间不要执行工作工具。
- 已确认且无受阻：说明保存成功、完成计数；告诉模型用户已确认该思路，可在该范围内直接执行，常规命令和参数无需再次询问；仅重大偏离或缺少必要资源时才停下修订并再次确认。
- 含受阻步骤：说明方案已保存但尚有受阻步骤，工作工具保持锁定；向用户解释缺失/变化并给出可选办法，等待决定后再以无受阻的 `approval:"approved"` 修订继续。
- 超时且缺少原因：在上述文本后追加 `Time check: …`，列出步骤、实际/预估/超出分钟数，要求模型**在下次 `plan_tree` 更新时**补写基于事实的 `overdueReason`，并明确不得因超时停下、请求确认或更改审批/状态。原因已写、耗时未超或取不到遥测时不追加。

### 节点、审批与步骤详情

- 顶层字段：必填 `title`、`nodes`；可选 `approval: "pending" | "approved"`，默认 `"pending"`。其他取值或未知顶层字段报错。规范化输出总是带显式 `approval`。
- **新方案必须从 `pending` 开始**：表示“这是打算怎么执行的方案，尚未获批”，所有步骤通常为 `pending`。展示计划本身是只读操作，不调用工作工具。
- **`approved` 是模型对“用户已明确同意此方案”的事实声明**：仅在用户明确确认后以同一方案写入；它只打开本轮已确认方向内的常规执行，不抹除后续受阻闸门，也不跨回合永久有效。
- 节点必填 `id`、`title`、`status`、`estimateMinutes`（新输入 schema；旧日志无此字段仍可读），可选 `parent`、`note`、`detail`、`tools`、`substeps`、`overdueReason`：
  - `detail`：做什么。最多 1000 字；
  - `tools`：执行该步骤所需的真实 DSH 工具名数组。最多 12 个，每个最多 64 字，规范化时去重并保持顺序；
  - `substeps`：怎么做。最多 12 个有序动作，每项为 `{ title, tool?, detail? }`；`title` 必填且最多 160 字，`tool` 最多 64 字，`detail` 最多 600 字。
  - `estimateMinutes`：步骤的粗略预估耗时（分钟），正有限数，范围 `0.01–1440`，规范化为最多两位小数。它是工作量预期，不是审批条件；为了兼容 DSH 实际注册使用的 JSON Schema 子集，公开 schema 只声明 `type: 'number'`，范围在规范化层强制校验。
  - `overdueReason`：可选事实说明，最多 500 字；只有实际超出预估后才填写。空白丢弃、超长或非字符串拒绝；后续更新省略时保留之前已记录的原因。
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
  timers: [],              // 每个节点的累计计时记录（见 timing.js）
  observedAt: null,        // 最近有意义事件的 time，供视图计算实时用时
  guardRejections: 0,      // 当前连续同类守卫拒绝次数
  lastGuardRejection: null // 最近一次拒绝的 kind（no-plan / approval / blocked）
}
```

事件折叠规则（`applyPlanEvent(state, event)`，无变化时返回同一引用）：

| 事件 | 行为 |
| --- | --- |
| `turn/start` | 重置为新一轮：清空旧计划、待定计划、活动调用和旧计时，连续拒绝计数归零；`turnActive=true`，记录起始时间 |
| `turn/end` | 停止活动调用并清空候选；冻结仍在 `in_progress` 的计时（`settleTimings`）；连续拒绝计数归零；**保留最后一份 plan**，供界面显示“已暂停/已完成”及历史进度 |
| `tool/call` | 解析 JSON 参数字符串，生成活动调用（名称 + 一行目标摘要）；若是 `plan_tree`，额外校验并放入 `pendingPlans`（无效输入不放入） |
| `tool/result` | 根据 `message.toolCallId` 清除对应活动调用与候选；仅当候选存在且 `message.isError !== true` 时，先用 `snapshotTimings` 结算旧计时并对新节点快照计时，再用该候选替换当前计划（包括 `approval`），生成 `id: "plan:<callId>"`，并重置连续拒绝计数。对匹配 `planGuardCircuitReason` 的拒绝结果（`isError === true`）累加 `guardRejections` 并记录 `lastGuardRejection` 的 kind；普通工具错误、允许的 `compress`/`skill`/只读工具结果不累加也不重置。`ask_user_question` 的 `tool/result` 视为恢复沟通，重置 streak。 |

边界行为：

- 失败/被拒绝的 `plan_tree` 不会覆盖上一份好计划或上一个审批态；
- 同一 `callId` 的重复 call 记录按最新一条覆盖，重复 result 幂等；
- 未知或缺少 id 的事件不改变状态；
- 一个结束事件后不回退更新时间等纯呈现字段。

### 对外视图

`planView(state)` 输出可直接序列化的对象，并按 state 引用做 `WeakMap` 缓存，保证未变化时不发布新快照：

```js
{
  version: 3,
  hasPlan: true,
  approval: 'pending' | 'approved' | null,
  planId: 'plan:<callId>',
  title, nodes,
  progress: { total, completed, inProgress, pending, blocked, percent },
  status: 'running' | 'complete' | 'stopped' | 'idle',
  turnNumber, turnActive,
  inProgressTitle, nextPendingTitle,   // 首个对应状态的节点标题
  active: { callId, name, target, startedAt } | null,
  timings: [{ id, estimateMs, actualMs, active, overdue, overdueMs, overdueReason, startedAt, endedAt, observedAt }],
  observedAt,                           // 未变化事件重放保持同值，客户端每秒加 live delta
  updatedAt,
  guard: { consecutiveRejections: 0, tripped: false, lastKind: null }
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

投影注册定义使用 `stateVersion: 3`、`viewSchema` 的 `version` 为 4，`wire.view = planView`，`wire.summary = false`。注册返回的句柄提供 `stateOf(session)`，供守卫和工具读取内部状态。`guard.tripped` 在连续拒绝达到 `GUARD_REJECTION_THRESHOLD = 3` 时为真；无计划空态同样带该字段。

## 3. “先展示、确认一次、范围内放行、偏离再确认”守卫

用户规则（2026-12-19 澄清）：**先把自己打算怎么执行展示出来，执行前向用户确认一次；获批后在原方案范围内直接做，例如用本机已有环境直接编译，缺少所需条件或出现很大偏离时才再通知用户、提出替代办法并取得授权。**

这句话拆成两个独立闸门和一条软契约：

1. **方案门（先展示）**：本轮尚无有效计划，除沟通工具与 `plan_tree` 外的工作工具一律被拒绝：

   > This task does not have a plan tree yet. Call plan_tree first with your proposed approach (title, nodes, and approval:"pending" or omitted). Do not execute work yet; after showing the plan, ask the user to confirm it.

2. **确认门（执行前只确认一次）**：本轮已有计划但 `approval !== 'approved'`（新方案默认显式 `pending`），工作工具仍被拒绝：

   > The current plan is awaiting the user's explicit confirmation. Do not execute work tools yet. Explain the approach briefly and ask the user to confirm (prefer ask_user_question). Only after the user clearly says yes, call plan_tree with the same plan and approval:"approved", then retry this tool call.

   用户明确同意后，模型用同一方案写入 `approval:"approved"`。守卫放行**所有**工作工具，不按命令白名单逐项卡：已有编译器/构建工具、读额外项目文件、改代码、运行测试、常规参数、临时文件位置与小范围实现选择都属于已确认方案内的执行细节。`PLAN_POLICY_TEXT` 还要求获批后直接接着做第一步，不要再把方案念一遍然后停下等批准。

3. **受阻/重大偏离门（才需要再确认）**：当前计划只要含有任何 `blocked` 节点，工作工具立即再次被一律拒绝，不论计划是否 `approved`、是否有进行中步骤、是否是旧格式在途计划：

   > At least one step in the current plan is blocked. Stop before deviating or improvising. Keep the blocked step in plan_tree with a short note saying what is missing or what has changed, and explain the situation and concrete options to the user. Only plan_tree, ask_user_question, and session context tools (compress, decompress, search_context, acp_status, todo_write) are allowed until the user responds. After the user supplies what is missing or authorizes a changed approach, submit the revised unblocked plan with approval:"approved", then retry this work call.

**何时算重大偏离（软契约，由模型按提示词判断）**：改变目标/交付物/范围/成本/风险/数据去向；更换主要方案、技术或新增外部权限/账户；缺少阻碍已确认路线的编译器、运行时、依赖、凭据、必要文件或其他前置条件。小的同类选择（比如已有多个编译器时选一个可用且合适的、常规 flags、读别的项目文件、修 typo、瞬时失败重试）不触发再次确认。模型若发现自己想“先换个方法试试/装个东西”，那已是重大偏离，必须停。

**受阻时模型的约定动作**：把完整修订树保存为 `approval:"pending"`，受影响步骤设为 `blocked`，在 `note` 写清缺什么/为何走不通，可保留已完成步骤与建议的替代 `pending` 步骤；用 `ask_user_question` 或回复平实解释情况与选项，然后等待。只有用户补充条件或明确选择替代方案后，模型才能提交修订的、无 `blocked` 的 `approval:"approved"` 计划。用户拒绝则另提选项或停止。

**Progress Tree 已彻底移除**：用户决定保留自制版本后，通过 `plugin_manager remove_bundle` 删除了 `@local/dsh-progress-tree`，并移除了所有 `progress_*` 兼容豁免与提示。右侧栏只保留自制「任务计划」页签。

判定条件（`evaluatePlanGuard`，实际顺序见 `lib/guard.js`）：

- `name === 'plan_tree'` → 放行（用于展示提案、记录受阻、写入用户确认后的无受阻修订）；
- `name` 在 `COMMUNICATION_TOOLS`（目前为 `ask_user_question`）→ 放行（用于澄清、确认或请求替代授权，本身不执行外部工作）；
- `name` 在 `CONTEXT_TOOLS`（`compress`、`decompress`、`search_context`、`acp_status`、`acp_cache`、`acp_read_original_image`、`todo_write`）→ 放行（只维护会话上下文、读取被折叠的图片或读取缓存统计，不读写用户的目标系统）；这项豁免独立于计划状态，避免上下文已满的模型在无计划、待确认或受阻时反复重试 `compress` 而被永久困住。
- `name` 在 `DISCOVERY_TOOLS`（`skill`、`load_workspace_dependencies`、`cordis_inspect`、`list_agents`、`wait_agent`、`list_subagent_models`、`job_list`、`job_output`、`schedule_list`、`schedule_view`、`get_goal`）→ 放行（只加载说明或读取元数据/只读状态）。`read`、`glob`、`grep`、`read_image` 等目标读取不是 discovery，`job_kill`、schedule 修改、goal 修改和 subagent 启动也不是，都继续受闸门约束。
- 子代理（`header.origin === 'subagent'` 或 `delegationDepth > 0`）→ 放行；
- 没有有效状态、非活跃回合或回合号缺失 → 放行；
- 计算 `grandfathered = turnStartedAt < activatedAt`（仅插件安装/重载时已在途的回合）；
- 本轮已有成功计划（`state.plan.turn === state.turnNumber`）：
  - 有 `blocked` 节点 → 拒绝，`PLAN_BLOCKED_REASON`（优先于审批检查）；
  - `plan.approval === 'approved'` → 放行；
  - 旧计划 `plan.approval === undefined` 且 `grandfathered` → 放行（只兼容未升级时已在进行的会话）；
- 其他（显式 `pending`、或热重载后新的待确认方案、或缺少审批的旧格式但非在途）→ 拒绝，`PLAN_APPROVAL_REASON`；
- 本轮还没有成功计划：`grandfathered` → 放行，否则拒绝 `PLAN_GUARD_REASON`。

拒绝使用三种 kind：`no-plan`、`approval`、`blocked`。`deny(kind, reason, state)` 统计该 kind 的连续普通/升级拒绝次数；第 3 次及以后返回 `planGuardCircuitReason(kind)`，明确告知模型停止重试并调用 `ask_user_question` 或直接回复。被拒绝的工作调用不会改变计划；允许的上下文/发现工具调用不算工作、不累加也不重置计数，只有 `plan_tree` 结果、`ask_user_question` 完成、用户消息或新回合才会重置。客户端在 `guard.tripped` 时渲染 `role="alert"` 横幅，文案说明计划状态未改变、请用户直接回复或选择方案。此机制是提示词/拒绝文案与可见告警，不是宿主强制中止模型循环。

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

## 4. 每步耗时、实时增长与超时原因

`lib/timing.js` 只用纯函数处理可序列化的计时记录，所有时间都取自 DSH 事件时间或实际的 `Date.now()`；浏览器渲染快慢不会反过来改变计时数据。

- **预估**：节点 `estimateMinutes` × 60,000 得到 `estimateMs`。公开 JSON Schema 只声明 `type: number`（DSH 支持的是受限 schema 子集，实测加入 `minimum`/`maximum` 会让整个插件激活失败）；`normalizePlan` 在运行时强制正有限数、范围和小数位，输出保留两位小数。
- **内部计时记录**：`{ id, startedAt, activeSince, endedAt, accumulatedMs, overdueReason }`。`startedAt` 是第一次进入 `in_progress` 的提交时间，`activeSince` 只在正在计时时非空；`accumulatedMs` 是此前已经结算的活跃时长。
- **开始与暂停/恢复**：每次成功的 `plan_tree` 提交时，若旧记录还有打开区间，先把 `commitTime - activeSince` 结算进 `accumulatedMs`，再按新状态快照。`in_progress` 节点保留原 `startedAt`/累计值并重新设置 `activeSince=now`；离开 `in_progress` 后区间关闭并保留累计；以后再进入则从原累计继续。`pending` 不会仅因计划存在就产生虚假耗时；直接从 `pending` 变 `completed`/`blocked` 只记录结束时间，不编造从未观测到的活跃时长。
- **回合结束**：`turn/end` 调用 `settleTimings` 冻结仍在 `in_progress` 的节点，幂等；`turn/start` 开新回合时清空旧计时和旧计划。失败、畸形或被拒绝的 `plan_tree` 不提交快照，也不重置计时。
- **对外派生**：`buildTimingView(nodes, timers, observedAt)` 计算 `actualMs = accumulatedMs + (observedAt - activeSince)`（仅当区间打开且节点仍为进行中），并给出 `estimateMs`、`active`、`overdue = actualMs > estimateMs`、`overdueMs = max(0, actualMs - estimateMs)`、`overdueReason`（仅接受非空字符串；否则 null）、`startedAt/endedAt/observedAt`。旧节点缺少预估或没有计时记录时相应字段为 null；不会推测实际耗时。
- **实时刷新**：投影视图的 `observedAt` 是最近提交事件的时间。浏览器用该快照的 `actualMs` 加上 `Date.now() - observedAt`（仅活动节点）并每秒重绘，所以两次工具调用之间数字仍在跳动；服务端无需每秒写日志。回合停止、步骤完成或页面刷新后重放得到一致的冻结数据。
- **超时的因果说明**：`overdueReason` 是节点可选字段，写入后进入计时记录；后续更新省略时保留。`overdueReview(previousNodes, timers, nextNodes, at)` 只在提交新计划**之前**检查旧累计：若某节点已超时、仍无原因且仍存在于修订后的计划中，则回报 `{ id, title, estimateMinutes, actualMinutes, overdueMinutes }`。若这次提交带了原因，或已删掉该节点，则不提醒。`index.js` 把结果显示为 `Time check` 软提醒；它不修改 `approval`、`status`、节点或守卫状态。
- **文案与回退**：进行中/完成显示「已用 …」；完成后详情用「实际用时」；超时标题行显示「超时 …」和「超时原因 …」，详情用「超出预估」。没有原因时显示「尚未说明，等待 DSH 补充。」而不是编造原因。时长格式化使用中文/英文单位，超过一小时显示小时与分钟，保留必要的秒以便看出实时跳动。
- **边界**：计时只累计“已提交计划中标记为 in_progress”的墙钟时间，并不能测量模型在提交首个计划前的隐藏思考，也无法辨别并行工作是否应分摊给多个进行中节点；因此它是用户可见的进度预期，不是计费或精确性能剖析。等待用户授权时模型通常把节点标为 pending，因而这段时间不计入。

## 5. 活动摘要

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

## 6. 浏览器端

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
- **状态源**：`useProjection('plan_tree')`；未加载时为 `undefined`，显示骨架屏而不是空计划。视图中的 `timings` 是服务端快照；组件仅在存在正在计时的节点时用每秒触发的本地 `now` 状态做展示层外推，卸载时清理定时器，不回写投影。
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
  - 每步标题下方渲染耗时徽标：有预估时显示「预计 X」；进行中显示「已用 X」且每秒跳动，完成/受阻显示「已用 X」或实际用时，待开始且尚未计时只显示预估。超过预估时追加醒目的「超时 X」，并在下一行直接展示「超时原因 …」；没有原因时显示「尚未说明，等待 DSH 补充。」。旧计划没有 `estimateMinutes`/计时记录时不显示虚假的 0 分钟或超时。
  - 展开区 `NodeDetail` 按顺序展示「做什么」「需要工具」「详细步骤」：正文为 `detail`；工具标签是 `node.tools` 与各子步骤 `tool` 的并集（去重）；子步骤是带序号的 `<ol>`，每项展示对应工具标签、标题与说明。
  - 展开区在有耗时时增加时间明细：「预计用时」「已用/实际用时」「超出预估」及超时原因；进行中时已用时间与标题徽标一致并实时增长。时长用中文或英文可读单位，跨小时不显示难读的大秒数；用于辅助判断进度，不添加确认或阻止按钮。
  - 若旧节点没有任何详情字段，展开区显示简短的“暂无补充详情”回退文案，不报错。
  - `open` 状态由原生元素管理，不改写计划视图；父节点折叠时不会卸载其子树，重新展开时保留子节点展开状态。

## 7. 打包与安装

- `package.json` 声明 `exports`（根、`./client`、locale、icon）、`dsh.bundle.patch` 和 `dsh.client`。`dsh.client.inject` 列出 conversation、sidebar-right、session、locale 四个客户端依赖。
- `cordis.patch.yml` 只有一个 `insert` 行：`id: plan-tree`，`name: '@local/dsh-plan-tree'`。
- 通过 DSH 插件管理 `install_bundle(target=包目录)` 安装，本机以 pnpm `link:` 进入桌面 profile；无 npm 下载依赖。
- 兼容性说明：使用了 DSH 内部的 projection、tools.guard、sidebarRightTabs 等扩展 API。升级 DSH 后应先重跑测试，并在真实界面确认；如果 API 变动，`verify-session.mjs` 与失败信息能快速定位宿主/客户端接线问题。
- 2026-12-19 本机配置：用户决定只保留自制版本后，已移除市集插件 `@local/dsh-progress-tree`；桌面 profile 的 `dependencies`、`node_modules` 与 bundle 列表均只剩 `@local/dsh-plan-tree`。重载自制插件用 `plugin_manager set_plugin enabled=false → true`（行 id `include:plan-tree`），然后新 `plan_tree` 才使用最新 schema/policy。

## 8. 测试策略与已做验证

- `test/plan.test.mjs`：规范化、去空白、限制边界、重复 id、缺失父、环、未知字段、输出计数、`approval` 默认值/允许值/非法值拒绝、步骤详情与子步骤、`estimateMinutes` 的正数/范围/小数位/类型校验与 schema 关键字、`overdueReason` 清理/长度/类型校验、旧计划省略耗时的兼容、策略明文要求。
- `test/activity.test.mjs`：各工具类型目标摘要、长文本截断、畸形参数不抛错。
- `test/projection.test.mjs`：definition 契约（`stateVersion:3`、视图 `version:4`）、成功结果才替换计划、失败候选不发布、`approval` 随成功结果更新且旧日志缺字段兼容、生命周期状态、中断后 stopped、视图缓存；计时跨提交累计/保留原因、暂停后不因墙钟流逝增长、完成后冻结、`pending` 不产生虚假活跃时间、`turn/end` 冻结并能恢复重放；真实守卫拒绝（含升级文案）累加连续计数、普通工具错误与允许的上下文/发现工具不误计也不重置、有效 `plan_tree`/`ask_user_question`/用户消息/回合边界会重置。
- `test/timing.test.mjs`：纯计时快照、累计与恢复（暂停/完成/待开始不虚增）、`buildTimingView` 超时/未超时/缺预估/无记录/原因保留、`overdueReview` 只提醒无原因且仍存在的节点、回合结束冻结幂等、旧节点与异常计时记录容错。
- `test/guard.test.mjs`：无计划拒绝；新 `pending` 方案仍然拒绝工作工具；上下文工具（`compress`、`decompress`、`search_context`、`acp_status`、`acp_cache`、`acp_read_original_image`、`todo_write`）与发现工具（`skill`、`load_workspace_dependencies`、`cordis_inspect`、`list_agents`、`wait_agent`、`list_subagent_models`、`job_list`、`job_output`、`schedule_list`、`schedule_view`、`get_goal`）在无计划、待确认、受阻三种状态下全部放行且不解除工作闸门；`read`/`read_image`/`glob`/`grep`/`pwsh`/写入/网络/子代理/任务变更等目标工作仍被拒绝；用户确认后以同方案写入 `approved` 放行范围内工作工具；改回 `pending` 再关门；已批准方案出现 `blocked` 优先拒绝；用户补充或选择替代后无受阻 `approved` 才恢复；下一回合再需先提案确认；前两次拒绝给出普通指引、第三次升级为熔断提示且不授权；允许的上下文工具成功不冷却计数，`ask_user_question`/成功 `plan_tree`/用户消息/回合边界才重置；旧版缺审批字段仅在在途回合兼容；子代理、沟通工具、无状态 fail-open；不包含已移除 `progress_*`。
- `test/host.test.mjs`：注册四项、工具执行/错误/渲染、system prompt（含先展示、确认一次、范围内直接做、重大偏离/缺前置条件再确认契约、上下文与发现工具始终可用且不得重试被拒工作调用）、耗时/超时说明注入与 `Time check` 只软提醒不改变审批或状态、真实工具输出中的守卫提示、guard 接线（安装入口拒绝、保存 pending 后仍拒绝、通讯与 `compress` 放行、approved 后才放行、阻断保护）、权限拒绝路径。
- `test/client.test.mjs`：使用伪浏览器环境加载真实 `client.js`，验证模块注册、依赖注入、样式清理、locale、tab 与 slot、自动打开规则和清理；原生 `details/summary` 展开后的详情、工具并集、带序号子步骤、中英文文案、旧计划空详情回退、完成卡片正确数字；pending 时显示待确认且不显示运行中、approved 时显示已确认范围、blocked 时显示警示不显示正在推进；每秒计时状态、已用/预计/实际/超时徽标与原因、原因缺失回退、旧数据无耗时不显示；连续拒绝达到阈值时显示可操作的熔断告警（有计划与无计划两种空态），同时保持待确认语义、不伪装成已批准或进行中。
- Windows 上早期受限沙箱中 `node --test` 默认的隔离子进程曾被拦为 `spawn EPERM`，所以文档命令保留 `--test-isolation=none`（全部为纯函数/伪对象测试）。守卫加固后的最终回归使用 DSH 自带 Node `v24.22.3`：`& "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" --test --test-isolation=none "test/*.test.mjs"`，**65/65 通过**。耗时版此前的回归为 58/58；首次真实重载发现 DSH JSON Schema 子集不接受 `minimum`/`maximum`，已改为运行时强校验并加入回归断言。
- 安装后的详情版实测（2026-12-19 早前）：带 `detail`、`tools`、`substeps` 的真实 `plan_tree` 在重载后保存成功；在真实窗口展开步骤，看到「做什么」「需要调用」「详细步骤」与子步骤工具/说明。`scripts/verify-session.mjs` 列出历史失败但只把最后一次调用失败视为验证失败，并打印投影审批态。
- **上一次确认流程改版实测（历史）**：代码与旧测试调整后当时 41/41 通过；停用再启用 `include:plan-tree` 后实时会话已出现“先展示、确认一次后直接执行、重大偏离或缺前置条件才停”的提示与守卫；真实提交获批 4 步计划成功，窗口显示「已确认范围」，只有「任务计划」页签。该次验收截图保留在 [`plan-tree-expanded.png`](plan-tree-expanded.png)。
- **本次计时版真实运行实测**：58/58 自动化通过；重载 `include:plan-tree` 后先因受限 schema 的 `minimum/maximum` 关键字激活失败，代码改为类型声明加 `normalizePlan` 运行时校验并回归后重新启用成功。向当前真实会话写入带 5 步、每步预估与说明的获批计划成功（4 步完成、最后一步进行中）。只读重放 `scripts/verify-session.mjs` 确认最新投影为 `approval=approved`、`4/4` 节点有说明与工具、耗时数据与超时原因存在。实际 DSH 窗口截图中第一步显示「预计 10 分钟 · 已用 11 分 48 秒 · 超时 1 分 49 秒」及实际原因，进行中步骤由 21 秒跳到 23 秒，证明前端在无新事件时仍每秒刷新；徽标「已确认范围」、进度 80% 正常。
- **双语真实界面截图**：README 的英文段使用 [`plan-tree-timing.en.png`](plan-tree-timing.en.png) 与 [`plan-tree-expanded.en.png`](plan-tree-expanded.en.png)，中文段使用 [`plan-tree-timing.zh.png`](plan-tree-timing.zh.png) 与 [`plan-tree-expanded.zh.png`](plan-tree-expanded.zh.png)。它们都是从真实 DSH 桌面窗口裁剪的右侧栏画面（369×978）。
- 英文计时图在把 DSH 语言设为 English 后拍摄，包含英文界面的预估、实际耗时、超时时长与原因、实时增长的进行中步骤及确认徽标；英文详情图展开了步骤，包含 `What this step does`、`Tools needed` 与 `Detailed steps`。中文计时图与旧版中文详情图保留原画面，旧文件名 `plan-tree-timing.png`、`plan-tree-expanded.png` 继续作为兼容副本存在。为支持实时切换语言，客户端额外注册了 `sidebar.right.pane.tab.title` 插槽，让已打开的「任务计划 / Task plan」页签标题也跟随 locale。
- **守卫加固版只读重放验证（2026-12-20）**：用真实的 `session.v4.jsonl.zstd`（只读解压、不写回）重放 `7d6090d3` 的 8,863 条事件与 `fe6f7a1e` 的 9,274 条事件，得到视图 `version:4`。日志中 2+1 与 54+64 次真实守卫拒绝被分类，25+27 次普通工具错误被忽略；`7d6090d3` 只有 3 段长度为 1 的拒绝，均未触发熔断；`fe6f7a1e` 的 14 段拒绝中 7 段达到阈值（最长 37 次），分别由 `turn/end`（5 段）与 `user/message`（2 段）冷却。两份日志最终计数都回到 0，审批状态没有被重放器修改。本轮未重新操作真实桌面窗口截图：熔断告警的 DOM、中英文文案与状态样式由 `client.test.mjs` 的伪浏览器渲染覆盖，确定性拒绝/放行与计数由 `guard.test.mjs`、`projection.test.mjs`、`host.test.mjs` 覆盖。

## 9. 已知取舍与后续可扩展点

- **确认一次 + 状态闸门，而不是逐步批准**：用户体验目标是不要每个常规编译/命令都打断；因此守卫只按 plan 的 `approval` 和 `blocked` 做粗粒度闸门，不按工具做 ask-per-command。代价是“偏离是否重大”依赖模型理解提示词，不能完全靠程序判定。提示词列举正反例并要求受阻/重大改道先提交 `pending` 来降低误判。
- **`pending` 与 `blocked` 分开**：pending 是“等你第一次确认或确认修订”；blocked 是某个步骤走不下去/需改变方向。一个已批准计划出现 blocked 会重新关门，即使同时留有进行中步骤；这样可以防止旧批准被当作无限许可。
- **旧的 in-flight 兼容是有限豁免**：只对安装/重载前已开始且计划缺 `approval` 的旧版回合放行；新规范化输出总是包含 `approval`，新调用/新 turn 都受守卫约束；显式 pending/blocked 对老回合同样生效。
- **授权语义不是密码学认证**：守卫信任模型写入的 `approval` 状态，不能验证用户真实答复；模型违背指令自行批准属于会被日志记录的行为违规，不是技术绕过。真正的权限仍由 DSH 自身访问控制与沙箱负责。
- **整树替换**：实现简单、幂等、便于模型恢复上下文；每次必须带正确 `approval`，漏带回到 pending 会触发确认门（这也是防静默丢失批准的安全失败方向）。成本是长计划每步需重发整棵树（上限 80 节点很小，可接受）。
- **守卫 fail-open**：投影异常时优先保证 DSH 可用，可能暂时放过未确认工具；比 fail-closed 卡死所有任务更合理。
- **活动只到工具粒度**：不会实时转述模型推理文本，也不解析工具输出中的进度百分比；这是隐私与“精简”的取舍。顶部实时卡片只读 `tool/call` 与 `tool/result` 的精简目标。
- **详情属于计划而不是执行日志**：`detail`、`tools`、`substeps` 是模型在写计划时声明的内容，随整棵树重发并消耗一定上下文；因此设置长度与条目上限并要求精简。它们不能证明某个工具已成功调用，实际动作只由会话工具事件显示；详情折叠默认关闭。
- **只由原生折叠管理详情**：详情展开状态不写入计划视图或额外存储，刷新后由同一份计划快照重建；计时版仅增加一个在活动计时存在时每秒更新的本地 `now` 状态，不写回日志。代价是整棵树一次渲染全部详情节点（上限 80 节点、每节点最多 12 子步骤，规模受控）。
- **耗时是展示性预期，不是审批或硬超时器**：`estimateMinutes` 由模型估量，后台按可见的 `in_progress` 墙钟累计；没有自动取消、报警弹窗或强制中断。超时后标题/详情显示并软提醒模型补 `overdueReason`，审批仍只看 `approval` 与 `blocked`。模型若虚报预估、漏标进行中或原因不实，代码无法验证；它旨在让用户看见执行节奏与偏差，而非计费/绩效审计。
- **保持单步 in_progress 是提示建议**：校验不强制唯一，因为并行/多根任务可能需要多个进行中；百分比仍按完成节点数计算。
- **没有独立存储/网络调用**：刷新后从 DSH 日志重建；无迁移负担，也意味着计划和活动历史依赖 DSH 日志本身。
- **非中英语言回退英文**：插件管理元数据已提供 9 种语言；面板内完整翻译目前只有 zh/en。可按同一结构在 `client.js` 的 locale 表里补齐。
- **可扩展点**：将来若 DSH 提供受内核验证的交互授权记录，可把 `approval` 从模型写入状态升级为基于真实用户交互的签名/回执；目前宿主 API 没有这种批准原语，因此诚实保留为提示词 + 可审计状态契约。

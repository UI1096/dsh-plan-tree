# dsh-plan-tree

**English** | [简体中文](#简体中文)

## English

> **More autonomy, less drift.** Confirm the direction once, then keep DSH inside it — and make it check what already exists before building something new.

`dsh-plan-tree` is a zero-dependency, no-build plugin for DeepSeek Harness (DSH) that adds plan-first guardrails to long-running, high-autonomy work. It turns the intended approach into a live, expandable plan tree in the right sidebar, so you can see what DSH plans to do, how each step is progressing, and when it needs your decision.

### Problems it solves

- **Scope drift when the agent has full permissions.** Broad autonomy reduces interruptions, but on long tasks a model can wander from the original goal, widen the scope, silently switch its main approach, or keep pushing when a required resource is missing. `dsh-plan-tree` makes the approach visible before execution and puts a state gate in front of work tools: no approved plan, no work; a material change or missing prerequisite must be explained and confirmed before execution continues. Once a direction is approved, routine reads, edits, builds, and tests inside it no longer need repeated permission.
- **Reinventing the wheel.** An agent may start writing a helper, package, or subsystem without checking whether the repository, an installed dependency, or DSH already provides a fitting solution. For coding and implementation tasks, the plugin asks DSH to include an early read-only inventory of existing implementations, dependencies, installed tools, and DSH capabilities, prefer reuse or extension, and state what it checked and why existing options do not fit if a new implementation is genuinely needed.

The deterministic guard enforces approval and blocked state; it does not analyze your code for semantic duplication or independently decide whether a step has drifted. Reuse-first planning and recognizing a material deviation are prompt-and-state obligations made visible in the plan tree. This is a workflow guardrail, not a replacement for filesystem, sandbox, or permission controls.

### Highlights

- **Show before acting.** Every new task starts with `plan_tree`: DSH presents its approach in the sidebar with the status **Needs your OK**. Work tools stay locked until the plan is confirmed.
- **Confirm once, then work within scope.** After you explicitly agree, DSH confirms the same plan and moves ahead. Reading files, editing code within the approved scope, using an already-installed compiler or runtime, choosing ordinary build flags, running tests, and retrying transient failures do not need repeated permission.
- **Ask again only for a real change or a missing prerequisite.** If the task needs a different core approach, a wider scope, more cost or risk, or something that is not available locally — a compiler, dependency, credential, or required file — DSH stops, marks the affected step **Blocked**, and explains the options.
- **Inventory before building.** For coding work, the planning prompt asks for an early read-only check of existing project implementations, dependencies, installed tools, and DSH capabilities. DSH should reuse or extend a fitting solution and justify any genuinely necessary new helper, package, or subsystem. This is model guidance, not automatic duplicate-code detection.
- **Concise live activity.** The top card tells you what is happening right now, such as reading a particular file or running a command. Progress updates as the plan advances.
- **Every step can be expanded.** Click a step to see what it does, which real DSH tools it needs, and its ordered sub-steps.
- **Progress includes time.** Each step shows an estimate and either elapsed time while active or actual time once finished. Running over an estimate is informational only: it shows how long over and why, and never pauses work or asks for another confirmation.

### How a task runs

Just give DSH a normal task. No special command is required. For example, imagine asking it to build a project:

1. **See the intended approach.** The first tool call is `plan_tree`, normally with `approval:"pending"` and every step `pending`. The right sidebar shows the plan, and the status reads **Needs your OK**. You can already expand any step to inspect its details and required tools.
2. **Confirm once.** DSH briefly restates the goal and approach and asks whether to proceed. You can simply reply “Yes, go ahead”; if you want changes, say what to change.
3. **Work within the confirmed scope.** DSH updates the same plan to `approval:"approved"` and marks the current step `in_progress`. The guard opens. An existing compiler or runtime, project files, code edits, commands, and tests inside that scope now run without a separate confirmation for each action. For coding work, DSH first inventories existing implementations, dependencies, installed tools, and DSH capabilities; it prefers reuse or extension and records what it checked and why a new helper, package, or subsystem is genuinely necessary.
4. **Stop before a material deviation.** If the required compiler or environment is not present, a dependency or credential is missing, extra software must be installed, or DSH wants to switch the core technical approach or change scope, cost, or risk, it must stop first. It keeps the affected step `blocked`, submits a revised plan with `approval:"pending"`, and explains what is missing and which options exist.
5. **Resume after an explicit decision.** Once you provide the missing resource or choose a different approach, DSH records the revised, unblocked plan with `approval:"approved"` and resumes. Work tools are refused while the plan is blocked.
6. **Keep the process visible.** The live card shows the current file, command, or other action; the tree shows progress and timing; expanded steps keep the detail needed to understand the work.

Pure conversation does not need a plan. Delegated sub-agent tasks are outside the top-level planning guard. The guard enforces **no confirmation, no work** and **blocked, no work**. Whether DSH actually received your consent, kept a step on topic, or avoided semantic duplication is a prompt-and-state contract, not something the guard analyzes or a cryptographic check; see [Guard behavior](#guard-behavior-at-a-glance).

### Timing and overruns

- **Estimate.** The model gives each step `estimateMinutes` when creating the plan: a rough amount of hands-on work from the step's start to its completion. The accepted range is `0.01–1440` minutes, rounded to at most two decimals. It is a planning estimate, not a deadline, and does not include time spent waiting for you.
- **Elapsed time.** Timing starts when a step first enters `in_progress`, and the sidebar refreshes the active step every second. In the English UI you will see labels such as `Est. 10m`, `Elapsed 11m 48s`, and, when applicable, `1m 49s over`. Leaving `in_progress` — by completing, blocking, or moving back to `pending` — pauses the clock. Re-entering `in_progress` continues from the accumulated time. Finishing the plan or ending the run freezes it.
- **Actual time.** A completed step keeps its final accumulated time. Expanding the step shows its timing details: `Estimated`, `Actual`, and, when over, `Over estimate`.
- **An overrun is information, not a gate.** When actual time exceeds the estimate, the step heading shows how long it is over and displays `Why it ran over`. If the model has not supplied a reason by its next update, the sidebar says `Not explained yet — waiting for DSH to add the reason.` The tool result also reminds the model to add the reason on its next `plan_tree` update. An overrun does **not** change `approval`, does **not** count as `blocked`, does **not** block tools, and does **not** trigger a confirmation request.
- **Reasons describe what happened.** On a later plan update, the model can add `overdueReason` (up to 500 characters) to the affected step — for example, explaining that a real test failure required fixing two edge cases and rerunning. The reason is retained on later updates. A new estimate does not erase already accumulated time, and extending an estimate does not require reconfirmation.
- **Legacy plans remain readable.** Old logs without estimates or timing records still render; the plugin never invents elapsed time for them. Every node in a new `plan_tree` call must include `estimateMinutes`.

### When DSH should check back

| Continue directly within the confirmed scope | Stop, revise the plan, and ask first |
| --- | --- |
| Use already-installed compilers, runtimes, package managers, and test commands | The required compiler, runtime, dependency, credential, or key file is missing and you must supply it or authorize installation |
| Choose ordinary build flags, command syntax, a working directory, or temporary output locations | Switch the primary language, framework, architecture, or technical approach; install major new software |
| Read additional project files, locate commands, edit code within the confirmed scope, fix typos | Change the user's goal, deliverables, scope, cost, risk, data destination, or newly required external permissions |
| Rerun tests and handle transient failures that do not change the direction | A product or trade-off decision needs your input, or DSH is considering “trying a different approach” |
| A step takes longer than estimated: continue the work and later record the factual reason | Time alone is never a reason to deviate, block, or ask for confirmation again |

In short: **confirm the approach once, then work comfortably inside it; come back only when something essential is missing or the direction really changes.** Normal troubleshooting and retries within the same approach are not deviations.

### When a plan is blocked

1. **Stop before taking the deviating action.** DSH does not silently switch the core approach or install a missing environment on its own.
2. **State what is wrong.** It calls `plan_tree` with overall `approval:"pending"` and marks the affected step `blocked`, using `note` to explain the missing prerequisite or material change. It may propose alternative steps, but must not hide the blocker, mark it complete, or claim approval to get around the gate.
3. **Present options and wait.** DSH explains the situation, impact, and concrete choices — with `ask_user_question` or directly in its reply — and waits for your explicit answer. Silence, your original request, or DSH's own recommendation does not count as fresh confirmation.
4. **The guard pauses work tools.** While the current plan contains any `blocked` step, work tools such as `read`, `pwsh`, `apply_patch`, `web_search`, and `cua_run_code` are refused. `plan_tree`, `ask_user_question`, session context tools (`compress`, `decompress`, `search_context`, `acp_status`, `acp_cache`, `acp_read_original_image`, `todo_write`), `skill`, and read-only discovery/metadata tools remain available. Context and discovery tools never access your target systems or clear the gate, and using one never grants approval.
5. **Proceed only after your decision.** If you supply the missing resource or explicitly choose an alternative, DSH submits an unblocked revised plan with `approval:"approved"`, and the guard reopens. If you decline, it should offer another feasible option or stop.

### For the model: the `plan_tree` tool

Each call replaces the whole tree. Every node must include a rough duration; optionally add what it does, which tools it needs, and its sub-steps:

```json
{
  "title": "Build and verify the local project",
  "nodes": [
    { "id": "inspect", "title": "Check the project layout and available compiler", "status": "pending", "estimateMinutes": 2 },
    { "id": "build", "title": "Build with the existing local compiler", "status": "pending", "estimateMinutes": 5 },
    { "id": "verify", "title": "Run the existing tests and summarize results", "status": "pending", "estimateMinutes": 3 }
  ]
}
```

Omitting `approval` is equivalent to `"pending"`. This is a proposal awaiting confirmation: save it, ask the user, and do not start work.

After the user explicitly confirms, update the **same approach** to an executable state:

```json
{
  "title": "Build and verify the local project",
  "approval": "approved",
  "nodes": [
    { "id": "inspect", "title": "Check the project layout and available compiler", "status": "in_progress", "estimateMinutes": 2 },
    { "id": "build", "title": "Build with the existing local compiler", "status": "pending", "estimateMinutes": 5 },
    { "id": "verify", "title": "Run the existing tests and summarize results", "status": "pending", "estimateMinutes": 3 }
  ]
}
```

Within a confirmed approach, routine status changes, notes, file paths, ordinary flags, small implementation choices, and wording tweaks should be sent with `approval:"approved"` — do not ask again for every command. If a material deviation or missing prerequisite appears, submit the revised plan as `approval:"pending"` with the affected step `blocked`, then ask. If a step has already exceeded `estimateMinutes`, add its factual `overdueReason` on the next update while keeping `status` and `approval` truthful; do not pause work merely because of the overrun.

### Node fields and limits

`title` and each node's `id`, `title`, `status`, and `estimateMinutes` are required. Top-level `approval` is optional (`pending` or `approved`, default `pending`). Optional node fields are `parent`, `note`, `detail`, `tools`, `substeps`, and `overdueReason`; blank optional values are dropped. Older saved plans remain readable.

| Field | Meaning and limits |
| --- | --- |
| `status` | `pending` (Not started), `in_progress`, `completed` (Done), or `blocked` (Blocked — explain why in `note`; this pauses the work guard). |
| `parent` | `id` of another node; omit for a root node. Duplicate ids, unknown parents, and cycles are rejected. |
| `detail` | What the step does: up to 1,000 characters describing concrete actions, target location, and expected result. |
| `tools` | Up to 12 unique real DSH tool names, each up to 64 characters — for example `read`, `apply_patch`, `pwsh`, `web_search`. |
| `substeps` | Up to 12 ordered actions. Each requires `title` (up to 160 characters) and may include `tool` (real DSH tool name, up to 64 characters) and `detail` (up to 600 characters). Use child nodes instead when an action needs its own status, timing, or hierarchy. |
| `estimateMinutes` | Required positive number of minutes from `0.01` to `1440`, with at most two decimals. A workload estimate, not a deadline or approval condition. |
| `overdueReason` | Add after actual time exceeds the estimate; up to 500 characters describing the real cause. Retained on later updates; the tool reminds the model to fill a missing reason on the next update. |

Other limits: at most 80 nodes; plan title and node titles up to 160 characters; `id` up to 64; `note` up to 400. Overlong values or unknown fields return a clear input error. A failed call never replaces the previous valid plan; only a successful `plan_tree` result updates the tree.

The guard checks the plan's `approval` and `blocked` state. After approval, progress updates should keep `approval:"approved"`; changing the plan back to `pending` or adding a `blocked` step closes the work gate again. `tools` and sub-step `tool` values state intent and do not prove that a tool was called — the live activity card reflects actual tool events.

### Sidebar and live activity

- **Auto-open.** When a new task plan appears, the right sidebar opens the **Task plan** tab. Switching to a historical conversation shows that conversation's saved plan without stealing the sidebar from the page you are viewing.
- **Clear status.** The header prioritizes blocked or unconfirmed states. English labels include **Needs your OK**, **Confirmed scope**, **In progress**, **Action needed**, **Done**, and **Paused**; the plan chip distinguishes `Awaiting confirmation` from `Confirmed scope`.
- **Concise activity.** The panel reads only existing `tool/call` and `tool/result` session events; it does not reveal the model's private reasoning. With a tool running, it shows what is happening and a compact target: a file name for reads, the command's `description` when available, the first patched file, a website host and path for fetches, or a search term. Long targets are truncated to one line. No raw parameter JSON or long command body is displayed.
- **When no tool is running.** A pending proposal shows `Ready — waiting for your OK`; an approved plan shows the current or next step; a finished plan shows `Task complete`; a blocked step takes priority with a decision-needed message; an interrupted turn shows a paused state while keeping progress.
- **Expand for detail.** Each step uses native `details/summary`, so clicking or pressing Enter/Space on a focused heading expands or collapses it. Expanded content includes **What this step does**, **Tools needed**, **Detailed steps**, and **Time** when available. Steps without details show a short fallback instead of an error, and native expansion state is not stored in the plan.
- **Timing display.** Active steps update their elapsed time every second from a display-only browser timer. This does not write logs or alter the projection. If timing data or estimates are absent in an older plan, those labels are omitted rather than fabricated.

### Guard behavior at a glance

| Situation | Behavior |
| --- | --- |
| A new top-level task calls a work tool before creating a plan | Refused; the model is told to present its intended approach with `plan_tree` and get confirmation. |
| A plan is saved with `approval:"pending"` and a work tool is called | Refused; DSH must ask you and save the same plan with `approval:"approved"` after you explicitly agree. |
| `ask_user_question` is called before planning, while awaiting confirmation, or while blocked | Allowed — it is communication for clarification or confirmation, not execution. |
| Session context tools (`compress`, `decompress`, `search_context`, `acp_status`, `acp_cache`, `acp_read_original_image`, `todo_write`), `skill`, or read-only discovery/metadata tools are called before planning, while pending, or while blocked | Allowed — these only maintain session context, load instructions, or inspect metadata/status. Blocking them could trap a context-full model in a failed-tool retry loop before it reaches the confirmation question. Work tools stay refused, and none of these calls opens the gate. |
| An approved plan has no blocked steps | Work tools run normally, including existing compilers/runtimes, ordinary flags, tests, and retries. |
| A blocked step is added, or the plan becomes a pending revision | The work gate closes again. With any blocked step, `plan_tree`, `ask_user_question`, the context tools above, `skill`, and read-only discovery/metadata tools are allowed; target reads and work tools stay refused. |
| A closed gate refuses the same kind of work call three times in a row | The guard escalates its refusal with a circuit-breaker message and the sidebar shows an alert saying the plan state has not changed and the model should stop retrying. The gate does not open, and an allowed context call or the user's reply alone does not approve the plan; only a valid approved plan does. |
| `plan_tree` is called while waiting | Allowed, so DSH can record the blocker, submit a revision, or commit a user-confirmed unblocked plan. Work tools reopen only after a valid `approved` plan with no blockers. |
| Pure chat or greetings | No plan is invented; the guard acts only when a tool is about to execute. |
| Delegated sub-agent task | The top-level planning prompt and guard are bypassed. |
| Installing or hot-reloading while a turn is already running | That in-flight turn is exempt from the missing-plan gate. Legacy saved plans without `approval` are treated as approved to avoid breaking an active task; an explicit `pending` revision still needs confirmation. The next turn returns to the normal gate. |
| Plan validation fails | A clear input error is returned, the previous valid plan stays in place, and the work gate remains closed until the current turn has a valid confirmed plan. |
| A new turn starts | The previous turn's plan is cleared. A new confirmed plan is required; a new pending proposal opens the sidebar automatically. |
| Switching to a historical conversation | Its saved plan is shown, but the right sidebar is not taken over. |

If the projection is temporarily unavailable, the guard fails open so DSH remains usable. A closed sidebar tab hides the panel only; it does not disable the tool or guard. The circuit breaker is a refusal message plus a visible sidebar warning; it is not a host-enforced cancellation of the model turn.

### Validation and tests

The suite contains 65 `node:test` cases covering plan validation and limits, estimates and overdue reasons, timing start/pause/resume/freeze across turns, projection snapshots, informational-only overdue reminders, default/validation of approval fields, step details and sub-steps, activity summaries, the projection state machine, the pre-confirmation and blocked gates, context/discovery exemptions in every plan state, consecutive-denial accounting and the circuit-breaker escalation, approved-scope execution and re-confirmation of revisions, host registration, client registration and auto-open, native expandable details, timing UI, English/Chinese UI copy, legacy fallback, and completion-card counts.

Run the tests from the repository root:

```powershell
# If Node is not on PATH, use DSH's bundled runtime:
$node = "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
& $node --test --test-isolation=none "test/*.test.mjs"
```

If Node is already on PATH: `npm test`.

Verified on **2026-12-20** with the guard-hardening working tree (including the timing release):

- **Automated:** `65/65` passed on Node `v24.22.3`. The context/discovery exemptions are covered across no-plan, pending, and blocked states; repeated denials, breaker warnings, timing behavior, and legacy fallback all pass. DSH validates tool schemas against a subset that does not support `minimum`/`maximum`, so the range is enforced at runtime by `normalizePlan` and covered by tests.
- **Read-only real-session replay:** Replaying two saved DSH session logs through the updated projection recognized 121 genuine guard denials and ignored 52 ordinary tool errors. In the first log (`7d6090d3`), the three denials were isolated, so the breaker did not open. In the second (`fe6f7a1e`), 54 no-plan and 64 approval denials formed 14 streaks; seven reached the threshold and cooled when the turn ended (five) or a new user message arrived (two). Neither replay changed a plan's approval state or modified a session log.
- **Real reload and plan write (timing release):** After disabling and re-enabling the host plugin, DSH accepted a real five-step plan containing `estimateMinutes`, `approval:"approved"`, and step details.
- **Real window (timing release):** The sidebar showed `Est. 10m`, `Elapsed 11m 48s`, and `1m 49s over` together with the actual overdue reason. The next active step advanced from `21s` to `23s` while being observed, proving that live timing updates between tool events. Status, details, and progress remained functional.

Earlier verification on **2026-12-19** established the plan-first confirmation flow: live hot-reload injected the new prompt, a real confirmed four-step plan was accepted, and the window showed only this plugin's **Task plan** tab. Deliberate rejection paths (pending or blocked plans left in the active conversation) are exercised by the unit and host tests rather than by halting the user's real task. Consent itself is interpreted from the user's reply by the model; the guard enforces the recorded state and cannot authenticate whether the reply truly occurred.

### Install, update, and remove

This repository is a local DSH bundle. Load it from its directory through DSH's plugin management; the validated development setup links the folder into the desktop profile. There is no build step and no third-party dependency to install. The current working copy is `@local/dsh-plan-tree` `0.1.0`, enabled and applied in the DSH desktop profile used for testing.

DSH caches loaded host modules. After changing host-side code, disable and re-enable `@local/dsh-plan-tree` in DSH's plugin manager, or restart DSH. Refresh the DSH UI if client-side changes are not yet visible. The plugin uses DSH extension APIs, including sessions, projections, `tools.guard`, and right-sidebar slots; after upgrading DSH, rerun the tests and check the live UI.

To stop using it, disable or remove the plugin in DSH's plugin manager. Disabling the plugin removes both the panel and the guard. Closing only the sidebar tab hides the visual panel; the planning tool and guard remain active.

### Project layout

```text
dsh-plan-tree/
├─ index.js                 # Host: tool, system prompt, guard, projection registration
├─ client.js                # Browser: styles, English/Chinese UI, sidebar tab, auto-open
├─ cordis.patch.yml         # Bundle patch that inserts the plan-tree row
├─ lib/
│  ├─ plan.js               # Plan schema, approval state, validation, policy text
│  ├─ activity.js           # Concise one-line summaries from tool arguments
│  ├─ projection.js         # Session events → plan/approval/time/activity view
│  ├─ timing.js             # Pure timing, overrun detection, missing-reason checks
│  └─ guard.js              # Plan-first, confirmed-scope, blocked-authorization gate
├─ locale/                  # Plugin-manager metadata translations
├─ scripts/verify-session.mjs
├─ test/                    # 65 node:test cases
└─ docs/DESIGN.md           # Architecture, state machine, contracts, trade-offs
```

[Back to top](#dsh-plan-tree)

---

## 简体中文

> **更放权，也不跑偏。** 方向确认一次，接下来让 DSH 在获批范围内放手做；写新代码前先查已有实现，别重复造轮子。

`dsh-plan-tree` 是一个无需构建、零第三方依赖的 DeepSeek Harness（DSH）插件，为长链路、高自主的工作加上“计划先行”的护栏。它把 AI 打算怎么执行任务变成右侧边栏里一棵实时、可展开的计划树：你能看到它打算做什么、每一步进行到哪、什么时候需要你决定。

### 它主要解决什么问题

- **完全权限下，模型容易越做越偏。** 放开权限是为了少打断，但长任务里模型可能忘记原目标、擅自扩大范围、悄悄换掉主要技术路线，或者缺了关键资源还硬着头皮往下做。`dsh-plan-tree` 先让方案在执行前可见，再用状态闸门挡住工作工具：没有获批的计划就不能开工；出现重大变更或缺少必要前提，必须解释清楚并重新获得确认才能继续。方向获批后，范围内的常规读取、编辑、构建和测试不必反复请示。
- **还没查已有实现，就开始重复造轮子。** 模型可能在没看仓库、已安装依赖或 DSH 能力的情况下，另写一套辅助函数、包或子系统。对于编码和实现任务，插件要求在计划中先安排只读盘点：检查项目现有实现、依赖、已安装工具和 DSH 能力，优先复用或扩展现成方案；确实需要新建时，要说清查过什么、为什么现有选项不合适。

确定性守卫能执行审批与受阻状态，但不会分析代码是否语义重复，也不能独立判断某一步是否已经偏题。先盘点复用、识别重大偏离属于提示词与计划状态约定，并会在计划树中体现。它是工作流护栏，不替代文件系统、沙箱或权限控制。

### 核心特性

- **先展示，再开工。** 每个新任务先调用 `plan_tree`，在侧边栏展示打算怎么执行，状态为「待你确认」。确认前，工作工具保持锁定。
- **确认一次，范围内直接做。** 你明确同意后，DSH 确认同一方案并直接推进。读取项目文件、修改已确认范围内的代码、使用本机已有的编译器或运行环境、选择常规编译参数、运行测试、处理不改变方向的瞬时失败，都不需要反复请求许可。
- **重大偏离或缺前置条件，才再次确认。** 如果必须换主要技术路线、改变目标或范围、扩大成本或风险，或者缺少编译器、依赖、凭据、关键文件等必要资源，DSH 必须先停下，把受影响的步骤标为「受阻」，说明情况和可选办法。
- **先盘点，再动手写。** 对于编码或实现任务，计划提示会要求先做只读盘点：查看项目现有实现、依赖、已安装工具和 DSH 能力，优先复用或扩展现成方案；确实要新建辅助模块、包或子系统时，说明查过什么、为什么现有方案不合适。这是对模型的行为引导，不是自动查重。
- **精简的实时活动。** 边栏顶部用一句话显示此刻正在做什么，例如正在读取某个文件或运行某条命令，并随计划推进刷新进度。
- **每一步都能展开。** 点击步骤可查看它要做什么、需要哪些真实 DSH 工具，以及按顺序排列的详细子步骤。
- **时间也看得见。** 每一步显示预计用时；开始时显示每秒累积的已用时间，完成后保留实际用时。超出预估只显示超了多久和原因，绝不因此暂停工作、改变审批或要求再次确认。

### 任务如何推进

像平常一样给 DSH 发任务即可，不需要额外操作。以“编译一个项目”为例：

1. **先让你看打算怎么做。** 第一个工具调用是 `plan_tree`，通常为 `approval:"pending"`，所有步骤 `pending`。右侧栏自动打开「任务计划」，显示「待你确认」和「方案已展示，确认后执行」。此时已经可以展开任一步骤查看说明和所需工具。
2. **只确认这一次。** DSH 简要复述目标和思路，问你是否按此执行。你可以直接说“对，就这么做”；想调整就告诉它改哪里。
3. **在已确认范围内直接做。** DSH 把同一方案更新为 `approval:"approved"`，当前步骤设为 `in_progress`，守卫随之放行。已有的编译器或运行环境、项目文件、代码编辑、命令和测试属于已确认范围内的常规执行，不再逐条询问。例如本机已有 `gcc` 或 `clang` 时，可以直接选择合适的一个并使用常规参数。涉及编码时，先盘点项目现有实现、依赖、已安装工具和 DSH 能力，优先复用或扩展；确实需要新建辅助模块、包或子系统时，在步骤说明或备注里写明查过什么、为什么现有选项不合适。
4. **出现重大偏离前先停下。** 如果根本没有所需的编译器或环境、缺少必要的依赖或凭据、必须安装额外软件，或者 DSH 想更换核心技术方案、改变范围、成本或风险，它必须先停止：保持受影响步骤为受阻，提交 `approval:"pending"` 的修订计划，并解释缺什么、有哪些选择。
5. **获得你的明确决定后再继续。** 你补充了缺失资源或选择了替代办法后，DSH 用无受阻的修订计划和 `approval:"approved"` 记录你的决定，然后恢复执行。计划受阻期间，守卫会拒绝工作工具。
6. **过程持续可见。** 顶部实时卡片显示当前操作的文件、命令或其他动作；计划树显示进度和每步耗时；展开步骤即可看到理解和核对工作所需的详情。

纯聊天无需生成计划。被委派的子代理任务不经过顶层计划守卫。守卫能确定地执行“没有确认不能工作、受阻不能工作”；用户是否真的确认、某一步是否仍切题、是否在语义上重复造轮子，属于提示词与计划状态约定，守卫不会分析代码语义，也不是密码学认证，详见[守卫行为](#守卫行为一览)。

### 每步耗时与超时说明

- **预估。** 模型在生成计划时给每个节点填写 `estimateMinutes`，表示该步骤从开始到完成的大致动手工作量。可接受范围为 `0.01–1440` 分钟，最多保留两位小数。它是规划用的粗略估计，不是截止期限，也不包含等待你答复的时间。
- **实时已用。** 步骤首次进入 `in_progress` 后开始计时，侧栏每秒刷新。中文界面会显示「预计 10 分钟」「已用 11 分 48 秒」，超时时显示「超时 1 分 49 秒」。离开 `in_progress`（完成、受阻或退回 `pending`）时暂停计时，再次进入则从已累计的时间继续。全部完成、回合结束或任务中断后冻结。
- **实际用时。** 已完成的步骤保留最终累计时间；展开步骤时可在「耗时」区看到「预计用时」「实际用时」，超时则还有「超出预估」。
- **超时只是信息，不是闸门。** 实际用时超过预估时，标题行显示超出多久和「超时原因」。如果模型在下次更新时尚未补充原因，界面会如实显示「尚未说明，等待 DSH 补充。」；工具返回也会提醒模型在下次 `plan_tree` 中补上原因。超时**不会**改变 `approval`、**不会**把步骤算成 `blocked`、**不会**拦截工作工具，也**不会**触发确认请求。模型应在已确认的方案内继续完成工作。
- **原因来自实际经过。** 模型可在后续计划更新中为步骤添加 `overdueReason`（最多 500 字），例如说明某个真实测试失败后需要修两处边界再重跑。原因会保留到之后的更新。新的预估不会抹掉已经累计的时间，延长预估也不需要再次确认。
- **兼容旧计划。** 旧日志里没有预估或计时记录的节点仍可正常显示，界面不会编造已用时间。新调用中的每个节点都必须提供 `estimateMinutes`。

### 何时需要再次确认

| 直接做，不用反复问 | 先停下，修订计划并请求确认 |
| --- | --- |
| 使用已经安装的编译器、运行时、包管理器和测试命令 | 所需的编译器、运行时、依赖、凭据或关键文件不存在，需要你补充或授权安装 |
| 选择常规编译参数、命令写法、工作目录或临时输出位置 | 更换主要语言、框架、架构或技术路线，安装新的主要软件 |
| 读取额外的项目文件、定位命令、修改已确认范围内的代码、修笔误 | 改变用户目标、交付物、范围、成本、风险、数据去向，或新增外部权限 |
| 重跑测试，处理不改变方向的瞬时失败 | 需要你做产品决定或取舍，或 DSH 打算“先换个办法试试” |
| 某一步比预估多花了时间：继续完成，随后补记真实原因 | 耗时本身从不构成改道、阻塞或再次确认的理由 |

简而言之：**确认一次方案，范围内放心做；真正缺东西或方向变了才来问你。** 常规排查和同一方案内的重试不算偏离。

### 方案受阻时怎么办

1. **停在偏离动作之前。** DSH 不会悄悄更换核心方案，也不会擅自安装缺失的环境。
2. **写清楚问题。** 它会调用 `plan_tree`，把整体状态设为 `approval:"pending"`，把受影响的步骤设为 `blocked`，并在 `note` 中写明缺少的条件或重大变化。它可以提出替代步骤，但不得隐瞒或淡化阻塞原因，也不得把步骤改成已完成或伪称已获批准来绕过闸门。
3. **给出选择并等待。** DSH 会说明现状、影响和具体选项（可以通过 `ask_user_question` 或直接在回复中提问），然后等待你的明确答复。沉默、你最初的需求或 DSH 自己的推荐都不算新的确认。
4. **等待期间由守卫暂停工作工具。** 当前计划只要包含任一 `blocked` 步骤，`read`、`pwsh`、`apply_patch`、`web_search`、`cua_run_code` 等工作工具都会被拒绝；`plan_tree`、`ask_user_question`、会话上下文工具（`compress`、`decompress`、`search_context`、`acp_status`、`acp_cache`、`acp_read_original_image`、`todo_write`）、`skill` 以及只读的发现/元数据工具仍然可用。这些工具不会访问目标系统或打开闸门，使用它们也不会授予批准。
5. **得到你的明确决定后再继续。** 如果你补充了缺失资源，或明确选择了替代办法，DSH 会提交无受阻的修订计划并将 `approval` 设为 `"approved"`，守卫随后重新放行。如果你拒绝，它应另提可行选项或停止。

### 给模型：`plan_tree` 工具

每次调用都会替换整棵树。每个节点都必须给出大致耗时，还可以填写做什么、所需工具和有序子步骤：

```json
{
  "title": "编译并验证本机项目",
  "nodes": [
    { "id": "inspect", "title": "确认项目结构与可用编译环境", "status": "pending", "estimateMinutes": 2 },
    { "id": "build", "title": "使用本机已有编译器构建", "status": "pending", "estimateMinutes": 5 },
    { "id": "verify", "title": "运行现有测试并汇总结果", "status": "pending", "estimateMinutes": 3 }
  ]
}
```

省略 `approval` 等价于 `"pending"`。这是等待确认的提案：保存后应向用户说明并询问，此时不能开始工作。

用户明确确认后，把**同一方案**更新为可执行状态：

```json
{
  "title": "编译并验证本机项目",
  "approval": "approved",
  "nodes": [
    { "id": "inspect", "title": "确认项目结构与可用编译环境", "status": "in_progress", "estimateMinutes": 2 },
    { "id": "build", "title": "使用本机已有编译器构建", "status": "pending", "estimateMinutes": 5 },
    { "id": "verify", "title": "运行现有测试并汇总结果", "status": "pending", "estimateMinutes": 3 }
  ]
}
```

获批后，范围内的常规状态变化、备注、文件路径、普通参数、小实现选择、测试与重试都应以 `approval:"approved"` 更新，不要为每条命令重新询问。若发现重大偏离或缺少前置条件，应提交 `approval:"pending"` 的修订计划，把受影响步骤设为 `blocked`，然后询问。若某步骤实际用时已超过 `estimateMinutes`，在下次更新中补充符合事实的 `overdueReason`，同时如实保持 `status` 和 `approval`；不要仅因超时暂停工作。

### 节点字段与限制

顶层 `title` 和每个节点的 `id`、`title`、`status`、`estimateMinutes` 必填。顶层 `approval` 可选，只能是 `pending` 或 `approved`，省略默认为 `pending`。节点可选字段为 `parent`、`note`、`detail`、`tools`、`substeps` 和 `overdueReason`；空的可选值会被丢弃。旧格式的已保存计划仍可读取。

| 字段 | 含义与限制 |
| --- | --- |
| `status` | `pending` 待开始、`in_progress` 进行中、`completed` 已完成、`blocked` 受阻（须在 `note` 说明原因；会暂停工作守卫）。 |
| `parent` | 另一个节点的 `id`；省略则为根节点。重复 id、不存在的父节点和环都会被拒绝。 |
| `detail` | 该步骤做什么：最多 1,000 字，写清具体动作、目标位置和预期结果。 |
| `tools` | 最多 12 个去重后的真实 DSH 工具名，每个最多 64 字，例如 `read`、`apply_patch`、`pwsh`、`web_search`。 |
| `substeps` | 最多 12 个有序动作。每项必须有 `title`（最多 160 字），可选 `tool`（真实 DSH 工具名，最多 64 字）和 `detail`（最多 600 字）。需要独立状态、计时或层级时，请改用子节点。 |
| `estimateMinutes` | 必填的正数分钟数，范围 `0.01–1440`，最多两位小数。它是工作量预估，不是截止期限或审批条件。 |
| `overdueReason` | 实际用时超过预估后填写；最多 500 字，说明真实经过。后续更新会保留原因；缺失时工具结果会提醒模型在下次更新补上。 |

其他限制：最多 80 个节点；计划标题和节点标题最多 160 字；`id` 最多 64 字；`note` 最多 400 字。超长或未知字段会返回明确的输入错误。失败的调用不会覆盖上一份有效计划；只有成功的 `plan_tree` 结果才会更新计划树。

守卫检查计划的 `approval` 与 `blocked` 状态。获批后进行进度更新应保留 `approval:"approved"`；把计划改回 `pending` 或加入受阻步骤，都会再次关上工作闸门。`tools` 和子步骤的 `tool` 只是计划中的意图，不代表工具已经成功调用；实际动作以实时活动卡片为准。

### 侧栏与实时活动

- **自动打开。** 新任务出现计划时会自动打开右侧栏的「任务计划」页签。切换到历史会话时，可查看该会话保存的计划，但不会从你正在看的页面强行抢走侧栏。
- **状态清楚。** 标题优先显示受阻或待确认。中文标签包括「待你确认」「已确认范围」「进行中」「需要处理」「已完成」「已暂停」；计划徽标区分「待确认」与「已确认范围」。
- **精简展示正在做什么。** 面板只读取会话日志中已有的 `tool/call` 与 `tool/result` 事件，不公开模型的私有推理。有工具调用进行时显示动作和简短目标：读取显示文件名，命令优先显示 `description`，补丁显示第一个修改的文件，网页获取只显示主机与路径，搜索显示关键词。过长目标会截成一行；不显示原始参数 JSON 或冗长命令正文。
- **没有工具调用时。** 待确认方案显示「方案已展示，确认后执行」；已获批方案显示当前或下一步骤；全部完成显示「本轮任务已完成」；有受阻步骤时优先显示需要你决定；回合中断显示已暂停并保留进度。
- **展开看详情。** 每个步骤使用浏览器原生 `details/summary`，鼠标点击，或键盘聚焦后按 Enter/空格都能展开、收起。展开区按情况显示「做什么」「需要工具」「详细步骤」和「耗时」。旧步骤没有详情时显示简短回退说明，不报错；原生展开状态不会写回计划视图。
- **计时只是显示层刷新。** 活动的步骤每秒在浏览器本地更新已用时间，不写日志，也不改变投影数据。旧计划缺少预估或计时记录时，不显示对应标签，绝不编造数据。

### 守卫行为一览

| 情况 | 行为 |
| --- | --- |
| 新顶层任务还没有计划就调用工作工具 | 被拒绝，并提示先用 `plan_tree` 展示打算怎么执行、向用户确认。 |
| 已保存计划但 `approval:"pending"` 时调用工作工具 | 被拒绝；必须询问用户，并在用户明确同意后以同一方案写入 `approval:"approved"`。 |
| 尚未规划、待确认或受阻时调用 `ask_user_question` | 放行；它是澄清或确认用的沟通工具，不是执行工具。 |
| 尚未规划、待确认或受阻时调用会话上下文工具（`compress`、`decompress`、`search_context`、`acp_status`、`acp_cache`、`acp_read_original_image`、`todo_write`）、`skill` 或只读的发现/元数据工具 | 放行；它们只维护会话上下文、加载说明或查看元数据/状态。拦截这些工具会让上下文已满的模型卡在“工具失败—重试”的思考循环里，根本走不到确认提问。目标文件读取和工作工具仍被拒绝，这些调用也不会打开闸门。 |
| 计划已获批且没有受阻步骤 | 工作工具正常运行，包括本机已有编译器/运行环境、常规参数、测试和重试。 |
| 已获批准的计划新增受阻步骤，或变为待确认修订 | 工作闸门再次关闭。存在受阻步骤时允许 `plan_tree`、`ask_user_question`、上述上下文工具、`skill` 与只读的发现/元数据工具；目标读取和工作工具仍被拒绝。 |
| 同一个关闭的闸门连续三次拒绝同类工作调用 | 守卫的拒绝文案升级为熔断提示，侧栏显示醒目警告：计划状态没有改变，模型应停止重试。闸门不会因此打开；常规上下文调用或用户回复本身也不算批准，只有有效获批的计划才会开闸。 |
| 等待期间调用 `plan_tree` | 放行，用于记录阻塞、提交修订，或写入用户已确认的无受阻方案；之后仍须有有效、获批且无受阻的计划才恢复工作工具。 |
| 纯聊天或打招呼 | 不凭空生成计划；守卫只在工具将要执行时生效。 |
| 被委派的子代理任务 | 跳过顶层计划提示与守卫，不干扰委派工作。 |
| 插件安装或热更新时，回合已经在运行 | 该在途回合豁免“尚无本轮计划”的限制，避免插入当前工作。旧版已保存计划若缺少 `approval` 字段，按已批准处理；显式的 `pending` 修订仍需确认。下一回合恢复正常守卫。 |
| 计划校验失败 | 返回明确的输入错误，保留上一份有效计划；在本轮有有效已确认计划前，守卫仍拦截工作工具。 |
| 新回合开始 | 清空上一回合的计划；新的工作需先确认新方案，新的待确认提案会自动打开侧栏。 |
| 切换到历史会话 | 保留并展示该会话的计划，但不抢占右侧栏。 |

如果投影暂时不可用，守卫会 fail-open，避免让整个 DSH 不可用。只关闭侧栏页签仅隐藏面板，不会停用计划工具或守卫。熔断是拒绝文案升级加侧栏可见警告，不是宿主强制中止模型回合。

### 验证与测试

测试套件包含 65 个 `node:test` 用例，覆盖计划校验与限制、耗时预估与超时原因、跨回合的计时开始/暂停/恢复/冻结、投影计时快照、超时只软提醒不设闸门、审批字段默认值与校验、步骤详情与子步骤、活动摘要、投影状态机、确认前门禁与受阻门禁、各计划状态下上下文与发现工具豁免、连续拒绝计数与熔断升级及客户端告警、获批范围内执行及修订再确认、宿主注册、客户端注册与自动打开、原生可展开结构、计时界面、中英文界面文案、旧计划回退，以及完成卡片计数回归。

在仓库根目录运行测试：

```powershell
# 如果 PATH 中没有 Node，可以使用 DSH 自带运行时：
$node = "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
& $node --test --test-isolation=none "test/*.test.mjs"
```

如果 PATH 中已有 Node，也可直接运行 `npm test`。

**2026-12-20 守卫加固版验证（含耗时版回归）：**

- **自动化：** `65/65` 通过（Node `v24.22.3`）。上下文/发现工具豁免在无计划、待确认、受阻三种状态下都有测试覆盖；连续拒绝计数、熔断警告、计时行为与旧计划回退也全部通过。DSH 对工具 schema 的支持是其子集，不接受 `minimum`/`maximum` 关键字，因此范围由 `normalizePlan` 在运行时强制校验并有测试覆盖。
- **真实日志只读重放：** 把两份已保存的 DSH 会话日志重放进更新后的投影，准确识别出 121 次真实守卫拒绝，并忽略 52 次普通工具错误。第一份日志（`7d6090d3`）的 3 次拒绝彼此隔离，未触发熔断；第二份（`fe6f7a1e`）的 54 次 no-plan 与 64 次 approval 拒绝形成 14 段连续拒绝，其中 7 段达到阈值，并分别在回合结束（5 次）或用户新消息（2 次）时冷却。两次重放都没有改变计划的审批状态，也没有修改会话日志。
- **真实重载与计划写入（耗时版）：** 先停用再启用主机端插件后，DSH 成功接受了包含 `estimateMinutes`、`approval:"approved"` 和步骤详情的真实五步计划。
- **真实窗口验收（耗时版）：** 右侧栏实际显示「预计 10 分钟」「已用 11 分 48 秒」「超时 1 分 49 秒」及真实超时原因；下一步活动步骤在观察期间从 `21 秒` 增长到 `23 秒`，证明没有新工具事件时计时也在刷新。状态、详情和进度均保持正常。

**2026-12-19 确认流程版实测：** 运行中热重载后新提示词已生效，真实提交并获批了四步计划；实际窗口只显示本插件的「任务计划」页签。没有在用户正在使用的对话里故意留下 `pending` 或 `blocked` 计划来演示拒绝路径，相关拒绝/放行逻辑由真实插件入口的单元与宿主测试覆盖。你是否确认由模型理解你的答复，守卫只能强制记录下来的状态，不能验证答复本身是否真实发生。

### 安装、更新与卸载

本仓库是一个本地 DSH 插件包。在 DSH 的插件管理中从该目录添加/加载；经过验证的开发方式是把这个目录链接到桌面 profile。插件无需构建，也没有需要安装的第三方依赖。当前用于验证的工作副本为 `@local/dsh-plan-tree` `0.1.0`，已在 DSH 桌面 profile 中启用并生效。

DSH 会缓存已经加载的主机端模块。修改主机端代码后，请在插件管理中先停用再启用 `@local/dsh-plan-tree`，或重启 DSH；如果界面没有变化，请刷新 DSH。插件使用了会话投影、`tools.guard`、右侧栏插槽等 DSH 扩展 API，升级 DSH 后应重新运行测试并确认真实界面。

不想再用时，在 DSH 插件管理中停用或移除插件即可；面板与守卫会一起消失。只关闭侧栏页签仅隐藏面板，计划工具和守卫仍然生效。

### 项目结构

```text
dsh-plan-tree/
├─ index.js                 # 主机端：工具、系统提示、守卫、投影注册
├─ client.js                # 浏览器端：样式、中英文界面、侧栏页签、自动打开
├─ cordis.patch.yml         # 捆绑包补丁：插入 plan-tree 行
├─ lib/
│  ├─ plan.js               # 计划 schema、审批状态、校验与策略文本
│  ├─ activity.js           # 把工具参数提炼成一行摘要
│  ├─ projection.js         # 会话事件 → 计划/审批/耗时/实时活动视图
│  ├─ timing.js             # 纯函数计时、超时判定与缺原因提醒
│  └─ guard.js              # 先计划、已确认范围、受阻授权闸门
├─ locale/                  # 插件管理页本地化元数据
├─ scripts/verify-session.mjs
├─ test/                    # 65 个 node:test 用例
└─ docs/DESIGN.md           # 架构、状态机、契约与权衡
```

[返回顶部](#dsh-plan-tree)

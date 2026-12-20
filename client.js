/**
 * DSH plan-tree bundle (browser entry).
 *
 * This file is intentionally a plain browser script: the bundle loader evaluates
 * the factory and supplies React from the host module table, so the plugin
 * needs no build step or extra dependencies. Everything visual is local to the
 * right-sidebar panel and derives from the `plan_tree` session projection.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-plan-tree',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useMemo, useState, useEffect } = React

    const NS = 'planTree'
    const TAB_ID = '@local/dsh-plan-tree'
    const TAB_KIND = 'plan-tree'
    const PROJECTION_KEY = 'plan_tree'
    const STYLE_ID = 'dsh-plan-tree-style'

    // Tool names change more often than the handful of actions worth naming in
    // the sidebar. Unknown tools still show a concise generic verb + raw name.
    const TOOL_KEYS = {
      read: 'tool.read', read_file: 'tool.read', file_read: 'tool.read',
      write: 'tool.write', write_file: 'tool.write', file_write: 'tool.write',
      edit: 'tool.edit', edit_file: 'tool.edit', file_edit: 'tool.edit',
      multi_edit: 'tool.edit', replace_in_file: 'tool.edit',
      apply_patch: 'tool.apply_patch',
      pwsh: 'tool.pwsh', powershell: 'tool.pwsh', bash: 'tool.pwsh', shell: 'tool.pwsh',
      exec: 'tool.pwsh', exec_command: 'tool.pwsh', run_command: 'tool.pwsh',
      terminal: 'tool.pwsh', run_shell_command: 'tool.pwsh',
      glob: 'tool.glob', find_files: 'tool.glob', file_search: 'tool.glob',
      grep: 'tool.grep', search_files: 'tool.grep', rg: 'tool.grep', ripgrep: 'tool.grep',
      ls: 'tool.ls', list_dir: 'tool.ls', list_directory: 'tool.ls',
      web_search: 'tool.web_search', web_fetch: 'tool.web_fetch',
      read_image: 'tool.read_image',
      subagent: 'tool.subagent', subagent_fork: 'tool.subagent', delegate: 'tool.subagent',
      workflow: 'tool.workflow',
      ask_user_question: 'tool.ask_user_question',
      skill: 'tool.skill',
      plan_tree: 'tool.plan_tree',
      cua_run_code: 'tool.cua',
      job_output: 'tool.jobs', job_list: 'tool.jobs', job_kill: 'tool.jobs',
    }

    const zh = {
      title: '任务计划',
      guide: '查看任务计划树，以及 DSH 此刻正在做的事。',
      tagline: '看见每一步',
      loading: '正在载入计划…',
      'status.running': '进行中',
      'status.awaiting': '待确认',
      'status.blocked': '需处理',
      'status.complete': '已完成',
      'status.stopped': '已暂停',
      'status.idle': '待命',
      'now.eyebrow.active': '此刻正在',
      'now.eyebrow.working': '正在推进',
      'now.eyebrow.next': '下一步',
      'now.eyebrow.planning': '正在规划',
      'now.eyebrow.finishing': '即将完成',
      'now.eyebrow.complete': '已完成',
      'now.eyebrow.stopped': '已暂停',
      'now.eyebrow.blocked': '有步骤受阻',
      'now.eyebrow.awaiting': '等你确认',
      'now.eyebrow.idle': '待命',
      'now.planning': '正在规划任务',
      'now.planningHint': '先把打算怎么做展示出来。',
      'now.awaiting': '方案已展示，确认后执行',
      'now.awaitingHint': '确认一次，范围内的常规步骤会直接推进。',
      'now.complete': '本轮任务已完成',
      'now.completeHint': '全部 {count} 个步骤已完成。',
      'now.stopped': '本轮执行已暂停',
      'now.stoppedHint': '已完成 {completed} / {total} 步，计划已保留。',
      'now.idle': '等待新任务',
      'now.idleHint': '开始任务后，DSH 会先拆解步骤。',
      'now.wrappingUp': '整理收尾',
      'now.wrappingHint': '计划步骤已完成，正在整理回复。',
      'now.blocked': '有步骤卡住了，需要你决定',
      'now.blockedHint': '{count} 个步骤受阻，展开查看原因与可选方案。',
      'now.organizing': '正在整理任务步骤',
      'now.hint.step': '当前步骤 · {title}',
      'now.hint.next': '接下来 · {title}',
      'now.hint.plan': '正在同步计划进度',
      'now.hint.free': '正在直接处理这一步',
      'now.hint.running': '正在处理当前步骤',
      'now.hint.queued': '即将开始这一步',
      'tool.read': '正在读取',
      'tool.write': '正在写入',
      'tool.edit': '正在修改',
      'tool.apply_patch': '正在应用修改',
      'tool.pwsh': '正在运行命令',
      'tool.glob': '正在查找文件',
      'tool.grep': '正在搜索内容',
      'tool.ls': '正在查看目录',
      'tool.web_search': '正在搜索网页',
      'tool.web_fetch': '正在读取网页',
      'tool.read_image': '正在查看图片',
      'tool.subagent': '正在分派子任务',
      'tool.workflow': '正在运行工作流',
      'tool.ask_user_question': '等待你的回答',
      'tool.skill': '正在加载技能',
      'tool.plan_tree': '正在更新计划',
      'tool.cua': '正在操作应用',
      'tool.jobs': '正在处理后台任务',
      'tool.other': '正在调用 {name}',
      'plan.eyebrow': '当前计划',
      'plan.steps': '共 {count} 个步骤',
      'progress.aria': '任务完成度',
      'progress.summary': '已完成 {completed} / {total}',
      'progress.inProgress': '{count} 项进行中',
      'progress.blocked': '{count} 项受阻',
      'approval.pending': '待你确认',
      'approval.approved': '已确认范围',
      'guard.eyebrow': '守卫熔断 · 连续被拒 {count} 次',
      'guard.title': '模型仍在重试被拦截的工具',
      'guard.hint': '计划状态没有改变。请直接回复确认、选择方案或中止本轮，不要让它继续重试。',
      'tree.aria': '任务计划树',
      'node.pending': '待开始',
      'node.in_progress': '进行中',
      'node.completed': '已完成',
      'node.blocked': '受阻',
      'detail.what': '做什么',
      'detail.tools': '需要调用',
      'detail.steps': '详细步骤',
      'detail.empty': '这一步还没有补充更详细的说明。',
      'detail.toggle': '展开或收起步骤详情',
      'time.estimate': '预计 {duration}',
      'time.elapsed': '已用 {duration}',
      'time.overdue': '超时 {duration}',
      'time.reasonLabel': '超时原因',
      'time.reasonMissing': '尚未说明，等待 DSH 补充。',
      'time.detail': '耗时',
      'time.detail.estimate': '预计用时',
      'time.detail.actual': '实际用时',
      'time.detail.overdue': '超出预估',
      'time.detail.reason': '超时原因',
      'duration.hours': '{hours} 小时',
      'duration.hoursMinutes': '{hours} 小时 {minutes} 分',
      'duration.minutes': '{minutes} 分钟',
      'duration.minutesSeconds': '{minutes} 分 {seconds} 秒',
      'duration.seconds': '{seconds} 秒',
      'empty.title': '计划会在这里展开',
      'empty.body': '新任务开始时，DSH 会先展示打算怎么做，并在这里实时更新进度。',
    }

    const en = {
      title: 'Task plan',
      guide: 'See the plan tree and what DSH is doing right now.',
      tagline: 'See every step',
      loading: 'Loading plan…',
      'status.running': 'In progress',
      'status.awaiting': 'Needs your OK',
      'status.blocked': 'Action needed',
      'status.complete': 'Done',
      'status.stopped': 'Paused',
      'status.idle': 'Standby',
      'now.eyebrow.active': 'Right now',
      'now.eyebrow.working': 'Moving forward',
      'now.eyebrow.next': 'Up next',
      'now.eyebrow.planning': 'Planning',
      'now.eyebrow.finishing': 'Finishing',
      'now.eyebrow.complete': 'Complete',
      'now.eyebrow.stopped': 'Paused',
      'now.eyebrow.blocked': 'Blocked',
      'now.eyebrow.awaiting': 'Your confirmation',
      'now.eyebrow.idle': 'Standby',
      'now.planning': 'Planning the task',
      'now.planningHint': 'Showing you the intended approach first.',
      'now.awaiting': 'Ready — waiting for your OK',
      'now.awaitingHint': 'Confirm once; routine steps within this approach then run directly.',
      'now.complete': 'Task complete',
      'now.completeHint': 'All {count} steps are complete.',
      'now.stopped': 'This run was paused',
      'now.stoppedHint': '{completed} of {total} steps done. The plan is saved.',
      'now.idle': 'Ready when you are',
      'now.idleHint': 'Start a task and DSH will map out the steps first.',
      'now.wrappingUp': 'Wrapping up',
      'now.wrappingHint': 'All steps are done. Polishing the final response.',
      'now.blocked': 'A step needs your decision',
      'now.blockedHint': '{count} blocked. Expand to see why and what can be done next.',
      'now.organizing': 'Organizing the task into steps',
      'now.hint.step': 'Current step · {title}',
      'now.hint.next': 'Up next · {title}',
      'now.hint.plan': 'Keeping the plan up to date',
      'now.hint.free': 'Working on this step directly',
      'now.hint.running': 'Working through this step',
      'now.hint.queued': 'Ready to start this step',
      'tool.read': 'Reading',
      'tool.write': 'Writing',
      'tool.edit': 'Editing',
      'tool.apply_patch': 'Applying changes to',
      'tool.pwsh': 'Running a command',
      'tool.glob': 'Finding files',
      'tool.grep': 'Searching for',
      'tool.ls': 'Listing',
      'tool.web_search': 'Searching the web for',
      'tool.web_fetch': 'Fetching',
      'tool.read_image': 'Viewing image',
      'tool.subagent': 'Delegating a subtask',
      'tool.workflow': 'Running a workflow',
      'tool.ask_user_question': 'Waiting for your answer',
      'tool.skill': 'Loading skill',
      'tool.plan_tree': 'Updating the plan',
      'tool.cua': 'Using desktop apps',
      'tool.jobs': 'Handling a background job',
      'tool.other': 'Running {name}',
      'plan.eyebrow': 'Current plan',
      'plan.steps': 'Steps · {count}',
      'progress.aria': 'Plan progress',
      'progress.summary': '{completed} of {total} done',
      'progress.inProgress': '{count} in progress',
      'progress.blocked': '{count} blocked',
      'approval.pending': 'Awaiting confirmation',
      'approval.approved': 'Confirmed scope',
      'guard.eyebrow': 'Guard circuit breaker · {count} denials in a row',
      'guard.title': 'The model is still retrying a blocked tool',
      'guard.hint': 'The plan state has not changed. Reply to confirm, choose an option, or stop the turn instead of letting it retry.',
      'tree.aria': 'Task plan tree',
      'node.pending': 'Not started',
      'node.in_progress': 'In progress',
      'node.completed': 'Done',
      'node.blocked': 'Blocked',
      'detail.what': 'What this step does',
      'detail.tools': 'Tools needed',
      'detail.steps': 'Detailed steps',
      'detail.empty': 'No further detail for this step yet.',
      'detail.toggle': 'Expand or collapse step details',
      'time.estimate': 'Est. {duration}',
      'time.elapsed': 'Elapsed {duration}',
      'time.overdue': '{duration} over',
      'time.reasonLabel': 'Why it ran over',
      'time.reasonMissing': 'Not explained yet — waiting for DSH to add the reason.',
      'time.detail': 'Time',
      'time.detail.estimate': 'Estimated',
      'time.detail.actual': 'Actual',
      'time.detail.overdue': 'Over estimate',
      'time.detail.reason': 'Why it ran over',
      'duration.hours': '{hours}h',
      'duration.hoursMinutes': '{hours}h {minutes}m',
      'duration.minutes': '{minutes}m',
      'duration.minutesSeconds': '{minutes}m {seconds}s',
      'duration.seconds': '{seconds}s',
      'empty.title': 'Your plan unfolds here',
      'empty.body': 'When a new task starts, DSH shows how it intends to proceed and updates progress here.',
    }

    const CSS_TEXT = `
.dsh-plan-tree {
  --pt-accent: var(--dsw-alias-state-business-primary, var(--dsw-alias-link, #3b73f0));
  --pt-success: var(--dsw-alias-state-success-primary, #2c9b63);
  --pt-warn: var(--dsw-alias-state-warn-primary, #d18a24);
  --pt-text: var(--dsw-alias-label-primary, #17191c);
  --pt-text-2: var(--dsw-alias-label-secondary, #5d6470);
  --pt-text-3: var(--dsw-alias-label-tertiary, #8b919c);
  --pt-surface: var(--dsw-alias-bg-base, #ffffff);
  --pt-surface-1: var(--dsw-alias-bg-layer-1, #f5f6f8);
  --pt-border: var(--dsw-alias-border-l1, rgba(128, 128, 128, 0.24));
  --pt-border-2: var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.13));
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  margin: 0;
  padding: 16px 16px 26px;
  overflow-x: hidden;
  overflow-y: auto;
  color: var(--pt-text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.5;
  text-align: left;
  -webkit-font-smoothing: antialiased;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--pt-text-3) 32%, transparent) transparent;
}
.dsh-plan-tree *,
.dsh-plan-tree *::before,
.dsh-plan-tree *::after {
  box-sizing: border-box;
}
.dsh-plan-tree::-webkit-scrollbar { width: 8px; }
.dsh-plan-tree::-webkit-scrollbar-track { background: transparent; }
.dsh-plan-tree::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: 99px;
  background: color-mix(in srgb, var(--pt-text-3) 28%, transparent);
  background-clip: padding-box;
}

/* Header */
.dsh-plan-tree .pt-head {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
  margin: 0 0 14px;
}
.dsh-plan-tree .pt-brand {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}
.dsh-plan-tree .pt-logo {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 1px solid color-mix(in srgb, var(--pt-accent) 17%, transparent);
  border-radius: 9px;
  color: var(--pt-accent);
  background: linear-gradient(145deg, color-mix(in srgb, var(--pt-accent) 17%, var(--pt-surface)), color-mix(in srgb, var(--pt-accent) 6%, var(--pt-surface)));
}
.dsh-plan-tree .pt-icon { display: block; flex: none; }
.dsh-plan-tree .pt-brand-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.dsh-plan-tree .pt-brand-title {
  color: var(--pt-text);
  font-size: 13px;
  font-weight: 650;
  line-height: 1.3;
  letter-spacing: 0.01em;
  white-space: nowrap;
}
.dsh-plan-tree .pt-brand-tag {
  margin-top: 1px;
  color: var(--pt-text-3);
  font-size: 10.5px;
  line-height: 1.45;
  white-space: nowrap;
}
.dsh-plan-tree .pt-state {
  --pt-tone: var(--pt-text-3);
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 5px;
  padding: 3px 8px 3px 7px;
  border: 1px solid var(--pt-border-2);
  border-radius: 999px;
  color: var(--pt-text-2);
  background: color-mix(in srgb, var(--pt-surface-1) 70%, transparent);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.45;
  white-space: nowrap;
}
.dsh-plan-tree .pt-state-dot {
  display: block;
  flex: none;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--pt-tone);
}
.dsh-plan-tree .pt-live[data-tone="running"],
.dsh-plan-tree .pt-state[data-tone="running"] { --pt-tone: var(--pt-accent); }
.dsh-plan-tree .pt-live[data-tone="complete"],
.dsh-plan-tree .pt-state[data-tone="complete"] { --pt-tone: var(--pt-success); }
.dsh-plan-tree .pt-live[data-tone="stopped"],
.dsh-plan-tree .pt-state[data-tone="stopped"],
.dsh-plan-tree .pt-live[data-tone="awaiting"],
.dsh-plan-tree .pt-state[data-tone="awaiting"],
.dsh-plan-tree .pt-live[data-tone="blocked"],
.dsh-plan-tree .pt-state[data-tone="blocked"] { --pt-tone: var(--pt-warn); }
.dsh-plan-tree .pt-state[data-tone="running"] {
  color: color-mix(in srgb, var(--pt-accent) 68%, var(--pt-text));
  border-color: color-mix(in srgb, var(--pt-accent) 18%, var(--pt-border-2));
  background: color-mix(in srgb, var(--pt-accent) 8%, transparent);
}
.dsh-plan-tree .pt-state[data-tone="complete"] {
  color: color-mix(in srgb, var(--pt-success) 72%, var(--pt-text));
  border-color: color-mix(in srgb, var(--pt-success) 20%, var(--pt-border-2));
  background: color-mix(in srgb, var(--pt-success) 9%, transparent);
}
.dsh-plan-tree .pt-state[data-tone="stopped"],
.dsh-plan-tree .pt-state[data-tone="awaiting"],
.dsh-plan-tree .pt-state[data-tone="blocked"] {
  color: color-mix(in srgb, var(--pt-warn) 66%, var(--pt-text));
  border-color: color-mix(in srgb, var(--pt-warn) 20%, var(--pt-border-2));
  background: color-mix(in srgb, var(--pt-warn) 9%, transparent);
}

/* Live activity card */
.dsh-plan-tree .pt-live {
  --pt-tone: var(--pt-text-3);
  position: relative;
  flex: none;
  min-width: 0;
  padding: 12px 13px 13px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--pt-tone) 21%, var(--pt-border));
  border-radius: 14px;
  background: linear-gradient(135deg, color-mix(in srgb, var(--pt-tone) 9%, var(--pt-surface-1)), var(--pt-surface) 76%);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
}
.dsh-plan-tree .pt-live[data-tone="idle"] {
  border-color: var(--pt-border);
  background: linear-gradient(135deg, var(--pt-surface-1), var(--pt-surface));
}
.dsh-plan-tree .pt-live[data-tone="running"]::before {
  content: '';
  position: absolute;
  top: 13px;
  bottom: 13px;
  left: 0;
  width: 2px;
  border-radius: 0 2px 2px 0;
  background: var(--pt-tone);
  opacity: 0.85;
}
.dsh-plan-tree .pt-live-row {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.dsh-plan-tree .pt-live-pulse {
  position: relative;
  display: block;
  flex: none;
  width: 6px;
  height: 6px;
  margin-left: 1px;
  border-radius: 50%;
  background: var(--pt-tone);
}
.dsh-plan-tree .pt-live[data-tone="running"] .pt-live-pulse::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: var(--pt-tone);
  animation: dsh-plan-tree-ping 2.2s cubic-bezier(0, 0, 0.2, 1) infinite;
}
.dsh-plan-tree .pt-live-eyebrow {
  color: var(--pt-text-2);
  font-size: 10.5px;
  font-weight: 650;
  line-height: 1.45;
  letter-spacing: 0.06em;
}
.dsh-plan-tree .pt-live[data-tone="running"] .pt-live-eyebrow,
.dsh-plan-tree .pt-live[data-tone="awaiting"] .pt-live-eyebrow,
.dsh-plan-tree .pt-live[data-tone="blocked"] .pt-live-eyebrow { color: color-mix(in srgb, var(--pt-tone) 54%, var(--pt-text-2)); }
.dsh-plan-tree .pt-live-title {
  display: -webkit-box;
  margin: 6px 0 0;
  padding: 0;
  overflow: hidden;
  color: var(--pt-text);
  font-size: 15px;
  font-weight: 650;
  line-height: 1.48;
  letter-spacing: -0.005em;
  overflow-wrap: anywhere;
  word-break: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
}
.dsh-plan-tree .pt-live-hint {
  display: -webkit-box;
  margin: 5px 0 0;
  padding: 0;
  overflow: hidden;
  color: var(--pt-text-2);
  font-size: 11.5px;
  line-height: 1.55;
  overflow-wrap: anywhere;
  word-break: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

/* Circuit breaker: the model kept retrying a denied call instead of asking. */
.dsh-plan-tree .pt-guard-alert {
  --pt-tone: var(--pt-warn);
  flex: none;
  min-width: 0;
  margin-top: 10px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--pt-tone) 38%, var(--pt-border));
  border-radius: 12px;
  background: color-mix(in srgb, var(--pt-tone) 11%, var(--pt-surface));
}
.dsh-plan-tree .pt-guard-eyebrow {
  margin: 0;
  color: color-mix(in srgb, var(--pt-tone) 62%, var(--pt-text));
  font-size: 10.5px;
  font-weight: 650;
  line-height: 1.45;
  letter-spacing: 0.04em;
}
.dsh-plan-tree .pt-guard-title {
  margin: 3px 0 0;
  color: var(--pt-text);
  font-size: 12.5px;
  font-weight: 650;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.dsh-plan-tree .pt-guard-hint {
  margin: 3px 0 0;
  color: var(--pt-text-2);
  font-size: 11.5px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

/* Loading */
.dsh-plan-tree .pt-loading {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 10px;
}
.dsh-plan-tree .pt-loading-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--pt-text-2);
  font-size: 11.5px;
  line-height: 1.5;
}
.dsh-plan-tree .pt-mini-spinner {
  display: inline-block;
  flex: none;
  width: 11px;
  height: 11px;
  border: 1.5px solid color-mix(in srgb, var(--pt-accent) 24%, transparent);
  border-top-color: var(--pt-accent);
  border-radius: 50%;
  animation: dsh-plan-tree-spin 0.95s linear infinite;
}
.dsh-plan-tree .pt-skeleton {
  display: block;
  width: 100%;
  border-radius: 12px;
  background: linear-gradient(100deg, color-mix(in srgb, var(--pt-surface-1) 85%, var(--pt-surface)) 22%, color-mix(in srgb, var(--pt-text-3) 15%, var(--pt-surface)) 42%, color-mix(in srgb, var(--pt-surface-1) 85%, var(--pt-surface)) 62%);
  background-size: 220% 100%;
  animation: dsh-plan-tree-shimmer 1.7s ease-in-out infinite;
}
.dsh-plan-tree .pt-skeleton-live { height: 82px; margin-top: 2px; }
.dsh-plan-tree .pt-skeleton-line { width: 100%; height: 10px; border-radius: 5px; }

/* Plan overview */
.dsh-plan-tree .pt-plan {
  flex: none;
  min-width: 0;
  margin-top: 18px;
}
.dsh-plan-tree .pt-plan-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
}
.dsh-plan-tree .pt-plan-copy { flex: 1; min-width: 0; }
.dsh-plan-tree .pt-plan-kicker {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 6px;
  color: var(--pt-text-3);
  font-size: 10px;
  font-weight: 650;
  line-height: 1.5;
  letter-spacing: 0.075em;
}
.dsh-plan-tree .pt-plan-eyebrow { text-transform: uppercase; }
.dsh-plan-tree .pt-plan-sep { opacity: 0.55; }
.dsh-plan-tree .pt-plan-steps { font-weight: 550; letter-spacing: 0.025em; }
.dsh-plan-tree .pt-plan-title {
  margin: 5px 0 0;
  padding: 0;
  color: var(--pt-text);
  font-size: 16px;
  font-weight: 650;
  line-height: 1.42;
  letter-spacing: -0.005em;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.dsh-plan-tree .pt-percent {
  display: inline-flex;
  flex: none;
  align-items: baseline;
  padding-top: 2px;
  color: var(--pt-text);
  font-size: 25px;
  font-weight: 680;
  line-height: 1.1;
  letter-spacing: -0.04em;
  font-variant-numeric: tabular-nums;
}
.dsh-plan-tree[data-state="running"] .pt-percent { color: color-mix(in srgb, var(--pt-accent) 78%, var(--pt-text)); }
.dsh-plan-tree[data-state="complete"] .pt-percent { color: color-mix(in srgb, var(--pt-success) 80%, var(--pt-text)); }
.dsh-plan-tree .pt-percent-sign {
  margin-left: 2px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0;
  opacity: 0.62;
}
.dsh-plan-tree .pt-progress {
  position: relative;
  height: 6px;
  margin-top: 13px;
  overflow: hidden;
  border-radius: 99px;
  background: color-mix(in srgb, var(--pt-text-3) 15%, transparent);
}
.dsh-plan-tree .pt-progress-fill {
  position: relative;
  display: block;
  height: 100%;
  overflow: hidden;
  border-radius: inherit;
  background: linear-gradient(90deg, color-mix(in srgb, var(--pt-success) 70%, var(--pt-accent)), var(--pt-success));
  transition: width 0.35s cubic-bezier(0.22, 0.7, 0.25, 1);
}
.dsh-plan-tree[data-state="running"] .pt-progress-fill::after {
  content: '';
  position: absolute;
  inset: 0;
  transform: translateX(-100%);
  background: linear-gradient(105deg, transparent 20%, rgba(255, 255, 255, 0.34) 50%, transparent 80%);
  animation: dsh-plan-tree-sheen 2.5s ease-in-out infinite;
}
.dsh-plan-tree .pt-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 8px;
  margin-top: 9px;
  color: var(--pt-text-2);
  font-size: 11px;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}
.dsh-plan-tree .pt-meta-summary { font-weight: 500; }
.dsh-plan-tree .pt-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.55;
  white-space: nowrap;
}
.dsh-plan-tree .pt-chip[data-status="in_progress"] {
  color: color-mix(in srgb, var(--pt-accent) 72%, var(--pt-text));
  background: color-mix(in srgb, var(--pt-accent) 10%, transparent);
}
.dsh-plan-tree .pt-chip[data-status="blocked"] {
  color: color-mix(in srgb, var(--pt-warn) 65%, var(--pt-text));
  background: color-mix(in srgb, var(--pt-warn) 12%, transparent);
}
.dsh-plan-tree .pt-chip[data-approval="approved"] {
  color: color-mix(in srgb, var(--pt-success) 68%, var(--pt-text));
  background: color-mix(in srgb, var(--pt-success) 10%, transparent);
}
.dsh-plan-tree .pt-chip[data-approval="pending"] {
  color: color-mix(in srgb, var(--pt-warn) 65%, var(--pt-text));
  background: color-mix(in srgb, var(--pt-warn) 12%, transparent);
}
.dsh-plan-tree .pt-chip-dot {
  display: block;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.9;
}

/* Hierarchical plan tree */
.dsh-plan-tree .pt-tree {
  --pt-guide: color-mix(in srgb, var(--pt-text-3) 25%, transparent);
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 12px 0 0;
  padding: 10px 0 0;
  border-top: 1px solid var(--pt-border-2);
  list-style: none;
}
.dsh-plan-tree .pt-node {
  position: relative;
  min-width: 0;
  margin: 0;
  padding: 0;
}
.dsh-plan-tree .pt-disclosure {
  min-width: 0;
  margin: 0;
  padding: 0;
}
.dsh-plan-tree .pt-row {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  min-width: 0;
  margin: 0;
  padding: 6px 8px;
  border-radius: 9px;
  list-style: none;
}
.dsh-plan-tree summary.pt-row {
  cursor: pointer;
  transition: background 0.16s ease;
  -webkit-tap-highlight-color: transparent;
}
.dsh-plan-tree summary.pt-row::-webkit-details-marker { display: none; }
.dsh-plan-tree summary.pt-row:hover {
  background: color-mix(in srgb, var(--pt-text) 5%, transparent);
}
.dsh-plan-tree summary.pt-row:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--pt-accent) 65%, transparent);
  outline-offset: -2px;
}
.dsh-plan-tree .pt-node[data-depth="0"] > .pt-disclosure > .pt-row { padding-top: 7px; padding-bottom: 7px; }
.dsh-plan-tree .pt-row[data-status="in_progress"] {
  background: color-mix(in srgb, var(--pt-accent) 8%, transparent);
  box-shadow: inset 2px 0 0 color-mix(in srgb, var(--pt-accent) 80%, transparent);
}
.dsh-plan-tree summary.pt-row[data-status="in_progress"]:hover {
  background: color-mix(in srgb, var(--pt-accent) 13%, transparent);
}
.dsh-plan-tree .pt-glyph {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  margin: 1px 0 0;
  color: var(--pt-text-3);
  line-height: 0;
}
.dsh-plan-tree .pt-glyph svg { display: block; width: 18px; height: 18px; overflow: visible; }
.dsh-plan-tree .pt-glyph[data-status="pending"] { opacity: 0.68; }
.dsh-plan-tree .pt-glyph[data-status="in_progress"] { color: var(--pt-accent); }
.dsh-plan-tree .pt-glyph[data-status="completed"] { color: var(--pt-success); }
.dsh-plan-tree .pt-glyph[data-status="blocked"] { color: var(--pt-warn); }
.dsh-plan-tree .pt-glyph-spinner {
  display: block;
  width: 12px;
  height: 12px;
  border: 1.8px solid color-mix(in srgb, currentColor 25%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: dsh-plan-tree-spin 1.05s linear infinite;
}
.dsh-plan-tree .pt-node[data-has-children="true"] > .pt-disclosure > .pt-row .pt-glyph::after {
  content: '';
  position: absolute;
  top: 18px;
  left: 50%;
  width: 1px;
  height: 13px;
  background: var(--pt-guide);
  transform: translateX(-50%);
  pointer-events: none;
}
.dsh-plan-tree .pt-node-copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding-top: 1px;
}
.dsh-plan-tree .pt-node-title {
  color: var(--pt-text);
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.55;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.dsh-plan-tree .pt-node[data-depth="0"] > .pt-disclosure > .pt-row .pt-node-title { font-size: 13px; font-weight: 600; }
.dsh-plan-tree .pt-row[data-status="completed"] .pt-node-title { color: var(--pt-text-2); }
.dsh-plan-tree .pt-row[data-status="pending"] .pt-node-title { color: var(--pt-text-2); }
.dsh-plan-tree .pt-row[data-status="in_progress"] .pt-node-title { color: var(--pt-text); font-weight: 600; }
.dsh-plan-tree .pt-row[data-status="blocked"] .pt-node-title { color: var(--pt-text); }
.dsh-plan-tree .pt-node-note {
  color: var(--pt-text-3);
  font-size: 11.5px;
  line-height: 1.55;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.dsh-plan-tree .pt-row[data-status="in_progress"] .pt-node-note { color: var(--pt-text-2); }
.dsh-plan-tree .pt-row[data-status="blocked"] .pt-node-note { color: color-mix(in srgb, var(--pt-warn) 62%, var(--pt-text-2)); }
.dsh-plan-tree .pt-node-time {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 1px 6px;
  min-width: 0;
  color: var(--pt-text-3);
  font-size: 10.5px;
  line-height: 1.55;
  font-variant-numeric: tabular-nums;
}
.dsh-plan-tree .pt-node-time .pt-time-item + .pt-time-item::before {
  content: '·';
  margin-right: 6px;
  opacity: 0.62;
}
.dsh-plan-tree .pt-node-time .pt-time-overdue {
  color: color-mix(in srgb, var(--pt-warn) 76%, var(--pt-text));
  font-weight: 650;
}
.dsh-plan-tree .pt-overdue-reason {
  display: block;
  color: color-mix(in srgb, var(--pt-warn) 57%, var(--pt-text));
  font-size: 11px;
  line-height: 1.55;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.dsh-plan-tree .pt-overdue-label {
  margin-right: 4px;
  font-weight: 650;
}
.dsh-plan-tree .pt-overdue-reason[data-missing="true"] {
  color: var(--pt-text-3);
  font-weight: 400;
}
.dsh-plan-tree .pt-chevron {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 18px;
  margin: 1px 0 0 2px;
  color: var(--pt-text-3);
  transition: transform 0.16s ease, color 0.16s ease;
}
.dsh-plan-tree .pt-chevron svg { display: block; overflow: visible; }
.dsh-plan-tree summary.pt-row:hover .pt-chevron { color: var(--pt-text-2); }
.dsh-plan-tree .pt-disclosure[open] > summary.pt-row .pt-chevron {
  color: var(--pt-text-2);
  transform: rotate(90deg);
}

/* Expanded step details */
.dsh-plan-tree .pt-detail {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  margin: 2px 2px 9px 35px;
  padding: 9px 10px 10px 11px;
  border-left: 2px solid color-mix(in srgb, var(--pt-accent) 38%, var(--pt-border-2));
  border-radius: 0 9px 9px 0;
  background: color-mix(in srgb, var(--pt-surface-1) 72%, transparent);
  color: var(--pt-text-2);
  font-size: 11.5px;
  line-height: 1.55;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.dsh-plan-tree .pt-detail-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.dsh-plan-tree .pt-detail-label {
  color: var(--pt-text-3);
  font-size: 10px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.05em;
}
.dsh-plan-tree .pt-detail-text {
  margin: 0;
  color: var(--pt-text-2);
  font-size: 11.5px;
  line-height: 1.6;
}
.dsh-plan-tree .pt-timing-grid {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.dsh-plan-tree .pt-timing-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 2px 10px;
  min-width: 0;
}
.dsh-plan-tree .pt-timing-term {
  color: var(--pt-text-3);
  font-size: 10.5px;
  line-height: 1.55;
}
.dsh-plan-tree .pt-timing-value {
  color: var(--pt-text-2);
  font-size: 11px;
  font-weight: 550;
  line-height: 1.55;
  font-variant-numeric: tabular-nums;
}
.dsh-plan-tree .pt-timing-row[data-overdue="true"] .pt-timing-value {
  color: color-mix(in srgb, var(--pt-warn) 76%, var(--pt-text));
  font-weight: 650;
}
.dsh-plan-tree .pt-timing-reason {
  margin: 2px 0 0;
  color: color-mix(in srgb, var(--pt-warn) 57%, var(--pt-text));
  font-size: 11px;
  line-height: 1.6;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.dsh-plan-tree .pt-timing-reason .pt-overdue-label {
  display: block;
  margin: 0 0 1px;
  color: color-mix(in srgb, var(--pt-warn) 68%, var(--pt-text));
  font-size: 10px;
  line-height: 1.5;
  letter-spacing: 0.05em;
}
.dsh-plan-tree .pt-timing-reason[data-missing="true"] {
  color: var(--pt-text-3);
}
.dsh-plan-tree .pt-detail-empty {
  margin: 0;
  color: var(--pt-text-3);
  font-size: 11px;
  line-height: 1.55;
}
.dsh-plan-tree .pt-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  min-width: 0;
}
.dsh-plan-tree .pt-tool {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  padding: 1px 6px;
  border: 1px solid color-mix(in srgb, var(--pt-accent) 20%, transparent);
  border-radius: 5px;
  background: color-mix(in srgb, var(--pt-accent) 8%, transparent);
  color: color-mix(in srgb, var(--pt-accent) 68%, var(--pt-text));
  font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.5;
  white-space: normal;
  overflow-wrap: anywhere;
}
.dsh-plan-tree .pt-steps {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin: 0;
  padding: 0 0 0 19px;
  list-style: decimal;
}
.dsh-plan-tree .pt-step {
  min-width: 0;
  margin: 0;
  padding: 0 0 0 2px;
}
.dsh-plan-tree .pt-step::marker {
  color: var(--pt-text-3);
  font-size: 10.5px;
  font-weight: 600;
}
.dsh-plan-tree .pt-step-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  min-width: 0;
}
.dsh-plan-tree .pt-step-title {
  color: var(--pt-text);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.55;
}
.dsh-plan-tree .pt-step-detail {
  margin: 2px 0 0;
  color: var(--pt-text-2);
  font-size: 11px;
  line-height: 1.55;
  opacity: 0.88;
}
.dsh-plan-tree .pt-subtree {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0 0 0 17px;
  padding: 0 0 0 17px;
  border-left: 1px solid var(--pt-guide);
  list-style: none;
}
.dsh-plan-tree .pt-subtree > .pt-node { margin: 0; }
.dsh-plan-tree .pt-subtree > .pt-node::before {
  content: '';
  position: absolute;
  top: 15px;
  left: -17px;
  width: 22px;
  height: 1px;
  background: var(--pt-guide);
  pointer-events: none;
}

/* Empty state */
.dsh-plan-tree .pt-empty {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: center;
  margin-top: 12px;
  padding: 25px 14px 23px;
  border: 1px dashed color-mix(in srgb, var(--pt-border) 86%, transparent);
  border-radius: 16px;
  background: color-mix(in srgb, var(--pt-surface-1) 45%, transparent);
  text-align: center;
}
.dsh-plan-tree .pt-art { display: block; width: 148px; max-width: 100%; height: auto; margin: 0 auto; }
.dsh-plan-tree .pt-art-line {
  fill: none;
  stroke: var(--pt-text-3);
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.28;
}
.dsh-plan-tree .pt-art-root { fill: var(--pt-accent); }
.dsh-plan-tree .pt-art-root-check,
.dsh-plan-tree .pt-art-done-check {
  fill: none;
  stroke: var(--pt-surface);
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.dsh-plan-tree .pt-art-done {
  fill: color-mix(in srgb, var(--pt-success) 16%, transparent);
  stroke: var(--pt-success);
  stroke-width: 1.5;
}
.dsh-plan-tree .pt-art-done-check { stroke: var(--pt-success); }
.dsh-plan-tree .pt-art-active {
  fill: none;
  stroke: var(--pt-accent);
  stroke-width: 1.5;
  stroke-dasharray: 2.4 3.1;
  stroke-linecap: round;
  transform-box: fill-box;
  transform-origin: center;
  animation: dsh-plan-tree-orbit 9s linear infinite;
}
.dsh-plan-tree .pt-art-active-dot { fill: var(--pt-accent); }
.dsh-plan-tree .pt-art-next {
  fill: none;
  stroke: var(--pt-text-3);
  stroke-width: 1.4;
  opacity: 0.42;
}
.dsh-plan-tree .pt-empty-title {
  margin: 17px 0 0;
  padding: 0;
  color: var(--pt-text);
  font-size: 13px;
  font-weight: 650;
  line-height: 1.45;
}
.dsh-plan-tree .pt-empty-text {
  max-width: 230px;
  margin: 6px 0 0;
  color: var(--pt-text-2);
  font-size: 11.5px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}

@keyframes dsh-plan-tree-ping {
  0% { transform: scale(1); opacity: 0.32; }
  70%, 100% { transform: scale(2.7); opacity: 0; }
}
@keyframes dsh-plan-tree-spin { to { transform: rotate(360deg); } }
@keyframes dsh-plan-tree-shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -20% 0; }
}
@keyframes dsh-plan-tree-sheen {
  0% { transform: translateX(-100%); }
  55%, 100% { transform: translateX(100%); }
}
@keyframes dsh-plan-tree-orbit { to { transform: rotate(360deg); } }

@media (prefers-reduced-motion: reduce) {
  .dsh-plan-tree *,
  .dsh-plan-tree *::before,
  .dsh-plan-tree *::after {
    animation: none !important;
    transition: none !important;
    scroll-behavior: auto !important;
  }
}
`

    function PlanIcon({ size = 16, className = '' } = {}) {
      return h('svg', {
        viewBox: '0 0 20 20',
        width: size,
        height: size,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: 'false',
        className: ['pt-icon', className].filter(Boolean).join(' '),
      },
      h('path', { key: 'branches', d: 'M10 5.7V8.6M5.2 15.2V10.8C5.2 9.6 6.2 8.6 7.4 8.6H12.6C13.8 8.6 14.8 9.6 14.8 10.8V15.2' }),
      h('circle', { key: 'root', cx: 10, cy: 3.8, r: 1.9 }),
      h('circle', { key: 'left', cx: 5.2, cy: 15.2, r: 1.9 }),
      h('circle', { key: 'right', cx: 14.8, cy: 15.2, r: 1.9 }))
    }

    function EmptyArt() {
      return h('svg', { viewBox: '0 0 148 84', className: 'pt-art', 'aria-hidden': true, focusable: 'false' },
        h('path', {
          key: 'branches',
          className: 'pt-art-line',
          d: 'M74 20.3V36M74 36H28V44.6M74 36V44.6M74 36H120V44.6M120 57.4V64.9M120 64.9H103.5M120 64.9H136.5M120 64.9V66',
        }),
        h('circle', { key: 'root', className: 'pt-art-root', cx: 74, cy: 14, r: 6.3 }),
        h('path', { key: 'root-check', className: 'pt-art-root-check', d: 'M71.2 14.2l1.8 1.8 3.6-3.8' }),
        h('circle', { key: 'done', className: 'pt-art-done', cx: 28, cy: 51, r: 6.4 }),
        h('path', { key: 'done-check', className: 'pt-art-done-check', d: 'M25.2 51.2l1.8 1.8 3.6-3.8' }),
        h('circle', { key: 'active', className: 'pt-art-active', cx: 74, cy: 51, r: 6.4 }),
        h('circle', { key: 'active-dot', className: 'pt-art-active-dot', cx: 74, cy: 51, r: 2.1 }),
        h('circle', { key: 'next', className: 'pt-art-next', cx: 120, cy: 51, r: 6.4 }),
        h('circle', { key: 'leaf-left', className: 'pt-art-next', cx: 103.5, cy: 69, r: 3.5 }),
        h('circle', { key: 'leaf-right', className: 'pt-art-next', cx: 136.5, cy: 69, r: 3.5 }))
    }

    function StatusGlyph({ status, label }) {
      const common = { 'aria-hidden': true, focusable: 'false' }
      let inner
      if (status === 'in_progress') {
        inner = h('span', { className: 'pt-glyph-spinner', 'aria-hidden': true })
      } else if (status === 'completed') {
        inner = h('svg', { viewBox: '0 0 18 18', ...common },
          h('circle', { cx: 9, cy: 9, r: 7, fill: 'currentColor', opacity: 0.16 }),
          h('circle', { cx: 9, cy: 9, r: 7, fill: 'none', stroke: 'currentColor', strokeWidth: 1.1, opacity: 0.45 }),
          h('path', { d: 'M5.7 9.2l2.1 2.1 3.6-3.8', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }))
      } else if (status === 'blocked') {
        inner = h('svg', { viewBox: '0 0 18 18', ...common },
          h('circle', { cx: 9, cy: 9, r: 7, fill: 'currentColor', opacity: 0.14 }),
          h('circle', { cx: 9, cy: 9, r: 7, fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, opacity: 0.6 }),
          h('path', { d: 'M9 5.2v4.4', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }),
          h('circle', { cx: 9, cy: 12.35, r: 1.05, fill: 'currentColor' }))
      } else {
        inner = h('svg', { viewBox: '0 0 18 18', ...common },
          h('circle', { cx: 9, cy: 9, r: 6.2, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 }))
      }
      return h('span', {
        className: 'pt-glyph',
        'data-status': status,
        role: 'img',
        'aria-label': label,
        title: label,
      }, inner)
    }

    function buildForest(nodes) {
      const entries = new Map()
      for (const node of nodes) {
        if (!node || typeof node !== 'object' || typeof node.id !== 'string') continue
        entries.set(node.id, { node, children: [] })
      }
      const roots = []
      for (const entry of entries.values()) {
        const parentId = entry.node.parent
        if (typeof parentId === 'string' && parentId !== entry.node.id && entries.has(parentId)) {
          entries.get(parentId).children.push(entry)
        } else {
          roots.push(entry)
        }
      }
      return roots
    }

    function textValue(value) {
      return typeof value === 'string' ? value.trim() : ''
    }

    function normalizeSubsteps(node) {
      if (!Array.isArray(node.substeps)) return []
      const steps = []
      for (const step of node.substeps) {
        if (step === null || typeof step !== 'object') continue
        const title = textValue(step.title)
        if (title.length === 0) continue
        const detail = textValue(step.detail)
        const tool = textValue(step.tool)
        steps.push({ title, detail, tool })
      }
      return steps
    }

    function collectTools(node, substeps) {
      const names = []
      const seen = new Set()
      const add = (value) => {
        const name = textValue(value)
        if (name.length === 0 || seen.has(name)) return
        seen.add(name)
        names.push(name)
      }
      if (Array.isArray(node.tools)) {
        for (const tool of node.tools) add(tool)
      }
      for (const step of substeps) add(step.tool)
      return names
    }

    function DisclosureChevron() {
      return h('span', { className: 'pt-chevron', 'aria-hidden': true },
        h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, focusable: 'false' },
          h('path', {
            d: 'M6 3.5L10.5 8 6 12.5',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.5,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          })))
    }

    function formatDuration(ms, t, rounding = 'floor') {
      const safe = typeof ms === 'number' && Number.isFinite(ms) ? Math.max(0, ms) : 0
      const round = rounding === 'ceil' ? Math.ceil : rounding === 'round' ? Math.round : Math.floor
      const totalSeconds = Math.max(0, round(safe / 1000))
      const hours = Math.floor(totalSeconds / 3600)
      const minutes = Math.floor((totalSeconds % 3600) / 60)
      const seconds = totalSeconds % 60
      if (hours > 0) {
        return minutes > 0
          ? t('duration.hoursMinutes', { hours, minutes })
          : t('duration.hours', { hours })
      }
      if (minutes > 0) {
        return seconds > 0
          ? t('duration.minutesSeconds', { minutes, seconds })
          : t('duration.minutes', { minutes })
      }
      return t('duration.seconds', { seconds })
    }

    function timingForNode(timingsById, node, now) {
      if (!timingsById || typeof timingsById.get !== 'function') return null
      const timing = timingsById.get(node?.id)
      if (!timing || typeof timing !== 'object') return null
      const estimateMs = typeof timing.estimateMs === 'number' && Number.isFinite(timing.estimateMs)
        ? Math.max(0, timing.estimateMs)
        : null
      let actualMs = typeof timing.actualMs === 'number' && Number.isFinite(timing.actualMs)
        ? Math.max(0, timing.actualMs)
        : null
      const active = timing.active === true
      // The snapshot is exact as of observedAt. While an interval is open the
      // browser only adds the elapsed wall clock since that snapshot; every
      // subsequent committed event replaces it with a fresh authoritative value.
      if (active && actualMs !== null && typeof timing.observedAt === 'number' && Number.isFinite(timing.observedAt)
        && typeof now === 'number' && Number.isFinite(now)) {
        actualMs += Math.max(0, now - timing.observedAt)
      }
      const overdueMs = estimateMs !== null && actualMs !== null ? Math.max(0, actualMs - estimateMs) : 0
      const reason = textValue(timing.overdueReason)
      return {
        estimateMs,
        actualMs,
        active,
        overdueMs,
        overdue: overdueMs > 0,
        overdueReason: reason.length > 0 ? reason : null,
      }
    }

    function NodeDetail({ node, t, timing = null }) {
      const detail = textValue(node.detail)
      const substeps = normalizeSubsteps(node)
      const tools = collectTools(node, substeps)
      const hasTiming = timing !== null && (timing.estimateMs !== null || timing.actualMs !== null)
      if (detail.length === 0 && tools.length === 0 && substeps.length === 0 && !hasTiming) {
        return h('div', { className: 'pt-detail' },
          h('p', { className: 'pt-detail-empty' }, t('detail.empty')))
      }
      const timingRows = []
      if (hasTiming) {
        if (timing.estimateMs !== null) {
          timingRows.push(h('div', { key: 'estimate', className: 'pt-timing-row' },
            h('span', { className: 'pt-timing-term' }, t('time.detail.estimate')),
            h('span', { className: 'pt-timing-value' }, formatDuration(timing.estimateMs, t, 'round'))))
        }
        if (timing.actualMs !== null) {
          timingRows.push(h('div', { key: 'actual', className: 'pt-timing-row' },
            h('span', { className: 'pt-timing-term' }, t('time.detail.actual')),
            h('span', { className: 'pt-timing-value' }, formatDuration(timing.actualMs, t))))
        }
        if (timing.overdue) {
          timingRows.push(h('div', { key: 'overdue', className: 'pt-timing-row', 'data-overdue': true },
            h('span', { className: 'pt-timing-term' }, t('time.detail.overdue')),
            h('span', { className: 'pt-timing-value' }, formatDuration(timing.overdueMs, t, 'ceil'))))
        }
      }
      const timingReason = hasTiming && timing.overdue
        ? h('p', { className: 'pt-timing-reason', 'data-missing': timing.overdueReason === null ? 'true' : undefined },
          h('span', { className: 'pt-overdue-label' }, t('time.detail.reason')),
          timing.overdueReason === null ? t('time.reasonMissing') : timing.overdueReason)
        : null
      return h('div', { className: 'pt-detail' },
        hasTiming
          ? h('section', { className: 'pt-detail-block pt-detail-timing', 'data-kind': 'timing' },
            h('div', { className: 'pt-detail-label' }, t('time.detail')),
            h('div', { className: 'pt-timing-grid' }, timingRows),
            timingReason)
          : null,
        detail.length === 0
          ? null
          : h('section', { className: 'pt-detail-block', 'data-kind': 'what' },
            h('div', { className: 'pt-detail-label' }, t('detail.what')),
            h('p', { className: 'pt-detail-text' }, detail)),
        tools.length === 0
          ? null
          : h('section', { className: 'pt-detail-block', 'data-kind': 'tools' },
            h('div', { className: 'pt-detail-label' }, t('detail.tools')),
            h('div', { className: 'pt-tools' },
              tools.map((tool) => h('code', { key: tool, className: 'pt-tool' }, tool)))),
        substeps.length === 0
          ? null
          : h('section', { className: 'pt-detail-block', 'data-kind': 'steps' },
            h('div', { className: 'pt-detail-label' }, t('detail.steps')),
            h('ol', { className: 'pt-steps' },
              substeps.map((step, index) => h('li', { key: index, className: 'pt-step' },
                h('div', { className: 'pt-step-head' },
                  h('span', { className: 'pt-step-title' }, step.title),
                  step.tool.length === 0 ? null : h('code', { className: 'pt-tool pt-step-tool' }, step.tool)),
                step.detail.length === 0 ? null : h('p', { className: 'pt-step-detail' }, step.detail))))))
    }

    function PlanBranch({ entry, depth, t, timingsById, now }) {
      const { node, children } = entry
      const status = typeof node.status === 'string' ? node.status : 'pending'
      const note = typeof node.note === 'string' && node.note.length > 0 ? node.note : null
      const timing = timingForNode(timingsById, node, now)
      const hasTimeSummary = timing !== null && (timing.estimateMs !== null || timing.actualMs !== null)
      return h('li', {
        className: 'pt-node',
        'data-depth': depth,
        'data-status': status,
        'data-has-children': children.length > 0 ? 'true' : undefined,
      },
      h('details', { className: 'pt-disclosure' },
        h('summary', { className: 'pt-row', 'data-status': status, title: t('detail.toggle') },
          h(StatusGlyph, { status, label: t(`node.${status}`) }),
          h('div', { className: 'pt-node-copy' },
            h('span', { className: 'pt-node-title' }, String(node.title ?? '')),
            note === null ? null : h('span', { className: 'pt-node-note' }, note),
            hasTimeSummary
              ? h('span', { className: 'pt-node-time', 'data-overdue': timing.overdue ? 'true' : undefined },
                timing.estimateMs === null
                  ? null
                  : h('span', { className: 'pt-time-item' }, t('time.estimate', { duration: formatDuration(timing.estimateMs, t, 'round') })),
                timing.actualMs === null
                  ? null
                  : h('span', { className: 'pt-time-item' }, t('time.elapsed', { duration: formatDuration(timing.actualMs, t) })),
                timing.overdue
                  ? h('span', { className: 'pt-time-item pt-time-overdue' }, t('time.overdue', { duration: formatDuration(timing.overdueMs, t, 'ceil') }))
                  : null)
              : null,
            timing !== null && timing.overdue
              ? h('span', { className: 'pt-overdue-reason', 'data-missing': timing.overdueReason === null ? 'true' : undefined },
                h('span', { className: 'pt-overdue-label' }, t('time.reasonLabel')),
                timing.overdueReason === null ? t('time.reasonMissing') : timing.overdueReason)
              : null),
          h(DisclosureChevron)),
        h(NodeDetail, { node, t, timing })),
      children.length === 0
        ? null
        : h('ul', { className: 'pt-subtree' },
          children.map((child) => h(PlanBranch, { key: child.node.id, entry: child, depth: depth + 1, t, timingsById, now }))))
    }

    function PlanTree({ nodes, t, timingsById, now }) {
      const forest = useMemo(() => buildForest(nodes), [nodes])
      return h('ul', { className: 'pt-tree', role: 'list', 'aria-label': t('tree.aria') },
        forest.map((entry) => h(PlanBranch, { key: entry.node.id, entry, depth: 0, t, timingsById, now })))
    }

    function Header({ t, tone, loaded }) {
      return h('header', { className: 'pt-head' },
        h('div', { className: 'pt-brand' },
          h('span', { className: 'pt-logo' }, h(PlanIcon, { size: 18 })),
          h('div', { className: 'pt-brand-copy' },
            h('span', { className: 'pt-brand-title' }, t('title')),
            h('span', { className: 'pt-brand-tag' }, t('tagline')))),
        loaded ? h('span', { className: 'pt-state', 'data-tone': tone },
          h('span', { className: 'pt-state-dot', 'aria-hidden': true }),
          t(`status.${tone}`)) : null)
    }

    function deriveNow(view, t, hasPlan, tone) {
      const active = view.active && typeof view.active === 'object' && typeof view.active.name === 'string'
        ? view.active
        : null
      if (active !== null) {
        const verbKey = TOOL_KEYS[active.name]
        const verb = verbKey === undefined ? t('tool.other', { name: active.name }) : t(verbKey)
        const target = typeof active.target === 'string' ? active.target.trim() : ''
        let hint
        if (!hasPlan) {
          hint = active.name === 'plan_tree' ? t('now.organizing') : t('now.hint.free')
        } else if (typeof view.inProgressTitle === 'string' && view.inProgressTitle.length > 0) {
          hint = t('now.hint.step', { title: view.inProgressTitle })
        } else if (typeof view.nextPendingTitle === 'string' && view.nextPendingTitle.length > 0) {
          hint = t('now.hint.next', { title: view.nextPendingTitle })
        } else {
          hint = t('now.hint.plan')
        }
        return { eyebrow: t('now.eyebrow.active'), title: target.length > 0 ? `${verb} ${target}` : verb, hint }
      }
      if (hasPlan) {
        if (tone === 'complete') {
          const done = countNodes(Array.isArray(view.nodes) ? view.nodes : []).total
          return { eyebrow: t('now.eyebrow.complete'), title: t('now.complete'), hint: t('now.completeHint', { count: done }) }
        }
        const blockedCount = countNodes(Array.isArray(view.nodes) ? view.nodes : []).blocked
        if (tone === 'blocked' || blockedCount > 0) {
          return { eyebrow: t('now.eyebrow.blocked'), title: t('now.blocked'), hint: t('now.blockedHint', { count: blockedCount }) }
        }
        if (tone === 'awaiting') {
          return { eyebrow: t('now.eyebrow.awaiting'), title: t('now.awaiting'), hint: t('now.awaitingHint') }
        }
        if (tone === 'stopped') {
          const counts = countNodes(view.nodes)
          return { eyebrow: t('now.eyebrow.stopped'), title: t('now.stopped'), hint: t('now.stoppedHint', { completed: counts.completed, total: counts.total }) }
        }
        if (typeof view.inProgressTitle === 'string' && view.inProgressTitle.length > 0) {
          return { eyebrow: t('now.eyebrow.working'), title: view.inProgressTitle, hint: t('now.hint.running') }
        }
        if (typeof view.nextPendingTitle === 'string' && view.nextPendingTitle.length > 0) {
          return { eyebrow: t('now.eyebrow.next'), title: view.nextPendingTitle, hint: t('now.hint.queued') }
        }
        return { eyebrow: t('now.eyebrow.finishing'), title: t('now.wrappingUp'), hint: t('now.wrappingHint') }
      }
      if (view.turnActive === true) {
        return { eyebrow: t('now.eyebrow.planning'), title: t('now.planning'), hint: t('now.planningHint') }
      }
      return { eyebrow: t('now.eyebrow.idle'), title: t('now.idle'), hint: t('now.idleHint') }
    }

    function countNodes(nodes) {
      const counts = { total: 0, completed: 0, inProgress: 0, pending: 0, blocked: 0 }
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue
        counts.total += 1
        if (node.status === 'completed') counts.completed += 1
        else if (node.status === 'in_progress') counts.inProgress += 1
        else if (node.status === 'blocked') counts.blocked += 1
        else counts.pending += 1
      }
      return counts
    }

    // The layout stores the title captured when a tab opens. This seat renders
    // the title through locale instead, so an already-open tab follows a live
    // language switch just like the rest of the panel.
    function PlanTitle({ t }) {
      return t('title')
    }

    function PlanPanel({ useProjection, t }) {
      const view = useProjection(PROJECTION_KEY)
      const loaded = view !== undefined && view !== null && typeof view === 'object'
      const hasPlan = loaded && view.hasPlan === true
      const nodes = useMemo(() => {
        if (!hasPlan || !Array.isArray(view.nodes)) return []
        return view.nodes
      }, [hasPlan, view])
      const counts = useMemo(() => countNodes(nodes), [nodes])
      const timingsById = useMemo(() => {
        const map = new Map()
        if (hasPlan && Array.isArray(view.timings)) {
          for (const timing of view.timings) {
            if (timing && typeof timing === 'object' && typeof timing.id === 'string') map.set(timing.id, timing)
          }
        }
        return map
      }, [hasPlan, view])
      const hasActiveTimer = hasPlan && Array.isArray(view.timings) && view.timings.some((timing) => timing?.active === true)
      const [clock, setClock] = useState(() => Date.now())
      useEffect(() => {
        if (!hasActiveTimer) return undefined
        setClock(Date.now())
        const timer = setInterval(() => setClock(Date.now()), 1000)
        return () => clearInterval(timer)
      }, [hasActiveTimer])
      const percent = counts.total === 0 ? 0 : Math.round((counts.completed / counts.total) * 100)
      // Older wire views predate approval. Treat a missing field as approved so
      // a live upgraded conversation is never shown as awaiting confirmation.
      const approval = hasPlan ? (view.approval === 'pending' ? 'pending' : 'approved') : null
      let rawTone
      if (hasPlan) {
        if (view.status === 'complete') rawTone = 'complete'
        else if (counts.blocked > 0) rawTone = 'blocked'
        else if (approval !== 'approved') rawTone = 'awaiting'
        else if (view.status === 'stopped' || view.turnActive !== true) rawTone = 'stopped'
        else rawTone = 'running'
      } else {
        rawTone = loaded && view.turnActive === true ? 'running' : 'idle'
      }
      const tone = rawTone

      if (!loaded) {
        return h('section', { className: 'dsh-plan-tree', 'aria-label': t('title'), 'aria-busy': true },
          h(Header, { t, tone: 'idle', loaded: false }),
          h('div', { className: 'pt-loading', role: 'status', 'aria-live': 'polite' },
            h('span', { className: 'pt-loading-label' }, h('span', { className: 'pt-mini-spinner', 'aria-hidden': true }), t('loading')),
            h('span', { className: 'pt-skeleton pt-skeleton-live', 'aria-hidden': true }),
            h('span', { className: 'pt-skeleton pt-skeleton-line', style: { width: '42%' }, 'aria-hidden': true }),
            h('span', { className: 'pt-skeleton pt-skeleton-line', style: { width: '86%' }, 'aria-hidden': true }),
            h('span', { className: 'pt-skeleton pt-skeleton-line', style: { width: '68%' }, 'aria-hidden': true })))
      }

      const now = deriveNow(view, t, hasPlan, tone)
      const liveCard = h('div', { className: 'pt-live', 'data-tone': tone, 'aria-live': 'polite' },
        h('div', { className: 'pt-live-row' },
          h('span', { className: 'pt-live-pulse', 'aria-hidden': true }),
          h('span', { className: 'pt-live-eyebrow' }, now.eyebrow)),
        h('h2', { className: 'pt-live-title', title: now.title }, now.title),
        h('p', { className: 'pt-live-hint' }, now.hint))
      const guardInfo = view.guard !== null && typeof view.guard === 'object' ? view.guard : null
      const guardTripped = guardInfo?.tripped === true
      const rejectionCount = Number.isFinite(guardInfo?.consecutiveRejections)
        ? Math.max(0, Math.floor(guardInfo.consecutiveRejections))
        : 0
      const guardAlert = guardTripped
        ? h('div', { className: 'pt-guard-alert', role: 'alert', 'data-kind': guardInfo.lastKind ?? 'unknown' },
          h('p', { className: 'pt-guard-eyebrow' }, t('guard.eyebrow', { count: rejectionCount })),
          h('p', { className: 'pt-guard-title' }, t('guard.title')),
          h('p', { className: 'pt-guard-hint' }, t('guard.hint')))
        : null

      let content
      if (!hasPlan) {
        content = [
          liveCard,
          guardAlert,
          h('div', { className: 'pt-empty', key: 'empty' },
            h(EmptyArt),
            h('h2', { className: 'pt-empty-title' }, t('empty.title')),
            h('p', { className: 'pt-empty-text' }, t('empty.body'))),
        ]
      } else {
        content = [
          liveCard,
          guardAlert,
          h('section', { className: 'pt-plan', key: 'plan', 'aria-label': t('plan.eyebrow') },
            h('div', { className: 'pt-plan-head' },
              h('div', { className: 'pt-plan-copy' },
                h('div', { className: 'pt-plan-kicker' },
                  h('span', { className: 'pt-plan-eyebrow' }, t('plan.eyebrow')),
                  h('span', { className: 'pt-plan-sep', 'aria-hidden': true }, '·'),
                  h('span', { className: 'pt-plan-steps' }, t('plan.steps', { count: counts.total }))),
                h('h1', { className: 'pt-plan-title' }, String(view.title ?? ''))),
              h('span', { className: 'pt-percent', role: 'img', 'aria-label': `${percent}%` },
                String(percent),
                h('span', { className: 'pt-percent-sign', 'aria-hidden': true }, '%'))),
            h('div', {
              className: 'pt-progress',
              role: 'progressbar',
              'aria-label': t('progress.aria'),
              'aria-valuemin': 0,
              'aria-valuemax': 100,
              'aria-valuenow': percent,
            }, h('span', { className: 'pt-progress-fill', style: { width: `${percent}%` } })),
            h('div', { className: 'pt-meta' },
              h('span', { className: 'pt-meta-summary' }, t('progress.summary', { completed: counts.completed, total: counts.total })),
              h('span', { className: 'pt-chip', 'data-approval': approval }, t(`approval.${approval}`)),
              counts.inProgress > 0 && tone !== 'awaiting' && tone !== 'blocked'
                ? h('span', { className: 'pt-chip', 'data-status': 'in_progress' },
                  h('span', { className: 'pt-chip-dot', 'aria-hidden': true }),
                  t('progress.inProgress', { count: counts.inProgress }))
                : null,
              counts.blocked > 0
                ? h('span', { className: 'pt-chip', 'data-status': 'blocked' },
                  h('span', { className: 'pt-chip-dot', 'aria-hidden': true }),
                  t('progress.blocked', { count: counts.blocked }))
                : null),
            h(PlanTree, { nodes, t, timingsById, now: clock })),
        ]
      }

      return h('section', {
        className: 'dsh-plan-tree',
        'data-state': tone,
        'aria-label': t('title'),
      }, h(Header, { t, tone, loaded: true }), content)
    }

    function apply(ctx) {
      ctx.effect(() => {
        const style = document.createElement('style')
        style.id = STYLE_ID
        style.setAttribute('data-dsh-plan-tree', '')
        style.textContent = CSS_TEXT
        document.getElementById(STYLE_ID)?.remove()
        document.head.appendChild(style)
        return () => { style.remove() }
      }, 'plan-tree: panel styles')

      ctx.effect(() => ctx.locale.register(NS, {
        zh,
        en,
        ja: en,
        es: en,
        fr: en,
        de: en,
        ru: en,
        pt: en,
      }), 'plan-tree: panel copy')

      const t = ctx.locale.bind(NS)
      const sidebar = ctx.sidebarRight

      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: TAB_ID,
        kind: TAB_KIND,
        priority: 'extension',
        title: () => t('title'),
        guide: [{
          id: 'plan-tree',
          order: 55,
          title: () => t('title'),
          description: () => t('guide'),
          icon: PlanIcon,
        }],
      }), 'plan-tree: sidebar page')

      ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: TAB_ID,
        locale: NS,
      }, PlanPanel))

      ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab.title',
        key: TAB_ID,
        locale: NS,
      }, PlanTitle))

      // Auto-open once per new task turn. The baseline is captured when a
      // session becomes mounted, so switching to a session with an old plan
      // never steals the sidebar. A plan is "new" after the projection has
      // cleared for a fresh turn, or when its turn number advances even if the
      // intermediate empty snapshot was coalesced away.
      ctx.effect(() => {
        let stopProjection
        const observeSession = () => {
          stopProjection?.()
          stopProjection = undefined
          const sessionId = sidebar.mounted.getSnapshot()
          if (sessionId === undefined) return
          const source = ctx.sessions.binding(sessionId)?.session.projections.faceOf(PROJECTION_KEY)
          if (source === undefined) return
          let initialized = false
          let lastPlanId = null
          let lastTurn = null
          let armed = false
          const observe = () => {
            const view = source.getSnapshot()
            if (view === undefined || view === null || typeof view !== 'object') return
            const planId = view.hasPlan === true && typeof view.planId === 'string' ? view.planId : null
            const turn = typeof view.turnNumber === 'number' ? view.turnNumber : null
            if (!initialized) {
              initialized = true
              lastPlanId = planId
              lastTurn = turn
              armed = planId === null
              return
            }
            if (planId === null) {
              lastPlanId = null
              lastTurn = turn
              armed = true
              return
            }
            if (planId === lastPlanId) {
              lastTurn = turn
              return
            }
            const newTurn = lastPlanId !== null && lastTurn !== null && turn !== null && turn !== lastTurn
            const shouldOpen = armed || newTurn
            lastPlanId = planId
            lastTurn = turn
            armed = false
            if (!shouldOpen || sidebar.mounted.getSnapshot() !== sessionId) return
            const showing = sidebar.isExpanded() && sidebar.active()?.kind === TAB_KIND
            if (!showing) sidebar.openTabIn(sessionId, TAB_KIND)
          }
          const stop = source.subscribe(observe)
          stopProjection = () => { stop() }
          observe()
        }
        const stopSession = sidebar.mounted.subscribe(observeSession)
        observeSession()
        return () => {
          stopSession()
          stopProjection?.()
        }
      }, 'plan-tree: auto-open on a new task plan')
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'sessions'],
      apply,
    }
  },
})

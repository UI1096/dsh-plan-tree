/**
 * Turn raw tool arguments into a short, display-safe target for the sidebar.
 * This is intentionally best-effort: an unfamiliar tool or malformed payload
 * still reports the tool name, just without a target.
 */

const MAX_TARGET = 80

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Parse a logged tool/call argument string without ever throwing. */
export function parseToolArguments(raw) {
  if (isRecord(raw)) return raw
  if (typeof raw !== 'string') return undefined
  try {
    const parsed = JSON.parse(raw)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function clip(value, max = MAX_TARGET) {
  const compact = String(value).replace(/\s+/g, ' ').trim()
  const chars = Array.from(compact)
  return chars.length <= max ? compact : `${chars.slice(0, max - 1).join('').trimEnd()}…`
}

function basename(value) {
  const original = String(value).trim()
  const normalized = original.replace(/[\\/]+$/u, '')
  if (normalized.length === 0) return original || '.'
  const parts = normalized.split(/[\\/]+/u)
  return parts[parts.length - 1] || normalized
}

function firstString(args, keys) {
  for (const key of keys) {
    const value = args[key]
    if (typeof value === 'string' && value.trim().length > 0) return value
  }
  return undefined
}

function pathTarget(args, keys) {
  const value = firstString(args, keys)
  return value === undefined ? undefined : clip(basename(value))
}

function commandTarget(args) {
  const description = firstString(args, ['description', 'summary'])
  if (description !== undefined) return clip(description)
  const command = firstString(args, ['command', 'cmd', 'script'])
  if (command === undefined) return undefined
  const firstLine = command.split(/\r?\n/u).map((line) => line.trim()).find(Boolean) ?? ''
  return clip(firstLine)
}

function urlTarget(args) {
  const raw = firstString(args, ['url', 'uri'])
  if (raw === undefined) return undefined
  try {
    const parsed = new URL(raw)
    const path = parsed.pathname === '/' ? '' : parsed.pathname
    return clip(`${parsed.hostname}${path}`)
  } catch {
    return clip(raw)
  }
}

function patchTarget(args) {
  const fromPath = pathTarget(args, ['file_path', 'filePath', 'path', 'filename'])
  if (fromPath !== undefined) return fromPath
  const patch = firstString(args, ['patch', 'input', 'diff', 'raw', 'patch_text'])
  if (patch === undefined) return undefined
  const match = patch.match(/^\*\*\* (?:Update|Add|Delete) File:\s*(.+)$/mu)
    ?? patch.match(/^\+\+\+\s+(?:b\/)?([^\t\n]+)$/mu)
  return match === null ? undefined : clip(basename(match[1].trim()))
}

const PATH_KEYS = ['file_path', 'filePath', 'file', 'filename', 'path', 'target_file']
const PATH_TOOLS = new Set([
  'read', 'read_file', 'file_read', 'write', 'write_file', 'file_write',
  'edit', 'edit_file', 'file_edit', 'multi_edit', 'replace_in_file', 'read_image',
])
const SHELL_TOOLS = new Set([
  'pwsh', 'powershell', 'bash', 'shell', 'exec', 'exec_command', 'run_command',
  'terminal', 'run_shell_command',
])

/**
 * @param {string} name - Tool name exactly as logged.
 * @param {unknown} args - Parsed arguments.
 * @returns {string} A concise target, or an empty string when none is known.
 */
export function formatToolTarget(name, args) {
  if (!isRecord(args)) return ''
  if (name === 'plan_tree') return ''
  if (PATH_TOOLS.has(name)) return pathTarget(args, PATH_KEYS) ?? ''
  if (name === 'apply_patch') return patchTarget(args) ?? ''
  if (SHELL_TOOLS.has(name)) return commandTarget(args) ?? ''
  if (name === 'glob' || name === 'find_files' || name === 'file_search') {
    const pattern = firstString(args, ['pattern', 'glob', 'query'])
    return pattern === undefined ? '' : clip(pattern)
  }
  if (name === 'grep' || name === 'search_files' || name === 'rg' || name === 'ripgrep') {
    const pattern = firstString(args, ['pattern', 'query', 'regex'])
    return pattern === undefined ? pathTarget(args, PATH_KEYS) ?? '' : clip(pattern)
  }
  if (name === 'ls' || name === 'list_dir' || name === 'list_directory') {
    return pathTarget(args, PATH_KEYS) ?? ''
  }
  if (name === 'web_search') {
    const query = firstString(args, ['query'])
    if (query !== undefined) return clip(query)
    if (Array.isArray(args.queries)) {
      const first = args.queries.find((entry) => typeof entry === 'string' && entry.trim().length > 0)
      if (first !== undefined) return clip(first)
    }
    return ''
  }
  if (name === 'web_fetch') return urlTarget(args) ?? ''
  if (name === 'subagent' || name === 'subagent_fork' || name === 'delegate') {
    const label = firstString(args, ['description', 'title', 'name', 'role', 'prompt'])
    return label === undefined ? '' : clip(label)
  }
  if (name === 'workflow') {
    const label = firstString(args, ['description', 'name', 'title'])
    return label === undefined ? '' : clip(label)
  }
  if (name === 'ask_user_question') {
    const first = Array.isArray(args.questions) ? args.questions[0] : undefined
    const question = isRecord(first) ? firstString(first, ['question', 'header']) : undefined
    return clip(question ?? firstString(args, ['question', 'title']) ?? '')
  }
  if (name === 'skill') {
    const skill = firstString(args, ['name', 'skill'])
    return skill === undefined ? '' : clip(skill)
  }
  const fallback = firstString(args, [
    'description', 'title', 'query', 'pattern', 'path', 'file_path', 'filePath',
    'url', 'name', 'command', 'cmd', 'prompt',
  ])
  return fallback === undefined ? '' : clip(fallback)
}

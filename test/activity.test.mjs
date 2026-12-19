import test from 'node:test'
import assert from 'node:assert/strict'

import { formatToolTarget, parseToolArguments } from '../lib/activity.js'

test('parses logged JSON strings and passes through objects', () => {
  assert.deepEqual(parseToolArguments('{"path":"a.txt"}'), { path: 'a.txt' })
  assert.deepEqual(parseToolArguments({ path: 'a.txt' }), { path: 'a.txt' })
  assert.equal(parseToolArguments('not json'), undefined)
  assert.equal(parseToolArguments('[1,2]'), undefined)
  assert.equal(parseToolArguments(null), undefined)
})

test('turns common tool calls into a concise display target', () => {
  assert.equal(formatToolTarget('read', { file_path: 'C:\\repo\\src\\app.ts' }), 'app.ts')
  assert.equal(formatToolTarget('pwsh', { description: 'Run tests', command: 'node --test' }), 'Run tests')
  assert.equal(formatToolTarget('pwsh', { command: '\n  node --test  \nmore' }), 'node --test')
  assert.equal(formatToolTarget('web_fetch', { url: 'https://example.com/docs/page?q=1' }), 'example.com/docs/page')
  assert.equal(formatToolTarget('web_search', { queries: ['first', 'second'] }), 'first')
  assert.equal(formatToolTarget('grep', { pattern: 'TODO' }), 'TODO')
  assert.equal(formatToolTarget('glob', { pattern: '**/*.js' }), '**/*.js')
  assert.equal(formatToolTarget('ask_user_question', { questions: [{ question: 'Which color?' }] }), 'Which color?')
  assert.equal(formatToolTarget('skill', { name: 'dsh-doc' }), 'dsh-doc')
  assert.equal(formatToolTarget('apply_patch', { input: '*** Begin Patch\n*** Update File: src\\a.js\n@@\n' }), 'a.js')
  assert.equal(formatToolTarget('my_tool', { query: 'hello' }), 'hello')
})

test('handles missing or malformed arguments and clips long targets', () => {
  assert.equal(formatToolTarget('read', undefined), '')
  assert.equal(formatToolTarget('plan_tree', { title: 'x', nodes: [] }), '')
  assert.equal(formatToolTarget('unknown_tool', {}), '')
  assert.equal(formatToolTarget('web_fetch', { url: 'not a valid url' }), 'not a valid url')
  const long = formatToolTarget('pwsh', { description: 'x'.repeat(200) })
  assert.equal(Array.from(long).length, 80)
  assert.ok(long.endsWith('…'))
  assert.equal(formatToolTarget('web_search', { query: '  a\n b  ' }), 'a b')
})

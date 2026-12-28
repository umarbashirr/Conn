/* The Session panel lists the connectors a chat called, not all the folder has.
     node scripts/session-connectors-check.mjs */
import assert from 'node:assert/strict';
import './renderer-esm.mjs';

const { usedConnectors } = await import('../src/renderer/ui/lib/session-connectors.js');

const servers = [
  { name: 'atlassian', status: 'needs-auth' },
  { name: 'claude.ai Google Drive', status: 'connected' },
  { name: 'figma', runtime: 'plugin:design:figma', status: 'connected' },
  { name: 'fs', status: 'connected' },
  { name: 'fs-demo', status: 'connected' },
  { name: 'preview', status: 'connected' },
];
const tool = (name, input = {}, extra) => ({ id: name, kind: 'tool', name, input, ...extra });
const used = (...items) => usedConnectors(items, servers).map((s) => s.name);

assert.deepEqual(used(), [], 'a new chat has used none');
assert.deepEqual(used({ kind: 'user', text: 'mcp__atlassian__search' }, tool('Bash', { command: 'ls' }), tool('ToolSearch', { query: 'mcp__atlassian__search' })), [], 'talking about one, or looking it up, is not using it');
assert.deepEqual(used(tool('mcp__preview__browser_click'), tool('mcp__conn__remember')), [], "Conn's own tools are not a connector");
assert.deepEqual(used(tool('mcp__claude_ai_Google_Drive__read'), tool('mcp__atlassian__search'), tool('mcp__claude_ai_Google_Drive__list')), ['claude.ai Google Drive', 'atlassian'], 'each once, first used first');
assert.deepEqual(used(tool('mcp__plugin_design_figma__get')), ['figma'], "a plugin's server goes by its runtime name");
assert.deepEqual(used(tool('Agent', {}, { children: [tool('mcp__atlassian__search')] })), ['atlassian'], "a subagent's call counts");
assert.deepEqual(used(tool('ReadMcpResourceTool', { server: 'atlassian', uri: 'x' }), tool('ListMcpResourcesTool')), ['atlassian'], 'reading a resource is a use');
assert.deepEqual(used(tool('fs-demo-read')), ['fs-demo'], "Copilot's server-tool, the longest name winning");
assert.deepEqual(used(tool('Read', { title: 'fs_read' })), ['fs'], "OpenCode's server_tool, under a row called by its kind");
assert.deepEqual(used(tool('Read', { title: 'fs notes and more' }), tool('fsync')), [], 'a title in plain words names no server');
assert.deepEqual(usedConnectors([tool('mcp__claude_ai_Old_Thing__go')], servers), [{ name: 'Old Thing', status: 'absent' }], 'one that is gone from the folder keeps its row');

console.log('session-connectors-check: ok');

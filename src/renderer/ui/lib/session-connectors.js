// The connectors (MCP servers) one chat has called, for the Session panel. No
// JSX, so scripts/session-connectors-check.mjs reads the same rules.
import { walk } from './overview.js';

// Conn's own tools come through a server too, and are not a connector anyone added.
const OWN = new Set(['preview', 'conn']);

// How a CLI writes a server's name inside a tool's: "claude.ai Google Drive" is
// claude_ai_Google_Drive, "plugin:figma:figma" is plugin_figma_figma.
const spelled = (name) => String(name || '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').toLowerCase();

/* The server a call went to, as the call spells it, or null. Claude and Codex name it
   (mcp__server__tool). Copilot (server-tool) and OpenCode (server_tool) only
   join the two, so there a server counts when `known` has it. */
function serverOf(item, known) {
  if (item.kind !== 'tool') return null;
  const named = /^mcp__(.+?)__/.exec(item.name || '');
  if (named) return named[1];
  if (/McpResource/.test(item.name || '')) return item.input?.server || null;
  for (const said of [item.name, item.input?.title]) {
    if (typeof said !== 'string' || !/^[\w.-]+$/.test(said)) continue;
    const call = said.toLowerCase();
    const hit = known.filter((k) => call.startsWith(`${k}-`) || call.startsWith(`${k}_`)).sort((a, b) => b.length - a.length)[0];
    if (hit) return hit;
  }
  return null;
}

/* The servers this chat used, first used first, each as the folder's catalogue
   has it. One that has left the catalogue since is still listed, by name. */
export function usedConnectors(items, servers) {
  const known = new Map();
  for (const s of servers) for (const name of [s.name, s.runtime]) if (name && !known.has(spelled(name))) known.set(spelled(name), s);
  const names = [...known.keys()];
  const used = new Map();
  for (const item of walk(items)) {
    const said = serverOf(item, names);
    const key = spelled(said);
    if (!key || OWN.has(key)) continue;
    const server = known.get(key) || { name: said.replace(/^claude_ai_/, '').replace(/_/g, ' '), status: 'absent' };
    if (!used.has(server.name)) used.set(server.name, server);
  }
  return [...used.values()];
}

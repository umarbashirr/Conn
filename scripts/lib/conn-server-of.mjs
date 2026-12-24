/* The conn MCP server an agent started for one chat, read off the running
   process: how it was launched is no longer on the agent's command line. */
import fs from 'node:fs';

const read = (pid, what) => { try { return fs.readFileSync(`/proc/${pid}/${what}`, 'utf8'); } catch { return ''; } };

// The newest one under this HOME, as { command, args, env }, or null.
export function connServerOf(home) {
  for (const pid of fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p)).sort((a, b) => b - a)) {
    const argv = read(pid, 'cmdline').split('\0').filter(Boolean);
    if (!argv.some((a) => a.endsWith('mcp/server.js'))) continue;
    const env = Object.fromEntries(read(pid, 'environ').split('\0').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    if (env.HOME === home && env.CONN_CHAT) return { command: argv[0], args: argv.slice(1), env };
  }
  return null;
}

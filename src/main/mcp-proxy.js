'use strict';
// mcp-remote's proxy for one of Conn's servers, named by the one argument.
// The header values come from ~/.conn/mcp.json by way of the environment, so
// no token is ever on a command line. See launchList in mcp-registry.js. A
// server whose token is in Conn's vault has none there: the proxy asks the
// running Conn for it over the bridge, with the key it was launched with.
const { pathToFileURL } = require('url');
const { proxyLaunch } = require('./mcp-registry');

async function main() {
  const name = process.argv[2];
  const { entry, args, env } = proxyLaunch(name);
  Object.assign(process.env, env);
  const { CONN_BRIDGE_URL: url, CONN_TOKEN: token, CONN_MCP_KEY: key } = process.env;
  if (url && token && key) {
    const res = await fetch(`${url}/mcp-headers/${encodeURIComponent(name)}`, {
      headers: { 'x-conn-token': token, 'x-conn-mcp-key': key },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`Conn would not give ${name} its token (${res.status}). Is Conn running?`);
    Object.assign(process.env, (await res.json()).env);
  }
  for (const k of ['CONN_MCP_KEY', 'CONN_TOKEN']) delete process.env[k];
  process.argv = [process.argv[0], entry, ...args];
  await import(pathToFileURL(entry).href);
}

main().catch((err) => {
  process.stderr.write(`${err?.message || err}\n`);
  process.exit(1);
});

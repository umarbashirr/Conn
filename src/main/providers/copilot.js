'use strict';
const os = require('os');
const path = require('path');
const { makeLocator } = require('./find-binary');
const { AcpDriver, probeVersion } = require('./acp-driver');
const { AcpSession } = require('./acp-session');
const { createAcpHistory } = require('./acp-history');
const { AcpCatalog, run, readJson } = require('./acp-catalog');
const { modelName } = require('./acp-models');
const { everyMode } = require('../modes');
const { handOver } = require('../handover');
const { upToRoot } = require('../folder-trust');

const locate = makeLocator(['copilot']);

const CATALOG = [{ value: 'auto', displayName: 'Auto' }];

const MODE_URL = 'https://agentclientprotocol.com/protocol/session-modes#';

/* COPILOT_ALLOW_ALL in the person's shell runs every tool without a question,
   writes outside the folder included, and the temp folder is open to Copilot
   unless told otherwise. Conn's cards are the gate below bypass (tried with
   Copilot 1.0.129). */
const GATED = { argv: ['--disallow-temp-dir'], env: { COPILOT_ALLOW_ALL: 'false' } };
const MODES = everyMode('copilot', {
  plan: { session: `${MODE_URL}plan`, ...GATED },
  ask: { session: `${MODE_URL}agent`, ...GATED },
  auto: { session: `${MODE_URL}agent`, ...GATED },
  bypass: { session: `${MODE_URL}agent` },
});

// session/new lists no models.
function modelsFromHelp(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^\s*`model`:/.test(l));
  const ids = [];
  for (const line of start < 0 ? [] : lines.slice(start + 1)) {
    if (!line.trim()) break;
    const id = /^\s+-\s+"([^"]+)"\s*$/.exec(line)?.[1];
    if (id) ids.push(id);
  }
  return ids.length ? [CATALOG[0], ...ids.map((value) => ({ value, displayName: modelName(value) }))] : null;
}

// Copilot 1.0.114 drops every stdio MCP server an ACP client sends on
// session/new ("Rejecting non-http/sse MCP server" in ~/.copilot/logs), and
// every server Conn hands an agent is stdio. --additional-mcp-config is read in
// --acp mode too, and lasts as long as the process, which is one chat.
const mcpArgv = (servers) => {
  if (!servers.length) return { argv: [], done() {} };
  const { file, done } = handOver({
    mcpServers: Object.fromEntries(servers.map(({ name, command, args, env }) => [name, {
      type: 'local',
      command,
      args,
      env: Object.fromEntries(Object.entries(env || {}).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])),
      tools: ['*'],
    }])),
  });
  return { argv: ['--additional-mcp-config', `@${file}`], done };
};

/* The MCP servers Copilot would load from the person's config and the
   folder's, which bot mode switches off by name (spec 17). */
function ownSetup(cwd) {
  const files = [path.join(os.homedir(), '.copilot', 'mcp-config.json'), ...(cwd ? [path.join(cwd, '.mcp.json'), path.join(cwd, '.github', 'mcp.json')] : [])];
  return { servers: [...new Set(files.flatMap((file) => Object.keys(readJson(file)?.mcpServers || {})))] };
}

// In a folder nobody has trusted. Its hooks have no switch (folder-trust.js).
function untrusted(cwd, conns) {
  const names = new Set(upToRoot(cwd).flatMap((d) => [path.join(d, '.mcp.json'), path.join(d, '.github', 'mcp.json')]).flatMap((file) => Object.keys(readJson(file)?.mcpServers || {})));
  return { argv: [...names].filter((name) => !conns.has(name)).flatMap((name) => ['--disable-mcp-server', name]) };
}

const spec = {
  id: 'copilot',
  cli: 'copilot',
  argv: ['--acp', '--stdio'],
  mcpArgv,
  ownSetup,
  untrusted,
  modes: MODES,
  login: 'copilot login',
  missing: 'No GitHub Copilot CLI on your PATH. Install it with npm install -g @github/copilot, run copilot login, then restart Conn.',
  catalog: CATALOG,
  discoverModels: async (bin) => modelsFromHelp((await run(bin, ['help', 'config'], process.cwd())).out),
  binary: () => locate.current(),
  updatesProbe: (bin) => probeVersion(bin),
};

function create({ cacheDir, settings }) {
  locate.prefer(settings?.get?.('copilot')?.binary);
  const driver = new AcpDriver({ spec, cacheDir });
  return {
    id: 'copilot',
    label: 'Copilot',
    cli: 'copilot',
    modelKey: 'copilotModel',
    settingsKey: 'copilot',
    catalogKind: 'acp',
    hasHistory: true,
    driver,
    catalog: new AcpCatalog({ id: 'copilot', spec, cacheDir }),
    history: createAcpHistory({ spec, label: 'Copilot' }),
    spec,
    preferBinary: (p) => locate.prefer(p),
    binary: () => locate.current(),
    createSession: (opts) => new AcpSession({ spec, ...opts }),
    has: () => !!driver.current({ refresh: false }).installed,
    install: 'npm install -g @github/copilot',
    login: 'copilot login',
    update: 'copilot update',
    missing: spec.missing,
    npmPackage: '@github/copilot',
  };
}

module.exports = { ownSetup, create, copilotBinary: () => locate.current(), preferBinary: (p) => locate.prefer(p), probeVersion, modelsFromHelp, CATALOG };

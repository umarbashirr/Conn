/* MCP tokens in the vault (docs/plans/vault/plan.md, phase 2): a token a
   server is added with goes into the vault and never into mcp.json, one
   already there moves on the vault opening, the launch line carries a key
   rather than the token, the bridge hands the headers only to the right
   key, and removing the server deletes the item. And the bridge takes every
   route an agent outside Claude reaches Conn's own tools by, the vault's
   with the capability that proves whose chat is asking. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-mcp-'));
process.env.HOME = home;
const require = createRequire(import.meta.url);
const registry = require('../src/main/mcp-registry.js');

let passed = 0;
const pass = (what) => { passed++; console.log(`PASS ${what}`); };
const items = new Map();
let next = 0;
const sealer = {
  seal: (name, headers) => { const id = `item-${++next}`; items.set(id, JSON.stringify(headers)); return id; },
  open: (id) => (items.has(id) ? JSON.parse(items.get(id)) : null),
  drop: (id) => items.delete(id),
};
const file = () => fs.readFileSync(registry.FILE, 'utf8');

try {
  {
    registry.add('old', { type: 'http', url: 'https://old.example/mcp', headers: { Authorization: 'Bearer tok_old_123456' } });
    assert.match(file(), /tok_old_123456/, 'before the vault opens it stays where it was');
    registry.useVault(sealer);
    assert.doesNotMatch(file(), /tok_old_123456/);
    assert.deepEqual(registry.read().old.headerKeys, ['Authorization']);
    pass('a token already in mcp.json moves into the vault when it opens');
  }

  {
    registry.add('docs', { type: 'http', url: 'https://docs.example/mcp', headers: { Authorization: 'Bearer tok_docs_abcdef', 'X-Team': '${TEAM_ID}' } });
    const saved = registry.read().docs;
    assert.doesNotMatch(file(), /tok_docs_abcdef/);
    assert.deepEqual(saved.headers, { 'X-Team': '${TEAM_ID}' }, 'a ${VAR} header is no secret and stays');
    const launch = registry.launchList('/bin/node', { CONN_BRIDGE_URL: 'http://127.0.0.1:1', CONN_TOKEN: 'bridge' }).find((s) => s.name === 'docs');
    assert.ok(!JSON.stringify(launch).includes('tok_docs_abcdef'), 'the launch line has no token');
    assert.equal(launch.env.CONN_TOKEN, 'bridge');
    assert.match(launch.env.CONN_MCP_KEY, /^[0-9a-f]{48}$/);
    const proxy = registry.proxyLaunch('docs');
    assert.ok(proxy.args.includes('Authorization:${CONN_MCP_HEADER_AUTHORIZATION}'), 'the proxy still sends the header');
    assert.equal(registry.headersForProxy('docs', launch.env.CONN_MCP_KEY).CONN_MCP_HEADER_AUTHORIZATION, 'Bearer tok_docs_abcdef');
    assert.equal(registry.headersForProxy('docs', 'f'.repeat(48)), null);
    assert.equal(registry.headersForProxy('docs', undefined), null);
    assert.equal(registry.headersForProxy('old', launch.env.CONN_MCP_KEY), null, 'one server key opens no other');
    assert.ok(!JSON.stringify(registry.listed([])).includes('item-'), 'the panel is not told the item');
    pass('a new server keeps its token in the vault and only its own key gets it back');
  }

  {
    const before = items.size;
    registry.remove('docs');
    assert.equal(items.size, before - 1);
    registry.add('old', { type: 'http', url: 'https://old.example/mcp', headers: { Authorization: 'Bearer tok_new_999999' } });
    assert.equal(items.size, before - 1, 'replacing a server drops its old item');
    pass('removing or replacing a server deletes its vault item');
  }

  {
    const { Bridge, WORK_ROUTES } = require('../src/main/bridge.js');
    const vaultTool = require('../src/shared/vault-tool.js');
    const ran = [];
    const bridge = new Bridge({ cwds: [], run: (name, _args, _from, chat, opts) => { ran.push([name, chat, opts.vaultCapability]); return 'ran'; } });
    await bridge.start();
    try {
      const post = (name) => fetch(`${bridge.url}/tool/${name}`, { method: 'POST', body: '{}', headers: { 'x-conn-token': bridge.token, 'x-conn-chat': 'ada', 'x-conn-chat-key': bridge.env('ada').CONN_CHAT_KEY, 'x-conn-vault-capability': 'cap' } });
      for (const name of [...vaultTool.NAMES, ...WORK_ROUTES]) assert.equal((await post(name)).status, 200, name);
      assert.deepEqual(ran.map((r) => r[0]), [...vaultTool.NAMES, ...WORK_ROUTES]);
      assert.ok(ran.every(([name, chat, cap]) => chat === 'ada' && cap === (vaultTool.isRoute(name) ? 'cap' : undefined)));
      assert.equal((await post('computer_exec')).status, 404);
    } finally { bridge.stop(); }
    pass('the bridge takes the vault and project work routes, and no unknown one');
  }
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
console.log(`${passed} checks passed`);
